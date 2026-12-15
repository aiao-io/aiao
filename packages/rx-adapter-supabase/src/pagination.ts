/**
 * @fileoverview PostgREST 分页与 `in()` 分块的共用件
 *
 * 两类失败在 Supabase 上都是**静默**的，不会报错，所以必须靠约定而不是靠调用方自觉：
 *
 * 1. **行数截断**：PostgREST 的 `max-rows`（本仓默认 1000）会把超出的行直接砍掉，
 *    响应仍是 200，`error` 为 null。调用方拿到「看起来完整」的短结果集。
 * 2. **URL 超长**：`in('id', ids)` 把所有值拼进查询串，几百个 uuid 就会撞上
 *    网关/浏览器的 URL 长度上限，表现为 `TypeError: Failed to fetch` 或 414。
 */

import type { ReachabilityMonitor } from '@aiao/rx';
import { assert_postgrest_ok } from './postgrest-error.js';

/**
 * 单页行数，与 docker compose 里 `PGRST_DB_MAX_ROWS` 的默认值一致。
 *
 * @remarks
 * 取值不必等于服务端的 `max-rows`：只要 ≤ 服务端值，分页就是正确的
 * （请求 N 行、返回 < N 行 ⇒ 已到末页）。取等号只是为了少发几次请求。
 */
export const SUPABASE_PAGE_SIZE = 1000;

/** 单次 `in()` 携带的值个数，控制查询串长度 */
export const SUPABASE_IN_CHUNK_SIZE = 100;

/** PostgREST 响应中本模块关心的部分 */
interface PagedResponse<T> {
  data: T[] | null;
  error: { message: string } | null;
  /** HTTP 状态码；`0` 表示传输失败，用于错误分类（RV-001） */
  status?: number;
}

/**
 * 把一组值切成若干块，供 `in()` 分批查询
 *
 * @param values - 待切分的值
 * @param chunkSize - 每块的最大长度，默认 {@link SUPABASE_IN_CHUNK_SIZE}
 * @returns 分块结果；`values` 为空时返回空数组
 */
export function chunk_values<T>(values: readonly T[], chunkSize: number = SUPABASE_IN_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < values.length; offset += chunkSize) {
    chunks.push(values.slice(offset, offset + chunkSize));
  }
  return chunks;
}

/**
 * 按 id 游标翻页，取到调用方要的条数为止，绕过 PostgREST 的 `max-rows` 静默截断
 *
 * @param fetchAfter - 取 id 大于 `afterId` 的至多 `pageSize` 行，按 id 升序；查询自己上报可达性、报错
 * @param sinceId - 起点：只要 id 大于它的行
 * @param limit - 一共最多要几行
 * @param pageSize - 单页行数，默认 {@link SUPABASE_PAGE_SIZE}；不得大于服务端的 `max-rows`
 * @returns 按 id 升序的至多 `limit` 行
 *
 * @remarks
 * 变更日志的 id 是自增主键，按它接着上一页读（keyset），不用 OFFSET：翻页之间新落库的行只会排在后面。
 * 一页不满就是到头了；满了而总数还没到 `limit` 就接着读。调用方（同步插件）按「拿到的条数够不够 `limit`」
 * 判断还有没有下一页，所以这里交回的条数必须如实：服务端截断成 1000 条交回去，插件就当成已经拉完。
 */
export async function select_after_id<T extends { id: number }>(
  fetchAfter: (afterId: number, pageSize: number) => PromiseLike<T[]>,
  sinceId: number,
  limit: number,
  pageSize: number = SUPABASE_PAGE_SIZE
): Promise<T[]> {
  const rows: T[] = [];
  let afterId = sinceId;
  while (rows.length < limit) {
    const size = Math.min(pageSize, limit - rows.length);
    const page = await fetchAfter(afterId, size);
    rows.push(...page);
    if (page.length < size) break;
    afterId = page.reduce((max, row) => (row.id > max ? row.id : max), afterId);
  }
  // 交回去的永远是按 id 升序的至多 limit 行，不依赖每一页自己的排序与条数
  return rows.sort((left, right) => left.id - right.id).slice(0, limit);
}

/**
 * 反复翻页直到取完，绕过 PostgREST 的 `max-rows` 静默截断
 *
 * @remarks
 * `build_page` 返回的查询**必须带稳定排序**（通常是 `.order('id', { ascending: true })`）。
 * PostgREST 不保证无 `order` 时跨 `range` 的行序，缺了它翻页会重复取到某些行、
 * 同时永久丢掉另一些行 —— 且同样不报错。
 *
 * 每页的结局都上报给可达性判定（{@link assert_postgrest_ok}）。逐页报而不是只报最后一页：
 * 翻到第 7 页才断网也该立刻判离线，而那一页正是会抛出去的那页。
 *
 * @param reachability - 可达性监视器，通常是 `rx.reachability`
 * @param build_page - 给定闭区间 `[from, to]` 构造一次查询
 * @param errorMessage - 出错时的前缀，例如 `'Failed to pull branches'`
 * @param pageSize - 单页行数，默认 {@link SUPABASE_PAGE_SIZE}
 * @returns 全部行
 * @throws `NetworkOfflineError` 任一页因连不上远端而失败（分类见 {@link classify_postgrest_error}）
 * @throws `SupabaseDataError` 任一页被远端拒绝（RLS / 约束 / 语法等）
 */
export async function select_all_pages<T>(
  reachability: ReachabilityMonitor,
  build_page: (from: number, to: number) => PromiseLike<PagedResponse<T>>,
  errorMessage: string,
  pageSize: number = SUPABASE_PAGE_SIZE
): Promise<T[]> {
  const rows: T[] = [];

  for (let offset = 0; ; offset += pageSize) {
    const { data, error, status } = await build_page(offset, offset + pageSize - 1);
    assert_postgrest_ok(reachability, { error, status }, errorMessage);

    const page = data ?? [];
    rows.push(...page);
    if (page.length < pageSize) break;
  }

  return rows;
}
