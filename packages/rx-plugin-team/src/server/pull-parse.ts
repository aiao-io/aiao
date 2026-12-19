/**
 * @fileoverview 数据 PR 命令的请求体解析（US-322）：字段多一个、少一个、类型不对都以 `invalid` 拒绝，不碰存储。
 */
import {
  demandCommit,
  isTeamCommitOperationId,
  isTeamCommitRef,
  TeamCommitError,
  type TeamJsonObject
} from '../commit-protocol.js';
import { assertTeamSchema } from '../pull-checks.js';
import type {
  TeamApprovalStage,
  TeamMergePolicy,
  TeamResolution,
  TeamReviewVerdict,
  TeamSchemaManifest
} from '../pull-protocol.js';
import { parseTeamExtensionMeta } from './extension.js';

/** 一个审批规则至多的阶段数与每个阶段至多的人数（与 Admin 相同）。 */
const stageLimit = 20;
/** 一次至多提交的冲突选择数（与单个提交的单元上限同一量级）。 */
const resolutionLimit = 10_000;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const identifierPattern = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const isIdentifier = (value: unknown): value is string => typeof value === 'string' && identifierPattern.test(value);
/** 用户、候选与提交标识：1～128 位，不含 NUL。 */
const isToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('\u0000');
/** 说明文字：至多 2000 字，不含 NUL。 */
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2000 && !value.includes('\u0000');

const invalidRequest = (field: string) =>
  new TeamCommitError('invalid', '请求字段不合法', { problem: 'invalid_request', field });

function demandField(condition: boolean, field: string): asserts condition {
  if (!condition) throw invalidRequest(field);
}

/** 请求体是对象，必填字段都在，没有多余的字段。 */
function fieldsOf(body: unknown, required: readonly string[], optional: readonly string[] = []) {
  demandField(isPlainObject(body), 'body');
  const missing = required.find(field => !Object.hasOwn(body, field));
  demandField(missing === undefined, missing ?? '');
  const extra = Object.keys(body).find(field => !required.includes(field) && !optional.includes(field));
  demandField(extra === undefined, extra ?? '');
  const { operationId } = body;
  demandField(typeof operationId === 'string' && isTeamCommitOperationId(operationId), 'operationId');
  return body as Record<string, unknown> & { operationId: string };
}

const isRevision = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * 登记 schema 版本的请求：清单与（第一次登记时可选的）主干名。
 *
 * @public
 */
export interface TeamSchemaCommand {
  readonly operationId: string;
  readonly schema: TeamSchemaManifest;
  /** 主干名；不给时第一次登记取 `main`，之后沿用 */
  readonly trunk: string | null;
}

/**
 * 解析登记 schema 版本的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamSchemaCommand(body: unknown): TeamSchemaCommand {
  const fields = fieldsOf(body, ['operationId', 'schema'], ['trunk']);
  assertTeamSchema(fields['schema']);
  const trunk = fields['trunk'] ?? null;
  demandField(trunk === null || (typeof trunk === 'string' && isTeamCommitRef(trunk)), 'trunk');
  return { operationId: fields.operationId, schema: fields['schema'], trunk };
}

function parseStage(value: unknown, index: number): TeamApprovalStage {
  const path = `policy.stages[${index}]`;
  demandField(
    isPlainObject(value) && Object.keys(value).every(key => ['name', 'minimum', 'reviewers'].includes(key)),
    path
  );
  const { name, minimum, reviewers } = value;
  demandField(typeof name === 'string' && name.trim().length > 0 && name.length <= 64, `${path}.name`);
  demandField(
    typeof minimum === 'number' && Number.isSafeInteger(minimum) && minimum >= 1 && minimum <= stageLimit,
    `${path}.minimum`
  );
  demandField(
    Array.isArray(reviewers) && reviewers.every(isToken) && new Set(reviewers).size === reviewers.length,
    `${path}.reviewers`
  );
  return { name, minimum, reviewers: [...(reviewers as string[])] };
}

/**
 * 解析合并规则：阶段名不重复、所需人数 1～20、指定的审核人不重复；零个阶段时不能打开「保留已有批准」。
 *
 * @param value - `JSON.parse` 之后的规则
 * @returns 规则
 * @throws {@link TeamCommitError} `invalid`
 *
 * @public
 */
export function parseTeamMergePolicy(value: unknown): TeamMergePolicy {
  demandField(
    isPlainObject(value) && Object.keys(value).every(key => ['stages', 'keepApprovals'].includes(key)),
    'policy'
  );
  const { stages, keepApprovals } = value;
  demandField(Array.isArray(stages) && stages.length <= stageLimit, 'policy.stages');
  demandField(typeof keepApprovals === 'boolean', 'policy.keepApprovals');
  const parsed = stages.map(parseStage);
  demandField(new Set(parsed.map(stage => stage.name)).size === parsed.length, 'policy.stages');
  demandCommit(!keepApprovals || parsed.length > 0, 'invalid', '零个审批阶段时不能保留已有批准', {
    problem: 'keep_approvals_without_stages'
  });
  return { stages: parsed, keepApprovals };
}

/**
 * 修改合并规则的请求。
 *
 * @public
 */
export interface TeamPolicyCommand {
  readonly operationId: string;
  /** 预期的规则版本 */
  readonly expectedRevision: number;
  readonly policy: TeamMergePolicy;
}

/**
 * 解析修改合并规则的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamPolicyCommand(body: unknown): TeamPolicyCommand {
  const fields = fieldsOf(body, ['operationId', 'expectedRevision', 'policy']);
  demandField(isRevision(fields['expectedRevision']), 'expectedRevision');
  return {
    operationId: fields.operationId,
    expectedRevision: fields['expectedRevision'],
    policy: parseTeamMergePolicy(fields['policy'])
  };
}

/**
 * 建 PR 的请求。
 *
 * @public
 */
export interface TeamPullCreateCommand {
  readonly operationId: string;
  readonly sourceRef: string;
  readonly title: string;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * 解析建数据 PR的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamPullCreateCommand(body: unknown): TeamPullCreateCommand {
  const fields = fieldsOf(body, ['operationId', 'sourceRef', 'title'], ['meta']);
  const { sourceRef, title } = fields;
  demandField(typeof sourceRef === 'string' && isTeamCommitRef(sourceRef), 'sourceRef');
  demandField(isText(title) && title.trim().length > 0 && title.length <= 200, 'title');
  const meta = Object.hasOwn(fields, 'meta') ? { meta: parseTeamExtensionMeta(fields['meta']) } : {};
  return { operationId: fields.operationId, sourceRef, title, ...meta };
}

const choices = ['source', 'target', 'custom'];

function parseResolution(value: unknown, index: number): TeamResolution {
  const path = `resolutions[${index}]`;
  demandField(
    isPlainObject(value) &&
      Object.keys(value).every(key => ['namespace', 'entity', 'entityId', 'field', 'choice', 'value'].includes(key)),
    path
  );
  const { namespace, entity, entityId, field, choice } = value;
  demandField(isIdentifier(namespace) && isIdentifier(entity) && isToken(entityId), `${path}.entity`);
  demandField(field === null || isIdentifier(field), `${path}.field`);
  demandField(typeof choice === 'string' && choices.includes(choice), `${path}.choice`);
  demandField((choice === 'custom') === Object.hasOwn(value, 'value'), `${path}.value`);
  const location = { namespace, entity, entityId, field };
  if (choice !== 'custom') return { ...location, choice: choice as 'source' | 'target' };
  return { ...location, choice: 'custom', value: value['value'] };
}

/**
 * 生成候选的请求：预期的 PR 修订号与冲突选择。
 *
 * @public
 */
export interface TeamCandidateCommand {
  readonly operationId: string;
  readonly expectedRevision: number;
  readonly resolutions: readonly TeamResolution[];
}

/**
 * 解析生成候选的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamCandidateCommand(body: unknown): TeamCandidateCommand {
  const fields = fieldsOf(body, ['operationId', 'expectedRevision', 'resolutions']);
  const { expectedRevision, resolutions } = fields;
  demandField(isRevision(expectedRevision), 'expectedRevision');
  demandField(Array.isArray(resolutions), 'resolutions');
  demandCommit(resolutions.length <= resolutionLimit, 'limit', '冲突选择太多', {
    problem: 'resolution_limit',
    limit: resolutionLimit
  });
  return { operationId: fields.operationId, expectedRevision, resolutions: resolutions.map(parseResolution) };
}

/**
 * 审核的请求：批准（带候选）、要求修改，或撤销别人的要求修改（带被撤销的审核者与理由）。
 *
 * @public
 */
export interface TeamReviewCommand {
  readonly operationId: string;
  readonly verdict: TeamReviewVerdict;
  /** 批准针对的候选；要求修改可选 */
  readonly candidateId: string | null;
  /** 撤销的是谁的要求修改 */
  readonly reviewerId: string | null;
  readonly reason: string;
  /** 预期的审核修订号：自己的（批准、要求修改），或被撤销者的（撤销） */
  readonly expectedRevision: number;
}

/**
 * 解析审核的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamReviewCommand(body: unknown): TeamReviewCommand {
  const fields = fieldsOf(
    body,
    ['operationId', 'verdict', 'expectedRevision'],
    ['candidateId', 'reviewerId', 'reason']
  );
  const { verdict, expectedRevision } = fields;
  const candidateId = fields['candidateId'] ?? null;
  const reviewerId = fields['reviewerId'] ?? null;
  const reason = fields['reason'] ?? '';
  demandField(verdict === 'approve' || verdict === 'request_changes' || verdict === 'dismiss', 'verdict');
  demandField(isRevision(expectedRevision), 'expectedRevision');
  demandField(candidateId === null || isToken(candidateId), 'candidateId');
  demandField(reviewerId === null || isToken(reviewerId), 'reviewerId');
  demandField(isText(reason), 'reason');
  demandField(verdict !== 'approve' || candidateId !== null, 'candidateId');
  demandField((verdict === 'dismiss') === (reviewerId !== null), 'reviewerId');
  demandField(verdict !== 'dismiss' || reason.trim().length > 0, 'reason');
  return { operationId: fields.operationId, verdict, candidateId, reviewerId, reason, expectedRevision };
}

/**
 * 合并的请求：PR 的候选与预期的来源头、主干头（Admin 协作契约 C06）。
 *
 * @public
 */
export interface TeamMergeCommand {
  readonly operationId: string;
  readonly candidateId: string;
  readonly expectedSourceHead: string;
  readonly expectedTargetHead: string;
}

/**
 * 解析合并的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamMergeCommand(body: unknown): TeamMergeCommand {
  const fields = fieldsOf(body, ['operationId', 'candidateId', 'expectedSourceHead', 'expectedTargetHead']);
  const { candidateId, expectedSourceHead, expectedTargetHead } = fields;
  demandField(isToken(candidateId), 'candidateId');
  demandField(isToken(expectedSourceHead), 'expectedSourceHead');
  demandField(isToken(expectedTargetHead), 'expectedTargetHead');
  return { operationId: fields.operationId, candidateId, expectedSourceHead, expectedTargetHead };
}

/**
 * 关闭或重开 PR 的请求。
 *
 * @public
 */
export interface TeamPullStateCommand {
  readonly operationId: string;
  readonly expectedRevision: number;
}

/**
 * 解析关闭或重开的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamPullStateCommand(body: unknown): TeamPullStateCommand {
  const fields = fieldsOf(body, ['operationId', 'expectedRevision']);
  demandField(isRevision(fields['expectedRevision']), 'expectedRevision');
  return { operationId: fields.operationId, expectedRevision: fields['expectedRevision'] };
}
