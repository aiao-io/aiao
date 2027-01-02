import {
  AiaoRx,
  cloneEntityClasses,
  Entity,
  EntityBase,
  PropertyType,
  SyncType,
  type EntitySyncOverride,
  type EntityType,
  type UUID
} from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { AiaoRxAdapterSupabase } from '@aiao/rx-adapter-supabase';
import { type Identity } from '@aiao/rx-collaboration/server';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSync } from '@aiao/rx-plugin-sync';
import type { SupabaseClient } from '@supabase/supabase-js';
import type pg from 'pg';
import { firstValueFrom } from 'rxjs';
import { expect } from 'vitest';

/**
 * 用户端的一台设备，在 Node 里对着临时库跑平台真实的日志同步（ADMIN-US-285 AC#4、AC#7）：本机库是 PGlite 内存库，装 history 与 sync
 * 两个插件，远端是 `AiaoRxAdapterSupabase`，与用户端的用户库同一套配置（`apps/storefront/src/app/data/databases.ts`）。PostgREST 由
 * {@link postgrestGateway} 代替：函数调用与按标识读行都以登录角色加令牌声明在临时库上执行，一个请求一个事务；实时通知换成不推送
 * 任何消息的桩频道。
 */

/** 网关在临时库上的身份：账号与连接池（迁移所有者的池，每个请求切到登录角色）。 */
export interface GatewayCaller {
  readonly id: string;
  readonly pool: pg.Pool;
  /** 经网关调用的函数名，按调用的先后记下（ADMIN-US-288 的请求预算）；不给时不记。 */
  readonly calls?: string[];
}

/** 远端函数的一份签名（只取网关要用的）。 */
interface FunctionSignature {
  readonly names: readonly string[];
  readonly types: readonly string[];
  readonly required: number;
  readonly set: boolean;
  readonly void: boolean;
}

type Row = Record<string, unknown>;
type RpcReply =
  | { data: unknown; error: null; status: number }
  | {
      data: null;
      error: { code: string; message: string; details: string | null; hint: string | null };
      status: number;
    };

const identifier = /^[a-z_][a-z0-9_]*$/;

/** PostgREST 对数据库错误的 HTTP 状态（只列这里会遇到的几类）。 */
function postgrestStatus(code: string): number {
  if (code === '42501') return 403;
  if (code === '23503' || code === '23505') return 409;
  if (['40', '53', '54', '55', '57', '58', 'XX'].includes(code.slice(0, 2))) return 500;
  return 400;
}

/** 数据库错误换成 PostgREST 的错误应答。 */
function errorReply(failure: unknown): RpcReply {
  const error = failure as { code?: string; message?: string; detail?: string; hint?: string };
  const code = error.code ?? '';
  return {
    data: null,
    error: { code, message: error.message ?? '', details: error.detail ?? null, hint: error.hint ?? null },
    status: postgrestStatus(code)
  };
}

/** 一个 PostgREST 请求：登录角色加令牌声明，执行之后提交；出错回滚并抛出。 */
async function asCaller(caller: GatewayCaller, sql: string, values: unknown[]): Promise<Row[]> {
  const client = await caller.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: caller.id, role: 'authenticated', aud: 'authenticated' }), caller.id]
    );
    const result = await client.query<Row>(sql, values);
    await client.query('COMMIT');
    return result.rows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** `public` 下这个名字的全部重载：入参名（按位置）、类型、必填个数、是否返回行集、是否无返回值。 */
async function signaturesOf(pool: pg.Pool, name: string): Promise<FunctionSignature[]> {
  const { rows } = await pool.query<{
    names: string[] | null;
    modes: string[] | null;
    types: string[];
    defaults: number;
    set: boolean;
    void: boolean;
  }>(
    `SELECT p.proargnames AS names,
            p.proargmodes::text[] AS modes,
            ARRAY(
              SELECT pg_catalog.format_type(arg.type, NULL)
              FROM pg_catalog.unnest(p.proargtypes::oid[]) WITH ORDINALITY AS arg(type, position)
              ORDER BY arg.position
            ) AS types,
            p.pronargdefaults AS defaults,
            p.proretset AS set,
            p.prorettype = 'pg_catalog.void'::pg_catalog.regtype AS void
     FROM pg_catalog.pg_proc AS p
     JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = $1`,
    [name]
  );
  return rows.map(row => {
    const all = row.names ?? [];
    const names = row.modes ? all.filter((_, index) => ['i', 'b', 'v'].includes(row.modes?.[index] ?? 'i')) : all;
    return {
      names: names.slice(0, row.types.length),
      types: row.types,
      required: row.types.length - row.defaults,
      set: row.set,
      void: row.void
    };
  });
}

/** 按 PostgREST 的做法选重载：给的参数都是它的入参，它的必填入参都给了。 */
function pick(signatures: readonly FunctionSignature[], keys: readonly string[]): FunctionSignature | undefined {
  return signatures.find(
    signature =>
      keys.every(key => signature.names.includes(key)) &&
      signature.names.slice(0, signature.required).every(name => keys.includes(name))
  );
}

/** 参数按入参类型交给驱动：JSON 原样序列化（JSON 的 null 与 PostgREST 一样当 SQL 的 NULL），数组交给驱动拼数组字面量。 */
function parameterOf(value: unknown, type: string): unknown {
  if (value === null || value === undefined) return null;
  if (type === 'jsonb' || type === 'json') return JSON.stringify(value);
  if (Array.isArray(value) || typeof value !== 'object') return value;
  return JSON.stringify(value);
}

/**
 * PostgREST 的桩：只认 `rpc(函数, 参数)`，以 `caller` 的登录身份在临时库上执行，应答与 supabase-js 同形（`data`、`error`、`status`）。
 * 返回行集的函数交回对象数组，其余交回函数值（无返回值为 null）；数据库错误按 SQLSTATE 换成 HTTP 状态。
 */
async function rpc(caller: GatewayCaller, name: string, args: Row = {}): Promise<RpcReply> {
  if (!identifier.test(name)) throw new Error(`unexpected function ${name}`);
  caller.calls?.push(name);
  const keys = Object.keys(args).filter(key => args[key] !== undefined);
  const signature = pick(await signaturesOf(caller.pool, name), keys);
  if (!signature) {
    return {
      data: null,
      error: { code: 'PGRST202', message: `Could not find the function public.${name}`, details: null, hint: null },
      status: 404
    };
  }
  const call = `public.${name}(${keys
    .map((key, index) => {
      if (!identifier.test(key)) throw new Error(`unexpected argument ${key}`);
      return `${key} => $${index + 1}::${signature.types[signature.names.indexOf(key)]}`;
    })
    .join(', ')})`;
  const values = keys.map(key => parameterOf(args[key], signature.types[signature.names.indexOf(key)] ?? 'text'));
  const sql =
    signature.set ? `SELECT pg_catalog.to_jsonb(r) AS v FROM ${call} AS r`
    : signature.void ? `SELECT ${call}, NULL::jsonb AS v`
    : `SELECT pg_catalog.to_jsonb(${call}) AS v`;
  try {
    const rows = await asCaller(caller, sql, values);
    return { data: signature.set ? rows.map(row => row['v']) : (rows[0]?.['v'] ?? null), error: null, status: 200 };
  } catch (failure) {
    return errorReply(failure);
  }
}

/** 按标识读行的请求：`schema(…).from(表).select('*').in(列, 值)`。 */
interface SelectIn {
  readonly schema: string;
  readonly table: string;
  readonly columns: string;
  readonly column: string;
}

/**
 * PostgREST 读表的桩：只认平台推送对齐被拒行时那一种读法（`findByIds`，整行、按主键列取一组标识），以 `caller` 的登录身份读，
 * 行级安全照常生效；应答与 supabase-js 同形，行是 JSON（与 PostgREST 一样经 `to_jsonb`）。
 */
async function selectIn(caller: GatewayCaller, query: SelectIn, values: readonly unknown[]): Promise<RpcReply> {
  for (const name of [query.schema, query.table, query.column])
    if (!identifier.test(name)) throw new Error(`unexpected identifier ${name}`);
  if (query.columns !== '*') throw new Error(`unexpected columns ${query.columns}`);
  const sql = `SELECT pg_catalog.to_jsonb(t) AS v FROM "${query.schema}"."${query.table}" AS t WHERE t."${query.column}"::text = ANY($1::text[])`;
  try {
    const rows = await asCaller(caller, sql, [values.map(String)]);
    return { data: rows.map(row => row['v']), error: null, status: 200 };
  } catch (failure) {
    return errorReply(failure);
  }
}

/** 适配器只读令牌载荷里的 `role` 与 `sub`，不校验签名。 */
const accessToken = (subject: string): string => {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ role: 'authenticated', sub: subject, aud: 'authenticated' })}.signature`;
};

/**
 * 交给 `AiaoRxAdapterSupabase` 的客户端：函数调用经 PostgREST 的桩；表访问只有推送对齐被拒行时按标识读行那一种（`schema(…).from(…)`），
 * 其余直接报错（日志同步只走函数）；实时频道订阅成功却不推送。
 *
 * @param caller - 登录的账号与临时库的连接池
 * @param supabaseUrl - 项目地址（身份的 `scope`）
 */
export function postgrestGateway(caller: GatewayCaller, supabaseUrl: string): SupabaseClient {
  return {
    supabaseUrl,
    rpc: (name: string, args?: Row) => rpc(caller, name, args),
    schema: (schema: string) => ({
      from: (table: string) => ({
        select: (columns: string) => ({
          in: (column: string, values: readonly unknown[]) =>
            selectIn(caller, { schema, table, columns, column }, values)
        })
      })
    }),
    from: (table: string) => {
      throw new Error(`unexpected table access: ${table}`);
    },
    channel: () => ({
      on() {
        return this;
      },
      subscribe(callback?: (status: string) => void) {
        callback?.('SUBSCRIBED');
        return this;
      },
      unsubscribe: async () => 'ok'
    }),
    removeChannel: async () => 'ok',
    realtime: { setAuth: async () => undefined, accessTokenValue: accessToken(caller.id) }
  } as unknown as SupabaseClient;
}

/**
 * 购物车的一行：与用户端的实体（`apps/storefront/src/app/model/entities.ts` 的 `CartItem`）同名、同表、同字段，经 `user:<用户>`
 * 分区同步。这里给出的是原类，每台设备打开时克隆一份（同一个实体类不能注册到两个 AiaoRX 实例）。
 */
@Entity({
  name: 'CartItem',
  tableName: 'storefront_cart_items',
  displayName: '购物车',
  properties: [
    { name: 'userId', type: PropertyType.uuid, displayName: '所属用户' },
    { name: 'productId', type: PropertyType.uuid, displayName: '商品' },
    { name: 'quantity', type: PropertyType.integer, displayName: '数量' }
  ]
})
export class CartItem extends EntityBase {
  declare userId: string;
  declare productId: string;
  declare quantity: number;
}

/** 一台设备：本机库与它登记的购物车实体类。 */
export interface StorefrontDevice {
  readonly rx: AiaoRx;
  readonly CartItem: typeof CartItem;
}

const SCOPE = 'https://storefront.test';

/**
 * 打开同一个账号的一台设备（尚未连远端）：库名每台不同，身份是这个账号，写入人取账号；购物车全量同步，本地是 PGlite 内存库。
 *
 * @param caller - 账号与临时库的连接池
 */
export async function openStorefrontDevice(caller: GatewayCaller): Promise<StorefrontDevice> {
  const [cart] = cloneEntityClasses([CartItem]) as [typeof CartItem];
  const synced: EntitySyncOverride = {
    entity: cart as EntityType,
    sync: { type: SyncType.Full, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } }
  };
  const rx = new AiaoRx({
    dbName: `storefront-device-${Math.random().toString(36).slice(2, 10)}`,
    identity: { scope: SCOPE, subject: caller.id },
    context: { userId: caller.id },
    entities: [cart],
    sync: { type: SyncType.None, local: { adapter: 'pglite' }, remote: { adapter: 'supabase' } },
    syncOverrides: [synced]
  });
  rx.use(aiaoRxPluginHistory).use(aiaoRxPluginSync);
  rx.adapter('pglite', async db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.adapter(
    'supabase',
    async db => new AiaoRxAdapterSupabase(db, { client: postgrestGateway(caller, SCOPE), bucketExchange: 'user' })
  );
  await rx.connect('pglite');
  return { rx, CartItem: cart };
}

/** 一台设备本机的购物车：商品 → 数量。 */
export const quantities = async ({ rx, CartItem }: StorefrontDevice): Promise<Record<string, number>> =>
  Object.fromEntries(
    (
      await firstValueFrom(
        rx.entityManager.getRepository(CartItem).findAll({ where: { combinator: 'and', rules: [] } })
      )
    ).map(row => [row.productId, row.quantity])
  );

/** 在一台设备上改一行的数量（没有就加入），与用户端的加入与改数量相同：按行标识找到那一行，改了再保存。 */
export async function edit(
  { rx, CartItem }: StorefrontDevice,
  who: Identity,
  id: string,
  productId: string,
  quantity: number
): Promise<void> {
  const existing = await firstValueFrom(
    rx.entityManager
      .getRepository(CartItem)
      .findOne({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id as UUID }] } })
  );
  const row = existing ?? rx.entityManager.instantiate(CartItem, { id: id as UUID, userId: who.id, productId });
  row.quantity = quantity;
  await row.save();
}

/** 用户端一轮里的同步：连上远端，先拉取购物车、再推送购物车，最后拉取个人分区；每一步都不该有失败或被拒。 */
export async function round({ rx }: StorefrontDevice): Promise<void> {
  const { syncManager } = rx;
  await rx.connect('supabase');
  expect((await syncManager.pullRepository('public', 'CartItem', { fetchAll: true })).failures).toEqual([]);
  expect(await syncManager.pushRepository('public', 'CartItem')).toMatchObject({ rejected: 0, failures: [] });
  expect((await syncManager.pull({ fetchAll: true })).failures).toEqual([]);
}
