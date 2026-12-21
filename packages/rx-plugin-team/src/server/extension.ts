/**
 * @fileoverview 团队命令入口的事务内扩展点（US-334，Admin D-42 第 2 项）：应用在平台的同一个事务、同一把锁之下挂自己的检查、
 * 推导、合并阻塞与副作用。Edge 与 Node 两个入口共用，不导入任何 `node:` 模块。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import {
  demandCommit,
  TeamCommitError,
  teamExtensionMetaLimit,
  teamExtensionOutputLimit,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamCommitReceipt,
  type TeamJsonObject,
  type TeamJsonValue,
  type TeamWithExtension
} from '../commit-protocol.js';
import type {
  TeamApproveMergeResult,
  TeamAutoMerge,
  TeamAutoMergeLapse,
  TeamCandidate,
  TeamCheckFinding,
  TeamConflict,
  TeamExtensionBlocker,
  TeamMergeBlocker,
  TeamMergeBranchResult,
  TeamMergeReceipt,
  TeamPull,
  TeamPullEntries,
  TeamRecordKey,
  TeamResolution,
  TeamReview,
  TeamSubmitResult,
  TeamWorkbench
} from '../pull-protocol.js';
import { canonicalJson, type TeamRecord, type TeamRecordDelta } from '../pull-records.js';
import type { TeamMemberState, TeamReviewAggregate } from '../pull-rules.js';
import type { TeamCommitUploadCommand } from './commit-engine.js';
import type { TeamCommitRefState } from './commit-store.js';
import { isPlatformTransient, sqlstateOf, TeamReadOnlyViolation, unavailableOf } from './pg-commit-store.js';
import { computeTeamCandidate } from './pull-candidate.js';
import type {
  TeamApproveMergeCommand,
  TeamAutoMergeCommand,
  TeamCandidateCommand,
  TeamPullCreateCommand,
  TeamPullDraftCommand,
  TeamPullEditCommand,
  TeamPullReadyCommand,
  TeamPullRetargetCommand,
  TeamReviewCommand,
  TeamSubmitCommand
} from './pull-parse.js';
import type { TeamAppBinding, TeamPullDatabase, TeamPullStore, TeamStoredWorkbench } from './pull-store.js';

/**
 * 钩子在同一个事务里能用的平台读法（US-334）：都不加锁、不写；没有 `lockTeam`、`lockRef`、`lockRoot`、`canWrite`、写入与通知。
 * 读 PR 一律不加锁。
 *
 * @public
 */
export type TeamHookReads = Pick<
  TeamPullStore,
  | 'readTrunk'
  | 'readWorkbench'
  | 'readHead'
  | 'readCommits'
  | 'readCommitRecords'
  | 'readTaskChain'
  | 'readMainlineAfter'
  | 'readRecords'
  | 'findRecords'
  | 'openPullOf'
  | 'listPulls'
  | 'readCandidates'
  | 'readReviews'
> & {
  /** 读 PR（不加锁）；没有为 `null` */
  readPull(partition: TeamCommitPartition, pullId: string): Promise<TeamPull | null>;
  /**
   * 来源引用此刻与主干合并会得到的候选，不写任何东西（Admin ADMIN-US-290 阶段 E2 的平台后续 P10）：共同起点、两个头、冲突、检查发现与
   * 结果增量，与生成候选算的是同一份（同一个事务里紧接着生成就得到同样的候选）。一键合并在平台生成候选之前要按结果拒绝（冲突与检查的
   * 详情由应用写），以及应用在候选写下附表之前检查它时用。
   *
   * @param partition - 分区
   * @param sourceRef - 来源引用
   * @param resolutions - 冲突选择；一键合并不带
   * @throws {@link TeamCommitError} `state`（`no_workbench`、`no_source`、`no_trunk`）、`limit`（`too_many_records`）、`ancestry`、
   *   `invalid`（冲突选择不合规），与生成候选相同
   */
  readCandidatePreview(
    partition: TeamCommitPartition,
    sourceRef: string,
    resolutions: readonly TeamResolution[]
  ): Promise<TeamCandidatePreview>;
};

/**
 * 候选的预览（{@link TeamHookReads.readCandidatePreview}）：共同起点与两个头、没有被选择覆盖的冲突、检查发现、结果相对主干头的增量与摘要指纹。
 *
 * @public
 */
export interface TeamCandidatePreview {
  /** 共同起点 B */
  readonly base: string;
  /** 来源头 S */
  readonly source: string;
  /** 主干头 T */
  readonly target: string;
  readonly conflicts: readonly TeamConflict[];
  readonly findings: readonly TeamCheckFinding[];
  readonly delta: TeamRecordDelta;
  readonly digest: string;
}

/**
 * 每个钩子都拿到的上下文。
 *
 * @public
 */
export interface TeamHookContext<X> {
  /** 绑定在这个事务上的应用存储：除 `afterCommand` 之外都是只读的 */
  readonly app: X;
  /** 同一个事务里的平台读法 */
  readonly reads: TeamHookReads;
  readonly partition: TeamCommitPartition;
  /** 调用者（本地验签得到的 `sub`） */
  readonly userId: string;
  /** 命令的当前时刻（毫秒） */
  readonly now: number;
  /**
   * 这一条命令（同一个事务）里各钩子共用的暂存（Admin ADMIN-US-290 阶段 E2 的平台后续 P6）：`beforeUpload` / `beforeCommand` 记下的，
   * 之后的钩子与 `afterCommand` 读得到。每条命令一份新的，不跨命令、不跨事务；平台不读也不写它
   */
  readonly memo: Map<string, unknown>;
}

/**
 * `beforeUpload` 的上下文：在引用的咨询锁之下读到的目标引用与登记的主干。
 *
 * @public
 */
export interface TeamUploadHookContext<X> extends TeamHookContext<X> {
  readonly operationId: string;
  /** 解析过的上传（带 `meta`） */
  readonly command: TeamCommitUploadCommand;
  /** 目标引用此刻的状态；还不存在为 `null` */
  readonly current: TeamCommitRefState | null;
  /** 分区登记的主干名；没登记工作台为 `null` */
  readonly trunk: string | null;
}

/**
 * PR 钩子（建与重开之前、掌舵人、回避名单、合并阻塞）的上下文。
 *
 * @public
 */
export interface TeamPullHookContext<X> extends TeamHookContext<X> {
  /** 读 PR（`GET pulls/:id`）时为 `null` */
  readonly operationId: string | null;
  readonly caller: TeamMemberState;
  readonly workbench: TeamStoredWorkbench;
  /**
   * 读一批用户的有效成员状态：与平台读审核者同一种做法，在团队行之下以 `FOR SHARE` 锁住这些成员行。
   *
   * @param userIds - 用户
   * @returns 有效成员，以用户标识为键
   */
  members(userIds: readonly string[]): Promise<ReadonlyMap<string, TeamMemberState>>;
}

/**
 * `afterCommand` 的上下文：应用存储可写。
 *
 * @public
 */
export interface TeamCommandHookContext<X> extends TeamHookContext<X> {
  readonly operationId: string;
  /** 调用者的成员状态；上传为 `null`（上传不锁团队行） */
  readonly caller: TeamMemberState | null;
}

/**
 * `beforeReplay` 的上下文。
 *
 * @public
 */
export interface TeamReplayHookContext<X> extends TeamHookContext<X> {
  readonly operationId: string;
  /** 调用者的成员状态；上传为 `null` */
  readonly caller: TeamMemberState | null;
}

/**
 * 开一个 PR：新建（带请求里的 `meta`，不带为 `null`）或重开。
 *
 * @public
 */
export type TeamPullOpening =
  | {
      readonly kind: 'create';
      readonly sourceRef: string;
      /** 来源引用此刻的头 */
      readonly sourceHead: string;
      readonly title: string;
      readonly meta: TeamJsonObject | null;
    }
  | { readonly kind: 'reopen'; readonly pull: TeamPull };

/**
 * 交给 `mergeBlockers` 的平台状态：当前候选、是否仍是当前的、审核记录与聚合、平台自己的阻塞原因。
 *
 * @public
 */
export interface TeamPullStatusView {
  readonly candidate: TeamCandidate | null;
  readonly current: boolean;
  readonly reviews: readonly TeamReview[];
  readonly aggregate: TeamReviewAggregate;
  readonly blockers: readonly TeamMergeBlocker[];
}

/**
 * `reviewInbox` 按需求取到的一个打开着的 PR：与读 PR 同一份推导（装了扩展时掌舵人、回避名单与合并阻塞一并计入）。
 *
 * @public
 */
export interface TeamReviewInboxEntry {
  /** 这个打开着的 PR */
  readonly pull: TeamPull;
  /** 当前候选、是否仍是当前的、审核记录与聚合、阻塞原因（与读 PR 的 `blockers` 相同：扩展给了合并阻塞时以 `extension` 结尾） */
  readonly status: TeamPullStatusView;
  /** 回避名单（不能批准与撤销、批准不计数的人）：平台的与扩展的 `excludedReviewers`、掌舵人合在一起 */
  readonly excluded: readonly string[];
  /** 调用者在这个 PR 上有一份还算数的批准（针对当前候选，或保留已有批准时批准归属相同的旧候选） */
  readonly approved: boolean;
  /** 调用者此刻在这个 PR 上的入口，与读 PR 的 `viewer.can` 同一推导 */
  readonly can: TeamPullEntries;
}

/**
 * 写命令的名字。
 *
 * @public
 */
export type TeamCommandName =
  | 'upload'
  | 'schema'
  | 'policy'
  | 'create'
  | 'candidate'
  | 'review'
  | 'merge'
  | 'close'
  | 'reopen'
  | 'submit'
  | 'merge_branch'
  | 'approve_merge'
  | 'auto_merge'
  | 'edit'
  | 'draft'
  | 'retarget'
  | 'ready';

/**
 * 审核中推送（US-339）：打开了「审核中推送当场重算」的命令入口上，上传推进了一个打开着、不是草稿的 PR 的来源引用，在上传的同一个
 * 事务里不带冲突选择重算了候选（有冲突也生成）。上传事件的 `regenerated` 带着它，扩展据它写「有新版本」之类的通知。
 *
 * @public
 */
export interface TeamPushRegeneration {
  /** 重算之前的 PR */
  readonly before: TeamPull;
  /** 重算之后的 PR：指向新候选、修订号加一、自动合并已关闭 */
  readonly pull: TeamPull;
  /** 之前的当前候选；还没有候选时为 `null` */
  readonly previous: TeamCandidate | null;
  /** 新候选：生成者是上传者，没有冲突选择 */
  readonly candidate: TeamCandidate;
  /**
   * 已批准的审核者：最新结论是批准、且批准的是之前的当前候选（开了「保留已有批准」时也算批准归属与它相同的旧候选）的审核者，
   * 按接受的先后；他们的批准随新候选不再计数。不核对此刻的成员资格（上传不锁这些成员行），收件人由扩展自己过滤
   */
  readonly approvedBy: readonly string[];
  /** 被关掉的自动合并；之前没开启为 `null` */
  readonly autoMerge: TeamAutoMerge | null;
  /** 新候选的结果相对主干头的增量 */
  readonly delta: TeamRecordDelta;
  /** 共同起点之后到新来源头的任务提交 */
  readonly sideCommitIds: readonly string[];
}

/**
 * 交给 `afterCommand` 的事件：命令的输入、写之前的状态与结果。开放的联合，之后的平台故事会加成员。组合命令（US-338：一步送审、
 * 一键合并、批准并合并）是一条命令、一次 `afterCommand`，`steps` 依次带着它执行的单步的事件。US-339 加了改标题与描述、转草稿或
 * 待审核与改指来源三条命令，上传事件在审核中推送重算了候选时多带 `regenerated`。
 *
 * @public
 */
export type TeamCommandEvent =
  | {
      readonly command: 'upload';
      readonly input: TeamCommitUploadCommand;
      /** 上传之前的引用；新引用为 `null` */
      readonly previous: TeamCommitRefState | null;
      /** 这次新写入的提交（服务端已有的不在其中） */
      readonly fresh: readonly CommitExchangeRecord[];
      readonly result: TeamCommitReceipt;
      /** 审核中推送重算了候选（US-339）；没有重算时不出现 */
      readonly regenerated?: TeamPushRegeneration;
    }
  | { readonly command: 'create'; readonly input: TeamPullCreateCommand; readonly result: TeamPull }
  | {
      readonly command: 'candidate';
      readonly before: TeamPull;
      /** 之前的当前候选；第一次生成为 `null` */
      readonly previous: TeamCandidate | null;
      readonly input: TeamCandidateCommand;
      /** 合并结果相对主干头的增量 */
      readonly delta: TeamRecordDelta;
      /** 共同起点之后到来源头的任务提交 */
      readonly sideCommitIds: readonly string[];
      readonly result: TeamCandidate;
    }
  | {
      readonly command: 'review';
      readonly pull: TeamPull;
      readonly input: TeamReviewCommand;
      readonly result: TeamReview;
      /** 记下这条审核之后的聚合 */
      readonly aggregate: TeamReviewAggregate;
      /**
       * 这份批准之后的自动合并（US-338）：合并了（带合并这一步的事件，合并人是开启者），或复核不过、已清掉开启状态。PR 没开启自动合并、
       * 或条件不全而保留开启状态时不出现
       */
      readonly autoMerge?:
        | { readonly outcome: 'merged'; readonly merge: Extract<TeamCommandEvent, { readonly command: 'merge' }> }
        | { readonly outcome: 'lapsed'; readonly lapse: TeamAutoMergeLapse };
    }
  | {
      readonly command: 'merge';
      readonly before: TeamPull;
      readonly candidate: TeamCandidate;
      readonly delta: TeamRecordDelta;
      readonly sideCommitIds: readonly string[];
      /** 主干内容的改动：与平台写进主干内容的完全相同 */
      readonly records: { readonly upserts: readonly TeamRecord[]; readonly deletes: readonly TeamRecordKey[] };
      readonly result: TeamMergeReceipt;
    }
  | { readonly command: 'close' | 'reopen'; readonly before: TeamPull; readonly result: TeamPull }
  | {
      readonly command: 'submit';
      readonly input: TeamSubmitCommand;
      /** 依次执行的单步：建 PR、生成候选，形状与单条命令的事件相同（US-338） */
      readonly steps: readonly TeamCommandEvent[];
      readonly result: TeamSubmitResult;
    }
  | {
      readonly command: 'ready';
      readonly input: TeamPullReadyCommand;
      /** 依次执行的单步：按需重开、改标题与描述、取消草稿，最后生成候选（Admin ADMIN-US-290 阶段 E2 的平台后续 P7） */
      readonly steps: readonly TeamCommandEvent[];
      readonly result: TeamSubmitResult;
    }
  | {
      readonly command: 'merge_branch';
      readonly input: TeamSubmitCommand;
      /** 依次执行的单步：建 PR、生成候选、合并（US-338） */
      readonly steps: readonly TeamCommandEvent[];
      readonly result: TeamMergeBranchResult;
    }
  | {
      readonly command: 'approve_merge';
      readonly input: TeamApproveMergeCommand;
      /** 依次执行的单步：批准、合并（US-338） */
      readonly steps: readonly TeamCommandEvent[];
      readonly result: TeamApproveMergeResult;
    }
  | {
      readonly command: 'auto_merge';
      readonly before: TeamPull;
      readonly input: TeamAutoMergeCommand;
      readonly result: TeamPull;
    }
  | {
      readonly command: 'edit';
      readonly before: TeamPull;
      readonly input: TeamPullEditCommand;
      readonly result: TeamPull;
    }
  | {
      readonly command: 'draft';
      readonly before: TeamPull;
      readonly input: TeamPullDraftCommand;
      readonly result: TeamPull;
    }
  | {
      readonly command: 'retarget';
      readonly before: TeamPull;
      readonly input: TeamPullRetargetCommand;
      /** 改指之后的 PR：新的来源、没有当前候选、自动合并已关闭 */
      readonly result: TeamPull;
    }
  | { readonly command: 'policy'; readonly before: TeamStoredWorkbench; readonly result: TeamWorkbench }
  | { readonly command: 'schema'; readonly before: TeamStoredWorkbench | null; readonly result: TeamWorkbench };

/**
 * 团队频道通知的类别与标识。
 *
 * @public
 */
export interface TeamAnnounce {
  readonly kinds: readonly string[];
  readonly ids: readonly string[];
}

/**
 * `afterCommand` 交回的效果。
 *
 * @public
 */
export interface TeamCommandEffects {
  /** 成为结果的 `extension` 并随回执保存（至多 64 KiB） */
  readonly output?: TeamJsonObject;
  /** 并进这条命令唯一的一次团队频道通知（平台的类别与标识在前）；上传不收 */
  readonly announce?: TeamAnnounce;
}

/**
 * 交给 `beforeReplay` 的重放：命令、请求与当时的回执。
 *
 * @public
 */
export type TeamReplayEvent =
  | {
      readonly command: 'upload';
      readonly input: TeamCommitUploadCommand;
      /** 目标引用此刻的状态 */
      readonly current: TeamCommitRefState | null;
      readonly stored: TeamWithExtension<TeamCommitReceipt>;
    }
  | {
      readonly command: Exclude<TeamCommandName, 'upload'>;
      /** PR 标识；工作台与建 PR 为空串 */
      readonly target: string;
      readonly input: object;
      readonly stored: unknown;
    };

/**
 * 扩展能用的错误码：`unauthenticated`、`idempotency`、`internal`、`diverged`（`details.head` 的约定属于平台）与 `unavailable`
 * （只有可重试的数据库错误产生它）是平台保留的。
 *
 * @public
 */
export type TeamExtensionErrorCode = Exclude<
  TeamCommitErrorCode,
  'unauthenticated' | 'idempotency' | 'internal' | 'diverged' | 'unavailable'
>;

/**
 * 交给 `beforeCommand` 的写命令（上传除外，上传有 `beforeUpload`）：命令名、目标（PR 标识；工作台的命令与建 PR、一步送审、一键合并为
 * 空串）与解析过的请求体（带 `operationId`，带了 `meta` 的带着它）。
 *
 * @public
 */
export interface TeamCommandRequest {
  readonly command: Exclude<TeamCommandName, 'upload'>;
  readonly target: string;
  readonly input: { readonly operationId: string } & Readonly<Record<string, unknown>>;
}

/**
 * 钩子的名字。
 *
 * @public
 */
export type TeamHookName =
  | 'beforeUpload'
  | 'beforeOpenPull'
  | 'pullSteward'
  | 'excludedReviewers'
  | 'mergeBlockers'
  | 'reviewInbox'
  | 'beforeReplay'
  | 'beforeCommand'
  | 'afterCommand'
  | 'mapError'
  | 'refineRefusal'
  | 'mergeMessage';

/**
 * 命令入口的事务内扩展（US-334）：应用的规则在平台的同一个事务、同一把锁之下裁决。
 *
 * @remarks
 * - 钩子只在新请求上运行：回执在第一个钩子之前读，重发不会再运行它们（`beforeReplay` 除外）。
 * - 检查、推导与重放钩子拿到只读的应用存储；`afterCommand` 是唯一写的钩子，在平台的最后一次写入之后、通知与回执之前运行，
 *   抛错即整笔回滚。
 * - 拒绝用 {@link teamExtensionError}：错误码不能是平台保留的，`details.problem` 带 `ext:` 前缀；不合规的错误与交回值都当作扩展的
 *   编程错误（{@link TeamExtensionFault}，回 500）。
 *
 * @public
 */
export interface TeamServerExtension<X = void> {
  /** 拒绝一次上传。只读。在引用锁、回执查找与主干种子检查之后、`diverged` 之前运行 */
  readonly beforeUpload?: (context: TeamUploadHookContext<X>) => Promise<void>;
  /** 拒绝开 PR（新建与重开）。只读。在 `pull_exists` 之前运行 */
  readonly beforeOpenPull?: (context: TeamPullHookContext<X>, opening: TeamPullOpening) => Promise<void>;
  /** 谁掌舵（生成候选、关闭、重开），代替 PR 作者；仍要 edit。掌舵人也不能审核。只读 */
  readonly pullSteward?: (context: TeamPullHookContext<X>, pull: TeamPull) => Promise<string>;
  /** 另外不能批准、要求修改与撤销的成员，他们的批准也不计数。只读 */
  readonly excludedReviewers?: (
    context: TeamPullHookContext<X>,
    pull: TeamPull,
    candidate: TeamCandidate | null
  ) => Promise<readonly string[]>;
  /** 另外的合并阻塞。只对打开着的 PR、在合并与读 PR 时调用。只读 */
  readonly mergeBlockers?: (
    context: TeamPullHookContext<X>,
    pull: TeamPull,
    status: TeamPullStatusView
  ) => Promise<readonly TeamExtensionBlocker[]>;
  /**
   * 谁在审核收件箱里（Admin ADMIN-US-290 阶段 E2 的平台后续 P11）：`GET inbox` 拿到调用者（`context.caller`）、分区里全部打开着的 PR
   * （含草稿）与一个按需求的推导 `inspect`（交一个给出的 PR、取回平台对它的推导，见 {@link TeamReviewInboxEntry}，同一个 PR 只推导一次），
   * 交回收件箱里的 PR 标识；应用可以经 `context.app` 读自己的附表。推导要逐个读存储，所以先用 PR 自带的字段与调用者的权限筛、
   * 用得上才 `inspect`（没有资格的成员一个都不必推导）。结果仍按平台列表的顺序、每条带调用者的入口（平台会为交回的 PR 补推导），与钩子交回的顺序无关；
   * 交回的不是数组、含不是字符串的、重复的、或不在给出的 PR 里的，即 {@link TeamExtensionFault}（`reviewInbox`）。不装这个钩子时收件箱是平台的口径：
   * 调用者带 review、此刻能批准、尚未批准的 PR；装了之后平台的口径不再起作用（没有 review 的成员也交给钩子裁决）。没有打开着的 PR 时不调。只读
   */
  readonly reviewInbox?: (
    context: TeamPullHookContext<X>,
    pulls: readonly TeamPull[],
    inspect: (pull: TeamPull) => Promise<TeamReviewInboxEntry>
  ) => Promise<readonly string[]>;
  /** 平台的调用者与指纹核对通过之后，再确认一次重放的授权。只读，可以拒绝 */
  readonly beforeReplay?: (context: TeamReplayHookContext<X>, replay: TeamReplayEvent) => Promise<void>;
  /**
   * 写命令（上传除外）在团队行锁、调用者核对与回执查找之后、平台的第一次写入之前（Admin ADMIN-US-290 阶段 E2 的平台后续 P6）：拿到命令
   * 名、目标与解析过的请求，可以先按应用的规则拒绝（什么都不写），可以把命令之前的状态记进 `memo` 留给 `afterCommand`。只读；重放不调它
   */
  readonly beforeCommand?: (context: TeamCommandHookContext<X>, request: TeamCommandRequest) => Promise<void>;
  /** 唯一写的钩子：平台全部写完之后、通知与回执之前运行；抛错整笔回滚 */
  readonly afterCommand?: (
    context: TeamCommandHookContext<X>,
    event: TeamCommandEvent
  ) => Promise<TeamCommandEffects | void>;
  /** 纯函数、同步：回滚之后，把不是 TeamCommitError、也不是平台可重试的错误映射成带类型的错误或 `transient` */
  readonly mapError?: (error: unknown) => TeamCommitError | 'transient' | null;
  /**
   * 纯函数、同步（Admin ADMIN-US-290 阶段 E2 的平台后续 P8）：一条写命令以 {@link TeamCommitError} 失败、事务回滚之后，拿到这条命令的
   * `memo`（`beforeUpload` / `beforeCommand` 记下的命令之前的状态），可以换成带应用自己的说明与详情的错误（码仍是平台的）。交回的不是
   * {@link TeamCommitError}（或抛错）即 {@link TeamExtensionFault}（`refineRefusal`）。不认识的原样交回。在第一个钩子之前就拒绝的（成员资格、
   * 终态的来源、幂等键）`memo` 是空的，`command` 说明是哪条命令
   */
  readonly refineRefusal?: (
    error: TeamCommitError,
    memo: ReadonlyMap<string, unknown>,
    command: TeamCommandName
  ) => TeamCommitError;
  /**
   * 纯函数、同步（Admin ADMIN-US-290 阶段 C 的平台后续 P3）：合并提交的说明。合并、一键合并、批准并合并与自动合并都经同一个合并
   * 步骤，双父合并与压缩合并都用它，拿到的是合并之前的 PR（副本）。交回的要是 1～10000 个字符、不是空白、不含 NUL 的文本，否则
   * （或抛错）即 {@link TeamExtensionFault}（`mergeMessage`）、整笔回滚。不给时说明是 `合并数据 PR：<标题>`
   */
  readonly mergeMessage?: (pull: TeamPull) => string;
}

/**
 * 扩展的编程错误（US-334）：钩子抛了平台保留的错误码或不带 `ext:` 前缀的拒绝、交回值不合规、在只读的应用存储上写入或加锁、
 * `mapError` 自己出错。它是普通的 `Error`：命令入口回 500 `internal` 并交给 `onError`（`cause` 是原错误或交回的值）。
 *
 * @public
 */
export class TeamExtensionFault extends Error {
  /** 出错的钩子 */
  readonly hook: TeamHookName;

  /**
   * @param hook - 出错的钩子
   * @param message - 说明
   * @param options - `cause`：原错误或不合规的交回值
   */
  constructor(hook: TeamHookName, message: string, options: { readonly cause: unknown }) {
    super(message, { cause: options.cause });
    this.name = 'TeamExtensionFault';
    this.hook = hook;
  }
}

/**
 * 造一个扩展的拒绝：`details` 加上 `problem`。钩子与 `mapError` 都用它，客户端据 `problem` 的 `ext:` 前缀分清是应用的拒绝。
 *
 * @param code - 错误码（不能是平台保留的）
 * @param problem - `ext:` 加小写字母开头的至多 63 位小写字母、数字与下划线
 * @param message - 说明
 * @param details - 别的细节
 * @returns 错误
 *
 * @example
 * ```ts
 * throw teamExtensionError('forbidden', 'ext:not_branch_owner', '只有分支的所有者能推送', { ref: command.ref });
 * ```
 *
 * @public
 */
export function teamExtensionError(
  code: TeamExtensionErrorCode,
  problem: `ext:${string}`,
  message: string,
  details: TeamJsonObject = {}
): TeamCommitError {
  return new TeamCommitError(code, message, { ...details, problem });
}

/** 扩展的问题名与阻塞原因：`ext:` 加小写字母开头的至多 63 位。 */
const extensionName = /^ext:[a-z][a-z0-9_]{0,62}$/;
const reservedCodes: ReadonlySet<TeamCommitErrorCode> = new Set([
  'unauthenticated',
  'idempotency',
  'internal',
  'diverged',
  'unavailable'
]);

/** 扩展的拒绝合不合规：错误码不是保留的，`details.problem` 带 `ext:` 前缀。 */
function isRefusal(error: TeamCommitError): boolean {
  const problem = error.details['problem'];
  return !reservedCodes.has(error.code) && typeof problem === 'string' && extensionName.test(problem);
}

/** 钩子抛的错误归类：合规的拒绝原样，不合规的与只读违例是编程错误，其余原样（回滚之后交给 `mapError`）。 */
function hookFailure(hook: TeamHookName, error: unknown): unknown {
  if (error instanceof TeamCommitError)
    return isRefusal(error) ? error : new TeamExtensionFault(hook, `扩展的 ${hook} 抛了不合规的错误`, { cause: error });
  if (error instanceof TeamReadOnlyViolation)
    return new TeamExtensionFault(hook, `扩展的 ${hook} 在只读的应用存储上写入或加锁`, { cause: error });
  return error;
}

/**
 * 调一个钩子，抛错按 {@link hookFailure} 归类。
 *
 * @param hook - 钩子名
 * @param run - 调用
 * @returns 钩子的结果
 */
export async function callHook<T>(hook: TeamHookName, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw hookFailure(hook, error);
  }
}

/** `mapError` 的结果归类。 */
function mappedOf(mapped: TeamCommitError | 'transient' | null, error: unknown): unknown {
  if (mapped === null) return error;
  const sqlstate = sqlstateOf(error);
  if (mapped === 'transient') {
    if (sqlstate?.startsWith('23')) return unavailableOf(sqlstate);
    return new TeamExtensionFault('mapError', 'mapError 只能把约束错误（SQLSTATE 23 类）映射成 transient', {
      cause: error
    });
  }
  if (!(mapped instanceof TeamCommitError) || !isRefusal(mapped))
    return new TeamExtensionFault('mapError', 'mapError 交回了不合规的错误', { cause: error });
  mapped.cause ??= error;
  return mapped;
}

/**
 * 回滚之后的错误归类：TeamCommitError 与 {@link TeamExtensionFault} 原样；平台的可重试错误一律 `unavailable`（`mapError` 改不了）；
 * 其余交给 `mapError`——给拒绝即用它（`cause` 是原错误），`transient` 只对约束错误成立，`null` 或没有 `mapError` 交回原错误（500）。
 *
 * @param error - 事务抛出的错误
 * @param mapError - 扩展的 `mapError`
 * @returns 归类之后的错误
 */
export function classifiedError(error: unknown, mapError: TeamServerExtension<unknown>['mapError']): unknown {
  if (error instanceof TeamCommitError || error instanceof TeamExtensionFault) return error;
  if (isPlatformTransient(error)) return unavailableOf(sqlstateOf(error));
  if (mapError === undefined) return error;
  try {
    return mappedOf(mapError(error) ?? null, error);
  } catch (thrown) {
    return new TeamExtensionFault('mapError', 'mapError 抛错', { cause: thrown });
  }
}

/**
 * 在一个事务里执行一条命令；装了扩展时，抛出的错误按 {@link classifiedError} 归类。
 *
 * @param database - 数据库
 * @param extension - 扩展；不装时与 `database.transaction(work)` 相同
 * @param work - 事务体
 * @returns 事务体的结果
 */
export async function runExtended<X, T>(
  database: TeamPullDatabase<X>,
  extension: TeamServerExtension<X> | undefined,
  work: (store: TeamPullStore, app: TeamAppBinding<X>) => Promise<T>,
  refusal?: { readonly memo: ReadonlyMap<string, unknown>; readonly command: TeamCommandName }
): Promise<T> {
  if (extension === undefined) return database.transaction(work);
  try {
    return await database.transaction(work);
  } catch (error) {
    const classified = classifiedError(error, extension.mapError);
    throw refusal === undefined ? classified : refinedRefusal(classified, extension.refineRefusal, refusal);
  }
}

/** 回滚之后把这条命令的平台错误交给扩展的 `refineRefusal`（P8）；别的错误与没有这个钩子时原样交回。 */
function refinedRefusal(
  error: unknown,
  hook: TeamServerExtension<unknown>['refineRefusal'],
  refusal: { readonly memo: ReadonlyMap<string, unknown>; readonly command: TeamCommandName }
): unknown {
  if (hook === undefined || !(error instanceof TeamCommitError)) return error;
  let refined: unknown;
  try {
    refined = hook(error, refusal.memo, refusal.command);
  } catch (cause) {
    return new TeamExtensionFault('refineRefusal', 'refineRefusal 抛错', { cause });
  }
  if (!(refined instanceof TeamCommitError))
    return new TeamExtensionFault('refineRefusal', '扩展的 refineRefusal 交回的错误不合规', { cause: refined });
  return refined;
}

/** 交回值不合规即扩展的编程错误。 */
function demandShape(condition: boolean, hook: TeamHookName, what: string, value: unknown): asserts condition {
  if (!condition) throw new TeamExtensionFault(hook, `扩展的 ${hook} 交回的${what}不合规`, { cause: value });
}

/** 合并提交的说明至多的字符数（ADMIN-US-290 P3，与 PR 描述的上限相同）。 */
const mergeMessageLimit = 10_000;

const isMergeMessage = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim().length > 0 &&
  value.length <= mergeMessageLimit &&
  !value.includes('\u0000');

/**
 * 合并提交的说明（ADMIN-US-290 P3）：扩展给了 `mergeMessage` 就用它（交给它 PR 的副本，交回不合规或抛错即
 * {@link TeamExtensionFault}），否则是 `合并数据 PR：<标题>`。
 *
 * @param hook - 扩展的 `mergeMessage`；不装扩展或没有这个钩子为 `undefined`
 * @param pull - 合并之前的 PR
 * @returns 说明
 */
export function mergeMessageOf(hook: TeamServerExtension<unknown>['mergeMessage'], pull: TeamPull): string {
  if (hook === undefined) return `合并数据 PR：${pull.title}`;
  let message: unknown;
  try {
    message = hook(structuredClone(pull));
  } catch (error) {
    throw new TeamExtensionFault('mergeMessage', 'mergeMessage 抛错', { cause: error });
  }
  demandShape(isMergeMessage(message), 'mergeMessage', '合并说明', message);
  return message;
}

/** 用户标识、通知的类别与标识：1～128 位，不含 NUL。 */
const isToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('\u0000');
const tokensWithin = (value: unknown, limit: number): value is string[] =>
  Array.isArray(value) && value.length <= limit && value.every(isToken);

/** 回避名单至多的人数。 */
const excludedLimit = 10_000;
/** 阻塞的规范化 JSON 至多的字节数。 */
const blockersLimit = 65_536;

/**
 * 校验掌舵人。
 *
 * @param value - `pullSteward` 交回的值
 * @returns 用户标识
 */
export function stewardFrom(value: unknown): string {
  demandShape(isToken(value), 'pullSteward', '掌舵人', value);
  return value;
}

/**
 * 校验回避名单。
 *
 * @param value - `excludedReviewers` 交回的值
 * @returns 用户标识
 */
export function excludedFrom(value: unknown): readonly string[] {
  demandShape(tokensWithin(value, excludedLimit), 'excludedReviewers', '回避名单', value);
  return value;
}

/**
 * 校验收件箱：标识都是字符串、不重复、都在给出的 PR 里。
 *
 * @param value - `reviewInbox` 交回的值
 * @param offered - 交给钩子的 PR 标识
 * @returns 收件箱里的 PR 标识
 */
export function inboxFrom(value: unknown, offered: ReadonlySet<string>): ReadonlySet<string> {
  const ids = Array.isArray(value) ? (value as unknown[]) : null;
  const listed = new Set<unknown>(ids);
  const ok = ids !== null && listed.size === ids.length && ids.every(id => typeof id === 'string' && offered.has(id));
  demandShape(ok, 'reviewInbox', '收件箱', value);
  return listed as ReadonlySet<string>;
}

const hasExactly = (value: TeamJsonObject, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

const isBlocker = (value: unknown): value is TeamExtensionBlocker =>
  isTeamJsonObject(value) &&
  hasExactly(value, ['reason', 'details']) &&
  typeof value['reason'] === 'string' &&
  extensionName.test(value['reason']) &&
  isTeamJsonObject(value['details']);

/**
 * 校验合并阻塞。
 *
 * @param value - `mergeBlockers` 交回的值
 * @returns 阻塞
 */
export function blockersFrom(value: unknown): readonly TeamExtensionBlocker[] {
  demandShape(Array.isArray(value) && value.every(isBlocker), 'mergeBlockers', '阻塞', value);
  const blockers = value as TeamExtensionBlocker[];
  const unique = new Set(blockers.map(blocker => blocker.reason)).size === blockers.length;
  demandShape(unique && teamJsonBytes(blockers) <= blockersLimit, 'mergeBlockers', '阻塞', value);
  return blockers;
}

const isAnnounce = (value: unknown): value is TeamAnnounce =>
  isTeamJsonObject(value) &&
  hasExactly(value, ['kinds', 'ids']) &&
  tokensWithin(value['kinds'], 16) &&
  tokensWithin(value['ids'], 256);

/**
 * 校验 `afterCommand` 交回的效果：`output` 是 JSON 对象、不超过 64 KiB；`announce` 至多 16 个类别、256 个标识；上传不收 `announce`。
 *
 * @param value - `afterCommand` 交回的值
 * @param upload - 是不是上传
 * @returns 效果
 */
export function effectsFrom(value: unknown, upload: boolean): TeamCommandEffects {
  if (value === undefined) return {};
  const record = typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  const keys = record === null ? [] : Object.keys(record);
  demandShape(
    record !== null && keys.every(key => key === 'output' || key === 'announce'),
    'afterCommand',
    '结果',
    value
  );
  const { output, announce } = record as TeamCommandEffects;
  const outputOk =
    output === undefined || (isTeamJsonObject(output) && teamJsonBytes(output) <= teamExtensionOutputLimit);
  demandShape(outputOk, 'afterCommand', ' output', output);
  demandShape(announce === undefined || (!upload && isAnnounce(announce)), 'afterCommand', ' announce', announce);
  return { ...(output === undefined ? {} : { output }), ...(announce === undefined ? {} : { announce }) };
}

/**
 * 合并通知：平台的类别与标识在前，扩展的在后，去重并保持顺序。
 *
 * @param platform - 平台的
 * @param extension - 扩展的
 * @returns 一次通知
 */
export const mergeAnnounce = (platform: TeamAnnounce, extension: TeamAnnounce | undefined): TeamAnnounce => ({
  kinds: [...new Set([...platform.kinds, ...(extension?.kinds ?? [])])],
  ids: [...new Set([...platform.ids, ...(extension?.ids ?? [])])]
});

/**
 * 钩子拿到的平台读法：每个结果都是副本，钩子改了也碰不到平台的状态。
 *
 * @param store - 事务里的平台存储
 * @returns 只读的读法
 */
export function hookReadsOf(store: TeamPullStore): TeamHookReads {
  const copy = <T>(value: Promise<T>): Promise<T> => value.then(result => structuredClone(result));
  return {
    readTrunk: partition => copy(store.readTrunk(partition)),
    readWorkbench: partition => copy(store.readWorkbench(partition)),
    readHead: (partition, ref) => copy(store.readHead(partition, ref)),
    readCommits: (partition, ids) => copy(store.readCommits(partition, ids)),
    readCommitRecords: (partition, ids) => copy(store.readCommitRecords(partition, ids)),
    readTaskChain: (partition, head, limit) => copy(store.readTaskChain(partition, head, limit)),
    readMainlineAfter: (partition, seq) => copy(store.readMainlineAfter(partition, seq)),
    readRecords: (partition, keys) => copy(store.readRecords(partition, keys)),
    findRecords: (partition, entity, field, values, type) =>
      copy(store.findRecords(partition, entity, field, values, type)),
    openPullOf: (partition, sourceRef) => copy(store.openPullOf(partition, sourceRef)),
    listPulls: (partition, limit) => copy(store.listPulls(partition, limit)),
    readCandidates: (partition, ids) => copy(store.readCandidates(partition, ids)),
    readReviews: (partition, pullId) => copy(store.readReviews(partition, pullId)),
    readPull: (partition, pullId) => copy(store.readPull(partition, pullId, false)),
    readCandidatePreview: async (partition, sourceRef, resolutions) => {
      const workbench = await store.readWorkbench(partition);
      demandCommit(workbench, 'state', '这个分区还没有登记工作台', { problem: 'no_workbench' });
      const [source, target] = await Promise.all([
        store.readHead(partition, sourceRef),
        store.readHead(partition, workbench.trunk)
      ]);
      demandCommit(source, 'state', '来源引用不存在', { problem: 'no_source' });
      demandCommit(target, 'state', '主干不存在', { problem: 'no_trunk' });
      const computed = await computeTeamCandidate(store, partition, workbench, { source, target }, resolutions);
      return structuredClone({
        base: computed.base,
        source,
        target,
        conflicts: computed.conflicts,
        findings: computed.findings,
        delta: computed.delta,
        digest: computed.digest
      });
    }
  };
}

/** JSON 值至多嵌套的层数：更深的当作不合规（也挡住循环引用）。 */
const jsonDepthLimit = 64;

const isJsonValue = (value: unknown, depth: number): value is TeamJsonValue => {
  if (depth > jsonDepthLimit) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return !value.includes('\u0000');
  if (Array.isArray(value)) return value.every(item => isJsonValue(item, depth + 1));
  return isJsonObjectAt(value, depth);
};

function isJsonObjectAt(value: unknown, depth: number): value is TeamJsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.entries(value).every(([key, item]) => !key.includes('\u0000') && isJsonValue(item, depth + 1));
}

/**
 * 是不是一个存得进 PostgreSQL jsonb 的 JSON 对象：普通对象，值只有有限的数、字符串、布尔、`null`、数组与普通对象，
 * 键与字符串里没有 NUL。
 */
export const isTeamJsonObject = (value: unknown): value is TeamJsonObject => isJsonObjectAt(value, 0);

/** 规范化 JSON（键排序）的 UTF-8 字节数：上限都按它算，与键序无关（调用方先确认它是 JSON）。 */
export const teamJsonBytes = (value: unknown): number => new TextEncoder().encode(canonicalJson(value)).byteLength;

/**
 * 解析请求体里的 `meta`：JSON 对象、没有 NUL、规范化之后不超过 {@link teamExtensionMetaLimit} 字节。
 *
 * @param value - `JSON.parse` 之后的值
 * @returns 原样的对象
 * @throws {@link TeamCommitError} `invalid`（`details.field` 为 `meta`）
 */
export function parseTeamExtensionMeta(value: unknown): TeamJsonObject {
  if (isTeamJsonObject(value) && teamJsonBytes(value) <= teamExtensionMetaLimit) return value;
  throw new TeamCommitError('invalid', '请求字段不合法', { problem: 'invalid_request', field: 'meta' });
}

/**
 * 请求指纹末尾追加的 `meta`：不带时什么都不加（指纹与扩展点落地之前逐字节相同），带时是它的规范化 JSON（键序不影响指纹）。
 *
 * @param meta - 解析过的 `meta`
 */
export const teamMetaPrint = (meta: TeamJsonObject | null): string[] => (meta === null ? [] : [canonicalJson(meta)]);
