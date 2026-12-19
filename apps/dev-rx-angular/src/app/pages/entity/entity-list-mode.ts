/** 实体列表页的列表模式（与 `EntityList` 的 `mode` 输入一致）。 */
export type EntityListMode = 'default' | 'select';

/**
 * 解析实体列表页的 `mode` 查询参数
 *
 * @param raw - 查询参数原文；未带参数时为 `null` / `undefined`
 * @returns 未带参数时为 `default`；`select` 让列表进入选择模式（勾选后确认，三端 e2e 经它核对选择模式）
 * @throws 参数不是 `default` / `select` 时直接抛错
 */
export function parseEntityListMode(raw: string | null | undefined): EntityListMode {
  if (raw === null || raw === undefined || raw === 'default') return 'default';
  if (raw === 'select') return 'select';
  throw new Error(`未知的列表模式 mode=${raw}，只支持 default / select`);
}
