/**
 * @fileoverview 身份 scope 的唯一口径：适配器的 `callerIdentity()` 与会话层（US-237）共用。
 */
import { SupabaseConfigError } from './errors.js';

/**
 * 项目 URL 归一成身份的 scope：取 origin，去掉路径、尾斜杠与首尾空白。
 *
 * @param value - Supabase 项目 URL
 * @returns `new URL(value.trim()).origin`
 * @throws {@link SupabaseConfigError} 不是合法的绝对 URL
 *
 * @remarks
 * `AiaoRxIdentity.scope` 按逐字相等核对（US-035），尾斜杠、路径段不同都算另一个后端。两处各算一遍迟早对不上，所以只有这一份。
 *
 * @internal
 */
export function normalizeSupabaseScope(value: string): string {
  try {
    return new URL(value.trim()).origin;
  } catch {
    throw new SupabaseConfigError(`Invalid Supabase project URL: ${value}`);
  }
}
