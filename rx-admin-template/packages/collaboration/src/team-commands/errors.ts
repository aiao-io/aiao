/**
 * @fileoverview 平台拒绝换成 Admin 错误的封闭表（ADMIN-US-290 阶段 C、E2，构建计划 C8、§4.2、X13、T13）：浏览器、命令入口与测试用同一份。
 *
 * Admin 的守卫先跑（在平台扩展的钩子里），再到平台自己的规则；平台的拒绝走到这张表，说明是并发，或是两边规则
 * 的差异。表按平台的 `details.problem` 取一项：
 * - `reachable`：能走到（平台先于 Admin 的守卫判定的，或只有平台判定的，含平台的 HTTP 入口先判的几种）；
 * - `unreachable`：走不到（只在客户端代码、部署之外的路径上，或 Admin 从不发这种请求），写明为什么；真走到了按内部错误抛出，不猜成某个
 *   Admin 错误；
 * - `parity-defect`：Admin 的守卫本该先拒、两边规则有差异时才走到，照样给 Admin 的错误，由用例计数。
 *
 * 没有 `problem` 的平台错误按错误码取一项（同样穷尽全部错误码）。`raceOnly` 标出阶段 E2 里 Admin 的守卫在同样的锁之下先拒、因此只有并发才
 * 走到平台自己这一句的几行。扩展自己的拒绝（`ext:` 开头）原样换回 Admin 错误。没有兜底的一项。
 *
 * 要按状态才写得出的详情（阶段进度、在等的阶段、冲突与检查的位置、哪一种 stale、哪一种 empty）有两个来源：命令入口在保存点回滚之后、同样
 * 的锁之下读好（{@link TeamRefusalFacts}，经 {@link refusalErrorOf}）；浏览器只有平台的回应，详情取回应里带的，回应里没有的由调用方先读
 * （{@link replyFactsNeeded}，经 {@link adminErrorOf}）。缺了就报错，不给空详情。
 */
import type {
  TeamCheckFinding,
  TeamCommitError,
  TeamCommitErrorCode,
  TeamConflict,
  TeamConflictLocation,
  TeamExtensionBlocker,
  TeamStageProgress
} from '@aiao/rx-plugin-team';
import { lineageLimit, type ExclusionCategory } from '../approval.js';
import { checkMessage, valueRule, type CheckRule, type FieldPlace } from '../checks.js';
import { batchMessages } from '../commit.js';
import { conditionKeys, conditionRefusals, type ConditionKey } from '../merge-conditions.js';
import {
  CollaborationError,
  permissions,
  type Check,
  type DataRow,
  type SchemaManifest,
  type StageProgress
} from '../model.js';
import { sessionExpiredMessage } from '../read-source.js';
import { schemaModel, type EntityModel, type RecordField, type SchemaModel } from '../schema.js';
import type { TeamCommandType } from './families.js';

/** 拒绝登记数据模式时最多返回的违规明细条数：全部共享记录都不合格时明细会很大，响应只带前面这些与总数。 */
export const reportedViolations = 100;
/** 一键合并的冲突与检查详情里最多列出的处数：总数另给。 */
const reportedIssues = 100;

/**
 * 分支带着已经压缩合并进主干的版本时推送、送审与合并的拒绝说明：另存出的分支与原分支共用另存之前的版本，其中一条先合并，这些版本就
 * 进了主干，共用它们的其他分支都不能再推送与合并——原分支先合并是 D-45 第 1 项，另存出的先合并是 D-56。照平台拒绝，写明出路。
 */
export const carriesMergedMessage =
  '这条分支带着已经合并进主干的版本（另存分支时共用的版本，已随另一条分支合并），不能再推送或合并。请用「更新分支」把它接到主干上，或把修改搬到从主干开的新分支';

/**
 * 要按状态才写得出的拒绝详情：调用方在平台那一步的保存点回滚之后、同样的锁之下读好交进来。每一项只在用到它的那几行要求。
 */
export interface TeamRefusalFacts {
  /** 哪一条 Admin 命令 */
  readonly command: TeamCommandType;
  /** `stale {current}` 的现值：Admin 编号的变更请求修订号、策略修订号、审核修订号，或分支头 */
  readonly current?: number | string | null;
  /** 合并的 `stale`：合并预览的来源或目标已不是头（「合并预览已过期」）；否则是「版本已变化」 */
  readonly previewExpired?: boolean;
  /** 合并预览的冲突数（批准的门：先报冲突、再报检查） */
  readonly conflictCount?: number;
  /** Admin 形状的检查（合并、批准的详情） */
  readonly checks?: readonly Check[];
  /** 一键合并的冲突详情：总数与至多 100 处的位置 */
  readonly conflictReport?: Readonly<Record<string, unknown>>;
  /** 一键合并的检查详情：总数与至多 100 处的位置 */
  readonly checkReport?: Readonly<Record<string, unknown>>;
  /** 退回修改与必须处理的讨论在哪（`blockingDetails()` 的写法） */
  readonly blocking?: Readonly<Record<string, unknown>>;
  /** 当前合并预览在各审批阶段的进度 */
  readonly stages?: readonly StageProgress[];
  /** 批准在等的阶段（Admin 的 `stageWaiting()`） */
  readonly waiting?: readonly { readonly id: string; readonly name: string }[];
  /** 调用者在 Admin 审核资格排除名单上的类别 */
  readonly exclusion?: ExclusionCategory | null;
}

/** 一项能不能走到（见文件说明）。 */
export type TeamErrorReach = 'reachable' | 'unreachable' | 'parity-defect';

/** 表里的一项。 */
export interface TeamProblemRule {
  readonly reach: TeamErrorReach;
  /** 为什么这样归类（能到达的一项可以为空） */
  readonly why: string;
  /** 阶段 E2 里 Admin 的守卫在同样的锁之下先拒，只有并发才走到平台自己的这一句 */
  readonly raceOnly?: true;
  /** 换成 Admin 的错误 */
  readonly admin: (error: TeamCommitError, facts: TeamRefusalFacts) => CollaborationError;
}

/** 表里用到的 Admin 说明：都是 `collaborationEnglish` 里的词条（合并条件的说明另在 `conditionRefusals`）。 */
export const adminMessages = {
  stale: '版本已变化，请刷新后重试',
  previewExpired: '合并预览已过期，请重新预览、检查和审核',
  conflictMoved: '冲突位置已变化，请刷新预览',
  duplicateResolution: '冲突选择重复',
  customValueMissing: '自定义冲突值不能为空',
  idempotencyKey: '幂等键已绑定其他请求或参数',
  idempotencyCommit: '相同版本 ID 不能修改内容或作者',
  diverged: '此分支已分叉，请另存为新分支',
  merged: '此分支已合并，请新建分支',
  openRequest: '分支已有打开的变更请求',
  requestIdTaken: '变更请求标识已存在',
  noBranch: '分支不存在',
  noRequest: '变更请求不存在',
  schemaDiffers: '工作台已登记这个编号的数据模式，内容与这份清单不同',
  schemaNotNewer: '数据模式版本必须递增',
  schemaViolations: '主干数据不符合新的数据模式',
  reviewRequired: '主干保护需要审核，请先送审',
  stageWaiting: '前置审批阶段尚未完成',
  noPermission: '当前用户没有操作权限',
  noMergePermission: '没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并',
  notManager: '没有管理此变更请求的权限',
  ownerOnly: '只有分支所有者可以编辑这条分支',
  closedOrMerged: '变更请求已关闭或合并',
  submitFirst: '先送审',
  autoMergeOn: '自动合并已开启',
  autoMergeOff: '自动合并没有开启',
  autoMergeNeedsStages: '主干保护为无需审核时没有自动合并',
  previewStillCurrent: '合并预览仍是当前的，不需要刷新',
  nothingToDismiss: '没有可撤销的阻塞意见',
  notListed: '你不在任何审批阶段的审核人名单里',
  ownReview: '不能审核自己的变更请求',
  ownerReview: '你是这条分支的当前或历任所有者，不能审核它的变更请求',
  authorReview: '你写过这条分支上的版本，不能审核它的变更请求',
  manualApprove: '你在当前合并预览上手动填写过取值，不能批准它',
  ownDismiss: '不能撤销自己变更请求上的阻塞意见',
  branchDismiss: '你持有过或写过这条分支，不能撤销阻塞意见',
  manualDismiss: '你在当前合并预览上手动填写过取值，不能撤销阻塞意见',
  invalidRequest: '请求字段不合法',
  stageShape: '审批阶段或人数无效',
  stageOrder: '审批前置阶段必须位于当前阶段之前',
  noPreview: '尚未生成最终合并预览，检查未通过',
  unknownEntity: '实体不受支持',
  unknownField: '字段不受支持',
  valueRequired: '必填项不能为空',
  valueTaken: '取值必须唯一',
  relationMissing: '关联记录不存在',
  valueNotAllowed: '取值不在允许范围内',
  valueMalformed: '字段值格式错误',
  valueOutOfRange: '数值超出允许的范围',
  stageReviewers: '阶段审核人没有审核权限',
  keepApprovals: '需要审核时才能开启保留批准',
  normalOnly: '分支上的版本必须是普通版本',
  authorMustBeCaller: '新版本的作者必须是当前用户',
  parentChain: '版本的父链不连续',
  contentMismatch: '版本内容与其父版本不一致',
  tooManyChanges: '单个版本最多包含 10000 项变更',
  branchTooLong: '分支上的版本太多（超过 10000 个），无法生成合并预览',
  recheck: '合并预览与重新检查的结果不一致',
  unresolved: '还有未解决的冲突',
  checksFailed: '最终结果检查未通过',
  pushFirst: '先推送分支的修改再创建变更请求',
  nothingPushed: '分支没有已推送的版本',
  nothingToMerge: '这条分支还没有可合并的修改',
  allOnMain: '分支上的修改已全部在主干上，没有可合并的修改',
  mergeBranchConflict: '与主干有同字段冲突：先更新分支，再合并到主干',
  mergeBranchChecks: '合并之后有检查不通过：修改后再推送，或先更新分支',
  carriesMerged: carriesMergedMessage,
  deployOnly: '数据模式只由部署登记',
  fingerprint: '版本指纹与内容不一致',
  batchSize: '一次推送需要 1～100 个版本',
  bodyLimit: '请求不能超过 4 MiB',
  jsonMalformed: 'JSON 格式错误',
  jsonRequired: '需要 JSON 请求',
  requestMalformed: '请求格式错误',
  // 扩展的 `ext:admin_meta` 与 `ext:admin_path`：只有不经 Admin 的客户端、直接调用平台入口的请求才遇到（构建计划 X6）
  adminMeta: '请求没有写明是哪一种 Admin 操作，或写的与它不符',
  adminPath: '这个操作不能直接向平台发送，请在工作台里进行',
  sessionExpired: sessionExpiredMessage,
  network: '网络中断：没有收到服务端的回应，可以按原请求重试',
  unavailable: '服务暂时不可用，请稍后按原请求重试',
  uncertain: '请求结果不确定，请确认或重试原请求',
  cancelled: '上下文已切换'
} as const;

const m = adminMessages;

/** Admin 错误（说明都是词条）。 */
const admin = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new CollaborationError(code, message, details);

/** 取调用方交进来的一项详情；缺了说明调用方没按这一行读，按内部错误抛出。 */
function need<F extends { readonly command: TeamCommandType }, K extends keyof F>(facts: F, key: K): NonNullable<F[K]> {
  const value = facts[key];
  if (value === undefined || value === null) throw new Error(`refusal facts for ${facts.command} lack ${String(key)}`);
  return value;
}

/** 平台回应里的一个数组；没有这一项即没有内容。 */
const listed = <T>(value: unknown): readonly T[] => (Array.isArray(value) ? (value as T[]) : []);

/**
 * 登记数据模式时平台报的一处不合格，Admin 的说明。走到这里的都是 Admin 自己的检查放行了的记录，不能再照字段的规则推出说明（推出来是
 * 「没有问题」），只按平台说的是哪一种写。
 */
const violationMessages: Readonly<Record<TeamCheckFinding['problem'], string>> = {
  unknown_entity: m.unknownEntity,
  unknown_field: m.unknownField,
  required: m.valueRequired,
  unique: m.valueTaken,
  reference: m.relationMissing,
  value: m.valueNotAllowed,
  type: m.valueMalformed,
  format: m.valueMalformed,
  range: m.valueOutOfRange
};
/** 平台报的一处不合格换成 Admin 的一处检查；整条记录的问题落在 `$record` 上（同 `server/schemas.ts` 的 `schemaViolations()`）。 */
const violationCheckOf = ({ entityId, field, problem }: TeamCheckFinding): Check => ({
  recordId: entityId,
  field: field ?? '$record',
  message: violationMessages[problem]
});

/** 走不到的一项：真走到了按内部错误抛出（交给命令入口的错误上报），不猜成某个 Admin 错误。 */
const unreachable = (why: string): TeamProblemRule => ({
  reach: 'unreachable',
  why,
  admin: error => {
    throw new Error(`unreachable platform refusal ${error.code}/${String(error.details['problem'])}: ${why}`);
  }
});
/** 固定的一项。 */
const fixed = (reach: TeamErrorReach, why: string, code: string, message: string): TeamProblemRule => ({
  reach,
  why,
  admin: () => admin(code, message)
});
/** 标成只有并发才走到（{@link TeamProblemRule.raceOnly}）。 */
const raced = (rule: TeamProblemRule): TeamProblemRule => ({ ...rule, raceOnly: true });
/** Admin 的守卫先拒同一件事的一项：两边规则没有差异时，平台自己的这一句只有并发才走到。 */
const guardedFirst = (why: string, code: string, message: string): TeamProblemRule =>
  raced(fixed('parity-defect', why, code, message));
/** 按命令取说法的一项：表里没有的命令按内部错误抛出。 */
const byCommand = (
  reach: TeamErrorReach,
  why: string,
  code: string,
  messages: Partial<Record<TeamCommandType, string>>
): TeamProblemRule => ({
  reach,
  why,
  admin: (error, facts) => {
    const message = messages[facts.command];
    if (message === undefined)
      throw new Error(`platform refusal ${String(error.details['problem'])} is not expected on ${facts.command}`);
    return admin(code, message);
  }
});

/** 修订号不符：Admin 的「版本已变化」，详情是 Admin 编号的现值。 */
const staleWithCurrent = (facts: TeamRefusalFacts) => admin('stale', m.stale, { current: need(facts, 'current') });

/** 被排除的审核者：按 Admin 的排除类别与命令给各自的说法。 */
function excluded(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  const category = need(facts, 'exclusion');
  const review: Record<ExclusionCategory, string> = {
    author: m.ownReview,
    owner: m.ownerReview,
    'version-author': m.authorReview,
    'manual-value': m.manualApprove
  };
  const dismiss: Record<ExclusionCategory, string> = {
    author: m.ownDismiss,
    owner: m.branchDismiss,
    'version-author': m.branchDismiss,
    'manual-value': m.manualDismiss
  };
  if (facts.command === 'review' || facts.command === 'approve_merge') return admin('forbidden', review[category]);
  if (facts.command === 'dismiss') return admin('forbidden', dismiss[category]);
  throw new Error(`platform refusal ${String(error.details['problem'])} is not expected on ${facts.command}`);
}
const exclusionRule = raced({
  reach: 'parity-defect',
  why: "Admin's review guards refuse excluded reviewers first (author, past owners, version authors, manual-value generator)",
  admin: excluded
});

/** 缺某项权限：一键合并缺合并权有自己的说法，其余是「没有操作权限」。 */
const needsRule = (permission: string): TeamProblemRule =>
  raced({
    reach: 'parity-defect',
    why: "Admin's guards check the six permissions first",
    admin: (_error, facts) =>
      admin(
        'forbidden',
        facts.command === 'merge_branch' && permission === 'merge' ? m.noMergePermission : m.noPermission
      )
  });

/** 合并预览没有改动：一键合并与合并各有说法。 */
const emptyPreview = (facts: TeamRefusalFacts): CollaborationError => {
  if (facts.command === 'merge_branch') return admin('empty', m.allOnMain);
  if (facts.command === 'merge' || facts.command === 'approve_merge' || facts.command === 'review')
    return admin(conditionRefusals.changes.code, conditionRefusals.changes.message);
  throw new Error(`an empty merge preview is not expected on ${facts.command}`);
};

/** 平台回应里除 `problem` 之外的详情。 */
const detailsOf = (error: TeamCommitError): Record<string, unknown> =>
  Object.fromEntries(Object.entries(error.details).filter(([key]) => key !== 'problem'));

/**
 * 交换记录的解析（逐条的格式）与批次形状：说法与详情同 Admin 的命令解析（`commit.ts` 的 `parseCommits()`）。
 */
const exchangeRule = (message: string): TeamProblemRule => ({
  reach: 'reachable',
  why: "stage C's command parser applies the same rules first; the platform HTTP entry answers with them",
  admin: error => admin('invalid', message, { ...error.details })
});
const recordProblems = [
  'not_object',
  'missing_field',
  'unknown_field',
  'invalid_field',
  'invalid_created_at',
  'not_json_value'
] as const;
const exchangeRules = Object.fromEntries([
  ...recordProblems.map(problem => [problem, exchangeRule(m.invalidRequest)] as const),
  ...Object.entries(batchMessages).map(([problem, message]) => [problem, exchangeRule(message)] as const)
]);

/**
 * 平台解析请求体时拒绝、而 Admin 的守卫另有说法的几个字段（`details.field`）：平台的 HTTP 入口先解析请求体，再运行带 Admin 守卫的钩子。
 * 阶段标识按 Admin 的命令解析已是合法的写法，平台在这里拒绝的只有重复；人数同理只有不在 1～100 之间；前置阶段只有不在当前阶段之前。
 */
const parsedFields: readonly {
  readonly command: TeamCommandType;
  readonly field: RegExp;
  readonly code: string;
  readonly message: string;
}[] = [
  { command: 'policy', field: /^policy\.stages\[\d+\]\.(?:id|minimum)$/, code: 'invalid', message: m.stageShape },
  { command: 'policy', field: /^policy\.stages\[\d+\]\.after\[\d+\]$/, code: 'invalid', message: m.stageOrder },
  { command: 'review', field: /^candidateId$/, code: 'candidate', message: m.noPreview }
];

/** 平台的解析拒绝的字段：Admin 的守卫对它另有说法时照守卫的，其余是「请求字段不合法」。 */
function invalidField(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  const refused = String(error.details['field']);
  const rule = parsedFields.find(({ command, field }) => command === facts.command && field.test(refused));
  return rule === undefined ? admin('invalid', m.invalidRequest) : admin(rule.code, rule.message);
}

/** 平台的 HTTP 入口先判的。 */
const entryRule = (code: string, message: string) =>
  fixed(
    'reachable',
    "only the platform HTTP entry checks this; stage C's entry calls the engine directly",
    code,
    message
  );
/** 平台解析推送时拒绝的存不下的内容：先于任何钩子判，说不出是哪一处。 */
const unstorableRule = fixed(
  'reachable',
  'the platform parses the upload before any extension hook; the browser refuses the same ids, record values and timestamps in parseCommits() before it sends',
  'invalid',
  m.invalidRequest
);
const clientOnly = unreachable(
  "thrown only by the platform's sync, download and session classes, which Admin commands never go through"
);
const bootstrapped = unreachable(
  "Admin's initialise creates the team, registers the workbench and writes the trunk root in one transaction"
);

/**
 * 平台的 `problem` 到 Admin 错误：平台源码里写出的每一个，加上拼出来的缺权限、平台的两种回避与交换记录的解析和批次形状。
 */
export const teamProblemTable: Readonly<Record<string, TeamProblemRule>> = {
  // 上传
  source_merged: raced(fixed('reachable', '', 'state', m.merged)),
  merge_not_uploadable: fixed(
    'reachable',
    "the platform parses the upload before the engine runs, so a merge-kind version is refused before Admin's quota check",
    'invalid',
    m.normalOnly
  ),
  unstorable_value: unstorableRule,
  unstorable_created_at: unstorableRule,
  fingerprint_mismatch: {
    reach: 'reachable',
    why: "stage C's entry recomputes the fingerprints with the platform function first",
    admin: error => admin('invalid', m.fingerprint, detailsOf(error))
  },
  batch_limit: entryRule('invalid', m.batchSize),
  protected_ref: unreachable('Admin only uploads to tasks/<branch> and never advances the trunk directly'),
  ...exchangeRules,
  // 建 PR 与组合命令
  pull_exists: guardedFirst(
    "Admin's pr and submit guards refuse an ongoing change request on the branch first",
    'exists',
    m.openRequest
  ),
  pull_id_taken: guardedFirst("Admin's guards refuse a taken change request id first", 'exists', m.requestIdTaken),
  no_source: guardedFirst("Admin's guards refuse an unregistered branch first", 'not_found', m.noBranch),
  source_moved: raced({
    reach: 'parity-defect',
    why: "Admin's submit and merge_branch guards compare the dialog's branch head first",
    admin: (_error, facts) => staleWithCurrent(facts)
  }),
  source_is_trunk: unreachable('Admin change requests always come from tasks/<branch>'),
  same_source: unreachable("retargets only come from Admin's succeed, whose new branch differs from the old one"),
  review_required: guardedFirst(
    "Admin's merge_branch guard refuses by trunk protection first",
    'state',
    m.reviewRequired
  ),
  not_source_author: guardedFirst("Admin's merge_branch guard checks the branch owner first", 'forbidden', m.ownerOnly),
  nothing_to_merge: byCommand(
    'parity-defect',
    "Admin's guards refuse head == base first; reopening review on an empty succeeded branch reaches it",
    'empty',
    {
      pr: m.pushFirst,
      submit: m.pushFirst,
      candidate: m.nothingPushed,
      pr_state: m.nothingPushed,
      merge_branch: m.nothingToMerge
    }
  ),
  already_merged: fixed(
    'reachable',
    'the source carries versions already squashed into the trunk (shared with a merged branch it was saved from or that was saved from it); D-45 item 1 and D-56 take the platform refusal',
    'ancestry',
    m.carriesMerged
  ),
  task_too_long: fixed(
    'parity-defect',
    "the platform walks at most 10000 task versions; Admin's member share usually stops this first, a quota override can reach it",
    'limit',
    m.branchTooLong
  ),
  trunk_inconsistent: unreachable(
    'trunk merge records disagreeing with the trunk head is storage corruption, not a user refusal'
  ),
  candidate_inconsistent: unreachable(
    'a candidate history disagreeing with storage is storage corruption, not a user refusal'
  ),
  unit_not_applicable: fixed(
    'parity-defect',
    "Admin's upload verifies pre-images first, so stored history always applies",
    'invalid',
    m.contentMismatch
  ),
  too_many_records: fixed('reachable', '', 'limit', m.tooManyChanges),
  // 冲突选择
  unused_resolution: fixed('reachable', '', 'stale', m.conflictMoved),
  invalid_resolution: fixed(
    'parity-defect',
    'team-keys validates whole-record values first, so only a custom choice without a value is left; Admin judges that value only when the key hits a conflict',
    'invalid',
    m.customValueMissing
  ),
  duplicate_resolution: fixed('reachable', '', 'invalid', m.duplicateResolution),
  resolution_limit: entryRule('invalid', m.invalidRequest),
  // 状态与转换
  not_open: guardedFirst("Admin's guards refuse by change request status first", 'state', m.closedOrMerged),
  draft: guardedFirst("Admin's review and merge guards require review status first", 'state', m.submitFirst),
  invalid_transition: raced({
    reach: 'parity-defect',
    why: "Admin's guards refuse by change request status first; a transition to the status it already has only refuses when it carries more, which is submit on a draft someone else submitted",
    admin: (_error, { command }) =>
      command === 'submit' ? admin('exists', m.openRequest) : admin('state', m.closedOrMerged)
  }),
  needs_steer: guardedFirst(
    "Admin's guards refuse callers who cannot manage the change request first",
    'forbidden',
    m.notManager
  ),
  refresh_only: guardedFirst(
    "Admin's candidate guard refuses review-only callers with resolutions first",
    'forbidden',
    m.notManager
  ),
  candidate_current: guardedFirst(
    "Admin's candidate guard refuses refreshing a current preview first",
    'state',
    m.previewStillCurrent
  ),
  needs_retarget: fixed('parity-defect', 'succeed checks the branch owner first', 'forbidden', m.ownerOnly),
  // 审核
  not_a_stage_reviewer: guardedFirst(
    "Admin's review guards refuse callers listed in no stage first",
    'forbidden',
    m.notListed
  ),
  not_approvable: raced({
    reach: 'parity-defect',
    why: "Admin's approval gate refuses conflicts, then checks, first",
    admin: (_error, facts) =>
      need(facts, 'conflictCount') > 0 ?
        admin('conflict', m.unresolved)
      : admin('checks', m.checksFailed, { checks: need(facts, 'checks') })
  }),
  nothing_to_dismiss: guardedFirst(
    "Admin's dismiss guard refuses when no change request is still sent back on the branch",
    'state',
    m.nothingToDismiss
  ),
  self_review: exclusionRule,
  excluded_reviewer: exclusionRule,
  // 合并
  empty_result: {
    reach: 'reachable',
    why: 'merge_branch generates and merges inside the platform, which refuses an empty result first',
    admin: (_error, facts) => emptyPreview(facts)
  },
  rules_changed: guardedFirst("Admin's merge guards refuse an expired preview first", 'stale', m.previewExpired),
  recomputed_differs: fixed('reachable', '', 'checks', m.recheck),
  // 自动合并
  auto_merge_enabled: guardedFirst("Admin's guards refuse enabling twice first", 'state', m.autoMergeOn),
  auto_merge_disabled: guardedFirst("Admin's guards refuse disabling when not enabled first", 'state', m.autoMergeOff),
  no_stages: guardedFirst("Admin's guards refuse by trunk protection first", 'state', m.autoMergeNeedsStages),
  // 主干保护
  invalid_reviewers: guardedFirst(
    "Admin's policy guard refuses stage reviewers without review first",
    'invalid',
    m.stageReviewers
  ),
  not_member: unreachable(
    "only appears inside the per-reviewer details of invalid_reviewers, never as the error's problem"
  ),
  needs_review: unreachable(
    "only appears inside the per-reviewer details of invalid_reviewers, never as the error's problem"
  ),
  keep_approvals_without_stages: fixed(
    'reachable',
    "the platform parses the policy before the hook runs Admin's guards, so it refuses first; stage C's guard says the same",
    'invalid',
    m.keepApprovals
  ),
  // 数据模式（部署登记）
  schema_content_differs: fixed('reachable', '', 'idempotency', m.schemaDiffers),
  schema_version_not_newer: fixed('reachable', '', 'invalid', m.schemaNotNewer),
  schema_violations: {
    reach: 'reachable',
    why: "the registration runs Admin's own checks first, so only a record the two sides judge differently gets here",
    admin: ({ details }) =>
      admin('checks', m.schemaViolations, {
        checks: listed<TeamCheckFinding>(details['violations']).slice(0, reportedViolations).map(violationCheckOf),
        total: details['total']
      })
  },
  schema_deploy_only: entryRule('forbidden', m.deployOnly),
  invalid_schema: unreachable("team-schema's manifest translation is tested to pass the platform parser"),
  trunk_fixed: unreachable('schema deploys always use the trunk shared'),
  trunk_not_empty: unreachable(
    "checked only on the first registration, which Admin's initialise makes on an empty partition"
  ),
  no_team: bootstrapped,
  no_trunk: bootstrapped,
  no_workbench: bootstrapped,
  // 缺权限
  ...Object.fromEntries(permissions.map(permission => [`needs_${permission}`, needsRule(permission)])),
  // 请求本身
  invalid_request: {
    reach: 'reachable',
    why: "the platform parses the body before the hook runs Admin's guards: the stage rules and an approval without a preview are refused here first; any other field means the field rules differ",
    admin: invalidField
  },
  invalid_json: entryRule('invalid', m.jsonMalformed),
  invalid_path: entryRule('invalid', m.requestMalformed),
  content_type: entryRule('invalid', m.jsonRequired),
  body_limit: entryRule('limit', m.bodyLimit),
  // 客户端代码
  commit_too_large: clientOnly,
  invalid_squash: clientOnly,
  no_pull: clientOnly
};

/** 平台的阻塞原因落在 Admin 合并条件的哪一项。 */
const blockerKeys: Readonly<Record<string, ConditionKey>> = {
  closed: 'status',
  draft: 'status',
  no_candidate: 'preview',
  stale: 'preview',
  conflicts: 'conflicts',
  checks_failed: 'checks',
  empty: 'changes',
  changes_requested: 'blockers',
  approvals_missing: 'stages',
  'ext:checks': 'checks',
  'ext:lineage': 'lineage',
  'ext:sent_back': 'blockers',
  'ext:required_thread': 'threads'
};

/** 阻塞原因（平台的与扩展的）换成合并条件；认不得的原因按内部错误抛出。 */
function blockedKeys(error: TeamCommitError): ConditionKey[] {
  const reasons = error.details['reasons'];
  const extension = error.details['extension'];
  const names = [
    ...(Array.isArray(reasons) ? reasons.filter(reason => reason !== 'extension') : []),
    ...(Array.isArray(extension) ? extension.map(item => (item as { reason: unknown }).reason) : [])
  ];
  return names.map(name => {
    const key = typeof name === 'string' ? blockerKeys[name] : undefined;
    if (key === undefined) throw new Error(`unknown merge blocker ${String(name)}`);
    return key;
  });
}

/** 没满足的是合并条件的哪一项，或前置审批阶段没完成（`waiting`）。 */
type BlockedKey = ConditionKey | 'waiting';

/** 没满足的里报哪一项：前置阶段没完成单独报；其余取 Admin 合并条件顺序里排第一的那一项。 */
function blockedKey(error: TeamCommitError): BlockedKey {
  const reasons = error.details['reasons'];
  if (Array.isArray(reasons) && reasons.includes('stage_waiting')) return 'waiting';
  const keys = blockedKeys(error);
  const first = conditionKeys.find(key => keys.includes(key));
  if (first === undefined) throw new Error('a blocked refusal without any reason');
  return first;
}

/** 一项没满足的错误码与说法：同合并校验；一键合并的冲突与检查有自己的说法。 */
function blockedText(key: BlockedKey, command: TeamCommandType): { readonly code: string; readonly message: string } {
  if (key === 'waiting') return { code: 'stage', message: m.stageWaiting };
  const { code, message } = conditionRefusals[key];
  if (command === 'merge_branch' && key === 'conflicts') return { code, message: m.mergeBranchConflict };
  if (command === 'merge_branch' && key === 'checks') return { code, message: m.mergeBranchChecks };
  return { code, message };
}

/** 一项没满足的详情，按调用方读好的状态。 */
function blockedDetails(key: BlockedKey, facts: TeamRefusalFacts): Record<string, unknown> {
  const branch = facts.command === 'merge_branch';
  if (key === 'waiting') return { waiting: need(facts, 'waiting') };
  if (key === 'conflicts' && branch) return { ...need(facts, 'conflictReport') };
  if (key === 'checks' && branch) return { ...need(facts, 'checkReport') };
  if (key === 'checks') return { checks: need(facts, 'checks') };
  if (key === 'lineage') return { limit: lineageLimit };
  if (key === 'blockers' || key === 'threads') return { ...need(facts, 'blocking') };
  return key === 'stages' ? { stages: need(facts, 'stages') } : {};
}

/** 合并条件没满足：说法取排第一的那一项，详情按调用方读好的状态。 */
function blocked(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  const key = blockedKey(error);
  const { code, message } = blockedText(key, facts.command);
  return admin(code, message, blockedDetails(key, facts));
}

/** 走不到的错误码：每个平台错误都带 problem 的码，或只在 HTTP 入口出现的码。 */
const noProblem = (code: TeamCommitErrorCode): TeamCodeRule => ({
  admin: () => {
    throw new Error(`a platform ${code} refusal without a problem`);
  }
});

/** 合并类的 stale：来源或目标已不是头是「合并预览已过期」，否则「版本已变化」。 */
function staleMerge(facts: TeamRefusalFacts): CollaborationError {
  if (facts.command === 'review') return admin('stale', m.previewExpired);
  if (facts.command !== 'merge' && facts.command !== 'approve_merge')
    throw new Error(`a platform stale refusal without a problem is not expected on ${facts.command}`);
  return need(facts, 'previewExpired') ? admin('stale', m.previewExpired) : staleWithCurrent(facts);
}

/** 没有 `problem` 的平台错误里的一项。 */
export type TeamCodeRule = Pick<TeamProblemRule, 'raceOnly' | 'admin'>;

/** 没有 `problem` 的平台错误：按错误码，穷尽平台的全部错误码。 */
export const teamCodeTable: Readonly<Record<TeamCommitErrorCode, TeamCodeRule>> = {
  unauthenticated: noProblem('unauthenticated'),
  invalid: noProblem('invalid'),
  limit: noProblem('limit'),
  state: noProblem('state'),
  empty: noProblem('empty'),
  internal: noProblem('internal'),
  // 命令入口按 SQLSTATE 另给原因与建议的等待（`server/team-errors.ts`），浏览器只知道暂时不可用
  unavailable: { admin: () => admin('unavailable', m.unavailable) },
  // 上传：作者不是调用者（带 commitId）与没有编辑权；PR 命令：不是有效成员
  forbidden: {
    admin: error => admin('forbidden', error.details['commitId'] === undefined ? m.noPermission : m.authorMustBeCaller)
  },
  not_found: { admin: () => admin('not_found', m.noRequest) },
  diverged: {
    raceOnly: true,
    admin: error => admin('diverged', m.diverged, { remoteHead: error.details['head'] })
  },
  ancestry: { raceOnly: true, admin: () => admin('ancestry', m.parentChain) },
  // 上传：同一个提交 ID 已经存了另一份内容；其余：修订号不符
  conflict: {
    raceOnly: true,
    admin: (_error, facts) =>
      facts.command === 'upload' ? admin('idempotency', m.idempotencyCommit) : staleWithCurrent(facts)
  },
  idempotency: { admin: () => admin('idempotency', m.idempotencyKey) },
  stale: { raceOnly: true, admin: (_error, facts) => staleMerge(facts) },
  // 不只是并发：一键合并时扩展的守卫还没有合并预览，冲突与检查由平台生成预览之后判
  blocked: { admin: blocked }
};

/** 扩展能用的 Admin 错误码（`ext:` 之后的名字）；`unauthenticated`、`unavailable` 与内部错误不由扩展给出。 */
export const extensionAdminCodes = [
  'forbidden',
  'invalid',
  'not_found',
  'exists',
  'state',
  'stale',
  'empty',
  'conflict',
  'checks',
  'limit',
  'ancestry',
  'diverged',
  'idempotency',
  'review',
  'thread',
  'approval',
  'stage',
  'candidate'
] as const;
/** 扩展能用的 Admin 错误码。 */
export type ExtensionAdminCode = (typeof extensionAdminCodes)[number];

const isExtensionAdminCode = (value: string): value is ExtensionAdminCode =>
  (extensionAdminCodes as readonly string[]).includes(value);

/** 按规则起名的扩展拒绝（不是 Admin 错误码）换成哪个 Admin 错误码。 */
const extensionRules: Readonly<Record<string, ExtensionAdminCode>> = {
  lineage: 'limit',
  sent_back: 'review',
  required_thread: 'thread',
  admin_meta: 'invalid',
  admin_path: 'forbidden'
};
/** 公开商品的发布触发器给出的拒绝：`catalog_` 加原因。 */
const catalogPrefix = 'catalog_';

/** 扩展的拒绝在 Admin 里的错误码；认不得的名字按内部错误抛出。 */
function extensionCodeOf(name: string): ExtensionAdminCode {
  if (isExtensionAdminCode(name)) return name;
  if (Object.hasOwn(extensionRules, name)) return extensionRules[name];
  if (name.startsWith(catalogPrefix)) return 'invalid';
  throw new Error(`unknown extension refusal ext:${name}`);
}

/**
 * 平台的拒绝按封闭的表换成 Admin 错误，详情取调用方读好的状态。命令入口用它（`server/team-errors.ts` 的 `adminErrorOf()`），浏览器用
 * {@link adminErrorOf}。
 *
 * @param error - 平台的错误
 * @param facts - 要按状态才写得出的详情（见 {@link TeamRefusalFacts}）
 * @returns Admin 错误
 * @throws Error 表里没有的 `problem`、认不得的 `ext:` 名字、走不到的一项真的走到了，或缺了这一行要的详情
 */
export function refusalErrorOf(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  const problem = error.details['problem'];
  if (typeof problem !== 'string') return teamCodeTable[error.code].admin(error, facts);
  if (problem.startsWith('ext:')) return admin(extensionCodeOf(problem.slice(4)), error.message, detailsOf(error));
  if (!Object.hasOwn(teamProblemTable, problem)) throw new Error(`unmapped platform refusal ${error.code}/${problem}`);
  return teamProblemTable[problem].admin(error, facts);
}

// ———————————————————————————————————————— 浏览器：平台的回应 ————————————————————————————————————————

/**
 * 一次请求在传输上怎么结束的：得到了平台的回应（`answered`）；自动重发用尽仍没有收到回应（`network`）或仍是暂时不可用（`unavailable`）；
 * 收到的不是平台的回应、不知道有没有执行（`uncertain`）；重发之前账号或团队已切换（`cancelled`）。
 */
export type TransportOutcome = 'answered' | 'network' | 'unavailable' | 'uncertain' | 'cancelled';

/**
 * 浏览器换平台的拒绝时知道的：哪一条命令，以及 {@link replyFactsNeeded} 点到的几项。`current` 是重读到的 Admin 变更请求修订号（平台的
 * 修订号是另一个编号，不能给用户看）。
 */
export interface TeamReplyFacts extends Pick<
  TeamRefusalFacts,
  'command' | 'current' | 'conflictCount' | 'checks' | 'exclusion'
> {
  /** 一键合并的冲突与检查：工作台此刻的数据模式清单 */
  readonly schema?: SchemaManifest;
  /**
   * 一键合并的冲突与检查：{@link reportedRecords} 点到的每条记录的整行，记录显示名与检查的说明按它写。先取分支在命令预期来源头上的
   * 内容，分支上没有（已删除）再依次取主干头、两者的共同起点；都没有时写 null，漏了一条会报错。`duplicates` 里的记录也要有。
   */
  readonly records?: Readonly<Record<string, DataRow | null>>;
  /** 一键合并的检查：{@link contestedPlaces} 点到的几处唯一按合并结果判过之后，Admin 报的几处（`checks.ts` 的 `duplicatePlaces()`） */
  readonly duplicates?: readonly FieldPlace[];
}
/** 平台的回应里没有、要调用方先读的一项。 */
export type TeamReplyFact = Exclude<keyof TeamReplyFacts, 'command'>;

/** 预期修订号是审核修订号的命令：两边同一个编号，现值在平台的回应里。 */
const reviewerCommands: readonly TeamCommandType[] = ['review', 'dismiss', 'approve_merge'];

/** 「版本已变化」的现值里平台的回应已经给出的：分支头、审核修订号与主干保护的修订号；没有给出的为 undefined。 */
function repliedCurrent({ code, details }: TeamCommitError, command: TeamCommandType): number | string | undefined {
  if (details['problem'] === 'source_moved') return details['source'] as string;
  if (code !== 'conflict') return undefined;
  if (command === 'policy') return details['policyRevision'] as number;
  return reviewerCommands.includes(command) ? (details['revision'] as number) : undefined;
}

/** 几种 `problem` 要先读的：平台不说是冲突还是检查、是哪一类回避。 */
const problemFacts: Readonly<Record<string, readonly TeamReplyFact[]>> = {
  not_approvable: ['conflictCount', 'checks'],
  self_review: ['exclusion'],
  excluded_reviewer: ['exclusion']
};

/** 一键合并的结果里清单没有的实体或字段：Admin 的合并不当作一处检查，整笔以 `invalid` 拒绝。 */
const unfitMessages: Partial<Record<TeamCheckFinding['problem'], string>> = {
  unknown_entity: m.unknownEntity,
  unknown_field: m.unknownField
};
/** 一键合并的结果不符合清单的说明；没有这样的发现为 undefined。 */
const unfitMessage = (error: TeamCommitError): string | undefined =>
  listed<TeamCheckFinding>(error.details['findings'])
    .map(({ problem }) => unfitMessages[problem])
    .find(message => message !== undefined);

/** 按记录标识排（同 Admin 的三方合并与检查，按编码单元比较），同一条记录里保持原来的先后；平台先按实体分，再按标识。 */
const byRecord = <T extends { readonly entityId: string }>(places: readonly T[]): readonly T[] =>
  [...places].sort((a, b) =>
    a.entityId < b.entityId ? -1
    : a.entityId > b.entityId ? 1
    : 0
  );

/** 去掉命名空间的一处：Admin 的记录标识跨实体唯一，不看它。 */
type AdminPlace = Omit<TeamConflictLocation, 'namespace'>;
/** 去掉命名空间的一处检查发现。 */
type AdminFinding = Omit<TeamCheckFinding, 'namespace'>;

/** 一键合并没满足时平台报的冲突与检查。 */
interface ReportedIssues {
  readonly conflicts: readonly TeamConflictLocation[];
  readonly findings: readonly TeamCheckFinding[];
}
/** 一键合并要逐处写明的冲突，没有冲突时是检查；不是一键合并的这种拒绝，或整笔以 `invalid` 拒绝的，两样都为空。 */
function issuesOf(error: TeamCommitError, command: TeamCommandType): ReportedIssues {
  const { code, details } = error;
  if (command !== 'merge_branch' || code !== 'blocked' || unfitMessage(error) !== undefined)
    return { conflicts: [], findings: [] };
  const conflicts = listed<TeamConflictLocation>(details['conflicts']);
  return { conflicts, findings: conflicts.length > 0 ? [] : listed<TeamCheckFinding>(details['findings']) };
}

/**
 * 一键合并因检查被拒时，平台报了「唯一」、Admin 报不报要看合并结果的几处：平台对取值相同的每条改动过的记录都报，Admin 不报按标识排在
 * 第一的持有者，也不报取值本身不合格的。同一实体的同一字段上只有一处时不用看：取值相同的另一条必定在主干上没有改动过，两边都报一处。
 *
 * @param error - 平台回应的错误
 * @param command - 哪一条命令
 * @returns 要按合并结果判的几处，判过之后交进 {@link TeamReplyFacts.duplicates}；没有为空
 */
export function contestedPlaces(error: TeamCommitError, command: TeamCommandType): readonly FieldPlace[] {
  const unique = issuesOf(error, command).findings.flatMap(({ entity, entityId, field, problem }) =>
    problem === 'unique' && field !== null ? [{ entity, entityId, field }] : []
  );
  const byField = Map.groupBy(unique, ({ entity, field }) => `${entity}/${field}`);
  return [...byField.values()].filter(places => places.length > 1).flat();
}

/** 平台报的检查里 Admin 一定也报的：去掉 {@link contestedPlaces} 点到的几处唯一。 */
function settledFindings(error: TeamCommitError, command: TeamCommandType): readonly TeamCheckFinding[] {
  const contested = new Set(contestedPlaces(error, command).map(({ entityId, field }) => `${entityId}/${field}`));
  return issuesOf(error, command).findings.filter(
    ({ entityId, field, problem }) => problem !== 'unique' || !contested.has(`${entityId}/${field}`)
  );
}

/** 一键合并没满足时要逐处写明、不用看合并结果的冲突或检查，排好序再取前 {@link reportedIssues} 处；别的拒绝为空。 */
const reportedPlaces = (error: TeamCommitError, command: TeamCommandType): readonly TeamConflictLocation[] =>
  byRecord([...issuesOf(error, command).conflicts, ...settledFindings(error, command)]).slice(0, reportedIssues);

/** 扩展给的一条阻塞的详情；没有这条阻塞为 undefined。 */
const extensionBlocker = (error: TeamCommitError, reason: string) =>
  listed<TeamExtensionBlocker>(error.details['extension']).find(blocker => blocker.reason === reason)?.details;

/** 一键合并只被扩展补上的检查拦下时，扩展逐处写明的几项（条数多时只有前面的）；平台自己查出了检查、先报别的拦截项时为空。 */
function extensionChecks(error: TeamCommitError, command: TeamCommandType): readonly Check[] {
  const blocker = extensionBlocker(error, 'ext:checks');
  if (command !== 'merge_branch' || blocker === undefined || listed(error.details['findings']).length > 0) return [];
  return blockedKey(error) === 'checks' ? listed<Check>(blocker['checks']) : [];
}

/**
 * 一键合并因冲突或检查被拒时，要先读哪些记录才写得出显示名与检查的说明（交进 {@link TeamReplyFacts.records}）。要看合并结果的几处唯一
 * 另由 {@link contestedPlaces} 点到，不在其中。
 *
 * @param error - 平台回应的错误
 * @param command - 哪一条命令
 * @returns 记录标识，去重，按报出的顺序；别的拒绝为空
 */
export function reportedRecords(error: TeamCommitError, command: TeamCommandType): readonly string[] {
  const places = reportedPlaces(error, command).map(({ entityId }) => entityId);
  return [...new Set([...places, ...extensionChecks(error, command).map(({ recordId }) => recordId)])];
}

/**
 * 换这次拒绝之前要先读哪几项：平台的回应里没有，缺了 {@link adminErrorOf} 会报错。多数拒绝不用读。
 *
 * @param error - 平台回应的错误
 * @param command - 哪一条命令
 * @returns 要读的几项；不用读为空
 */
export function replyFactsNeeded(error: TeamCommitError, command: TeamCommandType): readonly TeamReplyFact[] {
  const problem = error.details['problem'];
  if (typeof problem === 'string') return Object.hasOwn(problemFacts, problem) ? problemFacts[problem] : [];
  if (contestedPlaces(error, command).length > 0) return ['schema', 'records', 'duplicates'];
  if (reportedRecords(error, command).length > 0) return ['schema', 'records'];
  const revision = error.code === 'conflict' && command !== 'upload';
  return revision && repliedCurrent(error, command) === undefined ? ['current'] : [];
}

/** 先读好的一条记录的整行；调用方漏读了这条，按内部错误抛出。 */
function rowOf(recordId: string, facts: TeamReplyFacts): DataRow | null {
  const records = need(facts, 'records');
  if (!Object.hasOwn(records, recordId)) throw new Error(`refusal facts for ${facts.command} lack record ${recordId}`);
  return records[recordId];
}

/** 一处冲突或检查落在的记录：它的实体模型与整行。 */
interface PlacedRecord {
  readonly entity: EntityModel;
  readonly row: DataRow | null;
}
/** 取一处所在的记录；调用方漏读了这条，或清单里没有这个实体，按内部错误抛出。 */
function placedRecord(place: AdminPlace, model: SchemaModel, facts: TeamReplyFacts): PlacedRecord {
  const row = rowOf(place.entityId, facts);
  const entity = model.entity(place.entity);
  if (entity === undefined) throw new Error(`the schema has no entity ${place.entity}`);
  return { entity, row };
}

/** 记录显示名：标题字段的文本，没有时为 null。 */
function titleOf({ title }: EntityModel, row: DataRow | null): string | null {
  const text = title === undefined ? undefined : row?.fields[title];
  return typeof text === 'string' ? text : null;
}

/** 一键合并里一处冲突或检查的位置。 */
const issueOf = ({ entityId, field, entity }: AdminPlace, record: PlacedRecord) => ({
  recordId: entityId,
  field,
  entity,
  title: titleOf(record.entity, record.row)
});

/** 扩展写明的一处检查：它不带实体，按先读好的记录补上实体与显示名；记录读不到、清单里没有它的实体时两样都是 null。 */
function extensionIssueOf({ recordId, field, message }: Check, facts: TeamReplyFacts) {
  const row = rowOf(recordId, facts);
  const entity = row === null ? undefined : schemaModel(need(facts, 'schema')).entity(row.entity);
  const named =
    entity === undefined ? { entity: null, title: null } : { entity: entity.entity, title: titleOf(entity, row) };
  return { recordId, field, message, ...named };
}

/**
 * 平台的一处发现是 Admin 的哪条检查规则。缺失的单值关联在 Admin 是「关联记录不存在」；取值的几种（类型、取值集合、格式、范围）由 Admin
 * 自己的规则对着这个取值判出是哪一条，判不出说明读到的不是平台判的那一份，按内部错误抛出。
 */
function checkRuleOf({ problem, entityId }: AdminFinding, field: RecordField, row: DataRow | null): CheckRule {
  if (problem === 'unique') return 'unique';
  if (problem === 'reference') return 'relation';
  if (problem === 'required') return field.target === undefined ? 'required' : 'relation';
  const value = row?.fields[field.name];
  const rule = value === undefined ? null : valueRule(field, value);
  if (rule === null) throw new Error(`Admin accepts ${entityId}.${field.name}, which the platform refused: ${problem}`);
  return rule;
}

/** 一条记录的检查分几步做，先后同 `checks.ts` 的 `recordChecks()`：必填、唯一、关联，最后是取值。 */
const checkSteps: readonly CheckRule[] = ['required', 'unique', 'relation'];
/** 一条规则在第几步。 */
const checkStep = (rule: CheckRule) => (checkSteps.includes(rule) ? checkSteps.indexOf(rule) : checkSteps.length);

/** 平台在一条记录上的几处发现换成 Admin 的几处检查：位置与说明，先后同 Admin——按检查的步骤，同一步里按清单的字段顺序。 */
function checksOf(findings: readonly AdminFinding[], record: PlacedRecord) {
  const { entity, row } = record;
  return findings
    .map(finding => {
      const field = finding.field === null ? undefined : entity.field(finding.field);
      if (field === undefined) throw new Error(`the schema has no field ${finding.entity}.${String(finding.field)}`);
      return { finding, field, rule: checkRuleOf(finding, field, row) };
    })
    .sort(
      (a, b) => checkStep(a.rule) - checkStep(b.rule) || entity.fields.indexOf(a.field) - entity.fields.indexOf(b.field)
    )
    .map(({ finding, field, rule }) => ({
      ...issueOf(finding, record),
      message: checkMessage(rule, field, entity, row?.fields[field.name] ?? null)
    }));
}

/** 一键合并的冲突详情：总数与逐处的位置。 */
function conflictReportOf(error: TeamCommitError, facts: TeamReplyFacts): Record<string, unknown> {
  const model = schemaModel(need(facts, 'schema'));
  const places = reportedPlaces(error, facts.command);
  return {
    conflictCount: listed<TeamConflict>(error.details['conflicts']).length,
    conflicts: places.map(place => issueOf(place, placedRecord(place, model, facts)))
  };
}

/** 一键合并的检查里 Admin 报的全部：一定报的，加上要看合并结果的几处唯一里 Admin 报的。 */
function adminFindings(error: TeamCommitError, facts: TeamReplyFacts): readonly AdminFinding[] {
  const settled = settledFindings(error, facts.command);
  if (contestedPlaces(error, facts.command).length === 0) return settled;
  return [...settled, ...need(facts, 'duplicates').map(place => ({ ...place, problem: 'unique' as const }))];
}

/** 一键合并的检查详情：平台的检查逐处写明在哪与说明；只有扩展补上的检查时，条数与逐处的位置按它给的。 */
function checkReportOf(error: TeamCommitError, facts: TeamReplyFacts): Record<string, unknown> {
  if (listed(error.details['findings']).length === 0) {
    const checks = extensionChecks(error, facts.command).map(check => extensionIssueOf(check, facts));
    return { checkCount: extensionBlocker(error, 'ext:checks')?.['count'], checks };
  }
  const model = schemaModel(need(facts, 'schema'));
  const findings = adminFindings(error, facts);
  const first = byRecord(findings).slice(0, reportedIssues);
  const checks = [...new Set(first.map(({ entityId }) => entityId))].flatMap(id => {
    const found = findings.filter(({ entityId }) => entityId === id);
    return checksOf(found, placedRecord(found[0], model, facts));
  });
  return { checkCount: findings.length, checks: checks.slice(0, reportedIssues) };
}

/** 拦着合并的退回修改与讨论：扩展按分支给出的，或平台按这条变更请求给出的审核者。 */
function blockingOf(error: TeamCommitError): Record<string, unknown> {
  const reviewers = listed<string>(error.details['changesRequestedBy']);
  const reviews = extensionBlocker(error, 'ext:sent_back')?.['reviews'];
  return {
    reviews: reviews ?? reviewers.map(reviewerId => ({ reviewerId })),
    threads: listed(extensionBlocker(error, 'ext:required_thread')?.['threads'])
  };
}

/** 平台的阶段进度换成 Admin 的写法。 */
const stageOf = ({ id, name, minimum, approverIds, complete }: TeamStageProgress) => ({
  id,
  name,
  minimum,
  approved: approverIds.length,
  approverIds,
  complete
});

/** 一项没满足的详情，取平台回应里带的（命令入口按状态写的那一份见 {@link blockedDetails}）。 */
function repliedDetails(key: BlockedKey, error: TeamCommitError, facts: TeamReplyFacts): Record<string, unknown> {
  const { details } = error;
  const branch = facts.command === 'merge_branch';
  if (key === 'waiting') return { waiting: listed<string>(details['waiting']).map(id => ({ id })) };
  if (key === 'conflicts' && branch) return conflictReportOf(error, facts);
  if (key === 'checks') return branch ? checkReportOf(error, facts) : { ...extensionBlocker(error, 'ext:checks') };
  if (key === 'lineage') return { limit: lineageLimit };
  if (key === 'blockers' || key === 'threads') return blockingOf(error);
  return key === 'stages' ? { stages: listed<TeamStageProgress>(details['stages']).map(stageOf) } : {};
}

/** 与规则无关、不带详情的几种回应：会话失效与内部错误（没有 `problem`）。 */
const plainReplies: Partial<Record<TeamCommitErrorCode, string>> = {
  unauthenticated: m.sessionExpired,
  internal: m.unavailable
};

/** 平台回应的拒绝换成 Admin 错误。 */
function repliedErrorOf(error: TeamCommitError, facts: TeamReplyFacts): CollaborationError {
  const plain = plainReplies[error.code];
  if (plain !== undefined) return admin(error.code, plain);
  if (error.code === 'blocked' && error.details['problem'] === undefined) {
    const unfit = facts.command === 'merge_branch' ? unfitMessage(error) : undefined;
    if (unfit !== undefined) return admin('invalid', unfit);
    const key = blockedKey(error);
    const { code, message } = blockedText(key, facts.command);
    return admin(code, message, repliedDetails(key, error, facts));
  }
  const current = repliedCurrent(error, facts.command);
  // 预览与请求里的两个版本对不上由 Admin 的守卫先拒（`ext:stale` 带现值）；平台自己报的 stale 都是预览已不是当前的
  return refusalErrorOf(error, { ...facts, ...(current === undefined ? {} : { current }), previewExpired: true });
}

/**
 * 平台客户端抛出的错误换成 Admin 错误（§4.2）：没有得到平台的回应时按传输的结果，其余按与命令入口同一张封闭的表。说明都是词条，扩展的
 * 拒绝带 Admin 自己的说明与详情。
 *
 * @param error - 平台客户端抛出的错误；传输没有得到回应时不看它
 * @param outcome - 传输上怎么结束的
 * @param facts - 哪一条命令，以及 {@link replyFactsNeeded} 点到的几项
 * @returns Admin 错误
 * @throws Error 平台给了表里没有的拒绝，或缺了要先读的一项
 *
 * @example
 * ```ts
 * const needed = replyFactsNeeded(error, 'auto_merge'); // 修订号不符时是 ['current']
 * throw adminErrorOf(error, transport.outcome(), { command: 'auto_merge', current: 7 });
 * ```
 */
export function adminErrorOf(
  error: TeamCommitError,
  outcome: TransportOutcome,
  facts: TeamReplyFacts
): CollaborationError {
  return outcome === 'answered' ? repliedErrorOf(error, facts) : admin(outcome, m[outcome]);
}
