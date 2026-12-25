/**
 * 工作台此刻生效的配额（ADMIN-US-248，契约 C10）：服务端的配额判定（`server/quota.ts`）与浏览器的「用量与配额」页共用。放在 `src/` 而不是
 * `client/`，做法同 `approval.ts`：服务端也引用它。纯函数。
 */
import type { QuotaLimits, QuotaOverride, QuotaSettings } from './model.js';

/** 接近上限的比例：任一项达到配额的 80% 即「接近上限」（用量区、通知）。 */
export const nearLimitRatio = 0.8;

/**
 * 工作台此刻生效的两项配额与成员份额：工作区行上的覆盖值（部署命令设置），没有时取部署级默认值；份额向下取整、至少 1。
 *
 * @param state - 带配额覆盖值的工作区（引擎的局部状态或团队页）
 * @param settings - 部署级默认值
 * @returns 生效的上限
 */
export function quotaLimits(state: { readonly quota: QuotaOverride }, settings: QuotaSettings): QuotaLimits {
  const versions = state.quota.versions ?? settings.versions;
  const storage = state.quota.storage ?? settings.storage;
  const part = (value: number) => Math.max(1, Math.floor((value * settings.share) / 100));
  return { versions, storage, memberVersions: part(versions), memberBytes: part(storage) };
}
