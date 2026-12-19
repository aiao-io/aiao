/**
 * @fileoverview 数据 PR 的领域引擎（US-322，epic-017 决策 1）：工作台（schema 清单与合并规则）、PR 生命周期、候选、审核与合并。
 * Edge Function 与 Node 两个入口共用。
 *
 * @remarks
 * 每条命令一个事务，骨架沿用上传（US-321）：锁团队行 → 调用者的成员资格（锁成员行）→ 同一操作 ID 的回执（有就原样返回）
 * → 锁 PR 行 → 锁引用 → 核对 → 写入 → 回执与团队频道通知。锁顺序与成员命令一致（团队行 → 成员行），撤权与批准、合并按同一
 * 把锁裁决：要么撤权先提交、这次命令看到的是撤权之后的权限与代次，要么这次命令先提交、撤权等它。
 *
 * 合并（Admin 协作契约 C06）在一个事务里重新确认身份、权限、PR 状态、候选仍是当前的、预期的来源头与主干头，重算候选并与
 * 生成时的摘要指纹比对（不一致即拒绝，不在事务里偷偷换用新的结果），聚合审核；然后写合并提交、改主干内容、推进主干、改 PR、
 * 记审计与回执、发通知。任何一步失败整笔回滚。
 */
import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { demandCommit, teamCommitReceiptRetentionMs, type TeamCommitPartition } from '../commit-protocol.js';
import { checkTeamRecords, demandNoFindings, teamRecordLookupOf } from '../pull-checks.js';
import {
  teamDefaultMergePolicy,
  teamProtectionOf,
  type TeamCandidate,
  type TeamMergePolicy,
  type TeamMergeReceipt,
  type TeamPull,
  type TeamPullView,
  type TeamReview,
  type TeamWorkbench
} from '../pull-protocol.js';
import { applyTeamUnits, canonicalJson, teamRecordKeyText, teamUnitsOf } from '../pull-records.js';
import { teamListedInStages, teamReviewRevision, teamStageWaiting, type TeamMemberState } from '../pull-rules.js';
import { computeTeamCandidate, type TeamCandidateComputation } from './pull-candidate.js';
import type {
  TeamCandidateCommand,
  TeamMergeCommand,
  TeamPolicyCommand,
  TeamPullCreateCommand,
  TeamPullStateCommand,
  TeamReviewCommand,
  TeamSchemaCommand
} from './pull-parse.js';
import type { TeamPullDatabase, TeamPullStore, TeamStoredWorkbench } from './pull-store.js';
import { approvable, authoredBy, teamPullStatus, teamPullViewOf, type TeamPullStatus } from './pull-view.js';

/**
 * 一次数据 PR 命令的上下文。
 *
 * @public
 */
export interface TeamPullContext {
  readonly database: TeamPullDatabase;
  /** 调用者（本地验签得到的 `sub`） */
  readonly userId: string;
  readonly partition: TeamCommitPartition;
  /** 当前时刻（毫秒），默认 `Date.now()` */
  readonly now?: number;
  /** 第一次登记工作台时用的合并规则，默认 {@link teamDefaultMergePolicy} */
  readonly defaultPolicy?: TeamMergePolicy;
}

/** 一次 PR 列表至多交回的条数。 */
const listLimit = 100;

const workbenchOf = (stored: TeamStoredWorkbench): TeamWorkbench => ({
  ...stored,
  protection: teamProtectionOf(stored.policy)
});

/** 调用者的有效成员状态（锁住成员行）；不是有效成员即 `forbidden`。 */
async function callerOf(store: TeamPullStore, context: TeamPullContext): Promise<TeamMemberState> {
  const [caller] = await store.members(context.partition.teamId, [context.userId]);
  demandCommit(caller, 'forbidden', '不是这个团队的有效成员');
  return caller;
}

function demandPermission(caller: TeamMemberState, permission: string, message: string): void {
  demandCommit(caller.permissions.includes(permission), 'forbidden', message, { problem: `needs_${permission}` });
}

async function workbenchIn(store: TeamPullStore, partition: TeamCommitPartition): Promise<TeamStoredWorkbench> {
  const workbench = await store.readWorkbench(partition);
  demandCommit(workbench, 'state', '这个分区还没有登记工作台', { problem: 'no_workbench' });
  return workbench;
}

async function pullIn(store: TeamPullStore, partition: TeamCommitPartition, pullId: string): Promise<TeamPull> {
  const pull = await store.readPull(partition, pullId, true);
  demandCommit(pull, 'not_found', '数据 PR 不存在', { pullId });
  return pull;
}

/** 请求指纹：命令名、目标与去掉操作 ID 的请求，SHA-256。 */
async function fingerprintOf(command: string, target: string, body: object): Promise<string> {
  const rest = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'operationId'));
  const text = JSON.stringify([command, target, rest]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * 一条有回执的命令：锁团队行、确认调用者是有效成员；同一调用者以同一操作 ID 发同一请求时原样返回回执
 * （先确认他此刻仍能读，Admin 协作契约 C06），换了请求即 `idempotency`；否则执行 `work`、记下回执。
 * 回执按调用者区分：别人用过同一个操作 ID 不算数（合并的操作 ID 团队里谁都推得出，不能让别人抢先占住）。
 */
async function withReceipt<T>(
  context: TeamPullContext,
  command: string,
  target: string,
  body: { readonly operationId: string },
  work: (store: TeamPullStore, caller: TeamMemberState, now: number) => Promise<T>
): Promise<T> {
  const now = context.now ?? Date.now();
  const expired = new Date(now - teamCommitReceiptRetentionMs);
  const fingerprint = await fingerprintOf(command, target, body);
  return context.database.transaction(async store => {
    const { partition, userId } = context;
    demandCommit(await store.lockTeam(partition.teamId), 'forbidden', '不是这个团队的有效成员');
    const caller = await callerOf(store, context);
    const previous = await store.readPullReceipt(partition, userId, body.operationId, expired);
    if (previous) {
      demandCommit(
        previous.actorId === userId && previous.requestFingerprint === fingerprint,
        'idempotency',
        '这个操作 ID 已经用于另一个请求'
      );
      return previous.receipt as T;
    }
    const result = await work(store, caller, now);
    const stored = { actorId: userId, requestFingerprint: fingerprint, receipt: result };
    await store.writePullReceipt(partition, body.operationId, stored, new Date(now), expired);
    return result;
  });
}

/** 主干还不存在，或只有一个空的根：登记工作台之前主干上不能有业务数据。 */
async function assertTrunkEmpty(store: TeamPullStore, partition: TeamCommitPartition, trunk: string): Promise<void> {
  const state = await store.lockRef(partition, trunk);
  if (state === null) return;
  const [head] = await store.readCommitRecords(partition, [state.head]);
  const empty = head !== undefined && head.parentIds.length === 0 && head.units.length === 0;
  demandCommit(empty, 'state', '主干上已有不经合并写下的提交', { problem: 'trunk_not_empty', head: state.head });
}

/**
 * 登记 schema 清单的一个新版本（第一次登记即建工作台）：只有 manage 成员能登记；版本号必须大于当前版本；
 * 现有共享数据必须全部通过新版本的检查，否则拒绝并列出不合法的记录。新版本让进行中的候选全部过期。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求
 * @returns 登记之后的工作台
 * @throws {@link TeamCommitError} `forbidden`、`state`（`schema_version_not_newer`、`trunk_not_empty`）、
 *   `invalid`（`schema_violations`：`details.violations` 列出不合法的记录，`details.total` 是总数）
 *
 * @public
 */
export function registerTeamSchema(context: TeamPullContext, command: TeamSchemaCommand): Promise<TeamWorkbench> {
  return withReceipt(context, 'schema', '', command, async (store, caller) => {
    const { partition } = context;
    demandPermission(caller, 'manage', '只有带 manage 的成员能登记 schema');
    const current = await store.readWorkbench(partition);
    const trunk = current?.trunk ?? command.trunk ?? 'main';
    demandCommit(command.trunk === null || command.trunk === trunk, 'invalid', '工作台的主干名不能改', {
      problem: 'trunk_fixed',
      trunk
    });
    demandCommit(
      !current || command.schema.version > current.schema.version,
      'state',
      'schema 版本号必须大于当前版本',
      {
        problem: 'schema_version_not_newer',
        version: current?.schema.version
      }
    );
    if (!current) await assertTrunkEmpty(store, partition, trunk);
    const records = await store.allRecords(partition);
    const findings = await checkTeamRecords(command.schema, records, [], teamRecordLookupOf(records));
    demandNoFindings(findings, '现有共享数据不满足新的 schema 版本');
    const workbench: TeamStoredWorkbench = {
      trunk,
      schema: command.schema,
      policy: current?.policy ?? context.defaultPolicy ?? teamDefaultMergePolicy,
      policyRevision: current?.policyRevision ?? 1
    };
    await store.writeWorkbench(partition, workbench, context.userId, true);
    await store.insertAudit(partition, {
      kind: 'schema',
      pullId: null,
      candidateId: null,
      commitId: null,
      actorId: context.userId,
      details: { version: command.schema.version, previous: current?.schema.version ?? null }
    });
    await store.announce(partition.teamId, ['workbench'], [partition.appId]);
    return workbenchOf(workbench);
  });
}

/**
 * 修改合并规则：只有 manage 成员能改，带预期的规则版本；每次修改规则版本加一并写审计，进行中的候选与批准随之全部过期。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求
 * @returns 修改之后的工作台
 * @throws {@link TeamCommitError} `forbidden`、`state`（`no_workbench`）、`conflict`（规则版本已变）
 *
 * @public
 */
export function setTeamMergePolicy(context: TeamPullContext, command: TeamPolicyCommand): Promise<TeamWorkbench> {
  return withReceipt(context, 'policy', '', command, async (store, caller) => {
    const { partition } = context;
    demandPermission(caller, 'manage', '只有带 manage 的成员能改合并规则');
    const current = await workbenchIn(store, partition);
    demandCommit(current.policyRevision === command.expectedRevision, 'conflict', '合并规则已经被别人改过', {
      policyRevision: current.policyRevision
    });
    const workbench = { ...current, policy: command.policy, policyRevision: current.policyRevision + 1 };
    await store.writeWorkbench(partition, workbench, context.userId, false);
    await store.insertAudit(partition, {
      kind: 'policy',
      pullId: null,
      candidateId: null,
      commitId: null,
      actorId: context.userId,
      details: { from: current.policy, to: command.policy, policyRevision: workbench.policyRevision }
    });
    await store.announce(partition.teamId, ['workbench'], [partition.appId]);
    return workbenchOf(workbench);
  });
}

/**
 * 读工作台：团队的有效成员能读；没登记为 `null`。
 *
 * @param context - 见 {@link TeamPullContext}
 * @returns 工作台
 *
 * @public
 */
export function readTeamWorkbench(context: TeamPullContext): Promise<TeamWorkbench | null> {
  return context.database.transaction(async store => {
    await callerOf(store, context);
    const workbench = await store.readWorkbench(context.partition);
    return workbench && workbenchOf(workbench);
  });
}

/**
 * 建数据 PR：带 edit 的成员把一条任务分支（已上传的引用）提交合并；同一条来源引用同时至多一个打开着的 PR。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param command - 解析过的请求
 * @returns 新 PR
 * @throws {@link TeamCommitError} `forbidden`、`invalid`（`source_is_trunk`）、`state`（`no_workbench`、`no_source`、`pull_exists`）
 *
 * @public
 */
export function createTeamPull(context: TeamPullContext, command: TeamPullCreateCommand): Promise<TeamPull> {
  return withReceipt(context, 'create', '', command, async (store, caller, now) => {
    const { partition } = context;
    demandPermission(caller, 'edit', '只有带 edit 的成员能建数据 PR');
    const workbench = await workbenchIn(store, partition);
    demandCommit(command.sourceRef !== workbench.trunk, 'invalid', '来源不能是主干', { problem: 'source_is_trunk' });
    demandCommit(await store.readHead(partition, command.sourceRef), 'state', '来源引用不存在', {
      problem: 'no_source'
    });
    const open = await store.openPullOf(partition, command.sourceRef);
    demandCommit(open === null, 'state', '这条来源已经有打开着的数据 PR', {
      problem: 'pull_exists',
      pullId: open?.pullId
    });
    const at = new Date(now).toISOString();
    const pull: TeamPull = {
      pullId: crypto.randomUUID(),
      sourceRef: command.sourceRef,
      title: command.title,
      authorId: context.userId,
      state: 'open',
      revision: 1,
      candidateId: null,
      mergeCommitId: null,
      mergedBy: null,
      createdAt: at,
      updatedAt: at
    };
    await store.insertPull(partition, pull);
    await store.announce(partition.teamId, ['pulls'], [pull.pullId]);
    return pull;
  });
}

/** 两个头：来源引用与主干都必须存在。 */
async function headsOf(store: TeamPullStore, partition: TeamCommitPartition, pull: TeamPull, trunk: string) {
  const [source, target] = await Promise.all([
    store.readHead(partition, pull.sourceRef),
    store.readHead(partition, trunk)
  ]);
  demandCommit(source, 'state', '来源引用不存在', { problem: 'no_source' });
  demandCommit(target, 'state', '主干不存在', { problem: 'no_trunk' });
  return { source, target };
}

/**
 * 保留已有批准（Admin 协作契约 C04 修订 ②）：新旧候选的 schema 版本、规则版本、共同起点、来源头与冲突选择都相同、只有主干头
 * 不同，两份都没有冲突且检查通过，且相对各自主干头的修改逐项相同（摘要指纹相同）时，沿用旧候选的批准归属；否则是自己。
 * 冲突选择按规范化的 JSON 逐字段比较、不看对象的键序：旧候选从 PostgreSQL 读回时 jsonb 已经把键重新排过序。
 */
function approvalBaseOf(
  workbench: TeamStoredWorkbench,
  previous: TeamCandidate | undefined,
  next: Omit<TeamCandidate, 'approvalBase'>
): string {
  if (!workbench.policy.keepApprovals || previous === undefined) return next.candidateId;
  const clean = (candidate: Pick<TeamCandidate, 'conflicts' | 'findings'>) =>
    candidate.conflicts.length === 0 && candidate.findings.length === 0;
  const carried =
    previous.schemaVersion === next.schemaVersion &&
    previous.policyRevision === next.policyRevision &&
    previous.base === next.base &&
    previous.source === next.source &&
    previous.target !== next.target &&
    canonicalJson(previous.resolutions) === canonicalJson(next.resolutions) &&
    clean(previous) &&
    clean(next) &&
    previous.digest === next.digest;
  return carried ? previous.approvalBase : next.candidateId;
}

/**
 * 生成（或重新生成）候选：PR 作者（带 edit）或带 merge 的成员可以生成并提交冲突选择，只有 review 的成员不能改候选内容；
 * 带预期的 PR 修订号，拒绝并发覆盖。候选不可变，之前的候选留作历史，它们上面的检查与批准不再授权新候选（C04）。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求
 * @returns 新候选
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`、`conflict`（PR 修订号已变）、`ancestry`、`invalid`
 *
 * @public
 */
export function generateTeamCandidate(
  context: TeamPullContext,
  pullId: string,
  command: TeamCandidateCommand
): Promise<TeamCandidate> {
  return withReceipt(context, 'candidate', pullId, command, async (store, caller, now) => {
    const { partition } = context;
    const pull = await pullIn(store, partition, pullId);
    demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
    const steer =
      (caller.userId === pull.authorId && caller.permissions.includes('edit')) || caller.permissions.includes('merge');
    demandCommit(steer, 'forbidden', '只有 PR 作者（带 edit）或带 merge 的成员能生成候选', { problem: 'needs_steer' });
    demandCommit(pull.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
      revision: pull.revision
    });
    const workbench = await workbenchIn(store, partition);
    const heads = await headsOf(store, partition, pull, workbench.trunk);
    const computed = await computeTeamCandidate(store, partition, workbench, heads, command.resolutions);
    const draft: Omit<TeamCandidate, 'approvalBase'> = {
      candidateId: crypto.randomUUID(),
      pullId,
      base: computed.base,
      source: heads.source,
      target: heads.target,
      resolutions: command.resolutions,
      conflicts: computed.conflicts,
      summary: computed.summary,
      digest: computed.digest,
      findings: computed.findings,
      schemaVersion: workbench.schema.version,
      policyRevision: workbench.policyRevision,
      sourceAuthors: computed.sourceAuthors,
      createdBy: context.userId,
      createdAt: new Date(now).toISOString()
    };
    const [previous] = pull.candidateId === null ? [] : await store.readCandidates(partition, [pull.candidateId]);
    const candidate: TeamCandidate = { ...draft, approvalBase: approvalBaseOf(workbench, previous, draft) };
    await store.insertCandidate(partition, candidate);
    await store.updatePull(partition, {
      ...pull,
      candidateId: candidate.candidateId,
      revision: pull.revision + 1,
      updatedAt: candidate.createdAt
    });
    await store.announce(partition.teamId, ['pulls'], [pullId]);
    return candidate;
  });
}

/** 批准：候选必须是当前的、可批准的；调用者有 review、不在回避名单上、列在某个阶段里且轮到他。 */
function assertApproval(
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  status: TeamPullStatus,
  caller: TeamMemberState,
  command: TeamReviewCommand
): void {
  demandCommit(
    command.candidateId === pull.candidateId && status.current,
    'stale',
    '候选已经不是当前的，请按新候选审核',
    {
      candidateId: pull.candidateId
    }
  );
  demandCommit(approvable(status), 'state', '候选还有冲突或检查没通过，不能批准', { problem: 'not_approvable' });
  demandPermission(caller, 'review', '只有带 review 的成员能审核');
  demandCommit(!status.excluded.has(caller.userId), 'forbidden', '不能批准自己的数据 PR', { problem: 'self_review' });
  demandCommit(teamListedInStages(workbench.policy, caller.userId), 'forbidden', '不在任何审批阶段的名单里', {
    problem: 'not_a_stage_reviewer'
  });
  const waiting = teamStageWaiting(workbench.policy, status.aggregate.stages, caller.userId);
  demandCommit(waiting.length === 0, 'blocked', '前面的审批阶段还没凑齐', { reasons: ['stage_waiting'], waiting });
}

/** 要求修改：调用者有 review、列在某个阶段里，不是作者或来源提交的作者。 */
function assertChangeRequest(
  workbench: TeamStoredWorkbench,
  pull: TeamPull,
  status: TeamPullStatus,
  caller: TeamMemberState
): void {
  demandPermission(caller, 'review', '只有带 review 的成员能审核');
  demandCommit(!authoredBy(pull, status.candidate, caller.userId), 'forbidden', '不能审核自己的数据 PR', {
    problem: 'self_review'
  });
  demandCommit(teamListedInStages(workbench.policy, caller.userId), 'forbidden', '不在任何审批阶段的名单里', {
    problem: 'not_a_stage_reviewer'
  });
}

/** 撤销别人的要求修改：调用者有 manage 与 review、不在回避名单上；被撤销者的要求修改仍生效；理由必填。 */
function assertDismissal(status: TeamPullStatus, caller: TeamMemberState, reviewerId: string): void {
  demandPermission(caller, 'manage', '只有带 manage 与 review 的成员能撤销阻塞意见');
  demandPermission(caller, 'review', '只有带 manage 与 review 的成员能撤销阻塞意见');
  demandCommit(!status.excluded.has(caller.userId), 'forbidden', '不能撤销自己数据 PR 上的阻塞意见', {
    problem: 'self_review'
  });
  demandCommit(status.aggregate.changesRequestedBy.includes(reviewerId), 'state', '这名审核者没有仍生效的要求修改', {
    problem: 'nothing_to_dismiss'
  });
}

/**
 * 审核：批准当前候选、要求修改，或撤销别人的要求修改（Admin 协作契约 C05）。带预期的审核修订号（批准与要求修改是自己的，
 * 撤销是被撤销者的），并发的旧请求被拒；审核记录由服务端编号、只追加。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求
 * @returns 记下的审核
 * @throws {@link TeamCommitError} `forbidden`（`self_review` 等）、`stale`、`state`、`blocked`（`stage_waiting`）、`conflict`
 *
 * @public
 */
export function reviewTeamPull(
  context: TeamPullContext,
  pullId: string,
  command: TeamReviewCommand
): Promise<TeamReview> {
  return withReceipt(context, 'review', pullId, command, async (store, caller, now) => {
    const { partition } = context;
    const pull = await pullIn(store, partition, pullId);
    demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
    const workbench = await workbenchIn(store, partition);
    const status = await teamPullStatus(store, partition, workbench, pull);
    if (command.verdict === 'approve') assertApproval(workbench, pull, status, caller, command);
    if (command.verdict === 'request_changes') assertChangeRequest(workbench, pull, status, caller);
    if (command.verdict === 'dismiss') assertDismissal(status, caller, command.reviewerId ?? '');
    const subject = command.verdict === 'dismiss' ? (command.reviewerId ?? '') : caller.userId;
    const revision = teamReviewRevision(status.reviews, subject);
    demandCommit(revision === command.expectedRevision, 'conflict', '审核状态已经变了，请刷新', { revision });
    const review: Omit<TeamReview, 'seq'> = {
      reviewerId: caller.userId,
      verdict: command.verdict,
      candidateId: command.verdict === 'dismiss' ? null : command.candidateId,
      generation: caller.generation,
      dismissedReviewerId: command.verdict === 'dismiss' ? command.reviewerId : null,
      reason: command.reason,
      createdAt: new Date(now).toISOString()
    };
    const seq = await store.insertReview(partition, pullId, review);
    if (command.verdict === 'dismiss')
      await store.insertAudit(partition, {
        kind: 'dismiss',
        pullId,
        candidateId: pull.candidateId,
        commitId: null,
        actorId: caller.userId,
        details: { reviewerId: command.reviewerId, reason: command.reason }
      });
    await store.announce(partition.teamId, ['pulls'], [pullId]);
    return { ...review, seq };
  });
}

/** 合并前锁住来源引用与主干（按名字排序，与上传同一把锁），核对它们仍是候选与请求预期的头。 */
async function lockHeads(
  store: TeamPullStore,
  partition: TeamCommitPartition,
  pull: TeamPull,
  workbench: TeamStoredWorkbench,
  expected: { readonly candidate: TeamCandidate; readonly command: TeamMergeCommand }
) {
  const refs = [pull.sourceRef, workbench.trunk].sort();
  const states = new Map<string, Awaited<ReturnType<TeamPullStore['lockRef']>>>();
  for (const ref of refs) states.set(ref, await store.lockRef(partition, ref));
  const source = states.get(pull.sourceRef) ?? null;
  const trunk = states.get(workbench.trunk) ?? null;
  const { candidate, command } = expected;
  const details = { source: source?.head ?? null, target: trunk?.head ?? null };
  demandCommit(trunk, 'stale', '主干不存在', details);
  demandCommit(
    source?.head === candidate.source &&
      trunk.head === candidate.target &&
      command.expectedSourceHead === candidate.source &&
      command.expectedTargetHead === candidate.target,
    'stale',
    '来源头或主干头已经变了，请重新生成候选',
    details
  );
  return trunk;
}

/** 重算的结果必须与候选生成时一字不差：同一个共同起点、同一个摘要指纹、没有冲突、检查通过。 */
function assertRecomputed(candidate: TeamCandidate, computed: TeamCandidateComputation, status: TeamPullStatus): void {
  demandCommit(
    computed.base === candidate.base && computed.digest === candidate.digest,
    'stale',
    '重算的结果与候选不一致，请重新生成候选',
    { problem: 'recomputed_differs' }
  );
  const reasons = status.blockers.filter(blocker => blocker !== 'stale');
  if (computed.conflicts.length > 0 && !reasons.includes('conflicts')) reasons.push('conflicts');
  if (computed.findings.length > 0 && !reasons.includes('checks_failed')) reasons.push('checks_failed');
  demandCommit(reasons.length === 0, 'blocked', '合并条件没满足', {
    reasons,
    changesRequestedBy: status.aggregate.changesRequestedBy,
    stages: status.aggregate.stages
  });
}

/** 写合并提交：第一父是原主干头、第二父是来源头，单元是合并结果相对原主干头的增量，作者是合并人。 */
async function writeMergeCommit(
  store: TeamPullStore,
  context: TeamPullContext,
  pull: TeamPull,
  candidate: TeamCandidate,
  computed: TeamCandidateComputation,
  now: number
) {
  const draft = {
    commitId: crypto.randomUUID(),
    parentIds: [candidate.target, candidate.source],
    kind: 'merge' as const,
    message: `合并数据 PR：${pull.title}`,
    authorId: context.userId,
    createdAt: new Date(now),
    units: teamUnitsOf(computed.delta, () => crypto.randomUUID())
  };
  const record = { ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) };
  await store.insertCommits(context.partition, [record], context.userId);
  // 主干内容按合并提交的单元改：与设备导入这个合并提交时套用的是同一组补丁
  const content = new Map(computed.targetContent);
  applyTeamUnits(content, record.units);
  const changed = [...computed.delta.inserts, ...computed.delta.updates.map(update => update.after)];
  const upserts = changed.flatMap(item => content.get(teamRecordKeyText(item)) ?? []);
  await store.writeRecords(context.partition, upserts, computed.delta.deletes);
  await store.recordMerge(context.partition, record.commitId, computed.sideCommitIds);
  return record.commitId;
}

/**
 * 合并（Admin 协作契约 C06）：唯一写共享数据、主干头与合并审计的入口。带 PR 的候选、预期的来源头与主干头与幂等键；
 * 同一键重发已成功的合并返回原回执（不因主干已经前进而重新合并），同一键配别的候选或参数被拒。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param command - 解析过的请求
 * @returns 回执
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`、`stale`（候选不是当前的、头变了、重算不一致）、
 *   `blocked`（`details.reasons` 列出阻塞原因：`conflicts`、`checks_failed`、`changes_requested`、`approvals_missing`）、
 *   `idempotency`
 *
 * @public
 */
export function mergeTeamPull(
  context: TeamPullContext,
  pullId: string,
  command: TeamMergeCommand
): Promise<TeamMergeReceipt> {
  return withReceipt(context, 'merge', pullId, command, async (store, caller, now) => {
    const { partition } = context;
    demandPermission(caller, 'merge', '只有带 merge 的成员能合并');
    const pull = await pullIn(store, partition, pullId);
    demandCommit(pull.state === 'open', 'state', '数据 PR 不是打开状态', { problem: 'not_open', state: pull.state });
    demandCommit(pull.candidateId === command.candidateId, 'stale', '候选已经不是当前的，请按新候选合并', {
      candidateId: pull.candidateId
    });
    const workbench = await workbenchIn(store, partition);
    const status = await teamPullStatus(store, partition, workbench, pull);
    const { candidate } = status;
    demandCommit(candidate, 'stale', '候选不存在', { candidateId: pull.candidateId });
    demandCommit(
      candidate.schemaVersion === workbench.schema.version && candidate.policyRevision === workbench.policyRevision,
      'stale',
      'schema 或合并规则已经变了，请重新生成候选',
      { problem: 'rules_changed' }
    );
    const trunk = await lockHeads(store, partition, pull, workbench, { candidate, command });
    const heads = { source: candidate.source, target: candidate.target };
    const computed = await computeTeamCandidate(store, partition, workbench, heads, candidate.resolutions);
    assertRecomputed(candidate, computed, status);
    const mergeCommitId = await writeMergeCommit(store, context, pull, candidate, computed, now);
    const revision = await store.writeRef(partition, workbench.trunk, mergeCommitId, trunk, context.userId);
    const at = new Date(now).toISOString();
    await store.updatePull(partition, {
      ...pull,
      state: 'merged',
      mergeCommitId,
      mergedBy: context.userId,
      revision: pull.revision + 1,
      updatedAt: at
    });
    await store.insertAudit(partition, {
      kind: 'merge',
      pullId,
      candidateId: candidate.candidateId,
      commitId: mergeCommitId,
      actorId: context.userId,
      details: {
        base: candidate.base,
        source: candidate.source,
        target: candidate.target,
        digest: candidate.digest,
        schemaVersion: candidate.schemaVersion,
        policyRevision: candidate.policyRevision,
        policy: workbench.policy,
        stages: status.aggregate.stages,
        sourceAuthors: candidate.sourceAuthors,
        authorId: pull.authorId
      }
    });
    await store.announce(partition.teamId, ['refs', 'pulls'], [workbench.trunk, pullId]);
    return { pullId, candidateId: candidate.candidateId, mergeCommitId, trunk: workbench.trunk, revision };
  });
}

/**
 * 关闭或重开 PR：PR 作者（带 edit）或带 merge 的成员，带预期的 PR 修订号。关闭与重开保留审核历史；重开之后按当前候选与权限
 * 重新判定，不直接恢复成可合并（C05）。重开时同一条来源上不能另有打开着的 PR。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @param state - `closed` 关闭，`open` 重开
 * @param command - 解析过的请求
 * @returns 改过的 PR
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`、`conflict`
 *
 * @public
 */
export function setTeamPullState(
  context: TeamPullContext,
  pullId: string,
  state: 'open' | 'closed',
  command: TeamPullStateCommand
): Promise<TeamPull> {
  return withReceipt(context, state === 'open' ? 'reopen' : 'close', pullId, command, async (store, caller, now) => {
    const { partition } = context;
    const pull = await pullIn(store, partition, pullId);
    const steer =
      (caller.userId === pull.authorId && caller.permissions.includes('edit')) || caller.permissions.includes('merge');
    demandCommit(steer, 'forbidden', '只有 PR 作者（带 edit）或带 merge 的成员能关闭或重开', {
      problem: 'needs_steer'
    });
    demandCommit(pull.revision === command.expectedRevision, 'conflict', '数据 PR 已经被别人改过', {
      revision: pull.revision
    });
    const from = state === 'open' ? 'closed' : 'open';
    demandCommit(pull.state === from, 'state', '数据 PR 的状态不允许这个操作', { problem: 'invalid_transition' });
    const other = state === 'open' ? await store.openPullOf(partition, pull.sourceRef) : null;
    demandCommit(other === null, 'state', '这条来源已经有打开着的数据 PR', { problem: 'pull_exists' });
    const next: TeamPull = { ...pull, state, revision: pull.revision + 1, updatedAt: new Date(now).toISOString() };
    await store.updatePull(partition, next);
    await store.announce(partition.teamId, ['pulls'], [pullId]);
    return next;
  });
}

/**
 * 读一个数据 PR：团队的有效成员能读。交回当前候选、审核历史、阶段进度、阻塞原因与调用者的入口。
 *
 * @param context - 见 {@link TeamPullContext}
 * @param pullId - PR
 * @returns 见 {@link TeamPullView}
 * @throws {@link TeamCommitError} `forbidden`、`not_found`、`state`（`no_workbench`）
 *
 * @public
 */
export function readTeamPull(context: TeamPullContext, pullId: string): Promise<TeamPullView> {
  return context.database.transaction(async store => {
    const { partition } = context;
    const caller = await callerOf(store, context);
    const pull = await store.readPull(partition, pullId, false);
    demandCommit(pull, 'not_found', '数据 PR 不存在', { pullId });
    const workbench = await workbenchIn(store, partition);
    const status = await teamPullStatus(store, partition, workbench, pull, [caller.userId]);
    return teamPullViewOf(workbench, pull, status, caller);
  });
}

/**
 * 列出分区里的数据 PR（新的在前，至多 100 个）：团队的有效成员能读。
 *
 * @param context - 见 {@link TeamPullContext}
 * @returns PR
 *
 * @public
 */
export function listTeamPulls(context: TeamPullContext): Promise<TeamPull[]> {
  return context.database.transaction(async store => {
    await callerOf(store, context);
    return store.listPulls(context.partition, listLimit);
  });
}
