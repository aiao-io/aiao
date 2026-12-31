import { junctionEntityId } from '@aiao/rx';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { CollaborationRepository } from './repository.js';
import { readShopMigrations, shopApplication, withShop } from './shop-application.testing.js';
import { cartPayload, logLock, pushCart, queuedBehind } from './storefront-cart.testing.js';
import { joinTeam } from './team-members.testing.js';
import {
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';

/**
 * ADMIN-US-285 / ADMIN-US-286 的服务端：购物车直写在个人分区（迁移 202612130285），下单与取消是服务端命令、订单副本回到个人分区
 * （202612130286）。购物车在用户端经平台的推送入口写入（`rx_mutations` 以调用者身份执行，行级安全与触发器照常生效），这里以
 * PostgREST 的身份直接写表，裁决相同。界面与自动同步在用户端的全栈用例里。
 */
let db: TestDatabase;
let repository: CollaborationRepository;

const person = (name: string): Identity => ({
  id: randomUUID(),
  email: `${name}-${randomUUID().slice(0, 6)}@example.test`,
  verified: true
});
const admin = person('shop-admin');
const editor = person('shop-editor');
const reader = person('shop-reader');
const alice = person('shop-alice');
const bob = person('shop-bob');
const unverified = person('shop-unverified');
const workspace = { teamId: `0${randomUUID().slice(1)}`, appId: 'assets' };
const products = { lamp: randomUUID(), bulb: randomUUID(), hidden: randomUUID() };

type Outcome = { rows: Record<string, unknown>[]; count: number } | { error: string; detail?: string; code?: string };
async function as(who: Identity | 'anon', sql: string, values: unknown[] = []): Promise<Outcome> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    if (who === 'anon') await client.query('SET LOCAL ROLE anon');
    else {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
    }
    try {
      const result = await client.query(sql, values);
      await client.query('COMMIT');
      return { rows: result.rows, count: result.rowCount ?? 0 };
    } catch (error) {
      await client.query('ROLLBACK');
      const failure = error as Error & { detail?: string; code?: string };
      return { error: failure.message, detail: failure.detail, code: failure.code };
    }
  } finally {
    client.release();
  }
}
const rows = (outcome: Outcome) => ('rows' in outcome ? outcome.rows : []);
const keyOf = async (who: Identity) =>
  String(rows(await as(who, 'SELECT public.storefront_cart_key() AS key'))[0]['key']);
/** 购物车行标识：由账号自己的购物车密钥与商品派生（与用户端的算法相同：SHA-256 的前 16 字节按 UUID 写出）。 */
const cartRowId = (key: string, productId: string) => {
  const hex = createHash('sha256').update(`${key}:${productId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
const addToCart = async (who: Identity, productId: string, quantity: number) =>
  as(
    who,
    `INSERT INTO public.storefront_cart_items (id, "userId", "productId", quantity, "createdBy", "updatedBy")
     VALUES ($1, $2::uuid, $3, $4, $5, $5)
     ON CONFLICT (id) DO UPDATE SET quantity = EXCLUDED.quantity, "updatedBy" = EXCLUDED."updatedBy" RETURNING id`,
    [cartRowId(await keyOf(who), productId), who.id, productId, quantity, who.id]
  );
const cartOf = async (who: Identity) =>
  (
    await db.pool.query(
      'SELECT "productId"::text, quantity FROM public.storefront_cart_items WHERE "userId" = $1 ORDER BY 1',
      [who.id]
    )
  ).rows;
const place = (
  who: Identity | 'anon',
  items: { productId: string; quantity: number; unitPrice: number }[],
  id = randomUUID(),
  initiator?: string
) =>
  as(who, 'SELECT public.storefront_place_order($1::jsonb) AS receipt', [
    JSON.stringify({ id, initiator: initiator ?? (who === 'anon' ? null : who.id), items })
  ]);
const receipt = (outcome: Outcome) => rows(outcome)[0]?.['receipt'] as Record<string, unknown> | undefined;
const myOrders = async (who: Identity) =>
  rows(
    await as(
      who,
      'SELECT id::text, number, amount::text, status, note, items FROM public.storefront_my_orders ORDER BY "placedAt", id'
    )
  );
const orderCount = async () =>
  Number((await db.pool.query("SELECT count(*) AS n FROM public.admin_orders WHERE source = 'customer'")).rows[0].n);
/** 以迁移所有者在部署的工作台主干（平台的 `rx_team.records`，ADMIN-US-290 阶段 C）上放一条商品（触发器发布公开的那些）。 */
async function putProduct(id: string, fields: Record<string, unknown>) {
  await db.pool.query(
    `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
     VALUES ($1, $2, 'catalog', 'CatalogItem', $3, $4)
     ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
    [workspace.teamId, workspace.appId, id, JSON.stringify(fields)]
  );
}
const orderCommand = (who: Identity, body: Record<string, unknown>) =>
  as(who, 'SELECT public.admin_order_command($1::jsonb) AS receipt', [
    JSON.stringify({ key: randomUUID(), initiator: who.id, ...workspace, ...body })
  ]);
const cancel = (who: Identity, orderId: string, key = randomUUID(), initiator = who.id) =>
  as(who, 'SELECT public.storefront_cancel_order($1::jsonb) AS receipt', [JSON.stringify({ key, initiator, orderId })]);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
/** 以迁移所有者开一个连接（独立于连接池：停在提交之前的事务不占池）。 */
async function ownerClient(): Promise<pg.Client> {
  const client = new pg.Client({ ...db.connection, user: 'postgres' });
  await client.connect();
  return client;
}
/** 在途的命令：以登录用户开一个事务执行一条命令，停在提交之前；`commit()` 之后才对别人可见。 */
async function inFlight(who: Identity) {
  const client = await ownerClient();
  await client.query('BEGIN');
  await client.query('SET LOCAL ROLE authenticated');
  await client.query(
    "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
    [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
  );
  return {
    receipt: async (sql: string, body: Record<string, unknown>) =>
      (await client.query(sql, [JSON.stringify(body)])).rows[0]['receipt'] as Record<string, unknown>,
    commit: async () => {
      await client.query('COMMIT');
      await client.end();
    }
  };
}
/** 以迁移所有者重跑一个迁移文件；任何一次等锁 2 秒就失败（重跑不该等在途事务持有的锁），返回 'rerun' 或错误码。 */
async function rerunWithoutWaiting(name: string): Promise<string> {
  const migration = (await readShopMigrations()).find(file => file.name === name);
  if (!migration) throw new Error(`no migration ${name}`);
  const client = await ownerClient();
  try {
    await client.query("SET lock_timeout = '2s'");
    await client.query(migration.sql);
    return 'rerun';
  } catch (error) {
    return String((error as { code?: string }).code);
  } finally {
    await client.end();
  }
}
/** 一个新的普通用户（邮箱已验证）。 */
async function shopper(name: string): Promise<Identity> {
  const who = person(name);
  await registerUsers(db, [who]);
  return who;
}
const placeSql = 'SELECT public.storefront_place_order($1::jsonb) AS receipt';
const cancelSql = 'SELECT public.storefront_cancel_order($1::jsonb) AS receipt';
const bulbLine = [{ productId: products.bulb, quantity: 1, unitPrice: 5 }];

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-storefront', poolSize: 8, installOptions: withShop });
  await registerUsers(
    db,
    [admin, editor, reader, alice, bob].map(who => ({ ...who, verified: true }))
  );
  await registerUsers(db, [{ ...unverified, verified: false }]);
  repository = new CollaborationRepository(db.pool);
  await repository.initialize({ ...workspace, name: 'shop', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  for (const [who, role] of [
    [editor, 'editor'],
    [reader, 'viewer']
  ] as const) {
    // 经平台的邀请与接受 RPC 加入（ADMIN-US-290 阶段 M）
    await joinTeam(db.pool, workspace.teamId, admin, who, rolePresets[role]);
  }
  await putProduct(products.lamp, { name: '台灯', category: '家居', price: 99, cost: 40, visibility: 'public' });
  await putProduct(products.bulb, { name: '灯泡', category: '家居', price: 5, visibility: 'public' });
  await putProduct(products.hidden, { name: '样品', category: '家居', price: 1, visibility: 'internal' });
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('购物车（ADMIN-US-285）', () => {
  it('本人加入、改数量、移除：行落在本人的个人分区、记在本人名下（AC#2）；同一件商品只有一行', async () => {
    expect(await addToCart(alice, products.lamp, 1)).toHaveProperty('rows');
    expect(await addToCart(alice, products.lamp, 3)).toHaveProperty('rows');
    expect(await addToCart(alice, products.bulb, 1)).toHaveProperty('rows');
    const { rows: stored } = await db.pool.query(
      'SELECT rx_bucket, "updatedBy", "userId"::text FROM public.storefront_cart_items WHERE "userId" = $1',
      [alice.id]
    );
    expect(stored.every(row => row['rx_bucket'] === `user:${alice.id}` && row['updatedBy'] === alice.id)).toBe(true);
    expect(await cartOf(alice)).toEqual(
      [
        { productId: products.lamp, quantity: 3 },
        { productId: products.bulb, quantity: 1 }
      ].sort((a, b) => a.productId.localeCompare(b.productId))
    );
    await as(alice, 'DELETE FROM public.storefront_cart_items WHERE "productId" = $1', [products.bulb]);
    expect(await cartOf(alice)).toEqual([{ productId: products.lamp, quantity: 3 }]);
  });

  it('B 读写不到 A 的购物车、读不到 A 的个人分区的日志与快照；成员同样读不到（AC#8、AC#11）', async () => {
    for (const who of [bob, admin, reader]) {
      expect(rows(await as(who, 'SELECT * FROM public.storefront_cart_items WHERE "userId" = $1', [alice.id]))).toEqual(
        []
      );
      const update = await as(who, 'UPDATE public.storefront_cart_items SET quantity = 9 WHERE "userId" = $1', [
        alice.id
      ]);
      expect('count' in update ? update.count : 0).toBe(0);
      const forged = await as(
        who,
        `INSERT INTO public.storefront_cart_items (id, "userId", "productId", quantity, "createdBy", "updatedBy") VALUES (gen_random_uuid(), $1, $2, 1, $3, $3)`,
        [alice.id, products.bulb, who.id]
      );
      expect(forged).toHaveProperty('error');
      const pull = await as(who, "SELECT * FROM public.rx_pull_bucket_changes(0, 100, 'public', 'CartItem', $1)", [
        `user:${alice.id}`
      ]);
      expect('error' in pull ? pull.error : '').toContain('not authorized');
    }
    expect(await cartOf(alice)).toEqual([{ productId: products.lamp, quantity: 3 }]);
  });

  it('访客与邮箱未验证的账号写购物车被拒；授权函数对访客拒绝执行、对邮箱未验证的账号不交出个人分区（AC#10）', async () => {
    const anon = await as(
      'anon',
      `INSERT INTO public.storefront_cart_items (id, "userId", "productId", quantity) VALUES (gen_random_uuid(), gen_random_uuid(), $1, 1)`,
      [products.lamp]
    );
    expect(anon).toHaveProperty('error');
    const own = await as(
      unverified,
      `INSERT INTO public.storefront_cart_items (id, "userId", "productId", quantity, "createdBy", "updatedBy") VALUES (gen_random_uuid(), $1, $2, 1, $1::text, $1::text)`,
      [unverified.id, products.lamp]
    );
    expect(own).toHaveProperty('error');
    expect(await as('anon', 'SELECT * FROM public.rx_caller_grants()')).toHaveProperty('error');
    expect(rows(await as(unverified, 'SELECT scope FROM public.rx_caller_grants()'))).toEqual([]);
    expect(rows(await as(alice, 'SELECT scope FROM public.rx_caller_grants()'))).toEqual([
      { scope: `user:${alice.id}` }
    ]);
    expect(await as(unverified, 'SELECT public.storefront_cart_key()')).toHaveProperty('error');
  });

  it('行数与单行数量的上限、写入频率的上限：超出的改动以权限错误按记录拒绝，其余内容不变（AC#7、AC#18）', async () => {
    await db.pool.query(
      'UPDATE admin_private.cart_limits SET max_rows = 2, max_quantity = 5, max_writes_per_minute = 3'
    );
    try {
      const shopper = person('shop-limits');
      await registerUsers(db, [shopper]);
      // 把写入计数钉在一个时间窗里（窗口起点放在一小时之后）：下面数到的几次写入跨过整分钟也不会重新计数
      await db.pool.query(
        `INSERT INTO admin_private.cart_writes (user_id, window_start, writes)
         VALUES ($1, date_trunc('minute', now()) + interval '1 hour', 0)`,
        [shopper.id]
      );
      expect(await addToCart(shopper, products.lamp, 1)).toHaveProperty('rows');
      expect(await addToCart(shopper, products.bulb, 1)).toHaveProperty('rows');
      expect(await addToCart(shopper, products.hidden, 1)).toMatchObject({ code: '42501', detail: 'cart-rows' });
      expect(await addToCart(shopper, products.lamp, 6)).toMatchObject({ code: '42501', detail: 'cart-quantity' });
      expect(await addToCart(shopper, products.lamp, 2)).toHaveProperty('rows');
      expect(await addToCart(shopper, products.lamp, 3)).toMatchObject({ code: '42501', detail: 'cart-rate' });
      expect(await cartOf(shopper)).toEqual(
        [
          { productId: products.lamp, quantity: 2 },
          { productId: products.bulb, quantity: 1 }
        ].sort((a, b) => a.productId.localeCompare(b.productId))
      );
      // 时间窗过去之后照常
      await db.pool.query(
        "UPDATE admin_private.cart_writes SET window_start = date_trunc('minute', now()) - interval '1 minute' WHERE user_id = $1",
        [shopper.id]
      );
      expect(await addToCart(shopper, products.lamp, 3)).toHaveProperty('rows');
    } finally {
      await db.pool.query(
        'UPDATE admin_private.cart_limits SET max_rows = 50, max_quantity = 999, max_writes_per_minute = 60'
      );
    }
  });

  it('知道 A 的用户标识与公开商品的成员与 B：按平台关联行的公式算出的标识，存在性探针都回答不存在（AC#17）', async () => {
    // 平台关联行的公式（junctionEntityId：uuid v5，名字是 rxdb-junction:v1:<命名空间>.<中间表>|<外键>=<主键>|…），中间表名取实体名
    // 与表名两种；另加一种公开的规则（用户标识与商品标识拼起来取 SHA-256）
    const guesses = Object.values(products).flatMap(productId => [
      ...['CartItem', 'storefront_cart_items'].map(name =>
        junctionEntityId({ namespace: 'public', name }, [
          { foreignKey: 'userId', id: alice.id, uuid: true },
          { foreignKey: 'productId', id: productId, uuid: true }
        ])
      ),
      createHash('sha256')
        .update(`${alice.id}:${productId}`)
        .digest('hex')
        .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
    ]);
    const probe = async (who: Identity, ids: string[]) =>
      rows(await as(who, "SELECT public.rx_existing_ids('storefront_cart_items', 'public', $1::text[]) AS ids", [ids]));
    // 对照：A 的购物车里有甲，探针看得到它真实的行标识，所以下面的「不存在」不是探针看不见这张表
    const real = cartRowId(await keyOf(alice), products.lamp);
    for (const who of [reader, bob]) {
      expect(await probe(who, guesses)).toEqual([{ ids: [] }]);
      expect(await probe(who, [real])).toEqual([{ ids: [real] }]);
    }
  });
});

describe('下单与我的订单（ADMIN-US-286）', () => {
  it('结算：订单号由服务端给出，明细是当时的品名与单价，合计正确，购物车里对应的行清掉，「我的订单」出现待处理的订单（AC#1）', async () => {
    await addToCart(alice, products.lamp, 2);
    await addToCart(alice, products.bulb, 1);
    const id = randomUUID();
    const placed = receipt(
      await place(
        alice,
        [
          { productId: products.lamp, quantity: 2, unitPrice: 99 },
          { productId: products.bulb, quantity: 1, unitPrice: 5 }
        ],
        id
      )
    );
    expect(placed).toMatchObject({ status: 'applied', orderId: id, number: expect.stringMatching(/^S\d{8}-\d{6}$/) });
    expect(await cartOf(alice)).toEqual([]);
    const [order] = (await myOrders(alice)).filter(row => row['id'] === id);
    expect(order).toMatchObject({ status: 'pending', amount: '203.00' });
    expect(order['items']).toEqual([
      { name: '台灯', unitPrice: 99, quantity: 2 },
      { name: '灯泡', unitPrice: 5, quantity: 1 }
    ]);
    const {
      rows: [stored]
    } = await db.pool.query('SELECT source, "customerEmail", rx_bucket FROM public.admin_orders WHERE id = $1', [id]);
    expect(stored).toMatchObject({
      source: 'customer',
      rx_bucket: `team:${workspace.teamId}:app:${workspace.appId}`
    });
    expect(stored['customerEmail']).toMatch(/^s\*\*\*@example\.test$/);
    const sql = 'SELECT * FROM public.admin_order_emails($1, $2, $3::uuid[])';
    const args = [workspace.teamId, workspace.appId, [id]];
    expect(await as(admin, sql, args)).toMatchObject({ rows: [{ order_id: id, email: alice.email }] });
    for (const caller of [editor, reader, alice]) expect(await as(caller, sql, args)).toMatchObject({ rows: [] });
    expect(await as(admin, sql, ['other', workspace.appId, [id]])).toMatchObject({ rows: [] });
    expect(await as('anon', sql, args)).toMatchObject({ code: '42501' });
  });

  it('成员处理之后副本跟着变，用户看得到处理备注；用户订单被删除之后副本消失（AC#3、AC#20）', async () => {
    const id = randomUUID();
    await place(alice, [{ productId: products.bulb, quantity: 1, unitPrice: 5 }], id);
    expect(receipt(await orderCommand(editor, { type: 'confirm', orderId: id, note: '明天发货' }))).toMatchObject({
      status: 'applied'
    });
    expect((await myOrders(alice)).find(row => row['id'] === id)).toMatchObject({
      status: 'confirmed',
      note: '明天发货'
    });
    expect(receipt(await orderCommand(editor, { type: 'cancel', orderId: id }))).toMatchObject({ status: 'applied' });
    expect(receipt(await orderCommand(admin, { type: 'delete', orderId: id, baseRevision: 3 }))).toMatchObject({
      status: 'applied'
    });
    expect((await myOrders(alice)).find(row => row['id'] === id)).toBeUndefined();
  });

  it('价格已变、已下架：整张不生成并指出是哪一件；内部商品与不存在的标识得到完全相同的拒绝（AC#5、AC#6、AC#7）', async () => {
    const before = await orderCount();
    const changed = await place(alice, [{ productId: products.lamp, quantity: 1, unitPrice: 98 }]);
    expect(changed).toMatchObject({ code: 'ZA286', detail: 'price_changed' });
    expect('error' in changed && changed.error).toContain(products.lamp);
    const hidden = await place(alice, [{ productId: products.hidden, quantity: 1, unitPrice: 1 }]);
    const missing = await place(
      alice,
      [{ productId: products.hidden, quantity: 1, unitPrice: 1 }].map(() => ({
        productId: randomUUID(),
        quantity: 1,
        unitPrice: 1
      }))
    );
    expect(hidden).toMatchObject({ code: 'ZA286', detail: 'unavailable' });
    expect(missing).toMatchObject({ code: 'ZA286', detail: 'unavailable' });
    const strip = (outcome: Outcome) => ('error' in outcome ? outcome.error.replace(/product=\S+/, 'product=?') : '');
    expect(strip(hidden)).toBe(strip(missing));
    expect(await orderCount()).toBe(before);
  });

  it('单价写低、数量为 0、负数与超过上限、明细为空与超过上限行数：全部被拒，没有生成任何订单（AC#8）', async () => {
    const before = await orderCount();
    const lamp = (quantity: number, unitPrice = 99) => ({ productId: products.lamp, quantity, unitPrice });
    for (const items of [
      [lamp(1, 1)],
      [lamp(0)],
      [lamp(-1)],
      [lamp(1000)],
      [],
      Array.from({ length: 21 }, () => ({ productId: randomUUID(), quantity: 1, unitPrice: 1 }))
    ])
      expect(await place(alice, items), JSON.stringify(items).slice(0, 60)).toMatchObject({ code: 'ZA286' });
    expect(await orderCount()).toBe(before);
  });

  it('同一个订单标识重复提交只生成一张；另一个账号用同一个标识被拒、读不到它（AC#9）', async () => {
    const id = randomUUID();
    const items = [{ productId: products.bulb, quantity: 1, unitPrice: 5 }];
    const first = receipt(await place(alice, items, id));
    const before = await orderCount();
    expect(receipt(await place(alice, items, id))).toEqual(first);
    expect(await orderCount()).toBe(before);
    expect(await place(bob, items, id)).toMatchObject({ code: 'ZA286' });
    expect((await myOrders(bob)).find(row => row['id'] === id)).toBeUndefined();
  });

  it('取消自己待处理的订单；已被成员确认之后取消被拒（订单已在处理）；B 取消 A 的订单被拒、读不到 A 的副本（AC#10～AC#12）', async () => {
    const [first, second] = [randomUUID(), randomUUID()];
    await place(alice, [{ productId: products.bulb, quantity: 1, unitPrice: 5 }], first);
    await place(alice, [{ productId: products.bulb, quantity: 1, unitPrice: 5 }], second);
    const cancel = (who: Identity, orderId: string) =>
      as(who, 'SELECT public.storefront_cancel_order($1::jsonb) AS receipt', [
        JSON.stringify({ key: randomUUID(), initiator: who.id, orderId })
      ]);
    expect(await cancel(bob, first)).toMatchObject({ code: 'ZA286', detail: 'not_found' });
    expect(receipt(await cancel(alice, first))).toMatchObject({ status: 'applied' });
    expect((await myOrders(alice)).find(row => row['id'] === first)).toMatchObject({ status: 'cancelled' });
    expect(receipt(await orderCommand(editor, { type: 'confirm', orderId: first }))).toMatchObject({
      status: 'rejected',
      reason: 'state'
    });
    expect(receipt(await orderCommand(editor, { type: 'confirm', orderId: second }))).toMatchObject({
      status: 'applied'
    });
    expect(await cancel(alice, second)).toMatchObject({ code: 'ZA286', detail: 'state' });
    expect(rows(await as(bob, 'SELECT * FROM public.storefront_my_orders WHERE id = $1', [first]))).toEqual([]);
    expect(rows(await as(bob, 'SELECT * FROM public.admin_orders'))).toEqual([]);
  });

  it('访客与邮箱未验证的账号调用下单与取消都被拒；以别的账号为发起人提交下单与取消被拒；没有生成或改动任何订单（AC#13、AC#23）', async () => {
    const existing = randomUUID();
    expect(receipt(await place(alice, bulbLine, existing))).toMatchObject({ status: 'applied' });
    const before = { count: await orderCount(), copies: await myOrders(alice) };
    const items = [{ productId: products.bulb, quantity: 1, unitPrice: 5 }];
    expect(await place('anon', items)).toHaveProperty('error');
    expect(await place(unverified, items)).toMatchObject({ code: '42501' });
    expect(await place(bob, items, randomUUID(), alice.id)).toMatchObject({ code: '42501', detail: 'initiator' });
    const cancelBody = (initiator: string | null) => [
      JSON.stringify({ key: randomUUID(), initiator, orderId: existing })
    ];
    expect(await as('anon', cancelSql, cancelBody(null))).toHaveProperty('error');
    expect(await as(unverified, cancelSql, cancelBody(unverified.id))).toMatchObject({
      code: '42501',
      detail: 'unauthenticated'
    });
    expect(await cancel(bob, existing, randomUUID(), alice.id)).toMatchObject({ code: '42501', detail: 'initiator' });
    expect({ count: await orderCount(), copies: await myOrders(alice) }).toEqual(before);
    expect(before.copies.find(row => row['id'] === existing)).toMatchObject({ status: 'pending' });
  });

  it('待处理的订单数到上限、最近 24 小时的下单次数到上限：都被拒并写明原因，购物车不变（AC#14）', async () => {
    const shopper = person('shop-quota');
    await registerUsers(db, [shopper]);
    await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 1, max_daily = 2');
    try {
      const items = [{ productId: products.bulb, quantity: 1, unitPrice: 5 }];
      expect(receipt(await place(shopper, items))).toMatchObject({ status: 'applied' });
      await addToCart(shopper, products.lamp, 1);
      // 两种上限各有原因，上限值以 `limit=<n>` 写在消息里：用户端据此选提示，不去解析给人看的说明
      expect(await place(shopper, items)).toMatchObject({
        code: 'ZA286',
        detail: 'limit-pending',
        error: expect.stringMatching(/ limit=1$/)
      });
      const [pending] = await myOrders(shopper);
      await as(shopper, 'SELECT public.storefront_cancel_order($1::jsonb)', [
        JSON.stringify({ key: randomUUID(), initiator: shopper.id, orderId: pending['id'] })
      ]);
      expect(receipt(await place(shopper, items))).toMatchObject({ status: 'applied' });
      const [, latest] = await myOrders(shopper);
      await as(shopper, 'SELECT public.storefront_cancel_order($1::jsonb)', [
        JSON.stringify({ key: randomUUID(), initiator: shopper.id, orderId: latest['id'] })
      ]);
      expect(await place(shopper, items)).toMatchObject({
        code: 'ZA286',
        detail: 'limit-daily',
        error: expect.stringMatching(/ limit=2$/)
      });
      expect(await cartOf(shopper)).toEqual([{ productId: products.lamp, quantity: 1 }]);
    } finally {
      await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 5, max_daily = 20');
    }
  });

  it('发布公开商品的合并停在提交之前，三轮：改另一件商品丙的售价时结算等它提交之后照常完成、只生成一张；改甲的售价、把甲改成内部时等它提交之后被拒，购物车不变；三轮都没有死锁，合并照常提交（AC#16）', async () => {
    const [fan, plug, cover] = [randomUUID(), randomUUID(), randomUUID()];
    await putProduct(fan, { name: '台扇', category: '家电', price: 50, visibility: 'public' });
    await putProduct(plug, { name: '插座', category: '家电', price: 10, visibility: 'public' });
    await putProduct(cover, { name: '风扇罩', category: '家电', price: 8, visibility: 'public' });
    const buyer = await shopper('shop-merge');
    const ordersOfBuyer = async () =>
      Number(
        (await db.pool.query('SELECT count(*) AS n FROM public.admin_orders WHERE "customerId" = $1', [buyer.id]))
          .rows[0].n
      );
    const lines = (fanPrice: number) => [
      { productId: fan, quantity: 1, unitPrice: fanPrice },
      { productId: plug, quantity: 1, unitPrice: 10 }
    ];
    /** 一次停在提交之前的合并：改主干上的一条商品（发布触发器改公开投影、写日志、拿着平台的日志锁），结算在它提交之前发出。 */
    const round = async (record: string, patch: Record<string, unknown>, fanPrice: number) => {
      const holder = await ownerClient();
      try {
        await holder.query('BEGIN');
        await holder.query(
          "UPDATE rx_team.records SET fields = fields || $2::jsonb WHERE team_id = $3 AND entity = 'CatalogItem' AND entity_id = $1",
          [record, JSON.stringify(patch), workspace.teamId]
        );
        let settled = false;
        const pending = place(buyer, lines(fanPrice)).then(outcome => {
          settled = true;
          return outcome;
        });
        await pause(400);
        const waited = !settled;
        await holder.query('COMMIT');
        return { outcome: await pending, waited };
      } finally {
        await holder.end();
      }
    };
    await addToCart(buyer, fan, 1);
    await addToCart(buyer, plug, 1);
    const before = await ordersOfBuyer();
    const first = await round(cover, { price: 9 }, 50);
    expect(first.waited).toBe(true);
    expect(receipt(first.outcome)).toMatchObject({ status: 'applied' });
    expect(await ordersOfBuyer()).toBe(before + 1);
    await addToCart(buyer, fan, 1);
    await addToCart(buyer, plug, 1);
    const cart = await cartOf(buyer);
    const second = await round(fan, { price: 60 }, 50);
    expect(second.waited).toBe(true);
    expect(second.outcome).toMatchObject({ code: 'ZA286', detail: 'price_changed' });
    const third = await round(fan, { visibility: 'internal' }, 60);
    expect(third.waited).toBe(true);
    expect(third.outcome).toMatchObject({ code: 'ZA286', detail: 'unavailable' });
    expect(await ordersOfBuyer()).toBe(before + 1);
    expect(await cartOf(buyer)).toEqual(cart);
  });

  it('用户取消与成员确认同时发生，两种先后：只有先提交的一方生效，另一方等它提交之后按状态规则被拒；工作台订单与订单副本是同一个状态（AC#11）', async () => {
    const buyer = await shopper('shop-cancel-race');
    const [x, y] = [randomUUID(), randomUUID()];
    expect(receipt(await place(buyer, bulbLine, x))).toMatchObject({ status: 'applied' });
    expect(receipt(await place(buyer, bulbLine, y))).toMatchObject({ status: 'applied' });
    const confirmSql = 'SELECT public.admin_order_command($1::jsonb) AS receipt';
    const confirmBody = (orderId: string) => ({
      key: randomUUID(),
      initiator: editor.id,
      ...workspace,
      type: 'confirm',
      orderId
    });
    // 第一张：成员的确认先到、停在提交之前；用户的取消随后发出
    const confirming = await inFlight(editor);
    let lateCancel: Promise<Outcome> | undefined;
    try {
      expect(await confirming.receipt(confirmSql, confirmBody(x))).toMatchObject({ status: 'applied' });
      lateCancel = cancel(buyer, x);
      await pause(300);
    } finally {
      await confirming.commit();
    }
    expect(await lateCancel).toMatchObject({ code: 'ZA286', detail: 'state' });
    // 第二张：用户的取消先到；成员的确认随后发出
    const cancelling = await inFlight(buyer);
    let lateConfirm: Promise<Outcome> | undefined;
    try {
      expect(await cancelling.receipt(cancelSql, { key: randomUUID(), initiator: buyer.id, orderId: y })).toMatchObject(
        { status: 'applied' }
      );
      lateConfirm = as(editor, confirmSql, [JSON.stringify(confirmBody(y))]);
      await pause(300);
    } finally {
      await cancelling.commit();
    }
    expect(receipt(await lateConfirm!)).toMatchObject({ status: 'rejected', reason: 'state' });
    const statuses = async (id: string) => ({
      order: (await db.pool.query('SELECT status FROM public.admin_orders WHERE id = $1', [id])).rows[0]['status'],
      copy: (await myOrders(buyer)).find(row => row['id'] === id)?.['status']
    });
    expect(await statuses(x)).toEqual({ order: 'confirmed', copy: 'confirmed' });
    expect(await statuses(y)).toEqual({ order: 'cancelled', copy: 'cancelled' });
  });

  it('副本偏离（改状态、删一张、改下单人、塞进一张成员订单的副本）：重跑迁移之后与工作台的用户订单逐行一致；一致时再重跑不产生任何变更（AC#17）', async () => {
    /** 副本的对外字段与写入人（不含时间戳）。 */
    const copies = async () =>
      (
        await db.pool.query(
          'SELECT id::text, "userId"::text, number, amount::text, status, note, items, "placedAt", "createdBy", "updatedBy", rx_bucket FROM public.storefront_my_orders ORDER BY id'
        )
      ).rows;
    /** 工作台里下单人是本人的用户订单推出的副本（与上面同样的列）：期望值不取自副本本身。 */
    const fromOrders = async () =>
      (
        await db.pool.query(
          `SELECT o.id::text, o."customerId"::text AS "userId", o.number, o.amount::text, o.status, o.note,
             admin_private.my_order_items(o.id) AS items, o."placedAt", o."customerId"::text AS "createdBy",
             o."customerId"::text AS "updatedBy", 'user:' || o."customerId" AS rx_bucket
           FROM public.admin_orders o WHERE o.source = 'customer' ORDER BY o.id`
        )
      ).rows;
    const expected = await copies();
    expect(expected).toEqual(await fromOrders());
    const [one, two, three] = expected.filter(row => row['userId'] === alice.id && row['status'] === 'pending');
    expect(three).toBeDefined();
    const member = randomUUID();
    expect(
      receipt(
        await orderCommand(editor, {
          type: 'create',
          order: { id: member, number: 'M-1', amount: 1 },
          items: []
        })
      )
    ).toMatchObject({ status: 'applied' });
    await db.pool.query("UPDATE public.storefront_my_orders SET status = 'completed' WHERE id = $1", [one['id']]);
    await db.pool.query('DELETE FROM public.storefront_my_orders WHERE id = $1', [two['id']]);
    await db.pool.query('UPDATE public.storefront_my_orders SET "userId" = $2 WHERE id = $1', [three['id'], bob.id]);
    await db.pool.query(
      `INSERT INTO public.storefront_my_orders (id, "userId", number, amount, status, "placedAt") VALUES ($1, $2, 'M-1', 1, 'pending', now())`,
      [member, alice.id]
    );
    expect(rows(await as(bob, 'SELECT id FROM public.storefront_my_orders WHERE id = $1', [three['id']]))).toHaveLength(
      1
    );
    await rerunProductMigrationsOn(db.pool, undefined, shopApplication);
    expect(await copies()).toEqual(expected);
    expect(rows(await as(bob, 'SELECT id FROM public.storefront_my_orders WHERE id = $1', [three['id']]))).toEqual([]);
    expect(
      rows(await as(alice, 'SELECT id FROM public.storefront_my_orders WHERE id = $1', [three['id']]))
    ).toHaveLength(1);
    const entities = "('AdminOrder', 'AdminOrderItem', 'MyOrder')";
    const snapshot = async () => ({
      orders: (await db.pool.query('SELECT t::text FROM public.admin_orders t ORDER BY id')).rows,
      items: (await db.pool.query('SELECT t::text FROM public.admin_order_items t ORDER BY id')).rows,
      copies: (await db.pool.query('SELECT t::text FROM public.storefront_my_orders t ORDER BY id')).rows,
      registration: (
        await db.pool.query(`SELECT t::text FROM public.rx_sync_entity t WHERE entity IN ${entities} ORDER BY 1`)
      ).rows,
      logs: (await db.pool.query(`SELECT t::text FROM public.rx_change t WHERE entity IN ${entities} ORDER BY id`)).rows
    });
    const steady = await snapshot();
    await rerunProductMigrationsOn(db.pool, undefined, shopApplication);
    expect(await snapshot()).toEqual(steady);
  });
});

describe('安全评审的回归', () => {
  it('结算先取本人分区的写锁（与平台条件写入同一把，US-247）：分区锁被占着时结算等它提交，之后照常完成、清掉购物车', async () => {
    const who = await shopper('checkout-bucket-lock');
    expect(rows(await addToCart(who, products.bulb, 1))).toHaveLength(1);
    // 另一个连接拿着本人分区的写锁、停在提交之前：就像条件写入正在核对游标之后有没有别人的改动
    const holder = await ownerClient();
    await holder.query('BEGIN');
    await holder.query(
      "SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx_bucket'), pg_catalog.hashtext($1))",
      [`user:${who.id}`]
    );
    let done = false;
    const placing = place(who, bulbLine).then(outcome => {
      done = true;
      return outcome;
    });
    await pause(300);
    expect(done).toBe(false);
    await holder.query('COMMIT');
    await holder.end();

    expect(receipt(await placing)).toMatchObject({ status: 'applied' });
    expect(await cartOf(who)).toEqual([]);
  });

  it('结算与推送购物车同时到：先到的结算做完，推送等它提交之后再写；要改的那一行已经随结算清掉，只有这一条被拒', async () => {
    const who = await shopper('checkout-beside-push');
    expect(rows(await addToCart(who, products.bulb, 1))).toHaveLength(1);
    const id = cartRowId(await keyOf(who), products.bulb);
    const edited = cartPayload(who, { updates: [{ id, quantity: 2 }] }, `beside-${who.id.slice(0, 8)}`);
    const [placed, pushed] = await queuedBehind<unknown>(db.pool, logLock, [
      () => place(who, bulbLine),
      () => pushCart(db.pool, who, edited)
    ]);
    expect(receipt(placed as Outcome)).toMatchObject({ status: 'applied' });
    expect(pushed).toMatchObject({ receipts: { [id]: { code: 'RX001' } } });
    expect(await cartOf(who)).toEqual([]);
  });

  it('同一个账号并发结算：待处理的订单数上限不会被一起越过', async () => {
    const shopper = person('shop-race');
    await registerUsers(db, [shopper]);
    await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 1');
    try {
      const items = [{ productId: products.bulb, quantity: 1, unitPrice: 5 }];
      const outcomes = await Promise.all([place(shopper, items), place(shopper, items), place(shopper, items)]);
      expect(outcomes.filter(outcome => receipt(outcome)?.['status'] === 'applied')).toHaveLength(1);
      expect(
        rows(await as(shopper, "SELECT id FROM public.storefront_my_orders WHERE status = 'pending'"))
      ).toHaveLength(1);
    } finally {
      await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 5');
    }
  });

  it('改一行已有的购物车把数量改到上限之外：照样被拒；表上另有硬上限', async () => {
    const shopper = person('shop-bound');
    await registerUsers(db, [shopper]);
    expect(await addToCart(shopper, products.lamp, 1)).toHaveProperty('rows');
    expect(await addToCart(shopper, products.lamp, 2_000_000_000)).toMatchObject({
      code: '42501',
      detail: 'cart-quantity'
    });
    const direct = await db.pool
      .query('UPDATE public.storefront_cart_items SET quantity = 5000 WHERE "userId" = $1', [shopper.id])
      .catch((error: Error) => error);
    expect(direct).toBeInstanceOf(Error);
    expect(await cartOf(shopper)).toEqual([{ productId: products.lamp, quantity: 1 }]);
  });

  it('往别人的购物车写：别人的购物车满没满，报错都一样（交给行级安全拒绝）', async () => {
    await db.pool.query('UPDATE admin_private.cart_limits SET max_rows = 1');
    try {
      const [full, empty] = [person('shop-full'), person('shop-empty')];
      await registerUsers(db, [full, empty]);
      await addToCart(full, products.lamp, 1);
      const intrude = (victim: Identity) =>
        as(
          bob,
          `INSERT INTO public.storefront_cart_items (id, "userId", "productId", quantity, "createdBy", "updatedBy") VALUES (gen_random_uuid(), $1, $2, 1, $3, $3)`,
          [victim.id, products.bulb, bob.id]
        );
      const [againstFull, againstEmpty] = [await intrude(full), await intrude(empty)];
      expect(againstFull).toHaveProperty('error');
      expect(againstFull).toEqual(againstEmpty);
    } finally {
      await db.pool.query('UPDATE admin_private.cart_limits SET max_rows = 50');
    }
  });

  it('成员处理之后，订单副本的写入人仍是下单的用户；订单副本的变更历史对用户不开放，看不到处理订单的成员', async () => {
    const id = randomUUID();
    await place(alice, [{ productId: products.bulb, quantity: 1, unitPrice: 5 }], id);
    await orderCommand(editor, { type: 'confirm', orderId: id, note: '处理中' });
    const {
      rows: [copy]
    } = await db.pool.query('SELECT "createdBy", "updatedBy" FROM public.storefront_my_orders WHERE id = $1', [id]);
    expect(copy).toEqual({ createdBy: alice.id, updatedBy: alice.id });
    const history = await as(alice, "SELECT * FROM public.rx_entity_history('public', 'MyOrder', $1, NULL, 100)", [id]);
    expect(JSON.stringify(history)).not.toContain(editor.id);
  });

  it('日志只在主干上：往非主干分支写日志被拒', async () => {
    const refused = await db.pool
      .query(
        `INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "branchId") VALUES ('public', 'PublishedCatalogItem', $1, 'DELETE', 'public', 'feature')`,
        [products.lamp]
      )
      .catch((error: Error) => error);
    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain('log branches other than main');
  });

  it('推送期间写下的日志只收调用者自己的购物车：公开商品、别人的购物车与工作台订单的日志被拒', async () => {
    /** 在推送的事务上下文里（rx_mutations 设置 rx.sync_enabled）以某个账号写一条日志：日志表自己再核对一次。 */
    const pushedLog = async (who: Identity, entity: string, bucket: string, entityId: string) => {
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true), set_config('rx.sync_enabled', 'true', true)",
          [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
        );
        await client.query(
          `INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "branchId") VALUES ('public', $1, $2, 'DELETE', $3, 'main')`,
          [entity, entityId, bucket]
        );
        return 'ok';
      } catch (error) {
        return (error as Error).message;
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    };
    const own = `user:${alice.id}`;
    expect(await pushedLog(alice, 'PublishedCatalogItem', 'public', products.lamp)).toContain("caller's own cart");
    expect(await pushedLog(alice, 'CartItem', `user:${bob.id}`, randomUUID())).toContain("caller's own cart");
    expect(
      await pushedLog(alice, 'AdminOrder', `team:${workspace.teamId}:app:${workspace.appId}`, randomUUID())
    ).toContain("caller's own cart");
    expect(await pushedLog(alice, 'CartItem', own, randomUUID())).toBe('ok');
    // 推送之外（数据库自己的触发器与命令）不受影响：上面的下单、取消与成员处理都写了公开投影之外的日志
    const outside = await db.pool
      .query(
        `INSERT INTO public.rx_change (namespace, entity, "entityId", type, bucket, "branchId") VALUES ('public', 'PublishedCatalogItem', $1, 'UPDATE', 'public', 'main') RETURNING id`,
        [randomUUID()]
      )
      .then(result => result.rowCount);
    expect(outside).toBe(1);
  });

  it('结算因商品不公开或价格已变被拒：在拿平台的日志锁之前就被拒，不等别人的合并，也不占订单号', async () => {
    const buyer = await shopper('shop-early-reject');
    const sequence = async () =>
      (await db.pool.query('SELECT last_value, is_called FROM admin_private.customer_order_number')).rows[0];
    const before = await sequence();
    const holder = await ownerClient();
    const outcomes: unknown[] = [];
    /** 结算时等锁不超过 3 秒：要等那把日志锁的话以 55P03 失败，而不是按规则被拒（与机器快慢无关）。 */
    const attempt = async (items: { productId: string; quantity: number; unitPrice: number }[]) => {
      const client = await ownerClient();
      try {
        await client.query('BEGIN');
        await client.query("SET LOCAL lock_timeout = '3s'");
        await client.query('SET LOCAL ROLE authenticated');
        await client.query(
          "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
          [JSON.stringify({ sub: buyer.id, role: 'authenticated', aud: 'authenticated' }), buyer.id]
        );
        return await client.query(placeSql, [JSON.stringify({ id: randomUUID(), initiator: buyer.id, items })]).then(
          () => ({ code: 'placed' }),
          (error: { code?: string; detail?: string }) => ({ code: error.code, detail: error.detail })
        );
      } finally {
        await client.query('ROLLBACK');
        await client.end();
      }
    };
    try {
      // 别的事务拿着平台的日志锁（与一次停在提交之前的合并相同）
      await holder.query('BEGIN');
      await holder.query("SELECT pg_advisory_xact_lock(hashtext('rx'), hashtext('rx_change:append'))");
      outcomes.push(await attempt([{ productId: randomUUID(), quantity: 1, unitPrice: 1 }]));
      outcomes.push(await attempt([{ productId: products.hidden, quantity: 1, unitPrice: 1 }]));
      outcomes.push(await attempt([{ productId: products.bulb, quantity: 1, unitPrice: 4 }]));
    } finally {
      await holder.query('ROLLBACK');
      await holder.end();
    }
    expect(outcomes).toMatchObject([
      { code: 'ZA286', detail: 'unavailable' },
      { code: 'ZA286', detail: 'unavailable' },
      { code: 'ZA286', detail: 'price_changed' }
    ]);
    expect(await sequence()).toEqual(before);
  });

  it('订单号的序号超过六位时写全，不截断：相邻两张订单的订单号不同', async () => {
    const buyer = await shopper('shop-number');
    const {
      rows: [saved]
    } = await db.pool.query('SELECT last_value, is_called FROM admin_private.customer_order_number');
    await db.pool.query("SELECT setval('admin_private.customer_order_number', 999999, true)");
    try {
      const first = receipt(await place(buyer, bulbLine));
      const second = receipt(await place(buyer, bulbLine));
      expect(first?.['number']).toMatch(/^S\d{8}-1000000$/);
      expect(second?.['number']).toMatch(/^S\d{8}-1000001$/);
    } finally {
      await db.pool.query("SELECT setval('admin_private.customer_order_number', $1, $2)", [
        saved['last_value'],
        saved['is_called']
      ]);
    }
  });

  it('同一个订单标识、同一个取消的键在第一次还没提交时重发：等它提交之后返回同一份回执，不撞主键、不算进上限', async () => {
    const buyer = await shopper('shop-retry');
    await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 1');
    try {
      const id = randomUUID();
      const placing = await inFlight(buyer);
      let placed: Record<string, unknown> | undefined;
      let retry: Promise<Outcome> | undefined;
      try {
        placed = await placing.receipt(placeSql, { id, initiator: buyer.id, items: bulbLine });
        retry = place(buyer, bulbLine, id);
        await pause(300);
      } finally {
        await placing.commit();
      }
      expect(placed).toMatchObject({ status: 'applied', orderId: id });
      expect(receipt(await retry!)).toEqual(placed);
      const key = randomUUID();
      const cancelling = await inFlight(buyer);
      let cancelled: Record<string, unknown> | undefined;
      let again: Promise<Outcome> | undefined;
      try {
        cancelled = await cancelling.receipt(cancelSql, { key, initiator: buyer.id, orderId: id });
        again = cancel(buyer, id, key);
        await pause(300);
      } finally {
        await cancelling.commit();
      }
      expect(cancelled).toMatchObject({ status: 'applied' });
      expect(receipt(await again!)).toEqual(cancelled);
    } finally {
      await db.pool.query('UPDATE admin_private.checkout_limits SET max_pending = 5');
    }
  });

  it('订单取消、被删除之后以同一个订单标识重发下单：被拒（这张订单已经提交过），不重新生成；别的账号用这个标识同样被拒（AC#9）', async () => {
    const buyer = await shopper('shop-resubmit');
    const id = randomUUID();
    expect(receipt(await place(buyer, bulbLine, id))).toMatchObject({ status: 'applied' });
    expect(receipt(await cancel(buyer, id))).toMatchObject({ status: 'applied' });
    expect(receipt(await orderCommand(admin, { type: 'delete', orderId: id, baseRevision: 2 }))).toMatchObject({
      status: 'applied'
    });
    const before = await orderCount();
    expect(await place(buyer, bulbLine, id)).toMatchObject({ code: 'ZA286', detail: 'exists' });
    expect(await place(bob, bulbLine, id)).toMatchObject({ code: 'ZA286', detail: 'invalid' });
    expect(await orderCount()).toBe(before);
    expect((await myOrders(buyer)).find(row => row['id'] === id)).toBeUndefined();
  });

  it('单价或合计超出金额列的上限：以 ZA286 按规则拒绝（不合规则），不报数据库的溢出错误', async () => {
    const big = randomUUID();
    await putProduct(big, { name: '机床', category: '工业', price: 20_000_000, visibility: 'public' });
    const buyer = await shopper('shop-overflow');
    const before = await orderCount();
    expect(await place(buyer, [{ productId: big, quantity: 600, unitPrice: 20_000_000 }])).toMatchObject({
      code: 'ZA286',
      detail: 'invalid'
    });
    expect(await place(buyer, [{ productId: big, quantity: 1, unitPrice: 1e11 }])).toMatchObject({
      code: 'ZA286',
      detail: 'invalid'
    });
    expect(await orderCount()).toBe(before);
    expect(receipt(await place(buyer, [{ productId: big, quantity: 1, unitPrice: 20_000_000 }]))).toMatchObject({
      status: 'applied',
      amount: 20_000_000
    });
  });

  it('在线重跑订单与下单的迁移：停在提交之前的结算与排在日志锁后面的结算都不挡重跑，重跑不拿它们要的锁，两边照常完成', async () => {
    const [first, second] = [await shopper('shop-rerun-a'), await shopper('shop-rerun-b')];
    await addToCart(first, products.bulb, 1);
    const id = randomUUID();
    const holding = await inFlight(first);
    let queued: Promise<Outcome> | undefined;
    const reruns: string[] = [];
    try {
      expect(await holding.receipt(placeSql, { id, initiator: first.id, items: bulbLine })).toMatchObject({
        status: 'applied'
      });
      queued = place(second, bulbLine);
      await pause(300);
      for (const name of ['202612130284_orders.sql', '202612130286_storefront_checkout.sql'])
        reruns.push(await rerunWithoutWaiting(name));
    } finally {
      await holding.commit();
    }
    expect(reruns).toEqual(['rerun', 'rerun']);
    expect(receipt(await queued!)).toMatchObject({ status: 'applied' });
    expect((await myOrders(first)).map(row => row['id'])).toEqual([id]);
    expect(await myOrders(second)).toHaveLength(1);
    expect(await cartOf(first)).toEqual([]);
  });
});
