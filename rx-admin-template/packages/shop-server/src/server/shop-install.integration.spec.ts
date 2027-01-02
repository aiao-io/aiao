import {
  CollaborationRepository,
  generateApplicationBaseline,
  InstallRefused,
  readMigrations,
  verifyInstallSet,
  type Identity
} from '@aiao/rx-collaboration/server';
import {
  applicationBaselineFile,
  asCaller,
  assetSchema,
  digestOf,
  installOn,
  platformScripts,
  platformTables,
  productOverrides,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from '@aiao/rx-collaboration/testing/server';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import {
  rollBackShop,
  runPlatformScripts,
  shopApplication,
  shopEntities,
  shopLogRows,
  shopMigrations,
  withShop
} from './shop-application.testing.js';
import { cartPayload, cartRowId, pushCart } from './storefront-cart.testing.js';

/**
 * 商城当成应用装进库里（US-344 AC#10）：不给它的目录就只装协作包；给了就排在协作包之后装上。旧版装的带商城的库怎么升级，见
 * `install-upgrade.integration.spec.ts`。
 *
 * 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 运行时，把商城的基线重写成新生成的那一份；协作包自己的基线变了的，先跑 `install.integration.spec.ts`。
 */
let db: TestDatabase;
beforeAll(async () => {
  db = await startTestDatabase({ name: 'shop-install' });
}, 180_000);
afterAll(() => db?.stop());

const verify = () => verifyInstallSet(db.pool, withShop);
const rerun = () => rerunProductMigrationsOn(db.pool, undefined, shopApplication);
/** 商城的表里现在有哪几张。 */
const shopTables = async () =>
  (
    await db.pool.query<{ name: string }>(
      `SELECT c.relname AS name FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relname = ANY ($1) ORDER BY 1`,
      [shopEntities.map(([table]) => table)]
    )
  ).rows.map(({ name }) => name);
/** 另一个应用的目录：写法合格，登记的实体里没有商城的任何一个。建在临时目录里，由调用者删。 */
async function otherApplication(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'other-application-'));
  const migration = path.join('migrations', shopMigrations[0]);
  await cp(path.join(shopApplication, migration), path.join(directory, migration));
  const baseline = JSON.parse(await readFile(applicationBaselineFile(shopApplication), 'utf8')) as object;
  const empty = Object.fromEntries(Object.keys(baseline).map(section => [section, {}]));
  await writeFile(applicationBaselineFile(directory), JSON.stringify(empty));
  return directory;
}
const notProductVersion = (signature: string) =>
  `${signature} is not the product migration version (platform SQL ran again without the product migrations?)`;

describe('不给商城的目录：只装协作包', () => {
  it('首次安装执行协作包的每一份迁移，核对通过；没有商城的表、登记、触发器，也没有认领商品标识的表', async () => {
    expect(db.install?.migrations).toEqual((await readMigrations()).map(({ name }) => name));
    expect(db.install?.application).toEqual([]);
    expect(await verifyInstallSet(db.pool)).toEqual([]);
    expect(await shopTables()).toEqual([]);
    const { rows } = await db.pool.query(`
      SELECT (SELECT count(*)::int FROM public.rx_sync_entity) AS registrations,
        (SELECT count(*)::int FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN ('rx_team.records'::regclass, 'public.rx_change'::regclass)
          AND tgname LIKE ANY (ARRAY['%catalog%', 'admin\\_%'])) AS triggers,
        to_regclass('admin_private.catalog_item_ids') IS NULL AS unclaimed`);
    expect(rows).toEqual([{ registrations: 0, triggers: 0, unclaimed: true }]);
  });

  it('核对时给了商城的目录：缺的表与登记逐个报出', async () => {
    const deviations = await verify();
    for (const [table, entity] of shopEntities)
      expect(deviations.filter(line => line.includes(table) || line.includes(entity)).length).toBeGreaterThan(0);
  });
});

describe('给了商城的目录', () => {
  it('生成的基线就是登记的那一份', async () => {
    const bare = await startTestDatabase({ name: 'shop-baseline', install: false, poolSize: 2 });
    try {
      const client = await bare.pool.connect();
      const generated = await generateApplicationBaseline(client, shopApplication);
      client.release();
      const file = applicationBaselineFile(shopApplication);
      if (process.env['ADMIN_UPDATE_INSTALL_BASELINE'])
        await writeFile(file, `${JSON.stringify(generated, null, 2)}\n`);
      expect(generated).toEqual(JSON.parse(await readFile(file, 'utf8')));
    } finally {
      await bare.stop();
    }
  }, 180_000);

  it('装过协作包的库照样加得上商城：协作包的全部迁移之后执行商城的六份，两边合起来核对通过', async () => {
    const report = await installOn(db.pool, withShop);
    expect(report).toMatchObject({ startPoint: { kind: 'installed' }, mode: 'upgrade', application: shopMigrations });
    expect(await verify()).toEqual([]);
    expect(await shopTables()).toEqual(shopEntities.map(([table]) => table).sort());
  }, 120_000);

  it('认领商品标识的表开着行级安全，访客、登录账号与协作专用角色都没有任何权限：只由定义者权限的触发器写', async () => {
    const { rows } = await db.pool.query(`
      SELECT c.relrowsecurity AS secured,
        (SELECT count(*)::int FROM unnest(ARRAY['anon', 'authenticated', 'admin_collaboration']) AS role,
           unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS privilege
         WHERE has_table_privilege(role, c.oid, privilege)) AS granted
      FROM pg_class c WHERE c.oid = 'admin_private.catalog_item_ids'::regclass`);
    expect(rows).toEqual([{ secured: true, granted: 0 }]);
  });

  it('遮掩邮箱的函数仍是协作包的那一份：不是邮箱时报错', async () => {
    const { rows } = await db.pool.query("SELECT admin_private.mask_email('Alice@Example.test') AS masked");
    expect(rows).toEqual([{ masked: 'a***@example.test' }]);
    await expect(db.pool.query("SELECT admin_private.mask_email('alice')")).rejects.toThrow(
      'mask_email expects a validated email address'
    );
  });

  it('再装两遍、只重跑一遍迁移：结构与数据（含时间）都不变', async () => {
    const before = await digestOf(db.pool);
    for (let round = 0; round < 2; round++) await installOn(db.pool, withShop);
    expect(await rerun()).toEqual([...(await readMigrations()).map(({ name }) => name), ...shopMigrations]);
    expect(await digestOf(db.pool)).toEqual(before);
    expect(await verify()).toEqual([]);
  }, 180_000);

  it('漏给目录、给了别的应用的目录：在执行任何平台脚本之前停止，写明登记过的是哪几个实体，库里没有任何变化', async () => {
    const other = await otherApplication();
    onTestFinished(() => rm(other, { recursive: true, force: true }));
    const before = await digestOf(db.pool);
    for (const options of [{}, { application: other }]) {
      const refused = await installOn(db.pool, options).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as InstallRefused).startPoint.kind).toBe('unknown-application');
      expect((refused as Error).message).toContain(shopEntities.map(([, entity]) => `public.${entity}`).join(', '));
      expect((refused as Error).message).toContain('give the application directory of the shop');
    }
    expect(await digestOf(db.pool)).toEqual(before);
  }, 60_000);

  it('手工只执行平台升级的那一半：核对指出三个平台函数都不是换掉之后的版本；重跑迁移后恢复', async () => {
    await runPlatformScripts(db.pool, platformScripts.upgrade);
    expect(await verify()).toEqual(expect.arrayContaining(productOverrides.map(notProductVersion)));
    await rerun();
    expect(await verify()).toEqual([]);
  }, 120_000);

  it('商城挂在平台日志表上的触发器（只在主干上、推送只收本人购物车）被停用或删掉：核对指出是哪一个；重跑迁移之后恢复', async () => {
    await db.pool.query('ALTER TABLE public.rx_change DISABLE TRIGGER admin_guard_pushed_log');
    await db.pool.query('DROP TRIGGER admin_reject_branch_log ON public.rx_change');
    expect((await verify()).sort()).toEqual([
      'missing trigger rx_change.admin_reject_branch_log',
      'trigger rx_change.admin_guard_pushed_log is disabled'
    ]);
    await db.pool.query('ALTER TABLE public.rx_change ENABLE TRIGGER admin_guard_pushed_log');
    await rerun();
    expect(await verify()).toEqual([]);
  }, 120_000);
});

/** 商城的夹具（纯 JS，没有类型声明）：按地址动态导入，与 `e2e-fixtures.integration.spec.ts` 相同。 */
const { default: shopFixtures } = (await import(new URL('../../shop/fixtures.mjs', import.meta.url).href)) as {
  default: (tools: { owner: pg.Pool; ownsTeam: () => boolean }) => {
    routes: Record<string, (query: URLSearchParams) => Promise<unknown>>;
  };
};

describe('按回滚说明撤掉商城（评审：回滚要连同日志登记一起删）', () => {
  const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
  const [admin, shopper] = [person('shop-admin'), person('shop-customer')];
  const workspace = { teamId: randomUUID(), appId: 'assets' };
  const lamp = randomUUID();

  it('先营业过：上架一件商品，用户下了一张订单，购物车里也有一件；五个实体在同步日志与变更历史里都留下了行', async () => {
    await registerUsers(db, [admin, shopper]);
    await new CollaborationRepository(db.pool).initialize({
      ...workspace,
      name: '商城',
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
    const { routes } = shopFixtures({ owner: db.pool, ownsTeam: () => true });
    const product = { id: lamp, name: '台灯', category: '家居', price: '89' };
    await routes['/__storefront-product'](new URLSearchParams({ ...workspace, ...product }));
    const order = {
      id: randomUUID(),
      number: 'C-1',
      amount: 89,
      status: 'pending',
      note: '放前台',
      customerId: shopper.id,
      customerEmail: 's***@example.test',
      items: [{ id: randomUUID(), name: '台灯', unitPrice: 89, quantity: 1 }]
    };
    await routes['/__customer-orders'](new URLSearchParams({ ...workspace, orders: JSON.stringify([order]) }));
    const key = await asCaller(db.pool, shopper, 'SELECT public.storefront_cart_key() AS key');
    if ('error' in key) throw new Error(key.error);
    const id = cartRowId(String(key.rows[0]['key']), lamp);
    const payload = cartPayload(shopper, { inserts: [{ id, productId: lamp, quantity: 2 }] }, `phone-${shopper.id}`);
    expect(await pushCart(db.pool, shopper, payload)).toEqual({ receipts: { [id]: 'applied' } });

    for (const { entity, log, history } of await shopLogRows(db.pool))
      expect([log > 0, history > 0], entity).toEqual([true, true]);
  });

  it('从最后一份往前执行回滚语句与平台脚本：日志登记、日志与变更历史里的行、平台表上的触发器都不留；之后不带目录安装就是只有协作包的库，认领商品标识的表还在', async () => {
    await rollBackShop(db.pool);
    expect(await shopTables()).toEqual([]);
    expect((await shopLogRows(db.pool)).filter(({ log, history }) => log + history > 0)).toEqual([]);
    const { rows } = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM public.rx_sync_entity) AS registrations,
         (SELECT count(*)::int FROM pg_trigger WHERE tgrelid::regclass::text = ANY ($1) AND tgname LIKE 'admin\\_%') AS triggers`,
      [platformTables]
    );
    expect(rows).toEqual([{ registrations: 0, triggers: 0 }]);

    expect(await installOn(db.pool)).toMatchObject({ mode: 'upgrade', application: [] });
    expect(await verifyInstallSet(db.pool)).toEqual([]);
    const { rows: kept } = await db.pool.query(
      `SELECT (SELECT array_agg(entity_id) FROM admin_private.catalog_item_ids) AS claims,
         (SELECT array_agg(entity_id) FROM rx_team.records WHERE entity = 'CatalogItem') AS trunk,
         to_regprocedure('admin_private.mask_email(text)') IS NOT NULL AS mask`
    );
    expect(kept).toEqual([{ claims: [lamp], trunk: [lamp], mask: true }]);
  }, 120_000);

  it('再带上目录安装：核对通过，每张登记日志的表都一致', async () => {
    expect((await installOn(db.pool, withShop)).mode).toBe('upgrade');
    expect(await verify()).toEqual([]);
    for (const [table, entity] of shopEntities) {
      const { rows } = await db.pool.query('SELECT admin_private.ensure_sync_registration($1, $2) AS state', [
        table,
        entity
      ]);
      expect(rows, entity).toEqual([{ state: 'unchanged' }]);
    }
    const { rows: published } = await db.pool.query('SELECT id FROM public.published_catalog_items');
    expect(published).toEqual([{ id: lamp }]);
  }, 120_000);
});
