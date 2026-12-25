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
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx, EntityRelationManyToManyMetadata, EntityType, LocalAiaoRxAdapter } from '@aiao/rx';
import { AiaoRxUniqueViolationError, getEntityMetadata, uuid } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorktreeView } from '../../checkout/worktree-manager.js';
import type { CommitOptions } from '../commit-command.js';
import type { WorktreeConformanceSuiteContext } from './suite-context.js';
import {
  WORKTREE_CONFORMANCE_KEY,
  WorktreeConformanceFolder,
  WorktreeConformanceLabel,
  WorktreeConformanceTask
} from './worktree-conformance-entities.js';

interface EncryptionCapable {
  readonly encryption: {
    unlock(options: { readonly keyBytes: Uint8Array; readonly idleTimeoutMs: number }): Promise<void>;
  };
}

const localAdapterOf = (rx: AiaoRx): Promise<LocalAiaoRxAdapter> => firstValueFrom(rx.localAdapter$);

/** 任务与标签之间的中间表：主实例的 `SchemaManager` 生成的那个类。 */
const labelsJunction = (): EntityType => {
  const relation = getEntityMetadata(WorktreeConformanceTask).relationMap.get('labels');
  const junction = (relation as EntityRelationManyToManyMetadata | undefined)?.junctionEntityType;
  if (!junction) throw new Error('任务的 labels 关系没有中间表：主实例还没初始化');
  return junction;
};

/** 工作树当前的三个捕获位与必填的作者、操作 id。 */
const commitOptionsOf = async (rx: AiaoRx, limit: CommitOptions['limit']): Promise<CommitOptions> => {
  const status = await rx.workingTree.status();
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
  rx: AiaoRx,
  EntityClass: T,
  fields: Partial<InstanceType<T>>
): Promise<InstanceType<T>> => {
  const entity = rx.entityManager.instantiate(EntityClass);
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
    let database: AiaoRx;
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
      const adapter = await localAdapterOf(view.rx);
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

  describe(`[${context.name}] 唯一值换手：折叠过的整批照样落得下去`, () => {
    let database: AiaoRx;
    let baselineId: string;
    let labels: WorktreeConformanceLabel[];

    beforeEach(async () => {
      database = await context.createDatabase();
      labels = [];
      for (const code of ['甲', '乙', '丙']) {
        labels.push(await save(database, WorktreeConformanceLabel, { name: `标签 ${code}`, code }));
      }
      const baseline = await database.workingTree.commit('基线', await commitOptionsOf(database, undefined));
      if (!baseline.ok) throw new Error('未能建立基线');
      baselineId = baseline.commitId;
    });

    /** 几种换手，每一步都是合法的单次保存；折叠成一批之后只剩终态 */
    const handovers: Readonly<Record<string, () => Promise<void>>> = {
      改名后新建同名: async () => {
        await recode(labels[0], '旧甲');
        await save(database, WorktreeConformanceLabel, { name: '新的甲', code: '甲' });
      },
      三条接力: async () => {
        labels[0].name = '先动过的一条';
        await labels[0].save();
        await recode(labels[2], '丁');
        await recode(labels[1], '丙');
        await recode(labels[0], '乙');
      },
      两条互换: async () => {
        await recode(labels[0], null);
        await recode(labels[1], '甲');
        await recode(labels[0], '乙');
      },
      删掉一条后另一条接名: async () => {
        await labels[0].remove();
        await recode(labels[1], '甲');
      }
    };

    const recode = async (label: WorktreeConformanceLabel, code: string | null): Promise<void> => {
      label.code = code;
      await label.save();
    };

    const codesOf = async (rx: AiaoRx): Promise<string[]> =>
      (
        await (
          await localAdapterOf(rx)
        )
          .getRepository(WorktreeConformanceLabel)
          .find({ where: { combinator: 'and', rules: [] } })
      )
        .map(row => `${row.id}=${row.code}`)
        .sort();

    const commitAll = async (message: string): Promise<void> => {
      const result = await database.workingTree.commit(message, await commitOptionsOf(database, undefined));
      expect(result.ok).toBe(true);
    };

    /** 停在同一个基线上的另一台设备 */
    const deviceAtBaseline = async (): Promise<AiaoRx> => {
      const device = await context.createDatabase();
      const { commits } = await database.workingTree.exportCommits();
      const imported = await device.workingTree.importCommits(commits, await commitOptionsOf(device, undefined));
      expect(imported).toMatchObject({ ok: true, headCommitId: baselineId });
      return device;
    };

    for (const [title, handover] of Object.entries(handovers)) {
      it(`${title}：别的设备导入这次提交`, async () => {
        const device = await deviceAtBaseline();
        await handover();
        await commitAll(title);

        const { commits } = await database.workingTree.exportCommits({ afterCommitId: baselineId });
        expect(await device.workingTree.importCommits(commits, await commitOptionsOf(device, undefined))).toMatchObject(
          {
            ok: true,
            appliedCount: 1
          }
        );
        expect(await codesOf(device)).toEqual(await codesOf(database));
      });

      it(`${title}：导入到没有检出的分支，再切过去`, async () => {
        const device = await deviceAtBaseline();
        const trunk = (await device.workingTree.status()).branchId;
        const { headRevision } = await device.workingTree.status();
        await device.versionManager.createBranch('handover-work');
        await device.versionManager.switchBranch('handover-work');
        await handover();
        await commitAll(title);

        const { commits } = await database.workingTree.exportCommits({ afterCommitId: baselineId });
        expect(
          await device.workingTree.importCommitsToBranch(trunk, commits, { expectedHeadRevision: headRevision })
        ).toMatchObject({ ok: true });
        await device.versionManager.switchBranch(trunk);
        expect(await codesOf(device)).toEqual(await codesOf(database));
      });

      it(`${title}：恢复到换手之前的提交，再放弃恢复`, async () => {
        const before = await codesOf(database);
        await handover();
        await commitAll(title);
        const after = await codesOf(database);

        await database.workingTree.restore({ commitId: baselineId }, await commitOptionsOf(database, undefined));
        expect(await codesOf(database)).toEqual(before);
        await database.workingTree.discard(await commitOptionsOf(database, undefined));
        expect(await codesOf(database)).toEqual(after);
      });
    }

    /** 主干上接连几次提交，前三种换手各折叠在一个提交里，另有一次让出与占用分在两个提交里 */
    const commitHistory = async (): Promise<void> => {
      await handovers['两条互换']();
      await commitAll('甲乙互换');
      await recode(labels[1], '旧甲');
      await save(database, WorktreeConformanceLabel, { name: '新的甲', code: '甲' });
      await commitAll('改名后新建同名');
      await recode(labels[2], '旧丙');
      await commitAll('只让出');
      await save(database, WorktreeConformanceLabel, { name: '新的丙', code: '丙' });
      await commitAll('只占用');
      await labels[0].remove();
      await recode(labels[2], '乙');
      await commitAll('删掉一条后另一条接名');
    };

    for (const pageSize of [1, 100]) {
      it(`新设备从空库导入整段历史，每页 ${pageSize} 个提交`, async () => {
        await commitHistory();
        const { commits } = await database.workingTree.exportCommits();
        const device = await context.createDatabase();
        for (let start = 0; start < commits.length; start += pageSize) {
          const page = commits.slice(start, start + pageSize);
          const imported = await device.workingTree.importCommits(page, await commitOptionsOf(device, undefined));
          expect(imported).toMatchObject({ ok: true, headCommitId: page.at(-1)!.commitId });
        }
        expect(await codesOf(device)).toEqual(await codesOf(database));
        expect((await device.workingTree.status()).clean).toBe(true);
      });
    }

    it('按上限拆分：互换的两条在同一个提交里，逐个导入到别的设备都落得下去', async () => {
      const device = await deviceAtBaseline();
      const options = { maxEntries: 2 };
      await handovers['两条互换']();
      await recode(labels[2], '旧丙');
      await save(database, WorktreeConformanceLabel, { name: '新的丙', code: '丙' });
      expect(await database.workingTree.diff({ commitLimit: options })).toMatchObject({ commitBatchCount: 3 });

      const result = await database.workingTree.commit('互换', await commitOptionsOf(database, options));
      if (!result.ok) throw new Error('未能拆分提交');
      const batches = await Promise.all(
        (result.batches ?? []).map(async ({ commitId }) =>
          (await database.workingTree.commitChanges(commitId)).entries.map(unitKey).sort()
        )
      );
      expect(batches).toHaveLength(3);
      expect(batches).toContainEqual(
        [labels[0], labels[1]].map(label => `WorktreeConformanceLabel#${label.id}:update`).sort()
      );
      expect((await database.workingTree.status()).clean).toBe(true);

      const { commits } = await database.workingTree.exportCommits({ afterCommitId: baselineId });
      for (const commit of commits) {
        expect(
          await device.workingTree.importCommits([commit], await commitOptionsOf(device, undefined))
        ).toMatchObject({ ok: true, headCommitId: commit.commitId });
      }
      expect(await codesOf(device)).toEqual(await codesOf(database));
    });

    it('按上限拆分：上限放不下互换的两条，一段都不写', async () => {
      await handovers['两条互换']();
      const before = await database.workingTree.status();
      await expect(
        database.workingTree.commit('互换', await commitOptionsOf(database, { maxEntries: 1 }))
      ).rejects.toThrow(/只能放进同一个提交/);
      expect(await database.workingTree.status()).toEqual(before);
    });

    describe('照被拒时的提示做，就提交得了', () => {
      /** 按上限提交现在的工作树；被拒时原样抛出 */
      const commitWithin = async (maxEntries: number): Promise<void> => {
        const result = await database.workingTree.commit('按上限提交', await commitOptionsOf(database, { maxEntries }));
        expect(result.ok).toBe(true);
        expect((await database.workingTree.status()).clean).toBe(true);
      };

      /** 几列现在的值，按 id 排 */
      const valuesOf = async <T extends EntityType>(
        rx: AiaoRx,
        EntityClass: T,
        fields: readonly (keyof InstanceType<T>)[]
      ): Promise<unknown[][]> => {
        const rows = await (
          await localAdapterOf(rx)
        )
          .getRepository(EntityClass)
          .find({ where: { combinator: 'and', rules: [] } });
        return (rows as InstanceType<T>[])
          .map(row => [String(row['id' as keyof InstanceType<T>]), ...fields.map(field => row[field])])
          .sort(([left], [right]) => (String(left) < String(right) ? -1 : 1));
      };

      /** 基线之后的提交逐个导入到停在基线上的设备 */
      const importOneByOne = async (device: AiaoRx): Promise<void> => {
        const { commits } = await database.workingTree.exportCommits({ afterCommitId: baselineId });
        for (const commit of commits) {
          expect(
            await device.workingTree.importCommits([commit], await commitOptionsOf(device, undefined))
          ).toMatchObject({ ok: true, headCommitId: commit.commitId });
        }
      };

      it('上限放不下互换的几条：把这几条的唯一值都改成临时值提交一次，再改成最终的值', async () => {
        const device = await deviceAtBaseline();
        const [a, b, c] = labels;
        const assign = async (label: WorktreeConformanceLabel, values: Partial<WorktreeConformanceLabel>) => {
          Object.assign(label, values);
          await label.save();
        };
        await assign(b, { slot: '东' });
        await assign(c, { slot: '西' });
        await commitWithin(1);

        // 甲乙互换编号，乙丙互换槽位：连成一组，只有乙两头都沾着
        await handovers['两条互换']();
        await assign(b, { slot: null });
        await assign(c, { slot: '东' });
        await assign(b, { slot: '西' });
        const wanted = await valuesOf(database, WorktreeConformanceLabel, ['code', 'slot']);
        const refused = await commitWithin(1).catch(String);
        for (const part of [a.id, b.id, c.id, '都改成临时值']) expect(refused).toContain(part);

        await assign(a, { code: '临时 1' });
        await assign(b, { code: '临时 2', slot: '临时 3' });
        await assign(c, { slot: '临时 4' });
        await commitWithin(1);
        await assign(a, { code: '乙' });
        await assign(b, { code: '甲', slot: '西' });
        await assign(c, { slot: '东' });
        await commitWithin(1);
        expect(await valuesOf(database, WorktreeConformanceLabel, ['code', 'slot'])).toEqual(wanted);

        await importOneByOne(device);
        expect(await valuesOf(device, WorktreeConformanceLabel, ['code', 'slot'])).toEqual(wanted);
      });

      /** 旧文件夹下面有一个子文件夹；另一台设备停在这里 */
      const seedFolders = async () => {
        const old = await save(database, WorktreeConformanceFolder, { title: '资料' });
        const child = await save(database, WorktreeConformanceFolder, { title: '合同', parentId: old.id });
        await commitWithin(1);
        baselineId = (await database.workingTree.listCommits()).entries[0].commitId;
        return { device: await deviceAtBaseline(), old, child };
      };

      const retitle = async (folder: WorktreeConformanceFolder, values: Partial<WorktreeConformanceFolder>) => {
        Object.assign(folder, values);
        await folder.save();
      };

      it('子行挪走后接手被删父行的名称：把它的唯一值改成临时值提交一次，再改成最终的值', async () => {
        const { device, old, child } = await seedFolders();
        await retitle(child, { parentId: null });
        await old.remove();
        await retitle(child, { title: '资料' });
        const refused = await commitWithin(9).catch(String);
        expect(refused).toContain(`先把 public:WorktreeConformanceFolder#${child.id} 的唯一值改成临时值提交一次`);

        await retitle(child, { title: '临时' });
        await commitWithin(9);
        await retitle(child, { title: '资料' });
        await commitWithin(9);

        await importOneByOne(device);
        expect(await valuesOf(device, WorktreeConformanceFolder, ['title', 'parentId'])).toEqual([
          [child.id, '资料', null]
        ]);
      });

      it('子行都提到顶层、删掉父行、逐个前移一位：只改接手父行的那一条', async () => {
        const parent = await save(database, WorktreeConformanceFolder, { title: '1' });
        const children: WorktreeConformanceFolder[] = [];
        for (const title of ['2', '3', '4', '5', '6', '7', '8', '9']) {
          children.push(await save(database, WorktreeConformanceFolder, { title, parentId: parent.id }));
        }
        await commitWithin(1);
        baselineId = (await database.workingTree.listCommits()).entries[0].commitId;
        const device = await deviceAtBaseline();

        for (const child of children.toReversed()) await retitle(child, { parentId: null });
        await parent.remove();
        for (const [index, child] of children.entries()) await retitle(child, { title: `${index + 1}` });
        const wanted = await valuesOf(database, WorktreeConformanceFolder, ['title', 'parentId']);
        const refused = await commitWithin(9).catch(String);
        const [first] = children;
        expect(refused).toContain(`。先把 public:WorktreeConformanceFolder#${first.id} 的唯一值改成临时值提交一次`);

        await retitle(first, { title: '临时' });
        await commitWithin(9);
        await retitle(first, { title: '1' });
        await commitWithin(9);
        expect(await valuesOf(database, WorktreeConformanceFolder, ['title', 'parentId'])).toEqual(wanted);
        await importOneByOne(device);
        expect(await valuesOf(device, WorktreeConformanceFolder, ['title', 'parentId'])).toEqual(wanted);
      });

      it('子行挪到接手旧名称的新父行下：要改的是新父行，不是挪走的那一条', async () => {
        const { device, old, child } = await seedFolders();
        // 新父行先用别的名称，挪过去、删掉旧的，再接手旧名称
        const next = await save(database, WorktreeConformanceFolder, { title: '新资料' });
        await retitle(child, { parentId: next.id });
        await old.remove();
        await retitle(next, { title: '资料' });
        const refused = await commitWithin(9).catch(String);
        expect(refused).toContain(`先把 public:WorktreeConformanceFolder#${next.id} 的唯一值改成临时值提交一次`);

        await retitle(next, { title: '临时' });
        await commitWithin(9);
        await retitle(next, { title: '资料' });
        await commitWithin(9);

        await importOneByOne(device);
        expect(await valuesOf(device, WorktreeConformanceFolder, ['title', 'parentId'])).toEqual(
          [
            [child.id, '合同', next.id],
            [next.id, '资料', null]
          ].sort(([left], [right]) => (String(left) < String(right) ? -1 : 1))
        );
      });
    });

    it('主干已经前移、切回去就撞的设备：再切一次就好，自己分支上没推送的修改还在', async () => {
      const device = await deviceAtBaseline();
      const { branchId: trunk, headRevision } = await device.workingTree.status();
      await device.versionManager.createBranch('handover-work');
      await device.versionManager.switchBranch('handover-work');
      await save(device, WorktreeConformanceLabel, { name: '本机新建', code: '本机' });
      expect(await device.workingTree.commit('没推送的修改', await commitOptionsOf(device, undefined))).toMatchObject({
        ok: true
      });
      const onBranch = await codesOf(device);
      await commitHistory();
      const { commits } = await database.workingTree.exportCommits({ afterCommitId: baselineId });
      expect(
        await device.workingTree.importCommitsToBranch(trunk, commits, { expectedHeadRevision: headRevision })
      ).toMatchObject({ ok: true });

      // 旧版本停在这一步：切换事务撞上唯一约束、整个回滚，库还是切换之前的样子
      const adapter = await localAdapterOf(device);
      const failing = vi.spyOn(adapter, 'switchBranch').mockRejectedValueOnce(new Error('旧版本在这里撞上唯一约束'));
      await expect(device.versionManager.switchBranch(trunk)).rejects.toThrow('旧版本在这里撞上唯一约束');
      failing.mockRestore();
      expect(await codesOf(device)).toEqual(onBranch);

      await device.versionManager.switchBranch(trunk);
      expect(await codesOf(device)).toEqual(await codesOf(database));
      await device.versionManager.switchBranch('handover-work');
      expect(await codesOf(device)).toEqual(onBranch);
    });

    it('可写检出位里互换，再恢复、放弃：拆的是那套影子表的索引，主检出位一处不动', async () => {
      const onMain = await codesOf(database);
      await database.versionManager.createBranch('handover-checkout');
      const worktree = await database.workingTree.checkouts.add('handover-checkout');
      try {
        await database.workingTree.checkouts.mount(worktree.id);
        const find = async (code: string) =>
          (
            await (
              await localAdapterOf(database)
            )
              .getRepository(WorktreeConformanceLabel)
              .find({ where: { combinator: 'and', rules: [{ field: 'code', operator: '=', value: code }] } })
          )[0];
        const [a, b] = [await find('甲'), await find('乙')];
        await recode(a, null);
        await recode(b, '甲');
        await recode(a, '乙');
        await commitAll('检出位里互换');
        const swapped = await codesOf(database);
        await database.workingTree.restore({ commitId: baselineId }, await commitOptionsOf(database, undefined));
        expect(await codesOf(database)).toEqual(onMain);
        await database.workingTree.discard(await commitOptionsOf(database, undefined));
        expect(await codesOf(database)).toEqual(swapped);
        await expect(
          save(database, WorktreeConformanceLabel, { name: '重复的甲', code: '甲' }),
          '影子表的索引要重建回来'
        ).rejects.toBeInstanceOf(AiaoRxUniqueViolationError);
      } finally {
        await database.workingTree.checkouts.release(worktree.id);
      }
      expect(await codesOf(database)).toEqual(onMain);
    });
  });
};
