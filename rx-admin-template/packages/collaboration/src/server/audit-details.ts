/**
 * 审计详情的命令白名单与写入时的快照（ADMIN-US-259 步骤三）。
 *
 * @remarks
 * 审计经只读投影与读取函数对全体可读成员公开（`public.admin_audit_events`、`public.admin_audit_page()`），所以详情不再是「整条命令加结果、
 * 删掉几个顶层键」，而是按命令逐项列出可以收录的字段：命令里的与结果里的分开列，嵌套的对象与数组同样按下一层的白名单取，没列的一律不收。
 * 评论正文、变更请求说明、邀请令牌摘要、邮箱、版本内容、数据模式清单与冲突选择不在任何一层的白名单里（{@link auditNeverCollected}）；
 * 版本与冲突选择只记条数。写审计的命令都必须有白名单：{@link auditFields} 的类型是「写审计的命令 → 白名单」，新增命令不补白名单即类型检查
 * 失败。
 *
 * 详情另带一段快照（{@link AuditSnapshot}）：操作者、受邀人、被调整的成员与被撤销阻塞意见的审核者的脱敏邮箱（{@link maskEmail}），合并另有
 * 合并追溯点名的人的脱敏邮箱，以及分支名与变更请求标题。快照在命令执行之后从局部状态算出，只读这条命令已经加载的行（`scope.ts` 的加载清单），
 * 不取自命令入参，也不取会话令牌里的邮箱（操作者的邮箱取服务端存下的成员行或邀请），调用方伪造不了；那一行没有加载时不记那一项。合并另记
 * 计入的批准人（`approvedBy`）：与合并条件同一份归入，由执行之后的状态算出。
 */
import { reviewExclusion, stageAssignment } from '../approval.js';
import type { AuditSnapshot, Command, Identity, MemberAction, Workspace } from '../model.js';
import type { ProtectionLevel } from '../protection.js';
import { unauditedCommands } from './input.js';

/** 不写审计的命令（与 `input.ts` 的 `unauditedCommands` 同一份，`audit-details.spec.ts` 核对两边一致）。 */
export type UnauditedCommand = 'subscribe' | 'read_notice';
/** 写审计的命令：除订阅与标记通知已读之外的全部命令。 */
export type AuditedCommand = Exclude<Command['type'], UnauditedCommand>;
/** 某种命令。 */
type CommandOf<T extends Command['type']> = Extract<Command, { type: T }>;
/** 写审计的命令。 */
type Audited = CommandOf<AuditedCommand>;

/** 不写审计的命令，类型与运行时同一份。 */
export const unauditedCommandTypes: readonly UnauditedCommand[] = Object.freeze(['subscribe', 'read_notice'] as const);

/** 任何一层的白名单里都不能出现的键：评论正文、说明、令牌摘要、邮箱、版本内容、数据模式清单与冲突选择。 */
export const auditNeverCollected = Object.freeze([
  'body',
  'description',
  'tokenHash',
  'email',
  'commits',
  'schema',
  'resolutions'
] as const);
type NeverCollected = (typeof auditNeverCollected)[number];

/** 命令里可以列进白名单的键：命令自己的字段，不含类型与幂等键（两项另行收录），也不含 {@link auditNeverCollected}。 */
export type AuditCommandField<T extends Command['type']> = Exclude<
  keyof CommandOf<T>,
  'type' | 'operationId' | NeverCollected
> &
  string;

/**
 * 一层的白名单：键名，或「键名 + 下一层的白名单」（取值是对象时按下一层取，是数组时逐项按下一层取，是 null 时原样）。只列键名的项只收
 * 原始值与原始值的数组。
 */
export type AuditPick<K extends string = string> = readonly (K | readonly [K, AuditPick])[];

/**
 * 一种命令的白名单：命令里的字段、结果里的字段、由命令算出的条数（只记多少，不收内容），以及由执行之后的服务端状态算出的项（只是标识，
 * 例如合并计入的批准人）。
 */
export interface AuditFieldSpec<T extends AuditedCommand> {
  readonly command: AuditPick<AuditCommandField<T>>;
  readonly result: AuditPick;
  readonly counts?: (command: CommandOf<T>) => Readonly<Record<string, number>>;
  readonly derived?: (state: Workspace, command: CommandOf<T>) => Readonly<Record<string, readonly string[]>>;
}

/** 审批阶段（主干保护的配置）：阶段标识、名称、人数、指定审核人与前置阶段。 */
const stagePick: AuditPick = ['id', 'name', 'minimum', 'reviewers', 'after'];
/** 主干保护：修订号与阶段配置。 */
const policyPick: AuditPick = ['version', ['stages', stagePick], 'keepApprovals'];
/** 生成合并预览的结果摘要：预览、冲突数、检查数与因此重新打开的讨论。 */
const previewPick = ['candidateId', 'conflictCount', 'checkCount', 'reopenedThreads'] as const;
/** 分支的改名、归档、恢复与删除：结果带变更前后的名称与状态。 */
const branchStateResult: AuditPick = [
  'taskId',
  'revision',
  ['before', ['name', 'archived']],
  ['after', ['name', 'archived', 'deleted']]
];
/** 合并进主干的结果（变更请求的合并与一键合并共用 `landPreview()`）：新的主干头、变更请求、来源分支与来源头、合并预览与当时的主干保护。 */
const landedResult: AuditPick = ['head', 'prId', 'taskId', 'candidateId', 'source', ['policy', policyPick]];
const commitCount = (command: { commits: readonly unknown[] }) => ({ commitCount: command.commits.length });
/** 自动合并失效或被清掉（ADMIN-US-263）：变更请求、开启者与原因码。 */
const autoMergePick: AuditPick = ['prId', 'by', 'reason'];

/** 局部状态里的一行；这条命令没有加载它时为 undefined（标识取自 `Object.hasOwn`，原型上的键不算）。 */
const own = <T>(rows: Readonly<Record<string, T>>, id: string | null | undefined): T | undefined =>
  typeof id === 'string' && Object.hasOwn(rows, id) ? rows[id] : undefined;
/** 合并之后局部状态里一定有的行（合并的加载与校验都用过它）；没有说明状态已损坏，按内部错误处理。 */
function loaded<T>(rows: Readonly<Record<string, T>>, id: string, what: string): T {
  const row = own(rows, id);
  if (row === undefined) throw new Error(`The merged ${what} ${id} is missing from the audited state`);
  return row;
}

/**
 * 合并计入的批准人（ADMIN-US-259 AC#5「批准人」）：与合并条件同一份归入（`approval.ts` 的 `stageAssignment()`）——每名审核者只取他在这条
 * 变更请求上的最新一条结论，是对所合并那份预览的有效批准（仍有审核权、授权代次没变）且不在排除名单上的才算。计入阶段的在前，有效而暂不计入
 * 的在后。先批准后退回修改（阻塞意见之后被撤销也一样）、授权变化后没有重新批准的都不在里面，退回后又批准的只出现一次。合并只改变更请求的
 * 状态与修订号，审核记录、成员、策略与预览都与校验时相同，所以在执行之后的状态上算与合并校验看到的一样。
 *
 * @param state - 合并执行之后的局部状态
 * @param command - 合并命令
 * @returns 批准人的成员标识
 */
export function mergeApprovers(state: Workspace, command: CommandOf<'merge'>): string[] {
  const pr = loaded(state.prs, command.prId, 'change request');
  const candidate = loaded(state.candidates, command.candidateId, 'merge preview');
  const { assigned, uncounted } = stageAssignment(
    state.policy,
    state.members,
    state.reviews,
    pr,
    candidate,
    reviewExclusion(pr, candidate, loaded(state.tasks, pr.taskId, 'source branch')),
    state.approvalBases ?? state.candidates
  );
  return [...assigned.keys(), ...uncounted];
}

/**
 * 每种写审计的命令的白名单（ADMIN-US-259）。保留的是今天的读取方用到的字段：审计页的句子（`client/audit-text.ts`）、审计按变更请求与讨论
 * 的归属（`auditPr()`、`auditThread()`）、合并追溯，以及并发校验用的预期版本与修订号（只是标识与数字）。
 */
export const auditFields: { readonly [T in AuditedCommand]: AuditFieldSpec<T> } = Object.freeze({
  policy: {
    command: [['stages', stagePick], 'expectedVersion', 'keepApprovals'],
    result: [
      'policyVersion',
      'previousVersion',
      ['previousStages', stagePick],
      'previousKeepApprovals',
      'keepApprovals',
      'from',
      'to'
    ]
  },
  schema: { command: ['expectedVersion'], result: ['schemaVersion'] },
  task: { command: ['id', 'name', 'expectedHead'], result: ['taskId', 'head'] },
  upload: {
    command: ['taskId', 'expectedHead', ['register', ['name', 'base', 'originBase']]],
    result: ['taskId', 'head', ['preview', ['prId', ...previewPick]], ['autoMergeCleared', autoMergePick]],
    counts: commitCount
  },
  fork: { command: ['id', 'name', 'taskId', 'expectedHead'], result: ['taskId', 'head'], counts: commitCount },
  succeed: {
    command: ['id', 'taskId', 'expectedHead', 'base'],
    result: [
      'taskId',
      'head',
      'succeededFrom',
      'base',
      'previousBase',
      'originBase',
      'prId',
      'overrides',
      'mismatches',
      // 逐处的覆盖位置（ADMIN-US-259 AC#2）：记录、字段与写入时的记录名称，不含取值
      ['overridden', ['recordId', 'entity', 'field', 'title', 'value']]
    ]
  },
  rename_task: { command: ['taskId', 'name', 'expectedRevision'], result: branchStateResult },
  archive_task: { command: ['taskId', 'expectedRevision'], result: branchStateResult },
  restore_task: { command: ['taskId', 'expectedRevision'], result: branchStateResult },
  delete_task: { command: ['taskId', 'expectedRevision'], result: branchStateResult },
  // 移交（ADMIN-US-254）：结果带原所有者、接收方与发起人，审计自足
  transfer_task: {
    command: ['taskId', 'toId', 'expectedRevision'],
    result: ['taskId', 'revision', 'fromId', 'toId', 'byId', 'accepted']
  },
  answer_transfer: {
    command: ['taskId', 'accept', 'expectedRevision'],
    result: ['taskId', 'revision', 'fromId', 'toId', 'byId', 'accepted']
  },
  cancel_transfer: {
    command: ['taskId', 'expectedRevision'],
    result: ['taskId', 'revision', 'fromId', 'toId', 'byId']
  },
  pr: { command: ['id', 'taskId', 'title', 'target'], result: ['prId', 'head'] },
  submit: {
    command: ['id', 'taskId', 'title', 'expectedSource'],
    result: ['prId', 'revision', 'head', ...previewPick]
  },
  merge_branch: { command: ['taskId', 'title', 'expectedSource'], result: landedResult },
  pr_state: {
    command: ['prId', 'status', 'expectedRevision'],
    result: ['prId', 'revision', 'at', ...previewPick, ['autoMergeCleared', autoMergePick]]
  },
  candidate: {
    command: ['prId', 'expectedRevision'],
    result: ['candidateId', 'revision', 'reopenedThreads'],
    counts: command => ({ resolutionCount: command.resolutions.length })
  },
  review: {
    command: ['prId', 'candidateId', 'expectedSource', 'decision', 'reason', 'expectedRevision'],
    result: ['reviewId', 'revision', ['autoMergeLapsed', autoMergePick]]
  },
  dismiss: { command: ['prId', 'reviewerId', 'reason', 'expectedRevision'], result: ['reviewId'] },
  // 评论类只收讨论、评论与变更请求的标识、是否删除、是否必须处理与被提及人：正文是作者可以删除的内容，删除后不应还留在全员可读的审计里
  thread: { command: ['id', 'prId', 'required', 'mentions'], result: ['threadId'] },
  reply: { command: ['threadId', 'mentions'], result: ['commentId'] },
  edit_comment: { command: ['threadId', 'commentId', 'deleted'], result: ['commentId', 'revision'] },
  resolve_thread: { command: ['threadId', 'resolved', 'expectedRevision'], result: ['threadId', 'prId'] },
  // `approvals` 是合并时这条变更请求上的全部审核记录（已有的读取方用它）；谁的批准算数看 `approvedBy`
  merge: {
    command: ['prId', 'candidateId', 'expectedSource', 'expectedTarget'],
    result: [
      ...landedResult,
      'approvals',
      ['approvalPreviews', ['reviewId', 'originalCandidateId', 'mergedCandidateId']],
      'mergedBy',
      'trigger'
    ],
    derived: (state, command) => ({ approvedBy: mergeApprovers(state, command) })
  },
  // 批准并合并（ADMIN-US-263 AC#5）：引擎按 `review` 与 `merge` 两条审计写下（`engine.ts` 的 `auditedSteps()`），这一项只在两步的白名单之外
  // 有人直接按它取详情时用，取法同两者的并集
  approve_merge: {
    command: ['prId', 'candidateId', 'expectedSource', 'expectedTarget', 'reason', 'expectedRevision'],
    result: ['reviewId', 'revision', ...landedResult, 'mergedBy', 'trigger']
  },
  // 通过后自动合并的开关（ADMIN-US-263 AC#6）：开启或关闭、开启者（关闭时是被关掉的那一位）与新的修订号
  auto_merge: { command: ['prId', 'enabled', 'expectedRevision'], result: ['prId', 'enabled', 'by', 'revision'] }
} satisfies { readonly [T in AuditedCommand]: AuditFieldSpec<T> });

/** 成员与邀请动作一种的白名单：动作的参数与结果里可以收录的键（都是原始值或原始值的数组）。 */
export interface MemberAuditFieldSpec {
  readonly command: readonly string[];
  readonly result: readonly string[];
}

/**
 * 成员与邀请动作的审计白名单（ADMIN-US-290 阶段 M）。这六种动作改由平台的 `rx_team_*` RPC 执行，审计由平台成员表与邀请表上的 Admin 触发器
 * 写（迁移 `202612190290_team_member_events.sql`），详情的形态与阶段 M 之前命令入口写下的相同：类型、操作 ID、这里列出的参数字段、`result`
 * 里这里列出的结果字段，以及快照（操作者，邀请类另有受邀人与角色，调整成员另有被调整的成员，都是脱敏邮箱）。这份常量是触发器的白名单的
 * TypeScript 写法，金样用例（`team-member-audit.integration.spec.ts`）核对触发器写下的每条详情不多不少正是这些键；改触发器的白名单要
 * 同时改这里。
 */
export const memberAuditFields: { readonly [A in MemberAction]: MemberAuditFieldSpec } = Object.freeze({
  invite: { command: ['id', 'permissions', 'expiresAt', 'expectedVersion'], result: ['invitationId', 'version'] },
  revoke_invite: { command: ['id', 'expectedVersion'], result: ['invitationId'] },
  accept_invite: { command: ['id'], result: ['userId', 'teamId'] },
  decline_invite: { command: ['id'], result: ['invitationId'] },
  member: {
    command: ['userId', 'permissions', 'active', 'expectedGeneration'],
    result: ['userId', 'generation', 'previousPermissions', 'previousActive']
  },
  leave: { command: [], result: ['userId', 'generation', 'previousPermissions', 'branches', 'requests'] }
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isPlain = (value: unknown) =>
  value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

/** 只列键名的项：原始值与原始值的数组原样收；取到对象或含对象的数组说明白名单漏写了下一层，按内部错误处理，不整块收录。 */
function plainValue(value: unknown, path: string): unknown {
  if (isPlain(value)) return value;
  if (Array.isArray(value) && value.every(isPlain)) return [...value];
  throw new Error(`Audit field ${path} is not a plain value; list its nested fields in the whitelist`);
}
/** 带下一层的项：null 原样，数组逐项按下一层取，对象按下一层取；其余（原始值）说明白名单写错了。 */
function nestedValue(value: unknown, pick: AuditPick, path: string): unknown {
  if (value === null) return null;
  if (Array.isArray(value)) return value.map((item, index) => objectValue(item, pick, `${path}[${index}]`));
  return objectValue(value, pick, path);
}
function objectValue(value: unknown, pick: AuditPick, path: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Audit field ${path} is not an object`);
  return pickAudit(value, pick, path);
}

/**
 * 按白名单从一个对象里取字段：没列的键不收，取值为 undefined 的键不补；嵌套的对象与数组按下一层的白名单取。
 *
 * @param source - 命令或命令结果
 * @param pick - 这一层的白名单
 * @param path - 出错时写明位置用的路径
 * @returns 只含白名单字段的新对象
 * @throws Error 取值的形状与白名单对不上（只列键名的项取到对象，或带下一层的项取到原始值）
 */
export function pickAudit(
  source: Readonly<Record<string, unknown>>,
  pick: AuditPick,
  path: string
): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const item of pick) {
    const [key, nested] = typeof item === 'string' ? [item, null] : item;
    if (!Object.hasOwn(source, key) || source[key] === undefined) continue;
    const at = `${path}.${key}`;
    picked[key] = nested === null ? plainValue(source[key], at) : nestedValue(source[key], nested, at);
  }
  return picked;
}

/**
 * 脱敏邮箱（ADMIN-US-259）：保留本地部分的第一个字符，其余换成 `***`，域名保留，一律记成小写（`Jane@Example.com` 记为
 * `j***@example.com`）。本地部分不论长短都补 `***`，看不出原来有几个字符；完整邮箱不进审计，脱敏形式因此不能还原。
 *
 * @param email - 认证服务确认过的邮箱，或服务端校验过、存下的受邀邮箱
 * @returns 脱敏形式
 * @throws Error 不是邮箱（没有 `@`、本地部分或域名为空）：调用方只传校验过的邮箱，这里不另找写法
 */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1 || at === email.length - 1) throw new Error('maskEmail expects a validated email address');
  const first = String.fromCodePoint(email.codePointAt(0)!);
  return `${first}***@${email.slice(at + 1)}`.toLowerCase();
}

const text = (value: unknown) => (typeof value === 'string' ? value : null);

/** 事件涉及的变更请求：建与送审是请求里的标识，一键合并由服务端新建（在结果里），讨论上的事件经讨论找到。 */
function requestOf(state: Workspace, command: Audited, result: Readonly<Record<string, unknown>>): string | null {
  if (command.type === 'pr' || command.type === 'submit') return command.id;
  if (command.type === 'merge_branch') return text(result['prId']);
  if ('prId' in command) return command.prId;
  if ('threadId' in command) return own(state.threads, command.threadId)?.prId ?? null;
  return null;
}
/** 事件涉及的分支：新建分支是请求里的标识，其余带分支标识的命令取它（另存为新分支是原分支），再不然取变更请求所在的分支。 */
function branchOf(state: Workspace, command: Audited, prId: string | null): string | null {
  if (command.type === 'task') return command.id;
  if ('taskId' in command) return command.taskId;
  return own(state.prs, prId)?.taskId ?? null;
}
/**
 * 事件涉及的人：合并追溯点名的人，被撤销阻塞意见的审核者取自成员行。受邀人、邀请的角色与被调整的成员由平台成员表与邀请表上的触发器
 * 写进快照（ADMIN-US-290 阶段 M，{@link memberAuditFields}）。
 */
function peopleOf(state: Workspace, command: Audited): Partial<AuditSnapshot> {
  if (command.type === 'merge') return { people: mergePeople(state, command) };
  if (command.type !== 'dismiss') return {};
  const reviewer = own(state.members, command.reviewerId);
  return reviewer ? { reviewer: maskEmail(reviewer.email) } : {};
}
/**
 * 合并追溯点名的人（{@link AuditSnapshot} 的 `people`）：计入的批准人、这条变更请求上撤销阻塞意见的人与被撤销的审核者、所合并预览的生成者，
 * 各记成员行里的脱敏邮箱（成员行含已停用的，移出与退出不删行）。之后有人离开了工作台，合并追溯仍写得出是谁。
 */
function mergePeople(state: Workspace, command: CommandOf<'merge'>): Record<string, string> {
  const dismissals = state.reviews.filter(review => review.prId === command.prId && review.decision === 'dismiss');
  const ids = [
    ...mergeApprovers(state, command),
    ...dismissals.flatMap(review => [review.reviewerId, review.dismissedReviewerId]),
    loaded(state.candidates, command.candidateId, 'merge preview').actorId
  ];
  const people: Record<string, string> = {};
  for (const id of ids) {
    const member = own(state.members, id);
    if (member && !Object.hasOwn(people, member.id)) people[member.id] = maskEmail(member.email);
  }
  return people;
}
/**
 * 操作者的邮箱：取服务端存下的成员行，不取会话令牌里的邮箱（令牌里的只是声明，没有时为空串；成员行里的是平台接受邀请时核对过的已验证
 * 邮箱）。写审计的命令都要求操作者是可读成员，执行之后没有他的成员行说明状态已损坏，按内部错误处理。
 */
function actorEmail(state: Workspace, user: Identity): string {
  return loaded(state.members, user.id, 'actor').email;
}

/**
 * 写入时的快照（{@link AuditSnapshot}）：在命令执行之后的局部状态上算，只读已经加载的行，不取自命令入参与会话令牌。
 *
 * @param state - 命令执行之后的局部状态（引擎的副本）
 * @param user - 操作者（只用它的标识找服务端存下的成员行）
 * @param command - 写审计的命令
 * @param result - 命令结果
 * @returns 快照
 */
export function auditSnapshot(
  state: Workspace,
  user: Identity,
  command: Audited,
  result: Readonly<Record<string, unknown>>
): AuditSnapshot {
  const prId = requestOf(state, command, result);
  const task = own(state.tasks, branchOf(state, command, prId));
  const pr = own(state.prs, prId);
  return {
    // 部署身份登记数据模式（ADMIN-US-246）：不是成员、没有邮箱，快照里的执行者写部署身份与发布标识
    actor: user.deploy && command.type === 'schema' ? user.id : maskEmail(actorEmail(state, user)),
    ...(task ? { branch: task.name } : {}),
    ...(pr ? { request: pr.title } : {}),
    ...peopleOf(state, command)
  };
}

/** 命令是否写审计（订阅与标记通知已读不写，`input.ts` 的 `unauditedCommands`）。 */
export function isAudited(command: Command): command is Audited {
  return !unauditedCommands.includes(command.type);
}

/** 一种命令的白名单（按命令类型取，类型与命令对应）。 */
const fieldsOf = <T extends AuditedCommand>(type: T): AuditFieldSpec<T> => auditFields[type] as AuditFieldSpec<T>;

/**
 * 一条命令的审计详情：类型与幂等键、白名单里的命令字段、由命令算出的条数、由执行之后的状态算出的项（合并的 `approvedBy`）、白名单里的结果
 * 字段（`result`），以及写入时的快照（`snapshot`）。
 *
 * @param state - 命令执行之后的局部状态（引擎的副本）
 * @param user - 操作者
 * @param command - 写审计的命令
 * @param result - 命令结果
 * @returns 审计详情
 */
export function auditDetails(
  state: Workspace,
  user: Identity,
  command: Audited,
  result: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  const spec = fieldsOf(command.type) as AuditFieldSpec<AuditedCommand>;
  const fields = command as unknown as Readonly<Record<string, unknown>>;
  return {
    type: command.type,
    operationId: command.operationId,
    ...pickAudit(fields, spec.command, command.type),
    ...(spec.counts ? spec.counts(command as never) : {}),
    ...(spec.derived ? spec.derived(state, command as never) : {}),
    result: pickAudit(result, spec.result, `${command.type}.result`),
    snapshot: auditSnapshot(state, user, command, result)
  };
}

/**
 * 可信初始化的审计详情（`engine.ts` 的 `bootstrap()`，不经命令）：初始管理员、初始档与操作者的脱敏邮箱快照。
 *
 * @param admin - 初始管理员
 * @param protection - 初始主干保护的档
 * @returns 审计详情
 */
export function bootstrapDetails(admin: Identity, protection: ProtectionLevel): Record<string, unknown> {
  return { initialAdminId: admin.id, protection, snapshot: { actor: maskEmail(admin.email) } satisfies AuditSnapshot };
}
