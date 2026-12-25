/**
 * 按记录标识清单跳到实体页（ADMIN-US-238 AC#5、AC#10）：调用方（「查看本次更新」「跳到记录」等）只给出清单，
 * 由这里在两种做法之间选——放进地址的 `filter` 参数，或暂存在本页内存里、地址只带一个键。
 *
 * @remarks
 * 在轻量入口里：三端的实体页读地址时只导入这里，不导入协作界面。暂存只在本页内存里，刷新后失效，实体页据此提示。
 */

/** 地址里放筛选条件的查询参数（实体列表的 `initialFilter`，用户可以清除）。 */
export const recordFilterParam = 'filter';

/** 地址里放暂存清单的键的查询参数（实体列表的 `fixedQuery`，用户清不掉，由「显示全部」去掉）。 */
export const recordListParam = 'records';

/** 编码后的 `filter` 参数最多这么多个字符时放进地址；超过时暂存（刷新时整条地址会发给静态服务器，过长会被拒）。 */
export const recordFilterParamLimit = 2000;

/** 暂存最多保留的清单份数，更早的读出已失效。 */
const KEEP = 20;

/** 按记录标识只看这些记录的筛选条件：与实体列表的 `initialFilter`（JSON）、`fixedQuery` 同一种形状。 */
export interface RecordIdsFilter {
  combinator: 'and';
  rules: [{ field: 'id'; operator: 'in'; value: string[] }];
}

/** 实体页从地址读出的记录清单。 */
export type RecordListState =
  { kind: 'none' } | { kind: 'list'; ids: readonly string[]; filter: RecordIdsFilter } | { kind: 'expired' };

/** 能按名取查询参数的对象：`URLSearchParams`、Angular 的 `ParamMap` 都满足。 */
export interface QueryParams {
  get(name: string): string | null;
}

const lists = new Map<string, readonly string[]>();

/**
 * 按记录标识只看这些记录的筛选条件。
 *
 * @param ids - 记录标识
 * @returns 筛选条件
 */
export function recordIdsFilter(ids: readonly string[]): RecordIdsFilter {
  return { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [...ids] }] };
}

/**
 * 跳到实体页时带上的查询串：编码后的 `filter` 参数不超过 {@link recordFilterParamLimit} 时放进地址（用户可以清除，地址可以分享），
 * 超过时把清单暂存在本页内存里、地址只带一个键（刷新后失效）。调用方不自己选。
 *
 * @param ids - 记录标识
 * @param key - 暂存时用的键，默认随机
 * @returns 以 `?` 开头的查询串，接在实体页地址后面
 */
export function recordListSearch(ids: readonly string[], key: () => string = () => crypto.randomUUID()): string {
  const encoded = encodeURIComponent(JSON.stringify(recordIdsFilter(ids)));
  if (encoded.length <= recordFilterParamLimit) return `?${recordFilterParam}=${encoded}`;
  const id = key();
  lists.set(id, [...ids]);
  for (const old of lists.keys()) {
    if (lists.size <= KEEP) break;
    lists.delete(old);
  }
  return `?${recordListParam}=${encodeURIComponent(id)}`;
}

/**
 * 实体页读地址里暂存清单的键：没有键为 `none`，暂存里有这份清单为 `list`（可以反复读取），已没有（刷新过）为 `expired`。
 *
 * @param search - 地址的查询串（可带 `?`），或能按名取查询参数的对象（`URLSearchParams`、Angular 的 `ParamMap`）
 * @returns 记录清单
 */
export function recordListOf(search: string | QueryParams): RecordListState {
  const key = (typeof search === 'string' ? new URLSearchParams(search) : search).get(recordListParam);
  if (key === null) return { kind: 'none' };
  const ids = lists.get(key);
  return ids ? { kind: 'list', ids, filter: recordIdsFilter(ids) } : { kind: 'expired' };
}

/**
 * 「显示全部」的查询串：去掉暂存清单的键，其余参数保留。
 *
 * @param search - 地址的查询串（可带 `?`）
 * @returns 以 `?` 开头的查询串；没有其余参数时为空串
 */
export function showAllSearch(search: string): string {
  const params = new URLSearchParams(search);
  params.delete(recordListParam);
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/** 清空暂存（相当于刷新页面；单测用）。 */
export function forgetRecordLists(): void {
  lists.clear();
}
