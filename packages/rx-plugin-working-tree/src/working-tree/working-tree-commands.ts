/**
 * @fileoverview 三端入口共用的**命令实现**：把 {@link WorkingTreeManager} 的十五个方法与
 * `versionManager.switchBranch()` 接到 {@link WorkingTreeAsyncStates} 上
 * （US-306 阶段 C、T110 与 T123，contracts/tri-framework-api.md §1/§4）。
 *
 * @remarks
 * 只有容器形态该由框架决定——Angular 是 `Signal`、React 是渲染快照、Vue 是 `ComputedRef`。
 * 「哪一步发 loading」「哪些结果算 empty」「一次成功的提交之后要不要重读 status」这三件事
 * 不是形态问题，是**语义**问题，而 §1 对语义的要求是三端共用同一份，不各自重定义。
 *
 * 写成三份的代价具体而不抽象：只要有一端忘了在 `discard()` 之后重读 status，那一端的用户
 * 就会在丢弃之后仍看到「3 条未提交变更」，而另外两端是对的——这种分歧只在用户那里暴露。
 *
 * 本文件**不持有状态**：它把每一次相位变化交给调用方给的 {@link WorkingTreeStatePatch}，
 * 由框架决定那一格写进 signal、`useState` 还是 `shallowRef`。
 */

import { AiaoRxError, type AiaoRx } from '@aiao/rx';
// 只为把 `AiaoRx.versionManager` 那条 `declare module` 拉进本文件的程序里：形状声明在
// `@aiao/rx-plugin-history` 的 `plugin.ts`，靠「本包别处正好 import 过它」间接生效的话，
// 那个别处哪天不 import 了，这里就会退化成 `any` 上的属性访问而没有任何一条用例会红。
import type { VersionManager } from '@aiao/rx-plugin-history';
import type { CommitCapabilityInfo } from '../commit/commit-capability.js';
import { isCommitChangeSetPageEmpty, type CommitChangeSetPage } from '../commit/commit-changes.js';
import {
  isCommitExportPageEmpty,
  type CommitExchangeRecord,
  type CommitExportOptions,
  type CommitExportPage
} from '../commit/commit-exchange.js';
import type { CommitLogOptions, CommitLogPage } from '../commit/commit-log.js';
import {
  isCommitLogPageEmpty,
  isWorkingTreeDiffEmpty,
  isWorkingTreeRestoreSessionEmpty,
  isWorkingTreeStatusEmpty,
  trackWorkingTreeCommand,
  trackWorkingTreeQuery,
  type WorkingTreeAsyncStates,
  type WorkingTreeStateSink
} from './async-state.js';
import type {
  WorkingTreeBranchFromCommitCheck,
  WorkingTreeBranchFromCommitOptions,
  WorkingTreeCreateBranchFromCommitResult
} from './branch-from-commit.js';
import type { WorkingTreeBranchSummary } from './branch-summary.js';
import type { CommitOptions, CommitResult } from './commit-command.js';
import type { WorkingTreeDiff, WorkingTreeDiffOptions } from './diff.js';
import type { WorkingTreeDiscardOptions, WorkingTreeDiscardResult } from './discard-command.js';
import type { CommitImportOptions, CommitImportResult } from './import-command.js';
import type { CommitBranchImportOptions } from './import-to-branch-command.js';
import type {
  WorkingTreeRestoreOptions,
  WorkingTreeRestoreResult,
  WorkingTreeRestoreSessionInfo,
  WorkingTreeRestoreTarget
} from './restore-command.js';
import type { WorkingTreeStatus } from './status.js';
import type { WorkingTreeSwitchBranchOptions } from './switch-branch-options.js';
import {
  isWorkingTreeBranchListEmpty,
  type WorkingTreeBranch,
  type WorkingTreeBranchComparison
} from './working-tree-branches.js';
import type { WorkingTreeEnableIfEmptyResult, WorkingTreeManager } from './working-tree-facade.js';

/**
 * 往某一格状态里写一个新相位。
 *
 * @remarks
 * 按 key 分格而不是整份替换：`commit()` 进行中不该让 `statusState` 也变成 `loading`，
 * 而整份替换要么做到这一点，要么逼每个框架自己拼一次「保留其余六格」的展开。
 */
export type WorkingTreeStatePatch = <K extends keyof WorkingTreeAsyncStates>(
  key: K,
  state: WorkingTreeAsyncStates[K]
) => void;

/**
 * 三端入口对外暴露的二十二个命令；签名与 {@link WorkingTreeManager}
 * （以及 `switchBranch` 那一个 {@link VersionManager}）上的同名方法一致。
 *
 * @remarks
 * **签名不做框架化改写**：入参与返回值用的都是核心那一份类型（§1「共享同一份核心类型，
 * 不各自重定义」）。`commit()` 在这里同样是「两个位置参数、CAS 落败走返回值」，
 * 没有为了「好用」而省掉三个捕获位的重载——省掉它就等于让入口内部自己读一次 revision，
 * 而内部读到的恒等于当前值，CAS 永远命中（FR-031 当场失效）。
 *
 * @public
 */
export interface WorkingTreeCommands {
  /** 这个库启没启用提交能力；`boolean` 没有空形态，因此走命令状态 */
  readonly isEnabled: () => Promise<boolean>;
  /** 启用提交能力；成功后顺带重读一次 status */
  readonly enable: () => Promise<CommitCapabilityInfo>;
  /** 库为空时自动启用、有内容时跳过；三种结局后都顺带重读一次 status */
  readonly enableIfEmpty: () => Promise<WorkingTreeEnableIfEmptyResult>;
  /** 当前分支的工作树摘要；干净工作树是 `empty` 相位 */
  readonly status: () => Promise<WorkingTreeStatus>;
  /** 当前分支相对 HEAD 的未提交改动；零条目是 `empty` 相位 */
  readonly diff: (options?: WorkingTreeDiffOptions) => Promise<WorkingTreeDiff>;
  /** 当前分支的可达提交历史；空历史是 `empty` 相位 */
  readonly listCommits: (options?: CommitLogOptions) => Promise<CommitLogPage>;
  /** 一个 commit 的全部变更单元；基线节点的零单元是 `empty` 相位 */
  readonly commitChanges: (commitId: string) => Promise<CommitChangeSetPage>;
  /** 提交工作树里的全部未提交单元；**没有「空成功」**，零变更时原样抛 `empty_commit` */
  readonly commit: (message: string, options: CommitOptions) => Promise<CommitResult>;
  /** 把工作树整体退回 HEAD；`discardedCount: 0` 是 no-op，不是 empty */
  readonly discard: (options: WorkingTreeDiscardOptions) => Promise<WorkingTreeDiscardResult>;
  /** 把一个可达历史 commit 的内容写回工作树；五个被拒成因走返回值，不是异常 */
  readonly restore: (
    target: WorkingTreeRestoreTarget,
    options: WorkingTreeRestoreOptions
  ) => Promise<WorkingTreeRestoreResult>;
  /** 当前分支那个未结束的恢复会话；没有就是 `null`，落在 `empty` 相位 */
  readonly restoreSession: () => Promise<WorkingTreeRestoreSessionInfo | null>;
  /** 切到另一条分支；成功后顺带重读一次 status。被 `requireClean` 拒掉时**抛** `WorkingTreeDirtyError` */
  readonly switchBranch: (branchId: string, options?: WorkingTreeSwitchBranchOptions) => Promise<void>;
  /** 判一个可达提交能不能拿来建分支；三种被拒成因走返回值，不是异常。`options` 可指定判可达性的源分支（US-332） */
  readonly checkBranchFromCommit: (
    commitId: string,
    options?: WorkingTreeBranchFromCommitOptions
  ) => Promise<WorkingTreeBranchFromCommitCheck>;
  /** 从一个可达提交建分支，不切换；三种被拒成因走返回值，不是异常。`options` 可指定判可达性的源分支（US-332） */
  readonly createBranchFromCommit: (
    branchId: string,
    commitId: string,
    options?: WorkingTreeBranchFromCommitOptions
  ) => Promise<WorkingTreeCreateBranchFromCommitResult>;
  /** 导入一段远端提交并快进分支头；被拒走返回值，不是异常。无论结果都重读一次 status（US-319） */
  readonly importCommits: (
    commits: readonly CommitExchangeRecord[],
    options: CommitImportOptions
  ) => Promise<CommitImportResult>;
  /** 列出某个提交之后的提交供上传；那之后没有新提交是 `empty` 相位（US-319） */
  readonly exportCommits: (options?: CommitExportOptions) => Promise<CommitExportPage>;
  /** 建分支，不切换；签名同 `VersionManager.createBranch()`（US-106） */
  readonly createBranch: (branchId: string, fromChangeId?: number) => Promise<WorkingTreeBranch>;
  /** 删分支；签名同 `VersionManager.removeBranch()`（US-106） */
  readonly removeBranch: (branchId: string) => Promise<void>;
  /** 对比两条分支；结果就是 `VersionManager.compareBranches()` 的结果（US-106） */
  readonly compareBranches: (fromBranchId: string, toBranchId: string) => Promise<WorkingTreeBranchComparison>;
  /**
   * 读本地全部分支（US-106）。
   *
   * @remarks
   * 读过一次之后，经同一个入口建分支、删分支、切分支、导入、从提交建分支都会重读，`branchesState` 跟着更新。
   */
  readonly listBranches: () => Promise<readonly WorkingTreeBranch[]>;
  /**
   * 把远端提交导入一条非激活分支，拉取全程不切换（US-332）；被拒走返回值。
   *
   * @remarks
   * 当前分支的工作树没动，不重读 status；目标分支的头变了，读过分支列表的话重读。
   */
  readonly importCommitsToBranch: (
    branchId: string,
    commits: readonly CommitExchangeRecord[],
    options: CommitBranchImportOptions
  ) => Promise<CommitImportResult>;
  /** 全部本地分支的头、未提交条数与相对 `baseBranchId` 的领先落后（US-330） */
  readonly branchSummary: (baseBranchId: string) => Promise<WorkingTreeBranchSummary>;
}

/**
 * 一格一个的请求代次；只有最新那一次请求能往自己那一格写终态。
 *
 * @param patch - 调用方给的落点
 * @returns 取数器；在**发起**一次请求时调用，拿到那一次专属的相位落点
 *
 * @remarks
 * 同一格上的请求会并发：筛选器一改就重发一次 `diff()`，用户连点两下就重发两次
 * `status()`，而先发的那一次没有任何东西会取消它。哪一次先回来由后端与网络决定，
 * 于是「最后写进状态的」与「用户现在问的」是两回事——先发后到的结果会盖掉更晚的那份，
 * 而屏幕上没有任何迹象说明这一格已经旧了。
 *
 * 代次在**发起**时领（即本函数在实参位置求值的那一刻，恰在 `loading` 之前），
 * 而不是在结果回来时比对时间戳：时间戳只能告诉你两次谁更晚开始，领号能告诉你
 * 「我这一次还是不是最新的那一次」——后者才是判据。
 *
 * **按 key 分格**，不是一个全局计数器：一次 `diff()` 不该把正在飞的 `status()` 判成过期。
 *
 * 过期请求只是**不写状态**，异常照旧抛给它自己的调用方（§1：状态与异常不是二选一）。
 * 也不取消底层调用——`WorkingTreeManager` 上的每一个方法都是一整个事务，中途撤回
 * 会把「已经写了一半」变成一种新的、没人定义过的结果。
 */
const createLatestOnlyPatch = (
  patch: WorkingTreeStatePatch
): (<K extends keyof WorkingTreeAsyncStates>(key: K) => WorkingTreeStateSink<WorkingTreeAsyncStates[K]>) => {
  const generations = new Map<keyof WorkingTreeAsyncStates, number>();
  return <K extends keyof WorkingTreeAsyncStates>(key: K) => {
    const generation = (generations.get(key) ?? 0) + 1;
    generations.set(key, generation);
    return (state: WorkingTreeAsyncStates[K]) => {
      if (generations.get(key) !== generation) return;
      patch(key, state);
    };
  };
};

/**
 * 取库上的工作树入口，没挂上就抛。
 *
 * @param database - 宿主库
 * @returns 已挂载的工作树入口
 * @throws {@link AiaoRxError} 库上没有 `workingTree` 入口时抛出
 *
 * @remarks
 * 类型这一层拦不住：`plugin.ts` 的 `declare module` 故意把 `workingTree` 声明成**非可选**，
 * 而模块增强是**全局**的——程序里任何一个包 import 过本插件，整个程序里的 `AiaoRx.workingTree`
 * 就都成了非可选，包括那些从没 `use(aiaoRxPluginWorkingTree)` 过的库；而入口真正挂上是在插件
 * **构造器**里（`plugin.ts` 的 `defineProperty`）。两件事错位的那段缝里，编译期一声不吭，
 * 运行时给出 `undefined`。
 *
 * **在建入口这一步抛，而不是留给第一次 `status()`**：晚抛的那一版，异常从命令层内部冒出来，
 * 堆栈顶端写着「读 status 失败」，而成因在更早的接线那一步，读的人要一路回溯。三端 hook 的
 * TSDoc 对这件事的承诺也是「数据库取不到时**抛错而不是**返回一份『一切干净』的默认值」——
 * 把「入口没接上」伪装成「没有未提交变更」，恰好是最需要出声的时候不出声。
 *
 * 与 `versionManager` 的「现取」形态不同步是有意的：那一个由历史插件在**连接纪元内**装卸，
 * 这一个从 `use()` 那一刻起就不再变（见 {@link WorkingTreeManager} 的类注释），取一次即可。
 */
const assertWorkingTreeEntry = (database: AiaoRx): WorkingTreeManager => {
  // 显式写出 `| undefined`：`declare module` 给的静态类型是非可选的，不放宽的话下面这句
  // 守卫会被 lint 判成恒真而删掉——把唯一拦得住它的那道检查删在「类型说它不可能」的理由上。
  const workingTree: WorkingTreeManager | undefined = database.workingTree;
  if (!workingTree) {
    throw new AiaoRxError(
      '这个数据库上没有 workingTree 入口：它由 use(aiaoRxPluginWorkingTree) 在插件构造时挂上。' +
        '先装插件，再建工作树命令入口。'
    );
  }
  return workingTree;
};

/**
 * 把二十二个命令接到状态格子上。
 *
 * @param database - 宿主库；命令取的是它的 `workingTree` 与 `versionManager` 两个入口
 * @param patch - 每一次相位变化的落点；见 {@link WorkingTreeStatePatch}
 * @returns 见 {@link WorkingTreeCommands}
 *
 * @remarks
 * **命令把错误原样继续抛**（§1「抛同一组错误码」）。只记进状态、不抛，会让
 * `await entry.commit(msg, opts)` 在提交失败时静静地往下走——调用方拿到的是一个已经
 * resolve 的 promise，而工作树一个字节都没动。状态与异常在这里不是二选一：状态供模板
 * 直接绑，异常供调用方的控制流用。
 *
 * **`CommitConflict` 不翻译成异常**：`ok: false` 是一次成功调用的**结果**，§4 说它是
 * 「可重试的返回值，不是崩溃」。它落在 `success` 相位，界面读 `result.ok` 决定要不要
 * 提示重试。`restore()` 的五个被拒成因同理：脏工作树与不兼容要用户去处理，不可达与只在侧枝上
 * 是问错了节点，冲突要重来一次——五者都不是崩溃。
 *
 * **`restore()` 之后不顺手重读会话。** 它重读 status（工作树刚从 clean 变脏），但不发第二轮
 * `restoreSession()`：刚建的那个 `sessionId` 已经在返回值里，而「这个会话还成不成立」的唯一
 * 出口是 `status()` 的 `restoring` / `conflicted` 两位——那份摘要上一行已经重读过了。
 * 同理，`commit()` / `discard()` 也不重读会话，尽管两者都会结束它：三处各加一轮查询，换来的
 * 是一份没有任何判定依赖它的补充信息。
 *
 * **收整个库而不是只收 `workingTree`。** 清单第十一项 `switchBranch` 挂在 `versionManager` 上
 * （contracts/core-api.md §6 把它钉在那里，判定才走系统贡献口子回到本插件）；只收工作树入口
 * 的话，这一项只能由三端各自去取 `versionManager` 再各自接一遍状态——而「切完要不要重读
 * status」这类判定正是本文件存在的理由，三份实现迟早有一份忘了重读。
 *
 * @public
 */
export const createWorkingTreeCommands = (database: AiaoRx, patch: WorkingTreeStatePatch): WorkingTreeCommands => {
  const workingTree = assertWorkingTreeEntry(database);
  // 现取而不是构造时存一份：`versionManager` 由历史插件在**连接纪元内**用
  // `defineProperty` 装上、释放时删掉（见 `rx-plugin-history/src/plugin.ts`），
  // 构造那一刻取一次等于把入口钉死在第一个纪元上。
  const versionManager = (): VersionManager => database.versionManager;
  const sinkFor = createLatestOnlyPatch(patch);
  const runStatus = (): Promise<WorkingTreeStatus> =>
    trackWorkingTreeQuery(sinkFor('statusState'), isWorkingTreeStatusEmpty, () => workingTree.status());

  /**
   * 一次改动之后把 status 重读一遍。
   *
   * 工作树没有变更流：没有任何东西会在 `commit()` 落地之后主动推一份新的 status 过来
   * （核心侧至今没有这条流，不是这里偷懒）。不重读的话，用户刚提交完，面板上仍写着
   * 「3 条未提交变更」。
   *
   * 重读失败被**吞掉**，因为它已经落进 `statusState` 的 `error` 相位了——再抛一次会把
   * 一次成功的提交在调用方那里变成失败，而提交确实成功了。
   */
  const refreshStatus = (): Promise<void> =>
    runStatus().then(
      () => undefined,
      () => undefined
    );

  // 分支列表只在读过一次之后才跟着命令重读：没人看列表的入口不该在每次切分支后多发一轮查询
  let branchesWatched = false;
  const runListBranches = (): Promise<readonly WorkingTreeBranch[]> => {
    branchesWatched = true;
    return trackWorkingTreeQuery(sinkFor('branchesState'), isWorkingTreeBranchListEmpty, () =>
      versionManager().listBranches()
    );
  };
  // 重读失败已经落进 `branchesState` 的 error 相位，与 `refreshStatus` 同理不再抛
  const refreshBranches = async (): Promise<void> => {
    if (!branchesWatched) return;
    await runListBranches().then(
      () => undefined,
      () => undefined
    );
  };

  return {
    isEnabled: () => trackWorkingTreeCommand(sinkFor('isEnabledState'), () => workingTree.isEnabled()),

    enable: async () => {
      const info = await trackWorkingTreeCommand(sinkFor('enableState'), () => workingTree.enable());
      await refreshStatus();
      return info;
    },

    enableIfEmpty: async () => {
      const result = await trackWorkingTreeCommand(sinkFor('enableIfEmptyState'), () => workingTree.enableIfEmpty());
      await refreshStatus();
      return result;
    },

    status: runStatus,

    diff: options =>
      trackWorkingTreeQuery(sinkFor('diffState'), isWorkingTreeDiffEmpty, () => workingTree.diff(options)),

    listCommits: options =>
      trackWorkingTreeQuery(sinkFor('listCommitsState'), isCommitLogPageEmpty, () => workingTree.listCommits(options)),

    commitChanges: commitId =>
      trackWorkingTreeQuery(sinkFor('commitChangesState'), isCommitChangeSetPageEmpty, () =>
        workingTree.commitChanges(commitId)
      ),

    commit: async (message, options) => {
      // 抛出来的（`empty_commit` 之类）直接往上走，status 保持原样——什么都没提交，
      // 也就没有什么可重读的。走到下一行只可能是 `ok: true` 或 `ok: false` 的返回值，
      // 而两者都意味着别人或自己动过工作树。
      const result = await trackWorkingTreeCommand(sinkFor('commitState'), () => workingTree.commit(message, options));
      await refreshStatus();
      return result;
    },

    discard: async options => {
      const result = await trackWorkingTreeCommand(sinkFor('discardState'), () => workingTree.discard(options));
      await refreshStatus();
      return result;
    },

    restore: async (target, options) => {
      // 与 commit 同形：抛出来的（能力未启用、提交图损坏）意味着一个字节都没写进工作树，
      // 直接往上走，status 保持原样。走到下一行则无论 ok 与否都要重读——`ok: true` 是工作树
      // 刚多了一整个 commit 的条目，`ok: false` 的每一种成因都在说面板上那份摘要已经过期：
      // `dirty_working_tree` 是它显示的「没有未提交改动」不成立，`conflict` 是三个捕获位已经旧了。
      const result = await trackWorkingTreeCommand(sinkFor('restoreState'), () => workingTree.restore(target, options));
      await refreshStatus();
      return result;
    },

    restoreSession: () =>
      trackWorkingTreeQuery(sinkFor('restoreSessionState'), isWorkingTreeRestoreSessionEmpty, () =>
        workingTree.restoreSession()
      ),

    switchBranch: async (branchId, options) => {
      // 被拒（`requireClean` 撞上脏工作树、`expectedActivationRevision` 过期）与出错在这里是
      // 同一件事：两者都**抛**，与 `commit()` 的 CAS 落败不同——那一个是「调用成功、结果是
      // 冲突」，而这一个连切换都没发生。翻成返回值会让调用方以为自己已经在新分支上了。
      await trackWorkingTreeCommand(sinkFor('switchBranchState'), () =>
        versionManager().switchBranch(branchId, options)
      );
      // 切过去之后那份摘要属于**另一条**分支：`branchId`、`entryCount`、三个 revision 全换了人。
      // 不重读的话面板上留着的是上一条分支的未提交计数，而用户正要按着它决定提不提交。
      await refreshStatus();
      await refreshBranches();
    },

    checkBranchFromCommit: (...args) =>
      trackWorkingTreeCommand(sinkFor('checkBranchFromCommitState'), () => workingTree.checkBranchFromCommit(...args)),

    // 不重读 status：新分支建好了，当前分支的工作树一格都没动。切过去由调用方接着调 `switchBranch()`，那一步会重读
    createBranchFromCommit: async (...args) => {
      const result = await trackWorkingTreeCommand(sinkFor('createBranchFromCommitState'), () =>
        workingTree.createBranchFromCommit(...args)
      );
      await refreshBranches();
      return result;
    },

    importCommits: async (commits, options) => {
      // 与 restore 同形：抛出来的（能力未启用、提交图损坏、加密列里的明文）一个字节都没写，status 保持原样。
      // 走到下一行则无论 ok 与否都要重读——成功是 HEAD 刚快进过，`headRevision` 换了；被拒的成因里 `conflict` /
      // `dirty_working_tree` 都在说面板上那份摘要已经过期。
      const result = await trackWorkingTreeCommand(sinkFor('importCommitsState'), () =>
        workingTree.importCommits(commits, options)
      );
      await refreshStatus();
      await refreshBranches();
      return result;
    },

    exportCommits: options =>
      trackWorkingTreeQuery(sinkFor('exportCommitsState'), isCommitExportPageEmpty, () =>
        workingTree.exportCommits(options)
      ),

    // 建分支、删分支都不动当前分支的工作树，不重读 status；分支列表变了，读过的话重读
    createBranch: async (branchId, fromChangeId) => {
      const branch = await trackWorkingTreeCommand(sinkFor('createBranchState'), () =>
        versionManager().createBranch(branchId, fromChangeId)
      );
      await refreshBranches();
      return branch;
    },

    removeBranch: async branchId => {
      await trackWorkingTreeCommand(sinkFor('removeBranchState'), () => versionManager().removeBranch(branchId));
      await refreshBranches();
    },

    compareBranches: (fromBranchId, toBranchId) =>
      trackWorkingTreeCommand(sinkFor('compareBranchesState'), () =>
        versionManager().compareBranches(fromBranchId, toBranchId)
      ),

    listBranches: runListBranches,

    importCommitsToBranch: async (branchId, commits, options) => {
      const result = await trackWorkingTreeCommand(sinkFor('importCommitsToBranchState'), () =>
        workingTree.importCommitsToBranch(branchId, commits, options)
      );
      await refreshBranches();
      return result;
    },

    branchSummary: baseBranchId =>
      trackWorkingTreeCommand(sinkFor('branchSummaryState'), () => workingTree.branchSummary(baseBranchId))
  };
};
