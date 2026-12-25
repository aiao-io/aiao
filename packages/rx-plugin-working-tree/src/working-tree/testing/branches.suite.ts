/**
 * @fileoverview 分支命令与分支汇总的一致性套件：三端共用的命令层在真库上与 `VersionManager`、`status()` 读回的一致；
 * 两条分支都有未提交改动时来回切换，各回各的。
 *
 * @remarks
 * 命令层的接线（哪一格、谁之后重读）由本包的 `branch-commands.spec.ts` 用桩测；这里只问「真库上读回来的对不对」，
 * 由各适配器包的 `working-tree-commit-conformance.spec.ts` 调用（US-106 AC#2、AC#3）。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx, LocalAiaoRxAdapter, TransactionExecutor } from '@aiao/rx';
import { getEntityMetadata, uuid } from '@aiao/rx';
import { firstValueFrom, type Subscription } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WORKING_TREE_INITIAL_ASYNC_STATES, type WorkingTreeAsyncStates } from '../async-state.js';
import type { CommitOptions } from '../commit-command.js';
import type { WorkingTreeLiveStatus } from '../live-status.js';
import type { WorkingTreeStatus } from '../status.js';
import { createWorkingTreeCommands, type WorkingTreeCommands } from '../working-tree-commands.js';
import { ConformanceNote } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

const POLL = { timeout: 5_000 };

/** 当前分支一次提交要带的凭据。 */
const commitOptionsOf = async (rx: AiaoRx): Promise<CommitOptions> => {
  const status = await rx.workingTree.status();
  return {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: 'branches-conformance',
    operationId: uuid()
  };
};

/** 状态流推送的那一份去掉按实体的分布，就是同一时刻 `status()` 读回的那一份。 */
const withoutByEntity = (live: WorkingTreeLiveStatus): WorkingTreeStatus =>
  Object.fromEntries(Object.entries(live).filter(([key]) => key !== 'byEntity')) as unknown as WorkingTreeStatus;

type MutableAsyncStates = { -readonly [K in keyof WorkingTreeAsyncStates]: WorkingTreeAsyncStates[K] };

/**
 * 注册分支命令与分支汇总的一致性用例。
 *
 * @param context - 调用点给的库工厂；库要装好历史与工作树插件并已 `enable()`
 *
 * @public
 */
export const workingTreeBranchesConformanceSuite = (context: WorkingTreeConformanceSuiteContext): void => {
  describe(`[${context.name}] 分支命令（US-106）`, () => {
    let database: AiaoRx;
    let states: MutableAsyncStates;
    let commands: WorkingTreeCommands;

    beforeEach(async () => {
      database = await context.createDatabase();
      states = { ...WORKING_TREE_INITIAL_ASYNC_STATES };
      commands = createWorkingTreeCommands(database, (key, state) => {
        states[key] = state;
      });
    });

    const localAdapter = (): Promise<LocalAiaoRxAdapter> => firstValueFrom(database.localAdapter$);
    const withTransaction = async <T>(run: (executor: TransactionExecutor) => Promise<T>): Promise<T> =>
      (await localAdapter()).transaction(async executor => run(executor));
    const saveNote = async (title: string): Promise<void> => {
      const note = database.entityManager.instantiate(ConformanceNote, { title, body: null });
      await withTransaction(executor => executor.getRepository(ConformanceNote).create(note));
    };
    const listedIds = (): string[] =>
      states.branchesState.phase === 'success' ? states.branchesState.value.map(branch => branch.id) : [];
    const managerIds = async (): Promise<string[]> =>
      (await database.versionManager.listBranches()).map(branch => branch.id);
    const activeListed = (): string | undefined =>
      states.branchesState.phase === 'success' ?
        states.branchesState.value.find(branch => branch.activated)?.id
      : undefined;

    it('建分支、切分支、删分支之后，分支列表与 VersionManager 读回的一致', async () => {
      await commands.listBranches();
      expect(listedIds()).toEqual(await managerIds());
      const origin = activeListed();
      expect(origin).toBeDefined();

      await commands.createBranch('conformance-feature');
      expect(states.createBranchState.phase).toBe('success');
      expect(listedIds()).toContain('conformance-feature');
      expect(listedIds()).toEqual(await managerIds());

      await commands.switchBranch('conformance-feature');
      expect(activeListed()).toBe('conformance-feature');

      await commands.switchBranch(origin!);
      await commands.removeBranch('conformance-feature');
      expect(states.removeBranchState.phase).toBe('success');
      expect(listedIds()).not.toContain('conformance-feature');
      expect(listedIds()).toEqual(await managerIds());
    });

    it('compareBranches 的结果与直接调 VersionManager.compareBranches() 一致', async () => {
      await commands.listBranches();
      const origin = activeListed()!;
      await commands.createBranch('conformance-compare');
      await commands.switchBranch('conformance-compare');
      await saveNote('只在分支上');

      const viaCommands = await commands.compareBranches(origin, 'conformance-compare');
      const direct = await database.versionManager.compareBranches(origin, 'conformance-compare');

      expect(viaCommands).toEqual(direct);
      expect(viaCommands.entries.length).toBeGreaterThan(0);
      expect(states.compareBranchesState).toEqual({ phase: 'success', value: viaCommands });
    });

    it('删不掉的分支：错误进 removeBranchState，原样抛给调用方', async () => {
      await commands.listBranches();
      const active = activeListed()!;

      await expect(commands.removeBranch(active)).rejects.toThrow();

      expect(states.removeBranchState.phase).toBe('error');
      expect(listedIds()).toEqual(await managerIds());
    });
  });

  describe(`[${context.name}] 两条分支都有未提交的改动（US-308 US1-AC5）`, () => {
    it('A → B → A → B：每次都回到那条分支自己的工作树与业务行，修订号不变', async () => {
      const database = await context.createDatabase();
      const adapter = await firstValueFrom(database.localAdapter$);
      const readNotes = (): Promise<ConformanceNote[]> =>
        adapter.getRepository(ConformanceNote).find({ where: { combinator: 'and', rules: [] } });
      const create = async (title: string): Promise<void> => {
        await database.entityManager.instantiate(ConformanceNote, { title, body: null }).save();
      };
      const noteOf = async (title: string): Promise<ConformanceNote> => {
        const note = (await readNotes()).find(row => row.title === title);
        if (!note) throw new Error(`没有标题是「${title}」的笔记`);
        return note;
      };
      const rename = async (from: string, to: string): Promise<void> => {
        const note = await noteOf(from);
        note.title = to;
        await note.save();
      };
      /** 激活修订号每切一次都推进，不参与比对 */
      const snapshot = async () => {
        const status = { ...(await database.workingTree.status()), activationRevision: undefined };
        const { entries } = await database.workingTree.diff();
        return {
          status,
          entries: [...entries].sort((left, right) => left.entityId.localeCompare(right.entityId)),
          titles: (await readNotes()).map(({ title }) => title).sort()
        };
      };

      await create('都改');
      await create('只在 B 删');
      const committed = await database.workingTree.commit('公共', await commitOptionsOf(database));
      expect(committed.ok).toBe(true);
      const a = (await database.workingTree.status()).branchId;
      const b = 'conformance-both-dirty';
      await database.versionManager.createBranch(b);

      await rename('都改', 'A 改的');
      await create('A 新建的');
      const onA = await snapshot();
      expect(onA).toMatchObject({
        status: { branchId: a, entryCount: 2 },
        titles: ['A 改的', 'A 新建的', '只在 B 删'].sort()
      });

      await database.versionManager.switchBranch(b);
      expect(await snapshot()).toMatchObject({
        status: { branchId: b, entryCount: 0 },
        titles: ['都改', '只在 B 删'].sort()
      });
      await rename('都改', 'B 改的');
      await (await noteOf('只在 B 删')).remove();
      const onB = await snapshot();
      expect(onB).toMatchObject({ status: { branchId: b, entryCount: 2 }, titles: ['B 改的'] });

      await database.versionManager.switchBranch(a);
      expect(await snapshot()).toEqual(onA);
      await database.versionManager.switchBranch(b);
      expect(await snapshot()).toEqual(onB);
    });
  });

  describe(`[${context.name}] 工作树状态流与分支汇总（US-330）`, () => {
    let database: AiaoRx;
    let subscription: Subscription | undefined;
    let pushed: WorkingTreeLiveStatus[];

    beforeEach(async () => {
      database = await context.createDatabase();
      pushed = [];
    });

    afterEach(() => subscription?.unsubscribe());

    const saveNote = async (rx: AiaoRx, title: string): Promise<ConformanceNote> => {
      const note = rx.entityManager.instantiate(ConformanceNote, { title, body: null });
      await note.save();
      return note;
    };
    const commitAll = async (rx: AiaoRx, message: string): Promise<string> => {
      const result = await rx.workingTree.commit(message, await commitOptionsOf(rx));
      if (!result.ok) throw new Error(`提交 ${message} 没有落库`);
      return result.commitId;
    };
    const subscribe = (): void => {
      subscription = database.workingTree.status$.subscribe(value => pushed.push(value));
    };
    /** 等状态流推到与此刻 `status()` 一致的一份，并且未提交条数是 `entryCount`。 */
    const expectPushedMatchesStatus = async (entryCount: number): Promise<void> => {
      await expect.poll(() => pushed.at(-1)?.entryCount, POLL).toBe(entryCount);
      const status = await database.workingTree.status();
      await expect.poll(() => withoutByEntity(pushed.at(-1)!), POLL).toEqual(status);
    };
    const reachableIds = async (rx: AiaoRx): Promise<Set<string>> =>
      new Set((await rx.workingTree.listCommits()).entries.map(entry => entry.commitId));

    it('AC#1 保存、撤销、放弃、导入、切分支之后各推一份，未提交条数与 status() 一致', async () => {
      subscribe();
      await expectPushedMatchesStatus(0);

      await saveNote(database, '第一条');
      await expectPushedMatchesStatus(1);
      expect(pushed.at(-1)!.byEntity).toEqual([
        { namespace: getEntityMetadata(ConformanceNote).namespace, entity: 'ConformanceNote', count: 1 }
      ]);

      await database.versionManager.history().undo();
      await expectPushedMatchesStatus(0);

      await saveNote(database, '第二条');
      await expectPushedMatchesStatus(1);
      const status = await database.workingTree.status();
      await database.workingTree.discard({
        expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
        expectedHeadRevision: status.headRevision,
        expectedWorkingTreeRevision: status.workingTreeRevision
      });
      await expectPushedMatchesStatus(0);

      await saveNote(database, '切过去之前');
      await expectPushedMatchesStatus(1);
      await database.versionManager.createBranch('conformance-stream');
      await database.versionManager.switchBranch('conformance-stream');
      await expect.poll(() => pushed.at(-1)?.branchId, POLL).toBe('conformance-stream');
      await expectPushedMatchesStatus((await database.workingTree.status()).entryCount);

      const device = await context.createDatabase();
      await saveNote(device, '远端');
      await commitAll(device, '远端提交');
      const { commits } = await device.workingTree.exportCommits();
      const before = pushed.length;
      await database.versionManager.switchBranch(status.branchId);
      await database.workingTree.discard(await commitOptionsOf(database));
      const imported = await database.workingTree.importCommits(commits, await commitOptionsOf(database));
      expect(imported.ok).toBe(true);
      await expect.poll(() => pushed.length, POLL).toBeGreaterThan(before);
      await expect
        .poll(() => pushed.at(-1)?.headRevision, POLL)
        .toBe((await database.workingTree.status()).headRevision);
      await expectPushedMatchesStatus(0);
    });

    it('AC#3 分支汇总：头与未提交条数与逐条 status() 一致，领先落后与可达集合一致', async () => {
      const base = (await database.workingTree.status()).branchId;
      await saveNote(database, '公共');
      await commitAll(database, '公共');
      await database.versionManager.createBranch('conformance-ahead');
      await database.versionManager.createBranch('conformance-dirty');
      await saveNote(database, '主干独有');
      await commitAll(database, '主干独有');
      await saveNote(database, '主干未提交');

      await database.versionManager.switchBranch('conformance-ahead');
      await saveNote(database, '分支一');
      await commitAll(database, '分支一');
      await saveNote(database, '分支二');
      await commitAll(database, '分支二');
      await database.versionManager.switchBranch('conformance-dirty');
      await saveNote(database, '只改不提交');
      await saveNote(database, '再改一条');

      const summary = await database.workingTree.branchSummary(base);
      expect(summary.baseBranchId).toBe(base);
      const baseReachable = await (async () => {
        await database.versionManager.switchBranch(base);
        return reachableIds(database);
      })();
      for (const entry of summary.branches) {
        await database.versionManager.switchBranch(entry.branchId);
        const status = await database.workingTree.status();
        const log = await database.workingTree.listCommits();
        const reachable = await reachableIds(database);
        expect(entry.entryCount, entry.branchId).toBe(status.entryCount);
        expect(entry.headRevision, entry.branchId).toBe(status.headRevision);
        expect(entry.headCommitId, entry.branchId).toBe(log.headCommitId);
        expect(entry.ahead, entry.branchId).toBe([...reachable].filter(id => !baseReachable.has(id)).length);
        expect(entry.behind, entry.branchId).toBe([...baseReachable].filter(id => !reachable.has(id)).length);
      }
      const byId = new Map(summary.branches.map(entry => [entry.branchId, entry]));
      expect(byId.get('conformance-ahead')).toMatchObject({ ahead: 2, behind: 1, entryCount: 0 });
      expect(byId.get('conformance-dirty')).toMatchObject({ ahead: 0, behind: 1, entryCount: 2 });
      expect(byId.get(base)).toMatchObject({ ahead: 0, behind: 0, entryCount: 1 });
      await expect(database.workingTree.branchSummary('conformance-missing')).rejects.toThrow(/不存在/);
    });
  });
};
