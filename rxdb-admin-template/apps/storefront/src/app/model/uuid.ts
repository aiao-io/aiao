import type { UUID } from '@aiao/rxdb';

const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 记录标识的类型守卫：UUID 文本才算（实体的 `id` 是 UUID）。
 *
 * @param value - 文本
 */
export const isUuid = (value: string): value is UUID => pattern.test(value);

/**
 * 把来自页面或会话的标识收窄成 UUID；不是 UUID 时抛错，不拿它查库或写库。
 *
 * @param value - 文本
 * @throws {@link TypeError} 不是 UUID
 */
export function asUuid(value: string): UUID {
  if (!isUuid(value)) throw new TypeError(`Not a record id: ${value}`);
  return value;
}
