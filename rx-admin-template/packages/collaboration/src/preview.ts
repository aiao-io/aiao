/**
 * 合并预览是否仍是当前的（ADMIN-US-262「预览待刷新与惰性重算」，契约 C04 修订第 ① 项、D-19）：服务端的 `currentCandidate()` 与
 * 只持有审核权的成员刷新合并预览的限制（`server/governance.ts`），变更请求页与列表上的「预览待刷新」（`client/pr-view.ts`）用同一份口径。
 *
 * @remarks
 * 放在 `src/` 而不是 `client/`，做法同 `approval.ts`、`submission.ts`：服务端也引用它，所以在 `tsconfig.server.json` 的 `include` 里。
 * 「预览待刷新」是推导出来的，不加列，也不由主干前进主动写任何行：主干前进、主干保护或数据模式改了之后，预览记下的值与现值不同即是。
 */
import type { PreviewStamp } from './model.js';

/** 此刻的现值：来源分支头、主干头、策略修订与数据模式版本。 */
export interface PreviewNow {
  readonly source: string;
  readonly target: string;
  readonly policyVersion: number;
  readonly schemaVersion: number;
}

/**
 * 变更请求的合并预览相对现值的状态：没有预览（`missing`）、仍是当前的（`current`）、已不是当前的（`stale`）。
 * 审核中的变更请求不是 `current` 时即「预览待刷新」：批准与合并停用，有权的人打开即重算。
 */
export type PreviewState = 'current' | 'stale' | 'missing';

/**
 * 预览是否仍是当前的：记下的分支版本、主干版本、策略修订与数据模式版本都与现值相同。
 *
 * @param stamp - 预览记下的版本
 * @param now - 此刻的现值
 * @returns 四项都相同时为 true
 */
export function previewCurrent(stamp: Omit<PreviewStamp, 'id'>, now: PreviewNow): boolean {
  return (
    stamp.source === now.source &&
    stamp.target === now.target &&
    stamp.policyVersion === now.policyVersion &&
    stamp.schemaVersion === now.schemaVersion
  );
}

/**
 * 变更请求的合并预览此刻的状态。
 *
 * @param stamp - 变更请求的当前预览；没有预览时为 null
 * @param now - 此刻的现值
 * @returns 没有预览为 `missing`，否则按 {@link previewCurrent} 为 `current` 或 `stale`
 */
export function previewState(stamp: Omit<PreviewStamp, 'id'> | null, now: PreviewNow): PreviewState {
  if (stamp === null) return 'missing';
  return previewCurrent(stamp, now) ? 'current' : 'stale';
}
