/**
 * @fileoverview 几条记录在平台要另想办法的唯一索引上轮换取值：重放时也得写得进去，索引一条不少。
 *
 * - 索引被外键引用着，两个后端都不让拆：先让其中一条占一个临时值；
 * - 表达式索引、生成列索引，算不出一条记录占着什么值：写到撞上再退回来拆掉重写；
 * - 只是写明了 `method` 或 `dialects` 的，与普通唯一索引一样排次序。
 *
 * 索引被外键引用着，几列又都给不出合法的临时值：整批不写，照报错说的做就写得进去。别的写不了的样子在
 * `referenced-handover.suite.ts`。
 *
 * 由 `unique-write-order.suite.ts` 一起跑。
 */

import {
  AiaoRxUniqueHandoverError,
  AiaoRxUniqueViolationError,
  getAiaoRxChangeKey,
  getEntityMetadata,
  MAIN_BRANCH_ID,
  type AiaoRx,
  type EntityBase,
  type EntityType,
  type IAiaoRxChange,
  type LocalAiaoRxAdapter,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import type { CheckConstraintSuiteFactory, CheckConstraintSuiteVersionManager } from './types.js';
import {
  UniqueOrderBadge,
  UniqueOrderPlace,
  UniqueOrderSerial,
  UniqueOrderShift,
  UniqueOrderTicket,
  uniqueRotationFixtures
} from './unique-write-order.fixtures.js';

type Values = Record<string, unknown>;

/** 几条记录在一条唯一索引上轮换取值 */
interface Rotation {
  readonly title: string;
  readonly EntityType: EntityType;
  readonly index: string;
  /** 第几条记录占着第几个值时的那几列 */
  readonly valuesAt: (row: number, value: string) => Values;
}

const ROTATIONS: readonly Rotation[] = [
  {
    title: '被外键引用着的索引',
    EntityType: UniqueOrderPlace,
    index: 'site_slot',
    valuesAt: (_row, value) => ({ site: 'S', slot: value })
  },
  {
    title: '表达式索引',
    EntityType: UniqueOrderBadge,
    index: 'ext_code',
    valuesAt: (_row, value) => ({ ext: { code: value } })
  },
  {
    title: '生成列索引',
    EntityType: UniqueOrderTicket,
    index: 'ticket_code',
    valuesAt: (_row, value) => ({ ext: { code: value } })
  },
  {
    title: '写明 method 的索引',
    EntityType: UniqueOrderSerial,
    index: 'serial_method',
    valuesAt: (row, value) => ({ serial: value, seal: `不变 ${row}` })
  },
  {
    title: '写明 dialects 的索引',
    EntityType: UniqueOrderSerial,
    index: 'seal_dialects',
    valuesAt: (row, value) => ({ serial: `不变 ${row}`, seal: value })
  }
];

/** 排不开的那一种 */
const UNRESOLVABLE: Rotation = {
  title: '被外键引用着的枚举列',
  EntityType: UniqueOrderShift,
  index: 'shift',
  valuesAt: (_row, value) => ({ shift: value })
};

/** 起始、轮换之后与临时的取值，按记录的下标 */
const STAGES = {
  initial: ['早', '中', '晚'],
  rotated: ['中', '晚', '早'],
  temporary: ['备一', '备二', '备三']
};

type Stage = keyof typeof STAGES;

const localAdapterOf = async (rx: AiaoRx): Promise<LocalAiaoRxAdapter> =>
  (await rx.getAdapter(rx.config.sync.local!.adapter)) as unknown as LocalAiaoRxAdapter;

const errorOf = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => undefined,
    (error: unknown) => error
  );

/** 交给 `mergeChanges` 的一批净变更；拉取没有前像可给 */
const batchOf = (
  EntityType: EntityType,
  updates: ReadonlyArray<readonly [string, Values]>,
  inserts: readonly Values[] = []
): SwitchVersionActions => {
  const { namespace, name } = getEntityMetadata(EntityType);
  const keyOf = (entityId: unknown) => getAiaoRxChangeKey({ namespace, entity: name, entityId } as IAiaoRxChange);
  return {
    deletes: new Map(),
    updates: new Map(updates.map(([id, patch]) => [keyOf(id), { patch, inversePatch: null }])),
    inserts: new Map(inserts.map(patch => [keyOf(patch['id']), { patch, inversePatch: null }]))
  };
};

/** 按拉取的方式写入：不记变更日志 */
const pullInto = async (rx: AiaoRx, batch: SwitchVersionActions): Promise<void> => {
  const adapter = await localAdapterOf(rx);
  await adapter.transaction(executor => executor.mergeChanges(batch, undefined, true));
};

/** 一张表的全部索引定义，数据库自己的写法 */
const indexesOf = async (rx: AiaoRx, EntityType: EntityType): Promise<unknown[][]> => {
  const read = (executor: TransactionExecutor) => {
    const names = [...executor.tableRef(EntityType).matchAll(/"([^"]+)"/g)].map(([, name]) => name);
    const sql =
      names.length === 1 ?
        `SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name`
      : `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = $2 ORDER BY indexname`;
    return executor.query(sql, names);
  };
  const adapter = await localAdapterOf(rx);
  return adapter.transaction(async executor => (await read(executor)).rows.map(row => [...row]), false);
};

/** 铺好三条记录，交回读写它们取值的办法 */
const seedRotation = async (rx: AiaoRx, { EntityType, valuesAt }: Rotation) => {
  const valuesOf = (stage: Stage) => STAGES[stage].map((value, row) => valuesAt(row, value));
  const ids: EntityBase['id'][] = [];
  for (const values of valuesOf('initial')) {
    const row = Object.assign(new EntityType() as EntityBase, values);
    await rx.entityManager.save(row);
    ids.push(row.id);
  }

  const rowsById = async (): Promise<Map<EntityBase['id'], EntityBase>> => {
    const adapter = await localAdapterOf(rx);
    const rows = await adapter.getRepository(EntityType).find({ where: { combinator: 'and', rules: [] } });
    return new Map((rows as EntityBase[]).map(row => [row.id, row]));
  };
  const updatesOf = (stage: Stage) => valuesOf(stage).map((values, row) => [ids[row], values] as const);
  return {
    ids,
    updatesOf,
    rowsById,
    /** 逐条改成某一步的取值，每条单独保存 */
    assign: async (stage: Stage) => {
      const rows = await rowsById();
      for (const [id, values] of updatesOf(stage)) await rx.entityManager.save(Object.assign(rows.get(id)!, values));
    },
    /** 库里正好是这几条，各占着这一步的取值 */
    expectStage: async (stage: Stage) => {
      const rows = await rowsById();
      expect([...rows.keys()].sort()).toEqual([...ids].sort());
      for (const [id, values] of updatesOf(stage)) expect(rows.get(id)).toMatchObject(values);
    },
    pull: (stage: Stage) => pullInto(rx, batchOf(EntityType, updatesOf(stage)))
  };
};

/**
 * 唯一值轮换的重放契约。
 *
 * @param factory - 被测 adapter 的接入点
 */
export const describeUniqueRotation = (factory: CheckConstraintSuiteFactory): void => {
  type Seeded = Awaited<ReturnType<typeof seedRotation>>;

  /** 建一个空库、铺好三条记录，用完关掉 */
  const withRotation = async (
    rotation: Rotation,
    run: (seeded: Seeded, rx: AiaoRx, versionManager: CheckConstraintSuiteVersionManager) => Promise<void>
  ): Promise<void> => {
    const { rx, versionManager, dispose } = await factory.createDatabase({
      dbName: `unique-rotation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      entities: uniqueRotationFixtures,
      history: true
    });
    if (!versionManager) throw new Error('runner 没有按 history: true 交回 versionManager');
    try {
      await run(await seedRotation(rx, rotation), rx, versionManager);
    } finally {
      await dispose();
    }
  };

  /** 做完一件事，索引与原来逐字相同 */
  const keepingIndexes = async (rx: AiaoRx, { EntityType }: Rotation, work: () => Promise<void>): Promise<void> => {
    const before = await indexesOf(rx, EntityType);
    await work();
    expect(await indexesOf(rx, EntityType)).toEqual(before);
  };

  describe(`唯一值轮换的重放（${factory.name}）`, () => {
    describe.each(ROTATIONS)('$title', rotation => {
      const { EntityType, index, valuesAt } = rotation;

      it('切走再切回', () =>
        withRotation(rotation, ({ assign, expectStage }, rx, versionManager) =>
          keepingIndexes(rx, rotation, async () => {
            await versionManager.createBranch('rotated');
            await versionManager.switchBranch('rotated');
            await assign('temporary');
            await assign('rotated');
            await versionManager.switchBranch(MAIN_BRANCH_ID);
            await expectStage('initial');
            await versionManager.switchBranch('rotated');
            await expectStage('rotated');
          })
        ));

      it.each(['squash', 'normal'] as const)('合并（%s）', strategy =>
        withRotation(rotation, async ({ assign, expectStage }, _rx, versionManager) => {
          await versionManager.createBranch('rotated');
          await versionManager.switchBranch('rotated');
          await assign('temporary');
          await assign('rotated');
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          await versionManager.mergeBranch('rotated', { strategy });
          await expectStage('rotated');
        })
      );

      it('同一事务写入后整组撤销再重做', () =>
        withRotation(rotation, async ({ updatesOf, rowsById, expectStage }, rx, versionManager) => {
          const rows = await rowsById();
          const adapter = await localAdapterOf(rx);
          await adapter.transaction(async executor => {
            for (const [id, values] of [...updatesOf('temporary'), ...updatesOf('rotated')]) {
              await executor.saveMany([Object.assign(rows.get(id)!, values)]);
            }
          });
          await versionManager.history().undo();
          await expectStage('initial');
          await versionManager.history().redo();
          await expectStage('rotated');
        }));

      it('按拉取的方式整批写入，同一批里另有改名后新建的同名', () =>
        withRotation(rotation, ({ ids, updatesOf, rowsById, expectStage, pull }, rx) =>
          keepingIndexes(rx, rotation, async () => {
            await pull('rotated');
            await expectStage('rotated');

            const next = new EntityType() as EntityBase;
            const [[first], [second], [third]] = updatesOf('rotated');
            await pullInto(
              rx,
              batchOf(
                EntityType,
                [
                  [first, valuesAt(0, '晚')],
                  [second, valuesAt(1, '中')],
                  [third, valuesAt(2, '备一')]
                ],
                [{ id: next.id, ...valuesAt(3, '早') }]
              )
            );
            const byId = await rowsById();
            expect(byId.size).toBe(ids.length + 1);
            expect(byId.get(first)).toMatchObject(valuesAt(0, '晚'));
            expect(byId.get(second)).toMatchObject(valuesAt(1, '中'));
            expect(byId.get(third)).toMatchObject(valuesAt(2, '备一'));
            expect(byId.get(next.id)).toMatchObject(valuesAt(3, '早'));
          })
        ));

      it('同一批里另有真重复：报唯一冲突，接住错误照样提交，数据与索引也没变', () =>
        withRotation(rotation, ({ updatesOf, expectStage }, rx) =>
          keepingIndexes(rx, rotation, async () => {
            const duplicate = { id: (new EntityType() as EntityBase).id, ...valuesAt(3, '早') };
            const batch = batchOf(EntityType, updatesOf('rotated'), [duplicate]);
            const adapter = await localAdapterOf(rx);
            let failure: unknown;
            // 接住之后提交：SQLite 提交成功；PG 的事务可能已经作废，提交等于回滚
            await errorOf(
              adapter.transaction(async executor => {
                failure = await errorOf(executor.mergeChanges(batch, undefined, true));
              })
            );
            if (EntityType === UniqueOrderPlace) {
              expect(failure).toBeInstanceOf(AiaoRxUniqueViolationError);
              expect(failure).toMatchObject({ fields: ['site', 'slot'] });
            } else {
              expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
              expect(failure).toMatchObject({ index, cause: expect.any(Error) });
              expect(String(failure)).toContain('仍有另一条记录占着同一个值');
            }
            await expectStage('initial');
          })
        ));

      it('只写一条、真的重复：报唯一冲突，改掉重复的值就写得进去', () =>
        withRotation(rotation, async ({ ids: [first] }, rx) => {
          const theirs = { id: (new EntityType() as EntityBase).id, ...valuesAt(3, '早') };
          const failure = await errorOf(pullInto(rx, batchOf(EntityType, [], [theirs])));
          const ErrorType = EntityType === UniqueOrderPlace ? AiaoRxUniqueViolationError : AiaoRxUniqueHandoverError;
          expect(failure).toBeInstanceOf(ErrorType);
          await pullInto(rx, batchOf(EntityType, [[first, valuesAt(0, '备一')]]));
          await pullInto(rx, batchOf(EntityType, [], [theirs]));
        }));
    });

    describe('排不开时照报错说的做，就写得进去', () => {
      const expectRefused = async (work: Promise<unknown>): Promise<void> => {
        const failure = await errorOf(work);
        expect(failure).toBeInstanceOf(AiaoRxUniqueHandoverError);
        expect(failure).toMatchObject({ entity: 'UniqueOrderShift', index: UNRESOLVABLE.index });
        for (const part of ['duty_shift', '把涉及的几条都改成临时值并保存，停在这一步']) {
          expect(String(failure)).toContain(part);
        }
      };

      it('切换', () =>
        withRotation(UNRESOLVABLE, async ({ assign, expectStage }, _rx, versionManager) => {
          await versionManager.createBranch('advice');
          await versionManager.switchBranch('advice');
          await assign('temporary');
          await assign('rotated');
          await expectRefused(versionManager.switchBranch(MAIN_BRANCH_ID));
          await expectStage('rotated');

          await assign('temporary');
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          await expectStage('initial');
          await versionManager.switchBranch('advice');
          await expectStage('temporary');
          await assign('rotated');
          await expectStage('rotated');
        }));

      it.each([
        ['两个分支都改成最终的值，就能来回切', false],
        ['两个分支都改成最终的值，再合并也不变', true]
      ] as const)('%s', (_title, merges) =>
        withRotation(UNRESOLVABLE, async ({ assign, expectStage }, _rx, versionManager) => {
          await versionManager.createBranch('advice');
          await versionManager.switchBranch('advice');
          await assign('temporary');
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          await versionManager.switchBranch('advice');
          // 只在这个分支上改成最终的值：和 main 仍是互换的，切过一次也还会撞
          await assign('rotated');
          await expectRefused(versionManager.switchBranch(MAIN_BRANCH_ID));

          await assign('temporary');
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          if (merges) await versionManager.mergeBranch('advice', { strategy: 'squash' });
          else await assign('temporary');
          await assign('rotated');
          await versionManager.switchBranch('advice');
          await expectStage('temporary');
          await assign('rotated');
          for (const branchId of [MAIN_BRANCH_ID, 'advice', MAIN_BRANCH_ID]) {
            await versionManager.switchBranch(branchId);
            await expectStage('rotated');
          }
          if (merges) await versionManager.mergeBranch('advice', { strategy: 'squash' });
          await expectStage('rotated');
        })
      );

      it('两个分支各留各的取值，经过一条取临时值的分支切换', () =>
        withRotation(UNRESOLVABLE, async ({ assign, expectStage }, _rx, versionManager) => {
          for (const branchId of ['between', 'advice']) await versionManager.createBranch(branchId);
          await versionManager.switchBranch('between');
          await assign('temporary');
          await versionManager.switchBranch('advice');
          await assign('temporary');
          await assign('rotated');
          for (const [branchId, stage] of [
            [MAIN_BRANCH_ID, 'initial'],
            ['advice', 'rotated']
          ] as const) {
            await versionManager.switchBranch('between');
            await versionManager.switchBranch(branchId);
            await expectStage(stage);
          }
        }));

      it.each(['squash', 'normal'] as const)('合并（%s）', strategy =>
        withRotation(UNRESOLVABLE, async ({ assign, expectStage }, _rx, versionManager) => {
          await versionManager.createBranch('advice');
          await versionManager.switchBranch('advice');
          await assign('temporary');
          await versionManager.switchBranch(MAIN_BRANCH_ID);
          await versionManager.mergeBranch('advice', { strategy });
          await expectStage('temporary');
          await assign('rotated');
          await expectStage('rotated');
        })
      );

      it('拉取', () =>
        withRotation(UNRESOLVABLE, async ({ pull, expectStage }) => {
          await expectRefused(pull('rotated'));
          await expectStage('initial');
          await pull('temporary');
          await pull('rotated');
          await expectStage('rotated');
        }));
    });
  });
};
