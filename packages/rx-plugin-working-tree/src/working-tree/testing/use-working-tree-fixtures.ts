/**
 * 三端 `useWorkingTree` spec 共用的夹具。
 *
 * @remarks
 * Angular / React / Vue 三份 `use-working-tree.spec` 要断言的是**同一份**契约
 * （contracts/tri-framework-api.md §3 的十项清单）：同名方法、同名状态字段、同一组相位、
 * 同一份「哪些结果算 empty」的答案。三端不同的只有容器形态 —— `Signal` / 渲染快照 /
 * `ComputedRef` —— 以及挂载方式。
 *
 * 载荷和桩因此属于契约那一半，不属于容器那一半：逐字三拷贝的时候，核心里改一个字段名
 * 要在三个文件里各改一遍，漏掉一个的代价是那一端继续拿一份早已过期的载荷调用桩，
 * 而桩什么都不校验 —— 于是这一端在「还对不对」这件事上永远绿。下沉到这里之后，
 * 形状只有一处，三端一起红。
 *
 * 各端**自己**的那一半留在各自 spec 里：Angular 的 `TestBed`、React 的 `renderHook`
 * 与跨 render 稳定性、Vue 的 `mount()` 与显式卸载 —— 那些是三端真正不同的地方，
 * 合并它们只会把差异藏起来。
 */
import type { AiaoRx } from '@aiao/rx';
import type { BranchComparison } from '@aiao/rx-plugin-history';
import { NEVER, Subject, type Observable } from 'rxjs';
import type { Mock } from 'vitest';
import { vi } from 'vitest';
import type { CommitCapabilityInfo } from '../../commit/commit-capability.js';
import type { CommitChangeSetPage } from '../../commit/commit-changes.js';
import type { CommitExchangeRecord, CommitExportOptions, CommitExportPage } from '../../commit/commit-exchange.js';
import type { CommitLogPage } from '../../commit/commit-log.js';
import type {
  WorkingTreeBranchFromCommitCheck,
  WorkingTreeBranchFromCommitOptions,
  WorkingTreeCreateBranchFromCommitResult
} from '../branch-from-commit.js';
import type { WorkingTreeBranchSummary } from '../branch-summary.js';
import type { CommitResult } from '../commit-command.js';
import type { WorkingTreeCredentials } from '../commit-conflict.js';
import type { WorkingTreeDiff } from '../diff.js';
import type { WorkingTreeDiscardResult } from '../discard-command.js';
import type { CommitImportOptions, CommitImportResult } from '../import-command.js';
import type { CommitBranchImportOptions } from '../import-to-branch-command.js';
import type { WorkingTreeLiveStatus } from '../live-status.js';
import type { WorkingTreeRestoreResult, WorkingTreeRestoreSessionInfo } from '../restore-command.js';
import type { WorkingTreeRestoreTarget } from '../restore-precheck.js';
import type { WorkingTreeStatus } from '../status.js';
import type { WorkingTreeSwitchBranchOptions } from '../switch-branch-options.js';
import type { WorkingTreeBranch } from '../working-tree-branches.js';
import type { WorkingTreeCommitEvent } from '../working-tree-commit-event.js';
import type { WorkingTreeManager } from '../working-tree-facade.js';

/**
 * 一个由调用方决定何时兑现的 promise。
 *
 * @typeParam T - 兑现值的类型。
 */
export interface Deferred<T> {
  /** 交给被测代码的 promise。 */
  readonly promise: Promise<T>;
  /** 手动兑现。 */
  readonly resolve: (value: T) => void;
  /** 手动拒绝。 */
  readonly reject: (reason: unknown) => void;
}

/**
 * 手控的 promise：不控住它，`loading` 在第一个 await 之前就已经翻过去了。
 *
 * @typeParam T - 兑现值的类型。
 * @returns 一个尚未兑现、由调用方决定何时兑现的 {@link Deferred}。
 */
export const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/**
 * 一份工作树状态；`entryCount` 为 0 即 `clean`。
 *
 * @param entryCount - 未提交条目数。
 * @returns 对应条目数的 {@link WorkingTreeStatus}。
 */
export const statusWith = (entryCount: number): WorkingTreeStatus => ({
  branchId: 'main',
  entryCount,
  clean: entryCount === 0,
  restoring: false,
  conflicted: false,
  byOrigin: { local: entryCount, remote_sync: 0 },
  activationRevision: 1,
  headRevision: 2,
  workingTreeRevision: 3
});

/**
 * 状态流推送的一份（US-330）：`status()` 的摘要加按实体的分布。
 *
 * @param entryCount - 未提交条目数
 * @returns 对应条目数的 {@link WorkingTreeLiveStatus}
 */
export const liveStatusWith = (entryCount: number): WorkingTreeLiveStatus => ({
  ...statusWith(entryCount),
  byEntity: entryCount === 0 ? [] : [{ namespace: 'app', entity: 'Note', count: entryCount }]
});

/** 一份两条分支的汇总（US-330）：feature 相对 main 领先 2、落后 1，有 3 条未提交。 */
export const BRANCH_SUMMARY = {
  baseBranchId: 'main',
  branches: [
    {
      branchId: 'main',
      activated: true,
      headCommitId: 'commit-2',
      headRevision: 2,
      entryCount: 0,
      ahead: 0,
      behind: 0
    },
    {
      branchId: 'feature',
      activated: false,
      headCommitId: 'commit-f',
      headRevision: 4,
      entryCount: 3,
      ahead: 2,
      behind: 1
    }
  ]
} as const satisfies WorkingTreeBranchSummary;

/**
 * 一份实体粒度的工作树差异。
 *
 * @param entryCount - 差异条目数。
 * @returns 对应条目数的 {@link WorkingTreeDiff}。
 */
export const diffWith = (entryCount: number): WorkingTreeDiff => ({
  branchId: 'main',
  baseHeadCommitId: 'commit-1',
  workingTreeRevision: 3,
  granularity: 'entity',
  entries: Array.from({ length: entryCount }, (_, index) => ({
    unitId: `unit-${index}`,
    transactionId: null,
    namespace: 'app',
    entity: 'Note',
    entityId: `note-${index}`,
    operation: 'update' as const,
    patch: { title: '改后' },
    inversePatch: { title: '改前' },
    origin: 'local' as const
  })),
  transactions: [],
  nextCursor: null
});

/**
 * 一页提交日志；`entryCount` 为 0 时 `headCommitId` 也为 `null`。
 *
 * @param entryCount - 日志条目数。
 * @returns 对应条目数的 {@link CommitLogPage}。
 */
export const logWith = (entryCount: number): CommitLogPage => ({
  branchId: 'main',
  headCommitId: entryCount === 0 ? null : 'commit-1',
  entries: Array.from({ length: entryCount }, (_, index) => ({
    commitId: `commit-${index}`,
    parentIds: [],
    firstParentId: null,
    kind: 'normal' as const,
    message: `提交 ${index}`,
    authorId: 'alice',
    createdAt: new Date(0),
    changeSetCount: 1
  })),
  shallow: false
});

/**
 * 一行未结束的恢复会话。
 *
 * @param status - 会话状态，由调用方给。
 * @returns 对应状态的 {@link WorkingTreeRestoreSessionInfo}。
 *
 * @remarks
 * `status` 由调用方给：`conflicted` 也是「还在」的一种，而它必须照样落在 `success`——
 * 那种会话仍占着 `activeKey` 的唯一索引、仍拦着下一次 restore、仍要用户处理掉。
 */
export const sessionWith = (status: WorkingTreeRestoreSessionInfo['status']): WorkingTreeRestoreSessionInfo => ({
  id: 'session-1',
  branchId: 'main',
  targetCommitId: 'commit-1',
  status
});

/** 一次写进三条条目的成功恢复。 */
export const RESTORE_OK = {
  ok: true,
  restoredCount: 3,
  sessionId: 'session-1',
  workingTreeRevision: 4
} satisfies WorkingTreeRestoreResult;

/**
 * 五个被拒出口各一份**完整**载荷。
 *
 * @remarks
 * 五种全列而不是挑一种代表：`reason` 是判别位，而 `conflict` / `incompatible` 只挂在其中两个
 * 分支上。只测 `dirty_working_tree` 的话，「带载荷的那两种有没有被原样带到 `success` 相位里」
 * 在本端永远没人问过——而界面要显示的恰恰是那两份载荷。`side_branch_target` 是 US-319 加的：
 * 目标只在合并提交带进来的侧枝上，沿第一父链退不到。
 */
export const REJECTED_RESTORES = [
  {
    ok: false,
    reason: 'conflict',
    conflict: { kind: 'working_tree_revision', expected: 3, actual: 4, branchId: 'main' }
  },
  { ok: false, reason: 'dirty_working_tree' },
  {
    ok: false,
    reason: 'incompatible_schema',
    incompatible: {
      commitId: 'commit-1',
      direction: 'reverse',
      namespace: 'app',
      entity: 'Note',
      manifest: { codecVersion: 1, entityResolved: false }
    }
  },
  { ok: false, reason: 'unreachable_target' },
  { ok: false, reason: 'side_branch_target' }
] as const satisfies readonly WorkingTreeRestoreResult[];

/**
 * 一条交换记录：导入批次与导出页里都是这一种（US-319）。
 *
 * @remarks
 * 内容不重要（桩不校验指纹），形状重要：`satisfies` 让核心改了记录的字段名时三端一起红。
 */
export const IMPORT_RECORD = {
  commitId: 'commit-remote-1',
  parentIds: ['commit-1'],
  kind: 'normal',
  message: '远端提交',
  authorId: 'server-alice',
  createdAt: new Date(0),
  contentFingerprint: '0'.repeat(64),
  units: [
    {
      unitId: 'unit-remote-1',
      transactionId: null,
      namespace: 'app',
      entity: 'Note',
      entityId: 'note-remote-1',
      operation: 'insert',
      patch: { title: '远端' },
      inversePatch: null,
      origin: 'local'
    }
  ]
} as const satisfies CommitExchangeRecord;

/** 一次快进了一个提交的成功导入。 */
export const IMPORT_OK = {
  ok: true,
  headCommitId: 'commit-remote-1',
  headRevision: 3,
  importedCount: 1,
  appliedCount: 1
} satisfies CommitImportResult;

/**
 * 导入被拒的出口，每种带载荷的各一份。
 *
 * @remarks
 * 与 {@link REJECTED_RESTORES} 同一个理由全列：判别位之外的载荷（`conflict`、`problem`、`commitId`）只挂在部分分支上，
 * 挑一种代表的话，「那几份载荷有没有原样落到 `success` 相位里」在本端没人问过。
 */
export const REJECTED_IMPORTS = [
  {
    ok: false,
    reason: 'conflict',
    conflict: { kind: 'head_revision', expected: 2, actual: 3, branchId: 'main' }
  },
  { ok: false, reason: 'not_main_checkout' },
  { ok: false, reason: 'dirty_working_tree' },
  { ok: false, reason: 'invalid_batch', problem: 'not_topological', commitId: 'commit-remote-1' },
  {
    ok: false,
    reason: 'unsupported_entity',
    problem: 'synced',
    commitId: 'commit-remote-1',
    namespace: 'app',
    entity: 'Note'
  },
  { ok: false, reason: 'fingerprint_mismatch', commitId: 'commit-remote-1' },
  { ok: false, reason: 'commit_id_conflict', commitId: 'commit-remote-1' },
  { ok: false, reason: 'missing_parent', commitId: 'commit-remote-1', parentId: 'commit-0' },
  { ok: false, reason: 'not_fast_forward', headCommitId: 'commit-1' },
  {
    ok: false,
    reason: 'precondition_mismatch',
    commitId: 'commit-remote-1',
    unitId: 'unit-remote-1',
    namespace: 'app',
    entity: 'Note',
    entityId: 'note-1',
    operation: 'update'
  }
] as const satisfies readonly CommitImportResult[];

/**
 * 一页导出；`count` 为 0 即「那个提交之后没有新提交」。
 *
 * @param count - 记录数
 * @returns 对应记录数的 {@link CommitExportPage}
 */
export const exportWith = (count: number): CommitExportPage => ({
  branchId: 'main',
  headCommitId: 'commit-1',
  headRevision: 2,
  commits: Array.from({ length: count }, (_, index) => ({ ...IMPORT_RECORD, commitId: `commit-export-${index}` }))
});

/**
 * 一组调用方捕获的凭据。
 *
 * @remarks
 * `satisfies` 不是装饰：三个捕获位的形状一旦在核心里变了，这里必须先红。写成裸对象
 * 字面量的话，spec 会继续拿一份早已过期的凭据调用桩，而桩什么都不校验 —— 于是
 * 「三端传的凭据还对不对」这件事在本文件里永远绿。
 *
 * `expectedBranch` 是**令牌**而不是一个 `branchId` 字符串：`main → feature → main`
 * 一个来回之后分支 id 又「对上了」，而工作树已经换过两轮（`ActiveBranchToken`）。
 */
export const CREDENTIALS = {
  expectedBranch: { branchId: 'main', activationRevision: 1 },
  expectedHeadRevision: 2,
  expectedWorkingTreeRevision: 3
} satisfies WorkingTreeCredentials;

/** 整份恢复：`entities` 缺省即目标 commit 的全部单元。 */
export const RESTORE_TARGET: WorkingTreeRestoreTarget = { commitId: 'commit-1' };

/**
 * 桩到 `AiaoRx.workingTree` 那一层；再往下是核心自己的事，不在三端重测。
 *
 * @remarks
 * 每个方法都是裸 `Mock`，spec 自己决定这一次给什么：`mockResolvedValue` 给结果、
 * `mockReturnValue(pending.promise)` 把相位停在 `loading`、`mockRejectedValue` 走错误分支。
 */
export interface WorkingTreeManagerStub {
  /** 提交能力是否已启用。 */
  readonly isEnabled: Mock<() => Promise<boolean>>;
  /** 启用提交能力。 */
  readonly enable: Mock<() => Promise<CommitCapabilityInfo>>;
  /** 读工作树状态。 */
  readonly status: Mock<() => Promise<WorkingTreeStatus>>;
  /** 读工作树差异。 */
  readonly diff: Mock<() => Promise<WorkingTreeDiff>>;
  /** 读提交日志。 */
  readonly listCommits: Mock<() => Promise<CommitLogPage>>;
  /** 读单个提交的变更集。 */
  readonly commitChanges: Mock<() => Promise<CommitChangeSetPage>>;
  /** 提交。 */
  readonly commit: Mock<() => Promise<CommitResult>>;
  /** 丢弃工作树改动。 */
  readonly discard: Mock<() => Promise<WorkingTreeDiscardResult>>;
  /** 恢复到某个提交。 */
  readonly restore: Mock<() => Promise<WorkingTreeRestoreResult>>;
  /** 读当前未结束的恢复会话。 */
  readonly restoreSession: Mock<() => Promise<WorkingTreeRestoreSessionInfo | null>>;
  /** 判一个提交能不能拿来建分支（US-314；`options` 的源分支来自 US-332）。 */
  readonly checkBranchFromCommit: Mock<
    (commitId: string, options?: WorkingTreeBranchFromCommitOptions) => Promise<WorkingTreeBranchFromCommitCheck>
  >;
  /** 从提交建分支（US-314；`options` 的源分支来自 US-332）。 */
  readonly createBranchFromCommit: Mock<
    (
      branchId: string,
      commitId: string,
      options?: WorkingTreeBranchFromCommitOptions
    ) => Promise<WorkingTreeCreateBranchFromCommitResult>
  >;
  /** 导入一段远端提交（US-319）。 */
  readonly importCommits: Mock<
    (commits: readonly CommitExchangeRecord[], options: CommitImportOptions) => Promise<CommitImportResult>
  >;
  /** 导出某个提交之后的提交（US-319）。 */
  readonly exportCommits: Mock<(options?: CommitExportOptions) => Promise<CommitExportPage>>;
  /** 提交后事件流；桩上永不发值——三端入口目前都不订阅它。 */
  readonly commits$: Observable<WorkingTreeCommitEvent>;
  /** 工作树状态流（US-330）；由 spec 手动 `next` / `error` */
  readonly status$: Subject<WorkingTreeLiveStatus>;
  /** 分支汇总（US-330）。 */
  readonly branchSummary: Mock<(baseBranchId: string) => Promise<WorkingTreeBranchSummary>>;
  /** 导入到非激活分支（US-332）。 */
  readonly importCommitsToBranch: Mock<
    (
      branchId: string,
      commits: readonly CommitExchangeRecord[],
      options: CommitBranchImportOptions
    ) => Promise<CommitImportResult>
  >;
}

/**
 * 桩到 `AiaoRx.versionManager` 那一层 —— 清单第十项 `switchBranch` 挂在这里，不在 `workingTree`
 * 上（contracts/core-api.md §6）。
 *
 * @remarks
 * 两个门面分开桩而不是合成一个对象：合起来之后「入口从哪个门面取这个方法」在三端就没人
 * 问过了，而那正是 T123 唯一改动的接线。
 */
export interface VersionManagerStub {
  /** 切换分支；`options` 由调用方原样带下去。 */
  readonly switchBranch: Mock<(branchId: string, options?: WorkingTreeSwitchBranchOptions) => Promise<void>>;
  /** 建分支（US-106）。 */
  readonly createBranch: Mock<(branchId: string, fromChangeId?: number) => Promise<WorkingTreeBranch>>;
  /** 删分支（US-106）。 */
  readonly removeBranch: Mock<(branchId: string) => Promise<void>>;
  /** 对比分支（US-106）。 */
  readonly compareBranches: Mock<(fromBranchId: string, toBranchId: string) => Promise<BranchComparison>>;
  /** 列出分支（US-106）；预置为只有 `main`。 */
  readonly listBranches: Mock<() => Promise<WorkingTreeBranch[]>>;
}

/**
 * 一条分支表的行；三端 spec 只看 `id`。
 *
 * @param id - 分支 id
 * @returns 只带 `id` 与 `activated` 的分支
 */
export const branchWith = (id: string): WorkingTreeBranch =>
  ({ id, activated: id === 'main' }) as unknown as WorkingTreeBranch;

/** 一份 main 与 feature 的对比结果（US-106）；三端只验它原样交回，不看内容。 */
export const BRANCH_COMPARISON = {
  fromBranchId: 'main',
  toBranchId: 'feature',
  entries: []
} as unknown as BranchComparison;

/**
 * 一套 `useWorkingTree` 入口所需的桩，外加把它们装好的 `AiaoRx`。
 */
export interface WorkingTreeHookStubs {
  /** `AiaoRx.workingTree` 这一层的桩。 */
  readonly workingTree: WorkingTreeManagerStub;
  /** `AiaoRx.versionManager` 这一层的桩。 */
  readonly versionManager: VersionManagerStub;
  /** 装好两个桩、可以直接喂给各端 provider 的库。 */
  readonly rx: AiaoRx;
}

/**
 * 建一套桩并装成一个可以喂给 provider 的 `AiaoRx`。
 *
 * @returns 两个门面的桩，以及装着它们的 {@link WorkingTreeHookStubs.rx}。
 *
 * @remarks
 * `status` 预置成「干净」：十二格初始相位那一组用例要证明的是「创建入口本身一次 IO 都不发」，
 * 而不是「第一次读状态返回什么」——没有预置值的话，任何一条走到 `status` 的路径都会在
 * 桩返回 `undefined` 时炸在状态机里面，而错误信息与那条用例真正关心的事毫无关系。
 *
 * 这里的两次 `as unknown as` 是**故意**的：桩只桩到门面那一层，不实现 `WorkingTreeManager`
 * 的全部成员，也不实现 `AiaoRx` 的其余部分 —— 补全它们等于在三端各重写一遍核心。
 */
export const createWorkingTreeHookStubs = (): WorkingTreeHookStubs => {
  const workingTree: WorkingTreeManagerStub = {
    isEnabled: vi.fn<() => Promise<boolean>>(),
    enable: vi.fn<() => Promise<CommitCapabilityInfo>>(),
    status: vi.fn<() => Promise<WorkingTreeStatus>>(),
    diff: vi.fn<() => Promise<WorkingTreeDiff>>(),
    listCommits: vi.fn<() => Promise<CommitLogPage>>(),
    commitChanges: vi.fn<() => Promise<CommitChangeSetPage>>(),
    commit: vi.fn<() => Promise<CommitResult>>(),
    discard: vi.fn<() => Promise<WorkingTreeDiscardResult>>(),
    restore: vi.fn<() => Promise<WorkingTreeRestoreResult>>(),
    restoreSession: vi.fn<() => Promise<WorkingTreeRestoreSessionInfo | null>>(),
    checkBranchFromCommit:
      vi.fn<
        (commitId: string, options?: WorkingTreeBranchFromCommitOptions) => Promise<WorkingTreeBranchFromCommitCheck>
      >(),
    createBranchFromCommit:
      vi.fn<
        (
          branchId: string,
          commitId: string,
          options?: WorkingTreeBranchFromCommitOptions
        ) => Promise<WorkingTreeCreateBranchFromCommitResult>
      >(),
    importCommits:
      vi.fn<(commits: readonly CommitExchangeRecord[], options: CommitImportOptions) => Promise<CommitImportResult>>(),
    exportCommits: vi.fn<(options?: CommitExportOptions) => Promise<CommitExportPage>>(),
    commits$: NEVER,
    status$: new Subject<WorkingTreeLiveStatus>(),
    branchSummary: vi.fn<(baseBranchId: string) => Promise<WorkingTreeBranchSummary>>(),
    importCommitsToBranch:
      vi.fn<
        (
          branchId: string,
          commits: readonly CommitExchangeRecord[],
          options: CommitBranchImportOptions
        ) => Promise<CommitImportResult>
      >()
  };
  workingTree.status.mockResolvedValue(statusWith(0));

  const versionManager: VersionManagerStub = {
    switchBranch: vi.fn<(branchId: string, options?: WorkingTreeSwitchBranchOptions) => Promise<void>>(),
    createBranch: vi.fn<(branchId: string, fromChangeId?: number) => Promise<WorkingTreeBranch>>(),
    removeBranch: vi.fn<(branchId: string) => Promise<void>>(),
    compareBranches: vi.fn<(fromBranchId: string, toBranchId: string) => Promise<BranchComparison>>(),
    listBranches: vi.fn<() => Promise<WorkingTreeBranch[]>>()
  };
  versionManager.switchBranch.mockResolvedValue(undefined);
  versionManager.listBranches.mockResolvedValue([branchWith('main')]);

  const rx = {
    workingTree: workingTree as unknown as WorkingTreeManager,
    versionManager
  } as unknown as AiaoRx;

  return { workingTree, versionManager, rx };
};
