/**
 * @fileoverview `workingTreeCommitBatchesConformanceSuite` —— 超限拆分一致性套件（US-324）。
 *
 * @remarks
 * 问三件事，六个后端给同一个答案：
 *
 * 1. 工作树超过上限时按上限拆成若干连续提交：各自不超过上限，合起来等于原工作树，之后工作树为空、HEAD 是最后一个；
 * 2. 互相引用的新建、删除与修改交叉时，逐个检出中间提交，引用都成立（中间表的每一行都指向存在的任务与标签）；
 * 3. 拆到一半事务失败：已落库的段保留，剩余条目仍在工作树里，重读状态后再拆接着拆完，不丢不重。
 *
 * 调用点与只读检出位套件同一个库（注册 {@link WORKTREE_CONFORMANCE_ENTITIES}，任务与标签多对多）：检出中间提交要用它的提交视图。
 *
 * @module @aiao/rxdb-plugin-working-tree/testing
 */

import type { EntityRelationManyToManyMetadata, EntityType, LocalRxDBAdapter, RxDB } from '@aiao/rxdb';
import { getEntityMetadata, uuid } from '@aiao/rxdb';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorktreeView } from '../../checkout/worktree-manager.js';
import type { CommitOptions } from '../commit-command.js';
import type { WorktreeConformanceSuiteContext } from './suite-context.js';
import {
  WORKTREE_CONFORMANCE_KEY,
  WorktreeConformanceLabel,
  WorktreeConformanceTask
} from './worktree-conformance-entities.js';

interface EncryptionCapable {
  readonly encryption: {
    unlock(options: { readonly keyBytes: Uint8Array; readonly idleTimeoutMs: number }): Promise<void>;
  };
}

const localAdapterOf = (rxdb: RxDB): Promise<LocalRxDBAdapter> => firstValueFrom(rxdb.localAdapter$);

/** 任务与标签之间的中间表：主实例的 `SchemaManager` 生成的那个类。 */
const labelsJunction = (): EntityType => {
  const relation = getEntityMetadata(WorktreeConformanceTask).relationMap.get('labels');
  const junction = (relation as EntityRelationManyToManyMetadata | undefined)?.junctionEntityType;
  if (!junction) throw new Error('任务的 labels 关系没有中间表：主实例还没初始化');
  return junction;
};

/** 工作树当前的三个捕获位与必填的作者、操作 id。 */
const commitOptionsOf = async (rxdb: RxDB, limit: CommitOptions['limit']): Promise<CommitOptions> => {
  const status = await rxdb.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'commit-batches-conformance',
    operationId: uuid(),
    limit
  };
};

const save = async <T extends EntityType>(
  rxdb: RxDB,
  EntityClass: T,
  fields: Partial<InstanceType<T>>
): Promise<InstanceType<T>> => {
  const entity = rxdb.entityManager.instantiate(EntityClass);
  Object.assign(entity, fields);
  await entity.save();
  return entity;
};

/** 一个变更单元的身份 */
const unitKey = (unit: { entity: string; entityId: string; operation: string }) =>
  `${unit.entity}#${unit.entityId}:${unit.operation}`;

/**
 * 超限拆分一致性套件
 *
 * @param context - 调用点：与只读检出位套件同一个上下文
 */
export const workingTreeCommitBatchesConformanceSuite = (context: WorktreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 超限拆分：按上限把整棵工作树拆成连续提交`, () => {
    let database: RxDB;
    const views: WorktreeView[] = [];

    beforeEach(async () => {
      database = await context.createDatabase();
      const adapter = (await localAdapterOf(database)) as unknown as EncryptionCapable;
      await adapter.encryption.unlock({ keyBytes: WORKTREE_CONFORMANCE_KEY, idleTimeoutMs: 0 });
    });

    afterEach(async () => {
      for (const view of views.splice(0)) await view.close();
      vi.restoreAllMocks();
    });

    /** 工作树里全部条目的身份 */
    const workingTreeKeys = async (): Promise<string[]> =>
      (await database.workingTree.diff()).entries.map(entry => unitKey(entry as never)).sort();

    /** 一个提交里全部变更单元的身份 */
    const commitKeys = async (commitId: string): Promise<string[]> =>
      (await database.workingTree.commitChanges(commitId)).entries.map(unitKey);

    /** 检出一个提交，读出中间表里每一行指向的任务与标签是否都在 */
    const danglingJunctionRowsAt = async (commitId: string): Promise<unknown[]> => {
      const view = await database.workingTree.checkouts.open({ commitId });
      views.push(view);
      const junction = view.entityOf(labelsJunction());
      // 外键列与关系按下标一一对应；两条关系的先后由生成器定，按指向的实体认
      const metadata = getEntityMetadata(labelsJunction());
      const columnTo = (target: EntityType) =>
        metadata.foreignKeyColumnNames[
          metadata.foreignKeyRelations.findIndex(relation => relation.mappedEntity === getEntityMetadata(target).name)
        ];
      const taskColumn = columnTo(WorktreeConformanceTask);
      const labelColumn = columnTo(WorktreeConformanceLabel);
      const adapter = await localAdapterOf(view.rxdb);
      return adapter.transaction(async executor => {
        const tasks = executor.tableRef(view.entityOf(WorktreeConformanceTask));
        const labels = executor.tableRef(view.entityOf(WorktreeConformanceLabel));
        const { rows } = await executor.query(
          `SELECT j."${taskColumn}", j."${labelColumn}" FROM ${executor.tableRef(junction)} j ` +
            `WHERE NOT EXISTS (SELECT 1 FROM ${tasks} t WHERE t."id" = j."${taskColumn}") ` +
            `OR NOT EXISTS (SELECT 1 FROM ${labels} l WHERE l."id" = j."${labelColumn}")`
        );
        return rows;
      }, false);
    };

    it('AC#1 超过上限：得到若干连续提交，各自不超过上限，合起来等于原工作树；之后工作树为空，HEAD 是最后一个', async () => {
      for (let index = 0; index < 7; index++) await save(database, WorktreeConformanceLabel, { name: `标签 ${index}` });
      const original = await workingTreeKeys();
      expect(original).toHaveLength(7);

      const result = await database.workingTree.commit('批量导入', await commitOptionsOf(database, { maxEntries: 3 }));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.batches?.map(batch => batch.changeSetCount)).toEqual([3, 3, 1]);
      expect(result.changeSetCount).toBe(7);
      const committed = (await Promise.all((result.batches ?? []).map(batch => commitKeys(batch.commitId)))).flat();
      expect(committed.sort(), '拆出来的提交合起来不等于原工作树').toEqual(original);
      expect(new Set(committed).size, '有条目被提交了两次').toBe(committed.length);
      const status = await database.workingTree.status();
      expect(status.clean).toBe(true);
      expect(status.entryCount).toBe(0);
      expect(status.headRevision).toBe(result.headRevision);
      const history = (await database.workingTree.listCommits()).entries.map(entry => entry.commitId);
      expect(history[0], 'HEAD 不是最后一个提交').toBe(result.commitId);
      expect(history.slice(0, 3)).toEqual((result.batches ?? []).map(batch => batch.commitId).reverse());
    });

    it('AC#1 估算字节上限：每个提交的变更单元都不越过它', async () => {
      for (let index = 0; index < 4; index++) await save(database, WorktreeConformanceLabel, { name: '字'.repeat(40) });

      const result = await database.workingTree.commit(
        '按字节拆',
        await commitOptionsOf(database, { maxEntries: 100, maxBytes: 1200 })
      );

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect((result.batches ?? []).length).toBeGreaterThan(1);
      expect((await database.workingTree.status()).clean).toBe(true);
    });

    it('AC#2 互相引用的新建、删除与修改交叉：逐个检出中间提交，中间表的每一行都指向存在的任务与标签', async () => {
      const oldTask = await save(database, WorktreeConformanceTask, { title: '旧任务', priority: 1 });
      const oldLabel = await save(database, WorktreeConformanceLabel, { name: '旧标签' });
      const keptLabel = await save(database, WorktreeConformanceLabel, { name: '留下的标签' });
      oldTask.labels$.add(oldLabel);
      await oldTask.save();
      await database.workingTree.commit('基线', { ...(await commitOptionsOf(database, undefined)) });

      // 旧标签先被改名：它的条目最早落进工作树，随后被删时折叠成一条删除，按捕获顺序排在解绑它的中间表删除之前
      oldLabel.name = '旧标签改名';
      await oldLabel.save();
      const newTask = await save(database, WorktreeConformanceTask, { title: '新任务', priority: 2 });
      newTask.labels$.add(keptLabel);
      await newTask.save();
      oldTask.labels$.remove(oldLabel);
      await oldTask.save();
      await oldLabel.remove();
      oldTask.title = '旧任务改名';
      await oldTask.save();
      const original = await workingTreeKeys();

      const result = await database.workingTree.commit('交叉', await commitOptionsOf(database, { maxEntries: 1 }));

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect((result.batches ?? []).length).toBe(original.length);
      for (const batch of result.batches ?? []) {
        expect(await danglingJunctionRowsAt(batch.commitId), `提交 ${batch.commitId} 里有悬空的中间表行`).toEqual([]);
      }
      expect((await database.workingTree.status()).clean).toBe(true);
    });

    it('AC#2 重用唯一键时先解除引用、删除原行，然后新行才能接手', async () => {
      const task = await save(database, WorktreeConformanceTask, { title: '引用旧标签' });
      const old = await save(database, WorktreeConformanceLabel, { name: '旧标签', code: 'same-code' });
      task.labels$.add(old);
      await task.save();
      const baseline = await database.workingTree.commit('基线', await commitOptionsOf(database, undefined));
      expect(baseline.ok).toBe(true);
      if (!baseline.ok) throw new Error('未能建立基线');

      task.labels$.remove(old);
      await task.save();
      await old.remove();
      const replacement = await save(database, WorktreeConformanceLabel, { name: '新标签', code: 'same-code' });
      const result = await database.workingTree.commit('换标签', await commitOptionsOf(database, { maxEntries: 1 }));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('未能拆分提交');

      const keys = await Promise.all((result.batches ?? []).map(batch => commitKeys(batch.commitId)));
      expect(keys).toHaveLength(3);
      expect(keys[0][0]).toMatch(/:delete$/);
      expect(keys.slice(1)).toEqual([
        [`WorktreeConformanceLabel#${old.id}:delete`],
        [`WorktreeConformanceLabel#${replacement.id}:insert`]
      ]);
      for (const batch of result.batches ?? []) {
        expect(await danglingJunctionRowsAt(batch.commitId)).toEqual([]);
      }
      expect((await database.workingTree.status()).clean).toBe(true);
    });

    it('AC#2 复合唯一键转让：未修改的列须参与判断，导入每段时先释放再接手', async () => {
      const old = await save(database, WorktreeConformanceLabel, { name: '标签', rankKey: '旧顺位' });
      const baseline = await database.workingTree.commit('基线', await commitOptionsOf(database, undefined));
      expect(baseline.ok).toBe(true);
      if (!baseline.ok) throw new Error('未能建立基线');
      const device = await context.createDatabase();
      const { commits } = await database.workingTree.exportCommits();
      expect(await device.workingTree.importCommits(commits, await commitOptionsOf(device, undefined))).toMatchObject({
        ok: true,
        headCommitId: baseline.commitId
      });

      old.rankKey = '新顺位';
      await old.save();
      const replacement = await save(database, WorktreeConformanceLabel, { name: '标签', rankKey: '旧顺位' });
      const result = await database.workingTree.commit('换顺位', await commitOptionsOf(database, { maxEntries: 2 }));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('未能拆分提交');
      const keys = await Promise.all((result.batches ?? []).map(batch => commitKeys(batch.commitId)));
      expect(keys).toEqual([
        [`WorktreeConformanceLabel#${old.id}:update`],
        [`WorktreeConformanceLabel#${replacement.id}:insert`]
      ]);
      for (const batch of result.batches ?? []) {
        expect(await danglingJunctionRowsAt(batch.commitId)).toEqual([]);
      }
      const exported = await database.workingTree.exportCommits({ afterCommitId: baseline.commitId });
      expect(
        await device.workingTree.importCommits(exported.commits, await commitOptionsOf(device, undefined))
      ).toMatchObject({
        ok: true,
        headCommitId: result.commitId,
        appliedCount: 2
      });
    });

    it('AC#2 条件唯一键转让：改动索引条件会释放未改动的键，条件外的行保留', async () => {
      const old = await save(database, WorktreeConformanceLabel, { name: '占用', slot: 'shared' });
      const retired = await save(database, WorktreeConformanceLabel, {
        name: '已释放',
        slot: 'shared',
        released: true
      });
      const baseline = await database.workingTree.commit('基线', await commitOptionsOf(database, undefined));
      expect(baseline.ok).toBe(true);
      if (!baseline.ok) throw new Error('未能建立基线');

      const device = await context.createDatabase();
      const { commits } = await database.workingTree.exportCommits();
      expect(await device.workingTree.importCommits(commits, await commitOptionsOf(device, undefined))).toMatchObject({
        ok: true,
        headCommitId: baseline.commitId
      });
      old.released = true;
      await old.save();
      const acquired = await save(database, WorktreeConformanceLabel, { name: '接手', slot: 'shared' });
      const options = { maxEntries: 2 };
      const beforeSplit = await database.workingTree.status();
      const preview = await database.workingTree.diff({ commitLimit: options, limit: 1 });
      expect(preview.entries).toHaveLength(1);
      expect(preview.commitBatchCount).toBe(2);
      expect(await database.workingTree.status()).toEqual(beforeSplit);
      const result = await database.workingTree.commit('转让槽位', await commitOptionsOf(database, options));
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('未能拆分提交');
      expect(await Promise.all((result.batches ?? []).map(batch => commitKeys(batch.commitId)))).toEqual([
        [`WorktreeConformanceLabel#${old.id}:update`],
        [`WorktreeConformanceLabel#${acquired.id}:insert`]
      ]);

      const exported = await database.workingTree.exportCommits({ afterCommitId: baseline.commitId });
      expect(
        await device.workingTree.importCommits(exported.commits, await commitOptionsOf(device, undefined))
      ).toMatchObject({
        ok: true,
        headCommitId: result.commitId,
        appliedCount: 2
      });
      const records = await (await localAdapterOf(device)).getRepository(WorktreeConformanceLabel).find({
        where: { combinator: 'and', rules: [] }
      });
      expect(records.map(row => [row.id, row.released])).toEqual(
        expect.arrayContaining([
          [old.id, true],
          [retired.id, true],
          [acquired.id, false]
        ])
      );
      expect(records).toHaveLength(3);
    });

    it('AC#1 后续单条修改超过字节上限时，在写入第一段之前拒绝', async () => {
      await save(database, WorktreeConformanceLabel, { name: '短名称' });
      await save(database, WorktreeConformanceLabel, { name: '长'.repeat(1200) });
      const before = await database.workingTree.status();
      const limit = { maxEntries: 1, maxBytes: 2000 };
      await expect(database.workingTree.diff({ commitLimit: limit })).rejects.toThrow(/自己就超过/);
      await expect(database.workingTree.commit('有单条超限', await commitOptionsOf(database, limit))).rejects.toThrow(
        /自己就超过/
      );
      expect(await database.workingTree.status()).toEqual(before);
      expect((await database.workingTree.diff()).entries).toHaveLength(2);
    });

    it('AC#3 拆到一半事务失败：已完成的提交保留，剩余条目仍在工作树里；重读状态后再拆接着拆完，不丢不重', async () => {
      for (let index = 0; index < 5; index++) await save(database, WorktreeConformanceLabel, { name: `标签 ${index}` });
      const original = await workingTreeKeys();
      const options = await commitOptionsOf(database, { maxEntries: 2 });
      const manager = database.workingTree as unknown as { runEnabled: (...args: unknown[]) => Promise<unknown> };
      const runEnabled = manager.runEnabled.bind(manager);
      let calls = 0;
      vi.spyOn(manager, 'runEnabled').mockImplementation((...args: unknown[]) => {
        calls++;
        if (calls === 2) return Promise.reject(new Error('模拟第 2 段的事务失败'));
        return runEnabled(...args);
      });

      const interrupted = await database.workingTree.commit('会中断的拆分', options).catch((error: unknown) => error);
      expect(interrupted).toBeInstanceOf(Error);
      vi.restoreAllMocks();

      const history = (await database.workingTree.listCommits()).entries.map(entry => entry.commitId);
      const first = await commitKeys(history[0]);
      expect(first).toHaveLength(2);
      const left = await workingTreeKeys();
      expect(left, '中断之后剩余条目不在工作树里').toHaveLength(3);
      expect([...first, ...left].sort()).toEqual(original);

      const resumed = await database.workingTree.commit('接着拆', await commitOptionsOf(database, { maxEntries: 2 }));

      expect(resumed.ok).toBe(true);
      if (!resumed.ok) return;
      const rest = (await Promise.all((resumed.batches ?? []).map(batch => commitKeys(batch.commitId)))).flat();
      expect([...first, ...rest].sort(), '续拆之后有条目丢失或重复').toEqual(original);
      expect((await database.workingTree.status()).clean).toBe(true);
    });

    it('AC#3 两段之间工作树被别处改了：下一段以冲突交回，已落库的段保留，没看过的变更不被带进提交', async () => {
      for (let index = 0; index < 4; index++) await save(database, WorktreeConformanceLabel, { name: `标签 ${index}` });
      const options = await commitOptionsOf(database, { maxEntries: 2 });
      const manager = database.workingTree as unknown as { runEnabled: (...args: unknown[]) => Promise<unknown> };
      const runEnabled = manager.runEnabled.bind(manager);
      let calls = 0;
      // 第 2 段开事务之前，别处先写一条：确定的时序，不靠随机交错
      vi.spyOn(manager, 'runEnabled').mockImplementation(async (...args: unknown[]) => {
        calls++;
        if (calls === 2) await save(database, WorktreeConformanceLabel, { name: '两段之间别处写的' });
        return runEnabled(...args);
      });

      const result = await database.workingTree.commit('两段之间', options);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.conflict.kind).toBe('working_tree_revision');
      expect(result.batches).toHaveLength(1);
      expect((await database.workingTree.status()).entryCount, '剩余条目与别处写的那条都应还在工作树里').toBe(3);
    });
  });
};
