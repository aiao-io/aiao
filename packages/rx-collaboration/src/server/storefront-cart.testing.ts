import { createHash } from 'node:crypto';
import type pg from 'pg';
import { expect, vi } from 'vitest';
import type { Identity } from '../model.js';

/**
 * 购物车集成用例共用的写法（ADMIN-US-285）：以登录账号执行一条语句，按用户端的样子拼一批购物车改动，再经平台的推送入口推上去。
 */

/** 一条语句的结果：查到的行，或数据库报的错。 */
export type Outcome = { rows: Record<string, unknown>[] } | { error: string; detail?: string; code?: string };

/**
 * 以 PostgREST 的方式扮演登录账号执行一条语句并提交，报错时回滚。
 *
 * @param pool - 从哪个连接池借连接
 * @param who - 登录账号
 * @param sql - 语句
 * @param values - 参数
 * @returns 查到的行，或数据库报的错
 */
export async function asCaller(
  pool: pg.Pool,
  who: Identity,
  sql: string,
  values: readonly unknown[] = []
): Promise<Outcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    try {
      const result = await client.query(sql, [...values]);
      await client.query('COMMIT');
      return { rows: result.rows };
    } catch (error) {
      await client.query('ROLLBACK');
      const failure = error as Error & { detail?: string; code?: string };
      return { error: failure.message, detail: failure.detail, code: failure.code };
    }
  } finally {
    client.release();
  }
}

/** 购物车行标识：由账号自己的购物车密钥与商品派生（与用户端的算法相同：SHA-256 的前 16 字节按 UUID 写出）。 */
export const cartRowId = (key: string, productId: string): string => {
  const hex = createHash('sha256').update(`${key}:${productId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** 购物车的表名。 */
export const cartTable = 'storefront_cart_items';

/** 一台设备推上来的一批改动（与用户端同一种形状）。 */
export interface CartBatch {
  inserts?: { id: string; productId: string; quantity: number }[];
  updates?: { id: string; quantity: number }[];
  deletes?: string[];
}
/** 推送入口的四个参数（`p_upserts`、`p_deletes`、`p_changes`、`p_updates`）的 JSON。 */
export type CartPayload = [upserts: string, deletes: string, changes: string, updates: string];

let localId = 0;
/** 设备上的下一个改动编号：整个进程里不重复。 */
export const nextLocalId = (): number => ++localId;

/**
 * 一批购物车改动在平台推送入口上的参数：业务写与源变更一一配对，与用户端相同。
 *
 * @param who - 推送的账号
 * @param batch - 这一批的增、改、删
 * @param clientId - 设备的客户端编号
 */
export function cartPayload(who: Identity, batch: CartBatch, clientId: string): CartPayload {
  const change = (entityId: string, type: string, extra: Record<string, unknown>) => ({
    namespace: 'public',
    entity: 'CartItem',
    schema: 'public',
    table: cartTable,
    entityId,
    type,
    branchId: 'main',
    clientId,
    localId: nextLocalId(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...extra
  });
  const at = new Date().toISOString();
  const inserts = (batch.inserts ?? []).map(item => ({
    ...item,
    userId: who.id,
    createdAt: at,
    updatedAt: at,
    createdBy: who.id,
    updatedBy: who.id
  }));
  const updates = (batch.updates ?? []).map(item => ({ ...item, updatedAt: at, updatedBy: who.id }));
  const deletes = batch.deletes ?? [];
  const changes = [
    ...inserts.map(item => change(item.id, 'INSERT', { patch: item, inversePatch: null })),
    ...updates.map(item => change(item.id, 'UPDATE', { patch: item, inversePatch: { quantity: 1 } })),
    // 删除的前快照是本机删掉的那一行，与用户端相同
    ...deletes.map(id =>
      change(id, 'DELETE', {
        patch: null,
        inversePatch: { userId: who.id, quantity: 1, rx_bucket: `user:${who.id}` }
      })
    )
  ];
  const groups = (key: 'data' | 'ids', items: readonly unknown[]) =>
    JSON.stringify(items.length ? [{ schema: 'public', table: cartTable, [key]: items }] : []);
  return [groups('data', inserts), groups('ids', deletes), JSON.stringify(changes), groups('data', updates)];
}

/** 一条记录的回执：生效，或被拒的错误码、原因与消息。 */
export type CartReceipt = 'applied' | { code: unknown; reason: unknown; message: unknown };

/**
 * 经平台的推送入口原样推一份载荷：`p_skip_sync = true`、`p_receipts = true`，与用户端相同。
 *
 * @returns 每条记录的回执；整批失败时是数据库报的错
 */
export async function pushCart(
  pool: pg.Pool,
  who: Identity,
  payload: CartPayload
): Promise<{ receipts: Record<string, CartReceipt> } | Extract<Outcome, { error: string }>> {
  const outcome = await asCaller(
    pool,
    who,
    'SELECT public.rx_mutations($1::jsonb, $2::jsonb, $3::jsonb, true, $4::jsonb, true) AS r',
    payload
  );
  if ('error' in outcome) return outcome;
  const result = outcome.rows[0]['r'] as { entity_results: Record<string, unknown>[] };
  return {
    receipts: Object.fromEntries(
      result.entity_results.map(receipt => [
        String(receipt['entityId']),
        receipt['status'] === 'applied' ?
          'applied'
        : { code: receipt['code'], reason: receipt['reason'], message: receipt['message'] }
      ])
    )
  };
}

/** 这个账号在时间窗里已经计了几次购物车写入。 */
export async function cartWritesOf(pool: pg.Pool, who: Identity): Promise<number> {
  const { rows } = await pool.query<{ writes: number }>(
    'SELECT writes FROM admin_private.cart_writes WHERE user_id = $1',
    [who.id]
  );
  return rows[0]?.writes ?? 0;
}

/**
 * 把这个账号的写入计数钉在一个时间窗里：窗口起点放在一小时之后，测试期间的每次写入都落在同一个窗里，跨过整分钟也不会重新计数。
 *
 * @param writes - 窗里已经数过的次数
 */
export async function pinCartWindow(pool: pg.Pool, who: Identity, writes: number): Promise<void> {
  await pool.query(
    `INSERT INTO admin_private.cart_writes (user_id, window_start, writes)
     VALUES ($1, pg_catalog.date_trunc('minute', pg_catalog.now()) + interval '1 hour', $2)
     ON CONFLICT (user_id) DO UPDATE SET window_start = EXCLUDED.window_start, writes = EXCLUDED.writes`,
    [who.id, writes]
  );
}

/** 平台的日志锁：写日志的事务从第一条日志拿到提交（`rx_change_serialize_append`）。 */
export const logLock = "pg_catalog.hashtext('rx'), pg_catalog.hashtext('rx_change:append')";

/**
 * 让几件事按给定的先后排在同一把咨询锁后面：另一个事务先拿着这把锁，前一件排上队才开始下一件，都排上之后一起放开。
 *
 * @param pool - 从哪个连接池借拿锁的连接
 * @param lock - `pg_advisory_xact_lock` 的参数，写成 SQL
 * @param starts - 依次开始的几件事，各用自己的连接
 * @returns 每件事的结果，次序与 `starts` 相同
 */
export async function queuedBehind<T>(
  pool: pg.Pool,
  lock: string,
  starts: readonly (() => Promise<T>)[]
): Promise<T[]> {
  const waiting = async () => {
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_catalog.pg_locks WHERE locktype = 'advisory' AND NOT granted
         AND database = (SELECT oid FROM pg_catalog.pg_database WHERE datname = current_database())`
    );
    return rows[0].n;
  };
  const holder = await pool.connect();
  const started: Promise<T>[] = [];
  try {
    await holder.query('BEGIN');
    await holder.query(`SELECT pg_catalog.pg_advisory_xact_lock(${lock})`);
    for (const [index, start] of starts.entries()) {
      started.push(start());
      await vi.waitFor(async () => expect(await waiting()).toBe(index + 1), 5_000);
    }
    await holder.query('COMMIT');
    return await Promise.all(started);
  } finally {
    // 提交之后再回滚只有一条提示；没走到提交的（没等到排队）在这里放开锁
    await holder.query('ROLLBACK');
    holder.release();
  }
}
