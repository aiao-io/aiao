/**
 * @fileoverview 上移命令在平台客户端上的写法（ADMIN-US-290 阶段 E2，D-49、D-50；AC#14、AC#15）。
 *
 * 阶段 C 起十二种命令（见 {@link platformCommandTypes}）经平台引擎执行，阶段 E2 起客户端直接用平台的 `TeamCommitClient` 与
 * `TeamPullClient` 发它们，请求落在命令入口同一个地址的 `teams/:teamId/apps/:appId/...` 上：
 * - 请求：Admin 命令换成平台的一次调用（{@link runPlatformCommand}），Admin 的幂等键就是平台的操作 ID，回执因此按它查
 *   （{@link platformReceipt}）；
 * - 结果：平台的响应体带 `extension`，它就是 Admin 命令原来的结果，原样交回；
 * - 拒绝：Admin 的拒绝由命令入口的扩展以 `details.problem === 'ext:<Admin 错误码>'` 带回，换回 Admin 错误（{@link decodePlatformError}）；
 *   平台自己的拒绝（没有 `ext:`）错误码与详情原样带过来，两边同名的码本来就是同一个意思。
 *
 * 本文件在浏览器与服务端都能用（只依赖 `model.ts` 与平台的客户端类型），不读 `src/server`。传输（重试、超时、上下文切换）不在这里：
 * 它经平台客户端的 `fetch` 选项注入（`client/api.ts`）。
 */
import {
  TeamCommitError,
  type TeamCommitClient,
  type TeamCommitErrorCode,
  type TeamCommitPartition,
  type TeamJsonObject,
  type TeamPullClient,
  type TeamResolution
} from '@aiao/rx-plugin-team';
import { CommitExchangeJsonError, parseCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { CollaborationError, demand, type Command, type PullRequest, type Resolution } from './model.js';

/** 经平台客户端发出的命令类型（构建计划 §4.2 的十三种去掉 `schema`：数据模式只由部署登记，成员会话从不发它）。 */
export const platformCommandTypes = [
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
  'policy'
] as const;
/** 经平台客户端发出的命令类型。 */
export type PlatformCommandType = (typeof platformCommandTypes)[number];
/** 经平台客户端发出的命令。 */
export type PlatformCommand = Extract<Command, { type: PlatformCommandType }>;

/**
 * 命令的去向：`commits` 是提交交换（上传），`pulls` 是数据 PR 命令，`admin` 是 Admin 自己的命令入口（`POST workspaces/:团队/:应用/commands`）。
 * 待确认请求按命令类型取回执的渠道（{@link platformReceipt}），记录里不另存。
 */
export type CommandChannel = 'commits' | 'pulls' | 'admin';

const platformTypes: readonly string[] = platformCommandTypes;

/**
 * 命令经哪条渠道发出、按哪条渠道查回执。
 *
 * @param type - 命令类型
 * @returns `upload` 是 `commits`，其余上移命令是 `pulls`，Admin 自己的命令是 `admin`
 */
export function channelOf(type: string): CommandChannel {
  if (type === 'upload') return 'commits';
  return isPlatformType(type) ? 'pulls' : 'admin';
}

/**
 * 命令类型是否经平台客户端发出（待确认记录只存类型，据此取回执的渠道）。
 *
 * @param type - 命令类型
 * @returns 是上移命令类型时为 true
 */
export function isPlatformType(type: string): type is PlatformCommandType {
  return platformTypes.includes(type);
}

/**
 * 命令是否经平台客户端发出。
 *
 * @param command - 命令
 * @returns 是上移命令时为 true
 */
export function isPlatformCommand(command: Pick<Command, 'type'>): command is PlatformCommand {
  return isPlatformType(command.type);
}

/** 命令入口上的一个分区：团队与应用。 */
export type PlatformPartition = TeamCommitPartition;

/** 命令用到的平台客户端（只取要用的方法，测试可以注入替身）。 */
export interface PlatformClients {
  readonly commits: Pick<TeamCommitClient, 'upload' | 'receipt'>;
  readonly pulls: Pick<
    TeamPullClient,
    | 'create'
    | 'submit'
    | 'ready'
    | 'mergeBranch'
    | 'close'
    | 'setDraft'
    | 'generateCandidate'
    | 'review'
    | 'merge'
    | 'approveAndMerge'
    | 'autoMerge'
    | 'setPolicy'
    | 'receipt'
  >;
}

/** 记录所在的命名空间与实体。 */
export interface RecordLocation {
  readonly namespace: string;
  readonly entity: string;
}

/**
 * 命令要按客户端此刻的状态才写得出的几项：
 * - `locate`：冲突选择里的记录在哪个命名空间与实体（平台的冲突位置要它，Admin 的键只有记录标识）；找不到按冲突位置已变化处理；
 * - `pull`：已有的变更请求此刻的平台修订号，送审时据此认出升级前就有的草稿（原地送审）；没有这条变更请求为 `undefined`；
 * - `keepApprovals`：现行主干保护是否保留批准（改保护的命令不带时沿用）；还没有设置为 `undefined`。
 */
export interface PlatformFacts {
  readonly locate: (recordId: string) => RecordLocation | undefined;
  readonly pull: (prId: string) => { readonly revision: number; readonly status: PullRequest['status'] } | undefined;
  readonly keepApprovals: boolean | undefined;
}

/** 平台的来源引用：任务的分支引用。 */
const refOf = (taskId: string) => `tasks/${taskId}`;
/** 整条记录的冲突位置在 Admin 键里的写法。 */
const wholeRecord = '$record';
/** 平台的字段名：字母开头的字母、数字与下划线（Admin 的键允许数字或下划线开头，那样的字段不会是冲突）。 */
const identifierPattern = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
/** 冲突位置已变化：与 Admin 对「选择指向的位置不是冲突」的回答相同。 */
const movedText = '冲突位置已变化，请刷新预览';
/** 响应读不出结果。 */
const uncertainText = '请求结果不确定，请确认或重试原请求';
/** 分叉（平台的 `diverged` 在 Admin 里的说法）。 */
const divergedText = '此分支已分叉，请另存为新分支';

/** 整条记录的手动取值：Admin 是 `{ entity, fields }` 或 `null`，平台是字段对象或 `null`；实体对不上即不合规。 */
function recordValueOf(value: Resolution['value'], entity: string): unknown {
  if (value === null) return null;
  const row = value as { entity?: unknown; fields?: unknown } | undefined;
  demand(
    typeof row === 'object' && row.entity === entity && typeof row.fields === 'object' && row.fields !== null,
    'invalid',
    '记录格式错误'
  );
  return { ...(row.fields as Record<string, unknown>) };
}

/**
 * Admin 的一个冲突选择翻成平台的：按记录标识补上命名空间与实体，整条记录的手动取值换成字段对象。
 *
 * @param resolution - Admin 的冲突选择（`key` 是 `记录/字段`，整条记录是 `记录/$record`）
 * @param locate - 按记录标识找命名空间与实体
 * @returns 平台的冲突选择
 * @throws CollaborationError `stale`（字段不是标识符，或记录不在改动里：都不可能是冲突）、`invalid`（整条记录的取值实体对不上）
 */
export function platformResolutionOf(resolution: Resolution, locate: PlatformFacts['locate']): TeamResolution {
  const slash = resolution.key.indexOf('/');
  const recordId = resolution.key.slice(0, slash);
  const part = resolution.key.slice(slash + 1);
  const field = part === wholeRecord ? null : part;
  demand(field === null || identifierPattern.test(field), 'stale', movedText);
  const located = locate(recordId);
  demand(located, 'stale', movedText);
  const position = { ...located, entityId: recordId, field, choice: resolution.choice };
  if (!Object.hasOwn(resolution, 'value')) return position;
  return { ...position, value: field === null ? recordValueOf(resolution.value, located.entity) : resolution.value };
}

/** 平台响应里的 Admin 结果：`extension` 就是 Admin 命令原来返回的对象；没有说明两端协议不一致，结果读不出，按结果不确定处理。 */
function extensionOf(reply: { readonly extension?: TeamJsonObject } | null): Record<string, unknown> {
  if (reply === null || reply.extension === undefined) throw new CollaborationError('uncertain', uncertainText);
  return reply.extension as Record<string, unknown>;
}

/**
 * 首次推送的登记在 `meta` 里的规范写法：`originBase` 一律写出来（没声明为 `null`）。Admin 的请求指纹把 `originBase: null` 与不带它当成同一个，
 * 平台的指纹逐字比 `meta`，所以升级前写下、没有 `originBase` 的待确认上传重发时必须与新写法发出的一致，否则被当成别的请求（`idempotency`）。
 */
function registerMeta(register: NonNullable<Extract<Command, { type: 'upload' }>['register']>): TeamJsonObject {
  return { register: { name: register.name, base: register.base, originBase: register.originBase ?? null } };
}

/** 上传：首次推送（带登记）时分支引用还不存在，预期头是 `null`，登记经 `meta` 交给扩展；之后的推送带预期头、不带 `meta`。 */
async function upload(
  clients: PlatformClients,
  partition: PlatformPartition,
  command: Extract<Command, { type: 'upload' }>
): Promise<Record<string, unknown>> {
  const commits = command.commits.map(commit => {
    try {
      return parseCommitExchangeRecord(commit);
    } catch (error) {
      if (!(error instanceof CommitExchangeJsonError)) throw error;
      throw new CollaborationError('invalid', '请求字段不合法', {
        problem: error.problem,
        path: error.path,
        commitId: error.commitId
      });
    }
  });
  const registering = command.register !== null;
  const result = await clients.commits.upload(partition, {
    operationId: command.operationId,
    ref: refOf(command.taskId),
    expectedHead: registering ? null : command.expectedHead,
    commits,
    ...(command.register === null ? {} : { meta: registerMeta(command.register) })
  });
  if (!result.ok) throw new CollaborationError('diverged', divergedText, { remoteHead: result.head });
  return extensionOf(result.receipt);
}

/** 送审：新的变更请求是平台的一步送审；分支上已有这个标识的变更请求（升级前的草稿）原地送审，用平台的组合送审。 */
async function submit(
  clients: PlatformClients,
  partition: PlatformPartition,
  command: Extract<Command, { type: 'submit' }>,
  facts: PlatformFacts
): Promise<Record<string, unknown>> {
  // 只有还是草稿的才原地送审（`ready`）：新建的送审重试时 PR 已经在（待审核），仍按原请求发一步送审，平台按回执重放
  const existing = facts.pull(command.id);
  if (existing?.status !== 'draft')
    return extensionOf(
      await clients.pulls.submit(partition, {
        operationId: command.operationId,
        pullId: command.id,
        sourceRef: refOf(command.taskId),
        title: command.title,
        description: command.description,
        expectedSourceHead: command.expectedSource
      })
    );
  return extensionOf(
    await clients.pulls.ready(partition, command.id, {
      operationId: command.operationId,
      expectedRevision: existing.revision,
      title: command.title,
      description: command.description,
      expectedSourceHead: command.expectedSource
    })
  );
}

/** 改状态：关闭、转为草稿与转为待审核（关闭的先重开、草稿取消草稿、生成预览，平台的组合送审一步做完）。 */
async function prState(
  clients: PlatformClients,
  partition: PlatformPartition,
  command: Extract<Command, { type: 'pr_state' }>
): Promise<Record<string, unknown>> {
  const { operationId, prId, expectedRevision } = command;
  switch (command.status) {
    case 'closed':
      return extensionOf(await clients.pulls.close(partition, prId, { operationId, expectedRevision }));
    case 'draft':
      return extensionOf(await clients.pulls.setDraft(partition, prId, { operationId, draft: true, expectedRevision }));
    case 'review':
      return extensionOf(await clients.pulls.ready(partition, prId, { operationId, expectedRevision }));
  }
}

/** 改主干保护：阶段带标识与前置，压缩合并；保留批准只在有阶段时才有，命令没带时沿用现行的。 */
function policyOf(command: Extract<Command, { type: 'policy' }>, facts: PlatformFacts) {
  return {
    stages: command.stages.map(({ id, name, minimum, reviewers, after }) => ({ id, name, minimum, reviewers, after })),
    // 不要审核却要保留批准：照发，由服务端按 Admin 的规则拒绝；其余按「不带时沿用现行的」算出完整的规则
    keepApprovals:
      command.keepApprovals === true && command.stages.length === 0 ?
        true
      : command.stages.length > 0 && (command.keepApprovals ?? facts.keepApprovals ?? false),
    mergeMethod: 'squash' as const
  };
}

/**
 * 把一条上移命令经平台客户端发出，返回 Admin 的结果（响应里的 `extension`）。
 *
 * @param clients - 平台客户端
 * @param partition - 命令所在的团队与应用
 * @param command - Admin 命令（`operationId` 就是平台的操作 ID）
 * @param facts - 要按客户端此刻的状态才写得出的几项
 * @returns Admin 命令的结果
 * @throws CollaborationError 平台的拒绝已换成 Admin 错误（{@link decodePlatformError}）；响应读不出结果时 `uncertain`
 */
export async function runPlatformCommand(
  clients: PlatformClients,
  partition: PlatformPartition,
  command: PlatformCommand,
  facts: PlatformFacts
): Promise<Record<string, unknown>> {
  try {
    return await dispatch(clients, partition, command, facts);
  } catch (error) {
    throw decodePlatformError(error);
  }
}

/** 一条命令对应平台的哪一次调用。 */
async function dispatch(
  clients: PlatformClients,
  partition: PlatformPartition,
  command: PlatformCommand,
  facts: PlatformFacts
): Promise<Record<string, unknown>> {
  const { pulls } = clients;
  const operationId = command.operationId;
  switch (command.type) {
    case 'upload':
      return upload(clients, partition, command);
    case 'pr':
      return extensionOf(
        await pulls.create(partition, {
          operationId,
          pullId: command.id,
          sourceRef: refOf(command.taskId),
          title: command.title,
          description: command.description,
          draft: true
        })
      );
    case 'submit':
      return submit(clients, partition, command, facts);
    case 'merge_branch':
      return extensionOf(
        await pulls.mergeBranch(partition, {
          operationId,
          sourceRef: refOf(command.taskId),
          title: command.title,
          description: command.description,
          expectedSourceHead: command.expectedSource
        })
      );
    case 'pr_state':
      return prState(clients, partition, command);
    case 'candidate':
      return extensionOf(
        await pulls.generateCandidate(partition, command.prId, {
          operationId,
          expectedRevision: command.expectedRevision,
          resolutions: command.resolutions.map(resolution => platformResolutionOf(resolution, facts.locate))
        })
      );
    case 'review':
      return extensionOf(
        await pulls.review(partition, command.prId, {
          operationId,
          verdict: command.decision,
          expectedRevision: command.expectedRevision,
          reason: command.reason,
          // 审核的就是用户看到的那个版本（平台后续 P9，D-51 第 1 项）：带上看到的分支头，来源前进了即「版本已变化」
          expectedSourceHead: command.expectedSource,
          ...(command.candidateId === null ? {} : { candidateId: command.candidateId })
        })
      );
    case 'dismiss':
      return extensionOf(
        await pulls.review(partition, command.prId, {
          operationId,
          verdict: 'dismiss',
          reviewerId: command.reviewerId,
          reason: command.reason,
          expectedRevision: command.expectedRevision
        })
      );
    case 'merge':
      return extensionOf(
        await pulls.merge(partition, command.prId, {
          operationId,
          candidateId: command.candidateId,
          expectedSourceHead: command.expectedSource,
          expectedTargetHead: command.expectedTarget
        })
      );
    case 'approve_merge':
      return extensionOf(
        await pulls.approveAndMerge(partition, command.prId, {
          operationId,
          candidateId: command.candidateId,
          expectedRevision: command.expectedRevision,
          expectedSourceHead: command.expectedSource,
          expectedTargetHead: command.expectedTarget,
          reason: command.reason
        })
      );
    case 'auto_merge':
      return extensionOf(
        await pulls.autoMerge(partition, command.prId, {
          operationId,
          enabled: command.enabled,
          expectedRevision: command.expectedRevision
        })
      );
    case 'policy':
      return extensionOf(
        await pulls.setPolicy(partition, {
          operationId,
          expectedRevision: command.expectedVersion,
          policy: policyOf(command, facts)
        })
      );
  }
}

/**
 * 按幂等键查一条上移命令的回执（只读，不执行、不重发）：上传查提交交换的回执，其余查数据 PR 命令的回执；回执里的 `extension` 就是
 * Admin 命令的结果。
 *
 * @param clients - 平台客户端
 * @param partition - 命令所在的团队与应用
 * @param type - 命令类型（决定查哪一条渠道）
 * @param operationId - 幂等键
 * @returns 已被接受时带结果；服务端没有这个幂等键的回执为 `unknown`
 * @throws CollaborationError 查询失败（平台的拒绝已换成 Admin 错误）；回执里没有 `extension` 时 `uncertain`
 */
export async function platformReceipt(
  clients: PlatformClients,
  partition: PlatformPartition,
  type: PlatformCommandType,
  operationId: string
): Promise<{ status: 'accepted' | 'unknown'; value?: Record<string, unknown> }> {
  try {
    const receipt =
      type === 'upload' ?
        await clients.commits.receipt(partition, operationId)
      : await clients.pulls.receipt(partition, operationId);
    return receipt === null ? { status: 'unknown' } : { status: 'accepted', value: extensionOf(receipt) };
  } catch (error) {
    throw decodePlatformError(error);
  }
}

/** 平台自己的一类拒绝（没有 `ext:`）在 Admin 里的说法：平台先于 Admin 的规则判定的几处，Admin 自己的命令入口给的是这个错误码与说明，详情为空。 */
export interface PlatformRefusalRule {
  /** 平台的错误码 */
  readonly platform: TeamCommitErrorCode;
  /** 平台错误的详情是不是这一类 */
  readonly when: (details: Readonly<Record<string, unknown>>) => boolean;
  /** Admin 的错误码 */
  readonly code: string;
  /** Admin 的说明（词条） */
  readonly message: string;
}

/**
 * 平台自己的拒绝换成 Admin 错误的封闭表：只有 Admin 的钩子之前、平台自己解析与鉴权先拒的几类（Admin 命令入口上能走到的）：
 * - 改主干保护的阶段配置不合法（`invalid`，`details.field` 以 `policy.` 开头）：Admin 的说法是「审批阶段或人数无效」；
 * - 成员会话登记数据模式（`forbidden`，`schema_deploy_only`）：Admin 的说法是「数据模式只由部署登记」。
 * 不在表里的平台拒绝错误码、说明与详情原样带过来，不猜成某个 Admin 错误。
 */
export const platformRefusals: readonly PlatformRefusalRule[] = [
  {
    // 不要审核却要保留批准（平台的解析先拒绝）：Admin 的说法
    platform: 'invalid',
    when: details => details['problem'] === 'keep_approvals_without_stages',
    code: 'invalid',
    message: '需要审核时才能开启保留批准'
  },
  {
    // 前置引用了排在后面（或不存在）的阶段：Admin 的写法单说这一条
    platform: 'invalid',
    when: details =>
      typeof details['field'] === 'string' && /^policy\.stages\[\d+\]\.after\[\d+\]$/.test(details['field']),
    code: 'invalid',
    message: '审批前置阶段必须位于当前阶段之前'
  },
  {
    // 阶段的个数（至多 20 个）在 Admin 的命令解析里按请求的形状拒绝
    platform: 'invalid',
    when: details => details['field'] === 'policy.stages' && details['problem'] === 'invalid_request',
    code: 'invalid',
    message: '请求字段不合法'
  },
  {
    platform: 'invalid',
    when: details => typeof details['field'] === 'string' && details['field'].startsWith('policy.'),
    code: 'invalid',
    message: '审批阶段或人数无效'
  },
  {
    platform: 'forbidden',
    when: details => details['problem'] === 'schema_deploy_only',
    code: 'forbidden',
    message: '数据模式只由部署登记'
  }
];

/**
 * 平台的错误换成 Admin 错误：`details.problem` 是 `ext:<Admin 错误码>` 的是 Admin 的规则在平台的锁之下拒绝的，错误码、说明与详情（去掉
 * `problem`）就是 Admin 的原样（与服务端 `adminRefusal()` 互为逆运算）；{@link platformRefusals} 里的几类平台自己的拒绝换成 Admin 的说法；
 * 其余平台自己的拒绝错误码、说明与详情原样带过来。不是平台的错误（含已经是 Admin 错误的）原样返回。
 *
 * @param error - 捕获到的错误
 * @returns Admin 错误；不是平台的错误时是它自己
 */
export function decodePlatformError(error: unknown): unknown {
  if (!(error instanceof TeamCommitError)) return error;
  const problem = error.details['problem'];
  if (typeof problem === 'string' && problem.startsWith('ext:')) {
    const details = Object.fromEntries(Object.entries(error.details).filter(([key]) => key !== 'problem'));
    return new CollaborationError(problem.slice('ext:'.length), error.message, details);
  }
  const rule = platformRefusals.find(item => item.platform === error.code && item.when(error.details));
  if (rule) return new CollaborationError(rule.code, rule.message);
  return new CollaborationError(error.code, error.message, { ...error.details });
}
