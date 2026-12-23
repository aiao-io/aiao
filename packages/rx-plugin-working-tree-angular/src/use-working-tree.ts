/**
 * @packageDocumentation
 * useWorkingTree Hook —— 工作树入口
 * 把「这个库启没启用、现在有多少未提交变更、改了什么、提交、丢弃、历史、把某个历史版本恢复
 * 回来」这些事接成 Angular signal，供 local-first 应用直接绑到模板上
 */
import { useAiaoRx } from '@aiao/rx-angular';
import {
  createWorkingTreeCommands,
  WORKING_TREE_INITIAL_ASYNC_STATES,
  type CommitBranchImportOptions,
  type CommitCapabilityInfo,
  type CommitChangeSetPage,
  type CommitExchangeRecord,
  type CommitExportOptions,
  type CommitExportPage,
  type CommitImportOptions,
  type CommitImportResult,
  type CommitLogOptions,
  type CommitLogPage,
  type CommitOptions,
  type CommitResult,
  type WorkingTreeAsyncStates,
  type WorkingTreeBranch,
  type WorkingTreeBranchComparison,
  type WorkingTreeBranchFromCommitCheck,
  type WorkingTreeBranchFromCommitOptions,
  type WorkingTreeBranchSummary,
  type WorkingTreeCommandState,
  type WorkingTreeCreateBranchFromCommitResult,
  type WorkingTreeDiff,
  type WorkingTreeDiffOptions,
  type WorkingTreeDiscardOptions,
  type WorkingTreeDiscardResult,
  type WorkingTreeEnableIfEmptyResult,
  type WorkingTreeQueryState,
  type WorkingTreeRestoreOptions,
  type WorkingTreeRestoreResult,
  type WorkingTreeRestoreSessionInfo,
  type WorkingTreeRestoreTarget,
  type WorkingTreeStatus,
  type WorkingTreeSwitchBranchOptions
} from '@aiao/rx-plugin-working-tree';
import { computed, signal, Signal } from '@angular/core';

/**
 * {@link useWorkingTree} 的返回值。
 *
 * @remarks
 * 二十二个状态字段与核心的 `WorkingTreeAsyncStates` 一一对应，只是每一项各自装进 `Signal`：
 * 模板只读了 `statusState` 时，一次 `diff()` 的相位变化不会让它重新求值。二十二个方法的签名
 * 与插件包 `WorkingTreeManager`（`switchBranch` 那一个是 `VersionManager`）上的同名方法完全
 * 一致 —— 入参与返回值用的都是 `@aiao/rx-plugin-working-tree` 那一份类型，
 * 本包**不重定义**（tri-framework-api.md §1）。
 *
 * 三端等价实现：React `useWorkingTree()`（渲染快照）、Vue `useWorkingTree()`
 * （`ComputedRef`），字段名、方法名与语义完全一致，只是容器形态不同。入口绑定创建时注入的库：
 * 注入器里的库不会换，换库就是重建组件（React 版在 Provider 换库时自己回到初态）。
 *
 * `restore()` 的五个被拒成因走**返回值**而不是异常，`restoreState` 因此也**没有 empty**：
 * 「被拒」与「一条都没恢复」都是结果，不是「没有结果」。`restoreSessionState` 的空则只有一个
 * 含义 —— 当前分支没有未结束的恢复会话；`conflicted` 的会话照样**不是**空，它仍占着唯一索引、
 * 仍拦着下一次恢复。
 *
 * `switchBranch(branchId, options?)` 的 `WorkingTreeSwitchBranchOptions` 由 T123 接进来：
 * 不传第二参时与今天逐字节一致（无条件切换），`{ requireClean: true }` 在工作树非空时**抛**
 * `WorkingTreeDirtyError` —— 被拒不是返回值，因为那一刻分支根本没切。
 *
 * `importCommits(commits, options)` / `exportCommits(options?)` 由 US-319 接进来：导入的十种被拒成因
 * （`not_fast_forward`、`fingerprint_mismatch`、`precondition_mismatch` 等）走**返回值**，`importCommitsState` 因此**没有 empty**，成功与否
 * 都重读一次 status（HEAD 快进过，或面板上那份凭据已经过期）；`exportCommitsState` 的空只有一个含义——那个提交之后
 * 这条分支上没有新提交，上传逻辑据此跳过一轮。导入的提交不经 `commits$` 发事件。
 *
 * @public
 */
export interface WorkingTreeResource {
  /** 这个库启没启用提交能力；`boolean` 没有空形态，因此**没有 empty 相位** */
  readonly isEnabledState: Signal<WorkingTreeCommandState<boolean>>;
  /** 上一次 `enable()` 的相位 */
  readonly enableState: Signal<WorkingTreeCommandState<CommitCapabilityInfo>>;
  /** 上一次 `enableIfEmpty()` 的相位；**没有 empty** —— `not_empty` 是结果，不是「没有内容」 */
  readonly enableIfEmptyState: Signal<WorkingTreeCommandState<WorkingTreeEnableIfEmptyResult>>;
  /** 工作树摘要的相位；干净工作树是 `empty`，**带着**那份 status */
  readonly statusState: Signal<WorkingTreeQueryState<WorkingTreeStatus>>;
  /** 未提交改动的相位；零条目是 `empty` */
  readonly diffState: Signal<WorkingTreeQueryState<WorkingTreeDiff>>;
  /** 提交历史的相位；空历史是 `empty` */
  readonly listCommitsState: Signal<WorkingTreeQueryState<CommitLogPage>>;
  /** 单个 commit 变更集的相位；零变更单元（基线节点）是 `empty` */
  readonly commitChangesState: Signal<WorkingTreeQueryState<CommitChangeSetPage>>;
  /** 上一次 `commit()` 的相位；**没有 empty** —— 零未提交变更是 `empty_commit` 错误 */
  readonly commitState: Signal<WorkingTreeCommandState<CommitResult>>;
  /** 上一次 `discard()` 的相位；**没有 empty** —— `discardedCount: 0` 是成功的 no-op */
  readonly discardState: Signal<WorkingTreeCommandState<WorkingTreeDiscardResult>>;
  /** 上一次 `restore()` 的相位；**没有 empty** —— 五个被拒成因与 `restoredCount: 0` 都是结果 */
  readonly restoreState: Signal<WorkingTreeCommandState<WorkingTreeRestoreResult>>;
  /** 未结束恢复会话的相位；没有会话是 `empty`，**带着**那个 `null` */
  readonly restoreSessionState: Signal<WorkingTreeQueryState<WorkingTreeRestoreSessionInfo | null>>;
  /** 上一次 `switchBranch()` 的相位；**没有 empty** —— 切到当前分支是成功的 no-op */
  readonly switchBranchState: Signal<WorkingTreeCommandState<void>>;
  /** 上一次 `checkBranchFromCommit()` 的相位；**没有 empty** —— 能建与三种被拒成因都是结果 */
  readonly checkBranchFromCommitState: Signal<WorkingTreeCommandState<WorkingTreeBranchFromCommitCheck>>;
  /** 上一次 `createBranchFromCommit()` 的相位；**没有 empty** —— 建好了与三种被拒成因都是结果 */
  readonly createBranchFromCommitState: Signal<WorkingTreeCommandState<WorkingTreeCreateBranchFromCommitResult>>;
  /** 上一次 `importCommits()` 的相位；**没有 empty** —— 被拒的各种成因与 no-op 都是结果（US-319） */
  readonly importCommitsState: Signal<WorkingTreeCommandState<CommitImportResult>>;
  /** 上一次 `exportCommits()` 的相位；那个提交之后没有新提交是 `empty`，**带着**那一页（US-319） */
  readonly exportCommitsState: Signal<WorkingTreeQueryState<CommitExportPage>>;
  /** 上一次 `createBranch()` 的相位；**没有 empty**（US-106） */
  readonly createBranchState: Signal<WorkingTreeCommandState<WorkingTreeBranch>>;
  /** 上一次 `removeBranch()` 的相位；**没有 empty**（US-106） */
  readonly removeBranchState: Signal<WorkingTreeCommandState<void>>;
  /** 上一次 `compareBranches()` 的相位；没有差异也是结果，**没有 empty**（US-106） */
  readonly compareBranchesState: Signal<WorkingTreeCommandState<WorkingTreeBranchComparison>>;
  /** 分支列表的相位；读过一次之后随建、删、切分支、导入与从提交建分支更新（US-106） */
  readonly branchesState: Signal<WorkingTreeQueryState<readonly WorkingTreeBranch[]>>;
  /** 上一次 `importCommitsToBranch()` 的相位；**没有 empty**——被拒与 no-op 都是结果（US-332） */
  readonly importCommitsToBranchState: Signal<WorkingTreeCommandState<CommitImportResult>>;
  /** 上一次 `branchSummary()` 的相位；**没有 empty**（US-330） */
  readonly branchSummaryState: Signal<WorkingTreeCommandState<WorkingTreeBranchSummary>>;

  /** 读取这个库启没启用提交能力。 */
  readonly isEnabled: () => Promise<boolean>;
  /** 启用提交能力；成功后自动重读一次 status。 */
  readonly enable: () => Promise<CommitCapabilityInfo>;
  /** 库为空时自动启用、有内容时跳过；三种结局后都自动重读一次 status。 */
  readonly enableIfEmpty: () => Promise<WorkingTreeEnableIfEmptyResult>;
  /** 读当前分支的工作树摘要。 */
  readonly status: () => Promise<WorkingTreeStatus>;
  /** 读当前分支相对 HEAD 的未提交改动。 */
  readonly diff: (options?: WorkingTreeDiffOptions) => Promise<WorkingTreeDiff>;
  /** 读当前分支的可达提交历史。 */
  readonly listCommits: (options?: CommitLogOptions) => Promise<CommitLogPage>;
  /** 读一个 commit 的全部变更单元。 */
  readonly commitChanges: (commitId: string) => Promise<CommitChangeSetPage>;
  /** 提交工作树里的**全部**未提交单元；CAS 落败走返回值，不是异常。 */
  readonly commit: (message: string, options: CommitOptions) => Promise<CommitResult>;
  /** 把工作树整体退回 HEAD；成功后自动重读一次 status。 */
  readonly discard: (options: WorkingTreeDiscardOptions) => Promise<WorkingTreeDiscardResult>;
  /** 把一个可达历史 commit 的内容写回工作树；被拒走返回值，不是异常。成功与否都重读 status。 */
  readonly restore: (
    target: WorkingTreeRestoreTarget,
    options: WorkingTreeRestoreOptions
  ) => Promise<WorkingTreeRestoreResult>;
  /** 读当前分支那个未结束的恢复会话；没有就是 `null`。 */
  readonly restoreSession: () => Promise<WorkingTreeRestoreSessionInfo | null>;
  /** 切到另一条分支；被 `requireClean` 拒掉时抛 `WorkingTreeDirtyError`。成功后自动重读一次 status。 */
  readonly switchBranch: (branchId: string, options?: WorkingTreeSwitchBranchOptions) => Promise<void>;
  /** 判一个可达提交能不能拿来建分支；三种被拒成因走返回值，不是异常。`options` 可指定判可达性的源分支（US-332）。 */
  readonly checkBranchFromCommit: (
    commitId: string,
    options?: WorkingTreeBranchFromCommitOptions
  ) => Promise<WorkingTreeBranchFromCommitCheck>;
  /** 从一个可达提交建分支，不切换、不重读 status；三种被拒成因走返回值，不是异常。`options` 可指定判可达性的源分支（US-332）。 */
  readonly createBranchFromCommit: (
    branchId: string,
    commitId: string,
    options?: WorkingTreeBranchFromCommitOptions
  ) => Promise<WorkingTreeCreateBranchFromCommitResult>;
  /** 导入一段远端提交并快进分支头；被拒走返回值，不是异常。无论结果都重读一次 status（US-319）。 */
  readonly importCommits: (
    commits: readonly CommitExchangeRecord[],
    options: CommitImportOptions
  ) => Promise<CommitImportResult>;
  /** 列出某个提交之后的提交供上传，父先于子、落库形态（US-319）。 */
  readonly exportCommits: (options?: CommitExportOptions) => Promise<CommitExportPage>;
  /** 建分支，不切换；签名同 `VersionManager.createBranch()`（US-106）。 */
  readonly createBranch: (branchId: string, fromChangeId?: number) => Promise<WorkingTreeBranch>;
  /** 删分支；签名同 `VersionManager.removeBranch()`（US-106）。 */
  readonly removeBranch: (branchId: string) => Promise<void>;
  /** 对比两条分支，结果就是 `VersionManager.compareBranches()` 的结果（US-106）。 */
  readonly compareBranches: (fromBranchId: string, toBranchId: string) => Promise<WorkingTreeBranchComparison>;
  /** 读本地全部分支；读过一次之后 `branchesState` 随分支命令更新（US-106）。 */
  readonly listBranches: () => Promise<readonly WorkingTreeBranch[]>;
  /** 把远端提交导入一条非激活分支，拉取全程不切换；被拒走返回值（US-332）。 */
  readonly importCommitsToBranch: (
    branchId: string,
    commits: readonly CommitExchangeRecord[],
    options: CommitBranchImportOptions
  ) => Promise<CommitImportResult>;
  /** 一次读出全部本地分支的头、未提交条数与相对基准分支的领先落后（US-330）。 */
  readonly branchSummary: (baseBranchId: string) => Promise<WorkingTreeBranchSummary>;
}

/**
 * 读写当前数据库的工作树。
 *
 * @returns 见 {@link WorkingTreeResource}
 * @throws 没有 `provideAiaoRx`、数据库尚未就绪，或创建失败时抛错（与 `useAiaoRx` 同语义）
 *
 * @example
 * ```typescript
 * @Component({
 *   template: `
 *     @switch (tree.statusState().phase) {
 *       @case ('loading') { <span>读取中…</span> }
 *       @case ('empty') { <span>没有未提交的改动</span> }
 *       @case ('success') { <span>{{ tree.statusState().value.entryCount }} 条未提交</span> }
 *     }
 *     <button [disabled]="tree.commitState().phase === 'loading'" (click)="save()">提交</button>
 *   `
 * })
 * export class CommitBar {
 *   readonly tree = useWorkingTree();
 *   async save(): Promise<void> {
 *     const status = await this.tree.status();
 *     const result = await this.tree.commit('保存', {
 *       expectedBranch: {
 *         branchId: status.branchId,
 *         activationRevision: status.activationRevision
 *       },
 *       expectedHeadRevision: status.headRevision,
 *       expectedWorkingTreeRevision: status.workingTreeRevision,
 *       authorId: 'alice',
 *       operationId: crypto.randomUUID()
 *     });
 *     if (!result.ok) console.warn('别人先提交了，重试即可', result.conflict);
 *   }
 * }
 * ```
 *
 * @remarks
 * **必须在 Angular 注入上下文中调用** —— 它经 `useAiaoRx()` 取库。二十二格状态挂在本次调用
 * 自己的 signal 上，没有跨组件共享的单例缓存。
 *
 * **创建入口本身一次 IO 都不发**：二十二格初值全是 `idle`，只有真的调了方法才会去读库。
 * 挂上就查会让每个只想拿到 `commit()` 的组件在挂载时白发一轮查询。
 *
 * **`statusState` 只在命令之后更新**：经本入口的命令之后重读。要随每次写入（含别的标签页、直接走 `entity.save()` 的写入）
 * 自动更新的状态，用 `useWorkingTreeStatus()` 订阅核心的 `workingTree.status$`（US-330）。
 *
 * 数据库取不到时**抛错而不是**返回一份「一切干净」的默认值：那会把「入口没接上」
 * 伪装成「没有未提交变更」，恰好是最需要出声的时候不出声。
 *
 * @public
 */
export const useWorkingTree = (): WorkingTreeResource => {
  // 取整个库而不是解构 `workingTree`：清单第十一项 `switchBranch` 挂在 `versionManager` 上，
  // 两个入口都由命令层去取（见 `createWorkingTreeCommands` 的同名注记）。
  const database = useAiaoRx();
  const states = signal<WorkingTreeAsyncStates>(WORKING_TREE_INITIAL_ASYNC_STATES);
  const commands = createWorkingTreeCommands(database, (key, state) =>
    states.update(current => ({ ...current, [key]: state }))
  );

  return {
    isEnabledState: computed(() => states().isEnabledState),
    enableState: computed(() => states().enableState),
    enableIfEmptyState: computed(() => states().enableIfEmptyState),
    statusState: computed(() => states().statusState),
    diffState: computed(() => states().diffState),
    listCommitsState: computed(() => states().listCommitsState),
    commitChangesState: computed(() => states().commitChangesState),
    commitState: computed(() => states().commitState),
    discardState: computed(() => states().discardState),
    restoreState: computed(() => states().restoreState),
    restoreSessionState: computed(() => states().restoreSessionState),
    switchBranchState: computed(() => states().switchBranchState),
    checkBranchFromCommitState: computed(() => states().checkBranchFromCommitState),
    createBranchFromCommitState: computed(() => states().createBranchFromCommitState),
    importCommitsState: computed(() => states().importCommitsState),
    exportCommitsState: computed(() => states().exportCommitsState),
    createBranchState: computed(() => states().createBranchState),
    removeBranchState: computed(() => states().removeBranchState),
    compareBranchesState: computed(() => states().compareBranchesState),
    branchesState: computed(() => states().branchesState),
    importCommitsToBranchState: computed(() => states().importCommitsToBranchState),
    branchSummaryState: computed(() => states().branchSummaryState),
    ...commands
  };
};
