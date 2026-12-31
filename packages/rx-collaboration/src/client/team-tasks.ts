import { AiaoRxUniqueViolationError } from '@aiao/rx';
import { renewEntityWriteExpectations } from '@aiao/rx-model';
import type { TeamSquashMerge } from '@aiao/rx-plugin-team';
import {
  CommitErrorCode,
  type CommitImportResult,
  type WorkingTreeBranchFromCommitOptions,
  type WorkingTreeRestoreResult
} from '@aiao/rx-plugin-working-tree';
import { serializeCommitExchangeRecord, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { commitBatchLimit, parseCommits } from '../commit.js';
import {
  CollaborationError,
  demand,
  type Command,
  type Commit,
  type Records,
  type Resolution,
  type SchemaManifest
} from '../model.js';
import { schemaModel } from '../schema.js';
import { snapshotGrants, spaceFeatureState } from '../space-features.js';
import {
  firstParentChain,
  mergeUpdate,
  referencedIds,
  successionMessage,
  threeWayOf,
  touchedOf,
  updateProblems,
  type UpdateGroups,
  type UpdateMerge,
  type UpdatePlan,
  type UpdateUnit
} from './branch-update.js';
import {
  carryBlocker,
  carryRefusal,
  handoverRefusal,
  judgeCarry,
  pushedInserts,
  readCurrent,
  readMain,
  repeatedRefusal,
  restoredChanges,
  type CarryEntry
} from './carry.js';
import type { ExchangeBranch, ExchangePage } from './commit-download.js';
import {
  planRestore,
  reloadRecords,
  type ReloadBranch,
  type ReloadExport,
  type ReloadPlan,
  type UnreadableBranch
} from './local-copy-reload.js';
import {
  classifyImportRejection,
  localCopyError,
  localCopyOf,
  mirrorChanges,
  mirrorUnitKey,
  moveForbiddenReason,
  readCountedParts,
  type ImportRejection,
  type ImportTarget,
  type MirrorPackage
} from './local-copy-repair.js';
import type { MergedMovePlan } from './merged-branch.js';
import { pendingRecord } from './pending-requests.js';
import { foldPending, pendingAfter, pendingUnits, readPendingParts, type PendingRow } from './pending-rows.js';
import { summarizePull, type PullSummary } from './pull-summary.js';
import {
  commitLimit,
  currentPushLimits,
  oversizeReason,
  refusedPush,
  refusedVersion,
  splitLimit
} from './push-limits.js';
import type { RepairStore } from './repair-store.js';
import type { SpaceLock, SpaceMessage, SpaceOperation, SpaceTurn } from './space-lock.js';
import type { SuccessorMovePlan, SuccessorTask } from './succeeded-branch.js';
import {
  contextKey,
  followedEntry,
  nothingUnpushed,
  successorEntry,
  updatedEntry,
  type CarryMarker,
  type Context,
  type MergedMove,
  type NameSource,
  type PendingUpload,
  type SpaceLoadProgress,
  type SuccessionMarker,
  type TaskEntry,
  type TaskLedger
} from './task-ledger.js';
import type { RecordChange, TeamDatabase, TeamScope, TreeLogEntry, TreeStatus } from './team-database.js';
import { injectedOutcome, reachTestPoint, testLimit } from './test-points.js';
import { tx } from './translate.js';
import { writeOrder } from './write-order.js';

/** 打开团队库的函数：生产里是 `scope => openTeamDatabase(应用的工厂, scope, 身份, 全局会话)`，单测里交出内存桩。 */
export type TeamOpener = (scope: TeamScope, options?: { readonly localFirst: boolean }) => Promise<TeamDatabase>;
/** 按空间给出锁与通道（ADMIN-US-250）；运行时没有 Web Locks 与 BroadcastChannel 时返回 undefined，不协调。 */
export type SpaceCoordinator = (scope: TeamScope) => SpaceLock | undefined;
/** 空间级事件：本页进出独占段（`busy` / `idle`），或另一个标签页发来的消息（`remote`）。 */
export type SpaceEvent =
  | { readonly type: 'busy'; readonly operation: SpaceOperation }
  | { readonly type: 'idle' }
  | { readonly type: 'remote'; readonly message: SpaceMessage };
/**
 * 读一页下发记录：`after` 是本机已有的、这条分支第一父链上的最后一个提交（它连同祖先都不再下发），还没有时为 null、从根开始，即
 * `CommitDownloads.page()` 绑定当前团队之后的样子。
 */
export type ExchangeDownload = (branch: ExchangeBranch, after: string | null) => Promise<ExchangePage>;
/** 服务端任务行里打开任务要用的部分：ID、名称、共同起点与远端头。 */
export interface RemoteTask {
  readonly id: string;
  readonly name: string;
  readonly base: string;
  readonly head: string;
}
/** 任务分支上共同起点之后的一个本机提交（新到旧列出）：是否已被服务端确认取决于它是否不晚于远端头。 */
export interface LocalCommit {
  readonly id: string;
  readonly parentId: string;
  readonly authorId: string | null;
  readonly message: string;
  readonly synced: boolean;
}
/**
 * 打开着的任务在界面上的状态（ADMIN-US-205 AC#3～5 的后三种；「未保存」是表单状态，在应用的编辑界面里）：
 * `saved` 是已保存未提交的工作树条目数，`unpushed` 是已提交未同步的提交数，两者都为 0 且没有待确认上传即已同步。
 */
export interface TaskView {
  readonly context: Context;
  readonly name: string;
  /** 名称的来源：未命名即界面上的「主干」位置（ADMIN-US-249）。 */
  readonly nameSource: NameSource;
  /** 云端是否已登记这条分支：未登记的第一次推送带上名称与起点（ADMIN-US-229）。 */
  readonly registered: boolean;
  /** 起点之后已经落到本机主干的版本数（ADMIN-US-230 拉取落地时累加）。 */
  readonly behind: number;
  readonly base: string;
  readonly branchId: string;
  /** 服务端最近确认的任务头。 */
  readonly remoteHead: string;
  /** 本机任务分支的头。 */
  readonly localHead: string;
  /** 已保存未提交的工作树条目数（`status().entryCount`）。 */
  readonly saved: number;
  /** 工作树来自一次未结束的历史恢复。 */
  readonly restoring: boolean;
  /** 共同起点之后的本机提交，新到旧。 */
  readonly commits: readonly LocalCommit[];
  /** 远端头之后、尚未被服务端确认的本机提交数。 */
  readonly unpushed: number;
  /** 正在确认中的上传（至多一条）。 */
  readonly uploads: readonly PendingUpload[];
  /** 另存为新任务时带走的本机头；原任务之后可以跟随远端。 */
  readonly forkArchive?: { readonly taskId: string; readonly head: string };
}
/** 历史恢复被平台拒绝的成因（平台 `WorkingTreeRestoreResult` 的 `reason`）。 */
export type RestoreRejection = Extract<WorkingTreeRestoreResult, { ok: false }>['reason'];
/**
 * 恢复到主干上的某个版本的结果（ADMIN-US-258）：成功时是新分支的状态与恢复的条数；否则是成因——平台拒绝的五种，或 `nothing`（目标与本机
 * 主干头的数据相同，没有可恢复的改动）。不成功时零变化。
 */
export type RestoreOutcome =
  | { readonly ok: true; readonly view: TaskView; readonly restored: number }
  | { readonly ok: false; readonly reason: RestoreRejection | 'nothing' };
/** 轻修复「搬到新分支」的结果（ADMIN-US-236）：结束时所在位置的状态、搬走的条数与新分支的名称。 */
export interface MirrorMoved {
  readonly view: TaskView;
  readonly count: number;
  readonly name: string;
}
/** 轻修复的输入：数据模式清单（读记录字段、写入顺序）、新分支的名称、搬完要回到的平台分支与身份是否联网确认过。 */
export interface MirrorMoveOptions {
  readonly schema: SchemaManifest;
  /** 新分支的名称（「找回 〈日期时间〉」）；与我已有的分支重名时在末尾加序号 */
  readonly name: string;
  /** 搬完要回到的平台分支（本页打开着的分支）；不给时取拉取前记下的位置 */
  readonly origin?: string | null;
  /**
   * 身份联网确认过（同 {@link TeamTasks.locate} 的 `verified`）：为 true 时搬完可以停到本会话没解锁过的已命名分支上（刷新后进入时被
   * 位置自检拦下的页面回到拉取前的分支）并解除它的锁定；离线进入、还没联网确认时为 false，只停到本会话解锁过的或未命名的位置上
   */
  readonly verified: boolean;
  /**
   * 联网确认用的读取（团队页）发出之前此设备上这个账号的锁定戳（同 {@link TeamTasks.locate} 的 `lockStamp`）：搬完停到的位置只在锁定戳
   * 仍是它时解除锁定，期间另一个标签页锁过就仍锁着（契约 C01 修订第 ⑥ 项）；不给时取调用这一刻的。`verified` 为 false 时不用
   */
  readonly lockStamp?: number;
}
/** 接替登记命令（ADMIN-US-256）不含幂等键的部分：幂等键记在被接替分支条目的接替标记里。 */
export type SuccessionCommand = Omit<Extract<Command, { type: 'succeed' }>, 'operationId'>;
/**
 * 发出接替登记的结果（由控制器经命令队列发出，{@link TeamTasks.applyUpdate} 的 `send`）：被接受（带回执里接替分支的头）、结果不确定（控制器
 * 已写下待确认记录），或被明确拒绝。后两种带原错误，由更新分支原样抛出。
 */
export type SuccessionSent =
  | { readonly kind: 'accepted'; readonly head: string }
  | { readonly kind: 'uncertain' | 'refused'; readonly error: unknown };
/**
 * 重试待确认的接替登记之前重新导出的结果（ADMIN-US-256 AC#5，{@link TeamTasks.successionCommits}）：接替标记里的接替分支标识与新起点，
 * 以及从承载接替分支的平台分支重新导出的版本链（最后一个版本就是接替标记记下的接替分支的头；重放为空时为空数组）。
 */
export interface SuccessionReplay {
  /** 接替分支的云端标识（第一次发出时本机生成的那个） */
  readonly taskId: string;
  /** 新起点 */
  readonly base: string;
  /** 新起点之后的版本链，序列化同第一次发出 */
  readonly commits: Commit[];
}
/** 更新分支第二段的输入（{@link TeamTasks.applyUpdate}）。 */
export interface UpdateApplyOptions {
  /** 数据模式清单：记录字段、写入顺序与定向检查的规则 */
  readonly schema: SchemaManifest;
  /** 冲突处理面板交出的选择（没有冲突时为空） */
  readonly resolutions: readonly Resolution[];
  /** 已推送的分支：发出接替登记（幂等键与命令）；仅在此设备的分支不用 */
  readonly send?: (command: SuccessionCommand, operationId: string) => Promise<SuccessionSent>;
}
/** 把修改搬到更新后的分支第二段的输入（{@link TeamTasks.applyMoveToSuccessor}）。 */
export interface SuccessorMoveOptions {
  /** 取回接替分支的下发接口 */
  readonly download: ExchangeDownload;
  /** 数据模式清单：记录字段与写入顺序 */
  readonly schema: SchemaManifest;
  /** 冲突处理面板交出的选择（没有冲突时为空） */
  readonly resolutions: readonly Resolution[];
}
/** 修改搬到更新后的分支之后：停在接替分支上的状态与搬过去的修改项数。 */
export interface SuccessorMoved {
  readonly view: TaskView;
  readonly count: number;
}
/** 逐项选择后搬到新分支第二段的输入（{@link TeamTasks.applyMergedMove}，ADMIN-US-256 AC#7）。 */
export interface MergedMoveOptions {
  /** 数据模式清单：记录字段与写入顺序 */
  readonly schema: SchemaManifest;
  /** 冲突处理面板交出的选择（没有冲突时为空） */
  readonly resolutions: readonly Resolution[];
  /** 新分支的名称（「原分支名（合并后的修改）」，与我的分支重名时调用方已加序号） */
  readonly name: string;
  /** 云端登记的、我的分支名称（本机记录里没有的也算重名） */
  readonly others: readonly string[];
}
/**
 * 逐项选择后搬完（ADMIN-US-256 AC#7）：记进已合并分支本机记录的去向（已搬走且已关闭，条目随之消失），以及停在新分支上时它的状态——这条
 * 已合并的分支原来就是当前分支时停到新分支上；不是时回到原来的位置，为 null。
 */
export interface MergedMoved {
  readonly move: Extract<MergedMove, { state: 'moved' }>;
  readonly view: TaskView | null;
}
/** 放回推不上去的版本时的选项（{@link TeamTasks.reopenRefused}）。 */
export interface ReopenOptions {
  /** 云端头之后的版本都看，不停在待确认的那一批：另存从云端头起带走全部版本，不等那一批的结果 */
  readonly whole?: boolean;
  /** 用户核对清单时的捕获位：与此刻对不上说明之后又保存过，不放回、交回 `stale` */
  readonly captured?: TreeStatus;
}
/** 放回的结果：放回了（连同放回之后的分支状态与捕获位）、没有要放回的，或捕获位已过期。 */
export type ReopenOutcome =
  | { readonly kind: 'reopened'; readonly view: TaskView; readonly status: TreeStatus }
  | { readonly kind: 'none' | 'stale' };
/** 更新分支完成后：结束时所在分支（已推送的那种是接替分支）的状态与按所选合并的结果。 */
export interface UpdateApplied {
  readonly view: TaskView;
  readonly merge: UpdateMerge;
}
/**
 * 独占段的选项（{@link TeamTasks.guarded} 与只读的独占段共用）：`queue` 时排队等另一页结束（进入空间、另存落地，`onWait` 在要排队时调用一次）；
 * `advanced` 是随 `end` 告诉其他标签页的撤销边界推进了没有（只读的独占段为 false，ADMIN-US-256），缺省为推进了。
 */
interface SectionOptions {
  readonly queue?: boolean;
  readonly onWait?: () => void;
  readonly advanced?: boolean;
}
/** 共享分支在团队库里的镜像分支：只经导入推进，用户不在这里编辑。 */
export const sharedBranchId = 'main';
/** 运行时没有修复包存储（IndexedDB）时修复停用的说法。 */
export const repairStoreMissing = '此浏览器不能保存修复进度，无法修复本机副本';
/** 一次请求里提交之外的部分（命令类型、任务 ID、幂等键、期望头）预留的字节数。 */
const envelopeBytes = 4096;
const utf8 = new TextEncoder();

/**
 * 团队任务在团队库（平台 working-tree）上的全部本机动作：镜像共享分支、按任务建分支并导入远端提交、形成提交、
 * 交出待上传的交换记录、放弃、恢复、另存与快进。记录、工作树与提交都在团队库里，账本只记同步与解锁需要的元数据。
 *
 * @remarks
 * - 同一时刻只开一个团队库（当前用户 × 团队 × 应用），换作用域时先关旧库；
 * - 所有动作串行执行：切分支、导入与提交都依赖「当前分支」，交错执行会把别的任务的数据写进这个任务；
 * - 解锁按会话：联网验证打开（{@link TeamTasks.prepare}）或离线冷启动（{@link TeamTasks.coldRestore}）之后，任务才可操作；
 *   退出账号锁定账本里该用户的全部任务并关库，迟到的结果按纪元丢弃。
 */
export class TeamTasks {
  private userId: string | null = null;
  private readonly unlocked = new Set<string>();
  private generation = 0;
  private current?: TeamDatabase;
  /** 放开当前库的「库开着」锁（{@link SpaceLock.holdOpen}，ADMIN-US-234 AC#6）：关库之后调用。 */
  private releaseOpen?: () => void;
  private queue: Promise<unknown> = Promise.resolve();
  /** 串行队列里正在执行的动作数（{@link TeamTasks.operating}）。 */
  private running = 0;
  /** 已发起、还没结束的动作数（含排队等跨标签页的锁与串行队列的）：{@link TeamTasks.pending}。 */
  private outstanding = 0;
  /** 当前空间的锁与通道（ADMIN-US-250）：换空间时换一把；没有协调能力时为 undefined。 */
  private space?: { readonly key: string; readonly lock: SpaceLock; readonly unsubscribe: () => void };
  private readonly spaceListeners = new Set<(event: SpaceEvent) => void>();
  /** 定位置或「搬到新分支」时续做完了中断的轻修复、还没被取走的工作台（ADMIN-US-236，{@link TeamTasks.takeSettledMirrorMove}），键是 身份 × 团队 × 应用。 */
  private readonly settledMirror = new Set<string>();
  /** 会话纪元：登录、退出与释放都会推进它，迟到的结果据此丢弃。 */
  get epoch() {
    return this.generation;
  }
  /** 当前打开的团队库；没有时为 undefined。 */
  get database(): TeamDatabase | undefined {
    return this.current;
  }
  /**
   * 有已发起、还没结束的动作（含还在排队、尚未打开团队库的进入）：这时团队库随时可能被打开，移除工作台副本前要让本页离开
   * （ADMIN-US-234 AC#6）。
   */
  get pending(): boolean {
    return this.outstanding > 0;
  }
  /**
   * 本页正在执行串行队列里的动作（切换、拉取、带走、恢复等）：其间的本机写入是动作自己写的，不是界面的保存，
   * 不做落点的事后核对（ADMIN-US-250 AC#9）。
   */
  get operating(): boolean {
    return this.running > 0;
  }
  /** 有修复包存储、本机副本修复可用（ADMIN-US-236）；运行时没有 IndexedDB 时为 false。 */
  get repairable(): boolean {
    return this.repairs !== null;
  }
  /** 修复包存储（ADMIN-US-236 重新载入本机副本的进度存在这里）；运行时没有 IndexedDB 时为 null。 */
  get repairStore(): RepairStore | null {
    return this.repairs;
  }
  /**
   * @param ledger 本机任务账本。
   * @param open 打开团队库。
   * @param coordinate 按空间给出锁与通道（ADMIN-US-250）；不给时不协调。
   * @param repairs 本机副本修复的修复包存储（ADMIN-US-236）；为 null 时修复停用（运行时没有 IndexedDB），进入时也没有要续做的修复。
   */
  constructor(
    readonly ledger: TaskLedger,
    private readonly open: TeamOpener,
    private readonly coordinate: SpaceCoordinator = () => undefined,
    private readonly repairs: RepairStore | null = null
  ) {}
  /**
   * 订阅空间级的事件（ADMIN-US-250）：本页进出独占段（遮罩）与另一个标签页发来的消息（跟随、重算计数）。
   * @returns 退订函数
   */
  onSpace(listener: (event: SpaceEvent) => void): () => void {
    this.spaceListeners.add(listener);
    return () => void this.spaceListeners.delete(listener);
  }
  /**
   * 跟随方：排队等另一个标签页的独占段结束（没有协调能力时立即返回）。
   * @returns 发起页结束时所在的平台分支与撤销边界推进了没有（只读的独占段为 false）；没收到它的 `end`（发起页被关掉或崩溃、没有协调能力）时
   * 为 undefined
   */
  waitTurn(): Promise<SpaceTurn | undefined> {
    return this.space?.lock.waitTurn() ?? Promise.resolve(undefined);
  }
  /**
   * 推送段（ADMIN-US-250）：另一个标签页在推送或在独占段里时按 `running` 拒绝。
   * @param advanced - 按结果判断撤销边界推进了没有，随推送段的 `end` 告诉其他标签页（见 {@link SpaceLock.push}）；不给时按推进了
   */
  pushing<T>(scope: TeamScope, work: () => Promise<T>, advanced?: (result: T) => boolean): Promise<T> {
    const lock = this.lockFor(scope);
    return lock ? lock.push(work, advanced) : work();
  }
  /** 本页有本机写入，或确认了上次推送的结果：其他标签页重读打开着的分支、重算 ↑N。 */
  announceChange(): void {
    this.space?.lock.changed();
  }
  /** 以某个用户登录；换用户时先按退出处理（锁定原用户的任务、关库）。 */
  async login(userId: string): Promise<void> {
    if (this.userId && this.userId !== userId) await this.logout();
    this.userId = userId;
  }
  /** 退出：锁定该用户账本里的全部任务，清空解锁状态并关闭团队库；团队库里的数据保留。 */
  async logout(): Promise<void> {
    const userId = this.userId;
    this.userId = null;
    this.unlocked.clear();
    this.generation++;
    if (userId) this.ledger.lock(userId);
    this.closeSpace();
    await this.detach();
  }
  /** 释放：之后不再响应任何结果，团队库在后台关闭。 */
  dispose(): void {
    this.userId = null;
    this.unlocked.clear();
    this.generation++;
    this.closeSpace();
    void this.detach();
  }
  /**
   * 离线冷启动：缓存授权未过期时，交出该用户联网验证过、未锁定的任务并解锁它们；过期即拒绝。
   * @param expiresAt 缓存授权的到期时刻（毫秒）。
   */
  async coldRestore(userId: string, expiresAt: number, now: number): Promise<TaskEntry[]> {
    demand(expiresAt > now, 'locked', '会话已过期，请联网登录');
    await this.login(userId);
    const entries = this.ledger.list(userId).filter(entry => !entry.locked && entry.verifiedAt > 0);
    entries.forEach(entry => this.unlocked.add(contextKey(entry.context)));
    return entries;
  }
  /** 任务必须属于当前用户、已在本会话解锁，且纪元未变，否则按已锁定拒绝。 */
  assert(context: Context, epoch = this.generation): void {
    demand(
      this.userId === context.userId && this.unlocked.has(contextKey(context)) && epoch === this.generation,
      'locked',
      '工作台里的修改已锁定，请重新验证身份与权限'
    );
  }
  /**
   * 进入空间（ADMIN-US-237）：打开这个空间的团队库（持有查看权的成员都会进来）；此设备还没完成首次载入时把主干载入
   * 本机主干镜像，逐页导入，最后一页导入成功之后才记下「已载入完成」。之后再进入不再下载，只由用户点拉取（C07）。
   * 中途失败时不记标记，下次进入按首次处理，已导入的版本不重下（以本机主干头为已知版本）。载入在主干镜像上导入，结束（含中途失败）
   * 时切回载入前激活的分支，再由定位置恢复工作状态。载入前的分支切到主干镜像之前
   * 就记进本机记录、切回之后清除：载入途中标签页被关或崩溃（收尾没有执行、库停在主干镜像上）时，下次进入续完载入之后据它切回那条分支。
   *
   * 进度（ADMIN-US-239）：开始时报一次（已载入的数量取本机记录，总数未知），之后每导入一页报一次，总数是「这一页之前已载入的 +
   * 服务端给出的剩余版本数」，载入途中主干前进时随之变大；进度同时记进本机记录，同一账号的其他标签页据它显示同一进度。
   * 排队等锁期间另一个标签页载入了一部分又中断（它被关掉或断网）时，本页拿到锁也不自己续传，按 `network` 报出（进度页显示已暂停），
   * 用户点「重试」时以 `resume` 再进入才续传（C07：只有用户发起的才导入）。
   *
   * @param onProgress - 进度报告
   * @param options - `resume`：用户点了重试，拿到锁即续传
   * @returns 这次是不是首次载入
   */
  enterSpace(
    scope: TeamScope,
    download: ExchangeDownload,
    onProgress?: (progress: SpaceLoadProgress) => void,
    options: { readonly resume?: boolean } = {}
  ): Promise<{ readonly firstLoad: boolean }> {
    let waited = false;
    // 排队的独占段（ADMIN-US-250 AC#14）：两个标签页同时首次进入时只有一页下载，另一页等它结束、读到已载入的标记
    return this.guarded(
      scope,
      'enter',
      async () => {
        const database = await this.attach(scope);
        if (this.ledger.spaceLoaded(scope)) return { firstLoad: false };
        const progress = this.ledger.spaceLoadProgress(scope);
        // 等过锁、而载入停在中途：另一个标签页载到一半中断了，等用户点重试
        demand(options.resume || !waited || progress === null, 'network', '另一个标签页的首次载入已中断');
        let loaded = progress?.loaded ?? 0;
        const report = (total: number | null) => {
          const progress = { loaded, total };
          this.ledger.setSpaceLoadProgress(scope, progress);
          onProgress?.(progress);
        };
        report(null);
        // 载入完或中途失败后切回载入前激活的分支，再由定位置恢复工作状态
        const current = await database.currentBranch();
        const origin = await this.loadOrigin(database, scope, current);
        if (current !== sharedBranchId) await database.switchBranch(sharedBranchId);
        // 测试注入点：读到一页之后、导入之前（AC#11 注入本机写入失败）
        const paged: ExchangeDownload = async (branch, after) => {
          const page = await download(branch, after);
          await reachTestPoint('first-load-page');
          return page;
        };
        const head = await pull(
          database,
          paged,
          { branch: 'shared' },
          {
            after: await this.mainAfter(database, scope),
            land: intoCurrent(database, 'mirror'),
            onPage: page => {
              const before = loaded;
              loaded += page.imported;
              report(page.remaining === null ? null : before + page.remaining);
            }
          }
        ).finally(async () => {
          if (origin !== sharedBranchId) await database.switchBranch(origin);
          this.ledger.setLoadOrigin(scope, null);
        });
        this.ledger.setMainHead(scope, head);
        this.ledger.markSpaceLoaded(scope);
        return { firstLoad: true };
      },
      true,
      () => (waited = true)
    );
  }
  /**
   * 让出工作台（ADMIN-US-234 移除工作台副本之前）：关掉工作台的锁与通道、关闭团队库，本机记录不锁定（删库失败时副本照常可用）。
   */
  async release(): Promise<void> {
    this.unlocked.clear();
    this.generation++;
    this.closeSpace();
    await this.detach();
  }
  /** 关闭当前团队库（切换团队、退出或锁定时）。 */
  detach(): Promise<void> {
    return this.exclusive(() => this.closeCurrent());
  }
  /**
   * 联网验证之后打开任务：本机没有这个任务的分支时，先镜像共享分支、从任务的共同起点建分支并切过去，再导入任务在服务端已有的提交
   * （提交 ID、父链、作者与服务端一致，ADMIN-US-206 AC#2）；已有分支时只切过去，内容原样保留（远端有新版本时由用户拉取）。
   * 之后解锁任务、记下验证时间（{@link TaskLedger.confirm}：联网确认之后另一个标签页锁过就仍锁着，契约 C01 修订第 ⑥ 项）。新建的分支
   * 没用上（下发失败、期间退出或切换）时切回共享分支并删掉它，不留孤儿分支。
   *
   * @param lockStamp - 联网确认用的读取（团队页）发出之前此设备上这个账号的锁定戳；不给时取调用这一刻的（调用本身就是确认）
   * @param queue - 另一个标签页占着时排队等它，不按 `running` 拒绝：另存已被接受、随后切到新分支时用（ADMIN-US-232 AC#11）
   */
  prepare(
    context: Context,
    task: RemoteTask,
    download: ExchangeDownload,
    lockStamp = this.stamp(context.userId),
    queue = false
  ): Promise<TaskView> {
    demand(context.userId === this.userId, 'locked', '账号不匹配');
    const epoch = this.generation;
    const current = (): void => {
      demand(epoch === this.generation && context.userId === this.userId, 'cancelled', '上下文已切换');
    };
    const open = async (): Promise<TaskView> => {
      const database = await this.attach(scopeOf(context));
      const existing = this.ledger.read(context);
      const entry = existing ?? (await this.createTaskBranch(database, context, task, download, current));
      if (existing) {
        await reachTestPoint('switch-branch');
        await database.switchBranch(existing.branchId);
      }
      current();
      this.ledger.confirm(entry, lockStamp);
      this.unlocked.add(contextKey(context));
      return this.read(database, context);
    };
    return this.guarded(scopeOf(context), 'switch', open, queue);
  }
  /**
   * 进入空间时确定位置（ADMIN-US-249）：库里激活的分支在本机记录里就是当前位置；激活的是记录不认识、有修改的平台分支时补一条
   * 「找回的修改」（系统起名、未登记）留在上面；其余情形复用这个空间里未命名的工作分支，没有就在本机主干头新建一条并切过去。
   * 先删掉指向不存在分支的未命名记录（建分支中途被打断）。位置解锁并记下验证时间。
   * @param options.verified 身份刚联网确认过（默认）；离线进入时为 false，已命名的分支要在本会话解锁过（离线冷启动）才能停上去，
   *   退出时锁定的分支要等联网重新验证。
   * @param options.lockStamp 联网确认用的读取（团队页）发出之前此设备上这个账号的锁定戳：停到的分支只在锁定戳仍是它时解除锁定
   *   （{@link TaskLedger.confirm}），期间另一个标签页锁过就仍锁着（契约 C01 修订第 ⑥ 项）；不给时取调用这一刻的。离线进入时不用。
   * @param options.editable 有编辑权（默认）；没有时只停在未命名的「主干」位置，不停在自己以前的分支上（ADMIN-US-249 AC#11）。
   * @param options.remote 云端登记的、我的分支（空间页投影）：找回的分支是其中一条时记为已登记（ADMIN-US-249）；默认没有。
   * @param options.localFirst 只打开已载入的本机副本，按缓存权限定位到已验证的分支。
   * @param options.reopen 先关掉开着的团队库再打开（跟随另一个标签页、重新定位置，ADMIN-US-250）：本连接内存里的缓存与撤销会话还是旧位置的。
   *   关库也在这一段独占段里，一轮到本页就占住锁、发出 `begin`：先关库再来拿锁，中间别的标签页没有遮罩，用户在那里点的下一步轮到拿锁时
   *   却被这一段拒绝。不记条数：切走的那一页离开时已在它的独占段里记下（{@link TeamTasks.settleCount}）。
   */
  locate(
    scope: TeamScope,
    options: {
      readonly verified?: boolean;
      readonly lockStamp?: number;
      readonly editable?: boolean;
      readonly remote?: readonly RemoteTask[];
      readonly localFirst?: boolean;
      readonly reopen?: boolean;
    } = {}
  ): Promise<TaskView> {
    const { verified = true, editable = true, remote = [], localFirst = false, reopen = false } = options;
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    const stamp = verified ? (options.lockStamp ?? this.stamp(scope.userId)) : null;
    // 进入时排队、不按 `running` 拒绝（ADMIN-US-250 AC#14）：另一个标签页正在建工作分支时等它，随后停到同一个位置
    return this.guarded(
      scope,
      'enter',
      async () => {
        if (localFirst) demand(this.ledger.spaceLoaded(scope), 'offline', '首次进入需要联网');
        if (reopen) await this.closeLibrary();
        const database = await this.attach(scope, localFirst);
        const canEdit = localFirst ? snapshotGrants(database).permissions.includes('edit') : editable;
        // 轻修复在中途被打断（ADMIN-US-236）：先做完或撤回，再照常定位置；做完了就记下（之后这次定位置出错也不丢），由控制器取走
        await this.settleMirrorMove(database, scope, verified);
        const existing = new Set(await database.branchIds());
        for (const entry of this.entriesOf(scope))
          if (entry.nameSource === 'unnamed' && !existing.has(entry.branchId)) this.ledger.remove(entry.context);
        await this.settleCarries(database, scope);
        // 更新分支在中途被打断（ADMIN-US-256）：删掉没完成的新分支、回到原分支，再照常定位置
        await this.settleUpdates(database, scope);
        // 恢复在中途被打断（ADMIN-US-258 AC#10）：回到原分支、删掉没完成的新分支，再照常定位置
        await this.abandonRestore(database, scope);
        let current = await database.currentBranch();
        // 位置自检（ADMIN-US-250）：主干镜像上有本机修改时不切走、不放弃、不推送，交给界面起 mirror-dirty 遮罩；修复归 ADMIN-US-236
        const { entryCount } = await database.tree.status();
        if (current === sharedBranchId && entryCount)
          throw new CollaborationError('mirror-dirty', '本机副本需要修复，修改没有丢', { entryCount });
        const mine = this.entriesOf(scope);
        current = await this.resumeInterruptedPull(database, scope, current, mine, existing);
        const here = mine.find(item => item.branchId === current);
        const openable = here && (!localFirst || this.unlocked.has(contextKey(here.context)));
        const entry =
          (openable && (canEdit || here.nameSource === 'unnamed') ? here : undefined) ??
          (canEdit && !localFirst ? await this.recover(database, scope, current, remote) : undefined) ??
          mine.find(item => item.nameSource === 'unnamed') ??
          (await this.createWorkingBranch(database, scope, '', 'unnamed'));
        demand(
          verified || entry.nameSource === 'unnamed' || this.unlocked.has(contextKey(entry.context)),
          'locked',
          '工作台里的修改已锁定，请重新验证身份与权限'
        );
        return this.enter(database, entry, stamp);
      },
      true
    );
  }
  /**
   * 定位置（{@link TeamTasks.locate}）或「搬到新分支」（{@link TeamTasks.moveMirror}，开头先续做）续做完了这个工作台一次中断的轻修复
   * （ADMIN-US-236）：修改已在新分支上、主干镜像已放弃干净，误写条目已解决。读一次即清；撤回的（新分支没写完，或修改都还在镜像上）与续做
   * 之后镜像上仍有别的写入的不算。续做之后这次定位置出错、或「搬到新分支」随即按主干镜像已干净拒绝时照样记着，下次读到；只在内存里，
   * 刷新即失（条目留到需要处理条目上再点「搬到新分支」时按主干镜像已干净的拒绝撤下）。
   * @param scope - 工作台（身份 × 团队 × 应用）
   * @returns 续做完过、还没被取走
   */
  takeSettledMirrorMove(scope: TeamScope): boolean {
    return this.settledMirror.delete(JSON.stringify([scope.userId, scope.teamId, scope.appId]));
  }
  /**
   * 在本机主干头新建一条本机分支并切过去（ADMIN-US-249）：不登记，第一次推送才登记；原分支的修改留在原分支。
   * @param name 名称；未命名时为空串。
   * @param source 名称来源。
   */
  createLocal(scope: TeamScope, name: string, source: NameSource): Promise<TaskView> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    const stamp = this.stamp(scope.userId);
    return this.guarded(scope, 'switch', async () => {
      const database = await this.attach(scope);
      return this.enter(database, await this.createWorkingBranch(database, scope, name, source), stamp);
    });
  }
  /**
   * 从主干上的某个版本新建本机分支并切过去（照 git 的「从提交新建分支」）：分支的起点是这个版本，不带任何修改，也不动原分支；
   * 不登记，第一次推送才登记。版本必须已在此设备的主干镜像里（平台拒绝时零变化并报 `internal`）。
   * @param commitId 起点版本（主干上、已拉取）。
   * @param name 用户起的名称。
   */
  createAt(scope: TeamScope, commitId: string, name: string): Promise<TaskView> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    const stamp = this.stamp(scope.userId);
    return this.guarded(scope, 'switch', async () => {
      const database = await this.attach(scope);
      await database.switchBranch(sharedBranchId);
      const context = { ...scope, taskId: crypto.randomUUID() };
      const branchId = taskBranchId(context.taskId);
      await this.branchAt(database, branchId, commitId);
      const entry = this.ledger.write(context, () => localEntry(context, branchId, commitId, name, 'user'));
      try {
        await database.switchBranch(branchId);
      } catch (error) {
        await this.dropWorkingBranch(database, entry);
        throw error;
      }
      return this.enter(database, entry, stamp);
    });
  }
  /**
   * 保存即得名（ADMIN-US-249）：当前位置未命名且工作树有修改时写上「<显示名>的修改」（系统起名），与我在这个空间已有的分支重名时
   * 在末尾加序号。只写本机记录，不发云端请求；已得名或没有修改时原样返回。
   * @param displayName 成员显示名（邮箱 @ 之前的部分）。
   */
  nameOnSave(context: Context, displayName: string): Promise<TaskView> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      if (entry.nameSource !== 'unnamed' || !(await this.branchStatus(database, context)).entryCount)
        return this.read(database, context);
      await reachTestPoint('save-written');
      // 取名与写入在同一步里：两个标签页同时保存同一条未命名分支时（本机记录是共用的），先写的得名，后到的看到已得名就不再取名，
      // 不会因为撞上对方刚取的名字而得到带序号的第二个名字（ADMIN-US-250 AC#14）
      this.ledger.write(context, current => {
        if (current!.nameSource !== 'unnamed') return current!;
        const taken = new Set(this.entriesOf(scopeOf(context)).map(item => item.name));
        const stem = tx('{v0}的修改', { v0: displayName });
        let name = stem;
        for (let index = 2; taken.has(name); index++) name = `${stem} ${index}`;
        return { ...current!, name, nameSource: 'system' };
      });
      return this.read(database, context);
    });
  }
  /**
   * 改名（ADMIN-US-249 AC#4）：只对仅在此设备的分支，只改本机记录，来源改为用户起名。去掉首尾空白后不能为空，不超过 10000 个字符
   * （与服务端登记时的规则一致），不与我在这个空间已有的分支重名；第一次推送已发出、回执未确认时停用（登记信息里带着原名称，
   * 服务端按整条命令的指纹比对回执）。
   * @param others 云端登记的、我的分支名称（本机记录里没有的也算重名）。
   */
  rename(context: Context, name: string, others: readonly string[] = []): Promise<TaskView> {
    this.assert(context);
    return this.exclusive(async () => {
      this.renameEntry(context, name, others);
      return this.read(this.databaseOf(context), context);
    });
  }
  /**
   * 分支页上给一条仅在此设备的分支改名（ADMIN-US-253 AC#2）：规则同 {@link TeamTasks.rename}，但不要求它是当前分支，只写这条分支自己的
   * 本机记录键，不改位置、不进独占段；其他标签页经 `storage` 事件跟随。
   * @param others 云端登记的、我的分支名称。
   */
  renameLocal(context: Context, name: string, others: readonly string[] = []): void {
    this.renameEntry(context, name, others);
  }
  /**
   * 分支页上归档或恢复一条仅在此设备的分支（ADMIN-US-253 步骤一）：只写本机记录的归档时间，不改位置；恢复后回到「我的分支」。
   * 当前所在的分支不能归档（`state`，出路是先切到别的分支）。
   * @param archived 归档（true）或恢复（false）
   * @param current 当前所在分支的云端标识；在主干上时为 null
   */
  archiveLocal(context: Context, archived: boolean, current: string | null): void {
    const entry = this.entryOf(context);
    demand(!entry.registered, 'forbidden', '已推送的分支不能在这里归档');
    demand(!archived || context.taskId !== current, 'state', '这是当前所在的分支：先切到别的分支');
    this.ledger.write(context, value => ({ ...value!, archivedAt: archived ? Date.now() : undefined }));
  }
  /**
   * 删除这条分支在此设备上的副本（ADMIN-US-253 AC#4、AC#5、AC#17）：在独占段里删掉平台分支（连同它的工作树与变更，不可变的版本不删），
   * 再删本机记录。当前所在的分支不能删（`state`）。另存出的新分支还要用它的平台分支时（{@link removePlatformBranch}）平台分支留着，本机
   * 记录照样删掉：留着记录的话，再打开这条分支会停回那条平台分支上，放弃过的修改就回来了。
   * @param options.unattended 不是用户点的（在别处删除之后的自动清理）：先看库里有没有没推送的修改（{@link TeamTasks.settleAway}），有就不删，把条数记进
   *   本机记录，交给需要处理里的条目由用户另存或放弃。已放弃的（ADMIN-US-235）不看
   * @returns 删掉了没有；`unattended` 时发现还有修改而留下的为 false
   */
  removeLocal(context: Context, options: { readonly unattended?: boolean } = {}): Promise<boolean> {
    return this.guarded(scopeOf(context), 'remove', async () => {
      const entry = this.entryOf(context);
      const database = this.databaseOf(context);
      demand((await database.currentBranch()) !== entry.branchId, 'state', '这是当前所在的分支：先切到别的分支');
      const unasked = options.unattended && entry.mergedMove?.state !== 'discarded';
      if (unasked && (await this.settleAway(database, entry))) return false;
      const present = (await database.branchIds()).includes(entry.branchId);
      if (present) await removePlatformBranch(database, entry);
      this.ledger.remove(context);
      return true;
    });
  }
  /**
   * 新建分支并把当前的修改带过去（ADMIN-US-249 AC#20、AC#21），只对仅在此设备的分支：不搬数据，当前这条改用新名称（用户起名）。
   * 原名称是用户起的，就在本机主干头另建一条空分支保留原名称（结果与修改清零后用户起名的那条相同）；系统起的不再单独列出。
   * @param others 云端登记的、我的分支名称。
   */
  carry(context: Context, name: string, others: readonly string[] = []): Promise<TaskView> {
    this.assert(context);
    return this.guarded(scopeOf(context), 'switch', async () => {
      const entry = this.entryOf(context);
      const label = name.trim();
      demand(label && label.length <= 10_000, 'invalid', '名称不能为空');
      demand(!entry.registered, 'forbidden', '已推送分支上的修改不能带到新分支，可以留在原分支');
      const mine = this.entriesOf(scopeOf(context));
      demand(!mine.some(item => item.name === label) && !others.includes(label), 'conflict', '与我已有的分支重名');
      const database = this.databaseOf(context);
      if (entry.nameSource === 'user') {
        const keep = await this.createWorkingBranch(database, scopeOf(context), entry.name, 'user');
        await database.switchBranch(entry.branchId);
        this.unlocked.add(contextKey(keep.context));
      }
      this.ledger.write(context, current => ({ ...current!, name: label, nameSource: 'user' }));
      return this.read(database, context);
    });
  }
  /**
   * 新建分支并把已推送分支上的未推送修改带过去（ADMIN-US-273）：先三方判定（分支头、工作树、本机主干头，{@link judgeCarry}），
   * 整组能带走才在本机主干头建新分支、切过去按变更写入这些修改，再切回原分支放弃它们，最后停到新分支上；新分支未登记、用户起名，
   * 原分支未推送回到 0、状态不变，不向云端发命令。任一项带不走就整组都不带、零变化，抛出 `carry`（`details.problems` 逐项写明）；
   * 有存成了却没确认上传的版本时拒绝（`pending`）。先复制后放弃：写入之前在原分支的记录上记进行中标记，放弃之后清除；任一步失败就
   * 删掉新分支、回到原分支；中途被打断时下次进入工作台续做（{@link TeamTasks.locate}）。
   * @param others 云端登记的、我的分支名称（本机记录里没有的也算重名）。
   * @param schema 工作台的数据模式清单：记录字段、系统字段、标题字段与写入顺序。
   * @param options.merged 原分支已合并（ADMIN-US-235 AC#3 的搬到新分支）：存成了却没被云端接受的版本再也传不上去（已合并的分支拒绝上传），
   *   它们的内容与工作树条目折成一组一并带走，带走之后清掉这些版本的待上传记录；调用方先按原幂等键确认过结果。
   */
  carryPushed(
    context: Context,
    name: string,
    others: readonly string[],
    schema: SchemaManifest,
    options: { readonly merged?: boolean } = {}
  ): Promise<TaskView> {
    this.assert(context);
    const stamp = this.stamp(context.userId);
    return this.guarded(scopeOf(context), 'switch', async () => {
      const entry = this.entryOf(context);
      const label = name.trim();
      demand(label && label.length <= 10_000, 'invalid', '名称不能为空');
      const mine = this.entriesOf(scopeOf(context));
      demand(!mine.some(item => item.name === label) && !others.includes(label), 'conflict', '与我已有的分支重名');
      const database = this.databaseOf(context);
      demand(
        options.merged || !carryBlocker(await this.read(database, context)),
        'pending',
        '上次推送的结果尚未确认，先重试或确认上次推送'
      );
      const entries = options.merged ? await unconfirmedEntries(database, entry) : (await database.tree.diff()).entries;
      const current = await readCurrent(database, schema, entries);
      const added = await pushedInserts(database, entry.base);
      const plan = await this.judgeOnMain(database, entry, { schema, entries, current, added });
      const carried = await this.replay(database, entry, label, { ...plan, order: writeOrder(schema) });
      if (options.merged) this.ledger.write(entry.context, current => ({ ...current!, uploads: [] }));
      return this.enter(database, carried, stamp);
    });
  }
  /**
   * 拉取主干（ADMIN-US-230）：把云端主干在本机主干头之后的版本落到主干镜像。停在「主干」位置（未命名、没有修改也没有版本）时在新的
   * 本机主干头重建它（建新的、切过去、删掉旧的平台分支），停在分支上时切回原分支、修改原样保留，这个空间里已命名的分支落后数都加上
   * 这次落地的版本数。下载或导入中途失败时切回原分支，已落地的版本不回退（本机主干头与落后数照记，续拉只补剩下的）。
   * @returns 这次拉取的摘要（落地的主干版本与记录增删改）与当前位置。
   */
  pullMain(context: Context, download: ExchangeDownload): Promise<{ summary: PullSummary; view: TaskView }> {
    this.assert(context);
    return this.guarded(scopeOf(context), 'pull', () => this.landMain(context, download));
  }
  /**
   * 合并之后的本机落地（ADMIN-US-235 步骤一）：本人在这台设备上合并成功后，把本机主干快进到这次合并——逐页读到含 `head` 的那一页、
   * 在 `head` 处截断，之后的版本不导入、留给 ↓N；当前位置按拉取的规则跟上（同 {@link TeamTasks.pullMain}）。本机主干头已不是发出
   * 合并时记下的那个（其间拉取过或已落地）时不动。
   * @param merge.head - 合并回执里的新主干头
   * @param merge.from - 发出合并时的本机主干头
   * @returns 这次落地的摘要（含这次合并本身）与当前位置；没有落地时为 null
   */
  landMerge(
    context: Context,
    download: ExchangeDownload,
    merge: { readonly head: string; readonly from: string }
  ): Promise<{ summary: PullSummary; view: TaskView } | null> {
    this.assert(context);
    return this.guarded(scopeOf(context), 'pull', async () =>
      this.ledger.mainHead(scopeOf(context)) === merge.from ? this.landMain(context, download, merge.head) : null
    );
  }
  /**
   * 回到「主干」位置（ADMIN-US-249）：复用这个空间里未命名的工作分支并切过去，没有（或它的平台分支已不在）就在本机主干头新建一条。
   */
  trunk(scope: TeamScope): Promise<TaskView> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    const stamp = this.stamp(scope.userId);
    return this.guarded(scope, 'switch', async () => {
      const database = await this.attach(scope);
      const existing = new Set(await database.branchIds());
      const reuse = this.entriesOf(scope).find(entry => entry.nameSource === 'unnamed' && existing.has(entry.branchId));
      // 停在分支上时拉取过（ADMIN-US-230）：「主干」位置还在旧的本机主干头上，未命名的工作分支没有修改，换一条建在新头上的。上面有修改
      // （保存之后、得名之前就切走了）时不换、不删（ADMIN-US-249）：停回它上面，由界面补上名称
      if (reuse && (reuse.base === this.ledger.mainHead(scope) || (await entryCountOf(database, reuse.branchId))))
        return this.enter(database, reuse, stamp);
      const fresh = await this.createWorkingBranch(database, scope, '', 'unnamed');
      if (reuse) await this.dropWorkingBranch(database, reuse);
      return this.enter(database, fresh, stamp);
    });
  }
  /**
   * 把确切的未推送条数记进本机记录（本机记录里没有这条时什么都不做）：内核重算的结果、离开分支时数的（{@link TeamTasks.settleCount}）与
   * 本机写入得出的条数都经这里，0 也照记——
   * 推送回执（待确认上传已出队）之后、放弃修改与撤销到 0 之后，本机记录随之归零，分支菜单、长期未推送提醒与已合并分支的归档判定才不读到陈旧的 ↑N。
   * 与记着的一样时不写。
   * @param counts.saved - 不在待确认上传里的条数（内核重算与离开分支时给出）：有待确认的上传时记进 `unpushedSaved`，没有时清除；不给时保留
   *   上次记下的
   */
  record(
    counts: { readonly context: Context; readonly unpushed: number; readonly saved?: number },
    now = Date.now()
  ): void {
    const current = this.ledger.read(counts.context);
    if (!current) return;
    const { unpushed } = counts;
    // 最早一项未推送修改的保存时间（ADMIN-US-234）：从 0 变为正数时记下，已有就不动，归零时清除
    const unpushedSince = unpushed ? (current.unpushedSince ?? now) : undefined;
    const unpushedSaved = current.uploads.length ? (counts.saved ?? current.unpushedSaved) : undefined;
    if (
      unpushed === current.unpushed &&
      unpushedSince === current.unpushedSince &&
      unpushedSaved === current.unpushedSaved
    )
      return;
    this.ledger.write(counts.context, entry => ({ ...entry!, unpushed, unpushedSince, unpushedSaved }));
  }
  /**
   * 修改清零（ADMIN-US-249）：系统起名、云端没登记的分支没有修改、也没有起点之后的版本时回到未命名（界面显示「主干」，条目保留、
   * 名称清空）；用户起名的、已登记的与还有修改的原样不动。放弃修改之后、写入之后与 ↑N 重算为 0 时调用。
   */
  settleName(context: Context): Promise<TaskView> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      const view = await this.read(database, context);
      if (view.nameSource !== 'system' || view.registered || view.saved || view.commits.length) return view;
      this.ledger.write(context, current => ({ ...current!, name: '', nameSource: 'unnamed' }));
      return this.read(database, context);
    });
  }
  /**
   * 离线切到此设备已有的一条分支（ADMIN-US-252 AC#2）：不访问网络，在本会话解锁它、不刷新验证时间。退出账号时锁定的、从没联网验证过的
   * 分支按已锁定拒绝，要等联网重新验证。
   */
  async openLocal(context: Context): Promise<TaskView> {
    demand(context.userId === this.userId, 'locked', '账号不匹配');
    const entry = this.entryOf(context);
    demand(!entry.locked && entry.verifiedAt > 0, 'locked', '工作台里的修改已锁定，请重新验证身份与权限');
    return this.guarded(scopeOf(context), 'switch', async () =>
      this.enter(await this.attach(scopeOf(context)), this.entryOf(context), null)
    );
  }
  /**
   * 离线打开一个已解锁的任务：切到它的分支。
   * @param options.renewForms 用户明确选了切回表单打开时的这条分支（ADMIN-US-250 AC#2）：切过去之后、放锁之前，本页打开着的表单按切回
   *   之后的激活次数重新记下预期分支（`renewEntityWriteExpectations`，`anyBranch`：打开时的读数可能晚于另一个标签页的切换、记下的是别的
   *   分支），另一个标签页跟随之前就已记下
   */
  resume(context: Context, options: { readonly renewForms?: boolean } = {}): Promise<TaskView> {
    this.assert(context);
    return this.guarded(scopeOf(context), 'switch', async () => {
      const database = await this.attach(scopeOf(context));
      await database.switchBranch(this.entryOf(context).branchId);
      if (options.renewForms) await renewEntityWriteExpectations(database.rx, { anyBranch: true });
      return this.read(database, context);
    });
  }
  /** 重读任务状态。 */
  view(context: Context): Promise<TaskView> {
    this.assert(context);
    return this.exclusive(async () => this.read(this.databaseOf(context), context));
  }
  /**
   * 把工作树的全部已保存改动形成普通提交（作者是当前用户，消息是任务名）：一个版本装得下时是一个，装不下时按上限拆成几个连续的版本
   * （根 US-324）；工作树干净时什么都不做。有一条修改自己就超过单个版本的上限、或有服务端不收的文本（{@link demandAccepted}）时拒绝
   * （`limit`），什么都不存。
   * 期间若有别的写入让捕获位对不上，重读后重试，仍对不上就按草稿已被修改拒绝。重试是同一次逻辑提交，带同一个 `operationId`。
   * @param schema 数据模式清单：拒绝时写明是哪条记录的哪个字段；没有时字段写原名。
   * @returns 最后一个新提交的 ID；没有改动时为 undefined。
   */
  commit(context: Context, message: string, schema?: SchemaManifest): Promise<string | undefined> {
    this.assert(context);
    return this.exclusive(async () => this.commitSaved(this.databaseOf(context), context, message, schema));
  }
  /**
   * 「我的修改」页底推送时存版本（ADMIN-US-229）：用页面渲染清单时记下的捕获位提交，不自动重读重试——捕获位对不上说明期间别的标签页
   * 保存过，页面上没列出那些修改，返回 `stale` 由调用方重读清单、让用户重新确认。工作树干净时返回 `empty`。有服务端不收的文本时拒绝
   * （`limit`），什么都不存。
   * @param schema - 数据模式清单，用处同 {@link TeamTasks.commit}
   * @param checked - 调用方在取捕获位之后已读过同一份修改、核对过它与说明里没有服务端不收的文本：捕获位对得上时修改没变过，这里不再读库核对。
   *   多读一次，用户在确认之后保存的那条就多一分赶在存版本之前，把确认过的推送变成 `stale`
   */
  commitConfirmed(
    context: Context,
    message: string,
    captured: TreeStatus,
    schema?: SchemaManifest,
    checked = false
  ): Promise<{ readonly kind: 'committed'; readonly commitId: string } | { readonly kind: 'stale' | 'empty' }> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      if (captured.entryCount === 0) return { kind: 'empty' as const };
      const entry = this.entryOf(context);
      if (captured.branchId !== entry.branchId) return { kind: 'stale' as const };
      if (!checked) {
        // 另一个标签页切走了：下面读到的是那条分支的修改，不拿它核对
        if ((await database.currentBranch()) !== entry.branchId) return { kind: 'stale' as const };
        await demandAccepted(database, await unconfirmedRows(database, entry), message, schema);
      }
      await reachTestPoint('push-commit');
      // 超过单个版本的上限时由平台按序拆成几个连续版本（根 US-324，ADMIN-US-229 AC#7），每个都单独可上传
      const result = await database.tree.commit(message, {
        ...credentials(captured),
        authorId: context.userId,
        operationId: crypto.randomUUID(),
        limit: commitLimit(currentPushLimits(), message)
      });
      return result.ok ? { kind: 'committed' as const, commitId: result.commitId } : { kind: 'stale' as const };
    });
  }
  /**
   * 下一次要上传的提交（平台交换记录的 JSON 形态）：有待确认的上传时原样交回它的幂等键与同一批提交；否则取远端头之后的本机提交，
   * 最多 {@link commitBatchLimit} 个、请求不超过 {@link requestBodyLimit}，记成新的待确认上传。没有要上传的提交时为 undefined。
   * 服务端不收的提交按同一套解析规则拒绝，不记成待确认上传：这样的版本由 {@link TeamTasks.reopenRefused} 放回。
   */
  nextUpload(context: Context): Promise<{ upload: PendingUpload; commits: Commit[] } | undefined> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      const [pending] = entry.uploads;
      if (pending) return { upload: pending, commits: await this.between(database, pending) };
      const { commits } = await database.tree.exportCommits({ afterCommitId: entry.remoteHead });
      if (!commits.length) return undefined;
      const chunk = parseCommits(uploadChunk(commits).map(serializeCommitExchangeRecord));
      const upload: PendingUpload = {
        operationId: crypto.randomUUID(),
        expectedHead: entry.remoteHead,
        head: chunk[chunk.length - 1].commitId,
        createdAt: Date.now(),
        // 仅在此设备时更新过的分支声明原起点（ADMIN-US-256）：第一次更新之前的起点，没更新过为 null
        register: entry.registered ? null : { name: entry.name, base: entry.base, originBase: entry.originBase ?? null }
      };
      this.ledger.write(context, current => ({ ...current!, uploads: [upload] }));
      return { upload, commits: chunk };
    });
  }
  /** 服务端确认了一次上传：远端头前进到这次上传的最后一个提交，待确认上传出队。 */
  acknowledge(context: Context, operationId: string, head: string, epoch: number): Promise<TaskView> {
    this.assert(context, epoch);
    return this.exclusive(async () => {
      this.assert(context, epoch);
      this.ledger.write(context, current => {
        const pending = current?.uploads[0];
        demand(current && pending?.operationId === operationId, 'stale', '推送队列已变化');
        demand(pending.head === head, 'invalid', '服务端回执与版本不一致');
        return { ...current, remoteHead: head, registered: true, uploads: [], unpushedSaved: undefined };
      });
      return this.read(this.databaseOf(context), context);
    });
  }
  /**
   * 收回一批自身不合格、原样重发也不会被接受的上传：云端什么都没有写，版本留在本机，下一次推送按此刻的名称重新形成。留着它，还没登记的分支
   * 就改不了名（{@link TeamTasks.rename} 要求没有带登记信息的待确认上传）。
   */
  withdraw(context: Context, operationId: string, epoch: number): Promise<TaskView> {
    this.assert(context, epoch);
    return this.exclusive(async () => {
      this.assert(context, epoch);
      this.ledger.write(context, current => ({
        ...current!,
        uploads: current!.uploads.filter(upload => upload.operationId !== operationId)
      }));
      return this.read(this.databaseOf(context), context);
    });
  }
  /**
   * 把本机任务快进到服务端的任务头：工作树必须干净、没有未确认或未同步的本机提交，除非这些提交已另存为新任务——
   * 那时从远端头另起一条分支再导入（working-tree 不改写历史，原分支留作新任务的来源）；导入失败时切回原分支并删掉新分支，
   * 账本与库的当前分支保持一致。
   */
  fastForward(context: Context, download: ExchangeDownload): Promise<TaskView> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      const status = await this.branchStatus(database, context);
      const head = await headOf(database);
      const archived = entry.forkArchive?.head === head;
      demand(
        status.entryCount === 0 &&
          !status.restoring &&
          (archived || (head === entry.remoteHead && !entry.uploads.length)),
        'dirty',
        '本机有修改，请先保留或另存为新分支'
      );
      const fresh = head !== entry.remoteHead;
      const branchId = fresh ? taskBranchId(context.taskId) : entry.branchId;
      const follow = () =>
        pull(
          database,
          download,
          { taskId: context.taskId },
          { after: entry.remoteHead, land: intoCurrent(database, 'branch') }
        );
      if (fresh) await this.branchAt(database, branchId, entry.remoteHead);
      const remoteHead = fresh ? await onNewBranch(database, branchId, entry.branchId, follow) : await follow();
      this.ledger.write(context, current => ({
        ...current!,
        branchId,
        remoteHead,
        uploads: archived ? [] : current!.uploads,
        forkArchive: undefined
      }));
      return this.read(database, context);
    });
  }
  /**
   * 跟上云端（ADMIN-US-232）：在云端已确认的头处另起一条本机分支、切过去、导入云端在它之后的版本，本机记录改指新分支并清掉
   * 待确认的上传与另存标记；原本机分支（连同上面还没推送的修改与版本）不再被记录引用，随即清理（{@link removePlatformBranch}）。这是 {@link fastForward} 里
   * 「已另存之后从远端头另起分支」那段，去掉了「工作树干净、本机版本已另存或不存在」的前提：另存为新分支之后原分支跟上，与
   * 「放弃本机修改并跟上」共用它。在独占段里执行（切换与新建分支那一类，ADMIN-US-250），结束时清撤销栈。
   */
  follow(context: Context, download: ExchangeDownload): Promise<TaskView> {
    return this.restart(context, catchingUp(context, download));
  }
  /**
   * 另存落地之后原分支跟上云端（ADMIN-US-232 AC#2）：上面的修改都已随新分支走了（{@link TeamTasks.adoptFork}）才做。那之后又存了修改
   * （别的标签页刚保存）时什么都不改，修改与另存标记都留着，再带一次（{@link TeamTasks.adoptFork}）之后重做。
   *
   * 另一个标签页占着时排队等它，不按 `running` 拒绝（ADMIN-US-232 AC#11）：落地的前一段（{@link TeamTasks.prepare}）刚结束，在场的标签页正
   * 轮流拿共享锁跟随；这时停下，修改已在云端的新分支上，原分支却仍显示没推送、也不能再另存。
   * @param download 下载云端版本；应用比工作台旧、不能导入时为 null，只回到已确认的头（ADMIN-US-292 AC#5）
   */
  followForked(context: Context, download: ExchangeDownload | null): Promise<TaskView> {
    const land = download ? catchingUp(context, download) : stayingPut;
    const carried = async (database: TeamDatabase, entry: TaskEntry): Promise<boolean> => {
      const status = await this.branchStatus(database, context);
      return status.entryCount === 0 && !status.restoring && (await headOf(database)) === entry.forkArchive?.head;
    };
    return this.restart(context, land, carried, true);
  }
  /**
   * 把推不上去的版本放回未推送的修改（ADMIN-US-229 AC#7）：旧应用存版本之前不核对，过长的字段一旦存进版本，原样重发永远被拒，之后改短了
   * 也没用——改短的是下一个版本。云端头之后的版本里有服务端不收的（{@link refusedVersion}）时，在云端已确认的头处另起本机分支，把这些版本与
   * 工作树的净变更写回工作树，待确认上传清掉；记录字段的取值与此刻逐条相同，新增的记录是重新写入的，创建与更新时间是放回的时刻。用户改短之后
   * 照常推送。与 {@link follow} 同一段：任一步失败都零变化；写不回起点的（{@link handoverRefusal}）在离开原分支之前以 `limit` 拒绝。
   *
   * 已另存出去的不动。有待确认上传、而它自己合格时也不动：那一批可能已被接受，先把它确认完；另存不等它（{@link ReopenOptions.whole}）。
   * @param loadSchema - 读数据模式清单；没有要放回的时不调用
   * @param options - 见 {@link ReopenOptions}
   */
  async reopenRefused(
    context: Context,
    loadSchema: () => Promise<SchemaManifest>,
    options: ReopenOptions = {}
  ): Promise<ReopenOutcome> {
    this.assert(context);
    const kind = await this.exclusive(async () =>
      refusedKind(this.databaseOf(context), this.entryOf(context), options)
    );
    if (kind !== 'refused') return { kind };
    const schema = await loadSchema();
    // 写不写得回起点先在这里核对：独占段不论成败都清撤销栈，在那里面才拒绝，刚才的改名、新建就撤销不了了，而提示正是叫用户去改它们
    const found = await this.exclusive(async () =>
      reopening(this.databaseOf(context), this.entryOf(context), schema, options)
    );
    if (found.kind !== 'refused') return { kind: found.kind };
    const held: { found: Reopening; status?: TreeStatus } = { found };
    const write: Landing = async (database, remoteHead) => {
      const { entries, current } = held.found;
      const main = await readMain(database, schema, entries, current);
      const changes = restoredChanges({ schema, entries, current, main });
      await database.writeChanges(changes, writeOrder(schema)).catch((error: unknown) => {
        if (!(error instanceof AiaoRxUniqueViolationError)) throw error;
        throw new CollaborationError('limit', repeatedRefusal(schema, error));
      });
      held.status = await database.tree.status();
      demand(held.status.entryCount === changes.length, 'internal', '没能把修改完整写到新分支');
      return remoteHead;
    };
    const view = await this.restart(context, write, async (database, entry) => {
      // 等锁期间另一个标签页可能已经放回，或又保存过：再核对一次
      held.found = await reopening(database, entry, schema, options);
      return held.found.kind === 'refused';
    });
    const outcome = held.found.kind;
    return outcome === 'refused' ? { kind: 'reopened', view, status: held.status! } : { kind: outcome };
  }
  /**
   * 放弃这条分支的全部未推送修改（ADMIN-US-233 条目上的「放弃修改」）：工作树里的修改连同已存成、云端未确认的版本一起放弃。
   * 与 {@link follow} 同一段：在云端已确认的头处另起本机分支、切过去、本机记录改指并清掉待确认上传，原分支随即清理；只是不下载
   * 云端版本，离线可做。从未推送过的分支以它的起点另起，名称由调用方按修改清零规则处理（ADMIN-US-249）。
   */
  discardUnpushed(context: Context): Promise<TaskView> {
    return this.restart(context, stayingPut);
  }
  /**
   * 另存为新任务要发出的提交：远端头之后的本机提交（父先于子，最多一批），作为服务端 `fork` 命令的 `commits`，
   * `expectedHead` 是远端头（分叉起点）。没有本机提交时拒绝。
   */
  forkPlan(context: Context): Promise<{ expectedHead: string; commits: Commit[] }> {
    this.assert(context);
    return this.exclusive(async () => {
      const entry = this.entryOf(context);
      const { commits } = await this.databaseOf(context).tree.exportCommits({ afterCommitId: entry.remoteHead });
      demand(commits.length, 'empty', '没有本机分叉的版本');
      return {
        expectedHead: entry.remoteHead,
        commits: parseCommits(uploadChunk(commits).map(serializeCommitExchangeRecord))
      };
    });
  }
  /**
   * 服务端接受了另存分叉之后在本机落地：从原任务分支的头另起新任务的分支（带着全部本机提交），新任务的远端头是分叉命令最后一个提交；
   * 原任务记下被带走的头，之后可以跟随远端。分叉命令发出之后又保存、还在工作树里的修改先存成版本，同样带走，在新任务上算未推送：
   * 原任务随即跟上云端，留在上面就丢了。
   *
   * 可以重做：新任务已在此设备上（上一次落地没走完，或确认之前就从分支菜单打开了它）时，把原任务上多出来的版本接到它的分支后面。它在此
   * 设备上已有自己的修改时不硬接，多出来的留在原任务上。那几个提交已不在原任务分支上时（等回执期间放弃了修改）没有可带走的：新任务照
   * 别的云端任务那样从云端打开。
   * @param forkHead 分叉命令交给服务端的最后一个提交。
   * @param schema 数据模式清单，用处同 {@link TeamTasks.commit}
   * @returns 原任务上的修改是不是都已在新任务上，原任务可以跟上云端了
   */
  adoptFork(
    original: Context,
    fork: { readonly id: string; readonly name: string },
    forkHead: string,
    schema?: SchemaManifest
  ): Promise<boolean> {
    this.assert(original);
    return this.exclusive(async () => {
      const forked = { ...original, taskId: fork.id };
      const database = this.databaseOf(original);
      const entry = this.entryOf(original);
      await database.switchBranch(entry.branchId);
      const { commits, entries } = await readPendingParts(database.tree, entry.base);
      const keep = (): boolean => {
        this.record({ context: original, unpushed: pendingAfter(commits, entry.remoteHead, entries) });
        return false;
      };
      if (indexIn(commits, forkHead) < 0) return keep();
      // 已随新任务走了的最后一个版本：上一次落地带走的，或交给云端的
      const carried = entry.forkArchive?.taskId === fork.id ? entry.forkArchive.head : forkHead;
      // 没传完的那一批（例如被以分叉拒绝的）同样随新任务走了，服务端不会再收：留着它，之后的修改就带不走（ADMIN-US-273 AC#5）
      const archive = (head: string): void =>
        void this.ledger.write(original, current => ({
          ...current!,
          uploads: [],
          forkArchive: { taskId: fork.id, head }
        }));
      const landed = this.ledger.read(forked);
      if (landed) {
        archive(carried);
        if (!entries.length && commits.at(-1)?.commitId === carried) return true;
        if (!(await followable(database, landed.branchId, commits, carried))) return keep();
      }
      await this.commitSaved(database, original, entry.name, schema);
      const head = await headOf(database);
      if (landed) await extendBranch(database, landed.branchId);
      else {
        const branchId = taskBranchId(fork.id);
        await this.branchAt(database, branchId, head);
        this.ledger.write(forked, () => ({
          context: forked,
          name: fork.name,
          nameSource: 'user',
          base: entry.base,
          branchId,
          remoteHead: forkHead,
          registered: true,
          createdAt: Date.now(),
          unpushed: 0,
          behind: 0,
          uploads: [],
          locked: false,
          verifiedAt: Date.now()
        }));
      }
      this.record({
        context: forked,
        unpushed: pendingAfter(commits, landed?.remoteHead ?? forkHead, entries)
      });
      archive(head);
      this.unlocked.add(contextKey(forked));
      return true;
    });
  }
  /**
   * 放弃草稿：工作树整体退回任务头，业务表逐行一起退回（US-320），列表与表单随即读到任务头的数据。
   * @returns 丢掉的条目数。
   */
  discard(context: Context): Promise<number> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      const status = await this.branchStatus(database, context);
      const result = await database.tree.discard(credentials(status));
      demand(result.ok, 'stale', '其他页面已改动这条分支，请保留输入后重新打开');
      return result.discardedCount;
    });
  }
  /** 把业务表恢复成一个历史提交的数据，差异成为新的未提交改动；HEAD 不动、历史不删（US-320）。被拒成因原样交回。 */
  restore(context: Context, commitId: string): Promise<WorkingTreeRestoreResult> {
    this.assert(context);
    return this.exclusive(async () => {
      const database = this.databaseOf(context);
      const status = await this.branchStatus(database, context);
      return database.tree.restore({ commitId }, credentials(status));
    });
  }
  /**
   * 轻修复「搬到新分支」（ADMIN-US-236 AC#2）：把主干镜像上的本机修改原地搬到一条新分支，全程本机、不下载、离线可做。在独占段里执行
   * （遮罩挡住其他标签页，结束时清撤销栈）；没有编辑权时拒绝（写回走实体写入口），零变化。
   *
   * 先复制后放弃（同 ADMIN-US-273 的带走）：读出误写的条目与这些记录此刻的取值，修复包落盘（`captured`）→ 先写新分支的本机记录（找回、
   * 系统起名、未登记），在本机主干头建分支、切过去按变更写入，核对条数 → 修复包记到 `written` → 回到主干镜像核对期间没有别的写入（两个
   * 修订号与捕获时相同）再放弃 → 回到原位置（本页打开着的分支或拉取前记下的位置，其次是「主干」位置，再其次是新分支）→ 删修复包。放弃
   * 之前任一步失败都撤掉新分支与它的记录、删修复包（零变化，修改仍在主干镜像上）再抛出；之后中断的由下次进入续做（{@link locate}）。
   *
   * @param options - 数据模式清单、新分支的名称、搬完要回到的位置与身份是否联网确认过
   * @returns 结束时所在位置的状态、搬走的条数与新分支的名称
   */
  moveMirror(scope: TeamScope, options: MirrorMoveOptions): Promise<MirrorMoved> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    const repairs = this.repairs;
    demand(repairs, 'unsupported', repairStoreMissing);
    const stamp = options.verified ? (options.lockStamp ?? this.stamp(scope.userId)) : null;
    // 独占段的动作名是占用表的「本机副本修复」：其他标签页的遮罩写明它，拿不到锁时写明另一个标签页正在修复本机副本
    return this.guarded(scope, 'repair', async () => {
      const database = await this.attach(scope);
      // 经功能权限表的「写数据」一行判定（搬回分支走实体写入口），读团队库的授权快照
      demand(
        spaceFeatureState('write', snapshotGrants(database)).state === 'available',
        'forbidden',
        moveForbiddenReason
      );
      // 上次中断的搬动先续做（做完了同样记下，由控制器随下面的拒绝重新定位置时取走，见 {@link takeSettledMirrorMove}）
      await this.settleMirrorMove(database, scope, options.verified);
      const position = await database.currentBranch();
      if (position !== sharedBranchId) await database.switchBranch(sharedBranchId);
      const status = await database.tree.status();
      // 主干镜像已干净时拒绝之前切回原位置（零变化）：不把人留在镜像上，控制器随后重新定位置回到的仍是原来的分支
      if (!status.entryCount && position !== sharedBranchId) await database.switchBranch(position);
      demand(status.entryCount > 0, 'stale', '主干镜像上已没有要搬的修改');
      const captured = await this.captureMirror(database, scope, status, options);
      await repairs.put(scope, captured);
      const written: MirrorPackage = { ...captured, step: 'written' };
      try {
        await this.copyMirror(database, scope, captured);
        await repairs.put(scope, written);
        demand(await this.discardMirror(database, written), 'stale', '其他页面已改动这条分支，请保留输入后重新打开');
      } catch (error) {
        await this.abandonMirrorMove(database, scope, captured);
        throw error;
      }
      const entry = await this.finishMirrorMove(database, scope, written, options.verified);
      const view = await this.enter(
        database,
        entry ?? (await this.createWorkingBranch(database, scope, '', 'unnamed')),
        stamp
      );
      return { view, count: written.changes.length, name: written.name };
    });
  }
  /**
   * 一条本机分支的未推送清单（ADMIN-US-235 AC#4：停在「主干」时放弃已合并分支上的修改，确认框照样逐条列出）：云端已确认头之后的本机版本里的
   * 变更加工作树条目，与待推送清单同一个折叠函数。不是当前分支时切过去读、读完回到原位置；只读，不存版本、不写本机记录。
   *
   * @param context - 分支
   * @returns 一条记录一行
   */
  branchRows(context: Context): Promise<PendingRow[]> {
    this.assert(context);
    return this.inspected(scopeOf(context), 'switch', async () => {
      const entry = this.entryOf(context);
      const database = this.databaseOf(context);
      const position = await database.currentBranch();
      try {
        if (position !== entry.branchId) await database.switchBranch(entry.branchId);
        return await unconfirmedRows(database, entry);
      } finally {
        await returnTo(database, position);
      }
    });
  }
  /**
   * 重修复的导出（ADMIN-US-236 步骤 1，在独占段里）：对本机每条分支切过去读出净变化——云端已确认头之后的本机版本加工作树条目，与
   * ADMIN-US-231 待推送清单同一个折叠函数，改后取读出的当前值；用户起过名、修改已清零的仅在此设备分支只记名称与起点（AC#11）；主干
   * 镜像上的误写记成一条「找回」分支。切不进去（版本记录损坏，平台按 `commit_graph_corrupted` 拒绝切入）的分支记为读不出（AC#7），不中断
   * 导出。读完回到原位置。只读：不存版本、不写本机记录，切换按 C07 清撤销栈。
   *
   * @param scope - 工作台
   * @param options - 数据模式清单与误写放回的分支名（「找回 〈日期时间〉」，有误写时才取）
   * @returns 各分支的净变化、读不出的分支、修复前的位置与下载用的清单
   */
  exportReload(
    scope: TeamScope,
    options: { readonly schema: SchemaManifest; readonly mirrorName: () => string }
  ): Promise<ReloadExport> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    return this.guarded(scope, 'repair', async () => {
      const database = await this.attach(scope);
      const position = await database.currentBranch();
      const existing = new Set(await database.branchIds());
      const mine = this.entriesOf(scope).filter(entry => existing.has(entry.branchId));
      const branches: ReloadBranch[] = [];
      const unreadable: UnreadableBranch[] = [];
      const lists: { name: string; rows: PendingRow[] }[] = [];
      try {
        for (const entry of mine) {
          const read = await this.readReloadBranch(database, entry, options.schema);
          if (read === 'unreadable') unreadable.push({ taskId: entry.context.taskId, name: entry.name });
          else if (read.branch.records.length || entry.nameSource !== 'unnamed') {
            branches.push(read.branch);
            if (read.rows.length) lists.push({ name: entry.name, rows: read.rows });
          }
        }
        const mirror = await this.readReloadMirror(database, scope, options);
        if (mirror) {
          branches.push(mirror.branch);
          lists.push({ name: mirror.branch.name, rows: mirror.rows });
        }
      } finally {
        await returnTo(database, position);
      }
      const origin = mine.find(entry => entry.branchId === position)?.context.taskId ?? null;
      return { origin, branches, unreadable, lists };
    });
  }
  /**
   * 重修复的放回之前（ADMIN-US-236 步骤 4）：重建一条导出的分支并算出放回计划，不写。已推送的分支按新设备首次打开的路径从云端取回（在
   * 起点建分支、导入云端版本）；仅在此设备的分支与误写的「找回」分支在原起点重建，起点不在重新载入的主干里时建在本机主干头、记录全部
   * 「需核对」。重建过的（中断后续做）不再建。选了放弃（AC#10）时不重建、全部标「已放弃」。
   *
   * @param scope - 工作台
   * @param branch - 导出的分支
   * @param options - 数据模式清单、下发接口、是否已放弃，与联网确认用的读取发出之前的锁定戳（同 {@link TeamTasks.locate} 的
   *   `lockStamp`：重建的分支只在锁定戳仍是它时解锁，不给时取调用这一刻的）
   * @returns 放回计划
   */
  planReload(
    scope: TeamScope,
    branch: ReloadBranch,
    options: {
      readonly schema: SchemaManifest;
      readonly download: ExchangeDownload;
      readonly abandoned: boolean;
      readonly lockStamp?: number;
    }
  ): Promise<ReloadPlan> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    if (options.abandoned)
      return Promise.resolve(planRestore(branch, {}, options.schema, { startFound: true, abandoned: true }));
    const stamp = options.lockStamp ?? this.stamp(scope.userId);
    return this.guarded(scope, 'repair', async () => {
      const database = await this.attach(scope);
      const { entry, startFound } = await this.rebuildReloadBranch(database, scope, branch, options.download, stamp);
      await database.switchBranch(entry.branchId);
      const groups = new Map<string, Set<string>>();
      for (const record of branch.records)
        groups.set(record.entity, (groups.get(record.entity) ?? new Set()).add(record.recordId));
      const current = await readGroups(database, options.schema, groups);
      return planRestore(branch, current, options.schema, { startFound, abandoned: false });
    });
  }
  /**
   * 写回一条分支的放回计划（可重入）：切到重建的分支，工作树还是空的才按变更写入——写入是一个事务，要么都写了、要么都没写。
   *
   * @param scope - 工作台
   * @param branch - 导出的分支
   * @param changes - 计划里要写回的修改
   * @param schema - 数据模式清单（实体的写入顺序）
   */
  writeReload(
    scope: TeamScope,
    branch: ReloadBranch,
    changes: readonly RecordChange[],
    schema: SchemaManifest
  ): Promise<void> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    return this.guarded(scope, 'repair', async () => {
      const database = await this.attach(scope);
      const entry = this.ledger.read({ ...scope, taskId: branch.taskId });
      demand(entry, 'missing', '分支不存在');
      await database.switchBranch(entry.branchId);
      if (changes.length && !(await database.tree.status()).entryCount)
        await database.writeChanges(changes, writeOrder(schema));
      // 之后不停在这条分支上，内核不会替它重算：条数在这里记下，退出确认与分支清理才看得到它（ADMIN-US-234）
      this.record({ context: entry.context, unpushed: (await database.tree.status()).entryCount });
    });
  }
  /**
   * 重修复收尾时回到修复前的分支（ADMIN-US-236 AC#4）：本机记录里有它、库里也有它时切过去，之后的定位置停在上面；没有时不动，由定位置
   * 另找位置。
   *
   * @param scope - 工作台
   * @param taskId - 修复前所在的分支；没有时为 null
   */
  returnTo(scope: TeamScope, taskId: string | null): Promise<void> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    return this.guarded(scope, 'repair', async () => {
      const database = await this.attach(scope);
      const entry = taskId === null ? undefined : this.ledger.read({ ...scope, taskId });
      if (entry && (await database.branchIds()).includes(entry.branchId)) await database.switchBranch(entry.branchId);
    });
  }
  /**
   * 恢复到主干上的某个版本（ADMIN-US-258 步骤三，契约 C09）：纯本机，全程不发云端请求，离线可用。在独占段里先记下恢复进行中的标记，
   * 切到主干镜像、在本机主干头建新分支并切过去（`createBranchFromCommit()` 只接受当前分支历史里的版本，当前分支落后时本机主干头不在
   * 它的历史里），再在新分支上 `restore()` 到目标版本，差异成为新分支上的未推送修改。恢复出改动时登记一条仅在此设备、系统起名的分支
   * （与我已有的分支重名时在末尾加序号），清掉标记，停在新分支上；没有可恢复的改动、被平台拒绝或中途出错时切回原分支、删掉新分支、清掉
   * 标记——零变化，原分支在整个过程里没有被写入。主干头、历史与云端都不动。
   *
   * @param from - 恢复前所在的分支
   * @param commitId - 目标版本（本机主干镜像第一父链上的版本）
   * @param name - 新分支的名称（「恢复到 〈版本标题〉」）
   * @param others - 云端登记的、我的分支名称（本机记录里没有的也算重名）
   * @returns 成功时新分支的状态与恢复的条数；没有可恢复的改动或被平台拒绝时交回成因
   */
  restoreAt(from: Context, commitId: string, name: string, others: readonly string[] = []): Promise<RestoreOutcome> {
    this.assert(from);
    const scope = scopeOf(from);
    const stamp = this.stamp(from.userId);
    return this.guarded(scope, 'switch', async () => {
      const database = this.databaseOf(from);
      const origin = this.entryOf(from).branchId;
      const context = { ...scope, taskId: crypto.randomUUID() };
      const branchId = taskBranchId(context.taskId);
      this.ledger.setRestoring(scope, { origin, branchId });
      let result: WorkingTreeRestoreResult;
      let head: string;
      try {
        await database.switchBranch(sharedBranchId);
        head = await headOf(database);
        await this.branchAt(database, branchId, head);
        await database.switchBranch(branchId);
        await reachTestPoint('restore-switched');
        result = await database.tree.restore({ commitId }, credentials(await database.tree.status()));
      } catch (error) {
        await this.abandonRestore(database, scope);
        throw error;
      }
      if (!result.ok || !result.restoredCount) {
        await this.abandonRestore(database, scope);
        return { ok: false, reason: result.ok ? 'nothing' : result.reason };
      }
      const taken = new Set([...this.entriesOf(scope).map(entry => entry.name), ...others]);
      let label = name;
      for (let index = 2; taken.has(label); index++) label = `${name} ${index}`;
      const entry = this.ledger.write(context, () => localEntry(context, branchId, head, label, 'system'));
      this.ledger.setRestoring(scope, null);
      return { ok: true, view: await this.enter(database, entry, stamp), restored: result.restoredCount };
    });
  }
  /**
   * 更新分支的第一段（ADMIN-US-256 技术笔记「锁与输入核对」）：在独占段里算出三方内容，全程不写分支、不写本机记录。在原分支上读工作树
   * 条目、起点之后的本机版本与签名（分支头、工作树修订号）→ 在线时在原位置取回云端主干的新版本（导入非激活的主干镜像，同拉取不切换，
   * US-332；是更新分支的一部分，不计一轮拉取）→ 切到主干镜像读新起点、起点到新起点第一父链上的主干单元与三方涉及的记录在主干头上的取值
   * → 切回原分支读它们此刻的取值 → 推导三方与冲突。切到主干镜像期间记下拉取进行中的标记，被打断时下次进入回到原分支。这条分支有存成了
   * 却没确认上传的版本、或接替登记进行中时拒绝（`pending`，各自写明下一步）；已在本机主干头上时拒绝（`nothing`）；修改里有服务端不收的文本
   * 时在取回主干之前拒绝（`limit`，写明记录与字段）：合并的结果同样要存成版本。取回主干中途失败时
   * 原位置不动、原样抛出，已落地的主干版本不回退（同拉取）。这一段不清撤销会话（只读的独占段）：在冲突处理或确认框里取消时撤销照常回到
   * 之前的编辑。
   *
   * @param context - 当前分支
   * @param options.download - 在线时取回云端主干用的下发接口；离线时为 null，只用此设备已有的主干版本
   * @param options.schema - 数据模式清单
   * @returns 更新计划
   */
  prepareUpdate(
    context: Context,
    options: { readonly download: ExchangeDownload | null; readonly schema: SchemaManifest }
  ): Promise<UpdatePlan> {
    this.assert(context);
    const scope = scopeOf(context);
    // 只读：不清撤销会话，取消即零变化（撤销边界在第二段）
    return this.inspected(scope, 'update', async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      this.assertUpdatable(entry);
      if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
      const status = await this.branchStatus(database, context);
      const branchHead = await headOf(database);
      const { entries } = await database.tree.diff();
      const { commits: own } = await database.tree.exportCommits({ afterCommitId: entry.base });
      const confirmed = own.findIndex(commit => commit.commitId === entry.remoteHead);
      const unpushedUnits = [...own.slice(confirmed + 1).flatMap(commit => commit.units), ...entries];
      const branchUnits: UpdateUnit[] = [...own.flatMap(commit => commit.units), ...entries];
      await demandAccepted(database, foldPending(unpushedUnits), '', options.schema);
      // 在线时先在原位置取回云端主干（导入非激活的主干镜像，同拉取；失败原样抛出，误写时已停到镜像上）
      const imported =
        options.download ? await this.importMain(database, scope, entry.branchId, options.download) : null;
      if (imported?.failed) throw imported.failed.error;
      this.ledger.setPullOrigin(scope, entry.branchId);
      await database.switchBranch(sharedBranchId);
      const side = await this.readMainSide(database, entry, branchUnits, {
        fetched: imported?.summary ?? null,
        schema: options.schema
      }).catch(async (error: unknown) => {
        await this.leaveMirror(database, entry);
        throw error;
      });
      await this.leaveMirror(database, entry);
      const current = await readGroups(database, options.schema, side.touched);
      const records = threeWayOf(options.schema, { current, main: side.main, branchUnits });
      const open = mergeUpdate(options.schema, records, current, []);
      return {
        kind: entry.registered ? 'pushed' : 'local',
        taskId: context.taskId,
        name: entry.name,
        base: entry.base,
        newBase: side.newBase,
        expectedHead: entry.remoteHead,
        mainVersions: side.versions,
        fetched: side.fetched,
        offline: options.download === null,
        records,
        current,
        touched: [...side.touched.values()].flatMap(ids => [...ids]).sort(),
        mine: [...touchedOf(branchUnits).values()].flatMap(ids => [...ids]).sort(),
        conflicts: open.conflicts,
        empty: !open.conflicts.length && !open.changes.length,
        signature: { branchHead, workingTree: status.workingTreeRevision, mainHead: side.newBase },
        unpushed: foldPending(unpushedUnits).length,
        // 收进「更新前的历史」的是云端确认过的版本：存成了、还没上传的不算（云端头是起点时为 0）
        pushedVersions: confirmed + 1
      };
    });
  }
  /**
   * 更新分支的第二段（ADMIN-US-256）：在独占段里先核对签名——分支头、工作树修订号、本机主干头、登记与云端头和第一段相同（另一个标签页
   * 此间推送过时分支头与工作树不变，登记或云端头会变），任一项变了抛出 `changed`（零变化，调用方重算后回到冲突处理）；按所选合并，还有
   * 未处理的冲突时拒绝；在主干镜像上做定向检查，不通过抛出 `update-check`（`details.problems` 逐项写明，零变化）。之后记下写入进行中的
   * 标记，在本机主干头建新平台分支、切过去按变更写入并核对条数：
   *
   * - 仅在此设备的分支：本机记录同一个键改指新分支（名称、名称来源与未登记状态不变，起点改为新起点，原起点只在第一次更新时记下），删掉原
   *   平台分支（它的版本从未上云）；重放为空时按修改清零的同一判定处理。全程不访问网络。
   * - 已推送的分支：重放不为空时在新分支上存成一个版本（作者是我，说明写明并入了几个主干版本），在原分支条目上记接替标记，经 `send` 发出
   *   接替登记（版本链为空时接替分支的头就是新起点）。被接受：写接替分支的条目、删掉原分支的条目，停在接替分支上（原平台分支留在库里不再
   *   引用）；结果不确定：切回原分支，新分支、那个版本与接替标记都保留（一定有待确认记录，没有就补写），抛出原错误；被明确拒绝：切回原
   *   分支、删掉新分支、清掉标记，抛出原错误。
   *
   * 发出接替登记之前任一步失败都切回原分支、删掉新分支、清掉标记再抛出：原分支在成功之前没有被写入，取消与失败都是零变化。中途被打断时下次
   * 进入撤回（{@link TeamTasks.locate}）。结束时清撤销栈（独占段的撤销边界），撤销回不到更新之前。
   *
   * @param context - 当前分支（第一段的那条）
   * @param plan - 第一段的更新计划
   * @param options - 数据模式清单、冲突的选择与发出接替登记的函数
   * @returns 结束时所在分支的状态与合并结果
   */
  applyUpdate(context: Context, plan: UpdatePlan, options: UpdateApplyOptions): Promise<UpdateApplied> {
    this.assert(context);
    const scope = scopeOf(context);
    const stamp = this.stamp(context.userId);
    return this.guarded(scope, 'update', async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      this.assertUpdatable(entry);
      demand(!entry.updating, 'pending', '另一次更新分支还没结束，稍后再试');
      demand(plan.kind === 'local' || options.send, 'invalid', '更新已推送的分支要发出接替登记');
      if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
      const status = await this.branchStatus(database, context);
      // 登记与云端头也要没变：另一个标签页此间推送过（分支头与工作树都没变）时，仅在此设备的已登记、已推送的预期头已过时
      const unchanged =
        (await headOf(database)) === plan.signature.branchHead &&
        status.workingTreeRevision === plan.signature.workingTree &&
        entry.base === plan.base &&
        entry.registered === (plan.kind === 'pushed') &&
        entry.remoteHead === plan.expectedHead;
      demand(unchanged, 'changed', '分支在确认之前有了新的修改，已重新计算');
      const merge = mergeUpdate(options.schema, plan.records, plan.current, options.resolutions);
      demand(!merge.conflicts.length, 'invalid', '还有冲突未处理');
      this.ledger.setPullOrigin(scope, entry.branchId);
      await database.switchBranch(sharedBranchId);
      try {
        demand((await headOf(database)) === plan.newBase, 'changed', '主干在确认之前有了新的版本，已重新计算');
        await this.checkUpdate(database, options.schema, plan, merge);
      } catch (error) {
        await this.leaveMirror(database, entry);
        throw error;
      }
      const successor = plan.kind === 'pushed' ? crypto.randomUUID() : null;
      const branchId = taskBranchId(successor ?? context.taskId);
      this.ledger.write(context, current => ({ ...current!, updating: { branchId } }));
      try {
        await this.branchAt(database, branchId, plan.newBase);
        await database.switchBranch(branchId);
        await database.writeChanges(merge.changes, writeOrder(options.schema));
        demand(
          (await database.tree.status()).entryCount === merge.changes.length,
          'internal',
          '没能把修改完整写到新分支'
        );
        await reachTestPoint('update-written');
        if (!successor) return { view: await this.finishLocalUpdate(database, context, plan, merge), merge };
        const marker = await this.markSuccession(database, context, plan, { taskId: successor, branchId, merge });
        return { view: await this.sendSuccession(database, context, marker, plan, options, stamp), merge };
      } catch (error) {
        // 接替登记可能已生效（结果不确定、或发出时直接抛错，接替标记还指着这条新分支）：回到原分支，新分支、版本与标记保留，并且一定有
        // 待确认记录（发出时直接抛错就没写下，补写），需要处理里能确认结果或放弃；接替已被接受（原分支的条目已删）时 abandonUpdate 什么
        // 都不做；其余撤回
        const kept = this.ledger.read(context)?.succession;
        if (kept?.branchId === branchId) {
          await this.leaveMirror(database, this.entryOf(context));
          this.recordSuccession(this.entryOf(context), error instanceof CollaborationError ? error.code : 'uncertain');
        } else await this.abandonUpdate(database, context);
        throw error;
      }
    });
  }
  /**
   * 结果不确定的接替登记经「确认结果」查到已被接受之后（ADMIN-US-256 AC#5，控制器在回执里取出接替分支的头）：按原分支条目上的接替标记写
   * 接替分支的条目（{@link TeamTasks.successorOf}）。原分支此后没有新的修改（头与工作树修订号同接替标记记下的）时删掉原分支的条目，停在原分支上
   * 的随之停到接替分支上；有新的修改时原分支的条目与修改都留着、只清掉接替标记，停在原处——不丢修改，这条分支在云端已被接替。条目或
   * 这一次的接替标记已不在（另一个标签页确认过）时什么都不做。回执的头与接替标记记下的不符时拒绝（`invalid`），什么都不改。原分支不必在
   * 本会话打开过（{@link TeamTasks.claim}）。
   *
   * @param context - 被接替的分支
   * @param receipt - 待确认记录的幂等键与回执里接替分支的头
   * @returns 停到接替分支上时是它的状态，否则为 null
   */
  adoptSuccession(
    context: Context,
    receipt: { readonly operationId: string; readonly head: string }
  ): Promise<TaskView | null> {
    this.claim(context);
    const stamp = this.stamp(context.userId);
    return this.guarded(scopeOf(context), 'update', async () => {
      const database = this.databaseOf(context);
      const entry = this.ledger.read(context);
      const marker = entry?.succession;
      if (!entry || marker?.operationId !== receipt.operationId) return null;
      demand(receipt.head === marker.head, 'invalid', '服务端回执与版本不一致');
      demand((await database.branchIds()).includes(marker.branchId), 'internal', '更新后的分支不在此设备上');
      const position = await database.currentBranch();
      if (position !== entry.branchId) await database.switchBranch(entry.branchId);
      try {
        const status = await database.tree.status();
        const untouched =
          (await headOf(database)) === marker.origin.head && status.workingTreeRevision === marker.origin.workingTree;
        if (untouched && position === entry.branchId)
          return await this.adoptSuccessor(database, context, receipt.head, stamp);
        const next = await this.successorOf(database, entry, receipt.head);
        this.ledger.write(next.context, () => next);
        if (untouched) this.ledger.remove(context);
        else this.ledger.write(context, current => ({ ...current!, succession: undefined }));
      } catch (error) {
        await returnTo(database, position);
        throw error;
      }
      await returnTo(database, position);
      return null;
    });
  }
  /**
   * 放弃结果不确定的接替登记（ADMIN-US-256，需要处理里的「放弃」）：删掉接替标记的新平台分支（建好了的话）、清掉标记；停在那条新分支上时
   * 回到原分支。原分支在成功之前没有被写入，修改原样都在。条目或这一次的接替标记已不在时什么都不做。不向服务端发送任何内容：服务端若已
   * 接受，这条分支在云端已被接替，之后推送会被拒绝。原分支不必在本会话打开过（{@link TeamTasks.claim}）。
   *
   * @param context - 被接替的分支
   * @param operationId - 待确认记录的幂等键
   */
  dropSuccession(context: Context, operationId: string): Promise<void> {
    this.claim(context);
    return this.guarded(scopeOf(context), 'update', async () => {
      const database = this.databaseOf(context);
      const entry = this.ledger.read(context);
      const marker = entry?.succession;
      if (!entry || marker?.operationId !== operationId) return;
      if ((await database.currentBranch()) === marker.branchId) await database.switchBranch(entry.branchId);
      if ((await database.branchIds()).includes(marker.branchId)) await database.removeBranch(marker.branchId);
      this.ledger.write(context, current => ({ ...current!, succession: undefined }));
    });
  }
  /**
   * 「重试」「重新发送」待确认的接替登记之前（ADMIN-US-256 AC#5）：待确认记录不存版本内容，从接替标记所指的新平台分支重新导出新起点之后的
   * 版本链，序列化同第一次发出。导出的最后一个版本（版本链为空时是新起点）必须正是接替标记记下的接替分支的头，否则拒绝（`stale`）：送出的
   * 必须是第一次发出的那个版本，新分支在本机有了变化就不能按原请求重试。切过去导出、再回到原来的位置，不写分支、不写本机记录；占独占段
   * （动作「更新分支」，其他标签页起遮罩）。条目或这一次的接替标记已不在（另一个标签页确认过、放弃了，或被明确拒绝后已撤回）时为 null。
   * 原分支不必在本会话打开过（{@link TeamTasks.claim}）。
   *
   * @param context - 被接替的分支
   * @param operationId - 待确认记录的幂等键
   * @returns 接替分支的标识、新起点与版本链；接替标记已不在时为 null
   */
  successionCommits(context: Context, operationId: string): Promise<SuccessionReplay | null> {
    this.claim(context);
    return this.guarded(scopeOf(context), 'update', async () => {
      const database = this.databaseOf(context);
      const marker = this.ledger.read(context)?.succession;
      if (marker?.operationId !== operationId) return null;
      demand((await database.branchIds()).includes(marker.branchId), 'internal', '更新后的分支不在此设备上');
      const position = await database.currentBranch();
      const away = position !== marker.branchId;
      if (away) await database.switchBranch(marker.branchId);
      try {
        const { commits } = await database.tree.exportCommits({ afterCommitId: marker.base });
        // 超限分批时接替标记的头是第一批的最后一个版本，之后的版本留在接替分支上等普通推送续传
        const chain = successionChain(commits);
        const head = chain.at(-1)?.commitId ?? marker.base;
        demand(head === marker.head, 'stale', '这条分支在本机已有变化，无法按原请求重试');
        return { taskId: marker.taskId, base: marker.base, commits: chain };
      } finally {
        if (away) await database.switchBranch(position);
      }
    });
  }
  /**
   * 跟到接替分支（ADMIN-US-256 AC#4，另一台设备拉取之后）：这条分支已在别的设备上更新、云端登记了接替分支，而它在此设备上没有任何内容
   * （工作树干净、没有云端未确认的版本、没有没传完的一批）时，在接替分支的起点另起本机分支、导入接替分支的版本，写接替分支的条目（名称、
   * 已登记、起点与云端头取云端，接替自与原起点取云端），删掉原条目与原平台分支，停到接替分支上。此设备已有接替分支的条目时（同一台设备上
   * 结果不确定的接替随后确认过）直接停过去。本机主干还没有接替分支的起点时拒绝（`behind`，先拉取）；有内容时拒绝（`dirty`，不跟，修改原样留着，
   * 由需要处理里的 `succeeded` 条目接手）；接替登记或写入进行中时拒绝（`pending`）。在独占段里执行（切换分支那一类），中途被打断时下次进入
   * 按写入进行中的标记撤回（{@link TeamTasks.locate}），原分支不动。
   *
   * @param context - 被接替的原分支
   * @param successor - 沿接替关系走到头的接替分支（团队页里的那一行）
   * @param download - 下发接口
   * @returns 接替分支的状态
   */
  followSuccessor(context: Context, successor: SuccessorTask, download: ExchangeDownload): Promise<TaskView> {
    this.assert(context);
    const stamp = this.stamp(context.userId);
    return this.guarded(scopeOf(context), 'switch', async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      await this.assertSettled(database, entry, '这条分支在此设备上还有修改，没有跟到更新后的分支');
      const known = this.ledger.read({ ...context, taskId: successor.id });
      const next =
        known ?? (await this.importSuccessor(database, entry, successor, download, followBehind)).entry(0, entry);
      this.ledger.write(next.context, () => next);
      this.ledger.remove(context);
      await database.switchBranch(next.branchId);
      this.ledger.setPullOrigin(scopeOf(context), null);
      // 原平台分支已核对过没有内容；平台不删还有子分支的分支，拒绝时留着它（不再被本机记录引用）
      await database.removeBranch(entry.branchId).catch(() => undefined);
      return this.enter(database, next, stamp);
    });
  }
  /**
   * 把修改搬到更新后的分支的第一段（ADMIN-US-256 AC#4，只读的独占段）：在原分支上读此设备改过的记录此刻的取值（S）、工作树条目与云端已确认头
   * 之后的本机版本（由它们撤回得到共同起点 B），再在接替分支的起点临时另起一条平台分支、导入接替分支云端头之前的版本、读出这些记录的取值（T），
   * 删掉这条临时分支、回到原分支，推导三方与冲突。全程不写原分支、不写本机记录（临时分支在这一段里删掉，取消即零变化；中途被打断时下次进入
   * 按写入进行中的标记删掉它）。此设备没有要搬的修改时拒绝（`nothing`）；此设备已有接替分支的条目、而它上面也有未推送的修改时拒绝（`dirty`）；
   * 本机主干还没有接替分支的起点时拒绝（`behind`）。
   *
   * @param context - 被接替的原分支
   * @param successor - 沿接替关系走到头的接替分支（团队页里的那一行）
   * @param options - 下发接口与数据模式清单
   * @returns 搬动计划
   */
  prepareMoveToSuccessor(
    context: Context,
    successor: SuccessorTask,
    options: { readonly download: ExchangeDownload; readonly schema: SchemaManifest }
  ): Promise<SuccessorMovePlan> {
    this.assert(context);
    return this.inspected(scopeOf(context), 'switch', async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      demand(!entry.succession && !entry.updating, 'pending', moveBusy);
      if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
      const status = await this.branchStatus(database, context);
      const branchHead = await headOf(database);
      const units = await unpushedUnits(database, entry);
      demand(units.length, 'nothing', '这条分支在此设备上没有要搬的修改');
      const touched = touchedOf(units);
      const current = await readGroups(database, options.schema, touched);
      await this.assertKnownSuccessor(database, entry, successor.id);
      const imported = await this.importSuccessor(database, entry, successor, options.download, moveBehind);
      const main = await readGroups(database, options.schema, touched).finally(() =>
        this.abandonUpdate(database, context)
      );
      const records = threeWayOf(options.schema, { current, main, branchUnits: units });
      return {
        taskId: context.taskId,
        name: entry.name,
        successor: { ...successor, head: imported.head },
        records,
        current,
        touched: [...touched.values()].flatMap(ids => [...ids]).sort(),
        conflicts: mergeUpdate(options.schema, records, current, []).conflicts,
        count: foldPending(units).length,
        signature: { branchHead, workingTree: status.workingTreeRevision, successorHead: imported.head }
      };
    });
  }
  /**
   * 把修改搬到更新后的分支的第二段（ADMIN-US-256 AC#4）：先核对原分支的本机头与工作树修订号和第一段相同，变了抛出 `changed`（零变化，调用方
   * 重算后回到冲突处理）；按所选合并，还有未处理的冲突时拒绝（`invalid`）。之后在接替分支的起点另起一条平台分支、导入接替分支的版本——云端
   * 头已不是第一段读到的那个时同样抛出 `changed`——把合并结果相对接替分支云端头的差作为工作树修改写进去（未推送）、核对条数，再写接替分支的
   * 条目（指向这条新分支）、删掉原条目与原平台分支，停到接替分支上。此设备已有的接替分支条目（没有未推送修改的）被这一条取代，它原来的平台
   * 分支留着。写下接替分支的条目之前任一步失败都删掉新分支、回到原分支再抛出：原分支在成功之前没有被写入，失败与取消都是零变化。中途被
   * 打断时下次进入按写入进行中的标记续做（新分支已被接替分支的条目引用就删掉原条目，否则删掉新分支）。结束时清撤销栈。
   *
   * @param context - 被接替的原分支（第一段的那条）
   * @param plan - 第一段的搬动计划
   * @param options - 下发接口、数据模式清单与冲突的选择
   * @returns 接替分支的状态与搬过去的修改项数
   */
  applyMoveToSuccessor(
    context: Context,
    plan: SuccessorMovePlan,
    options: SuccessorMoveOptions
  ): Promise<SuccessorMoved> {
    this.assert(context);
    const stamp = this.stamp(context.userId);
    return this.guarded(scopeOf(context), 'switch', async () => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      demand(!entry.succession && !entry.updating, 'pending', moveBusy);
      if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
      const status = await this.branchStatus(database, context);
      const unchanged =
        (await headOf(database)) === plan.signature.branchHead &&
        status.workingTreeRevision === plan.signature.workingTree;
      demand(unchanged, 'changed', '分支在确认之前有了新的修改，已重新计算');
      const merge = mergeUpdate(options.schema, plan.records, plan.current, options.resolutions);
      demand(!merge.conflicts.length, 'invalid', '还有冲突未处理');
      await this.assertKnownSuccessor(database, entry, plan.successor.id);
      const imported = await this.importSuccessor(database, entry, plan.successor, options.download, moveBehind);
      try {
        demand(
          imported.head === plan.signature.successorHead,
          'changed',
          '更新后的分支在确认之前有了新的版本，已重新计算'
        );
        await database.writeChanges(merge.changes, writeOrder(options.schema));
        demand(
          (await database.tree.status()).entryCount === merge.changes.length,
          'internal',
          '没能把修改完整写到更新后的分支'
        );
      } catch (error) {
        await this.abandonUpdate(database, context);
        throw error;
      }
      const next = imported.entry(merge.changes.length, entry);
      this.ledger.write(next.context, () => next);
      this.ledger.remove(context);
      this.ledger.setPullOrigin(scopeOf(context), null);
      // 原平台分支上的修改已搬过去；删不得的留着（不再被本机记录引用）。此设备已有的接替分支的平台分支不删：刚导入的是同一段版本，它们的
      // 分叉点落在那条上面，删掉之后就放弃不了搬过来的修改
      await removePlatformBranch(database, entry).catch(() => undefined);
      return { view: await this.enter(database, next, stamp), count: merge.changes.length };
    });
  }
  /**
   * 逐项选择后搬到新分支的第一段（ADMIN-US-256 AC#7，只读的独占段）：已合并分支上的修改与主干新版本同字段不一致、整批搬不动（ADMIN-US-235
   * 的 `blocked`）时由需要处理里的条目发起。切到这条分支读此设备改过的记录此刻的取值（S）、工作树条目与云端已确认头之后的本机版本（由它们
   * 撤回得到共同起点 B），再切到主干镜像读这些记录在本机主干头上的取值（T），最后回到原来的位置，推导三方与冲突。全程不写分支、不写本机
   * 记录，在冲突处理里取消即零变化。这条分支不必是当前分支、也不必在本会话打开过（{@link TeamTasks.claim}）。修改已经搬走或放弃（不再是
   * 搬不动）时拒绝（`stale`）；有存成了却没确认上传的版本时拒绝（`pending`）；此设备上没有要搬的修改时拒绝（`nothing`）。
   *
   * @param context - 已合并的分支
   * @param options - 数据模式清单
   * @returns 搬动计划
   */
  prepareMergedMove(context: Context, options: { readonly schema: SchemaManifest }): Promise<MergedMovePlan> {
    this.claim(context);
    return this.inspected(scopeOf(context), 'switch', async () => {
      const database = this.databaseOf(context);
      const entry = this.movableMerged(context);
      const origin = await database.currentBranch();
      try {
        if (origin !== entry.branchId) await database.switchBranch(entry.branchId);
        const status = await this.branchStatus(database, context);
        const branchHead = await headOf(database);
        const units = await unpushedUnits(database, entry);
        demand(units.length, 'nothing', '这条分支在此设备上没有要搬的修改');
        const touched = touchedOf(units);
        const current = await readGroups(database, options.schema, touched);
        await database.switchBranch(sharedBranchId);
        const mainHead = await headOf(database);
        const main = await readGroups(database, options.schema, touched);
        const records = threeWayOf(options.schema, { current, main, branchUnits: units });
        return {
          taskId: context.taskId,
          name: entry.name,
          records,
          current,
          touched: [...touched.values()].flatMap(ids => [...ids]).sort(),
          conflicts: mergeUpdate(options.schema, records, current, []).conflicts,
          count: foldPending(units).length,
          signature: { branchHead, workingTree: status.workingTreeRevision, mainHead }
        };
      } finally {
        if ((await database.currentBranch()) !== origin) await database.switchBranch(origin);
      }
    });
  }
  /**
   * 逐项选择后搬到新分支的第二段（ADMIN-US-256 AC#7）：先核对这条分支的本机头、工作树修订号与本机主干头都和第一段相同，变了抛出 `changed`
   * （零变化，调用方重算后带着选择回到冲突处理）；按所选合并，还有未处理的冲突时拒绝（`invalid`），按所选已没有要搬的修改（都选了主干的、
   * 其余主干上已是同样的取值）时拒绝（`nothing`，不建一条空分支）。之后走 ADMIN-US-273 带走的「先复制后放弃」：在本机主干头建一条仅在此设备、
   * 用户起名的新分支，按变更写入合并结果相对主干头的差、核对条数，再回到这条分支放弃这些修改；放弃完成之前任一步失败都删掉新分支与它的
   * 记录、回到原来的位置再抛出，原分支的修改原样都在。成功后已合并分支的本机记录记为已搬走且已关闭（条目随之消失），不再计未推送，新分支的
   * ↑N 记进它的本机记录；中途被打断时下次进入续做（{@link TeamTasks.settleCarries}，从别的位置发起的续做之后回到那里）。不向云端发任何
   * 命令：已合并的分支与它的变更请求不变，不登记接替。修改已经搬走或放弃时拒绝（`stale`，另一个标签页刚搬过，不产生第二条新分支）。
   * 结束时清撤销栈。
   *
   * @param context - 已合并的分支（第一段的那条）
   * @param plan - 第一段的搬动计划
   * @param options - 数据模式清单、冲突的选择、新分支名与我已有的云端分支名
   * @returns 去向，以及停在新分支上时它的状态
   */
  applyMergedMove(context: Context, plan: MergedMovePlan, options: MergedMoveOptions): Promise<MergedMoved> {
    this.claim(context);
    const stamp = this.stamp(context.userId);
    return this.guarded(scopeOf(context), 'switch', async () => {
      const database = this.databaseOf(context);
      const entry = this.movableMerged(context);
      const label = options.name.trim();
      demand(label && label.length <= 10_000, 'invalid', '名称不能为空');
      const mine = this.entriesOf(scopeOf(context));
      demand(
        !mine.some(item => item.name === label) && !options.others.includes(label),
        'conflict',
        '与我已有的分支重名'
      );
      const origin = await database.currentBranch();
      const restore = async () => {
        if ((await database.currentBranch()) !== origin) await database.switchBranch(origin);
      };
      let changes: readonly RecordChange[];
      try {
        changes = await this.checkMergedMove(database, entry, plan, options);
      } catch (error) {
        await restore();
        throw error;
      }
      let created: TaskEntry;
      try {
        created = await this.replay(database, entry, label, {
          head: plan.signature.mainHead,
          changes,
          order: writeOrder(options.schema),
          ...(origin !== entry.branchId && { origin })
        });
      } catch (error) {
        await restore();
        throw error;
      }
      // 新分支的 ↑N 记进它的本机记录：回到原来的位置时内核不替它重算，退出确认、「此设备上的数据」与分支菜单只读本机记录（ADMIN-US-234）
      this.record({ context: created.context, unpushed: changes.length });
      const move = {
        state: 'moved',
        taskId: created.context.taskId,
        name: label,
        count: changes.length,
        dismissed: true
      } as const;
      this.ledger.write(context, current => ({ ...current!, mergedMove: move }));
      if (origin === entry.branchId) return { move, view: await this.enter(database, created, stamp) };
      await database.switchBranch(origin);
      this.unlocked.add(contextKey(created.context));
      return { move, view: null };
    });
  }
  /**
   * 读出主干镜像上要搬的修改，组成修复包（`captured`）：工作树条目、这些记录此刻的取值（{@link readCurrent}）与要写回的修改
   * （{@link mirrorChanges}），新分支的标识与名称（与我已有的分支重名时在末尾加序号），本机主干头与捕获时的两个修订号。
   */
  private async captureMirror(
    database: TeamDatabase,
    scope: TeamScope,
    status: TreeStatus,
    options: MirrorMoveOptions
  ): Promise<MirrorPackage> {
    const { entries } = await database.tree.diff();
    const current = await readCurrent(database, options.schema, entries);
    const changes = mirrorChanges(entries, current, options.schema);
    const taken = new Set(this.entriesOf(scope).map(entry => entry.name));
    let name = options.name;
    for (let index = 2; taken.has(name); index++) name = `${options.name} ${index}`;
    const taskId = crypto.randomUUID();
    return {
      kind: 'mirror',
      step: 'captured',
      origin: options.origin ?? this.ledger.pullOrigin(scope),
      taskId,
      branchId: taskBranchId(taskId),
      name,
      head: await headOf(database),
      changes,
      units: entries.map(mirrorUnitKey),
      order: writeOrder(options.schema),
      revision: { head: status.headRevision, workingTree: status.workingTreeRevision }
    };
  }
  /**
   * 把修复包里的修改写到新分支上（可重入）：没有记录就先写记录（找回、系统起名、未登记），分支不在就回到主干镜像在本机主干头建它，
   * 切过去，还没写过就按变更写入；最后核对条目数等于修改数。修复包里没有可写回的修改（只改了系统字段）时什么都不建。
   */
  /**
   * 读出一条分支的净变化（重修复的导出）：切过去，云端已确认头之后的本机版本加工作树条目折叠成一条记录一行，改后取读出的当前值。
   * 切不进去（版本记录损坏）时为 `unreadable`；其余错误原样抛出。
   */
  private async readReloadBranch(
    database: TeamDatabase,
    entry: TaskEntry,
    schema: SchemaManifest
  ): Promise<{ readonly branch: ReloadBranch; readonly rows: PendingRow[] } | 'unreadable'> {
    try {
      if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    } catch (error) {
      if (localCopyOf(error)?.cause === CommitErrorCode.commit_graph_corrupted) return 'unreadable';
      throw error;
    }
    const rows = await unconfirmedRows(database, entry);
    const records = reloadRecords(entry.context.taskId, rows, await readRowsNow(database, schema, rows), schema);
    const { taskId } = entry.context;
    const { name, nameSource, registered, base, remoteHead } = entry;
    return { rows, branch: { taskId, name, nameSource, registered, base, remoteHead, mirror: false, records } };
  }
  /** 主干镜像上的误写（重修复的导出）：记成一条起点为本机主干头的「找回」分支；镜像干净时为 null。 */
  private async readReloadMirror(
    database: TeamDatabase,
    scope: TeamScope,
    options: { readonly schema: SchemaManifest; readonly mirrorName: () => string }
  ): Promise<{ readonly branch: ReloadBranch; readonly rows: PendingRow[] } | null> {
    if ((await database.currentBranch()) !== sharedBranchId) await database.switchBranch(sharedBranchId);
    if (!(await database.tree.status()).entryCount) return null;
    const rows = foldPending((await database.tree.diff()).entries);
    const taskId = crypto.randomUUID();
    const base = this.ledger.mainHead(scope) ?? (await headOf(database));
    const records = reloadRecords(taskId, rows, await readRowsNow(database, options.schema, rows), options.schema);
    const branch: ReloadBranch = {
      taskId,
      name: options.mirrorName(),
      nameSource: 'system',
      registered: false,
      base,
      remoteHead: base,
      mirror: true,
      records
    };
    return { branch, rows };
  }
  /**
   * 重建一条导出的分支（重修复的放回）：本机记录里有它、库里也有它（中断后续做）时沿用；已推送的从云端取回；其余在原起点建，起点不在
   * 重新载入的主干里时建在本机主干头。解锁它、记下验证时间（{@link TaskLedger.confirm}：`stamp` 之后另一个标签页锁过就写成锁定的）。
   * @param stamp - 联网确认用的读取发出之前（或这次放回开始时）的锁定戳
   * @returns 分支记录与起点找不找得到
   */
  private async rebuildReloadBranch(
    database: TeamDatabase,
    scope: TeamScope,
    branch: ReloadBranch,
    download: ExchangeDownload,
    stamp: number
  ): Promise<{ readonly entry: TaskEntry; readonly startFound: boolean }> {
    const context = { ...scope, taskId: branch.taskId };
    const existing = this.ledger.read(context);
    if (existing && (await database.branchIds()).includes(existing.branchId))
      return { entry: existing, startFound: existing.base === branch.base };
    this.unlocked.add(contextKey(context));
    if (branch.registered) {
      const task = { id: branch.taskId, name: branch.name, base: branch.base, head: branch.remoteHead };
      const created = await this.createTaskBranch(database, context, task, download, () => undefined);
      const entry = this.ledger.confirm(created, stamp);
      return { entry, startFound: true };
    }
    await database.switchBranch(sharedBranchId);
    const { entries } = await database.tree.listCommits();
    const startFound = entries.some(item => item.commitId === branch.base);
    const start = startFound ? branch.base : await headOf(database);
    const branchId = taskBranchId(branch.taskId);
    const entry = this.ledger.confirm(localEntry(context, branchId, start, branch.name, branch.nameSource), stamp);
    await this.branchAt(database, branchId, start);
    return { entry, startFound };
  }
  private async copyMirror(database: TeamDatabase, scope: TeamScope, pack: MirrorPackage): Promise<void> {
    if (!pack.changes.length) return;
    const context = { ...scope, taskId: pack.taskId };
    if (!this.ledger.read(context))
      this.ledger.write(context, () => localEntry(context, pack.branchId, pack.head, pack.name, 'system'));
    if (!(await database.branchIds()).includes(pack.branchId)) {
      if ((await database.currentBranch()) !== sharedBranchId) await database.switchBranch(sharedBranchId);
      await this.branchAt(database, pack.branchId, pack.head);
    }
    if ((await database.currentBranch()) !== pack.branchId) await database.switchBranch(pack.branchId);
    if (!(await database.tree.status()).entryCount) await database.writeChanges(pack.changes, pack.order);
    demand((await database.tree.status()).entryCount === pack.changes.length, 'internal', '没能把修改完整写到新分支');
    // 搬完回到原来的位置，内核不会替新分支重算：条数在这里记下（ADMIN-US-234）
    this.record({ context, unpushed: pack.changes.length });
  }
  /**
   * 放弃主干镜像上的修改（修改已在新分支上）：切到主干镜像；已经干净就算放弃过；两个修订号与捕获时相同（期间没有别的写入）才放弃。
   * @returns 主干镜像已干净；期间有别的写入、没有放弃时为 false
   */
  private async discardMirror(database: TeamDatabase, pack: MirrorPackage): Promise<boolean> {
    if ((await database.currentBranch()) !== sharedBranchId) await database.switchBranch(sharedBranchId);
    const status = await database.tree.status();
    if (!status.entryCount && !status.restoring) return true;
    const untouched =
      status.headRevision === pack.revision.head && status.workingTreeRevision === pack.revision.workingTree;
    if (!untouched) return false;
    return (await database.tree.discard(credentials(status))).ok;
  }
  /** 撤回没做完的搬动：撤掉新分支（回到主干镜像，修改都还在上面）与它的记录，删修复包。 */
  private async abandonMirrorMove(database: TeamDatabase, scope: TeamScope, pack: MirrorPackage): Promise<void> {
    if ((await database.currentBranch()) !== sharedBranchId) await database.switchBranch(sharedBranchId);
    if ((await database.branchIds()).includes(pack.branchId)) await database.removeBranch(pack.branchId);
    this.ledger.remove({ ...scope, taskId: pack.taskId });
    await this.repairs?.delete(scope);
  }
  /**
   * 搬完之后的收尾：主干镜像还有本机修改（续做时发现别的写入）就停在镜像上、拉取前的位置留着，交给位置自检起遮罩；否则切到原位置
   * （本页打开着的分支或拉取前记下的位置，要在库里、本机记录认得、能停上去），其次是「主干」位置，再其次是新分支，清掉拉取前的位置。
   * 最后删修复包。
   * @param verified - 身份刚联网确认过（已命名的分支没在本会话解锁过也能停上去，同 {@link locate}）
   * @returns 停到的位置；停在主干镜像上或没有可停的位置时为 undefined
   */
  private async finishMirrorMove(
    database: TeamDatabase,
    scope: TeamScope,
    pack: MirrorPackage,
    verified: boolean
  ): Promise<TaskEntry | undefined> {
    const status = await database.tree.status();
    const dirty = status.branchId === sharedBranchId && (status.entryCount > 0 || status.restoring);
    const target = dirty ? undefined : await this.moveTarget(database, scope, pack, verified);
    if (target) {
      await database.switchBranch(target.branchId);
      this.ledger.setPullOrigin(scope, null);
    }
    await this.repairs?.delete(scope);
    return target;
  }
  /** 搬完要停的位置：原位置、「主干」位置、新分支，依次取第一个库里还在、能停上去的。 */
  private async moveTarget(
    database: TeamDatabase,
    scope: TeamScope,
    pack: MirrorPackage,
    verified: boolean
  ): Promise<TaskEntry | undefined> {
    const branches = new Set(await database.branchIds());
    const mine = this.entriesOf(scope).filter(entry => branches.has(entry.branchId));
    const openable = (entry: TaskEntry) =>
      verified || entry.nameSource === 'unnamed' || this.unlocked.has(contextKey(entry.context));
    return (
      mine.find(entry => entry.branchId === pack.origin && openable(entry)) ??
      mine.find(entry => entry.nameSource === 'unnamed') ??
      mine.find(entry => entry.context.taskId === pack.taskId)
    );
  }
  /**
   * 续做中断的轻修复（ADMIN-US-236，同 ADMIN-US-273 的 {@link settleCarries}）：没有修复包时什么都不做。`captured`（新分支还没写完，主干
   * 镜像没放弃过）撤回到误写之前；`written` 先核对新分支上的修改齐全（可重入地补写），再按主干镜像的现场处理——已干净或期间没有别的写入
   * 就放弃并回到原位置；有别的写入时看捕获时的条目是否都原样还在镜像上（按单元标识，{@link stillOnMirror}）：都在说明没放弃过，撤回新
   * 分支（不重复），否则留下新分支、停在镜像上交给位置自检（不丢；分不清时宁可两边都有）。
   *
   * 续做完了一个 `written` 修复包、主干镜像已放弃干净（误写条目已解决）时记下，由 {@link takeSettledMirrorMove} 取走；收尾删掉修复包之后
   * 才记，没删成的下次续做再记。没有修复包、撤回了，或镜像上仍有别的写入时不记。定位置与「搬到新分支」都先调它，记号只在这里记。
   */
  private async settleMirrorMove(database: TeamDatabase, scope: TeamScope, verified: boolean): Promise<void> {
    const pack = await this.repairs?.get(scope);
    if (pack?.kind !== 'mirror') return;
    if (pack.step === 'captured') return this.abandonMirrorMove(database, scope, pack);
    const discarded = await this.discardMirror(database, pack);
    if (!discarded && (await this.stillOnMirror(database, pack))) return this.abandonMirrorMove(database, scope, pack);
    await this.copyMirror(database, scope, pack);
    if ((await database.currentBranch()) !== sharedBranchId) await database.switchBranch(sharedBranchId);
    await this.finishMirrorMove(database, scope, pack, verified);
    if (discarded) this.settledMirror.add(JSON.stringify([scope.userId, scope.teamId, scope.appId]));
  }
  /**
   * 捕获时的每一个条目都还原样在主干镜像的工作树里（按实体、记录与单元标识）：镜像没被放弃过。只比记录不够：放弃之后又保存了同一条
   * 记录时记录还在、条目已是新的，据此撤掉新分支就两边都没有了。调用时停在主干镜像上。
   */
  private async stillOnMirror(database: TeamDatabase, pack: MirrorPackage): Promise<boolean> {
    const { entries } = await database.tree.diff();
    const units = new Set(entries.map(mirrorUnitKey));
    return pack.units.every(unit => units.has(unit));
  }
  /**
   * 恢复没有完成（ADMIN-US-258 AC#5、AC#6、AC#10）：回到原分支（它已不在时停在主干镜像上，由进入时的定位另找位置），删掉恢复新建的分支
   * （建好了的话），清掉标记。没有进行中的恢复时什么都不做；新分支已登记进本机记录（恢复已完成）时只清标记。
   */
  private async abandonRestore(database: TeamDatabase, scope: TeamScope): Promise<void> {
    const marker = this.ledger.restoring(scope);
    if (!marker) return;
    const branches = await database.branchIds();
    const completed = this.entriesOf(scope).some(entry => entry.branchId === marker.branchId);
    const current = await database.currentBranch();
    if (!completed && [marker.branchId, sharedBranchId].includes(current) && branches.includes(marker.origin))
      await database.switchBranch(marker.origin);
    if (!completed && branches.includes(marker.branchId)) {
      if ((await database.currentBranch()) === marker.branchId) await database.switchBranch(sharedBranchId);
      await database.removeBranch(marker.branchId);
    }
    this.ledger.setRestoring(scope, null);
  }
  /**
   * 主干落地（拉取与合并之后的落地共用，在独占段内）：把云端主干导入非激活的主干镜像（给了 `until` 时只到它，{@link importMain}），
   * 全程停在原位置、不切换（US-332）；导入之后停在「主干」位置时在新的本机主干头重建它（{@link followTrunk}）。下载或导入
   * 中途失败时原位置不动，已落地的版本不回退。主干镜像上有本机修改（误写）时停到镜像上再抛出（{@link strandOnMirror}）。
   */
  private async landMain(
    context: Context,
    download: ExchangeDownload,
    until?: string
  ): Promise<{ summary: PullSummary; view: TaskView }> {
    const database = this.databaseOf(context);
    const entry = this.entryOf(context);
    const scope = scopeOf(context);
    // 未命名的位置落地后可能要重建：先核对库还停在它上面（其他页面切走了时零变化拒绝）；重不重建等导入之后再判定
    if (entry.nameSource === 'unnamed') await this.branchStatus(database, context);
    await reachTestPoint('pull-landing');
    const { summary, head, failed } = await this.importMain(database, scope, entry.branchId, download, until);
    if (failed) throw failed.error;
    await this.followTrunk(database, context, head);
    return { summary, view: await this.read(database, context) };
  }
  /**
   * 拉取落地之后停在「主干」位置（未命名、没有修改）时在新的本机主干头重建它：从镜像的新头另建一条分支、切过去（唯一的一次切换）、
   * 删掉旧的。是否停在「主干」位置在导入之后按此刻的本机记录与工作树判定，不用拉取开始时的：拉取不切换（US-332），下载与导入期间本页
   * 或另一个标签页的保存照常落在这条分支上，有了修改就按停在分支上落地，修改原样保留、可推送。有修改的分支一律不删（ADMIN-US-249）：
   * 切过去之后旧分支不再可写，删之前从分支汇总再核对一次，建分支与切换的间隙里仍有保存落进旧分支时切回它、删掉新建的空分支。
   *
   * @param head - 落地后的本机主干头
   */
  private async followTrunk(database: TeamDatabase, context: Context, head: string): Promise<void> {
    const entry = this.entryOf(context);
    if (entry.nameSource !== 'unnamed' || head === entry.base) return;
    if ((await this.branchStatus(database, context)).entryCount) return;
    const branchId = taskBranchId(context.taskId);
    await this.branchAt(database, branchId, head, { sourceBranchId: sharedBranchId });
    await database.switchBranch(branchId);
    if (await entryCountOf(database, entry.branchId)) {
      await database.switchBranch(entry.branchId);
      await database.removeBranch(branchId);
      return;
    }
    await database.removeBranch(entry.branchId);
    this.ledger.write(context, () => ({ ...this.entryOf(context), branchId, base: head, remoteHead: head }));
  }
  /**
   * 把云端主干在本机主干头之后的版本导入非激活的主干镜像（拉取、合并之后的落地与更新分支的第一段共用，在独占段内、停在 `origin` 上，
   * 不切换，US-332）：先从分支汇总读主干镜像（US-330），它有未提交条目即被误写——一个版本都不导入，停到镜像上抛出误写的本机副本错误；
   * 逐页导入（给了 `until` 时只到它，{@link mirrorLanding}）；记下本机主干头，这个空间里已命名的分支落后数都加上这次落地的版本数。
   * 中途失败（断网、本机拒绝导入）时已落地的页不回退：照样记下主干头与落后数，失败交回调用方，续拉只补剩下的；失败归误写时同样停到镜像上。
   *
   * @param origin - 拉取前的位置（调用时所在的平台分支）
   * @returns 这次落地的摘要、落地后的本机主干头与中途的失败（没有时为 null）
   */
  private async importMain(
    database: TeamDatabase,
    scope: TeamScope,
    origin: string,
    download: ExchangeDownload,
    until?: string
  ): Promise<{ summary: PullSummary; head: string; failed: { error: unknown } | null }> {
    const mirror = await mirrorRow(database);
    const dirty = mirrorFault(mirror.entryCount);
    if (dirty) {
      await this.strandOnMirror(database, scope, origin);
      throw dirty;
    }
    const landing = mirrorLanding(database, mirror.headRevision);
    const squashes: TeamSquashMerge[] = [];
    const failed = await pull(
      database,
      download,
      { branch: 'shared' },
      { after: mirror.headCommitId, until, land: landing.land, onPage: page => squashes.push(...page.squashes) }
    ).then(
      () => null,
      (error: unknown) => ({ error })
    );
    const head = (await mirrorRow(database)).headCommitId;
    this.ledger.setMainHead(scope, head);
    const summary = summarizePull(landing.landed, head, mirror.headCommitId, squashes);
    const landed = summary.versions.length;
    if (landed)
      for (const item of this.entriesOf(scope).filter(value => value.nameSource !== 'unnamed'))
        this.ledger.write(item.context, current => ({ ...current!, behind: current!.behind + landed }));
    if (localCopyOf(failed?.error)?.subkind === 'mirror') await this.strandOnMirror(database, scope, origin);
    return { summary, head, failed };
  }
  /**
   * 主干镜像上有本机修改（误写，ADMIN-US-236 检测点 2、3）：记下拉取前的位置、切到镜像上停住，交给 mirror-dirty 遮罩与「搬到新分支」
   * （ADMIN-US-250 AC#7：再进入时据位置自检照样拦下，搬完回到拉取前的位置）。拉取本身不切换（US-332），只有这种情形切这一次。
   */
  private async strandOnMirror(database: TeamDatabase, scope: TeamScope, origin: string): Promise<void> {
    this.ledger.setPullOrigin(scope, origin);
    await database.switchBranch(sharedBranchId);
  }
  /**
   * 更新分支第一段在主干镜像上的那部分（{@link TeamTasks.prepareUpdate}，调用时已停在主干镜像上）：读新起点、起点到新起点第一父链上的
   * 主干单元，与分支一侧的单元一起定出三方涉及的记录，读它们在主干头上的取值。
   *
   * @param options.fetched - 这次在线取回的主干落地摘要（离线时为 null）
   * @returns 取回的主干版本（没有时为 null）、新起点、并入的主干版本数、三方涉及的记录与它们在主干头上的取值
   */
  private async readMainSide(
    database: TeamDatabase,
    entry: TaskEntry,
    branchUnits: readonly UpdateUnit[],
    options: { readonly fetched: PullSummary | null; readonly schema: SchemaManifest }
  ): Promise<{ fetched: PullSummary | null; newBase: string; versions: number; touched: UpdateGroups; main: Records }> {
    const newBase = await headOf(database);
    const { commits } = await database.tree.exportCommits({ afterCommitId: entry.base });
    const chain = new Set(firstParentChain(commits, newBase, entry.base));
    demand(chain.size, 'nothing', '这条分支已在最新的主干上，不需要更新');
    const mainUnits = commits.filter(commit => chain.has(commit.commitId)).flatMap(commit => commit.units);
    const touched = touchedOf([...branchUnits, ...mainUnits]);
    return {
      fetched: options.fetched?.versions.length ? options.fetched : null,
      newBase,
      versions: chain.size,
      touched,
      main: await readGroups(database, options.schema, touched)
    };
  }
  /** 离开主干镜像或新分支回到原分支（已在原分支上时不切），清掉拉取进行中的标记（更新分支的两段共用，可重入）。 */
  private async leaveMirror(database: TeamDatabase, entry: TaskEntry): Promise<void> {
    if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    this.ledger.setPullOrigin(scopeOf(entry.context), null);
  }
  /**
   * 更新分支的定向检查（在主干镜像上，{@link updateProblems}）：先在主干头上读合并结果引用的其余记录，不通过时抛出 `update-check`，
   * `details.problems` 逐项写明。
   */
  private async checkUpdate(
    database: TeamDatabase,
    schema: SchemaManifest,
    plan: UpdatePlan,
    merge: UpdateMerge
  ): Promise<void> {
    const referenced = referencedIds(schema, merge.merged, plan.touched);
    const problems = updateProblems(schema, {
      merged: merge.merged,
      touched: plan.touched,
      related: await readGroups(database, schema, referenced),
      known: [...referenced.values()].flatMap(ids => [...ids]),
      mine: new Set(plan.mine)
    });
    if (problems.length)
      throw new CollaborationError('update-check', '更新分支没有完成：合并之后有检查不通过，分支与修改都没有变', {
        problems
      });
  }
  /**
   * 仅在此设备的分支重放写完之后（{@link TeamTasks.applyUpdate}）：本机记录同一个键改指新分支（{@link updatedEntry}，清掉进行中标记），
   * 删掉原平台分支（版本从未上云）；重放为空时按修改清零的同一判定处理（系统起名的回到「主干」位置，用户起名的保留）。
   */
  private async finishLocalUpdate(
    database: TeamDatabase,
    context: Context,
    plan: UpdatePlan,
    merge: UpdateMerge
  ): Promise<TaskView> {
    const previous = this.entryOf(context).branchId;
    const branchId = this.entryOf(context).updating!.branchId;
    this.ledger.write(context, current =>
      updatedEntry(current!, { branchId, base: plan.newBase, unpushed: merge.changes.length })
    );
    this.ledger.setPullOrigin(scopeOf(context), null);
    // 新分支建在主干镜像上、不在原分支的历史上，原分支没有子分支，照常删掉
    await database.removeBranch(previous);
    const view = await this.read(database, context);
    if (view.nameSource !== 'system' || view.saved || view.commits.length) return view;
    this.ledger.write(context, current => ({ ...current!, name: '', nameSource: 'unnamed' }));
    return this.read(database, context);
  }
  /**
   * 已推送分支重放写完之后、发出接替登记之前（{@link TeamTasks.applyUpdate}）：重放不为空时在新分支上存成一个版本（作者是我，说明写明
   * 并入了几个主干版本）；净变更超过单个版本的上限时由平台按上限拆成几个连续版本（根 US-324，C02 修订第 ④ 项）。导出新起点之后的版本链，
   * 第一批（一个请求装得下的那几个）随接替登记发出，其余留在接替分支上、计入 ↑N，之后按普通推送续传；在原分支条目上记接替标记（头是第一批的
   * 最后一个版本）并清掉写入进行中的标记。
   *
   * @returns 接替标记与随接替登记发出的第一批版本
   */
  private async markSuccession(
    database: TeamDatabase,
    context: Context,
    plan: UpdatePlan,
    next: { readonly taskId: string; readonly branchId: string; readonly merge: UpdateMerge }
  ): Promise<{ marker: SuccessionMarker; commits: Commit[] }> {
    if (next.merge.changes.length) {
      const message = successionMessage(plan.mainVersions);
      const committed = await database.tree.commit(message, {
        ...credentials(await database.tree.status()),
        authorId: context.userId,
        operationId: crypto.randomUUID(),
        limit: commitLimit(currentPushLimits(), message)
      });
      demand(committed.ok, 'stale', '其他页面已改动这条分支，请保留输入后重新打开');
    }
    const { commits } = await database.tree.exportCommits({ afterCommitId: plan.newBase });
    // 序列化在记接替标记之前：序列化失败时还没有标记，按没发出撤回，不会留下一条从未发出的待确认记录
    const chain = successionChain(commits);
    const marker: SuccessionMarker = {
      operationId: crypto.randomUUID(),
      taskId: next.taskId,
      branchId: next.branchId,
      base: plan.newBase,
      head: chain.at(-1)?.commitId ?? plan.newBase,
      expectedHead: plan.expectedHead,
      createdAt: Date.now(),
      // 原分支此刻的头与工作树修订号（第二段开头已核对等于第一段的签名）：确认结果被接受时据它判断原分支此后有没有新的修改
      origin: { head: plan.signature.branchHead, workingTree: plan.signature.workingTree }
    };
    this.ledger.write(context, current => ({ ...current!, succession: marker, updating: undefined }));
    return { marker, commits: chain };
  }
  /**
   * 发出接替登记并按结果落地（{@link TeamTasks.applyUpdate}）：被接受时写接替分支的条目（{@link successorEntry}）、删掉原分支的条目，停在
   * 接替分支上；结果不确定时切回原分支，新分支、版本与接替标记都保留；被明确拒绝时切回原分支、删掉新分支、清掉标记。后两种抛出原错误。
   *
   * @param stamp - 更新分支开始时的锁定戳（{@link TeamTasks.stamp}），停到接替分支上时据它确认
   */
  private async sendSuccession(
    database: TeamDatabase,
    context: Context,
    prepared: { readonly marker: SuccessionMarker; readonly commits: Commit[] },
    plan: UpdatePlan,
    options: UpdateApplyOptions,
    stamp: number
  ): Promise<TaskView> {
    const { marker, commits } = prepared;
    const command: SuccessionCommand = {
      type: 'succeed',
      id: marker.taskId,
      taskId: context.taskId,
      expectedHead: plan.expectedHead,
      base: marker.base,
      commits
    };
    const sent = await options.send!(command, marker.operationId);
    if (sent.kind === 'accepted') return this.adoptSuccessor(database, context, sent.head, stamp);
    const entry = this.entryOf(context);
    await this.leaveMirror(database, entry);
    if (sent.kind === 'refused') await this.abandonUpdate(database, context);
    throw sent.error;
  }
  /**
   * 接替登记被接受之后：按原分支条目上的接替标记写接替分支的条目（{@link TeamTasks.successorOf}），删掉原分支的条目，停在接替分支上（切过去、
   * 在本会话解锁）。原平台分支留在库里不再引用（平台不改写历史）。
   *
   * @param head - 回执里接替分支的头
   * @param stamp - 这次动作开始时的锁定戳（{@link TeamTasks.stamp}），停到接替分支上时据它确认
   */
  private async adoptSuccessor(
    database: TeamDatabase,
    original: Context,
    head: string,
    stamp: number
  ): Promise<TaskView> {
    const entry = this.entryOf(original);
    const next = await this.successorOf(database, entry, head);
    this.ledger.write(next.context, () => next);
    this.ledger.remove(original);
    this.ledger.setPullOrigin(scopeOf(original), null);
    return this.enter(database, next, stamp);
  }
  /**
   * 接替分支的条目（{@link successorEntry}）。更新拆成了几个版本时只有第一批随接替登记发出，其余的还没推送：接替分支的头不是回执里的头时
   * 切过去数，记进条目——之后不一定停在接替分支上，没有别处会替它重算（ADMIN-US-234）。停到哪里由调用方决定。
   *
   * @param entry - 被接替分支的条目（带接替标记）
   * @param head - 回执里接替分支的头
   */
  private async successorOf(database: TeamDatabase, entry: TaskEntry, head: string): Promise<TaskEntry> {
    const { branchId } = entry.succession!;
    if ((await summaryOf(database, branchId))?.headCommitId === head)
      return successorEntry(entry, { head, unpushed: 0, now: Date.now() });
    if ((await database.currentBranch()) !== branchId) await database.switchBranch(branchId);
    const { commits, entries } = await readPendingParts(database.tree, head);
    return successorEntry(entry, { head, unpushed: pendingAfter(commits, head, entries), now: Date.now() });
  }
  /**
   * 撤回没有完成的更新（可重入）：回到原分支，删掉写入进行中或接替标记里的新平台分支（建好了的话），清掉两个标记与拉取进行中的标记。
   * 原分支在成功之前没有被写入，修改原样都在。条目已不在（接替已被接受、改指过）时什么都不做。
   */
  private async abandonUpdate(database: TeamDatabase, context: Context): Promise<void> {
    const entry = this.ledger.read(context);
    if (!entry) return;
    const branchId = entry.updating?.branchId ?? entry.succession?.branchId;
    if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    if (branchId && (await database.branchIds()).includes(branchId)) await database.removeBranch(branchId);
    this.ledger.write(context, current => ({ ...current!, updating: undefined, succession: undefined }));
    this.ledger.setPullOrigin(scopeOf(context), null);
  }
  /**
   * 跟到接替分支之前核对原分支在此设备上没有任何内容（{@link TeamTasks.followSuccessor}）：接替登记与写入都不在进行中，工作树干净、没有在恢复，
   * 分支头就是云端已确认的头，没有没传完的一批。停在原分支上核对。
   */
  private async assertSettled(database: TeamDatabase, entry: TaskEntry, message: string): Promise<void> {
    demand(!entry.succession && !entry.updating, 'pending', moveBusy);
    if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    const status = await database.tree.status();
    const clean =
      !status.entryCount && !status.restoring && (await headOf(database)) === entry.remoteHead && !entry.uploads.length;
    demand(clean, 'dirty', message);
  }
  /**
   * 此设备已有的接替分支条目（搬过去会取代它）：有就核对它上面没有未推送的修改（工作树干净、头就是云端已确认的头、没有没传完的一批），
   * 有修改时拒绝（`dirty`），不覆盖；核对完回到原分支。没有时什么都不做。
   */
  private async assertKnownSuccessor(database: TeamDatabase, entry: TaskEntry, successorId: string): Promise<void> {
    const known = this.ledger.read({ ...entry.context, taskId: successorId });
    if (!known) return;
    await database.switchBranch(known.branchId);
    const status = await database.tree.status();
    const clean =
      !status.entryCount && !status.restoring && (await headOf(database)) === known.remoteHead && !known.uploads.length;
    await database.switchBranch(entry.branchId);
    demand(clean, 'dirty', '更新后的分支在此设备上也有未推送的修改：先推送或放弃那边的修改，再把这里的修改搬过去');
  }
  /**
   * 在接替分支的起点另起一条本机平台分支、导入接替分支的版本（跟过去与搬过去共用，调用时停在原分支上、在独占段内）：先在原分支条目上记写入
   * 进行中的标记与拉取进行中的标记（被打断时下次进入撤回），切到主干镜像核对它已有接替分支的起点（没有时撤回、以 `behind` 拒绝，写明先拉取），
   * 算出接替分支落后本机主干的版本数，建分支、切过去导入。失败时撤回（删掉新分支、回到原分支、清掉两个标记）再抛出。结束时停在新分支上，两个
   * 标记都还在，由调用方写下接替分支的条目或撤回。
   *
   * @returns 云端头、新平台分支与据它组成接替分支条目的函数（参数是工作树里的未推送项数与原分支条目）
   */
  private async importSuccessor(
    database: TeamDatabase,
    entry: TaskEntry,
    successor: SuccessorTask,
    download: ExchangeDownload,
    behindMessage: string
  ): Promise<{ readonly head: string; readonly entry: (unpushed: number, original: TaskEntry) => TaskEntry }> {
    const scope = scopeOf(entry.context);
    const branchId = taskBranchId(successor.id);
    this.ledger.write(entry.context, current => ({ ...current!, updating: { branchId } }));
    this.ledger.setPullOrigin(scope, entry.branchId);
    try {
      await database.switchBranch(sharedBranchId);
      const mainHead = await headOf(database);
      const { commits } = await database.tree.exportCommits({ afterCommitId: entry.base });
      const reached = successor.base === entry.base || commits.some(commit => commit.commitId === successor.base);
      demand(reached, 'behind', behindMessage);
      const behind = firstParentChain(commits, mainHead, successor.base).length;
      await this.branchAt(database, branchId, successor.base);
      const head = await onNewBranch(database, branchId, entry.branchId, () =>
        pull(
          database,
          download,
          { taskId: successor.id },
          { after: successor.base, land: intoCurrent(database, 'branch') }
        )
      );
      return {
        head,
        entry: (unpushed, original) =>
          followedEntry(original, successor, { branchId, head, behind, unpushed, now: Date.now() })
      };
    } catch (error) {
      await this.abandonUpdate(database, entry.context);
      throw error;
    }
  }
  /**
   * 续做中断的更新分支（ADMIN-US-256，进入工作台时）：条目上还有写入进行中的标记（条目仍指原平台分支）时，删掉那条新分支、清掉标记，
   * 停在新分支或主干镜像上的回到原分支——修改都还在原分支上。接替标记所指的接替分支已有条目（接替已被接受、改指写完、原条目还没删）时
   * 删掉原条目、留在接替分支上。其余接替标记保留（接替登记可能已发出，由需要处理里的确认结果接手），只是停在接替标记的新分支或主干镜像
   * 上时回到原分支。
   */
  private async settleUpdates(database: TeamDatabase, scope: TeamScope): Promise<void> {
    for (const entry of this.entriesOf(scope)) {
      const succession = entry.succession;
      // 跟到或搬到接替分支时，接替分支的条目已写下、指向这条新分支，原条目还没删：已完成，删掉原条目（ADMIN-US-256 AC#4）
      const landed = this.entriesOf(scope).some(
        other => other.branchId === entry.updating?.branchId && contextKey(other.context) !== contextKey(entry.context)
      );
      if (landed) this.ledger.remove(entry.context);
      else if (entry.updating) await this.abandonUpdate(database, entry.context);
      else if (succession && this.ledger.read({ ...entry.context, taskId: succession.taskId }))
        this.ledger.remove(entry.context);
      else if (succession) await this.holdSuccession(database, entry, succession);
    }
  }
  /**
   * 需要处理里待确认的接替登记要动的被接替分支（ADMIN-US-256 AC#5，{@link TeamTasks.successionCommits}、{@link TeamTasks.adoptSuccession}、
   * {@link TeamTasks.dropSuccession}），以及逐项选择后搬到新分支的已合并分支（AC#7，{@link TeamTasks.prepareMergedMove}、
   * {@link TeamTasks.applyMergedMove}）：这条分支不一定在本会话打开过——重开页面、另一个标签页停在别的分支上时也要能确认结果、重试与放弃。
   * 本机记录里它未锁定、联网验证过（离线打开 {@link TeamTasks.openLocal} 的同一条件）时在本会话解锁它，不切过去；退出账号时锁定的、从没
   * 验证过的、纪元已变的照旧按已锁定拒绝（{@link TeamTasks.assert}），不是当前用户的一律拒绝。条目已不在（另一个标签页确认过）时不拒绝，
   * 调用方什么都不做。
   */
  private claim(context: Context): void {
    demand(context.userId === this.userId, 'locked', '工作台里的修改已锁定，请重新验证身份与权限');
    const entry = this.ledger.read(context);
    if (!entry) return;
    if (!entry.locked && entry.verifiedAt > 0) this.unlocked.add(contextKey(context));
    this.assert(context);
  }
  /**
   * 进入时留着的接替标记（{@link TeamTasks.settleUpdates}）：接替登记可能已发出，补写待确认记录（发出途中标签页被关掉时没写下），交给需要
   * 处理里的确认结果或放弃；停在接替标记的新分支上时回到原分支。停在主干镜像上的不动：接替标记写在新分支上、之后只回原分支，停在镜像上
   * 是别的动作被打断（拉取落地途中），交给之后的位置自检与拉取续做。
   */
  private async holdSuccession(database: TeamDatabase, entry: TaskEntry, succession: SuccessionMarker): Promise<void> {
    this.recordSuccession(entry, 'uncertain');
    if ((await database.currentBranch()) === succession.branchId) await database.switchBranch(entry.branchId);
  }
  /**
   * 带接替标记的条目有待确认记录（没有时补写，有就不动）：同控制器结果不确定时写下的那条——幂等键、新分支标识、被接替分支、预期头与新起点，
   * 版本范围从新起点到接替分支的头（重放为空时没有）。
   *
   * @param entry - 带接替标记的条目
   * @param code - 记下的错误码（技术详情）
   */
  private recordSuccession(entry: TaskEntry, code: string): void {
    const marker = entry.succession;
    demand(marker, 'internal', '没有进行中的更新分支');
    const scope = scopeOf(entry.context);
    if (this.ledger.pendingRequest(scope, marker.operationId)) return;
    const request = {
      type: 'succeed',
      operationId: marker.operationId,
      id: marker.taskId,
      taskId: entry.context.taskId,
      // 第一次发出时的预期头（不是条目此刻的云端头）：标记留着而记录没写下的期间这条分支又被推送过时，重试照样被服务端以 diverged
      // 拒绝，不会接替一条缺了那次推送的分支
      expectedHead: marker.expectedHead,
      base: marker.base,
      // 只用来定出版本范围（记录不存版本内容）
      commits: marker.head === marker.base ? [] : [{ commitId: marker.head }]
    };
    this.ledger.writePending(
      scope,
      pendingRecord(request, { id: entry.context.taskId, name: entry.name }, marker.createdAt, code)
    );
  }
  /**
   * 停在主干镜像上的那一步被打断（ADMIN-US-250 AC#4、AC#6；拉取落地不再切到镜像，US-332，留下的是更新分支读主干一侧、误写搬走之后的
   * 现场）：库停在主干镜像上、镜像上没有本机修改，而拉取进行中的标记还在时，先切回之前的那条分支再定位置；那条分支已不在时照常落到
   * 「主干」位置。没有被打断的时候原样返回。
   * @returns 定位置时当作当前的平台分支
   */
  private async resumeInterruptedPull(
    database: TeamDatabase,
    scope: TeamScope,
    current: string,
    mine: readonly TaskEntry[],
    existing: ReadonlySet<string>
  ): Promise<string> {
    const origin = this.ledger.pullOrigin(scope);
    if (origin === null) return current;
    this.ledger.setPullOrigin(scope, null);
    if (current !== sharedBranchId || !existing.has(origin) || !mine.some(item => item.branchId === origin))
      return current;
    await database.switchBranch(origin);
    return origin;
  }
  /**
   * 首次载入前激活的分支（ADMIN-US-239），切到主干镜像之前记进本机记录（主干镜像本身不记）。上一次载入在途中被打断（标签页被关、崩溃）时
   * 库停在主干镜像上、本机记录里还记着那次载入前的分支：它还在库里就是它，载入结束切回它；否则（没有记着、它已不在、库已不在主干镜像上）
   * 是库里当前激活的分支。
   * @param current - 库里当前激活的分支
   * @returns 载入结束时要切回的平台分支
   */
  private async loadOrigin(database: TeamDatabase, scope: TeamScope, current: string): Promise<string> {
    const saved = this.ledger.loadOrigin(scope);
    const interrupted = current === sharedBranchId && saved !== null && (await database.branchIds()).includes(saved);
    const origin = interrupted ? saved : current;
    if (origin !== sharedBranchId) this.ledger.setLoadOrigin(scope, origin);
    return origin;
  }
  /** 打开（或沿用）这个作用域的团队库；换作用域时先关旧库。只在排他段里调用。 */
  private async attach(scope: TeamScope, localFirst = false): Promise<TeamDatabase> {
    demand(scope.userId === this.userId, 'locked', '账号不匹配');
    if (this.current && sameScope(this.current.scope, scope)) return this.current;
    await this.closeCurrent();
    const epoch = this.generation;
    const database = await this.open(scope, { localFirst });
    if (epoch !== this.generation) {
      await database.close();
      throw new CollaborationError('cancelled', '上下文已切换');
    }
    this.current = database;
    // 库开着期间持有「库开着」的共享锁：移除副本要等所有页面都关库（ADMIN-US-234 AC#6）
    this.releaseOpen = this.lockFor(scope)?.holdOpen();
    return database;
  }
  /**
   * 关闭当前团队库、放开「库开着」锁：离开工作台、换工作台、锁定与退出账号都经这里，关之前同切换分支一样记下正停着的分支此刻的条数
   * （{@link TeamTasks.settleCount}）。库里的内容读不出来时照样关掉，本机记录留着先前记下的数。
   */
  private closeCurrent(): Promise<void> {
    return this.closeLibrary(database => this.settleCount(database).catch(() => undefined));
  }
  /**
   * {@link TeamTasks.closeCurrent} 的关库部分。先不再把它当作当前的库、再做收尾：收尾要读几次库，这期间别处拿到它只会去连一个马上要关的库
   * （团队页重读时重读授权就会报错）。
   * @param settle - 关之前在这个库上做的收尾；不给时直接关
   */
  private async closeLibrary(settle?: (database: TeamDatabase) => Promise<void>): Promise<void> {
    const database = this.current;
    this.current = undefined;
    if (database) await settle?.(database);
    await database?.close();
    this.releaseOpenLock();
  }
  /** 放开「库开着」锁（关库之后）。 */
  private releaseOpenLock(): void {
    this.releaseOpen?.();
    this.releaseOpen = undefined;
  }
  /**
   * 停在主干镜像上时，主干从哪个版本之后接着下载：镜像的头；镜像还停在本机启用提交能力时自己写下的根上（云端没有它）时为 null，
   * 从云端主干的根开始。云端主干的根同样没有父，两者靠本机记录分辨：它是记下的本机主干头，或首次载入到此恰好只载入了它一个。
   */
  private async mainAfter(database: TeamDatabase, scope: TeamScope): Promise<string | null> {
    const [head] = (await database.tree.listCommits({ limit: 1 })).entries;
    if (head.parentIds.length) return head.commitId;
    const loaded = this.ledger.mainHead(scope) === head.commitId || this.ledger.spaceLoadProgress(scope)?.loaded === 1;
    return loaded ? head.commitId : null;
  }
  /**
   * 新设备（或第一次）打开任务：镜像共享分支、从共同起点建分支、切过去并导入任务的已有提交。
   * @param current 导入之后核对上下文没有切换（退出、换账号），切换了就抛出 `cancelled`，新分支随之删掉。
   */
  private async createTaskBranch(
    database: TeamDatabase,
    context: Context,
    task: RemoteTask,
    download: ExchangeDownload,
    current: () => void
  ): Promise<TaskEntry> {
    await database.switchBranch(sharedBranchId);
    await pull(
      database,
      download,
      { branch: 'shared' },
      { after: await this.mainAfter(database, scopeOf(context)), land: intoCurrent(database, 'mirror') }
    );
    const branchId = taskBranchId(task.id);
    await this.branchAt(database, branchId, task.base);
    const remoteHead = await onNewBranch(database, branchId, sharedBranchId, async () => {
      const head = await pull(
        database,
        download,
        { taskId: task.id },
        { after: task.base, land: intoCurrent(database, 'branch') }
      );
      current();
      return head;
    });
    return {
      context,
      name: task.name,
      nameSource: 'user',
      base: task.base,
      branchId,
      remoteHead,
      registered: true,
      createdAt: Date.now(),
      unpushed: 0,
      behind: 0,
      uploads: [],
      locked: false,
      verifiedAt: 0
    };
  }
  /** {@link TeamTasks.commit} 在独占段里的那一段。 */
  private async commitSaved(
    database: TeamDatabase,
    context: Context,
    message: string,
    schema: SchemaManifest | undefined
  ): Promise<string | undefined> {
    const operationId = crypto.randomUUID();
    for (let attempt = 0; attempt < 3; attempt++) {
      const status = await this.branchStatus(database, context);
      if (status.entryCount === 0) return undefined;
      await demandAccepted(database, await unconfirmedRows(database, this.entryOf(context)), message, schema);
      const { entries } = await database.tree.diff();
      const limits = currentPushLimits();
      const tooLarge = oversizeReason(entries, limits, message);
      if (tooLarge) throw new CollaborationError('limit', tooLarge);
      const limit = splitLimit(entries, limits, message);
      const result = await database.tree.commit(message, {
        ...credentials(status),
        authorId: context.userId,
        operationId,
        ...(limit && { limit })
      });
      if (result.ok) return result.commitId;
    }
    throw new CollaborationError('stale', '其他页面已改动这条分支，请保留输入后重新打开');
  }
  /**
   * 在云端已确认的头处另起本机分支、切过去，`land` 在新分支上交回新的云端头（导入云端版本、原样不动，或把修改写回工作树）；本机记录改指
   * 新分支、↑N 记新分支工作树里的条数，并清掉待确认的上传与另存标记，原分支随即清理（{@link removePlatformBranch}）。在独占段里执行（切换与新建分支那一类，ADMIN-US-250），结束时清撤销栈。
   * @param ready - 停到原分支之后先问做不做；不给时总是做，答否时什么都不改
   * @param queue - 另一个标签页占着时排队等它，不按 `running` 拒绝
   */
  private restart(
    context: Context,
    land: Landing,
    ready?: (database: TeamDatabase, entry: TaskEntry) => Promise<boolean>,
    queue = false
  ): Promise<TaskView> {
    this.assert(context);
    const work = async (): Promise<TaskView> => {
      const database = this.databaseOf(context);
      const entry = this.entryOf(context);
      const previous = entry.branchId;
      if ((await database.currentBranch()) !== previous) await database.switchBranch(previous);
      if (ready && !(await ready(database, entry))) return this.read(database, context);
      const branchId = taskBranchId(context.taskId);
      await this.branchAt(database, branchId, entry.remoteHead);
      const remoteHead = await onNewBranch(database, branchId, previous, () => land(database, entry.remoteHead));
      const { entryCount } = await database.tree.status();
      this.ledger.write(context, current => ({
        ...current!,
        branchId,
        remoteHead,
        ...(entryCount ? { unpushed: entryCount, unpushedSaved: undefined } : nothingUnpushed),
        uploads: [],
        forkArchive: undefined
      }));
      // 新分支建在原分支的历史上，平台不删还有子分支的分支。删不得的留着它：不再被本机记录引用，汇总、移除与自检都只认记录引用的
      // 分支（ADMIN-US-234、236）
      await removePlatformBranch(database, entry).catch(() => undefined);
      return this.read(database, context);
    };
    return this.guarded(scopeOf(context), 'switch', work, queue);
  }
  /**
   * 在当前分支（给了 `sourceBranchId` 时是那条分支，拉取落地后从非激活的主干镜像建，US-332）历史里的 `commitId` 处建分支；平台拒绝
   * （不可达、没有分叉点、历史被改写）时报错并带上成因。
   */
  private async branchAt(
    database: TeamDatabase,
    branchId: string,
    commitId: string,
    options?: WorkingTreeBranchFromCommitOptions
  ): Promise<void> {
    const created = await database.tree.createBranchFromCommit(branchId, commitId, options);
    if (!created.ok)
      throw new CollaborationError('internal', '无法在本机建立分支', { reason: created.reason, commitId });
  }
  /** 待确认上传的那一批提交：`expectedHead` 之后到 `head` 为止（任务分支是线性的，由提交图唯一确定）。 */
  private async between(database: TeamDatabase, upload: PendingUpload): Promise<Commit[]> {
    const { commits } = await database.tree.exportCommits({ afterCommitId: upload.expectedHead });
    const end = commits.findIndex(commit => commit.commitId === upload.head);
    demand(end >= 0, 'stale', '推送队列已变化');
    return parseCommits(commits.slice(0, end + 1).map(serializeCommitExchangeRecord));
  }
  /** 当前分支的工作树摘要；当前分支不是任务的分支（另一个标签页切走了）时拒绝，免得改到别的任务。 */
  private async branchStatus(database: TeamDatabase, context: Context): Promise<TreeStatus> {
    const status = await database.tree.status();
    demand(status.branchId === this.entryOf(context).branchId, 'stale', '其他页面已改动这条分支，请保留输入后重新打开');
    return status;
  }
  /** 读出任务状态：工作树摘要、共同起点之后的本机提交与账本里的同步元数据。 */
  /** 关掉当前空间的锁与通道（退出、释放）。 */
  private closeSpace(): void {
    this.space?.unsubscribe();
    this.space?.lock.close();
    this.space = undefined;
  }
  /** 当前空间的锁（换空间时关掉旧的、换一把并转发它的消息）。 */
  private lockFor(scope: TeamScope): SpaceLock | undefined {
    const key = JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    if (this.space?.key === key) return this.space.lock;
    this.closeSpace();
    const lock = this.coordinate(scope);
    if (!lock) return undefined;
    const unsubscribe = lock.subscribe(message => this.emit({ type: 'remote', message }));
    this.space = { key, lock, unsubscribe };
    return lock;
  }
  /**
   * 改变位置的动作在独占段里执行（ADMIN-US-250）：跨标签页的锁套在本页的串行队列外面；本页进出独占段时通知订阅方起、撤遮罩。
   * 另一个标签页正在独占段或推送段里时按 `running` 拒绝，不排队；`queue` 为 true（进入空间，另存已被接受之后的落地）时排队等它结束。
   */
  private guarded<T>(
    scope: TeamScope,
    operation: SpaceOperation,
    work: () => Promise<T>,
    queue = false,
    onWait?: () => void
  ): Promise<T> {
    // 撤销边界（ADMIN-US-250 步骤三）：独占段之后清本连接的撤销会话，拉取到的版本与切换前的修改都不能从本页撤销
    const bounded = async () => {
      try {
        return await this.exclusive(async () => {
          if (operation === 'switch' && this.current) await this.settleCount(this.current);
          return work();
        });
      } finally {
        this.current?.resetSessionState();
      }
    };
    return this.sectioned(scope, operation, bounded, { queue, onWait });
  }
  /**
   * 切换分支、关库之前把正停着的分支此刻的未推送条数记进它的本机记录（ADMIN-US-234）。
   *
   * @remarks
   * 平时由内核在保存之后重算再记，要等一帧加一次读库；这期间切走，重算的结果已不属于打开着的分支，会被丢掉，这次保存就漏记了：退出确认
   * 不列这条分支。所以不用界面手上的数，直接读库。
   *
   * 切换时在独占段里：遮罩已经起了，两个标签页都不能再保存。关库时只排在本页的队列里，不占跨标签页的锁：另一个标签页这时照样能保存（由它自己
   * 重算后记下）、能切走——切走了，几次读库读到的就不是同一条分支，不记。
   *
   * 停在主干镜像上、或本机记录里没有这条分支时没有可记的。版本图损坏时没传上去的版本读不出来，照样要让用户离开去修复
   * （ADMIN-US-236）：先前记下的与工作树里的取多的那个，修改还在的分支不会记成 0。
   */
  private async settleCount(database: TeamDatabase): Promise<void> {
    const position = await database.currentBranch();
    const entry = this.entriesOf(database.scope).find(item => item.branchId === position);
    if (!entry) return;
    const { branchId, commits, entries } = await readCountedParts(database.tree, entry.remoteHead);
    if (branchId !== position) return;
    const { context, remoteHead, uploads } = entry;
    this.record({
      context,
      unpushed: commits ? pendingAfter(commits, remoteHead, entries) : Math.max(entry.unpushed, entries.length),
      saved:
        commits ?
          pendingAfter(commits, uploads[0]?.head ?? remoteHead, entries)
        : Math.max(entry.unpushedSaved ?? 0, entries.length)
    });
  }
  /**
   * 不停在上面的一条分支，库里还有没有没推送的修改（自动清理之前核对，ADMIN-US-253 AC#17）：没提交的，或已存成版本、还没上传的；工作树干净、头
   * 就是云端已确认的（或已另存出去的）那个时没有。有就把条数记进它的本机记录。
   *
   * @remarks
   * 只看分支汇总，不切过去数：每切换一次，开着的表单（包括别的标签页的）就都存不进去了，而这次清理不是用户点的；版本图损坏的分支也切不过去。已存成
   * 版本的有几条汇总里没有，所以记的是下限，至少 1 条；用户停到这条分支上时内核会重新数准。
   */
  private async settleAway(database: TeamDatabase, entry: TaskEntry): Promise<boolean> {
    const { context, branchId, remoteHead, forkArchive } = entry;
    const branch = await summaryOf(database, branchId);
    if (!branch || (!branch.entryCount && branch.headCommitId === (forkArchive?.head ?? remoteHead))) return false;
    this.record({ context, unpushed: Math.max(entry.unpushed, branch.entryCount, 1) });
    return true;
  }
  /**
   * 只读的独占段（ADMIN-US-256 更新分支的第一段）：同 {@link TeamTasks.guarded} 占锁、起遮罩，但不清撤销会话——它不写分支、不写本机
   * 记录（切到主干镜像再切回，平台的撤销会话按分支保存），在冲突处理或确认框里取消时撤销照常回到之前的编辑。结束时的 `end` 带
   * `advanced: false`：其他标签页位置没变时同样不清撤销栈（ADMIN-US-250 的跟随方，{@link SpaceLock.exclusive}）。
   */
  private inspected<T>(scope: TeamScope, operation: SpaceOperation, work: () => Promise<T>): Promise<T> {
    return this.sectioned(scope, operation, () => this.exclusive(work), { advanced: false });
  }
  /**
   * 跨标签页的锁套在 `section` 外面，本页进出时通知订阅方起、撤遮罩（{@link TeamTasks.guarded} 与 {@link TeamTasks.inspected} 共用）。
   * 起遮罩在拿到锁的那一刻（锁的 `entered`），不等 `begin` 的回执（ADMIN-US-250 AC#3）：没有在场的标签页时回执要等满上限，其间本页的
   * 控件不能还点得到——点了就撞上本页自己占着的锁、或在段已开始后接受了输入。撤遮罩同理在放锁之后（`end` 的回执同样可能等满上限，
   * 其间撤了遮罩，下一个动作就撞上本页自己还占着的锁、被按「另一个标签页正在…」拒绝），成功、失败与取消都撤。拿不到锁时不起遮罩，
   * 也不发 `idle`：控制器收到 `idle` 会清掉任何遮罩，包括另一个标签页正在做的那一层。
   */
  private sectioned<T>(
    scope: TeamScope,
    operation: SpaceOperation,
    section: () => Promise<T>,
    { queue = false, onWait, advanced = true }: SectionOptions = {}
  ): Promise<T> {
    // 发起之后、轮到之前退出或让出了工作台（纪元变了）：不再执行，免得排队中的进入在让出之后重新开库、占住「库开着」锁
    const epoch = this.generation;
    const fresh = () => {
      demand(epoch === this.generation, 'cancelled', '上下文已切换');
      return section();
    };
    this.outstanding++;
    return this.held(scope, operation, fresh, { queue, onWait, advanced }).finally(() => this.outstanding--);
  }
  /** {@link TeamTasks.sectioned} 的锁与遮罩部分。 */
  private held<T>(
    scope: TeamScope,
    operation: SpaceOperation,
    section: () => Promise<T>,
    { queue = false, onWait, advanced = true }: SectionOptions
  ): Promise<T> {
    const lock = this.lockFor(scope);
    if (!lock) return section();
    const position = async () => (this.current ? this.current.currentBranch() : null);
    let raised = false;
    const entered = () => {
      raised = true;
      this.emit({ type: 'busy', operation });
    };
    const held =
      queue ?
        lock.queued(operation, section, position, onWait, entered)
      : lock.exclusive(operation, section, position, entered, advanced);
    return held.finally(() => {
      if (raised) this.emit({ type: 'idle' });
    });
  }
  private emit(event: SpaceEvent): void {
    for (const listener of [...this.spaceListeners]) listener(event);
  }
  /** 我在这个空间的本机分支记录。 */
  /** 改名的校验与写入（{@link TeamTasks.rename} 与 {@link TeamTasks.renameLocal} 共用）。 */
  private renameEntry(context: Context, name: string, others: readonly string[]): void {
    const entry = this.entryOf(context);
    const label = name.trim();
    demand(label && label.length <= 10_000, 'invalid', '名称不能为空');
    demand(!entry.registered, 'forbidden', '已推送的分支不能在这里改名');
    demand(!entry.uploads.some(upload => upload.register), 'pending', '上次推送的结果尚未确认');
    const mine = this.entriesOf(scopeOf(context)).filter(
      item => contextKey(item.context) !== contextKey(context) && !item.deleted
    );
    demand(!mine.some(item => item.name === label) && !others.includes(label), 'conflict', '与我已有的分支重名');
    this.ledger.write(context, current => ({ ...current!, name: label, nameSource: 'user' }));
  }
  private entriesOf(scope: TeamScope): TaskEntry[] {
    return this.ledger.list(scope.userId).filter(entry => sameScope(scopeOf(entry.context), scope));
  }
  /**
   * 找回记录缺失的分支（ADMIN-US-249 AC#9）：激活的平台分支不是主干镜像、工作树有修改时补一条记录留在上面；云端标识取自分支标识
   * （`task/<云端标识>/<后缀>`）。云端我名下有这个标识时记为已登记，名称与起点取云端
   * （{@link adoptedEntry}）；否则是「找回的修改」（系统起名、未登记），起点取它的头。没有修改的不找回。
   * @param remote - 云端登记的、我的分支（空间页投影）
   */
  private async recover(
    database: TeamDatabase,
    scope: TeamScope,
    branchId: string,
    remote: readonly RemoteTask[]
  ): Promise<TaskEntry | undefined> {
    if (branchId === sharedBranchId) return undefined;
    const status = await database.tree.status();
    if (!status.entryCount) return undefined;
    const cloudId = /^task\/([^/]+)\//.exec(branchId)?.[1];
    const context = { ...scope, taskId: cloudId ?? crypto.randomUUID() };
    const task = remote.find(item => item.id === cloudId);
    const entry =
      task ?
        await adoptedEntry(database, context, branchId, task)
      : localEntry(context, branchId, await headOf(database), tx('找回的修改'), 'system');
    return this.ledger.write(context, () => entry);
  }
  /**
   * 在本机主干头建一条本机分支并切过去：先写记录再建分支、切换（中途被打断时下次进入发现记录指向的分支不存在就删掉记录）。
   * `createBranchFromCommit()` 只接受当前分支历史里的版本，所以先切到主干镜像。
   */
  private async createWorkingBranch(
    database: TeamDatabase,
    scope: TeamScope,
    name: string,
    source: NameSource
  ): Promise<TaskEntry> {
    await database.switchBranch(sharedBranchId);
    const head = await headOf(database);
    this.ledger.setMainHead(scope, head);
    const context = { ...scope, taskId: crypto.randomUUID() };
    const branchId = taskBranchId(context.taskId);
    const entry = this.ledger.write(context, () => localEntry(context, branchId, head, name, source));
    await this.branchAt(database, branchId, head);
    await database.switchBranch(branchId);
    return entry;
  }
  /** 删掉一条被换下来的未命名工作分支：平台分支与本机记录一起删（它没有修改，也没有版本）。 */
  private async dropWorkingBranch(database: TeamDatabase, entry: TaskEntry): Promise<void> {
    await database.removeBranch(entry.branchId);
    this.ledger.remove(entry.context);
  }
  /**
   * 带走之前的判定（ADMIN-US-273）：切到本机主干镜像，读本机主干头与那一侧的取值做三方判定。带不走、或读取失败时切回原分支再抛出，
   * 零变化；能带走时停在本机主干镜像上（新分支要从它的头建），交回本机主干头与要写入的修改。
   */
  private async judgeOnMain(
    database: TeamDatabase,
    entry: TaskEntry,
    input: {
      readonly schema: SchemaManifest;
      readonly entries: readonly CarryEntry[];
      readonly current: Records;
      readonly added: ReadonlySet<string>;
    }
  ): Promise<{ readonly head: string; readonly changes: readonly RecordChange[] }> {
    await database.switchBranch(sharedBranchId);
    try {
      const head = await headOf(database);
      const main = await readMain(database, input.schema, input.entries, input.current);
      const judged = judgeCarry({ ...input, main });
      if (judged.problems.length) throw carryRefusal(judged.problems);
      this.ledger.setMainHead(scopeOf(entry.context), head);
      return { head, changes: judged.changes };
    } catch (error) {
      await database.switchBranch(entry.branchId);
      throw error;
    }
  }
  /**
   * 带走（ADMIN-US-273）：先在原分支的记录上记进行中标记、写新分支的记录，再在本机主干头建新分支、切过去按变更写入，核对新分支上的
   * 条目数，最后切回原分支放弃这些修改并清掉标记。放弃完成之前任一步失败都删掉新分支与它的记录、回到原分支（零变化）再抛出。
   * 调用时停在本机主干镜像上，结束时停在原分支上。
   * @param plan.origin - 从别的位置发起时发起时所在的平台分支（逐项选择后搬到新分支），记进进行中标记，中断后续做回到那里
   * @returns 新分支的记录
   */
  private async replay(
    database: TeamDatabase,
    entry: TaskEntry,
    label: string,
    plan: {
      readonly head: string;
      readonly changes: readonly RecordChange[];
      readonly order: readonly string[];
      readonly origin?: string;
    }
  ): Promise<TaskEntry> {
    const carried = { ...scopeOf(entry.context), taskId: crypto.randomUUID() };
    const marker: CarryMarker = {
      taskId: carried.taskId,
      branchId: taskBranchId(carried.taskId),
      count: plan.changes.length,
      ...(plan.origin && { origin: plan.origin })
    };
    this.ledger.write(entry.context, current => ({ ...current!, carrying: marker }));
    const created = this.ledger.write(carried, () => localEntry(carried, marker.branchId, plan.head, label, 'user'));
    try {
      await this.branchAt(database, marker.branchId, plan.head);
      await database.switchBranch(marker.branchId);
      await database.writeChanges(plan.changes, plan.order);
      demand((await database.tree.status()).entryCount === marker.count, 'internal', '没能把修改完整写到新分支');
      await reachTestPoint('carry-written');
      await database.switchBranch(entry.branchId);
      const discarded = await database.tree.discard(credentials(await database.tree.status()));
      demand(discarded.ok, 'stale', '其他页面已改动这条分支，请保留输入后重新打开');
    } catch (error) {
      await this.abandonCarry(database, entry, marker);
      throw error;
    }
    this.ledger.write(entry.context, current => ({ ...current!, carrying: undefined, ...nothingUnpushed }));
    return created;
  }
  /** 带走没有完成：回到原分支，删掉新分支（建好了的话）与它的记录，清掉原分支上的进行中标记；原分支的修改原样都在。 */
  private async abandonCarry(database: TeamDatabase, entry: TaskEntry, marker: CarryMarker): Promise<void> {
    if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    if ((await database.branchIds()).includes(marker.branchId)) await database.removeBranch(marker.branchId);
    this.ledger.remove({ ...scopeOf(entry.context), taskId: marker.taskId });
    this.ledger.write(entry.context, current => ({ ...current!, carrying: undefined }));
  }
  /**
   * 续做中断的带走（ADMIN-US-273 AC#6）：原分支的记录上留着进行中标记时，新分支上的条目数等于标记记下的条数就补做放弃并停到新分支上，
   * 否则删掉新分支与它的记录、回到原分支（{@link TeamTasks.abandonCarry}）。两种都清掉标记：修改要么在新分支上、要么还在原分支上，
   * 不会两边都没有，也不会两边都有。补做放弃的是一条搬不动的已合并分支时，带走只能来自逐项选择后搬到新分支（ADMIN-US-256 AC#7）：记为
   * 已搬走（{@link settledMove}），搬不动的条目换成写明搬到哪条分支的那条；标记记着发起时的位置（从别的位置发起）时两种都回到那里。
   * 补做完的新分支的 ↑N 记进它的本机记录（不停在它上面时内核不替它重算）。
   */
  private async settleCarries(database: TeamDatabase, scope: TeamScope): Promise<void> {
    for (const entry of this.entriesOf(scope)) {
      const marker = entry.carrying;
      if (!marker) continue;
      // 新分支上的条目数从分支汇总里读（US-330），不切过去读；新分支已不在库里时读不到，按没写完撤回
      const written = (await entryCountOf(database, marker.branchId)) === marker.count;
      if (!written) {
        await this.abandonCarry(database, entry, marker);
        await this.returnToOrigin(database, marker, entry.branchId);
        continue;
      }
      await database.switchBranch(entry.branchId);
      const discarded = await database.tree.discard(credentials(await database.tree.status()));
      demand(discarded.ok, 'stale', '其他页面已改动这条分支，请保留输入后重新打开');
      const created = this.ledger.read({ ...scope, taskId: marker.taskId });
      this.ledger.write(entry.context, current => ({
        ...current!,
        carrying: undefined,
        ...nothingUnpushed,
        ...(current!.mergedMove?.state === 'blocked' && created && { mergedMove: settledMove(created, marker) })
      }));
      this.record({ context: { ...scope, taskId: marker.taskId }, unpushed: marker.count });
      await this.returnToOrigin(database, marker, marker.branchId);
    }
  }
  /**
   * 续做中断的带走之后停到哪里（{@link TeamTasks.settleCarries}）：标记记着发起时的位置、那条平台分支还在时回到那里，否则停到 `fallback`
   * （补做完的停新分支、撤回的停原分支，同 ADMIN-US-273）。
   */
  private async returnToOrigin(database: TeamDatabase, marker: CarryMarker, fallback: string): Promise<void> {
    const origin = marker.origin && (await database.branchIds()).includes(marker.origin) ? marker.origin : fallback;
    if ((await database.currentBranch()) !== origin) await database.switchBranch(origin);
  }
  /**
   * 停到一条分支上：切过去（需要时）、在本会话解锁；带着锁定戳时经 {@link TaskLedger.confirm} 解除锁定并记下验证时间——那之后另一个
   * 标签页锁过（退出工作台、被告知已被移出、退出账号）就仍锁着，不撤回那次锁定（契约 C01 修订第 ⑥ 项）。交回它的状态。
   * 期间退出了（会话纪元变了）就不再解锁，按已取消处理：退出锁定的记录不能被迟到的进入改回去。
   *
   * @param stamp - 联网确认用的读取发出之前（或本页这次动作开始时，{@link TeamTasks.stamp}）的锁定戳；离线打开、还没联网确认时为
   *   null，本机记录不动
   */
  private async enter(database: TeamDatabase, entry: TaskEntry, stamp: number | null): Promise<TaskView> {
    const epoch = this.generation;
    if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    demand(epoch === this.generation && entry.context.userId === this.userId, 'cancelled', '上下文已切换');
    if (stamp !== null) this.ledger.confirm(this.entryOf(entry.context), stamp);
    this.unlocked.add(contextKey(entry.context));
    return this.read(database, entry.context);
  }
  /**
   * 本页一次动作开始时（排进串行队列之前）此设备上这个账号的锁定戳（{@link TaskLedger.lockStamp}）：动作停到分支上时据它确认
   * （{@link TeamTasks.enter}），动作途中另一个标签页锁上了副本时不撤回那次锁定（契约 C01 修订第 ⑥ 项）。
   */
  private stamp(userId: string): number {
    return this.ledger.lockStamp(userId);
  }
  private async read(database: TeamDatabase, context: Context): Promise<TaskView> {
    const entry = this.entryOf(context);
    const status = await this.branchStatus(database, context);
    const { entries } = await database.tree.listCommits();
    const own = ownCommits(entries, entry.base);
    const synced = own.findIndex(commit => commit.commitId === entry.remoteHead);
    const unpushed = synced < 0 ? own.length : synced;
    return {
      context: entry.context,
      name: entry.name,
      nameSource: entry.nameSource,
      registered: entry.registered,
      behind: entry.behind,
      base: entry.base,
      branchId: entry.branchId,
      remoteHead: entry.remoteHead,
      localHead: own[0]?.commitId ?? entry.base,
      saved: status.entryCount,
      restoring: status.restoring,
      commits: own.map((commit, index) => ({
        id: commit.commitId,
        parentId: commit.parentIds[0],
        authorId: commit.authorId,
        message: commit.message,
        synced: index >= unpushed
      })),
      unpushed,
      uploads: entry.uploads,
      ...(entry.forkArchive && { forkArchive: entry.forkArchive })
    };
  }
  private entryOf(context: Context): TaskEntry {
    const entry = this.ledger.read(context);
    demand(entry, 'missing', '分支不存在');
    return entry;
  }
  /**
   * 逐项选择后搬到新分支的那条已合并分支（ADMIN-US-256 AC#7，两段都先核对）：仍是搬不动的状态（已搬走或放弃时 `stale`）；没有存成了却没确认
   * 上传的版本（`pending`，同 ADMIN-US-235 的搬到新分支：先在需要处理里确认结果或重试）；上一次带走没有进行中（`pending`）。
   */
  private movableMerged(context: Context): TaskEntry {
    const entry = this.entryOf(context);
    demand(entry.mergedMove?.state === 'blocked', 'stale', mergedMoveSettled);
    demand(!entry.uploads.length, 'pending', '上次推送的结果尚未确认，先重试或确认上次推送');
    demand(!entry.carrying, 'pending', mergedMoveBusy);
    return entry;
  }
  /**
   * 逐项选择后搬到新分支第二段写入之前的核对（{@link TeamTasks.applyMergedMove}）：切到这条分支核对本机头与工作树修订号、按所选合并，再切到
   * 主干镜像核对本机主干头，交回要在新分支上写入的修改。结束时停在主干镜像上（新分支从它的头建）；失败时位置由调用方恢复。
   */
  private async checkMergedMove(
    database: TeamDatabase,
    entry: TaskEntry,
    plan: MergedMovePlan,
    options: MergedMoveOptions
  ): Promise<readonly RecordChange[]> {
    if ((await database.currentBranch()) !== entry.branchId) await database.switchBranch(entry.branchId);
    const status = await this.branchStatus(database, entry.context);
    const unchanged =
      (await headOf(database)) === plan.signature.branchHead &&
      status.workingTreeRevision === plan.signature.workingTree;
    demand(unchanged, 'changed', '分支在确认之前有了新的修改，已重新计算');
    const merge = mergeUpdate(options.schema, plan.records, plan.current, options.resolutions);
    demand(!merge.conflicts.length, 'invalid', '还有冲突未处理');
    demand(merge.changes.length, 'nothing', mergedMoveEmpty);
    await database.switchBranch(sharedBranchId);
    demand((await headOf(database)) === plan.signature.mainHead, 'changed', '主干在确认之前有了新的版本，已重新计算');
    return merge.changes;
  }
  /**
   * 更新分支的两段都先核对（ADMIN-US-256）：接替登记的结果待确认时不更新；有一批版本存成了、还没确认上传时不更新——有待确认记录的
   * 先在需要处理里确认结果或重试，没有的（读回执失败、被明确拒绝之后）再推送一次就接着传这一批。各自写明下一步（`pending`）。
   */
  private assertUpdatable(entry: TaskEntry): void {
    demand(!entry.succession, 'pending', '更新分支的结果还没确认：先在「我的修改」页的需要处理里确认结果或放弃');
    const [upload] = entry.uploads;
    if (!upload) return;
    const recorded = this.ledger.pendingRequest(scopeOf(entry.context), upload.operationId);
    throw new CollaborationError(
      'pending',
      recorded ? '上次推送的结果尚未确认，先在需要处理里确认结果或重试' : (
        '这条分支有一批版本还没推送完：先推送，再更新分支'
      )
    );
  }
  /** 当前团队库，且它正是任务所在的作用域。 */
  private databaseOf(context: Context): TeamDatabase {
    const database = this.current;
    demand(
      database && sameScope(database.scope, scopeOf(context)),
      'locked',
      '工作台里的修改已锁定，请重新验证身份与权限'
    );
    return database;
  }
  /** 串行执行：前一个动作结束（成功或失败）之后才开始下一个。 */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const tracked = async () => {
      this.running++;
      try {
        return await work();
      } finally {
        this.running--;
      }
    };
    const next = this.queue.then(tracked, tracked);
    this.queue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }
}

/** 平台拒绝删除有子分支的分支时的说法（`packages/rx-plugin-history/src/remove-branch.ts`）。 */
const childBranchesRefusal = /because it has child branches/;

/**
 * 删掉本机记录的平台分支（ADMIN-US-253）；另存出的新分支还要用它时留着不删，其余拒绝原样抛出。还要用它有两种：
 * - 新分支是它的子分支：平台拒绝删除。
 * - 新分支是从云端打开的（另存的回执丢失时可以这样打开），不是它的子分支，平台不拒绝，但两边共用的那几个版本的分叉点落在它上面，删掉之后
 *   新分支再也放弃不了修改、另存不了。它的头不是本机记下的云端头，就可能有这样的版本，不删。不看另存标记、待确认的请求与登记与否：用户点过
 *   「放弃确认」之后前两样都不在了，首次推送的回执丢失时此设备也不知道它推送过。
 *
 * 云端已确认属于这条分支的版本，新分支也可能共用，这里认不出来（ADMIN-US-253 已知限制）。
 *
 * @param entry - 这条平台分支的本机记录（改指之前的）
 */
async function removePlatformBranch(
  database: TeamDatabase,
  entry: Pick<TaskEntry, 'branchId' | 'remoteHead'>
): Promise<void> {
  const { branchId, remoteHead } = entry;
  if ((await summaryOf(database, branchId))?.headCommitId !== remoteHead) return;
  try {
    await database.removeBranch(branchId);
  } catch (error) {
    if (!(error instanceof Error && childBranchesRefusal.test(error.message))) throw error;
  }
}

/** 逐项选择后搬到新分支时，这条已合并分支上的修改已经搬走或放弃（ADMIN-US-256 AC#7）：另一个标签页刚处理过。 */
const mergedMoveSettled = '这条分支上的修改已经搬走或放弃，不用再搬';
/** 逐项选择后搬到新分支时，上一次搬到新分支还没做完（ADMIN-US-256 AC#7）：重新进入工作台时续做。 */
const mergedMoveBusy = '上一次搬到新分支还没做完：重新打开工作台会接着做完，之后再试';
/** 按所选已没有要搬到新分支的修改（ADMIN-US-256 AC#7）：都选了主干的取值，其余主干上也已是同样的取值。 */
const mergedMoveEmpty = '按所选没有要搬到新分支的修改：主干上已是这些取值，可以在需要处理里放弃这些修改';
/** 跟到或搬到接替分支时，原分支上的接替登记或写入还在进行中（ADMIN-US-256 AC#4）。 */
const moveBusy = '这条分支上还有没结束的更新分支：先在「我的修改」页的需要处理里处理那一条';
/** 本机主干还没有接替分支的起点：跟过去之前先拉取（ADMIN-US-256 AC#4）。 */
const followBehind = '先拉取主干的新版本，再跟到更新后的分支';
/** 本机主干还没有接替分支的起点：搬过去之前先拉取（ADMIN-US-256 AC#4）。 */
const moveBehind = '先拉取主干的新版本，再把修改搬到更新后的分支';
/**
 * 此设备上还没推送的改动（ADMIN-US-256 AC#4 搬到更新后的分支）：云端已确认头之后的本机版本的单元，再是工作树条目，旧到新；停在这条分支上读。
 */
async function unpushedUnits(database: TeamDatabase, entry: TaskEntry): Promise<UpdateUnit[]> {
  const { commits, entries } = await readPendingParts(database.tree, entry.remoteHead);
  return [...commits.flatMap(commit => commit.units), ...entries];
}

/**
 * 中断后补做完的逐项选择后搬到新分支（ADMIN-US-256 AC#7，{@link TeamTasks.settleCarries}）的去向：记为已搬走、不关闭——用户没看到搬完的
 * 结果，需要处理里的条目换成 ADMIN-US-235 写明搬到哪条分支的那条（查看与关闭），它承接的通知等关闭时照常标为已读（同一事件只进一个入口）。
 * 名称取新分支的本机记录，项数取进行中标记记下的条数。
 */
const settledMove = (created: TaskEntry, marker: CarryMarker): Extract<MergedMove, { state: 'moved' }> => ({
  state: 'moved',
  taskId: marker.taskId,
  name: created.name,
  count: marker.count
});
/** 任务所在的作用域。 */
const scopeOf = (context: Context): TeamScope => ({
  userId: context.userId,
  teamId: context.teamId,
  appId: context.appId
});
const sameScope = (a: TeamScope, b: TeamScope) => a.userId === b.userId && a.teamId === b.teamId && a.appId === b.appId;
/** 任务的本机分支 ID：任务 ID 加一段随机后缀。另存之后原任务跟随远端要另起分支，后缀让新旧分支互不冲突。 */
/** 主干上 `before` 之后到 `head` 的版本数：沿第一父链数（合并带进来的分支上的提交不算主干版本）。 */
/** 一条本机新建、未登记的分支记录：起点与远端头都是建分支时的本机主干头。 */
const localEntry = (context: Context, branchId: string, head: string, name: string, source: NameSource): TaskEntry => ({
  context,
  name,
  nameSource: source,
  base: head,
  branchId,
  remoteHead: head,
  registered: false,
  createdAt: Date.now(),
  unpushed: 0,
  behind: 0,
  uploads: [],
  locked: false,
  verifiedAt: Date.now()
});
/**
 * 找回的分支在云端已登记（ADMIN-US-249）：名称与起点取云端，记为已登记、用户起名。云端头在本机
 * 这条分支的历史上时它就是云端已确认的头，之后的本机版本算未推送（已被接受但未收到回执的版本按云端头确认）；
 * 不在时（例如另一台设备推送后）只认起点，由推送前的分叉判断接手。
 */
async function adoptedEntry(
  database: TeamDatabase,
  context: Context,
  branchId: string,
  task: RemoteTask
): Promise<TaskEntry> {
  const { entries } = await database.tree.listCommits();
  const confirmed = entries.some(entry => entry.commitId === task.head) ? task.head : task.base;
  return { ...localEntry(context, branchId, task.base, task.name, 'user'), remoteHead: confirmed, registered: true };
}
const taskBranchId = (taskId: string) => `task/${taskId}/${crypto.randomUUID().slice(0, 8)}`;
/** 工作树三个捕获位组成的凭据。 */
const credentials = (status: TreeStatus) => ({
  expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
  expectedHeadRevision: status.headRevision,
  expectedWorkingTreeRevision: status.workingTreeRevision
});
/** 在刚另起的本机分支上落地，交回新的云端头。 */
type Landing = (database: TeamDatabase, remoteHead: string) => Promise<string>;
/** 导入云端头之后的版本。 */
const catchingUp =
  (context: Context, download: ExchangeDownload): Landing =>
  (database, remoteHead) =>
    pull(database, download, { taskId: context.taskId }, { after: remoteHead, land: intoCurrent(database, 'branch') });
/** 不下载，停在已确认的云端头。 */
const stayingPut: Landing = async (_database, remoteHead) => remoteHead;
/**
 * 切到刚建好的分支上做 `work`：失败（含被取消）时切回 `previous` 并删掉这条分支再原样抛出——团队库里不留孤儿分支，
 * 当前分支也仍是账本记着的那条。
 */
async function onNewBranch<T>(
  database: TeamDatabase,
  branchId: string,
  previous: string,
  work: () => Promise<T>
): Promise<T> {
  try {
    await database.switchBranch(branchId);
    return await work();
  } catch (error) {
    await database.switchBranch(previous);
    await database.removeBranch(branchId);
    throw error;
  }
}
/** 当前分支的头提交（启用之后每条分支都有根节点，头不会为空）。 */
async function headOf(database: TeamDatabase): Promise<string> {
  const { headCommitId } = await database.tree.listCommits({ limit: 1 });
  demand(headCommitId, 'internal', '服务暂时不可用，请稍后按原请求重试');
  return headCommitId;
}
/** 读出几组记录在当前分支上的取值（只取清单里的记录字段；不在当前分支上的不出现）。 */
async function readGroups(database: TeamDatabase, schema: SchemaManifest, groups: UpdateGroups): Promise<Records> {
  const model = schemaModel(schema);
  const records: Records = {};
  for (const [entity, ids] of groups) {
    const found = model.entity(entity);
    demand(found, 'invalid', '实体不受支持');
    const fields = found.fields.map(field => field.name);
    Object.assign(records, await database.readRecords(entity, [...ids], fields));
  }
  return records;
}
/** 待推送清单里新增与修改的记录此刻在当前分支上的取值（重修复导出的改后，不用补丁原文）。 */
function readRowsNow(database: TeamDatabase, schema: SchemaManifest, rows: readonly PendingRow[]): Promise<Records> {
  const groups = new Map<string, Set<string>>();
  for (const row of rows)
    if (row.operation === 'insert' || row.operation === 'update')
      groups.set(row.entity, (groups.get(row.entity) ?? new Set()).add(row.recordId));
  return readGroups(database, schema, groups);
}
/** 提交历史（子先于父）里共同起点之前的部分：任务分支上自己的提交，新到旧。 */
function ownCommits(entries: readonly TreeLogEntry[], base: string): readonly TreeLogEntry[] {
  const end = entries.findIndex(entry => entry.commitId === base);
  return end < 0 ? entries : entries.slice(0, end);
}
/** 逐页导入（{@link pull}）的选项。 */
interface PullOptions {
  /** 从本机已有的哪个提交之后读（通常是目标分支的头）；还没有云端的提交时为 null，从根开始 */
  readonly after: string | null;
  /** 只导入到这个提交为止（合并之后的落地，ADMIN-US-235） */
  readonly until?: string;
  /** 每导入一页之后的报告 */
  readonly onPage?: (page: PulledPage) => void;
  /**
   * 导入一页：导入当前分支（{@link intoCurrent}），或拉取落地时导入非激活的主干镜像（{@link mirrorLanding}，US-332）。被拒时抛出
   * 归类之后的错误
   */
  readonly land: (commits: readonly CommitExchangeRecord[]) => Promise<void>;
}
/**
 * 逐页导入一条分支在服务端的提交，直到下发接口说没有更多：每一页原样交给 `land`，`more` 时从这一页的头接着读。
 * 说还有更多的页必须带来没见过的页尾提交；空页或重复的页说明下发接口违约，按响应格式不正确拒绝（`invalid`），不原地重读。
 * 给了 `until`（合并之后的落地，ADMIN-US-235）时读到含它的那一页为止，只导入它与它在这一页里的祖先，之后的不导入；最后一页也没有
 * 它时同样按 `invalid` 拒绝，这一页不导入。导入被拒时按目标归类后抛出（{@link importPage}）。
 * @returns 导入之后本机分支的头：服务端此刻的分支头，给了 `until` 时是它。
 */
async function pull(
  database: TeamDatabase,
  download: ExchangeDownload,
  branch: ExchangeBranch,
  options: PullOptions
): Promise<string> {
  const { until, onPage, land } = options;
  const seen = new Set<string | null>();
  for (let after = options.after; ;) {
    seen.add(after);
    const page = await withinStall(download(branch, after), testLimit('pull-stall-ms', pullStallMs));
    const reached = until !== undefined && page.commits.some(commit => commit.commitId === until);
    // 读到最后一页也没有 `until`：一个版本都不导入
    demand(until === undefined || reached || page.more, 'invalid', '协作服务尚未配置或响应格式不正确');
    const commits = reached ? ancestry(page.commits, until) : page.commits;
    if (commits.length) await land(commits);
    onPage?.({ imported: commits.length, remaining: page.remaining ?? null, squashes: page.squashes ?? [] });
    if (reached) return until;
    if (!page.more) return page.head;
    const last = page.commits.at(-1)?.commitId;
    demand(last !== undefined && !seen.has(last), 'invalid', '协作服务尚未配置或响应格式不正确');
    after = last;
  }
}
/**
 * 导入了一页之后的报告：这一页导入的版本数与下载这一页时服务端给出的剩余版本数（含这一页，没有时为 null；ADMIN-US-239 的进度），
 * 以及这一页里主干上的压缩合并（ADMIN-US-275 的标签）。
 */
interface PulledPage {
  readonly imported: number;
  readonly remaining: number | null;
  readonly squashes: readonly TeamSquashMerge[];
}
/** 一页提交里的 `head` 与它在这一页里的祖先，保持原来的父先于子顺序。 */
function ancestry(commits: readonly CommitExchangeRecord[], head: string): CommitExchangeRecord[] {
  const byId = new Map(commits.map(commit => [commit.commitId, commit]));
  const kept = new Set<string>();
  const pending = [head];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    const commit = byId.get(id);
    if (!commit || kept.has(id)) continue;
    kept.add(id);
    pending.push(...commit.parentIds);
  }
  return commits.filter(commit => kept.has(commit.commitId));
}
/** 拉取时一页版本下载多久没有进展就按中途失败结束（ADMIN-US-250 AC#13）：下载停住、不报错时不让遮罩一直挂着。 */
const pullStallMs = 60_000;
/**
 * 等一页下载，超过时限没有结果就以 `network` 失败结束（那次请求的结果之后到达也不再理会）。
 * @param limitMs - 时限（毫秒）
 */
function withinStall<T>(work: Promise<T>, limitMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new CollaborationError('network', '拉取长时间没有进展，已停止；修改都在，可以再拉取一次')),
      limitMs
    );
  });
  return Promise.race([work, stalled]).finally(() => clearTimeout(timer));
}
/** 逐页导入当前分支（{@link importPage}）：首次载入与打开任务时停在主干镜像或任务分支上导入。 */
function intoCurrent(
  database: TeamDatabase,
  target: ImportTarget
): (commits: readonly CommitExchangeRecord[]) => Promise<void> {
  return commits => importPage(database, commits, target);
}
/** 一个版本在这段版本里的位置；不在时为 -1。 */
const indexIn = (commits: readonly CommitExchangeRecord[], commitId: string): number =>
  commits.findIndex(commit => commit.commitId === commitId);
/** 分支汇总里的一条平台分支（US-330），不切过去读；分支不在库里时为 undefined。 */
async function summaryOf(database: TeamDatabase, branchId: string) {
  const { branches } = await database.tree.branchSummary(sharedBranchId);
  return branches.find(branch => branch.branchId === branchId);
}
/**
 * 另存出的新分支能不能原样接上原分支后来的版本：工作树干净，头在原分支的这段版本里、不早于已经带走的那一个。它在此设备上有自己的
 * 修改，或放弃过带来的修改时都不能。
 */
async function followable(
  database: TeamDatabase,
  branchId: string,
  commits: readonly CommitExchangeRecord[],
  carried: string
): Promise<boolean> {
  const branch = await summaryOf(database, branchId);
  return (
    branch?.entryCount === 0 &&
    !!branch.headCommitId &&
    indexIn(commits, branch.headCommitId) >= indexIn(commits, carried)
  );
}
/** 把当前分支上更新的版本接到另一条分支后面（US-332，不切换）；那条分支已在当前分支的头上时什么都不做。 */
async function extendBranch(database: TeamDatabase, branchId: string): Promise<void> {
  const branch = await summaryOf(database, branchId);
  demand(branch?.headCommitId, 'internal', '服务暂时不可用，请稍后按原请求重试');
  const { commits } = await database.tree.exportCommits({ afterCommitId: branch.headCommitId });
  if (!commits.length) return;
  const { headRevision: expectedHeadRevision } = branch;
  const result = await database.tree.importCommitsToBranch(branchId, commits, { expectedHeadRevision });
  if (result.ok) return;
  const now = { branchId, entryCount: (await entryCountOf(database, branchId)) ?? 0, restoring: false };
  throw rejectionError(result, classifyImportRejection(result, 'branch', now), now);
}
/** 回到原来的位置；已经在那里时不动。 */
async function returnTo(database: TeamDatabase, position: string): Promise<void> {
  if ((await database.currentBranch()) !== position) await database.switchBranch(position);
}
/** 一条平台分支工作树里的未提交条目数，从分支汇总里读、不切换（US-330）；分支不在库里时为 undefined。 */
async function entryCountOf(database: TeamDatabase, branchId: string): Promise<number | undefined> {
  return (await summaryOf(database, branchId))?.entryCount;
}
/** 主干镜像在分支汇总里的那一行（US-330）：头、头的修订号与未提交条目数，不切过去读。 */
async function mirrorRow(
  database: TeamDatabase
): Promise<{ readonly headCommitId: string; readonly headRevision: number; readonly entryCount: number }> {
  const { branches } = await database.tree.branchSummary(sharedBranchId);
  const row = branches.find(branch => branch.branchId === sharedBranchId);
  demand(row?.headCommitId, 'internal', '服务暂时不可用，请稍后按原请求重试');
  return { headCommitId: row.headCommitId, headRevision: row.headRevision, entryCount: row.entryCount };
}
/**
 * 拉取落地往非激活的主干镜像逐页导入（US-332 `importCommitsToBranch()`，不切换）：带着镜像此刻的头修订号，每导入一页换成平台交回的
 * 那一个，导入了的各页原样记进 `landed`（父先于子，拉取摘要据它算，{@link summarizePull}）。浏览器用例的注入点 `mirror-import`
 * 交回拒绝时不调用平台。被拒时按目标为主干镜像归类再抛出（{@link classifyImportRejection}），镜像的未提交条目数从分支汇总现读。
 *
 * @param headRevision - 拉取前主干镜像的头修订号
 */
function mirrorLanding(
  database: TeamDatabase,
  headRevision: number
): {
  readonly land: (commits: readonly CommitExchangeRecord[]) => Promise<void>;
  readonly landed: CommitExchangeRecord[];
} {
  let expectedHeadRevision = headRevision;
  const landed: CommitExchangeRecord[] = [];
  const land = async (commits: readonly CommitExchangeRecord[]) => {
    const injected = injectedRejection(await injectedOutcome('mirror-import'));
    const result =
      injected ?? (await database.tree.importCommitsToBranch(sharedBranchId, commits, { expectedHeadRevision }));
    if (!result.ok) {
      // 分支汇总不带恢复会话：镜像上有未结束的恢复时平台按工作树不干净拒绝（dirty_working_tree），那一种照样归误写
      const now = { branchId: sharedBranchId, entryCount: (await mirrorRow(database)).entryCount, restoring: false };
      throw rejectionError(result, classifyImportRejection(result, 'mirror', now), now);
    }
    expectedHeadRevision = result.headRevision;
    landed.push(...commits);
  };
  return { land, landed };
}
/**
 * 导入一页提交；平台拒绝时按目标归类成因再报错（{@link classifyImportRejection}，ADMIN-US-236）：本机副本问题抛出本机副本错误（误写或
 * 需要重新载入）；分支上有修改时提示先处理本机修改；分叉与工作树检出位按历史对不上；捕获位过期按其他页面改动过；下发内容的问题按
 * 响应不正确。捕获位对不上时先重读工作树再归类（期间是本机写入还是别的并发动作）。
 * @param target - 导入的目标：主干镜像或一条分支
 */
async function importPage(
  database: TeamDatabase,
  commits: readonly CommitExchangeRecord[],
  target: ImportTarget
): Promise<void> {
  const status = await database.tree.status();
  // 用例注入的本机拒绝导入（ADMIN-US-230 AC#7）：按平台的拒绝结果走同一条归类，零写入
  const injected = target === 'mirror' ? injectedRejection(await injectedOutcome('mirror-import')) : null;
  if (injected) throw rejectionError(injected, classifyImportRejection(injected, target, status), status);
  const result = await database.tree.importCommits(commits, credentials(status));
  if (result.ok) return;
  const now = result.reason === 'conflict' ? await database.tree.status() : status;
  throw rejectionError(result, classifyImportRejection(result, target, now), now);
}
/**
 * 已合并分支上要搬走的修改（ADMIN-US-235 AC#3）：云端已确认的分支头之后的本机版本里的变更与工作树条目，按记录折成一条（同待推送清单的
 * {@link foldPending}）；新增后又删除的不算。改前取最早的取值、改后取最新的，三方判定的分支头一侧因此是云端已确认的那一版。
 */
async function unconfirmedEntries(database: TeamDatabase, entry: TaskEntry): Promise<CarryEntry[]> {
  return (await unconfirmedRows(database, entry)).flatMap(row =>
    row.operation === 'insert-delete' ?
      []
    : [
        {
          entity: row.entity,
          entityId: row.recordId,
          operation: row.operation,
          patch: row.after,
          inversePatch: row.before
        }
      ]
  );
}
/** 云端头之后的净变更：本机版本里的变更与工作树条目折成一条记录一行（同待推送清单）。 */
async function unconfirmedRows(database: TeamDatabase, entry: TaskEntry): Promise<PendingRow[]> {
  return foldPending(pendingUnits(await readPendingParts(database.tree, entry.remoteHead)));
}
/**
 * 存版本之前核对有没有服务端不收的文本（{@link refusedPush}，ADMIN-US-229 AC#7），有时以 `limit` 拒绝并写明是哪条记录的哪个字段。
 *
 * @param rows - 云端头之后的净变更（{@link unconfirmedRows}）。只看工作树不行：前面的版本里有不收的文本时，改短它的这处修改改前就过长，会一直拦着
 */
async function demandAccepted(
  database: TeamDatabase,
  rows: readonly PendingRow[],
  message: string,
  schema: SchemaManifest | undefined
): Promise<void> {
  const reason = await refusedPush(database, rows, message, schema);
  if (reason) throw new CollaborationError('limit', reason);
}
/** 要不要放回版本：没有要放回的、有却与核对清单时的捕获位对不上、要放回。 */
type RefusedKind = 'none' | 'stale' | 'refused';
/**
 * 有没有要放回的版本（{@link TeamTasks.reopenRefused}）：下一批要上传的（`whole` 时是云端头之后全部的）版本里有服务端不收的；已另存出去的、
 * 另一个标签页已切走的按没有。
 */
async function refusedKind(database: TeamDatabase, entry: TaskEntry, options: ReopenOptions): Promise<RefusedKind> {
  if (entry.forkArchive || (await database.currentBranch()) !== entry.branchId) return 'none';
  const { commits } = await database.tree.exportCommits({ afterCommitId: entry.remoteHead });
  const pending = options.whole ? undefined : entry.uploads[0];
  const due = pending ? commits.slice(0, indexIn(commits, pending.head) + 1) : commits;
  if (!due.some(refusedVersion)) return 'none';
  const { captured } = options;
  return captured && !sameCapture(await database.tree.status(), captured) ? 'stale' : 'refused';
}
/** 有没有要放回的版本；有时连同要写回起点的修改（一条记录一项）与它们此刻的取值。 */
interface Reopening {
  readonly kind: RefusedKind;
  readonly entries: readonly CarryEntry[];
  readonly current: Records;
}
/** 核对要不要放回（{@link refusedKind}）并读出要写回的修改；写不回起点（{@link handoverRefusal}）时以 `limit` 拒绝。只读。 */
async function reopening(
  database: TeamDatabase,
  entry: TaskEntry,
  schema: SchemaManifest,
  options: ReopenOptions
): Promise<Reopening> {
  const kind = await refusedKind(database, entry, options);
  if (kind !== 'refused') return { kind, entries: [], current: {} };
  const entries = await unconfirmedEntries(database, entry);
  const current = await readCurrent(database, schema, entries);
  const refusal = handoverRefusal(schema, entries, current, entity => database.uniqueRules(entity));
  if (refusal) throw new CollaborationError('limit', refusal);
  return { kind, entries, current };
}
/** 两次读到的工作树是不是同一份：分支、激活次数、头与工作树的修订号都没变。 */
const sameCapture = (now: TreeStatus, then: TreeStatus): boolean =>
  now.branchId === then.branchId &&
  now.activationRevision === then.activationRevision &&
  now.headRevision === then.headRevision &&
  now.workingTreeRevision === then.workingTreeRevision;
/** 用例注入的结果是不是平台的导入拒绝（`ok: false` 且带成因）；不是时为 null。 */
function injectedRejection(value: unknown): ImportRejection | null {
  if (typeof value !== 'object' || value === null) return null;
  const { ok, reason } = value as { ok?: unknown; reason?: unknown };
  return ok === false && typeof reason === 'string' ? (value as ImportRejection) : null;
}
/** 归类之后的导入被拒换成协作错误：说法是词条原文，诊断只带成因与平台给出的标识。 */
function rejectionError(
  result: ImportRejection,
  verdict: ReturnType<typeof classifyImportRejection>,
  status: Pick<TreeStatus, 'branchId' | 'entryCount'>
): CollaborationError {
  const details = importDetails(result);
  if (verdict.kind === 'local-copy')
    return localCopyError({
      subkind: verdict.subkind,
      cause: result.reason,
      branchId: status.branchId,
      commitId: typeof details['commitId'] === 'string' ? details['commitId'] : null,
      entryCount: verdict.subkind === 'mirror' ? status.entryCount : null
    });
  if (verdict.kind === 'dirty') return new CollaborationError('dirty', '本机有修改，请先保留或另存为新分支');
  if (verdict.kind === 'stale')
    return new CollaborationError('stale', '其他页面已改动这条分支，请保留输入后重新打开', details);
  if (verdict.kind === 'invalid')
    return new CollaborationError('invalid', '云端下发的版本本机无法导入：应用更新后再拉取', details);
  return new CollaborationError('conflict', '本机历史与服务端不一致，无法导入云端版本', details);
}
/** 主干镜像上有未提交条目时的本机副本错误（误写）；干净时为 null。 */
function mirrorFault(entryCount: number): CollaborationError | null {
  if (!entryCount) return null;
  return localCopyError({
    subkind: 'mirror',
    cause: 'mirror-write',
    branchId: sharedBranchId,
    commitId: null,
    entryCount
  });
}
/** 导入被拒时附带的诊断：成因与平台给出的提交或问题枚举，不含任何补丁内容。 */
function importDetails(result: Exclude<CommitImportResult, { ok: true }>): Record<string, unknown> {
  return {
    reason: result.reason,
    ...('commitId' in result && { commitId: result.commitId }),
    ...('problem' in result && { problem: result.problem })
  };
}
/**
 * 接替登记的版本链（ADMIN-US-256）：第一次发出（{@link TeamTasks.applyUpdate} 记接替标记时）与重试前重新导出
 * （{@link TeamTasks.successionCommits}）共用这一种取法与序列化，重试送出的就是第一次那几个版本。超限分批时只取第一批（与普通推送同一个
 * 请求上限，{@link uploadChunk}），其余由普通推送续传（与 ADMIN-US-232 的另存「首批随命令、其余续传」相同）；版本链为空（重放为空）时直接交
 * 空数组：parseCommits 按平台批次规则不收空批，服务端的接替登记收。
 */
function successionChain(commits: readonly CommitExchangeRecord[]): Commit[] {
  if (!commits.length) return [];
  return parseCommits(uploadChunk(commits).map(serializeCommitExchangeRecord));
}
/** 一次上传的提交：从最早的开始，最多 {@link commitBatchLimit} 个，且请求不超过 {@link requestBodyLimit}。 */
function uploadChunk(commits: readonly CommitExchangeRecord[]): CommitExchangeRecord[] {
  const chunk: CommitExchangeRecord[] = [];
  let bytes = envelopeBytes;
  // 请求上限与存版本时的拆分同一个口径（用例可经测试时限调小，ADMIN-US-229 AC#7）
  const limit = currentPushLimits().bytes;
  for (const commit of commits.slice(0, commitBatchLimit)) {
    bytes += utf8.encode(JSON.stringify(serializeCommitExchangeRecord(commit))).length + 1;
    if (bytes > limit) break;
    chunk.push(commit);
  }
  demand(chunk.length, 'limit', '请求不能超过 4 MiB');
  return chunk;
}
