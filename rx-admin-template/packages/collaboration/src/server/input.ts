import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { demandParsedCommits, parseCommits } from '../commit.js';
import { demand, type AuditQuery, type HistoryQuery } from '../model.js';
import { parseSchemaManifest } from '../schema.js';
import type { AdminCommand, AdminCommandType, TeamCommand, TeamCommandType } from '../team-commands/families.js';
import { mergeMessage } from './team-rules.js';
type Rule = (value: unknown) => boolean;
/** 命令文本的长度上限，与提交消息的上限相同。 */
const maxText = 10000;
/**
 * 能存进 jsonb 的文本：不含 U+0000 与孤立代理项（U+D800–U+DFFF 不成对）。命令文本与冲突选择原样进审计、候选等 jsonb 列，
 * PostgreSQL 的 jsonb 存不下这两种字符，收下了要到写库时才以内部错误失败，同一请求重试也永远失败
 * （与 `records.ts` 对记录字段值拒绝 U+0000 同一个理由）。
 */
const storableText: Rule = value => typeof value === 'string' && value.isWellFormed() && !value.includes('\u0000');
/**
 * 能存进 jsonb 的冲突选择取值：其中每个文本（含对象的键）都满足 {@link storableText}。取值是字段值或整条记录
 * （`{ entity, fields }`），嵌套不超过三层，更深的不可能是合法取值，直接拒绝，也免得深层嵌套的请求把检查递归撑爆。
 */
function storable(value: unknown, depth = 0): boolean {
  if (typeof value === 'string') return storableText(value);
  if (value === null || typeof value !== 'object') return true;
  return depth < 3 && Object.entries(value).every(([key, item]) => storableText(key) && storable(item, depth + 1));
}
/**
 * 冲突选择的取值：能存进 jsonb（{@link storable}），且不超过 {@link maxText} 个字符——与记录字段内容的上限（`records.ts`）同一个数，
 * 取值本来就不会比一个字段更长。取值原样落进候选与审计的 jsonb 列，没有上限的话单个取值只受整个请求的体积约束。
 * 文本按字符数算；整条记录（`{ entity, fields }`）是对象，按序列化后的长度算（字段名、嵌套的数组与对象的括号引号都计入），所以多个字段
 * 加起来超限同样拒绝。没有取值（选「我的」「主干」时不带）通过。
 */
const resolutionValue: Rule = value =>
  storable(value) &&
  (value === undefined || (typeof value === 'string' ? value.length : JSON.stringify(value).length) <= maxText);
/** 命令文本：能存进 jsonb（{@link storableText}），且不超过 {@link maxText} 个字符。 */
const text: Rule = value => storableText(value) && (value as string).length <= maxText;
const label: Rule = value => text(value) && (value as string).trim().length > 0;
/** PR 标题：合并提交的消息由它生成（见 `team-rules.ts` 的 {@link mergeMessage}），生成的消息也不能超过上限。 */
const title: Rule = value => label(value) && mergeMessage(value as string).length <= maxText;
const id: Rule = value =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9_-]{1,128}$/.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);
const nullableId: Rule = value => value === null || id(value);
const integer: Rule = value => Number.isSafeInteger(value) && Number(value) >= 0;
const boolean: Rule = value => typeof value === 'boolean';
const list =
  (check: Rule, maximum = 100): Rule =>
  value =>
    Array.isArray(value) && value.length <= maximum && value.every(check);
const oneOf =
  (...values: unknown[]): Rule =>
  value =>
    values.includes(value);
const object =
  (rules: Record<string, Rule>): Rule =>
  value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    return (
      Object.keys(record).every(key => Object.hasOwn(rules, key)) &&
      Object.entries(rules).every(([key, rule]) => rule(record[key]))
    );
  };
/**
 * 上传与另存分叉携带的提交：平台交换记录的 JSON 形态，按 `parseCommits()` 严格解析并按平台规则判批次形状
 * （不合格时直接抛出带问题枚举的 `invalid`）；合并提交只由服务端在合并时生成，客户端上传的种类、父链与作者由引擎裁决。
 */
const commits: Rule = value => {
  parseCommits(value);
  return true;
};
/**
 * 接替登记的版本链（ADMIN-US-256）：可以为空——重放结果与新起点相同时没有要存的版本（C02 修订第 ③ 项），平台的批次规则不收空批次，
 * 所以空的不交给它；不空时同 {@link commits}。
 */
const chain: Rule = value => (Array.isArray(value) && value.length === 0) || commits(value);
const stage = object({ id, name: label, minimum: integer, reviewers: list(id), after: list(id) });
/**
 * 上传里的登记信息：分支名称、起点版本与原起点（ADMIN-US-256，标识或 null），或 null。原起点可以不带：还没声明它的客户端照常登记，
 * 解析时补成 null（{@link parseTeamCommand}）。
 */
const registration: Rule = value =>
  value === null ||
  object({ name: label, base: id, originBase: item => item === undefined || nullableId(item) })(value);
/**
 * 平台的推送按 `upload` 的字段规则核对，与 {@link parseTeamCommand} 是同一份：操作 ID、分支标识、版本链与登记信息。版本链平台已经解析过，只核对
 * 其余的（{@link demandParsedCommits}）。平台的解析只管交换记录的格式、批次形状与存不存得下；标识的字符集、说明与取值的长度、取值只能是标量、一个
 * 版本的变更项数是 Admin 的规则，谁都能直接调平台的入口，要在这里判。预期的分支头不在其中：平台允许它为 `null`，对不对由上传的守卫判。
 *
 * @param fields - 操作 ID、分支标识，与登记信息（不登记为 `null`）
 * @param records - 平台解析过的版本链
 * @throws CollaborationError `invalid`，或版本里的内容超过上限时的 `limit`
 */
export function demandUploadFields(
  fields: Record<'operationId' | 'taskId' | 'register', unknown>,
  records: readonly CommitExchangeRecord[]
): void {
  const { taskId, register } = teamShapes.upload;
  const commits: Rule = () => {
    demandParsedCommits(records);
    return true;
  };
  demand(object({ operationId: id, taskId, commits, register })(fields), 'invalid', '请求字段不合法');
}
const resolution: Rule = value => {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    Object.keys(record).every(key => ['key', 'choice', 'value'].includes(key)) &&
    typeof record['key'] === 'string' &&
    /^[a-zA-Z0-9_-]+\/(\$record|[a-zA-Z0-9_]+)$/.test(record['key']) &&
    oneOf('source', 'target', 'custom')(record['choice']) &&
    resolutionValue(record['value'])
  );
};
/**
 * Admin 自己的命令的字段规则。走平台的命令（{@link teamShapes}）与成员与邀请动作（`model.ts` 的 `MemberAction`，浏览器直接调用平台的
 * `rx_team_*` RPC）都不在这里：命令入口收到它们时按不受支持的操作以 `invalid` 拒绝（{@link parseCommand}）。
 */
const shapes: Record<AdminCommandType, Record<string, Rule>> = {
  // 共享分支有根（初始化时写下的 baseline 提交），任务与共享分支的头因此从不为空，期望的头都是提交标识
  task: { id, name: label, expectedHead: id },
  fork: { id, name: label, taskId: id, expectedHead: id, commits },
  // 接替登记（ADMIN-US-256）：原起点由服务端从被接替的分支带过去，请求里带它即是多余字段（契约 C09）
  succeed: { id, taskId: id, expectedHead: id, base: id, commits: chain },
  // 改名、归档、恢复与删除分支（ADMIN-US-253）：分支标识与预期的状态修订号；改名另带名称，校验同新建分支的名称（去掉首尾空白由引擎做）
  rename_task: { taskId: id, name: label, expectedRevision: integer },
  archive_task: { taskId: id, expectedRevision: integer },
  restore_task: { taskId: id, expectedRevision: integer },
  delete_task: { taskId: id, expectedRevision: integer },
  // 分支移交（ADMIN-US-254）：分支标识、预期的状态修订号；发起另带接收方，答复另带接收或拒绝
  transfer_task: { taskId: id, toId: id, expectedRevision: integer },
  answer_transfer: { taskId: id, accept: boolean, expectedRevision: integer },
  cancel_transfer: { taskId: id, expectedRevision: integer },
  thread: {
    id,
    prId: id,
    candidateId: nullableId,
    recordId: nullableId,
    field: nullableId,
    body: label,
    required: boolean,
    mentions: list(id)
  },
  reply: { threadId: id, body: label, mentions: list(id) },
  edit_comment: { threadId: id, commentId: id, body: text, deleted: boolean, expectedRevision: integer },
  resolve_thread: { threadId: id, resolved: boolean, expectedRevision: integer },
  subscribe: { prId: id, subscribed: boolean },
  read_notice: { id }
};
/** 走平台的命令的字段规则，由平台命令入口上的扩展核对（{@link parseTeamCommand}）。 */
const teamShapes: Record<TeamCommandType, Record<string, Rule>> = {
  policy: {
    stages: list(stage, 20),
    expectedVersion: integer,
    keepApprovals: value => value === undefined || boolean(value)
  },
  // 新的数据模式清单按格式严格解析（不合法即 invalid）；版本是否递增、共享记录能否通过由引擎裁决
  schema: {
    schema: value => {
      parseSchemaManifest(value);
      return true;
    },
    expectedVersion: integer
  },
  upload: { taskId: id, expectedHead: id, commits, register: registration },
  pr: { id, taskId: id, title, description: text, target: oneOf('shared') },
  // 送审（ADMIN-US-262）：标题与说明的校验同 pr；变更请求的目标只有主干，请求里不接受目标（C12）
  submit: { id, taskId: id, title, description: text, expectedSource: id },
  // 一键合并到主干（ADMIN-US-262 步骤四）：标题与说明的校验同送审；变更请求标识由服务端生成，不接受目标分支（C12）
  merge_branch: { taskId: id, title, description: text, expectedSource: id },
  pr_state: { prId: id, status: oneOf('draft', 'review', 'closed'), expectedRevision: integer },
  candidate: { prId: id, expectedRevision: integer, resolutions: list(resolution, 10000) },
  // 审核者不选阶段（ADMIN-US-263 AC#4）：批准由服务端归入阶段，请求里带阶段标识即是多余字段
  review: {
    prId: id,
    candidateId: nullableId,
    expectedSource: id,
    decision: oneOf('approve', 'request_changes'),
    reason: text,
    expectedRevision: integer
  },
  dismiss: { prId: id, reviewerId: id, reason: label, expectedRevision: integer },
  merge: { prId: id, candidateId: id, expectedSource: id, expectedTarget: id },
  // 批准并合并（ADMIN-US-263 AC#5）：批准与合并的并集；不选阶段，带阶段标识即是多余字段
  approve_merge: {
    prId: id,
    candidateId: id,
    expectedSource: id,
    expectedTarget: id,
    reason: text,
    expectedRevision: integer
  },
  // 通过后自动合并的开关（ADMIN-US-263 AC#6）：变更请求与它的修订号
  auto_merge: { prId: id, enabled: boolean, expectedRevision: integer }
};
/**
 * 命令入口认得的全部命令类型（ADMIN-US-259）：审计事件文案登记表的完备性测试由它、走平台的命令（`teamCommandTypes`）与成员与邀请动作
 * （`model.ts` 的 `memberActions`，由平台成员表与邀请表上的触发器写审计，ADMIN-US-290 阶段 M）取全集，新增命令而不登记文案即失败。
 */
export const commandTypes: readonly AdminCommandType[] = Object.freeze(Object.keys(shapes) as AdminCommandType[]);
export { systemAuditActions, unauditedCommands } from '../team-commands/families.js';
/** 部署命令设置工作台配额的审计动作（ADMIN-US-248，不经命令产生，执行者是部署身份）。 */
export const setQuotaAction = 'set_quota';
/** 对不可信 JSON 按一张字段规则表完整校验：拒绝不认得的类型、客户端主体、任意表名和额外属性。 */
function checked(value: unknown, known: Readonly<Record<string, Record<string, Rule>>>): unknown {
  demand(value && typeof value === 'object', 'invalid', '请求格式错误');
  const command = value as Record<string, unknown>;
  demand(typeof command['type'] === 'string' && Object.hasOwn(known, command['type']), 'invalid', '操作不受支持');
  const shape = known[command['type']];
  demand(object({ type: oneOf(command['type']), operationId: id, ...shape })(command), 'invalid', '请求字段不合法');
  return command;
}
/**
 * 命令入口的解析：只认 Admin 自己的命令。走平台的命令与成员与邀请动作不是命令入口的命令（ADMIN-US-290），与其他不认得的类型一样以
 * 「操作不受支持」拒绝。
 *
 * @param value - 请求体
 * @returns 命令
 * @throws CollaborationError `invalid`，或版本里的内容超过上限时的 `limit`
 */
export const parseCommand = (value: unknown): AdminCommand => checked(value, shapes) as AdminCommand;
/**
 * 走平台的命令按字段规则核对：平台的解析只管请求的结构，标识的字符集、说明与取值的长度等是 Admin 的规则，由平台命令入口上的扩展把请求翻回
 * Admin 命令之后判（`team-guards.ts` 的 `guardPullCommand()`；推送见 {@link demandUploadFields}）。登记信息里没有声明原起点的补成 null
 * （ADMIN-US-256）：后面只见到一种写法。
 *
 * @param value - Admin 形状的命令
 * @returns 命令
 * @throws CollaborationError `invalid`，或版本里的内容超过上限时的 `limit`
 */
export function parseTeamCommand(value: unknown): TeamCommand {
  const command = checked(value, teamShapes) as TeamCommand;
  if (command.type !== 'upload' || command.register === null || command.register.originBase !== undefined)
    return command;
  return { ...command, register: { ...command.register, originBase: null } };
}

/**
 * 分页查询参数的通用解析：只接受 `keys` 与 `limit`，每个至多出现一次；标识须符合命令里的标识格式，
 * `limit` 须是不超过三位的非负整数（取值范围由引擎裁决）。
 */
function parsePageQuery(params: URLSearchParams, keys: readonly string[]) {
  const names = [...params.keys()];
  const known: readonly string[] = [...keys, 'limit'];
  demand(new Set(names).size === names.length && names.every(key => known.includes(key)), 'invalid', '请求字段不合法');
  const values: Record<string, string> = {};
  for (const key of keys) {
    const value = params.get(key);
    if (value === null) continue;
    demand(id(value), 'invalid', '请求字段不合法');
    values[key] = value;
  }
  const limit = params.get('limit');
  if (limit === null) return { values };
  demand(/^\d{1,3}$/.test(limit), 'invalid', '请求字段不合法');
  return { values, limit: Number(limit) };
}
/** 审计分页的查询参数：before、limit、prId、threadId，规则见 {@link parsePageQuery}。 */
export function parseAuditQuery(params: URLSearchParams): AuditQuery {
  const { values, limit } = parsePageQuery(params, ['before', 'prId', 'threadId']);
  return { ...values, ...(limit === undefined ? {} : { limit }) };
}
/** 数据模式版本的路径参数：1 起的十进制整数，不超过 9 位。 */
export function parseSchemaVersion(value: string | undefined): number {
  demand(value !== undefined && /^[1-9]\d{0,8}$/.test(value), 'invalid', '请求字段不合法');
  return Number(value);
}
/**
 * 提交历史分页的查询参数：branch（只能是 shared）、taskId、prId 三者恰好取一，外加 before、limit，规则见 {@link parsePageQuery}。
 */
export function parseHistoryQuery(params: URLSearchParams): HistoryQuery {
  const { values, limit } = parsePageQuery(params, ['branch', 'taskId', 'prId', 'before']);
  const { branch, ...rest } = values;
  demand(branch === undefined || branch === 'shared', 'invalid', '请求字段不合法');
  demand(
    [branch, rest['taskId'], rest['prId']].filter(value => value !== undefined).length === 1,
    'invalid',
    '请求字段不合法'
  );
  return { ...rest, ...(branch === undefined ? {} : { branch }), ...(limit === undefined ? {} : { limit }) };
}
