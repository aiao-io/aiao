/**
 * 待确认请求（ADMIN-US-232）：已经发出、没有收到回执的云端命令。按幂等键每条单独记在本机记录里（用户 × 工作台，`localStorage`，
 * 存取在 `task-ledger.ts`），跨标签页共享、关页不丢。
 *
 * @remarks
 * - D-29（契约 C13「待确认请求不停用命令」）：待确认请求不停用任何命令，需要处理里的条目只作提示。拉取与同一条分支的下一条云端命令
 *   发出之前先按原幂等键核对这条分支上带分支的写命令（{@link reconcilesBefore}），以云端状态为准；不带分支的记录（评论、审核结论、
 *   主干保护）不参与核对，先后由服务端已有的预期修订号裁决。
 * - 带版本的命令（推送、另存）不存版本内容，只存幂等键与版本范围，重试时从本机库重新导出，避免 4 MiB 的请求体写进 `localStorage`。
 * - 成员与邀请动作不进这里（ADMIN-US-290 阶段 M）：它们由浏览器直接调用平台的 RPC，不经命令入口、没有幂等键，结果不确定时由发起它的
 *   页面按读回核对（`team-members.ts`）。请求体带明文令牌的命令因此不再有。阶段 M 之前写下的成员调整与撤回邀请记录
 *   （{@link retiredCommands}）读取时不再列出，控制器清掉它们并提示一次（{@link retiredPendingNotice}）。
 * - 走平台的命令另存发给平台的那一份请求（ADMIN-US-290 阶段 E2，`command-route.ts`），重试时逐字节相同；推送的请求体里有版本内容，不存，
 *   重试时按本机的版本再翻译一遍。阶段 C 的客户端写下的没有这一份（{@link untranslatedRecord}）。
 * - 需要处理条目（`uncertain`）由记录现算（{@link uncertainItem}），不另存一份。
 */
import { isTeamCommandType } from '../team-commands/families.js';
import type { TeamCommandRequest } from '../team-commands/request.js';
import { attentionActions, type AttentionDetail, type AttentionItem } from './attention.js';
import { retryWindowPassed } from './task-ledger.js';

/** 一条待确认请求。 */
export interface PendingRequest {
  /** 幂等键（重试与重新发送沿用它） */
  readonly operationId: string;
  /** 命令类型 */
  readonly type: string;
  /** 所在分支（任务标识）；不带分支的命令为 null */
  readonly branchId: string | null;
  /** 所在分支的名称（显示用）；不带分支时为 null */
  readonly branchName: string | null;
  /** 首次发出的时间（毫秒）：自动重试期限从它算起 */
  readonly createdAt: number;
  /**
   * 不带版本的命令的请求体（不含幂等键），重试与重新发送原样发出；带版本的命令为 null，重试时从本机库重新导出
   */
  readonly command: Readonly<Record<string, unknown>> | null;
  /** 带版本的命令的版本范围：预期头与这次的最后一个版本；不带版本时为 null */
  readonly range: { readonly expectedHead: string; readonly head: string } | null;
  /** 最近一次失败的错误码（技术详情） */
  readonly code: string;
  /** 最近一次「确认结果」查到服务端没有收到这次请求 */
  readonly missing: boolean;
  /**
   * 发给平台的请求（ADMIN-US-290 阶段 E2）：走平台的命令重试与重新发送原样再发，不重新翻译——重新翻译会读到新的平台修订号，就不是同一个
   * 请求了。Admin 自己的命令与推送没有这一项
   */
  readonly team?: TeamCommandRequest;
}

/** 结果不确定条目的标识前缀：`uncertain:<幂等键>`。 */
const uncertainPrefix = 'uncertain:';

/**
 * 带分支的写命令（推送、另存为新分支、合并该分支的变更请求、送审、一键合并到主干与接替登记 `succeed`）：结果不确定时，拉取与同一条分支的
 * 下一条云端命令发出之前先按原幂等键核对它（D-29，契约 C13）。本机动作（更新分支、放弃本机修改并跟上、搬到更新后的分支）不发命令，不在此列。
 */
export const branchCommands: readonly string[] = [
  'upload',
  'fork',
  'merge',
  // 批准并合并（ADMIN-US-263 AC#5）：同合并
  'approve_merge',
  'submit',
  'merge_branch',
  'succeed',
  // 分支的改名、归档、恢复与删除（ADMIN-US-253）：同一分支的下一条云端命令发出之前同样先按原幂等键核对
  'rename_task',
  'archive_task',
  'restore_task',
  'delete_task',
  // 分支移交（ADMIN-US-254 AC#15）：结果不确定时同样先按原幂等键核对，重试复用同一幂等键，只留一条待接收的移交
  'transfer_task',
  'answer_transfer',
  'cancel_transfer'
];

/** 带版本的命令：记录里不存版本内容。接替登记（ADMIN-US-256）的版本链同样从本机库重新导出。 */
export const versionedCommands: readonly string[] = ['upload', 'fork', 'succeed'];

/**
 * 不再有的命令类型（ADMIN-US-290 阶段 M）：成员的调整（`member`）与撤回邀请（`revoke_invite`）原先经命令入口，结果不确定时写待确认记录；
 * 改走平台的 RPC 之后命令入口不再接受它们，按原幂等键既确认不了、也重发不了（库按 D-31 从空重建，原来的回执也不在了）。浏览器的
 * `localStorage` 不随之清空，这类记录读取时不列出（`TaskLedger.pendingRequests`），进入工作台之后由控制器清掉并提示一次。
 */
export const retiredCommands: readonly string[] = ['member', 'revoke_invite'];

/** 清掉不再有的命令留下的记录时的提示（中文原文）：写明为什么清、去哪里核对。 */
export const retiredPendingNotice =
  '此设备上有升级之前没确认结果的成员或邀请操作：成员与邀请改由平台处理之后已无法确认，记录已清除，请到「成员与权限」与「邀请记录」页核对现状';

/**
 * 是不是阶段 C 的客户端写下的、走平台的命令的记录（ADMIN-US-290 阶段 E2）：没有存下发给平台的请求，回执也不在平台那一边，按原请求既确认
 * 不了、也重发不了。推送不算，它的请求本来就不存。
 *
 * @param request - 待确认记录
 * @returns 是时为 true，清掉并提示一次（{@link untranslatedPendingNotice}）
 */
export const untranslatedRecord = ({ type, team }: Pick<PendingRequest, 'type' | 'team'>): boolean =>
  isTeamCommandType(type) && type !== 'upload' && team === undefined;

/** 清掉阶段 C 的客户端留下的记录时的提示（中文原文）：写明为什么清、去哪里核对。 */
export const untranslatedPendingNotice =
  '此设备上有升级之前没确认结果的变更请求或主干保护操作：升级之后已无法按原请求确认，记录已清除，请到「变更请求」与「主干保护」页核对现状';

/**
 * 拉取或某条分支上的下一条云端命令发出之前，要不要先按原幂等键核对这条待确认记录（D-29，契约 C13）：同一条分支上带分支的写命令，且
 * 没超过自动重试期限（超过回执保留期、按原幂等键已查不到结果的条目不参与，出路照旧是重新发送与放弃）。
 *
 * @param request - 待确认记录
 * @param branchId - 拉取所在、或新命令所在的分支；不带分支时为 null，什么都不核对
 * @param now - 当前时间（毫秒）
 * @returns 要先核对时为 true
 */
export function reconcilesBefore(request: PendingRequest, branchId: string | null, now = Date.now()): boolean {
  return (
    branchId !== null &&
    request.branchId === branchId &&
    branchCommands.includes(request.type) &&
    !retryWindowPassed(request.createdAt, now)
  );
}

/** 命令类型在条目里的说法（中文原文）。 */
const commandNames: Readonly<Record<string, string>> = {
  upload: '推送',
  fork: '另存为新分支',
  merge: '合并',
  approve_merge: '批准并合并',
  auto_merge: '自动合并的开关',
  thread: '评论',
  reply: '评论',
  edit_comment: '评论的修改',
  resolve_thread: '讨论的处理',
  review: '审核结论',
  dismiss: '审核结论的撤销',
  policy: '主干保护的修改',
  schema: '数据模式的修改',
  pr: '创建变更请求',
  submit: '送审',
  merge_branch: '合并到主干',
  pr_state: '变更请求的状态修改',
  candidate: '合并预览的生成',
  task: '登记分支',
  succeed: '更新分支',
  rename_task: '分支改名',
  archive_task: '归档分支',
  restore_task: '恢复分支',
  delete_task: '删除分支',
  transfer_task: '移交分支',
  answer_transfer: '答复移交',
  cancel_transfer: '撤回移交'
};

/**
 * 命令类型在条目与提示里的说法（已翻译之前的中文原文）。
 *
 * @param type - 命令类型
 * @returns 说法；表里没有的类型统称「云端操作」
 */
export function commandName(type: string): string {
  return commandNames[type] ?? '云端操作';
}

/**
 * 一条待确认记录对应的需要处理条目（`uncertain`）：自动重试期限内是「确认结果」「重试」；确认过、服务端没有收到时写明这一点；
 * 超过期限后是「重新发送」「放弃」，不自动重发。不带版本的命令重新发送可能生效两次，条目写明。
 *
 * @param request - 待确认记录
 * @param now - 当前时间（毫秒）
 * @returns 条目
 */
export function uncertainItem(request: PendingRequest, now = Date.now()): AttentionItem {
  const expired = retryWindowPassed(request.createdAt, now);
  const versioned = versionedCommands.includes(request.type);
  const details: AttentionDetail[] = [
    { label: '错误码', value: request.code },
    { label: '幂等键', value: request.operationId },
    ...(request.range ? [{ label: '版本标识', value: request.range.head }] : [])
  ];
  return {
    id: `${uncertainPrefix}${request.operationId}`,
    kind: 'uncertain',
    branchId: request.branchId,
    branchName: request.branchName,
    createdAt: request.createdAt,
    reason: reasonOf(expired, request.missing, versioned),
    terms: { v0: commandName(request.type) },
    actions:
      expired ?
        [attentionActions.resend, attentionActions.abandon]
      : [attentionActions.confirm, attentionActions.retry],
    details,
    // D-29：只作提示，不停用任何命令
    blocks: false,
    relatesTo: null
  };
}

/** 条目的原因（中文原文，`{v0}` 是命令的说法）。 */
function reasonOf(expired: boolean, missing: boolean, versioned: boolean): string {
  if (expired && versioned)
    return '{v0}已超过可自动确认的期限，结果无法确认：核对云端后重新发送，或放弃（版本仍留在此设备）';
  if (expired) return '{v0}已超过可自动确认的期限，结果无法确认：重新发送可能重复生效，先核对云端现状';
  if (missing) return '服务端没有收到这次{v0}：可以按原请求重试';
  return '{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试';
}

/**
 * 一条命令结果不确定时记下的待确认记录：带版本的命令不存版本内容（`commits`），只存其余字段与版本范围；其余命令存请求体
 * （不含幂等键），重试与重新发送原样发出。接替登记（ADMIN-US-256）的版本链接在新起点上：版本范围从新起点（`base`）到重放存成的版本，
 * 重放为空（版本链为空）时没有版本范围；请求体只剩幂等键之外的新分支标识、被接替分支、预期头与新起点。
 *
 * @param request - 发出的命令（含幂等键）
 * @param branch - 所在分支与它的名称；不带分支时两项都为 null
 * @param createdAt - 首次发出的时间
 * @param code - 这一次失败的错误码
 * @param team - 走平台的命令：发给平台的请求（`CommandRoute.prepare()` 交回的），原样存下；推送的不存
 * @returns 记录
 */
export function pendingRecord(
  request: { readonly type: string; readonly operationId: string },
  branch: { readonly id: string | null; readonly name: string | null },
  createdAt: number,
  code: string,
  team: TeamCommandRequest | null = null
): PendingRequest {
  const { operationId, commits, ...rest } = request as Record<string, unknown> & { operationId: string };
  const last = Array.isArray(commits) ? (commits.at(-1) as { commitId?: unknown } | undefined)?.commitId : undefined;
  const expectedHead = request.type === 'succeed' ? rest['base'] : rest['expectedHead'];
  const versioned = versionedCommands.includes(request.type);
  return {
    operationId,
    type: request.type,
    branchId: branch.id,
    branchName: branch.name,
    createdAt,
    command: rest,
    range:
      versioned && typeof expectedHead === 'string' && typeof last === 'string' ? { expectedHead, head: last } : null,
    code,
    missing: false,
    ...(team === null || versioned ? {} : { team })
  };
}

/**
 * 结果不确定条目对应的幂等键。
 *
 * @param item - `uncertain` 条目
 * @returns 幂等键
 */
export function operationIdOf(item: Pick<AttentionItem, 'id'>): string {
  return item.id.slice(uncertainPrefix.length);
}
