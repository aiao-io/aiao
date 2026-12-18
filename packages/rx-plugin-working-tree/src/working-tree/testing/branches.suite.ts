/**
 * @fileoverview 分支命令与分支汇总的一致性套件：三端共用的命令层在真库上与 `VersionManager`、`status()` 读回的一致。
 *
 * @remarks
 * 命令层的接线（哪一格、谁之后重读）由本包的 `branch-commands.spec.ts` 用桩测；这里只问「真库上读回来的对不对」，
 * 由各适配器包的 `working-tree-commit-conformance.spec.ts` 调用（US-106 AC#2、AC#3）。
 *
 * @module @aiao/rx-plugin-working-tree/testing
 */

import type { AiaoRx, LocalAiaoRxAdapter, TransactionExecutor } from '@aiao/rx';
import { firstValueFrom } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { WORKING_TREE_INITIAL_ASYNC_STATES, type WorkingTreeAsyncStates } from '../async-state.js';
import { createWorkingTreeCommands, type WorkingTreeCommands } from '../working-tree-commands.js';
import { ConformanceNote } from './conformance-entities.js';
import type { WorkingTreeConformanceSuiteContext } from './suite-context.js';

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
};
