import type { StoredCandidate } from '../model.js';
import { canonical } from '../records.js';

const normalized = (items: readonly unknown[]): string => canonical(items.map(canonical).sort());

/**
 * 只有主干头改变且新旧预览的净变更、冲突选择和审核规则相同时，沿用上一份预览的批准基准。
 *
 * @param enabled - 当前审批策略是否开启沿用批准
 * @param previous - 该变更请求此前指向的不可变预览
 * @param next - 事务里刚算出的预览
 * @returns 沿用的基准。返回 undefined 时，新预览的基准为自身。
 */
export function retainedApprovalBase(
  enabled: boolean,
  previous: StoredCandidate | undefined,
  next: StoredCandidate
): string | undefined {
  if (!enabled || !previous || previous.prId !== next.prId || previous.target === next.target) return;
  if (previous.policyVersion !== next.policyVersion || previous.schemaVersion !== next.schemaVersion) return;
  if (previous.base !== next.base || previous.source !== next.source) return;
  if (previous.conflicts.length || next.conflicts.length || previous.checks.length || next.checks.length) return;
  if (normalized(previous.resolutions) !== normalized(next.resolutions)) return;
  if (normalized(previous.changes) !== normalized(next.changes)) return;
  return previous.approvalBaseId ?? previous.id;
}
