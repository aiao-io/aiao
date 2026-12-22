/**
 * @fileoverview 数据 PR 命令的请求体解析（US-322）：字段多一个、少一个、类型不对都以 `invalid` 拒绝，不碰存储。
 * 每条命令都可带交给扩展的 `meta`（US-334，Admin ADMIN-US-290 E2 的平台后续 P-E2），规则见 `parseTeamExtensionMeta`。
 */
import {
  demandCommit,
  isTeamCommitOperationId,
  isTeamCommitRef,
  TeamCommitError,
  type TeamJsonObject
} from '../commit-protocol.js';
import { assertTeamSchema } from '../pull-checks.js';
import {
  isTeamPullId,
  type TeamApprovalStage,
  type TeamMergeMethod,
  type TeamMergePolicy,
  type TeamPullTransitionTarget,
  type TeamResolution,
  type TeamReviewVerdict,
  type TeamSchemaManifest
} from '../pull-protocol.js';
import { parseTeamExtensionMeta } from './extension.js';

/** 一个审批规则至多的阶段数（与 Admin 相同）。 */
const stageLimit = 20;
/** 一个阶段至多的所需人数（与 Admin 相同，US-337）。 */
const minimumLimit = 100;
/** 一次至多提交的冲突选择数（与单个提交的单元上限同一量级）。 */
const resolutionLimit = 10_000;
/**
 * 文字的上限（字符数）：PR 的标题与描述、审核与撤销的理由、审批阶段名（Admin D-44，ADMIN-US-290 阶段 C 的平台后续 P4：与 Admin
 * 现行的上限一致，平台只放宽、不收紧）。
 */
const textLimit = 10_000;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const identifierPattern = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const isIdentifier = (value: unknown): value is string => typeof value === 'string' && identifierPattern.test(value);
/** 用户、候选与提交标识：1～128 位，不含 NUL。 */
const isToken = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 128 && !value.includes('\u0000');
/** 说明文字（审核与撤销的理由；PR 的描述，US-339，空串即没有描述）：至多 10000 字（D-44），不含 NUL。 */
const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= textLimit && !value.includes('\u0000');
/** PR 的标题与审批阶段名：不是空白，至多 10000 字（D-44），不含 NUL。 */
const isLabel = (value: unknown): value is string => isText(value) && value.trim().length > 0;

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

/** 请求体里带了的 `meta`（US-334）：不带时什么都不加，请求指纹与之前相同。 */
function metaOf(fields: Record<string, unknown>): { readonly meta?: TeamJsonObject } {
  return Object.hasOwn(fields, 'meta') ? { meta: parseTeamExtensionMeta(fields['meta']) } : {};
}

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
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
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
  const fields = fieldsOf(body, ['operationId', 'schema'], ['trunk', 'meta']);
  assertTeamSchema(fields['schema']);
  const trunk = fields['trunk'] ?? null;
  demandField(trunk === null || (typeof trunk === 'string' && isTeamCommitRef(trunk)), 'trunk');
  return { operationId: fields.operationId, schema: fields['schema'], trunk, ...metaOf(fields) };
}

/** 标识列表。 */
const isTokens = (value: unknown): value is string[] => Array.isArray(value) && value.every(isToken);
/** 不重复的标识列表。 */
const isTokenList = (value: unknown): value is string[] => isTokens(value) && new Set(value).size === value.length;

const stageKeys = ['id', 'name', 'minimum', 'reviewers', 'after'];

/** 一个阶段：旧形状（不带标识与 after）原样交回同样的键，请求指纹因此与 US-337 之前相同；带了其中一项就两项都要带。 */
function parseStage(value: unknown, index: number): TeamApprovalStage {
  const path = `policy.stages[${index}]`;
  demandField(isPlainObject(value) && Object.keys(value).every(key => stageKeys.includes(key)), path);
  const { name, minimum, reviewers } = value;
  demandField(isLabel(name), `${path}.name`);
  demandField(
    typeof minimum === 'number' && Number.isSafeInteger(minimum) && minimum >= 1 && minimum <= minimumLimit,
    `${path}.minimum`
  );
  demandField(isTokenList(reviewers), `${path}.reviewers`);
  const stage = { name, minimum, reviewers: [...reviewers] };
  if (!Object.hasOwn(value, 'id') && !Object.hasOwn(value, 'after')) return stage;
  const { id, after } = value;
  demandField(isToken(id), `${path}.id`);
  demandField(isTokens(after), `${path}.after`);
  return { id, ...stage, after: [...after] };
}

/** 出问题的阶段：字段路径指到具体的项，`stage` 是这个阶段的标识。 */
function demandStage(condition: boolean, index: number, part: string, stage: string): void {
  if (condition) return;
  throw new TeamCommitError('invalid', '审批阶段的标识或前置不合法', {
    problem: 'invalid_request',
    field: `policy.stages[${index}].${part}`,
    stage
  });
}

/**
 * 阶段标识与前置（US-337）：要么每个阶段都带（新形状）、要么都不带（旧形状，按先后推出）；标识不重复；前置只引用排在它前面的
 * 阶段（因此不会成环、不能引用自身）、不重复。
 */
function assertStageGraph(stages: readonly TeamApprovalStage[]): void {
  const legacy = stages[0]?.id === undefined;
  const odd = stages.findIndex(stage => (stage.id === undefined) !== legacy);
  demandField(odd < 0, `policy.stages[${odd}].id`);
  const seen: string[] = [];
  for (const [index, { id, after }] of stages.entries()) {
    // 旧形状（parseStage 已保证标识与 after 同在同缺）：没有要查的
    if (id === undefined || after === undefined) return;
    demandStage(!seen.includes(id), index, 'id', id);
    const wrong = after.findIndex((item, at) => !seen.includes(item) || after.indexOf(item) !== at);
    demandStage(wrong < 0, index, `after[${wrong}]`, id);
    seen.push(id);
  }
}

/** 合并的形状（US-336）。 */
const mergeMethods: readonly unknown[] = ['merge', 'squash'] satisfies TeamMergeMethod[];
const isMergeMethod = (value: unknown): value is TeamMergeMethod => mergeMethods.includes(value);

/**
 * 解析合并规则：至多 20 个阶段，阶段名不是空白、至多 10000 字（D-44），所需人数 1～100、指定的审核人不重复；阶段的标识与前置要么
 * 都带、要么都不带，标识不重复、前置只引用排在前面的阶段（US-337）；不带标识的旧形状阶段名不重复（名字就是它们的标识），带标识的
 * 阶段之间允许同名（D-44）；零个阶段时不能打开「保留已有批准」；合并的形状（US-336）可选，只收 `merge` 与 `squash`。指定的审核人
 * 是不是持有 review 的有效成员由改规则的命令在事务里核对。
 *
 * @param value - `JSON.parse` 之后的规则
 * @returns 规则（旧形状原样，不补标识与前置；没带 `mergeMethod` 时也不补，请求指纹与之前相同）
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段；阶段的标识或前置不合法时 `details.stage` 是那个阶段的标识）
 *
 * @public
 */
export function parseTeamMergePolicy(value: unknown): TeamMergePolicy {
  demandField(
    isPlainObject(value) && Object.keys(value).every(key => ['stages', 'keepApprovals', 'mergeMethod'].includes(key)),
    'policy'
  );
  const { stages, keepApprovals } = value;
  demandField(Array.isArray(stages) && stages.length <= stageLimit, 'policy.stages');
  demandField(typeof keepApprovals === 'boolean', 'policy.keepApprovals');
  const parsed = stages.map(parseStage);
  // 旧形状的阶段以名字为标识，名字不能重复；每个阶段都带标识时允许同名（D-44），其余情形的先后与之前相同
  const identified = parsed.every(stage => stage.id !== undefined);
  demandField(identified || new Set(parsed.map(stage => stage.name)).size === parsed.length, 'policy.stages');
  assertStageGraph(parsed);
  demandCommit(!keepApprovals || parsed.length > 0, 'invalid', '零个审批阶段时不能保留已有批准', {
    problem: 'keep_approvals_without_stages'
  });
  if (!Object.hasOwn(value, 'mergeMethod')) return { stages: parsed, keepApprovals };
  const { mergeMethod } = value;
  demandField(isMergeMethod(mergeMethod), 'policy.mergeMethod');
  return { stages: parsed, keepApprovals, mergeMethod };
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
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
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
  const fields = fieldsOf(body, ['operationId', 'expectedRevision', 'policy'], ['meta']);
  demandField(isRevision(fields['expectedRevision']), 'expectedRevision');
  return {
    operationId: fields.operationId,
    expectedRevision: fields['expectedRevision'],
    policy: parseTeamMergePolicy(fields['policy']),
    ...metaOf(fields)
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
  /** 描述（US-339，至多 10000 字）；请求体里不带时不出现 */
  readonly description?: string;
  /** 建为草稿（US-339）；请求体里不带时不出现 */
  readonly draft?: boolean;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
  /**
   * 客户端选定的 PR 标识（Admin ADMIN-US-290 阶段 C 的平台后续 P1）：1～128 位字母、数字、下划线与连字符（{@link isTeamPullId}）；
   * 请求体里不带时不出现，服务端生成 UUID
   */
  readonly pullId?: string;
}

/** 请求体里带了的 PR 标识（ADMIN-US-290 P1）：不带时什么都不加，请求指纹与之前相同；带了放在最后。 */
function pullIdOf(fields: Record<string, unknown>): { readonly pullId?: string } {
  if (!Object.hasOwn(fields, 'pullId')) return {};
  const { pullId } = fields;
  demandField(typeof pullId === 'string' && isTeamPullId(pullId), 'pullId');
  return { pullId };
}

/** 请求体里带了的标题（可选时）：不带时什么都不加。 */
function titleOf(fields: Record<string, unknown>): { readonly title?: string } {
  if (!Object.hasOwn(fields, 'title')) return {};
  const { title } = fields;
  demandField(isLabel(title), 'title');
  return { title };
}

/** 请求体里带了的描述（US-339）：不带时什么都不加，请求指纹与之前相同。 */
function descriptionOf(fields: Record<string, unknown>): { readonly description?: string } {
  if (!Object.hasOwn(fields, 'description')) return {};
  const { description } = fields;
  demandField(isText(description), 'description');
  return { description };
}

/** 请求体里带了的草稿开关（US-339）：不带时什么都不加。 */
function draftOf(fields: Record<string, unknown>): { readonly draft?: boolean } {
  if (!Object.hasOwn(fields, 'draft')) return {};
  const { draft } = fields;
  demandField(typeof draft === 'boolean', 'draft');
  return { draft };
}

/**
 * 解析建数据 PR的请求体：可带描述与草稿（US-339），可带客户端选定的 PR 标识（ADMIN-US-290 P1）。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求（没带描述、草稿、`meta` 与 `pullId` 时不出现这几项）
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamPullCreateCommand(body: unknown): TeamPullCreateCommand {
  const fields = fieldsOf(body, ['operationId', 'sourceRef', 'title'], ['description', 'draft', 'meta', 'pullId']);
  const { sourceRef, title } = fields;
  demandField(typeof sourceRef === 'string' && isTeamCommitRef(sourceRef), 'sourceRef');
  demandField(isLabel(title), 'title');
  const { operationId } = fields;
  return {
    operationId,
    sourceRef,
    title,
    ...descriptionOf(fields),
    ...draftOf(fields),
    ...metaOf(fields),
    ...pullIdOf(fields)
  };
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
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/** 冲突选择的列表：至多 {@link resolutionLimit} 个。 */
function parseResolutions(value: unknown): TeamResolution[] {
  demandField(Array.isArray(value), 'resolutions');
  demandCommit(value.length <= resolutionLimit, 'limit', '冲突选择太多', {
    problem: 'resolution_limit',
    limit: resolutionLimit
  });
  return value.map(parseResolution);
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
  const fields = fieldsOf(body, ['operationId', 'expectedRevision', 'resolutions'], ['meta']);
  const { operationId, expectedRevision } = fields;
  demandField(isRevision(expectedRevision), 'expectedRevision');
  return { operationId, expectedRevision, resolutions: parseResolutions(fields['resolutions']), ...metaOf(fields) };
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
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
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
    ['candidateId', 'reviewerId', 'reason', 'meta']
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
  const { operationId } = fields;
  return { operationId, verdict, candidateId, reviewerId, reason, expectedRevision, ...metaOf(fields) };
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
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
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
  const fields = fieldsOf(body, ['operationId', 'candidateId', 'expectedSourceHead', 'expectedTargetHead'], ['meta']);
  const { candidateId, expectedSourceHead, expectedTargetHead } = fields;
  demandField(isToken(candidateId), 'candidateId');
  demandField(isToken(expectedSourceHead), 'expectedSourceHead');
  demandField(isToken(expectedTargetHead), 'expectedTargetHead');
  const { operationId } = fields;
  return { operationId, candidateId, expectedSourceHead, expectedTargetHead, ...metaOf(fields) };
}

/**
 * 关闭或重开 PR 的请求。
 *
 * @public
 */
export interface TeamPullStateCommand {
  readonly operationId: string;
  readonly expectedRevision: number;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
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
  const fields = fieldsOf(body, ['operationId', 'expectedRevision'], ['meta']);
  demandField(isRevision(fields['expectedRevision']), 'expectedRevision');
  return { operationId: fields.operationId, expectedRevision: fields['expectedRevision'], ...metaOf(fields) };
}

/**
 * 一步送审与一键合并的请求（US-338）：来源引用、标题与预期的来源头；描述（US-339）与交给扩展的 `meta` 同建 PR。
 *
 * @public
 */
export interface TeamSubmitCommand {
  readonly operationId: string;
  readonly sourceRef: string;
  readonly title: string;
  /** 描述（US-339）；请求体里不带时不出现 */
  readonly description?: string;
  /** 预期的来源头：与事务里读到的来源头不同即 `stale`，什么都不建 */
  readonly expectedSourceHead: string;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
  /** 客户端选定的 PR 标识（ADMIN-US-290 P1，同建 PR）：只有一步送审收它，一键合并带了即 `invalid`；请求体里不带时不出现 */
  readonly pullId?: string;
}

/**
 * 解析一步送审或一键合并的请求体（两个命令同一个形状；`pullId` 只有一步送审收，一键合并在命令里拒绝它）。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求（没带描述、`meta` 与 `pullId` 时不出现这几项）
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamSubmitCommand(body: unknown): TeamSubmitCommand {
  const fields = fieldsOf(
    body,
    ['operationId', 'sourceRef', 'title', 'expectedSourceHead'],
    ['description', 'meta', 'pullId']
  );
  const { sourceRef, title, expectedSourceHead } = fields;
  demandField(typeof sourceRef === 'string' && isTeamCommitRef(sourceRef), 'sourceRef');
  demandField(isLabel(title), 'title');
  demandField(isToken(expectedSourceHead), 'expectedSourceHead');
  const description = descriptionOf(fields);
  const { operationId } = fields;
  return { operationId, sourceRef, title, ...description, expectedSourceHead, ...metaOf(fields), ...pullIdOf(fields) };
}

/**
 * 批准并合并的请求（US-338）：批准的候选与预期的审核修订号（同批准），合并预期的来源头与主干头（同合并）。
 *
 * @public
 */
export interface TeamApproveMergeCommand {
  readonly operationId: string;
  readonly candidateId: string;
  /** 调用者预期的审核修订号 */
  readonly expectedRevision: number;
  readonly reason: string;
  readonly expectedSourceHead: string;
  readonly expectedTargetHead: string;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * 解析批准并合并的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求（不带 `reason` 时为空串）
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamApproveMergeCommand(body: unknown): TeamApproveMergeCommand {
  const fields = fieldsOf(
    body,
    ['operationId', 'candidateId', 'expectedRevision', 'expectedSourceHead', 'expectedTargetHead'],
    ['reason', 'meta']
  );
  const { candidateId, expectedRevision, expectedSourceHead, expectedTargetHead } = fields;
  const reason = fields['reason'] ?? '';
  demandField(isToken(candidateId), 'candidateId');
  demandField(isRevision(expectedRevision), 'expectedRevision');
  demandField(isText(reason), 'reason');
  demandField(isToken(expectedSourceHead), 'expectedSourceHead');
  demandField(isToken(expectedTargetHead), 'expectedTargetHead');
  return {
    operationId: fields.operationId,
    candidateId,
    expectedRevision,
    reason,
    expectedSourceHead,
    expectedTargetHead,
    ...metaOf(fields)
  };
}

/**
 * 开启或关闭自动合并的请求（US-338）：开关与预期的 PR 修订号。
 *
 * @public
 */
export interface TeamAutoMergeCommand {
  readonly operationId: string;
  readonly enabled: boolean;
  readonly expectedRevision: number;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * 解析开启或关闭自动合并的请求体。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamAutoMergeCommand(body: unknown): TeamAutoMergeCommand {
  const fields = fieldsOf(body, ['operationId', 'enabled', 'expectedRevision'], ['meta']);
  const { enabled, expectedRevision } = fields;
  demandField(typeof enabled === 'boolean', 'enabled');
  demandField(isRevision(expectedRevision), 'expectedRevision');
  return { operationId: fields.operationId, enabled, expectedRevision, ...metaOf(fields) };
}

/**
 * 改标题与描述的请求（US-339）：预期的 PR 修订号，标题与描述至少带一项。
 *
 * @public
 */
export interface TeamPullEditCommand {
  readonly operationId: string;
  readonly expectedRevision: number;
  /** 新标题；不改时不出现 */
  readonly title?: string;
  /** 新描述（空串即去掉描述）；不改时不出现 */
  readonly description?: string;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * 解析改标题与描述的请求体（US-339）。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段；标题与描述都没带时为 `title`）
 *
 * @public
 */
export function parseTeamPullEditCommand(body: unknown): TeamPullEditCommand {
  const fields = fieldsOf(body, ['operationId', 'expectedRevision'], ['title', 'description', 'meta']);
  const { operationId, expectedRevision } = fields;
  demandField(isRevision(expectedRevision), 'expectedRevision');
  demandField(Object.hasOwn(fields, 'title') || Object.hasOwn(fields, 'description'), 'title');
  return { operationId, expectedRevision, ...titleOf(fields), ...descriptionOf(fields), ...metaOf(fields) };
}

/**
 * 转草稿或待审核的请求（US-339）：开关与预期的 PR 修订号。
 *
 * @public
 */
export interface TeamPullDraftCommand {
  readonly operationId: string;
  /** `true` 转为草稿，`false` 转为待审核 */
  readonly draft: boolean;
  readonly expectedRevision: number;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * 解析转草稿或待审核的请求体（US-339）。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamPullDraftCommand(body: unknown): TeamPullDraftCommand {
  const fields = fieldsOf(body, ['operationId', 'draft', 'expectedRevision'], ['meta']);
  const { draft, expectedRevision } = fields;
  demandField(typeof draft === 'boolean', 'draft');
  demandField(isRevision(expectedRevision), 'expectedRevision');
  return { operationId: fields.operationId, draft, expectedRevision, ...metaOf(fields) };
}

/**
 * 改指来源的请求（US-339）：新的来源引用与预期的 PR 修订号。
 *
 * @public
 */
export interface TeamPullRetargetCommand {
  readonly operationId: string;
  readonly sourceRef: string;
  readonly expectedRevision: number;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

/**
 * 解析改指来源的请求体（US-339）。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段）
 *
 * @public
 */
export function parseTeamPullRetargetCommand(body: unknown): TeamPullRetargetCommand {
  const fields = fieldsOf(body, ['operationId', 'sourceRef', 'expectedRevision'], ['meta']);
  const { sourceRef, expectedRevision } = fields;
  demandField(typeof sourceRef === 'string' && isTeamCommitRef(sourceRef), 'sourceRef');
  demandField(isRevision(expectedRevision), 'expectedRevision');
  return { operationId: fields.operationId, sourceRef, expectedRevision, ...metaOf(fields) };
}

/**
 * 一步转到目标状态的请求（US-338、US-339 的后续，Admin ADMIN-US-290 E2 的平台后续 P-E5）：目标状态与预期的 PR 修订号，可以顺带改标题与
 * 描述；转到待审核时另可带冲突选择与预期的来源头，都交给生成候选。
 *
 * @public
 */
export interface TeamPullTransitionCommand {
  readonly operationId: string;
  readonly expectedRevision: number;
  /** 目标状态 */
  readonly to: TeamPullTransitionTarget;
  /** 新标题；不改时不出现 */
  readonly title?: string;
  /** 新描述（空串即去掉描述）；不改时不出现 */
  readonly description?: string;
  /** 冲突选择；请求体里不带时不出现，按没有处理。只有转到待审核时收 */
  readonly resolutions?: readonly TeamResolution[];
  /** 预期的来源头：与候选绑定的来源头不同即 `stale`；请求体里不带时不出现、不核对。只有转到待审核时收 */
  readonly expectedSourceHead?: string;
  /** 交给扩展的不透明字段（US-334）；请求体里不带时不出现 */
  readonly meta?: TeamJsonObject;
}

const isTransitionTarget = (value: unknown): value is TeamPullTransitionTarget =>
  value === 'review' || value === 'draft' || value === 'closed';

/** 只有转到待审核（要生成候选）时收的两项：冲突选择与预期的来源头；不带时什么都不加。 */
function candidateFieldsOf(
  fields: Record<string, unknown>,
  to: TeamPullTransitionTarget
): Pick<TeamPullTransitionCommand, 'resolutions' | 'expectedSourceHead'> {
  const hasResolutions = Object.hasOwn(fields, 'resolutions');
  const hasHead = Object.hasOwn(fields, 'expectedSourceHead');
  demandField(to === 'review' || !hasResolutions, 'resolutions');
  demandField(to === 'review' || !hasHead, 'expectedSourceHead');
  const head = fields['expectedSourceHead'];
  demandField(!hasHead || isToken(head), 'expectedSourceHead');
  return {
    ...(hasResolutions ? { resolutions: parseResolutions(fields['resolutions']) } : {}),
    ...(hasHead ? { expectedSourceHead: head as string } : {})
  };
}

/**
 * 解析一步转到目标状态的请求体（P-E5）。
 *
 * @param body - `JSON.parse` 之后的请求体
 * @returns 解析过的请求（没带的可选项不出现）
 * @throws {@link TeamCommitError} `invalid`（`details.field` 指明哪个字段；转为草稿或关闭时带了冲突选择或来源头也是）、
 *   `limit`（冲突选择太多，`resolution_limit`）
 *
 * @public
 */
export function parseTeamPullTransitionCommand(body: unknown): TeamPullTransitionCommand {
  const fields = fieldsOf(
    body,
    ['operationId', 'expectedRevision', 'to'],
    ['title', 'description', 'resolutions', 'expectedSourceHead', 'meta']
  );
  const { operationId, expectedRevision, to } = fields;
  demandField(isRevision(expectedRevision), 'expectedRevision');
  demandField(isTransitionTarget(to), 'to');
  return {
    operationId,
    expectedRevision,
    to,
    ...titleOf(fields),
    ...descriptionOf(fields),
    ...candidateFieldsOf(fields, to),
    ...metaOf(fields)
  };
}
