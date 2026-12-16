import { junctionEntityId, type SyncRejection, type UUID } from '@aiao/rx';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { distinctUntilChanged, firstValueFrom, map, skip } from 'rxjs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { teamAccessScope, type Command, type Identity } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { rerunProductMigrations } from './install.js';
import { readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { openStorefrontDevice, type StorefrontDevice } from './storefront-device.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * ADMIN-US-285 的购物车经平台的推送入口写入：用户端调用 `rx_mutations(p_skip_sync = true, p_receipts = true)`（与
 * `AiaoRxAdapterSupabase` 相同），以调用者身份执行，行级安全与触发器照常生效。
 * - 上限的拒绝（AC#7、AC#18）：超出的改动按记录拒绝，同一批其余的改动照常生效；被拒记录的消息原文能被用户端
 *   （`apps/storefront/src/app/model/notices.ts`）认出是哪一种上限。推送写下的删除同样按记录拒绝，不让整批推送失败。
 * - 两台设备离线各改同一行（AC#4）：两台设备跑平台真实的日志同步，照用户端一轮的次序先拉取购物车、再推送，数量取编辑时刻靠后的
 *   那一次，与联网的先后无关。
 * - 探不出别人的购物车（AC#17）：按平台关联行的公式与别的公开规则算出的标识，探针与经推送入口改写的结果都与一条不存在的行相同，
 *   工作台的编辑者（授权函数另交出工作台的 edit）与普通用户 B 都一样。
 * - 重跑产品迁移（AC#14、AC#15）：在定义授权函数与分区函数的每个文件之后暂停，个人分区一直在；连续两次重跑不产生任何变更。
 */
let db: TestDatabase;

const person = (name: string): Identity => ({
  id: randomUUID(),
  email: `${name}-${randomUUID().slice(0, 6)}@example.test`,
  verified: true
});
const products = { lamp: randomUUID(), bulb: randomUUID(), fan: randomUUID() };
const table = 'storefront_cart_items';

type Outcome = { rows: Record<string, unknown>[] } | { error: string; detail?: string; code?: string };
/** 以 PostgREST 的方式扮演登录用户执行一条语句并提交；`pool` 默认是夹具的连接池（AC#14 换成另一条连接）。 */
async function as(who: Identity, sql: string, values: unknown[] = [], pool = db.pool): Promise<Outcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    try {
      const result = await client.query(sql, values);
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
const rows = (outcome: Outcome) => ('rows' in outcome ? outcome.rows : []);
const keyOf = async (who: Identity) =>
  String(rows(await as(who, 'SELECT public.storefront_cart_key() AS key'))[0]['key']);
/** 购物车行标识：由账号自己的购物车密钥与商品派生（与用户端的算法相同：SHA-256 的前 16 字节按 UUID 写出）。 */
const cartRowId = (key: string, productId: string) => {
  const hex = createHash('sha256').update(`${key}:${productId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};
const cartOf = async (who: Identity) =>
  (
    await db.pool.query<{ productId: string; quantity: number }>(
      'SELECT "productId"::text, quantity FROM public.storefront_cart_items WHERE "userId" = $1 ORDER BY 1',
      [who.id]
    )
  ).rows;
const sortedCart = (entries: { productId: string; quantity: number }[]) =>
  [...entries].sort((a, b) => a.productId.localeCompare(b.productId));
const writesOf = async (who: Identity) =>
  Number(
    (await db.pool.query('SELECT writes FROM admin_private.cart_writes WHERE user_id = $1', [who.id])).rows[0]?.[
      'writes'
    ] ?? 0
  );
/**
 * 把这个账号的写入计数钉在一个时间窗里：窗口起点放在一小时之后，测试期间的每次写入都落在同一个窗里，跨过整分钟也不会重新计数。
 * `writes` 是窗里已经数过的次数。
 */
const pinWindow = (who: Identity, writes: number) =>
  db.pool.query(
    `INSERT INTO admin_private.cart_writes (user_id, window_start, writes)
     VALUES ($1, pg_catalog.date_trunc('minute', pg_catalog.now()) + interval '1 hour', $2)
     ON CONFLICT (user_id) DO UPDATE SET window_start = EXCLUDED.window_start, writes = EXCLUDED.writes`,
    [who.id, writes]
  );
/** 时间窗过去：窗口起点退到上一分钟，下一次写入重新计数。 */
const windowPassed = (who: Identity) =>
  db.pool.query(
    "UPDATE admin_private.cart_writes SET window_start = pg_catalog.date_trunc('minute', pg_catalog.now()) - interval '1 minute' WHERE user_id = $1",
    [who.id]
  );
const setLimits = (limits: { rows: number; quantity: number; rate: number }) =>
  db.pool.query('UPDATE admin_private.cart_limits SET max_rows = $1, max_quantity = $2, max_writes_per_minute = $3', [
    limits.rows,
    limits.quantity,
    limits.rate
  ]);
const defaultLimits = { rows: 50, quantity: 999, rate: 60 };

/** 一台设备推上来的一批改动（与用户端同一种形状）。 */
interface Batch {
  inserts?: { id: string; productId: string; quantity: number }[];
  updates?: { id: string; quantity: number }[];
  deletes?: string[];
}
let localId = 0;
/** 经平台的推送入口推一批购物车改动：业务写与日志一一配对，`p_skip_sync = true`、`p_receipts = true`，与用户端相同。 */
async function push(who: Identity, batch: Batch, pool = db.pool) {
  const clientId = `cart-spec-${who.id.slice(0, 8)}`;
  const change = (entityId: string, type: string, extra: Record<string, unknown>) => ({
    namespace: 'public',
    entity: 'CartItem',
    schema: 'public',
    table,
    entityId,
    type,
    branchId: 'main',
    clientId,
    localId: ++localId,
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
    // 删除的前快照带分区列：行已经不在服务端时（空删除），平台按它给日志定分区
    ...deletes.map(id =>
      change(id, 'DELETE', {
        patch: null,
        inversePatch: { userId: who.id, quantity: 1, rx_bucket: `user:${who.id}` }
      })
    )
  ];
  const outcome = await as(
    who,
    'SELECT public.rx_mutations($1::jsonb, $2::jsonb, $3::jsonb, true, $4::jsonb, true) AS r',
    [
      JSON.stringify(inserts.length ? [{ schema: 'public', table, data: inserts }] : []),
      JSON.stringify(deletes.length ? [{ schema: 'public', table, ids: deletes }] : []),
      JSON.stringify(changes),
      JSON.stringify(updates.length ? [{ schema: 'public', table, data: updates }] : [])
    ],
    pool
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

/** 用户端认上限的正则（`notices.ts` 的 cartLimits）：从源码里读出来，迁移改了消息原文这里就对不上。 */
async function storefrontLimitPatterns(): Promise<Map<string, RegExp>> {
  const source = await readFile(
    new URL('../../../../apps/storefront/src/app/model/notices.ts', import.meta.url),
    'utf8'
  );
  const found = [...source.matchAll(/\[\/(.+?)\/, '(notice\.cart\.\w+)'\]/g)];
  return new Map(found.map(match => [match[2], new RegExp(match[1])]));
}
/** 用户端按消息原文认出的上限：词条键与上限值；认不出时为 null。 */
const recognised = (patterns: Map<string, RegExp>, message: string) => {
  for (const [key, pattern] of patterns) {
    const limit = pattern.exec(message)?.[1];
    if (limit) return { key, limit: Number(limit) };
  }
  return null;
};

/** 一台设备本机的购物车：商品 → 数量。 */
const quantities = async ({ rx, CartItem }: StorefrontDevice) =>
  Object.fromEntries(
    (
      await firstValueFrom(
        rx.entityManager.getRepository(CartItem).findAll({ where: { combinator: 'and', rules: [] } })
      )
    ).map(row => [row.productId, row.quantity])
  );
/** 在一台设备上改一行的数量（没有就加入），与用户端的加入与改数量相同：按行标识找到那一行，改了再保存。 */
async function edit(
  { rx, CartItem }: StorefrontDevice,
  who: Identity,
  id: string,
  productId: string,
  quantity: number
) {
  const existing = await firstValueFrom(
    rx.entityManager
      .getRepository(CartItem)
      .findOne({ where: { combinator: 'and', rules: [{ field: 'id', operator: '=', value: id as UUID }] } })
  );
  const row = existing ?? rx.entityManager.instantiate(CartItem, { id: id as UUID, userId: who.id, productId });
  row.quantity = quantity;
  await row.save();
}

/** 一台设备的同步状态里先后上报的被拒清单（开始订阅之前的那一份不算），直到 `stop()`。 */
function watchRejections({ rx }: StorefrontDevice): { readonly reported: SyncRejection[][]; stop(): void } {
  const reported: SyncRejection[][] = [];
  const subscription = rx.syncState.state$
    .pipe(
      map(state => state.lastRejections),
      distinctUntilChanged(),
      skip(1)
    )
    .subscribe(list => reported.push([...list]));
  return { reported, stop: () => subscription.unsubscribe() };
}

/** 一个工作台：初始管理员建起，`editor` 经邀请以编辑者加入；返回工作台的作用域键。 */
async function workbenchWithEditor(admin: Identity, editor: Identity): Promise<string> {
  const workspace = { teamId: randomUUID(), appId: 'assets' };
  const repository = new CollaborationRepository(db.pool);
  await repository.initialize({ ...workspace, name: 'probe', bootstrapKey: randomUUID(), admin, schema: assetSchema });
  const op = (actor: Identity, data: Record<string, unknown>) =>
    repository.operation(actor, workspace.teamId, workspace.appId, { operationId: randomUUID(), ...data } as Command);
  const id = randomUUID();
  await op(admin, {
    type: 'invite',
    id,
    email: editor.email,
    permissions: rolePresets.editor,
    tokenHash: `t-${id}`,
    expiresAt: Date.now() + 3600000,
    expectedVersion: 0
  });
  await op(editor, { type: 'accept_invite', id, tokenHash: `t-${id}` });
  return teamAccessScope(workspace);
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-storefront-cart', poolSize: 6 });
}, 180_000);
afterAll(async () => {
  await db?.stop();
});

describe('经平台的推送入口写购物车：上限按记录拒绝（AC#7、AC#18）', () => {
  it('超出行数、单行数量与写入频率的改动按记录拒绝，消息原文能被用户端认出是哪一种上限；同一批其余的改动照常生效', async () => {
    const patterns = await storefrontLimitPatterns();
    expect([...patterns.keys()].sort()).toEqual(['notice.cart.quantity', 'notice.cart.rate', 'notice.cart.rows']);
    const shopper = person('cart-limits');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const id = (product: string) => cartRowId(key, product);
    await setLimits({ rows: 2, quantity: 5, rate: 4 });
    try {
      await pinWindow(shopper, 0);
      const rowsLimit = await push(shopper, {
        inserts: [
          { id: id(products.lamp), productId: products.lamp, quantity: 1 },
          { id: id(products.bulb), productId: products.bulb, quantity: 1 },
          { id: id(products.fan), productId: products.fan, quantity: 1 }
        ]
      });
      expect(rowsLimit).toEqual({
        receipts: {
          [id(products.lamp)]: 'applied',
          [id(products.bulb)]: 'applied',
          [id(products.fan)]: { code: '42501', reason: 'denied', message: 'cart can hold at most 2 items' }
        }
      });
      const quantityLimit = await push(shopper, {
        updates: [
          { id: id(products.lamp), quantity: 6 },
          { id: id(products.bulb), quantity: 2 }
        ]
      });
      expect(quantityLimit).toEqual({
        receipts: {
          [id(products.lamp)]: { code: '42501', reason: 'denied', message: 'cart quantity must be between 1 and 5' },
          [id(products.bulb)]: 'applied'
        }
      });
      const rateLimit = await push(shopper, {
        updates: [
          { id: id(products.lamp), quantity: 2 },
          { id: id(products.bulb), quantity: 3 }
        ]
      });
      expect(rateLimit).toEqual({
        receipts: {
          [id(products.lamp)]: 'applied',
          [id(products.bulb)]: { code: '42501', reason: 'denied', message: 'cart writes are limited to 4 per minute' }
        }
      });
      expect(await cartOf(shopper)).toEqual(
        sortedCart([
          { productId: products.lamp, quantity: 2 },
          { productId: products.bulb, quantity: 2 }
        ])
      );
      expect(recognised(patterns, 'cart can hold at most 2 items')).toEqual({ key: 'notice.cart.rows', limit: 2 });
      expect(recognised(patterns, 'cart quantity must be between 1 and 5')).toEqual({
        key: 'notice.cart.quantity',
        limit: 5
      });
      expect(recognised(patterns, 'cart writes are limited to 4 per minute')).toEqual({
        key: 'notice.cart.rate',
        limit: 4
      });
      // 时间窗过去之后，被拒的那一处照常同步
      await windowPassed(shopper);
      expect(await push(shopper, { updates: [{ id: id(products.bulb), quantity: 3 }] })).toEqual({
        receipts: { [id(products.bulb)]: 'applied' }
      });
    } finally {
      await setLimits(defaultLimits);
    }
  });

  it('推送的删除越过写入频率：被删的那一条按记录拒绝，同一批的修改照常生效，整批推送不失败', async () => {
    const shopper = person('cart-delete-rate');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const [x, y] = [cartRowId(key, products.lamp), cartRowId(key, products.bulb)];
    await push(shopper, {
      inserts: [
        { id: x, productId: products.lamp, quantity: 1 },
        { id: y, productId: products.bulb, quantity: 1 }
      ]
    });
    await setLimits({ rows: 50, quantity: 999, rate: 3 });
    try {
      await pinWindow(shopper, 2);
      expect(await push(shopper, { updates: [{ id: y, quantity: 2 }], deletes: [x] })).toEqual({
        receipts: {
          [y]: 'applied',
          [x]: { code: '42501', reason: 'denied', message: 'cart writes are limited to 3 per minute' }
        }
      });
      expect(await cartOf(shopper)).toEqual(
        sortedCart([
          { productId: products.lamp, quantity: 1 },
          { productId: products.bulb, quantity: 2 }
        ])
      );
      expect(await writesOf(shopper)).toBe(3);
      // 时间窗过去之后，被拒的删除照常生效；删除只数一次
      await windowPassed(shopper);
      expect(await push(shopper, { deletes: [x] })).toEqual({ receipts: { [x]: 'applied' } });
      expect(await cartOf(shopper)).toEqual([{ productId: products.bulb, quantity: 2 }]);
      expect(await writesOf(shopper)).toBe(1);
    } finally {
      await setLimits(defaultLimits);
    }
  });

  it('一批两处修改、两处删除，上限是 3：新的时间窗里前三处生效、第四处按记录拒绝，重推一次之后全部生效', async () => {
    const shopper = person('cart-mixed-rate');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const ids = [products.lamp, products.bulb, products.fan, randomUUID()].map(product => ({
      product,
      id: cartRowId(key, product)
    }));
    await push(shopper, { inserts: ids.map(({ id, product }) => ({ id, productId: product, quantity: 1 })) });
    await setLimits({ rows: 50, quantity: 999, rate: 3 });
    try {
      await pinWindow(shopper, 0);
      const first = await push(shopper, {
        updates: [
          { id: ids[0].id, quantity: 2 },
          { id: ids[1].id, quantity: 2 }
        ],
        deletes: [ids[2].id, ids[3].id]
      });
      expect(first).toEqual({
        receipts: {
          [ids[0].id]: 'applied',
          [ids[1].id]: 'applied',
          [ids[2].id]: 'applied',
          [ids[3].id]: { code: '42501', reason: 'denied', message: 'cart writes are limited to 3 per minute' }
        }
      });
      await windowPassed(shopper);
      expect(await push(shopper, { deletes: [ids[3].id] })).toEqual({ receipts: { [ids[3].id]: 'applied' } });
      expect(await cartOf(shopper)).toEqual(
        sortedCart([
          { productId: ids[0].product, quantity: 2 },
          { productId: ids[1].product, quantity: 2 }
        ])
      );
    } finally {
      await setLimits(defaultLimits);
    }
  });

  it('推送删除一条已经不在的行（空删除）：照常回执生效并计入写入次数；超出「每分钟上限加行数上限」的整批推送被拒（只有滥用走得到）', async () => {
    const shopper = person('cart-empty-delete');
    await registerUsers(db, [shopper]);
    await setLimits({ rows: 2, quantity: 999, rate: 3 });
    try {
      await pinWindow(shopper, 3);
      const gone = [randomUUID(), randomUUID(), randomUUID()];
      expect(await push(shopper, { deletes: [gone[0], gone[1]] })).toEqual({
        receipts: { [gone[0]]: 'applied', [gone[1]]: 'applied' }
      });
      expect(await writesOf(shopper)).toBe(5);
      const abuse = await push(shopper, { deletes: [gone[2]] });
      expect(abuse).toMatchObject({ code: '42501', detail: 'cart-rate' });
      expect(await writesOf(shopper)).toBe(5);
      const { rows: logged } = await db.pool.query(
        'SELECT "entityId" FROM public.rx_change WHERE entity = $1 AND bucket = $2 ORDER BY id',
        ['CartItem', `user:${shopper.id}`]
      );
      expect(logged.map(row => row['entityId'])).toEqual([gone[0], gone[1]]);
    } finally {
      await setLimits(defaultLimits);
    }
  });
});

/**
 * AC#4 的两台设备怎样收敛：两台设备都对着临时库跑平台真实的日志同步（`storefront-device.testing.ts`），每一轮照用户端的次序
 * （`apps/storefront/src/app/storefront.ts` 的 `#userRound`）先拉取购物车、再推送购物车，最后拉取个人分区。
 * - 拉取时平台按编辑时刻取舍「本机还没推上去的改动」与「别的设备推上去的同一行」（`LWWConflictResolver`）：两侧比的都是改动在本机
 *   发生的时刻，推送原样把它记在日志的 `createdAt`。本机的改动更早就被远端取代、不再推送；更晚就留着推上去，覆盖服务端的行。
 * - 推送入口自己不比编辑时刻，按行标识插入或覆盖（`rx_batch_upsert`）：推送之前不先拉取的话，行上留下的是后联网的那一台。
 */
describe('同一个账号的两台设备离线各自改同一行，先后联网（AC#4）', () => {
  const devices: StorefrontDevice[] = [];
  afterEach(async () => {
    for (const device of devices.splice(0)) await device.rx.destroy();
  });

  /** 用户端一轮里的同步：连上远端，先拉取购物车、再推送购物车，最后拉取个人分区；每一步都不该有失败或被拒。 */
  async function round(device: StorefrontDevice): Promise<void> {
    const { syncManager } = device.rx;
    await device.rx.connect('supabase');
    expect((await syncManager.pullRepository('public', 'CartItem', { fetchAll: true })).failures).toEqual([]);
    expect(await syncManager.pushRepository('public', 'CartItem')).toMatchObject({ rejected: 0, failures: [] });
    expect((await syncManager.pull({ fetchAll: true })).failures).toEqual([]);
  }
  /** 等时钟走过当前这一毫秒：之后的编辑时刻一定晚于之前的。 */
  async function nextMillisecond(): Promise<void> {
    const now = Date.now();
    while (Date.now() <= now) await new Promise(resolve => setTimeout(resolve, 1));
  }

  /**
   * 两台设备离线之前都同步到了甲 ×1。离线时先改的一台加入丙、改成 4，另把甲改成 2；之后后改的一台加入丙、改成 7。两台按 `order` 先后
   * 联网，先联网的那一台再同步一轮（自动同步的下一轮）。
   *
   * @returns 服务端的购物车；两台设备本机的购物车；后联网的一台联网那一轮之后本机的购物车；丙的日志依次来自哪一台
   */
  async function twoDevices(order: 'earlier-first' | 'later-first') {
    const shopper = person(`cart-two-devices-${order}`);
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const [first, third] = [cartRowId(key, products.lamp), cartRowId(key, products.fan)];
    const caller = { id: shopper.id, pool: db.pool };
    const earlier = await openStorefrontDevice(caller);
    const later = await openStorefrontDevice(caller);
    devices.push(earlier, later);
    await edit(earlier, shopper, first, products.lamp, 1);
    await round(earlier);
    await round(later);
    expect(await quantities(later)).toEqual({ [products.lamp]: 1 });

    await edit(earlier, shopper, third, products.fan, 1);
    await edit(earlier, shopper, third, products.fan, 4);
    await edit(earlier, shopper, first, products.lamp, 2);
    await nextMillisecond();
    await edit(later, shopper, third, products.fan, 1);
    await edit(later, shopper, third, products.fan, 7);

    const [online, offline] = order === 'earlier-first' ? [earlier, later] : [later, earlier];
    await round(online);
    await round(offline);
    const reconnected = await quantities(offline);
    await round(online);
    const device = new Map([
      [earlier.rx.context.clientId, 'earlier'],
      [later.rx.context.clientId, 'later']
    ]);
    const { rows: logged } = await db.pool.query<{ clientId: string }>(
      `SELECT "clientId" FROM public.rx_change WHERE entity = 'CartItem' AND "entityId" = $1 ORDER BY id`,
      [third]
    );
    return {
      cart: await cartOf(shopper),
      devices: { earlier: await quantities(earlier), later: await quantities(later) },
      reconnected,
      log: [...new Set(logged.map(row => device.get(row.clientId)))]
    };
  }

  const converged = { [products.lamp]: 2, [products.fan]: 7 };

  it('先改的一台先联网、后改的一台后联网：丙只有一行、数量是后改的 7，甲是 2；两台设备与服务端一致', async () => {
    const { cart, devices: local, reconnected, log } = await twoDevices('earlier-first');
    expect(cart).toEqual(
      sortedCart([
        { productId: products.lamp, quantity: 2 },
        { productId: products.fan, quantity: 7 }
      ])
    );
    expect(local).toEqual({ earlier: converged, later: converged });
    expect(reconnected).toEqual(converged);
    // 两台的丙都推了上去：后改的一台拉到先改的那一次时，本机的改动更晚、留着推上去
    expect(log).toEqual(['earlier', 'later']);
  });

  it('后改的一台先联网：丙只有一行、数量仍是后改的 7，甲是 2；先改的一台联网那一轮本机的丙就被取代、不再推送，两台设备与服务端一致', async () => {
    const { cart, devices: local, reconnected, log } = await twoDevices('later-first');
    expect(cart).toEqual(
      sortedCart([
        { productId: products.lamp, quantity: 2 },
        { productId: products.fan, quantity: 7 }
      ])
    );
    expect(local).toEqual({ earlier: converged, later: converged });
    expect(reconnected).toEqual(converged);
    expect(log).toEqual(['later']);
  });
});

/**
 * AC#7 的行数上限在真实的日志同步上怎样回到用户端：照用户端一轮的次序（`#pushCart`）先拉取购物车、再推送。用户端在一轮开始时
 * 不能假定本机购物车的行已经定下来：拉取要好几次网络往返，用户这时加入的商品落库之后就赶上了这一轮的推送。
 */
describe('购物车已到行数上限，一轮拉取购物车的途中又加入一件商品（AC#7）', () => {
  const devices: StorefrontDevice[] = [];
  afterEach(async () => {
    for (const device of devices.splice(0)) await device.rx.destroy();
  });

  it('拉取不推送、不上报被拒；新加入的一行在这一轮的推送里按记录被拒，推送的结果与同步状态都交出这一条，本机这一行随之移除；它不在这一轮开始时本机的购物车里', async () => {
    const shopper = person('cart-rows-mid-round');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const [first, second] = [cartRowId(key, products.lamp), cartRowId(key, products.bulb)];
    const device = await openStorefrontDevice({ id: shopper.id, pool: db.pool });
    devices.push(device);
    const { syncManager } = device.rx;
    await edit(device, shopper, first, products.lamp, 1);
    await device.rx.connect('supabase');
    expect(await syncManager.pushRepository('public', 'CartItem')).toMatchObject({ pushed: 1, rejected: 0 });
    await setLimits({ rows: 1, quantity: 999, rate: 60 });
    try {
      // 一轮开始时本机购物车的行（用户端旧的做法在这里记下行与商品的对应）
      const atRoundStart = await quantities(device);
      const watch = watchRejections(device);
      try {
        const pulling = syncManager.pullRepository('public', 'CartItem', { fetchAll: true });
        await edit(device, shopper, second, products.bulb, 1);
        expect((await pulling).failures).toEqual([]);
        expect(watch.reported).toEqual([]);
        expect(await syncManager.pushRepository('public', 'CartItem')).toMatchObject({
          pushed: 0,
          rejected: 1,
          failures: []
        });
      } finally {
        watch.stop();
      }
      const rejected = expect.objectContaining({
        namespace: 'public',
        entity: 'CartItem',
        entityId: second,
        op: 'INSERT',
        code: '42501',
        reason: 'denied',
        message: 'cart can hold at most 1 items'
      });
      expect(watch.reported).toEqual([[rejected]]);
      expect(device.rx.syncState.snapshot.lastRejections).toEqual([rejected]);
      expect(atRoundStart).toEqual({ [products.lamp]: 1 });
      expect(await quantities(device)).toEqual({ [products.lamp]: 1 });
      expect(await cartOf(shopper)).toEqual([{ productId: products.lamp, quantity: 1 }]);
    } finally {
      await setLimits(defaultLimits);
    }
  });
});

/**
 * ADMIN-US-288 的请求预算：用户端只改了购物车时，那一轮只同步购物车（`apps/storefront/src/app/storefront.ts` 的 `#cartRound`），
 * 先拉取购物车、再推送、再拉一次购物车对账。这里照这个次序在平台真实的日志同步上数经网关调用的函数，固定为回归基线。
 * - 购物车只在本人分区中，空查次数不随工作台个数变化。三个入口各核对一次身份，写回执前再复核一次。
 */
describe('只改了购物车的一轮：平台请求预算（ADMIN-US-288 AC#8）', () => {
  const devices: StorefrontDevice[] = [];
  afterEach(async () => {
    for (const device of devices.splice(0)) await device.rx.destroy();
  });

  /** 只同步购物车的一轮，交回这一轮经网关调用的各个函数的次数。 */
  async function cartRound(device: StorefrontDevice, calls: string[]): Promise<Record<string, number>> {
    const { syncManager } = device.rx;
    calls.length = 0;
    expect((await syncManager.pullRepository('public', 'CartItem', { fetchAll: true })).failures).toEqual([]);
    expect(await syncManager.pushRepository('public', 'CartItem')).toMatchObject({ rejected: 0, failures: [] });
    expect((await syncManager.pullRepository('public', 'CartItem', { fetchAll: true })).failures).toEqual([]);
    const counts: Record<string, number> = {};
    for (const name of calls) counts[name] = (counts[name] ?? 0) + 1;
    return counts;
  }

  /**
   * 一台设备同步过一轮之后（快照已经拉完）再加入一件商品，数这一轮。
   *
   * @param workbenches - 另有几个可读工作台
   */
  async function addOneAfterSynced(workbenches: number): Promise<Record<string, number>> {
    const shopper = person(`budget-shopper-${workbenches}`);
    await registerUsers(db, [shopper]);
    for (let index = 0; index < workbenches; index++) {
      const admin = person(`budget-admin-${workbenches}-${index}`);
      await registerUsers(db, [admin]);
      await workbenchWithEditor(admin, shopper);
    }
    const key = await keyOf(shopper);
    const calls: string[] = [];
    const device = await openStorefrontDevice({ id: shopper.id, pool: db.pool, calls });
    devices.push(device);
    const refresh = vi.spyOn(device.rx.syncManager, 'refreshPullableCount');
    await device.rx.connect('supabase');
    await edit(device, shopper, cartRowId(key, products.lamp), products.lamp, 1);
    await cartRound(device, calls);
    // 首次订阅的所有频道只触发一次重算，等它结束再计量下一轮。
    await Promise.all(refresh.mock.results.map(result => result.value));
    expect(refresh).toHaveBeenCalledOnce();
    await edit(device, shopper, cartRowId(key, products.bulb), products.bulb, 1);
    return cartRound(device, calls);
  }

  it('游标不变时仍按读取授权清理，恢复后从快照重建', async () => {
    const shopper = person('exchange-permissions');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    await push(shopper, { inserts: [{ id: cartRowId(key, products.lamp), productId: products.lamp, quantity: 3 }] });
    const device = await openStorefrontDevice({ id: shopper.id, pool: db.pool });
    devices.push(device);
    await device.rx.connect('supabase');
    for (const verified of [true, false, true]) {
      await registerUsers(db, [{ ...shopper, verified }]);
      const result = await device.rx.syncManager.pull({ fetchAll: true });
      expect(result.failures).toEqual([]);
      expect(await quantities(device)).toEqual(verified ? { [products.lamp]: 3 } : {});
    }
  });

  it('批读首页保留快照与增量的分页进度，续页不会跨过并发写入', async () => {
    const shopper = person('exchange-pages');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const inserts = [products.lamp, products.bulb].map(productId => ({
      id: cartRowId(key, productId),
      productId,
      quantity: 1
    }));
    await push(shopper, { inserts });
    const device = await openStorefrontDevice({ id: shopper.id, pool: db.pool });
    devices.push(device);
    await device.rx.connect('supabase');
    const pull = (fetchAll: boolean) =>
      device.rx.syncManager.pullRepository('public', 'CartItem', { limit: 1, fetchAll });
    expect(await pull(false)).toMatchObject({ hasMore: true, failures: [] });
    expect(Object.keys(await quantities(device))).toHaveLength(1);
    await push(shopper, { updates: [{ id: inserts[0].id, quantity: 2 }] });
    expect(await pull(true)).toMatchObject({ hasMore: false, failures: [] });
    expect(await quantities(device)).toEqual({ [products.lamp]: 2, [products.bulb]: 1 });
    await push(shopper, { updates: inserts.map(({ id }) => ({ id, quantity: 3 })) });
    expect(await pull(false)).toMatchObject({ hasMore: true, failures: [] });
    expect(await pull(false)).toMatchObject({ hasMore: false, failures: [] });
    expect(await quantities(device)).toEqual({ [products.lamp]: 3, [products.bulb]: 3 });
  });

  it('拒绝指定别人的个人区，远端身份变化时不返回分区与数据', async () => {
    const shopper = person('exchange-guard');
    await registerUsers(db, [shopper]);
    const params = JSON.stringify([
      { namespace: 'public', entity: 'CartItem', bucket: `user:${randomUUID()}`, cursor: 0 }
    ]);
    expect(await as(shopper, 'SELECT public.rx_sync_exchange(public.rx_backend_id(), $1, 10)', [params])).toMatchObject(
      { code: '22023' }
    );
    const backend = rows(await as(shopper, 'SELECT public.rx_backend_id() AS id'))[0]['id'];
    expect(
      rows(await as(shopper, 'SELECT public.rx_sync_exchange($1, $2, 10) AS response', [randomUUID(), params]))
    ).toEqual([{ response: { backendId: backend } }]);
  });

  it.each([0, 1, 3])('有 %i 个可读工作台的账号只拉本人分区，共 7 次，只有一次写入', async workbenches => {
    expect(await addOneAfterSynced(workbenches)).toEqual({
      rx_backend_id: 4,
      rx_sync_exchange: 2,
      rx_mutations: 1
    });
  });
});

describe('探不出别人的购物车（AC#17）', () => {
  it('成员与 B 由 A 的用户标识与公开商品按平台关联行的公式与别的公开规则算出标识：探针回答不存在，经推送入口改写与改写一条不存在的行结果相同，A 的购物车不变', async () => {
    const [alice, bob] = [person('probe-alice'), person('probe-bob')];
    const [admin, editor] = [person('probe-admin'), person('probe-editor')];
    await registerUsers(db, [alice, bob, admin, editor]);
    // 成员：工作台的编辑者，授权函数交出工作台的 edit（另有自己的个人分区）
    const workbench = await workbenchWithEditor(admin, editor);
    expect(rows(await as(editor, 'SELECT scope, permissions FROM public.rx_caller_grants()'))).toEqual([
      { scope: workbench, permissions: [...rolePresets.editor] },
      { scope: `user:${editor.id}`, permissions: ['read', 'edit'] }
    ]);
    const aliceKey = await keyOf(alice);
    await push(alice, {
      inserts: [products.lamp, products.bulb].map(product => ({
        id: cartRowId(aliceKey, product),
        productId: product,
        quantity: 1
      }))
    });
    const before = await cartOf(alice);
    const formulas = (productId: string) => [
      ...['CartItem', table].map(name =>
        junctionEntityId({ namespace: 'public', name }, [
          { foreignKey: 'userId', id: alice.id, uuid: true },
          { foreignKey: 'productId', id: productId, uuid: true }
        ])
      ),
      createHash('sha256')
        .update(`${alice.id}:${productId}`)
        .digest('hex')
        .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
    ];
    const guesses = Object.values(products).flatMap(formulas);
    const probe = async (who: Identity, ids: string[]) =>
      rows(await as(who, "SELECT public.rx_existing_ids($1, 'public', $2::text[]) AS ids", [table, ids]))[0]?.['ids'];
    // 对照：探针本身看得到 A 的行，只是按公开规则算出的标识都不是 A 的行
    const real = cartRowId(aliceKey, products.lamp);
    const nowhere = randomUUID();
    const shape = (outcome: Awaited<ReturnType<typeof push>>, entityId: string) =>
      JSON.stringify(outcome).replaceAll(entityId, '<id>');
    for (const who of [editor, bob]) {
      expect(await probe(who, guesses)).toEqual([]);
      expect(await probe(who, [real])).toEqual([real]);
      // 经推送入口（带逐实体回执）改写：每个猜出的标识与一条不存在的行逐字相同，都按记录被拒
      const missing = await push(who, { updates: [{ id: nowhere, quantity: 9 }] });
      expect(missing).toMatchObject({ receipts: { [nowhere]: { code: expect.any(String) } } });
      for (const guess of guesses)
        expect(shape(await push(who, { updates: [{ id: guess, quantity: 9 }] }), guess)).toBe(shape(missing, nowhere));
    }
    expect(await cartOf(alice)).toEqual(before);
  });
});

// 这两条要全量重跑产品迁移（一条逐个文件暂停），机器忙时远超默认的 20 秒
describe('重跑产品迁移（AC#14、AC#15）', () => {
  it('在定义授权函数与分区函数的每个文件提交之后暂停：另一条连接上邮箱已验证的用户都得到自己的个人分区，写一行购物车成功', async () => {
    const shopper = person('cart-rerun');
    await registerUsers(db, [shopper]);
    const key = await keyOf(shopper);
    const watcher = new pg.Pool({ ...db.connection, user: 'postgres', max: 2 });
    try {
      const defining = /CREATE OR REPLACE FUNCTION public\.rx_caller_(grants|buckets)\(/;
      const migrations = await readMigrations();
      const pauses = migrations.filter(migration => defining.test(migration.sql)).map(migration => migration.name);
      expect(pauses).toEqual(
        expect.arrayContaining(['202611290001_rx_caller_grants.sql', '202612130281_caller_buckets.sql'])
      );
      const own = { scope: `user:${shopper.id}`, permissions: ['read', 'edit'] };
      let quantity = 0;
      for (const migration of migrations) {
        await db.pool.query(migration.sql);
        if (!pauses.includes(migration.name)) continue;
        const where = `重跑到 ${migration.name}`;
        expect(
          rows(await as(shopper, 'SELECT scope, permissions FROM public.rx_caller_grants()', [], watcher)),
          where
        ).toEqual([own]);
        expect(rows(await as(shopper, 'SELECT public.rx_caller_buckets() AS b', [], watcher))[0]['b'], where).toContain(
          own.scope
        );
        quantity += 1;
        const written = await push(
          shopper,
          { inserts: [{ id: cartRowId(key, products.lamp), productId: products.lamp, quantity }] },
          watcher
        );
        expect(written, where).toEqual({ receipts: { [cartRowId(key, products.lamp)]: 'applied' } });
      }
      expect(await cartOf(shopper)).toEqual([{ productId: products.lamp, quantity }]);
    } finally {
      await watcher.end();
    }
  }, 180_000);

  it('有购物车行与日志的库连续两次执行产品迁移：购物车、同步登记表、已有日志的内容与时间戳、密钥与上限都不变，没有新日志', async () => {
    const snapshot = async () => {
      const read = async (sql: string) => (await db.pool.query<{ row: string }>(sql)).rows.map(row => row.row);
      return {
        cart: await read('SELECT t::text AS row FROM public.storefront_cart_items t ORDER BY id'),
        registration: await read("SELECT t::text AS row FROM public.rx_sync_entity t WHERE entity = 'CartItem'"),
        logs: await read("SELECT t::text AS row FROM public.rx_change t WHERE entity = 'CartItem' ORDER BY id"),
        history: await read(
          "SELECT t::text AS row FROM public.rx_change_history t WHERE entity = 'CartItem' ORDER BY id"
        ),
        keys: await read('SELECT t::text AS row FROM admin_private.cart_keys t ORDER BY user_id'),
        limits: await read('SELECT t::text AS row FROM admin_private.cart_limits t'),
        writes: await read('SELECT t::text AS row FROM admin_private.cart_writes t ORDER BY user_id')
      };
    };
    const before = await snapshot();
    expect(before.cart.length).toBeGreaterThan(0);
    expect(before.logs.length).toBeGreaterThan(0);
    for (let round = 0; round < 2; round++) await rerunProductMigrations(db.pool);
    expect(await snapshot()).toEqual(before);
  }, 180_000);
});
