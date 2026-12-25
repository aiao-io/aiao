/**
 * 同步工作台内核（ADMIN-US-227）：应用级、与框架无关，按接口前缀单例。
 *
 * @remarks
 * 持有协作控制器及其生命周期（初始化、联网监听、退出拦截），对外是一份只读状态快照加推送与拉取两个命令的状态机。
 * 三端绑定（`useSyncWorkbench()` / `useSpaceAccess()`）与顶栏同步组只经这里取状态与命令；协作页改用这里持有的控制器，
 * 页面卸载只卸界面。快照不可变，变化时整体替换；键清单 {@link syncWorkbenchKeys} 是三端绑定与对称性测试的唯一来源。
 */
import { fromEvent } from 'rxjs';
import {
  CollaborationError,
  demand,
  type Notice,
  type Permission,
  type Resolution,
  type WorkspaceSummary
} from '../model.js';
import { protectionOf } from '../protection.js';
import { quotaLimits } from '../quota-limits.js';
import { roleOf, type Role } from '../roles.js';
import {
  snapshotGrants,
  spaceFeatureState,
  type SpaceFeatureKey,
  type SpaceFeatureState,
  type SpaceGrants
} from '../space-features.js';
import { mainActionOf, type MainActionKind } from '../submission.js';
import { coveredNotices, pendingReads, permissionItem, writePendingReads } from './access-change.js';
import { answerTabs, browserAccountChannel, pageId, type AccountChannel } from './account-channel.js';
import { ActivityLog, type SyncActivity } from './activity-log.js';
import {
  attentionActions,
  AttentionStore,
  mergeAttention,
  type AttentionItem,
  type AttentionSource,
  type AttentionStorage
} from './attention.js';
import { routerPath } from './base-path.js';
import { BranchManagement, deletedItems, transferredItems, transferredNotices } from './branch-management.js';
import { priorHistoryDialog } from './branch-update-view.js';
import {
  confirmBranchUpdate,
  mergeUpdate,
  successionMessage,
  type BranchUpdateResult,
  type UpdateCopyInput,
  type UpdatePlan
} from './branch-update.js';
import { draftKey } from './conflict-plan.js';
import { openConflictDialog } from './conflict-view.js';
import { CollaborationController, updateFeature, type MergeLanding } from './controller.js';
import { readableError, type ReadableError } from './error-text.js';
import { personName, versionLabel, type VersionLabel } from './format.js';
import {
  dismissedHints,
  dismissHint,
  firstPullHint,
  firstPushHint,
  firstSaveHint,
  type FirstPushNext,
  type HintId,
  type SyncHint
} from './hints.js';
import { notifyWorkbenchLeaver, registerWorkbenchLeaver } from './leave-workbench-entry.js';
import { startLeave } from './leave-workbench.js';
import {
  localCopyActionBlocked,
  localCopyError,
  localCopyOf,
  localCopyState,
  mergeLocalCopyItem,
  readCountedParts
} from './local-copy-repair.js';
import { mergedItems, mergedNotices, type MergedMovePlan } from './merged-branch.js';
import { readPendingChanges } from './my-changes-data.js';
import { commandName, operationIdOf, uncertainItem } from './pending-requests.js';
import { foldPending, pendingAfter, pendingUnits, readPendingParts, type PendingRow } from './pending-rows.js';
import type { PullSummary } from './pull-summary.js';
import { batchCount, currentPushLimits, oversizeReason, refusedPush, type PushLimits } from './push-limits.js';
import { pushSummary } from './push-records.js';
import {
  quotaContactOf,
  quotaMessage,
  quotaReason,
  quotaRefusal,
  type QuotaContact,
  type QuotaRefusal,
  type QuotaScope
} from './quota-refusal.js';
import { browserSchemaTabChannel, SchemaTabs, type SchemaDirection, type SchemaTabChannel } from './schema-gate.js';
import { authSession, type AuthSession } from './session.js';
import { shellLocation, type ShellLocationSignal } from './shell-location.js';
import { takeGotoPush, unpushedBranches } from './sign-out-confirm.js';
import { focusOpenForm } from './space-leave.js';
import { staleUnpushed, type StaleUnpushed } from './stale-reminder.js';
import { persistenceOf, requestPersistence, type PersistenceApi } from './storage-persistence.js';
import { sendMergeBranch, sendSubmit, submitStopped, type SubmitAgain, type SubmitOutcome } from './submit-command.js';
import { confirmSubmit, type SubmitAnswer, type SubmitDialogInput } from './submit-dialog.js';
import { succeededItems, successorIds, type SuccessorMovePlan } from './succeeded-branch.js';
import {
  syncDisabledReason,
  type SyncCommand,
  type SyncDisabledReason,
  type SyncReasonCommand,
  type SyncReasonState
} from './sync-reasons.js';
import { isCopySchemaKey, pendingPrefix, TaskLedger } from './task-ledger.js';
import { openTeamDatabase, type TeamDatabase, type TeamDatabaseFactory, type TreeStatus } from './team-database.js';
import type { TaskView, TeamOpener } from './team-tasks.js';
import { testLimit } from './test-points.js';
import { tx } from './translate.js';
import { downloadUnpushed, type ExportBranch } from './unpushed-export.js';
import { registerUnpushedExporter } from './unpushed-exporter.js';
import { usageItems, type UsageItem } from './usage-view.js';

/** 状态快照与命令的键，按约定的顺序；之后的故事追加键时同批进对称性测试。 */
export const syncWorkbenchKeys = [
  'space',
  'branch',
  'online',
  'session',
  'running',
  'uploadProgress',
  'round',
  'pushable',
  'pushableByEntity',
  'pullable',
  'checkedAt',
  'lastResult',
  'landing',
  'hint',
  'branchUpdate',
  'attention',
  'action',
  'pushDisabledReason',
  'pullDisabledReason',
  'mainAction',
  'quotaNearLimit',
  'push',
  'pull',
  'check',
  'dismissHint'
] as const;

/** `useSpaceAccess()` 的键；`feature` 是按功能判定的键（ADMIN-US-242），工作台内的入口一律经它判定。 */
export const spaceAccessKeys = ['space', 'status', 'permissions', 'role', 'can', 'feature'] as const;

/** 当前空间。 */
export interface SyncSpace {
  readonly teamId: string;
  readonly appId: string;
  readonly name: string;
}

/** 当前分支（ADMIN-US-249 填充）。 */
/**
 * 芯片上的位置状态（ADMIN-US-249）：主干、仅在此设备、已推送、审核中、已合并，已被接替（ADMIN-US-256 AC#4：同一账号在另一台设备上
 * 更新了这条分支），以及已归档（ADMIN-US-253 AC#15：当前分支在另一台设备被归档）。
 */
export type SyncBranchState = 'trunk' | 'local' | 'pushed' | 'in-review' | 'merged' | 'succeeded' | 'archived';

/**
 * 当前位置（ADMIN-US-249 填充）：分支的云端标识、名称（主干位置为空）、状态、未推送条数（与 ↑N 同口径）与落后的主干版本数。
 */
export interface SyncBranch {
  readonly id: string;
  readonly name: string;
  readonly state: SyncBranchState;
  readonly unpushed: number;
  readonly behind: number;
  /**
   * 已被接替（`succeeded`）、沿接替关系走到头的那条接替分支也已合并（ADMIN-US-256 AC#4，按 ADMIN-US-235 的已合并规则）：拉取回到主干，修改
   * 只能另存为新分支；芯片的说明与推送的停用原因据它改写。没有合并、或不是已被接替时没有这个键
   */
  readonly successorMerged?: true;
  /** 已移交给他人（ADMIN-US-254 AC#9）：新所有者的显示名；分支菜单的上下文条据它写明此后的修改不能推送到它。没有移交走时没有这个键 */
  readonly transferredTo?: string;
  /**
   * 「更新分支」入口（ADMIN-US-256，分支菜单里的 `branch-update`）：有编辑权（功能权限表，分支本来就是我的）、分支仅在此设备、已推送或
   * 审核中、而且落后主干时才有；停用时带原因（停用原因表，审核中与带未送审变更请求的已推送为 `change-request-open`）。不出现时没有这个键
   */
  readonly update?: SyncBranchUpdate;
}

/** 当前分支上「更新分支」入口的状态（ADMIN-US-256）。 */
export interface SyncBranchUpdate {
  /** 停用原因；可用时为 null */
  readonly disabledReason: SyncDisabledReason | null;
}

/** 一轮推送或拉取的结果。 */
export interface SyncRoundResult {
  /** 本轮结束后的轮次（首轮为 1） */
  readonly round: number;
  readonly command: SyncCommand;
  readonly kind: 'success' | 'failure';
  /** 已翻译的结果文案：成功写明推送还是拉取与带单位的数量，失败写明原因与下一步 */
  readonly message: string;
  /** 推送成功时云端确认后的分支头（结果提示的 `data-branch-head`）；其余为 null */
  readonly branchHead: string | null;
  /** 拉取成功时落地后的本机主干头（结果提示的 `data-main-head`） */
  readonly mainHead?: string | null;
  /** 拉取到主干版本时的摘要（ADMIN-US-230） */
  readonly pull?: SyncPullDetail;
  /** 结果提示里多出的一句首次推送或首次拉取的说明（ADMIN-US-240）；此账号在此设备关闭过就没有 */
  readonly hint?: SyncHint;
  /**
   * 推送因超过工作台的配额或本人份额被拒（ADMIN-US-248 AC#5、AC#7）：超限的范围与按角色给出的联系对象（结果提示里的 `quota-contact`）；
   * 其余结果没有这个键
   */
  readonly quota?: { readonly scope: QuotaScope; readonly contact: QuotaContact };
}

/**
 * 合并之后的本机落地（ADMIN-US-235）：本页发出的合并成功后本机主干快进到这次合并。不是一轮推送或拉取：不改轮次、不进最近活动，
 * 结果提示是 `merge-landing-result`；下一轮开始时不再显示。
 */
export interface SyncLanding {
  /** 落地后的本机主干头，即这次合并（结果提示的 `data-main-head`） */
  readonly mainHead: string;
  /** 已翻译的结果文案：写明已合并、本机已在这次合并上，以及一并落地的版本数 */
  readonly message: string;
  /** 一并落地的版本（本机原主干头之后、这次合并之前的主干版本）与这次落地的记录增删改 */
  readonly pull: SyncPullDetail;
}

/** 结果提示里逐条列出的主干版本数上限；更多的写明数量，在历史里查看（ADMIN-US-230 AC#11）。 */
export const pullListLimit = 20;

/** 拉取结果提示里的摘要（ADMIN-US-230）。 */
export interface SyncPullDetail {
  /** 逐条列出的主干版本：最近的至多 {@link pullListLimit} 个，新的在前 */
  readonly versions: readonly SyncPulledVersion[];
  /** 没有逐条列出的版本数 */
  readonly more: number;
  /** 记录的新增、修改、删除条数，按本次全部版本统计 */
  readonly added: number;
  readonly modified: number;
  readonly removed: number;
  /** 本次新增或修改的记录标识，按实体（`命名空间/实体名`）分组，供「查看本次更新」 */
  readonly updated: ReadonlyMap<string, readonly string[]>;
}

/** 摘要里的一个主干版本：说明与人物已格式化（`versionLabel()`）。 */
export interface SyncPulledVersion {
  readonly id: string;
  /** 第一父 */
  readonly parentId: string | null;
  readonly authorId: string | null;
  readonly label: VersionLabel;
  readonly createdAt: number;
}

/**
 * 主动作（ADMIN-US-262）：「我的修改」页与分支菜单里的同一个判定——动作（入口的 `data-action`）、它作用于哪条变更请求，以及停用原因。
 * 动作由判定表（`submission.ts`）给出；停用原因沿用停用原因表：推送并送审、推送并请求合并按推送判定，送审与请求合并按 `submit` 判定，
 * 查看变更请求从不停用。
 */
export interface SyncMainAction {
  readonly action: MainActionKind;
  /** 查看时是审核中的那一条，送审升级前未送审的那一条时是它；新建时为 null */
  readonly prId: string | null;
  /** 停用原因；可用时为 null */
  readonly disabledReason: SyncDisabledReason | null;
}

/** 内核的状态快照与命令。 */
export interface SyncWorkbenchState {
  readonly space: SyncSpace | null;
  readonly branch: SyncBranch | null;
  readonly online: boolean;
  readonly session: 'active' | 'expired';
  readonly running: SyncCommand | null;
  /**
   * 推送进行中逐批上传的进度（ADMIN-US-229 AC#7）：这一轮要传几批、已传几批；只有一批或不在推送时为 null
   */
  readonly uploadProgress: { readonly done: number; readonly total: number } | null;
  /** 已结束的轮数（推送或拉取，成功或失败），每个标签页从 0 起 */
  readonly round: number;
  /**
   * ↑N：当前分支尚未推送的修改涉及的记录数，同一条记录计 1。推送进行中保持推送前的数（修改在云端确认之前仍算未推送，存成版本与上传之间读到的
   * 中间读数不采用，免得界面一闪一闪），这一轮结束的同一次发布里换成最终的数
   */
  readonly pushable: number;
  /**
   * 按实体的未推送记录数（ADMIN-US-231，侧栏各实体菜单上的徽标）：键是 `命名空间/实体名`，与 ↑N 同一次读取聚合、口径相同，
   * 各项之和等于 ↑N；没有未推送修改的实体不出现；推送进行中同 ↑N 保持推送前的数
   */
  readonly pushableByEntity: Readonly<Record<string, number>>;
  /** ↓N：`null` 为尚未检查（ADMIN-US-230 接入来源） */
  readonly pullable: number | null;
  /** ↓N 最近一次从服务端取得的时间 */
  readonly checkedAt: number | null;
  readonly lastResult: SyncRoundResult | null;
  /** 合并之后的本机落地（ADMIN-US-235）；没有或下一轮已开始时为 null */
  readonly landing: SyncLanding | null;
  /**
   * 首次保存的说明（ADMIN-US-240，标识 `hint-first-save`，在实体页上方的上下文区）：本页的一次写入让当前位置的 ↑N 由 0 变为正数、
   * 此账号在此设备没有关闭过时出现，关闭之前一直在；没有时为 null
   */
  readonly hint: SyncHint | null;
  /**
   * 更新分支的结果（ADMIN-US-256，`branch-update-result`）：本页的一次更新完成或被定向检查拦下之后出现。不是一轮推送或拉取：不改轮次、
   * 不进最近活动，下一轮开始时清除；没有时为 null
   */
  readonly branchUpdate: BranchUpdateResult | null;
  readonly attention: readonly AttentionItem[];
  /**
   * 同步按钮此刻的动作（ADMIN-US-227，D-26：照 GitHub Desktop 先拉取）：有待拉取的版本时为 `pull`，否则有未推送的修改时为
   * `push`，都没有时为 `check`（按钮写「检查更新」，点它检查一次）。按钮的停用原因：`push` 看推送的，`pull` 与 `check` 看拉取的
   */
  readonly action: SyncAction;
  readonly pushDisabledReason: SyncDisabledReason | null;
  readonly pullDisabledReason: SyncDisabledReason | null;
  /** 当前分支的主动作（ADMIN-US-262）；在主干位置、分支不是我的或已合并、没有编辑权或还没读到工作台时为 null */
  readonly mainAction: SyncMainAction | null;
  /**
   * 工作台已达配额 80% 的项（ADMIN-US-248 AC#4）：主干版本数与存储里用量不低于配额 80% 的那几项，带用量、配额与百分比。读团队页里的用量与
   * 配额覆盖值（只读投影，对有查看权的成员可读）与命令入口公开配置里的部署级默认值，不另发请求；「我的修改」页推送框上的提示与侧栏
   * 「用量与配额」的标记读它。还没读到时为空
   */
  readonly quotaNearLimit: readonly UsageItem[];
  /**
   * 推送（ADMIN-US-229）：先拦未保存的输入（不打开弹窗、不计一轮），再打开推送弹窗——在任何页面上都弹在原地、不跳转（2026-12-10 用户拍板），
   * 里面是「我的修改」页的提交视图（清单、字段的改前 → 改后、说明与「推送到 〈分支〉」）；点弹窗里的按钮时弹窗关闭，随后按弹窗里记下的说明与
   * 捕获位存成一个版本、再把本机未确认的版本逐批上传（{@link SyncWorkbench.pushWith}）。取消（右上角、Esc）不计一轮；捕获位对不上（期间别处
   * 保存过）时这一轮不算，重新打开弹窗让用户核对新的清单，不会把没看过的修改存进版本。超限时在存版本之前拦下。打开函数由页面宿主登记
   * （{@link SyncWorkbench.registerPushDialog}）。有停用原因、已有弹窗开着或另有对话框开着时什么都不做
   */
  readonly push: (restoreFocus?: () => void) => Promise<void>;
  readonly pull: () => Promise<void>;
  /** 检查更新：只重读工作台的元数据与 ↓N，不导入版本、不推送，计一轮 */
  readonly check: () => Promise<void>;
  /** 关闭一条首次使用的说明（ADMIN-US-240）：此账号在此设备记下，此后不再出现；结果提示本身不受影响 */
  readonly dismissHint: (id: HintId) => void;
}

/** 同步按钮的动作。 */
export type SyncAction = 'pull' | 'push' | 'check';

/**
 * 同步按钮此刻的动作：待拉取优先，其次未推送，都没有时检查更新。拉取用不了、推送用得了时让位给推送。
 *
 * @param pullable - ↓N（`null` 为尚未检查）
 * @param pushable - ↑N
 * @param diverged - 当前分支有分叉条目（ADMIN-US-232）
 * @param pullHeld - 拉取因只拦拉取的原因停用：本机副本需要修复（ADMIN-US-236 的停用原因 `local-copy`），或应用比工作台旧
 *   （ADMIN-US-246 AC#7 的 `schema-mismatch`）
 * @param pushHeld - 推送另被只拦写命令的原因停用（{@link pushHeldBy}：没有编辑权、分支已合并等）；只在 `pullHeld` 时参与判定
 * @returns 动作
 */
export function syncActionOf(
  pullable: number | null,
  pushable: number,
  diverged = false,
  pullHeld = false,
  pushHeld = false
): SyncAction {
  // 当前分支分叉（ADMIN-US-232）：停在推送态，由停用原因 `diverged` 停用并指向需要处理，拉取不越过它（D-26 第 3 项的次序）
  if (diverged) return 'push';
  // 本机副本需要修复（ADMIN-US-236 AC#3）或应用比工作台旧（ADMIN-US-246 AC#7）：拉取停用，有未推送的修改时停在推送态，不停在用不了的
  // 拉取上——「我的修改」页底部跟同一个判定，停在拉取上等于两处都推不出去。推送本身可不可用仍按停用原因表：损坏的就是当前分支时推送也按
  // `local-copy` 停用。推送另被只拦写命令的原因停用时不让位，也不落到推送上：停在拉取或检查更新上，读出「本机副本需要修复」或「应用有
  // 更新，刷新页面后可用」，不读出一条指向拉取（「拉取后这些修改搬到一条新分支」）或藏起修复的推送原因
  const held = pullHeld && pushHeld;
  if (pullHeld && pushable && !held) return 'push';
  if (pullable) return 'pull';
  return pushable && !held ? 'push' : 'check';
}

/**
 * 推送是否被只拦写命令的原因停用（{@link syncActionOf} 的 `pushHeld`，ADMIN-US-236 AC#3）：推送的停用原因不是本机副本，拉取（不计
 * 本机副本与应用较旧这两条只拦拉取的）也不因它停用——没有编辑权、分支已合并、权限还没确认、结果待确认等。离线、会话过期与进行中对拉取
 * 同样成立，不算。
 *
 * @param push - 推送此刻的停用原因
 * @param state - 停用原因的现场
 * @returns 被只拦写命令的原因停用时为 true
 */
function pushHeldBy(push: SyncDisabledReason | null, state: SyncReasonState): boolean {
  if (!push || push.code === 'local-copy') return false;
  const freed: SyncReasonState = { ...state, schema: 'ok', localCopy: { pull: false, push: false } };
  return syncDisabledReason('pull', freed)?.code !== push.code;
}

/** 「我的修改」页底的推送（ADMIN-US-231）：说明框里的说明与页面渲染清单时记下的捕获位。 */
export interface SyncPushRequest {
  /** 说明；清空时落回自动摘要 */
  readonly message: string;
  /** 渲染清单时工作树的捕获位 */
  readonly captured: TreeStatus;
}

/**
 * 页底推送的结果：`done` 为这一轮已结束（成功或失败都计一轮）；`stale` 为清单在渲染之后有变化，这一轮不算，页面重读清单并提示
 * 再点一次；`blocked` 为被停用原因或未保存的输入拦下、或没有可推送的修改，不计一轮。
 */
export type SyncPushOutcome = 'done' | 'stale' | 'blocked';

/** 需要处理条目上一个动作的结果（ADMIN-US-232）：成败与已翻译的说法，「我的修改」页写在需要处理区块里（`attention-result`）。 */
export interface SyncAttentionOutcome {
  readonly kind: 'success' | 'failure';
  readonly message: string;
}

/** `useSpaceAccess()` 读到的授权：只读当前空间库的授权快照，未知时所有权限为否。 */
export interface SpaceAccessState {
  readonly space: SyncSpace | null;
  readonly status: 'unknown' | 'known';
  readonly permissions: readonly string[];
  readonly role: Role | null;
  readonly can: (permission: string) => boolean;
  /**
   * 按功能判定（ADMIN-US-242）：入参是功能权限表的功能键，返回可用、停用及原因码或隐藏（`spaceFeatureState()`）。侧栏、路由的门、
   * 顶栏与页面内的入口都经它判定，不直接看单项权限
   */
  readonly feature: (key: SpaceFeatureKey) => SpaceFeatureState;
}

/** 内核的依赖；生产里由 {@link syncWorkbench} 组装，单测换成替身。 */
export interface SyncWorkbenchDependencies {
  readonly session: AuthSession;
  /** 用团队库打开函数建控制器 */
  readonly createController: (open: TeamOpener) => CollaborationController;
  /** 需要处理条目的存储（浏览器里是 `localStorage`） */
  readonly storage: AttentionStorage;
  /** `online` / `offline` / `storage` 事件的来源（浏览器里是 `window`） */
  readonly events: EventTarget;
  /** `visibilitychange` 的来源（浏览器里是 `document`） */
  readonly visibility?: EventTarget & { readonly visibilityState?: string };
  readonly now?: () => number;
  /** 同一帧内的多次重算合并为一次（浏览器里是 `requestAnimationFrame`） */
  readonly schedule?: (callback: () => void) => void;
  /** 外壳的位置信号；缺省是全应用共用的 `shellLocation` */
  readonly location?: ShellLocationSignal;
  /** 打开送审对话框（ADMIN-US-262）；缺省是协作包的原生 DOM 对话框，单测换成替身 */
  readonly confirmSubmit?: (input: SubmitDialogInput) => Promise<SubmitAnswer | null>;
  /** 打开更新分支的确认框（ADMIN-US-256）；缺省是协作包的原生 DOM 确认框，单测换成替身 */
  readonly confirmUpdate?: (input: UpdateCopyInput) => Promise<boolean>;
  /**
   * 打开更新分支的冲突处理（ADMIN-US-256，ADMIN-US-255 的面板）：交出全部选择，取消时为 null；缺省是协作包的冲突处理对话框，单测换成替身
   */
  readonly resolveConflicts?: (request: UpdateConflictRequest) => Promise<Resolution[] | null>;
  /**
   * 打开「把修改搬到更新后的分支」的冲突处理（ADMIN-US-256 AC#4，同一个面板，目标一侧是更新后的分支）：交出全部选择，取消时为 null；缺省是
   * 协作包的冲突处理对话框，单测换成替身
   */
  readonly resolveMoveConflicts?: (request: MoveConflictRequest) => Promise<Resolution[] | null>;
  /**
   * 打开「逐项选择后搬到新分支」的冲突处理（ADMIN-US-256 AC#7，同一个面板，场景 `move`、目标一侧是主干）：交出全部选择，取消时为 null；缺省
   * 是协作包的冲突处理对话框，单测换成替身
   */
  readonly resolveMergedConflicts?: (request: MergedConflictRequest) => Promise<Resolution[] | null>;
  /** 单个版本的上限；缺省 10000 项、4 MiB，用例调小 */
  readonly limits?: PushLimits;
  /** 退出确认里「先去推送」记下的分支所在的存储（ADMIN-US-234，浏览器里是 `sessionStorage`）；缺省时不跟随 */
  readonly intents?: Pick<Storage, 'getItem' | 'removeItem'>;
  /** 浏览器的持久存储接口（ADMIN-US-234 AC#10，浏览器里是 `navigator.storage`）；缺省时按未获准处理 */
  readonly persistence?: PersistenceApi;
  /**
   * 按账号派生的标签页通道（ADMIN-US-234 AC#2、AC#6，浏览器里是 BroadcastChannel）：退出与移除工作台副本之前，发起方经它询问各标签页；
   * 缺省时不应答
   */
  readonly accountChannel?: (userId: string) => AccountChannel | undefined;
  /** 本页的地址（回执里指出是哪个页面）；缺省为空串 */
  readonly path?: () => string;
  /**
   * 标签页之间广播应用内置数据模式编号的通道（ADMIN-US-246 AC#7 的旧标签页，浏览器里是 BroadcastChannel）；缺省时不广播，旧标签页的刷新
   * 提示随之不出现
   */
  readonly schemaTabChannel?: () => SchemaTabChannel | undefined;
  /** 把导出的清单交给浏览器下载（ADMIN-US-234）；缺省生成 CSV 并下载，单测换成替身 */
  readonly download?: (
    branches: readonly ExportBranch[],
    schema: ReturnType<CollaborationController['schema']>
  ) => void;
}

/**
 * 更新分支要逐项选择时交给冲突处理的内容（ADMIN-US-256）：更新计划（三方内容与冲突）、上一轮的选择，以及这些选择是否针对同一组三方
 * 版本——确认之前分支或主干变了、重算之后回到面板时为 false，取值没变的标「待重新确认」。
 */
export interface UpdateConflictRequest {
  readonly plan: UpdatePlan;
  readonly resolutions: readonly Resolution[];
  readonly current: boolean;
}

/**
 * 把修改搬到更新后的分支要逐项选择时交给冲突处理的内容（ADMIN-US-256 AC#4）：搬动计划（三方内容与冲突）、上一轮的选择，以及这些选择是否
 * 针对同一组三方版本——确认之前这条分支或更新后的分支变了、重算之后回到面板时为 false，取值没变的标「待重新确认」。
 */
export interface MoveConflictRequest {
  readonly plan: SuccessorMovePlan;
  readonly resolutions: readonly Resolution[];
  readonly current: boolean;
}

/**
 * 逐项选择后搬到新分支要逐项选择时交给冲突处理的内容（ADMIN-US-256 AC#7）：搬动计划（三方内容与冲突）、上一轮的选择，以及这些选择是否针对
 * 同一组三方版本——确认之前这条分支或本机主干变了、重算之后回到面板时为 false，取值没变的标「待重新确认」。
 */
export interface MergedConflictRequest {
  readonly plan: MergedMovePlan;
  readonly resolutions: readonly Resolution[];
  readonly current: boolean;
}

/**
 * 一轮的执行体返回值：成功的文案、分支头、拉取摘要与数量（最近活动：推送按记录条数、拉取与检查按版本个数）；`restart` 表示这一轮
 * 不算（捕获位过期，要重新确认）。
 */
type RoundOutcome =
  | (Pick<SyncRoundResult, 'message' | 'branchHead' | 'mainHead' | 'pull'> & { readonly count?: number | null })
  | 'restart';

/** 没有未推送修改时的按实体计数。 */
const noCounts: Readonly<Record<string, number>> = Object.freeze({});

/**
 * 「搬到新分支」时主干镜像已干净的拒绝（词条原文，错误码 `stale`，ADMIN-US-236）：`TeamTasks.moveMirror` 在独占段里现读主干镜像、
 * 没有条目时这样拒绝；误写条目据它认出自己已过时。`team-tasks.spec.ts` 钉住这条拒绝的错误码与原文。
 */
const mirrorCleanRefusal = '主干镜像上已没有要搬的修改';

/**
 * 推送弹窗的打开函数（页面宿主登记）：用户在弹窗里点「推送到 〈分支〉」时关闭弹窗并交回说明与捕获位，关闭（右上角、Esc）时交回 `null`；
 * 弹窗关了之后才推送（同旧确认条的流程：弹窗只负责核对与确认，推送在后台跑，顶栏显示进行中与结果，用户可以接着干活）。
 */
export type PushDialogOpener = (input: { readonly restoreFocus?: () => void }) => Promise<SyncPushRequest | null>;

/**
 * 联网提示（ADMIN-US-252，`sync-reconnect`）：恢复联网之后写明当前分支有几项修改待推送、有几个版本待拉取，给出拉取（有待拉取的版本时，
 * 排在前面）与推送两个入口；不代替推送弹窗，也不自动执行任何一个。
 */
export interface SyncReconnect {
  /** 当前分支的名称（用户内容） */
  readonly branch: string;
  /** 当前分支仅在此设备（还没登记）：这时待拉取的都是主干版本 */
  readonly local: boolean;
  /** 当前分支待推送的修改项数（↑N） */
  readonly pushable: number;
  /** 待拉取的版本数（↓N）；为 0 时不写、不给拉取 */
  readonly pullable: number;
}

/** 重连没连上之后第一次再试前等待的毫秒数（ADMIN-US-252 AC#9）。 */
export const retryFirstMs = 2000;
/** 重连再试的间隔上限（毫秒）。 */
export const retryLimitMs = 15_000;
/** 联网提示开合状态的存储键前缀（格式版本），按 用户 × 工作台 分键，其他标签页按它过滤 `storage` 事件。 */
const reconnectPrefix = 'admin-collaboration-reconnect-v1:';
/** 当前工作台的联网提示存储键；没登录或没进入工作台时为 null。 */
function reconnectStorageKey(controller: CollaborationController): string | null {
  const workspace = controller.workspace;
  const userId = controller.user?.id;
  return workspace && userId ?
      `${reconnectPrefix}${JSON.stringify([userId, workspace.teamId, workspace.appId])}`
    : null;
}

/** 一个接口前缀上的同步工作台。 */
export class SyncWorkbench {
  readonly #deps: SyncWorkbenchDependencies;
  readonly #listeners = new Set<() => void>();
  #factory: TeamDatabaseFactory | undefined;
  #controller: CollaborationController | undefined;
  /** 应用内置的数据模式编号与标签页之间的广播（ADMIN-US-246）；挂载时登记 */
  #appSchema: { readonly version: number; readonly tabs: SchemaTabs | undefined } | undefined;
  /** 正按数据模式比对重开工作台副本（ADMIN-US-246 AC#6） */
  #reopening = false;
  /** 分支管理（ADMIN-US-253），随控制器换 */
  #branches: { readonly controller: CollaborationController; readonly management: BranchManagement } | undefined;
  #detach: (() => void) | undefined;
  #state: SyncWorkbenchState;
  #access: SpaceAccessState;
  #round = 0;
  #running: SyncCommand | null = null;
  #lastResult: SyncRoundResult | null = null;
  /** 首次保存的说明（ADMIN-US-240） */
  #hint: SyncHint | null = null;
  /** 上次重算 ↑N 以来本页有过写入（ADMIN-US-240：首次保存只认本页的写入，切换、拉取与别的标签页引起的变化不算） */
  #ownWrite = false;
  /** ↑N 重算的序号：每次开始时取下一个；读完时比已采用的那次旧就丢掉（并发的重算读完的先后不定，过时的读数不覆盖较新的） */
  #recountStarted = 0;
  #recountApplied = 0;
  /** 控制器上已读过的那次落地，与据它得出的结果提示（下一轮开始时清掉提示，落地本身不再读第二次） */
  #landingSource: MergeLanding | null = null;
  #landing: SyncLanding | null = null;
  /** 本页最近一次更新分支的结果（ADMIN-US-256）；下一轮开始时清掉 */
  #branchUpdate: BranchUpdateResult | null = null;
  #pushable = 0;
  /** 权限变化条目第一次算出的时间（ADMIN-US-233）：条目在的期间不变，消失后清空 */
  #permissionSince: number | null = null;
  /** 权限变化条目此刻覆盖的角色变更通知（{@link SyncWorkbench.#followNoticeReads}） */
  #covered: readonly string[] = [];
  /** 「分支已移交」条目上一次承接的通知（ADMIN-US-254 AC#9）：条目消失时这些通知记进待补发的已读。 */
  #transferHeld: readonly string[] = [];
  /** 正在补发已读 */
  #sendingReads = false;
  /** 按实体的未推送记录数（与 ↑N 同一次读取）。 */
  #pushableByEntity = noCounts;
  /** ↓N 与算它时的依据（空间、云端主干头、本机主干头）；依据不变不重算，没读成时除外。 */
  #pullable: number | null = null;
  /** 当前已登记分支在云端的落后数（ADMIN-US-252 AC#4）：随 ↓N 一起读；没读到、或不是已登记分支时为 null。 */
  #cloudBehind: { readonly taskId: string; readonly behind: number } | null = null;
  /** ↓N 最近一次从服务端取得的时间（离线时保留上次的数值与时间）。 */
  #checkedAt: number | null = null;
  /** ↓N 属于哪个空间：换空间时清掉上一个空间的数值与时间。 */
  #pullableSpace = '';
  #pullableKey = '';
  /** 第几轮读 ↓N：只认最近一轮的结果，读成与读不成都一样。 */
  #pullableRound = 0;
  /** 最近一轮没读成时，到点再读一次（{@link SyncWorkbench.#retryPullable}）；开始新的一轮即作废。 */
  #pullableTimer: ReturnType<typeof setTimeout> | undefined;
  #generation = 0;
  #recountQueued = false;
  #confirming = false;
  /** 正在进行、握着打开着的副本的操作数（{@link SyncWorkbench.#holding}）：不为零时先不重开副本。 */
  #held = 0;
  /** 页面宿主登记的推送弹窗打开函数（{@link SyncWorkbench.registerPushDialog}）。 */
  #pushDialog: PushDialogOpener | null = null;
  #attention: { store: AttentionStore; key: string; unsubscribe: () => void } | undefined;
  /** 登记的派生来源（ADMIN-US-232）：现算的条目与落盘条目并列。 */
  readonly #sources = new Set<AttentionSource>();
  /** 离线期间会话到期那一刻的重算（ADMIN-US-232）。 */
  #expiryTimer: ReturnType<typeof setTimeout> | undefined;
  /** 这个内核已经提示过上次没完成的推送（ADMIN-US-232 AC#6）：每次登录或刷新之后只提示一次。 */
  #announced = false;
  /** 当前工作台的最近活动（ADMIN-US-231）：与需要处理条目同一个作用域，换工作台时换一份。 */
  #activity: { log: ActivityLog; key: string; unsubscribe: () => void } | undefined;
  #userId: string | null;
  /** 上次记下打开时间的工作台（用户 × 团队 × 应用的比较键）：同一次进入只记一次 */
  #openedKey = '';
  /** 这个内核已经在首次载入完成时申请过持久存储（ADMIN-US-234 AC#10） */
  #persistenceAsked = false;
  /** 持久存储的申请进行中：同一时刻只发一次 */
  #persisting = false;
  /**
   * 本页在离线到在线的转换里出过联网提示的工作台（ADMIN-US-252，提示的存储键）：关闭、换账号或当前分支的 ↑N 归零时清掉；没有时为
   * null
   */
  #reconnectKey: string | null = null;
  /**
   * 这一次离线到在线的转换里已经出过、或已关闭过联网提示（ADMIN-US-252 AC#9）：同一次转换只出一次。浏览器连发 `online` 事件时会有
   * 两次重连在途；网络抖动时没关闭的旧提示随云端确认先回来，而这次转换的出提示还在途（重连收尾、重算 ↑N）；云端不通时还有按退避
   * 重试的重连。不论本页还是同一工作台的另一个标签页关闭了它，在途的那些都不能把它再弹回来。新的一次转换才清掉：控制器由在线变为
   * 离线，或控制器离线时浏览器报告断网、联网；云端不通而重连失败不算。
   */
  #reconnectRaised = false;
  /** 浏览器报告在线、而云端没确认（会话层仍离线）时的下一次重连（ADMIN-US-252 AC#9） */
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** 下一次重连前等待的毫秒数：每次没连上翻倍，至多 {@link retryLimitMs} */
  #retryDelay = retryFirstMs;

  /** 当前快照（不可变，变化时整体替换）。 */
  get state(): SyncWorkbenchState {
    return this.#state;
  }

  /** 当前空间的授权（`useSpaceAccess()` 的来源）。 */
  get access(): SpaceAccessState {
    return this.#access;
  }

  /**
   * 当前账号的持久存储申请结果（ADMIN-US-234 AC#10）：「我的修改」页与「此设备上的数据」据此写明风险；还没申请过、或没有登录时为
   * null。只读本机记录，不联网。
   */
  get persisted(): boolean | null {
    return this.#userId ? persistenceOf(this.#deps.storage, this.#userId) : null;
  }

  /**
   * 超过阈值还没推送的修改（ADMIN-US-234 AC#8）：「我的修改」页的常驻提醒与状态标识的读屏描述读它；没有时为 null。只读本机记录，
   * 不联网。
   */
  get stale(): StaleUnpushed | null {
    return this.#userId ? staleUnpushed(this.#deps.storage, this.#userId, (this.#deps.now ?? Date.now)()) : null;
  }

  /**
   * 联网提示（ADMIN-US-252，`sync-reconnect`）：本页从离线回到在线（云端确认之后）、当前分支有未推送的修改且有编辑权时出一次，写明
   * 当前分支待推送的项数与待拉取的版本数（每次现读，网络抖动时同一条里的数字跟着变）。又断网时不显示（它写的是已恢复联网），没关闭的
   * 那一条在下次联网时回来，但联网后的授权快照里没有编辑权时不回来（AC#6）；关闭之后、同一工作台其他标签页关闭之后、或 ↑N 归零之后
   * 为 null，下一次离线到在线才再出。不是一轮推送或拉取：不改轮次、不进最近活动。
   */
  get reconnect(): SyncReconnect | null {
    const key = this.#reconnectKey;
    const branch = this.#state.branch;
    const controller = this.#controller;
    if (!key || !controller || !this.#state.online || !branch || branch.state === 'trunk' || !this.#pushable)
      return null;
    if (key !== reconnectStorageKey(controller) || this.#deps.storage.getItem(key) !== 'open') return null;
    if (this.#access.feature('push').state !== 'available') return null;
    return {
      branch: branch.name,
      local: branch.state === 'local',
      pushable: this.#pushable,
      pullable: this.#pullable ?? 0
    };
  }

  /**
   * 当前空间的本机库（ADMIN-US-238）：空间子树把它交给实体页（React 的 `AiaoRxProvider`、Angular 的注入、Vue 的 `provideAiaoRx`）。
   * 还没进空间、首次载入没完成或载入失败时为 undefined；不建立控制器。
   */
  get spaceDatabase(): TeamDatabase['rx'] | undefined {
    return this.#controller?.teamDatabase()?.rx;
  }

  /**
   * 当前空间里有没有打开着的分支（ADMIN-US-238）：没有时实体页停在主干镜像上，写入口整体停用，提示先新建或打开分支
   * （ADMIN-US-249 交付后进入空间即停在工作分支上，这一条自然成立）。
   */
  get branchOpen(): boolean {
    return !!this.#controller?.task;
  }

  /**
   * 应用与工作台的数据模式比对（ADMIN-US-246 AC#6、AC#7）：方向（工作台布局的常驻说明条 `workbench-schema-notice` 读它），以及另一个
   * 标签页载入的更高编号（旧标签页的刷新提示 `schema-reload-prompt` 读它，没听到过时为 null）；`superseded` 是更新的应用已可写地打开过
   * 这份副本，本页只能浏览和推送（ADMIN-US-292 AC#8）。
   */
  get schema(): {
    readonly direction: SchemaDirection;
    readonly newer: number | null;
    readonly superseded: boolean;
  } {
    return {
      direction: this.#controller ? this.#controller.schemaDirection() : 'ok',
      newer: this.#appSchema?.tabs?.newer ?? null,
      superseded: this.#controller?.copySuperseded() ?? false
    };
  }

  constructor(deps: SyncWorkbenchDependencies) {
    this.#deps = deps;
    this.#userId = deps.session.user?.id ?? null;
    this.#state = this.#compose();
    this.#access = this.#composeAccess();
    deps.session.addEventListener('identity', this.#identityChanged);
  }

  /**
   * 登记团队库工厂：懒加载的页面在挂载前调用（外壳根组件不导入它，以免协作代码进首屏）。
   *
   * @param factory - 团队库工厂
   */
  registerTeamDatabaseFactory(factory: TeamDatabaseFactory): void {
    this.#factory = factory;
  }

  /**
   * 登记推送弹窗的打开函数（ADMIN-US-229，2026-12-10）：弹窗里挂「我的修改」页的提交视图，要页面宿主的路由导航、移动端判定与翻译，所以由
   * 页面宿主（`mountCollaboration`）登记，卸载时取消。重复登记以最后一个为准。
   *
   * @param open - 打开函数
   * @returns 取消登记（只清掉自己登记的那一个，宿主重挂时先挂后卸也不会清掉新的）
   */
  registerPushDialog(open: PushDialogOpener): () => void {
    this.#pushDialog = open;
    return () => {
      if (this.#pushDialog === open) this.#pushDialog = null;
    };
  }

  /**
   * 登记应用内置的数据模式编号（ADMIN-US-246 步骤二）：控制器据它与工作台登记的编号比对；本页同时在标签页之间广播它，听到更高的编号时
   * 快照的 {@link SyncWorkbench.schema} 带上，界面显示旧标签页的刷新提示。重复登记同一编号不重建广播。
   *
   * @param version - 三端 `entities/workbench-entities.ts` 的 `WORKBENCH_SCHEMA_VERSION`
   */
  registerAppSchemaVersion(version: number): void {
    if (this.#controller) this.#controller.appSchemaVersion = version;
    if (this.#appSchema?.version === version) return;
    this.#appSchema?.tabs?.close();
    const channel = this.#deps.schemaTabChannel?.();
    const tabs = channel ? new SchemaTabs(version, channel) : undefined;
    tabs?.subscribe(() => this.#publish());
    this.#appSchema = { version, tabs };
  }

  /**
   * 内核持有的控制器；第一次取时建立、初始化并接上联网监听与退出拦截。
   *
   * @returns 控制器
   * @throws Error 还没有登记团队库工厂
   */
  controller(): CollaborationController {
    if (this.#controller) return this.#controller;
    const factory = this.#factory;
    if (!factory) throw new Error('syncWorkbench: register the team database factory before mounting');
    const session = this.#deps.session;
    // 应用的数据模式比工作台新时以只读打开工作台副本（ADMIN-US-246 AC#6）：写入口停用，导入与切分支照常；更新的应用打开过这份副本时
    // 也只读，切分支同样停用（ADMIN-US-292 AC#8）。先记下本应用的编号再打开：补列在打开途中，旧标签页要在那之前就停手
    const controller = this.#deps.createController(async (scope, options) => {
      controller.claimCopy(scope);
      const readOnly = controller.copyReadOnly(scope);
      const identity = session.databaseIdentityFor(scope.userId);
      const superseded = () => controller.copySuperseded(scope);
      const changes = fromEvent(controller, 'change');
      return openTeamDatabase(factory, scope, identity, session, { ...options, readOnly }, superseded, changes);
    });
    this.#controller = controller;
    controller.appSchemaVersion = this.#appSchema?.version ?? null;
    this.#detach = this.#attach(controller);
    void controller.initialize().catch(error => controller.failure(error));
    return controller;
  }

  /**
   * 分支管理（ADMIN-US-253）：分支页的数据与命令、「分支已在另一台设备删除」的条目与本机副本清理；一个控制器一份。
   *
   * @param controller - 控制器；不给时取内核持有的
   * @returns 分支管理
   */
  branchManagement(controller: CollaborationController = this.controller()): BranchManagement {
    if (this.#branches?.controller !== controller)
      this.#branches = { controller, management: new BranchManagement(controller, () => this.#pushable) };
    return this.#branches.management;
  }

  /**
   * 订阅快照与授权的变化。
   *
   * @param listener - 变化时调用
   * @returns 取消订阅
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * 「重新登录」（ADMIN-US-232）：会话已过期、联网之后由用户发起——清除本机会话，三端根组件随身份变化带着当前地址进入登录页（D-10）。
   * 已保存的修改与未完成的上传都在本机记录里，同一账号重新登录后回到原页面与分支。
   */
  relogin(): void {
    this.#deps.session.signOut();
  }

  /**
   * 关闭联网提示（ADMIN-US-252）：按工作台记在本机，同一工作台的其他标签页经 `storage` 事件一并收起。关闭的可能是上一次没关闭、
   * 随云端确认先回来的那条，这次转换的出提示还在途：一并算作这次已经出过，在途的那次不再把它弹回来（AC#9）。
   */
  dismissReconnect(): void {
    const key = this.#reconnectKey;
    if (!key) return;
    this.#deps.storage.setItem(key, 'dismissed');
    this.#reconnectKey = null;
    this.#reconnectRaised = true;
    this.#publish();
  }

  /** 释放控制器与全部监听（测试与换接口前缀时用）。 */
  dispose(): void {
    clearTimeout(this.#expiryTimer);
    this.#appSchema?.tabs?.close();
    this.#appSchema = undefined;
    this.#deps.session.removeEventListener('identity', this.#identityChanged);
    this.#reset();
    this.#listeners.clear();
  }

  /**
   * 登记一个派生来源（ADMIN-US-232）：它现算的条目与落盘条目并列进快照的 `attention`，变化时重算快照。
   *
   * @param source - 派生来源
   * @returns 取消登记
   */
  registerAttentionSource(source: AttentionSource): () => void {
    this.#sources.add(source);
    const unsubscribe = source.subscribe(() => this.#publish());
    this.#publish();
    return () => {
      unsubscribe();
      this.#sources.delete(source);
      this.#publish();
    };
  }

  /**
   * 执行需要处理条目上的一个动作（ADMIN-US-232）：分叉的「另存为新分支」（`input.name`）与「放弃本机修改并跟上」，结果不确定的
   * 「确认结果」「重试」「重新发送」「放弃」。离线、未保存的输入与同分支的待确认请求由控制器再拦一次；分叉处置完成后撤下分叉条目。
   * 「本机副本需要修复」条目（ADMIN-US-236）的「搬到新分支」带着确认框里的名称（`input.name`）交给控制器，搬完控制器登记已解决、
   * 条目随之移除；被 {@link SyncWorkbench.localCopyBlocked} 拦下的动作不执行。
   *
   * @param item - 条目
   * @param action - 动作标识（`attention-action` 的 `data-action`）
   * @param input - 另存为新分支或搬到的新分支的名称
   * @returns 成败与已翻译的说法
   */
  async attend(
    item: AttentionItem,
    action: string,
    input: { readonly name?: string } = {}
  ): Promise<SyncAttentionOutcome> {
    const controller = this.#controller;
    if (!controller) return { kind: 'failure', message: tx('还没进入工作台') };
    try {
      const message = await this.#holding(() => this.#attend(controller, item, action, input));
      this.#publish();
      this.#queueRecount();
      return { kind: 'success', message };
    } catch (error) {
      if (error instanceof CollaborationError && error.code === 'unauthenticated') await controller.failure(error);
      return { kind: 'failure', message: attendFailure(error) };
    }
  }

  /**
   * 「本机副本需要修复」条目上某个动作此刻被拦下的原因（ADMIN-US-236，已翻译）：「搬到新分支」按控制器的 `mirrorMoveBlocked`（此浏览器
   * 不能保存修复进度、没有编辑权）；「重新载入本机副本」与「继续修复」按控制器的 `reloadBlocked`（此浏览器不能保存修复进度、本页没有
   * 移除副本的入口）。离线原因由条目卡片按动作是否需要
   * 联网判定，不经这里（卡片先读这里的原因：它们联网之后照旧成立）；其他类型的条目不经这里，为 null。「我的修改」页的条目卡片据它停用
   * 动作并读出原因，{@link SyncWorkbench.attend} 执行前再判一次。
   *
   * @param item - 条目
   * @param action - 动作标识（`attention-action` 的 `data-action`）
   * @returns 原因；可用时为 null
   */
  localCopyBlocked(item: AttentionItem, action: string): string | null {
    if (item.kind !== 'local-copy') return null;
    const controller = this.#controller;
    if (!controller) return tx('还没进入工作台');
    const reason = this.#localCopyReason(controller, action);
    return reason === null ? null : tx(reason);
  }

  /**
   * 「我的修改」页底的推送（ADMIN-US-231 AC#17，ADMIN-US-229 的推送命令；顶栏推送弹出的弹窗里挂的是同一个提交视图，弹窗里的按钮也走这里）：
   * 清单就在页面上，说明取页底的说明框（清空时落回自动摘要），捕获位是页面渲染清单时记下的。有停用原因（离线、没有编辑权、没有可推送的
   * 修改……）、有未保存的输入或另有对话框开着时不推送，单条修改超限而拆不开时在存版本之前拦下；捕获位对不上时这一轮不算，交回 `stale`，由页面
   * 重读清单并提示再点一次，不会把没看过的修改存进版本。
   *
   * @param request - 说明与捕获位
   * @returns 这一轮的去向
   */
  async pushWith(request: SyncPushRequest): Promise<SyncPushOutcome> {
    const controller = this.#controller;
    if (!controller || this.#state.pushDisabledReason || this.#confirming) return 'blocked';
    if (!(await this.#saved(controller))) return 'blocked';
    const database = controller.teamDatabase();
    if (!database || !controller.task) return 'blocked';
    return this.#holding(async () => {
      const list = await this.#pushList(controller, database, request.message.trim());
      if (!list) return 'done';
      if (!list.rows.length) return 'blocked';
      const message = request.message.trim() || pushSummary(list.rows);
      return (await this.#pushRound(controller, database, list, message, request.captured)) ? 'stale' : 'done';
    });
  }

  /**
   * 重试上次未完成上传的版本（ADMIN-US-231 AC#4）：只把本机已存成、云端尚未确认的版本按原幂等键重发（ADMIN-US-229 的幂等规则），
   * 不把工作树里的修改存成新版本；计一轮推送，停用原因同推送。数量写真正传上去的：另一个标签页、或这次发出前的核对已确认过它们，一批也没发时写明已在云端。
   */
  async retryUpload(): Promise<void> {
    const controller = this.#controller;
    if (!controller || this.#state.pushDisabledReason || !(await this.#saved(controller))) return;
    const task = controller.task;
    const database = controller.teamDatabase();
    if (!task?.unpushed || !database) return;
    await this.#holding(async () => {
      const { commits } = await database.tree.exportCommits({ afterCommitId: task.remoteHead });
      const records = foldPending(commits.flatMap(commit => commit.units)).length;
      await this.#run(
        'push',
        async () => {
          const sent = await controller.uploadVersions(controller.uploadExpired());
          database.resetSessionState();
          return sent ? { ...pushedOutcome(controller, sent), count: sent } : alreadyPushed(controller);
        },
        records
      );
    });
  }

  /**
   * 执行主动作里的送审类动作（ADMIN-US-262）：送审、推送并送审、请求合并、推送并请求合并与一键合并到主干（步骤四）。打开送审对话框
   * （推送并送审时先列出将推送的记录，合并到主干时列出将进入主干的记录），一次确认后依次推送（计一轮）与送审（不计轮次；`submit` 命令的
   * `expectedSource` 是云端分支头），合并到主干发 `merge_branch`（不计轮次）。停用、有未保存的输入或取消时什么都不做；推送失败停在
   * 原地、不发送审；两步之间失败时停在「已推送」、不回滚，提示写明送审没有完成。收到 `stale`（分支在确认之前有了新的版本）重读之后再开
   * 对话框、要求再确认；收到 `exists`（另一个标签页先送审了）重读之后交回已有的那一条。查看变更请求不经这里，由入口直接打开它。
   *
   * @returns 去向：送出去了、分支已有审核中的那一条、已合并到主干，或没有送出
   */
  async submit(): Promise<SubmitOutcome> {
    const controller = this.#controller;
    if (!controller || this.#confirming || !submittable(this.#state.mainAction)) return submitStopped;
    if (!(await this.#saved(controller))) return submitStopped;
    return this.#holding(async () => {
      let step = await this.#submitOnce(controller, null);
      while (step.kind === 'again') step = await this.#submitOnce(controller, step.notice);
      return step;
    });
  }

  /**
   * 更新分支（ADMIN-US-256，分支菜单里的 `branch-update`）：入口不在或停用时什么都不做；先拦未保存的输入（焦点回到表单）。第一段算出三方
   * 与冲突（在线时先取回云端主干，不计一轮），有同字段冲突时打开冲突处理（取消即零变化，选择草稿保留），再开确认框（取消即零变化），确认后
   * 第二段核对并重放。确认之前分支或主干变了（`changed`）就重算、带着上一轮的选择回到冲突处理，取值没变的标待重新确认。完成或被定向检查
   * 拦下时出结果提示（`branchUpdate`）：不改轮次、不进最近活动。另一台设备此间推送过（`diverged`）时登记分叉条目；其余失败交给控制器提示。
   */
  async updateBranch(): Promise<void> {
    const controller = this.#controller;
    const entry = this.#state.branch?.update;
    if (!controller || !entry || entry.disabledReason || this.#confirming) return;
    if (!(await this.#saved(controller))) return;
    this.#confirming = true;
    try {
      const result = await this.#holding(() => this.#noting(controller, () => this.#updateOnce(controller)));
      if (!result) return;
      this.#branchUpdate = result;
      this.#publish();
      this.#queueRecount();
    } catch (error) {
      await controller.failure(error);
    } finally {
      this.#confirming = false;
    }
  }

  /**
   * 打开「更新前的历史」（ADMIN-US-256 AC#3，分支菜单的 `branch-prior-history` 与更新分支结果提示里的同名入口）：只读列出被接替的原分支
   * 起点之后的版本。还没进入工作台时什么都不做。
   *
   * @param taskId - 被接替的原分支
   */
  priorHistory(taskId: string): void {
    const controller = this.#controller;
    if (controller) priorHistoryDialog(controller, taskId);
  }

  /**
   * 最近活动（ADMIN-US-231）：本机最近 20 轮推送、拉取与检查更新，新的在前；没进入工作台时为空。其他标签页追加的随 `subscribe()`
   * 通知。
   *
   * @returns 最近的若干轮
   */
  activity(): readonly SyncActivity[] {
    return this.#activity?.log.list() ?? [];
  }

  /**
   * 推送（ADMIN-US-229，2026-12-10 用户拍板：任何页面上点推送都弹在原地、不跳转）：先拦未保存的输入（不打开弹窗、不计一轮），再打开推送弹窗
   * ——里面是「我的修改」页的提交视图；用户点按钮时弹窗关闭、交回说明与弹窗里清单的捕获位，随后经 {@link SyncWorkbench.pushWith} 推送；取消
   * （关闭、Esc）不计一轮。捕获位对不上（期间别处保存过）时重读清单、重新打开弹窗让用户核对，不会把没看过的修改存进版本。弹窗开着时占
   * `#confirming`（再点推送、送审等都被拦下）。页面宿主没登记打开函数是接线错误，直接抛出。
   */
  readonly #push = async (restoreFocus?: () => void): Promise<void> => {
    const controller = this.#controller;
    if (!controller || this.#state.pushDisabledReason || this.#confirming) return;
    const open = this.#pushDialog;
    if (!open)
      throw new Error('The push dialog opener is not registered: the page host must call registerPushDialog() first');
    if (!(await this.#saved(controller))) return;
    const once = async () => {
      this.#confirming = true;
      const request = await open({ restoreFocus }).finally(() => (this.#confirming = false));
      return !!request && (await this.pushWith(request)) === 'stale';
    };
    await this.#holding(async () => {
      while (await once());
    });
  };

  /** 一个动作本身；返回已翻译的结果说法。 */
  async #attend(
    controller: CollaborationController,
    item: AttentionItem,
    action: string,
    input: { readonly name?: string }
  ): Promise<string> {
    if (item.kind === 'local-copy') return this.#attendLocalCopy(controller, item, action, input);
    if (item.kind === 'branch-deleted' || item.kind === 'branch-transferred')
      return this.#attendDeleted(controller, item, action, input);
    if (action === 'fork') {
      const name = input.name?.trim() ?? '';
      if (!name) throw new CollaborationError('invalid', '名称不能为空');
      await controller.fork(name);
      return this.#forked(controller, item.branchId ?? '', name);
    }
    if (action === 'discard-follow') {
      await controller.discardAndFollow();
      this.#attention?.store.remove(item.id);
      return tx('已放弃本机修改，分支「{v0}」已跟上云端', { v0: item.branchName ?? '' });
    }
    if (item.kind === 'merged') return this.#attendMerged(controller, item, action);
    if (item.kind === 'succeeded') return this.#attendSucceeded(controller, item, action);
    if (action === 'discard') {
      // 权限变化条目（ADMIN-US-233）：条目是现算的，修改清零后随 ↑N 消失，不用撤
      await controller.discardUnpushed();
      return tx('已放弃这条分支上未推送的修改');
    }
    const operationId = operationIdOf(item);
    const request = controller.pendingRequests().find(value => value.operationId === operationId);
    if (!request) throw new CollaborationError('missing', '没有结果不确定的请求');
    const name = tx(commandName(request.type));
    if (action === 'abandon') {
      await controller.abandonRequest(operationId);
      return tx('已放弃确认这次{v0}；没有向服务端发送任何内容', { v0: name });
    }
    if (action === 'confirm') {
      const outcome = await controller.confirmRequest(operationId);
      if (outcome === 'missing') return tx('服务端没有收到这次{v0}：可以按原请求重试', { v0: name });
    } else if (action === 'retry') await this.#replay(request.type, () => controller.retryRequest(operationId));
    else if (action === 'resend') await this.#replay(request.type, () => controller.resendRequest(operationId));
    else throw new CollaborationError('invalid', '不支持的操作');
    if (request.type !== 'fork' || !request.branchId) return tx('{v0}已完成', { v0: name });
    return this.#forked(controller, request.branchId, String(request.command?.['name'] ?? ''));
  }

  /**
   * 另存成功（直接另存，或结果被确认、重试成功）之后：结果写明新分支名与下一步（AC#2）；修改都已另存走，原分支的分叉条目随之撤下，原分支上
   * 还有没带走的修改时分叉仍在，条目留着。
   */
  #forked(controller: CollaborationController, branchId: string, name: string): string {
    const original = controller.forkedFrom(branchId);
    if (original !== 'kept') this.#attention?.store.remove(`diverged:${branchId}`);
    return forkedMessage(name, original);
  }

  /**
   * 重试或重新发送一条待确认请求（ADMIN-US-232）。上传是在推送段里重发：进行中占推送（`running` 为 `push`，推送按「正在推送」停用），
   * 本页不会趁它还在推送段里再点一次推送；结束时（成败都）同一轮推送那样先读最终的 ↑N 再清，但不计一轮、不进最近活动——结果由条目
   * 动作的提示说明。另一轮已占着「进行中」时不接管，由那一轮结束时清；其余命令不占推送。
   * @param type - 待确认请求的命令类型
   * @param send - 交给控制器的重试或重新发送
   */
  async #replay(type: string, send: () => Promise<void>): Promise<void> {
    if (type !== 'upload' || this.#running) return send();
    const generation = this.#generation;
    this.#running = 'push';
    this.#publish();
    try {
      await send();
    } finally {
      await this.#endRound('push', generation);
      if (generation === this.#generation) this.#publish();
    }
  }

  /**
   * 「分支已在另一台设备删除」条目上的动作（ADMIN-US-253 AC#16）：另存为新分支（带确认框里的名称）或放弃修改，交给分支管理；条目由本机记录
   * 与团队页现算，处理之后随之消失。
   */
  async #attendDeleted(
    controller: CollaborationController,
    item: AttentionItem,
    action: string,
    input: { readonly name?: string }
  ): Promise<string> {
    if (!item.branchId) throw new CollaborationError('invalid', '不支持的操作');
    const read =
      controller.user ? transferredNotices([item], controller.snapshot?.notifications ?? [], controller.user.id) : [];
    await this.branchManagement(controller).attend(item.branchId, action, input.name);
    this.#markRead(controller, read);
    return action === attentionActions.fork.id ?
        forkedMessage(input.name?.trim() ?? '', controller.forkedFrom(item.branchId))
      : tx('已放弃这条分支上未推送的修改');
  }

  /**
   * 「本机副本需要修复」条目上的动作（ADMIN-US-236）：先按停用原因再判一次，被拦下时不执行；「搬到新分支」带着确认框里的名称交给控制器
   * （全程本机、离线可做），搬完控制器登记误写条目已解决，条目随这次变化移除（{@link SyncWorkbench.#followLocalCopy}）。被拒时条目留着，
   * 只有拒绝写明主干镜像上已没有要搬的修改（独占段里现读的镜像已干净：上次中断的搬动在进入时已续做完，或镜像已在别处放弃）时条目已过时，
   * 撤下它、拉取随之恢复，结果照旧写明没有完成。
   */
  async #attendLocalCopy(
    controller: CollaborationController,
    item: AttentionItem,
    action: string,
    input: { readonly name?: string }
  ): Promise<string> {
    const blocked = this.#localCopyReason(controller, action);
    if (blocked !== null) throw new CollaborationError('unsupported', blocked);
    if (action !== attentionActions['move-mirror'].id) throw new CollaborationError('invalid', '不支持的操作');
    const name = input.name?.trim() ?? '';
    if (!name) throw new CollaborationError('invalid', '名称不能为空');
    const moved = await controller.moveMirror(name).catch((error: unknown) => {
      if (error instanceof CollaborationError && error.code === 'stale' && error.message === mirrorCleanRefusal)
        this.#attention?.store.remove(item.id);
      throw error;
    });
    return tx('已把 {v0} 项修改搬到分支「{v1}」', { v0: moved.count, v1: moved.name });
  }

  /**
   * 「本机副本需要修复」条目上某个动作此刻被拦下的原因（词条原文，ADMIN-US-236）：「搬到新分支」按控制器的判定；重新载入与继续修复
   * 属于重修复，按控制器的 `reloadBlocked`；其余按 `localCopyActionBlocked()`。
   */
  #localCopyReason(controller: CollaborationController, action: string): string | null {
    if (action === attentionActions['move-mirror'].id) return controller.mirrorMoveBlocked;
    if (action === attentionActions.reload.id || action === attentionActions.resume.id) return controller.reloadBlocked;
    return localCopyActionBlocked(action, this.#access.feature('write').state === 'available');
  }

  /**
   * 已合并分支条目上的动作（ADMIN-US-235）：搬到新分支、查看搬到的分支、关闭与放弃修改（导出由页面直接做），以及搬不动时的逐项选择后搬到
   * 新分支（ADMIN-US-256 AC#7）。关闭、放弃与逐项选择后搬完之后条目消失，它承接的通知记进待补发的已读。
   */
  async #attendMerged(controller: CollaborationController, item: AttentionItem, action: string): Promise<string> {
    const branchId = item.branchId;
    if (!branchId) throw new CollaborationError('invalid', '不支持的操作');
    if (action === attentionActions['move-resolve'].id) return this.#moveResolved(controller, item, branchId);
    if (action === 'move') {
      // 搬的时候要切到这条分支、搬完再切回来，中途不能被自动清理抢了锁或清掉要切回来的那条
      const outcome = await this.branchManagement(controller).uninterrupted(() => controller.moveMerged(branchId));
      return outcome.state === 'moved' ?
          tx('已把 {v0} 项修改搬到分支「{v1}」', { v0: outcome.count, v1: outcome.name })
        : tx('修改与主干新版本不一致，没有搬；需要处理里写明了是哪几项');
    }
    if (action === 'open-branch') {
      const move = controller.mergedBranches().find(value => value.entry.context.taskId === branchId)?.entry.mergedMove;
      if (move?.state !== 'moved') throw new CollaborationError('missing', '分支不存在');
      await controller.switchBranch(move.taskId);
      return tx('已切到分支「{v0}」', { v0: move.name });
    }
    if (action !== 'dismiss' && action !== 'discard') throw new CollaborationError('invalid', '不支持的操作');
    const read = mergedNotices([item], controller.snapshot?.notifications ?? []);
    if (action === 'dismiss') controller.dismissMerged(branchId);
    else await controller.discardMerged(branchId);
    this.#markRead(controller, read);
    return action === 'dismiss' ? tx('已关闭') : tx('已放弃这条分支上未推送的修改');
  }

  /**
   * 已合并分支条目上的「逐项选择后搬到新分支」（ADMIN-US-256 AC#7）：控制器先算出三方与冲突（共同起点是这条分支本机记下的云端已确认头，目标是
   * 本机主干头；期间不改位置、不留任何新分支），有同字段冲突时打开冲突处理（目标一侧是主干），取消即零变化；确认后交第二段。第二段之前这条
   * 分支或本机主干变了（`changed`）时重算、带着上一轮的选择回到冲突处理，取值没变的标待重新确认。搬完条目随本机记录的「已搬走且已关闭」
   * 消失，它承接的通知同关闭一样记进待补发的已读，选择草稿清掉。
   */
  async #moveResolved(controller: CollaborationController, item: AttentionItem, branchId: string): Promise<string> {
    let plan = await controller.prepareMergedMove(branchId);
    let resolutions: readonly Resolution[] = [];
    let current = true;
    for (;;) {
      if (plan.conflicts.length) {
        const resolve = this.#deps.resolveMergedConflicts ?? mergedConflicts(controller);
        const chosen = await resolve({ plan, resolutions, current });
        if (!chosen) return tx('已取消：修改原样留在这条分支上');
        resolutions = chosen;
      } else resolutions = [];
      try {
        const read = mergedNotices([item], controller.snapshot?.notifications ?? []);
        const moved = await controller.applyMergedMove(plan, resolutions);
        this.#markRead(controller, read);
        forgetMergedDraft(controller, branchId);
        return tx('已把 {v0} 项修改搬到分支「{v1}」', { v0: moved.count, v1: moved.name });
      } catch (error) {
        if (!(error instanceof CollaborationError) || error.code !== 'changed') throw error;
        plan = await controller.prepareMergedMove(branchId);
        current = false;
      }
    }
  }

  /** 已合并分支条目承接的通知随条目消失记进待补发的已读（ADMIN-US-235 的同一事件只进一个入口）。 */
  #markRead(controller: CollaborationController, read: readonly string[]): void {
    const { user, workspace } = controller;
    if (!user || !workspace || !read.length) return;
    const scope = { userId: user.id, teamId: workspace.teamId, appId: workspace.appId };
    const pending = [...new Set([...pendingReads(this.#deps.storage, scope), ...read])];
    writePendingReads(this.#deps.storage, scope, pending);
    // 条目消失的那次重算可能早于这里记下已读（动作本身就触发了重算）：联网时立即补发，不等下一次变化
    if (controller.online && !this.#sendingReads) void this.#sendReads(controller, scope, pending);
  }

  /**
   * 已被接替分支条目上的「把修改搬到更新后的分支」（ADMIN-US-256 AC#4；「另存为新分支」走通用的另存）：控制器先算出三方与冲突（取回更新后的
   * 分支、读出取值，期间不留任何新分支），有同字段冲突时打开冲突处理（目标一侧是更新后的分支），取消即零变化；确认后交第二段。第二段之前
   * 这条分支或更新后的分支变了（`changed`）时重算、带着上一轮的选择回到冲突处理，取值没变的标待重新确认。搬完条目随这条分支的本机记录一起
   * 消失。
   */
  async #attendSucceeded(controller: CollaborationController, item: AttentionItem, action: string): Promise<string> {
    const branchId = item.branchId;
    if (action !== attentionActions['move-successor'].id || !branchId)
      throw new CollaborationError('invalid', '不支持的操作');
    let plan = await controller.prepareMoveToSuccessor(branchId);
    let resolutions: readonly Resolution[] = [];
    let current = true;
    for (;;) {
      if (plan.conflicts.length) {
        const resolve = this.#deps.resolveMoveConflicts ?? moveConflicts(controller);
        const chosen = await resolve({ plan, resolutions, current });
        if (!chosen) return tx('已取消：修改原样留在这条分支上');
        resolutions = chosen;
      } else resolutions = [];
      try {
        const moved = await controller.applyMoveToSuccessor(plan, resolutions);
        return tx('已把 {v0} 项修改搬到更新后的分支「{v1}」，还没有推送', { v0: moved.count, v1: moved.name });
      } catch (error) {
        if (!(error instanceof CollaborationError) || error.code !== 'changed') throw error;
        plan = await controller.prepareMoveToSuccessor(branchId);
        current = false;
      }
    }
  }

  /**
   * 更新分支的一次完整来回（{@link SyncWorkbench.updateBranch}）：冲突处理 → 确认框 → 第二段；`changed` 时重算后再来一遍。接替登记以
   * `diverged` 被拒、云端头却是这条分支自己的版本（另一个标签页此间把它推送上去了，{@link ownDiverged}）时同样重算，不当作分叉。
   * @returns 结果；在冲突处理或确认框里取消时为 null（零变化）
   */
  async #updateOnce(controller: CollaborationController): Promise<BranchUpdateResult | null> {
    const schema = await controller.loadSchema();
    let plan = await controller.prepareUpdate();
    let resolutions: readonly Resolution[] = [];
    let current = true;
    for (;;) {
      if (plan.conflicts.length) {
        const resolve = this.#deps.resolveConflicts ?? updateConflicts(controller);
        const chosen = await resolve({ plan, resolutions, current });
        if (!chosen) return null;
        resolutions = chosen;
      } else resolutions = [];
      const { changes } = mergeUpdate(schema, plan.records, plan.current, resolutions);
      // 已推送的分支更新后要推送：净变更超过单个版本的上限时写明拆成几个版本（仅在此设备的分支不推送，之后的推送照常分批）
      const batches =
        plan.kind === 'pushed' ?
          batchCount(changes, this.#deps.limits ?? currentPushLimits(), successionMessage(plan.mainVersions))
        : 0;
      const request = !!controller.snapshot?.prs.some(
        pr => pr.taskId === plan.taskId && (pr.status === 'draft' || pr.status === 'review')
      );
      const accepted = await (this.#deps.confirmUpdate ?? confirmBranchUpdate)(
        updateCopy(plan, { empty: !changes.length, batches, request })
      );
      if (!accepted) return null;
      try {
        const result = await controller.applyUpdate(plan, resolutions);
        if (result.outcome === 'done') forgetUpdateDraft(controller, plan.taskId);
        return result;
      } catch (error) {
        const stale =
          error instanceof CollaborationError && (error.code === 'changed' || ownDiverged(controller, error));
        if (!stale) throw error;
        plan = await controller.prepareUpdate();
        current = false;
      }
    }
  }

  /** 送审的一次确认与发送（ADMIN-US-262）；交回 `again` 时要重读之后再确认（清单在确认之后有变化，或分支有了新的版本）。 */
  async #submitOnce(controller: CollaborationController, notice: string | null): Promise<SubmitOutcome | SubmitAgain> {
    const main = this.#state.mainAction;
    // 重读之后这条分支已有审核中的变更请求（另一个标签页先送审了）：直接交回它
    if (main?.action === 'view-change-request' && main.prId) return { kind: 'exists', prId: main.prId };
    const task = controller.task;
    const database = controller.teamDatabase();
    const data = controller.snapshot;
    if (!submittable(main) || !task || !database || !data) return submitStopped;
    if (main.action === 'merge-to-main') return this.#mergeOnce(controller, task, database, notice);
    const pushing = main.action === 'push-and-submit' || main.action === 'push-and-request-merge';
    const captured = await database.tree.status();
    const list = pushing ? await this.#pushList(controller, database) : { rows: [], stored: false };
    if (!list) return submitStopped;
    const draft = main.prId ? data.prs.find(pr => pr.id === main.prId) : undefined;
    const head = cloudHead(controller, task);
    this.#confirming = true;
    const answer = await (this.#deps.confirmSubmit ?? confirmSubmit)({
      mode: requestsMerge(main.action) ? 'request-merge' : 'submit',
      branchName: task.name,
      title: draft?.title ?? task.name,
      description: draft?.description ?? '',
      versions: task.commits.filter(commit => commit.synced).length,
      head,
      rows: list.rows,
      unpushed: pushing ? 0 : this.#pushable,
      schema: controller.schema(),
      notice
    }).finally(() => (this.#confirming = false));
    if (!answer) return submitStopped;
    // 送审的就是对话框写明的版本：只送审时是打开对话框之前取定的云端分支头，推送并送审时是这一轮推送确认的分支头。不在发送时重读
    // 团队页：期间别处推送了，交给服务端按 stale 拒绝，重读之后再确认（RV-01a238dd36927ab68efaeef2740a6f3b）
    const expected = pushing ? await this.#pushFirst(controller, database, list, captured) : head;
    return typeof expected === 'string' ? this.#send(controller, main, answer, expected) : expected;
  }

  /**
   * 合并到主干的一次确认与发送（ADMIN-US-262 步骤四，AC#10）：对话框列出将进入主干的记录（{@link mergeRows}），确认即发
   * `merge_branch`，`expectedSource` 是云端分支头；结果的提示与重读见 {@link sendMergeBranch}。云端分支头不在此设备的分支上（别的设备
   * 推送过新的版本、还没拉取）时列不全将进入主干的记录：不打开对话框，提示先拉取。成功之后只重读（本机落地随 ADMIN-US-235）。
   */
  async #mergeOnce(
    controller: CollaborationController,
    task: NonNullable<CollaborationController['task']>,
    database: TeamDatabase,
    notice: string | null
  ): Promise<SubmitOutcome | SubmitAgain> {
    const head = cloudHead(controller, task);
    const rows = await mergeRows(database, task.base, head);
    if (!rows) {
      controller.notify(tx('分支在云端有此设备还没有的版本：先拉取，再合并到主干'), 'warning');
      return submitStopped;
    }
    this.#confirming = true;
    const answer = await (this.#deps.confirmSubmit ?? confirmSubmit)({
      mode: 'merge-to-main',
      branchName: task.name,
      title: task.name,
      description: '',
      versions: task.commits.filter(commit => commit.synced).length,
      head,
      rows,
      unpushed: 0,
      schema: controller.schema(),
      notice
    }).finally(() => (this.#confirming = false));
    if (!answer) return submitStopped;
    return sendMergeBranch(controller, {
      taskId: task.context.taskId,
      branchName: task.name,
      title: answer.title,
      description: answer.description,
      expectedSource: head,
      schema: controller.schema()
    });
  }

  /**
   * 推送并送审的推送那一步（ADMIN-US-229 的同一轮推送，计一轮）：成功交回这一轮云端确认的分支头（送审的 `expectedSource`）；捕获位
   * 过期交回 `again`，重读清单之后再确认；推送没有完成（失败或被停用原因拦下）停在原地，不发送审，原因写在这一轮的结果提示里；修改互相
   * 抵消、没有要推送的内容时同样不发送审，另给一条提示。
   */
  async #pushFirst(
    controller: CollaborationController,
    database: TeamDatabase,
    list: PushList,
    captured: TreeStatus
  ): Promise<string | SubmitAgain | SubmitOutcome> {
    const round = this.#round;
    if (await this.#pushRound(controller, database, list, pushSummary(list.rows), captured))
      return { kind: 'again', notice: tx('修改在确认之后有变化，已按最新的修改重读，请再确认一次') };
    const result = this.#lastResult;
    if (this.#round === round || result?.kind !== 'success') return submitStopped;
    if (result.branchHead) return result.branchHead;
    // 没有要推送的内容：成功的推送不弹结果提示，对话框也已经关上，不写明就像已经送审了
    controller.notify(tx('没有送审：{v0}', { v0: result.message }), 'warning');
    controller.changed();
    return submitStopped;
  }

  /**
   * 发送送审命令（分支是本机打开着的这条）；结果的提示与重读见 {@link sendSubmit}。
   *
   * @param expectedSource - 对话框写明的版本：只送审时是打开对话框之前取定的云端分支头，推送并送审时是这一轮推送确认的分支头
   */
  async #send(
    controller: CollaborationController,
    main: SyncMainAction,
    answer: SubmitAnswer,
    expectedSource: string
  ): Promise<SubmitOutcome | SubmitAgain> {
    const task = controller.task;
    if (!task) return submitStopped;
    return sendSubmit(controller, {
      id: main.prId ?? crypto.randomUUID(),
      taskId: task.context.taskId,
      title: answer.title,
      description: answer.description,
      expectedSource,
      merge: requestsMerge(main.action)
    });
  }

  /**
   * 读推送清单。单条修改超过单个版本的上限而拆不开、或有服务端不收的文本时，在存版本之前交回原因（计一轮失败）。
   * @param message 版本的说明，它也占上限；没填时是清单的自动摘要
   * @returns 待推送清单；被拦下或读取失败时为 undefined
   */
  async #pushList(
    controller: CollaborationController,
    database: TeamDatabase,
    message = ''
  ): Promise<PushList | undefined> {
    try {
      const { entries } = await database.tree.diff();
      const list = await readPending(controller);
      const { rows } = list;
      const limits = this.#deps.limits ?? currentPushLimits();
      const text = message || pushSummary(rows);
      const refused =
        (await refusedPush(database, rows, text, controller.schema())) ?? oversizeReason(entries, limits, text);
      if (refused) throw new CollaborationError('limit', refused);
      return list;
    } catch (error) {
      await this.#run('push', () => Promise.reject(error));
      return undefined;
    }
  }

  /**
   * 推送的一轮（页底与推送并送审共用，ADMIN-US-229 / ADMIN-US-231）：在推送段里按捕获位存成一个版本，再把本机未确认的版本逐批
   * 上传（{@link CollaborationController.pushConfirmed}）。另一个标签页正在推送时存版本之前就被拒，修改不会被那一页的上传带走
   * （ADMIN-US-250 AC#5）。
   * @returns true 为捕获位已过期（期间别处保存过），这一轮不算
   */
  async #pushRound(
    controller: CollaborationController,
    database: TeamDatabase,
    { rows, stored }: PushList,
    message: string,
    captured: TreeStatus
  ): Promise<boolean> {
    const records = rows.length;
    const expired = controller.uploadExpired();
    let restart = false;
    await this.#run(
      'push',
      async () => {
        // 推送前比对内核已知的云端分支头（ADMIN-US-232 AC#10）：已分叉就不再存成版本、不发请求，直接登记分叉条目
        if (knownDiverged(controller)) {
          await this.#registerDiverged(controller, null);
          throw new CollaborationError('diverged', '此分支已分叉，请另存为新分支');
        }
        // 读清单时已核对过收不下的文本（`#pushList`），捕获位取得更早，对得上就是同一份修改；有已存成的版本时还要看要不要放回
        const outcome = await this.#noting(controller, () =>
          controller.pushConfirmed(message, captured, expired, !stored)
        );
        if (outcome === 'stale') {
          restart = true;
          return 'restart';
        }
        database.resetSessionState();
        return outcome === 'empty' ? nothingPushed() : pushedOutcome(controller, records);
      },
      records
    );
    return restart;
  }

  /**
   * 执行一次上传本机未确认版本或登记接替分支的动作；服务端以 `diverged` 拒绝时登记分叉条目（云端头取拒绝里带回的那个）再原样抛出
   * （ADMIN-US-232 AC#1）。
   * @param send - 上传（连同推送段里的存版本），或更新分支
   * @returns `send` 的结果
   */
  async #noting<T>(controller: CollaborationController, send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (error) {
      if (error instanceof CollaborationError && error.code === 'diverged')
        await this.#registerDiverged(controller, remoteHeadOf(error));
      throw error;
    }
  }

  /**
   * 登记当前分支的分叉条目（ADMIN-US-232）：推送被服务端以 `diverged` 拒绝、推送前比对发现云端分支头已前进、或拉取发现两边各有对方
   * 没有的版本时。写明分支名、云端新版本的作者与时间、两边各有多少；同一条分支只留一条（再登记只更新内容，产生时间不变）。
   * 读不到云端新版本的元数据（例如服务端出错）时照常登记，只是不写作者与时间。
   *
   * @param remoteHead - 云端分支头；不给时取团队页里的
   */
  async #registerDiverged(controller: CollaborationController, remoteHead: string | null): Promise<void> {
    const task = controller.task;
    const store = this.#attention?.store;
    const workspace = controller.workspace;
    const head = remoteHead ?? controller.snapshot?.tasks.find(item => item.id === task?.context.taskId)?.head;
    if (!task || !store || !workspace || !head) return;
    const id = `diverged:${task.context.taskId}`;
    const page = await controller.reader.history(workspace, { head, until: task.remoteHead }, { limit: 100 }).then(
      value => value,
      () => undefined
    );
    const newest = page?.commits[0];
    const remote = newest && {
      author: personName(controller.snapshot?.members ?? [], newest.authorId, controller.user),
      at: new Date(newest.createdAt).getTime()
    };
    store.register({
      id,
      kind: 'diverged',
      branchId: task.context.taskId,
      branchName: task.name,
      createdAt: store.list().find(item => item.id === id)?.createdAt ?? (this.#deps.now ?? Date.now)(),
      reason: '这条分支在另一台设备上推送了 {v0} 个版本，本机也有 {v1} 项云端没有的修改',
      values: { v0: page?.commits.length ?? 1, v1: this.#pushable },
      ...(remote && { remote }),
      actions: [attentionActions.fork, attentionActions['discard-follow']],
      details: [
        { label: '错误码', value: 'diverged' },
        { label: '云端版本', value: head },
        { label: '本机记下的云端版本', value: task.remoteHead }
      ],
      blocks: true,
      relatesTo: null
    });
  }

  /**
   * 拉取：重读团队页，主干落地到本机（ADMIN-US-230）；当前分支已登记、云端分支头与本机记录不同时再取远端版本。结果提示带落地后的
   * 本机主干头与摘要。
   */
  readonly #pull = async (): Promise<void> => {
    const controller = this.#controller;
    if (!controller || this.#state.pullDisabledReason || !(await this.#saved(controller))) return;
    const work = async (): Promise<RoundOutcome> => {
      await controller.refresh(true);
      // 停在已合并的分支上时，落地之后会接着搬到新分支：同样等它做完才自动清理
      const summary = await this.branchManagement(controller).uninterrupted(() => controller.pullMain());
      await this.#followBranch(controller);
      const landed = summary.versions.length;
      const message = landed ? tx('已拉取 {v0} 个主干版本', { v0: landed }) : tx('已是最新');
      const mainHead = controller.localMainHead();
      this.#checkedAt = (this.#deps.now ?? Date.now)();
      return landed ?
          { message, branchHead: null, mainHead, pull: pullDetail(summary, controller), count: landed }
        : { message, branchHead: null, mainHead, count: 0 };
    };
    await this.#holding(() => this.#run('pull', work, this.#pullable));
  };

  /**
   * 推送与拉取之前先拦未保存的输入（ADMIN-US-229、ADMIN-US-230 AC#7）：不计一轮，提示先保存或取消，焦点回到打开着的表单。
   * @returns 没有未保存的输入
   */
  async #saved(controller: CollaborationController): Promise<boolean> {
    try {
      controller.ensureSaved();
      return true;
    } catch (error) {
      await controller.failure(error);
      if (typeof document !== 'undefined') focusOpenForm();
      return false;
    }
  }

  /**
   * 拉取第 5 步，当前分支的跨设备快进（ADMIN-US-230）：云端分支头与本机记下的不同时快进；本机有修改或未上传的版本、快进不了时
   * 不覆盖任何一边，登记一条分叉条目（同一条分支只记一条，ADMIN-US-232 的形状与两条出路）。分支不再分叉（已跟上或已另存）时
   * 撤下条目。
   */
  async #followBranch(controller: CollaborationController): Promise<void> {
    const task = controller.task;
    const remote = task && controller.snapshot?.tasks.find(item => item.id === task.context.taskId);
    if (!task || !remote) return;
    const id = `diverged:${task.context.taskId}`;
    const store = this.#attention?.store;
    if (remote.head === task.remoteHead) {
      store?.remove(id);
      return;
    }
    // 云端头是本机自己的版本（上一次推送已被接受、回执还没确认）：不是分叉，交给需要处理里结果不确定的那一条
    if (task.commits.some(commit => commit.id === remote.head)) return;
    const followed = await controller.fetchRemote().then(
      () => true,
      (error: unknown) => {
        if (error instanceof CollaborationError && error.code === 'dirty') return false;
        throw error;
      }
    );
    if (followed) {
      store?.remove(id);
      return;
    }
    await this.#registerDiverged(controller, remote.head);
  }

  /**
   * 检查更新（ADMIN-US-227 AC#12）：只重读工作台的元数据与 ↓N，不导入任何版本、不推送；计一轮，结果提示写明待拉取的版本数。
   * 停用原因与拉取相同。
   */
  readonly #check = async (): Promise<void> => {
    if (!this.#controller || this.#state.pullDisabledReason) return;
    await this.#run('check', async controller => {
      await controller.refresh(true);
      const pending = await controller.pendingPull();
      this.#pullable = pending;
      this.#checkedAt = (this.#deps.now ?? Date.now)();
      const message =
        pending ? tx('有 {v0} 个待拉取的版本', { v0: pending })
        : pending === 0 ? tx('已是最新')
        : tx('还读不到待拉取的版本数');
      return { message, branchHead: null, count: pending };
    });
  };

  /**
   * 关闭一条首次使用的说明（ADMIN-US-240）：此账号在此设备记下；首次保存的说明收起，结果提示里的那一句去掉，结果提示本身不变。
   */
  readonly #dismissHint = (id: HintId): void => {
    const userId = this.#controller?.user?.id;
    if (userId) dismissHint(this.#deps.storage, userId, id);
    if (this.#hint?.id === id) this.#hint = null;
    if (this.#lastResult?.hint?.id === id) this.#lastResult = { ...this.#lastResult, hint: undefined };
    this.#publish();
  };

  /**
   * 命令状态机：被停用原因拦下不计一轮；进行中拒绝再次进入；执行体返回 `restart` 不计一轮；其余轮次在结束时加一，并在同一时刻往
   * 最近活动追加一条（ADMIN-US-231）。
   * @param attempted - 失败时记进最近活动的数量（推送要推的记录条数、拉取时的 ↓N）
   */
  async #run(
    command: SyncCommand,
    work: (controller: CollaborationController) => Promise<RoundOutcome>,
    attempted: number | null = null
  ): Promise<void> {
    const controller = this.#controller;
    const reason = command === 'push' ? this.#state.pushDisabledReason : this.#state.pullDisabledReason;
    if (!controller || reason) return;
    const generation = this.#generation;
    const branch = this.#state.branch;
    this.#running = command;
    // 上一轮（可能是别的分支的）停在一半的进度不算这一轮的：上传之前就被拒时，结果里不说已推送了几批
    if (command === 'push') controller.uploadProgress = null;
    // 「上次没完成的上传」只在本页第一轮之前提示：本页自己的一轮开始了，它被拒时留下的上传由这一轮的结果说明，不再另计一轮
    this.#announced = true;
    this.#landing = null;
    this.#branchUpdate = null;
    this.#publish();
    let result: Omit<SyncRoundResult, 'round'> | null;
    let count = attempted;
    try {
      const outcome = await work(controller);
      if (outcome === 'restart') result = null;
      else {
        const { count: done = attempted, ...rest } = outcome;
        count = done;
        const hint = this.#roundHint(controller, command, rest, branch);
        result = { command, kind: 'success', ...rest, ...(hint && { hint }) };
        // 推送成功：这条分支上超过配额的条目随之移除（ADMIN-US-248 AC#5）
        if (command === 'push' && branch) this.#attention?.store.remove(quotaItemId(branch.id));
      }
    } catch (error) {
      if (generation === this.#generation) await controller.failure(error);
      const refusal = command === 'push' ? quotaRefusal(error) : null;
      result =
        refusal ?
          this.#quotaRefused(controller, branch, refusal)
        : {
            command,
            kind: 'failure',
            message: failureMessage(
              command,
              readableError(error, controller.schema()),
              reloadNeeded(error),
              command === 'push' ? controller.uploadProgress : null
            ),
            branchHead: null
          };
    } finally {
      await this.#endRound(command, generation);
    }
    if (generation !== this.#generation) return;
    if (result) {
      this.#lastResult = { ...result, round: ++this.#round };
      this.#activity?.log.append({
        at: (this.#deps.now ?? Date.now)(),
        command,
        kind: result.kind,
        count,
        branch: branch && branch.state !== 'trunk' ? branch.name : '',
        message: result.message
      });
    }
    this.#publish();
    this.#queueRecount();
  }

  /**
   * 一轮结束：推送先读一次最终的 ↑N（进行中不采用读数，见 `#recount`）再清「进行中」，随后的同一次发布里「结束」与最终的 ↑N 一起出现，
   * 界面不会先退回推送前的样子（↑N 还是旧值、推送可点）再跳到最终的样子；读数出错也照样清掉「进行中」。换账号或销毁之后什么都不动。
   */
  async #endRound(command: SyncCommand, generation: number): Promise<void> {
    if (generation !== this.#generation) return;
    try {
      if (command === 'push') await this.#recount(true);
    } finally {
      if (generation === this.#generation) this.#running = null;
    }
  }

  /**
   * 做一件握着打开着的副本的事：从开始（含弹窗开着的时间）到结束不重开副本，结束后补上错过的那次。中途重开会关掉它手里的连接，已经送达
   * 的推送会被报成没确认，后面的送审也不再发出。可以嵌套。
   */
  async #holding<T>(work: () => Promise<T>): Promise<T> {
    const generation = this.#generation;
    this.#held += 1;
    try {
      return await work();
    } finally {
      this.#release(generation);
    }
  }

  /** {@link SyncWorkbench.#holding} 的结束；期间换过账号时计数已经归零，不再减。 */
  #release(generation: number): void {
    if (generation !== this.#generation) return;
    this.#held -= 1;
    if (this.#controller) this.#followSchema(this.#controller);
  }

  /**
   * 工作台副本的只读与数据模式比对不符时重开一次（ADMIN-US-246 AC#6）：应用较新时副本应是只读的，其余可写。部署方登记完成、团队页带来
   * 新编号之后不刷新即以可写方式重开，写入口随之恢复；离线进入之后才读到更高的工作台编号时反过来重开为只读。重开进行中不重复发起。
   * 副本换了更新的应用时同样重开为只读（ADMIN-US-292 AC#8）；表单里还有未保存的输入时先等它保存或取消，重开会丢掉它——旧应用的新增与
   * 按字段修改不碰新字段，存下来没有问题。推送、送审等正在进行（含开着的弹窗）时也先等它结束，见 {@link SyncWorkbench.#holding}。
   */
  #followSchema(controller: CollaborationController): void {
    const database = controller.teamDatabase();
    if (!database || !controller.workspace || this.#reopening || this.#held) return;
    if ((database.rx.readOnly === true) === controller.copyReadOnly()) return;
    if (controller.copySuperseded() && controller.unsavedInput) return;
    this.#reopening = true;
    void controller
      .reopenSpace()
      .catch(error => controller.failure(error))
      .finally(() => {
        this.#reopening = false;
      });
  }

  /** 接上控制器：变化重绘、联网监听、回到前台与本机写入时重算、退出拦截。 */
  #attach(controller: CollaborationController): () => void {
    const { events, visibility, session } = this.#deps;
    // 控制器由在线变为离线是新的一次离线到在线转换的开始（ADMIN-US-252 AC#9）：只在这个边沿清掉「已出过」，云端不通、重连失败时不清
    let seenOnline = controller.online;
    const changed = () => {
      if (seenOnline && !controller.online) this.#reconnectRaised = false;
      seenOnline = controller.online;
      this.#followAttention(controller);
      this.#followQuota(controller);
      this.#followLocalCopy(controller);
      this.#followActivity(controller);
      this.#followGotoPush(controller);
      this.#followPersistence(controller);
      this.#followOpened(controller);
      this.#followSchema(controller);
      this.#announceUnfinished(controller);
      this.#publish();
      this.#queueRecount();
      void this.#recountPullable(controller);
    };
    // 断网立即标为离线；浏览器报告在线只触发一次重连，云端确认之后控制器才标为在线（ADMIN-US-252 AC#9）
    const connectivity = () => {
      clearTimeout(this.#retryTimer);
      this.#retryDelay = retryFirstMs;
      const wasOffline = !controller.online || !navigator.onLine;
      // 控制器离线时浏览器报告断网或联网：同样是新的一次转换（云端一直不通、控制器没在线过时，上面的边沿不会出现）
      if (wasOffline) this.#reconnectRaised = false;
      if (!navigator.onLine) controller.online = false;
      controller.changed();
      // 账号菜单里的「退出工作台」随之重绘：离线时停用，恢复联网后不刷新即可用（ADMIN-US-272 AC#8）
      notifyWorkbenchLeaver();
      void this.#reconnect(controller, wasOffline);
    };
    // 其他标签页关闭了这个工作台的联网提示（ADMIN-US-252）：一并收起，并同本页关闭一样算作这次转换已经出过（AC#9）
    const storage = (event: Event) => {
      const key = (event as StorageEvent).key;
      // 另一个标签页里更新的应用打开了同一份副本（ADMIN-US-292 AC#8）
      if (key === null || isCopySchemaKey(key)) this.#followSchema(controller);
      if (key !== null && !key.startsWith(reconnectPrefix) && !isCopySchemaKey(key)) return;
      if (key !== null && key === reconnectStorageKey(controller) && this.#deps.storage.getItem(key) === 'dismissed') {
        this.#reconnectKey = null;
        this.#reconnectRaised = true;
      }
      this.#publish();
    };
    const foreground = () => {
      if (visibility?.visibilityState !== 'hidden') this.#queueRecount();
    };
    let unwatch: (() => void) | undefined;
    let watched: TeamDatabase | undefined;
    const watchWrites = () => {
      const database = controller.teamDatabase();
      if (database === watched) return;
      unwatch?.();
      watched = database;
      unwatch = database?.onWrite(write => {
        if (write?.own !== false) this.#ownWrite = true;
        this.#queueRecount();
      });
    };
    const onChange = () => {
      watchWrites();
      changed();
    };
    controller.addEventListener('change', onChange);
    events.addEventListener('online', connectivity);
    events.addEventListener('offline', connectivity);
    events.addEventListener('storage', storage);
    visibility?.addEventListener('visibilitychange', foreground);
    const unguard = session.guardLogout(() => controller.ensureSaved());
    // 按账号应答标签页询问（ADMIN-US-234）：换账号时换一个通道
    let answering: { readonly userId: string; readonly stop: () => void } | undefined;
    const followAccount = () => {
      const userId = controller.user?.id;
      if (answering?.userId === userId) return;
      answering?.stop();
      answering = undefined;
      const channel = userId ? this.#deps.accountChannel?.(userId) : undefined;
      if (!userId || !channel) return;
      answering = { userId, stop: answerTabs(channel, pageId, this.#tabResponder(controller)) };
    };
    followAccount();
    controller.addEventListener('change', followAccount);
    // 退出确认与「此设备上的数据」里的导出（ADMIN-US-234）：轻量入口只调用这里登记的函数
    const unregisterExport = registerUnpushedExporter(() => this.#exportAll(controller));
    // 账号菜单的「退出工作台」（ADMIN-US-272）：轻量入口只调用这里登记的流程
    const unregisterLeaver = registerWorkbenchLeaver(context =>
      startLeave({ controller, storage: this.#deps.storage, channel: this.#deps.accountChannel }, context)
    );
    return () => {
      unregisterLeaver();
      unregisterExport();
      controller.removeEventListener('change', followAccount);
      answering?.stop();
      controller.removeEventListener('change', onChange);
      events.removeEventListener('online', connectivity);
      events.removeEventListener('offline', connectivity);
      events.removeEventListener('storage', storage);
      visibility?.removeEventListener('visibilitychange', foreground);
      clearTimeout(this.#retryTimer);
      unwatch?.();
      unguard();
    };
  }

  /**
   * 重连（ADMIN-US-252）：交给控制器刷新会话、团队页与授权快照。云端确认在线之后重算 ↑N，从离线回来的那次按需出联网提示；浏览器
   * 仍报告在线、云端却没确认（局域网通而外网不通、门户页劫持）时保持离线，隔一段时间再试，间隔逐次翻倍、至多 {@link retryLimitMs}。
   *
   * 重连还没收尾时界面上已经是上一条没关闭的提示（云端一确认在线它就回来，数字现读）。这时关闭它（本页，或同一工作台的另一个标签页）、
   * 之后这次重连收尾，不该再把它开回来：开始时记下提示的状态，收尾时若期间变成了「已关闭」就不再出。
   *
   * @param wasOffline - 这次重连之前控制器是离线的（只有这种才出联网提示）
   */
  async #reconnect(controller: CollaborationController, wasOffline: boolean): Promise<void> {
    const generation = this.#generation;
    const key = reconnectStorageKey(controller);
    const before = key ? this.#deps.storage.getItem(key) : null;
    await controller.reconnect().catch(error => controller.failure(error));
    if (generation !== this.#generation) return;
    if (!controller.online) {
      this.#scheduleReconnect(controller, wasOffline);
      return;
    }
    this.#retryDelay = retryFirstMs;
    if (!wasOffline) return;
    await this.#recount();
    const closedMeanwhile = !!key && before !== 'dismissed' && this.#deps.storage.getItem(key) === 'dismissed';
    if (generation === this.#generation && !closedMeanwhile) this.#raiseReconnect(controller);
  }

  /** 浏览器报告在线、已登录而云端没确认时，过一段时间再重连一次。 */
  #scheduleReconnect(controller: CollaborationController, wasOffline: boolean): void {
    clearTimeout(this.#retryTimer);
    if (!navigator.onLine || !controller.user) return;
    const delay = this.#retryDelay;
    this.#retryDelay = Math.min(delay * 2, retryLimitMs);
    this.#retryTimer = setTimeout(() => void this.#reconnect(controller, wasOffline), delay);
  }

  /**
   * 出联网提示（ADMIN-US-252）：当前分支有未推送的修改、推送按功能权限表可用（失去编辑权时不出，AC#6）。这个工作台的提示还开着
   * （没关闭过）时不另出一条，沿用它；这一次离线到在线的转换里已经出过或关闭过时不再出（`#reconnectRaised`：迟到完成的重连不能
   * 把它重新打开）。
   */
  #raiseReconnect(controller: CollaborationController): void {
    const key = reconnectStorageKey(controller);
    if (this.#reconnectRaised || !key || !this.#pushable || this.#access.feature('push').state !== 'available') return;
    this.#reconnectRaised = true;
    this.#deps.storage.setItem(key, 'open');
    this.#reconnectKey = key;
    this.#publish();
  }

  /**
   * 换账号或退出：关闭控制器与团队库并锁定原账号的本机任务、清空快照；迟到的结果按代次丢弃。
   * 需要处理条目只清内存，不删本机记录。
   */
  readonly #identityChanged = (): void => {
    const userId = this.#deps.session.user?.id ?? null;
    if (userId === this.#userId) return;
    this.#userId = userId;
    this.#reset(true);
    this.#publish();
  };

  #reset(lockTasks = false): void {
    this.#generation++;
    // 上一个账号还没结束的操作不挡下一个账号的副本转为只读（ADMIN-US-292 AC#8）
    this.#held = 0;
    this.#announced = false;
    this.#detach?.();
    this.#detach = undefined;
    this.#controller?.dispose({ lockTasks });
    this.#controller = undefined;
    this.#attention?.unsubscribe();
    this.#attention = undefined;
    this.#activity?.unsubscribe();
    this.#activity = undefined;
    this.#round = 0;
    this.#running = null;
    this.#lastResult = null;
    this.#hint = null;
    // 更新分支的结果（ADMIN-US-256）写着分支名与记录显示名：同上一轮的结果一起清掉，不留给下一个账号
    this.#branchUpdate = null;
    this.#ownWrite = false;
    this.#pushable = 0;
    this.#pushableByEntity = noCounts;
    this.#pullable = null;
    this.#pullableKey = '';
    clearTimeout(this.#pullableTimer);
    this.#pullableSpace = '';
    this.#checkedAt = null;
    this.#reconnectKey = null;
    this.#reconnectRaised = false;
    clearTimeout(this.#retryTimer);
    this.#retryDelay = retryFirstMs;
  }

  /** 当前空间的需要处理条目：换空间时换一份存储并订阅其他标签页的改动。 */
  #followAttention(controller: CollaborationController): void {
    const workspace = controller.workspace;
    const userId = controller.user?.id;
    const key = workspace && userId ? JSON.stringify([userId, workspace.teamId, workspace.appId]) : '';
    if (this.#attention?.key === key) return;
    this.#attention?.unsubscribe();
    this.#attention = undefined;
    if (!workspace || !userId) return;
    const store = new AttentionStore(
      this.#deps.storage,
      { userId, teamId: workspace.teamId, appId: workspace.appId },
      this.#deps.events
    );
    // 其他标签页写下或清掉的待确认请求（ADMIN-US-232）同样经 `storage` 事件跟随
    const pending = pendingPrefix({ userId, teamId: workspace.teamId, appId: workspace.appId });
    const events = this.#deps.events;
    const follow = (event: Event) => {
      const changed = (event as StorageEvent).key;
      if (changed === null || changed.startsWith(pending)) this.#publish();
    };
    events.addEventListener('storage', follow);
    const unsubscribe = store.subscribe(() => this.#publish());
    this.#attention = {
      store,
      key,
      unsubscribe: () => {
        unsubscribe();
        events.removeEventListener('storage', follow);
      }
    };
  }

  /**
   * 推送因超过配额或本人份额被拒（ADMIN-US-248 AC#5、AC#7）：结果提示写明哪一项超限、用量与配额，附上按角色给出的联系对象；同一条分支在
   * 「需要处理」里登记一条超过配额的条目（落盘，其他标签页经 `storage` 事件跟随；再被拒只更新内容，产生时间不变）。条目不拦任何命令。
   */
  #quotaRefused(
    controller: CollaborationController,
    branch: SyncBranch | null,
    refusal: QuotaRefusal
  ): Omit<SyncRoundResult, 'round'> {
    // 联系对象按角色给出：能看「用量与配额」页（功能权限表的 usage 一行，需要 manage）的人自己也改不了配额，联系部署方；其余列管理员
    const contact = quotaContactOf(
      this.access.feature('usage').state === 'available',
      controller.snapshot?.members ?? []
    );
    const store = this.#attention?.store;
    if (store && branch) {
      const id = quotaItemId(branch.id);
      store.register({
        id,
        kind: 'quota-exceeded',
        branchId: branch.id,
        branchName: branch.name,
        createdAt: store.list().find(item => item.id === id)?.createdAt ?? (this.#deps.now ?? Date.now)(),
        ...quotaReason(refusal),
        actions: [attentionActions.export],
        details: [
          { label: '错误码', value: 'limit' },
          { label: '超限项', value: refusal.item }
        ],
        blocks: false,
        relatesTo: null,
        scope: refusal.scope,
        contact
      });
    }
    return {
      command: 'push',
      kind: 'failure',
      message: quotaMessage(refusal),
      branchHead: null,
      quota: { scope: refusal.scope, contact }
    };
  }

  /**
   * 工作区投影显示超过工作台配额的那一项已低于配额（部署者提高了配额，ADMIN-US-248 AC#5）：移除那一条超过配额的条目，不必等下一次推送。
   * 超过本人份额的条目只在推送成功时移除（份额的用量不在投影里）。
   */
  #followQuota(controller: CollaborationController): void {
    const store = this.#attention?.store;
    const usage = usageOf(controller);
    if (!store || !usage.length) return;
    const below = new Set<string>(usage.filter(item => item.used < item.quota).map(item => item.item));
    for (const item of store.list())
      if (item.kind === 'quota-exceeded' && item.scope === 'workbench' && below.has(quotaItemOf(item)))
        store.remove(item.id);
  }

  /**
   * 控制器登记的「本机副本需要修复」（ADMIN-US-236）写进需要处理存储：`found` 与已有的同一条经 `mergeLocalCopyItem()` 合并后登记
   * （产生时间不变；挂在当前分支上、拦命令的那条不被之后不拦的登记冲掉），`resolved` 移除那一条。每次变化取走一次，取走即清空，同一份
   * 登记只写一次；还没有当前工作台的存储时不取，留给下一次（换了工作台时控制器那边已作废）。条目按 用户 × 工作台 落盘，刷新后仍在，
   * 其他标签页经 `storage` 事件跟随。
   */
  #followLocalCopy(controller: CollaborationController): void {
    const store = this.#attention?.store;
    if (!store) return;
    for (const report of controller.takeLocalCopyReports()) {
      if (report.type === 'resolved') {
        store.remove(report.id);
        continue;
      }
      const existing = store.list().find(item => item.id === report.item.id);
      store.register(mergeLocalCopyItem(existing, report.item));
    }
  }

  /** 当前工作台的最近活动（ADMIN-US-231）：作用域同需要处理条目，换工作台时换一份并订阅其他标签页的追加。 */
  #followActivity(controller: CollaborationController): void {
    const workspace = controller.workspace;
    const userId = controller.user?.id;
    const key = workspace && userId ? JSON.stringify([userId, workspace.teamId, workspace.appId]) : '';
    if (this.#activity?.key === key) return;
    this.#activity?.unsubscribe();
    this.#activity = undefined;
    if (!workspace || !userId) return;
    const log = new ActivityLog(
      this.#deps.storage,
      { userId, teamId: workspace.teamId, appId: workspace.appId },
      this.#deps.events
    );
    this.#activity = { log, key, unsubscribe: log.subscribe(() => this.#publish()) };
  }

  /** 同一帧内的多次触发合并为一次重算。 */
  #queueRecount(): void {
    if (this.#recountQueued) return;
    this.#recountQueued = true;
    const schedule = this.#deps.schedule ?? ((callback: () => void) => queueMicrotask(callback));
    schedule(() => {
      this.#recountQueued = false;
      void this.#recount();
    });
  }

  /**
   * 重算 ↓N（ADMIN-US-230）：空间、云端主干头、本机主干头、当前分支或它在云端与本机记下的头变了才读一次（↓N 含当前分支在云端
   * 领先的版本）；当前分支已在另一台设备更新时它的接替现场（{@link successionInputs}）变了也读一次。读不出来时保留上一次的值、过一个
   * 间隔再读（{@link SyncWorkbench.#retryPullable}），离线时保留并由同步组标明上次检查。
   */
  async #recountPullable(controller: CollaborationController): Promise<void> {
    const workspace = controller.workspace;
    const snapshot = controller.snapshot;
    const task = controller.task;
    const branchHead = task && snapshot?.tasks.find(item => item.id === task.context.taskId)?.head;
    const key = JSON.stringify([
      workspace?.teamId,
      workspace?.appId,
      snapshot?.head,
      controller.localMainHead(),
      controller.online,
      task?.context.taskId,
      task?.remoteHead,
      branchHead,
      task && snapshot ? successionInputs(snapshot, task) : null
    ]);
    if (key === this.#pullableKey) return;
    this.#pullableKey = key;
    clearTimeout(this.#pullableTimer);
    const round = ++this.#pullableRound;
    const space = JSON.stringify([workspace?.teamId, workspace?.appId]);
    if (space !== this.#pullableSpace) {
      this.#pullableSpace = space;
      this.#pullable = null;
      this.#cloudBehind = null;
      this.#checkedAt = null;
      this.#publish();
    }
    // 离线时不去服务端：徽标保留上次的数值，并标明上次检查时间（ADMIN-US-230 AC#6）
    if (!controller.online) return;
    const generation = this.#generation;
    // 读不出来（服务端出错）时保留上次的数值与时间
    const checked = await controller.pendingPull().then(
      value => ({ value }),
      () => null
    );
    // 已登记分支的落后数按云端算（不先拉取就推送之后芯片照样写明落后几个，ADMIN-US-252 AC#4）；读不出来时保留上一次的值
    const behind = await controller.cloudBehind().then(
      value => ({ value }),
      () => null
    );
    if (generation !== this.#generation || round !== this.#pullableRound) return;
    if (!checked || !behind) this.#retryPullable(controller);
    if (behind) this.#cloudBehind = behind.value;
    if (checked) this.#pullable = checked.value;
    if (checked && checked.value !== null) this.#checkedAt = (this.#deps.now ?? Date.now)();
    if (checked || behind) this.#publish();
  }

  /**
   * ↓N 或落后数没读成（例如网关回了一次 502）：隔一个周期再读一次，间隔与控制器周期核对修订号相同。要自己定时：那次核对只在修订号
   * 前进时才重绘，云端没有新变化就不会再走到 `#recountPullable`。依据留到再读时才作废，其间的重绘不加读，服务端一直出错时也至多每个
   * 间隔一次。
   */
  #retryPullable(controller: CollaborationController): void {
    this.#pullableTimer = setTimeout(
      () => {
        this.#pullableKey = '';
        void this.#recountPullable(controller);
      },
      testLimit('workspace-revision-poll-ms', 10_000)
    );
  }

  /**
   * 重算 ↑N；读不出来（例如版本图损坏）时保留上一次的值。另一个标签页在独占段里时不读库（ADMIN-US-250）：两条连接同时读写
   * 会让发起页的写入撞上「database is locked」；它结束、本页跟随之后会再算一次。库停在主干镜像上时同样不读（ADMIN-US-236）。
   *
   * 推送进行中不读也不采用读数（2026-12-11 用户反馈：推送时界面闪烁）：存成版本、上传与确认之间读到的是中间读数——先归零、再回升、确认后又归零，
   * 发布出去，顶栏的 ↑N、侧栏与状态栏的徽标、「我的修改」页的清单随之一闪一闪。修改在云端确认之前仍算未推送，所以这一轮里 ↑N 保持推送前的值，
   * 结束时由 `#endRound` 读一次最终的数。
   *
   * 读数只属于开始读时打开着的那条分支、那时的位置。读完时换了分支，或这条分支已改指（另存之后跟上云端、放弃修改，也可能是另一个标签页
   * 做的），或读到的是库里另一条分支（另一个标签页切走了，本页有未保存的输入没跟过去）时不采用（{@link CollaborationController.stillAt}）：
   * 记成了别的分支的数，退出确认就不列这条分支，它在云端被删之后还会连同修改一起清掉；按旧的云端头去数，会把云端别人的版本算成没推送的，记进本机记录之后，另存的
   * 结果就写成「修改没有带走」，切走之后原分支的 ↑N 也一直是错的。换完位置控制器会再通知，那时照新的位置再算。读不出来时同样不采用，
   * ↑N 与本机记录留着上一次的。
   *
   * @param settled - 推送一轮刚结束时的最终读数：照常采用，但不在这里发布，由 `#run` 清掉「进行中」之后与它一起发布一次
   */
  async #recount(settled = false): Promise<void> {
    const generation = this.#generation;
    const controller = this.#controller;
    const elsewhere = (): boolean => controller?.gate?.reason === 'busy' && controller.gate.remote;
    if (elsewhere()) return;
    // 拉取进行中（落地不切换，US-332；但停在「主干」位置时会换到新建的分支、本页记住的位置随后才改）或误写被拦在镜像上、起了 mirror-dirty
    // 遮罩（库停在主干镜像上）：读到的不是这条分支的 ↑N，沿用上一次的值（ADMIN-US-236 AC#1）；拉取结束、搬走或遮罩撤掉之后会再算一次
    if (this.#running === 'pull' || controller?.gate?.reason === 'mirror-dirty') return;
    if (this.#running === 'push' && !settled) return;
    const task = controller?.task ?? null;
    const sequence = ++this.#recountStarted;
    // 开始读的时候推送正在进行：读到的可能是存成版本、上传与确认之间的中间读数，不据它申请持久存储（ADMIN-US-234 AC#10）
    const startedInPush = this.#running === 'push';
    const counted = controller ? await countPushable(controller).catch(() => null) : nothingPushable;
    if (!counted || generation !== this.#generation || sequence < this.#recountApplied) return;
    // 读的期间推送开始了：读到的可能是存成版本之前或之后的中间读数，丢掉，这一轮结束时会读最终的
    if (this.#running === 'push' && !settled) return;
    // 读的期间另一个标签页开始换分支了：两页共用一个库，读到的可能是别的分支
    if (elsewhere() || (controller && !controller.stillAt(task, counted.readFrom))) return;
    this.#recountApplied = sequence;
    const wrote = this.#ownWrite;
    this.#ownWrite = false;
    const pushable = counted.total;
    // 每条分支的未推送记录数记进本机记录：退出确认与「此设备上的数据」只读它，不打开团队库（ADMIN-US-234）；连同其中不在待确认上传里的
    // 条数，推送待确认时离开这条分支、回执之后查到已被接受也算得对（ADMIN-US-272 AC#4）。显示的数没变也要记：换到的分支条数可能恰好相同，
    // 推送途中又改了同一条记录时 ↑N 也不变
    controller?.recordUnpushed(pushable, counted.rest);
    if (pushable === this.#pushable && sameCounts(counted.byEntity, this.#pushableByEntity)) return;
    const previous = this.#pushable;
    this.#pushable = pushable;
    this.#pushableByEntity = counted.byEntity;
    // 修改都推送或放弃了：联网提示随之结束，之后再保存不再出（ADMIN-US-252）
    if (!pushable) this.#reconnectKey = null;
    // ↑N 从 0 变为正数：此设备上开始有只在这里的修改，申请持久存储（ADMIN-US-234 AC#10）。推送进行中开始或读完的读数都不算：存成版本、
    // 上传与确认之间 ↑N 会一时归零又回升，那不是新的修改
    if (!previous && pushable && controller && !startedInPush && this.#running !== 'push')
      this.#askPersistence(controller);
    // 本页的写入让 ↑N 从 0 变为正数：首次保存的说明（ADMIN-US-240），关闭过就不再出现
    if (!previous && pushable && wrote && controller)
      this.#hint = this.#unseen(controller, firstSaveHint()) ?? this.#hint;
    if (settled) return;
    this.#publish();
    // 实体页的撤销与重做不经写入事件：修改撤到 0 时由这里发现，系统起名的分支回到「主干」（ADMIN-US-249 AC#7）
    if (!pushable) await controller?.settleName().catch(error => controller.failure(error));
  }

  #publish(): void {
    this.#state = this.#compose();
    this.#access = this.#composeAccess();
    this.#armExpiry();
    this.#writeLocation();
    for (const listener of [...this.#listeners]) listener();
  }

  /** 外壳的位置信号跟随当前空间与我的角色；首次载入的「载入中」由 ADMIN-US-237 写入。 */
  #writeLocation(): void {
    const space = this.#access.space;
    const signal = this.#deps.location ?? shellLocation;
    signal.set(
      space ?
        {
          kind: 'space',
          ...space,
          role: this.#access.role,
          permissions: this.#access.permissions,
          // 首次载入期间与载入停下（暂停、失败）之后位置都带「载入中」：同步组宿主见到它不挂同步组，载入页旁边没有推送与拉取
          // （ADMIN-US-237；ADMIN-US-239 AC#2、AC#11）。重试成功或离开工作台时载入状态清掉，才去掉
          loading: !!this.#controller?.spaceLoading || !!this.#controller?.spaceLoad,
          databaseConnected: !!this.#controller?.teamDatabase()
        }
      : { kind: 'local' }
    );
  }

  #compose(): SyncWorkbenchState {
    const controller = this.#controller;
    const session = this.#deps.session;
    const now = (this.#deps.now ?? Date.now)();
    const online = controller ? controller.online : session.online;
    const sessionExpired = !online && session.expiresAt > 0 && session.expiresAt <= now;
    const database = controller?.teamDatabase();
    const access = this.#composeAccess();
    const here = controller?.task?.context.taskId ?? null;
    // 这条分支上一键合并到主干的结果还没确认（ADMIN-US-262 AC#12）：确认之前不显示已合并
    const merging = !!controller
      ?.pendingRequests()
      .some(item => item.type === 'merge_branch' && item.branchId === here);
    const branch = branchOf(controller, this.#pushable, merging, this.#cloudBehind);
    // 当前分支的分叉（ADMIN-US-232：按分支判定）；待确认请求随 D-29 只作提示、不停用命令（契约 C13）
    const attention = this.#attentionItems(controller, access, now);
    const diverged = attention.some(item => item.kind === 'diverged' && item.branchId === here);
    // 本机副本需要修复（ADMIN-US-236）：有条目即停拉取；挂在当前分支上、拦命令的那条（当前分支版本图损坏）连推送一起停
    const localCopy = localCopyState(attention, here);
    const reasonState: SyncReasonState = {
      online,
      sessionExpired,
      // 库打开之后还要确定位置（打开分支或主干位置）才算就绪：其间拉取没有位置可以落回，按进行中停用
      databaseOpen: !!database && !!controller?.task,
      grants: access.status,
      // 推送的权限判定查功能权限表的「推送」行（ADMIN-US-242），原因码与文案不变
      canEdit: access.feature('push').state === 'available',
      role: access.role ?? 'custom',
      schema: controller ? controller.schemaDirection() : 'ok',
      running: this.#running,
      diverged,
      // 分支已合并：推送停用并写明出路（ADMIN-US-249 AC#17）；已被接替同样停用（ADMIN-US-256 AC#4）；已归档与已删除（ADMIN-US-253）
      branchClosed: closedOf(controller, branch),
      successorMerged: !!branch?.successorMerged,
      // 当前分支已移交给他人（ADMIN-US-254 AC#9）：推送按 `branch-transferred` 停用
      ...transferredOf(controller, branch),
      pushable: this.#pushable,
      // 云端分支头不是起点：有已推送的版本（ADMIN-US-262 的「没有可送审的修改」）
      pushed: !!controller?.task && controller.task.remoteHead !== controller.task.base,
      localCopy
    };
    const pushDisabledReason = syncDisabledReason('push', reasonState);
    const workspace = controller?.workspace;
    return Object.freeze({
      space: workspace ? { teamId: workspace.teamId, appId: workspace.appId, name: workspace.name } : null,
      branch: withUpdate(controller, branch, access, reasonState),
      online,
      session: sessionExpired ? 'expired' : 'active',
      running: this.#running,
      uploadProgress: uploadProgressOf(controller, this.#running),
      round: this.#round,
      pushable: this.#pushable,
      pushableByEntity: this.#pushableByEntity,
      pullable: this.#pullable,
      checkedAt: this.#checkedAt,
      lastResult: this.#lastResult,
      landing: this.#landingOf(controller),
      hint: this.#hint,
      branchUpdate: this.#branchUpdate,
      attention: Object.freeze(attention),
      action: syncActionOf(
        this.#pullable,
        this.#pushable,
        diverged,
        localCopy.pull || reasonState.schema === 'app-older',
        pushHeldBy(pushDisabledReason, reasonState)
      ),
      pushDisabledReason,
      pullDisabledReason: syncDisabledReason('pull', reasonState),
      mainAction: mainActionState(controller, branch, access, reasonState, merging),
      quotaNearLimit: Object.freeze(usageOf(controller).filter(item => item.nearLimit)),
      push: this.#push,
      pull: this.#pull,
      check: this.#check,
      dismissHint: this.#dismissHint
    });
  }

  /**
   * 一轮成功之后结果提示里多出的说明（ADMIN-US-240）：推送成功给首次推送的说明，后半句按主干保护与合并权；拉取落地了主干版本、
   * 而且这一轮开始时停在主干位置（主干新版本出现在正在看的列表里）给首次拉取的说明。↓0 的拉取、停在分支上只记落后数的拉取
   * （常驻提示说明还有几个主干版本没有并入）与检查更新都没有，也不算看过。
   *
   * @param branch - 这一轮开始时的位置
   */
  #roundHint(
    controller: CollaborationController,
    command: SyncCommand,
    outcome: Pick<SyncRoundResult, 'pull'>,
    branch: SyncBranch | null
  ): SyncHint | null {
    if (command === 'push') return this.#unseen(controller, firstPushHint(pushNext(controller)));
    if (command === 'pull' && outcome.pull && branch?.state === 'trunk')
      return this.#unseen(controller, firstPullHint());
    return null;
  }

  /** 此账号在此设备没有关闭过这条说明时原样返回，否则为 null；每次现读，另一个标签页关闭过的也算。 */
  #unseen(controller: CollaborationController, hint: SyncHint): SyncHint | null {
    const userId = controller.user?.id;
    return userId && !dismissedHints(this.#deps.storage, userId).has(hint.id) ? hint : null;
  }

  /** 控制器上有新的一次落地时换成它的结果提示；同一次落地只读一次，下一轮开始后不再显示。 */
  #landingOf(controller: CollaborationController | undefined): SyncLanding | null {
    const source = controller?.landing ?? null;
    if (source === this.#landingSource) return this.#landing;
    this.#landingSource = source;
    this.#landing = source && controller ? syncLanding(source, controller) : null;
    return this.#landing;
  }

  /**
   * 退出确认里点了「先去推送」（ADMIN-US-234 AC#1）：进入工作台、首次载入与定位置都结束之后切到记下的那条分支（「我的修改」页只列当前
   * 分支）；读一次即清，已在那条分支上时不切。位置还没定（`task` 为空）时不读：进入时的定位置与这次切换都要进独占段，同时发起会在本页
   * 互相拒绝（「另一个标签页正在切换分支」），工作台停在进入中（ADMIN-US-234 AC#8 的「去推送」）。
   */
  #followGotoPush(controller: CollaborationController): void {
    const userId = controller.user?.id;
    const intents = this.#deps.intents;
    if (!intents || !userId || !controller.workspace || !controller.snapshot || controller.spaceLoading) return;
    if (!controller.task) return;
    const taskId = takeGotoPush(intents, userId);
    if (!taskId || controller.task?.context.taskId === taskId) return;
    void controller.openTask(taskId).catch(error => controller.failure(error));
  }

  /**
   * 导出工作台全部有未推送修改的分支（ADMIN-US-234 AC#1、AC#4）：一个文件，「分支」列区分各条分支。平台的 `diff()` 与
   * `exportCommits()` 只读激活分支，逐条切过去读（切换在 ADMIN-US-250 的独占段内），读完切回原位置；切换按 C07 清空撤销栈，这是唯一
   * 的副作用，修改、版本与计数不变。分支取本机记录里记着未推送修改的那些，加上当前分支（↑N 现算）。读完之前不自动清理已在别处删除的分支：
   * 原位置可能就是其中一条（{@link BranchManagement.uninterrupted}）。
   *
   * 当前分支先读：它的本机副本损坏时整次失败，切走就回不来了。别的分支损坏、切不过去或读不出来时跳过它，写明是哪几条没有导出，并照平常登记
   * 「本机副本需要修复」（ADMIN-US-236）。
   *
   * @returns 导出的分支条数；没有可导出的修改时为 0、不下载
   */
  async #exportAll(controller: CollaborationController): Promise<number> {
    const user = controller.user;
    demand(user && controller.workspace, 'locked', '先进入工作台');
    const origin = controller.task?.context.taskId ?? null;
    const noted = new Map(unpushedBranches(this.#deps.storage, user.id).map(branch => [branch.taskId, branch.name]));
    const taskIds = new Set([...(origin && (this.#pushable || noted.has(origin)) ? [origin] : []), ...noted.keys()]);
    const branches: ExportBranch[] = [];
    const damaged: string[] = [];
    /** 本机副本损坏、切不过去或读不出来的那条跳过；当前分支自己的、和别的原因的照常失败。 */
    const skip = async (taskId: string, error: unknown): Promise<void> => {
      const fault = localCopyOf(error);
      if (fault?.subkind !== 'reload') throw error;
      if (taskId === origin) throw localCopyError(fault);
      await controller.failure(error);
      damaged.push(noted.get(taskId) || tx('主干'));
    };
    const read = async (taskId: string): Promise<void> => {
      if (controller.task?.context.taskId !== taskId) await controller.switchBranch(taskId);
      const rows = (await readPendingChanges(controller))?.rows ?? [];
      if (rows.length) branches.push({ name: controller.task?.name ?? '', rows });
    };
    await this.branchManagement(controller).uninterrupted(async () => {
      try {
        for (const taskId of taskIds) await read(taskId).catch((error: unknown) => skip(taskId, error));
      } finally {
        if ((controller.task?.context.taskId ?? null) !== origin) await controller.switchBranch(origin);
      }
    });
    if (branches.length) (this.#deps.download ?? downloadUnpushed)(branches, controller.schema());
    if (damaged.length)
      controller.notify(
        tx('分支「{v0}」没有导出：它的本机副本已损坏，读不出来。先修复本机副本，再导出一次', {
          v0: damaged.join(tx('、'))
        }),
        'warning'
      );
    return branches.length;
  }

  /**
   * 本页对账号通道的应答（ADMIN-US-234）：开着工作台指团队库已打开；离开时交给控制器关库、停在说明页（移除工作台副本之前）。
   */
  #tabResponder(controller: CollaborationController) {
    return {
      state: () => ({
        // 开着库（含首次载入期间）就算开着工作台：退出或移除副本时要让它关库，否则删库等不到「库开着」锁
        workbench: controller.databaseOpen(),
        unsaved: controller.unsavedInput,
        path: this.#deps.path?.() ?? ''
      }),
      leave: () => controller.leaveRemoved(),
      // 另一个标签页重新载入本机副本（ADMIN-US-236 AC#8）：关库、遮住，不离开工作台；完成的通知同 `kept`
      hold: () => controller.holdForRepair(),
      kept: () => controller.keepCopy()
    };
  }

  /** 进入工作台、载入完成时记下此设备上次打开它的时间（ADMIN-US-234 AC#5，「此设备上的数据」读它）；同一次进入只记一次。 */
  #followOpened(controller: CollaborationController): void {
    const { user, workspace } = controller;
    if (!user || !workspace || !controller.snapshot || controller.spaceLoading) {
      if (!workspace) this.#openedKey = '';
      return;
    }
    const scope = { userId: user.id, teamId: workspace.teamId, appId: workspace.appId };
    const key = JSON.stringify([scope.userId, scope.teamId, scope.appId]);
    if (key === this.#openedKey) return;
    this.#openedKey = key;
    new TaskLedger(this.#deps.storage).markOpened(scope, (this.#deps.now ?? Date.now)());
  }

  /** 首次进入工作台、载入完成时申请一次持久存储（ADMIN-US-234 AC#10）。 */
  #followPersistence(controller: CollaborationController): void {
    if (this.#persistenceAsked || !controller.workspace || !controller.snapshot || controller.spaceLoading) return;
    this.#persistenceAsked = true;
    this.#askPersistence(controller);
  }

  /** 申请持久存储并记下结果，记下之后重绘（风险说明随之出现或消失）；申请不挡进入与保存。 */
  #askPersistence(controller: CollaborationController): void {
    const userId = controller.user?.id;
    if (!userId || this.#persisting) return;
    this.#persisting = true;
    void requestPersistence(this.#deps.persistence, this.#deps.storage, userId)
      .then(
        () => this.#publish(),
        error => controller.failure(error)
      )
      .finally(() => {
        this.#persisting = false;
      });
  }

  /**
   * 重新登录（或刷新）回到原页面时（ADMIN-US-232 AC#6）：当前分支有上次没完成的上传、且不是结果不确定的那种（那种在需要处理里），
   * 出一条结果提示，写明上次推送没有完成、可以在「我的修改」页重试；每次登录或刷新之后只在第一轮之前提示一次，计一轮。
   */
  #announceUnfinished(controller: CollaborationController): void {
    if (this.#announced || this.#round !== 0) return;
    const upload = controller.task?.uploads[0];
    if (!upload) return;
    this.#announced = true;
    if (controller.pendingRequests().some(request => request.operationId === upload.operationId)) return;
    this.#lastResult = {
      round: ++this.#round,
      command: 'push',
      kind: 'failure',
      message: tx('上次推送没有完成：修改都在此设备，可以在「我的修改」页的「上次未完成上传的版本」里重试'),
      branchHead: null
    };
  }

  /**
   * 离线期间会话到期的那一刻重算快照（ADMIN-US-232）：状态标识换成「会话已过期」、推送与拉取按 `session-expired` 停用。在线、已过期
   * 或没有会话时不需要；等待上限按计时器能表示的最大值截断，提前醒来时再排一次。
   */
  #armExpiry(): void {
    clearTimeout(this.#expiryTimer);
    const expiresAt = this.#deps.session.expiresAt;
    const now = (this.#deps.now ?? Date.now)();
    if (this.#state.online || this.#state.session === 'expired' || expiresAt <= now) return;
    this.#expiryTimer = setTimeout(() => this.#publish(), Math.min(expiresAt - now + 1, 2_147_000_000));
  }

  /**
   * 需要处理的合集（ADMIN-US-232）：落盘条目、待确认请求现算的 `uncertain` 条目、授权快照与 ↑N 现算的 `permission` 条目
   * （ADMIN-US-233）与登记的派生来源，按产生时间排列。
   */
  #attentionItems(
    controller: CollaborationController | undefined,
    access: SpaceAccessState,
    now: number
  ): AttentionItem[] {
    const uncertain = controller?.pendingRequests().map(request => uncertainItem(request, now)) ?? [];
    const task = controller?.task;
    const role = access.role ?? 'custom';
    const permission = permissionItem({
      grants: access.status,
      canEdit: access.feature('push').state === 'available',
      role,
      pushable: this.#pushable,
      branch: task ? { id: task.context.taskId, name: task.name } : null,
      since: this.#permissionSince ?? now,
      notice: roleNotice(controller)
    });
    this.#permissionSince = permission?.createdAt ?? null;
    // 已合并分支上的未推送修改（ADMIN-US-235）：本机记录与团队页现算
    const merged = mergedItems(
      controller?.mergedBranches() ?? [],
      task ? { id: task.context.taskId, pushable: this.#pushable } : null
    );
    // 已被接替分支上的未推送内容（ADMIN-US-256 AC#4）：本机记录与团队页现算，重复拉取、多个标签页同一条分支只有一条
    const succeeded = succeededItems(
      controller?.succeededBranches() ?? [],
      task ? { id: task.context.taskId, pushable: this.#pushable } : null
    );
    // 分支已在另一台设备删除、此设备还有未推送修改（ADMIN-US-253 AC#16）：本机记录与团队页现算
    const deleted = controller ? deletedItems(this.branchManagement(controller).deletedBranches()) : [];
    // 分支已移交给他人、此设备还有未推送修改（ADMIN-US-254 AC#9）：同上，新所有者按团队页的成员显示
    const transferred =
      controller ?
        transferredItems(this.branchManagement(controller).transferredBranches(), id =>
          personName(controller.snapshot?.members ?? [], id, controller.user)
        )
      : [];
    // 合并与移交两类条目承接各自的通知（同一事件只进一个入口）
    this.#followNoticeReads(controller, !!permission, access.status, [...merged, ...transferred]);
    const derived = [...this.#sources].map(source => source.list());
    return mergeAttention(
      this.#attention?.store.list() ?? [],
      uncertain,
      permission ? [permission] : [],
      merged,
      succeeded,
      deleted,
      transferred,
      ...derived
    );
  }

  /**
   * 同一事件只进一个入口（ADMIN-US-233 AC#1、AC#3，C07）：权限变化条目在的期间，未读、变更后没有编辑权的角色变更通知登记给控制器，
   * 本设备的通知页不列出、不计未读；条目在授权已知时消失（恢复编辑权、放弃修改），这些通知标为已读——已读是账号级的，其他设备上随之
   * 显示已读。离线时消失或请求没有完成的，标识记进本机记录、继续扣除，联网后补发。
   */
  #followNoticeReads(
    controller: CollaborationController | undefined,
    covering: boolean,
    grants: SpaceAccessState['status'],
    items: readonly AttentionItem[]
  ): void {
    const { user, workspace } = controller ?? {};
    if (!controller || !user || !workspace) {
      this.#covered = [];
      this.#transferHeld = [];
      return;
    }
    const scope = { userId: user.id, teamId: workspace.teamId, appId: workspace.appId };
    const notices = controller.snapshot?.notifications ?? [];
    const read = new Set(notices.filter(notice => notice.read).map(notice => notice.id));
    const stored = pendingReads(this.#deps.storage, scope);
    // 「分支已移交」条目随另存或放弃消失：它承接过的通知不再由条目承接，记进待补发的已读
    const transferHeld = transferredNotices(items, notices, user.id);
    const transferReleased = this.#transferHeld.filter(id => !transferHeld.includes(id));
    this.#transferHeld = transferHeld;
    const released = [...(!covering && grants === 'known' ? this.#covered : []), ...transferReleased];
    const pending = [...new Set([...stored, ...released])].filter(id => !read.has(id));
    this.#covered = covering ? coveredNotices(notices) : [];
    if (pending.length !== stored.length || pending.some((id, index) => id !== stored[index]))
      writePendingReads(this.#deps.storage, scope, pending);
    // 已合并分支的条目在的期间，这次合并的通知同样不列出、不计未读（ADMIN-US-235 AC#3）；条目关闭或放弃时记进待补发的已读
    // 「分支已移交」条目在的期间，这次移交的「已被接收」通知同样不列出、不计未读（ADMIN-US-254 AC#9）；条目随另存或放弃消失时记进待补发的已读
    controller.holdNotices([...this.#covered, ...pending, ...mergedNotices(items, notices), ...transferHeld]);
    if (pending.length && controller.online && !this.#sendingReads) void this.#sendReads(controller, scope, pending);
  }

  /** 补发已读：逐条成功就从本机记录里删掉；没有完成的留着，下次重算（联网时）再发。 */
  async #sendReads(
    controller: CollaborationController,
    scope: { userId: string; teamId: string; appId: string },
    ids: readonly string[]
  ): Promise<void> {
    this.#sendingReads = true;
    try {
      for (const id of ids) {
        await controller.run({ type: 'read_notice', id });
        writePendingReads(
          this.#deps.storage,
          scope,
          pendingReads(this.#deps.storage, scope).filter(item => item !== id)
        );
      }
    } catch {
      // 没有完成：标识仍在本机记录里、继续扣除，下次联网重算时再发
    } finally {
      this.#sendingReads = false;
    }
  }

  #composeAccess(): SpaceAccessState {
    const controller = this.#controller;
    const workspace = controller?.workspace ?? null;
    // 与协作控制器的 `grants()` 同一个读法（ADMIN-US-242）：同一屏只有一个判定来源
    return spaceAccessOf(
      workspace ? { teamId: workspace.teamId, appId: workspace.appId, name: workspace.name } : null,
      snapshotGrants(controller?.teamDatabase())
    );
  }
}

/** 推送进行中、要传不止一批时的上传进度（{@link SyncWorkbenchState.uploadProgress}）。 */
function uploadProgressOf(
  controller: CollaborationController | undefined,
  running: SyncCommand | null
): SyncWorkbenchState['uploadProgress'] {
  const progress = controller?.uploadProgress;
  return running === 'push' && progress && progress.total > 1 ? progress : null;
}

/**
 * 一轮失败的结果文案：原因与下一步（ADMIN-US-229 AC#6，ADMIN-US-232 改写）。原因一律是可读的说法，不出现浏览器或平台的原始消息；
 * 结果不确定写明去需要处理里确认结果或重试（D-29 起再推送不停用，发出之前先按原幂等键核对），分叉指向需要处理里的两条出路；超限只写原因。
 */
function failureMessage(
  command: SyncCommand,
  { code, message }: ReadableError,
  reload: boolean,
  progress: { readonly done: number; readonly total: number } | null
): string {
  const reason = tx(message);
  // 分批推送到一半停下（ADMIN-US-229 AC#7）：写明已推送几批、还剩几批，已上传的批次不重复上传。后面的版本里有云端收不下的内容（过长的字段是
  // `limit`，存不下的字符与过长的说明是 `invalid`）时与联网无关：再推送时先把剩下的放回待推送的清单
  if (progress && progress.done > 0 && progress.done < progress.total) {
    const counts = { v0: progress.done, v1: progress.total - progress.done, v2: reason };
    if (code === 'limit' || code === 'invalid')
      return tx('推送没有完成：已推送 {v0} 批，还剩 {v1} 批（{v2}）。修改都在此设备，核对之后再推送一次', counts);
    return tx(
      '推送没有完成：已推送 {v0} 批，还剩 {v1} 批（{v2}）。修改都在此设备，联网后再点推送从剩下的批次继续',
      counts
    );
  }
  // 本机拒绝导入（ADMIN-US-230 AC#7，ADMIN-US-236）：拉取停用到修复为止，不写「再拉取一次」；修改与推送不受影响
  if (command === 'pull' && reload)
    return tx('拉取已停止：{v0}。修改都在此设备，仍可继续编辑与推送；在「我的修改」页的需要处理里修复本机副本', {
      v0: reason
    });
  // 要写进本机的内容里有重复：原因里已写明再试没有用与下一步
  if (code === 'duplicate')
    return command === 'pull' ? tx('拉取没有完成：{v0}', { v0: reason }) : tx('没有完成：{v0}', { v0: reason });
  if (command === 'pull') return tx('拉取没有完成：{v0}。可以再拉取一次', { v0: reason });
  if (command === 'check') return tx('检查更新没有完成：{v0}。可以再检查一次', { v0: reason });
  if (code === 'limit') return reason;
  if (['uncertain', 'unavailable', 'internal', 'network', 'cancelled'].includes(code))
    return tx('推送结果未确认：{v0}。修改都在此设备；在「我的修改」页的需要处理里确认结果或重试', { v0: reason });
  if (code === 'diverged')
    return tx(
      '推送没有完成：这条分支在另一台设备上已有新版本。修改都在此设备；在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上'
    );
  if (code === 'unauthenticated')
    return tx('推送没有完成：登录已失效。重新登录后回到这里，可以在「我的修改」页重试上次未完成上传的版本');
  return tx('推送没有完成：{v0}。修改仍保留在此设备，可以再推送一次', { v0: reason });
}

/** 是不是「本机副本与云端对不上，需要重新载入」（导入被拒、零写入，ADMIN-US-236 的 `reload`）。 */
function reloadNeeded(error: unknown): boolean {
  return error instanceof CollaborationError && error.code === 'local-copy' && error.details['subkind'] === 'reload';
}

/** 另存为新分支成功的说法：新分支名、原分支的去处（{@link CollaborationController.forkedFrom}）与下一步（ADMIN-US-232 AC#2）。 */
function forkedMessage(name: string, original: ReturnType<CollaborationController['forkedFrom']>): string {
  if (original === 'unsaid') return tx('已另存为新分支「{v0}」。下一步：为新分支创建变更请求', { v0: name });
  if (original === 'kept')
    return tx('已另存为新分支「{v0}」；之后在原分支上保存的修改没有带走，仍留在原分支。下一步：为新分支创建变更请求', {
      v0: name
    });
  if (original === 'later')
    return tx(
      '已另存为新分支「{v0}」，原变更请求仍对应原分支；应用更新之后在原分支点「拉取」跟上云端。下一步：为新分支创建变更请求',
      { v0: name }
    );
  return tx('已另存为新分支「{v0}」，原分支已跟上云端，原变更请求仍对应原分支。下一步：为新分支创建变更请求', {
    v0: name
  });
}

/** 条目动作失败的说法：可读原因（不出现原始错误消息）。 */
function attendFailure(error: unknown): string {
  return tx('没有完成：{v0}', { v0: tx(readableError(error).message) });
}

/**
 * 当前位置加上「更新分支」入口（ADMIN-US-256，C08）：功能权限表判定有编辑权（分支本来就是我的，没有编辑权时入口不出现）、分支仅在此设备、
 * 已推送或审核中、而且落后主干时才有。停用原因按停用原因表判定：仅在此设备的分支离线照常可用；审核中与带未送审变更请求的已推送照常可用
 * （ADMIN-US-257：变更请求跟到接替分支，确认框写明）。
 */
function withUpdate(
  controller: CollaborationController | undefined,
  branch: SyncBranch | null,
  access: SpaceAccessState,
  reasons: SyncReasonState
): SyncBranch | null {
  const task = controller?.task;
  if (!controller || !task || !branch?.behind || !updatable.includes(branch.state)) return branch;
  if (access.feature(updateFeature).state !== 'available') return branch;
  // 一批版本记下了待上传还没推送完：写明先推送
  const update = { registered: task.registered, unfinishedUpload: task.uploads.length > 0 };
  return { ...branch, update: { disabledReason: syncDisabledReason('update', { ...reasons, update }) } };
}
/** 「更新分支」入口出现的分支状态（ADMIN-US-256）：仅在此设备、已推送、审核中。 */
const updatable: readonly SyncBranchState[] = ['local', 'pushed', 'in-review'];

/**
 * 确认框要写明的几项（{@link updateConfirmLines}）：重放为空与拆成几个版本按这一轮的选择算；分支名下有进行中的变更请求时（ADMIN-US-257）
 * 另写明它会跟到更新后的分支。
 */
function updateCopy(
  plan: UpdatePlan,
  round: { readonly empty: boolean; readonly batches: number; readonly request: boolean }
): UpdateCopyInput {
  const { empty, batches, request } = round;
  return {
    batches,
    request,
    kind: plan.kind,
    name: plan.name,
    mainVersions: plan.mainVersions,
    empty,
    offline: plan.offline,
    unpushed: plan.unpushed,
    pushedVersions: plan.pushedVersions
  };
}

/** 更新分支的冲突选择草稿键（ADMIN-US-255 的草稿，场景 `update:<分支>`）；没进入工作台时为 null。 */
function updateDraftKey(controller: CollaborationController, taskId: string): string | null {
  const user = controller.user;
  const workspace = controller.workspace;
  if (!user || !workspace) return null;
  return draftKey({ userId: user.id, teamId: workspace.teamId, appId: workspace.appId, scenario: `update:${taskId}` });
}

/** 更新完成后清掉这条分支的冲突选择草稿（与变更请求同在 `sessionStorage`，会话锁定时随账号删除）；取消时保留（再次进入时带出）。 */
function forgetUpdateDraft(controller: CollaborationController, taskId: string): void {
  const key = updateDraftKey(controller, taskId);
  if (key && typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key);
}

/**
 * 缺省的冲突处理（ADMIN-US-255 的面板，场景 `update`）：分支一侧是「我的」，选择草稿按分支保留；三方版本的签名是分支头、工作树修订号与
 * 新起点，确认之前它们变了时草稿逐项待重新确认。确认交出全部选择并关闭面板，取消（含 Esc）交回 null。
 */
function updateConflicts(
  controller: CollaborationController
): (request: UpdateConflictRequest) => Promise<Resolution[] | null> {
  return request =>
    new Promise((resolve, reject) => {
      const schema = controller.schema();
      if (!schema) {
        reject(new CollaborationError('missing', '先进入工作台'));
        return;
      }
      const key = updateDraftKey(controller, request.plan.taskId);
      const { branchHead, workingTree, mainHead } = request.plan.signature;
      const dialog = openConflictDialog(
        {
          schema,
          conflicts: request.plan.conflicts,
          records: request.plan.records,
          side: 'mine',
          resolutions: request.resolutions,
          resolutionsCurrent: request.current,
          versions: JSON.stringify([branchHead, workingTree, mainHead]),
          readOnly: false,
          busy: false,
          drafts: key && typeof sessionStorage !== 'undefined' ? { storage: sessionStorage, key } : null,
          scene: 'update'
        },
        async chosen => {
          dialog.close();
          resolve(chosen);
        },
        undefined,
        () => resolve(null)
      );
    });
}

/**
 * 缺省的「把修改搬到更新后的分支」冲突处理（ADMIN-US-255 的面板，场景 `move`、目标一侧是更新后的分支，ADMIN-US-256 AC#4）：分支一侧是
 * 「我的」，选择草稿按原分支保留（场景 `move:<分支>`）；三方版本的签名是这条分支的头、工作树修订号与更新后的分支的云端头。确认交出全部
 * 选择并关闭面板，取消（含 Esc）交回 null。
 */
function moveConflicts(
  controller: CollaborationController
): (request: MoveConflictRequest) => Promise<Resolution[] | null> {
  return request =>
    new Promise((resolve, reject) => {
      const schema = controller.schema();
      const { user, workspace } = controller;
      if (!schema || !user || !workspace) {
        reject(new CollaborationError('missing', '先进入工作台'));
        return;
      }
      const key = draftKey({
        userId: user.id,
        teamId: workspace.teamId,
        appId: workspace.appId,
        scenario: `move:${request.plan.taskId}`
      });
      const { branchHead, workingTree, successorHead } = request.plan.signature;
      const dialog = openConflictDialog(
        {
          schema,
          conflicts: request.plan.conflicts,
          records: request.plan.records,
          side: 'mine',
          resolutions: request.resolutions,
          resolutionsCurrent: request.current,
          versions: JSON.stringify([branchHead, workingTree, successorHead]),
          readOnly: false,
          busy: false,
          drafts: typeof sessionStorage !== 'undefined' ? { storage: sessionStorage, key } : null,
          scene: 'move',
          target: 'successor'
        },
        async chosen => {
          dialog.close();
          resolve(chosen);
        },
        undefined,
        () => resolve(null)
      );
    });
}

/** 逐项选择后搬到新分支的冲突选择草稿键（ADMIN-US-255 的草稿，场景 `merged:<分支>`，ADMIN-US-256 AC#7）；没进入工作台时为 null。 */
function mergedDraftKey(controller: CollaborationController, taskId: string): string | null {
  const { user, workspace } = controller;
  if (!user || !workspace) return null;
  return draftKey({ userId: user.id, teamId: workspace.teamId, appId: workspace.appId, scenario: `merged:${taskId}` });
}

/** 逐项选择后搬完清掉这条分支的冲突选择草稿（同更新分支）；取消时保留（再次进入时带出）。 */
function forgetMergedDraft(controller: CollaborationController, taskId: string): void {
  const key = mergedDraftKey(controller, taskId);
  if (key && typeof sessionStorage !== 'undefined') sessionStorage.removeItem(key);
}

/**
 * 缺省的「逐项选择后搬到新分支」冲突处理（ADMIN-US-255 的面板，场景 `move`、目标一侧是主干，ADMIN-US-256 AC#7）：分支一侧是「我的」，选择
 * 草稿按已合并分支保留（场景 `merged:<分支>`）；三方版本的签名是这条分支的头、工作树修订号与本机主干头。确认交出全部选择并关闭面板，取消
 * （含 Esc）交回 null。
 */
function mergedConflicts(
  controller: CollaborationController
): (request: MergedConflictRequest) => Promise<Resolution[] | null> {
  return request =>
    new Promise((resolve, reject) => {
      const schema = controller.schema();
      const key = mergedDraftKey(controller, request.plan.taskId);
      if (!schema || !key) {
        reject(new CollaborationError('missing', '先进入工作台'));
        return;
      }
      const { branchHead, workingTree, mainHead } = request.plan.signature;
      const dialog = openConflictDialog(
        {
          schema,
          conflicts: request.plan.conflicts,
          records: request.plan.records,
          side: 'mine',
          resolutions: request.resolutions,
          resolutionsCurrent: request.current,
          versions: JSON.stringify([branchHead, workingTree, mainHead]),
          readOnly: false,
          busy: false,
          drafts: typeof sessionStorage !== 'undefined' ? { storage: sessionStorage, key } : null,
          scene: 'move',
          target: 'main'
        },
        async chosen => {
          dialog.close();
          resolve(chosen);
        },
        undefined,
        () => resolve(null)
      );
    });
}

/** 分叉拒绝带回的云端头（`details.remoteHead`）；没有时为 null。 */
function remoteHeadOf(error: CollaborationError): string | null {
  const head = error.details?.['remoteHead'];
  return typeof head === 'string' ? head : null;
}

/**
 * 更新分支的接替登记以 `diverged` 被拒，带回的云端头却是这条分支自己的版本（本机记下的云端头或本机的版本，同 {@link knownDiverged} 的
 * 口径）：另一个标签页此间把它推送上去了，不是另一台设备推进了它。
 */
function ownDiverged(controller: CollaborationController, error: CollaborationError): boolean {
  const task = controller.task;
  const head = error.code === 'diverged' ? remoteHeadOf(error) : null;
  return !!task && !!head && (head === task.remoteHead || task.commits.some(commit => commit.id === head));
}

/**
 * 推送前比对内核已知的云端分支头（ADMIN-US-232 AC#10）：团队页里这条分支在云端的头既不是本机记下的，也不是本机自己的版本
 * （上一次推送已被接受、回执还没确认时云端头就是本机的版本），就是另一台设备推进了它。
 */
function knownDiverged(controller: CollaborationController): boolean {
  const task = controller.task;
  const remote = task && controller.snapshot?.tasks.find(item => item.id === task.context.taskId);
  return (
    !!task && !!remote && remote.head !== task.remoteHead && !task.commits.some(commit => commit.id === remote.head)
  );
}

/**
 * 当前位置（ADMIN-US-249 的「状态与计数的来源」）：未命名的工作分支是「主干」；已命名、云端未登记是「仅在此设备」；
 * 已登记的按它最近的变更请求：待审核是「审核中」，已合并是「已合并」，其余（没有、草稿、已关闭）是「已推送」。
 * 未推送条数与 ↑N 同口径。落后数：仅在此设备的分支取本机记录（ADMIN-US-230 拉取落地时累加）；已登记的分支取云端主干头回到分支起点的
 * 版本数（`admin_branch_overview`，ADMIN-US-252 AC#4），还没读到时取本机记录。一键合并到主干的结果还没确认时按 {@link branchPrs}。
 */
function branchOf(
  controller: CollaborationController | undefined,
  pushable: number,
  merging: boolean,
  cloud: { readonly taskId: string; readonly behind: number } | null
): SyncBranch | null {
  const task = controller?.task;
  if (!controller || !task) return null;
  const id = task.context.taskId;
  if (task.nameSource === 'unnamed') return { id, name: '', state: 'trunk', unpushed: 0, behind: 0 };
  const prs = branchPrs(controller, id, merging);
  const latest = prs.find(pr => pr.status === 'review') ?? prs.find(pr => pr.status === 'merged');
  const state: SyncBranchState =
    !task.registered ? 'local'
    : !controller.snapshot ? rememberedState(controller, id)
    : succeededHere(controller, id) ? 'succeeded'
    : latest?.status === 'review' ? 'in-review'
    : latest?.status === 'merged' ? 'merged'
    : archivedHere(controller, id) ? 'archived'
    : 'pushed';
  const behind = task.registered && cloud?.taskId === id ? cloud.behind : task.behind;
  const branch = { id, name: task.name, state, unpushed: pushable, behind, ...transferredOf(controller, { id }) };
  return state === 'succeeded' && successorMerged(controller, id) ? { ...branch, successorMerged: true } : branch;
}

/** 团队页里这条分支已归档（ADMIN-US-253 AC#15）：在另一台设备归档的当前分支，芯片标明已归档、推送按 `branch-closed` 停用。 */
function archivedHere(controller: CollaborationController, id: string): boolean {
  return !!controller.snapshot?.tasks.find(item => item.id === id)?.archivedAt;
}

/** 团队页里这条分支已删除（ADMIN-US-253 AC#16）：推送按 `branch-deleted` 停用，修改的出路在需要处理里。 */
function deletedHere(controller: CollaborationController | undefined, id: string | null): boolean {
  return !!id && !!controller?.snapshot?.tasks.find(item => item.id === id)?.deletedAt;
}

/** 当前分支已移交给他人（ADMIN-US-254 AC#9）：团队页里它此刻的所有者不是我时给出新所有者的显示名。 */
function transferredOf(
  controller: CollaborationController | undefined,
  branch: Pick<SyncBranch, 'id'> | null
): Pick<SyncReasonState, 'transferredTo'> {
  const user = controller?.user;
  const task = branch && controller?.snapshot?.tasks.find(item => item.id === branch.id);
  if (!user || !task || task.ownerId === user.id || task.deletedAt) return {};
  return { transferredTo: personName(controller.snapshot!.members, task.ownerId, user) };
}

/** 推送停用原因里的分支状态：已合并、已被接替、已归档沿用芯片的状态，已删除另判（ADMIN-US-253）。 */
function closedOf(
  controller: CollaborationController | undefined,
  branch: SyncBranch | null
): SyncReasonState['branchClosed'] {
  if (branch?.state === 'merged' || branch?.state === 'succeeded' || branch?.state === 'archived') return branch.state;
  return deletedHere(controller, branch?.id ?? null) ? 'deleted' : null;
}

/** 已被接替的当前分支沿接替关系走到头的那条已合并（ADMIN-US-256 AC#4）：与需要处理里 `succeeded` 条目同一个来源。 */
function successorMerged(controller: CollaborationController, id: string): boolean {
  return controller.succeededBranches().some(branch => branch.entry.context.taskId === id && branch.merged);
}

/**
 * 团队页里这条分支已被接替（ADMIN-US-256 AC#4）：被谁接替不为空。此设备自己的接替登记结果还没确认（这条分支有待确认的接替登记）时不算：
 * 服务端已接受、回应丢失时团队页里它也已被接替，确认之前仍停在更新前的分支上，推送与再次更新指向需要处理里的那一条（AC#5）。
 */
function succeededHere(controller: CollaborationController, id: string): boolean {
  const remote = controller.snapshot?.tasks.find(item => item.id === id);
  const held = controller.pendingRequests().some(request => request.type === 'succeed' && request.branchId === id);
  return !!remote?.succeededBy && !held;
}

/**
 * ↓N 重算依据里当前分支的接替现场（ADMIN-US-256 步骤三，{@link CollaborationController.pendingPull} 的接替部分）：接替只新增接替分支的
 * 登记行，主干头与这条分支的头都不变，所以另记沿「被谁接替」每条接替分支的云端头与名下有没有已合并的变更请求，加上此设备上这条分支的
 * 内容（已保存未提交、已提交未同步与没传完的上传：有内容时拉取不跟过去）。没有被接替时为 null。
 *
 * @param snapshot - 团队页
 * @param task - 当前分支
 */
function successionInputs(snapshot: WorkspaceSummary, task: TaskView): unknown[] | null {
  const chain = successorIds(snapshot.tasks, task.context.taskId);
  if (!chain.length) return null;
  const successors = chain.map(id => [
    id,
    snapshot.tasks.find(item => item.id === id)?.head,
    snapshot.prs.some(pr => pr.taskId === id && pr.status === 'merged')
  ]);
  return [successors, task.saved, task.unpushed, task.uploads.length];
}

/** 离线冷启动没有团队页时，已登记分支的状态取上次在线记下的（ADMIN-US-252 AC#2）；没记过时按已推送。 */
function rememberedState(controller: CollaborationController, id: string): SyncBranchState {
  return controller.branchMenu().find(item => item.id === id)?.state ?? 'pushed';
}

/**
 * 本机打开着的这条分支在团队页里有审核中的变更请求：推送会在上传的同一事务里更新它、重新生成合并预览（ADMIN-US-262 AC#5），推送结果按它写明。
 */
function branchReviewing(controller: CollaborationController): boolean {
  const taskId = controller.task?.context.taskId;
  return !!controller.snapshot?.prs.some(pr => pr.taskId === taskId && pr.status === 'review');
}
/**
 * 推送成功的结果：推了几项到哪条分支、主干不变，以及下一步（ADMIN-US-262）——这条分支有审核中的变更请求时写明它与合并预览已随这次推送
 * 更新（服务端在上传的同一事务里重新生成了预览）；没有时按判定表指向送审，无需审核时指向请求合并。
 */
function pushedOutcome(controller: CollaborationController, count: number): Exclude<RoundOutcome, 'restart'> {
  const task = controller.task;
  const reviewing = branchReviewing(controller);
  const next =
    reviewing ? tx('审核中的变更请求与合并预览已随这次推送更新') : tx('下一步：{v0}', { v0: tx(nextStep(controller)) });
  return {
    message: tx('已推送 {v0} 项到分支「{v1}」，主干未变。{v2}', { v0: count, v1: task?.name ?? '', v2: next }),
    branchHead: task?.remoteHead ?? null
  };
}

/** 推不上去的版本放回之后一项修改也不剩的结果：什么都没发，没有分支头，推送并送审到这里停下。 */
function nothingPushed(): RoundOutcome {
  return { message: tx('这些修改已互相抵消，没有要推送的内容'), branchHead: null, count: 0 };
}

/** 重试时一批也没发的结果：上次没传完的版本已经在云端，由另一个标签页或这次发出前的核对确认。 */
function alreadyPushed(controller: CollaborationController): RoundOutcome {
  return {
    message: tx('上次没传完的修改已经在云端，这次没有再发送'),
    branchHead: controller.task?.remoteHead ?? null,
    count: 0
  };
}

/**
 * 推送之后的下一步（这条分支没有审核中的变更请求时）：需要审核时送审；无需审核时有合并权的合并到主干（ADMIN-US-262 步骤四），
 * 没有的请求合并。
 */
function nextStep(controller: CollaborationController): string {
  return nextLabels[pushNext(controller)];
}

/** 推送之后的下一步的说法。 */
const nextLabels: Readonly<Record<FirstPushNext, string>> = {
  submit: '送审',
  'request-merge': '请求合并',
  'merge-to-main': '合并到主干'
};

/** 推送之后的下一步：需要审核时送审；无需审核时有合并权的合并到主干，没有的请求合并。 */
function pushNext(controller: CollaborationController): FirstPushNext {
  const data = controller.snapshot;
  if (!data || protectionOf(data.policy.stages) !== 'none') return 'submit';
  return mayMerge(controller) ? 'merge-to-main' : 'request-merge';
}

/** 调用者此刻能不能一键合并到主干：功能权限表的「合并到主干」一行（编辑与合并两项权限），读授权快照。 */
function mayMerge(controller: CollaborationController): boolean {
  return spaceFeatureState('merge-to-main', snapshotGrants(controller.teamDatabase())).state === 'available';
}

/**
 * 这条分支的变更请求（团队页）。这条分支上一键合并到主干的结果还没确认时（ADMIN-US-262 AC#12），云端已合并的那条先不算：页面不显示
 * 已合并，主动作停在「合并到主干」并按结果待确认停用；确认之后再按云端显示。
 */
function branchPrs(
  controller: CollaborationController,
  taskId: string,
  merging: boolean
): NonNullable<CollaborationController['snapshot']>['prs'] {
  return controller.snapshot?.prs.filter(pr => pr.taskId === taskId && !(merging && pr.status === 'merged')) ?? [];
}

/**
 * 将进入主干的记录（ADMIN-US-262 步骤四的对话框，读法同「我的修改」页的清单）：分支起点之后、截至云端分支头的版本里的修改，按记录折成一行
 * （{@link foldPending}）。云端分支头不在此设备的分支上时为 undefined。
 */
async function mergeRows(database: TeamDatabase, base: string, head: string): Promise<PendingRow[] | undefined> {
  const { commits } = await database.tree.exportCommits({ afterCommitId: base });
  const end = commits.findIndex(commit => commit.commitId === head);
  return end < 0 ? undefined : foldPending(commits.slice(0, end + 1).flatMap(commit => commit.units));
}

/** 主动作此刻能送审：是送审类动作，且没有停用。 */
function submittable(
  main: SyncMainAction | null
): main is SyncMainAction & { readonly action: Exclude<MainActionKind, 'view-change-request'> } {
  return !!main && main.action !== 'view-change-request' && !main.disabledReason;
}

/** 请求合并类的动作（无需审核档）：对话框与提示用请求合并的说法。 */
function requestsMerge(action: MainActionKind): boolean {
  return action === 'request-merge' || action === 'push-and-request-merge';
}

/**
 * 云端分支头（送审的 `expectedSource`，也是对话框写明的截至版本）：团队页里这条分支的头；团队页的窗口里没有这条分支时取本机最近确认的
 * 远端头（推送之后两者相同）。
 */
function cloudHead(controller: CollaborationController, task: NonNullable<CollaborationController['task']>): string {
  return controller.snapshot?.tasks.find(item => item.id === task.context.taskId)?.head ?? task.remoteHead;
}

/**
 * 主动作（ADMIN-US-262）：判定表给出动作，停用原因沿用停用原因表（推送并送审类按推送，合并到主干按 `merge-to-main`，其余送审类按
 * `submit`）；查看变更请求不是写命令，任何情形都不停用（D-29 起结果待确认也不停）。
 * 本机打开着的分支就是我的分支（ADMIN-US-254 的移交交付之前，所有者就是建它的人）；团队页还没读到时不下结论。有没有合并权读功能权限表
 * 的「合并到主干」一行；一键合并的结果还没确认时按 {@link branchPrs}。
 */
function mainActionState(
  controller: CollaborationController | undefined,
  branch: SyncBranch | null,
  access: SpaceAccessState,
  reasons: SyncReasonState,
  merging: boolean
): SyncMainAction | null {
  const task = controller?.task;
  const data = controller?.snapshot;
  if (!controller || !task || !data || !branch || branch.state === 'trunk') return null;
  const decision = mainActionOf({
    protection: protectionOf(data.policy.stages),
    canEdit: access.feature('create-change-request').state === 'available',
    canMerge: access.feature('merge-to-main').state === 'available',
    branch: { owner: true, pushed: reasons.pushed, closed: reasons.branchClosed !== null },
    prs: branchPrs(controller, task.context.taskId, merging),
    unpushed: reasons.pushable
  });
  if (!decision) return null;
  const disabledReason =
    decision.action === 'view-change-request' ? null : syncDisabledReason(reasonCommand(decision.action), reasons);
  return Object.freeze({ action: decision.action, prId: decision.prId, disabledReason });
}

/** 主动作按停用原因表的哪个命令判定：推送并送审类按推送，合并到主干按 `merge-to-main`，其余按送审。 */
function reasonCommand(action: MainActionKind): SyncReasonCommand {
  if (action === 'push-and-submit' || action === 'push-and-request-merge') return 'push';
  return action === 'merge-to-main' ? 'merge-to-main' : 'submit';
}

/**
 * 待推送清单（ADMIN-US-229）：云端分支头之后的本机版本里的变更在前、工作树条目在后，按记录折成一行（{@link foldPending}）。
 * ↑N 是它的行数。没有打开着的分支时为空。版本每次都读，不看手上的分支状态里有几个：另存、另一个标签页的推送存成版本之后，状态要过一会儿才换成
 * 新的，照它跳过就只剩空的工作树，↑N 读成 0。
 */
async function readPending(controller: CollaborationController): Promise<PushList> {
  const task = controller.task;
  const database = controller.teamDatabase();
  if (!task || !database) return { rows: [], stored: false };
  const parts = await readPendingParts(database.tree, task.remoteHead);
  return { rows: foldPending(pendingUnits(parts)), stored: parts.commits.length > 0 };
}
/** 读出的待推送清单。 */
interface PushList {
  /** 一条记录一行 */
  readonly rows: readonly PendingRow[];
  /** 云端分支头之后已有存成的版本（上次没传完的，或别处存下的） */
  readonly stored: boolean;
}

/** ↑N、按实体的未推送记录数与其中不在待确认上传里的记录数。 */
interface PushableCounts {
  /** 读的是哪条平台分支（`PendingParts.branchId`）；没有打开着的分支时没有 */
  readonly readFrom?: string;
  readonly total: number;
  readonly byEntity: Readonly<Record<string, number>>;
  /** 不在待确认上传里的记录数：回执查到已被接受之后剩下的 ↑N（ADMIN-US-272 AC#4）；没有待确认的上传时就是 ↑N */
  readonly rest: number;
}
/** 没有打开着的分支时的读数。 */
const nothingPushable: PushableCounts = { total: 0, byEntity: noCounts, rest: 0 };

/**
 * ↑N 与按实体的未推送记录数（ADMIN-US-231）：云端分支头之后的本机版本里的变更与工作树条目，按「命名空间 + 实体 +
 * 记录标识」去重计数，口径同折叠函数 {@link foldPending}（一条记录一行）。版本图损坏、版本读不出来时，本机记录里先前记下的与工作树里的取多的
 * 那个（同 `TeamTasks.settleCount()`，ADMIN-US-236）：不记的话这时保存的修改就漏了，退出账号时不确认、直接清掉。
 */
async function countPushable(controller: CollaborationController): Promise<PushableCounts> {
  const task = controller.task;
  const database = controller.teamDatabase();
  if (!task || !database) return nothingPushable;
  const { branchId, commits, entries } = await readCountedParts(database.tree, task.remoteHead);
  const seen = new Set<string>();
  const byEntity: Record<string, number> = {};
  for (const unit of pendingUnits({ commits: commits ?? [], entries })) {
    const key = JSON.stringify([unit.namespace, unit.entity, unit.entityId]);
    if (seen.has(key)) continue;
    seen.add(key);
    const entity = `${unit.namespace}/${unit.entity}`;
    byEntity[entity] = (byEntity[entity] ?? 0) + 1;
  }
  const counted = { readFrom: branchId, byEntity: seen.size ? Object.freeze(byEntity) : noCounts };
  if (!commits) {
    const noted = controller.tasks.ledger.read(task.context);
    const atLeast = (before = 0): number => Math.max(before, seen.size);
    return { ...counted, total: atLeast(noted?.unpushed), rest: atLeast(noted?.unpushedSaved) };
  }
  const upload = task.uploads[0];
  return { ...counted, total: seen.size, rest: upload ? pendingAfter(commits, upload.head, entries) : seen.size };
}

/** 两份按实体计数是否相同（键与数都一样）。 */
function sameCounts(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

const workbenches = new Map<string, SyncWorkbench>();

/** 命令键：三端绑定里都是普通函数，其余键是各端的响应式容器。 */
export const syncWorkbenchCommandKeys = ['push', 'pull', 'check', 'dismissHint'] as const;

/** `useSpaceAccess()` 的命令键：两个判定函数。 */
export const spaceAccessCommandKeys = ['can', 'feature'] as const;

/**
 * 某个接口前缀上的同步工作台（单例），写法同 `authSession(base)`。
 *
 * @param base - 协作接口前缀
 * @param build - 第一次取时用来组装依赖；之后的调用忽略它
 * @returns 工作台
 */
export function syncWorkbench(base: string, build: () => SyncWorkbenchDependencies): SyncWorkbench {
  let workbench = workbenches.get(base);
  if (!workbench) {
    workbench = new SyncWorkbench(build());
    workbenches.set(base, workbench);
  }
  return workbench;
}

/** 三端绑定与同步组读的工作台成员；测试替身实现它即可。 */
export type SyncWorkbenchView = Pick<SyncWorkbench, 'state' | 'access' | 'subscribe' | 'dispose'>;

/**
 * 在某个接口前缀上装一个替身（只给测试用：同步组契约用例与三端示例单测）。之后 `defaultSyncWorkbench(base)` 返回它。
 *
 * @param base - 协作接口前缀
 * @param workbench - 替身
 */
export function installSyncWorkbench(base: string, workbench: SyncWorkbenchView): void {
  workbenches.get(base)?.dispose();
  workbenches.set(base, workbench as SyncWorkbench);
}

/** 释放全部工作台（只给测试用）。 */
export function resetSyncWorkbenches(): void {
  for (const workbench of workbenches.values()) workbench.dispose();
  workbenches.clear();
}

/**
 * 浏览器里的同步工作台：用全局会话、协作控制器、`localStorage` 与 `window` / `document` 组装（三端绑定与协作页共用）。
 *
 * @param base - 协作接口前缀
 * @param session - 全局会话；缺省 `authSession(base)`（只在第一次建工作台时取）
 * @returns 该前缀上的工作台（单例）
 */
export function defaultSyncWorkbench(base = '/collaboration-api', session?: AuthSession): SyncWorkbench {
  return syncWorkbench(base, () => {
    // 会话只在第一次建工作台时取：已装好的工作台（含测试替身）不碰全局会话
    const owner = session ?? authSession(base);
    return {
      session: owner,
      createController: open => new CollaborationController(base, open, undefined, owner),
      storage: window.localStorage,
      intents: window.sessionStorage,
      persistence: navigator.storage,
      accountChannel: browserAccountChannel,
      schemaTabChannel: browserSchemaTabChannel,
      path: () => routerPath(window.location.pathname),
      events: window,
      visibility: document,
      schedule: callback => window.requestAnimationFrame(callback)
    };
  });
}

/**
 * 合并之后的落地交给结果提示（ADMIN-US-235）：逐条列一并落地的版本（这次合并本身不列），记录增删改按这次落地的全部版本统计。
 */
function syncLanding(landing: MergeLanding, controller: CollaborationController): SyncLanding {
  const others = landing.summary.versions.filter(version => version.id !== landing.head);
  const message =
    others.length ?
      tx('已合并到主干，本机已在这次合并上；一并落地了之前没拉取的 {v0} 个主干版本', { v0: others.length })
    : tx('已合并到主干，本机已在这次合并上');
  return { mainHead: landing.head, message, pull: pullDetail({ ...landing.summary, versions: others }, controller) };
}

/**
 * 拉取摘要交给结果提示：逐条列最近的 {@link pullListLimit} 个版本，说明与人物经 `versionLabel()` 格式化，与历史同一判定——
 * 升级前的双父合并版本按种类，压缩合并写下的单父版本按下载的页带来的合并预览标识（ADMIN-US-275），一样写「合并：〈标题〉」与合并人。
 */
function pullDetail(summary: PullSummary, controller: CollaborationController): SyncPullDetail {
  const members = controller.snapshot?.members ?? [];
  const versions = summary.versions.slice(0, pullListLimit).map(version => ({
    id: version.id,
    parentId: version.parentId,
    authorId: version.authorId,
    label: versionLabel(version, members, controller.user),
    createdAt: version.createdAt
  }));
  return {
    versions,
    more: summary.versions.length - versions.length,
    added: summary.added,
    modified: summary.modified,
    removed: summary.removed,
    updated: summary.updated
  };
}

/**
 * 授权读成 `useSpaceAccess()` 的快照（ADMIN-US-242）：角色由权限组合反查，授权未知时没有角色、任何权限为否；`feature` 经功能权限表判定。
 * 内核与测试替身共用，三端绑定读到的形状只有这一份。
 *
 * @param space - 当前工作台；还没进入时为 null
 * @param grants - 授权状态与权限集合
 * @returns 不可变的授权快照
 */
export function spaceAccessOf(space: SyncSpace | null, grants: SpaceGrants): SpaceAccessState {
  const { status, permissions } = grants;
  return Object.freeze({
    space,
    status,
    permissions,
    role: status === 'known' ? roleOf(permissions as Permission[]) : null,
    can: (permission: string) => permissions.includes(permission),
    feature: (key: SpaceFeatureKey) => spaceFeatureState(key, grants)
  });
}

/**
 * 最近一条「变更后没有编辑权」的角色变更通知（ADMIN-US-233 AC#1）：权限变化条目用它写明调整人（`relatesTo` 指向它）；不在读到的
 * 通知窗口里时为 null，条目照常、不写调整人。
 *
 * @param controller - 协作控制器
 * @returns 通知标识与调整人（邮箱）
 */
function roleNotice(controller: CollaborationController | undefined): { id: string; actor: string } | null {
  const snapshot = controller?.snapshot;
  const notice = snapshot?.notifications.findLast(
    (item): item is Extract<Notice, { kind: 'role-changed' }> =>
      item.kind === 'role-changed' && !item.details.permissions.includes('edit')
  );
  if (!snapshot || !notice) return null;
  return { id: notice.id, actor: personName(snapshot.members, notice.details.actorId, controller!.user) };
}

/** 一条分支上超过配额的条目标识（同一条分支只留一条）。 */
const quotaItemId = (branchId: string) => `quota:${branchId}`;

/** 超过配额条目的超限项（技术详情里记下的那一行）。 */
const quotaItemOf = (item: AttentionItem): string =>
  item.details.find(detail => detail.label === '超限项')?.value ?? '';

/**
 * 工作台两项用量与生效的配额（ADMIN-US-248）：团队页里的用量与覆盖值，加上命令入口公开配置里的部署级默认值；两样都读到之前为空。
 */
function usageOf(controller: CollaborationController | undefined): UsageItem[] {
  const data = controller?.snapshot;
  const settings = controller?.quotaSettings();
  return data && settings ? usageItems(data.usage, quotaLimits(data, settings)) : [];
}
