/**
 * @fileoverview 平台拒绝换成 Admin 错误的封闭表（ADMIN-US-290 阶段 C，构建计划 C8、§8、T10）。
 *
 * 命令扩展（`team-command-extension.ts`）先按 Admin 的顺序跑 Admin 的守卫（C2），守卫通过才由平台引擎执行；平台的拒绝走到这张表，说明是并发，或是两边规则的差异。
 * 表按平台的 `details.problem` 取一项：
 * - `reachable`：Admin 命令入口上能走到（平台先于 Admin 的守卫判定的，或只有平台判定的）；
 * - `unreachable`：从 Admin 命令入口走不到（只在平台的 HTTP 入口、客户端代码、部署之外的路径上，或 Admin 的解析与守卫先拒），写明为什么；
 *   真走到了按内部错误抛出，不猜成某个 Admin 错误；
 * - `parity-defect`：Admin 的守卫本该先拒、两边规则有差异时才走到，照样给 Admin 的错误，由用例计数。
 *
 * 没有 `problem` 的平台错误按错误码取一项（同样穷尽全部错误码）。扩展自己的拒绝（`ext:` 加 Admin 错误码，见 {@link adminRefusal}）原样
 * 换回 Admin 错误。要按状态才写得出的详情（阶段进度、在等的阶段、冲突与检查的位置、哪一种 stale、哪一种 empty）由调用方在保存点回滚
 * 之后、同样的锁之下读好，经 {@link TeamRefusalFacts} 交进来；缺了就报错，不给空详情。没有兜底的一项。
 */
import {
  TeamCommitError,
  teamExtensionError,
  type TeamCommitErrorCode,
  type TeamExtensionErrorCode,
  type TeamJsonObject
} from '@aiao/rx-plugin-team/server';
import { lineageLimit, type ExclusionCategory } from '../approval.js';
import { conditionKeys, conditionRefusals, type ConditionKey } from '../merge-conditions.js';
import { CollaborationError, permissions, type Check, type StageProgress } from '../model.js';
import { unavailable, type UnavailableReason } from './availability.js';
import { reportedViolations } from './schemas.js';
import { carriesMergedMessage } from './team-rules.js';

/** 阶段 C 起经平台引擎执行的十三种命令（构建计划 §4.2），按命令入口的顺序。 */
export const liftedCommandTypes = [
  'upload',
  'pr',
  'submit',
  'merge_branch',
  'pr_state',
  'candidate',
  'review',
  'dismiss',
  'merge',
  'approve_merge',
  'auto_merge',
  'policy',
  'schema'
] as const;
/** 经平台引擎执行的命令。 */
export type LiftedCommandType = (typeof liftedCommandTypes)[number];

/**
 * 要按状态才写得出的拒绝详情：调用方在平台那一步的保存点回滚之后、同样的锁之下读好交进来。每一项只在用到它的那几行要求。
 */
export interface TeamRefusalFacts {
  /** 哪一条 Admin 命令 */
  readonly command: LiftedCommandType;
  /** `stale {current}` 的现值：Admin 编号的变更请求修订号、策略修订号、审核修订号，或分支头 */
  readonly current?: number | string | null;
  /** 合并的 `stale`：合并预览的来源或目标已不是头（「合并预览已过期」）；否则是「版本已变化」 */
  readonly previewExpired?: boolean;
  /** 合并预览的冲突数（批准的门：先报冲突、再报检查） */
  readonly conflictCount?: number;
  /** Admin 形状的检查（合并、批准的详情） */
  readonly checks?: readonly Check[];
  /** 一键合并的冲突详情：总数与至多 100 处的位置（`governance.ts` 的 `mergeIntoMain()` 的写法） */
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

/** 一项在 Admin 命令入口上能不能到达。 */
export type TeamErrorReach = 'reachable' | 'unreachable' | 'parity-defect';

/** 表里的一项。 */
export interface TeamProblemRule {
  readonly reach: TeamErrorReach;
  /** 为什么这样归类（能到达的一项可以为空） */
  readonly why: string;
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
  mergeBranchChecks: '合并之后有检查不通过：修改后再推送，或先更新分支'
} as const;

const m = adminMessages;

/** Admin 错误（说明都是词条）。 */
const admin = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new CollaborationError(code, message, details);

/** 取调用方交进来的一项详情；缺了说明调用方没按这一行读，按内部错误抛出。 */
function need<K extends keyof TeamRefusalFacts>(facts: TeamRefusalFacts, key: K): NonNullable<TeamRefusalFacts[K]> {
  const value = facts[key];
  if (value === undefined || value === null) throw new Error(`refusal facts for ${facts.command} lack ${String(key)}`);
  return value as NonNullable<TeamRefusalFacts[K]>;
}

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
/** 按命令取说法的一项：表里没有的命令按内部错误抛出。 */
const byCommand = (
  reach: TeamErrorReach,
  why: string,
  code: string,
  messages: Partial<Record<LiftedCommandType, string>>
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
const exclusionRule: TeamProblemRule = {
  reach: 'parity-defect',
  why: "Admin's review guards refuse excluded reviewers first (author, past owners, version authors, manual-value generator)",
  admin: excluded
};

/** 缺某项权限：一键合并缺合并权有自己的说法，其余是「没有操作权限」。 */
const needsRule = (permission: string): TeamProblemRule => ({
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

/** 交换记录的解析与批次形状：Admin 的命令解析用同一套平台规则先拒（`commit.ts` 的 `parseCommits()`）。 */
const exchangeParsed = unreachable(
  "Admin's command parser applies the same platform record parser and batch rules first"
);
const exchangeProblems = [
  'not_object',
  'missing_field',
  'unknown_field',
  'invalid_field',
  'invalid_created_at',
  'not_json_value',
  'empty_batch',
  'invalid_commit_id',
  'duplicate_commit',
  'invalid_kind',
  'invalid_parents',
  'invalid_message',
  'invalid_author',
  'invalid_units',
  'invalid_unit',
  'not_topological',
  'unreachable_from_head'
] as const;

const handlerOnly = unreachable(
  "only the platform HTTP entry checks this; Admin's entry calls the engine functions directly"
);
const clientOnly = unreachable('thrown only by platform client code, never on the server');
const bootstrapped = unreachable(
  "Admin's initialise creates the team, registers the workbench and writes the trunk root in one transaction"
);

/**
 * 平台的 `problem` 到 Admin 错误：平台源码里写出的每一个，加上拼出来的缺权限、平台的两种回避与交换记录的解析和批次形状。
 */
export const teamProblemTable: Readonly<Record<string, TeamProblemRule>> = {
  // 上传
  source_merged: fixed('reachable', '', 'state', m.merged),
  merge_not_uploadable: fixed(
    'reachable',
    "the platform parses the upload before the engine runs, so a merge-kind version is refused before Admin's quota check",
    'invalid',
    m.normalOnly
  ),
  unstorable_value: fixed(
    'parity-defect',
    "Admin's command parser refuses the id charset and record values first",
    'invalid',
    m.invalidRequest
  ),
  unstorable_created_at: fixed(
    'parity-defect',
    "Admin's command parser refuses timestamps that do not round-trip first",
    'invalid',
    m.invalidRequest
  ),
  fingerprint_mismatch: unreachable(
    'Admin recomputes content fingerprints with the platform function before calling the platform'
  ),
  batch_limit: unreachable("Admin's command parser enforces the same 100-version limit first"),
  protected_ref: unreachable('Admin only uploads to tasks/<branch> and never advances the trunk directly'),
  ...Object.fromEntries(exchangeProblems.map(problem => [problem, exchangeParsed])),
  // 建 PR 与组合命令
  pull_exists: fixed(
    'parity-defect',
    "Admin's pr and submit guards refuse an ongoing change request on the branch first",
    'exists',
    m.openRequest
  ),
  pull_id_taken: fixed(
    'parity-defect',
    "Admin's guards refuse a taken change request id first",
    'exists',
    m.requestIdTaken
  ),
  no_source: fixed('parity-defect', "Admin's guards refuse an unregistered branch first", 'not_found', m.noBranch),
  source_moved: {
    reach: 'parity-defect',
    why: "Admin's submit and merge_branch guards compare the dialog's branch head first",
    admin: (_error, facts) => staleWithCurrent(facts)
  },
  source_is_trunk: unreachable('Admin change requests always come from tasks/<branch>'),
  same_source: unreachable("retargets only come from Admin's succeed, whose new branch differs from the old one"),
  review_required: fixed(
    'parity-defect',
    "Admin's merge_branch guard refuses by trunk protection first",
    'state',
    m.reviewRequired
  ),
  not_source_author: fixed(
    'parity-defect',
    "Admin's merge_branch guard checks the branch owner first",
    'forbidden',
    m.ownerOnly
  ),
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
    'the source carries versions already squashed into the trunk (saved from a merged branch); D-45 item 1 takes the platform refusal',
    'ancestry',
    carriesMergedMessage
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
  resolution_limit: unreachable("Admin's command parser enforces the same 10000-resolution limit first"),
  // 状态与转换
  not_open: fixed('parity-defect', "Admin's guards refuse by change request status first", 'state', m.closedOrMerged),
  draft: fixed('parity-defect', "Admin's review and merge guards require review status first", 'state', m.submitFirst),
  invalid_transition: fixed(
    'parity-defect',
    "Admin's composite steps only transition when needed; closing a closed change request bumps Admin's revision without a platform call",
    'state',
    m.closedOrMerged
  ),
  needs_steer: fixed(
    'parity-defect',
    "Admin's guards refuse callers who cannot manage the change request first",
    'forbidden',
    m.notManager
  ),
  refresh_only: fixed(
    'parity-defect',
    "Admin's candidate guard refuses review-only callers with resolutions first",
    'forbidden',
    m.notManager
  ),
  candidate_current: fixed(
    'parity-defect',
    "Admin's candidate guard refuses refreshing a current preview first",
    'state',
    m.previewStillCurrent
  ),
  needs_retarget: fixed('parity-defect', 'succeed checks the branch owner first', 'forbidden', m.ownerOnly),
  // 审核
  not_a_stage_reviewer: fixed(
    'parity-defect',
    "Admin's review guards refuse callers listed in no stage first",
    'forbidden',
    m.notListed
  ),
  not_approvable: {
    reach: 'parity-defect',
    why: "Admin's approval gate refuses conflicts, then checks, first",
    admin: (_error, facts) =>
      need(facts, 'conflictCount') > 0 ?
        admin('conflict', m.unresolved)
      : admin('checks', m.checksFailed, { checks: need(facts, 'checks') })
  },
  nothing_to_dismiss: fixed(
    'parity-defect',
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
  rules_changed: fixed(
    'parity-defect',
    "Admin's merge guards refuse an expired preview first",
    'stale',
    m.previewExpired
  ),
  recomputed_differs: fixed('reachable', '', 'checks', m.recheck),
  // 自动合并
  auto_merge_enabled: fixed('parity-defect', "Admin's guards refuse enabling twice first", 'state', m.autoMergeOn),
  auto_merge_disabled: fixed(
    'parity-defect',
    "Admin's guards refuse disabling when not enabled first",
    'state',
    m.autoMergeOff
  ),
  no_stages: fixed('parity-defect', "Admin's guards refuse by trunk protection first", 'state', m.autoMergeNeedsStages),
  // 主干保护
  invalid_reviewers: fixed(
    'parity-defect',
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
    'parity-defect',
    "Admin's policy guard refuses keepApprovals without stages first",
    'invalid',
    m.keepApprovals
  ),
  // 数据模式（部署登记）
  schema_content_differs: fixed('reachable', '', 'idempotency', m.schemaDiffers),
  schema_version_not_newer: fixed('reachable', '', 'invalid', m.schemaNotNewer),
  schema_violations: {
    reach: 'reachable',
    why: '',
    admin: (_error, facts) => {
      const checks = need(facts, 'checks');
      return admin('checks', m.schemaViolations, { checks: checks.slice(0, reportedViolations), total: checks.length });
    }
  },
  schema_deploy_only: unreachable("Admin's entry refuses session schema registration before any platform call"),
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
  invalid_request: fixed(
    'parity-defect',
    'the entry builds bodies from validated Admin commands; a platform refusal means the field rules differ',
    'invalid',
    m.invalidRequest
  ),
  invalid_json: handlerOnly,
  invalid_path: handlerOnly,
  content_type: handlerOnly,
  body_limit: handlerOnly,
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

/** 一项合并条件的 Admin 错误：说法与码同合并校验，详情按调用方读好的状态。 */
function conditionError(key: ConditionKey, facts: TeamRefusalFacts): CollaborationError {
  const { code, message } = conditionRefusals[key];
  const branch = facts.command === 'merge_branch';
  if (key === 'conflicts' && branch) return admin(code, m.mergeBranchConflict, { ...need(facts, 'conflictReport') });
  if (key === 'checks' && branch) return admin(code, m.mergeBranchChecks, { ...need(facts, 'checkReport') });
  if (key === 'checks') return admin(code, message, { checks: need(facts, 'checks') });
  if (key === 'lineage') return admin(code, message, { limit: lineageLimit });
  if (key === 'blockers' || key === 'threads') return admin(code, message, { ...need(facts, 'blocking') });
  if (key === 'stages') return admin(code, message, { stages: need(facts, 'stages') });
  return admin(code, message);
}

/** 合并条件没满足：前置阶段没完成是 `stage`；其余取 Admin 合并条件顺序里排第一的那一项。 */
function blocked(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  const reasons = error.details['reasons'];
  if (Array.isArray(reasons) && reasons.includes('stage_waiting'))
    return admin('stage', m.stageWaiting, { waiting: need(facts, 'waiting') });
  const keys = blockedKeys(error);
  const first = conditionKeys.find(key => keys.includes(key));
  if (first === undefined) throw new Error('a blocked refusal without any reason');
  return conditionError(first, facts);
}

/**
 * 平台 `unavailable` 带的 SQLSTATE 换成 Admin 的暂时不可用原因（与 `availability.ts` 同口径）；认不得的按内部错误抛出。
 *
 * @param sqlstate - 平台错误详情里的 `sqlstate`
 * @returns Admin 的暂时不可用原因（HTTP 层据此回 503 加 Retry-After）
 */
export function teamUnavailableReason(sqlstate: unknown): UnavailableReason {
  if (sqlstate === '40001' || sqlstate === '40P01' || sqlstate === '23505') return 'conflict';
  if (sqlstate === '57014' || sqlstate === '55P03' || sqlstate === '25P03') return 'timeout';
  if (sqlstate === '53300') return 'pool';
  if (typeof sqlstate === 'string' && (sqlstate.startsWith('08') || sqlstate.startsWith('57P'))) return 'connection';
  throw new Error(`unavailable without a known SQLSTATE: ${String(sqlstate)}`);
}

/** 走不到的错误码：每个平台错误都带 problem 的码，或只在 HTTP 入口出现的码。 */
const noProblem = (code: TeamCommitErrorCode) => (): CollaborationError => {
  throw new Error(`a platform ${code} refusal without a problem`);
};

/** 合并类的 stale：来源或目标已不是头是「合并预览已过期」，否则「版本已变化」。 */
function staleMerge(facts: TeamRefusalFacts): CollaborationError {
  if (facts.command === 'review') return admin('stale', m.previewExpired);
  if (facts.command !== 'merge' && facts.command !== 'approve_merge')
    throw new Error(`a platform stale refusal without a problem is not expected on ${facts.command}`);
  return need(facts, 'previewExpired') ? admin('stale', m.previewExpired) : staleWithCurrent(facts);
}

/** 没有 `problem` 的平台错误：按错误码。 */
const codeTable: Readonly<
  Record<TeamCommitErrorCode, (error: TeamCommitError, facts: TeamRefusalFacts) => CollaborationError>
> = {
  unauthenticated: noProblem('unauthenticated'),
  invalid: noProblem('invalid'),
  limit: noProblem('limit'),
  state: noProblem('state'),
  empty: noProblem('empty'),
  internal: noProblem('internal'),
  // 上传：作者不是调用者（带 commitId）与没有编辑权；PR 命令：不是有效成员
  forbidden: error =>
    admin('forbidden', error.details['commitId'] === undefined ? m.noPermission : m.authorMustBeCaller),
  not_found: () => admin('not_found', m.noRequest),
  diverged: error => admin('diverged', m.diverged, { remoteHead: error.details['head'] }),
  ancestry: () => admin('ancestry', m.parentChain),
  // 上传：同一个提交 ID 已经存了另一份内容；其余：修订号不符
  conflict: (_error, facts) =>
    facts.command === 'upload' ? admin('idempotency', m.idempotencyCommit) : staleWithCurrent(facts),
  idempotency: () => admin('idempotency', m.idempotencyKey),
  stale: (_error, facts) => staleMerge(facts),
  blocked,
  unavailable: error => unavailable(teamUnavailableReason(error.details['sqlstate']))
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

/** Admin 错误码在平台上的错误码：平台保留的与平台没有的经相近的码交出。 */
const platformCodes: Readonly<Record<ExtensionAdminCode, TeamExtensionErrorCode>> = {
  forbidden: 'forbidden',
  invalid: 'invalid',
  not_found: 'not_found',
  exists: 'state',
  state: 'state',
  stale: 'stale',
  empty: 'empty',
  conflict: 'conflict',
  checks: 'blocked',
  limit: 'limit',
  ancestry: 'ancestry',
  diverged: 'conflict',
  idempotency: 'conflict',
  review: 'blocked',
  thread: 'blocked',
  approval: 'blocked',
  stage: 'blocked',
  candidate: 'state'
};
const isExtensionAdminCode = (value: string): value is ExtensionAdminCode =>
  (extensionAdminCodes as readonly string[]).includes(value);

/**
 * 扩展的拒绝（Admin 的规则在平台的锁之下拒绝）：`problem` 是 `ext:` 加 Admin 错误码，说明与详情就是 Admin 的，换回来原样。
 *
 * @param code - Admin 错误码
 * @param message - Admin 的说明（词条）
 * @param details - Admin 的详情
 * @returns 平台的错误（扩展抛出它）
 *
 * @example
 * ```ts
 * throw adminRefusal('diverged', '此分支已分叉，请另存为新分支', { remoteHead: head });
 * ```
 */
export function adminRefusal(code: ExtensionAdminCode, message: string, details: TeamJsonObject = {}): TeamCommitError {
  return teamExtensionError(platformCodes[code], `ext:${code}`, message, details);
}

/** 扩展的拒绝换回 Admin 错误：Admin 错误码、说明与去掉 `problem` 的详情。 */
function fromExtension(error: TeamCommitError, name: string): CollaborationError {
  if (!isExtensionAdminCode(name)) throw new Error(`unknown extension refusal ext:${name}`);
  const details = Object.fromEntries(Object.entries(error.details).filter(([key]) => key !== 'problem'));
  return admin(name, error.message, details);
}

/**
 * 平台的拒绝换成 Admin 错误（构建计划 §8）。
 *
 * @param error - 平台的错误
 * @param facts - 要按状态才写得出的详情（见 {@link TeamRefusalFacts}）
 * @returns Admin 错误
 * @throws Error 表里没有的 `problem`、认不得的 `ext:` 名字、走不到的一项真的走到了，或缺了这一行要的详情
 */
export function adminErrorOf(error: TeamCommitError, facts: TeamRefusalFacts): CollaborationError {
  const problem = error.details['problem'];
  if (typeof problem !== 'string') return codeTable[error.code](error, facts);
  if (problem.startsWith('ext:')) return fromExtension(error, problem.slice(4));
  if (!Object.hasOwn(teamProblemTable, problem)) throw new Error(`unmapped platform refusal ${error.code}/${problem}`);
  return teamProblemTable[problem].admin(error, facts);
}
