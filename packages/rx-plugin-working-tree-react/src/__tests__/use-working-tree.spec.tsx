/**
 * `useWorkingTree` —— React 侧（T087）。
 *
 * @remarks
 * 与 `packages/rx-plugin-working-tree-angular/src/__tests__/use-working-tree.spec.ts`、
 * `packages/rx-plugin-working-tree-vue/src/__tests__/use-working-tree.spec.ts` **逐条对齐**：同名方法、同名
 * 状态字段、同一组相位、同一份「哪些结果算 empty」的答案、无 provider 时同样抛错。
 * 只有容器形态不同 —— React 是渲染快照，Angular 是 `Signal`，Vue 是 `ComputedRef`。
 *
 * 断言打在**真的** `createWorkingTreeCommands` 接出来的状态机上，桩只桩到
 * `AiaoRx.workingTree` 那一层：这一层要证明的是「界面看到的相位对不对」，而不是
 * 「有没有人喊了一声 commit」。桩用手控的 deferred 而不是立即 resolve 的 promise，
 * 否则 `loading` 相位在断言之前就已经过去了 —— 而 §4 要求的正是它可观测。
 *
 * **本文件覆盖 tri-framework-api.md §3 清单十项，十项到齐。** `restore()` / `restoreSession()`
 * 由 T110 接到本端；最后一项 `switchBranch` 的 `WorkingTreeSwitchBranchOptions` 由 T123 接上 ——
 * 它的桩落在 `AiaoRx.versionManager` 而不是 `workingTree`（contracts/core-api.md §6 把它钉在
 * `VersionManager` 上），三端入口因此都改成收整个库。末尾的清单守卫把这件事写成断言而不是
 * 注释：哪一项现在该在、哪一项现在不该在，都由 `deliveredIn` 一列说了算 —— `switchBranch`
 * 那一行今天就是被它逼着从「不该有」翻成「该有」的，而不是被想起来的。
 *
 * **载荷与桩在 `@aiao/rx-plugin-working-tree/testing`。** 三端断言的是同一份契约，那份契约的
 * 形状就只该有一处：核心里改一个字段名时三端一起红，而不是漏掉的那一端继续拿一份过期载荷
 * 去调用一个什么都不校验的桩。留在本文件里的是三端**真正**不同的那一半 —— 容器形态与挂载
 * 方式。
 */
import type { AiaoRx } from '@aiao/rx';
import {
  CommitValidationError,
  WorkingTreeDirtyError,
  type CommitExportPage,
  type CommitImportResult,
  type CommitResult,
  type WorkingTreeRestoreResult,
  type WorkingTreeStatus,
  type WorkingTreeSwitchBranchOptions
} from '@aiao/rx-plugin-working-tree';
import {
  BRANCH_COMPARISON,
  BRANCH_SUMMARY,
  branchWith,
  createWorkingTreeHookStubs,
  CREDENTIALS,
  deferred,
  diffWith,
  exportWith,
  IMPORT_OK,
  IMPORT_RECORD,
  logWith,
  REJECTED_IMPORTS,
  REJECTED_RESTORES,
  RESTORE_OK,
  RESTORE_TARGET,
  sessionWith,
  statusWith
} from '@aiao/rx-plugin-working-tree/testing';
import { AiaoRxProvider } from '@aiao/rx-react';
import { act, cleanup, renderHook, type RenderHookResult } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useWorkingTree, type WorkingTreeResource } from '../use-working-tree.js';

const renderWithProvider = (rx: AiaoRx): RenderHookResult<WorkingTreeResource, unknown> =>
  renderHook(() => useWorkingTree(), {
    wrapper: ({ children }) => <AiaoRxProvider db={rx}>{children}</AiaoRxProvider>
  });

const createFixture = () => {
  const { workingTree, versionManager, rx } = createWorkingTreeHookStubs();
  const rendered = renderWithProvider(rx);
  // 方法引用跨 render 稳定，状态字段不稳定 —— 读状态必须每次重新取 `result.current`。
  return { workingTree, versionManager, tree: () => rendered.result.current };
};

/** 让已经 resolve 的微任务跑完；不做真实计时。 */
const flush = () => act(async () => undefined);

/** 取出资源上的**方法**那一半；状态字段一律以 `State` 结尾，按后缀分开就够。 */
const commandsOf = (resource: WorkingTreeResource): Record<string, unknown> =>
  Object.fromEntries(Object.entries(resource).filter(([key]) => !key.endsWith('State')));

afterEach(cleanup);

describe('useWorkingTree：初始状态', () => {
  // 挂上去就去读库，会让每个用到这个入口的组件在挂载时各发一轮查询，
  // 而其中大多数只是想拿到 commit() 这个方法。
  it('二十二格全是 idle，创建入口本身一次 IO 都不发', () => {
    const { workingTree, tree } = createFixture();

    expect([
      tree().isEnabledState.phase,
      tree().enableState.phase,
      tree().enableIfEmptyState.phase,
      tree().statusState.phase,
      tree().diffState.phase,
      tree().listCommitsState.phase,
      tree().commitChangesState.phase,
      tree().commitState.phase,
      tree().discardState.phase,
      tree().restoreState.phase,
      tree().restoreSessionState.phase,
      tree().switchBranchState.phase,
      tree().checkBranchFromCommitState.phase,
      tree().createBranchFromCommitState.phase,
      tree().importCommitsState.phase,
      tree().exportCommitsState.phase,
      tree().createBranchState.phase,
      tree().removeBranchState.phase,
      tree().compareBranchesState.phase,
      tree().branchesState.phase,
      tree().branchSummaryState.phase,
      tree().importCommitsToBranchState.phase
    ]).toEqual(Array.from({ length: 22 }, () => 'idle'));
    expect(workingTree.status).not.toHaveBeenCalled();
    expect(workingTree.isEnabled).not.toHaveBeenCalled();
  });
});

describe('useWorkingTree：loading 可观测（§4）', () => {
  it('命令发出后、结果回来之前，那一格是 loading', async () => {
    const { workingTree, tree } = createFixture();
    const pending = deferred<boolean>();
    workingTree.isEnabled.mockReturnValue(pending.promise);

    let running!: Promise<boolean>;
    act(() => void (running = tree().isEnabled()));
    expect(tree().isEnabledState.phase).toBe('loading');

    await act(async () => {
      pending.resolve(true);
      await running;
    });
    expect(tree().isEnabledState).toEqual({ phase: 'success', value: true });
  });

  it('提交期间不静默：commitState 先进 loading', async () => {
    const { workingTree, tree } = createFixture();
    const pending = deferred<CommitResult>();
    workingTree.commit.mockReturnValue(pending.promise);

    let running!: Promise<CommitResult>;
    act(() => void (running = tree().commit('第一次提交', { ...CREDENTIALS, authorId: 'alice', operationId: 'op-1' })));
    expect(tree().commitState.phase).toBe('loading');

    await act(async () => {
      pending.resolve({ ok: true, commitId: 'commit-1', changeSetCount: 2, headRevision: 3 });
      await running;
    });
    expect(tree().commitState.phase).toBe('success');
  });

  it('按上限拆分提交（US-324）：commit 原样带上 limit，结果里的 batches 原样交回', async () => {
    const { workingTree, tree } = createFixture();
    const batches: CommitResult = {
      ok: true,
      commitId: 'commit-2',
      changeSetCount: 5,
      headRevision: 4,
      batches: [
        { commitId: 'commit-1', changeSetCount: 3 },
        { commitId: 'commit-2', changeSetCount: 2 }
      ]
    };
    workingTree.commit.mockResolvedValue(batches);
    const options = { ...CREDENTIALS, authorId: 'alice', operationId: 'op-batches', limit: { maxEntries: 3 } };

    let result!: CommitResult;
    await act(async () => {
      result = await tree().commit('分批提交', options);
    });

    expect(workingTree.commit).toHaveBeenCalledWith('分批提交', options);
    expect(result).toEqual(batches);
    expect(tree().commitState).toEqual({ phase: 'success', value: batches });
  });

  // 恢复是这十项里最慢的一个：整个 commit 的单元要一条条物化写回工作树。这一格在结果回来之前
  // 不出声的话，用户看到的是一个按下去毫无反应、几百毫秒后突然变脏的面板。
  it('恢复期间不静默：restoreState 先进 loading', async () => {
    const { workingTree, tree } = createFixture();
    const pending = deferred<WorkingTreeRestoreResult>();
    workingTree.restore.mockReturnValue(pending.promise);

    let running!: Promise<WorkingTreeRestoreResult>;
    act(() => void (running = tree().restore(RESTORE_TARGET, CREDENTIALS)));
    expect(tree().restoreState.phase).toBe('loading');

    await act(async () => {
      pending.resolve(RESTORE_OK);
      await running;
    });
    expect(tree().restoreState.phase).toBe('success');
  });

  // 切分支要把目标分支的整段历史重放一遍。这一格在结果回来之前不出声的话，用户看到的是一个
  // 按下去毫无反应的分支下拉框 —— 而他多半会再点一次，于是两次切换叠在一起。
  it('切换期间不静默：switchBranchState 先进 loading', async () => {
    const { versionManager, tree } = createFixture();
    const pending = deferred<void>();
    versionManager.switchBranch.mockReturnValue(pending.promise);

    let running!: Promise<void>;
    act(() => void (running = tree().switchBranch('feature')));
    expect(tree().switchBranchState.phase).toBe('loading');

    await act(async () => {
      pending.resolve();
      await running;
    });
    expect(tree().switchBranchState.phase).toBe('success');
  });
});

describe('useWorkingTree：查询的 empty 相位（§4）', () => {
  it('干净工作树的 status 落在 empty，并且带着那份 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.status.mockResolvedValue(statusWith(0));

    await act(async () => void (await tree().status()));

    expect(tree().statusState).toEqual({ phase: 'empty', value: statusWith(0) });
  });

  it('有未提交变更时 status 落在 success', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.status.mockResolvedValue(statusWith(3));

    await act(async () => void (await tree().status()));

    expect(tree().statusState.phase).toBe('success');
  });

  it('零条目的 diff 落在 empty，有条目落在 success', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.diff.mockResolvedValue(diffWith(0));
    await act(async () => void (await tree().diff()));
    expect(tree().diffState.phase).toBe('empty');

    workingTree.diff.mockResolvedValue(diffWith(2));
    await act(async () => void (await tree().diff()));
    expect(tree().diffState.phase).toBe('success');
  });

  it('没有历史的 listCommits 落在 empty', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.listCommits.mockResolvedValue(logWith(0));

    await act(async () => void (await tree().listCommits()));

    expect(tree().listCommitsState).toEqual({ phase: 'empty', value: logWith(0) });
  });

  it('没有未结束会话时 restoreSession 落在 empty，并且照样带着那个 null', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.restoreSession.mockResolvedValue(null);

    await act(async () => void (await tree().restoreSession()));

    expect(tree().restoreSessionState).toEqual({ phase: 'empty', value: null });
  });

  // 空问的是「这一行在不在」，不是「它健不健康」：conflicted 的会话仍占着 activeKey 的唯一索引、
  // 仍拦着下一次 restore，按不健康算成空的话，它会在面板上凭空消失，而库里它还在。
  it('conflicted 的会话落在 success，不因为「不健康」被算成空', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.restoreSession.mockResolvedValue(sessionWith('conflicted'));

    await act(async () => void (await tree().restoreSession()));

    expect(tree().restoreSessionState).toEqual({ phase: 'success', value: sessionWith('conflicted') });
  });
});

describe('useWorkingTree：不给无 empty 语义的命令伪造 empty（§4）', () => {
  // 零未提交变更不是「空」，是一次什么都没发生的提交；用户按了按钮必须听到回音。
  it('零变更的 commit 落在 error 并把 empty_commit 原样抛出，不是 empty', async () => {
    const { workingTree, tree } = createFixture();
    const failure = new CommitValidationError('empty_commit', 'normal');
    workingTree.commit.mockRejectedValue(failure);

    await act(async () => {
      await expect(
        tree().commit('没东西可提交', { ...CREDENTIALS, authorId: 'alice', operationId: 'op-2' })
      ).rejects.toBe(failure);
    });

    const phases: readonly string[] = [tree().commitState.phase];
    expect(phases).toEqual(['error']);
    expect(phases).not.toContain('empty');
  });

  it('discard 的 0 条是 no-op 结果，落在 success 而不是 empty', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.discard.mockResolvedValue({ ok: true, discardedCount: 0, workingTreeRevision: 3 });

    await act(async () => void (await tree().discard(CREDENTIALS)));

    expect(tree().discardState).toEqual({
      phase: 'success',
      value: { ok: true, discardedCount: 0, workingTreeRevision: 3 }
    });
  });

  // CommitConflict 是可重试的返回值，不是崩溃（§4）：调用成功了，结果是 ok:false。
  it('CommitConflict 落在 success，不翻译成 error', async () => {
    const { workingTree, tree } = createFixture();
    const conflicted: CommitResult = {
      ok: false,
      conflict: { kind: 'head_revision', expected: 2, actual: 3, branchId: 'main' }
    };
    workingTree.commit.mockResolvedValue(conflicted);

    let result!: CommitResult;
    await act(async () => {
      result = await tree().commit('并发提交', { ...CREDENTIALS, authorId: 'alice', operationId: 'op-3' });
    });

    expect(result).toBe(conflicted);
    expect(tree().commitState).toEqual({ phase: 'success', value: conflicted });
  });

  // 五个被拒成因都是一次**成功调用**的结果：脏工作树与不兼容要用户去处理，不可达与只在侧枝上是问错了节点，
  // 冲突要重来一次 —— 五者都不是崩溃，也都不是空。五种全测而不是挑一种代表：带载荷的只有其中
  // 两个分支，而界面要显示的恰恰是那两份载荷。
  it.each(REJECTED_RESTORES)('restore 被拒（$reason）落在 success，载荷原样带着', async rejected => {
    const { workingTree, tree } = createFixture();
    workingTree.restore.mockResolvedValue(rejected);

    let result!: WorkingTreeRestoreResult;
    await act(async () => {
      result = await tree().restore(RESTORE_TARGET, CREDENTIALS);
    });

    expect(result).toEqual(rejected);
    expect(tree().restoreState).toEqual({ phase: 'success', value: rejected });
  });

  // 与 discard 的 0 条同理：什么都没写，不等于「没有结果」。
  it('restore 的 restoredCount 为 0 是 no-op 结果，落在 success 而不是 empty', async () => {
    const { workingTree, tree } = createFixture();
    const noop = {
      ok: true,
      restoredCount: 0,
      sessionId: null,
      workingTreeRevision: 3
    } satisfies WorkingTreeRestoreResult;
    workingTree.restore.mockResolvedValue(noop);

    await act(async () => void (await tree().restore(RESTORE_TARGET, CREDENTIALS)));

    expect(tree().restoreState).toEqual({ phase: 'success', value: noop });
  });

  // 切到当前分支什么都没发生，但那是一次**成功**的切换，不是「没有结果」：画成 empty 的话，
  // 界面会给一次完全正常的操作渲染一块「暂无数据」。
  it('切到当前分支是成功的 no-op，落在 success 而不是 empty', async () => {
    const { tree } = createFixture();

    await act(async () => void (await tree().switchBranch('main')));

    expect(tree().switchBranchState).toEqual({ phase: 'success', value: undefined });
  });

  // 与 restore 的五个被拒成因正好相反：`requireClean` 撞上脏工作树时分支**根本没切**，
  // 没有任何结果可交给调用方。翻成返回值的话，`await tree.switchBranch(...)` 之后那行
  // 「已经切过去了」的代码会照跑。
  it('requireClean 撞上脏工作树时落在 error，并把 WorkingTreeDirtyError 原样抛出', async () => {
    const { versionManager, tree } = createFixture();
    const failure = new WorkingTreeDirtyError('main', 2);
    versionManager.switchBranch.mockRejectedValue(failure);

    await act(async () => {
      await expect(tree().switchBranch('feature', { requireClean: true })).rejects.toBe(failure);
    });

    expect(tree().switchBranchState).toEqual({ phase: 'error', error: failure });
  });
});

describe('useWorkingTree：改动之后 status 自己跟上', () => {
  // 工作树没有变更流：不重读的话，用户刚提交完，面板上仍写着「3 条未提交变更」。
  it('一次成功的 commit 之后重读 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.status.mockResolvedValue(statusWith(3));
    await act(async () => void (await tree().status()));
    expect(tree().statusState.phase).toBe('success');

    workingTree.commit.mockResolvedValue({ ok: true, commitId: 'c-1', changeSetCount: 3, headRevision: 3 });
    workingTree.status.mockResolvedValue(statusWith(0));
    await act(
      async () => void (await tree().commit('提交', { ...CREDENTIALS, authorId: 'alice', operationId: 'op-4' }))
    );
    await flush();

    expect(tree().statusState.phase).toBe('empty');
  });

  it('一次成功的 discard 之后重读 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.discard.mockResolvedValue({ ok: true, discardedCount: 3, workingTreeRevision: 4 });
    workingTree.status.mockResolvedValue(statusWith(0));

    await act(async () => void (await tree().discard(CREDENTIALS)));
    await flush();

    expect(workingTree.status).toHaveBeenCalledTimes(1);
    expect(tree().statusState.phase).toBe('empty');
  });

  // 提交本身成功了，就不该因为顺带的那次重读失败而在调用方那里变成失败。
  it('重读失败只落在 statusState，不把成功的 commit 变成失败', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.commit.mockResolvedValue({ ok: true, commitId: 'c-2', changeSetCount: 1, headRevision: 3 });
    workingTree.status.mockRejectedValue(new Error('连接断了'));

    await act(async () => {
      await expect(
        tree().commit('提交', { ...CREDENTIALS, authorId: 'alice', operationId: 'op-5' })
      ).resolves.toMatchObject({ ok: true });
    });
    expect(tree().statusState.phase).toBe('error');
    expect(tree().commitState.phase).toBe('success');
  });

  // 恢复刚把一整个 commit 的单元写回工作树；不重读的话，面板上仍写着「没有未提交改动」。
  it('一次成功的 restore 之后重读 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.restore.mockResolvedValue(RESTORE_OK);
    workingTree.status.mockResolvedValue(statusWith(3));

    await act(async () => void (await tree().restore(RESTORE_TARGET, CREDENTIALS)));
    await flush();

    expect(workingTree.status).toHaveBeenCalledTimes(1);
    expect(tree().statusState.phase).toBe('success');
  });

  // 被拒也要重读：`dirty_working_tree` 说的正是面板上那句「没有未提交改动」已经不成立 ——
  // 恰恰是被拒的时候，那份摘要最不可信。
  it('restore 被拒之后照样重读 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.restore.mockResolvedValue({ ok: false, reason: 'dirty_working_tree' });
    workingTree.status.mockResolvedValue(statusWith(2));

    await act(async () => void (await tree().restore(RESTORE_TARGET, CREDENTIALS)));
    await flush();

    expect(workingTree.status).toHaveBeenCalledTimes(1);
    expect(tree().statusState.phase).toBe('success');
  });

  // 刚建的那个 sessionId 已经在返回值里，而「这个会话还成不成立」的唯一出口是 status() 的
  // restoring / conflicted 两位 —— 上一行刚重读过。多发一轮查询换不来任何新判据。
  it('restore 之后不顺手重读会话，restoreSessionState 停在 idle', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.restore.mockResolvedValue(RESTORE_OK);

    await act(async () => void (await tree().restore(RESTORE_TARGET, CREDENTIALS)));
    await flush();

    expect(workingTree.restoreSession).not.toHaveBeenCalled();
    expect(tree().restoreSessionState.phase).toBe('idle');
  });

  // 切过去之后那份摘要属于**另一条**分支：条目数、三个捕获位、restoring 位全是旧分支的。
  // 不重读的话，用户切到一条干净分支后仍看着「3 条未提交变更」。
  it('一次成功的 switchBranch 之后重读 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.status.mockResolvedValue(statusWith(3));
    await act(async () => void (await tree().status()));
    expect(tree().statusState.phase).toBe('success');

    workingTree.status.mockResolvedValue(statusWith(0));
    await act(async () => void (await tree().switchBranch('feature')));
    await flush();

    expect(workingTree.status).toHaveBeenCalledTimes(2);
    expect(tree().statusState.phase).toBe('empty');
  });

  // 被拒时分支没切，面板上那份摘要仍然属于当前分支：重读只会把同一份再取一遍。
  it('switchBranch 被拒之后不重读 status', async () => {
    const { versionManager, workingTree, tree } = createFixture();
    versionManager.switchBranch.mockRejectedValue(new WorkingTreeDirtyError('main', 2));

    await act(async () => {
      await expect(tree().switchBranch('feature', { requireClean: true })).rejects.toThrow();
    });
    await flush();

    expect(workingTree.status).not.toHaveBeenCalled();
  });
});

describe('useWorkingTree：没有 provider', () => {
  // 没有库就没有工作树可言。返回一份「一切干净」的默认值会把「入口没接上」
  // 伪装成「没有未提交变更」，恰好是最需要出声的时候不出声。
  it('抛错，不返回伪造的干净态', () => {
    expect(() => renderHook(() => useWorkingTree())).toThrow(/No AiaoRX instance found/);
  });
});

describe('useWorkingTree：导入与导出远端提交（US-319 AC#9）', () => {
  // 入参原样交给核心：批次与三个捕获位一个字段都不改写——本端替调用方补一个「内部读的 revision」，HEAD 的 CAS 就永远命中
  it('importCommits 的两个实参原样传给核心，成功落在 success，返回值与核心那一份是同一个', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.importCommits.mockResolvedValue(IMPORT_OK);

    let result!: CommitImportResult;
    await act(async () => {
      result = await tree().importCommits([IMPORT_RECORD], CREDENTIALS);
    });

    expect(workingTree.importCommits).toHaveBeenCalledWith([IMPORT_RECORD], CREDENTIALS);
    expect(result).toBe(IMPORT_OK);
    expect(tree().importCommitsState).toEqual({ phase: 'success', value: IMPORT_OK });
  });

  it('导入期间不静默：importCommitsState 先进 loading', async () => {
    const { workingTree, tree } = createFixture();
    const pending = deferred<CommitImportResult>();
    workingTree.importCommits.mockReturnValue(pending.promise);

    let running!: Promise<CommitImportResult>;
    act(() => void (running = tree().importCommits([IMPORT_RECORD], CREDENTIALS)));
    expect(tree().importCommitsState.phase).toBe('loading');

    await act(async () => {
      pending.resolve(IMPORT_OK);
      await running;
    });
    expect(tree().importCommitsState.phase).toBe('success');
  });

  // 被拒的十种成因都是一次**成功调用**的结果：不是快进要先上传，指纹不符要服务端重发，前像对不上要服务端按本机的数据重算增量——都不是崩溃，也都不是空
  it.each(REJECTED_IMPORTS)('importCommits 被拒（$reason）落在 success，载荷原样带着', async rejected => {
    const { workingTree, tree } = createFixture();
    workingTree.importCommits.mockResolvedValue(rejected);

    let result!: CommitImportResult;
    await act(async () => {
      result = await tree().importCommits([IMPORT_RECORD], CREDENTIALS);
    });

    expect(result).toEqual(rejected);
    expect(tree().importCommitsState).toEqual({ phase: 'success', value: rejected });
  });

  // 成功是 HEAD 刚快进过（headRevision 换了），被拒的成因里 conflict / dirty_working_tree 都在说面板上那份摘要已经过期
  it('导入之后无论成败都重读 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.importCommits.mockResolvedValueOnce(IMPORT_OK).mockResolvedValueOnce(REJECTED_IMPORTS[0]);
    workingTree.status.mockResolvedValue(statusWith(0));

    await act(async () => void (await tree().importCommits([IMPORT_RECORD], CREDENTIALS)));
    await act(async () => void (await tree().importCommits([IMPORT_RECORD], CREDENTIALS)));
    await flush();

    expect(workingTree.status).toHaveBeenCalledTimes(2);
    expect(tree().statusState.phase).toBe('empty');
  });

  // 抛出来的（能力未启用、提交图损坏、加密列里的明文）一个字节都没写：status 保持原样，错误原样往上抛
  it('导入抛错落在 error 并原样抛出，不重读 status', async () => {
    const { workingTree, tree } = createFixture();
    const failure = new Error('提交图已损坏');
    workingTree.importCommits.mockRejectedValue(failure);

    let caught: unknown;
    await act(async () => {
      caught = await tree()
        .importCommits([IMPORT_RECORD], CREDENTIALS)
        .catch((error: unknown) => error);
    });

    expect(caught).toBe(failure);
    expect(tree().importCommitsState).toEqual({ phase: 'error', error: failure });
    expect(workingTree.status).not.toHaveBeenCalled();
  });

  // 导出是查询：那个提交之后没有新提交是「有语义的空」，上传逻辑据此跳过一轮；空页照样带着 HEAD 与修订号
  it('exportCommits 的选项原样传给核心；空页落在 empty 并带着那一页，有提交落在 success', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.exportCommits.mockResolvedValueOnce(exportWith(0)).mockResolvedValueOnce(exportWith(2));

    await act(async () => void (await tree().exportCommits({ afterCommitId: 'commit-1' })));
    expect(tree().exportCommitsState).toEqual({ phase: 'empty', value: exportWith(0) });

    let page!: CommitExportPage;
    await act(async () => {
      page = await tree().exportCommits();
    });

    expect(workingTree.exportCommits).toHaveBeenNthCalledWith(1, { afterCommitId: 'commit-1' });
    expect(workingTree.exportCommits).toHaveBeenNthCalledWith(2, undefined);
    expect(page.commits).toHaveLength(2);
    expect(tree().exportCommitsState.phase).toBe('success');
    // 导出只读：不改工作树，不该顺手重读 status
    expect(workingTree.status).not.toHaveBeenCalled();
  });
});

describe('tri-framework-api.md §3 清单守卫', () => {
  // 清单原有十二项，US-314 阶段 A 又补两项，US-319 再补导入与导出两项，US-106 再补建、删、对比分支与分支列表四项，US-330 再补分支汇总一项，US-332 再补导入到非激活分支一项，二十二项到齐：`deliveredIn` 从此只是出处，不再是开关。表保留而不是删掉——
  // 它现在守的是反方向的那件事：任何一项被摘掉（重构时顺手改了返回值、某端漏接一次）
  // 都会在这里当场红，而不是等到另外两端的用户先发现分歧。
  // `switchBranch` 那一行今天从「不该有」翻成「该有」，靠的就是这条断言先红。
  const CHECKLIST = [
    { member: 'isEnabled', deliveredIn: 'phase-c' },
    { member: 'enable', deliveredIn: 'phase-c' },
    { member: 'enableIfEmpty', deliveredIn: 'auto-enable' },
    { member: 'status', deliveredIn: 'phase-c' },
    { member: 'statusState', deliveredIn: 'phase-c' },
    { member: 'diff', deliveredIn: 'phase-c' },
    { member: 'commit', deliveredIn: 'phase-c' },
    { member: 'discard', deliveredIn: 'phase-c' },
    { member: 'listCommits', deliveredIn: 'phase-c' },
    { member: 'restore', deliveredIn: 'T110' },
    { member: 'restoreSession', deliveredIn: 'T110' },
    { member: 'switchBranch', deliveredIn: 'T123' },
    { member: 'checkBranchFromCommit', deliveredIn: 'US-314' },
    { member: 'createBranchFromCommit', deliveredIn: 'US-314' },
    { member: 'importCommits', deliveredIn: 'US-319' },
    { member: 'exportCommits', deliveredIn: 'US-319' },
    { member: 'createBranch', deliveredIn: 'US-106' },
    { member: 'removeBranch', deliveredIn: 'US-106' },
    { member: 'compareBranches', deliveredIn: 'US-106' },
    { member: 'listBranches', deliveredIn: 'US-106' },
    { member: 'branchesState', deliveredIn: 'US-106' },
    { member: 'branchSummary', deliveredIn: 'US-330' },
    { member: 'branchSummaryState', deliveredIn: 'US-330' },
    { member: 'importCommitsToBranch', deliveredIn: 'US-332' },
    { member: 'importCommitsToBranchState', deliveredIn: 'US-332' }
  ] as const;

  it.each(CHECKLIST)('$member 由 $deliveredIn 交付', ({ member }) => {
    const { tree } = createFixture();

    expect(member in tree()).toBe(true);
  });

  it('二十二格状态与核心那一份同名同数', () => {
    const { tree } = createFixture();

    expect(
      Object.keys(tree())
        .filter(key => key.endsWith('State'))
        .sort()
    ).toEqual([
      'branchSummaryState',
      'branchesState',
      'checkBranchFromCommitState',
      'commitChangesState',
      'commitState',
      'compareBranchesState',
      'createBranchFromCommitState',
      'createBranchState',
      'diffState',
      'discardState',
      'enableIfEmptyState',
      'enableState',
      'exportCommitsState',
      'importCommitsState',
      'importCommitsToBranchState',
      'isEnabledState',
      'listCommitsState',
      'removeBranchState',
      'restoreSessionState',
      'restoreState',
      'statusState',
      'switchBranchState'
    ]);
  });

  // 「方法引用跨 render 稳定」是 `use-working-tree.ts` 的 TSDoc 明文写下的契约，消费者会照着
  // 把这些方法放进 `useEffect` / `useMemo` 的依赖数组。没有这条断言的话，摘掉那两个
  // `useMemo` / `useCallback`（或给依赖数组多塞一个每次 render 都换的值）本文件一条都不会红——
  // 红的是消费者那边一个永远重跑的 effect，而那时问题已经不在本包里了。
  it('二十二个方法的引用跨 render 稳定，状态字段则换新', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.status.mockResolvedValue(statusWith(1));
    const before = tree();
    const commandsBefore = commandsOf(before);

    await act(async () => void (await tree().status()));

    const after = tree();
    // 先确认这一轮真的重渲染过：状态字段没换新的话，下面那条「引用没变」是空过的。
    expect(after.statusState).not.toBe(before.statusState);
    expect(after).not.toBe(before);
    const drifted = Object.keys(commandsBefore).filter(name => commandsOf(after)[name] !== commandsBefore[name]);
    expect(drifted, '这些方法的引用在重渲染后换了新闭包').toEqual([]);
    // 二十二个方法一个不少地被比过——漏掉一半的话「全都稳定」这句话只覆盖了另一半。
    expect(Object.keys(commandsBefore)).toHaveLength(22);
  });

  // 第十项的清单文字是「`switchBranch` 的 `WorkingTreeSwitchBranchOptions`」——在场还不够，
  // 那份选项必须**原样**落到核心。本端替调用方补一个空对象的话，核心那条「一个条件都没提就
  // 一条语句都不发」的快路径会在每一次切换上白读一次 active 分支令牌。
  it('switchBranch 的第二参原样传给核心；不传就是不传', async () => {
    const { versionManager, tree } = createFixture();
    const options: WorkingTreeSwitchBranchOptions = { requireClean: true, expectedActivationRevision: 1 };

    await act(async () => void (await tree().switchBranch('feature', options)));
    await act(async () => void (await tree().switchBranch('main')));

    expect(versionManager.switchBranch).toHaveBeenNthCalledWith(1, 'feature', options);
    expect(versionManager.switchBranch).toHaveBeenNthCalledWith(2, 'main', undefined);
  });

  it('返回值类型不重定义核心类型，只换容器', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.status.mockResolvedValue(statusWith(1));

    let status!: WorkingTreeStatus;
    await act(async () => {
      status = await tree().status();
    });
    const resource: WorkingTreeResource = tree();

    expect(status.branchId).toBe('main');
    expect(resource.statusState.phase).toBe('success');
  });
});

describe('useWorkingTree：分支命令（US-106）', () => {
  it('createBranch 依次经过 loading 与 success，入参原样交给 VersionManager', async () => {
    const { versionManager, tree } = createFixture();
    const pending = deferred<ReturnType<typeof branchWith>>();
    versionManager.createBranch.mockReturnValue(pending.promise);

    const running = tree().createBranch('feature', 7);
    await flush();
    expect(tree().createBranchState.phase).toBe('loading');
    pending.resolve(branchWith('feature'));
    await act(async () => void (await running));
    await flush();

    expect(versionManager.createBranch).toHaveBeenCalledWith('feature', 7);
    expect(tree().createBranchState).toEqual({ phase: 'success', value: branchWith('feature') });
  });

  it('removeBranch 失败时错误进状态并原样抛给调用方', async () => {
    const { versionManager, tree } = createFixture();
    const failure = new Error('不能删当前分支');
    versionManager.removeBranch.mockRejectedValue(failure);

    await expect(tree().removeBranch('main')).rejects.toBe(failure);
    await flush();

    expect(tree().removeBranchState).toEqual({ phase: 'error', error: failure });
  });

  it('compareBranches 的结果就是 VersionManager.compareBranches() 的那一份', async () => {
    const { versionManager, tree } = createFixture();
    versionManager.compareBranches.mockResolvedValue(BRANCH_COMPARISON);

    await act(async () => void (await tree().compareBranches('main', 'feature')));
    await flush();

    expect(versionManager.compareBranches).toHaveBeenCalledWith('main', 'feature');
    expect(tree().compareBranchesState).toEqual({ phase: 'success', value: BRANCH_COMPARISON });
  });

  it('读过分支列表之后，建、删、切分支与导入之后列表各更新一次', async () => {
    const { versionManager, workingTree, tree } = createFixture();
    const ids = () => {
      const state = tree().branchesState;
      return state.phase === 'success' ? state.value.map(branch => branch.id) : [];
    };
    versionManager.createBranch.mockResolvedValue(branchWith('feature'));
    versionManager.removeBranch.mockResolvedValue(undefined);
    workingTree.importCommits.mockResolvedValue(IMPORT_OK);

    await act(async () => void (await tree().listBranches()));
    await flush();
    expect(ids()).toEqual(['main']);

    versionManager.listBranches.mockResolvedValue([branchWith('main'), branchWith('feature')]);
    await act(async () => void (await tree().createBranch('feature')));
    await flush();
    expect(ids()).toEqual(['main', 'feature']);

    versionManager.listBranches.mockResolvedValue([branchWith('main')]);
    await act(async () => void (await tree().removeBranch('feature')));
    await flush();
    expect(ids()).toEqual(['main']);

    await act(async () => void (await tree().switchBranch('main')));
    await act(async () => void (await tree().importCommits([IMPORT_RECORD], CREDENTIALS)));
    await flush();

    expect(versionManager.listBranches).toHaveBeenCalledTimes(5);
  });
});

describe('useWorkingTree：分支汇总（US-330）', () => {
  it('branchSummary 的基准原样交给核心，结果落在 success', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.branchSummary.mockResolvedValue(BRANCH_SUMMARY);

    await act(async () => void (await tree().branchSummary('main')));
    await flush();

    expect(workingTree.branchSummary).toHaveBeenCalledWith('main');
    expect(tree().branchSummaryState).toEqual({ phase: 'success', value: BRANCH_SUMMARY });
  });

  it('branchSummary 失败落在 error 并原样抛出', async () => {
    const { workingTree, tree } = createFixture();
    const failure = new Error('基准分支不存在');
    workingTree.branchSummary.mockRejectedValue(failure);

    await expect(tree().branchSummary('gone')).rejects.toBe(failure);
    await flush();

    expect(tree().branchSummaryState).toEqual({ phase: 'error', error: failure });
  });
});

describe('useWorkingTree：导入到非激活分支（US-332）', () => {
  it('importCommitsToBranch 的三个实参原样交给核心，结果落在 success，不重读当前分支的 status', async () => {
    const { workingTree, tree } = createFixture();
    workingTree.importCommitsToBranch.mockResolvedValue(IMPORT_OK);

    await act(
      async () => void (await tree().importCommitsToBranch('main', [IMPORT_RECORD], { expectedHeadRevision: 2 }))
    );
    await flush();

    expect(workingTree.importCommitsToBranch).toHaveBeenCalledWith('main', [IMPORT_RECORD], {
      expectedHeadRevision: 2
    });
    expect(tree().importCommitsToBranchState).toEqual({ phase: 'success', value: IMPORT_OK });
    expect(workingTree.status).not.toHaveBeenCalled();
  });

  it('目标分支被检出是结果不是异常，落在 success', async () => {
    const { workingTree, tree } = createFixture();
    const rejected = { ok: false, reason: 'branch_checked_out' } as const;
    workingTree.importCommitsToBranch.mockResolvedValue(rejected);

    await act(
      async () => void (await tree().importCommitsToBranch('work', [IMPORT_RECORD], { expectedHeadRevision: 0 }))
    );
    await flush();

    expect(tree().importCommitsToBranchState).toEqual({ phase: 'success', value: rejected });
  });
});

describe('useWorkingTree：从非激活分支的提交建分支（US-332）', () => {
  it('checkBranchFromCommit 与 createBranchFromCommit 的源分支原样交给核心，结果落在 success', async () => {
    const { workingTree, tree } = createFixture();
    const created = { ok: true, branch: branchWith('landed') } as const;
    workingTree.checkBranchFromCommit.mockResolvedValue({ ok: true });
    workingTree.createBranchFromCommit.mockResolvedValue(created);

    await act(async () => void (await tree().checkBranchFromCommit('c1', { sourceBranchId: 'main' })));
    await act(async () => void (await tree().createBranchFromCommit('landed', 'c1', { sourceBranchId: 'main' })));
    await flush();

    expect(workingTree.checkBranchFromCommit).toHaveBeenCalledWith('c1', { sourceBranchId: 'main' });
    expect(workingTree.createBranchFromCommit).toHaveBeenCalledWith('landed', 'c1', { sourceBranchId: 'main' });
    expect(tree().checkBranchFromCommitState).toEqual({ phase: 'success', value: { ok: true } });
    expect(tree().createBranchFromCommitState).toEqual({ phase: 'success', value: created });
  });
});
