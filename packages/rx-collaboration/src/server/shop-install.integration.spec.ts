import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applicationBaselineFile } from './application.js';
import { productOverrides, verifyInstallSet } from './install-check.js';
import { digestOf } from './install-digest.testing.js';
import { generateApplicationBaseline, InstallRefused, platformScripts, platformSqlDirectory } from './install.js';
import { readMigrations } from './migrate.js';
import { platformTables } from './platform-sql.js';
import { sampleApplication } from './sample-application.testing.js';
import { shopApplication, shopEntities, shopMigrations, withShop } from './shop-application.testing.js';
import { installOn, rerunProductMigrationsOn, startTestDatabase, type TestDatabase } from './test-database.testing.js';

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
/** 在一个事务里执行几份平台脚本。 */
async function runPlatformScripts(scripts: readonly string[]): Promise<void> {
  const directory = await platformSqlDirectory();
  const bodies = await Promise.all(scripts.map(script => readFile(path.join(directory, script), 'utf8')));
  const client = await db.pool.connect();
  try {
    await client.query(['BEGIN;', ...bodies, 'COMMIT;'].join('\n'));
  } finally {
    client.release(true);
  }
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
    const before = await digestOf(db.pool);
    for (const options of [{}, { application: sampleApplication }]) {
      const refused = await installOn(db.pool, options).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as InstallRefused).startPoint.kind).toBe('unknown-application');
      expect((refused as Error).message).toContain(shopEntities.map(([, entity]) => `public.${entity}`).join(', '));
      expect((refused as Error).message).toContain('give the application directory of the shop');
    }
    expect(await digestOf(db.pool)).toEqual(before);
  }, 60_000);

  it('手工只执行平台升级的那一半：核对指出三个平台函数都不是换掉之后的版本；重跑迁移后恢复', async () => {
    await runPlatformScripts(platformScripts.upgrade);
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

describe('按回滚说明撤掉商城（评审：回滚要连同日志登记一起删）', () => {
  it('从最后一份往前执行回滚语句与平台脚本：日志登记与平台表上的触发器都不留；之后不带目录安装就是只有协作包的库，认领商品标识的表还在', async () => {
    const { migrations } = JSON.parse(await readFile(path.join(shopApplication, 'migrations.json'), 'utf8')) as {
      migrations: { name: string; rollback: string }[];
    };
    for (const { name, rollback } of [...migrations].reverse()) {
      // 说明里用反引号括起来的那一段语句，可以有多条。放在一条消息里执行，任一条失败整体回滚
      const sql = /`([^`]+)`/.exec(rollback)?.[1];
      if (!sql) throw new Error(`${name} 的回滚说明里没有可执行的语句`);
      await db.pool.query(sql);
    }
    // 202612130281 的说明：最后在一个事务里重跑平台的同步函数脚本与生产权限脚本
    await runPlatformScripts(['02-rx-sync-functions.sql', 'production/rx-change-grants.sql']);
    expect(await shopTables()).toEqual([]);
    const { rows } = await db.pool.query(
      `SELECT (SELECT count(*)::int FROM public.rx_sync_entity) AS registrations,
         (SELECT count(*)::int FROM pg_trigger WHERE tgrelid::regclass::text = ANY ($1) AND tgname LIKE 'admin\\_%') AS triggers`,
      [platformTables]
    );
    expect(rows).toEqual([{ registrations: 0, triggers: 0 }]);

    expect(await installOn(db.pool)).toMatchObject({ mode: 'upgrade', application: [] });
    expect(await verifyInstallSet(db.pool)).toEqual([]);
    const { rows: kept } = await db.pool.query(
      "SELECT to_regclass('admin_private.catalog_item_ids') IS NOT NULL AS claims, to_regprocedure('admin_private.mask_email(text)') IS NOT NULL AS mask"
    );
    expect(kept).toEqual([{ claims: true, mask: true }]);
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
  }, 120_000);
});
