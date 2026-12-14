import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, Identity } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { CollaborationRepository } from '../server/repository.js';
import { registerUsers, startTestDatabase, type TestDatabase } from '../server/test-database.testing.js';
import { OrderBook, type OrderView } from './order-book.js';
import { orderCommandSender } from './order-database.js';
import { MemoryOrderStore } from './order.testing.js';

/**
 * ADMIN-US-284 / ADMIN-US-287 的客户端一半对着真实的订单命令：订单簿经 `orderCommandSender()`（回执与错误的解析与生产相同）把操作
 * 推给临时 PostgreSQL 上的 `admin_order_command()`。PostgREST 由一个按它的做法转发的桩代替：以登录角色与令牌声明执行函数，把错误按
 * SQLSTATE 换成 HTTP 状态；「丢响应」在服务端提交之后才丢。拉取以成员身份按行级安全读订单表（平台的日志同步不在这里，界面与真实的
 * 拉取在三端全栈用例里）。
 */
let db: TestDatabase;
let repository: CollaborationRepository;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('book-admin');
const editor = person('book-editor');
const workspace = { teamId: randomUUID(), appId: 'assets' };

type Row = Record<string, unknown>;

/** 以登录用户执行一条 SQL（与 PostgREST 相同：登录角色加令牌声明，一个请求一个事务）。 */
async function asMember(who: Identity, sql: string, values: unknown[]): Promise<Row[]> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    const result = await client.query(sql, values);
    await client.query('COMMIT');
    return result.rows;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** PostgREST 对数据库错误的 HTTP 状态（只列本用例会遇到的几类）。 */
function postgrestStatus(code: string): number {
  if (code === '42501') return 403;
  if (code === '23503' || code === '23505') return 409;
  if (['40', '53', '54', '55', '57', '58', 'XX'].includes(code.slice(0, 2))) return 500;
  return 400;
}

/** PostgREST 的桩：`rpc(函数, { p_command })` 以登录用户执行；可以让下几次请求在服务端提交之后丢掉响应。 */
class Gateway {
  /** 发出的请求数 */
  calls = 0;
  /** 接下来几次请求在服务端提交之后丢掉响应（与断网、网关超时相同：客户端收不到任何东西） */
  dropAfterCommit = 0;
  readonly client: Pick<SupabaseClient, 'rpc'>;

  constructor(readonly who: Identity) {
    this.client = { rpc: (name: string, args: Row) => this.#rpc(name, args) } as unknown as Pick<SupabaseClient, 'rpc'>;
  }

  async #rpc(name: string, args: Row) {
    if (!/^[a-z_]+$/.test(name)) throw new Error(`unexpected function ${name}`);
    this.calls++;
    const outcome = await asMember(this.who, `SELECT public.${name}(p_command => $1::jsonb) AS result`, [
      JSON.stringify(args['p_command'])
    ]).then(
      rows => ({ data: rows[0]['result'], error: null, status: 200 }),
      (failure: { code?: string; detail?: string; hint?: string; message?: string }) => ({
        data: null,
        error: {
          code: failure.code ?? '',
          details: failure.detail ?? null,
          hint: failure.hint ?? null,
          message: failure.message
        },
        status: postgrestStatus(failure.code ?? '')
      })
    );
    if (this.dropAfterCommit === 0) return outcome;
    this.dropAfterCommit--;
    return { data: null, error: { code: '', details: '', hint: '', message: 'TypeError: fetch failed' }, status: 0 };
  }
}

/** 订单库：本机部分在内存里，拉取以成员身份读服务端的订单表（行级安全照常生效）。 */
class ServerOrderStore extends MemoryOrderStore {
  constructor(readonly member: Identity) {
    super();
  }

  override async pull(): Promise<void> {
    const orders = await asMember(
      this.member,
      'SELECT id::text, number, amount::text, revision, status, note, source, "customerEmail", "placedAt" FROM public.admin_orders WHERE "teamId" = $1 AND "appId" = $2',
      [workspace.teamId, workspace.appId]
    );
    const items = await asMember(
      this.member,
      'SELECT id::text, "orderId"::text, name, "unitPrice"::text, quantity FROM public.admin_order_items WHERE "teamId" = $1 AND "appId" = $2',
      [workspace.teamId, workspace.appId]
    );
    this.orders = orders.map(row => ({
      id: String(row['id']),
      number: String(row['number']),
      amount: Number(row['amount']),
      revision: Number(row['revision']),
      status: row['status'] as OrderView['status'],
      note: (row['note'] as string | null) ?? null,
      source: row['source'] as OrderView['source'],
      customerEmail: (row['customerEmail'] as string | null) ?? null,
      placedAt: (row['placedAt'] as Date).getTime()
    }));
    this.items = items.map(row => ({
      id: String(row['id']),
      orderId: String(row['orderId']),
      name: String(row['name']),
      unitPrice: Number(row['unitPrice']),
      quantity: Number(row['quantity'])
    }));
    this.setPullable(0);
  }
}

/** 没收到响应时自动重试前等多久（毫秒）：次数与缺省相同（两次），间隔缩短，用例不用等几秒 */
const retries = [5, 5];

/** 一名成员的一台设备：订单库、PostgREST 的桩与订单簿。 */
function device(member: Identity) {
  const store = new ServerOrderStore(member);
  const gateway = new Gateway(member);
  const book = new OrderBook({
    store,
    send: orderCommandSender(gateway.client),
    userId: member.id,
    workspace,
    online: () => true,
    retryDelays: retries
  });
  return { store, gateway, book };
}

/** 直接调用订单命令（夹具与「另一名成员」的操作）。 */
async function command(who: Identity, body: Row): Promise<Row> {
  const rows = await asMember(who, 'SELECT public.admin_order_command($1::jsonb) AS receipt', [
    JSON.stringify({ key: randomUUID(), initiator: who.id, ...workspace, ...body })
  ]);
  return rows[0]['receipt'] as Row;
}

/** 一张成员建的、已生效的订单（经订单命令），带两条订单项。 */
async function memberOrder(number: string, amount: number) {
  const id = randomUUID();
  const items = [
    { id: randomUUID(), name: '螺丝', unitPrice: 1.5, quantity: 10 },
    { id: randomUUID(), name: '螺母', unitPrice: 0.5, quantity: 20 }
  ];
  expect(await command(admin, { type: 'create', order: { id, number, amount }, items })).toMatchObject({
    status: 'applied'
  });
  return { id, number, amount, items };
}

/** 服务端此刻的一张订单（金额、修订号）与它的订单项（品名 → 数量）。 */
async function serverOrder(id: string) {
  const {
    rows: [order]
  } = await db.pool.query('SELECT amount::text, revision, status FROM public.admin_orders WHERE id = $1', [id]);
  const { rows: items } = await db.pool.query(
    'SELECT name, quantity FROM public.admin_order_items WHERE "orderId" = $1 ORDER BY name',
    [id]
  );
  return order ? { ...order, items } : undefined;
}

/** 页面上一张订单与云端比较时用的字段（不含本机标记）。 */
const cloudFields = (view: OrderView | undefined) =>
  view && {
    number: view.number,
    amount: view.amount,
    revision: view.revision,
    status: view.status,
    note: view.note,
    source: view.source,
    items: [...view.items].sort((a, b) => a.id.localeCompare(b.id))
  };

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-order-book', poolSize: 8 });
  await registerUsers(db, [admin, editor]);
  repository = new CollaborationRepository(db.pool);
  await repository.initialize({ ...workspace, name: 'orders', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  const id = randomUUID();
  const invite = {
    operationId: randomUUID(),
    type: 'invite',
    id,
    email: editor.email,
    permissions: rolePresets.editor,
    tokenHash: `t-${id}`,
    expiresAt: Date.now() + 3600000,
    expectedVersion: 0
  };
  await repository.operation(admin, workspace.teamId, workspace.appId, invite as Command);
  await repository.operation(editor, workspace.teamId, workspace.appId, {
    operationId: randomUUID(),
    type: 'accept_invite',
    id,
    tokenHash: `t-${id}`
  } as Command);
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('按操作生效（ADMIN-US-284 AC#18）', () => {
  it('改甲的金额、改乙一条订单项的数量、改丙的金额（丙已被管理员删除）：2 个生效、丙被拒（云端已不存在）；第二次推送不重发被拒的；另一名成员拉取之后与服务端相同', async () => {
    const [a, b, c] = [await memberOrder('A-18', 10), await memberOrder('B-18', 20), await memberOrder('C-18', 30)];
    const { book, gateway } = device(editor);
    await book.pull();
    await book.update(a.id, { number: a.number, amount: 40, items: a.items });
    await book.update(b.id, {
      number: b.number,
      amount: b.amount,
      items: [{ ...b.items[0], quantity: 11 }, b.items[1]]
    });
    await book.update(c.id, { number: c.number, amount: 70, items: c.items });
    expect(await command(admin, { type: 'delete', orderId: c.id, baseRevision: 1 })).toMatchObject({
      status: 'applied'
    });
    expect(await book.push()).toEqual({ applied: 2, rejected: 1, unconfirmed: 0, stopped: null });
    expect(book.state.rejected).toEqual([
      {
        id: expect.any(String),
        orderId: c.id,
        number: c.number,
        type: 'update',
        reason: 'not_found',
        message: '云端已不存在这张订单',
        revisable: false
      }
    ]);
    const sent = gateway.calls;
    expect(await book.push()).toEqual({ applied: 0, rejected: 0, unconfirmed: 0, stopped: null });
    expect(gateway.calls).toBe(sent);
    expect(await serverOrder(a.id)).toMatchObject({ amount: '40.00', revision: 2 });
    expect(await serverOrder(b.id)).toMatchObject({
      amount: '20.00',
      revision: 2,
      items: [
        { name: '螺丝', quantity: 11 },
        { name: '螺母', quantity: 20 }
      ]
    });
    expect(await serverOrder(c.id)).toBeUndefined();
    const other = device(admin);
    await other.book.pull();
    await book.pull();
    for (const id of [a.id, b.id]) {
      const pulled = other.book.state.orders.find(order => order.id === id);
      expect(pulled?.marker).toBe('none');
      expect(cloudFields(pulled)).toEqual(cloudFields(book.state.orders.find(order => order.id === id)));
    }
    expect(other.book.state.orders.find(order => order.id === c.id)).toBeUndefined();
  });
});

/** 一张订单与它的订单项在日志里的行数。 */
async function orderLogs(orderId: string): Promise<number> {
  const { rows } = await db.pool.query(
    `SELECT count(*) AS n FROM public.rxdb_change WHERE entity IN ('AdminOrder', 'AdminOrderItem')
       AND ("entityId"::text = $1 OR "entityId"::text IN (SELECT id::text FROM public.admin_order_items WHERE "orderId" = $1::uuid))`,
    [orderId]
  );
  return Number(rows[0].n);
}

describe('响应在服务端提交之后丢失（ADMIN-US-284 AC#17、AC#19）', () => {
  it('只丢了第一次的响应：自动重试以同一个幂等键取回原回执，标记为已生效；服务端只有一份、日志不重复', async () => {
    const { book, gateway } = device(editor);
    await book.pull();
    const orderId = await book.create({
      number: 'N-17',
      amount: 5,
      items: [{ name: '垫圈', unitPrice: 1, quantity: 5 }]
    });
    gateway.dropAfterCommit = 1;
    const sent = gateway.calls;
    expect(await book.push()).toEqual({ applied: 1, rejected: 0, unconfirmed: 0, stopped: null });
    expect(gateway.calls - sent).toBe(2);
    expect(book.state.orders.find(order => order.id === orderId)).toMatchObject({ marker: 'applied' });
    expect(
      (await db.pool.query('SELECT count(*) AS n FROM public.admin_orders WHERE id = $1', [orderId])).rows[0].n
    ).toBe('1');
    // 建单写了两条日志：订单一条、订单项一条；重试没有多写
    expect(await orderLogs(orderId)).toBe(2);
  });

  it('首次发送与自动重试都丢了响应：操作标为结果待确认（不是只在此设备、也不是已生效）；另一名成员已经拉得到；再推送先以同一个幂等键核对，不重复生效，标记变为已生效', async () => {
    const { book, gateway } = device(editor);
    await book.pull();
    const orderId = await book.create({
      number: 'N-19',
      amount: 12,
      items: [{ name: '垫片', unitPrice: 3, quantity: 4 }]
    });
    gateway.dropAfterCommit = 1 + retries.length;
    const sent = gateway.calls;
    expect(await book.push()).toEqual({ applied: 0, rejected: 0, unconfirmed: 1, stopped: 'network' });
    expect(gateway.calls - sent).toBe(1 + retries.length);
    expect(book.state.orders.find(order => order.id === orderId)).toMatchObject({ marker: 'unconfirmed' });
    expect(book.state).toMatchObject({ unconfirmed: 1, unpushed: 0 });
    const other = device(admin);
    await other.book.pull();
    expect(other.book.state.orders.find(order => order.id === orderId)).toMatchObject({ number: 'N-19', amount: 12 });
    // 建单写了两条日志：订单一条、订单项一条
    const before = await orderLogs(orderId);
    expect(before).toBe(2);
    expect(await book.push()).toEqual({ applied: 1, rejected: 0, unconfirmed: 0, stopped: null });
    expect(await orderLogs(orderId)).toBe(before);
    expect(
      (await db.pool.query('SELECT count(*) AS n FROM public.admin_orders WHERE id = $1', [orderId])).rows[0].n
    ).toBe('1');
    expect(await serverOrder(orderId)).toMatchObject({
      amount: '12.00',
      revision: 1,
      items: [{ name: '垫片', quantity: 4 }]
    });
    expect(book.state.orders.find(order => order.id === orderId)).toMatchObject({ marker: 'applied' });
    expect(book.state).toMatchObject({ unconfirmed: 0, unpushed: 0 });
  });
});

describe('用户订单的规则在客户端（ADMIN-US-287 AC#5）', () => {
  it('已确认的用户订单：本机删除、改明细与金额、把状态改回待处理，各自推送，都被拒（state、invalid、invalid）并写明原因，进被拒清单，订单回到云端的状态；已确认的成员建的订单改明细与金额、把状态改回待处理、删除各自推送都生效', async () => {
    const customer = randomUUID();
    const orderId = randomUUID();
    await db.pool.query(
      `INSERT INTO public.admin_orders (id, "teamId", "appId", number, amount, status, source, "customerId", "customerEmail")
       VALUES ($1, $2, $3, 'U-5', 12, 'confirmed', 'customer', $4, 'c***@example.test')`,
      [orderId, workspace.teamId, workspace.appId, customer]
    );
    await db.pool.query(
      `INSERT INTO public.admin_order_items (id, "teamId", "appId", "orderId", name, "unitPrice", quantity)
       VALUES (gen_random_uuid(), $1, $2, $3, '台灯', 5, 2), (gen_random_uuid(), $1, $2, $3, '灯泡', 1, 2)`,
      [workspace.teamId, workspace.appId, orderId]
    );
    await db.pool.query('SELECT admin_private.order_changed($1)', [orderId]);
    // 成员建的订单同样是已确认的：它不受用户订单的规则约束（ADMIN-US-287）
    const member = await memberOrder('M-5', 25);
    expect(await command(admin, { type: 'confirm', orderId: member.id })).toMatchObject({ status: 'applied' });
    const { book } = device(editor);
    await book.pull();
    const cloud = book.state.orders.find(order => order.id === orderId);
    expect(cloud).toMatchObject({ status: 'confirmed', source: 'customer', marker: 'none' });
    const before = await serverOrder(orderId);
    await book.remove(orderId);
    expect(await book.push()).toMatchObject({ applied: 0, rejected: 1, stopped: null });
    await book.update(orderId, {
      number: cloud!.number,
      amount: 99,
      items: cloud!.items.map((line, index) => (index === 0 ? { ...line, quantity: line.quantity + 1 } : line))
    });
    expect(await book.push()).toMatchObject({ applied: 0, rejected: 1, stopped: null });
    // 绕过界面：页面没有改状态的入口，经订单簿的改单记下一个只改状态的操作
    await book.update(orderId, {
      number: cloud!.number,
      amount: cloud!.amount,
      items: cloud!.items,
      status: 'pending'
    });
    expect(book.state.orders.find(order => order.id === orderId)).toMatchObject({
      status: 'pending',
      marker: 'unpushed'
    });
    expect(await book.push()).toMatchObject({ applied: 0, rejected: 1, stopped: null });
    expect(book.state.rejected.map(({ type, reason, message }) => ({ type, reason, message }))).toEqual([
      { type: 'delete', reason: 'state', message: '用户下的订单只有已取消的才能删除' },
      { type: 'update', reason: 'invalid', message: '用户下的订单明细与金额不可改' },
      { type: 'update', reason: 'invalid', message: '用户下的订单明细与金额不可改' }
    ]);
    expect(book.state.orders.find(order => order.id === orderId)).toMatchObject({ marker: 'none' });
    expect(cloudFields(book.state.orders.find(order => order.id === orderId))).toEqual(cloudFields(cloud));
    expect(await serverOrder(orderId)).toEqual(before);
    await book.update(member.id, {
      number: member.number,
      amount: 30,
      items: [{ ...member.items[0], quantity: 12 }]
    });
    expect(await book.push()).toMatchObject({ applied: 1, rejected: 0, stopped: null });
    expect(await serverOrder(member.id)).toMatchObject({
      amount: '30.00',
      status: 'confirmed',
      items: [{ name: '螺丝', quantity: 12 }]
    });
    await book.update(member.id, {
      number: member.number,
      amount: 30,
      items: [{ ...member.items[0], quantity: 12 }],
      status: 'pending'
    });
    expect(await book.push()).toMatchObject({ applied: 1, rejected: 0, stopped: null });
    expect(await serverOrder(member.id)).toMatchObject({ amount: '30.00', status: 'pending', revision: 4 });
    expect(book.state.rejected).toHaveLength(3);
    await book.pull();
    expect(book.state.orders.find(order => order.id === member.id)).toMatchObject({
      status: 'pending',
      revision: 4,
      marker: 'none'
    });
    await book.remove(member.id);
    expect(await book.push()).toMatchObject({ applied: 1, rejected: 0, stopped: null });
    expect(await serverOrder(member.id)).toBeUndefined();
  });
});
