/**
 * 七个协议端点对应的 AiaoRx 仓储操作。
 *
 * @remarks
 * 阶段 A 的 A3：把 `recipes-store.ts` 的手写 SQL 换成 `Repository` / `EntityManager`。
 * `where` 的翻译职责回引擎（D6）——引擎的 `resolve_column_name` 会拒绝未知字段、
 * 生成的 SQL 全程参数化，白名单校验不再需要本文件自己写一遍 SQL 方言。
 *
 * wire 上的 `where` 是 JSON，`value` 一律是标量（`updatedAt` 也是 ISO 字符串而非 `Date`），
 * 因此本文件用默认的 {@link RuleGroup}（`EntityData`，允许 `value: unknown`）承载，
 * 只在传给 `repo.find` 的边界把它收窄成 {@link RuleGroup}<Recipe>。
 */

import type { Repository, RuleGroup } from '@aiao/rx';
import { AiaoRxError } from '@aiao/rx';
import { INVALID_QUERY_ERROR_CODE } from '@aiao/rx-adapter-pglite';
import type { RecipeMetadataRow, RecipeWireRow } from '@modules/recipes-domain';
import {
  RECIPE_ORDER_BY,
  Recipe,
  buildRecipePageQuery,
  toRecipeMetadataRow,
  toRecipeWireRow
} from '@modules/recipes-domain';
import { firstValueFrom } from 'rxjs';

import { HttpError } from './http-utils.ts';
import type { RowCursor } from './page-token.ts';
import { decodePageToken, encodePageToken, reachedWatermark } from './page-token.ts';
import type { AiaoRxRecipeStore } from './rx-store.ts';

/** token 形态的一页。offset 形态直接返回数组，不走这个类型。 */
export interface TokenPage {
  rows: RecipeMetadataRow[];
  nextPageToken?: string;
}

/** 后端 Recipe 的仓储类型（生效策略由 `rx-store.ts` 的实例覆盖决定）。 */
type RecipeRepository = Repository<typeof Recipe>;

/** 引擎 `find` 吃的是类型化 RuleGroup；wire 的 `where` 在边界收窄进来。 */
type TypedWhere = RuleGroup<Recipe>;

/** 无过滤的空 where（引擎的 `find` 要求 `where` 非空）。 */
const EMPTY_WHERE: RuleGroup = { combinator: 'and', rules: [] };

/**
 * `where` 的嵌套深度上限（最外层组算第 1 层，只数组、不数叶子规则）。
 *
 * @remarks
 * 与被替换掉的手写 SQL 编译器同值：查询构造器 UI 堆到十几层已经无人能读懂，而 32 层离
 * 栈溢出还差着两个数量级。引擎的 `buildRuleGroupPG` 无深度限制地递归，几千层嵌套
 * （约 150KB，远小于 1 MiB 体上限）就能把调用栈打满——`RangeError` 走不到 400 那一支，
 * 落进兜底变成 500。「请求写得太深」是调用方的错，要按 4xx 说出来。
 */
const MAX_WHERE_DEPTH = 32;

/** 递归校验组的嵌套深度；超限抛 400。叶子规则的形状交给引擎校验（它答的也是 400）。 */
const assertWhereDepth = (node: unknown, depth: number): void => {
  if (typeof node !== 'object' || node === null) return;
  const rules = (node as { rules?: unknown }).rules;
  if (!Array.isArray(rules)) return;
  if (depth > MAX_WHERE_DEPTH) {
    throw new HttpError(400, `Filter nesting exceeds the maximum depth of ${MAX_WHERE_DEPTH}`);
  }
  for (const rule of rules) assertWhereDepth(rule, depth + 1);
};

/** 把客户端 `where` 归一成默认 RuleGroup；缺省 / `null` 视为无过滤。超过 {@link MAX_WHERE_DEPTH} → 400。 */
export const normalizeWhere = (where: unknown): RuleGroup => {
  if (where === undefined || where === null) return EMPTY_WHERE;
  assertWhereDepth(where, 1);
  return where as RuleGroup;
};

/**
 * 把引擎抛出的错误映射成 wire 语义：
 *
 * - PG 唯一约束冲突（重复 id）→ 409；
 * - 查询编译失败（{@link INVALID_QUERY_ERROR_CODE}：未知字段 / 非法算子 / 非法规则）→ 400；
 * - 其余一律 500。
 *
 * @param error - 引擎抛出的任意值
 * @param fallbackMessage - `error` 不是 `Error` 时对外的说明
 * @returns 已定型的 {@link HttpError}；`error` 本就是 `HttpError` 时原样返回
 *
 * @remarks
 * 判据是**错误码**，不是错误类。`AiaoRxAdapterPGliteError` 同时承载查询编译失败与适配器
 * 内部失败（`Unsupported repository type`、`DURABILITY_LOST`、重连态），按类判会把服务端
 * bug 以 400 回给客户端——客户端据此改参数，怎么改都不会好，而监控上服务端错误率恒为 0。
 *
 * 未知成因一律落 500 而不是 400：把服务端故障说成客户端故障是有害的误导，反过来只是保守。
 * 因此查询值转换失败（bigint / binary 抛的是 `TypeError`，见 `pglite.utils.ts`）也走 500——
 * 它其实是客户端输入问题，但那条路不属于本次收敛的错误码体系，宁可保守。
 */
export const mapEngineError = (error: unknown, fallbackMessage: string): HttpError => {
  if (error instanceof HttpError) return error;
  const code = (error as { code?: unknown }).code;
  const message = error instanceof Error ? error.message : fallbackMessage;
  if (code === '23505') return new HttpError(409, message);
  if (code === INVALID_QUERY_ERROR_CODE) return new HttpError(400, message);
  return new HttpError(500, message);
};

/**
 * offset 形态的 `fetchMetadata`。
 *
 * @remarks
 * 严格按 `limit` 取，**不得**提前短页：协议把「短页」定义成末页的唯一信号。
 */
export const listMetadataByOffset = async (
  store: AiaoRxRecipeStore,
  where: unknown,
  limit: number,
  offset: number
): Promise<RecipeMetadataRow[]> => {
  try {
    const filter = normalizeWhere(where);
    const rows = await firstValueFrom(
      store.repo.find({ ...buildRecipePageQuery(filter, limit, offset), where: filter as TypedWhere })
    );
    return rows.map(toRecipeMetadataRow);
  } catch (error) {
    throw mapEngineError(error, 'metadata query failed');
  }
};

/**
 * token 翻页的排序：`(createdAt, id)` 升序。
 *
 * @remarks
 * 与 offset 形态的 `RECIPE_ORDER_BY`（`updatedAt` 打头）不同是刻意的：keyset 坐标必须是建出来就不再变的列，
 * 否则翻页途中被更新的未读行会被挪出窗口而漏掉（见 `page-token.ts`）。
 */
const TOKEN_ORDER_BY = [
  { field: 'createdAt', sort: 'asc' },
  { field: 'id', sort: 'asc' }
] as const;

/** 实体在 token 翻页里的坐标。 */
const tokenCursorOf = (row: Recipe): RowCursor => ({ createdAt: row.createdAt.toISOString(), id: row.id });

/** 取当前过滤集合内的最大坐标，作为一次 token 翻页的读取水位线。 */
const readWatermark = async (repo: RecipeRepository, where: RuleGroup): Promise<RowCursor | undefined> => {
  const rows = await firstValueFrom(
    repo.find({
      where: where as TypedWhere,
      orderBy: [
        { field: 'createdAt', sort: 'desc' },
        { field: 'id', sort: 'desc' }
      ],
      limit: 1
    })
  );
  const last = rows[0];
  return last === undefined ? undefined : tokenCursorOf(last);
};

/** keyset 下界：`(createdAt, id) > (after.createdAt, after.id)`。 */
const keysetLowerBound = (after: RowCursor): RuleGroup => ({
  combinator: 'or',
  rules: [
    { field: 'createdAt', operator: '>', value: after.createdAt },
    {
      combinator: 'and',
      rules: [
        { field: 'createdAt', operator: '=', value: after.createdAt },
        { field: 'id', operator: '>', value: after.id }
      ]
    }
  ]
});

/** 翻页上界：`(createdAt, id) <= (watermark.createdAt, watermark.id)`。 */
const keysetUpperBound = (watermark: RowCursor): RuleGroup => ({
  combinator: 'or',
  rules: [
    { field: 'createdAt', operator: '<', value: watermark.createdAt },
    {
      combinator: 'and',
      rules: [
        { field: 'createdAt', operator: '=', value: watermark.createdAt },
        { field: 'id', operator: '<=', value: watermark.id }
      ]
    }
  ]
});

/** 把客户端 where 与若干 keyset 边界 AND 起来；空组直接省掉。 */
const combineWhere = (where: RuleGroup, bounds: RuleGroup[]): RuleGroup => {
  const groups = [where, ...bounds].filter(group => group.rules.length > 0);
  if (groups.length === 0) return EMPTY_WHERE;
  if (groups.length === 1) return groups[0];
  return { combinator: 'and', rules: groups };
};

/**
 * token 形态的 `fetchMetadata`（AC#15）。
 *
 * @remarks
 * keyset 游标 + 读取水位线（D5）：`(createdAt, id)` 严格大于上页末行、不超过首页水位线，
 * 翻页途中新建的行被挡在外面，被更新的行留在原位、不会漏读；末页用「末行 == 水位线」判定，
 * 而不是短页判定（整除时最后一整页也是满的）。
 */
export const listMetadataByToken = async (
  store: AiaoRxRecipeStore,
  where: unknown,
  limit: number,
  pageToken: unknown
): Promise<TokenPage> => {
  try {
    const filter = normalizeWhere(where);
    const cursor = pageToken === undefined || pageToken === null ? undefined : decodePageToken(pageToken);
    const watermark = cursor?.watermark ?? (await readWatermark(store.repo, filter));

    // 空集合：没有水位线可言，回一页空数组且不带 token（末页）。
    if (watermark === undefined) return { rows: [] };

    const bounds =
      cursor === undefined ?
        [keysetUpperBound(watermark)]
      : [keysetLowerBound(cursor.after), keysetUpperBound(watermark)];
    const combined = combineWhere(filter, bounds);

    const rows = await firstValueFrom(
      store.repo.find({ where: combined as TypedWhere, orderBy: [...TOKEN_ORDER_BY], limit })
    );
    const metadataRows = rows.map(toRecipeMetadataRow);

    const lastRow = rows.at(-1);
    if (lastRow === undefined) return { rows: metadataRows };
    const after = tokenCursorOf(lastRow);
    if (reachedWatermark(after, watermark)) return { rows: metadataRows };
    return { rows: metadataRows, nextPageToken: encodePageToken({ after, watermark }) };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof Error && error.name === 'PageTokenError') throw error;
    throw mapEngineError(error, 'token metadata query failed');
  }
};

/**
 * `findByIds`。
 *
 * @remarks
 * 缺失的 id 就是缺失——返回比请求少的行，不补空对象、不回 500。
 */
export const findByIds = async (store: AiaoRxRecipeStore, ids: unknown): Promise<RecipeWireRow[]> => {
  const list = readIdList(ids);
  if (list.length === 0) return [];
  try {
    const rows = await firstValueFrom(
      store.repo.find({
        where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: list }] },
        orderBy: [...RECIPE_ORDER_BY]
      })
    );
    return rows.map(toRecipeWireRow);
  } catch (error) {
    throw mapEngineError(error, 'by-ids query failed');
  }
};

/**
 * `create`。
 *
 * @remarks
 * `id` 采纳客户端给的（缺省才由引擎 `uuid()` 默认值生成）；时间戳由引擎盖章，不看入参。
 * 回执来自库（`RETURNING *` 落盘后的实体），不是入参回声。已存在 → 409。
 */
export const createRecipe = async (store: AiaoRxRecipeStore, input: unknown): Promise<RecipeWireRow> => {
  const body = readObject(input, 'create');
  const suppliedId = body['id'];
  const data: Record<string, unknown> = {
    title: readString(body['title'] ?? '', 'title'),
    status: readString(body['status'] ?? 'draft', 'status'),
    price: readNumber(body['price'] ?? 0, 'price'),
    tag: readNullableString(body['tag'] ?? null, 'tag')
  };
  if (suppliedId !== undefined && suppliedId !== null) data['id'] = readString(suppliedId, 'id');

  try {
    const created = await store.rx.entityManager.create(store.rx.entityManager.instantiate(Recipe, data));
    return toRecipeWireRow(created);
  } catch (error) {
    throw mapEngineError(error, 'create failed');
  }
};

/**
 * `update`。
 *
 * @remarks
 * 只改请求体里出现过的业务列（title/status/price/tag）；`id` / `createdAt` / `updatedAt`
 * 即使出现在请求体也一律忽略。`updatedAt` 由引擎重新定型，`createdAt` 不再变动。
 * 不存在 → 404。
 */
export const updateRecipe = async (store: AiaoRxRecipeStore, id: string, patch: unknown): Promise<RecipeWireRow> => {
  const body = readObject(patch, 'update');

  let entity: Recipe;
  try {
    entity = await firstValueFrom(
      store.repo.findOneOrFail({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id }] } })
    );
  } catch (error) {
    if (error instanceof AiaoRxError && error.message.startsWith('Entity not found')) {
      throw new HttpError(404, `Recipe '${id}' not found`);
    }
    throw mapEngineError(error, 'update lookup failed');
  }

  const writable = readWritablePatch(body);
  Object.assign(entity, writable);

  try {
    const updated = await store.rx.entityManager.update(entity);
    return toRecipeWireRow(updated);
  } catch (error) {
    throw mapEngineError(error, 'update failed');
  }
};

/** `delete`。响应体客户端会丢弃，这里仍回条数——curl 手测时能看见结果。 */
export const deleteRecipes = async (store: AiaoRxRecipeStore, ids: unknown): Promise<number> => {
  const list = readIdList(ids);
  if (list.length === 0) return 0;
  try {
    const rows = await firstValueFrom(
      store.repo.find({ where: { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: list }] } })
    );
    if (rows.length > 0) await store.rx.entityManager.removeMany(rows);
    return rows.length;
  } catch (error) {
    throw mapEngineError(error, 'delete failed');
  }
};

/**
 * 校验请求体是「JSON 对象」而不只是「合法 JSON」。
 *
 * @remarks
 * `readJsonBody` 的返回类型只能是 `unknown`——JSON parse 成功不代表结构正确。
 * `null` 与数组都是合法 JSON，但都不是本协议端点要求的参数对象；所有需要读字段的
 * 入口（create/update/by-ids/metadata）必须经这一道边界，不能靠 TS 断言跳过。
 */
export const readObject = (value: unknown, operation: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, `Request body for '${operation}' must be a JSON object`);
  }
  return value as Record<string, unknown>;
};

const readIdList = (value: unknown): string[] => {
  const ids = readObject(value, 'ids')['ids'];
  if (!Array.isArray(ids)) throw new HttpError(400, `Request body must contain an 'ids' array`);
  if (ids.some(id => typeof id !== 'string')) throw new HttpError(400, `Every entry in 'ids' must be a string`);
  return ids as string[];
};

const readString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || value === '')
    throw new HttpError(400, `Field '${field}' must be a non-empty string`);
  return value;
};

const readNumber = (value: unknown, field: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new HttpError(400, `Field '${field}' must be a finite number`);
  return value;
};

const readNullableString = (value: unknown, field: string): string | null => {
  if (value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `Field '${field}' must be a string or null`);
  return value;
};

/** 只取客户端可改的业务列（title/status/price/tag），`id` / 时间戳一律不收。 */
const readWritablePatch = (body: Record<string, unknown>): Record<string, unknown> => {
  const patch: Record<string, unknown> = {};
  for (const field of ['title', 'status', 'price', 'tag'] as const) {
    if (!Object.hasOwn(body, field)) continue;
    patch[field] =
      field === 'price' ? readNumber(body[field], field)
      : field === 'tag' ? readNullableString(body[field], field)
      : readString(body[field], field);
  }
  return patch;
};
