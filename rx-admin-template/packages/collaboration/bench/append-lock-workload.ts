import { createHash, randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import pg from 'pg';
import { diffRecords } from '../src/changes.js';
import { taskCommit } from '../src/commit.testing.js';
import type { Command, Identity, Records, Value } from '../src/model.js';
import { CollaborationRepository } from '../src/server/repository.js';
import type { AdminOnlyCommand } from '../src/server/team-rules.js';
import type { TestDatabase } from '../src/server/test-database.testing.js';
import { newOp, type OpRecord, type Role } from './append-lock-stats.js';
import { ActorRoute } from './platform-route.js';

/**
 * 全库咨询锁基准的负载：被测的产品入口、各角色的一轮与发布者。入口与载荷都照对应的集成用例写，以 PostgREST 的事务形态扮演登录用户
 * （开事务、切到 authenticated、写入令牌声明、执行、提交）。
 */

/** 一个登录账号与它的购物车密钥（成员没有购物车，密钥为空串）。 */
export interface Account {
  readonly who: Identity;
  readonly key: string;
}

/** 一个工作台的作用域。 */
export interface Workspace {
  readonly teamId: string;
  readonly appId: string;
}

/** 基准用的一次性栈：库、部署的工作台、商品与各角色的账号。 */
export interface Stack {
  readonly db: TestDatabase;
  readonly admin: Identity;
  readonly workspace: Workspace;
  /** 结算与购物车用的商品与售价（发布者不改它们，结算提交的单价一直有效）。 */
  readonly stable: readonly { id: string; price: number }[];
  /** 发布者轮流改价的公开商品。 */
  readonly published: readonly string[];
  /** 每次合并改几件商品的售价。 */
  readonly publishItems: number;
  readonly accounts: Record<Role, Account[]>;
  /** 日志锁在 `pg_locks` 里的 classid 与 objid（文本，查询时转成 oid）。 */
  readonly lockKey: readonly [string, string];
  /** 发布者已经合并的次数（跨档累计，决定下一次改哪几件商品）。 */
  publishRound: number;
}

/** 一条被测连接此刻在途的操作。 */
export interface Slot {
  current: OpRecord | null;
}

/** 以登录用户执行事务的会话：专用连接与开事务、切角色、写令牌声明的那一段语句。 */
export interface Session {
  readonly client: pg.Client;
  readonly prelude: string;
}

/** 推送购物车的一方：会话、账号、客户端标识与已用到的本地序号（日志的 `localId`）。 */
export interface Pusher extends Session {
  readonly account: Account;
  readonly clientId: string;
  localId: number;
}

/** 一个并发客户端：连接的 `application_name` 是 `name`，采样据此归属。 */
export interface Worker extends Slot, Pusher {
  readonly name: string;
  readonly role: Role;
  step: number;
}

/** 发布者的一条连接（分支与合并预览一条、合并一条，采样时分开归属）；`statements` 是在途期间发出的语句。 */
export interface PublisherSlot extends Slot {
  readonly name: string;
  readonly pool: pg.Pool;
  /** 这条连接上的平台路线：上移命令经平台入口、Admin 专属命令经仓储，都用这条连接（ADMIN-US-290 阶段 E2）。 */
  readonly route: ActorRoute;
  readonly statements: string[];
}

/** 一档运行中的状态：是否在测量窗里、是否该停、采样是否继续，以及测量窗里开始的操作。 */
export interface Window {
  measuring: boolean;
  stopping: boolean;
  sampling: boolean;
  readonly ops: OpRecord[];
  /** 每种错误码第一次出现时的错误原文（排查用）。 */
  readonly errorMessages: Map<string, string>;
  /** 测量窗里开始的每次成功的合并：一共几条语句、写主干记录那一句在第几条（从 0 数）。 */
  readonly merges: { statements: number; sharedWrite: number }[];
}

/** 新建一档的运行状态。 */
export function newWindow(): Window {
  return { measuring: false, stopping: false, sampling: true, ops: [], errorMessages: new Map(), merges: [] };
}

/** 产品入口按规则拒绝（回执不是 applied）。 */
class Rejected extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 一个新的邮箱已验证的账号。 */
export const person = (name: string): Identity => ({
  id: randomUUID(),
  email: `${name}-${randomUUID().slice(0, 8)}@example.test`,
  verified: true
});

/** 错误码：产品的拒绝原因、数据库的 SQLSTATE 或协作引擎的错误码，都没有时取消息开头。 */
function codeOf(error: unknown): string {
  if (error instanceof Rejected) return error.code;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return typeof code === 'string' ? code : String(message).slice(0, 80);
}

/** 开事务、切到 authenticated、写入令牌声明（PostgREST 的做法），一次往返。 */
export function preludeOf(client: pg.Client, who: Identity): string {
  const claims = client.escapeLiteral(JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }));
  const sub = client.escapeLiteral(who.id);
  return `BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', ${claims}, true), set_config('request.jwt.claim.sub', ${sub}, true)`;
}

/** 以登录用户执行一条语句并提交，失败时回滚并抛出。 */
export async function asUser(session: Session, sql: string, values: unknown[]): Promise<Record<string, unknown>[]> {
  try {
    await session.client.query(session.prelude);
    const { rows } = await session.client.query<Record<string, unknown>>(sql, values);
    await session.client.query('COMMIT');
    return rows;
  } catch (error) {
    await session.client.query('ROLLBACK');
    throw error;
  }
}

/** 计时执行一个操作：在途期间登记在连接上（采样据此归属），测量窗里开始的记入结果；失败记下错误码，不重试。 */
export async function timed<T>(
  slot: Slot,
  window: Window,
  type: string,
  work: () => Promise<T>
): Promise<{ ok: true; value: T } | { ok: false }> {
  const op = newOp(type, performance.now());
  const measured = window.measuring;
  slot.current = op;
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    op.error = codeOf(error);
    if (!window.errorMessages.has(op.error)) window.errorMessages.set(op.error, String(error));
    return { ok: false };
  } finally {
    op.end = performance.now();
    slot.current = null;
    if (measured) window.ops.push(op);
  }
}

// ── 购物车、结算与订单 ────────────────────────────────────────────────────────

/** 购物车行标识：由账号自己的购物车密钥与商品派生（与用户端相同）。 */
export const cartRowId = (key: string, productId: string) => {
  const hex = createHash('sha256').update(`${key}:${productId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

/** 一批购物车改动（与用户端同一种形状）。 */
interface CartBatch {
  inserts?: { id: string; productId: string; quantity: number }[];
  updates?: { id: string; quantity: number }[];
  deletes?: string[];
}

/** 推送入口的四个参数（`p_upserts`、`p_deletes`、`p_changes`、`p_updates`），与 `storefront-cart.integration.spec.ts` 相同。 */
function cartPayload(pusher: Pusher, batch: CartBatch): string[] {
  const who = pusher.account.who;
  const at = new Date().toISOString();
  const table = 'storefront_cart_items';
  const change = (entityId: string, type: string, extra: Record<string, unknown>) => ({
    namespace: 'public',
    entity: 'CartItem',
    schema: 'public',
    table,
    entityId,
    type,
    branchId: 'main',
    clientId: pusher.clientId,
    localId: ++pusher.localId,
    createdAt: at,
    updatedAt: at,
    ...extra
  });
  const owned = { userId: who.id, createdAt: at, updatedAt: at, createdBy: who.id, updatedBy: who.id };
  const inserts = (batch.inserts ?? []).map(item => ({ ...item, ...owned }));
  const updates = (batch.updates ?? []).map(item => ({ ...item, updatedAt: at, updatedBy: who.id }));
  const deletes = batch.deletes ?? [];
  // 删除的前快照带分区列：行已经不在服务端时（空删除），平台按它给日志定分区
  const deleted = { userId: who.id, quantity: 1, rx_bucket: `user:${who.id}` };
  const changes = [
    ...inserts.map(item => change(item.id, 'INSERT', { patch: item, inversePatch: null })),
    ...updates.map(item => change(item.id, 'UPDATE', { patch: item, inversePatch: { quantity: 1 } })),
    ...deletes.map(id => change(id, 'DELETE', { patch: null, inversePatch: deleted }))
  ];
  return [
    JSON.stringify(inserts.length ? [{ schema: 'public', table, data: inserts }] : []),
    JSON.stringify(deletes.length ? [{ schema: 'public', table, ids: deletes }] : []),
    JSON.stringify(changes),
    JSON.stringify(updates.length ? [{ schema: 'public', table, data: updates }] : [])
  ];
}

/** 经平台的推送入口推一批购物车改动（`p_skip_sync = true`、`p_receipts = true`）；任何一条被拒都算这次推送失败。 */
export async function pushCart(pusher: Pusher, batch: CartBatch): Promise<void> {
  const [row] = await asUser(
    pusher,
    'SELECT public.rx_mutations($1::jsonb, $2::jsonb, $3::jsonb, true, $4::jsonb, true) AS r',
    cartPayload(pusher, batch)
  );
  const receipts = (row['r'] as { entity_results: Record<string, unknown>[] }).entity_results;
  const rejected = receipts.find(receipt => receipt['status'] !== 'applied');
  if (rejected) throw new Rejected(`cart-${String(rejected['code'])}`);
}

/** 执行一条返回回执的产品命令；回执不是 applied 时按拒绝原因抛出。 */
async function command(session: Session, sql: string, body: Record<string, unknown>): Promise<void> {
  const [row] = await asUser(session, sql, [JSON.stringify(body)]);
  const receipt = row['receipt'] as Record<string, unknown>;
  if (receipt['status'] !== 'applied') throw new Rejected(`${String(receipt['status'])}-${String(receipt['reason'])}`);
}

/** 购物车客户端第 `step` 次推送的改动：改两行的数量为主，每五次里删第三行、下一次再加回来。 */
function cartBatch(worker: Worker, stack: Stack, step: number): CartBatch {
  const [first, second, third] = stack.stable.slice(0, 3).map(product => ({
    id: cartRowId(worker.account.key, product.id),
    productId: product.id
  }));
  if (step % 5 === 3) return { deletes: [third.id] };
  if (step % 5 === 4) return { inserts: [{ ...third, quantity: 1 }] };
  return { updates: [{ id: (step % 2 ? second : first).id, quantity: (step % 9) + 1 }] };
}

async function cartCycle(stack: Stack, worker: Worker, window: Window): Promise<void> {
  const batch = cartBatch(worker, stack, worker.step++);
  await timed(worker, window, 'cart', () => pushCart(worker, batch));
}

/** 结算一轮：推购物车加两件、下单（单价取当前的公开售价）、取消；前一步失败就不做后面的。 */
async function checkoutCycle(stack: Stack, worker: Worker, window: Window): Promise<void> {
  const step = worker.step++;
  const items = [0, 1].map(offset => stack.stable[(step * 2 + offset) % stack.stable.length]);
  const inserts = items.map(item => ({ id: cartRowId(worker.account.key, item.id), productId: item.id, quantity: 1 }));
  if (!(await timed(worker, window, 'cart', () => pushCart(worker, { inserts }))).ok) return;
  const initiator = worker.account.who.id;
  const orderId = randomUUID();
  const lines = items.map(item => ({ productId: item.id, quantity: 1, unitPrice: item.price }));
  const placeSql = 'SELECT public.storefront_place_order($1::jsonb) AS receipt';
  const place = () => command(worker, placeSql, { id: orderId, initiator, items: lines });
  if (!(await timed(worker, window, 'checkout', place)).ok) return;
  const cancelSql = 'SELECT public.storefront_cancel_order($1::jsonb) AS receipt';
  await timed(worker, window, 'cancel', () => command(worker, cancelSql, { key: randomUUID(), initiator, orderId }));
}

/** 成员建一张订单（两个订单项，金额与明细相符）。 */
async function orderCycle(stack: Stack, worker: Worker, window: Window): Promise<void> {
  const id = randomUUID();
  const body = {
    key: randomUUID(),
    initiator: worker.account.who.id,
    type: 'create',
    ...stack.workspace,
    order: { id, number: `B-${id.slice(0, 8)}`, amount: 25 },
    items: [
      { id: randomUUID(), name: '螺丝', unitPrice: 1.5, quantity: 10 },
      { id: randomUUID(), name: '螺母', unitPrice: 0.5, quantity: 20 }
    ]
  };
  const orderSql = 'SELECT public.admin_order_command($1::jsonb) AS receipt';
  await timed(worker, window, 'order', () => command(worker, orderSql, body));
}

/** 各角色的一轮。 */
export const cycles: Record<Role, (stack: Stack, worker: Worker, window: Window) => Promise<void>> = {
  cart: cartCycle,
  checkout: checkoutCycle,
  order: orderCycle
};

// ── 发布：经协作引擎的真实命令 ────────────────────────────────────────────────

/** 以 `actor` 经 Admin 自己的命令入口（仓储）执行一条 Admin 专属命令；上移命令改用 {@link ActorRoute.operation}（平台路线）。 */
export const operation = (
  repository: CollaborationRepository,
  actor: Identity,
  workspace: Workspace,
  data: Record<string, unknown>
) =>
  repository.operation(actor, workspace.teamId, workspace.appId, {
    operationId: randomUUID(),
    ...data
  } as AdminOnlyCommand);

/** 合并需要的三个标识。 */
export interface Prepared {
  prId: string;
  candidateId: string;
  expectedSource: string;
  expectedTarget: string;
}

/**
 * 在分支上改主干记录、推送、建变更请求、送审并生成合并预览（同 `catalog-publish.integration.spec.ts` 的 prepare）。分支经 Admin 的命令入口，
 * 其余五条是上移命令，经 `route` 的平台路线；变更请求的修订号读平台（建变更请求之后一次、转待审核之后用它的结果），与浏览器一样。
 */
export async function prepare(
  route: ActorRoute,
  stack: Pick<Stack, 'admin' | 'workspace'>,
  edit: (records: Records) => Records
): Promise<Prepared> {
  const { workspace, admin } = stack;
  const scope = [workspace.teamId, workspace.appId];
  const { rows } = await route.pool.query<{ record_id: string; entity: string; fields: Record<string, Value> }>(
    'SELECT entity_id AS record_id, entity, fields FROM rx_team.records WHERE team_id = $1 AND app_id = $2',
    scope
  );
  const heads = await route.pool.query<{ head: string }>(
    "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    scope
  );
  const records: Records = Object.fromEntries(
    rows.map(row => [row.record_id, { entity: row.entity, fields: row.fields }])
  );
  const head = heads.rows[0].head;
  const changes = diffRecords(records, edit(structuredClone(records)), () => 'catalog');
  const id = `bench-${randomUUID().slice(0, 8)}`;
  const op = (data: Record<string, unknown>) =>
    route.operation(admin, workspace, { operationId: randomUUID(), ...data } as Command);
  await op({ type: 'task', id, name: id, expectedHead: head });
  const commit = taskCommit({ id: `${id}-c1`, parent: head, authorId: admin.id, message: id, changes });
  await op({ type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] });
  await op({ type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  const { revision } = await route.pullOf(admin, workspace, id);
  const review = await op({ type: 'pr_state', prId: id, status: 'review', expectedRevision: revision });
  const candidate = await op({
    type: 'candidate',
    prId: id,
    expectedRevision: Number(review['revision']),
    resolutions: []
  });
  return { prId: id, candidateId: String(candidate['candidateId']), expectedSource: `${id}-c1`, expectedTarget: head };
}

/** 发布者第 `round` 次合并改的商品：轮流取 `publishItems` 件，售价各加一（到 1000 回到 1），每次都真的改到公开字段。 */
function bumpPrices(stack: Stack, round: number) {
  return (records: Records): Records => {
    for (let index = 0; index < stack.publishItems; index++) {
      const id = stack.published[(round * stack.publishItems + index) % stack.published.length];
      records[id].fields['price'] = (Number(records[id].fields['price']) % 1000) + 1;
    }
    return records;
  };
}

/** 包一层连接的 `query`：连接上有在途的操作时记下语句正文。 */
function recordStatements(client: pg.PoolClient, slot: PublisherSlot): void {
  const query = client.query.bind(client) as (...args: unknown[]) => unknown;
  const textOf = (value: unknown) => (typeof value === 'string' ? value : String((value as { text?: unknown }).text));
  client.query = ((...args: unknown[]) => {
    if (slot.current) slot.statements.push(textOf(args[0]));
    return query(...args);
  }) as typeof client.query;
}

/** 发布者的一条连接：专用连接池（一条连接），`application_name` 供采样归属；在途期间记下发出的每条语句。 */
export function publisherSlot(stack: Stack, name: string): PublisherSlot {
  const pool = new pg.Pool({ ...stack.db.connection, user: 'postgres', max: 1, application_name: name });
  const repository = new CollaborationRepository(pool);
  const slot: PublisherSlot = {
    name,
    pool,
    route: new ActorRoute(pool, repository),
    current: null,
    statements: []
  };
  pool.on('error', () => undefined);
  pool.on('connect', client => recordStatements(client, slot));
  return slot;
}

/** 合并一次；测量窗里开始且成功的，记下语句条数与写主干记录那一句的位置。 */
async function publish(stack: Stack, merge: PublisherSlot, window: Window, prepared: Prepared): Promise<void> {
  const measured = window.measuring;
  merge.statements.length = 0;
  const merged = await timed(merge, window, 'publish', () =>
    merge.route.operation(stack.admin, stack.workspace, { type: 'merge', operationId: randomUUID(), ...prepared })
  );
  if (!merged.ok || !measured) return;
  // 阶段 C 起主干记录由平台的合并写进 rx_team.records（ADMIN-US-290）
  const sharedWrite = merge.statements.findIndex(text => text.includes('INSERT INTO rx_team.records'));
  window.merges.push({ statements: merge.statements.length, sharedWrite });
}

/** 发布者：按节奏准备并合并，直到该停；相邻两次开始的间隔至少 `intervalMs`。 */
export async function publishLoop(
  stack: Stack,
  slots: { prep: PublisherSlot; merge: PublisherSlot },
  window: Window,
  intervalMs: number
): Promise<void> {
  const { prep, merge } = slots;
  while (!window.stopping) {
    const started = performance.now();
    const edit = bumpPrices(stack, stack.publishRound++);
    const prepared = await timed(prep, window, 'publish-prep', () => prepare(prep.route, stack, edit));
    if (prepared.ok) await publish(stack, merge, window, prepared.value);
    while (!window.stopping && performance.now() < started + intervalMs) await sleep(20);
  }
}
