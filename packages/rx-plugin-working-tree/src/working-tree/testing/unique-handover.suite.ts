/**
 * @fileoverview 唯一值换手的提交交换一致性套件：换手进了一个提交，别的设备照样导得进来。
 *
 * @remarks
 * 提交里只有每条记录最后的样子。几条记录互换、轮换或接力同一个唯一值，照提交逐条写就会经过重复的中间态；
 * 导入、恢复、放弃与切分支写业务表走的是同一处，六个后端给同一个答案：
 *
 * 1. 终态不重复就写得进去，已有数据的设备与全新的设备都一样，唯一索引还在；
 * 2. 跟着改号的子记录，在别的设备上也挂在同一条父记录下面；
 * 3. 写到一半失败，本机停在导入之前那个完整的提交，之后还能接着导入。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx, EntityBase, EntityType } from '@aiao/rx';
import { uuid } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';

import { computeCommitExchangeRecordFingerprint } from '../../commit/change-unit.js';
import type { CommitExchangeRecord } from '../../commit/commit-exchange.js';
import type { CommitOptions } from '../commit-command.js';
import {
  HandoverBadge,
  HandoverClaim,
  HandoverParcel,
  HandoverPlace,
  HandoverSerial,
  HandoverTicket
} from './handover-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

const ALL = { where: { combinator: 'and' as const, rules: [] } };

const SITE = '一号仓';

/** 一种平台要另想办法的唯一索引 */
interface HandoverKind {
  readonly title: string;
  readonly EntityType: EntityType;
  /** 占着这个唯一值时，记录的那几列 */
  readonly fieldsOf: (value: string) => Record<string, unknown>;
  /** 记录占着哪个唯一值 */
  readonly valueOf: (row: EntityBase) => string;
}

const extCodeOf = (row: EntityBase): string => (row as HandoverBadge | HandoverTicket).ext.code;

const KINDS: readonly HandoverKind[] = [
  {
    title: '被外键引用着的索引',
    EntityType: HandoverPlace,
    fieldsOf: value => ({ site: SITE, slot: value }),
    valueOf: row => {
      const { site, slot } = row as HandoverPlace;
      return site === SITE ? slot : `${site} 的 ${slot}`;
    }
  },
  { title: '表达式索引', EntityType: HandoverBadge, fieldsOf: value => ({ ext: { code: value } }), valueOf: extCodeOf },
  {
    title: '生成列索引',
    EntityType: HandoverTicket,
    fieldsOf: value => ({ ext: { code: value } }),
    valueOf: extCodeOf
  },
  {
    title: '写明 method 的索引',
    EntityType: HandoverSerial,
    fieldsOf: value => ({ serial: value }),
    valueOf: row => (row as HandoverSerial).serial
  }
];

/** 几条记录原来各占着哪个值，换手之后各占着哪个值 */
const SHAPES: ReadonlyArray<readonly [shape: string, from: readonly string[], to: readonly string[]]> = [
  ['两条互换', ['甲', '乙'], ['乙', '甲']],
  ['三条轮换', ['甲', '乙', '丙'], ['乙', '丙', '甲']],
  ['接力改名', ['甲', '乙', '丙'], ['乙', '丙', '丁']],
  ['反方向接力', ['甲', '乙', '丙'], ['丁', '甲', '乙']]
];

const SWAP = { from: ['甲', '乙'], to: ['乙', '甲'] } as const;

const commitOptionsOf = async (rx: AiaoRx): Promise<CommitOptions> => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'unique-handover-conformance',
    operationId: uuid()
  };
};

const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
  const result = await rx.workingTree.commit(message, await commitOptionsOf(rx));
  if (!result.ok) throw new Error(`提交 ${message} 没有落库`);
  return result.commitId;
};

const rowsOf = async (rx: AiaoRx, EntityClass: EntityType): Promise<EntityBase[]> =>
  (await firstValueFrom(rx.entityManager.getRepository(EntityClass).find(ALL))) as EntityBase[];

const add = async (rx: AiaoRx, EntityClass: EntityType, fields: Record<string, unknown>): Promise<string> => {
  const row = Object.assign(rx.entityManager.instantiate(EntityClass), fields) as EntityBase;
  await row.save();
  return row.id as string;
};

const change = async (
  rx: AiaoRx,
  EntityClass: EntityType,
  id: string,
  fields: Record<string, unknown>
): Promise<void> => {
  const row = (await rowsOf(rx, EntityClass)).find(candidate => candidate.id === id);
  if (!row) throw new Error(`找不到 ${id}`);
  await Object.assign(row, fields).save();
};

const importInto = async (rx: AiaoRx, commits: readonly CommitExchangeRecord[]) =>
  rx.workingTree.importCommits(commits, await commitOptionsOf(rx));

const exportAfter = async (rx: AiaoRx, afterCommitId?: string): Promise<readonly CommitExchangeRecord[]> =>
  (await rx.workingTree.exportCommits(afterCommitId === undefined ? {} : { afterCommitId })).commits;

/**
 * 注册唯一值换手的提交交换一致性用例。
 *
 * @param context - 调用点给的库工厂；库要注册 `WORKING_TREE_HANDOVER_ENTITIES`，装好历史与工作树插件并已 `enable()`
 *
 * @public
 */
export const workingTreeUniqueHandoverConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 唯一值换手进了一个提交`, () => {
    let remote: AiaoRx;
    let local: AiaoRx;

    beforeEach(async () => {
      remote = await context.createDatabase();
      local = await context.createDatabase();
    });

    /** 几条记录现在各占着哪个值，按给出的主键排 */
    const valuesOf = async (rx: AiaoRx, kind: HandoverKind, ids: readonly string[]): Promise<string[]> => {
      const rows = new Map((await rowsOf(rx, kind.EntityType)).map(row => [String(row.id), row]));
      return ids.map(id => (rows.has(id) ? kind.valueOf(rows.get(id)!) : '没有这一条'));
    };

    /** 在界面上能做到的换手：先都改成过渡值，再逐条改成最终的值 */
    const handOver = async (rx: AiaoRx, kind: HandoverKind, ids: readonly string[], to: readonly string[]) => {
      for (const [index, id] of ids.entries()) {
        await change(rx, kind.EntityType, id, kind.fieldsOf(`过渡 ${index}`));
      }
      for (const [index, id] of ids.entries()) await change(rx, kind.EntityType, id, kind.fieldsOf(to[index]));
    };

    /** 远端建好几条记录并提交，本机导入到这里 */
    const seed = async (kind: HandoverKind, from: readonly string[]) => {
      const ids: string[] = [];
      for (const value of from) ids.push(await add(remote, kind.EntityType, kind.fieldsOf(value)));
      const base = await commitAll(remote, '基线');
      expect(await importInto(local, await exportAfter(remote))).toMatchObject({ ok: true });
      return { ids, base };
    };

    /** 唯一索引还管用：再存一条重复的会被拒 */
    const expectStillUnique = async (rx: AiaoRx, kind: HandoverKind, taken: string): Promise<void> => {
      await expect(add(rx, kind.EntityType, kind.fieldsOf(taken)), '唯一索引要在').rejects.toThrow();
    };

    for (const kind of KINDS) {
      describe(kind.title, () => {
        it.each(SHAPES)('%s：已有数据的设备与全新的设备都导得进来', async (_shape, from, to) => {
          const { ids, base } = await seed(kind, from);
          await handOver(remote, kind, ids, to);
          await commitAll(remote, '换手');
          await add(remote, kind.EntityType, kind.fieldsOf('后来的'));
          const head = await commitAll(remote, '之后再加一条');

          const fresh = await context.createDatabase();
          expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({
            ok: true,
            headCommitId: head,
            appliedCount: 2
          });
          expect(await importInto(fresh, await exportAfter(remote))).toMatchObject({ ok: true, headCommitId: head });

          for (const rx of [local, fresh]) {
            expect(await valuesOf(rx, kind, ids)).toEqual(to);
            expect((await rx.workingTree.status()).entryCount).toBe(0);
            await expectStillUnique(rx, kind, to[0]);
          }
        });

        it('导入之后撤销、重做：退回导入之前，再回到换手之后', async () => {
          const { ids, base } = await seed(kind, SWAP.from);
          await handOver(remote, kind, ids, SWAP.to);
          await commitAll(remote, '换手');
          await importInto(local, await exportAfter(remote, base));

          await local.versionManager.history().undo();
          expect(await valuesOf(local, kind, ids)).toEqual(SWAP.from);
          await local.versionManager.history().redo();
          expect(await valuesOf(local, kind, ids)).toEqual(SWAP.to);
        });

        it('在换手前后的提交之间恢复，在两条分支之间切换：不用先改成临时值', async () => {
          const { ids, base } = await seed(kind, SWAP.from);
          await handOver(remote, kind, ids, SWAP.to);
          const swapped = await commitAll(remote, '换手');

          expect(await remote.workingTree.restore({ commitId: base }, await commitOptionsOf(remote))).toMatchObject({
            ok: true
          });
          expect(await valuesOf(remote, kind, ids)).toEqual(SWAP.from);
          await commitAll(remote, '恢复到换手之前');
          expect(await remote.workingTree.restore({ commitId: swapped }, await commitOptionsOf(remote))).toMatchObject({
            ok: true
          });
          expect(await valuesOf(remote, kind, ids)).toEqual(SWAP.to);
          await commitAll(remote, '恢复到换手之后');

          const trunk = (await remote.workingTree.status()).branchId;
          expect(await remote.workingTree.createBranchFromCommit('before-handover', base)).toMatchObject({ ok: true });
          await remote.versionManager.switchBranch('before-handover');
          expect(await valuesOf(remote, kind, ids)).toEqual(SWAP.from);
          await remote.versionManager.switchBranch(trunk);
          expect(await valuesOf(remote, kind, ids)).toEqual(SWAP.to);
          await expectStillUnique(remote, kind, SWAP.to[0]);
        });

        it('放弃还没提交的换手：回到原来的值，工作树干净', async () => {
          const { ids } = await seed(kind, SWAP.from);
          await handOver(remote, kind, ids, SWAP.to);

          expect(await remote.workingTree.discard(await commitOptionsOf(remote))).toMatchObject({ ok: true });
          expect(await valuesOf(remote, kind, ids)).toEqual(SWAP.from);
          expect((await remote.workingTree.status()).entryCount).toBe(0);
        });

        it('一批里换手的后面跟着写不进去的提交：停在导入之前，之后还能只导入换手', async () => {
          const { ids, base } = await seed(kind, SWAP.from);
          await handOver(remote, kind, ids, SWAP.to);
          await commitAll(remote, '换手');
          await add(remote, kind.EntityType, kind.fieldsOf('后来的'));
          await commitAll(remote, '之后再加一条');
          const [handover, added] = await exportAfter(remote, base);
          const [unit] = added.units;
          const duplicated = {
            ...added,
            units: [{ ...unit, patch: { ...unit.patch, ...kind.fieldsOf(SWAP.to[0]) } }]
          };
          const broken = { ...duplicated, contentFingerprint: computeCommitExchangeRecordFingerprint(duplicated) };

          await expect(importInto(local, [handover, broken])).rejects.toThrow();
          expect(await valuesOf(local, kind, ids)).toEqual(SWAP.from);
          expect(await rowsOf(local, kind.EntityType)).toHaveLength(ids.length);
          expect((await local.workingTree.listCommits({ limit: 1 })).entries[0].commitId).toBe(base);
          expect((await local.workingTree.status()).entryCount).toBe(0);
          await expectStillUnique(local, kind, SWAP.from[0]);

          expect(await importInto(local, [handover])).toMatchObject({ ok: true, headCommitId: handover.commitId });
          expect(await valuesOf(local, kind, ids)).toEqual(SWAP.to);
        });
      });
    }

    it.each(SHAPES)(
      '%s：跟着改号的子记录，在别的设备上、恢复与放弃之后也挂在同一条父记录下面',
      async (_shape, from, to) => {
        const [places] = KINDS;
        const ids: string[] = [];
        for (const value of from) {
          ids.push(await add(remote, HandoverPlace, places.fieldsOf(value)));
          await add(remote, HandoverParcel, { label: `原来在 ${value}`, ...places.fieldsOf(value) });
        }
        const base = await commitAll(remote, '基线');
        await importInto(local, await exportAfter(remote));
        await handOver(remote, places, ids, to);
        await add(remote, HandoverParcel, { label: '新来的', ...places.fieldsOf(to[0]) });
        await commitAll(remote, '换手');
        expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({ ok: true });

        const slots = async (rx: AiaoRx) =>
          ((await rowsOf(rx, HandoverParcel)) as HandoverParcel[]).map(({ label, slot }) => [label, slot]).sort();
        const moved = [...from.map((value, index) => [`原来在 ${value}`, to[index]]), ['新来的', to[0]]].sort();
        for (const rx of [remote, local]) expect(await slots(rx)).toEqual(moved);

        expect(await remote.workingTree.restore({ commitId: base }, await commitOptionsOf(remote))).toMatchObject({
          ok: true
        });
        expect(await valuesOf(remote, places, ids)).toEqual(from);
        expect(await slots(remote)).toEqual(from.map(value => [`原来在 ${value}`, value]).sort());
        expect(await remote.workingTree.discard(await commitOptionsOf(remote))).toMatchObject({ ok: true });
        expect(await valuesOf(remote, places, ids)).toEqual(to);
        expect(await slots(remote)).toEqual(moved);
      }
    );

    // 每个原来的号后来都有人接手，子记录才挪得回去
    it.each(SHAPES.slice(0, 2))(
      '%s：换手之后子记录又挪回原来的号，恢复、放弃、提交给别的设备，它都留在原来的号',
      async (_shape, from, to) => {
        const [places] = KINDS;
        const ids: string[] = [];
        const parcels: string[] = [];
        for (const value of from) {
          ids.push(await add(remote, HandoverPlace, places.fieldsOf(value)));
          parcels.push(await add(remote, HandoverParcel, { label: value, ...places.fieldsOf(value) }));
        }
        const base = await commitAll(remote, '基线');
        await importInto(local, await exportAfter(remote));
        await handOver(remote, places, ids, to);
        for (const [index, id] of parcels.entries()) {
          await change(remote, HandoverParcel, id, places.fieldsOf(from[index]));
        }
        await change(remote, HandoverParcel, parcels[0], { label: '改过名' });
        await commitAll(remote, '换手，子记录留在原来的号');
        const slots = async (rx: AiaoRx) =>
          ((await rowsOf(rx, HandoverParcel)) as HandoverParcel[]).map(({ label, slot }) => [label, slot]).sort();

        const renamed = from.map((value, index) => [index === 0 ? '改过名' : value, value]).sort();

        await importInto(local, await exportAfter(remote, base));
        await local.versionManager.history().undo();
        expect(await valuesOf(local, places, ids)).toEqual(from);
        expect(await slots(local)).toEqual(from.map(value => [value, value]).sort());
        await local.versionManager.history().redo();
        expect(await valuesOf(local, places, ids)).toEqual(to);
        expect(await slots(local)).toEqual(renamed);

        expect(await remote.workingTree.restore({ commitId: base }, await commitOptionsOf(remote))).toMatchObject({
          ok: true,
          restoredCount: ids.length + parcels.length
        });
        expect(await valuesOf(remote, places, ids)).toEqual(from);
        expect(await slots(remote)).toEqual(from.map(value => [value, value]).sort());

        expect(await remote.workingTree.discard(await commitOptionsOf(remote))).toMatchObject({ ok: true });
        expect(await valuesOf(remote, places, ids)).toEqual(to);
        expect(await slots(remote)).toEqual(renamed);

        await remote.workingTree.restore({ commitId: base }, await commitOptionsOf(remote));
        await commitAll(remote, '恢复到换手之前');
        const fresh = await context.createDatabase();
        expect(await importInto(fresh, await exportAfter(remote))).toMatchObject({ ok: true });
        expect(await valuesOf(fresh, places, ids)).toEqual(from);
        expect(await slots(fresh)).toEqual(from.map(value => [value, value]).sort());
      }
    );

    it.each(SHAPES)(
      '%s：导入到没有激活的分支，再切过去，跟着改号的子记录也挂在同一条父记录下面',
      async (_shape, from, to) => {
        const [places] = KINDS;
        const ids: string[] = [];
        for (const value of from) {
          ids.push(await add(remote, HandoverPlace, places.fieldsOf(value)));
          await add(remote, HandoverParcel, { label: value, ...places.fieldsOf(value) });
        }
        const base = await commitAll(remote, '基线');
        await importInto(local, await exportAfter(remote));
        const { branchId, headRevision } = await local.workingTree.status();
        await local.versionManager.createBranch('handover-draft');
        await local.versionManager.switchBranch('handover-draft');

        await handOver(remote, places, ids, to);
        await commitAll(remote, '换手');
        const commits = await exportAfter(remote, base);
        expect(
          await local.workingTree.importCommitsToBranch(branchId, commits, { expectedHeadRevision: headRevision })
        ).toMatchObject({ ok: true });
        await local.versionManager.switchBranch(branchId);

        expect(await valuesOf(local, places, ids)).toEqual(to);
        const parcels = (await rowsOf(local, HandoverParcel)) as HandoverParcel[];
        const expected = from.map((value, index) => [value, to[index]]).sort();
        expect(parcels.map(({ label, slot }) => [label, slot]).sort()).toEqual(expected);
      }
    );

    // 撤销只退回父记录那一条，数据库带动的子记录不另记。PGlite 上这一步撤销本身就被外键拦下
    it.skipIf(context.name === 'PGlite').each([false, true])(
      '父记录改名又改回、撤销后一步再提交：子记录在别的设备上也跟着它（旧号有别的父记录接手：%s）',
      async hasHeir => {
        const [places] = KINDS;
        const ids: string[] = [];
        for (const value of SWAP.from) ids.push(await add(remote, HandoverPlace, places.fieldsOf(value)));
        const base = await commitAll(remote, '基线');
        await importInto(local, await exportAfter(remote));
        await add(remote, HandoverParcel, { label: '包裹', ...places.fieldsOf(SWAP.from[0]) });
        await change(remote, HandoverPlace, ids[0], places.fieldsOf('丙'));
        await change(remote, HandoverPlace, ids[0], places.fieldsOf(SWAP.from[0]));
        await remote.versionManager.history().undo();
        if (hasHeir) await change(remote, HandoverPlace, ids[1], places.fieldsOf(SWAP.from[0]));

        await commitAll(remote, '改名');
        expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({ ok: true });
        for (const rx of [remote, local]) {
          expect(await valuesOf(rx, places, ids)).toEqual(['丙', hasHeir ? SWAP.from[0] : SWAP.from[1]]);
          expect(((await rowsOf(rx, HandoverParcel)) as HandoverParcel[]).map(({ slot }) => slot)).toEqual(['丙']);
        }
      }
    );

    /** 包裹现在各在哪个货位 */
    const parcelSlotsOf = async (rx: AiaoRx): Promise<Array<string | null>> =>
      ((await rowsOf(rx, HandoverParcel)) as HandoverParcel[]).map(({ slot }) => slot);

    /** 甲、乙两个货位已经提交，两台设备都有 */
    const seedPlaces = async () => {
      const [places] = KINDS;
      const { ids, base } = await seed(places, SWAP.from);
      const move = (index: number, slot: string): Promise<void> =>
        change(remote, HandoverPlace, ids[index], places.fieldsOf(slot));
      return { places, ids, base, move };
    };

    // 合并让主线上的货位改了号，数据库带着还没提交的包裹走，这一步没有记
    it.each(['squash', 'normal'] as const)(
      '合并（%s）进来的货位接力改号，主线上还没提交的包裹跟着走：提交、导入、恢复再放弃都在新号上',
      async strategy => {
        const { places, ids, base, move } = await seedPlaces();
        const { branchId } = await remote.workingTree.status();
        await remote.versionManager.createBranch('relay');
        await remote.versionManager.switchBranch('relay');
        await move(0, '丙');
        await move(1, '甲');
        await remote.versionManager.switchBranch(branchId);
        await add(remote, HandoverParcel, { label: '包裹', ...places.fieldsOf('甲') });
        await remote.versionManager.mergeBranch('relay', { strategy });
        expect(await parcelSlotsOf(remote)).toEqual(['丙']);

        await commitAll(remote, '合并');
        expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({ ok: true });
        await remote.workingTree.restore({ commitId: base }, await commitOptionsOf(remote));
        expect(await remote.workingTree.discard(await commitOptionsOf(remote))).toMatchObject({ ok: true });
        for (const rx of [remote, local]) {
          expect(await valuesOf(rx, places, ids)).toEqual(['丙', '甲']);
          expect(await parcelSlotsOf(rx)).toEqual(['丙']);
        }
      }
    );

    // 撤销只退回货位那一条，包裹的那条日志还留着旧号，合并时跟着这一批一起写。PGlite 上这一步撤销本身就被外键拦下
    it.skipIf(context.name === 'PGlite')(
      '分支上货位改名又改回、撤销后一步，旧号有别的货位接手，再合并：提交写的是包裹真正的号',
      async () => {
        const { places, ids, base, move } = await seedPlaces();
        await add(remote, HandoverParcel, { label: '包裹', ...places.fieldsOf('甲') });
        const head = await commitAll(remote, '包裹');
        const { branchId } = await remote.workingTree.status();
        await remote.versionManager.createBranch('relay');
        await remote.versionManager.switchBranch('relay');
        await move(0, '丙');
        await move(0, '甲');
        await remote.versionManager.history().undo();
        await move(1, '甲');
        await remote.versionManager.switchBranch(branchId);
        await remote.versionManager.mergeBranch('relay', { strategy: 'squash' });
        await commitAll(remote, '合并');

        expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({ ok: true });
        await remote.workingTree.restore({ commitId: head }, await commitOptionsOf(remote));
        await remote.workingTree.discard(await commitOptionsOf(remote));
        for (const rx of [remote, local]) {
          expect(await valuesOf(rx, places, ids)).toEqual(['丙', '甲']);
          expect(await parcelSlotsOf(rx)).toEqual(['丙']);
        }
      }
    );

    it('分支上货位删了又放弃、再接力改号，合并时主线上的包裹跟着走：别的设备上也在新号上', async () => {
      const { places, ids, base, move } = await seedPlaces();
      const { branchId } = await remote.workingTree.status();
      await remote.versionManager.createBranch('relay');
      await remote.versionManager.switchBranch('relay');
      await (await rowsOf(remote, HandoverPlace)).find(({ id }) => id === ids[0])!.remove();
      await remote.workingTree.discard(await commitOptionsOf(remote));
      await move(0, '丙');
      await move(1, '甲');
      await remote.versionManager.switchBranch(branchId);
      await add(remote, HandoverParcel, { label: '包裹', ...places.fieldsOf('甲') });
      await remote.versionManager.mergeBranch('relay', { strategy: 'squash' });
      await commitAll(remote, '合并');

      expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({ ok: true });
      for (const rx of [remote, local]) expect(await parcelSlotsOf(rx)).toEqual(['丙']);
    });

    describe('0.0.32 的提交：包裹跟着货位换了号，提交里还写着旧号', () => {
      /** 照旧版的写法改：包裹排在最前面，写着改号之前的值 */
      const asWrittenBefore = (record: CommitExchangeRecord): CommitExchangeRecord => {
        const stale = { slot: '甲' };
        const parcels = record.units
          .filter(({ entity }) => entity === 'HandoverParcel')
          .map(unit => ({
            ...unit,
            patch: unit.patch && { ...unit.patch, ...stale },
            inversePatch: unit.inversePatch && { ...unit.inversePatch, ...stale }
          }));
        const written = { ...record, units: [...parcels, ...record.units.filter(u => u.entity !== 'HandoverParcel')] };
        return { ...written, contentFingerprint: computeCommitExchangeRecordFingerprint(written) };
      };

      /** 交回两个旧版提交：接力改号，与恢复到改号之前 */
      const writeBefore = async () => {
        const { places, ids, base, move } = await seedPlaces();
        await add(remote, HandoverParcel, { label: '包裹', ...places.fieldsOf('甲') });
        await move(0, '丙');
        await move(1, '甲');
        const relayed = await commitAll(remote, '接力改号');
        await remote.workingTree.restore({ commitId: base }, await commitOptionsOf(remote));
        await commitAll(remote, '恢复到改号之前');
        const commits = (await exportAfter(remote, base)).map(asWrittenBefore);
        return { places, ids, base, relayed, commits };
      };

      it('导入：包裹跟着原来的货位；恢复到改号之前再放弃，也回到这里', async () => {
        const { places, ids, base, commits } = await writeBefore();
        expect(await importInto(local, commits.slice(0, 1))).toMatchObject({ ok: true });
        expect(await valuesOf(local, places, ids)).toEqual(['丙', '甲']);
        expect(await parcelSlotsOf(local)).toEqual(['丙']);

        await local.workingTree.restore({ commitId: base }, await commitOptionsOf(local));
        expect(await parcelSlotsOf(local)).toEqual([]);
        expect(await local.workingTree.discard(await commitOptionsOf(local))).toMatchObject({ ok: true });
        expect(await parcelSlotsOf(local)).toEqual(['丙']);
      });

      it('恢复到那个提交：包裹跟着原来的货位，再提交写的是新号', async () => {
        const { places, ids, relayed, commits } = await writeBefore();
        await importInto(local, commits);
        const head = (await local.workingTree.listCommits({ limit: 1 })).entries[0].commitId;
        expect(await local.workingTree.restore({ commitId: relayed }, await commitOptionsOf(local))).toMatchObject({
          ok: true
        });
        expect(await valuesOf(local, places, ids)).toEqual(['丙', '甲']);
        expect(await parcelSlotsOf(local)).toEqual(['丙']);

        await commitAll(local, '恢复到改号之后');
        const [written] = await exportAfter(local, head);
        expect(written.units.find(({ entity }) => entity === 'HandoverParcel')?.patch).toMatchObject({ slot: '丙' });
      });

      it('导入到没有激活的分支，再切过去：包裹跟着原来的货位', async () => {
        const { commits } = await writeBefore();
        const { branchId, headRevision } = await local.workingTree.status();
        await local.versionManager.createBranch('elsewhere');
        await local.versionManager.switchBranch('elsewhere');
        expect(
          await local.workingTree.importCommitsToBranch(branchId, commits.slice(0, 1), {
            expectedHeadRevision: headRevision
          })
        ).toMatchObject({ ok: true });
        await local.versionManager.switchBranch(branchId);
        expect(await parcelSlotsOf(local)).toEqual(['丙']);
      });
    });

    it.each(SHAPES)(
      '%s：挂着就不让改号的子记录，先摘下、改完再挂上，别的设备也导入得进来',
      async (_shape, from, to) => {
        const [places] = KINDS;
        const ids: string[] = [];
        const claims: string[] = [];
        for (const value of from) {
          ids.push(await add(remote, HandoverPlace, places.fieldsOf(value)));
          claims.push(await add(remote, HandoverClaim, { label: value, ...places.fieldsOf(value) }));
        }
        const base = await commitAll(remote, '基线');
        await importInto(local, await exportAfter(remote));
        for (const id of claims) await change(remote, HandoverClaim, id, { site: null, slot: null });
        await handOver(remote, places, ids, to);
        for (const [index, id] of claims.entries()) await change(remote, HandoverClaim, id, places.fieldsOf(to[index]));
        await commitAll(remote, '换手');
        expect(await importInto(local, await exportAfter(remote, base))).toMatchObject({ ok: true });

        expect(await valuesOf(local, places, ids)).toEqual(to);
        const held = (await rowsOf(local, HandoverClaim)) as HandoverClaim[];
        const expected = from.map((value, index) => [value, SITE, to[index]]).sort();
        expect(held.map(({ label, site, slot }) => [label, site, slot]).sort()).toEqual(expected);
      }
    );
  });
};
