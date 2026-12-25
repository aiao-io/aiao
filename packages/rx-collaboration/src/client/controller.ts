import { isNetworkError } from '@aiao/rx';
import { renewEntityWriteExpectations } from '@aiao/rx-model';
import { TeamMembersClient, TeamPullClient, type TeamInvitationIssued } from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import { lineageOf } from '../approval.js';
import type { SharedBranch, VersionDiff } from '../derive.js';
import {
  auditPageSize,
  CollaborationError,
  demand,
  prPageSize,
  type Audit,
  type AuditPage,
  type Candidate,
  type Command,
  type Commit,
  type CommitContent,
  type CommitPage,
  type CommitSummary,
  type Identity,
  type InvitationPreview,
  type Permission,
  type Presence,
  type PullRequest,
  type PullRequestDetail,
  type QuotaSettings,
  type Records,
  type Resolution,
  type SchemaManifest,
  type SharedRecords,
  type SignalKind,
  type Task,
  type Value,
  type WorkspaceSignal,
  type WorkspaceSummary
} from '../model.js';
import { supabaseReadSource, type ReadSource } from '../read-source.js';
import { CollaborationReader, type TeamPage, type TeamWindow, type WorkspaceEntry } from '../reader.js';
import {
  snapshotGrants,
  spaceFeatureState,
  type SpaceFeatureKey,
  type SpaceFeatureState,
  type SpaceGrants
} from '../space-features.js';
import { everOwned, previousOwnerOf } from '../transfer.js';
import { askTabs, browserAccountChannel, holdTabs, keepTabs, pageId, type AccountChannel } from './account-channel.js';
import { CollaborationApi } from './api.js';
import {
  AuditFeed,
  auditFeedFilterOf,
  auditFeedKey,
  auditQueryOf,
  AuditTimeline,
  type AuditFeedFilter,
  type AuditFeedView
} from './audit-timeline.js';
import type { BranchUpdateResult, UpdatePlan, UpdateProblem } from './branch-update.js';
import { carryBlocker, type CarryProblem } from './carry.js';
import { CommandRoute } from './command-route.js';
import { CommitDownloads, downloadClient } from './commit-download.js';
import { CommitHistory, type HistoryBranch, type HistoryView, type RemoteHistoryBranch } from './commit-history.js';
import { clearConflictDrafts } from './conflict-plan.js';
import { ContentCache } from './content-cache.js';
import { clearWorkbenchStorage, workbenchDropper } from './device-copy.js';
import { readableError, type ReadableError } from './error-text.js';
import { personName } from './format.js';
import { tokenDigest, type InvitationTicket } from './invitation-link.js';
import { localCopyItem, type LocalCopyFacts } from './local-copy-item.js';
import { LocalCopyReload, reloadRemovalMissing, type ReloadExport, type ReloadPrecheck } from './local-copy-reload.js';
import {
  chainEnd,
  localCopyActionBlocked,
  localCopyError,
  localCopyOf,
  mergeLocalCopyItem,
  mirrorRecords,
  type LocalCopyFault,
  type LocalCopyReport,
  type MirrorRecord
} from './local-copy-repair.js';
import type { MergedBranch, MergedMovePlan } from './merged-branch.js';
import {
  commandName,
  pendingRecord,
  reconcilesBefore,
  retiredPendingNotice,
  untranslatedPendingNotice,
  untranslatedRecord,
  type PendingRequest
} from './pending-requests.js';
import { foldPending, type PendingRow } from './pending-rows.js';
import type { PullSummary } from './pull-summary.js';
import { mirrorMoveName } from './repair-dialog.js';
import { indexedDbRepairStore, type RepairStore } from './repair-store.js';
import { schemaDirection, staleAppMessage, type SchemaDirection } from './schema-gate.js';
import { sessionToken } from './session-token.js';
import { AuthSession, type MessageTone } from './session.js';
import { pickWorkbench, sameSpace, type SpaceKey } from './space-directory.js';
import { browserSpaceLock, spaceLocksSupported, type SpaceOperation } from './space-lock.js';
import { finalSuccessor, successorIds, type SucceededBranch, type SuccessorMovePlan } from './succeeded-branch.js';
import {
  nothingUnpushed,
  retryWindowPassed,
  TaskLedger,
  uploadCommand,
  type Context,
  type MergedMove,
  type PendingUpload,
  type RemoteBranch,
  type SpaceLoadProgress,
  type SpaceScope,
  type TaskEntry
} from './task-ledger.js';
import type { LocalWrite, TeamDatabase, TreeStatus } from './team-database.js';
import { TeamMembers } from './team-members.js';
import {
  repairStoreMissing,
  sharedBranchId,
  TeamTasks,
  type ExchangeDownload,
  type MirrorMoved,
  type ReopenOptions,
  type ReopenOutcome,
  type RestoreOutcome,
  type SpaceCoordinator,
  type SpaceEvent,
  type SuccessionCommand,
  type SuccessionSent,
  type TaskView,
  type TeamOpener
} from './team-tasks.js';
import { offerTestWrite, testLimit, type TestWriteExpectation, type TestWriteResult } from './test-points.js';
import { tx } from './translate.js';
import { downloadUnpushed, type ExportBranch } from './unpushed-export.js';
import { VersionFacts, type VersionFact } from './version-facts.js';
import { WorkspaceFeed, type FeedStatus } from './workspace-feed.js';

/** 待我审核（ADMIN-US-265）：变更请求标识（按写入顺序）与读取时间。 */
export interface ReviewInbox {
  readonly ids: readonly string[];
  readonly readAt: number;
}
/** 变更请求页里按服务端分页读取的两组（ADMIN-US-265）：我发起的（按作者）、全部（不筛）。 */
export type ChangeRequestListKey = 'mine' | 'all';
/** 一组变更请求的分页读取结果（ADMIN-US-265）：已读到的变更请求（新的在前）、还有没有更早的、读取时间。 */
export interface ChangeRequestList {
  readonly prs: readonly PullRequest[];
  readonly earlier: boolean;
  readonly readAt: number;
}
export type { WorkspaceEntry } from '../reader.js';

export type { MessageTone } from './session.js';

export type { PendingRequest } from './pending-requests.js';

/** 团队页里 PR、本人任务与通知的窗口大小；「加载更早的…」每次再多读这么多。 */
export const teamWindowSize = 50;
/** 改动团队页内容的失效类别：收到它们时重读团队页，否则只读工作区行（修订号与审计总数）。 */
const teamKinds: readonly SignalKind[] = ['members', 'policy', 'schema', 'tasks', 'prs', 'shared', 'workspace'];
/** 读工作台被拒、说明成员关系已没有的错误码（核对访问时据此锁定，ADMIN-US-233）。 */
const lockingCodes: readonly string[] = ['forbidden', 'locked', 'revoked'];
/** 改动全部 PR 详情推导依据的类别：成员与策略影响阶段进度，数据模式与共享头影响候选是否当前。 */
const detailKinds: readonly SignalKind[] = ['members', 'policy', 'schema', 'shared'];
/** 只在上下文内生效、不入队列的命令：标记已读与订阅通知。 */
const lightweight = ['read_notice', 'subscribe'];
/**
 * 发出之后结果不确定的错误码（ADMIN-US-232）：响应不是 JSON、服务暂不可用（连同自动重发共 4 次）、服务端内部错误、发送途中换了
 * 上下文，以及网络异常（`network`）。这些留下待确认记录；明确的业务拒绝（含 `unauthenticated`、`diverged`）不留。
 */
const uncertainCodes = ['internal', 'uncertain', 'unavailable', 'cancelled', 'network'];
/**
 * 发出之前核对到上一条没有送到服务端时的说法（D-29，契约 C13）：条目随这条新命令消失，修改与已存成的版本留在原分支，这次照常发出。
 */
const unreceivedNotice = '服务端没有收到上次的{v0}：修改仍在这条分支上，这次照常发出';
/**
 * 发出之前的核对因连不上服务端做不成时的说法（D-29，ADMIN-US-232 AC#15 第三种）：这次命令没有发出，本机什么都没改。不用结果不确定的
 * 错误码：核对只读回执，新命令还没发出去，不是「推送结果未确认」。
 */
const unreachableReconcile = '核对上次请求的结果时连不上服务端：这次没有发出，本机什么都没改';
/** 回执读取失败是不是连不上服务端：浏览器 fetch 抛的 TypeError、经 supabase-js 读取时的读取失败（`unavailable`）或已归一的网络异常。 */
function unreachable(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof CollaborationError && uncertainCodes.includes(error.code));
}
/** 本机落地没做成是不是一时的：连不上服务端，或另一个标签页正占着，再做一次就可能做成。 */
const passing = (error: unknown): boolean => unreachable(error) || readableError(error).code === 'running';
/** 发出之前核对到上一次更新分支已经生效时的说法（ADMIN-US-256 AC#5，D-29）：已改指并停到接替分支上，这次不再更新原分支。 */
const succeededNotice = '上一次的更新分支已经生效：已停到更新后的分支上';
/** 版本已另存出去、之后又有修改的分支再点「另存为新分支」时的说法（ADMIN-US-232 AC#2）。 */
const forkedAlready = '这条分支之前的版本已另存为新分支：之后的修改请新建分支时选「把这些修改带到新分支」带走';
/** 同上，但没推送的版本超过一批：只有第一批随另存走了，之后的版本带不走。 */
const forkedPartly =
  '这条分支只有一部分版本已另存为新分支，其余的不能再另存、也带不走：请在新分支上重做，再放弃这条分支上的修改';
/** 重试上传时发现版本推不上去、已把修改放回工作树时的说法（ADMIN-US-229 AC#7）。 */
const reopenedVersions = '之前存成的版本里有云端存不下的内容，推送不上去：修改已放回待推送的清单，改好之后再推送';
/** 同上，但过长的内容之后已删掉或改了回去，放回之后一项也不剩。 */
const reopenedNothing = '这些修改已互相抵消，没有要推送的内容';
/** 此设备上还没确认的接替分支被直接打开时的说法（ADMIN-US-256 AC#5）：经需要处理里的「确认结果」「重试」改指过去。 */
const successionHeld = '这条分支的更新结果还没确认：先在「我的修改」页的需要处理里确认结果或重试';
/**
 * 重试待确认的接替登记时接替标记已不在的说法（ADMIN-US-256）：另一个标签页已确认结果或放弃了这次更新，记录随之清掉，不再发出。
 */
const succeedReplayEnded = '这次更新分支在此设备上已经结束（结果已确认或已放弃），已清掉这条记录';
/** 离线时云端命令被拦下的说法：不发出请求，也不留待确认记录。 */
const offlineBlocked = '当前离线：联网后再试，离线时不会发出请求';
/**
 * 「更新分支」经功能权限表判定的那一行（ADMIN-US-256，C08）：`update-branch`，需要 edit，且是该分支的所有者——本机记录里的分支都是我的，
 * 对象级条件天然满足；无权时入口不出现。入口标识 `branch-update` 与绕过界面的探针 `update-branch › succeed` 随这一行登记。
 */
export const updateFeature: SpaceFeatureKey = 'update-branch';
/** 结果不确定的成员与邀请动作重读之后仍核对不出时的说法（ADMIN-US-290 阶段 M）：没有待确认记录，用户按原参数重试。 */
const memberUncertain = '结果未确认：重新读取之后仍看不出这次修改是否已生效，可以重试';
/**
 * 本人的合并（合并到主干、一键合并到主干、批准并合并）：成功后本机主干快进到这次合并（ADMIN-US-235，契约 C07 显式边界的例外；批准并合并
 * 见 ADMIN-US-263 AC#5）。批准时触发的自动合并不在此列：开启者与批准人的本机都不快进。
 */
const mergeCommands = ['merge', 'merge_branch', 'approve_merge'];
const realtimeUnavailable = '实时连接暂不可用，可点「拉取」查看最新状态';
const readRetryPolicy = { attempts: 4, baseDelayMs: 500, maxDelayMs: 10_000 };
/**
 * 读取暂时不可用（`unavailable`，如网关回 502）时按退避有限重试：团队页与授权快照共用。别的错误与次数用完时的那一次原样抛出。
 *
 * @param read - 发出一次读取
 * @returns 读到的结果
 */
async function retryUnavailable<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (!(error instanceof CollaborationError) || error.code !== 'unavailable' || attempt >= readRetryPolicy.attempts)
        throw error;
      const delay = Math.min(readRetryPolicy.baseDelayMs * 2 ** (attempt - 1), readRetryPolicy.maxDelayMs);
      await new Promise<void>(resolve => setTimeout(resolve, delay));
    }
  }
}
/** 一组在线会话的比较键：与顺序无关，会话、成员或查看位置任一变化都会改变它。 */
const presenceKey = (sessions: readonly Presence[]) =>
  sessions
    .map(session =>
      JSON.stringify([session.sessionId, session.userId, session.prId, session.recordId, session.branchId])
    )
    .sort()
    .join('\n');

/** 历史恢复被拒的成因（平台 `WorkingTreeRestoreResult` 的 `reason`）与「没有可恢复的改动」（ADMIN-US-258）。 */
type RestoreRejection = Extract<RestoreOutcome, { ok: false }>['reason'];
/**
 * 恢复被拒的成因到协作词条（ADMIN-US-258 新词汇）：以成因联合为键，平台新增成因时这里编译不过，不会漏掉词条。尚未拉取提示先拉取；只在升级前
 * 合并带进来的侧枝上的版本与界面上「分支上的版本」是同一件事；数据模式不认识写明出路；`dirty_working_tree` 在新建的分支上不会出现，出现即内部错误。
 */
const restoreRejections: Readonly<Record<RestoreRejection, string>> = {
  conflict: '其他页面已改动这条分支：请重试',
  dirty_working_tree: '恢复时新分支上已有修改，这是内部错误：请重试',
  incompatible_schema: '这个版本含有本应用不认识的数据：请改选其他版本，或在应用更新后再试',
  unreachable_target: '这个版本尚未拉取到此设备：先拉取再恢复',
  side_branch_target: '只能恢复到主干上的版本：分支上的版本不能恢复',
  beyond_shallow_boundary: '这个版本尚未下载到此设备：先载入更早的历史再恢复',
  nothing: '这就是此设备主干的最新版本，没有需要恢复的改动'
};

/** 合并之后的本机落地（ADMIN-US-235）：本页发出的合并成功后，本机主干快进到这次合并。 */
export interface MergeLanding {
  /** 这次合并，即落地后的本机主干头 */
  readonly head: string;
  /** 落地的主干版本（新的在前，第一个是这次合并本身）与记录增删改 */
  readonly summary: PullSummary;
}

/**
 * 本页发出的合并之后没有落地的原因（ADMIN-US-235 AC#6，诊断用）：`origin` 这次合并不是本次页面载入发出的（换一个页面载入确认的结果
 * 不确定的合并）或回执没有主干头；`closed` 没有打开着的分支或工作台；`unsaved` 有未保存的输入；`busy` 另一个标签页正占着独占段或推送段
 * （例如它正在进入工作台或拉取）；`moved` 本机主干头已不是发出合并时的那个；`failed` 落地途中失败（导入被拒、断网等）。
 */
export type MergeLandingSkipReason = 'origin' | 'closed' | 'unsaved' | 'busy' | 'moved' | 'failed';

/** 最近一次合并之后没有落地的记录（{@link MergeLandingSkipReason}）；`failed` 时带错误码。 */
export interface MergeLandingSkip {
  /** 那次合并命令的幂等键 */
  readonly operationId: string;
  /** 没有落地的原因 */
  readonly reason: MergeLandingSkipReason;
  /** `failed` 时的错误码 */
  readonly code?: string;
}

/** 空间的遮罩（ADMIN-US-250）。 */
export type SpaceGate =
  | {
      readonly reason: 'busy';
      readonly operation: SpaceOperation | 'push';
      readonly remote: boolean;
      readonly startedAt: number;
    }
  | { readonly reason: 'moved'; readonly from: string; readonly to: string }
  /**
   * 库停在主干镜像上、镜像上有本机修改（ADMIN-US-250 AC#7、ADMIN-US-236 AC#1）：列出误写的记录（实体与显示名），出路是「搬到新分支」
   * 与本机数据
   */
  | { readonly reason: 'mirror-dirty'; readonly records: readonly MirrorRecord[] }
  /**
   * 重新载入本机副本在中途被打断（ADMIN-US-236 AC#6）：修复包还在、已过了导出那一步，本机副本可能已被移除。写明修复未完成、导出的修改
   * 仍在本机，动作为继续修复与本机数据
   */
  | { readonly reason: 'repairing' }
  /** 当前分支已被别人合并（ADMIN-US-235 AC#2）：写明去向，动作为拉取与继续编辑；每台设备每条分支只起一次 */
  | { readonly reason: 'merged'; readonly branchId: string; readonly branch: string; readonly unpushed: boolean }
  /**
   * 当前分支已在另一台设备归档（ADMIN-US-253 AC#15）：写明保存只留在此设备、恢复后才能推送，动作为「去分支页恢复」与「继续编辑」；每台设备
   * 每条分支只起一次（本机记录的 `archivedSeen`），恢复之后清除
   */
  | { readonly reason: 'archived'; readonly branchId: string; readonly branch: string }
  | {
      readonly reason: 'misplaced';
      /** 落错的那次写入的实体与记录 */
      readonly entity: string;
      readonly record: string;
      /** 它实际落在的分支的名字与标识 */
      readonly branch: string;
      readonly branchId: string;
    };

/**
 * 芯片下拉里「我的分支」的一项（ADMIN-US-249）。`succeeded` 是已在另一台设备更新（被接替）、此设备上还有内容而照列的原分支
 * （ADMIN-US-256 步骤三）。
 */
export interface BranchMenuItem {
  readonly id: string;
  readonly name: string;
  readonly state: 'local' | 'pushed' | 'in-review' | 'merged' | 'succeeded';
  readonly unpushed: number;
  /** 此设备有没有这条分支（没有的点选时取回） */
  readonly fetched: boolean;
  /**
   * 此设备上的这条分支已锁定（退出账号时锁定、或从没联网验证过）时为 true，其余情形不带：离线打不开，要联网重新验证身份
   * （ADMIN-US-252 AC#2，规则同 `TeamTasks.openLocal`）；联网时点它照常取回并重新验证。
   */
  readonly locked?: boolean;
  /**
   * 移交自谁（ADMIN-US-254 AC#4）：我接收移交得到的分支带上一任所有者的显示名（历任所有者名单里排在我之前的那一位）；不是移交来的不带
   */
  readonly transferredFrom?: string;
}

/** 本机分支记录离线能不能打开（同 `TeamTasks.openLocal` 的判定）：没锁定、且联网验证过。 */
const openableOffline = (entry: TaskEntry): boolean => !entry.locked && entry.verifiedAt > 0;
/**
 * 平台分支标识里的云端分支标识（`task/<云端标识>/<后缀>`，同 `TeamTasks` 找回记录缺失的分支时的取法）；不是这种形状时为 undefined。
 */
const cloudIdOf = (branchId: string): string | undefined => /^task\/([^/]+)\//.exec(branchId)?.[1];

/** 分支上没有未推送的修改：工作树干净、没有云端未确认的版本，也没有未结束的上传。 */
const settled = (view: TaskView): boolean => !view.saved && !view.unpushed && !view.uploads.length;
/**
 * 合并之后落地途中的失败归类（{@link MergeLandingSkipReason}）：另一个标签页占着独占段或推送段（`running`）为 `busy`，其余为 `failed`
 * 并带错误码。
 */
const landingFailure = (operationId: string, error: unknown): MergeLandingSkip => {
  const code = readableError(error).code;
  return code === 'running' ? { operationId, reason: 'busy' } : { operationId, reason: 'failed', code };
};
/** 只取空间的两项标识（地址解析出的空间可能带着别的字段）。 */
const pick = (space: SpaceKey): SpaceKey => ({ teamId: space.teamId, appId: space.appId });
/** 另存为新分支的结果，按原分支的去处（{@link CollaborationController.forkedFrom}）。 */
const forkedNotices = {
  followed: '已另存为新分支，原分支已跟上云端，原变更请求仍对应原分支；下一步是为新分支创建变更请求',
  later: '已另存为新分支，原变更请求仍对应原分支；应用更新之后在原分支点「拉取」跟上云端。下一步是为新分支创建变更请求',
  kept: '已另存为新分支；之后在原分支上保存的修改没有带走，仍留在原分支。下一步是为新分支创建变更请求',
  unsaid: '已另存为新分支；下一步是为新分支创建变更请求'
} as const;
/** 服务端已接受、本机这次没能落地的请求：记录还在，原因是 `error`。 */
interface Unlanded {
  readonly request: PendingRequest;
  readonly error: unknown;
}
/** 已被服务端接受的一次另存：原分支、新分支的标识与名称、带走的最后一个版本。 */
interface AcceptedFork {
  readonly taskId: string;
  readonly id: string;
  readonly name: string;
  readonly head: string;
}
/** 服务端接受之后还要在本机落地的请求：落地没做成时记录留着，可以再落地一次。 */
const landsLocally = (request: PendingRequest): boolean => request.type === 'succeed' || forkOf(request) !== null;
/** 读出待确认记录里的另存；不是另存，或记录缺了要落地的内容时为 null。 */
const forkOf = ({ type, branchId, range, command }: PendingRequest): AcceptedFork | null => {
  const id = command?.['id'];
  const name = command?.['name'];
  if (type !== 'fork' || !branchId || !range || typeof id !== 'string' || typeof name !== 'string') return null;
  return { taskId: branchId, id, name, head: range.head };
};
/** 成员显示名：今天只有邮箱，取 @ 之前的部分（ADMIN-US-249 默认分支名）。 */
const displayNameOf = (user: Identity): string => user.email.split('@')[0] ?? user.email;

/** 一次团队页读取（{@link CollaborationController.loadTeamRequest}）：同一上下文与取数窗口的调用共用在途的这一次。 */
interface TeamLoad {
  readonly epoch: number;
  readonly workspace: WorkspaceEntry;
  /** 取数窗口（三个窗口、要带上的任务与 PR）的比较键 */
  readonly key: string;
  readonly force: boolean;
  readonly promise: Promise<WorkspaceSummary>;
  /**
   * 发出这次读取之前此设备上当前账号的锁定戳（{@link TaskLedger.lockStamp}），没有登录时为 null：读到之后据它解锁，期间锁过
   * （另一个标签页退出工作台、被告知已被移出、退出账号）时不解锁（契约 C01 修订第 ⑥ 项）
   */
  readonly lockStamp: number | null;
}

/**
 * 协作界面的状态与动作中枢：持有认证会话、团队页、团队库（团队任务落在平台 working-tree 上）与实时频道，界面监听 `change` 事件重绘。
 * 读取全部经 Supabase 的只读投影（{@link CollaborationReader}，PostgREST + RLS）：团队页只含成员、策略、引用与 PR 列表元数据
 * 与本人的通知窗口；PR 详情、提交历史、提交与候选内容、共享数据、审计都按需读取并缓存，同步读取入口未命中时返回 undefined
 * 并在后台加载，加载完成后触发 `change`。写入只经命令入口：所有云端变更都以带幂等键的命令按队列串行提交；
 * 账号、团队或任务上下文切换后，在途请求的结果会被丢弃。超过自动重试期限（比服务端回执保留期早一天）仍未确认的请求
 * 不再自动重发，交给用户确认或放弃。
 * 实时：私有频道上的失效通知按修订号推进，只重读变化的部分（类别与标识见 {@link WorkspaceSignal}）；修订号跳号、
 * 频道重连或恢复联网时按修订号补齐（整页重读）。在线状态来自同一频道的 Presence；撤权事件到达即移除该成员，
 * 被撤成员自己的页面立即锁定。
 */
export class CollaborationController extends EventTarget {
  /**
   * 本次页面载入里发出的合并：幂等键 → 发出时的本机主干头。只在内存里：结果不确定、之后在本页确认成功时据它落地，刷新或重开之后才
   * 确认的不落地（ADMIN-US-235 AC#6）。
   */
  private readonly mergeOrigins = new Map<string, string | null>();
  /** 本页正在合并的来源分支（ADMIN-US-235 AC#10）：命令进行中不为它起已合并的遮罩，成功后记为已确认。 */
  private readonly mergingHere = new Set<string>();
  /** 本页已清过不再有的待确认记录的工作台（用户 × 工作台的键，{@link CollaborationController.dropRetiredRequests}）。 */
  private readonly retiredSwept = new Set<string>();
  private generation = 0;
  private disposed = false;
  private feed?: WorkspaceFeed;
  private source?: ReadSource;
  private authGeneration = 0;
  private mutations?: { epoch: number; settled: Promise<void> };
  /**
   * 同一上下文与取数窗口只保留一个团队页请求，避免命令刷新与实时通知重复并发读取；`key` 是取数窗口
   * （三个窗口、要带上的任务与 PR）的比较键，任一变化都另发请求。
   */
  private teamLoad?: TeamLoad;
  /**
   * 本页最近一次联网读到团队页、据它确认仍有权限（{@link CollaborationController.unlockConfirmed}）：哪个账号在哪个工作台，确认用的那次读取
   * 发出之前的锁定戳。之后停到、打开或重建分支（定位置、打开分支、搬到新分支、重新载入的放回）都把这个戳交给团队任务：读取发出之后另一个
   * 标签页锁过（退出工作台、被告知已被移出、退出账号）时那份确认早于这次锁定，分支不被解锁（契约 C01 修订第 ⑥ 项）。还没确认过时为 null。
   */
  private confirmed: { readonly scope: SpaceScope; readonly lockStamp: number } | null = null;
  /** 正在跟随的全局身份变化（{@link CollaborationController.adoptIdentity}）：重连、登录之后等它落定。 */
  private identity: Promise<void> = Promise.resolve();
  /** 部署级的配额设置（ADMIN-US-248，命令入口公开配置里的 `quota`），见 {@link CollaborationController.quotaSettings} */
  private quotaConfig: QuotaSettings | null = null;
  private quotaRead: Promise<void> | null = null;
  /** 会话是本控制器自己建的（没有传入全局会话）：释放控制器时一并释放。 */
  private readonly ownsSession: boolean;
  /** 取消订阅团队库的本地写入（打开着的任务）。 */
  private unwatch?: () => void;
  /** 合并同一轮里多次本地写入触发的任务状态重读。 */
  private taskRefresh?: Promise<void>;
  /** 这一轮里本页界面最近一次的本机写入，等落点的事后核对（ADMIN-US-250 AC#9）。 */
  private ownWrite?: LocalWrite;
  /** 待同步工作台内核取走的「本机副本需要修复」登记（ADMIN-US-236），按条目标识合并；见 {@link CollaborationController.takeLocalCopyReports}。 */
  private readonly localCopyReports = new Map<string, LocalCopyReport>();
  /** 这些登记所属的 身份 × 工作台（JSON 数组）：换了工作台时之前的登记作废。 */
  private localCopySpace = '';
  /** 本页面的 Presence 会话标识。 */
  private readonly sessionId = crypto.randomUUID();
  /** 频道上最近一次 Presence 全集（未按成员过滤）。 */
  private sessions: Presence[] = [];
  /** 本页面当前查看的变更请求与记录（{@link CollaborationController.trackPresence}）。 */
  private viewing: { prId: string | null; recordId: string | null } = { prId: null, recordId: null };
  /**
   * 撤权事件里已失去读权限的成员与撤权时的修订号：立即从在线列表移除，不等成员列表重读；
   * 修订号晚于撤权的团队页里他又有读权限（重新加入）时解除。
   */
  private readonly revokedUsers = new Map<string, number>();
  /** 团队页的窗口：PR、本人任务与通知各读最近多少条。 */
  private windows = { prs: teamWindowSize, tasks: teamWindowSize, notices: teamWindowSize };
  /** PR 窗口之外也要带上的 PR（{@link CollaborationController.loadPr} 记下的）：切换团队或锁定时清空。 */
  private prIds: readonly string[] = [];
  /**
   * 本人分支窗口之外也要带上的分支（{@link CollaborationController.pinParkedTask} 记下的、升级前停着的旧任务分支）：之后的重读一直按标识
   * 带上它，切换团队或锁定时清空。
   */
  private taskIds: readonly string[] = [];
  /**
   * 在线成员所在、团队页窗口里没有的已登记分支（ADMIN-US-254 AC#2）：之后的团队页按标识带上它们，在线成员的位置据此写出分支名；
   * 读不到的（已删除或无权访问）照旧不显示。随 {@link CollaborationController.taskIds} 一并清空。
   */
  private presenceTaskIds: readonly string[] = [];
  /** 待我审核的最近一次读取结果与读它时的代次（{@link CollaborationController.reviewInbox}）。 */
  private inbox: { readonly value: ReviewInbox; readonly generation: number } | undefined;
  /** 待我审核的读取序号：只认最后一次发出的读取。 */
  private inboxTicket = 0;
  /**
   * 「我发起的」「全部」两组（{@link CollaborationController.changeRequestList}）：每组读了几页、最近一次读取结果、读它时的代次与读取序号。
   * 第一次要列表时建立，之后随修订号前进按同样的页数重读。
   */
  private readonly requestLists = new Map<
    ChangeRequestListKey,
    { pages: number; ticket: number; generation: number; value: ChangeRequestList | null }
  >();
  /** 待处理的失效通知（按到达顺序）与正在处理它们的任务。 */
  private signals: WorkspaceSignal[] = [];
  private draining?: Promise<void>;
  /** 实时频道当前是否已订阅；从已订阅变为异常时补齐一次，频道反复重试时不重复读取。 */
  private live = false;
  /**
   * 进入工作台后的周期修订号核对（ADMIN-US-263 AC#4）：观察页不依赖单条信号，错过广播或频道静默断线也能在下一轮补齐；
   * 页面回到前台时也立即核对一次（见 {@link CollaborationController.onPageVisible}）。
   */
  private catchUpTimer?: ReturnType<typeof setInterval>;
  /** 本页的退出命令在途（ADMIN-US-272）：期间收到自己的撤权事件不当作被移出，由退出的结果锁定 */
  private leaving = false;
  /** 提交不可变，按 ID 缓存；只在切换团队或锁定时丢弃。 */
  private readonly commits = new ContentCache<CommitContent>(
    async id => this.reader.commit(this.activeWorkspace(), this.sharedBranch(), id),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 候选不可变，按 ID 缓存；只在切换团队或锁定时丢弃。 */
  private readonly candidates = new ContentCache<Candidate>(
    async id => this.reader.candidate(this.activeWorkspace(), this.sharedBranch(), id),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 共享数据按摘要的头提交缓存，头变化即丢弃。 */
  private readonly shared = new ContentCache<SharedRecords>(
    head => this.fetchShared(head),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /**
   * 数据模式清单按版本只追加、不可修改，按版本缓存；只在切换团队或锁定时丢弃（版本号只在一个工作区内有意义）。读过的版本随本机副本
   * 落盘（ADMIN-US-239）：先读本机，没有才读云端，读到即存进本机，离线时导入预览与「我的修改」的字段标签照样有清单。
   */
  private readonly schemas = new ContentCache<SchemaManifest>(
    async key => {
      const version = Number(key);
      const scope = this.schemaScope();
      const stored = this.tasks.ledger.schemaManifest(scope, version);
      if (stored) return stored;
      const fetched = await this.reader.schema(this.activeWorkspace(), version);
      this.tasks.ledger.setSchemaManifest(scope, version, fetched);
      return fetched;
    },
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 讨论线程的处理历史，工作区修订号变化即丢弃。 */
  private readonly threads = new ContentCache<Audit[]>(
    threadId => this.fetchThreadEvents(threadId),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** PR 详情按 PR 缓存：失效通知点到某个 PR 时标为过期，旧详情照常显示、后台重读。 */
  private readonly details = new ContentCache<PullRequestDetail>(
    prId => this.fetchDetail(prId),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 最近一窗审计事件，按工作区修订号缓存：修订号变化即丢弃，审计时间线展开时才读取。 */
  private readonly recentAudit = new ContentCache<Audit[]>(
    async () => this.reader.recentAudit(this.activeWorkspace()),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 提交历史按分支与头提交分页缓存：头变化即从第一页重读。 */
  private readonly history = new CommitHistory(
    (branch, before) => this.fetchHistory(branch, before),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  private readonly timeline = new AuditTimeline();
  /** 审计时间线，按筛选条件各一条（ADMIN-US-259）：只在内存里，切换工作台、退出或锁定时清空。 */
  private readonly auditFeeds = new Map<string, AuditFeed>();
  /**
   * 各组筛选条件的第一页（ADMIN-US-259），按筛选条件的键缓存：修订号变化即丢弃；只有被读到的那组（页面正在看的）才重读，读完并入它的时间线。
   */
  private readonly auditFirstPages = new ContentCache<AuditPage>(
    key => this.reader.audit(this.activeWorkspace(), auditQueryOf(auditFeedFilterOf(key))),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 历史行的记录数与来源（ADMIN-US-258）：版本不可变，读到就一直有效，换工作台时丢弃。 */
  private readonly facts = new VersionFacts(
    () => {
      const workspace = this.activeWorkspace();
      return {
        counts: ids => this.reader.changeCounts(workspace, ids),
        origins: ids => this.reader.versionOrigins(workspace, ids)
      };
    },
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 历史页位置选择器的分支清单（ADMIN-US-258）：按「工作区修订号 + 要带上的分支」缓存，修订号变化即换键重读。 */
  private readonly branchLists = new ContentCache<{ tasks: Task[]; earlier: boolean }>(
    key => this.fetchBranches(key),
    () => this.contentArrived(),
    error => this.contentFailed(error)
  );
  /** 位置选择器读到过的分支（ADMIN-US-258）：团队页窗口之外的分支按它找头与起点，读分支的版本列表。 */
  private readonly listedBranches = new Map<string, Task>();
  /** 正在进入的工作台的纪元（{@link selectWorkspace} 进行中、团队页还没读到时 {@link workspace} 仍为 null）；没有时为 0。 */
  private selecting = 0;
  /**
   * `visibilitychange` 的来源：浏览器里是 `document`，Node 环境没有。没有来源时只挂周期核对，
   * 页面回到前台的立即核对无从监听（Node 也没有页面），`dispose` 同样不碰它——周期核对与浏览器无关，照常运行。
   */
  private get visibility(): (EventTarget & { readonly visibilityState?: string }) | undefined {
    return typeof document === 'undefined' ? undefined : document;
  }
  /**
   * 内容缓存每次交付新内容都会前进（含修订号没变的详情重读完成）：挂载方据它与修订号区分「数据真变了」与「纯提示噪音」——
   * 打字期间前者照常重绘，后者仍推迟到离开输入控件（协作:81）。
   */
  contentGeneration = 0;
  /** 团队库里的任务：按「用户 × 团队 × 应用」一个团队库，任务是其中的分支；退出或会话失效时锁定并关库。 */
  readonly tasks: TeamTasks;
  /**
   * 公开配置与 Admin 自己的命令的 HTTP 客户端：命令携带当前会话令牌，由服务端本地验签。命令一律经 {@link CollaborationController.commands}
   * 发出，不直接用它。
   */
  readonly api: CollaborationApi;
  /** 只读访问：经 Supabase 的只读投影读取，可见范围由 RLS 按当前会话裁决。 */
  readonly reader: CollaborationReader;
  /** 命令的去向（ADMIN-US-290 阶段 E2）：Admin 自己的命令发给命令入口，走平台的发到平台的团队路由，回执到执行它的那一边查。 */
  readonly commands: CommandRoute;
  /** 主干与任务分支的提交下载（经平台的提交交换，ADMIN-US-290 阶段 E2） */
  readonly downloads: CommitDownloads;
  /**
   * 成员与邀请动作（ADMIN-US-290 阶段 M）：经当前会话直接调用平台的 `rx_team_*` RPC，离线不发出、失败按平台的错误换成协作错误、没有收到
   * 响应时按命令入口的重试策略重发（`team-members.ts`）。不进命令入口，也不写待确认记录。
   */
  readonly members: TeamMembers;
  /** 全局登录会话：身份、验证码登录与退出都在它那里，控制器跟随它的身份变化。 */
  readonly session: AuthSession;
  /** 当前已确认的身份；未登录或已锁定时为 null。 */
  user: Identity | null = null;
  /** 当前账号可访问的团队与应用。 */
  workspaces: WorkspaceEntry[] = [];
  /**
   * 可访问的空间清单本次登录已在线读到过（ADMIN-US-237）：之后清单里没有某个空间就是「无权访问或空间不存在」；
   * 还没读到（离线、初始化中）时不下这个结论。
   */
  directoryLoaded = false;
  /** 正在进入当前空间：此设备的首次载入进行中（ADMIN-US-237）；期间不显示任何记录，顶栏不挂同步组。 */
  spaceLoading = false;
  /** 这一次被移出工作台时表单里有未保存的输入（ADMIN-US-233 AC#4）；刷新之后为 false */
  leftWithUnsavedInput = false;
  /** 当前空间的首次载入失败（ADMIN-US-237）：停在「载入失败」页，只由用户点「重试」再载入。 */
  spaceLoadFailed = false;
  /**
   * 首次载入的进度页（ADMIN-US-239）：进行中、已暂停（断网，写明原因）或失败（本机存储写不下等，写明原因与下一步），带已载入与总数。
   * 没有首次载入或已完成时为 null。已暂停与失败都不放行到页面、不自动重试，只由用户点「重试」从已载入的版本继续
   */
  spaceLoad: SpaceLoadState | null = null;
  /**
   * 此设备上的工作台副本在本页开着时被移除（ADMIN-US-234 AC#5、AC#6）：页面停在说明页（`removed`），不按地址重新进入、不自动
   * 重新载入；不落盘，点「重新载入」或新打开工作台的地址都走首次载入。
   */
  removedCopy = false;
  /**
   * 本页被另一个标签页的「重新载入本机副本」遮住（ADMIN-US-236 AC#8）：库已关、显示 `busy` 遮罩，不按地址重新进入；修复完成的通知
   * （账号通道的 `kept`）到达后不刷新即重开（{@link CollaborationController.keepCopy}）。
   */
  repairHeld = false;
  /** 本页正在重新载入本机副本（ADMIN-US-236）：移除与重新载入期间不交出团队库，编辑界面保持卸载。 */
  reloading = false;
  /** 按账号派生的标签页通道（ADMIN-US-236 重新载入前询问、关库与恢复各标签页）；单测替换。 */
  accountChannel: (userId: string) => AccountChannel | undefined = browserAccountChannel;
  /** 重新载入前等各标签页回执询问的上限（毫秒）；缺省沿用 ADMIN-US-250 的回执等待，单测调小。 */
  reloadAskWait: number | undefined = undefined;
  /** 下载可读的修改清单（ADMIN-US-234 的导出格式，重新载入的第一步）；单测替换。 */
  downloadUnpushed: (branches: readonly ExportBranch[], schema: SchemaManifest | undefined) => void = downloadUnpushed;
  /**
   * 需要处理条目承接的通知（ADMIN-US-233 AC#1，同一事件只进一个入口）：同步工作台内核按条目的 `relatesTo` 登记
   * （{@link holdNotices}），通知页不列出、不计未读；只在本页有效，不落盘。
   */
  heldNotices: ReadonlySet<string> = new Set();
  /** 本页最近一次合并之后的本机落地（ADMIN-US-235）；同步工作台内核据它给出结果提示，下一轮推送或拉取开始时不再显示。 */
  landing: MergeLanding | null = null;
  /**
   * 本页最近一次合并之后没有落地的原因（诊断用，ADMIN-US-235 AC#6）：合并照常成功、这次合并留给 ↓N，原因同时写进控制台；
   * 落地成功时清掉。
   */
  landingSkip: MergeLandingSkip | null = null;
  /** 当前选中的团队与应用。 */
  workspace: WorkspaceEntry | null = null;
  /** 当前工作区的团队页；尚未选择团队或处于离线任务模式时为 null。 */
  snapshot: WorkspaceSummary | null = null;
  /** 当前打开的团队任务：团队库已切到它的分支，编辑界面读写它。 */
  task: TaskView | null = null;
  /**
   * 推送这一轮逐批上传的进度（ADMIN-US-229 AC#7）：已传上去与这一轮要传的版本数；还没推送过时为 null。中途失败时保留，结果提示据此写明
   * 已推送几批、还剩几批。
   */
  uploadProgress: { readonly done: number; readonly total: number } | null = null;
  /** 离线冷启动时按缓存授权恢复出的可解锁任务。 */
  offlineDrafts: TaskEntry[] = [];
  /**
   * 空间的遮罩（ADMIN-US-250）：本页或另一个标签页在独占段里（`busy`），或另一个标签页换了位置而本页有未保存的输入（`moved`）。
   * 没有时为 null。
   */
  gate: SpaceGate | null = null;
  /**
   * 用浏览器的空间协调、而运行时没有 Web Locks 或 BroadcastChannel（ADMIN-US-250）：页面显示 `locks-unavailable`，不进入空间。
   * 注入了别的协调方式（单测）时为 false。
   */
  readonly spaceLocksMissing: boolean;
  /** 跟随另一个标签页换了位置之后的常驻提示（ADMIN-US-250 AC#1）；点「知道了」或再次换位置时清掉。 */
  followed: string | null = null;
  /** 是否在线：随浏览器网络状态与最近一次云端请求更新。 */
  online = navigator.onLine;
  /** 团队页上一次读到的时间（毫秒，ADMIN-US-248：「用量与配额」页写明上次读取时间，离线时显示的就是这一份） */
  readAt = Date.now();
  /** 最近一条提示，通常是中文词条原文，由界面经词条表翻译后显示。 */
  message = '';
  /** 最近一条提示的语气：界面据此选提示条的图标与颜色。 */
  messageTone: MessageTone = 'info';
  /** 短提示交给界面显示一次，页内提示保留到关闭或被替换。 */
  messageDisplay: 'inline' | 'toast' = 'inline';
  /** 最近一条失败提示的技术详情（错误码与原始消息，默认折叠，ADMIN-US-232）；协作错误与其余提示为 null。 */
  messageDetail: { readonly code: string; readonly raw: string } | null = null;
  /**
   * 编辑界面里有没有未保存的输入（ADMIN-US-205 AC#5），挂载方按应用的报告更新：对话框里还没点保存的表单取值不在任务工作树里，
   * 同步带不上它，编辑界面一卸载它就丢了，而协作包没法替用户保存它。为 true 时，会卸载编辑界面或改写任务的动作一律拒绝并说明
   * （`unsaved`）：切换团队、接受邀请、重放上次请求、打开或新建任务、离线任务、导入、恢复、同步、另存、拉取远端、放弃草稿与退出。
   * 会话失效引起的锁定不受它拦（安全优先），挂载方另外说明输入已随编辑界面丢弃。
   */
  unsavedInput = false;
  /**
   * 应用内置的数据模式编号（ADMIN-US-246 步骤二）：同步工作台内核在挂载时交进来（三端 `WORKBENCH_SCHEMA_VERSION`）；没交时为 null，
   * 不比对。
   */
  appSchemaVersion: number | null = null;
  /** Supabase 认证客户端（全局会话的）；会话初始化完成后才存在。 */
  /**
   * 待我审核（ADMIN-US-265，服务端读取函数 `admin_review_inbox` 的结果）：变更请求标识与读取时间。变更请求页的「待我审核」分组、铃铛的
   * 「待我审核」筛选与概览的待我审核数读同一份。每份新的团队页（修订号变化：变更请求、审核、成员与主干保护的变化都会推进它）之后重读；
   * 离线时保留上次读到的结果与读取时间；还没读到、或换了账号与工作台之后为 null。
   */
  get reviewInbox(): ReviewInbox | null {
    return this.inbox?.generation === this.generation ? this.inbox.value : null;
  }
  /**
   * 本页面所在的分支（ADMIN-US-254 AC#2，契约 C09）：打开着的分支已在云端登记时为它的标识；在主干位置或在仅在此设备的分支上为 null，
   * 名称与标识都不进载荷。
   */
  get presenceBranch(): string | null {
    return this.task?.registered ? this.task.context.taskId : null;
  }
  /**
   * 实时频道此刻可信（ADMIN-US-265 AC#7）：频道处于已订阅状态。不在时在线成员写明离线时无法显示，不显示成 0 人在线。
   */
  get feedLive(): boolean {
    return this.live;
  }
  get auth(): SupabaseClient | undefined {
    return this.session.auth;
  }
  /**
   * 「搬到新分支」此刻被拦下的原因（ADMIN-US-236，词条原文）：运行时没有修复包存储（IndexedDB），或没有编辑权（写回走实体写入口）。
   * 可用时为 null；遮罩与需要处理条目据它停用动作并写明原因。
   */
  get mirrorMoveBlocked(): string | null {
    if (!this.tasks.repairable) return repairStoreMissing;
    // 经功能权限表的「写数据」一行判定（写回走实体写入口），读打开着的团队库的授权快照
    const write = spaceFeatureState('write', snapshotGrants(this.tasks.database));
    return localCopyActionBlocked('move-mirror', write.state === 'available');
  }
  /**
   * 「重新载入本机副本」此刻被拦下的原因（ADMIN-US-236，词条原文）：运行时没有修复包存储（IndexedDB），或本页没有移除副本的入口（账号菜单
   * 没给出「此设备上的数据」）。可用时为 null；没有编辑权不在这里拦（导出之后停下，AC#10），离线由条目卡片按需要联网判定。
   */
  get reloadBlocked(): string | null {
    if (!this.tasks.repairable) return repairStoreMissing;
    return workbenchDropper() ? null : reloadRemovalMissing;
  }
  /**
   * 创建控制器；此时尚未联网，需继续调用 {@link CollaborationController.initialize}。
   * @param base 协作 HTTP 接口的路径前缀。
   * @param open 打开团队库（`scope => openTeamDatabase(应用的工厂, scope, 身份, 全局会话)`）。
   * @param ledger 本机任务账本，默认存在 `localStorage`。
   * @param session 应用的全局登录会话（{@link authSession}）；不传则自建一个，只给这个控制器用（测试里）。
   * @param coordinate 按空间给出跨标签页的锁与通道（ADMIN-US-250），默认用浏览器的 Web Locks 与 BroadcastChannel。
   * @param repairs 本机副本修复的修复包存储（ADMIN-US-236），默认是浏览器的 IndexedDB；运行时没有 IndexedDB 时为 null，修复停用并写明原因。
   */
  constructor(
    readonly base: string,
    open: TeamOpener,
    ledger: TaskLedger = new TaskLedger(localStorage),
    session?: AuthSession,
    coordinate: SpaceCoordinator = browserSpaceLock,
    repairs: RepairStore | null = indexedDbRepairStore()
  ) {
    super();
    this.ownsSession = !session;
    // 自建的会话冷启动没有确认出本机记下的账号时，锁这个控制器的账本（与应用共用的会话锁的是同一份 localStorage）
    this.session =
      session ??
      new AuthSession(base, {
        loadConfig: () => this.api.config(),
        lockCopies: userId => ledger.lock(userId)
      });
    this.tasks = new TeamTasks(ledger, open, coordinate, repairs);
    this.spaceLocksMissing = coordinate === browserSpaceLock && !spaceLocksSupported();
    this.tasks.onSpace(event => void this.onSpaceEvent(event).catch(error => this.failure(error)));
    offerTestWrite(
      (entity, records, expected) => this.directWrite(entity, records, expected),
      () => this.writeExpectation(),
      (entity, records, stay) => this.mirrorWrite(entity, records, stay)
    );
    const signedIn = () => {
      demand(this.auth, 'configuration', '认证未配置');
      return this.auth;
    };
    // 两个去向同一份令牌：令牌过期而连不上 Auth 时哪种命令都报成暂不可用，不当作会话失效退出登录（ADMIN-US-290 阶段 E2）
    const token = async () => sessionToken(signedIn(), this.user?.id);
    const context = () => this.generation;
    this.api = new CollaborationApi(base, token, context);
    this.reader = new CollaborationReader(() => {
      demand(this.source, 'configuration', '认证未配置');
      return this.source;
    });
    this.commands = new CommandRoute({
      api: this.api,
      reads: this.reader,
      context,
      token,
      userId: () => {
        demand(this.user, 'locked', '先登录并进入工作台');
        return this.user.id;
      },
      supabase: signedIn,
      pulls: options => new TeamPullClient(options)
    });
    this.downloads = new CommitDownloads(() => downloadClient(signedIn(), base));
    this.members = new TeamMembers({ api: () => new TeamMembersClient(signedIn()), online: () => this.online });
  }
  /** 通知界面重绘（派发 `change` 事件）。 */
  changed() {
    this.dropRetiredRequests();
    this.followMerged();
    this.followArchived();
    // 所在分支随切换与首次推送登记而变（ADMIN-US-254 AC#2）：与上次上报相同时频道不重发
    this.reportPresence();
    this.dispatchEvent(new Event('change'));
  }
  /** 设置提示与语气（不派发 `change`，调用方随后重绘）；传空串即清除提示。 */
  notify(message: string, tone: MessageTone = 'info', display: 'inline' | 'toast' = 'inline'): void {
    this.messageDisplay = display;
    this.message = message;
    this.messageTone = tone;
    this.messageDetail = null;
  }
  /**
   * 本页开着或正在打开团队库（持有或随时会持有「库开着」锁，ADMIN-US-234 AC#6）：首次载入完成之前库已打开、还没交给编辑界面
   * （{@link teamDatabase} 为 undefined），以及正在进入工作台、库还没打开时也为 true。移除工作台副本前据此让本页离开、关库。
   */
  databaseOpen(): boolean {
    return !!this.tasks.database || this.tasks.pending || this.workspace !== null || this.selecting !== 0;
  }
  /** 当前打开着的任务所在的团队库（编辑界面读写它）；没有打开任务时为 undefined。 */
  teamDatabase(): TeamDatabase | undefined {
    const database = this.tasks.database;
    if (!database) return undefined;
    if (this.task) return database;
    // 进入空间即开库（ADMIN-US-237）：没打开分支时也交出当前空间的库，首次载入完成之前不交出
    const here = this.workspace;
    const same = !!here && database.scope.teamId === here.teamId && database.scope.appId === here.appId;
    return same && !this.spaceLoading && !this.spaceLoadFailed && !this.reloading ? database : undefined;
  }
  /**
   * 当前用户在工作台的授权（ADMIN-US-242，契约 C08「授权来源」）：只读工作台本机库的授权快照（ADMIN-US-224，随库落盘、离线沿用），
   * 与同步工作台内核的 `useSpaceAccess()`、三端实体列表的显隐同一个来源与读法；库没打开或快照从没取到过时为未知。
   * 不读在线成员列表。只是界面判定，命令照旧由服务端裁决。
   */
  grants(): SpaceGrants {
    return snapshotGrants(this.teamDatabase());
  }
  /**
   * 按功能判定一个入口（ADMIN-US-242）：协作页里的入口一律经它查功能权限表，对象级条件由页面在判为可用之后叠加。
   *
   * @param key - 功能键
   * @returns 可用、停用及原因码或隐藏
   */
  /**
   * 部署级的配额设置（ADMIN-US-248，命令入口公开配置里的 `quota`）：用量区按它算没有覆盖时生效的配额。第一次要时读一次公开配置、读到后重绘，
   * 之后用这一份（部署者改环境要重新部署，页面重新载入即读到新的）；还没读到或读不到（离线）时为 null。
   */
  quotaSettings(): QuotaSettings | null {
    if (this.quotaRead === null && this.online)
      this.quotaRead = this.api.config().then(
        config => {
          this.quotaConfig = config.quota;
          this.changed();
        },
        () => {
          this.quotaRead = null;
        }
      );
    return this.quotaConfig;
  }
  feature(key: SpaceFeatureKey): SpaceFeatureState {
    return spaceFeatureState(key, this.grants());
  }
  /** 当前用户在工作台有没有某项权限（只读授权快照，同 {@link CollaborationController.grants}）。 */
  permits(permission: Permission): boolean {
    return this.grants().permissions.includes(permission);
  }
  /**
   * 部署里唯一的工作区（契约 C12「一个工作台」）：账号可见的工作区里取一个；还没在线读到清单、或读到的清单里一个都没有时为 null。
   * 读到了而为 null 就是不是成员（或已被移出）。
   */
  workbench(): WorkspaceEntry | null {
    return pickWorkbench(this.workspaces);
  }
  /** 此设备上当前身份进入过的工作台（离线进入取它）；没有登录或没有进入过时为 null。 */
  rememberedWorkbench(): WorkspaceEntry | null {
    return this.user ? this.tasks.ledger.workbench(this.user.id) : null;
  }
  /**
   * 此设备留有当前身份的工作台副本（完成过首次载入）：在线读不到工作区时据此区分「无权访问」（曾是成员）与「还不是成员」
   * （ADMIN-US-237 的守卫判定）。
   */
  hasDeviceCopy(): boolean {
    const remembered = this.rememberedWorkbench();
    return !!remembered && this.spaceLoadedOnDevice(remembered);
  }
  /** 本机已载入、且此身份留有已验证、未锁定分支的工作台。 */
  cachedWorkbench(): WorkspaceEntry | null {
    const user = this.user;
    const workspace = this.rememberedWorkbench();
    if (!user || !workspace || !this.spaceLoadedOnDevice(workspace)) return null;
    return (
        this.tasks.ledger.list(user.id).some(entry => sameSpace(entry.context, workspace) && openableOffline(entry))
      ) ?
        workspace
      : null;
  }
  /** 恢复全局会话并跟随身份。离线且缓存授权不可用时拒绝打开工作台。 */
  async initialize(): Promise<void> {
    const epoch = ++this.authGeneration;
    await this.current(this.session.initialize(), this.generation, epoch);
    demand(this.session.auth, 'configuration', '认证未配置');
    this.source = supabaseReadSource(this.session.auth);
    this.feed = new WorkspaceFeed(this.session.auth, {
      changed: signal => this.onSignal(signal),
      revoked: userIds => this.onRevoked(userIds),
      presence: sessions => this.onPresence(sessions),
      status: status => this.onFeedStatus(status)
    });
    this.session.addEventListener('identity', this.identityChanged);
    await this.follow();
  }
  /** 向邮箱发送一次性验证码（全局会话）。 */
  sendCode(email: string): Promise<void> {
    return this.session.sendCode(email);
  }
  /** 校验邮箱验证码并建立会话（全局会话），等团队协作跟上新身份再返回。 */
  async verify(email: string, token: string): Promise<void> {
    await this.session.verify(email, token);
    await this.identity;
  }
  /**
   * 切换到指定团队：读取团队页并加入它的私有频道，丢弃上一个团队的已加载内容与在线状态；关闭打开着的任务，
   * 换了团队或应用时关闭上一个团队库（编辑界面先卸载，之后才关库）。
   * @param workspace 要进入的工作台。
   * @param options.localFirst 优先打开已验证的本机副本，在后台读取团队页与授权。
   */
  async selectWorkspace(workspace: WorkspaceEntry, options: { readonly localFirst?: boolean } = {}): Promise<void> {
    this.assertSaved();
    demand(this.user, 'locked', '先登录');
    const user = this.user;
    const epoch = ++this.generation;
    this.selecting = epoch;
    try {
      this.feed?.stop();
      this.sessions = [];
      this.revokedUsers.clear();
      this.signals = [];
      this.windows = { prs: teamWindowSize, tasks: teamWindowSize, notices: teamWindowSize };
      this.prIds = [];
      this.taskIds = [];
      this.presenceTaskIds = [];
      this.closeTask();
      const cached = options.localFirst ? this.cachedWorkbench() : null;
      if (cached && sameSpace(cached, workspace)) {
        await this.openCachedWorkspace(workspace, user, epoch);
        return;
      }
      const request = this.loadTeamRequest(workspace, epoch);
      const data = await this.current(request.promise, epoch);
      if (epoch !== this.generation) return;
      this.unlockConfirmed(user.id, workspace, request);
      this.workspace = workspace;
      this.tasks.ledger.rememberWorkbench(user.id, workspace);
      this.resetContents();
      this.adopt(data);
      this.feed?.start(workspace, { userId: user.id, sessionId: this.sessionId });
      this.startRevisionWatch();
      this.changed();
      await this.loadSpace(workspace, user, epoch);
    } finally {
      if (this.selecting === epoch) this.selecting = 0;
    }
  }
  /**
   * 首次载入失败之后重试（ADMIN-US-237）：只由用户点「重试」发起，重连与回到前台不自动重试（C07 不允许由重连导入版本）。
   */
  async retrySpaceLoad(): Promise<void> {
    demand(this.workspace && this.user, 'missing', '先进入工作台');
    // 用户点了重试：拿到锁即续传，包括另一个标签页中断的那次载入（ADMIN-US-239）
    await this.loadSpace(this.workspace, this.user, this.generation, true);
  }
  /**
   * 离开当前工作台（ADMIN-US-237：地址离开工作台子树）：离开实时频道、关闭打开着的任务并丢弃团队页；
   * 团队库在后台关闭。编辑界面里有未保存的输入时拒绝（`unsaved`）。
   */
  async leaveWorkspace(): Promise<void> {
    this.assertSaved();
    this.generation++;
    this.feed?.stop();
    this.sessions = [];
    this.revokedUsers.clear();
    this.signals = [];
    this.prIds = [];
    this.taskIds = [];
    this.presenceTaskIds = [];
    this.closeTask();
    this.workspace = null;
    this.snapshot = null;
    this.resetContents();
    this.changed();
    await this.tasks.detach();
  }
  /**
   * 工作台副本正在被移除（ADMIN-US-234 AC#5、AC#6）：离开实时频道、丢弃团队页与打开的分支、关闭团队库与工作台的锁，页面停在
   * 说明页（{@link removedCopy}）。本机记录不锁定：删库失败时副本照常可用、可重试。未保存的输入在移除之前已经询问过，这里直接离开。
   */
  async leaveRemoved(): Promise<void> {
    this.removedCopy = true;
    this.generation++;
    this.selecting = 0;
    this.feed?.stop();
    this.sessions = [];
    this.revokedUsers.clear();
    this.signals = [];
    this.prIds = [];
    this.taskIds = [];
    this.presenceTaskIds = [];
    this.closeTask();
    this.workspace = null;
    this.snapshot = null;
    this.resetContents();
    this.unsavedInput = false;
    this.changed();
    await this.tasks.release();
  }
  /** 移除没有完成、副本原样保留（ADMIN-US-234 AC#6）：离开说明页，按地址回到工作台。 */
  keepCopy(): void {
    if (this.repairHeld) return void this.resumeAfterRepair().catch(error => this.failure(error));
    if (!this.removedCopy) return;
    this.removedCopy = false;
    this.changed();
  }
  /**
   * 退出工作台（ADMIN-US-272；ADMIN-US-290 阶段 M 起经平台的 `rx_team_leave`）：不写待确认记录——退出之后调用者已不是成员，读不到工作台。
   * 成功后按被撤权的同一套处理（ADMIN-US-233）锁定本机副本、离开频道，界面显示无权访问页，账号保持登录。结果不确定（或重发时平台以
   * `forbidden` 回答：上一次已经生效）时重读成员投影：读不到这个工作台即已退出，同样锁定；仍是成员时以 `uncertain` 拒绝，调用方重试
   * （退出按状态幂等，重发不会多出一次）。编辑界面有未保存的输入时拒绝（`unsaved`），离线时不发出（`offline`）。
   */
  async leaveWorkbench(): Promise<void> {
    this.assertSaved();
    demand(this.workspace && this.user, 'locked', '先进入工作台');
    demand(this.online, 'offline', offlineBlocked);
    const workspace = this.workspace;
    this.leaving = true;
    try {
      await this.members.leave(workspace.teamId);
    } catch (error) {
      const code = readableError(error).code;
      if (!uncertainCodes.includes(code) && code !== 'forbidden') throw error;
      const workspaces = await this.reader.workspaces();
      if (workspaces.some(entry => sameSpace(entry, workspace)))
        throw code === 'forbidden' ? error : (
            new CollaborationError('uncertain', '退出的结果未确认：你仍是工作台的成员，可以重试')
          );
    } finally {
      this.leaving = false;
    }
    this.leftWithUnsavedInput = false;
    await this.lockTeam(true);
  }
  /**
   * 创建或重发邀请（ADMIN-US-245；ADMIN-US-290 阶段 M 起经平台的 `rx_team_invite`）：令牌由平台生成，只在返回值里出现一次，调用方拼进邀请
   * 链接、不落盘。成功后刷新团队页（邀请记录随之更新）；刷新失败只提示，令牌照常交回。结果不确定时由调用方重读邀请记录核对
   * （`invite-view.ts`），重试带同一个预期版本：上一次已经生效时平台以版本已变化（`stale`）拒绝，不会多出一份。
   *
   * @param target - 邀请标识、受邀邮箱、权限、到期时刻与读到的版本（新邀请为 0）
   * @returns 邀请标识、新版本与一次性令牌
   */
  async inviteMember(target: {
    id: string;
    email: string;
    permissions: readonly Permission[];
    expiresAt: number;
    expectedVersion: number;
  }): Promise<TeamInvitationIssued> {
    demand(this.workspace && this.user, 'locked', '先进入工作台');
    const issued = await this.members.invite(this.workspace.teamId, {
      ...target,
      permissions: [...target.permissions]
    });
    await this.refreshAfterMember();
    return issued;
  }
  /**
   * 撤销邀请（ADMIN-US-290 阶段 M 起经平台的 `rx_team_invitation_revoke`），带读到的版本。结果不确定时重读邀请记录：已撤销且版本已前进即
   * 已生效；否则以 `uncertain` 拒绝，用户按原版本重试（上一次其实已生效时平台以 `stale` 拒绝，邀请记录随之刷新）。
   *
   * @param id - 邀请标识
   * @param expectedVersion - 读到的版本
   */
  async revokeInvitation(id: string, expectedVersion: number): Promise<void> {
    demand(this.workspace && this.user, 'locked', '先进入工作台');
    await this.memberAction(this.members.revokeInvitation(this.workspace.teamId, id, expectedVersion), snapshot =>
      snapshot.invitations.some(item => item.id === id && item.state === 'revoked' && item.version > expectedVersion)
    );
  }
  /**
   * 调整一名成员的权限，给空数组即移出（ADMIN-US-241、ADMIN-US-254；ADMIN-US-290 阶段 M 起经平台的 `rx_team_set_permissions`），带读到的
   * 权限代次。另一名管理员先改了他时平台以版本已变化拒绝（`stale`）。结果不确定时重读成员表：代次已前进且权限就是这次要的即已生效；代次
   * 没变以 `uncertain` 拒绝，用户按原代次重试；代次变了、权限却不是这次要的按 `stale` 处理（别人先改了）。
   *
   * @param userId - 成员
   * @param permissions - 新的权限；空数组即移出
   * @param expectedGeneration - 读到的权限代次
   */
  async setMember(userId: string, permissions: readonly Permission[], expectedGeneration: number): Promise<void> {
    demand(this.workspace && this.user, 'locked', '先进入工作台');
    const wanted = [...permissions].sort().join();
    await this.memberAction(
      this.members.setPermissions(this.workspace.teamId, userId, [...permissions], expectedGeneration),
      snapshot => {
        const member = snapshot.members.find(item => item.id === userId);
        if (!member) return wanted === '';
        if (member.generation === expectedGeneration) return false;
        if ([...member.permissions].sort().join() === wanted) return true;
        throw new CollaborationError('stale', '版本已变化，请刷新后重试');
      }
    );
  }
  /**
   * 网络恢复后刷新会话（全局会话重新确认身份）与团队页（按修订号补齐离线期间的变化）；离线时只更新在线状态。在线以云端确认为准
   * （ADMIN-US-252 AC#9）：浏览器报告在线时不先标为在线，团队页读到之后才标；会话层刷新时连不上云端就保持离线、不读团队页。
   * 工作台是离线进入的（还没加入实时频道）时，读到团队页即加入它的实时频道（{@link CollaborationController.refresh}）；离线进入
   * 还没完成时只标为在线，进入完成时再读团队页（{@link CollaborationController.enterSpaceOffline}）。
   */
  async reconnect(): Promise<void> {
    if (!navigator.onLine || !this.session.auth || !this.user) {
      this.online = navigator.onLine;
      this.changed();
      return;
    }
    await this.session.reconnect();
    await this.identity;
    if (!this.session.online) {
      this.online = false;
      this.changed();
      return;
    }
    await this.refresh();
    // 不在工作台里（没有团队页可读）：会话层刷新成功即在线
    if (!this.workspace) {
      this.online = true;
      this.changed();
    }
    // 会话刷新、权限重新验证之后，按原幂等键自动查一次每条待确认请求的回执；不自动重发（D-15，C01 修订第 ⑤ 项）
    await this.confirmPendingRequests();
  }
  /**
   * 整页重读团队页：较旧的结果被丢弃，已加载的 PR 详情标为过期（显示中的那个随即重读）；
   * 已打开任务的编辑权限被撤销时抛出 forbidden。读到团队页时还没加入工作台的实时频道（离线进入的工作台，ADMIN-US-237 AC#5）就加入，
   * 之后的变化、合并与撤权照常实时到达。
   */
  async refresh(force = false): Promise<void> {
    if (!navigator.onLine) {
      this.online = false;
      this.changed();
      return;
    }
    if (!this.workspace) return;
    const workspace = this.workspace;
    const epoch = this.generation;
    const request = this.loadTeamRequest(workspace, epoch, force);
    const data = await this.current(request.promise, epoch);
    if (epoch !== this.generation || workspace !== this.workspace) return;
    // 比手上的旧、被丢弃的团队页不算确认仍有权限
    if (this.snapshot && data.revision < this.snapshot.revision) return;
    if (this.user) this.unlockConfirmed(this.user.id, workspace, request);
    this.details.invalidate();
    this.adopt(data);
    this.online = true;
    if (this.user && this.feed && !this.feed.active)
      this.feed.start(workspace, { userId: this.user.id, sessionId: this.sessionId });
    this.startRevisionWatch();
    await this.refreshGrants(epoch);
    this.changed();
  }
  /**
   * 变更请求页「我发起的」「全部」两组（ADMIN-US-265）：经读取函数 `admin_pr_page` 按作者（「全部」不筛）、按写入顺序分页读取，不在团队页
   * 窗口的最近 {@link teamWindowSize} 条里筛选。同 {@link CollaborationController.prDetail}：同步返回最近一次读到的结果，还没读过（或换了账号与
   * 工作台之后）时返回 null 并在后台读第一页。之后每份修订号前进的团队页按已读的页数重读；离线时不读，保留上次的结果与读取时间。
   *
   * @param key - 哪一组
   * @returns 已读到的变更请求（新的在前）、还有没有更早的与读取时间；还没读到时为 null
   */
  changeRequestList(key: ChangeRequestListKey): ChangeRequestList | null {
    const known = this.requestLists.get(key);
    if (known?.generation === this.generation) return known.value;
    this.requestLists.set(key, { pages: 1, ticket: 0, generation: this.generation, value: null });
    void this.readChangeRequests(key);
    return null;
  }
  /**
   * 「我发起的」「全部」多读一页更早的（ADMIN-US-265）：页数加一，从头按页数重读（翻页之间有新的变更请求时不漏不重）。
   *
   * @param key - 哪一组
   */
  async loadEarlierChangeRequests(key: ChangeRequestListKey): Promise<void> {
    const known = this.requestLists.get(key);
    if (known?.generation !== this.generation) return;
    known.pages++;
    await this.readChangeRequests(key);
  }
  /** 多读一窗更早的 PR。 */
  async loadEarlierPrs(): Promise<void> {
    this.windows = { ...this.windows, prs: this.windows.prs + teamWindowSize };
    await this.refresh();
  }
  /** 多读一窗本人更早的任务。 */
  async loadEarlierTasks(): Promise<void> {
    this.windows = { ...this.windows, tasks: this.windows.tasks + teamWindowSize };
    await this.refresh();
  }
  /** 多读一窗本人更早的通知。 */
  async loadEarlierNotices(): Promise<void> {
    this.windows = { ...this.windows, notices: this.windows.notices + teamWindowSize };
    await this.refresh();
  }
  /**
   * 把 PR 窗口之外的一个 PR 读进团队页（例如通知指向的较早 PR），之后它的标题、状态与详情照常可读：已在团队页里时什么都不做；
   * 否则记下它的标识、整页重读——不放大 PR 窗口，之后的重读一直按标识带上它，切换团队或锁定时不再带。
   * 读不到（已删除或无权访问）时团队页里照旧没有它，之后也不再带它。
   * @param prId PR 标识。
   */
  async loadPr(prId: string): Promise<void> {
    if (this.snapshot?.prs.some(pr => pr.id === prId)) return;
    this.prIds = [...this.prIds, prId];
    await this.refresh();
    if (!this.snapshot?.prs.some(pr => pr.id === prId)) this.prIds = this.prIds.filter(id => id !== prId);
  }
  /**
   * 主干上的合并版本对应的变更请求（ADMIN-US-275 AC#2）：经版本的合并预览找回变更请求，读进团队页（{@link loadPr}）后返回它的标识，
   * 历史页由此打开变更请求，查看分支上的版本与作者。
   * @param candidateId 合并版本依据的合并预览（`CommitSummary.candidateId`）。
   */
  async changeRequestOf(candidateId: string): Promise<string> {
    demand(this.workspace, 'missing', '先进入工作台');
    const prId = await this.reader.candidatePr(this.workspace, candidateId);
    await this.loadPr(prId);
    return prId;
  }
  /**
   * 上报本页面当前查看的 PR 与记录（Realtime Presence），连同所在的已登记分支（ADMIN-US-254 AC#2，{@link presenceBranch}）；与上次相同时
   * 不发送。之后每次重绘（切换分支、首次推送登记之后）按同一份查看位置重新核对所在分支。只是协作提示，不授予任何权限。
   */
  trackPresence(prId: string | null, recordId: string | null): void {
    this.viewing = { prId, recordId };
    this.reportPresence();
  }
  /**
   * 一条本机分支的未推送清单（ADMIN-US-235 AC#4：停在「主干」时放弃已合并分支上的修改），见 {@link TeamTasks.branchRows}。
   * @param taskId - 分支
   * @returns 一条记录一行
   */
  branchRows(taskId: string): Promise<PendingRow[]> {
    const scope = this.pendingScope();
    demand(scope, 'locked', '先进入工作台');
    return this.tasks.branchRows({ ...scope, taskId });
  }
  /** 当前工作台的待确认请求（ADMIN-US-232），按首次发出时间排列；没登录或没进入工作台时为空。 */
  pendingRequests(): PendingRequest[] {
    const scope = this.pendingScope();
    return scope ? this.tasks.ledger.pendingRequests(scope) : [];
  }
  /**
   * 「确认结果」（ADMIN-US-232）：只按原幂等键查回执，不重发。已被接受的按成功处理（推送按已推送记账，另存在本机落地并跟上），
   * 记录清掉；查不到时记录保留并写明服务端没有收到。离线时不查（`offline`）。另存（{@link CollaborationController.landConfirmedFork}）与
   * 接替登记（ADMIN-US-256，{@link CollaborationController.landSuccession}）被接受时先在本机落地，成功之后才清记录，失败时记录留着并
   * 改写为服务端已接受、本机还没落地。
   * @param operationId - 待确认请求的幂等键
   * @param reconciling - 是不是新命令发出之前的核对（D-29）：是时读回执连不上服务端按 `unreachable` 抛出（这次没有发出），不按结果不确定
   * @returns `accepted` 或 `missing`
   */
  async confirmRequest(operationId: string, reconciling = false): Promise<'accepted' | 'missing'> {
    const outcome = await this.confirmOnce(operationId, reconciling);
    if (typeof outcome === 'object') throw outcome.error;
    return outcome;
  }
  /** 「重试」（ADMIN-US-232）：按原幂等键先查回执再发送，送出的仍是原来那个请求；超过自动重试期限且查不到回执时不重发（`expired`）。 */
  async retryRequest(operationId: string): Promise<void> {
    await this.replayRequest(operationId, false);
  }
  /** 「重新发送」：用户核对后确认，不再检查自动重试期限；送出的仍是原请求与原版本（服务端按版本标识去重）。 */
  async resendRequest(operationId: string): Promise<void> {
    await this.replayRequest(operationId, true);
  }
  /**
   * 「放弃」：只清本机的待确认记录，不向服务端发送任何内容。推送放弃后版本仍是这条分支的未推送修改、计入 ↑N，列在「我的修改」页
   * 「上次未完成上传的版本」里，可以重试。接替登记（ADMIN-US-256）放弃时一并删掉接替标记的新分支、清掉标记
   * （{@link TeamTasks.dropSuccession}），之后可以重新更新；服务端若已接受，这条分支在云端已被接替，之后推送会被拒绝。
   */
  async abandonRequest(operationId: string): Promise<void> {
    const { scope, request } = this.pendingOf(operationId);
    if (request.type === 'succeed' && request.branchId)
      await this.current(this.tasks.dropSuccession({ ...scope, taskId: request.branchId }, operationId));
    this.tasks.ledger.removePending(scope, operationId);
    this.changed();
  }
  /**
   * 联网恢复后（会话刷新、权限重新验证之后）对每条待确认请求自动「确认结果」一次（契约 C01 修订第 ⑤ 项）：只读，不自动重发；
   * 查不到的保留并写明服务端没有收到。另存查到之后要切分支落地：此刻切不了（有没保存的输入，或副本已由更新的应用打开过，ADMIN-US-292
   * AC#8）就先不查，记录留着，不挡住其余的。查到了、本机却没能落地的（编辑权被收回、原分支在本机损坏）同样不挡住其余的：全部查完之后
   * 再抛出第一个的原因。
   */
  async confirmPendingRequests(): Promise<void> {
    const [first] = await this.confirmEach();
    if (first) throw first.error;
  }
  /**
   * 登记需要处理条目承接的通知（{@link heldNotices}）；有变化才通知订阅者。
   *
   * @param ids - 通知标识
   */
  holdNotices(ids: Iterable<string>): void {
    const next = new Set(ids);
    if (next.size === this.heldNotices.size && [...next].every(id => this.heldNotices.has(id))) return;
    this.heldNotices = next;
    this.changed();
  }
  /**
   * 提交一条云端命令并返回结果。变更类命令按队列串行，先查回执再执行，同一幂等键不会重复生效；read_notice、subscribe 不排队。
   * @param command 命令内容，不含幂等键。
   * @param operationId 幂等键，重试同一请求时传入原值。
   */
  async run(
    command: Omit<Command, 'operationId'> | Record<string, unknown>,
    operationId: string = crypto.randomUUID()
  ): Promise<Record<string, unknown>> {
    return this.enqueue(command, operationId, false);
  }
  /**
   * 用邀请令牌加入工作台并进入它（ADMIN-US-290 阶段 M 起经平台的 `rx_team_invitation_accept`，令牌只进请求体、不落盘）。结果不确定时由调用方
   * （落地卡片）重读成员投影核对（{@link CollaborationController.enterIfMember}），或再接受一次：同一人重复接受平台按状态返回原结果。
   *
   * @param teamId - 邀请所属的团队
   * @param appId - 邀请所属的应用
   * @param id - 邀请标识
   * @param token - 邀请链接里的令牌
   */
  async acceptInvitation(teamId: string, appId: string, id: string, token: string): Promise<void> {
    // 接受之后会切到新团队：先拦下，不能邀请已经消费了才发现切不过去
    this.assertSaved();
    demand(this.user, 'locked', '先登录');
    const workspace = { teamId, appId, name: teamId };
    const epoch = this.generation;
    await this.current(this.members.acceptInvitation(teamId, id, token), epoch);
    await this.enterJoined(workspace, epoch);
  }
  /**
   * 拒绝邀请（ADMIN-US-290 阶段 M 起经平台的 `rx_team_invitation_decline`）：邀请作废，管理员收到通知，不建立成员关系。令牌只进请求体、
   * 不落盘；结果不确定时由调用方重读邀请预览核对，或再拒绝一次（同一人重复拒绝平台按状态返回原结果）。
   *
   * @param teamId - 邀请所属的团队
   * @param id - 邀请标识
   * @param token - 邀请链接里的令牌
   */
  async declineInvitation(teamId: string, id: string, token: string): Promise<void> {
    demand(this.user, 'locked', '先登录');
    const epoch = this.generation;
    await this.current(this.members.declineInvitation(teamId, id, token), epoch);
  }
  /**
   * 读邀请预览（落地卡片）：只带令牌摘要，明文令牌不进请求地址；身份不满足（邀请或令牌不对、登录邮箱与受邀邮箱不同或未验证）
   * 时为 null。预览按团队读（ADMIN-US-290 阶段 M），是呈现用的读模型，不是授权，加入由平台的接受命令裁决。
   * @param ticket 邀请链接里的四个字段。
   */
  async previewInvitation(ticket: InvitationTicket): Promise<InvitationPreview | null> {
    demand(this.user, 'locked', '先登录');
    return this.reader.invitationPreview(ticket.teamId, ticket.id, await tokenDigest(ticket.token));
  }
  /**
   * 重读成员投影核对加入是否已生效（加入的结果不确定时）：这个工作台已在可访问的清单里就是已是有效成员，随即进入它并返回 true；
   * 不在清单里返回 false。读取本身失败时抛出，调用方按「核对不出」处理。
   * @param teamId 邀请所属的团队标识。
   * @param appId 邀请所属的应用标识。
   */
  async enterIfMember(teamId: string, appId: string): Promise<boolean> {
    demand(this.user, 'locked', '先登录');
    const workspace = { teamId, appId, name: teamId };
    const epoch = this.generation;
    const workspaces = await this.current(this.reader.workspaces(), epoch);
    if (!workspaces.some(entry => sameSpace(entry, workspace))) return false;
    await this.enterJoined(workspace, epoch, workspaces);
    return true;
  }
  /** 在本机主干头新建一条分支并切过去（ADMIN-US-249：不先登记，第一次推送才登记）；没有建成时停回原来的分支。 */
  async createTask(name: string): Promise<void> {
    this.assertSaved();
    // 离线也能新建（ADMIN-US-252，契约 C09）：不读团队页
    demand(this.user && this.workspace, 'locked', '先进入工作台');
    const label = name.trim();
    demand(label, 'invalid', '名称不能为空');
    const scope = { userId: this.user.id, teamId: this.workspace.teamId, appId: this.workspace.appId };
    const previous = this.task;
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    try {
      // 只在本机建，第一次推送才登记（ADMIN-US-249、ADMIN-US-229）
      this.showTask(await this.current(this.tasks.createLocal(scope, label, 'user'), epoch));
    } catch (error) {
      await this.restorePosition(previous, epoch, error);
      throw error;
    }
  }
  /**
   * 打开自己的任务：校验编辑权限后在团队库里切到它的分支。本机还没有这个任务的分支时，先镜像共享分支、从任务的共同起点建分支，
   * 再导入任务在服务端已有的提交（跨设备续作，提交 ID、父链与作者与服务端一致）。编辑界面先卸载，切好分支之后再渲染。
   * 已移交给别人的分支，此设备上还有它的副本时照样打开：上面的修改要能另存或放弃（ADMIN-US-254 AC#9）；没有副本的不取回。
   * @param id - 分支的云端标识
   * @param queue - 另一个标签页占着时排队等它，不按 `running` 拒绝（{@link TeamTasks.prepare}）
   */
  async openTask(id: string, queue = false): Promise<void> {
    this.assertSaved();
    demand(this.user && this.workspace && this.snapshot, 'locked', '先进入工作台');
    // 此设备上还没确认的接替分支（ADMIN-US-256 AC#5）：经需要处理里的「确认结果」「重试」改指过去，不从云端另取一份
    demand(![...this.heldSuccessions(this.user.id, this.workspace).values()].includes(id), 'pending', successionHeld);
    await this.current(this.refresh());
    const workspace = this.workspace;
    const context = { userId: this.user.id, teamId: workspace.teamId, appId: workspace.appId, taskId: id };
    // 本机记录里的分支（含还没登记的）照常打开；云端的分支要是本人的，或曾是本人的、此设备上还有副本
    const local = this.tasks.ledger.read(context);
    const remote = this.snapshot.tasks.find(t => t.id === id);
    const member = this.snapshot.members.find(m => m.id === this.user?.id);
    const owned = remote ? remote.ownerId === this.user.id || (!!local && everOwned(remote, this.user.id)) : !!local;
    demand(owned && member?.permissions.includes('edit'), 'forbidden', '没有此分支的编辑权限');
    const task = remote ?? { id, name: local!.name, ownerId: this.user.id, base: local!.base, head: local!.remoteHead };
    // 此设备上没有的分支要先导入它的版本：应用较旧时在关掉当前分支之前就停下（ADMIN-US-292 AC#5）
    if (!local) this.assertAppCurrent();
    // 取回此设备还没有的分支（ADMIN-US-249 AC#14）：它建在比本机主干更新的版本上时先拉取，位置不变
    const ahead = local ? 0 : await this.current(this.mainAhead(task.base));
    if (ahead)
      throw new CollaborationError(
        'behind',
        tx('这条分支建在更新的主干版本上：先点「拉取」拉取 {v0} 个主干版本，再打开它', { v0: ahead })
      );
    const previous = this.task;
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    try {
      this.showTask(
        await this.current(
          this.tasks.prepare(context, task, this.download(workspace), this.confirmedStamp(context), queue),
          epoch
        )
      );
    } catch (error) {
      await this.restorePosition(previous, epoch, error);
      throw error;
    }
  }
  /**
   * 芯片下拉里「我的分支」（ADMIN-US-249）：仅在此设备的排在前面（建分支时间新的在上），然后是云端登记的、本人的分支（新的在上），
   * 各带状态、未推送条数（当前分支由内核现算，其余取离开时记下的数）与此设备有没有它（没有的标「未取回」）；此设备上已锁定、离线打不开的
   * 标 `locked`（ADMIN-US-252 AC#2）。一键合并到主干的结果还没确认的分支（ADMIN-US-262 AC#12）不按已合并显示：云端已合并的那条变更请求
   * 先不算，确认之后再按云端显示（同内核的位置状态）。
   */
  branchMenu(): BranchMenuItem[] {
    const user = this.user;
    const workspace = this.workspace;
    if (!user || !workspace) return [];
    const entries = this.tasks.ledger.list(user.id).filter(entry => sameSpace(entry.context, workspace));
    const current = this.task?.context.taskId;
    // 分支菜单只列进行中的分支（ADMIN-US-253）：已归档、本机已删除的只在分支页；当前所在的照列
    const local = entries
      .filter(entry => !entry.registered && entry.nameSource !== 'unnamed' && !entry.deleted)
      .filter(entry => !entry.archivedAt || entry.context.taskId === current)
      .reverse()
      .map(entry => ({
        id: entry.context.taskId,
        name: entry.name,
        state: 'local' as const,
        unpushed: entry.unpushed,
        fetched: true,
        ...(!openableOffline(entry) && { locked: true })
      }));
    const archived = new Set(this.snapshot?.tasks.filter(task => !!task.archivedAt).map(task => task.id));
    const remote = this.remoteBranches(user.id, workspace)
      .filter(branch => !archived.has(branch.id) || branch.id === current)
      .map(branch => {
        const entry = entries.find(item => item.context.taskId === branch.id);
        const from = this.previousOwner(branch.id, user.id);
        return {
          ...branch,
          unpushed: entry?.unpushed ?? 0,
          fetched: !!entry,
          ...(entry && !openableOffline(entry) && { locked: true }),
          ...(from !== undefined && { transferredFrom: personName(this.snapshot?.members ?? [], from, user) })
        };
      });
    return [...local, ...remote];
  }
  /**
   * 我在这个工作台里已在另一台设备更新的本机分支（ADMIN-US-256 步骤三，AC#4）：本机记录里已登记、团队页里被接替了的，各带沿接替关系走到头
   * 的那条接替分支与它是否已合并（第一条还没读进团队页的不列）。此设备自己发出、结果还不确定的接替登记不在其中（AC#5 由确认结果接手）。需要处理里的
   * `succeeded` 条目据它现算（`succeeded-branch.ts` 的 `succeededItems()`）。
   */
  succeededBranches(): SucceededBranch[] {
    const user = this.user;
    const workspace = this.workspace;
    if (!user || !workspace) return [];
    return this.tasks.ledger
      .list(user.id)
      .filter(entry => entry.registered && sameSpace(entry.context, workspace))
      .flatMap(entry => {
        const successor = this.successorOf(entry.context.taskId);
        return successor ? [{ entry, successor, merged: this.branchMerged(successor.id) }] : [];
      });
  }
  /**
   * 在芯片下拉里切换位置（ADMIN-US-249）：`null` 回到「主干」位置，否则切到那条分支（此设备没有的先取回）。离开的分支由
   * {@link TeamTasks} 在独占段里记下此刻的未推送条数。编辑界面里有未保存的输入时拒绝。
   */
  async switchBranch(id: string | null): Promise<void> {
    this.assertSaved();
    demand(this.user && this.workspace, 'locked', '先进入工作台');
    const open = this.task;
    if (open && open.context.taskId === id) return;
    this.assertCopyCurrent();
    if (id) {
      await (this.online ? this.openTask(id) : this.openLocalBranch(id));
      return;
    }
    const scope = { userId: this.user.id, ...pick(this.workspace) };
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    try {
      this.showTask(await this.current(this.tasks.trunk(scope), epoch));
    } catch (error) {
      await this.restorePosition(open, epoch, error);
      throw error;
    }
  }
  /**
   * 芯片下拉里的「新建分支…」（ADMIN-US-249 阶段 C）：都只在本机，不发云端请求。当前是「主干」位置（没有修改）时只给工作分支写上
   * 名称；当前有修改时按用户的选择——`carry` 把这些修改带到新分支（仅在此设备的分支只改记录；已推送的分支经三方判定整组搬过去，
   * ADMIN-US-273），`stay` 修改留在原分支、在本机主干头新建。
   * @param merged 原分支已合并（ADMIN-US-235 的搬到新分支）：没被云端接受的版本一并带走，见 {@link TeamTasks.carryPushed}。
   */
  async createBranch(name: string, mode: 'carry' | 'stay', merged = false): Promise<void> {
    this.assertSaved();
    demand(this.task && this.user && this.workspace, 'missing', '先打开分支');
    const open = this.task;
    const others = this.ownBranchNames();
    const label = name.trim();
    demand(label, 'invalid', '名称不能为空');
    if (open.nameSource !== 'unnamed' && (mode === 'stay' || open.registered)) this.assertCopyCurrent();
    if (mode === 'carry' && open.registered) return this.carryPushed(open, label, others, merged);
    if (open.nameSource === 'unnamed' || mode === 'carry') {
      const view = await this.current(
        open.nameSource === 'unnamed' ?
          this.tasks.rename(open.context, label, others)
        : this.tasks.carry(open.context, label, others)
      );
      this.task = view;
      this.changed();
      return;
    }
    demand(!this.branchMenu().some(item => item.name === label), 'conflict', '与我已有的分支重名');
    await this.createTask(label);
  }
  /**
   * 从历史里的某个主干版本新建分支（照 git 的「从提交新建分支」）：起点是这个版本，新分支没有修改；原分支的修改留在原分支，
   * 它此刻的 ↑N 记进本机记录。只在本机，不发云端请求；版本要已拉取到此设备。名称不能为空、不与我已有的分支重名。
   * @param commitId 主干上的起点版本。
   * @param name 新分支名称。
   */
  async createBranchAt(commitId: string, name: string): Promise<void> {
    this.assertSaved();
    demand(this.feature('create-branch').state === 'available', 'forbidden', '没有新建分支的权限');
    demand(this.user && this.workspace, 'locked', '先进入工作台');
    const label = name.trim();
    demand(label, 'invalid', '名称不能为空');
    demand(!this.branchMenu().some(item => item.name === label), 'conflict', '与我已有的分支重名');
    const open = this.task;
    const scope = { userId: this.user.id, teamId: this.workspace.teamId, appId: this.workspace.appId };
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    try {
      this.showTask(await this.current(this.tasks.createAt(scope, commitId, label), epoch));
    } catch (error) {
      await this.restorePosition(open, epoch, error);
      throw error;
    }
    this.notify(tx('已从这个版本新建分支「{v0}」', { v0: label }), 'success');
    this.changed();
  }
  /**
   * 新建分支对话框里「把这些修改带到新分支」此刻为什么不能选（ADMIN-US-273 AC#5）：当前分支已推送、还有存成了却没确认上传的版本时
   * 是原因（中文原文，界面经词条表翻译）；可以选时为 null。
   */
  carryBlocker(): string | null {
    return this.task ? carryBlocker(this.task) : null;
  }
  /**
   * 搬到新分支（ADMIN-US-235 AC#3、AC#4）：把已合并分支上的未推送修改带到一条以本机主干头为起点、名为「原分支名（合并后的修改）」的
   * 新分支（ADMIN-US-273 的三方判定与带走，新分支仅在此设备、用户起名）。本机主干要先拉取到最新（↓N 的主干部分为 0）；这条分支上没传完的上传先
   * 按原幂等键确认结果；这条分支不是当前分支时先停过去，结束后回到执行前的位置。整组能带走就带过去，本机记录记下去向；与主干新版本
   * 不一致时零变化，记下不一致的那几项。确认之后仍有存成了却没被接受的版本时拒绝（`pending`）。
   * @param branchId - 已合并的分支
   * @returns 去向
   */
  async moveMerged(branchId: string): Promise<MergedMove> {
    this.assertSaved();
    demand(this.user && this.workspace, 'locked', '先进入工作台');
    demand(this.branchMerged(branchId), 'state', '这条分支还没有合并');
    const behind = await this.pendingMain();
    demand(behind !== null, 'offline', offlineBlocked);
    demand(behind === 0, 'behind', '先拉取主干的新版本，再搬到新分支');
    // 上次没传完的版本先按原幂等键确认结果（ADMIN-US-232）：已被接受的已随合并进了主干，不再算作要搬的修改
    for (const request of this.pendingRequests())
      if (request.type === 'upload' && request.branchId === branchId) await this.confirmRequest(request.operationId);
    const origin = this.task;
    const away = origin?.context.taskId !== branchId;
    if (away) await this.openTask(branchId);
    try {
      const open = this.task;
      demand(open?.context.taskId === branchId, 'missing', '分支不存在');
      const count = this.tasks.ledger.read(open.context)?.unpushed ?? 0;
      const name = this.freeName(tx('{v0}（合并后的修改）', { v0: open.name }));
      const outcome = await this.createBranch(name, 'carry', true).then(
        (): MergedMove => ({ state: 'moved', taskId: this.task!.context.taskId, name, count }),
        (error: unknown): MergedMove => {
          if (error instanceof CollaborationError && error.code === 'carry')
            return { state: 'blocked', problems: error.details['problems'] as CarryProblem[] };
          throw error;
        }
      );
      this.tasks.ledger.write(open.context, current => ({ ...current!, mergedMove: outcome }));
      if (outcome.state === 'moved') this.dropUploadRequests(branchId);
      return outcome;
    } finally {
      if (away) await this.switchBranch(origin && origin.nameSource !== 'unnamed' ? origin.context.taskId : null);
      this.changed();
    }
  }
  /**
   * 逐项选择后搬到新分支的第一段（ADMIN-US-256 AC#7）：已合并分支上的修改整批搬不动（ADMIN-US-235 的 `blocked`）时由需要处理里的条目发起。
   * 前置同 {@link CollaborationController.moveMerged}：有未保存的输入时拦下；本机主干要先拉取到最新（↓N 的主干部分为 0，否则 `behind`；
   * 离线读不到时 `offline`）；这条分支上没传完的上传先按原幂等键确认结果。只读：切过去读三方、回到原来的位置，不改位置、不写本机记录，
   * 在冲突处理里取消即零变化；不发云端命令。
   *
   * @param branchId - 已合并的分支
   * @returns 搬动计划：三方内容、冲突与要搬的项数
   */
  async prepareMergedMove(branchId: string): Promise<MergedMovePlan> {
    const context = await this.mergedMoveContext(branchId);
    const schema = await this.loadSchema();
    return this.current(this.tasks.prepareMergedMove(context, { schema }));
  }
  /**
   * 逐项选择后搬到新分支的第二段（ADMIN-US-256 AC#7）：前置同第一段（确认之前主干在云端又前进了时同样 `behind`，要以最新主干为起点）；按所选
   * 把修改写到一条以本机主干头为起点、仅在此设备、名为「原分支名（合并后的修改）」的新分支（与我的分支重名时加序号），已合并分支上放弃这些
   * 修改，本机记录记为已搬走且已关闭（条目随之消失）。这条分支原来是当前分支时停到新分支上，不是时位置不变。不发云端命令、不登记接替：
   * 已合并的分支与它的变更请求不变。`changed`（确认之前这条分支或本机主干变了）由调用方重算后带着选择回到冲突处理。
   *
   * @param plan - 第一段的搬动计划
   * @param resolutions - 冲突处理面板交出的选择（没有冲突时为空）
   * @returns 去向（已搬走且已关闭）
   */
  async applyMergedMove(
    plan: MergedMovePlan,
    resolutions: readonly Resolution[]
  ): Promise<Extract<MergedMove, { state: 'moved' }>> {
    const context = await this.mergedMoveContext(plan.taskId);
    const schema = await this.loadSchema();
    const name = this.freeName(tx('{v0}（合并后的修改）', { v0: plan.name }));
    const others = this.ownBranchNames();
    try {
      const moved = await this.current(
        this.tasks.applyMergedMove(context, plan, { schema, resolutions, name, others })
      );
      if (moved.view) this.task = moved.view;
      return moved.move;
    } finally {
      this.changed();
    }
  }
  /**
   * 我在这个工作台里已合并的本机分支（ADMIN-US-235）：本机记录里的、团队页里名下有已合并变更请求的分支，连同那条变更请求；一键合并到
   * 主干的结果还没确认的不算。需要处理里的 `merged` 条目据它现算。
   */
  mergedBranches(): MergedBranch[] {
    const scope = this.pendingScope();
    const prs = this.snapshot?.prs ?? [];
    if (!scope) return [];
    const merging = this.pendingRequests().filter(request => request.type === 'merge_branch');
    return this.tasks.ledger.list(scope.userId).flatMap(entry => {
      const here = entry.context.teamId === scope.teamId && entry.context.appId === scope.appId;
      const pr = prs.find(item => item.taskId === entry.context.taskId && item.status === 'merged');
      const pending = merging.some(request => request.branchId === entry.context.taskId);
      return here && pr && !pending ? [{ entry, pr }] : [];
    });
  }
  /**
   * 放弃已合并分支上的未推送修改（ADMIN-US-235 AC#4）：不是平台的放弃——已合并的分支是终态，本机记录把它标为「修改已放弃」，这些修改
   * 不再计入任何分支的 ↑N；当前位置是它时回到「主干」。原分支连同它的工作树与本机版本留在库里，由 ADMIN-US-253 清理。
   *
   * 先离开再归零：离开时按库里此刻的修改记条数（{@link TeamTasks.trunk}），修改还留在库里，先归零就又被记回来。离不开（另一个标签页
   * 占着）时什么都不标。
   * @param branchId - 已合并的分支
   */
  async discardMerged(branchId: string): Promise<void> {
    this.assertSaved();
    this.assertCopyCurrent();
    const scope = this.pendingScope();
    demand(scope, 'locked', '先进入工作台');
    const context = { ...scope, taskId: branchId };
    demand(this.tasks.ledger.read(context) && this.branchMerged(branchId), 'missing', '分支不存在');
    if (this.task?.context.taskId === branchId) await this.switchBranch(null);
    this.tasks.ledger.write(context, current => ({
      ...current!,
      mergedMove: { state: 'discarded' },
      ...nothingUnpushed
    }));
    this.changed();
  }
  /**
   * 关闭已合并分支的条目（ADMIN-US-235 AC#3）：修改已搬走时记下已关闭，条目随之消失。
   * @param branchId - 已合并的分支
   */
  dismissMerged(branchId: string): void {
    const scope = this.pendingScope();
    demand(scope, 'locked', '先进入工作台');
    const context = { ...scope, taskId: branchId };
    const move = this.tasks.ledger.read(context)?.mergedMove;
    demand(move?.state === 'moved', 'missing', '没有可以关闭的条目');
    this.tasks.ledger.write(context, current => ({ ...current!, mergedMove: { ...move, dismissed: true } }));
    this.changed();
  }
  /** 给当前分支改名（只对仅在此设备的分支，ADMIN-US-249 AC#4）：不发云端请求。 */
  async renameBranch(name: string): Promise<void> {
    demand(this.task && this.user, 'missing', '先打开分支');
    const open = this.task;
    const others = this.ownBranchNames();
    const view = await this.current(this.tasks.rename(open.context, name, others));
    if (this.task?.context.taskId !== open.context.taskId) return;
    this.task = view;
    this.changed();
  }
  /** 此设备有没有完成过这个空间的首次载入（ADMIN-US-237）：离线时只有完成过的空间能进入。 */
  spaceLoadedOnDevice(space: SpaceKey): boolean {
    return !!this.user && this.tasks.ledger.spaceLoaded({ userId: this.user.id, ...pick(space) });
  }
  /**
   * 离线进入工作台（ADMIN-US-237 AC#5）：此设备完成过它的首次载入时打开它的团队库，不访问网络，实体页按本机库浏览；
   * 库里当前的分支承载本人一个离线可继续的分支时回到它。工作台名取在线进入时记下的（本机记录），没有时用团队标识。
   * 从没完成过首次载入时抛出 `offline`（首次进入需要联网）。不加入实时频道（离开上一个工作台的），恢复联网读到团队页时
   * 由 {@link CollaborationController.reconnect} 加入。打开团队库期间（排在另一个标签页的空间锁后面、打开本机库）网络已经回来、
   * 恢复联网时还没有工作台可读的，进入完成时读团队页、加入实时频道（ADMIN-US-252 AC#3）。
   */
  async enterSpaceOffline(space: SpaceKey): Promise<void> {
    this.assertSaved();
    demand(this.user, 'locked', '请联网验证身份后再打开工作台里的修改');
    const user = this.user;
    demand(this.spaceLoadedOnDevice(space), 'offline', '首次进入需要联网');
    const epoch = ++this.generation;
    this.feed?.stop();
    this.closeTask();
    this.snapshot = null;
    this.resetContents();
    const remembered = this.tasks.ledger.workbench(user.id);
    const workspace = {
      ...pick(space),
      name: remembered && sameSpace(remembered, space) ? remembered.name : space.teamId
    };
    await this.current(this.tasks.enterSpace({ userId: user.id, ...pick(space) }, this.download(workspace)), epoch);
    this.workspace = workspace;
    this.changed();
    // 续做完中断的「搬到新分支」时同样登记误写条目已解决（ADMIN-US-236）：恢复联网只重读团队页、不再定位置，这里不取就要等到下次定位置
    this.showTask(
      await this.current(this.locateResolvingMirror({ userId: user.id, ...pick(space) }, { verified: false }), epoch)
    );
    if (this.online) await this.refresh();
  }
  /** 重读打开着的任务的状态（工作树、本机提交与同步元数据）；读取期间换了任务就丢弃结果。 */
  async refreshTask(): Promise<void> {
    const open = this.task;
    if (!open) return;
    const epoch = this.generation;
    const view = await this.current(this.tasks.view(open.context), epoch);
    if (this.task?.context.taskId !== open.context.taskId) return;
    this.task = view;
    this.changed();
  }
  /**
   * 打开着的任务的待确认上传是否已超过自动重试期限（比服务端回执保留期早一天）：服务端可能已清理回执，
   * 推送时先核对远端任务头，确认不了就交给用户在「我的修改」页看到提示之后再推送（ADMIN-US-229）。
   */
  uploadExpired(): boolean {
    const first = this.task?.uploads[0];
    return !!first && retryWindowPassed(first.createdAt);
  }
  /**
   * 把本机提交另存为新任务并打开（ADMIN-US-206 AC#9）：先把已保存的改动形成提交，再以远端头为分叉起点发出 `fork` 命令；
   * 新任务在本机从原任务分支的头另起一条分支。原任务与 PR 保持原远端版本，之后可以拉取远端版本跟随它。
   *
   * 这条分支上结果不确定的请求在存版本之前先核对（D-29）。版本已另存出去、之后又有修改的分支不能再另存：服务端不收别的分支的版本，而修改
   * 存成版本之后也带不走了；提示改用「把这些修改带到新分支」（ADMIN-US-273）。
   *
   * 存成版本之后先重读分支状态、告诉其他标签页，再发命令：命令没有成功时修改留在本机版本里，仍显示为没推送、可以再点一次另存。
   *
   * 有服务端不收的文本时在存版本之前拒绝（`limit`）；旧应用已经存进版本的先放回工作树（{@link CollaborationController.reopenRefused}）再核对。
   * 放回时云端头之后的版本都看，不等结果没确认的那一批：另存从云端头起带走全部版本，分叉之后那一批也不会再被接受。
   */
  async fork(name: string): Promise<void> {
    this.assertSaved();
    // 副本已由更新的应用打开过：切不到新分支，先拒绝，不让云端多出一条
    this.assertCopyCurrent();
    demand(this.task, 'missing', '先打开分支');
    const { taskId } = this.task.context;
    await this.current(this.reconcileBranch(taskId));
    const original = this.task;
    const { forkArchive } = original;
    demand(!forkArchive, 'state', forkArchive?.head === original.localHead ? forkedAlready : forkedPartly);
    await this.reopenRefused(original.context, { whole: true });
    await this.current(this.tasks.commit(original.context, original.name, this.schema()));
    await this.refreshTask();
    this.tasks.announceChange();
    const plan = await this.current(this.tasks.forkPlan(original.context));
    const id = crypto.randomUUID();
    await this.run({ type: 'fork', id, name, taskId, ...plan });
    await this.landFork(original.context, { taskId, id, name, head: plan.commits.at(-1)!.commitId });
  }
  /**
   * 把修改搬到更新后的分支的第一段（ADMIN-US-256 步骤三，AC#4）：这条分支已在另一台设备更新、此设备上还有修改时由需要处理里的
   * `succeeded` 条目发起。只对当前分支（不是时 `state`）；要联网（接替分支要从云端取回）；入口经功能权限表判定（`push`：搬过去的修改
   * 之后要推送）；这条分支上结果不确定的请求先按原幂等键核对（D-29）；沿接替关系走到头的那条已合并时拒绝（`state`，写明另存为新分支）。
   * 只读：接替分支导入到临时分支、读完即删，取消时零变化。
   *
   * @param branchId - 已被接替的原分支
   * @returns 搬动计划：三方内容、冲突与要搬的项数
   */
  async prepareMoveToSuccessor(branchId: string): Promise<SuccessorMovePlan> {
    this.assertSaved();
    const open = this.task;
    const workspace = this.workspace;
    demand(open && workspace && open.context.taskId === branchId, 'state', '先切到这条分支，再把修改搬到更新后的分支');
    demand(this.online, 'offline', offlineBlocked);
    demand(this.feature('push').state === 'available', 'forbidden', '没有编辑权，不能把修改搬到更新后的分支');
    await this.current(this.reconcileBranch(branchId));
    const successor = this.successorOf(branchId);
    demand(successor, 'state', '这条分支没有在另一台设备更新');
    demand(!this.branchMerged(successor.id), 'state', '更新后的分支已经合并：把修改另存为新分支');
    const schema = await this.loadSchema();
    const download = this.download(workspace);
    return this.current(this.tasks.prepareMoveToSuccessor(open.context, successor, { download, schema }));
  }
  /**
   * 把修改搬到更新后的分支的第二段（ADMIN-US-256 步骤三，AC#4）：核对、取回接替分支并按所选写入，原分支的本机记录与平台分支删除，当前分支
   * 改为接替分支（修改未推送）。`changed`（确认之前这条分支或接替分支变了）由调用方重算后带着选择回到冲突处理。
   *
   * @param plan - 第一段的搬动计划
   * @param resolutions - 冲突处理面板交出的选择（没有冲突时为空）
   * @returns 搬过去的修改项数与接替分支的名称
   */
  async applyMoveToSuccessor(
    plan: SuccessorMovePlan,
    resolutions: readonly Resolution[]
  ): Promise<{ readonly count: number; readonly name: string }> {
    this.assertSaved();
    const open = this.task;
    const workspace = this.workspace;
    demand(
      open && workspace && open.context.taskId === plan.taskId,
      'stale',
      '当前分支已变化，请重新把修改搬到更新后的分支'
    );
    demand(this.online, 'offline', offlineBlocked);
    demand(this.feature('push').state === 'available', 'forbidden', '没有编辑权，不能把修改搬到更新后的分支');
    await this.current(this.reconcileBranch(plan.taskId));
    const schema = await this.loadSchema();
    const download = this.download(workspace);
    const moved = await this.current(
      this.tasks.applyMoveToSuccessor(open.context, plan, { download, schema, resolutions })
    );
    this.task = moved.view;
    this.changed();
    return { count: moved.count, name: moved.view.name };
  }
  /**
   * 更新分支的第一段（ADMIN-US-256）：有未保存的输入时拦下（`unsaved`）；入口经功能权限表判定（{@link updateFeature}，需要 edit，分支
   * 本来就是我的）；这条分支上结果不确定的请求先按原幂等键核对（D-29）；已推送的分支离线时拒绝（`offline`，更新要一并推送），
   * 仅在此设备的分支离线照常、只用此设备已有的主干版本。在线时第一段先取回云端主干（不计一轮拉取）。
   *
   * @returns 更新计划：三方内容、冲突与确认框要写明的几项
   */
  async prepareUpdate(): Promise<UpdatePlan> {
    this.assertSaved();
    const open = this.task;
    const workspace = this.workspace;
    demand(open && workspace, 'missing', '先打开分支');
    demand(this.feature(updateFeature).state === 'available', 'forbidden', '没有编辑权，不能更新分支');
    demand(!open.registered || this.online, 'offline', offlineBlocked);
    await this.current(this.reconcileBranch(open.context.taskId));
    // 核对查到上一次更新分支已经生效：已改指并停到接替分支上（核对时已写明），原分支不再更新（服务端也会按已被接替拒绝），这次到此为止
    demand(this.task?.context.taskId === open.context.taskId, 'cancelled', '上一次的更新分支已经生效');
    const schema = await this.loadSchema();
    const download = this.online ? this.download(workspace) : null;
    return this.current(this.tasks.prepareUpdate(open.context, { download, schema }));
  }
  /**
   * 更新分支的第二段（ADMIN-US-256）：核对、按所选重放；已推送的分支存成一个版本并经命令队列发出接替登记（先查原幂等键的回执；结果不确定
   * 时写下待确认记录，只存幂等键、新分支标识与版本范围）。完成后重读工作台，当前分支改为更新后的那条。定向检查不通过（`update-check`）
   * 不算失败：交回被拒的结果、逐项写明，分支与修改都不变。其余失败原样抛出：`changed`（确认之前分支或主干变了，调用方重算后回到冲突
   * 处理）、`diverged`（另一台设备此间推送过）、其余明确拒绝与结果不确定。
   *
   * @param plan - 第一段的更新计划
   * @param resolutions - 冲突处理面板交出的选择
   * @returns 结果提示的内容（{@link BranchUpdateResult}）
   */
  async applyUpdate(plan: UpdatePlan, resolutions: readonly Resolution[]): Promise<BranchUpdateResult> {
    this.assertSaved();
    const open = this.task;
    demand(open && open.context.taskId === plan.taskId, 'stale', '当前分支已变化，请重新更新');
    demand(this.feature(updateFeature).state === 'available', 'forbidden', '没有编辑权，不能更新分支');
    demand(plan.kind === 'local' || this.online, 'offline', offlineBlocked);
    const schema = await this.loadSchema();
    const send =
      plan.kind === 'pushed' ?
        (command: SuccessionCommand, operationId: string) => this.sendSuccession(command, operationId)
      : undefined;
    const base = {
      kind: plan.kind,
      branch: plan.name,
      versions: plan.mainVersions,
      offline: plan.offline,
      fetched: plan.fetched?.versions.length ?? 0
    };
    let result: BranchUpdateResult;
    try {
      const applied = await this.current(this.tasks.applyUpdate(open.context, plan, { schema, resolutions, send }));
      this.task = applied.view;
      result = {
        ...base,
        outcome: 'done',
        empty: !applied.merge.changes.length,
        priorTaskId: plan.kind === 'pushed' ? plan.taskId : null,
        problems: []
      };
    } catch (error) {
      if (!(error instanceof CollaborationError) || error.code !== 'update-check') throw error;
      const problems = (error.details?.['problems'] ?? []) as readonly UpdateProblem[];
      result = { ...base, outcome: 'refused', empty: false, priorTaskId: null, problems };
    }
    if (result.outcome === 'done' && plan.kind === 'pushed') await this.current(this.refresh(true));
    this.changed();
    return result;
  }
  /**
   * 放弃本机修改并跟上（ADMIN-US-232 AC#3）：纯本机动作，不发任何变更命令。在云端已确认的头处另起本机分支、切过去、导入云端
   * 新版本，本机分支记录改指新分支并清掉这条分支的待确认上传；原本机分支随即清理。要下载云端版本，离线不可用；这条分支上结果
   * 不确定的请求先按原幂等键核对（D-29），已生效的推送随云端头一并跟上。已被接受、本机却落不了地的另存不挡住它：修改已在云端的新分支上，
   * 放弃之后没有可落地的，记录随之撤下。
   */
  async discardAndFollow(): Promise<void> {
    this.assertSaved();
    demand(this.task && this.workspace, 'missing', '先打开分支');
    this.assertCopyCurrent();
    demand(this.online, 'offline', offlineBlocked);
    const context = this.task.context;
    const unlanded = await this.current(this.reconcileForks(context.taskId));
    const epoch = this.generation;
    await this.current(this.refresh(), epoch);
    const view = await this.current(this.tasks.follow(context, this.download(this.workspace)), epoch);
    this.task = view;
    this.dropLanded(unlanded);
    this.notify('已放弃本机修改，这条分支已跟上云端', 'success');
    this.changed();
  }
  /**
   * 放弃当前分支的全部未推送修改（ADMIN-US-233 权限变化条目上的「放弃修改」）：工作树里的修改连同已存成、云端未确认的版本一起
   * 放弃，在云端已确认的头处另起本机分支（不下载，离线可做），名称按修改清零规则处理（ADMIN-US-249）。在线时这条分支上结果不确定的
   * 请求先按原幂等键核对（D-29），已生效的不再算未推送；其他分支上的修改不受影响。已被接受、本机却落不了地的另存同
   * {@link CollaborationController.discardAndFollow}。
   */
  async discardUnpushed(): Promise<void> {
    this.assertSaved();
    demand(this.task, 'missing', '先打开分支');
    this.assertCopyCurrent();
    const context = this.task.context;
    const unlanded = await this.current(this.reconcileForks(context.taskId));
    this.task = await this.current(this.tasks.discardUnpushed(context));
    this.dropLanded(unlanded);
    await this.settleName();
    this.notify('已放弃这条分支上未推送的修改', 'success');
    this.changed();
  }
  /**
   * 这份分支状态还作不作数：打开着的仍是同一条分支，本机记录也还指向同一条平台分支、同一个云端头。跟上云端、放弃修改之后
   * {@link CollaborationController.task} 要过一会儿才换成新的，另一个标签页做的更晚，其间照它读到的不是这条分支此刻的修改。
   *
   * 各标签页共用一个团队库，平台只读库此刻所在的分支：另一个标签页切走、本页有未保存的输入而没跟过去时，读到的是那边的修改。
   *
   * @param view - 开始读时打开着的分支；没有打开分支时为 null
   * @param readFrom - 实际读到的是哪条平台分支；没有读库时为 undefined
   */
  stillAt(view: TaskView | null, readFrom: string | undefined): boolean {
    if (this.task?.context.taskId !== view?.context.taskId || view?.branchId !== readFrom) return false;
    const entry = view && this.tasks.ledger.read(view.context);
    return !entry || (entry.branchId === view.branchId && entry.remoteHead === view.remoteHead);
  }
  /**
   * 把当前分支此刻的未推送记录数（↑N）记进它的本机记录（ADMIN-US-234）：退出确认与「此设备上的数据」只读本机记录，不打开团队库。
   * 没有打开分支、或本机记录里没有这条时什么都不做。
   *
   * @param count - 内核重算出的 ↑N
   * @param saved - 其中不在待确认上传里的记录数：推送待确认期间记下，离开这条分支之后回执查到已被接受时 ↑N 只剩它（ADMIN-US-272 AC#4）
   */
  recordUnpushed(count: number, saved: number): void {
    if (this.task) this.tasks.record({ context: this.task.context, unpushed: count, saved });
  }
  /** 放弃草稿（ADMIN-US-221 AC#3）：工作树退回任务头，业务表一起退回，列表与表单随即读到任务头的数据。 */
  async discardDraft(): Promise<void> {
    this.assertSaved();
    demand(this.task, 'missing', '先打开分支');
    this.assertCopyCurrent();
    const context = this.task.context;
    await this.current(this.tasks.discard(context));
    await this.refreshTask();
    await this.settleName();
    this.notify('已放弃修改，分支回到上一个版本', 'success');
    this.changed();
  }
  /**
   * 修改清零（ADMIN-US-249 AC#5～#7）：系统起名、没登记的当前分支没有修改也没有版本时回到「主干」位置；放弃修改之后与 ↑N 重算为 0
   * 时调用（实体页的撤销不经写入事件，由内核的重算发现）。
   */
  async settleName(): Promise<void> {
    const open = this.task;
    if (!open || open.nameSource !== 'system' || open.registered) return;
    const view = await this.current(this.tasks.settleName(open.context));
    if (this.task?.context.taskId !== open.context.taskId || view.nameSource === open.nameSource) return;
    this.task = view;
    this.changed();
  }
  /**
   * 恢复到主干上的某个版本（ADMIN-US-258 步骤三，接替 ADMIN-US-213 AC#4 的落点）：纯本机，全程不发云端请求，离线可用。先判编辑权（授权快照，
   * C08）与未保存输入，再在本机主干头建一条新分支、把业务表恢复成目标版本的数据（`TeamTasks.restoreAt()`），差异成为它上面的未推送修改；
   * 新分支仅在此设备、系统起名「恢复到 〈版本标题〉」，重名时加序号。主干头、当前分支与历史都不动，不会自动推送。没有可恢复的改动或被平台
   * 拒绝时零变化，按成因提示（`restore`，`details.reason`）。
   *
   * @param commitId - 主干上的目标版本
   * @param title - 目标版本在时间线上的标题（`versionLabel()` 的 `text`）
   * @returns 新分支的名称与恢复的修改条数
   */
  async restoreVersion(commitId: string, title: string): Promise<{ readonly name: string; readonly restored: number }> {
    this.assertSaved();
    demand(this.feature('restore-version').state === 'available', 'forbidden', '没有编辑权限，不能恢复');
    demand(this.task && this.user && this.workspace, 'missing', '先打开分支');
    this.assertCopyCurrent();
    const open = this.task;
    const others = (this.snapshot?.tasks ?? []).filter(task => task.ownerId === this.user?.id).map(task => task.name);
    const epoch = this.generation;
    const outcome = await this.current(
      this.tasks.restoreAt(open.context, commitId, tx('恢复到 {v0}', { v0: title }), others),
      epoch
    );
    if (!outcome.ok)
      throw new CollaborationError('restore', restoreRejections[outcome.reason], { reason: outcome.reason });
    this.showTask(outcome.view);
    this.notify(
      tx('已恢复到新分支「{v0}」：{v1} 项修改，下一步是推送', { v0: outcome.view.name, v1: outcome.restored }),
      'success'
    );
    this.changed();
    return { name: outcome.view.name, restored: outcome.restored };
  }
  /** 退出账号：先锁定本机草稿，再经全局会话通知其他页面并清除本机会话。 */
  async logout(): Promise<void> {
    this.assertSaved();
    await this.lock();
    await this.session.logout();
  }
  /**
   * 锁定会话（身份不再成立：退出、会话失效、换了账号）：离开实时频道，清空账号、团队状态与上一个账号留下的提示，
   * 锁定本机任务并关闭团队库（编辑界面先卸载，之后才关库）。团队库里的已保存改动与提交保留，联网重新验证后可再打开。
   */
  async lock(): Promise<void> {
    this.feed?.stop();
    this.generation++;
    this.authGeneration++;
    this.notify('');
    this.clearDrafts();
    this.user = null;
    this.snapshot = null;
    this.resetContents();
    this.closeTask();
    this.workspace = null;
    this.offlineDrafts = [];
    this.workspaces = [];
    this.directoryLoaded = false;
    this.sessions = [];
    this.signals = [];
    this.prIds = [];
    this.taskIds = [];
    this.presenceTaskIds = [];
    this.live = false;
    this.changed();
    await this.tasks.logout();
  }
  /**
   * 锁定团队上下文（团队访问被撤销或越权：`forbidden`、`locked`）：离开实时频道、关闭任务与团队库、清空团队状态并锁定本机草稿，
   * 账号保持登录，界面到无权访问页。草稿要等联网验证身份与权限之后重新打开才解锁。
   */
  async lockTeam(revoked = false, directory?: WorkspaceEntry[]): Promise<void> {
    const user = this.user;
    const left = this.workspace ?? (revoked ? this.cachedWorkbench() : null);
    this.feed?.stop();
    this.generation++;
    this.snapshot = null;
    this.resetContents();
    this.closeTask();
    this.workspace = null;
    // 被移出工作台：在重读工作台清单之前先把它从可访问的清单里去掉，界面随即到无权访问页，不再按地址重新进入它
    if (revoked && left) {
      this.authGeneration++;
      this.workspaces = (directory ?? this.workspaces).filter(entry => !sameSpace(entry, left));
      this.directoryLoaded = true;
    }
    this.offlineDrafts = [];
    this.sessions = [];
    this.signals = [];
    this.prIds = [];
    this.taskIds = [];
    this.presenceTaskIds = [];
    this.live = false;
    this.changed();
    await this.tasks.logout();
    if (!user) return;
    await this.tasks.login(user.id);
    if (!navigator.onLine || directory) return;
    const epoch = this.generation;
    try {
      const workspaces = await this.reader.workspaces();
      if (epoch === this.generation) {
        this.workspaces = workspaces;
        this.directoryLoaded = true;
      }
    } catch (error) {
      this.notify(error instanceof Error ? error.message : '操作失败', 'error');
    }
    this.changed();
  }
  /**
   * 统一处理失败：上下文切换造成的取消静默忽略；会话失效（`unauthenticated`）时全局会话退出、本页锁定；被移出（`revoked`）锁定
   * 工作台上下文，账号保持登录；越权（`forbidden`、`locked`）先重读工作台与授权快照，仍能读到就留在工作台按新角色重算（降权，
   * ADMIN-US-233），读不到才锁定；其余显示为提示。
   */
  async failure(error: unknown): Promise<void> {
    if (error instanceof CollaborationError && error.code === 'cancelled') return;
    // 本机副本问题（ADMIN-US-236）：登记条目、误写起遮罩；提示是词条原文，平台的英文消息不进提示与技术详情
    const fault = localCopyOf(error);
    if (fault) {
      await this.noteLocalCopy(fault);
      this.notify(localCopyError(fault).message, 'error');
      return this.changed();
    }
    if (error instanceof CollaborationError && error.code === 'unauthenticated') {
      this.session.signOut();
      await this.lock();
    } else if (error instanceof CollaborationError && error.code === 'revoked') await this.lockTeam(true);
    else if (error instanceof CollaborationError && (error.code === 'forbidden' || error.code === 'locked'))
      await this.recheckAccess();
    const readable = readableError(error, this.schema());
    this.notifyFailure(readable.message, readable);
    this.changed();
  }
  /** 点常驻提示的「知道了」。 */
  /**
   * 已合并的遮罩上的动作（ADMIN-US-235 AC#2）：记下这条分支已确认，撤遮罩；之后这台设备不再为它起遮罩。「拉取」由调用方随后经同步
   * 工作台内核发起（与同步按钮的拉取是同一轮）。
   */
  acknowledgeMergedGate(): void {
    const gate = this.gate;
    if (gate?.reason !== 'merged') return;
    this.acknowledgeMerged(gate.branchId);
    this.gate = null;
    this.changed();
  }
  /**
   * `archived` 遮罩上的动作（ADMIN-US-253 AC#15）：记下这条分支在这台设备上已起过遮罩，撤遮罩；「去分支页恢复」由调用方随后导航。
   */
  acknowledgeArchivedGate(): void {
    const gate = this.gate;
    if (gate?.reason !== 'archived') return;
    const scope = this.pendingScope();
    const context = scope && { ...scope, taskId: gate.branchId };
    if (context && this.tasks.ledger.read(context))
      this.tasks.ledger.write(context, current => ({ ...current!, archivedSeen: true }));
    this.gate = null;
    this.changed();
  }
  dismissFollowed(): void {
    this.followed = null;
    this.changed();
  }
  /**
   * 另一个标签页换了位置、本页有未保存的输入时的两个出路（ADMIN-US-250 AC#2）：`back` 把库切回本页的分支，`follow` 放弃输入
   * 并跟随（调用方已二次确认并让编辑界面放弃了输入）。切回本身是一次激活：用户明确选了回到表单打开时的这条分支，打开着的表单按切回
   * 之后的激活次数重新记下预期分支，保存计入这条分支；没有这一步的往返切换照样被写入前置条件拒绝（AC#8、C13）。
   */
  async resolveMoved(choice: 'back' | 'follow'): Promise<void> {
    const open = this.task;
    demand(this.gate?.reason === 'moved' && open && this.user && this.workspace, 'missing', '先打开分支');
    if (choice === 'back') {
      this.assertCopyCurrent();
      this.gate = null;
      this.showTask(await this.current(this.tasks.resume(open.context, { renewForms: true })));
      return;
    }
    this.unsavedInput = false;
    this.gate = null;
    await this.followSpace(undefined);
  }
  /** `misplaced` 遮罩的「知道了」（ADMIN-US-250 AC#9）：保存不回退，本页跟随到那次写入实际落在的分支。 */
  async resolveMisplaced(): Promise<void> {
    const gate = this.gate;
    demand(gate?.reason === 'misplaced', 'missing', '先打开分支');
    this.gate = null;
    await this.followSpace(gate.branchId);
  }
  /**
   * 取走待登记的「本机副本需要修复」（ADMIN-US-236）：同步工作台内核随 `change` 取走，`found` 与需要处理存储里同一标识的那条经
   * `mergeLocalCopyItem()` 合并后登记，`resolved` 移除那一条。取走即清空；同一条目的多次登记已在这里合并；换了工作台时之前的登记作废。
   * @returns 待登记的条目与已解决的条目标识
   */
  takeLocalCopyReports(): LocalCopyReport[] {
    const reports = this.localCopyScope() === this.localCopySpace ? [...this.localCopyReports.values()] : [];
    this.localCopyReports.clear();
    return reports;
  }
  /**
   * 轻修复「搬到新分支」（ADMIN-US-236 AC#2）：`mirror-dirty` 遮罩与需要处理条目上的同一个命令（调用方已确认）。主干镜像上的本机修改
   * 原地搬到一条新分支（找回、系统起名、仅在此设备），回到本页打开着的分支或拉取前的位置（读到过团队页即身份联网确认过，本会话没打开
   * 过的分支也能回去；离线进入、还没读到时只回到本会话打开过的）；全程本机、不下载，离线可做。编辑界面先卸载
   * （期间库要切到新分支再回去），本页未保存的输入随之放弃（确认框已写明）。完成后撤遮罩、误写条目已解决；没做完时内核已撤回（零变化），
   * 本页重新定位置——镜像上仍有修改就照旧起遮罩——再把原因交给调用方。
   * @param name - 新分支的名称（「找回 〈日期时间〉」）；与我已有的分支重名时内核在末尾加序号
   * @returns 结束时的位置、搬走的条数与新分支的名称
   */
  async moveMirror(name: string): Promise<MirrorMoved> {
    const user = this.user;
    const workspace = this.workspace;
    demand(user && workspace, 'missing', '先进入工作台');
    demand(this.tasks.repairable, 'unsupported', repairStoreMissing);
    const schema = await this.current(this.loadSchema());
    const scope = { userId: user.id, ...pick(workspace) };
    const origin = this.task?.branchId;
    // 身份联网确认过（同进入时的定位置）：读到过团队页；离线进入、还没联网读到时为 false。搬完停到的位置按确认用的读取发出之前的
    // 锁定戳解锁（契约 C01 修订第 ⑥ 项）
    const verified = this.snapshot !== null;
    const lockStamp = this.confirmedStamp(scope);
    this.unsavedInput = false;
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    let moved: MirrorMoved;
    try {
      moved = await this.current(this.tasks.moveMirror(scope, { schema, name, origin, verified, lockStamp }), epoch);
    } catch (error) {
      if (epoch === this.generation) await this.relocate();
      throw error;
    }
    this.gate = null;
    this.queueLocalCopy({ type: 'resolved', id: 'local-copy:mirror' });
    this.showTask(moved.view);
    return moved;
  }
  /**
   * 开始一次「重新载入本机副本」（ADMIN-US-236 步骤二）：修复对话框据交回的流程逐步执行——导出、预检、移除并重新载入、放回、核对清单。
   * 本页有未保存的输入时不开始（导出要切换分支，编辑界面先卸载）；停用时（{@link reloadBlocked}）按原因拒绝。全程不发出云端变更命令。
   * @returns 重修复的流程（绑定当前工作台）
   */
  reloadCopy(): LocalCopyReload {
    this.assertSaved();
    const user = this.user;
    const workspace = this.workspace;
    demand(user && workspace, 'missing', '先进入工作台');
    const blocked = this.reloadBlocked;
    if (blocked) throw new CollaborationError('unsupported', blocked);
    const repairs = this.tasks.repairStore!;
    const scope = { userId: user.id, ...pick(workspace) };
    const schema = () => this.loadSchema();
    return new LocalCopyReload({
      store: {
        get: () => repairs.get(scope),
        put: value => repairs.put(scope, value),
        delete: () => repairs.delete(scope)
      },
      exportBranches: () => this.exportForReload(scope),
      download: lists => this.downloadUnpushed(lists, this.schema()),
      precheck: () => this.reloadPrecheck(workspace, user.id),
      canEdit: () => spaceFeatureState('write', snapshotGrants(this.tasks.database)).state === 'available',
      remove: () => this.removeForReload(scope),
      reload: progress =>
        this.tasks.enterSpace(scope, this.download(workspace), p => progress(p.loaded, p.total)).then(() => undefined),
      plan: async (branch, abandoned) =>
        this.tasks.planReload(scope, branch, {
          schema: await schema(),
          download: this.download(workspace),
          abandoned,
          lockStamp: this.confirmedStamp(scope)
        }),
      write: async (branch, changes) => this.tasks.writeReload(scope, branch, changes, await schema()),
      finish: origin => this.finishReload(scope, origin)
    });
  }
  /**
   * 另一个标签页开始重新载入本机副本（ADMIN-US-236 AC#8，账号通道里带 `hold` 的关库请求）：卸载编辑界面、关库，显示「另一个标签页正在
   * 修复本机副本」的遮罩；不离开工作台，也不按地址重新进入。修复完成的通知到达时不刷新即重开（{@link keepCopy}）。未保存的输入在开始之前
   * 已经询问过，这里直接关。
   */
  async holdForRepair(): Promise<void> {
    this.repairHeld = true;
    this.closeTask();
    this.unsavedInput = false;
    this.gate = { reason: 'busy', operation: 'repair', remote: true, startedAt: Date.now() };
    this.changed();
    await this.tasks.release();
  }
  /** 此设备当前空间的本机主干头（ADMIN-US-230）；没进入空间或没记下时为 null。 */
  localMainHead(): string | null {
    const user = this.user;
    const workspace = this.workspace;
    return user && workspace ? this.tasks.ledger.mainHead({ userId: user.id, ...pick(workspace) }) : null;
  }
  /**
   * ↓N 的主干部分（ADMIN-US-230）：云端主干头沿第一父链走到本机主干头之间的版本数，最多数到 100；离线、还没进入空间或此设备没记下本机
   * 主干头时为 null（未知）。搬到新分支（ADMIN-US-235）只看它：当前分支在云端领先的版本、已被接替时接替分支的版本（ADMIN-US-256）都与
   * 本机主干是否最新无关，拉取也不一定带得过来。只读。
   */
  async pendingMain(): Promise<number | null> {
    const workspace = this.workspace;
    const data = this.snapshot;
    if (!this.user || !workspace || !data || !this.online) return null;
    const local = this.localMainHead();
    if (!local) return null;
    return local === data.head ? 0 : this.mainBehind(workspace, data.head, local);
  }
  /**
   * 待拉取的版本数 ↓N（ADMIN-US-230）：云端主干头沿第一父链走到本机主干头之间的版本数，加上当前分支在云端领先本机的版本数（另一台
   * 设备推送的），不按作者排除，各自最多数到 100；当前分支已在另一台设备更新时分支部分换成最终接替分支自己的版本（ADMIN-US-256 步骤三）。
   * 离线、还没进入空间或此设备没记下本机主干头时为 null（未知）。只读，不落地任何版本。
   */
  async pendingPull(): Promise<number | null> {
    const workspace = this.workspace;
    const data = this.snapshot;
    const main = await this.pendingMain();
    if (main === null || !workspace || !data) return null;
    // 当前分支在云端领先本机的版本；云端头是本机自己的版本（推送已被接受、回执还没确认）时不算待拉取
    const task = this.task;
    // 当前分支已在另一台设备更新（ADMIN-US-256 步骤三，AC#4「拉取前 ↓N 增加」）：按沿接替关系走到头的那条计，主干部分加它自己的版本；此设备
    // 上有修改时同样计（拉取不跟过去、修改原样留着，那些版本要搬过去才到这台设备上，拉完 ↓N 仍在）。它已合并时只计主干（拉取回到主干）。
    // 此设备上没有内容时拉取会跟过去（或回到主干），跟过去本身至少算一项：接替分支没有自己的版本、主干也没有新版本时，拉取照样可点
    const successor = task && this.successorOf(task.context.taskId);
    if (successor) {
      const pending = this.branchMerged(successor.id) ? main : main + (await this.successorAhead(workspace, successor));
      return this.keepsContent(task.context) ? pending : Math.max(pending, 1);
    }
    const remote = task && data.tasks.find(item => item.id === task.context.taskId);
    const settled = !task || !remote || remote.head === task.remoteHead;
    if (settled || task.commits.some(commit => commit.id === remote.head)) return main;
    return main + (await this.remoteAhead(remote.head));
  }
  /**
   * 当前已登记分支在云端的落后数（ADMIN-US-252 AC#4、ADMIN-US-229 AC#4）：云端主干头沿第一父链回到分支起点经过的版本数，读
   * `admin_branch_overview`。不先拉取就推送之后，本机主干还停在离线时的版本，落后数只有云端算得出。
   * @returns 分支标识与落后数；没有打开着的已登记分支、或概览里没有它时为 null
   */
  async cloudBehind(): Promise<{ readonly taskId: string; readonly behind: number } | null> {
    const task = this.task;
    const workspace = this.workspace;
    if (!task || !workspace || !task.registered || task.nameSource === 'unnamed') return null;
    const taskId = task.context.taskId;
    const overview = (await this.reader.branchOverview(workspace, [taskId])).get(taskId);
    return overview ? { taskId, behind: overview.behind } : null;
  }
  /**
   * 当前分支在云端领先本机记录的版本数（ADMIN-US-230 的分叉说明）：云端分支头沿第一父链走到本机记下的远端头，最多数到 100。
   * @param head - 团队页里这条分支的云端头
   */
  async remoteAhead(head: string): Promise<number> {
    demand(this.task && this.workspace, 'missing', '先打开分支');
    if (head === this.task.remoteHead) return 0;
    const page = await this.reader.history(this.workspace, { head, until: this.task.remoteHead }, { limit: 100 });
    return page.commits.length;
  }
  /**
   * 拉取主干（ADMIN-US-230）：云端主干在本机主干头之后的版本落到本机；停在「主干」位置时随之看到新数据，停在分支上时修改原样保留。
   * @returns 这次拉取的摘要：落地的主干版本（新的在前）与记录的新增、修改、删除。
   */
  async pullMain(): Promise<PullSummary> {
    this.assertSaved();
    demand(this.task && this.workspace, 'missing', '先打开分支');
    const epoch = this.generation;
    // 拉取发出之前先核对当前分支上结果不确定的请求（D-29）：已生效的合并按成功落地一次，之后的拉取不重复落地；已生效的接替登记改指到
    // 接替分支，拉取随之在接替分支上做。已被接受、本机落不了地的另存不影响主干的落地，记录留着
    await this.current(this.reconcileForks(this.task.context.taskId), epoch);
    const open = this.task;
    demand(open, 'missing', '先打开分支');
    let landed: { summary: PullSummary; view: TaskView };
    try {
      landed = await this.current(this.tasks.pullMain(open.context, this.download(this.workspace)), epoch);
    } catch (error) {
      // 主干镜像上有本机修改（ADMIN-US-236 检测点 2、3）：内核停在镜像上没导入，起遮罩列出误写的记录
      const fault = localCopyOf(error);
      if (fault?.subkind === 'mirror') await this.noteLocalCopy(fault);
      throw error;
    }
    const { summary, view } = landed;
    if (this.task?.context.taskId === open.context.taskId) this.task = view;
    // 拉取不切换（US-332）：落地期间有保存写进了「主干」位置（遮罩下不得名），内核保留修改、不重建，这里补上保存即得名（ADMIN-US-249，同 showTask）
    if (this.task === view && view.nameSource === 'unnamed' && (view.saved > 0 || view.unpushed > 0))
      void this.afterWrite().catch(error => this.failure(error));
    await this.followMergedPull(view);
    await this.followSucceeded(view, epoch);
    this.changed();
    return summary;
  }
  /**
   * 把本机任务快进到远端最新版本（ADMIN-US-206 AC#6）：本机有已保存未提交、未同步或待确认的提交时拒绝，
   * 除非这些提交已另存为新任务；那时原任务从远端头另起一条分支跟随远端。
   */
  async fetchRemote(): Promise<void> {
    this.assertSaved();
    demand(this.task && this.workspace, 'missing', '先打开分支');
    const context = this.task.context;
    const workspace = this.workspace;
    const epoch = this.generation;
    await this.current(this.refresh(), epoch);
    demand(
      this.snapshot?.tasks.some(value => value.id === context.taskId),
      'missing',
      '分支不存在'
    );
    const view = await this.current(this.tasks.fastForward(context, this.download(workspace)), epoch);
    this.task = view;
    this.changed();
  }
  /**
   * 「我的修改」页底推送时存版本（ADMIN-US-229）：说明来自页底的说明框，捕获位是页面渲染清单时记下的。
   * @param checked - 同 {@link TeamTasks.commitConfirmed}
   * @returns `stale` 时调用方重读清单、让用户重新确认；`empty` 表示没有要存的修改（可能只剩上次没传完的版本）
   */
  async commitConfirmed(
    message: string,
    captured: TreeStatus,
    checked = false
  ): Promise<'committed' | 'stale' | 'empty'> {
    this.assertSaved();
    demand(this.task, 'missing', '先打开分支');
    const context = this.task.context;
    const viewEpoch = this.generation;
    const outcome = await this.current(
      this.tasks.commitConfirmed(context, message, captured, this.schema(), checked),
      viewEpoch
    );
    this.task = await this.current(this.tasks.view(context), viewEpoch);
    this.changed();
    return outcome.kind;
  }
  /**
   * 把本机已存成、云端尚未确认的版本逐批上传（ADMIN-US-229 推送的后半段）：先重试上次没传完的那一批，再取之后的版本。
   * 不再顺带存版本，也不在离线时排队——离线与没有修改由停用原因在入口拦下。
   * 要传的版本里有服务端不收的文本时不发，把修改放回工作树并以 `limit` 写明（{@link CollaborationController.reopenRefused}）。
   * @param confirmExpired - 用户已在页面上看到过期上传的提示、仍要推送（见 {@link CollaborationController.uploadExpired}）：按原幂等键与原版本发送
   * @param except - 正在重试的那次上传的幂等键（{@link CollaborationController.retryRequest}）：发出之前的核对不核对它自己——回执查不到
   * 就按「服务端没有收到」清掉，正要重发的记录在回复到达之前就没了。重发本身先查回执再发送，记录留到收到回复
   * @returns 这次传上去的版本里有几条记录；0 为一批也没发——另一个标签页、或这次发出前的核对已确认它们在云端
   */
  async uploadVersions(confirmExpired = false, except?: string): Promise<number> {
    this.assertSaved();
    demand(this.task && this.workspace && this.user, 'missing', '先打开分支');
    // 推送段（ADMIN-US-250）：另一个标签页在推送或在独占段里时按 running 拒绝；其他标签页的保存不挡
    const scope = { userId: this.user.id, ...pick(this.workspace) };
    // 进推送段之前先核对这条分支上结果不确定的请求（D-29）：核对里的落地（合并、另存）要自己的独占段
    await this.current(this.reconcileBranch(this.task.context.taskId, except));
    const reopened = await this.reopenRefused(this.task.context);
    if (reopened.kind === 'reopened') {
      const left = reopened.status.entryCount > 0;
      if (!left) await this.settleName();
      throw new CollaborationError('limit', left ? reopenedVersions : reopenedNothing);
    }
    return this.tasks.pushing(scope, () => this.upload(confirmExpired));
  }
  /**
   * 推送确认之后的一整轮（ADMIN-US-229，页底与送审对话框共用）：在推送段里先按捕获位存成一个版本
   * （{@link CollaborationController.commitConfirmed}），再逐批上传本机未确认的版本（{@link CollaborationController.uploadVersions}）。
   * 另一个标签页在推送或在独占段里时，在存版本之前就按 `running` 拒绝（ADMIN-US-250 AC#5）：工作树里的修改原样留着，不会存成版本、
   * 被那一页的上传一并带走。
   * @param message - 版本说明（页底说明框里的）
   * @param captured - 页面渲染清单（或送审对话框列出记录）时记下的捕获位
   * @param confirmExpired - 同 {@link CollaborationController.uploadVersions}
   * @returns `stale` 时捕获位已过期（期间别处保存过），没有存版本、没有上传，调用方重读清单、让用户重新确认——这时撤销边界没推进，
   * 推送段的 `end` 写明这一点，其他标签页不清撤销栈；否则 `pushed`。旧应用存成的版本推不上去时先放回工作树
   * （{@link CollaborationController.reopenRefused}），接着照常推送：清单本来就把版本与工作树折在一起列，放回前后是同一份修改。放回之后
   * 一项也不剩（过长的新记录又删掉了、改回了原来的内容）时是 `empty`：分支就停在云端头上，没有版本可传；从没推送过、系统起名的回到「主干」（ADMIN-US-249）
   * @param checked - 调用方在取捕获位之后已读过这份清单：没有服务端不收的文本，云端头之后也没有已存成的版本。这时没有要放回的，存版本之前
   *   一次库也不读（{@link TeamTasks.commitConfirmed}）
   */
  async pushConfirmed(
    message: string,
    captured: TreeStatus,
    confirmExpired = false,
    checked = false
  ): Promise<'pushed' | 'stale' | 'empty'> {
    this.assertSaved();
    demand(this.task && this.workspace && this.user, 'missing', '先打开分支');
    const scope = { userId: this.user.id, ...pick(this.workspace) };
    await this.current(this.reconcileBranch(this.task.context.taskId));
    const reopened: ReopenOutcome =
      checked ? { kind: 'none' } : await this.reopenRefused(this.task.context, { captured });
    if (reopened.kind === 'stale') return 'stale';
    const confirmed = reopened.kind === 'reopened' ? reopened.status : captured;
    if (reopened.kind === 'reopened' && !confirmed.entryCount) {
      await this.settleName();
      return 'empty';
    }
    return this.tasks.pushing(
      scope,
      async () => {
        if ((await this.commitConfirmed(message, confirmed, checked)) === 'stale') return 'stale';
        await this.upload(confirmExpired);
        return 'pushed';
      },
      outcome => outcome === 'pushed'
    );
  }
  /** 编辑界面里有没保存的输入时拒绝（`unsaved`）：退出账号、切换任务等会卸载编辑界面的动作之前调用。 */
  ensureSaved(): void {
    demand(!this.unsavedInput, 'unsaved', '先在编辑界面里保存或取消未保存的输入');
  }
  /**
   * 副本已由更新的应用打开过时拒绝会改写业务表或丢掉未推送修改的命令，提示刷新页面（ADMIN-US-292 AC#8）：在动手之前就停下。副本自己另有
   * 一道（`rxTeamDatabase()`），拦其余的入口与做到一半才换应用的；删掉一条不开着的分支不经过那一道，由分支管理先问这里。
   */
  assertCopyCurrent(): void {
    demand(!this.copySuperseded(), 'schema-mismatch', staleAppMessage);
  }
  /**
   * 释放实时频道与团队库，不再跟随全局会话（自建的会话一并释放）；之后控制器不再响应任何结果。
   * @param options.lockTasks - 同时锁定本机任务并删除该用户的冲突选择草稿（与退出相同）：同步工作台在换账号或退出时先于控制器听到
   * 身份变化并直接释放它，这时要锁、要删；页面卸载与测试里的释放不锁、不删，离线重开仍能按缓存授权恢复
   */
  dispose(options: { readonly lockTasks?: boolean } = {}) {
    this.disposed = true;
    this.generation++;
    this.authGeneration++;
    clearInterval(this.catchUpTimer);
    this.catchUpTimer = undefined;
    this.visibility?.removeEventListener('visibilitychange', this.onPageVisible);
    this.feed?.stop();
    this.resetContents();
    this.closeTask();
    if (options.lockTasks) {
      this.clearDrafts();
      void this.tasks.logout();
    } else this.tasks.dispose();
    this.session.removeEventListener('identity', this.identityChanged);
    if (this.ownsSession) this.session.dispose();
  }
  /** 读取提交内容（同步）：命中返回；未命中返回 undefined 并在后台加载，加载完成后触发 `change`。 */
  commitContent(id: string): CommitContent | undefined {
    return this.commits.peek(id);
  }
  /** 本次会话已读到的提交内容（同步），不发起读取：离线时历史页只显示已读到的改动（ADMIN-US-258 AC#7）。 */
  loadedCommitContent(id: string): CommitContent | undefined {
    return this.commits.known(id);
  }
  /** 读取合并候选的内容（同步），语义同 {@link CollaborationController.commitContent}。 */
  candidateContent(id: string): Candidate | undefined {
    return this.candidates.peek(id);
  }
  /**
   * 读取一个 PR 的详情（同步）：候选、审核、讨论与审批进度。未加载时返回 undefined 并在后台读取；
   * 失效通知点到它时旧详情照常返回、后台重读。团队页里的 PR 已指向详情里还没有的候选时，详情落后于列表，按未加载处理并重读。
   */
  prDetail(prId: string): PullRequestDetail | undefined {
    const pr = this.snapshot?.prs.find(item => item.id === prId);
    if (!pr) return undefined;
    const detail = this.details.peek(prId);
    if (!detail || pr.candidateId === null || Object.hasOwn(detail.candidates, pr.candidateId)) return detail;
    this.details.invalidate([prId]);
    this.details.peek(prId);
    return undefined;
  }
  /**
   * 读取共享分支的记录（同步）：按摘要的头缓存，头变化后重新读取；头还是共享分支根（没有任何合并）时没有记录，直接返回空记录。
   * 未命中时返回 undefined 并在后台加载。
   */
  sharedRecords(): Records | undefined {
    const data = this.snapshot;
    if (!data) return undefined;
    return data.head === data.root ? {} : this.shared.peek(data.head)?.records;
  }
  /**
   * 读取当前要用的数据模式清单（同步）：取摘要里的当前版本（按版本缓存，未命中返回 undefined 并在后台加载）；
   * 还没有摘要（离线打开任务）时为 undefined——离线只编辑团队库，只读的共享数据、PR 与历史面板不显示。
   */
  schema(): SchemaManifest | undefined {
    const version = this.currentSchemaVersion();
    return version === null ? undefined : this.schemas.peek(String(version));
  }
  /** 等待当前工作区的数据模式清单加载完成（摘要里的当前版本；离线时是上次在线读到的版本，读落盘的清单）。 */
  loadSchema(): Promise<SchemaManifest> {
    const version = this.currentSchemaVersion();
    demand(version !== null, 'missing', '先进入工作台');
    return this.schemas.load(String(version));
  }
  /**
   * 应用与工作台的数据模式比对（ADMIN-US-246 AC#6、AC#7）：应用内置的编号对工作台当前的编号（离线时是上次在线读到的）。任一边未知时为
   * `ok`。副本已由更新的应用打开过时总是应用较旧：本页可能还没读到工作台的新编号。
   */
  schemaDirection(): SchemaDirection {
    if (this.copySuperseded()) return 'app-older';
    return schemaDirection(this.appSchemaVersion, this.currentSchemaVersion());
  }
  /**
   * 打开某个工作台副本时的比对（ADMIN-US-246 AC#6，内核的打开例程用）：离线进入时库打开在 {@link CollaborationController.workspace}
   * 写入之前，所以按要打开的作用域取编号——团队页是这个工作台的取它，否则取此设备上次在线读到的。
   * @param scope - 要打开的工作台副本
   */
  schemaDirectionFor(scope: SpaceScope): SchemaDirection {
    if (this.copySuperseded(scope)) return 'app-older';
    return schemaDirection(this.appSchemaVersion, this.knownSchemaVersion(scope));
  }
  /**
   * 更新的应用可写地打开过此设备上的这份副本（ADMIN-US-292 AC#8）：表里可能有本应用不认识的字段。本应用再改它，新字段的取值会丢或留错，
   * 所以副本只读，放弃、恢复与切分支也停下，等用户刷新。只看工作台的编号不够准：新应用没打开过这份副本时，旧应用照常编辑没有问题。
   *
   * @param scope - 工作台副本；不给时是当前工作台，没进入工作台时为 false
   */
  copySuperseded(scope: SpaceScope | null = this.workspace && this.user ? this.schemaScope() : null): boolean {
    const opened = scope && this.tasks.ledger.copySchemaVersion(scope);
    return !!opened && this.appSchemaVersion !== null && opened > this.appSchemaVersion;
  }
  /**
   * 工作台副本该不该以只读打开：应用比工作台新（ADMIN-US-246 AC#6），或副本已由更新的应用打开过（ADMIN-US-292 AC#8）。
   *
   * @param scope - 要打开的工作台副本
   */
  copyReadOnly(scope: SpaceScope = this.schemaScope()): boolean {
    return this.copySuperseded(scope) || this.schemaDirectionFor(scope) === 'app-newer';
  }
  /**
   * 以可写方式打开副本之前记下本应用的编号（ADMIN-US-292 AC#8）：别的标签页里更旧的应用据它转为只读。只读打开时不记——工作台还没升级时
   * 本应用只能浏览，新字段不会有取值，旧应用（或回退之后的旧版）照常可写。比工作台旧的应用也记：别的标签页可能还要旧。
   *
   * @param scope - 要打开的工作台副本
   */
  claimCopy(scope: SpaceScope): void {
    const version = this.appSchemaVersion;
    if (version !== null && !this.copyReadOnly(scope)) this.tasks.ledger.setCopySchemaVersion(scope, version);
  }
  /**
   * 重开工作台副本（ADMIN-US-246 AC#6）：内核发现副本的只读与数据模式比对不符时调用——关掉打开着的分支与团队库，再按当前位置重新进入，
   * 打开时内核按新的比对结果交出只读开关。本机副本已载入过，不重新下发；还没读到团队页（离线进入）时按离线进入的路径。
   */
  async reopenSpace(): Promise<void> {
    demand(this.workspace && this.user, 'missing', '先进入工作台');
    const workspace = this.workspace;
    const user = this.user;
    const epoch = this.generation;
    const online = !!this.snapshot;
    this.closeTask();
    this.changed();
    await this.tasks.detach();
    if (online) await this.loadSpace(workspace, user, epoch);
    else await this.enterSpaceOffline(pick(workspace));
  }
  /**
   * 当前数据模式版本：有摘要时取摘要里的；离线进入（还没有摘要）时取上次在线读到的（ADMIN-US-239），此设备没读到过时为 null。
   */
  currentSchemaVersion(): number | null {
    if (this.snapshot) return this.snapshot.schemaVersion;
    return this.workspace ? this.tasks.ledger.schemaVersion(this.schemaScope()) : null;
  }
  /**
   * 读取讨论线程的处理历史（同步，时间正序）；工作区修订号变化后重新读取。还没有团队页（离线打开任务）时为 undefined，
   * 与其他只读入口一样不发请求。
   */
  threadEvents(threadId: string): Audit[] | undefined {
    if (!this.snapshot) return undefined;
    return this.threads.peek(threadId);
  }
  /**
   * 读取一条分支的提交历史（同步，从新到旧）：共享分支以摘要的 `head` 为头，PR 以其来源任务在摘要里的头为头；
   * 头变化后从第一页重新读取。空分支或任务在起点之后还没有提交时直接返回空列表；
   * 未命中返回 undefined 并在后台读第一页，读完触发 `change`。还没有摘要或 PR 不在摘要里时返回 undefined。
   */
  commitHistory(branch: HistoryBranch): HistoryView | undefined {
    const head = this.historyHead(branch);
    return head === undefined ? undefined : this.history.peek(branch, head, this.online);
  }
  /**
   * {@link CollaborationController.commitHistory} 的可等待版本：恢复确认框用云端主干历史计算目标之后的版本数。
   * 命中立即交回；未命中等第一页读完。还没有摘要、PR 不在摘要里、读取失败或被重置时为 undefined。
   *
   * @param branch - 分支
   * @returns 已加载的提交（从新到旧）与是否还有更早的
   */
  async loadCommitHistory(branch: HistoryBranch): Promise<HistoryView | undefined> {
    const head = this.historyHead(branch);
    if (head === undefined) return undefined;
    return this.online ? this.history.load(branch, head) : this.history.peek(branch, head, false);
  }
  /**
   * 历史行的两项（ADMIN-US-258）：每个版本改了几条记录、来自哪条分支（合并预览 → 变更请求 → 分支）。同步读取，没读过的在后台按一批读，读完
   * 触发 `change`；离线时只交回已读到的。
   *
   * @param commits - 历史上已加载的版本
   * @returns 版本标识 → 两项（还没读到的为 undefined）
   */
  versionFacts(commits: readonly CommitSummary[]): Map<string, VersionFact> {
    return this.facts.peek(commits, this.online && !!this.snapshot);
  }
  /**
   * 历史页位置选择器的分支清单（ADMIN-US-258）：工作台里全部已登记的分支（我的与同事的，含已合并与已被接替的），最近 200 条，`pinned`
   * 不在其中时按标识补读。同步读取，未命中在后台读、读完触发 `change`；离线或还没进入工作台时为 undefined。
   *
   * @param pinned - 无论窗口如何都要带上的分支（地址里选中的位置）
   */
  historyBranches(pinned: string | null): { tasks: Task[]; earlier: boolean } | undefined {
    const data = this.snapshot;
    if (!data || !this.online) return undefined;
    return this.branchLists.peek(JSON.stringify([data.revision, pinned]));
  }
  /**
   * 两个版本的对比（ADMIN-US-258 AC#3）：同一列表里的两个版本按净差异呈现（`CollaborationReader.compare()`），分支上的版本从分支起点推导；
   * 只读云端，不产生任何修改，↑N 与当前分支不变。离线时拒绝（需要联网）。
   *
   * @param branch - 版本所在的列表：主干或某条分支
   * @param older - 较早的版本
   * @param newer - 较晚的版本
   * @param limit - 内容不同的记录数上限（缺省为单个版本的上限）
   */
  async compareVersions(
    branch: RemoteHistoryBranch,
    older: string,
    newer: string,
    limit?: number
  ): Promise<VersionDiff> {
    demand(this.online, 'offline', '当前离线：联网后再试，离线时不会发出请求');
    const shared = this.sharedBranch();
    const range = 'branch' in branch ? undefined : this.historyRange(branch);
    demand('branch' in branch || range, 'stale', '版本已变化，请刷新后重试');
    const pair = range ? { older, newer, base: range.until } : { older, newer };
    return this.reader.compare(this.activeWorkspace(), shared, pair, limit);
  }
  /** 读取分支历史的下一页并接在已加载的提交后面；读取期间头变化或团队切换时丢弃这一页。失败时抛出，由用户操作再试。 */
  async loadEarlierCommits(branch: HistoryBranch): Promise<void> {
    const head = this.historyHead(branch);
    if (head && this.online) await this.history.loadEarlier(branch, head);
  }
  /** 等待提交内容加载完成；失败时抛出，用户操作可以再试。 */
  loadCommit(id: string): Promise<CommitContent> {
    return this.commits.load(id);
  }
  /** 等待合并候选内容加载完成；失败时抛出，用户操作可以再试。 */
  loadCandidate(id: string): Promise<Candidate> {
    return this.candidates.load(id);
  }
  /** 等待共享分支的记录加载完成；头还是共享分支根时没有记录，直接返回空记录。 */
  async loadSharedRecords(): Promise<Records> {
    demand(this.snapshot, 'missing', '先进入工作台');
    const { head, root } = this.snapshot;
    return head === root ? {} : (await this.shared.load(head)).records;
  }
  /**
   * 审计时间线（同步，时间正序）：最近一窗事件加上已加载的更早事件。最近一窗在第一次读取时（展开时间线）才加载，
   * 未加载时返回 undefined 并在后台读取；修订号变化后重读最近一窗并接到时间线上。
   */
  auditEvents(): readonly Audit[] | undefined {
    if (!this.snapshot) return undefined;
    const window = this.recentAudit.peek(String(this.snapshot.revision));
    if (!window) return undefined;
    this.timeline.accept(window, this.snapshot.auditCount);
    return this.timeline.events;
  }
  /**
   * 本次已读到的审计时间线（同步，时间正序），不发起任何读取：离线时审计页只显示已加载的条目（ADMIN-US-259 AC#7），在线重读最近一窗期间
   * 也先显示它们。当前修订号的最近一窗读到了就并入；修订号变化后最近一窗被丢弃、还没重读时，时间线里仍是此前读到的条目（含加载的更早页）。
   * 本次一条都没读到过（含离线冷启动）时为 undefined。
   */
  loadedAuditEvents(): readonly Audit[] | undefined {
    if (!this.snapshot) return undefined;
    const window = this.recentAudit.known(String(this.snapshot.revision));
    if (window) this.timeline.accept(window, this.snapshot.auditCount);
    return window !== undefined || this.timeline.events.length > 0 ? this.timeline.events : undefined;
  }
  /** 还有更早的审计事件没有加载。 */
  hasEarlierAudit(): boolean {
    return this.timeline.hasEarlier;
  }
  /** 加载更早的一页审计事件并接到时间线最前面；期间时间线已被重置或重新开始则丢弃这一页。 */
  async loadEarlierAudit(): Promise<void> {
    const cursor = this.timeline.cursor;
    demand(cursor !== undefined, 'missing', '先进入工作台');
    const page = await this.current(this.reader.audit(this.activeWorkspace(), { before: cursor }));
    if (this.timeline.prepend(cursor, page.events)) this.changed();
  }
  /**
   * 一组筛选条件下的审计时间线（同步，时间正序，ADMIN-US-259）：这组条件第一次被读到时才读第一页（未命中返回 undefined 并在后台读，读完触发
   * `change`）；修订号变化后在这里再被读到时重读第一页并按事件标识并入，所以只有页面正在看的那组条件重读。重读期间与离线时交回本次已读到的
   * 时间线，离线不发请求；这组条件本次一页都没读到过（含离线冷启动）时为 undefined。
   *
   * @param filter - 筛选条件（类别展开成的动作名与操作者）
   * @returns 时间线；还没读到时为 undefined
   */
  auditFeed(filter: AuditFeedFilter): AuditFeedView | undefined {
    if (!this.snapshot) return undefined;
    const key = auditFeedKey(filter);
    const page = this.online ? this.auditFirstPages.peek(key) : this.auditFirstPages.known(key);
    if (page) {
      const feed = this.auditFeeds.get(key) ?? new AuditFeed();
      this.auditFeeds.set(key, feed);
      feed.acceptFirst(page, Date.now());
    }
    return this.auditFeeds.get(key);
  }
  /**
   * 读一组筛选条件下更早的一页并接到它的时间线最前面（ADMIN-US-259）；期间时间线已重新开始则丢弃这一页。离线时拒绝，不发请求。
   *
   * @param filter - 筛选条件
   */
  async loadEarlierAuditFeed(filter: AuditFeedFilter): Promise<void> {
    demand(this.online, 'offline', '当前离线：联网后再试，离线时不会发出请求');
    const feed = this.auditFeeds.get(auditFeedKey(filter));
    const cursor = feed?.cursor;
    demand(feed && cursor, 'missing', '没有更早的事件');
    const page = await this.current(this.reader.audit(this.activeWorkspace(), auditQueryOf(filter, cursor)));
    if (feed.prepend(cursor, page)) this.changed();
  }
  /**
   * 另存为新分支之后，结果里怎么说原分支：
   *
   * - `followed`：已跟上云端；
   * - `later`：应用比工作台旧，等更新之后点「拉取」（ADMIN-US-292 AC#5）；
   * - `kept`：上面还有没带走的修改——另存发出之后又存的，新分支接不上；
   * - `unsaid`：不提它——已在别处删除、已移交给别人，用户打不开了，此设备上没有它，或没有修改、也还没跟上云端。
   *
   * @param taskId - 原分支
   */
  forkedFrom(taskId: string): keyof typeof forkedNotices {
    const scope = this.pendingScope();
    const task = this.snapshot?.tasks.find(value => value.id === taskId);
    const entry = scope && this.tasks.ledger.read({ ...scope, taskId });
    if (!entry || !task || task.deletedAt || task.ownerId !== this.user?.id) return 'unsaid';
    if (entry.forkArchive || entry.unpushed) return 'kept';
    if (this.schemaDirection() === 'app-older') return 'later';
    return entry.remoteHead === task.head ? 'followed' : 'unsaid';
  }
  /** 我接收移交得到的分支的上一任所有者（ADMIN-US-254 AC#4）：历任所有者名单按追加顺序，取我最后一次出现之前的那一位；不是移交来的为 undefined。 */
  private previousOwner(taskId: string, userId: string): string | undefined {
    const task = this.snapshot?.tasks.find(item => item.id === taskId);
    return task ? previousOwnerOf(task, userId) : undefined;
  }
  /**
   * 我名下的云端分支（新的在上）：在线时按团队页推出状态，离线时（没有团队页）取上次在线记下的（ADMIN-US-252 AC#2）。
   * @param userId - 我
   * @param space - 工作台
   */
  private remoteBranches(userId: string, space: SpaceKey): RemoteBranch[] {
    const data = this.snapshot;
    if (!data) return this.tasks.ledger.remoteBranches({ userId, ...pick(space) });
    const merging = new Set(
      this.pendingRequests()
        .filter(request => request.type === 'merge_branch')
        .map(request => request.branchId)
    );
    // 已被接替的分支（ADMIN-US-256，与已合并一样是终态、只读留档）不列：接替它的分支名称相同，列进来就是同名的两条；留档的入口是
    // 「更新前的历史」，已归档分区随 ADMIN-US-253。此设备上接替登记结果还不确定的（AC#5）反过来：确认之前原分支照列（就是停着的
    // 那条），这一次的接替分支不列（确认结果之后才改指过去）。在另一台设备更新、此设备上还有内容的（步骤三）也照列，状态为已被接替：
    // 那些修改还在它上面，要从这里切回去搬走或另存
    const held = this.heldSuccessions(userId, space);
    const successors = new Set(held.values());
    const kept = (task: Task) =>
      !task.succeededBy || held.has(task.id) || this.keepsContent({ userId, ...pick(space), taskId: task.id });
    // 已删除的分支（ADMIN-US-253）不再是我的分支：分支菜单、重名判定都不算它
    return data.tasks
      .filter(task => task.ownerId === userId && !task.deletedAt && kept(task) && !successors.has(task.id))
      .reverse()
      .map(task => {
        const own = data.prs.filter(pr => pr.taskId === task.id && !(merging.has(task.id) && pr.status === 'merged'));
        const state =
          task.succeededBy && !held.has(task.id) ? ('succeeded' as const)
          : own.some(pr => pr.status === 'review') ? ('in-review' as const)
          : own.some(pr => pr.status === 'merged') ? ('merged' as const)
          : ('pushed' as const);
        return { id: task.id, name: task.name, state };
      });
  }
  /**
   * 此设备上这条分支还有内容（ADMIN-US-256 步骤三）：当前分支按内核现算（工作树里的修改、云端未确认的版本与没传完的上传），其余按离开时
   * 记下的未推送数与没传完的上传。
   */
  private keepsContent(context: Context): boolean {
    const open = this.task;
    if (open?.context.taskId === context.taskId) return !settled(open);
    const entry = this.tasks.ledger.read(context);
    return !!entry && (entry.unpushed > 0 || entry.uploads.length > 0);
  }
  /**
   * 此设备上结果不确定的接替登记（ADMIN-US-256 AC#5）：带接替标记的被接替分支 → 这一次的接替分支（云端标识）。
   * @param userId - 我
   * @param space - 工作台
   */
  private heldSuccessions(userId: string, space: SpaceKey): Map<string, string> {
    const held = new Map<string, string>();
    for (const entry of this.tasks.ledger.list(userId))
      if (entry.succession && sameSpace(entry.context, space)) held.set(entry.context.taskId, entry.succession.taskId);
    return held;
  }
  /** 我名下云端分支的名称（新建与改名查重用）：离线时取上次在线记下的（ADMIN-US-252）。 */
  private ownBranchNames(): string[] {
    const user = this.user;
    const workspace = this.workspace;
    return user && workspace ? this.remoteBranches(user.id, workspace).map(branch => branch.name) : [];
  }
  /**
   * 取回失败（下载中断、平台拒绝）之后回到切换前的位置（ADMIN-US-249 AC#15）：内核已把新建的半成品分支删掉、团队库停在主干镜像上，这里
   * 切回原分支并重挂；本机记录不改。上下文已切换（`cancelled`）时不动，原来没有位置时也没什么可回的。
   * @param previous - 切换前的位置
   * @param epoch - 这次切换的轮次
   * @param error - 取回失败的原因
   */
  private async restorePosition(previous: TaskView | null, epoch: number, error: unknown): Promise<void> {
    if (!previous || (error instanceof CollaborationError && error.code === 'cancelled')) return;
    // 另一个标签页占着锁而被拒（`running`）：这次切换什么都没做，库的位置没变，只重读原位置；再走一次切换会被同一把锁拒绝，本页就没有位置了
    // （ADMIN-US-250 AC#5）
    const refused = error instanceof CollaborationError && error.code === 'running';
    this.showTask(
      await this.current(refused ? this.tasks.view(previous.context) : this.tasks.resume(previous.context), epoch)
    );
  }
  /**
   * 离线切到此设备已有的一条分支（ADMIN-US-252 AC#2）：不读团队页、不访问网络。此设备没有取回的、已锁定的（退出账号时锁定、从没联网
   * 验证过）都要联网，在关掉当前分支之前以 `offline` 拦下：当前分支原样不动，也不经 `locked` 走核对访问、锁定整个工作台（芯片下拉里
   * 这两种本来就停用）。
   * @param id - 分支的云端标识
   */
  private async openLocalBranch(id: string): Promise<void> {
    demand(this.user && this.workspace, 'locked', '先进入工作台');
    const context = { userId: this.user.id, ...pick(this.workspace), taskId: id };
    const entry = this.tasks.ledger.read(context);
    demand(entry, 'offline', '需要联网才能取回这条分支');
    demand(openableOffline(entry), 'offline', '需要联网重新验证身份后才能打开这条分支');
    const previous = this.task;
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    try {
      this.showTask(await this.current(this.tasks.openLocal(context), epoch));
    } catch (error) {
      await this.restorePosition(previous, epoch, error);
      throw error;
    }
  }
  /**
   * 读取团队页：取数窗口见 {@link CollaborationController.teamWindow}；同一上下文与取数窗口共享在途的那一次。发出之前记下当前账号的锁定戳，
   * 共用在途读取的调用拿到的是那一次发出时的戳。
   */
  private loadTeamRequest(workspace: WorkspaceEntry, epoch = this.generation, force = false): TeamLoad {
    const window = this.teamWindow();
    const key = JSON.stringify(window);
    const current = this.teamLoad;
    if (current?.epoch === epoch && current.workspace === workspace && current.key === key && (!force || current.force))
      return current;
    const lockStamp = this.user ? this.tasks.ledger.lockStamp(this.user.id) : null;
    const promise = this.loadTeam(workspace, window);
    const request: TeamLoad = { epoch, workspace, key, force, promise, lockStamp };
    this.teamLoad = request;
    void promise.then(
      () => {
        if (this.teamLoad === request) this.teamLoad = undefined;
      },
      () => {
        if (this.teamLoad === request) this.teamLoad = undefined;
      }
    );
    return request;
  }
  /**
   * 团队页的取数窗口：PR、本人任务与通知的窗口，加上窗口之外也要带上的打开着的任务（免得编辑权限校验看不到它）、
   * {@link CollaborationController.pinParkedTask} 记下的分支与 {@link CollaborationController.loadPr} 记下的 PR。
   */
  private teamWindow(): TeamWindow {
    const taskId = this.task?.context.taskId;
    // 打开着的分支已被接替（ADMIN-US-256 步骤三）：接替分支一并钉住，跟过去、搬过去与 ↓N 都要读到它
    const successors = taskId && this.snapshot ? successorIds(this.snapshot.tasks, taskId) : [];
    return {
      ...this.windows,
      taskIds: [...new Set([...(taskId ? [taskId, ...successors] : []), ...this.taskIds, ...this.presenceTaskIds])],
      prIds: this.prIds
    };
  }
  private async loadTeam(workspace: WorkspaceEntry, window = this.teamWindow()): Promise<WorkspaceSummary> {
    const user = this.user;
    demand(user, 'locked', '先登录并进入工作台');
    return this.compose(await retryUnavailable(() => this.reader.team(workspace, user.id, window)));
  }
  /** 团队页的读取结果转成界面用的视图；在线状态由频道另行提供。 */
  private compose(team: TeamPage): WorkspaceSummary {
    return {
      teamId: team.teamId,
      appId: team.appId,
      name: team.name,
      revision: team.revision,
      schemaVersion: team.schemaVersion,
      head: team.head,
      root: team.root,
      policy: team.policy,
      members: team.members,
      tasks: team.tasks,
      prs: team.prs,
      notifications: team.notices.notices,
      unread: team.notices.unread,
      earlier: { prs: team.earlier.prs, tasks: team.earlier.tasks, notices: team.notices.earlier },
      invitations: team.invitations,
      presence: [],
      auditCount: team.auditCount,
      previews: team.previews,
      usage: team.usage,
      quota: team.quota
    };
  }
  /**
   * 接受一份新的团队页：头提交变化则丢弃共享数据，修订号变化则丢弃讨论历史与最近一窗审计，并让失败过的内容在下次读取时重试；
   * 在线状态按新的成员列表重新过滤。
   */
  private adopt(data: WorkspaceSummary): void {
    const previous = this.snapshot;
    if (previous?.head !== data.head) this.shared.reset();
    if (previous?.revision !== data.revision) {
      this.threads.reset();
      this.recentAudit.reset();
      this.auditFirstPages.reset();
    }
    for (const cache of [
      this.commits,
      this.candidates,
      this.shared,
      this.threads,
      this.history,
      this.schemas,
      this.details,
      this.recentAudit,
      this.auditFirstPages
    ])
      cache.retry();
    this.forgetRejoined(data);
    this.snapshot = { ...data, presence: this.visibleSessions(data) };
    this.readAt = Date.now();
    // 待我审核随团队页重读（ADMIN-US-265）：修订号变了或还没读过时；「我发起的」「全部」读过的组在修订号变了时按已读的页数重读
    if (previous?.revision !== data.revision || !this.reviewInbox) void this.readReviewInbox();
    if (previous && previous.revision !== data.revision)
      for (const key of this.requestLists.keys()) void this.readChangeRequests(key);
    // 主干保护进此设备的缓存（ADMIN-US-243）：离线时「主干保护」页只读显示上次读到的配置与读取时间
    if (this.user) {
      const scope = { userId: this.user.id, teamId: data.teamId, appId: data.appId };
      this.tasks.ledger.rememberProtection(scope, {
        version: data.policy.version,
        stages: data.policy.stages,
        ...(data.policy.keepApprovals === true && { keepApprovals: true }),
        readAt: Date.now()
      });
      // 当前数据模式版本（ADMIN-US-239）：离线时据它取落盘的清单
      this.tasks.ledger.setSchemaVersion(scope, data.schemaVersion);
      // 清单在线时就取回落盘（本机有就不发请求）：在线期间没打开过要清单的页面，离线时仅在此设备的分支照样能更新（ADMIN-US-256 AC#2）
      this.schemas.peek(String(data.schemaVersion));
      // 我名下的云端分支（ADMIN-US-252 AC#2）：离线时芯片下拉照此列出
      this.tasks.ledger.rememberRemoteBranches(scope, this.remoteBranches(this.user.id, data));
    }
  }
  /**
   * 联网读到了这个工作台的团队页：会话有效、同一账号仍有查看权（契约 C01「在线刷新会话或重新认证、确认同一用户仍有权限后解锁」）。
   * 解锁此设备上这个账号在这个工作台的全部分支记录（{@link TaskLedger.unlock}）：退出、会话失效或被移出时锁上的一起解锁，不只是随后
   * 落脚的那一条，「此设备上的数据」里的副本随之恢复正常。读不到（被拒、离线）或读到的被丢弃时不调用，锁着的仍锁着；这次读取发出之后
   * 又锁过（另一个标签页退出工作台、被告知已被移出、退出账号）时同样不解锁，那份读取早于这次锁定。
   *
   * @param request - 读到团队页的那次读取（带着发出之前的锁定戳）
   */
  private unlockConfirmed(userId: string, workspace: WorkspaceEntry, request: TeamLoad): void {
    if (request.lockStamp === null) return;
    const scope = { userId, ...pick(workspace) };
    this.confirmed = { scope, lockStamp: request.lockStamp };
    this.tasks.ledger.unlock(scope, request.lockStamp);
  }
  /**
   * 本页对这个工作台的联网确认（{@link CollaborationController.confirmed}）用的读取发出之前的锁定戳，交给团队任务停到、打开或重建分支时
   * 确认；本页还没联网确认过这个账号在这个工作台时为 undefined，团队任务取调用那一刻的。
   */
  private confirmedStamp(scope: SpaceScope): number | undefined {
    const confirmed = this.confirmed;
    if (!confirmed || confirmed.scope.userId !== scope.userId || !sameSpace(confirmed.scope, scope)) return undefined;
    return confirmed.lockStamp;
  }
  /** 修订号晚于撤权的团队页里又是有读权限的成员：已重新加入，不再从在线列表里扣掉。 */
  private forgetRejoined(data: Pick<WorkspaceSummary, 'members' | 'revision'>): void {
    for (const member of data.members) {
      const revoked = this.revokedUsers.get(member.id);
      if (revoked !== undefined && revoked < data.revision && member.permissions.includes('read'))
        this.revokedUsers.delete(member.id);
    }
  }
  /** 在线会话里当前有效、未被撤权的成员；同一份 Presence 全集随成员列表变化重新过滤。 */
  private visibleSessions(data: Pick<WorkspaceSummary, 'members'>): Presence[] {
    const members = new Set(data.members.map(member => member.id));
    return this.sessions.filter(session => members.has(session.userId) && !this.revokedUsers.has(session.userId));
  }
  /**
   * 团队库已打开时重读它的授权快照（ADMIN-US-224）：成员有变化的通知到达、整页重读之后调用，排在编辑权限的检查之前——
   * 降权时三端实体列表先随快照变成只读，任务随后按现有规则锁定（D-10 第 3 条）。会话离线时团队库什么都不做。
   * 授权来源这次没有答上来（网关回 502 等）时按团队页的同一组退避重读（{@link retryUnavailable}）：偶发一次不推翻已被接受的命令。
   */
  private async refreshGrants(epoch: number): Promise<void> {
    const database = this.tasks.database;
    if (!database) return;
    await retryUnavailable(async () => {
      // 退避期间可能已换了账号或工作台：原来的团队库不再读
      demand(epoch === this.generation, 'cancelled', '上下文已切换');
      await this.current(database.refreshGrants(), epoch);
    });
  }
  /**
   * 命令或读取被拒（`forbidden`、`locked`）之后核对访问（ADMIN-US-233）：重读团队页与授权快照，仍能读到工作台、快照里仍有查看权
   * 就留下（写入口与推送随新快照停用或恢复）；团队页读不到（成员关系已没有）、快照里没有查看权或还没进入工作台时锁定。离线时无从
   * 核对，留在原地，联网后的补齐会再判一次。
   */
  private async recheckAccess(): Promise<void> {
    if (!this.workspace || !this.snapshot) return this.lockTeam();
    if (!navigator.onLine) return;
    // 这里核对的是成员关系（还能不能读工作台），不是入口显隐：读授权快照里的权限集合，不经功能权限表
    const readable = await this.refresh(true).then(
      () => this.grants().permissions.includes('read'),
      (error: unknown) => !(error instanceof CollaborationError && lockingCodes.includes(error.code))
    );
    if (!readable) await this.lockTeam();
  }
  /** 失效通知到达：排队，按到达顺序合并处理，处理期间到达的通知合进下一批。 */
  private onSignal(signal: WorkspaceSignal): void {
    this.signals.push(signal);
    void this.drain();
  }
  private drain(): Promise<void> {
    this.draining ??= (async () => {
      try {
        while (this.signals.length) await this.applySignals(this.signals.splice(0));
      } catch (error) {
        await this.failure(error);
      } finally {
        this.draining = undefined;
      }
    })();
    return this.draining;
  }
  /**
   * 处理一批失效通知：已反映的修订号忽略；与当前修订号连续时只重读变化的部分——团队页（成员、策略、数据模式、任务、PR、共享头
   * 有变化时）或只读工作区行、点到的 PR 详情连同同一条分支上的其余各条（{@link CollaborationController.branchPeers}；标为过期，显示中的
   * 随即重读）、本人通知（被点名时）；修订号跳号说明漏了通知，整页重读。
   * 团队页读取可能复用了通知到达之前就在途的那一次：读到的修订号落后于通知时它早于事件，再读一次，不让旧内容顶着新修订号。
   */
  private async applySignals(batch: WorkspaceSignal[]): Promise<void> {
    const data = this.snapshot;
    const workspace = this.workspace;
    const user = this.user;
    if (!data || !workspace || !user || !navigator.onLine) return;
    const fresh = batch.filter(signal => signal.revision > data.revision).sort((a, b) => a.revision - b.revision);
    if (!fresh.length) return;
    if (!fresh.every((signal, index) => signal.revision === data.revision + 1 + index)) {
      await this.refresh();
      return;
    }
    const kinds = new Set(fresh.flatMap(signal => signal.kinds));
    const revision = fresh[fresh.length - 1].revision;
    const epoch = this.generation;
    if (detailKinds.some(kind => kinds.has(kind))) this.details.invalidate();
    else
      this.details.invalidate(
        this.branchPeers(
          data,
          fresh.flatMap(signal => signal.prIds)
        )
      );
    const noticed = fresh.some(signal => signal.noticeUserIds.includes(user.id));
    const teamChanged = teamKinds.some(kind => kinds.has(kind));
    const [shared, version, notices] = await this.current(
      Promise.all([
        teamChanged ? this.loadTeamRequest(workspace, epoch).promise : undefined,
        teamChanged ? undefined : this.reader.version(workspace),
        !teamChanged && noticed ? this.reader.notices(workspace, user.id, this.windows.notices) : undefined
      ]),
      epoch
    );
    const team = shared && shared.revision < revision ? await this.current(this.loadTeam(workspace), epoch) : shared;
    const now = this.snapshot;
    if (!now || epoch !== this.generation || now.revision >= revision) return;
    if (team) {
      this.adopt({ ...team, revision });
      // 详情的审批进度按团队页里的成员与策略推导：团队页重读期间按旧团队页读到的详情再过期一次，下次读取按新团队页重算
      // （ADMIN-US-272 AC#2：成员退出后，他此前的批准在停着的变更请求页上不再计数）
      if (detailKinds.some(kind => kinds.has(kind))) this.details.invalidate();
    } else
      this.adopt({
        ...now,
        revision,
        auditCount: version!.auditCount,
        ...(notices && {
          notifications: notices.notices,
          unread: notices.unread,
          earlier: { ...now.earlier, notices: notices.earlier }
        })
      });
    if (kinds.has('members')) await this.refreshGrants(epoch);
    this.changed();
  }
  /** 撤权事件：自己被撤权立即锁定（停止接收频道消息、锁定团队上下文）；他人被撤权立即从在线列表移除。 */
  private onRevoked(userIds: string[]): void {
    if (this.user && userIds.includes(this.user.id)) {
      // 本页正在退出（ADMIN-US-272）：由退出的结果锁定；同一浏览器的另一个标签页刚退出：照常锁定，不当作被移出、不报错
      if (this.leaving) return;
      if (this.tasks.ledger.leftWorkbench(this.user.id)) {
        void this.lockTeam(true);
        return;
      }
      // 无权访问页写明当时表单里未保存的输入没有保留（ADMIN-US-233 AC#4，只在不刷新的这一次）
      this.leftWithUnsavedInput = this.unsavedInput;
      void this.failure(new CollaborationError('revoked', '你已不是工作台的成员，工作台里的修改已锁定'));
      return;
    }
    // 撤权事件来自平台的成员触发器、带的是平台的修订号：按此刻读到的 Admin 修订号记下，团队页读到更新的修订号且他又有 read 时不再扣掉
    for (const id of userIds) this.revokedUsers.set(id, this.snapshot?.revision ?? 0);
    if (this.snapshot) this.snapshot = { ...this.snapshot, presence: this.visibleSessions(this.snapshot) };
    this.changed();
  }
  /**
   * 频道上 Presence 的最新全集：按当前成员过滤后显示。可见的在线列表没变（重复同步、非成员会话进出）时不重绘，
   * 免得别人的连接抖动打断本页面的输入。
   */
  private onPresence(sessions: Presence[]): void {
    this.sessions = sessions;
    if (!this.snapshot) return;
    const presence = this.visibleSessions(this.snapshot);
    if (presenceKey(presence) === presenceKey(this.snapshot.presence)) return;
    this.snapshot = { ...this.snapshot, presence };
    this.pinPresenceBranches(presence);
    this.changed();
  }
  /** 读一次待我审核（{@link CollaborationController.reviewInbox}）：离线时不读，保留上次的结果；只认最后一次发出的读取。 */
  private async readReviewInbox(): Promise<void> {
    const workspace = this.workspace;
    if (!workspace || !this.online) return;
    const ticket = ++this.inboxTicket;
    const generation = this.generation;
    try {
      const ids = await this.reader.reviewInbox(workspace);
      if (ticket !== this.inboxTicket || generation !== this.generation) return;
      this.inbox = { value: { ids, readAt: Date.now() }, generation };
      // 团队页窗口之外的待我审核按标识带上（同 loadPr），列表与铃铛照常写出它们的标题
      const known = new Set(this.snapshot?.prs.map(pr => pr.id) ?? []);
      const missing = ids.filter(id => !known.has(id) && !this.prIds.includes(id));
      if (missing.length) {
        this.prIds = [...this.prIds, ...missing];
        void this.refresh().catch(error => this.failure(error));
      }
      this.changed();
    } catch (error) {
      if (ticket === this.inboxTicket && generation === this.generation) this.contentFailed(error);
    }
  }
  /**
   * 按已读的页数读一组变更请求（{@link CollaborationController.changeRequestList}）：离线、没有工作台或这一组不属于当前代次时不读；只认最后一次
   * 发出的读取，换了账号与工作台之后读到的作废。
   */
  private async readChangeRequests(key: ChangeRequestListKey): Promise<void> {
    const workspace = this.workspace;
    const known = this.requestLists.get(key);
    if (!workspace || !this.online || known?.generation !== this.generation) return;
    const ticket = ++known.ticket;
    const authorId = key === 'mine' ? (this.user?.id ?? null) : null;
    if (key === 'mine' && authorId === null) return;
    try {
      const prs: PullRequest[] = [];
      let before: number | null = null;
      for (let page = 0; page < known.pages; page++) {
        const read = await this.reader.prPage(workspace, { authorId, before, limit: prPageSize.default });
        prs.push(...read.prs);
        before = read.nextBefore;
        if (before === null) break;
      }
      if (ticket !== known.ticket || known.generation !== this.generation) return;
      known.value = { prs, earlier: before !== null, readAt: Date.now() };
      this.changed();
    } catch (error) {
      if (ticket === known.ticket && known.generation === this.generation) this.contentFailed(error);
    }
  }
  /** 按本页面的查看位置与所在分支上报在线状态（{@link CollaborationController.trackPresence}）。 */
  private reportPresence(): void {
    this.feed?.view({ ...this.viewing, branchId: this.presenceBranch });
  }
  /**
   * 在线成员所在的分支不在团队页里时按标识补读一次（ADMIN-US-254 AC#2）：记进 {@link presenceTaskIds}，整页重读带上它们；同一标识只读
   * 一次，之后的改名随失效通知的整页重读跟上。
   */
  private pinPresenceBranches(presence: readonly Presence[]): void {
    const known = new Set([...this.snapshot!.tasks.map(task => task.id), ...this.presenceTaskIds]);
    // 自己所在的分支名称本机就有（刚首次推送登记时团队页可能还没带上它），不为它重读
    const others = presence.filter(session => session.userId !== this.user?.id);
    const missing = [...new Set(others.flatMap(session => session.branchId ?? []))].filter(id => !known.has(id));
    if (!missing.length) return;
    this.presenceTaskIds = [...this.presenceTaskIds, ...missing];
    void this.refresh().catch(error => this.failure(error));
  }
  /**
   * 频道状态：订阅成功（首次或断线重连后）时按修订号补齐；从已订阅变为失败、超时或被服务端关闭时提示并补齐一次——
   * 被撤权的成员此时读不到工作区行，随即锁定。频道反复重试时不重复读取。
   */
  private onFeedStatus(status: FeedStatus): void {
    const recovered = status === 'SUBSCRIBED';
    const lost = !recovered && this.live;
    this.live = recovered;
    if (recovered && this.message === realtimeUnavailable) this.notify('');
    if (!recovered) this.notify(realtimeUnavailable, 'warning');
    // 频道被服务端关闭（CLOSED）时平台的 TeamChannel 自己换一个新频道重新加入（ADMIN-US-290 阶段 E1），这里只按状态提示与补齐
    if (recovered || lost) void this.catchUp().catch(error => this.failure(error));
    this.changed();
  }
  /** 按修订号补齐：工作区行的修订号比手里的新，说明有没收到的通知，整页重读。 */
  private async catchUp(): Promise<void> {
    const workspace = this.workspace;
    const data = this.snapshot;
    if (!workspace || !data || !navigator.onLine) return;
    const { revision } = await this.current(this.reader.version(workspace), this.generation);
    if (revision > data.revision) await this.refresh();
  }
  /** 丢弃全部已加载内容并使进行中的加载失效，用于切换团队、离线任务、锁定与释放。 */
  private resetContents(): void {
    this.gate = null;
    this.followed = null;
    this.landing = null;
    this.commits.reset();
    this.candidates.reset();
    this.shared.reset();
    this.schemas.reset();
    this.threads.reset();
    this.details.reset();
    this.recentAudit.reset();
    this.history.reset();
    this.timeline.reset();
    this.auditFeeds.clear();
    this.auditFirstPages.reset();
    this.facts.reset();
    this.branchLists.reset();
    this.listedBranches.clear();
  }
  /** 推导内容时所依据的共享分支：团队页里的头与根；还没有团队页时不能推导（离线打开任务不读服务端内容）。 */
  private sharedBranch(): SharedBranch {
    demand(this.snapshot, 'stale', '版本已变化，请刷新后重试');
    return { head: this.snapshot.head, root: this.snapshot.root };
  }
  /**
   * 分支历史的头：共享分支取摘要的 `head`，还没有任何合并（头就是根）时为 null；PR 取其来源任务的头，
   * 任务在起点之后还没有提交（头就是起点）时为 null。还没有摘要、或 PR 与任务不在摘要里时为 undefined。
   */
  private historyHead(branch: HistoryBranch): string | null | undefined {
    const range = this.historyRange(branch);
    if (!range) return undefined;
    return range.head === range.until ? null : range.head;
  }
  /**
   * 分支历史的范围：共享分支从共享头走到根（根不列出），PR 从来源任务的头走到它的共同起点（不含），按分支标识的（ADMIN-US-258）从那条分支
   * 的云端头走到它的起点（不含）——团队页里没有的按位置选择器读到的分支找。
   */
  private historyRange(branch: HistoryBranch): { head: string; until: string } | undefined {
    const data = this.snapshot;
    if (!data) return undefined;
    if ('branch' in branch) return { head: data.head, until: data.root };
    if ('local' in branch) {
      const task = this.task?.nameSource === 'unnamed' ? null : this.task;
      const base = task ? task.base : this.localMainHead();
      if (!base) return undefined;
      return branch.local === 'main' ?
          { head: base, until: data.root }
        : { head: task?.remoteHead ?? base, until: base };
    }
    const taskId = 'taskId' in branch ? branch.taskId : data.prs.find(item => item.id === branch.prId)?.taskId;
    const task = data.tasks.find(item => item.id === taskId) ?? (taskId ? this.listedBranches.get(taskId) : undefined);
    return task ? { head: task.head, until: task.base } : undefined;
  }
  /** 读位置选择器的分支清单（键是修订号与要带上的分支），读到的分支记下来供按标识读版本列表。 */
  private async fetchBranches(key: string): Promise<{ tasks: Task[]; earlier: boolean }> {
    const [, pinned] = JSON.parse(key) as [number, string | null];
    const found = await this.reader.branches(this.activeWorkspace(), { limit: 200, ids: pinned ? [pinned] : [] });
    for (const task of found.tasks) this.listedBranches.set(task.id, task);
    return found;
  }
  /** 加入之后：重读可访问的工作台清单（已读过时直接用）并选中它。 */
  private async enterJoined(
    workspace: WorkspaceEntry,
    epoch: number,
    known?: readonly WorkspaceEntry[]
  ): Promise<void> {
    const workspaces = known ? [...known] : await this.current(this.reader.workspaces(), epoch);
    this.workspaces = workspaces;
    this.directoryLoaded = true;
    await this.selectWorkspace(workspaces.find(entry => sameSpace(entry, workspace)) ?? workspace);
  }
  /**
   * {@link CollaborationController.confirmRequest} 的一次执行：服务端已接受、本机没能落地时把原因交回来，不抛出——由调用方决定这一条要不要
   * 挡住别的动作。读不到回执、上下文切换照常抛出。
   */
  private async confirmOnce(operationId: string, reconciling: boolean): Promise<'accepted' | 'missing' | Unlanded> {
    const { scope, workspace, request } = this.pendingOf(operationId);
    demand(this.online, 'offline', offlineBlocked);
    const receipt = await this.commands.receipt(workspace, request).catch((error: unknown) => {
      throw reconciling && unreachable(error) ? new CollaborationError('unreachable', unreachableReconcile) : error;
    });
    if (receipt.status !== 'accepted' || !('value' in receipt) || !receipt.value) {
      this.tasks.ledger.writePending(scope, { ...request, missing: true });
      this.changed();
      return 'missing';
    }
    try {
      await this.landConfirmed(scope, request, receipt.value);
    } catch (error) {
      if (!landsLocally(request) || readableError(error).code === 'cancelled') throw error;
      return { request, error };
    }
    this.changed();
    return 'accepted';
  }
  /** 查到回执之后按成功处理：另存与接替登记先在本机落地再清记录，其余的先清记录再记账。 */
  private async landConfirmed(
    scope: ReturnType<typeof this.pendingOf>['scope'],
    request: PendingRequest,
    value: Record<string, unknown>
  ): Promise<void> {
    if (request.type === 'succeed') return this.landSuccession(scope, request, value, true);
    const fork = forkOf(request);
    if (fork) return this.landConfirmedFork(scope, request, fork);
    this.tasks.ledger.removePending(scope, request.operationId);
    await this.settleAccepted(request, value);
  }
  /** {@link CollaborationController.confirmPendingRequests} 的那一轮，交回服务端已接受、本机没能落地的几条。 */
  private async confirmEach(): Promise<Unlanded[]> {
    const unlanded: Unlanded[] = [];
    for (const request of this.pendingRequests()) {
      if (request.type === 'fork' && (this.unsavedInput || this.copySuperseded())) continue;
      const outcome = await this.confirmOnce(request.operationId, false);
      if (typeof outcome === 'object') unlanded.push(outcome);
    }
    return unlanded;
  }
  /**
   * 拉取或某条分支上的下一条云端命令发出之前，按原幂等键核对这条分支上结果不确定的请求（D-29，契约 C13「待确认请求不停用命令」）：
   * 以云端状态为准，已生效的按「确认结果」的成功路径处理、只落地一次；服务端没有收到的，条目随这条新命令消失并写明这一点，修改与已存成的
   * 版本留在原分支。核对因网络失败做不成时按 `unreachable` 抛出（这次没有发出），这次拉取或命令按网络失败处理，本机什么都不改。不带分支的记录与超过回执保留期的
   * 不参与（{@link reconcilesBefore}）；离线时不核对（云端入口另由离线原因拦下）。
   * @param branchId 拉取所在、或新命令所在的分支；不带分支时为 null，什么都不核对
   * @param except 这条新命令自己的幂等键（重试同一请求时不核对它自己）
   */
  private async reconcileBranch(branchId: string | null, except?: string): Promise<void> {
    const [first] = await this.reconcileForks(branchId, except);
    if (first) throw first.error;
  }
  /**
   * 同 {@link CollaborationController.reconcileBranch}，只是已被服务端接受、本机没能落地的另存（编辑权被收回、原分支在本机损坏）交回来，不
   * 抛出：拉取主干与放弃修改不依赖它落地，不能被它一直挡住。
   */
  private async reconcileForks(branchId: string | null, except?: string): Promise<Unlanded[]> {
    const scope = this.pendingScope();
    if (!scope || !this.online) return [];
    const due = this.tasks.ledger
      .pendingRequests(scope)
      .filter(request => request.operationId !== except && reconcilesBefore(request, branchId));
    const unlanded: Unlanded[] = [];
    for (const request of due) {
      const outcome = await this.confirmOnce(request.operationId, true);
      if (outcome === 'missing') await this.dropUnreceived(scope, request);
      else if (outcome === 'accepted' && request.type === 'succeed') this.notify(succeededNotice, 'success');
      else if (typeof outcome === 'object' && request.type === 'fork') unlanded.push(outcome);
      else if (typeof outcome === 'object') throw outcome.error;
    }
    return unlanded;
  }
  /** 原分支上的修改已放弃：没能落地的另存没有可落地的了，新分支照别的云端分支那样打开，记录撤下。 */
  private dropLanded(unlanded: readonly Unlanded[]): void {
    const scope = this.pendingScope();
    if (!scope) return;
    for (const { request } of unlanded) this.tasks.ledger.removePending(scope, request.operationId);
  }
  /**
   * 发出之前核对到上一条没有送到服务端（{@link CollaborationController.reconcileBranch}）：清掉记录并写明这一点。接替登记（ADMIN-US-256）
   * 同「放弃」一并删掉接替标记的新分支、清掉标记，修改留在原分支，可以再更新一次。
   */
  private async dropUnreceived(scope: SpaceScope, request: PendingRequest): Promise<void> {
    if (request.type === 'succeed' && request.branchId)
      await this.current(this.tasks.dropSuccession({ ...scope, taskId: request.branchId }, request.operationId));
    this.tasks.ledger.removePending(scope, request.operationId);
    this.notify(tx(unreceivedNotice, { v0: tx(commandName(request.type)) }));
    this.changed();
  }
  /**
   * 进入工作台之后清掉升级之前留在本机、已无法确认的记录（ADMIN-US-290），清到了就提示一次：阶段 M 之前的成员调整与撤回邀请
   * （`retiredCommands`），以及阶段 C 的客户端写下的、没有平台请求的走平台的命令（{@link untranslatedRecord}，阶段 E2）。
   * 每个工作台本页只清一次；此刻已有提示时先不清，等提示清掉之后的下一次重绘再清（不盖掉别的提示）。两种都有时同样各提示各的：先清一种，
   * 它的提示清掉之后再清另一种。
   */
  private dropRetiredRequests(): void {
    const scope = this.pendingScope();
    if (!scope || this.message) return;
    const key = JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    if (this.retiredSwept.has(key)) return;
    const { ledger } = this.tasks;
    if (ledger.dropRetiredPending(scope) > 0) return this.notify(retiredPendingNotice);
    this.retiredSwept.add(key);
    if (ledger.dropUntranslatedPending(scope) > 0) this.notify(untranslatedPendingNotice);
  }
  /** 待确认记录的作用域（用户 × 工作台）；没登录或没进入工作台时为 undefined。 */
  private pendingScope(): { userId: string; teamId: string; appId: string } | undefined {
    const user = this.user;
    const workspace = this.workspace;
    return user && workspace ? { userId: user.id, ...pick(workspace) } : undefined;
  }
  /** 当前工作台里的一条待确认记录；没有时按 `missing` 拒绝。 */
  private pendingOf(operationId: string) {
    const scope = this.pendingScope();
    const workspace = this.workspace;
    const request = scope && this.tasks.ledger.pendingRequest(scope, operationId);
    demand(scope && workspace && request, 'missing', '没有结果不确定的请求');
    return { scope, workspace, request };
  }
  /**
   * 重放一条待确认请求（ADMIN-US-232）：推送与另存先停到所在分支（要从本机库重新导出同一批版本），再按原幂等键发送；接替登记
   * （ADMIN-US-256）从接替标记的新分支重新导出（{@link CollaborationController.replaySuccession}）；其余命令原样重发。`confirmed` 表示
   * 用户已核对并确认重发，不再检查自动重试期限。离线时什么都不做（`offline`），记录原样。
   */
  private async replayRequest(operationId: string, confirmed: boolean): Promise<void> {
    this.assertSaved();
    const { scope, request } = this.pendingOf(operationId);
    demand(this.online, 'offline', offlineBlocked);
    if (request.type === 'succeed') {
      await this.replaySuccession(request, confirmed);
      return;
    }
    if (request.type !== 'upload' && request.type !== 'fork') {
      demand(request.command, 'invalid', '上次请求记录损坏，已清理');
      await this.enqueue(request.command, operationId, confirmed);
      return;
    }
    const branchId = request.branchId;
    demand(branchId, 'invalid', '上次请求记录损坏，已清理');
    if (this.task?.context.taskId !== branchId) await this.openTask(branchId);
    if (request.type === 'fork') {
      await this.replayFork(request, confirmed);
      return;
    }
    // 本机已没有这次上传（已在别处确认或放弃后重新推送过）：记录不再有意义
    if (this.tasks.ledger.read({ ...scope, taskId: branchId })?.uploads[0]?.operationId !== operationId) {
      this.tasks.ledger.removePending(scope, operationId);
      this.changed();
      return;
    }
    // 同其他命令的重试：核对不核对这次重发的请求自己（sendTracked 发出之前先查它的回执）
    await this.uploadVersions(confirmed, operationId);
  }
  /** 重放另存：从本机库重新导出原分支云端头之后的版本，必须正是记录里的那一段，再按原幂等键发出、落地并跟上。 */
  private async replayFork(request: PendingRequest, confirmed: boolean): Promise<void> {
    const original = this.task;
    const command = request.command as Omit<Extract<Command, { type: 'fork' }>, 'operationId' | 'commits'> | null;
    demand(original && command && request.range, 'invalid', '上次请求记录损坏，已清理');
    const plan = await this.current(this.tasks.forkPlan(original.context));
    demand(
      plan.expectedHead === request.range.expectedHead && plan.commits.at(-1)?.commitId === request.range.head,
      'stale',
      '这条分支在本机已有变化，无法按原请求重试'
    );
    // 与 fork() 一样在发出之前拒绝；待确认的记录留着，刷新页面之后再重试
    this.assertCopyCurrent();
    await this.enqueue({ ...command, commits: plan.commits }, request.operationId, confirmed);
    const { taskId, id, name } = command;
    await this.landFork(original.context, { taskId, id, name, head: request.range.head });
  }
  /**
   * 重放待确认的接替登记（ADMIN-US-256 AC#5，「重试」「重新发送」）：记录不存版本链，先在独占段里从接替标记的新平台分支重新导出
   * （{@link TeamTasks.successionCommits}），它必须与记录里的新分支标识、新起点与版本范围相同，否则不发出（`stale`）。再按原幂等键与原新分支
   * 标识经命令队列发出（先查回执，服务端已接受时不重发；服务端按幂等键与唯一部分索引只接替一次）。被接受：按接替标记改指
   * （{@link CollaborationController.landSuccession}），改指之后才清记录，改指失败时记录留着、「确认结果」照常接手；发出之后被明确拒绝（命令
   * 队列已清掉记录）：见 {@link CollaborationController.refusedSuccession}；结果仍不确定、或没有发出：记录、接替标记与新分支都留着，原样抛出。
   * 接替标记已不在时记录不再有意义，清掉：本机已有这一次的接替分支（改指在这台设备上做完了、之后的重读失败）按完成处理，否则（另一个
   * 标签页放弃了）以 `stale` 写明这次更新已经结束。
   */
  private async replaySuccession(request: PendingRequest, confirmed: boolean): Promise<void> {
    const scope = this.pendingScope();
    const command = request.command;
    demand(scope && request.branchId && command, 'invalid', '上次请求记录损坏，已清理');
    const original = { ...scope, taskId: request.branchId };
    const replay = await this.current(this.tasks.successionCommits(original, request.operationId));
    if (!replay) {
      this.tasks.ledger.removePending(scope, request.operationId);
      this.changed();
      demand(this.tasks.ledger.read({ ...scope, taskId: String(command['id']) }), 'stale', succeedReplayEnded);
      await this.refresh(true);
      return;
    }
    // 版本链为空（重放为空）时记录没有版本范围，接替分支的头就是新起点
    const head = replay.commits.at(-1)?.commitId ?? replay.base;
    const same =
      command['id'] === replay.taskId &&
      command['base'] === replay.base &&
      head === (request.range?.head ?? command['base']);
    demand(same, 'stale', '这条分支在本机已有变化，无法按原请求重试');
    let result: Record<string, unknown>;
    // 被接受时命令队列把记录留到落地之后；被拒绝时已清掉，查明更早那次已被接受的，没有记录可据
    let recorded = true;
    try {
      result = await this.enqueue({ ...command, commits: replay.commits }, request.operationId, confirmed);
    } catch (error) {
      if (this.tasks.ledger.pendingRequest(scope, request.operationId)) throw error;
      result = await this.refusedSuccession(scope, request, error);
      recorded = false;
    }
    await this.landSuccession(scope, request, result, recorded);
    this.changed();
  }
  /**
   * 重放的接替登记发出之后被明确拒绝（ADMIN-US-256 AC#5，命令队列已清掉记录）。以 `exists` 拒绝时先重读工作台：云端已有这一次的接替分支
   * （同一个标识、接替自原分支；标识是此设备为这一次生成的）说明更早的一次已被接受、回执已过保留期，按被接受落地。
   * 其余删掉接替标记的新分支、清掉标记（{@link TeamTasks.dropSuccession}），抛出服务端的拒绝。重读或删除没做成（另一个标签页正占着独占段、
   * 工作台已切换、断网）时把记录写回再抛出服务端的拒绝：需要处理里的条目、重试与放弃都还在，这条分支的推送仍被拦着，不会留下一个没有
   * 记录的接替标记（之后补写的记录会让重试越过那次推送）；没做成的那一步不另报，下次重试或放弃时再做。
   */
  private async refusedSuccession(
    scope: { userId: string; teamId: string; appId: string },
    request: PendingRequest,
    refusal: unknown
  ): Promise<Record<string, unknown>> {
    try {
      const earlier = await this.acceptedEarlier(request, refusal);
      if (earlier) return earlier;
      await this.current(this.tasks.dropSuccession({ ...scope, taskId: request.branchId! }, request.operationId));
    } catch {
      this.tasks.ledger.writePending(scope, { ...request, code: readableError(refusal).code });
      this.changed();
    }
    throw refusal;
  }
  /**
   * 重放的接替登记被以 `exists` 拒绝时，云端是不是已有这一次的接替分支（{@link CollaborationController.refusedSuccession}）：重读工作台，
   * 记录里的接替分支接替自原分支时交回同回执的结果（接替分支的头取记录里这一次的版本，重放为空时是新起点：它之后在别的设备上又前进了
   * 也一样，多出来的由拉取带来），否则为 null。
   */
  private async acceptedEarlier(request: PendingRequest, refusal: unknown): Promise<Record<string, unknown> | null> {
    if (!(refusal instanceof CollaborationError && refusal.code === 'exists')) return null;
    await this.current(this.refresh(true));
    const id = request.command?.['id'];
    const head = request.range?.head ?? request.command?.['base'];
    const successor = this.snapshot?.tasks.find(task => task.id === id);
    return successor?.succeededFrom === request.branchId ? { taskId: id, head } : null;
  }
  /**
   * 接替登记已被服务端接受之后的本机落地（ADMIN-US-256 AC#5，「确认结果」「重试」「重新发送」）：按接替标记改指
   * （{@link CollaborationController.settleSuccession}），之后才清记录。改指或之后的重读没做成时记录留着，改写为服务端已接受、本机还没落地
   * （不再写服务端没有收到，错误码记下），原样抛出；再点「确认结果」照常接手。
   * @param recorded - 见 {@link CollaborationController.landAccepted}
   */
  private async landSuccession(
    scope: { userId: string; teamId: string; appId: string },
    request: PendingRequest,
    value: Record<string, unknown>,
    recorded: boolean
  ): Promise<void> {
    await this.landAccepted(scope, request, recorded, () => this.settleSuccession(request, value));
  }
  /**
   * 服务端已接受、要在本机落地的请求：落地成功之后才清记录；没做成时记录留着，改写为服务端已接受、本机还没落地，原样抛出。期间记录被清掉，
   * 是另一个标签页做完了：不写回来；这一页没做成只因为它占着独占段时，按做成处理。
   * @param recorded - 开始落地时记录还在（「确认结果」，或重试时被接受）；重试被拒绝时命令队列已清掉记录，之后才查明更早那次已被接受的，
   *   不能据此认作别的标签页做完了，没做成时照样写回来
   * @param land - 本机落地，再做一次也不会重复
   */
  private async landAccepted(
    scope: SpaceScope,
    request: PendingRequest,
    recorded: boolean,
    land: () => Promise<void>
  ): Promise<void> {
    try {
      await land();
    } catch (error) {
      const { code } = readableError(error);
      const settled = recorded && !this.tasks.ledger.pendingRequest(scope, request.operationId);
      if (settled && code === 'running') return;
      if (!settled) this.tasks.ledger.writePending(scope, { ...request, missing: false, code });
      this.changed();
      throw error;
    }
    this.tasks.ledger.removePending(scope, request.operationId);
  }
  /**
   * 「确认结果」查到另存已被接受（ADMIN-US-232 AC#2）：修改落到新分支、原分支跟上之后才清记录，再切到新分支。先清记录的话，落地没做成时
   * 原分支上的修改看着仍没推送，用户会再另存出第二条。副本已由更新的应用打开过时此设备落不了地（ADMIN-US-292 AC#8），提示刷新页面。
   * 此设备已没有原分支时没有可落地的，直接切到新分支。
   */
  private async landConfirmedFork(scope: SpaceScope, request: PendingRequest, fork: AcceptedFork): Promise<void> {
    const original = { ...scope, taskId: fork.taskId };
    await this.landAccepted(scope, request, true, async () => {
      this.assertCopyCurrent();
      this.assertSaved();
      await this.refresh(true);
      if (!this.tasks.ledger.read(original)) return;
      if (this.task?.context.taskId !== fork.taskId) await this.openTask(fork.taskId);
      await this.current(this.archiveFork(fork, fork.head));
      await this.followFork(original, fork);
    });
    await this.enterFork(fork.taskId, fork.id);
  }
  /**
   * 「确认结果」查到接替登记已被接受（ADMIN-US-256 AC#5）：按原分支条目上的接替标记改指（{@link TeamTasks.adoptSuccession}）——原分支此后
   * 没有新的修改时删掉它的条目，打开着它的随之停到接替分支上，它成为打开着的分支；有新的修改时两条都留着。再重读工作台。打开着原分支、
   * 有未保存的输入时拦下（改指会换掉打开着的分支）。
   */
  private async settleSuccession(request: PendingRequest, value: Record<string, unknown>): Promise<void> {
    const scope = this.pendingScope();
    const head = value['head'];
    demand(scope && request.branchId, 'invalid', '上次请求记录损坏，已清理');
    demand(typeof head === 'string', 'internal', '服务端回执与版本不一致');
    if (this.task?.context.taskId === request.branchId) this.assertSaved();
    const original = { ...scope, taskId: request.branchId };
    const view = await this.current(this.tasks.adoptSuccession(original, { operationId: request.operationId, head }));
    if (view) this.task = view;
    await this.refresh(true);
  }
  /**
   * 「确认结果」查到已被接受：推送按已推送记账（不是当前分支时只改本机记录），其余命令只重读工作台。另存与接替登记不经这里。
   */
  private async settleAccepted(request: PendingRequest, value: Record<string, unknown>): Promise<void> {
    const scope = this.pendingScope();
    demand(scope, 'locked', '先进入工作台');
    // 本人的合并确认成功：来源分支不再起已合并的遮罩（ADMIN-US-235 AC#10）
    if (mergeCommands.includes(request.type) && request.branchId) this.acknowledgeMerged(request.branchId);
    // 此设备上已删掉这条分支（ADMIN-US-253）：没有要记账的，只重读工作台
    if (
      request.type === 'upload' &&
      request.branchId &&
      request.range &&
      this.tasks.ledger.read({ ...scope, taskId: request.branchId })
    ) {
      const context = { ...scope, taskId: request.branchId };
      const head = typeof value['head'] === 'string' ? value['head'] : request.range.head;
      if (this.task?.context.taskId === request.branchId)
        this.task = await this.current(this.tasks.acknowledge(context, request.operationId, head, this.tasks.epoch));
      else
        this.tasks.ledger.write(context, current => {
          demand(current, 'missing', '分支不存在');
          const uploads = current.uploads.filter(upload => upload.operationId !== request.operationId);
          // 不开着的分支（ADMIN-US-272 AC#4）：这次上传里的记录已推送，↑N 只剩不在这一批里的那几条（推送之后才保存的、排在后面还没传的
          // 版本里的）；没有记下这个数（升级前写下的本机记录）时按推送之后没再保存
          const rest = current.unpushedSaved ?? 0;
          return {
            ...current,
            remoteHead: head,
            registered: true,
            uploads,
            unpushed: rest,
            unpushedSince: rest ? current.unpushedSince : undefined,
            unpushedSaved: undefined
          };
        });
      // 不在推送段里，其他标签页收不到「推送完」：告诉它们，免得还显示没推送、还能再点重试（ADMIN-US-250）
      this.tasks.announceChange();
    }
    await this.refresh(true);
    // 合并的结果不确定、在发出它的那次页面载入里确认成功：视同成功返回，落地一次（ADMIN-US-235 AC#6）
    if (mergeCommands.includes(request.type)) await this.landMerge(request.operationId, value);
  }
  /** 变更类命令进入串行队列，read_notice、subscribe 直接执行；`confirmed` 的含义同 executeCommand。 */
  private enqueue(
    command: Omit<Command, 'operationId'> | Record<string, unknown>,
    operationId: string,
    confirmed: boolean
  ): Promise<Record<string, unknown>> {
    if (lightweight.includes(String(command.type))) return this.executeCommand(command, operationId);
    const epoch = this.generation;
    const previous = this.mutations?.epoch === epoch ? this.mutations.settled : Promise.resolve();
    const queued = structuredClone(command);
    const next = previous.then(() => {
      demand(epoch === this.generation, 'cancelled', '上下文已切换');
      return this.executeCommand(queued, operationId, undefined, confirmed);
    });
    this.mutations = {
      epoch,
      settled: next.then(
        () => undefined,
        () => undefined
      )
    };
    return next;
  }
  /** 一个工作台此刻的编号：团队页是它的取团队页的，否则取此设备上次在线读到的；没读到过时为 null。 */
  private knownSchemaVersion(scope: SpaceScope): number | null {
    const snapshot = this.snapshot;
    return snapshot && sameSpace(snapshot, scope) ? snapshot.schemaVersion : this.tasks.ledger.schemaVersion(scope);
  }
  /** 落盘清单所属的 用户 × 工作台。 */
  private schemaScope(): SpaceScope {
    demand(this.user, 'locked', '请联网验证身份后再打开工作台里的修改');
    return { userId: this.user.id, ...pick(this.activeWorkspace()) };
  }
  private activeWorkspace(): WorkspaceEntry {
    demand(this.workspace, 'missing', '先进入工作台');
    return this.workspace;
  }
  /**
   * 失效通知点到的 PR，连同团队页里同一条分支上、以及来源链经过这条分支（从它另存出来）的分支上的各条（ADMIN-US-262 AC#13、AC#14）：详情里的
   * 退回修改与必须处理讨论按分支连同来源链推导，一条上的审核或讨论变了，这些详情都要重读。团队页里没有的 PR 只按它自己；来源链按团队页里的
   * 分支记录追溯，记录不在团队页里的那一段追不到。
   */
  private branchPeers(data: WorkspaceSummary, prIds: readonly string[]): string[] {
    const named = new Set(data.prs.filter(pr => prIds.includes(pr.id)).map(pr => pr.taskId));
    const tasks = Object.fromEntries(data.tasks.map(task => [task.id, task]));
    const peers = data.prs.filter(pr => lineageOf(tasks, pr.taskId).some(id => named.has(id)));
    return [...new Set([...prIds, ...peers.map(pr => pr.id)])];
  }
  /** 读取一个 PR 的详情：以团队页里的 PR、成员与策略推导审批进度；PR 已不在团队页里时按版本已变化处理。 */
  private async fetchDetail(prId: string): Promise<PullRequestDetail> {
    const data = this.snapshot;
    const pr = data?.prs.find(item => item.id === prId);
    demand(data && pr, 'stale', '版本已变化，请刷新后重试');
    return this.reader.prDetail(this.activeWorkspace(), pr, data);
  }
  /**
   * 读取分支历史的一页。第一页必须从摘要里的头开始：读摘要之后分支又前进了，读到的就不是缓存键（摘要的头）的历史，
   * 按「版本已变化」处理，不显示也不提示，等下一次刷新换到新头后再读。
   */
  private async fetchHistory(branch: HistoryBranch, before: string | undefined): Promise<CommitPage> {
    const head = this.historyHead(branch);
    const range = this.historyRange(branch);
    demand(range, 'stale', '版本已变化，请刷新后重试');
    const page = await this.reader.history(this.activeWorkspace(), range, before === undefined ? {} : { before });
    demand(before !== undefined || page.commits[0]?.id === head, 'stale', '版本已变化，请刷新后重试');
    return page;
  }
  /** 读取共享记录；服务端的共享头已不是摘要的头时按「版本已变化」处理，等下一次刷新后再读。 */
  private fetchShared(head: string): Promise<SharedRecords> {
    return this.reader.records(this.activeWorkspace(), head);
  }
  /** 读取讨论线程的全部处理事件：逐页向前读到头，再翻成时间正序。 */
  private async fetchThreadEvents(threadId: string): Promise<Audit[]> {
    const workspace = this.activeWorkspace();
    const limit = auditPageSize.maximum;
    let page = await this.reader.audit(workspace, { threadId, limit });
    const newestFirst = [...page.events];
    while (page.nextBefore) {
      page = await this.reader.audit(workspace, { threadId, limit, before: page.nextBefore });
      newestFirst.push(...page.events);
    }
    return newestFirst.reverse();
  }
  /**
   * 内容缓存交付了新内容：前进代次并照常通知挂载方（挂载方据代次区分「数据真变了」与「纯提示噪音」，见 {@link CollaborationController.contentGeneration}）。
   */
  private contentArrived(): void {
    this.contentGeneration++;
    this.changed();
  }
  /**
   * 成员与邀请动作之后刷新团队页（成员表、邀请记录与授权随之更新）：动作已在平台生效，刷新失败只提示，不把动作当成失败。
   */
  private async refreshAfterMember(): Promise<void> {
    await this.refresh(true).catch((error: unknown) => this.failure(error));
  }
  /**
   * 发出一个成员与邀请动作（ADMIN-US-290 阶段 M）：成功后刷新团队页；结果不确定（`unavailable`，含适配层自动重发之后平台以版本或代次已变化
   * 拒绝的那种：被拒的可能正是之前那次已生效的写入）时重读团队页，用 `applied` 按读到的成员表与邀请记录判断这次是否已生效（它可以抛
   * `stale`）；核对不出以 `uncertain` 拒绝，用户按原参数重试。其余失败原样抛出。
   */
  private async memberAction(
    pending: Promise<unknown>,
    applied: (snapshot: WorkspaceSummary) => boolean
  ): Promise<void> {
    try {
      await pending;
    } catch (error) {
      if (!(error instanceof CollaborationError) || error.code !== 'unavailable') throw error;
      await this.refresh(true);
      demand(this.snapshot && applied(this.snapshot), 'uncertain', memberUncertain);
      return;
    }
    await this.refreshAfterMember();
  }
  /** 后台加载内容失败：版本已变化会随下一次刷新自动恢复，不提示；其余按统一的失败路径处理。 */
  private contentFailed(error: unknown): void {
    if (error instanceof CollaborationError && error.code === 'stale') return;
    void this.failure(error);
  }
  /**
   * 执行一条命令（ADMIN-US-232 起按分支的待确认记录）：离线时不发出、也不留记录；同一条分支上结果不确定的请求先按原幂等键核对
   * （D-29，{@link CollaborationController.reconcileBranch}），不再拦下。先查回执，已接受就用回执结果，否则发送；回执查不到、且这个请求已超过自动重试期限时，服务端可能已
   * 清理回执，重发可能让它生效两次（例如重复评论），所以不再自动发送、保留记录并抛出 `expired`，由用户核对后重新发送
   * （`confirmed` 为 true）或放弃。发出之后结果不确定（含已被接受、但之后的刷新或落地失败）时记下或保留待确认记录；得到明确结果时
   * 清掉。成员与邀请动作不经这里（ADMIN-US-290 阶段 M，{@link CollaborationController.members}）。
   *
   * 命令发到执行它的那一边、回执也到那一边查（阶段 E2，{@link CommandRoute}）：走平台的命令先翻成平台请求再发，那一份随待确认记录存下，
   * 重试与重新发送时原样再发。
   */
  private async executeCommand(
    command: Omit<Command, 'operationId'> | Record<string, unknown>,
    operationId: string,
    workspaceOverride?: WorkspaceEntry,
    confirmed = false
  ): Promise<Record<string, unknown>> {
    demand((workspaceOverride ?? this.workspace) && this.user, 'locked', '先登录并进入工作台');
    demand(this.online, 'offline', offlineBlocked);
    const workspace = workspaceOverride ?? this.workspace!;
    const scope = { userId: this.user.id, ...pick(workspace) };
    const epoch = this.generation;
    const request = { ...command, operationId } as Command;
    const durable = !lightweight.includes(request.type);
    const branch = this.commandBranch(request);
    if (durable && !workspaceOverride) await this.current(this.reconcileBranch(branch.id, operationId), epoch);
    const previous = durable ? this.tasks.ledger.pendingRequest(scope, operationId) : undefined;
    if (mergeCommands.includes(request.type) && !this.mergeOrigins.has(operationId))
      this.mergeOrigins.set(operationId, this.localMainHead());
    const merging = mergeCommands.includes(request.type) ? branch.id : null;
    if (merging) this.mergingHere.add(merging);
    // 重试同一请求时沿用首次发出的时间，自动重试期限从第一次发出算起
    const createdAt = previous?.createdAt ?? Date.now();
    let acknowledged = false;
    let sent = false;
    // 发给平台的那一份请求：重试时原样再发上次存下的，不重新翻译（ADMIN-US-290 阶段 E2）；Admin 自己的命令没有
    let team = previous?.team ?? null;
    try {
      const receipt = durable ? await this.commands.receipt(workspace, request) : { status: 'unknown' };
      demand(epoch === this.generation, 'cancelled', '上下文已切换');
      let result: Record<string, unknown>;
      if (receipt.status === 'accepted' && 'value' in receipt) {
        acknowledged = true;
        result = receipt.value!;
      } else {
        demand(
          confirmed || !retryWindowPassed(createdAt),
          'expired',
          '上次请求已超过回执保留期，无法确认是否已生效，请核对工作台状态后重新发送或放弃'
        );
        // 翻译要先读平台此刻的状态：到这里失败时没有发出，不留、也不清待确认记录
        team ??= await this.commands.prepare(workspace, request);
        demand(epoch === this.generation, 'cancelled', '上下文已切换');
        // 核对上下文之后立刻发出，中间不能再有 await：之后才换的账号，send() 看不出来
        sent = true;
        result = await this.commands.send(workspace, request, team);
        acknowledged = true;
      }
      demand(epoch === this.generation, 'cancelled', '上下文已切换');
      if (merging) this.acknowledgeMerged(merging);
      await this.current(this.refresh(true), epoch);
      if (request.type === 'fork')
        await this.current(this.archiveFork(request, request.commits.at(-1)?.commitId), epoch);
      // 接替登记（ADMIN-US-256）的重放被接受时由它按接替标记改指之后再清记录：改指失败时记录留着，「确认结果」照常接手
      if (previous && request.type !== 'succeed') this.tasks.ledger.removePending(scope, operationId);
      if (mergeCommands.includes(request.type)) await this.landMerge(operationId, result);
      return result;
    } catch (error) {
      if (merging) this.mergingHere.delete(merging);
      const code = readableError(error).code;
      // 发出之后结果不确定、或已被接受但之后没走完：记下（或保留）待确认记录；发出之后得到明确拒绝：清掉
      if (durable && (acknowledged || (sent && uncertainCodes.includes(code)))) {
        const record = pendingRecord(request, branch, createdAt, code, team);
        // 只查到了回执、手上没有平台请求的不记：结果已经知道，缺了请求的记录又重发不了（{@link untranslatedRecord}）
        if (!untranslatedRecord(record)) this.tasks.ledger.writePending(scope, record);
        this.changed();
      } else if (previous && sent) this.tasks.ledger.removePending(scope, operationId);
      demand(epoch === this.generation, 'cancelled', '上下文已切换');
      throw error;
    }
  }
  /**
   * 合并之后的本机落地（ADMIN-US-235 步骤一，契约 C07 显式边界的例外）：本页发出的合并成功后，本机主干快进到这次合并（之后别人的合并
   * 留给 ↓N），当前位置按拉取的规则跟上；来源分支正是当前分支、且它没有未推送的修改时回到「主干」（AC#10）。不计一轮、不进最近活动。
   * 有未保存的输入、本机主干头已不是发出时的那个、或落地没有完成（拿不到独占段、导入被拒、断网）时不落地：合并已在服务端生效，不回滚
   * 也不重试，这次合并计入 ↓N，由用户拉取（AC#6）。没有落地的原因记进 {@link CollaborationController.landingSkip} 并写进控制台。
   */
  private async landMerge(operationId: string, result: Record<string, unknown>): Promise<void> {
    const from = this.mergeOrigins.get(operationId);
    this.mergeOrigins.delete(operationId);
    const head = result['head'];
    const open = this.task;
    const workspace = this.workspace;
    if (!from || typeof head !== 'string') return this.skipLanding({ operationId, reason: 'origin' });
    if (!open || !workspace) return this.skipLanding({ operationId, reason: 'closed' });
    if (this.unsavedInput) return this.skipLanding({ operationId, reason: 'unsaved' });
    const epoch = this.generation;
    const landed = await this.tasks.landMerge(open.context, this.download(workspace), { head, from }).then(
      value => value ?? ({ operationId, reason: 'moved' } as const),
      // 本机副本问题照样登记（主干镜像上有本机修改时内核停在镜像上，要起遮罩），不提示：这次合并留给拉取
      async (error: unknown): Promise<MergeLandingSkip> => {
        const fault = localCopyOf(error);
        if (fault) await this.noteLocalCopy(fault);
        return landingFailure(operationId, error);
      }
    );
    if ('reason' in landed) return this.skipLanding(landed);
    if (epoch !== this.generation) return;
    if (this.task?.context.taskId === open.context.taskId) this.task = landed.view;
    this.landingSkip = null;
    this.landing = { head, summary: landed.summary };
    const view = landed.view;
    if (result['taskId'] === open.context.taskId && view.nameSource !== 'unnamed' && settled(view)) {
      // 来源分支落地后视图已稳定（settled）：账本里可能还留着合并前没清掉的陈旧 ↑N（记得的分支下拉按它把「已合并」也列出来），
      // 显式清零，菜单才按「已合并 · 无未推送」过滤进「已归档」
      if (this.tasks.ledger.read(open.context))
        this.tasks.ledger.write(open.context, current => ({ ...current!, ...nothingUnpushed }));
      await this.switchBranch(null).catch(error => this.failure(error));
    }
    this.changed();
  }
  /** 合并之后没有落地：记下原因、写进控制台（诊断用），合并照常成功，这次合并留给 ↓N（ADMIN-US-235 AC#6）。 */
  private skipLanding(skip: MergeLandingSkip): void {
    this.landingSkip = skip;
    console.warn('[merge-landing] skipped', skip);
  }
  /**
   * 撤下一条已合并分支上的待确认上传（ADMIN-US-235 AC#3）：没被接受的版本已随搬到新分支带走（服务端没有收到，已合并的分支也不再收），
   * 它们的结果不确定条目随之消失。
   */
  private dropUploadRequests(branchId: string): void {
    const scope = this.pendingScope();
    if (!scope) return;
    for (const request of this.pendingRequests())
      if (request.type === 'upload' && request.branchId === branchId)
        this.tasks.ledger.removePending(scope, request.operationId);
  }
  /**
   * 拉取落地之后停在已合并的分支上（ADMIN-US-235）：没有未推送的修改就回到「主干」（AC#2）；有、还没处理过时搬到新分支（AC#3、AC#4）。
   * 有存成了却没确认上传的版本时不搬（`pending`），先由需要处理里结果不确定的那一条确认。
   */
  private async followMergedPull(view: TaskView): Promise<void> {
    const taskId = view.context.taskId;
    if (this.task?.context.taskId !== taskId || view.nameSource === 'unnamed' || !this.branchMerged(taskId)) return;
    this.acknowledgeMerged(taskId);
    if (settled(view)) return this.switchBranch(null);
    if (this.tasks.ledger.read(view.context)?.mergedMove) return;
    await this.moveMerged(taskId).catch((error: unknown) => {
      if (!(error instanceof CollaborationError && error.code === 'pending')) throw error;
    });
  }
  /**
   * 拉取落地之后停在已在另一台设备更新的分支上（ADMIN-US-256 步骤三，AC#4）：此设备上它没有任何内容时跟到沿接替关系走到头的那条接替分支
   * （名称不变）；那条已合并时按 ADMIN-US-235 的规则回到「主干」。有内容时不跟，修改原样留着，由需要处理里的 `succeeded` 条目写明两条出路；
   * 此设备自己发出的接替登记结果还不确定时也不跟（确认结果接手）。
   */
  private async followSucceeded(view: TaskView, epoch: number): Promise<void> {
    const taskId = view.context.taskId;
    if (this.task?.context.taskId !== taskId || view.nameSource === 'unnamed' || !settled(view)) return;
    const successor = this.successorOf(taskId);
    const workspace = this.workspace;
    if (!successor || !workspace) return;
    if (this.branchMerged(successor.id)) return this.switchBranch(null);
    this.task = await this.current(
      this.tasks.followSuccessor(view.context, successor, this.download(workspace)),
      epoch
    );
  }
  /**
   * 一条本机分支已在另一台设备更新时沿接替关系走到头的那条接替分支（ADMIN-US-256 步骤三）：团队页里它被接替了、而此设备上没有它的接替标记
   * 与结果待确认的接替登记（那是此设备自己发出的，AC#5 由确认结果接手）。不是这样、或第一条接替分支还没读进团队页时为 null。
   */
  private successorOf(taskId: string): Task | null {
    const data = this.snapshot;
    const scope = this.pendingScope();
    if (!data || !scope) return null;
    if (this.tasks.ledger.read({ ...scope, taskId })?.succession) return null;
    if (this.pendingRequests().some(request => request.type === 'succeed' && request.branchId === taskId)) return null;
    return finalSuccessor(data.tasks, taskId);
  }
  /** 接替分支自己的版本数（↓N 的分支部分，ADMIN-US-256 步骤三）：云端头沿第一父链走到它的起点，最多数到 100。 */
  private async successorAhead(workspace: WorkspaceEntry, successor: Task): Promise<number> {
    if (successor.head === successor.base) return 0;
    const page = await this.reader.history(workspace, { head: successor.head, until: successor.base }, { limit: 100 });
    return page.commits.length;
  }
  /**
   * 逐项选择后搬到新分支两段共同的前置（ADMIN-US-256 AC#7，同 {@link CollaborationController.moveMerged}）：有未保存的输入时拦下；这条分支
   * 要已合并（`state`）；本机主干要已拉取到最新（`behind`，读不到时 `offline`）；这条分支上没传完的上传先按原幂等键确认结果（已被接受的已随
   * 合并进了主干，不再算作要搬的修改；仍待确认的由本机任务以 `pending` 拒绝）。
   * @returns 这条已合并分支的本机记录键
   */
  private async mergedMoveContext(branchId: string): Promise<Context> {
    this.assertSaved();
    const scope = this.pendingScope();
    demand(this.user && this.workspace && scope, 'locked', '先进入工作台');
    demand(this.branchMerged(branchId), 'state', '这条分支还没有合并');
    const behind = await this.pendingMain();
    demand(behind !== null, 'offline', offlineBlocked);
    demand(behind === 0, 'behind', '先拉取主干的新版本，再搬到新分支');
    for (const request of this.pendingRequests())
      if (request.type === 'upload' && request.branchId === branchId) await this.confirmRequest(request.operationId);
    return { ...scope, taskId: branchId };
  }
  /** 新分支的名字：给定的名字被我的分支占用时依次加序号。 */
  private freeName(base: string): string {
    const taken = new Set(this.branchMenu().map(item => item.name));
    for (let index = 1; ; index++) {
      const name = index === 1 ? base : `${base} ${index}`;
      if (!taken.has(name)) return name;
    }
  }
  /** 一条分支名下有没有已合并的变更请求（服务端拒绝向它上传的同一个条件），按团队页判定。 */
  private branchMerged(taskId: string): boolean {
    return !!this.snapshot?.prs.some(pr => pr.taskId === taskId && pr.status === 'merged');
  }
  /** 记下这条分支的已合并遮罩已确认（本机记录里有它时）。 */
  private acknowledgeMerged(taskId: string): void {
    const scope = this.pendingScope();
    if (!scope) return;
    const context = { ...scope, taskId };
    if (!this.tasks.ledger.read(context)) return;
    this.tasks.ledger.write(context, current => ({ ...current!, mergedSeen: true }));
  }
  /**
   * 当前分支被别人合并了（ADMIN-US-235 AC#2）：没有别的遮罩、首次载入已结束、这台设备还没确认过它时起 `merged` 遮罩（遮罩下的数据与
   * 表单不动）。本页正在合并它、或它一键合并到主干的结果还没确认时不起。
   */
  private followMerged(): void {
    const task = this.task;
    // 遮罩在的期间离开了那条分支（切换、回到主干）：遮罩随之撤下
    if (this.gate?.reason === 'merged' && task?.context.taskId !== this.gate.branchId) this.gate = null;
    // 遮罩在的期间这条分支上又存了修改（或推送、放弃清零了）：去向跟着此刻的未推送修改改写（AC#5、AC#7）
    if (this.gate?.reason === 'merged' && task && this.gate.unpushed === settled(task))
      this.gate = { ...this.gate, unpushed: !settled(task) };
    if (this.gate || this.spaceLoading || !task || task.nameSource === 'unnamed') return;
    const taskId = task.context.taskId;
    if (!this.branchMerged(taskId) || this.mergingHere.has(taskId)) return;
    if (this.tasks.ledger.read(task.context)?.mergedSeen) return;
    if (this.pendingRequests().some(request => request.type === 'merge_branch' && request.branchId === taskId)) return;
    this.gate = { reason: 'merged', branchId: taskId, branch: task.name, unpushed: !settled(task) };
  }
  /**
   * 当前分支在另一台设备被归档了（ADMIN-US-253 AC#15）：没有别的遮罩、首次载入已结束、这台设备还没为它起过时起 `archived` 遮罩（遮罩下的
   * 数据与表单不动）；离开这条分支或它被恢复时撤下。
   */
  private followArchived(): void {
    const task = this.task;
    const archived = (id: string) => !!this.snapshot?.tasks.find(item => item.id === id)?.archivedAt;
    if (
      this.gate?.reason === 'archived' &&
      (task?.context.taskId !== this.gate.branchId || !archived(this.gate.branchId))
    )
      this.gate = null;
    if (this.gate || this.spaceLoading || !task?.registered || !archived(task.context.taskId)) return;
    if (this.tasks.ledger.read(task.context)?.archivedSeen) return;
    this.gate = { reason: 'archived', branchId: task.context.taskId, branch: task.name };
  }
  /**
   * 命令所在的分支：推送、另存、送审、一键合并到主干（ADMIN-US-262）与分支的改名、归档、恢复、删除（ADMIN-US-253）是它的任务，合并是变更
   * 请求的来源分支；其余不带分支。
   */
  private commandBranch(request: Command): { id: string | null; name: string | null } {
    const taskId =
      (
        request.type === 'upload' ||
        request.type === 'fork' ||
        request.type === 'submit' ||
        request.type === 'merge_branch' ||
        request.type === 'succeed' ||
        request.type === 'rename_task' ||
        request.type === 'archive_task' ||
        request.type === 'restore_task' ||
        request.type === 'delete_task' ||
        request.type === 'transfer_task' ||
        request.type === 'answer_transfer' ||
        request.type === 'cancel_transfer'
      ) ?
        request.taskId
      : request.type === 'merge' || request.type === 'approve_merge' ?
        (this.snapshot?.prs.find(pr => pr.id === request.prId)?.taskId ?? null)
      : null;
    if (!taskId) return { id: null, name: null };
    const name = this.snapshot?.tasks.find(task => task.id === taskId)?.name ?? this.task?.name ?? null;
    return { id: taskId, name };
  }
  /** 全局会话的身份确认或变化了：跟随它（串行，后到的等前一个落定）。 */
  private readonly identityChanged = () => {
    void this.follow().catch(error => this.failure(error));
  };
  /**
   * 页面回到前台立即按修订号核对一次（ADMIN-US-263 AC#4）：后台标签页的定时器会被浏览器节流，周期核对可能被压到很久之后，
   * 回到前台时比等下一轮更快补齐错过的广播。
   */
  private readonly onPageVisible = () => {
    if (!this.disposed && this.visibility?.visibilityState === 'visible')
      void this.catchUp().catch(error => this.failure(error));
  };
  /**
   * 进入工作台后开始周期修订号核对（ADMIN-US-263 AC#4）：观察页不依赖单条信号，错过广播或频道静默断线也能在下一轮补齐；
   * 只在第一次进入时建立，切换团队、断线期间照常运行，页面回到前台时另按 {@link CollaborationController.onPageVisible} 立即核对一次。
   */
  private startRevisionWatch(): void {
    if (this.catchUpTimer) return;
    this.catchUpTimer = setInterval(
      () => {
        if (this.disposed) return;
        void this.catchUp().catch(error => this.failure(error));
      },
      testLimit('workspace-revision-poll-ms', 10_000)
    );
    this.visibility?.addEventListener('visibilitychange', this.onPageVisible);
  }
  /**
   * 跟随全局会话的身份：没有身份即锁定（离线时说明要先联网验证）；换了账号先锁定原账号的本机上下文；
   * 离线时按缓存授权恢复可解锁的本机任务，在线时登记本机任务账本并读取可访问的团队。
   */
  private follow(): Promise<void> {
    const next = this.identity.then(() => this.adoptIdentity());
    this.identity = next.catch(() => undefined);
    return next;
  }
  private async adoptIdentity(): Promise<void> {
    if (this.disposed) return;
    const identity = this.session.user;
    if (!identity) {
      if (this.user || this.workspace || this.offlineDrafts.length) await this.lock();
      demand(this.session.online, 'locked', '请联网验证身份后再打开工作台里的修改');
      return;
    }
    if (this.user && this.user.id !== identity.id) await this.lock();
    const epoch = ++this.authGeneration;
    if (!this.session.online) {
      const drafts = await this.current(
        this.tasks.coldRestore(identity.id, this.session.expiresAt, Date.now()),
        this.generation,
        epoch
      );
      this.offlineDrafts = drafts;
      this.user = identity;
      this.online = false;
      this.changed();
      return;
    }
    this.user = identity;
    await this.tasks.login(identity.id);
    if (epoch !== this.authGeneration) return;
    this.online = true;
    const cached = this.cachedWorkbench();
    if (cached) this.changed();
    const workspaces = await this.current(this.reader.workspaces(), null, epoch);
    const opened = this.workspace ?? cached;
    if (opened && !workspaces.some(entry => sameSpace(entry, opened))) {
      await this.lockTeam(true, workspaces);
      return;
    }
    this.workspaces = workspaces;
    this.directoryLoaded = true;
    this.changed();
  }
  private async openCachedWorkspace(workspace: WorkspaceEntry, user: Identity, epoch: number): Promise<void> {
    await this.current(this.tasks.coldRestore(user.id, this.session.expiresAt, Date.now()), epoch);
    const authorized = this.workbench();
    if (this.directoryLoaded && (!authorized || !sameSpace(authorized, workspace))) return;
    this.workspace = authorized ?? workspace;
    this.snapshot = null;
    this.resetContents();
    const scope = { userId: user.id, ...pick(workspace) };
    this.showTask(await this.current(this.locateOrGate(scope, { verified: false, localFirst: true }), epoch));
    await this.current(this.noteRepairing(scope), epoch);
    if (this.online) void this.refresh().catch(error => this.cachedWorkspaceFailure(error, epoch));
  }
  private async cachedWorkspaceFailure(error: unknown, epoch: number): Promise<void> {
    if (epoch !== this.generation || this.disposed) return;
    if (error instanceof CollaborationError && lockingCodes.includes(error.code)) {
      await this.lockTeam(true);
      return;
    }
    await this.failure(error);
  }
  /**
   * 进入空间即开库（ADMIN-US-237）：此设备首次进入时载入主干，期间 {@link CollaborationController.spaceLoading}；
   * 失败时记 {@link CollaborationController.spaceLoadFailed} 并提示原因，不放行到页面。
   */
  private async loadSpace(workspace: WorkspaceEntry, user: Identity, epoch: number, resume = false): Promise<void> {
    const scope = { userId: user.id, teamId: workspace.teamId, appId: workspace.appId };
    this.spaceLoading = !this.tasks.ledger.spaceLoaded(scope);
    this.spaceLoadFailed = false;
    const recorded = this.tasks.ledger.spaceLoadProgress(scope) ?? { loaded: 0, total: null };
    this.spaceLoad = this.spaceLoading ? { state: 'running', ...recorded, reason: null } : null;
    this.changed();
    const report = (progress: SpaceLoadProgress) => {
      if (epoch !== this.generation || this.spaceLoad?.state !== 'running') return;
      if (this.spaceLoad.loaded === progress.loaded && this.spaceLoad.total === progress.total) return;
      this.spaceLoad = { state: 'running', ...progress, reason: null };
      this.changed();
    };
    // 另一个标签页正在载入时本页排队等锁：照它记在本机记录里的进度显示同一进度（ADMIN-US-239 AC#3）
    const follow =
      this.spaceLoading ?
        setInterval(() => {
          const progress = this.tasks.ledger.spaceLoadProgress(scope);
          if (progress) report(progress);
        }, 500)
      : undefined;
    try {
      // 应用比工作台旧时首次载入同样停下，不导入部分版本（ADMIN-US-246 AC#7）：刷新载入新应用后重试
      if (this.spaceLoading) this.assertAppCurrent();
      await this.current(this.tasks.enterSpace(scope, this.download(workspace), report, { resume }), epoch);
      this.spaceLoad = null;
    } catch (error) {
      if (error instanceof CollaborationError && error.code === 'cancelled') throw error;
      // 断网时读取源报的是请求没有送到（`unavailable`），不是网络错误：以浏览器此刻的网络状态为准（ADMIN-US-239 AC#2）
      const readable = readableError(error, this.schema());
      const stopped = loadStopped(
        error,
        readable.message,
        this.spaceLoad ?? { state: 'running', ...recorded, reason: null },
        !navigator.onLine
      );
      this.spaceLoadFailed = true;
      this.spaceLoad = stopped;
      // 提示条与载入页写同一个原因（同一套判定：存储写不下优先于断网）
      this.notifyFailure(stopped.reason, readable);
    } finally {
      clearInterval(follow);
      if (epoch === this.generation) {
        this.spaceLoading = false;
        this.changed();
      }
    }
    if (!this.spaceLoadFailed && epoch === this.generation) {
      const editable = this.editableIn(user.id);
      const scope = { userId: user.id, ...pick(workspace) };
      const lockStamp = this.confirmedStamp(scope);
      this.showTask(await this.current(this.locateOrGate(scope, { editable, lockStamp }), epoch));
      await this.noteRepairing(scope);
    }
  }
  /**
   * 云端主干头沿第一父链走到本机主干头之间的版本数（最多 100）。走到根也没遇到、本机主干头反过来也走不到云端主干头时，本机主干头不在
   * 云端主干上（ADMIN-US-236 检测点 2）：登记需要重新载入，返回 null（未知）；反过来走到了说明只是本页的团队页落后于本机（另一个标签页
   * 刚拉取过），主干部分为 0。一页没读完的不下结论。
   */
  private async mainBehind(workspace: WorkspaceEntry, head: string, local: string): Promise<number | null> {
    const page = await this.reader.history(workspace, { head, until: local }, { limit: 100 });
    if (chainEnd(page, local) !== 'root') return page.commits.length;
    const back = await this.reader.history(workspace, { head: local, until: head }, { limit: 100 });
    if (chainEnd(back, head) !== 'root') return 0;
    await this.noteLocalCopy({
      subkind: 'reload',
      cause: 'main-off-chain',
      branchId: null,
      commitId: local,
      entryCount: null
    });
    return null;
  }
  /**
   * 一个主干版本比本机主干头新几个版本（ADMIN-US-249 AC#14）：在云端主干头到本机主干头之间（第一父链，最多 100 个）就是要先拉取的数量，
   * 不在其间（本机已有它）为 0。
   * @param version - 主干上的版本（远端分支的起点）
   */
  private async mainAhead(version: string): Promise<number> {
    const local = this.localMainHead();
    const data = this.snapshot;
    if (!local || !data || !this.workspace || version === local || data.head === local) return 0;
    const page = await this.reader.history(this.workspace, { head: data.head, until: local }, { limit: 100 });
    const index = page.commits.findIndex(commit => commit.id === version);
    return index === -1 ? 0 : page.commits.length - index;
  }
  /**
   * 确定位置；位置自检发现主干镜像上有本机修改时（ADMIN-US-250 AC#7）起 `mirror-dirty` 遮罩、不停到任何分支上，登记误写条目，
   * 出路是「搬到新分支」（ADMIN-US-236）与本机数据。定位置续做完了中断的「搬到新分支」时登记误写条目已解决（{@link resolveSettledMirror}）。
   */
  private async locateOrGate(
    scope: { userId: string; teamId: string; appId: string },
    options: {
      readonly editable?: boolean;
      readonly verified?: boolean;
      readonly lockStamp?: number;
      readonly localFirst?: boolean;
    }
  ): Promise<TaskView> {
    // 没有编辑权时不找回（同 `TeamTasks.locate` 的默认：有编辑权）
    const { editable = true } = options;
    if (editable && !options.localFirst) await this.pinParkedTask(scope);
    // 找回本机记录缺失的分支时，按当前身份名下的云端分支恢复登记状态与名称（ADMIN-US-249）
    const remote = (this.snapshot?.tasks ?? []).filter(task => task.ownerId === scope.userId);
    try {
      return await this.locateResolvingMirror(scope, { ...options, remote });
    } catch (error) {
      if (error instanceof CollaborationError && error.code === 'mirror-dirty')
        await this.strandOnMirror('mirror-write');
      throw error;
    }
  }
  /**
   * 进入、跟随与重新定位置时定位工作分支用的本机前置条件：团队页成员列表里我有没有编辑权（不是入口显隐，服务端照旧逐条裁决）。
   * 团队页还没读到时（本机副本优先打开，进入被位置自检拦下就没有走到后台读团队页那一步）不当作没有编辑权：同 `TeamTasks.locate` 的默认按有编辑权
   * 定位置，回到原来的分支；读到团队页之后按成员列表判定。
   */
  private editableIn(userId: string): boolean {
    const snapshot = this.snapshot;
    if (!snapshot) return true;
    return !!snapshot.members.find(m => m.id === userId)?.permissions.includes('edit');
  }
  /**
   * 跟随时关库重开、重新定位置（ADMIN-US-250 的跟随方）：同 {@link locateOrGate} 的位置自检，主干镜像上有本机修改时起遮罩并交回 null
   * （不停到任何分支上），其余错误照常抛出。
   */
  private async locateOrStrand(scope: SpaceScope, editable: boolean): Promise<TaskView | null> {
    try {
      return await this.locateResolvingMirror(scope, {
        editable,
        lockStamp: this.confirmedStamp(scope),
        reopen: true
      });
    } catch (error) {
      if (!(error instanceof CollaborationError && error.code === 'mirror-dirty')) throw error;
      await this.strandOnMirror('mirror-write');
      return null;
    }
  }
  /**
   * 定位置（`TeamTasks.locate`）的唯一入口：进入、离线进入、跟随与重新定位置都经它。定位置成功与出错之后都取走续做完中断轻修复的记号
   * （{@link resolveSettledMirror}）——出错时先于调用方随后起的遮罩，「搬到新分支」开头续做完、随即按主干镜像已干净拒绝的那一次也由它在
   * 随后的重新定位置里取走。
   */
  private async locateResolvingMirror(
    scope: SpaceScope,
    options: Parameters<TeamTasks['locate']>[1]
  ): Promise<TaskView> {
    try {
      return await this.tasks.locate(scope, options);
    } finally {
      this.resolveSettledMirror(scope);
    }
  }
  /**
   * 定位置续做完了中断的轻修复时（ADMIN-US-236，`TeamTasks.takeSettledMirrorMove`）登记误写条目已解决：修改已在新分支上、主干镜像已放弃
   * 干净，落盘的条目由内核撤下、拉取随之恢复。定位置成功与出错之后都调用（{@link locateResolvingMirror}）；出错时先于遮罩的登记，同一条目
   * 随后的「发现」覆盖它。期间本页换了工作台时不取（登记会排到那个工作台上），留给下次进入这个工作台的定位置。
   */
  private resolveSettledMirror(scope: SpaceScope): void {
    if (this.localCopyScope() !== JSON.stringify([scope.userId, scope.teamId, scope.appId])) return;
    if (this.tasks.takeSettledMirrorMove(scope)) this.queueLocalCopy({ type: 'resolved', id: 'local-copy:mirror' });
  }
  /**
   * 本页没有打开着的分支（被位置自检拦在主干镜像上，或本页的修复没做完）时重新定位置（ADMIN-US-236 AC#8）：关库重开、重新定位置，
   * 不刷新即恢复；镜像上仍有本机修改就照旧起遮罩。
   */
  private async relocate(): Promise<void> {
    const user = this.user;
    const workspace = this.workspace;
    if (!user || !workspace) return this.changed();
    this.closeTask();
    this.changed();
    const editable = this.editableIn(user.id);
    const epoch = ++this.generation;
    const view = await this.current(this.locateOrStrand({ userId: user.id, ...pick(workspace) }, editable), epoch);
    if (view) this.showTask(view);
  }
  /**
   * 库停在主干镜像上、镜像上有本机修改（ADMIN-US-236 AC#1）：起 `mirror-dirty` 遮罩，列出误写的记录（按记录折叠，显示名取标题字段），
   * 登记误写条目（条数与遮罩列出的一致）。库已关（离开了工作台）、已不在主干镜像上或镜像已干净时什么都不做：失败处理里调用，不再抛错。
   * @param cause - 成因码（`mirror-write`，或平台的 `dirty_working_tree`）
   */
  private async strandOnMirror(cause: string): Promise<void> {
    const database = this.tasks.database;
    if (!database) return;
    const status = await database.tree.status();
    if (status.branchId !== sharedBranchId || (!status.entryCount && !status.restoring)) return;
    const { entries } = await database.tree.diff();
    // 清单可能还在途（新开页面的冷窗口）：等它读完再取名，不用回退名冻结遮罩；版本未知时按没有清单取名（同原行为）
    const version = this.currentSchemaVersion();
    const schema = version === null ? undefined : await this.schemas.load(String(version));
    const records = mirrorRecords(entries, schema);
    this.gate = { reason: 'mirror-dirty', records };
    this.queueLocalCopy({
      type: 'found',
      item: localCopyItem({ subkind: 'mirror', cause, at: Date.now(), count: records.length })
    });
  }
  /** 提示失败的原因；原始消息只进折叠的技术详情（ADMIN-US-232）。 */
  private notifyFailure(message: string, { code, raw }: ReadableError): void {
    this.notify(message, 'error');
    this.messageDetail = raw ? { code, raw } : null;
  }
  /**
   * 登记一处本机副本问题（ADMIN-US-236）：误写起遮罩并登记（遮罩已是误写时不重读）；需要重新载入的写明此设备上将保留的未推送修改
   * 与涉及的分支，版本图损坏的是当前分支时挂在它上面、拦它的推送。还没进入工作台时没有可登记的地方。
   */
  private async noteLocalCopy(fault: LocalCopyFault): Promise<void> {
    if (!this.user || !this.workspace) return;
    if (fault.subkind === 'mirror') {
      if (this.gate?.reason !== 'mirror-dirty') await this.strandOnMirror(fault.cause);
      return this.changed();
    }
    this.queueLocalCopy({ type: 'found', item: localCopyItem(this.reloadFacts(fault, this.user.id, this.workspace)) });
    this.changed();
  }
  /** 需要重新载入的条目事实：此设备上这个工作台各分支本机记录里的 ↑N 之和与有修改的分支名；损坏的是当前分支时带上它。 */
  private reloadFacts(
    fault: LocalCopyFault,
    userId: string,
    workspace: SpaceKey
  ): Extract<LocalCopyFacts, { subkind: 'reload' }> {
    const entries = this.tasks.ledger.list(userId).filter(entry => sameSpace(entry.context, workspace));
    const pending = entries.filter(entry => entry.unpushed > 0);
    const open = this.task;
    const corrupted = fault.cause === 'commit_graph_corrupted' && open !== null && fault.branchId === open.branchId;
    return {
      subkind: 'reload',
      cause: fault.cause,
      at: Date.now(),
      unpushed: pending.reduce((sum, entry) => sum + entry.unpushed, 0),
      branches: pending.map(entry => entry.name || tx('主干')),
      current: corrupted ? { taskId: open.context.taskId, name: open.name || tx('主干') } : null,
      branchId: fault.branchId,
      commitId: fault.commitId,
      unfinished: false
    };
  }
  /** 修复完成之后重开（被另一个标签页的重新载入遮住的这一页）：撤遮罩，按进入工作台的路径重开库、定位置。 */
  private async resumeAfterRepair(): Promise<void> {
    this.repairHeld = false;
    this.gate = null;
    this.changed();
    const user = this.user;
    const workspace = this.workspace;
    if (!user || !workspace) return;
    await this.loadSpace(workspace, user, ++this.generation);
  }
  /** 重新载入的导出：编辑界面先卸载（导出要逐条切换分支），读完回到原分支（导出自己切回）再交回编辑界面。 */
  private async exportForReload(scope: SpaceScope): Promise<ReloadExport> {
    const open = this.task;
    const schema = await this.loadSchema();
    this.closeTask();
    this.changed();
    try {
      return await this.tasks.exportReload(scope, { schema, mirrorName: () => mirrorMoveName(Date.now()) });
    } finally {
      // 导出读完已回到原分支：只重读，不再切一次（再切会让另一个标签页里开着的表单按激活次数变了被拒）
      if (open) this.showTask(await this.tasks.view(open.context));
    }
  }
  /**
   * 重新载入的预检（ADMIN-US-236 步骤 2）：在线；会话有效、对工作台仍有查看权（读一次可访问的工作台）；重读团队页，应用比工作台旧时停下
   * （移除之后旧应用载不回新版本，ADMIN-US-292 AC#5）；结果不确定的请求先各确认一次，
   * 仍有不确定的停下——服务端已接受、只是本机落不了地的另存不算：新分支已在云端，它落不了地常常正是因为副本损坏，记录随旧副本撤下
   * （一时连不上或另一个标签页正占着的，再试一次就能落地，照样停下）；经账号通道询问各标签页，任一有未保存的输入就停下并写明是哪个标签页。通过时交回另外开着工作台的标签页数。
   */
  private async reloadPrecheck(workspace: WorkspaceEntry, userId: string): Promise<ReloadPrecheck> {
    if (!this.online) return { ok: false, reason: '重新载入要从云端取回数据：联网后再试' };
    const visible = await this.reader.workspaces();
    if (!visible.some(entry => sameSpace(entry, workspace)))
      return { ok: false, reason: '你已不是工作台的成员，不能从云端重新载入' };
    await this.refresh(true);
    if (this.schemaDirection() === 'app-older') return { ok: false, reason: staleAppMessage };
    const accepted = (await this.confirmEach()).filter(
      ({ request, error }) => request.type === 'fork' && !passing(error)
    );
    const settled = new Set(accepted.map(({ request }) => request.operationId));
    if (this.pendingRequests().some(request => !settled.has(request.operationId)))
      return { ok: false, reason: '还有结果不确定的请求：先在需要处理里确认结果，再重新载入' };
    const channel = this.accountChannel(userId);
    try {
      const answers = channel ? await askTabs(channel, this.reloadAskWait) : [];
      const others = answers.filter(answer => answer.from !== pageId);
      const blocking = others.find(answer => answer.unsaved);
      if (blocking)
        return {
          ok: false,
          reason: '标签页「{v0}」有未保存的输入：先在那里保存或取消，再重新载入',
          values: { v0: blocking.path || '/' }
        };
      return { ok: true, others: others.filter(answer => answer.workbench).length };
    } finally {
      channel?.close();
    }
  }
  /**
   * 移除本机副本（ADMIN-US-236 步骤 3，同 ADMIN-US-234 的移除）：开着工作台的其他标签页关库并遮住（不离开工作台）；本页卸载编辑界面、
   * 关库；删库（账号菜单登记的入口：等所有页面关库再 `dropStorage()`）；之后清掉这个工作台的本机记录与最近活动，需要处理的条目与修复包
   * 留到收尾。
   */
  private async removeForReload(scope: SpaceScope): Promise<void> {
    const drop = workbenchDropper();
    demand(drop, 'unsupported', reloadRemovalMissing);
    // 预检之后工作台才升级的：副本删掉就载不回来了，动它之前再核对一次（ADMIN-US-292 AC#5）
    this.assertAppCurrent();
    const channel = this.accountChannel(scope.userId);
    try {
      const answers = channel ? await askTabs(channel, this.reloadAskWait) : [];
      const open = answers.filter(answer => answer.workbench && answer.from !== pageId).map(answer => answer.from);
      if (channel) await holdTabs(channel, open, 5000);
    } finally {
      channel?.close();
    }
    this.reloading = true;
    this.closeTask();
    this.gate = null;
    this.changed();
    await this.tasks.release();
    await drop(scope);
    clearWorkbenchStorage(this.tasks.ledger.storage, scope, { keepAttention: true });
  }
  /**
   * 重新载入收尾（ADMIN-US-236 步骤 5）：回到修复前的分支，按进入工作台的路径定位置、交回编辑界面；本机副本需要修复的条目（重新载入与
   * 误写，误写已放回「找回」分支）登记已解决；通知被遮住的标签页不刷新即恢复。
   */
  private async finishReload(scope: SpaceScope, origin: string | null): Promise<void> {
    await this.tasks.returnTo(scope, origin);
    this.reloading = false;
    this.gate = null;
    this.queueLocalCopy({ type: 'resolved', id: 'local-copy:reload' });
    this.queueLocalCopy({ type: 'resolved', id: 'local-copy:mirror' });
    this.showTask(
      await this.locateOrGate(scope, {
        editable: this.editableIn(scope.userId),
        lockStamp: this.confirmedStamp(scope)
      })
    );
    const channel = this.accountChannel(scope.userId);
    if (!channel) return;
    keepTabs(channel);
    channel.close();
  }
  /**
   * 进入工作台时发现一次没做完的重新载入（ADMIN-US-236 AC#6）：修复包已过了导出那一步（本机副本可能已被移除）时起 `repairing` 遮罩，
   * 完成之前实体页不可编辑；只停在导出那一步的（本机副本没动过）不算，下一次重新载入会重新导出。
   */
  private async noteRepairing(scope: SpaceScope): Promise<void> {
    const pack = await this.tasks.repairStore?.get(scope);
    if (pack?.kind !== 'reload' || pack.step === 'exported') return;
    this.gate = { reason: 'repairing' };
    // 需要处理里的条目同样标明修复未完成、动作换成「继续修复」（AC#6）
    const unfinished = {
      subkind: 'reload',
      cause: 'repair-unfinished',
      branchId: null,
      commitId: null,
      entryCount: null
    } as const;
    const facts = this.reloadFacts(unfinished, scope.userId, scope);
    this.queueLocalCopy({ type: 'found', item: localCopyItem({ ...facts, unfinished: true }) });
    this.changed();
  }
  /** 排一条登记，同一条目标识的合并（{@link takeLocalCopyReports}）；换了工作台时先清掉之前的。 */
  private queueLocalCopy(report: LocalCopyReport): void {
    const space = this.localCopyScope();
    if (space !== this.localCopySpace) {
      this.localCopyReports.clear();
      this.localCopySpace = space;
    }
    const id = report.type === 'found' ? report.item.id : report.id;
    const queued = this.localCopyReports.get(id);
    this.localCopyReports.set(
      id,
      report.type === 'found' && queued?.type === 'found' ?
        { type: 'found', item: mergeLocalCopyItem(queued.item, report.item) }
      : report
    );
  }
  /** 当前的 身份 × 工作台（JSON 数组）；没进入时是空串。 */
  private localCopyScope(): string {
    return this.user && this.workspace ?
        JSON.stringify([this.user.id, this.workspace.teamId, this.workspace.appId])
      : '';
  }
  /**
   * 本机记录缺失的当前分支（ADMIN-US-249）在本人分支窗口（最近 {@link teamWindowSize} 条）之外时，先把它按标识带进团队页：团队库当前的
   * 分支是 `task/<云端标识>/…`、本机记录不认识它、团队页里也没有这个标识时，记下标识再整页重读，定位置时据云端记为已登记、名称取云端，
   * 不当作「找回的修改」。读不到（已删除或无权访问）时团队页里照旧没有它，之后也不再带它。
   */
  private async pinParkedTask(scope: { userId: string; teamId: string; appId: string }): Promise<void> {
    const current = await this.tasks.database?.currentBranch();
    const cloudId = current ? cloudIdOf(current) : undefined;
    if (!cloudId || this.snapshot?.tasks.some(task => task.id === cloudId)) return;
    if (this.tasks.ledger.list(scope.userId).some(entry => entry.branchId === current)) return;
    this.taskIds = [...this.taskIds, cloudId];
    await this.refresh();
    if (!this.snapshot?.tasks.some(task => task.id === cloudId))
      this.taskIds = this.taskIds.filter(id => id !== cloudId);
  }
  /**
   * 空间级事件（ADMIN-US-250）：本页进出独占段时起、撤遮罩；另一个标签页开始独占段时起遮罩、排队等它结束再跟随；
   * 另一个标签页推送完、有本机写入或确认了上次推送的结果时重读这条分支、重算计数（内核随 `change` 重算）。
   */
  private async onSpaceEvent(event: SpaceEvent): Promise<void> {
    if (event.type === 'busy' || event.type === 'idle') {
      // 首次载入期间载入页已挡住页面并写明正在载入（ADMIN-US-250 AC#14）：本页的进入不再叠一层遮罩
      this.gate =
        event.type === 'busy' && !this.spaceLoading ?
          { reason: 'busy', operation: event.operation, remote: false, startedAt: Date.now() }
        : null;
      this.changed();
      return;
    }
    const { message } = event;
    if (message.type === 'end' && message.push) return this.followPush(message.advanced);
    if (message.type === 'changed') return this.reread();
    if (message.type === 'end') {
      this.changed();
      return;
    }
    // 本页还在首次载入（排队等另一个标签页载入完）：显示的是同一个载入页，不叠遮罩，载入完再自己定位置
    if (message.type !== 'begin' || message.operation === 'push' || this.spaceLoading) return;
    // 被位置自检拦在主干镜像上、没有打开着的分支（ADMIN-US-236 AC#8）：那一页可能正在修复，轮到之后按它结束时的位置决定
    const stranded = this.gate?.reason === 'mirror-dirty' && !this.task ? this.gate : null;
    // 落点核对的结果（`misplaced`）不因另一个标签页的独占段而丢：那条记录存到了哪条分支不会因为本页跟随而变，跟随完放回
    const misplaced = this.gate?.reason === 'misplaced' ? this.gate : null;
    this.gate = { reason: 'busy', operation: message.operation, remote: true, startedAt: message.startedAt };
    this.changed();
    const turn = await this.tasks.waitTurn();
    if (this.gate?.reason === 'busy' && this.gate.remote) this.gate = null;
    if (stranded) return this.followStranded(stranded, turn?.branchId);
    // 没收到发起页的 `end`（被关掉或崩溃）时不知道它写没写过：按撤销边界推进了处理
    await this.followSpace(turn?.branchId, turn ? turn.advanced : true, message.operation === 'repair');
    if (misplaced && !this.gate) {
      this.gate = misplaced;
      this.changed();
    }
  }
  /**
   * 被位置自检拦在主干镜像上的本页跟随另一个标签页的独占段（ADMIN-US-236 AC#8）：那一段停在了别的分支上（搬完了），或发起页没留下
   * 位置（被关掉或崩溃，修复可能做了一半）时重新定位置；仍停在主干镜像上（它也被拦下，或修复没做成）时镜像照旧写脏，遮罩原样放回、
   * 不重新定位置——重新定位置本身是一个独占段，几个被拦下的标签页互相响应会无休止地关库重开。
   * @param gate - 另一个标签页开始独占段之前本页的 `mirror-dirty` 遮罩
   * @param position - 发起页结束时所在的平台分支（{@link TeamTasks.waitTurn}）
   */
  private async followStranded(gate: SpaceGate, position: string | null | undefined): Promise<void> {
    if (position !== sharedBranchId) return this.relocate();
    if (!this.gate && !this.task) this.gate = gate;
    this.changed();
  }
  /**
   * 另一个标签页推送完（ADMIN-US-250 AC#5）：边界推进了就清撤销栈；那一页确认时捕获位已过期、什么都没存没传时边界没动，本页保存过的
   * 照常可以撤销。再重读打开着的分支（{@link CollaborationController.reread}）——那一页的推送登记了它、推进了云端头、上传了共用库里的版本。
   * @param advanced - 推送段 `end` 里的「撤销边界推进了没有」
   */
  private async followPush(advanced: boolean): Promise<void> {
    if (advanced) this.tasks.database?.resetSessionState();
    await this.reread();
  }
  /**
   * 另一个标签页改了共用的库或本机记录、位置没动：重读打开着的分支，本页的芯片与 ↑N 跟那一页一致。遮罩期间不重读（同本机写入之后的
   * 重读：库的位置可能已不是本页的分支）。
   */
  private async reread(): Promise<void> {
    if (!this.gate) await this.refreshTask();
    this.changed();
  }
  /**
   * 另一个标签页的独占段结束之后跟随（ADMIN-US-250 的「跟随方」）：位置没变就清撤销栈——只读的独占段（更新分支与两种搬到新分支的第一段，
   * ADMIN-US-256，`advanced` 为 false）结束时不清，那一页在冲突处理或确认框里取消时本页的撤销照常可用；变了、本页没有未保存的输入
   * 就关库重开、停到新位置并常驻提示；本页有未保存的输入就不动，遮罩换成 `moved`，给出切回与放弃输入并跟随两个出路。
   * @param position - 发起页结束时所在的平台分支；没收到它的 `end` 时为 undefined
   * @param advanced - 发起页的撤销边界推进了没有（`end` 里带来的；不是跟随另一页的独占段时为 true）
   * @param repaired - 那一段是本机副本修复（ADMIN-US-236 的导出与搬到新分支）：它逐条切换分支读出或搬走误写，结束时回到原位置，本页的
   *   表单就是为这条分支填的；位置没变时打开着的表单按此刻的激活次数重新记下预期分支，保存照常计入这条分支（AC#8）。用户的切换与往返
   *   切换不算（ADMIN-US-250 AC#8，照样被写入前置条件拒绝）
   */
  private async followSpace(position: string | null | undefined, advanced = true, repaired = false): Promise<void> {
    const open = this.task;
    const database = this.tasks.database;
    const user = this.user;
    const workspace = this.workspace;
    if (!open || !database || !user || !workspace) return this.changed();
    // 位置以发起页 `end` 里带来的为准：本连接的实体缓存可能还是旧位置。发起页没留下位置（被关掉或崩溃）时有未保存输入就不动，
    // 否则下面关库重开、在新连接上读真实位置
    if (position === open.branchId || (position === undefined && this.unsavedInput)) {
      if (advanced) database.resetSessionState();
      if (repaired && position === open.branchId) await renewEntityWriteExpectations(database.rx, { anyBranch: true });
      // 位置没变，但另一页的独占段可能推进了这条分支之外的东西（拉取落地了主干版本，落后数变了）：重读任务状态，芯片与计数跟发起页
      // 一致（ADMIN-US-250 AC#3）
      if (position === open.branchId) await this.refreshTask();
      return this.changed();
    }
    if (this.unsavedInput) {
      const to = this.tasks.ledger.list(user.id).find(entry => entry.branchId === position);
      this.gate = { reason: 'moved', from: open.name || tx('主干'), to: to?.name || tx('主干') };
      return this.changed();
    }
    // 平台不通知别的连接「当前分支已变」：本连接内存里的缓存与撤销会话仍是旧位置的，关库重开
    this.closeTask();
    this.changed();
    const editable = this.editableIn(user.id);
    const epoch = ++this.generation;
    // 位置自检拦在主干镜像上时起遮罩、不停到任何分支上（ADMIN-US-236）
    const view = await this.current(this.locateOrStrand({ userId: user.id, ...pick(workspace) }, editable), epoch);
    if (!view) return this.changed();
    if (view.branchId !== open.branchId) this.followed = view.name || tx('主干');
    this.showTask(view);
  }
  /**
   * 推不上去的版本放回未推送的修改（{@link TeamTasks.reopenRefused}，ADMIN-US-229 AC#7）：推送、重试与另存在结果不确定的请求核对完之后、
   * 存版本与上传之前先做。没有这样的版本时什么都不做。放回时待确认的那一批随之没有了，它的待确认记录一并清掉：留着它，需要处理里就一直有这一条。
   */
  private async reopenRefused(context: Context, options?: ReopenOptions): Promise<ReopenOutcome> {
    const [refused] = this.tasks.ledger.read(context)?.uploads ?? [];
    const outcome = await this.current(this.tasks.reopenRefused(context, () => this.loadSchema(), options));
    if (outcome.kind !== 'reopened') return outcome;
    if (refused) this.tasks.ledger.removePending(context, refused.operationId);
    this.task = outcome.view;
    this.changed();
    return outcome;
  }
  /**
   * 推送段里的上传：逐个确认待上传的版本（回执查得到就按已接受处理）。结束时重读任务状态：一批也没发时（另一个标签页已确认过它们）本页
   * 手上的云端头与待确认上传还是旧的，不重读就一直显示没推送。
   * @returns 传上去的版本里有几条记录
   */
  private async upload(confirmExpired: boolean): Promise<number> {
    demand(this.task && this.workspace && this.user, 'missing', '先打开分支');
    demand(this.online, 'offline', offlineBlocked);
    const context = this.task.context;
    const workspace = this.workspace;
    const scope = { userId: this.user.id, ...pick(workspace) };
    const epoch = this.tasks.epoch;
    const viewEpoch = this.generation;
    await this.current(this.refresh(), viewEpoch);
    // 逐批上传的进度（ADMIN-US-229 AC#7）：这一轮开始时还没传上去的版本数，每传完一批加上这批的版本数
    const pending = await this.tasks.database?.tree.exportCommits({ afterCommitId: this.task.remoteHead });
    // 进度在这里算、只往外写：同一页新开始的一轮推送会把 `uploadProgress` 清空，读它就会断在记下已接受之前
    let progress = { done: 0, total: pending?.commits.length ?? 0 };
    this.uploadProgress = progress;
    // 第一批上传之前就写明「第 1 批，共 n 批」
    this.changed();
    const sent: Commit[] = [];
    for (;;) {
      this.tasks.assert(context, epoch);
      const next = await this.current(this.tasks.nextUpload(context), viewEpoch);
      if (!next) break;
      const result = await this.sendTracked(workspace, context, next, confirmExpired, viewEpoch).catch(
        async (error: unknown) => {
          // 登记分支的这一批自身不合格（名称装不进平台的 meta，D-54）：收回它，改名之后才能重新推送；别的拒绝照旧留着这一批
          if (next.upload.register && readableError(error).code === 'invalid') {
            this.tasks.ledger.removePending(scope, next.upload.operationId);
            this.task = await this.current(this.tasks.withdraw(context, next.upload.operationId, epoch), viewEpoch);
          }
          throw error;
        }
      );
      const done = progress.done + next.commits.length;
      progress = { done, total: Math.max(progress.total, done) };
      this.uploadProgress = progress;
      const head = result?.['head'];
      demand(typeof head === 'string', 'invalid', '推送回执缺少版本');
      this.task = await this.current(this.tasks.acknowledge(context, next.upload.operationId, head, epoch), viewEpoch);
      this.tasks.ledger.removePending(scope, next.upload.operationId);
      sent.push(...next.commits);
      this.changed();
    }
    if (!sent.length) await this.refreshTask();
    await this.current(this.refresh(), viewEpoch);
    this.changed();
    return foldPending(sent.flatMap(commit => commit.units)).length;
  }
  private async current<T>(
    request: Promise<T>,
    epoch: number | null = this.generation,
    authEpoch?: number
  ): Promise<T> {
    const assertCurrent = () =>
      demand(
        (epoch === null || epoch === this.generation) &&
          (authEpoch === undefined || authEpoch === this.authGeneration) &&
          !this.disposed,
        'cancelled',
        '上下文已切换'
      );
    try {
      const value = await request;
      assertCurrent();
      return value;
    } catch (error) {
      assertCurrent();
      throw error;
    }
  }
  /**
   * 「带到新分支」，当前分支已推送（ADMIN-US-273）：编辑界面先卸载（期间团队库要切到本机主干镜像与新分支），判定与重放都在内核里。
   * 整组带走之后停到新分支上；带不走（`carry`）、有未确认的推送（`pending`）或中途失败时内核已回到原分支，这里重挂原分支，
   * 再把原因交给调用方（新建分支对话框写明、对话框保留）。
   */
  private async carryPushed(open: TaskView, label: string, others: readonly string[], merged: boolean): Promise<void> {
    const schema = await this.current(this.loadSchema());
    this.closeTask();
    this.changed();
    const epoch = ++this.generation;
    try {
      this.showTask(await this.current(this.tasks.carryPushed(open.context, label, others, schema, { merged }), epoch));
    } catch (error) {
      this.showTask(await this.current(this.tasks.view(open.context), epoch));
      throw error;
    }
  }
  /**
   * 经命令队列发出接替登记（ADMIN-US-256，{@link TeamTasks.applyUpdate} 的 `send`）：照 `executeCommand()` 的写法先按原幂等键查回执、
   * 查不到再发出；结果不确定时它写下待确认记录（只存幂等键、新分支标识与版本范围）。据有没有这条记录分出结果不确定与明确拒绝，原错误一并
   * 交回由更新分支抛出。服务端已接受、回执里却没有接替分支的头时直接抛出（不算被拒，接替标记留着，不删新分支）。
   */
  private async sendSuccession(command: SuccessionCommand, operationId: string): Promise<SuccessionSent> {
    const scope = this.pendingScope();
    demand(scope, 'locked', '先进入工作台');
    let result: Record<string, unknown>;
    try {
      result = await this.run(command, operationId);
    } catch (error) {
      const pending = this.tasks.ledger.pendingRequest(scope, operationId);
      return { kind: pending ? 'uncertain' : 'refused', error };
    }
    const head = result['head'];
    demand(typeof head === 'string', 'internal', '服务端回执与版本不一致');
    return { kind: 'accepted', head };
  }
  /**
   * 另存被接受、本机已落地之后（ADMIN-US-232 AC#2）：原分支在本机跟上云端分支头（原变更请求仍指向原分支），再切到新分支。
   * @param original 原分支
   * @param fork 这次另存
   */
  private async landFork(original: Context, fork: AcceptedFork): Promise<void> {
    await this.followFork(original, fork);
    await this.enterFork(original.taskId, fork.id);
  }
  /**
   * 另存落地的第一段：原分支跟上云端。跟上要下载版本，应用比工作台旧时做不了（ADMIN-US-292 AC#5）：先登记、后发布应用的那段时间里，原分支
   * 只回到此设备已确认的云端头，不下载；修改已随新分支到了云端，不再算原分支未推送的。应用更新之后点「拉取」跟上。
   * 带走之后、跟上之前别的标签页又存了修改时没有跟上：再带一次、再跟一次，最多再带三次。
   * @param original 原分支
   * @param fork 这次另存
   */
  private async followFork(original: Context, fork: AcceptedFork): Promise<void> {
    demand(this.workspace, 'locked', '先进入工作台');
    const waiting = (): boolean => !!this.tasks.ledger.read(original)?.forkArchive;
    const download = this.schemaDirection() === 'app-older' ? null : this.download(this.workspace);
    for (let carried = 0; waiting(); carried++) {
      const view = await this.current(this.tasks.followForked(original, download));
      // 仍开着的原分支随即换成跟上之后的位置：之后没能切到新分支时，它的 ↑N 照新的位置重算
      if (this.task?.context.taskId === original.taskId) this.task = view;
      this.changed();
      if (!waiting() || carried === 3 || !(await this.current(this.archiveFork(fork, fork.head, true)))) return;
    }
  }
  /**
   * 另存落地的第二段：切到新分支并写明结果。原分支刚在独占段里跟上云端，共用主工作树的其他标签页随即跟随（关库重开、重新进入工作台，
   * ADMIN-US-250），它们先拿共享锁、再开自己的独占段，哪一次都可能挡住这次切换：这是在跟上本页自己的上一段，不是别的动作，所以排队
   * 等它们（ADMIN-US-232 AC#11）。
   * @param originalId 原分支的标识
   * @param forkId 新分支的标识
   */
  private async enterFork(originalId: string, forkId: string): Promise<void> {
    await this.openTask(forkId, true);
    this.notify(forkedNotices[this.forkedFrom(originalId)], 'success');
    this.changed();
  }
  /**
   * 服务端接受了另存分叉（含按原幂等键重放的那一次）之后在本机落地：新任务从原任务分支的头另起分支，原任务记下被带走的头。
   * 本机账本里没有原任务时没有可带走的本机提交，什么都不做，新任务打开时按服务端的提交导入。
   * @param queue 另一个标签页占着时排队等它：再带一次时，在场的标签页正跟随本页刚结束的那一段（{@link CollaborationController.followFork}）
   * @returns 原任务上的修改都已在新任务上（{@link TeamTasks.adoptFork}）；没有原任务时为 false
   */
  private async archiveFork(
    command: Pick<Extract<Command, { type: 'fork' }>, 'id' | 'name' | 'taskId'>,
    head: string | undefined,
    queue = false
  ): Promise<boolean> {
    demand(this.user && this.workspace && this.snapshot, 'locked', '先进入工作台');
    const task = this.snapshot.tasks.find(value => value.id === command.taskId);
    const member = this.snapshot.members.find(value => value.id === this.user?.id);
    // 与服务端接受另存的资格相同：当前或历任所有者（ADMIN-US-254）
    demand(
      task && everOwned(task, this.user.id) && member?.permissions.includes('edit'),
      'forbidden',
      '没有此分支的编辑权限'
    );
    demand(head, 'invalid', '分叉回执缺少版本');
    const context = {
      userId: this.user.id,
      teamId: this.workspace.teamId,
      appId: this.workspace.appId,
      taskId: task.id
    };
    if (!this.tasks.ledger.read(context)) return false;
    // 刷新页面之后重放时，原任务还没在本会话解锁、团队库也可能没打开：先按联网验证打开它（切到它的分支），再落地新任务
    const download = this.download(this.workspace);
    await this.current(this.tasks.prepare(context, task, download, this.confirmedStamp(context), queue));
    return this.current(this.tasks.adoptFork(context, { id: command.id, name: command.name }, head, this.schema()));
  }
  /**
   * 推送的一批（ADMIN-US-232）：先查回执，查不到再发送。发出之后结果不确定时记成待确认请求（只存幂等键与版本范围，不存版本内容），
   * 得到明确拒绝时清掉；服务端以 `diverged` 拒绝、而带回的云端头就是这一批的最后一个版本或在它之后时，它早已被接受（回执已查不到），
   * 按已推送记账、不登记分叉。
   */
  private async sendTracked(
    workspace: WorkspaceEntry,
    context: Context,
    next: { upload: PendingUpload; commits: Commit[] },
    confirmed: boolean,
    viewEpoch: number
  ): Promise<Record<string, unknown> | undefined> {
    const { upload, commits } = next;
    const scope = { userId: context.userId, teamId: context.teamId, appId: context.appId };
    const command = uploadCommand(context.taskId, upload, commits);
    const receipt = await this.commands.receipt(workspace, command);
    demand(viewEpoch === this.generation, 'cancelled', '上下文已切换');
    if (receipt.status === 'accepted') return receipt.value;
    if (!confirmed && retryWindowPassed(upload.createdAt)) return this.expiredUpload(context, upload);
    // 登记分支的推送翻译之前要读分支此刻的头：读不到时没有发出，不记成结果不确定，这一批留在本机记录里、下次推送接着传
    const request = await this.commands.prepare(workspace, command);
    demand(viewEpoch === this.generation, 'cancelled', '上下文已切换');
    try {
      // 发送期间换了账号或上下文：结果与拒绝都按已取消处理，不提示给新上下文
      return await this.current(this.commands.send(workspace, command, request), viewEpoch);
    } catch (error) {
      const code = readableError(error).code;
      if (code === 'diverged' && (await this.landedBefore(workspace, upload, error)))
        return { taskId: context.taskId, head: upload.head };
      if (uncertainCodes.includes(code))
        this.tasks.ledger.writePending(scope, {
          operationId: upload.operationId,
          type: 'upload',
          branchId: context.taskId,
          branchName: this.task?.name ?? null,
          createdAt: upload.createdAt,
          command: null,
          range: { expectedHead: upload.expectedHead, head: upload.head },
          code,
          missing: false
        });
      else this.tasks.ledger.removePending(scope, upload.operationId);
      this.changed();
      throw error;
    }
  }
  /** 以 `diverged` 被拒的这一批是否早已被接受：云端头就是它的最后一个版本，或沿第一父链在它之后（最多看 100 个）。 */
  private async landedBefore(workspace: WorkspaceEntry, upload: PendingUpload, error: unknown): Promise<boolean> {
    const remote = error instanceof CollaborationError ? error.details['remoteHead'] : undefined;
    if (typeof remote !== 'string') return false;
    if (remote === upload.head) return true;
    const page = await this.reader.history(workspace, { head: remote, until: upload.expectedHead }, { limit: 100 });
    return page.commits.some(commit => commit.id === upload.head);
  }
  /**
   * 已超过自动重试期限、用户还没确认的上传（回执已查不到）：不自动发送。刚刷新的摘要里任务头已是这次上传的最后一个提交，说明它早已被接受
   * （提交按 ID 去重，不会重复建提交），直接按已接受处理；否则抛出 `expired` 交给用户确认，待确认记录原样保留。
   */
  private expiredUpload(context: Context, upload: PendingUpload): Record<string, unknown> {
    const remote = this.snapshot?.tasks.find(task => task.id === context.taskId)?.head;
    demand(remote === upload.head, 'expired', '待上传版本已超过回执保留期，请核对云端版本后确认推送');
    return { taskId: context.taskId, head: upload.head };
  }
  /**
   * 下载绑定到一个团队：读这个团队的共享分支或某个任务分支。应用比工作台旧时一页都不读（ADMIN-US-292 AC#5）：拉取、合并之后的落地、
   * 取回分支、搬走与重新载入都从这里取版本，旧应用不认识新版本里的字段与实体，导入之后副本就缺了它们。
   */
  private download(workspace: WorkspaceEntry): ExchangeDownload {
    return async (branch, after) => {
      this.assertAppCurrent();
      return this.downloads.page(workspace, branch, after);
    };
  }
  /** 应用比工作台旧时拒绝导入新版本，提示刷新页面（ADMIN-US-246 AC#7、ADMIN-US-292 AC#5）。 */
  private assertAppCurrent(): void {
    demand(this.schemaDirection() !== 'app-older', 'schema-mismatch', staleAppMessage);
  }
  /** 编辑界面里还有未保存的输入时拒绝（见 {@link CollaborationController.unsavedInput}）。 */
  private assertSaved(): void {
    this.ensureSaved();
  }
  /** 显示打开着的任务，并订阅团队库的本地写入：实体列表每次保存之后重读任务状态（工作树没有变更流）。 */
  private showTask(view: TaskView): void {
    this.closeTask();
    this.task = view;
    this.unwatch = this.tasks.database?.onWrite(write => {
      if (write?.own && !this.tasks.operating) this.ownWrite = write;
      this.taskRefresh ??= Promise.resolve().then(async () => {
        this.taskRefresh = undefined;
        await this.afterWrite().catch(error => this.failure(error));
      });
    });
    this.changed();
    // 保存写入之后、得名之前页面被关（ADMIN-US-249 AC#8）：重新进入时未命名的位置上已有修改，补上保存即得名，不停在「主干」
    if (view.nameSource === 'unnamed' && (view.saved > 0 || view.unpushed > 0))
      void this.afterWrite().catch(error => this.failure(error));
  }
  /** 本机写入之后：「主干」位置有了修改就得名（ADMIN-US-249 保存即得名，不发云端请求），再重读状态。 */
  private async afterWrite(): Promise<void> {
    if (await this.misplaced()) return;
    // 遮罩期间（另一个标签页在独占段里或已换了位置）不重读：库的位置可能已不是本页的分支，跟随或切回之后自然会重读（ADMIN-US-250 AC#2）
    if (this.gate) return;
    const open = this.task;
    if (open?.nameSource !== 'unnamed' || !this.user) return this.refreshTask();
    const view = await this.current(this.tasks.nameOnSave(open.context, displayNameOf(this.user)));
    if (this.task?.context.taskId !== open.context.taskId) return;
    this.task = view;
    this.changed();
  }
  /**
   * 测试注入的直接写入（{@link offerTestWrite}，ADMIN-US-250 AC#7、AC#9）：不经界面与遮罩，按实体名与字段值在打开着的库里各写一条记录，
   * 写入前后各记下本页记住的分支，并读库里的真实位置，供用例核对落点。带预期分支时按它在落库边界内核对（根 US-333，C13）：被拒时
   * 什么都没写，交回平台错误的名字。
   */
  private async directWrite(
    entity: string,
    records: readonly Readonly<Record<string, Value>>[],
    expected?: TestWriteExpectation
  ): Promise<TestWriteResult> {
    const database = this.tasks.database;
    demand(database, 'missing', '先打开分支');
    const before = this.task?.branchId ?? null;
    const changes = records.map(fields => ({
      operation: 'insert' as const,
      entity,
      id: crypto.randomUUID(),
      fields
    }));
    const rejected = await database.writeChanges(changes, [entity], expected).then(
      () => null,
      (error: unknown) => {
        if (expected && error instanceof Error && error.name === 'StaleActiveBranchError') return error.name;
        throw error;
      }
    );
    const { branchId } = await database.tree.status();
    const result = {
      ids: changes.map(change => change.id),
      before,
      after: this.task?.branchId ?? null,
      landed: branchId,
      rejected
    };
    if (rejected) return result;
    // 绕过界面的写入照样核对落点：本页正在执行自己的动作（跟随、切换）时界面的写入监听不核对（那期间的写入是动作自己写的），这里不受此限
    const first = changes[0];
    if (first) this.ownWrite = { own: true, entity, id: first.id };
    await this.misplaced();
    return result;
  }
  /**
   * 测试注入的主干镜像误写（{@link offerTestWrite} 的 `write-mirror`，ADMIN-US-236 AC#1、AC#2，ADMIN-US-250 AC#7）：库切到主干镜像、按实体名与
   * 字段值各写一条，`stay` 为 false 时切回原位置，交回记录标识。拉取落地不再切到镜像（US-332），浏览器用例在拉取停在 `pull-landing` 注入点时
   * 调它造出镜像上的误写：那时本页在独占段里，写入监听不核对落点、↑N 不重算，放行之后拉取的自检发现它；`stay` 为 true 时库留在镜像上，
   * 关掉页面再进入由位置自检发现。
   */
  private async mirrorWrite(
    entity: string,
    records: readonly Readonly<Record<string, Value>>[],
    stay: boolean
  ): Promise<string[]> {
    const database = this.tasks.database;
    demand(database, 'missing', '先打开分支');
    const origin = await database.currentBranch();
    const changes = records.map(fields => ({
      operation: 'insert' as const,
      entity,
      id: crypto.randomUUID(),
      fields
    }));
    await database.switchBranch(sharedBranchId);
    await database.writeChanges(changes, [entity]);
    if (!stay) await database.switchBranch(origin);
    return changes.map(change => change.id);
  }
  /**
   * 此刻本页记住的位置作为写入时的预期分支（测试注入点 `expected`，ADMIN-US-250 AC#9）：打开着的平台分支与库里它此刻的激活次数；库已不在
   * 本页记住的分支上时交回本页记住的分支与 -1（之后的写入按预期分支不符被拒）。没有打开分支时为 null。
   */
  private async writeExpectation(): Promise<TestWriteExpectation | null> {
    const database = this.tasks.database;
    const branchId = this.task?.branchId;
    if (!database || !branchId) return null;
    const status = await database.tree.status();
    return { branchId, activationRevision: status.branchId === branchId ? status.activationRevision : -1 };
  }
  /**
   * 落点的事后核对（ADMIN-US-250 AC#9）：本页界面写入之后读库的真实位置，与本页记住的分支不同说明这次保存落错了地方——
   * 落在别的工作分支上起 `misplaced` 遮罩写明哪条记录存到了哪条分支，落在主干镜像上起本机副本需要修复的遮罩。起了遮罩时返回 true。
   */
  private async misplaced(): Promise<boolean> {
    const write = this.ownWrite;
    this.ownWrite = undefined;
    const open = this.task;
    const database = this.tasks.database;
    const user = this.user;
    if (!write || !open || !database || !user) return false;
    const { branchId } = await database.tree.status();
    if (branchId === open.branchId) return false;
    if (branchId === sharedBranchId) await this.strandOnMirror('mirror-write');
    else {
      const to = this.tasks.ledger.list(user.id).find(entry => entry.branchId === branchId);
      this.gate = {
        reason: 'misplaced',
        entity: write.entity,
        record: write.id,
        branch: to?.name || tx('主干'),
        branchId
      };
    }
    this.changed();
    return true;
  }
  /**
   * 冲突处理的选择草稿跟账号走（ADMIN-US-255 AC#6）：会话锁定时（退出、会话失效、换账号，含同步工作台直接释放控制器的那条路）删除该用户
   * 在这个浏览器会话里的草稿；没有登录时什么都不做。
   */
  private clearDrafts(): void {
    if (this.user) clearConflictDrafts(sessionStorage, this.user.id);
  }
  /** 不再显示打开着的任务：取消写入订阅。调用方随后派发 `change`，界面据此先卸载编辑界面。 */
  private closeTask(): void {
    this.unwatch?.();
    this.unwatch = undefined;
    this.task = null;
  }
}

/** 首次载入的进度页状态（ADMIN-US-239），见 {@link CollaborationController.spaceLoad}。 */
export interface SpaceLoadState extends SpaceLoadProgress {
  readonly state: 'running' | 'paused' | 'failed';
  /** 已暂停与失败时的原因（中文原文，界面翻译）；进行中为 null */
  readonly reason: string | null;
}

/** 首次载入因断网停下时的原因（浏览器已离线，ADMIN-US-239 AC#2）。 */
const offlineStopped = '网络中断：请求没有送到，联网后可以重试';

/**
 * 首次载入停下来时的状态：断网与下载停住按已暂停（写明原因，点重试续传）；本机存储写不下按失败，写明原因与下一步（释放此设备的存储
 * 空间后重试）；其余按失败，写明原因。已载入与总数保留停下时的值。原因一定有：载入页与提示条都写它，不写浏览器或数据库的原始消息。
 * @param readable - 这个错误的可读说法（{@link readableError}）
 * @param offline - 停下时浏览器已离线：读取源这时报的是请求没有送到（`unavailable`），照样按断网暂停，原因写明网络中断
 */
function loadStopped(
  error: unknown,
  readable: string,
  last: SpaceLoadState,
  offline: boolean
): SpaceLoadState & { readonly reason: string } {
  const kept = { loaded: last.loaded, total: last.total };
  if (storageFull(error))
    return {
      state: 'failed',
      ...kept,
      reason: '此设备的存储空间不足，载入停在这里：释放此设备的存储空间后点「重试」，从已载入的版本继续'
    };
  if (offline) return { state: 'paused', ...kept, reason: offlineStopped };
  if (isNetworkError(error)) return { state: 'paused', ...kept, reason: offlineStopped };
  const network = error instanceof CollaborationError && (error.code === 'network' || error.code === 'offline');
  return { state: network ? 'paused' : 'failed', ...kept, reason: readable };
}

/** 本机存储写不下（浏览器的配额错误，或平台把它包了一层）。 */
function storageFull(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'QuotaExceededError' || /quota/i.test(error.message) || storageFull(error.cause);
}
