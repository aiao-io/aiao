import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { teamAccessScope, type Identity } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { readApplication } from './application.js';
import { installSetBaseline, verifyInstallSet } from './install-check.js';
import { digestOf, overridesOf } from './install-digest.testing.js';
import {
  detectStartPoint,
  InjectedInstallFailure,
  installAdmin,
  InstallRefused,
  platformScripts,
  platformSqlDirectory,
  teamScripts,
  type InstallConnection
} from './install.js';
import { readMigrations } from './migrate.js';
import { releasedInstall } from './released-install.testing.js';
import { CollaborationRepository } from './repository.js';
import { rollBackShop, shopApplication, shopEntities, shopLogRows, withShop } from './shop-application.testing.js';
import {
  asCaller,
  cartPayload,
  cartRowId,
  cartWritesOf,
  pinCartWindow,
  pushCart,
  type CartBatch,
  type CartPayload,
  type CartReceipt
} from './storefront-cart.testing.js';
import { edit, openStorefrontDevice, quantities, round, type StorefrontDevice } from './storefront-device.testing.js';
import { hostRefusalState } from './team-extension.js';
import {
  installOn,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase,
  type TestUser
} from './test-database.testing.js';

/**
 * 从已发布的版本升级（平台 US-250，ADMIN-US-281 AC#5、AC#11、AC#12）。平台的日志同步 SQL 与产品迁移都取自发布标签 v0.0.31：装一个那时的库，
 * 照那时的样子写进商品、购物车与订单，再跑一次现在的安装步骤。
 * - 重跑一次安装就升好：起点认得出「平台齐全，但是旧版」，不要求从空库重建；只重跑产品迁移与安装集核对遇到它就停下，写明去跑安装步骤。
 *   误跑过系统表脚本的旧库也一样，直接安装。
 * - 有人在用也升得成：升级途中推购物车、下单的请求等到平台事务提交，之后都成功；之后每次发布重跑产品迁移，某个文件被数据库当成死锁
 *   退掉时只重来那一个。
 * - 设备不用做任何事：升级之前同步到哪里，之后就从哪里接着拉；推过的改动再推一次认得出来，攒着没推的照常推。
 * - 日志照业务表核对过一遍：没写进日志的改动补上一条，按区拉取的结果就是业务表。
 * - 旧日志里有表里对不上的内容：停下来逐条列出，部署方看过之后用两个设置之一放行。
 * - 退回旧版再升级，或者没跑退回脚本就换回了旧版：都是再装一次就好，几段时间里推过的照样认得出来。
 * - 商品迁移的新写法（US-344）盖在旧版上：只换掉两个触发器函数的定义。
 * - 旧版总是把商城一起装上：升级时要给出商城的应用目录（`shop/`），漏给就在动库之前停下（US-344 AC#4、AC#8）。升级之后不想要它了，照它的回滚
 *   说明撤掉，以后不带目录安装。
 * - 宿主模式不执行平台脚本：写明宿主先升级哪几份、按什么次序。
 */
const tag = 'v0.0.31';
const released = await releasedInstall(tag);
afterAll(() => released?.remove());
/** 没有标签时跳过，原因写在用例名里（CI 上没有就报错，见 {@link releasedInstall}）。 */
const reason = released ? '' : `（跳过：git 里没有 ${tag} 标签，先取来发布标签）`;

/** 用那个版本的安装文件装一个库：那时商城的迁移与协作包的在同一个目录里，一起装上。 */
function releasedDatabase(name: string): Promise<TestDatabase> {
  if (!released) throw new Error(`git has no tag ${tag}`);
  const { platform, migrations } = released;
  return startTestDatabase({ name, poolSize: 8, installOptions: { platform, migrations } });
}

/** 按协作包加商城的基线判定起点。 */
const startPointOf = async (pool: pg.Pool) =>
  detectStartPoint(pool, 'standalone', await installSetBaseline({}, await readApplication(shopApplication)));
const rerunMigrations = (pool: pg.Pool) => rerunProductMigrationsOn(pool, undefined, shopApplication);

/** 一个目录下的几份平台脚本，按给出的次序。 */
const scriptsIn = (directory: string, scripts: readonly string[]) =>
  Promise.all(scripts.map(script => readFile(path.join(directory, script), 'utf8')));
/** 手工升级、退回时的做法：几份脚本依次放进同一个事务，语句时限关掉。 */
async function inOneTransaction(pool: pg.Pool, scripts: readonly string[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(['BEGIN; SET LOCAL statement_timeout = 0;', ...scripts, 'COMMIT;'].join('\n'));
  } finally {
    client.release(true);
  }
}

/** 同一条连接，执行完 `stops` 里的语句之后停一下：先等那件事办完，再往下执行。 */
const stoppingAfter = (client: pg.PoolClient, stops: ReadonlyMap<string, () => Promise<void>>): InstallConnection => ({
  query: async (sql: string) => {
    const result = await client.query(sql);
    await stops.get(sql)?.();
    return result;
  }
});
/** 这个库里有几个会话在等锁。 */
const waitingForLocks = (pool: pg.Pool) =>
  countOf(pool, "pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");

const person = (name: string): Identity & TestUser => ({
  id: randomUUID(),
  email: `${name}@example.test`,
  verified: true
});
const products = { lamp: randomUUID(), bulb: randomUUID(), fan: randomUUID(), shade: randomUUID() };

/** 一张表（可以带条件）有几行。 */
const countOf = async (pool: pg.Pool, table: string) =>
  Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

/** 一台设备手里的一个分区：行标识 → 整行，和拉到了哪一条日志。 */
interface Held {
  readonly rows: Record<string, unknown>;
  readonly since: number;
}
/** 一个分区：实体、表、分区键，和由谁来拉。 */
interface Partition {
  readonly entity: string;
  readonly table: string;
  readonly bucket: string;
  readonly reader: Identity;
}
/** 按区拉取：从手里的日志编号往后，逐条照做到手里的这一份上。 */
async function pull(pool: pg.Pool, partition: Partition, held: Held = { rows: {}, since: 0 }): Promise<Held> {
  const { entity, bucket, reader } = partition;
  const outcome = await asCaller(
    pool,
    reader,
    `SELECT id, type, "entityId", patch FROM public.rx_pull_bucket_changes($1, 1000, 'public', $2, $3)`,
    [held.since, entity, bucket]
  );
  if ('error' in outcome) throw new Error(outcome.error);
  const rows = new Map(Object.entries(held.rows));
  for (const { type, entityId, patch } of outcome.rows) {
    if (type === 'DELETE') rows.delete(String(entityId));
    else rows.set(String(entityId), patch);
  }
  return { rows: Object.fromEntries(rows), since: Number(outcome.rows.at(-1)?.['id'] ?? held.since) };
}
/** 数据库的时间写法（UTC 会话下的 `to_jsonb`）换成日志里的写法（毫秒、带 Z）；别的值原样。 */
const logTime = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+\+00:00$/.test(value) ? new Date(value).toISOString() : value;
/** 几行里的时间列都换成日志里的写法。 */
const inLogTimes = (rows: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(rows).map(([id, row]) => [
      id,
      Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([name, value]) => [name, logTime(value)]))
    ])
  );
/** 业务表里这个分区的行：行标识 → 整行。时间列按日志的写法给，才能跟拉到的逐字比。 */
async function storedIn(pool: pg.Pool, { table, bucket }: Partition): Promise<Record<string, unknown>> {
  const { rows } = await pool.query<{ id: string; row: unknown }>(
    `SELECT id::text, to_jsonb(t) AS row FROM public.${table} t WHERE rx_bucket = $1`,
    [bucket]
  );
  return inLogTimes(Object.fromEntries(rows.map(({ id, row }) => [id, row])));
}

/** 一个账号的购物车分区。 */
const cartPartition = (reader: Identity): Partition => ({
  entity: 'CartItem',
  table: 'storefront_cart_items',
  bucket: `user:${reader.id}`,
  reader
});
/** 访客写得了，或者没开行级安全、访客读得到的平台表。 */
const openPlatformTables = async (pool: pg.Pool) =>
  (
    await pool.query<{ name: string }>(
      `SELECT relname AS name FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname LIKE 'rx\\_%'
         AND (has_table_privilege('anon', oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
           OR (NOT relrowsecurity AND has_table_privilege('anon', oid, 'SELECT')))
       ORDER BY 1`
    )
  ).rows.map(({ name }) => name);

/** 一个账号自己的购物车密钥，行标识由它派生。 */
async function cartKeyOf(pool: pg.Pool, who: Identity): Promise<string> {
  const outcome = await asCaller(pool, who, 'SELECT public.storefront_cart_key() AS key');
  if ('error' in outcome) throw new Error(outcome.error);
  return String(outcome.rows[0]['key']);
}
/** 服务端的购物车：商品 → 数量。 */
const cartOf = async (pool: pg.Pool, who: Identity): Promise<Record<string, number>> =>
  Object.fromEntries(
    (
      await pool.query<{ productId: string; quantity: number }>(
        'SELECT "productId"::text, quantity FROM public.storefront_cart_items WHERE "userId" = $1',
        [who.id]
      )
    ).rows.map(row => [row.productId, row.quantity])
  );

describe.skipIf(!released)(`从 ${tag} 装的库升级${reason}`, () => {
  const [admin, alice, bob, carol, dave, erin] = ['admin', 'alice', 'bob', 'carol', 'dave', 'erin'].map(person);
  const shoppers = [alice, bob, carol, dave, erin];
  const workspace = { teamId: randomUUID(), appId: 'assets' };
  const partitions: readonly Partition[] = [
    { entity: 'PublishedCatalogItem', table: 'published_catalog_items', bucket: 'public', reader: alice },
    { entity: 'AdminOrder', table: 'admin_orders', bucket: teamAccessScope(workspace), reader: admin },
    { entity: 'AdminOrderItem', table: 'admin_order_items', bucket: teamAccessScope(workspace), reader: admin },
    ...shoppers.flatMap(reader => [
      cartPartition(reader),
      { entity: 'MyOrder', table: 'storefront_my_orders', bucket: `user:${reader.id}`, reader }
    ])
  ];

  let db: TestDatabase;
  /** 每个账号的购物车行标识：账号 → 商品 → 行标识。 */
  const rowIds = new Map<string, Record<keyof typeof products, string>>();
  /** 升级之前推上去的每一份载荷，和当时的回执。 */
  const pushed: { who: Identity; payload: CartPayload; receipts: Record<string, CartReceipt> }[] = [];
  /** 升级之前就在设备上改好、还没推的一份。 */
  let unsent: CartPayload;
  /** 升级之前同步过的设备手里的每个分区，次序与 `partitions` 相同。 */
  let held: Held[];
  /** erin 的设备：升级之前离线改过，之后才连上。 */
  let device: StorefrontDevice;
  /** alice 的设备：升级途中推送。 */
  let phone: StorefrontDevice;
  /** 它发出的请求，按次序记函数名。 */
  const phoneCalls: string[] = [];

  const idOf = (who: Identity, product: keyof typeof products) => {
    const ids = rowIds.get(who.id);
    if (!ids) throw new Error(`no cart key for ${who.email}`);
    return ids[product];
  };
  const inCart = (who: Identity, product: keyof typeof products, quantity: number) => ({
    id: idOf(who, product),
    productId: products[product],
    quantity
  });
  async function push(who: Identity, batch: CartBatch, clientId = `phone-${who.id}`): Promise<void> {
    const payload = cartPayload(who, batch, clientId);
    const result = await pushCart(db.pool, who, payload);
    if ('error' in result) throw new Error(result.error);
    expect(new Set(Object.values(result.receipts))).toEqual(new Set(['applied']));
    pushed.push({ who, payload, receipts: result.receipts });
  }
  /** 同一行在推送之前先改过一次：业务写仍是最后的样子，源变更多一条。 */
  function afterAnEarlierEdit(payload: CartPayload, who: Identity, id: string): CartPayload {
    const [upserts, deletes, changes, updates] = payload;
    const [, , earlier] = cartPayload(who, { updates: [{ id, quantity: 9 }] }, `phone-${who.id}`);
    return [upserts, deletes, JSON.stringify([...JSON.parse(earlier), ...JSON.parse(changes)]), updates];
  }
  const catalogItem = (id: string, name: string, price: number, visibility: 'public' | 'internal') =>
    db.pool.query(
      `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
       VALUES ($1, $2, 'catalog', 'CatalogItem', $3, $4)
       ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
      [workspace.teamId, workspace.appId, id, JSON.stringify({ name, category: '家居', price, visibility })]
    );
  /** 以登录账号执行一条订单命令，返回回执。 */
  async function order(who: Identity, command: string, body: Record<string, unknown>) {
    const outcome = await asCaller(db.pool, who, `SELECT public.${command}($1::jsonb) AS receipt`, [
      JSON.stringify({ initiator: who.id, ...body })
    ]);
    if ('error' in outcome) throw new Error(outcome.error);
    expect(outcome.rows[0]['receipt']).toMatchObject({ status: 'applied' });
  }
  const checkout = (who: Identity, id: string, items: readonly (readonly [keyof typeof products, number, number])[]) =>
    order(who, 'storefront_place_order', {
      id,
      items: items.map(([product, quantity, unitPrice]) => ({ productId: products[product], quantity, unitPrice }))
    });

  /** 日志里现在最后一条的编号。 */
  const lastChange = async () => Number((await db.pool.query('SELECT max(id) AS id FROM public.rx_change')).rows[0].id);
  /** 推过的每一份载荷再推一次：回执与当时一样，库里什么都不变。 */
  async function expectAllRecognized(): Promise<void> {
    const before = await digestOf(db.pool);
    for (const { who, payload, receipts } of pushed)
      expect(await pushCart(db.pool, who, payload), who.email).toEqual({ receipts });
    expect(await digestOf(db.pool)).toEqual(before);
  }
  /** 每个分区按区拉取的结果就是业务表：升级之前同步过的设备接着拉、新设备从头拉都一样。 */
  async function expectPullsMatchTables(): Promise<void> {
    for (const [index, partition] of partitions.entries()) {
      const label = `${partition.entity} ${partition.bucket}`;
      const stored = await storedIn(db.pool, partition);
      // 升级之前就拉到手里、这回没有变的行，时间还是旧版服务端的写法，比时刻；之后拉到的要逐字一样
      expect(inLogTimes((await pull(db.pool, partition, held[index])).rows), label).toEqual(stored);
      expect((await pull(db.pool, partition)).rows, label).toEqual(stored);
    }
  }
  /**
   * 照部署手册的次序，在一个事务里把平台 SQL 换回旧版：旧版的 02、04、产品的三个覆盖、`extra`、旧版的权限脚本。旧版的权限脚本把授权函数授给了
   * 访客，跑完收回。
   */
  async function backToReleased(extra: readonly string[] = []): Promise<void> {
    if (!released) throw new Error(`git has no tag ${tag}`);
    const [sync, utils, grants] = await scriptsIn(released.platform, [
      '02-rx-sync-functions.sql',
      '04-rx-utils-functions.sql',
      'production/rx-change-grants.sql'
    ]);
    const overrides = (await overridesOf(db.pool)).map(({ definition }) => `${definition};`);
    const revoke = 'REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;';
    await inOneTransaction(db.pool, [sync, utils, ...overrides, ...extra, grants, revoke]);
    expect((await startPointOf(db.pool)).kind).toBe('platform-outdated');
  }

  beforeAll(async () => {
    db = await releasedDatabase('admin-install-upgrade');
    await registerUsers(db, [admin, ...shoppers]);
    await new CollaborationRepository(db.pool).initialize({
      ...workspace,
      name: '升级',
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
    for (const who of shoppers) {
      const key = await cartKeyOf(db.pool, who);
      const { lamp, bulb, fan, shade } = products;
      rowIds.set(who.id, {
        lamp: cartRowId(key, lamp),
        bulb: cartRowId(key, bulb),
        fan: cartRowId(key, fan),
        shade: cartRowId(key, shade)
      });
    }
  }, 240_000);
  afterAll(async () => {
    await device?.rx.destroy();
    await phone?.rx.destroy();
    await db?.stop();
  });

  it('旧库照常营业：商品上架、改价与下架，几个账号推购物车的增、改、删，下单清掉购物车', async () => {
    // 商品：台灯改过价，风扇上架又下架，灯罩后来才上架
    await catalogItem(products.lamp, '台灯', 99, 'public');
    await catalogItem(products.bulb, '灯泡', 5, 'public');
    await catalogItem(products.fan, '风扇', 59, 'public');
    await catalogItem(products.shade, '灯罩', 19, 'internal');
    await catalogItem(products.lamp, '台灯', 89, 'public');
    await catalogItem(products.fan, '风扇', 59, 'internal');
    await catalogItem(products.shade, '灯罩', 19, 'public');

    // alice 有两台设备：手机上加入两件、改数量、移除一件，平板上又移除了一次同一件
    await push(alice, { inserts: [inCart(alice, 'lamp', 1), inCart(alice, 'bulb', 1)] });
    await push(alice, { updates: [{ id: idOf(alice, 'lamp'), quantity: 3 }] });
    await push(alice, { deletes: [idOf(alice, 'bulb')] });
    await push(alice, { deletes: [idOf(alice, 'bulb')] }, `tablet-${alice.id}`);
    // bob 一批里又改、又删、又加
    await push(bob, { inserts: [inCart(bob, 'lamp', 2), inCart(bob, 'bulb', 4)] });
    await push(bob, {
      inserts: [inCart(bob, 'shade', 1)],
      updates: [{ id: idOf(bob, 'lamp'), quantity: 5 }],
      deletes: [idOf(bob, 'bulb')]
    });
    // carol 下单清掉两件，之后又加了一件；另一张订单取消了
    await push(carol, { inserts: [inCart(carol, 'lamp', 1), inCart(carol, 'bulb', 2)] });
    await checkout(carol, randomUUID(), [
      ['lamp', 1, 89],
      ['bulb', 2, 5]
    ]);
    expect(await cartOf(db.pool, carol)).toEqual({});
    await push(carol, { inserts: [inCart(carol, 'shade', 1)] });
    const cancelled = randomUUID();
    await checkout(carol, cancelled, [['bulb', 1, 5]]);
    await order(carol, 'storefront_cancel_order', { key: randomUUID(), orderId: cancelled });
    await push(dave, { inserts: [inCart(dave, 'lamp', 1)] });
    // 工作台自己建的一张订单
    const id = randomUUID();
    await order(admin, 'admin_order_command', {
      key: randomUUID(),
      type: 'create',
      ...workspace,
      order: { id, number: 'WB-1', amount: 3 },
      items: [{ id: randomUUID(), name: '螺丝', unitPrice: 1.5, quantity: 2 }]
    });

    // erin 用真的用户端：同步过一轮，之后离线改了数量、又加了一件
    device = await openStorefrontDevice({ id: erin.id, pool: db.pool });
    await edit(device, erin, idOf(erin, 'lamp'), products.lamp, 1);
    await round(device);
    await device.rx.disconnect('supabase');
    await edit(device, erin, idOf(erin, 'lamp'), products.lamp, 4);
    await edit(device, erin, idOf(erin, 'bulb'), products.bulb, 2);
    expect(await cartOf(db.pool, erin)).toEqual({ [products.lamp]: 1 });
    // alice 另有一台也是真的用户端：同步过一轮，改了数量还没推
    phone = await openStorefrontDevice({ id: alice.id, pool: db.pool, calls: phoneCalls });
    await round(phone);
    await edit(phone, alice, idOf(alice, 'lamp'), products.lamp, 8);
    expect(await cartOf(db.pool, alice)).toEqual({ [products.lamp]: 3 });

    // 别的设备都同步到了这里；bob 离线又改了三处（台灯改了两次），还没推
    held = await Promise.all(partitions.map(partition => pull(db.pool, partition)));
    const batch: CartBatch = {
      inserts: [inCart(bob, 'fan', 1)],
      updates: [{ id: idOf(bob, 'lamp'), quantity: 6 }],
      deletes: [idOf(bob, 'shade')]
    };
    unsent = afterAnEarlierEdit(cartPayload(bob, batch, `phone-${bob.id}`), bob, idOf(bob, 'lamp'));
    // 运维停着触发器改过两行：日志里没有这两次
    await db.pool.query(`
      ALTER TABLE public.storefront_cart_items DISABLE TRIGGER USER;
      UPDATE public.storefront_cart_items SET quantity = 7 WHERE "userId" = '${dave.id}';
      ALTER TABLE public.storefront_cart_items ENABLE TRIGGER USER;
      ALTER TABLE public.admin_orders DISABLE TRIGGER USER;
      UPDATE public.admin_orders SET number = 'WB-1-A' WHERE id = '${id}';
      ALTER TABLE public.admin_orders ENABLE TRIGGER USER;`);
  }, 120_000);

  it('起点是「平台齐全，但是旧版」：只重跑产品迁移被拒，安装集核对只指出这一处，两处都写明去跑安装步骤', async () => {
    const before = await digestOf(db.pool);
    const startPoint = await startPointOf(db.pool);
    expect(startPoint.kind).toBe('platform-outdated');
    expect(startPoint.evidence).toEqual(
      expect.arrayContaining([
        'missing platform tables of this version: rx_change_pending, rx_push_receipt, rx_push_client',
        'platform functions from an older version of: 02-rx-sync-functions.sql, 04-rx-utils-functions.sql',
        'the change log has not been rebuilt from the tables yet (no rx_change_before_rebuild)'
      ])
    );
    const refused = await rerunMigrations(db.pool).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain('run the install step (rx-collaboration:install)');
    const deviations = await verifyInstallSet(db.pool, withShop);
    expect(deviations).toHaveLength(1);
    expect(deviations[0]).toContain('is an older version than this package');
    expect(deviations[0]).toContain('run the install step (rx-collaboration:install)');
    expect(await digestOf(db.pool)).toEqual(before);
  });

  it('不给商城的目录：安装在动库之前就停下，写明登记过的是哪五个实体、要给哪个目录，库里没有任何变化', async () => {
    const before = await digestOf(db.pool);
    const refused = await installOn(db.pool).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    const { startPoint, message } = refused as InstallRefused;
    expect(startPoint.kind).toBe('unknown-application');
    expect(startPoint.evidence.at(-1)).toContain(shopEntities.map(([, entity]) => `public.${entity}`).join(', '));
    expect(message).toContain('for such a database give the application directory of the shop');
    expect(await digestOf(db.pool)).toEqual(before);
  });

  it.each(platformScripts.upgrade)(
    '执行完 %s 之后失败：平台事务整个回滚，库与升级之前一样',
    async failAfter => {
      const before = await digestOf(db.pool);
      const failed = await installOn(db.pool, { ...withShop, failAfter }).catch((error: unknown) => error);
      expect(failed).toBeInstanceOf(InjectedInstallFailure);
      expect(await digestOf(db.pool)).toEqual(before);
    },
    60_000
  );

  it('重跑一次安装就升好，途中有人推购物车、有人下单也一样：两个请求等到平台事务提交，之后都成功；安装集核对通过', async () => {
    const [locking] = await scriptsIn(await platformSqlDirectory(), platformScripts.upgrade.slice(0, 1));
    const sent = phoneCalls.length;
    let requests = Promise.allSettled<unknown>([]);
    const stops = new Map([
      // 第一份脚本把要用的表一次锁齐，之后来的请求都等着
      [
        locking,
        async () => {
          requests = Promise.allSettled([
            phone.rx.syncManager.pushRepository('public', 'CartItem'),
            checkout(carol, randomUUID(), [['shade', 1, 19]])
          ]);
          await vi.waitFor(async () => expect(await waitingForLocks(db.pool)).toBe(2), 10_000);
        }
      ],
      // 平台事务提交之后先让它们走完，再接着装团队 SQL 与产品迁移
      ['COMMIT', async () => void (await requests)]
    ]);
    const client = await db.pool.connect();
    const report = await installAdmin(stoppingAfter(client, stops), withShop).finally(() => client.release(true));
    expect(report).toMatchObject({
      startPoint: { kind: 'platform-outdated' },
      mode: 'upgrade',
      platform: platformScripts.upgrade
    });
    expect(await requests).toEqual([
      { status: 'fulfilled', value: expect.objectContaining({ rejected: 0, failures: [] }) },
      { status: 'fulfilled', value: undefined }
    ]);
    // 等到了的那次推送跑的还是旧版函数，数据库请它重来；设备自己又推了一遍
    expect(phoneCalls.slice(sent)).toEqual(['rx_mutations', 'rx_mutations']);
    expect(await cartOf(db.pool, alice)).toEqual({ [products.lamp]: 8 });
    expect(await cartOf(db.pool, carol)).toEqual({});
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
    expect((await startPointOf(db.pool)).kind).toBe('installed');
  }, 120_000);

  it('每个分区按区拉取的结果就是业务表：升级之前同步过的设备接着拉、新设备从头拉都一样，没进过日志的两次改动、升级途中的推送与订单也在里面', async () => {
    await expectPullsMatchTables();
    // 上面比的是有内容的分区，不是空对空
    expect(await cartOf(db.pool, dave)).toEqual({ [products.lamp]: 7 });
    expect(await cartOf(db.pool, bob)).toEqual({ [products.lamp]: 5, [products.shade]: 1 });
    expect(await countOf(db.pool, 'public.published_catalog_items')).toBe(3);
    expect(await countOf(db.pool, 'public.storefront_my_orders')).toBe(3);
    expect(await countOf(db.pool, 'public.admin_order_items')).toBe(5);
  });

  it('升级之前推过的改动再推一次：回执与当时一样，库里什么都不变', () => expectAllRecognized());

  it('升级之前攒着没推的改动照常能推：每条记录一条日志，设备上的每一处改动各有回执，别的设备拉得到', async () => {
    const cart = partitions.find(({ entity, reader }) => entity === 'CartItem' && reader === bob);
    if (!cart) throw new Error('no cart partition for bob');
    const seen = await pull(db.pool, cart);
    const since = await lastChange();
    const receipts = await countOf(db.pool, 'public.rx_push_receipt');
    expect(await pushCart(db.pool, bob, unsent)).toEqual({
      receipts: Object.fromEntries((['fan', 'lamp', 'shade'] as const).map(product => [idOf(bob, product), 'applied']))
    });
    expect(await cartOf(db.pool, bob)).toEqual({ [products.lamp]: 6, [products.fan]: 1 });
    const { rows: logged } = await db.pool.query<{ type: string; entityId: string }>(
      'SELECT type, "entityId" FROM public.rx_change WHERE id > $1 ORDER BY type',
      [since]
    );
    expect(logged).toEqual([
      { type: 'DELETE', entityId: idOf(bob, 'shade') },
      { type: 'INSERT', entityId: idOf(bob, 'fan') },
      { type: 'UPDATE', entityId: idOf(bob, 'lamp') }
    ]);
    expect(await countOf(db.pool, 'public.rx_push_receipt')).toBe(receipts + 4);
    expect((await pull(db.pool, cart, seen)).rows).toEqual(await storedIn(db.pool, cart));
  });

  it('真的用户端隔着升级接着用：离线时攒的改动推得上去，本机、服务端与同一个账号新开的一台都一致', async () => {
    const expected = { [products.lamp]: 4, [products.bulb]: 2 };
    await round(device);
    expect(await cartOf(db.pool, erin)).toEqual(expected);
    expect(await quantities(device)).toEqual(expected);
    const fresh = await openStorefrontDevice({ id: erin.id, pool: db.pool });
    try {
      await round(fresh);
      expect(await quantities(fresh)).toEqual(expected);
    } finally {
      await fresh.rx.destroy();
    }
  }, 60_000);

  it('再装一次：什么都不变', async () => {
    const before = await digestOf(db.pool);
    expect(await installOn(db.pool, withShop)).toMatchObject({ startPoint: { kind: 'installed' }, mode: 'upgrade' });
    expect(await digestOf(db.pool)).toEqual(before);
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
  }, 120_000);

  it('每次发布都重跑的 202611170004：旧频道的两条策略有就删掉，没有就不碰，和正在进行的推送互不等待', async () => {
    const migration = (await readMigrations()).find(({ name }) => name === '202611170004_supabase_native.sql')?.sql;
    if (!migration) throw new Error('no migration 202611170004');
    const policies = async () =>
      (await db.pool.query("SELECT policyname FROM pg_policies WHERE schemaname = 'realtime' ORDER BY 1")).rows;
    const kept = await policies();
    await db.pool.query(`
      CREATE POLICY admin_collaboration_read ON realtime.messages FOR SELECT TO authenticated USING (false);
      CREATE POLICY admin_collaboration_presence ON realtime.messages FOR INSERT TO authenticated WITH CHECK (false);`);
    expect(await policies()).toHaveLength(kept.length + 2);
    await db.pool.query(migration);
    expect(await policies()).toEqual(kept);

    // 推送开头读 auth.users 核对邮箱，结尾往 realtime.messages 写通知，两张表都用到提交为止
    const pushing = await db.pool.connect();
    const releasing = await db.pool.connect();
    try {
      await pushing.query("BEGIN; SELECT FROM auth.users LIMIT 1; SELECT realtime.send('{}', 'probe', 'probe', true);");
      await releasing.query("SET lock_timeout = '3s'");
      await releasing.query(migration);
    } finally {
      pushing.release(true);
      releasing.release(true);
    }
  });

  it('重跑产品迁移时有个文件被数据库当成死锁退掉：只把它再执行一遍，别的各执行一次，安装照样一次装完', async () => {
    const own = await readMigrations();
    const files = [...own, ...(await readApplication(shopApplication)).migrations];
    const victim = files.findIndex(({ name }) => name === '202612130285_storefront_cart.sql');
    const client = await db.pool.connect();
    const shopper = await db.pool.connect();
    let shopping: Promise<unknown> = Promise.resolve();
    const useCart = async () => {
      // 这个文件已经占着购物车表，正等着账号表
      await vi.waitFor(async () => expect(await waitingForLocks(db.pool)).toBe(1), 10_000);
      await shopper.query('SELECT FROM public.storefront_cart_items LIMIT 1; COMMIT;');
    };
    const beforeVictim = async () => {
      await shopper.query('BEGIN; SELECT FROM auth.users LIMIT 1;');
      shopping = useCart();
    };
    const executed: string[] = [];
    const lines: string[] = [];
    const installing = stoppingAfter(client, new Map([[files[victim - 1].sql, beforeVictim]]));
    const connection: InstallConnection = {
      query: sql => {
        executed.push(sql);
        return installing.query(sql);
      }
    };
    try {
      const report = await installAdmin(connection, { ...withShop, log: line => lines.push(line) });
      await shopping;
      expect([...report.migrations, ...report.application]).toEqual(files.map(({ name }) => name));
    } finally {
      client.release(true);
      shopper.release(true);
    }
    expect(files.map(({ sql }) => executed.filter(one => one === sql).length)).toEqual(
      files.map((_, index) => (index === victim ? 2 : 1))
    );
    expect(lines.filter(line => line.includes('deadlock'))).toEqual([
      expect.stringMatching(/^202612130285_storefront_cart\.sql: /)
    ]);
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
  }, 60_000);

  it('这一版的表少了几张（客户端编号归属，与重做日志留下的那张）：再装一次就补齐，推过的照样认得出来，拉取的结果不变', async () => {
    const before = await Promise.all(partitions.map(partition => storedIn(db.pool, partition)));
    await db.pool.query('DROP TABLE public.rx_push_client, public.rx_change_before_rebuild');
    expect((await startPointOf(db.pool)).kind).toBe('platform-outdated');
    await installOn(db.pool, withShop);
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
    await expectAllRecognized();
    await expectPullsMatchTables();
    expect(await Promise.all(partitions.map(partition => storedIn(db.pool, partition)))).toEqual(before);
  }, 120_000);

  it('照手册退回旧版的平台 SQL：产品的三个覆盖不变，升级前后推过的都认得出来，新的照写；购物车的写入照样计次数，删的行已经不在的也算', async () => {
    const ours = await overridesOf(db.pool);
    await backToReleased(await scriptsIn(await platformSqlDirectory(), ['production/rx-change-log-downgrade.sql']));
    expect(await overridesOf(db.pool)).toEqual(ours);

    const [cart, since] = [await cartOf(db.pool, bob), await lastChange()];
    expect(await pushCart(db.pool, bob, unsent)).toHaveProperty('receipts');
    expect({ cart: await cartOf(db.pool, bob), since: await lastChange() }).toEqual({ cart, since });
    await push(bob, { updates: [{ id: idOf(bob, 'lamp'), quantity: 8 }] });
    expect(await cartOf(db.pool, bob)).toEqual({ [products.lamp]: 8, [products.fan]: 1 });

    // 退回旧版之后没有回执，删除在这里计数：不管行在不在，每条都计一次
    const counted: number[] = [];
    await pinCartWindow(db.pool, dave, 0);
    for (const batch of [
      { deletes: [idOf(dave, 'bulb'), idOf(dave, 'fan')] },
      { inserts: [inCart(dave, 'bulb', 1)] },
      { deletes: [idOf(dave, 'bulb'), idOf(dave, 'shade')] }
    ]) {
      await push(dave, batch);
      counted.push(await cartWritesOf(db.pool, dave));
    }
    expect(counted).toEqual([2, 3, 5]);
    // 计满「每分钟上限加行数上限」：整批拒绝，什么都不留下
    await pinCartWindow(db.pool, dave, 110);
    const kept = { writes: 110, last: await lastChange() };
    const payload = cartPayload(dave, { deletes: [idOf(dave, 'fan')] }, `phone-${dave.id}`);
    expect(await pushCart(db.pool, dave, payload)).toMatchObject({ code: '42501', detail: 'cart-rate' });
    expect({ writes: await cartWritesOf(db.pool, dave), last: await lastChange() }).toEqual(kept);
  }, 120_000);

  it('退回之后再升级：不往实时频道发一条消息，几段时间里推过的都认得出来，拉取的结果就是业务表；换下来的旧日志留底，核对只提示它', async () => {
    const messages = await countOf(db.pool, 'realtime.messages');
    expect(messages).toBeGreaterThan(0);
    expect(await installOn(db.pool, withShop)).toMatchObject({
      startPoint: { kind: 'platform-outdated' },
      mode: 'upgrade'
    });
    expect(await countOf(db.pool, 'realtime.messages')).toBe(messages);
    await expectAllRecognized();
    expect(await pushCart(db.pool, bob, unsent)).toHaveProperty('receipts');
    await expectPullsMatchTables();

    const { rows } = await db.pool.query<{ name: string }>(
      "SELECT relname AS name FROM pg_class WHERE relname ~ '^rx_change_before_rebuild_[0-9]+$'"
    );
    expect(rows).toHaveLength(1);
    const [{ name }] = rows;
    const check = async () => {
      const notes: string[] = [];
      return { deviations: await verifyInstallSet(db.pool, { ...withShop, log: line => notes.push(line) }), notes };
    };
    expect(await check()).toEqual({ deviations: [], notes: [expect.stringContaining(`public.${name}`)] });
    // 里面是全部旧日志：客户端碰得到就是偏差
    await db.pool.query(`GRANT SELECT ON public.${name} TO authenticated`);
    expect(await check()).toEqual({ deviations: [expect.stringContaining(name)], notes: [] });
    await db.pool.query(`REVOKE SELECT ON public.${name} FROM authenticated`);
    await db.pool.query(`ALTER TABLE public.${name} DISABLE ROW LEVEL SECURITY`);
    expect(await check()).toEqual({ deviations: [expect.stringContaining(name)], notes: [] });
    await db.pool.query(`DROP TABLE public.${name}`);
    expect(await check()).toEqual({ deviations: [], notes: [] });
  }, 120_000);

  it('没跑退回脚本就换回旧版的 02、04 用了一阵：再装一次就好，换回之前与期间推过的都认得出来，拉取的结果就是业务表', async () => {
    await backToReleased();
    await push(bob, { inserts: [inCart(bob, 'bulb', 2)], updates: [{ id: idOf(bob, 'lamp'), quantity: 9 }] });
    await push(carol, { inserts: [inCart(carol, 'fan', 1)] });
    await push(alice, { deletes: [idOf(alice, 'lamp')] });
    expect(await installOn(db.pool, withShop)).toMatchObject({
      startPoint: { kind: 'platform-outdated' },
      mode: 'upgrade'
    });
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
    await expectAllRecognized();
    await expectPullsMatchTables();
    expect(await cartOf(db.pool, bob)).toEqual({ [products.lamp]: 9, [products.fan]: 1, [products.bulb]: 2 });
    expect(await cartOf(db.pool, carol)).toEqual({ [products.fan]: 1 });
    expect(await cartOf(db.pool, alice)).toEqual({});
  }, 120_000);

  it('不想要商城了：照它的回滚说明撤掉，再不带目录安装，核对通过；日志、变更历史与几份换下来的旧日志里都没有它的行', async () => {
    const left = (rows: Awaited<ReturnType<typeof shopLogRows>>) => rows.filter(row => row.log + row.history > 0);
    expect(left(await shopLogRows(db.pool))).toHaveLength(shopEntities.length);
    await rollBackShop(db.pool);
    expect(left(await shopLogRows(db.pool))).toEqual([]);
    // 商城的表都有分区，升级时日志留在原处，不搬进这几份；里面只有退回旧版时补的空记号（rx:void）
    const { rows: kept } = await db.pool.query<{ name: string }>(
      "SELECT relname AS name FROM pg_class WHERE relname ~ '^rx_change_before_rebuild(_[0-9]+)?$'"
    );
    expect(kept.length).toBeGreaterThan(0);
    for (const { name } of kept)
      expect(await countOf(db.pool, `public.${name} WHERE namespace = 'public'`), name).toBe(0);

    expect(await installOn(db.pool)).toMatchObject({ startPoint: { kind: 'installed' }, application: [] });
    expect(await verifyInstallSet(db.pool)).toEqual([]);
  }, 120_000);
});

describe.skipIf(!released)(`旧库误跑过系统表脚本${reason}`, () => {
  it.each([
    ['旧版的', () => released?.platform],
    ['这一版的', () => platformSqlDirectory()]
  ])(
    '%s 01 又跑了一遍，平台的表对客户端敞着：照旧是「平台齐全，但是旧版」，直接安装，核对通过，推过的改动认得出来、拉得到',
    async (_version, directory) => {
      const db = await releasedDatabase('admin-install-rerun-tables');
      try {
        const shopper = person('rerun');
        await registerUsers(db, [shopper]);
        const id = cartRowId(await cartKeyOf(db.pool, shopper), products.lamp);
        const item = { id, productId: products.lamp, quantity: 2 };
        const payload = cartPayload(shopper, { inserts: [item] }, `phone-${shopper.id}`);
        const applied = { receipts: { [id]: 'applied' } };
        expect(await pushCart(db.pool, shopper, payload)).toEqual(applied);

        const [tables] = await scriptsIn(String(await directory()), platformScripts.first.slice(0, 1));
        await inOneTransaction(db.pool, [tables]);
        expect(await openPlatformTables(db.pool)).toEqual(expect.arrayContaining(['rx_backend', 'rx_change']));
        const { kind, evidence } = await startPointOf(db.pool);
        expect({ kind, evidence }).toEqual({
          kind: 'platform-outdated',
          evidence: expect.arrayContaining([
            expect.stringContaining('row level security disabled on: rx_backend, rx_branch, rx_change'),
            expect.stringContaining('platform functions from an older version of')
          ])
        });
        expect(await installOn(db.pool, withShop)).toMatchObject({
          mode: 'upgrade',
          platform: platformScripts.upgrade
        });
        expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
        expect(await openPlatformTables(db.pool)).toEqual([]);

        const before = await digestOf(db.pool);
        expect(await pushCart(db.pool, shopper, payload)).toEqual(applied);
        expect(await digestOf(db.pool)).toEqual(before);
        const cart = cartPartition(shopper);
        const stored = await storedIn(db.pool, cart);
        expect(Object.keys(stored)).toEqual([id]);
        expect((await pull(db.pool, cart)).rows).toEqual(stored);
      } finally {
        await db.stop();
      }
    },
    240_000
  );
});

describe.skipIf(!released)(`库里的商品迁移还是 ${tag} 的（US-344 AC#7）${reason}`, () => {
  const file = '202612130282_public_catalog.sql';
  const replaced = ['function admin_private.check_catalog_item()', 'function admin_private.publish_catalog_item()'];

  it('重跑安装：只有两个触发器函数换了定义，别的定义、授权、每一行数据（含时间戳）与通知都不变；旧库里的认领照旧作数', async () => {
    const db = await startTestDatabase({ name: 'admin-install-catalog-rerun', installOptions: withShop });
    try {
      const admin = person('catalog-rerun');
      await registerUsers(db, [admin]);
      // 排在前面的是部署的工作台，只有它的公开商品进投影
      const benches = [randomUUID(), randomUUID()].sort();
      for (const teamId of benches) {
        const workspace = { teamId, appId: 'assets', name: '商品', bootstrapKey: randomUUID() };
        await new CollaborationRepository(db.pool).initialize({ ...workspace, admin, schema: assetSchema });
      }
      await db.pool.query((await scriptsIn(String(released?.migrations), [file]))[0]);
      const write = (teamId: string, id: string, price: number, visibility: string) =>
        db.pool.query(
          `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
           VALUES ($1, 'assets', 'catalog', 'CatalogItem', $2, $3)
           ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
          [teamId, id, JSON.stringify({ name: '台灯', category: '家居', price, visibility })]
        );
      const refusal = (work: Promise<unknown>) =>
        work.then(
          () => null,
          ({ code, message, detail }: pg.DatabaseError) => ({ code, message, detail })
        );
      await write(benches[0], products.lamp, 99, 'public');
      await write(benches[0], products.bulb, 5, 'internal');
      await write(benches[1], products.fan, 59, 'public');
      expect(await refusal(write(benches[1], products.bulb, 5, 'public'))).toMatchObject({ detail: 'id-taken' });
      expect(await countOf(db.pool, 'public.published_catalog_items')).toBe(1);

      const before = await digestOf(db.pool);
      await installOn(db.pool, withShop);
      const after = await digestOf(db.pool);
      const items = [...new Set([...Object.keys(before), ...Object.keys(after)])];
      expect(items.filter(item => after[item] !== before[item]).sort()).toEqual(replaced);
      expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
      await installOn(db.pool, withShop);
      expect(await digestOf(db.pool)).toEqual(after);

      // 旧版写下的认领照旧作数：别的工作台用不了，自己的照常改
      expect(await refusal(write(benches[1], products.bulb, 5, 'public'))).toEqual({
        code: hostRefusalState,
        message: '商品的记录标识已被别的工作台占用',
        detail: 'id-taken'
      });
      await write(benches[0], products.lamp, 89, 'public');
      const { rows } = await db.pool.query('SELECT id::text, price::text FROM public.published_catalog_items');
      expect(rows).toEqual([{ id: products.lamp, price: '89.00' }]);
    } finally {
      await db.stop();
    }
  }, 240_000);
});

describe.skipIf(!released)(`旧日志里有表里对不上的内容：安装停下来等人看过${reason}`, () => {
  let db: TestDatabase;
  const shopper = person('note');
  let id: string;
  let held: Held;
  const cart = cartPartition(shopper);

  /** 以部署命令安装（`bootstrap.js --install`），另给这几个变量；返回两路输出与退出状态。 */
  async function install(env: Record<string, string> = {}) {
    const { host, port, password, database } = db.connection;
    const command = fileURLToPath(new URL('../../dist/server/bootstrap.js', import.meta.url));
    const owner = `postgresql://postgres:${password}@${host}:${port}/${database}`;
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [command, '--install'], {
        env: {
          PATH: process.env['PATH'],
          ADMIN_OWNER_DATABASE_URL: owner,
          ADMIN_INSTALL_APPLICATION: shopApplication,
          ...env
        }
      });
      return { stdout, stderr, code: 0 };
    } catch (error) {
      const { stdout, stderr, code } = error as { stdout: string; stderr: string; code: number };
      return { stdout, stderr, code };
    }
  }
  const noteOf = async () =>
    (await db.pool.query('SELECT note FROM public.storefront_cart_items WHERE id = $1', [id])).rows[0].note;

  beforeAll(async () => {
    db = await releasedDatabase('admin-install-review');
    await registerUsers(db, [shopper]);
    id = cartRowId(await cartKeyOf(db.pool, shopper), products.lamp);
    // 用户端先带上了备注 note 与礼品 gift，表里还没有这两列；note 后来加上了，gift 一直没加
    const item = { id, productId: products.lamp, quantity: 1, note: '送到前台', gift: true };
    const payload = cartPayload(shopper, { inserts: [item] }, `phone-${shopper.id}`);
    expect(await pushCart(db.pool, shopper, payload)).toEqual({ receipts: { [id]: 'applied' } });
    held = await pull(db.pool, cart);
    await db.pool.query("ALTER TABLE public.storefront_cart_items ADD COLUMN note text NOT NULL DEFAULT ''");
  }, 240_000);
  afterAll(async () => {
    await db?.stop();
  });

  it('不给设置：逐条列出是哪张表的哪一列，写明两个变量怎么设；库里没有任何变化', async () => {
    const before = await digestOf(db.pool);
    const { stderr, code } = await install();
    expect(code).toBe(1);
    expect(stderr).toContain('public.storefront_cart_items.note');
    expect(stderr).toContain('gift');
    expect(stderr).toContain('ADMIN_INSTALL_CHANGE_LOG_FILL');
    expect(stderr).toContain('ADMIN_INSTALL_CHANGE_LOG_CONFIRMED=on');
    expect(await digestOf(db.pool)).toEqual(before);
  }, 60_000);

  it('看过之后点名填 note、其余照数据库的样子确认：平台事务提交，设备写过的备注填回那一行；产品迁移还没重跑，三个覆盖的定义与执行权已经和升级之前一样', async () => {
    const before = await overridesOf(db.pool);
    expect(before).toHaveLength(3);
    const { stdout, stderr, code } = await install({
      ADMIN_INSTALL_CHANGE_LOG_FILL: 'public.storefront_cart_items.note',
      ADMIN_INSTALL_CHANGE_LOG_CONFIRMED: 'on',
      ADMIN_INSTALL_FAIL_AFTER: teamScripts[0]
    });
    expect(code).toBe(1);
    expect(stderr).toContain(`Injected failure after team SQL ${teamScripts[0]}`);
    // 填了什么、确认过什么，照平台脚本的提示打印出来
    expect(stdout).toMatch(/^rx: filled .*storefront_cart_items/m);
    expect(stdout).toMatch(/^rx: confirmed/m);
    expect(await noteOf()).toBe('送到前台');
    expect(await overridesOf(db.pool)).toEqual(before);
  }, 60_000);

  it('不用再给设置，重跑一次就装完：核对通过；升级之前同步过的设备拉得到填回的备注', async () => {
    const { stdout, stderr, code } = await install();
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
    expect(stdout).toContain('Install set check passed');
    expect(await noteOf()).toBe('送到前台');
    expect((await pull(db.pool, cart, held)).rows).toEqual(await storedIn(db.pool, cart));
  }, 60_000);

  it('库里留着更早换下来的旧日志：安装照常以 0 退出，另打印一行提示', async () => {
    // 退回脚本把换下来的旧日志改成带时间的名字。下一次安装再重做一遍日志，要人看过的内容也再问一遍；之后的安装不用再给设置
    const kept = 'rx_change_before_rebuild_20261226040000000000';
    await db.pool.query(`ALTER TABLE public.rx_change_before_rebuild RENAME TO ${kept}`);
    const settings: Record<string, string>[] = [{ ADMIN_INSTALL_CHANGE_LOG_CONFIRMED: 'on' }, {}];
    for (const env of settings) {
      const { stdout, stderr, code } = await install(env);
      expect({ code, stderr }).toEqual({ code: 0, stderr: '' });
      expect(stdout).toMatch(new RegExp(`^note: public\\.${kept} `, 'm'));
      expect(stdout).toContain('Install set check passed');
    }
  }, 60_000);
});

describe.skipIf(!released)(`宿主模式：宿主的平台 SQL 还是 ${tag} 的${reason}`, () => {
  it.each([
    ['照常装好的', false],
    ['误跑过 01、平台的表对客户端敞着的', true]
  ])(
    '%s：安装停下来，按次序写出宿主要执行的五份脚本，库里没有任何变化；照着升级之后装得上，平台的表不对客户端敞着',
    async (_state, rerun) => {
      const db = await startTestDatabase({ name: 'admin-install-host-upgrade', install: false });
      try {
        const scripts = await scriptsIn(String(released?.platform), platformScripts.first);
        await inOneTransaction(db.pool, scripts);
        if (rerun) await inOneTransaction(db.pool, scripts.slice(0, 1));
        expect((await openPlatformTables(db.pool)).includes('rx_change')).toBe(rerun);

        const before = await digestOf(db.pool);
        const refused = await installOn(db.pool, { mode: 'host' }).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(InstallRefused);
        const { startPoint, message } = refused as InstallRefused;
        expect(startPoint.kind).toBe('host-platform-outdated');
        expect(startPoint.evidence.some(line => line.includes('row level security disabled on'))).toBe(rerun);
        const advice = message.slice(message.indexOf('the host application upgrades'));
        expect(advice.match(/(?:production\/)?[\w-]+\.sql/g)).toEqual([...platformScripts.upgrade]);
        expect(await digestOf(db.pool)).toEqual(before);

        await inOneTransaction(db.pool, await scriptsIn(await platformSqlDirectory(), platformScripts.upgrade));
        expect(await openPlatformTables(db.pool)).toEqual([]);
        expect((await detectStartPoint(db.pool, 'host')).kind).toBe('host-ready');
        expect(await installOn(db.pool, { mode: 'host' })).toMatchObject({ mode: 'host', platform: [] });
        expect(await verifyInstallSet(db.pool, { mode: 'host' })).toEqual([]);
      } finally {
        await db.stop();
      }
    },
    240_000
  );
});
