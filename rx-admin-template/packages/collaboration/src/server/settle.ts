/**
 * @fileoverview 改变状态的命令执行之后的收尾里与执行者无关的部分（ADMIN-US-290 阶段 E2，构建计划 X4）：通知与审计，都只改局部状态，不碰
 * 存储。引擎（`engine.ts` 的 `settle()`，另记回执、修订号加一）与平台扩展的 `afterCommand`（回执由平台留，版本行由写回加一）用同一份。
 */
import type { Command, Environment, Identity, QuotaSettings, Workspace } from '../model.js';
import { auditDetails, isAudited, type AuditedCommand } from './audit-details.js';
import { notify, notifyOutcome } from './discussion.js';
import { notifyNearLimit } from './quota.js';
import { approveMergeSteps } from './team-rules.js';

/** 收尾的输入（{@link settleNotices}、{@link settleAudit} 与 `engine.ts` 的 `settle()`）。 */
export interface Settlement {
  /** 命令执行之后的局部状态（引擎的副本，或阶段 C 的命令入口在平台执行之后重读的状态） */
  readonly next: Workspace;
  /** 命令执行之前 `next.notifications` 的条数：之后的是这条命令按类别写的通知 */
  readonly written: number;
  /** 命令执行之前的工作台用量：越过 80% 按它与执行之后的用量判定 */
  readonly usage: Workspace['usage'];
  readonly user: Identity;
  readonly command: Command;
  readonly result: Record<string, unknown>;
  readonly env: Environment;
  /** 部署级的配额设置 */
  readonly quota: QuotaSettings;
}
/**
 * 收尾的通知：在 `next` 上依次写审核结论与合并的类别通知（审核者加进订阅者），订阅者的通用通知（已按类别收到通知的人不再收），用量越过
 * 80% 的「用量接近上限」。
 *
 * @param input - 见 {@link Settlement}
 */
export function settleNotices(input: Settlement): void {
  const { next, written, user, command, result, env } = input;
  const noticed = noticePr(command);
  // 审核结论与合并的结果：审核者加进订阅者，退回修改与合并给作者与来源分支所有者写具体类别（ADMIN-US-263 AC#8），先于下面的去重
  notifyOutcome(next, user.id, command, result, env);
  // 同一事件对同一人只写一条（ADMIN-US-262）：命令里已按类别收到通知的成员不再收订阅者的通用通知
  const specific = new Set(next.notifications.slice(written).map(notice => notice.userId));
  if (noticed !== null) notify(next, user.id, noticed, null, env, specific);
  // 用量越过 80% 时给持有 manage 的成员写「用量接近上限」（ADMIN-US-248 AC#4），含操作者本人；说的是工作台的状态，不参与上面的去重。
  // Admin 专属命令的 PostgreSQL 写回不用这里按事务内读到的值算出的通知，按版本行累加语句带回的前后值重新判定（`pg-workspace.ts`），
  // 并发越线时只发一次
  notifyNearLimit(next, input.usage, input.quota, env);
}
/**
 * 收尾的审计：按白名单在 `next` 上写审计事件，操作者都是发出命令的人；订阅与标记通知已读不写。
 *
 * @param input - 见 {@link Settlement}
 */
export function settleAudit(input: Settlement): void {
  const { next, user, command, result, env } = input;
  // 订阅与标记通知已读不写审计（ADMIN-US-259）：回执、修订号与通知照常。详情按命令的白名单收录，快照从执行之后的局部状态算出
  if (isAudited(command))
    for (const [step, outcome] of auditedSteps(next, command, result))
      next.audit.push({
        id: env.id(),
        actorId: user.id,
        action: step.type,
        operationId: command.operationId,
        at: env.now,
        details: auditDetails(next, user, step, outcome)
      });
}
/**
 * 给订阅者写通用通知的命令所属的变更请求：审核结论、合并、改状态与送审（送审即改为待审核，与 `pr_state` 同样通知；新建时只有作者
 * 订阅，作者本人不收）。其余命令不写，为 null。送审、重新打开与再次推送另按类别写被请求审核、被请求合并与有新版本
 * （ADMIN-US-262 步骤三，`discussion.ts`），收到了类别通知的人不再收这一条。
 */
function noticePr(command: Command): string | null {
  if (prNoticed.includes(command.type)) return (command as { prId: string }).prId;
  return command.type === 'submit' ? command.id : null;
}
/** 给订阅者写通用通知、带 `prId` 的命令：审核结论、合并、改状态、批准并合并与自动合并的开关（ADMIN-US-263）。 */
const prNoticed: readonly Command['type'][] = ['review', 'merge', 'pr_state', 'approve_merge', 'auto_merge'];
type Audited = Extract<Command, { type: AuditedCommand }>;
/**
 * 一条命令写下的审计事件：多数命令一条。批准并合并写两条——动作仍是 `review` 与 `merge`，带同一个幂等键，各按自己的白名单从同一份结果里取
 * 字段（ADMIN-US-263 AC#5）；批准时触发了自动合并的同样另写一条 `merge`，结果取 `autoMerged`（合并人是开启者，`trigger` 为 `auto_merge`，
 * AC#6）。操作者都是发出命令的人。
 */
function auditedSteps(
  state: Workspace,
  command: Audited,
  result: Record<string, unknown>
): [Audited, Record<string, unknown>][] {
  if (command.type === 'approve_merge') {
    const { review, merge } = approveMergeSteps(command);
    return [
      [review, result],
      [merge, result]
    ];
  }
  const merged = command.type === 'review' ? result['autoMerged'] : undefined;
  if (command.type !== 'review' || typeof merged !== 'object' || merged === null) return [[command, result]];
  const outcome = merged as Record<string, unknown>;
  const candidate = state.candidates[String(outcome['candidateId'])];
  const merge: Audited = {
    type: 'merge',
    operationId: command.operationId,
    prId: command.prId,
    candidateId: candidate.id,
    expectedSource: candidate.source,
    expectedTarget: candidate.target
  };
  return [
    [command, result],
    [merge, outcome]
  ];
}
