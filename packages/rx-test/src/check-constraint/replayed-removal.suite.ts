/**
 * @fileoverview 重放里的删除发什么事件：以这一批落库之前库里有没有这一行为准，不照变更清单抄。
 *
 * 清单与库里对不上有两种：
 *
 * - 清单说删，库里本来就没有这一行：推的那台设备拉到服务端级联补的删除日志时就是这样。已经一致，不报错也不发事件；
 * - 同一批里父行先删，子行被级联带走，轮到它自己时已经不在：它确实是这一批删掉的，照样发事件，带着删之前的样子。
 *
 * 服务端级联补的日志不带前像（`inversePatch` 为 `null`），行的样子只能从库里读。由 `unique-write-order.suite.ts` 一起跑。
 */

import {
  AiaoRxChange,
  ENTITY_LOCAL_REMOVE_EVENT,
  getAiaoRxChangeKey,
  getEntityMetadata,
  type AiaoRx,
  type EntityType,
  type IAiaoRxChange,
  type LocalAiaoRxAdapter,
  type SwitchVersionChange
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { CheckConstraintSuiteFactory } from './types.js';
import { ReparentFile, reparentFixtures, ReparentFolder } from './unique-write-order.fixtures.js';

type Values = Record<string, unknown>;

/** 要删的一行；`listed` 是日志里带的前像，不给就是服务端级联补的那种 */
type RemovedRow = readonly [Type: EntityType, id: string, listed?: Values];

const ABSENT_ID = '00000000-0000-7000-8000-000000000000';

const localAdapterOf = async (rx: AiaoRx): Promise<LocalAiaoRxAdapter> =>
  (await rx.getAdapter(rx.config.sync.local!.adapter)) as unknown as LocalAiaoRxAdapter;

const create = async <T extends EntityType>(rx: AiaoRx, Type: T, values: Values): Promise<string> => {
  const row = Object.assign(new Type(), values) as InstanceType<T>;
  await rx.entityManager.save(row);
  return row.id as string;
};

const removalOf = ([Type, entityId, listed]: RemovedRow): [string, SwitchVersionChange] => {
  const { namespace, name: entity } = getEntityMetadata(Type);
  const key = getAiaoRxChangeKey({ namespace, entity, entityId } as IAiaoRxChange);
  return [key, { patch: null, inversePatch: listed ?? null }];
};

/** 按拉取的方式删几行，交回期间发出的删除事件：每行一条，行 id 与删之前的标题 */
const pullRemovals = async (rx: AiaoRx, rows: readonly RemovedRow[]): Promise<unknown[][]> => {
  const removed: unknown[][] = [];
  rx.addEventListener(ENTITY_LOCAL_REMOVE_EVENT, ({ entities }) => {
    removed.push(...entities.map(({ id, inversePatch }) => [id, (inversePatch as Values)['title']]));
  });
  const deletes = new Map(rows.map(removalOf));
  const adapter = await localAdapterOf(rx);
  await adapter.transaction(executor =>
    executor.mergeChanges({ deletes, updates: new Map(), inserts: new Map() }, undefined, true)
  );
  return removed;
};

/**
 * 重放里的删除发什么事件的契约。
 *
 * @param factory - 被测 adapter 的接入点
 */
export const describeReplayedRemoval = (factory: CheckConstraintSuiteFactory): void => {
  const withDatabase = async (run: (rx: AiaoRx) => Promise<void>): Promise<void> => {
    const { rx, dispose } = await factory.createDatabase({
      dbName: `replayed-removal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entities: reparentFixtures,
      history: true
    });
    try {
      await run(rx);
    } finally {
      await dispose();
    }
  };

  describe(`重放里的删除（${factory.name}）`, () => {
    for (const [title, listed] of [
      ['日志不带前像', undefined],
      ['日志带着前像', { title: '别的设备眼里的' }]
    ] as const) {
      it(`库里本来就没有这一行，${title}：不报错，不发事件，变更历史不多出记录`, () =>
        withDatabase(async rx => {
          const present = await create(rx, ReparentFolder, { title: '还在的' });
          const changes = (await localAdapterOf(rx)).getRepository(AiaoRxChange);
          const everything = { where: { combinator: 'and' as const, rules: [] } };
          const before = await changes.count(everything);

          expect(await pullRemovals(rx, [[ReparentFile, ABSENT_ID, listed]])).toEqual([]);
          expect(
            await pullRemovals(rx, [
              [ReparentFolder, ABSENT_ID, listed],
              [ReparentFolder, present]
            ])
          ).toEqual([[present, '还在的']]);
          expect(await changes.count(everything)).toBe(before);
        }));
    }

    it('子行先被同一批里的父行级联带走：两行都发事件，都带着删之前的样子', () =>
      withDatabase(async rx => {
        const folderId = await create(rx, ReparentFolder, { title: '文件夹' });
        const fileId = await create(rx, ReparentFile, { title: '文件', folderId });
        const removed = await pullRemovals(rx, [
          [ReparentFolder, folderId],
          [ReparentFile, fileId]
        ]);
        expect(removed).toHaveLength(2);
        expect(removed).toEqual(
          expect.arrayContaining([
            [folderId, '文件夹'],
            [fileId, '文件']
          ])
        );
      }));
  });
};
