import type { EntityFieldsDescriptor } from '@aiao/rx';
import type { CommitExchangeRecordJson, CommitKind } from '@aiao/rx-plugin-working-tree/exchange';
import type { CompareSummary, OverrideMark } from './overrides.js';
import type { ProtectionLevel } from './protection.js';
import type { Role } from './roles.js';

/** 成员可被授予的全部权限，顺序即界面展示顺序；新成员默认只给查看。 */
export const permissions = ['read', 'edit', 'comment', 'review', 'merge', 'manage'] as const;
/** 单项权限：查看、编辑与提交、评论、审核、合并、成员管理。 */
export type Permission = (typeof permissions)[number];
/**
 * 团队应用的作用域键 `team:<团队 ID>:app:<应用 ID>`（ADMIN-US-224）：团队库的库级作用域（平台 US-039 的 `AiaoRxOptions.access.scope`），
 * 也是服务端 `public.rx_caller_grants()` 交出的那一行的作用域键，两边逐字相同，本机写判定与三端显隐才对得上服务端的授权。
 *
 * @param workspace - 团队与应用
 */
export const teamAccessScope = ({ teamId, appId }: { readonly teamId: string; readonly appId: string }): string =>
  `team:${teamId}:app:${appId}`;
/** 记录字段的取值：文本、数字、布尔，或 null（空值）。 */
export type Value = string | number | boolean | null;
/** 一条受管数据记录：所属实体（数据模式清单里的实体名）与字段取值。 */
export type DataRow = { entity: string; fields: Record<string, Value> };
/** 以记录标识为键的整份数据，是工作树、提交与合并候选的内容。 */
export type Records = Record<string, DataRow>;
/** 已认证的用户身份；`verified` 表示认证提供方已确认该邮箱。 */
export interface Identity {
  id: string;
  email: string;
  verified: boolean;
  /**
   * 部署身份的发布标识（ADMIN-US-246 步骤三）：只由部署命令行（`bootstrap.ts` 的数据模式演练与登记）构造，命令入口从令牌建出的身份
   * 永远没有它。数据模式只由带它的身份登记；`id` 记作 `deploy:<发布标识>`，审计的执行者因此是部署身份，不是任何成员。
   */
  deploy?: string;
}
/** 团队成员及其权限。`generation` 在每次授权变更后递增，用于乐观并发与废止旧审批；`active` 为 false 表示已被移除。 */
export interface Member {
  id: string;
  email: string;
  permissions: Permission[];
  generation: number;
  active: boolean;
}
/**
 * 字段级变更：一次提交里对一条记录的改动，是平台交换格式单元（`CommitChangeUnitContent`）里推导内容要用的六列。
 * - `insert`：`patch` 是整行字段，`inversePatch` 为 null。
 * - `update`：`patch` 只含变更字段的新值，`inversePatch` 含这些字段的旧值；
 *   只出现在 `patch` 里的字段是新增字段（此前不存在），只出现在 `inversePatch` 里的字段是被移除的字段。
 * - `delete`：`patch` 为 null，`inversePatch` 是被删除记录的整行字段。
 * `namespace` 是实体在数据模式清单里所属的命名空间，服务端按清单核对。取值是写下它的那一端的落库形态，协作只解读、不改写。
 */
export interface ChangeSet {
  namespace: string;
  entity: string;
  entityId: string;
  operation: 'insert' | 'update' | 'delete';
  patch: Record<string, Value> | null;
  inversePatch: Record<string, Value> | null;
}
/**
 * 提交里的一个变更单元：平台交换格式的九列（`CommitChangeUnitContent`），即 {@link ChangeSet} 加上单元 ID、所属事务与来源。
 * 三列都原样保存、原样下发，参与内容指纹；推导内容只用 {@link ChangeSet} 那六列。
 * 协作自己产出的提交（客户端整单提交、服务端合并）各是一笔原子写：全部单元共用一个 `unitId`（取提交 ID），
 * `transactionId` 为 null，`origin` 为 `local`。
 */
export interface ChangeUnit extends ChangeSet {
  unitId: string;
  transactionId: string | null;
  origin: 'local' | 'remote_sync';
}
/**
 * 一次提交：平台 working-tree 的交换记录在 JSON 里的形态（`CommitExchangeRecordJson`，`createdAt` 是 `toISOString()` 的串），
 * 上传、存储与下发都是这一种，中间没有第二种格式。`parentIds` 有序，第 0 个是第一父，单元是相对第一父的增量（合并提交也一样）。
 * 协作用到三种 `kind`：任务提交 `normal`（恰好一个父）；服务端的压缩合并也写 `normal`（唯一的父是合并时的主干头，作者是合并人，
 * 版本行另带合并预览标识，ADMIN-US-275），升级前写下的合并版本是 `merge`（第一父是共享头、第二父是任务头），保持原样；
 * 初始化写下的共享分支根 `baseline`（没有父、没有作者、没有单元）。`contentFingerprint` 由平台的
 * `computeCommitExchangeRecordFingerprint()` 计算，覆盖种类、父、消息、作者与单元的落库形态，不覆盖提交 ID 与时间。
 */
export type Commit = Omit<CommitExchangeRecordJson, 'units'> & { readonly units: readonly ChangeUnit[] };
/** 提交的种类（平台 `CommitKind`）：协作只产出 `normal`、`merge` 与 `baseline`。 */
export type { CommitKind };
/**
 * 提交摘要：交换记录的元数据，不含单元与内容指纹；`id` 就是交换记录的 `commitId`。
 * 合并提交另带它依据的候选（`candidateId`，产品附加的元数据，不在交换记录里）：压缩合并版本的种类是 `normal`，
 * 主干上的版本靠它认出（`derive.ts` 的 `onTrunk()`），也经它找回变更请求。提交不可变，客户端可按 ID 长期缓存。
 */
export interface CommitSummary {
  id: string;
  parentIds: string[];
  kind: CommitKind;
  authorId: string | null;
  message: string;
  createdAt: string;
  candidateId?: string;
}
/** 提交的元数据加内容指纹：服务端按提交 ID 去重、核对重传时只读这一部分。 */
export type CommitMeta = CommitSummary & { contentFingerprint: string };
/**
 * 提交的完整内容：元数据、该提交自身的单元（相对第一父，取自变更表），以及该提交时刻的整份记录（由变更推导）。
 * 合并提交的 `changes` 就是这次合并对共享数据的改动；共享分支根没有单元，记录为空。
 */
export interface CommitContent extends CommitSummary {
  changes: ChangeUnit[];
  records: Records;
}
/**
 * 下发接口的一页（只读函数 `admin_commit_exchange`）：`head` 是读取时该分支的头，`commits` 是客户端已知提交之后、
 * 到 `head` 为止需要导入的交换记录（父先于子，最后一个是这一页的头），`more` 表示这一页之后还有。
 */
export interface CommitExchangePage<T = Commit> {
  head: string;
  commits: T[];
  more: boolean;
  /**
   * 从已知版本之后到分支头还要下发的版本数（含本页；第一父链上的版本加合并带进来的侧枝版本，ADMIN-US-239）：首次载入按它算总数。
   * 上一版服务端不返回时缺省
   */
  remaining?: number;
}
/**
 * 提交历史分页的查询，即 `GET .../history` 的参数：共享分支（`branch: 'shared'`）、某个任务分支（`taskId`）
 * 或某个 PR 的来源任务（`prId`），三者恰好取一。任务分支从任务头走到它的共同起点（不含）。
 * `before` 是上一页的 `nextBefore`，从它的父提交接着往前读。
 */
export interface HistoryQuery {
  branch?: 'shared';
  taskId?: string;
  prId?: string;
  before?: string;
  limit?: number;
}
/** 提交历史的一页：`commits` 从新到旧，只含元数据；还有更早的提交时 `nextBefore` 是本页最旧提交的 ID，否则为 null。 */
export interface CommitPage {
  commits: CommitSummary[];
  nextBefore: string | null;
}
/**
 * 任务：已在云端登记的工作分支（D-24：已推送的分支对成员可读）。`base` 是创建时的共享版本（共享分支上的提交，最早是共享分支根），`head`
 * 是已同步到服务端的最新提交（还没有提交时等于 `base`），`originTaskId` 指向另存前的原任务。
 * 接替（ADMIN-US-256，契约 C09）：更新分支以最新主干为起点登记一条新分支，`succeededFrom` 指向被它接替的分支，`originBase` 是第一次更新
 * 之前的起点；两项都在登记时写定、此后不变。`succeededBy` 是被谁接替，只读派生：读取投影与命令加载分支时带出，引擎从不写它。
 * 可变状态（ADMIN-US-253，契约 C09「状态与转换」）：名称、所有者、归档时间、删除时间、状态修订号与最后一次变化，存在分支状态行里（登记行只
 * 追加不变，其中的名称与所有者只表示登记时的值）；改名、归档、恢复与删除各把修订号加一，命令按预期修订号比较。新登记的分支取初始状态：
 * 没有归档、没有删除、修订号 0、从未变化。
 */
export interface Task {
  id: string;
  name: string;
  ownerId: string;
  base: string;
  head: string;
  originTaskId: string | null;
  /** 接替自：被这条分支接替的分支；不是接替出来的为 null */
  succeededFrom: string | null;
  /**
   * 原起点：第一次更新之前的起点（ADMIN-US-256）。接替时由服务端从被接替的分支带过去（它没有时取它的起点），仅在此设备时更新过的分支
   * 在首次推送时声明；从未更新过为 null。供 ADMIN-US-257 计算「覆盖了主干的更新」，本身只存不算
   */
  originBase: string | null;
  /** 被谁接替（只读派生，见上）：没有被接替为 null；没有随分支一起读出时不出现 */
  succeededBy?: string | null;
  /** 归档时间（毫秒，ADMIN-US-253）：没有归档为 null；恢复后回到 null */
  archivedAt: number | null;
  /** 删除时间（毫秒，软删除，ADMIN-US-253）：没有删除为 null；删除不能撤销，版本与审计保留 */
  deletedAt: number | null;
  /** 状态修订号（ADMIN-US-253）：从 0 起，改名、归档、恢复与删除各加一 */
  stateRevision: number;
  /** 状态最后一次变化的时间（毫秒）：从未变化为 null */
  stateChangedAt: number | null;
  /** 状态最后一次变化的操作者：从未变化为 null */
  stateChangedBy: string | null;
  /**
   * 历任所有者（ADMIN-US-254，契约 C05 修订第 ① 项第二类）：登记时是所有者本人，每次接收移交追加接收方，只增不减；接替时并入被接替分支
   * 的名单（ADMIN-US-257）。名单上的人不能审核这条分支的变更请求
   */
  pastOwners: string[];
  /**
   * 版本作者（ADMIN-US-254，C05 修订第 ① 项第三类）：分支在起点之后的版本（含另存时带来的原分支版本）的作者，上传时追加调用者，另存与
   * 接替时并入原分支的名单（ADMIN-US-257），只增不减
   */
  versionAuthors: string[];
  /** 尚未答复的移交（ADMIN-US-254）：没有时为 null；接收、拒绝或撤回后回到 null，状态修订号随之加一 */
  transfer: TaskTransfer | null;
}
/**
 * 一条尚未答复的移交（ADMIN-US-254，契约 C09「移交」）：接收方、发起人与发起时间。接收之前所有者不变。接收方失去查看权或编辑权、被停用，
 * 或分支被合并、删除、接替之后，移交作废（`transfer.ts` 的 `transferState()` 按此刻的状态判定，不另写一次变化）。
 */
export interface TaskTransfer {
  toId: string;
  byId: string;
  at: number;
}
/** 审批阶段：所需批准人数、限定审核人（空表示所有审核者）与前置阶段（`after`，空表示可与其他阶段并行）。 */
export interface Stage {
  id: string;
  name: string;
  minimum: number;
  reviewers: string[];
  after: string[];
}
/** 审批策略：版本号与有序阶段；没有阶段表示免审批，但检查、冲突与阻塞意见仍然生效。 */
export interface Policy {
  version: number;
  stages: Stage[];
  /** 主干前进且净变更一致时沿用批准。未配置时关闭。 */
  keepApprovals?: boolean;
}
/** 数据 PR：把任务的提交合并进共享分支的申请。`revision` 在每次状态变更后递增，`candidateId` 指向当前合并候选。 */
export interface PullRequest {
  id: string;
  taskId: string;
  authorId: string;
  title: string;
  description: string;
  target: 'shared';
  status: 'draft' | 'review' | 'closed' | 'merged';
  revision: number;
  candidateId: string | null;
  subscribers: string[];
  /** 通过后自动合并（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：开启者、开启时他的授权代次与来源分支头；没有开启时为 null */
  autoMerge: AutoMerge | null;
}
/**
 * 变更请求上开启的「通过后自动合并」（ADMIN-US-263）：开启者、开启时他的授权代次与开启时的来源分支头。最后一个批准到位时服务端先复核
 * 开启者仍是有效成员、持有合并权、授权代次未变，来源分支头未变，才以开启者的身份合并（`server/governance.ts`）。
 */
export interface AutoMerge {
  by: string;
  generation: number;
  source: string;
}
/**
 * 自动合并失效或被关闭的原因（ADMIN-US-263，「自动合并已失效」通知与审计）：`permission` 开启者在批准到位时已失去合并权（或授权代次变了、
 * 不再是有效成员），`source-updated` 来源有新版本，`withdrawn` 被撤回，`closed` 被关闭，`disabled` 被他人关闭。
 */
export type AutoMergeLapse = 'permission' | 'source-updated' | 'withdrawn' | 'closed' | 'disabled';
/** 自动合并失效的原因，见 {@link AutoMergeLapse}。 */
export const autoMergeLapses: readonly AutoMergeLapse[] = Object.freeze([
  'permission',
  'source-updated',
  'withdrawn',
  'closed',
  'disabled'
]);
/**
 * 对一个冲突的处理。`key` 是冲突位置（`记录/字段` 或 `记录/$record`）；
 * 选择自定义时必须带 `value`，其中 null 表示删除整条记录或清空字段。
 */
export interface Resolution {
  key: string;
  choice: 'source' | 'target' | 'custom';
  value?: Value | DataRow;
}
/** 三方合并中无法自动合并的位置，附带起点、来源与目标三方的取值（undefined 表示该方不存在）。 */
export interface Conflict {
  key: string;
  recordId: string;
  field: string | null;
  base: Value | DataRow | undefined;
  source: Value | DataRow | undefined;
  target: Value | DataRow | undefined;
}
/** 最终结果检查发现的一处问题：记录、字段与中文提示（客户端经词条表翻译）。 */
export interface Check {
  recordId: string;
  field: string;
  message: string;
}
/**
 * 候选摘要：针对某个来源与目标版本，在指定的策略与数据模式版本下生成的最终合并结果的元数据，
 * 附带未解决的冲突与检查结果；最终记录经 `GET .../candidates/:id` 按需读取，候选不可变，客户端可按 ID 长期缓存。
 * 来源、目标、策略或模式任一变化后即过期，必须重新生成并审核。
 */
export interface CandidateSummary {
  id: string;
  prId: string;
  base: string;
  source: string;
  target: string;
  schemaVersion: number;
  policyVersion: number;
  /** 服务端写入的沿用批准基准。缺省使用这份预览的标识。 */
  approvalBaseId?: string;
  resolutions: Resolution[];
  conflicts: Conflict[];
  checks: Check[];
  actorId: string;
  at: number;
  /**
   * 覆盖了主干的更新（ADMIN-US-257 步骤三，`overrides.ts`）：生成时按来源分支的原起点算一次、随预览保存；分支从未更新过时为空
   */
  overrides: OverrideMark[];
}
/**
 * 判定合并预览是否仍是当前的要用到的五项（ADMIN-US-262「预览待刷新」，`preview.ts`）：标识，以及它记下的分支版本、主干版本、
 * 策略修订与数据模式版本。团队页按标识补读的就是这五列，不读冲突、检查与变更内容。
 */
export type PreviewStamp = Pick<CandidateSummary, 'id' | 'source' | 'target' | 'policyVersion' | 'schemaVersion'>;
/** 合并候选的完整内容，即 `GET .../candidates/:id` 的响应：摘要加上最终合并结果的整份记录（服务端由存储的变更推导）。 */
export interface Candidate extends CandidateSummary {
  records: Records;
}
/**
 * 服务端存储的合并候选：摘要加上最终结果相对目标版本 T 的字段级变更；
 * 把 `changes` 应用到 T 的记录上就得到 {@link Candidate.records}。
 */
export interface StoredCandidate extends CandidateSummary {
  changes: ChangeSet[];
}
/**
 * 一条审核记录：批准、要求修改，或撤销他人的阻塞意见（dismiss）。
 * `generation` 记录审核者当时的授权代次，授权变更后旧批准不再有效；`revision` 是同一审核者记录的版本。
 */
export interface Review {
  id: string;
  source: string | null;
  prId: string;
  reviewerId: string;
  candidateId: string | null;
  stageId: string;
  decision: 'approve' | 'request_changes' | 'dismiss';
  generation: number;
  revision: number;
  reason: string;
  at: number;
  dismissedReviewerId?: string;
}
/** 讨论线程里的一条评论；`revision` 在每次编辑后递增，`deleted` 为软删除。 */
export interface Comment {
  id: string;
  authorId: string;
  body: string;
  deleted: boolean;
  revision: number;
  at: number;
}
/**
 * PR 讨论线程。可锚定到某个候选版本的记录或字段；`required` 表示必须处理，
 * 未解决的必须处理线程会阻止合并；`resolvedCandidateId` 记录解决时对应的候选。
 */
export interface Thread {
  id: string;
  prId: string;
  candidateId: string | null;
  recordId: string | null;
  field: string | null;
  required: boolean;
  resolved: boolean;
  resolvedCandidateId: string | null;
  revision: number;
  comments: Comment[];
}
/**
 * 工作台邀请。令牌只以 SHA-256 摘要保存（`tokenHash`），明文不进入服务端状态，受邀邮箱以小写保存。
 * 状态：待接受、已撤销、已接受，以及受邀人点了「拒绝」的已拒绝（ADMIN-US-245；已拒绝的邀请可以由管理员重发）。
 */
export interface Invitation {
  id: string;
  email: string;
  permissions: Permission[];
  inviterId: string;
  tokenHash: string;
  version: number;
  expiresAt: number;
  state: 'pending' | 'revoked' | 'accepted' | 'declined';
  acceptedBy: string | null;
}
/**
 * 通知的类别：通知行的 `kind` 列，库里不加枚举约束，类别由产生它的故事在这里登记（ADMIN-US-233 的通知扩展）。
 * `change-request` 是变更请求类（订阅的变更请求有动态、讨论里被提及，带变更请求标识），`invite-declined` 是受邀人拒绝了邀请
 * （ADMIN-US-245，只写给持有成员管理权的成员，详情只有邀请标识，没有变更请求），`protection` 是主干保护变更（ADMIN-US-243，
 * 写给除调整人之外的全体有效成员，详情见 {@link ProtectionNoticeDetails}，没有变更请求）。
 * 一步送审另有三类（ADMIN-US-262，契约 C07）：`review-requested` 被请求审核（送审与重新打开时给此刻能批准的成员）、
 * `merge-requested` 被请求合并（无需审核时给有合并权的成员）、`new-version` 有新版本（再次推送时给批准或退回修改过的审核者），
 * 都带变更请求标识，见 {@link RequestNoticeKind}。`role-changed` 是我的角色被调整（ADMIN-US-233，只写给被调整的有效成员，
 * 详情见 {@link RoleNoticeDetails}，没有变更请求）。`member-left` 是成员离开后的遗留（ADMIN-US-272，成员退出时名下还有进行中的分支或
 * 变更请求才写，给退出之后全部持有成员管理权的有效成员，详情见 {@link MemberLeftNoticeDetails}，没有变更请求；ADMIN-US-254 为移出成员
 * 写的同一类别沿用它）。`stage-ready` 是后续阶段可以审核了（ADMIN-US-263，一次批准使前置阶段完成时给后续阶段里还能批准的成员，带变更
 * 请求标识，详情见 {@link StageReadyNoticeDetails}）。审核与讨论另有三类（ADMIN-US-263 AC#8，契约 C07）：`mentioned` 被提及（发起讨论或
 * 回复时给被提及人，带讨论标识，详情见 {@link MentionedNoticeDetails}）、`returned` 被退回修改与 `merged` 已合并（给变更请求作者与来源分支的
 * 当前所有者，详情见 {@link ReturnedNoticeDetails}、{@link MergedNoticeDetails}），都带变更请求标识。`auto-merge-lapsed` 是自动合并已失效
（ADMIN-US-263 AC#6：给开启者，批准时复核不过另给作者，详情见 {@link AutoMergeLapsedNoticeDetails}），带变更请求标识。
 */
export const noticeKinds = [
  'change-request',
  'invite-declined',
  'protection',
  'review-requested',
  'merge-requested',
  'new-version',
  'role-changed',
  'member-left',
  'stage-ready',
  'mentioned',
  'returned',
  'merged',
  'auto-merge-lapsed',
  'quota-near-limit',
  'branch-transfer-offered',
  'branch-transferred',
  'branch-transfer-declined'
] as const;
/**
 * 移交的三类通知（ADMIN-US-254，契约 C07「需要处理与通知」）：`branch-transfer-offered` 有人要把分支移交给你（收件人是接收方，行内带接收与
 * 拒绝；移交被撤回或作废后这一行写明已撤回或已失效）、`branch-transferred` 移交已被接收（收件人是发起人，发起人不是原所有者时原所有者也
 * 收到；管理员移交给自己时只写给原所有者）、`branch-transfer-declined` 移交已被拒绝（收件人是发起人）。都不写给操作者自己。
 */
export type TransferNoticeKind = Extract<
  NoticeKind,
  'branch-transfer-offered' | 'branch-transferred' | 'branch-transfer-declined'
>;
/**
 * 移交通知的详情：分支、原所有者、接收方、发起人与这次移交的发起时间（同一条分支可以先后有几次移交，按发起时间认出是哪一次）。只有标识，
 * 不含分支名与记录内容。
 */
export type TransferNoticeDetails = {
  readonly taskId: string;
  readonly fromId: string;
  readonly toId: string;
  readonly byId: string;
  readonly offeredAt: number;
};
/** 通知的类别，见 {@link noticeKinds}。 */
export type NoticeKind = (typeof noticeKinds)[number];
/**
 * 一步送审写入的三类变更请求通知（ADMIN-US-262）：被请求审核、被请求合并、有新版本。同一事件对同一人只写一条，写了这三类之一的人
 * 不再收订阅者的通用通知（`change-request`）。
 */
export type RequestNoticeKind = Extract<NoticeKind, 'review-requested' | 'merge-requested' | 'new-version'>;
/**
 * 按类别写给指定成员的变更请求通知（`server/discussion.ts` 的 `notifyMembers()`）：一步送审的三类（{@link RequestNoticeKind}），以及后续
 * 阶段可以审核了（`stage-ready`，ADMIN-US-263）。同一事件对同一人只写一条，收到其中一类的人不再收订阅者的通用通知。
 */
export type PrNoticeKind = RequestNoticeKind | Extract<NoticeKind, 'stage-ready'>;
/**
 * 「后续阶段可以审核了」的详情（ADMIN-US-263 AC#4，契约 C07「需要处理与通知」）：使前置阶段完成的那次批准的批准人，与收件人此刻可以
 * 批准的那个后续阶段，不含业务内容。写成类型别名而不是接口：写入时它要能直接当作通知行的 `details` 记录。
 */
export type StageReadyNoticeDetails = {
  readonly actorId: string;
  readonly stageId: string;
};
/**
 * 「被提及」的详情（ADMIN-US-263 AC#8，契约 C07）：发起讨论或回复、提及了收件人的那个人；讨论在通知行的 `threadId` 上。不含评论正文。
 */
export type MentionedNoticeDetails = {
  readonly actorId: string;
};
/** 「被退回修改」的详情（ADMIN-US-263 AC#8，契约 C07）：退回修改的审核者。不含退回原因。 */
export type ReturnedNoticeDetails = {
  readonly actorId: string;
};
/**
 * 「已合并」的详情（ADMIN-US-263 AC#8，契约 C07）：合并人——界面只称「合并人」，不称主干版本的「作者」（ADMIN-US-230 的 `versionLabel()`
 * 口径）。批准并合并与自动合并（ADMIN-US-263 步骤四）同样写这一类，合并人按各自的规则取。
 */
export type MergedNoticeDetails = {
  readonly mergedBy: string;
};
/**
 * 「自动合并已失效」的详情（ADMIN-US-263 AC#6，契约 C07）：原因码与引起它的操作者（批准人、推送者、撤回或关闭的人、关闭开关的人）。
 * 不含标题与记录内容。
 */
export type AutoMergeLapsedNoticeDetails = {
  readonly reason: AutoMergeLapse;
  readonly actorId: string;
};
/**
 * 工作台配额里的一项（ADMIN-US-248，契约 C10）：主干版本数、存储，以及写入者本人的分支用量份额（版本数、字节数）。
 */
export type QuotaItem = 'versions' | 'storage' | 'member-versions' | 'member-bytes';
/**
 * 「用量接近上限」的详情（ADMIN-US-248 AC#4，契约 C07）：越过 80% 的那一项、越线之后的用量与生效的配额。不含业务内容。
 */
export type QuotaNoticeDetails = {
  readonly item: Extract<QuotaItem, 'versions' | 'storage'>;
  readonly used: number;
  readonly quota: number;
};
/**
 * 部署级的配额设置（ADMIN-US-248，命令入口启动时从环境读取并校验，`server/config.ts` 的 `quotaSettings()`）：主干版本数与存储（字节）
 * 两项默认配额、每名成员分支用量份额的百分比（1～100 的整数），以及首次载入提示的主干版本数阈值。
 */
export interface QuotaSettings {
  readonly versions: number;
  readonly storage: number;
  readonly share: number;
  readonly historyHint: number;
}
/** 工作台此刻生效的上限：两项配额与每名成员的分支用量份额（版本数、字节数）。 */
export interface QuotaLimits {
  readonly versions: number;
  readonly storage: number;
  readonly memberVersions: number;
  readonly memberBytes: number;
}
/** 工作区行上的配额覆盖值（由部署命令设置，ADMIN-US-248）；没有覆盖时为 null，取部署级默认值。 */
export interface QuotaOverride {
  versions: number | null;
  storage: number | null;
}
/** 工作台的用量（ADMIN-US-248）：主干版本数（只经合并增长）与已接受版本的修改单元字节数累计。用量只增不减。 */
export interface WorkspaceUsage {
  versions: number;
  storage: number;
}
/** 一名成员写入的分支版本的个数与字节数（ADMIN-US-248，分支用量份额按它判定）。 */
export interface MemberUsage {
  versions: number;
  bytes: number;
}
/** 各类通知共有的字段。 */
interface NoticeBase {
  id: string;
  userId: string;
  threadId: string | null;
  candidateId: string | null;
  read: boolean;
  at: number;
  /** 各类通知自己的标识（不含邮箱、令牌与业务内容）；变更请求类为空对象。 */
  details: Record<string, unknown>;
}
/**
 * 主干保护变更通知的详情（ADMIN-US-243，契约 C07「需要处理与通知」）：调整人、原档、新档与新的策略修订号，不含业务内容。
 * 档位由 `protection.ts` 的 `protectionOf()` 从变更前后的阶段配置推导。
 */
export interface ProtectionNoticeDetails {
  readonly actorId: string;
  readonly from: ProtectionLevel;
  readonly to: ProtectionLevel;
  readonly policyVersion: number;
}
/**
 * 角色变更通知的详情（ADMIN-US-233，契约 C07「需要处理与通知」）：调整人、原角色与新角色（权限组合不等于预设时为 `custom`）、
 * 变更后的权限集合，不含业务内容。角色由 `roles.ts` 的 `roleOf()` 从变更前后的权限集合推导。
 */
export interface RoleNoticeDetails {
  readonly actorId: string;
  readonly from: Role;
  readonly to: Role;
  /** 变更后的权限集合：需要处理的权限变化条目据此覆盖「变更后没有编辑权」的通知（自定义角色也能判定） */
  readonly permissions: readonly Permission[];
}
/**
 * 某成员名下进行中的工作（契约 C09「状态与转换」里成员离开时的数量口径）：进行中的分支数与进行中的变更请求数。
 *
 * @remarks
 * 阶段 3 的读法（ADMIN-US-241 移除确认框与 ADMIN-US-272 退出共用）：分支按任务的所有者计、排除已有已合并变更请求的，
 * 变更请求按作者计状态为未送审与审核中的。ADMIN-US-256 起排除已被接替的分支；ADMIN-US-253 起分支按状态行里的当前所有者计，并排除
 * 已归档与已删除的（C09 的「进行中」：仅在此设备、已推送与审核中，云端只看得到后两种）。ADMIN-US-254 起变更请求同样按来源分支的
 * 当前所有者计，不按作者字段（移交之后作者不变，管理它的是当前所有者）。
 */
export interface OwnedWork {
  branches: number;
  requests: number;
}
/**
 * 成员离开后的遗留通知的详情（ADMIN-US-272，契约 C07「需要处理与通知」、C09 的数量口径）：离开者的标识与当时的邮箱、名下进行中的
 * 分支数与变更请求数，不含业务内容。两个数都为 0 时不写这条通知。
 */
export interface MemberLeftNoticeDetails extends OwnedWork {
  readonly userId: string;
  readonly email: string;
  /** 被移出时执行移出的管理员（ADMIN-US-254 AC#16：成员失去查看权或被停用）；自己退出时没有这一项 */
  readonly removedBy?: string;
}
/**
 * 站内通知：只有接收者本人可见，由 `kind` 区分。变更请求类（订阅的变更请求有动态、讨论里被提及）与一步送审的三类
 * （{@link RequestNoticeKind}）带变更请求标识（`prId`）；邀请被拒绝没有变更请求（`prId` 为 null），详情里只有邀请标识
 * `invitationId`；主干保护变更也没有变更请求，详情见 {@link ProtectionNoticeDetails}；角色变更同样没有，详情见 {@link RoleNoticeDetails}；
 * 成员离开后的遗留也没有，详情见 {@link MemberLeftNoticeDetails}。后续阶段可以审核了带变更请求标识，详情见 {@link StageReadyNoticeDetails}。
 * 被提及、被退回修改与已合并（ADMIN-US-263）带变更请求标识，被提及另带讨论标识。
 */
export type Notice =
  | (NoticeBase & { kind: 'change-request' | RequestNoticeKind; prId: string })
  | (NoticeBase & { kind: 'stage-ready'; prId: string; details: StageReadyNoticeDetails })
  | (NoticeBase & { kind: 'mentioned'; prId: string; threadId: string; details: MentionedNoticeDetails })
  | (NoticeBase & { kind: 'returned'; prId: string; details: ReturnedNoticeDetails })
  | (NoticeBase & { kind: 'merged'; prId: string; details: MergedNoticeDetails })
  | (NoticeBase & { kind: 'auto-merge-lapsed'; prId: string; details: AutoMergeLapsedNoticeDetails })
  | (NoticeBase & { kind: 'quota-near-limit'; prId: null; details: QuotaNoticeDetails })
  | (NoticeBase & { kind: 'invite-declined'; prId: null })
  | (NoticeBase & { kind: 'protection'; prId: null; details: ProtectionNoticeDetails })
  | (NoticeBase & { kind: 'role-changed'; prId: null; details: RoleNoticeDetails })
  | (NoticeBase & { kind: 'member-left'; prId: null; details: MemberLeftNoticeDetails })
  | (NoticeBase & { kind: TransferNoticeKind; prId: null; details: TransferNoticeDetails });
/**
 * 邀请预览（`public.admin_invitation_preview()` 的返回，ADMIN-US-245）：受邀人还不是成员时看到的落地卡片内容。
 * 只有两种状态带内容——`joinable`（待接受、未过期、邀请人当下仍有权发出它）与 `member`（调用者已是有效成员）；
 * 其余只有状态：`expired`（待接受但已过期）、`declined`（已拒绝）、`voided`（已撤销、邀请人已失权、已被使用而调用者已不是成员，
 * 三者不区分）。身份不满足（令牌或邀请标识不对、邮箱不匹配或未验证）时函数返回空，不是一种状态。
 */
export type InvitationPreview =
  | {
      status: 'joinable';
      /** 工作台名 */
      workbench: string;
      /** 邀请人的邮箱 */
      inviter: string;
      /** 邀请授予的权限 */
      permissions: Permission[];
      /** 有效期至（毫秒时间戳） */
      expiresAt: number;
    }
  | {
      status: 'member';
      workbench: string;
      /** 调用者当前的权限（他本来就读得到） */
      currentPermissions: Permission[];
      /** 这份邀请授予的权限；进入工作台不会改变角色 */
      permissions: Permission[];
    }
  | { status: 'expired' | 'declined' | 'voided' };
/**
 * 在线状态：成员的一个页面会话经私有频道的 Realtime Presence 上报的当前查看位置，不写数据库。
 * 会话离开频道（关闭页面、切换团队、退出或断网后被 Realtime 判定离线）即消失；只作协作提示，不授予任何权限。
 */
export interface Presence {
  userId: string;
  sessionId: string;
  prId: string | null;
  recordId: string | null;
  /**
   * 所在的分支（ADMIN-US-254 AC#2）：只上报云端已登记的分支；在主干位置或在仅在此设备的分支上为 null（C09：仅在此设备的分支对其他成员
   * 不可见，名称不进载荷）。显示端用自己读到的分支列表把标识换成名称，读不到的不显示。
   */
  branchId: string | null;
}
/**
 * 审计事件：操作者、动作与详情。详情按命令的白名单收录（ADMIN-US-259，`server/audit-details.ts`），不含评论正文、说明、令牌摘要、邮箱、
 * 版本内容、数据模式清单与冲突选择；新写入的事件另带 {@link AuditSnapshot}（`details.snapshot`）。
 */
export interface Audit {
  id: string;
  actorId: string;
  action: string;
  operationId: string;
  at: number;
  details: Record<string, unknown>;
}
/**
 * 审计事件写入时记下的称呼与对象名称（ADMIN-US-259，`details.snapshot`）：服务端执行命令时从已加载的状态算出，不取自命令入参；
 * 审计对全体可读成员公开，所以人只记脱敏邮箱（`j***@example.com`，见 `server/audit-details.ts` 的 `maskEmail()`），对象只记名称。
 * 事件涉及的行这条命令没有加载时不记那一项；升级前写下的事件没有快照。
 */
export interface AuditSnapshot {
  /** 操作者的脱敏邮箱：之后离开了工作台，审计页仍能写明是谁 */
  actor: string;
  /** 事件涉及的分支当时的名称 */
  branch?: string;
  /** 事件涉及的变更请求当时的标题 */
  request?: string;
  /** 受邀人的脱敏邮箱（邀请的创建、撤销、拒绝与接受） */
  invitee?: string;
  /** 邀请的角色（同上） */
  role?: Role;
  /** 被调整角色或被移出的成员的脱敏邮箱 */
  member?: string;
  /** 阻塞意见被撤销的审核者的脱敏邮箱 */
  reviewer?: string;
  /** 合并追溯点名的人（计入的批准人、撤销阻塞意见的人与被撤销的审核者、合并预览的生成者）的脱敏邮箱，以成员标识为键（只有合并） */
  people?: Record<string, string>;
}
/**
 * 幂等回执：同一 `operationId` 在保留期（{@link receiptRetentionMs}）内重复提交时原样返回已记录的结果；
 * `fingerprint` 用于拒绝换参数复用同一标识，`at` 是记录回执的时间，过期回执由写事务分批清理。
 */
export interface Receipt {
  operationId: string;
  actorId: string;
  fingerprint: string;
  value: Record<string, unknown>;
  at: number;
}
/**
 * 幂等回执的保留期：30 天。期内用原操作 ID 重试返回原结果；过期后同一 ID 按新请求处理，
 * 提交仍按提交 ID 去重，不会重复建提交。客户端超过保留期仍未确认的请求不再自动重试，交给用户确认。
 */
export const receiptRetentionMs = 30 * 86_400_000;
/**
 * 数据模式清单：一个版本的协作实体与字段约束，由应用的 AiaoRx 实体定义经 `describeEntityFields()` 生成。
 * `schemaVersion` 是从 1 开始的整数，工作区按版本只追加登记，当前版本记在治理行上；
 * `entities` 是各实体的字段描述（必填、唯一、关系、取值类型、枚举、数值范围等），服务端与客户端都按它校验记录。
 */
export interface SchemaManifest {
  schemaVersion: number;
  entities: EntityFieldsDescriptor[];
}
/**
 * 引擎眼里的工作区状态（一个团队下的一个应用）：成员、任务、PR、审核、讨论、回执与审计，以及共享分支的头提交 `head`
 * 与根 `root`（初始化时写下的 `baseline` 提交，之后不变；还没有合并时头就是根）。
 * 它是逻辑视图，不是一行数据：持久化时各集合分表存放，命令只按需加载并加锁它涉及的那几行，
 * 交给引擎的是只含这些行的局部状态；提交与共享记录另在提交表与共享记录表。
 */
export interface Workspace {
  teamId: string;
  appId: string;
  name: string;
  bootstrapKey: string;
  initialAdminId: string;
  /** 当前数据模式版本，与 `schema.schemaVersion` 相同；候选按它判断是否过期。 */
  schemaVersion: number;
  /** 当前版本的数据模式清单：上传、候选、合并与新版本登记都按它校验记录。 */
  schema: SchemaManifest;
  revision: number;
  head: string;
  /** 共享分支的根：初始化时写下的 `baseline` 提交，没有父、没有单元，内容为空记录。 */
  root: string;
  policy: Policy;
  members: Record<string, Member>;
  tasks: Record<string, Task>;
  prs: Record<string, PullRequest>;
  candidates: Record<string, StoredCandidate>;
  /** 命令事务读取的历史审核预览基准。候选内容按原有计划读取。 */
  approvalBases?: Record<string, Pick<CandidateSummary, 'approvalBaseId'>>;
  invitations: Record<string, Invitation>;
  reviews: Review[];
  threads: Record<string, Thread>;
  notifications: Notice[];
  receipts: Record<string, Receipt>;
  audit: Audit[];
  /** 工作区行上的配额覆盖值（ADMIN-US-248） */
  quota: QuotaOverride;
  /** 工作台的用量（ADMIN-US-248） */
  usage: WorkspaceUsage;
  /** 各成员的分支用量，以成员标识为键（ADMIN-US-248）；没有写入过分支版本的成员没有这一项，按零计 */
  memberUsage: Record<string, MemberUsage>;
  /**
   * 成员名下进行中的工作，以成员标识为键（ADMIN-US-272）：只在退出命令的局部状态里，由加载器按成员计数读出（`ownedWork()`，
   * 不把整批分支与变更请求载入状态）；完整状态与其余命令的局部状态里没有。
   */
  owned?: Record<string, OwnedWork>;
  /**
   * 本次命令新写的接替比对（ADMIN-US-257 步骤三），以接替分支标识为键：只追加，不加载已有的行；只在接替登记的局部状态里出现
   */
  comparisons?: Record<string, TaskComparison>;
}
/**
 * 一次接替的比对记录（ADMIN-US-257 步骤三，表 `admin_private.task_comparisons`，投影 `admin_task_comparisons`）：接替分支、被接替分支、
 * 改指的变更请求、两个起点、覆盖了主干的更新处数，以及「与更新前相比」三类不一致的总数与明细（每类至多 500 处）、操作者与时间。只追加。
 */
export interface TaskComparison extends CompareSummary {
  /** 接替分支 */
  readonly taskId: string;
  /** 被接替分支 */
  readonly fromId: string;
  /** 改指的变更请求；没有进行中的变更请求时为 null */
  readonly prId: string | null;
  /** 被接替分支的起点 */
  readonly previousBase: string;
  /** 新起点 */
  readonly base: string;
  /** 覆盖了主干的更新的处数（按原起点算，明细随合并预览保存） */
  readonly overrides: number;
  readonly actorId: string;
  readonly at: number;
}
/**
 * 接替审计里记下的一处「覆盖了主干的更新」的位置（ADMIN-US-259 AC#2）：记录、字段与写入时的记录名称两部分（`schema.ts` 的
 * `recordNameParts()`），不含被覆盖的取值——取值明细随合并预览保存（{@link CandidateSummary} 的 `overrides`），审计只写在哪里。
 */
export interface OverridePlace {
  readonly recordId: string;
  readonly entity: string;
  /** 字段；整条记录的情形为 null */
  readonly field: string | null;
  /** 记录标题字段的取值；没有时为 null */
  readonly title: string | null;
  /** 没有标题时第一个非空业务字段的取值；有标题或都没有时为 null */
  readonly value: string | null;
}
/** 接替审计逐处列出的覆盖位置的上限；超出只记总数（结果的 `overrides`），审计页写明另有几处。 */
export const auditOverrideLimit = 100;
/** 摘要里内嵌的最近审计事件条数；更早的事件经审计分页接口读取。 */
export const auditSummarySize = 50;
/** 审计分页的每页条数：不传 `limit` 时取 `default`，超过 `maximum` 的请求被拒绝。 */
export const auditPageSize = { default: 50, maximum: 100 } as const;
/** 提交历史分页的每页条数：不传 `limit` 时取 `default`，超过 `maximum` 的请求被拒绝。 */
export const historyPageSize = { default: 50, maximum: 100 } as const;
/** 变更请求分页（ADMIN-US-265）的每页条数：变更请求页每次读 `default` 条，超过 `maximum` 的请求被拒绝（读取函数一次至多 101 行，含多取的一行）。 */
export const prPageSize = { default: 50, maximum: 100 } as const;
/**
 * 一个审批阶段的当前进度：计入这一阶段的有效批准人数与是否达到所需人数。批准由服务端归入阶段（ADMIN-US-263，C05 修订第 ② 项，
 * `approval.ts` 的 `stageAssignment()`）：每名审核者的最新有效批准至多计入一个阶段。
 */
export interface StageProgress {
  id: string;
  name: string;
  minimum: number;
  approved: number;
  /** 计入这一阶段的审核者，按服务端接受批准的先后（ADMIN-US-263：清单写明谁计入了哪个阶段） */
  approverIds: string[];
  complete: boolean;
}
/** 拦着合并的一条必须处理讨论（ADMIN-US-262 AC#13）：线程标识与它所在的变更请求。 */
export type BlockingThread = Pick<Thread, 'id' | 'prId'>;
/**
 * 拦截项所在的另一条变更请求（ADMIN-US-262 AC#13、AC#14）：同一条分支上的，或这条分支的来源链上某条分支上的（另存出的新分支带着原分支上的
 * 拦截项）；界面写明拦在哪条分支的哪一条上并能打开它。
 */
export type BlockingRequest = Pick<PullRequest, 'id' | 'title' | 'status' | 'taskId'> & {
  /** 它所在分支的名称 */
  branch: string;
};
/**
 * 一个 PR 的治理状态：仍拦着合并的阻塞意见与必须处理讨论，以及各审批阶段进度（尚无候选时没有阶段进度）。拦截项按分支判定
 * （ADMIN-US-262 AC#13、AC#14，契约 C12「退回修改与必须处理的讨论按分支延续」，规则见 `approval.ts` 的 `lineageBlockers()`）：
 * 同一条分支上撤回或关闭的变更请求上、以及来源链上各条未合并分支上仍生效的同样列出，各项的 `prId` 是它所在的变更请求。
 */
export interface Governance {
  prId: string;
  /** 这条分支上仍生效的退回修改 */
  blockers: Review[];
  /** 这条分支上未解决的必须处理讨论，按创建顺序 */
  threads: BlockingThread[];
  /** 拦截项所在的其他变更请求（不含这一条），按创建顺序 */
  requests: BlockingRequest[];
  /**
   * 来源链超过深度上限（`approval.ts` 的 `lineageLimit`，100 层；RV-01a239c809df74599b501219fa5b274d）：来源链只读到上限为止，拦截项只按
   * 读到的部分推导，合并与一键合并以 `limit` 拒绝，界面写明来源链过长。没超过时没有这一项。
   */
  lineageTooLong?: true;
  stages: StageProgress[];
  /**
   * 来源分支的当前所有者与两份审核资格名单（ADMIN-US-254，C05 修订第 ① 项第二、三类）：读自同一条分支投影，浏览器按 `approval.ts` 的
   * `reviewExclusion()` 判定批准入口，与服务端同一份数据
   */
  branch: Pick<Task, 'ownerId' | 'pastOwners' | 'versionAuthors'>;
}
/** 管理者可见的邀请视图：不含令牌摘要，受邀邮箱以小写保存。 */
export type InvitationSummary = Omit<Invitation, 'tokenHash'>;
/**
 * 团队页：浏览器经 Supabase 的只读投影（PostgREST + RLS）组装的当前工作区视图，只含团队页需要的元数据——
 * 成员、审批策略、引用与 PR 列表元数据、本人的通知窗口与在线状态。体积不随讨论、审核、通知与提交的条数增长：
 * PR 的候选、审核与讨论在打开 PR 时另读（{@link PullRequestDetail}），提交历史、共享记录、提交与候选内容、审计都按需分页读取。
 * 只含当前用户可见的内容：通知只含本人的，`invitations` 只对有 manage 权限者非空。
 */
export interface WorkspaceSummary {
  teamId: string;
  appId: string;
  name: string;
  /** 工作区修订号：每条改变状态的命令提交时加一；客户端按失效通知里的修订号推进，跳号说明漏了通知，整页重读。 */
  revision: number;
  schemaVersion: number;
  /** 共享分支的头提交；共享数据以它为版本，头变化后需重新读取。 */
  head: string;
  /** 共享分支的根（初始化时写下的 `baseline` 提交）：头等于根即还没有任何合并，界面按「空分支」显示。 */
  root: string;
  policy: Policy;
  /** 有效成员，按加入顺序。 */
  members: Member[];
  /** 本人最近创建的任务（窗口内，按创建顺序），加上已加载 PR 的来源任务与当前草稿的任务。 */
  tasks: Task[];
  /** 最近创建的 PR（窗口内），按创建顺序。 */
  prs: PullRequest[];
  /** 本人最近的通知（窗口内），按时间正序。 */
  notifications: Notice[];
  /** 本人未读通知的总数（含窗口之外的）。 */
  unread: number;
  /** 窗口之外是否还有更早的 PR、本人任务与通知。 */
  earlier: { prs: boolean; tasks: boolean; notices: boolean };
  /** 管理者可见的邀请；其他成员为空。 */
  invitations: InvitationSummary[];
  /** 在线会话（Realtime Presence），只含当前有效、未被撤权的成员。 */
  presence: Presence[];
  /** 审计事件总数；事件本身在展开审计时间线时按页读取。 */
  auditCount: number;
  /**
   * `prs` 里审核中变更请求的当前预览的五列摘要，以预览标识为键（ADMIN-US-262）：列表据此显示「预览待刷新」，不读变更内容。
   */
  previews: Record<string, PreviewStamp>;
  /** 工作台的用量（ADMIN-US-248，用量区与接近上限的标记读它） */
  usage: WorkspaceUsage;
  /** 工作区行上的配额覆盖值（ADMIN-US-248）；生效的配额另需命令入口公开配置里的部署级默认值 */
  quota: QuotaOverride;
}
/** 一个 PR 的详情：打开 PR 时读取，失效通知点到这个 PR 时重读。 */
export interface PullRequestDetail {
  prId: string;
  /** 这个 PR 的全部候选（不含最终记录），键为候选 ID。 */
  candidates: Record<string, CandidateSummary>;
  /** 这个 PR 的审核记录，按写入顺序。 */
  reviews: Review[];
  /** 这个 PR 的讨论线程（含评论），按创建顺序。 */
  threads: Thread[];
  /** 改指这个 PR 的各次接替的比对（ADMIN-US-257 步骤三），按接替先后；从未接替过为空。 */
  comparisons: TaskComparison[];
  /** 仍生效的阻塞意见与当前候选的阶段进度，由审核记录、成员与策略按 `approval.ts` 的规则推导。 */
  governance: Governance;
}
/**
 * 失效通知的类别：变化落在哪一部分，客户端据此只重读这一部分。members 为成员与邀请，policy 为审批策略，
 * schema 为数据模式，tasks 为任务与任务头，prs 为 PR 行（列表元数据），details 为 PR 的候选、审核与讨论，
 * shared 为共享头，notices 为通知，audit 为审计（每条改变状态的命令都有）。
 */
export const signalKinds = [
  'members',
  'policy',
  'schema',
  'tasks',
  'prs',
  'details',
  'shared',
  'notices',
  'audit',
  'workspace'
] as const;
/** 单个失效类别，见 {@link signalKinds}。 */
export type SignalKind = (typeof signalKinds)[number];
/**
 * 命令提交后经私有频道广播的失效通知（事件 `changed`）：只含修订号、类别与标识，不含任何业务内容。
 * `prIds` 是 PR 行或详情有变化的 PR，`noticeUserIds` 是通知有变化（新收到或标为已读）的成员。
 */
export interface WorkspaceSignal {
  revision: number;
  kinds: SignalKind[];
  prIds: string[];
  noticeUserIds: string[];
}
/** 撤权事件（事件 `revoked`）：失去读权限的成员。各端把他们移出在线列表，被撤成员锁定团队上下文。 */
export interface RevocationSignal {
  revision: number;
  userIds: string[];
}
/** 一个工作区的私有 Realtime 频道：`collab:<团队>:<应用>`（团队与应用标识不含冒号，频道名因此一一对应）。 */
export function channelTopic(workspace: { teamId: string; appId: string }): string {
  return `collab:${workspace.teamId}:${workspace.appId}`;
}
/** 共享分支的全部记录及其版本：`head` 与摘要的 `head` 一致时内容才与摘要匹配。 */
export interface SharedRecords {
  head: string;
  records: Records;
}
/** 审计分页的查询条件；`before` 是游标事件 ID，只返回比它更早的事件。 */
export interface AuditQuery {
  before?: string;
  limit?: number;
  /** 只返回与该 PR 相关的事件：PR 命令本身，以及属于该 PR 的讨论线程上的事件。 */
  prId?: string;
  /** 只返回该讨论线程的创建、回复、编辑与解决事件。 */
  threadId?: string;
  /**
   * 只返回这些动作的事件（ADMIN-US-259：审计页的类别展开成动作名，1～32 个），在服务端筛选；不能与 `prId`、`threadId` 同用。
   */
  actions?: readonly string[];
  /** 只返回该操作者的事件（ADMIN-US-259），在服务端筛选；不能与 `prId`、`threadId` 同用。 */
  actorId?: string;
}
/** 审计的一页：`events` 按时间从新到旧；`nextBefore` 是继续往前读取用的游标，没有更早事件时为 null。 */
export interface AuditPage {
  events: Audit[];
  nextBefore: string | null;
}
/**
 * 变更请求的一页（ADMIN-US-265「我发起的」「全部」，读取函数 `admin_pr_page`）：`prs` 按写入顺序从新到旧；`nextBefore` 是本页最旧一条的
 * 写入顺序，继续往前读时作游标，没有更早的时为 null。
 */
export interface PrPage {
  prs: PullRequest[];
  nextBefore: number | null;
}
interface Operation {
  operationId: string;
}
/**
 * 浏览器可提交的全部命令，按 `type` 区分，每条都带幂等键 `operationId`。
 * 涵盖邀请与成员管理、审批策略、数据模式登记、任务与提交同步、PR 与合并候选（含一步送审 `submit`）、审核、讨论与订阅通知；
 * 在线状态不经命令，由私有频道的 Realtime Presence 承载。
 * `invite`、`accept_invite` 与 `decline_invite` 的 `tokenHash` 由客户端提交明文令牌，HTTP 层在进入引擎前替换为 SHA-256 摘要。
 */
export type Command = Operation &
  (
    | {
        type: 'invite';
        id: string;
        email: string;
        permissions: Permission[];
        tokenHash: string;
        expiresAt: number;
        expectedVersion: number;
      }
    | { type: 'revoke_invite'; id: string; expectedVersion: number }
    | { type: 'accept_invite'; id: string; tokenHash: string }
    | { type: 'decline_invite'; id: string; tokenHash: string }
    | { type: 'member'; userId: string; permissions: Permission[]; active: boolean; expectedGeneration: number }
    /**
     * 退出工作台（ADMIN-US-272，契约 C01 修订第 ④ 项、C08「降权、撤权与退出」）：有效成员把自己的成员行置为停用。退出之后工作台里
     * 不再有六项俱全的有效成员、或只剩本人一名成员时以 `state` 拒绝；接任不设新命令，先发一条 `member` 把接任者设为管理员。
     */
    | { type: 'leave' }
    | { type: 'policy'; stages: Stage[]; expectedVersion: number; keepApprovals?: boolean }
    | { type: 'schema'; schema: SchemaManifest; expectedVersion: number }
    | { type: 'task'; id: string; name: string; expectedHead: string }
    | {
        type: 'upload';
        taskId: string;
        expectedHead: string;
        commits: Commit[];
        /**
         * 首次推送时登记分支：名称与起点版本；分支已在云端登记时为 null（ADMIN-US-229）。`originBase` 是仅在此设备时更新过的分支声明的
         * 原起点（ADMIN-US-256），必须在主干第一父链上且不晚于起点；不声明时为 null。还没声明它的客户端（含升级前写下、尚未确认的上传）
         * 不带这一项：命令解析时补成 null，请求指纹里 null 与不带相同
         */
        register: { name: string; base: string; originBase?: string | null } | null;
      }
    | { type: 'fork'; id: string; name: string; taskId: string; expectedHead: string; commits: Commit[] }
    | {
        /**
         * 接替登记（ADMIN-US-256，契约 C09）：更新已推送、没有进行中变更请求的分支——以主干第一父链上的新起点登记一条新分支，继承被接替
         * 分支的名称与所有者，同一事务里接受重放出的版本链。版本链可以为空（重放结果与新起点相同），接替分支的头就是新起点。
         * 原起点由服务端从被接替的分支带过去，请求里不接受
         */
        type: 'succeed';
        /** 新分支（接替分支）的标识，由本机生成；重试必须沿用它与幂等键 */
        id: string;
        /** 被接替的分支 */
        taskId: string;
        /** 被接替分支的预期头：另一台设备此间推送过时以 `diverged` 拒绝 */
        expectedHead: string;
        /** 新起点：主干第一父链上、不早于被接替分支起点的版本 */
        base: string;
        /** 重放出的版本链（0～100 个，第一个接在新起点上） */
        commits: Commit[];
      }
    /**
     * 改名、归档、恢复与删除已登记的分支（ADMIN-US-253，契约 C09「状态与转换」）：只有分支的当前所有者且有编辑权才能发；`expectedRevision`
     * 是分支的状态修订号，不符时以 `stale` 拒绝。改名的名称去掉首尾空白后存下（「不与我已有的分支重名」由本机判定，服务端看不到仅在此设备的
     * 分支）；归档与删除要求名下没有进行中的变更请求；恢复只对已归档的分支有效；删除是软删除，已归档的分支可以直接删除
     */
    | { type: 'rename_task'; taskId: string; name: string; expectedRevision: number }
    | { type: 'archive_task'; taskId: string; expectedRevision: number }
    | { type: 'restore_task'; taskId: string; expectedRevision: number }
    | { type: 'delete_task'; taskId: string; expectedRevision: number }
    /**
     * 发起移交（ADMIN-US-254，契约 C09「移交」）：分支的当前所有者（有编辑权）或持有 manage 的成员把已登记、未删除、未合并、未被接替的
     * 分支交给另一名同时有查看权与编辑权的有效成员；先进入待接收，所有者不变。接收方就是调用者本人（管理员移交给自己）时不进入待接收，
     * 立即生效。`expectedRevision` 是分支的状态修订号
     */
    | { type: 'transfer_task'; taskId: string; toId: string; expectedRevision: number }
    /** 答复移交（ADMIN-US-254）：只有待接收的接收方本人能答复，答复时仍须同时有查看权与编辑权；接收即换所有者并追加进历任所有者 */
    | { type: 'answer_transfer'; taskId: string; accept: boolean; expectedRevision: number }
    /** 撤回尚未答复的移交（ADMIN-US-254）：发起人、当前所有者或持有 manage 的成员 */
    | { type: 'cancel_transfer'; taskId: string; expectedRevision: number }
    | { type: 'pr'; id: string; taskId: string; title: string; description: string; target: 'shared' }
    | {
        /**
         * 送审，也是请求合并（ADMIN-US-262，契约 C04 修订第 ① 项）：一条命令建出待审核的变更请求并生成合并预览；
         * 分支有升级前的草稿时原地把它改为待审核。需不需要批准由合并时读到的主干保护决定，命令本身不区分。
         */
        type: 'submit';
        /** 变更请求标识：新建时由本机生成；分支有升级前的草稿时必须是那条草稿的标识 */
        id: string;
        taskId: string;
        title: string;
        description: string;
        /** 对话框里写明的分支头：服务端的分支头不是它时以 `stale` 拒绝，审核的因此就是用户看到的那个版本 */
        expectedSource: string;
      }
    | {
        /**
         * 一键合并到主干（ADMIN-US-262 步骤四，契约 C12「主干保护与一键合并」）：主干保护为无需审核时，同时持有 edit 与 merge 的分支所有者
         * 在一条命令里建出变更请求、生成合并预览、检查并压缩合并进主干；任一条不满足整笔回滚。变更请求标识由服务端生成，随回执交回。
         */
        type: 'merge_branch';
        taskId: string;
        /** 变更请求标题：对话框预填分支名；主干上的版本说明是「合并：〈标题〉」 */
        title: string;
        description: string;
        /** 对话框里写明的分支头：服务端的分支头不是它时以 `stale` 拒绝，合并的因此就是用户看到的那些版本 */
        expectedSource: string;
      }
    | { type: 'pr_state'; prId: string; status: 'draft' | 'review' | 'closed'; expectedRevision: number }
    | { type: 'candidate'; prId: string; expectedRevision: number; resolutions: Resolution[] }
    | {
        /**
         * 批准或退回修改。审核者不选阶段（ADMIN-US-263，C05 修订第 ② 项）：批准由服务端按接受顺序归入阶段，请求里带阶段标识即是多余字段，
         * 以 `invalid` 拒绝
         */
        type: 'review';
        prId: string;
        candidateId: string | null;
        expectedSource: string;
        decision: 'approve' | 'request_changes';
        reason: string;
        expectedRevision: number;
      }
    | { type: 'dismiss'; prId: string; reviewerId: string; reason: string; expectedRevision: number }
    | {
        type: 'thread';
        id: string;
        prId: string;
        candidateId: string | null;
        recordId: string | null;
        field: string | null;
        body: string;
        required: boolean;
        mentions: string[];
      }
    | { type: 'reply'; threadId: string; body: string; mentions: string[] }
    | {
        type: 'edit_comment';
        threadId: string;
        commentId: string;
        body: string;
        deleted: boolean;
        expectedRevision: number;
      }
    | { type: 'resolve_thread'; threadId: string; resolved: boolean; expectedRevision: number }
    | { type: 'subscribe'; prId: string; subscribed: boolean }
    | { type: 'read_notice'; id: string }
    | { type: 'merge'; prId: string; candidateId: string; expectedSource: string; expectedTarget: string }
    | {
        /**
         * 批准并合并（ADMIN-US-263 AC#5，C05 修订第 ④ 项）：字段是批准与合并的并集，在同一份状态副本上先批准、再合并，任一步拒绝整条拒绝
         */
        type: 'approve_merge';
        prId: string;
        candidateId: string;
        expectedSource: string;
        expectedTarget: string;
        reason: string;
        expectedRevision: number;
      }
    | {
        /** 开启或关闭「通过后自动合并」（ADMIN-US-263 AC#6，C05 修订第 ⑤ 项）：`expectedRevision` 是变更请求的修订号 */
        type: 'auto_merge';
        prId: string;
        enabled: boolean;
        expectedRevision: number;
      }
  );
/** 命令执行环境：当前时间与标识生成器，由调用方注入以便测试与保证同一事务内时间一致。 */
export interface Environment {
  now: number;
  id: () => string;
}
/** 带稳定错误码的协作错误：`code` 供程序分支，`message` 是中文词条（客户端经词条表翻译），`details` 携带附加上下文。 */
export class CollaborationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'CollaborationError';
  }
}
/**
 * 协作错误码对应的 HTTP 状态：未登录 401、无权 403、暂时不可用 503，其余（状态冲突、参数不合规、版本已变化等）409。命令入口按它回响应
 * （`server/handler.ts`），e2e 的支持层把平台成员命令的错误改写成命令入口的形状时用同一张表（`client/member-errors.ts`）。
 *
 * @param code - 协作错误码
 * @returns HTTP 状态
 */
export function errorStatus(code: string): number {
  if (code === 'unauthenticated') return 401;
  if (code === 'forbidden') return 403;
  return code === 'unavailable' ? 503 : 409;
}
/** 断言条件成立，否则抛出 {@link CollaborationError}；`message` 必须是 `collaborationEnglish` 里的词条。 */
export function demand(
  condition: unknown,
  code: string,
  message: string,
  details: Record<string, unknown> = {}
): asserts condition {
  if (!condition) throw new CollaborationError(code, message, details);
}
