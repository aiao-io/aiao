import { teamDefaultGrantsFile } from '@aiao/rx-plugin-team/server';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { teamAccessScope, type Identity } from '../model.js';
import { rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import {
  applicationPart,
  captureInstallSet,
  captureTeamGuardTriggers,
  exampleBaselineFile,
  installBaselineFile,
  openTeamCommands,
  platformTeamTriggers,
  productOverrides,
  readInstallBaseline,
  readPackageBaseline,
  verifyInstallSet,
  type InstallBaseline,
  type InstallSnapshot,
  type MemberGuardEntry
} from './install-check.js';
import {
  detectStartPoint,
  InjectedInstallFailure,
  installPackageOnly,
  InstallRefused,
  platformScripts,
  platformSqlDirectory,
  platformTables,
  teamScripts,
  teamSqlDirectory,
  type InstallConnection
} from './install.js';
// 夹具「只装了产品迁移的库」故意绕过安装清单（入口核对放行的唯一一处，见 tests/install-entries.spec.ts）
import { applyMigrations as applyProductMigrationsOnly } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { sampleApplication, sampleEntity, sampleTable } from './sample-application.testing.js';
import { topLevelStatements } from './sql-statements.js';
import { joinTeam } from './team-members.testing.js';
import {
  installOn,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';

/**
 * ADMIN-US-281：安装集加入平台的日志同步 SQL。
 * - 起点判定（AC#11）：空库、只装了产品迁移、平台对象装到一半（只有系统表；有函数没跑生产权限脚本）、已装好；
 * - 首次安装的四份脚本同一个事务（AC#12）：在每一份之后注入失败，整体回滚；
 * - 安装集核对（AC#2、AC#5、AC#6、AC#9）与登记的基线逐项比对，含平台登记表里的同步登记与测试夹具、demo 写进平台系统表的种子数据；
 * - 分区函数（AC#3、AC#4）、登记同步的辅助步骤（AC#14）、重跑不产生变更（AC#8）。
 *
 * 登记同步的辅助步骤由应用自己带，与按工作台分区的读取一起对着示例应用（`tests/fixtures/sample-application`）核对。
 *
 * 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 运行时，重写两份基线：只装协作包得到 `supabase/install-baseline.json`，再装示例业务多出来的写进
 * `supabase/install-baseline-example.json`，评审时逐行看差异。示例应用的那一份由 `install-application.integration.spec.ts` 接着生成。
 */
let main: TestDatabase;
let productOnly: TestDatabase;
let partial: TestDatabase;
/** 带着示例应用装好的库。 */
let sample: TestDatabase;
let emptySnapshot: Awaited<ReturnType<typeof captureInstallSet>>;

const person = (name: string, verified = true): Identity & { verified: boolean } => ({
  id: randomUUID(),
  email: `${name}@example.test`,
  verified
});
const admin = person('install-admin');
const editor = person('install-editor');
const reader = person('install-reader');
const unverified = person('install-unverified');
const outsider = person('install-outsider');
const workspace = { teamId: randomUUID(), appId: 'assets' };
const scope = teamAccessScope(workspace);

/** 以 PostgREST 的方式在只读事务里扮演某个登录用户或访客。 */
async function as<T>(
  who: Identity | 'anon',
  work: (client: pg.PoolClient) => Promise<T>,
  pool: pg.Pool = main.pool
): Promise<T> {
  const client = await pool.connect();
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
    return await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
/** 同 {@link as}，但把错误变成消息返回（被拒的读取）。 */
const attempt = (who: Identity | 'anon', sql: string, values: unknown[] = [], pool?: pg.Pool) =>
  as(
    who,
    async client => {
      try {
        return { rows: (await client.query(sql, values)).rows };
      } catch (error) {
        return { error: (error as Error).message };
      }
    },
    pool
  );
/** 建出工作台，三名成员加入，另有一名成员的邮箱后来改成未验证。 */
async function prepareWorkspace(database: TestDatabase): Promise<void> {
  await registerUsers(
    database,
    [admin, editor, reader, outsider].map(who => ({ ...who, verified: true }))
  );
  await new CollaborationRepository(database.pool).initialize({
    ...workspace,
    name: '安装集',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  });
  // 成员经平台的成员与邀请命令加入（ADMIN-US-290 阶段 M）
  const join = (who: Identity, role: keyof typeof rolePresets) =>
    joinTeam(database.pool, workspace.teamId, admin, who, rolePresets[role]);
  await join(editor, 'editor');
  await join(reader, 'viewer');
  // 加入时邮箱已验证，之后被改成未验证（auth.users 里 email_confirmed_at 为空）
  await registerUsers(database, [{ ...unverified, verified: true }]);
  await join(unverified, 'editor');
  await registerUsers(database, [{ ...unverified, verified: false }]);
}

/** 一个库的「指纹」：安装集快照、`public` 与 `admin_private` 的对象清单与产品数据摘要，用来证明拒绝安装时库里没有任何变化。 */
async function fingerprint(pool: pg.Pool) {
  const objects = await pool.query<{ kind: string; name: string }>(`
    SELECT 'relation' AS kind, n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'admin_private', 'rx_team')
    UNION ALL
    SELECT 'function', n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' || md5(pg_get_functiondef(p.oid))
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'admin_private', 'rx_team')
    UNION ALL
    SELECT 'policy', schemaname || '.' || tablename || ':' || policyname FROM pg_policies WHERE schemaname IN ('public', 'admin_private', 'rx_team', 'realtime')
    ORDER BY 1, 2`);
  return { set: await captureInstallSet(pool), objects: objects.rows, data: await dataDigest(pool, true) };
}

/**
 * 产品表、团队 SQL 的表（ADMIN-US-290：团队与成员的镜像、团队修订号）、平台登记表与日志表的数据摘要（含时间戳）；
 * `includeLogTimes` 为 false 时日志行不计更新时间（AC#6）。
 */
async function dataDigest(pool: pg.Pool, includeLogTimes: boolean) {
  const { rows: tables } = await pool.query<{ name: string }>(`
    SELECT n.nspname || '.' || c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND (n.nspname IN ('admin_private', 'rx_team') OR (n.nspname = 'public' AND c.relname NOT LIKE 'rx\\_change%'))
    ORDER BY 1`);
  const digest: Record<string, string> = {};
  for (const { name } of tables) {
    const { rows } = await pool.query<{ md5: string }>(
      `SELECT count(*) || ':' || coalesce(md5(string_agg(t::text, ',' ORDER BY t::text)), '') AS md5 FROM ${name} t`
    );
    digest[name] = rows[0].md5;
  }
  if (await pool.query("SELECT to_regclass('public.rx_change') IS NOT NULL AS present").then(r => r.rows[0].present)) {
    const columns = includeLogTimes ? 't::text' : `(to_jsonb(t) - 'updatedAt')::text`;
    const { rows } = await pool.query<{ md5: string }>(
      `SELECT count(*) || ':' || coalesce(md5(string_agg(${columns}, ',' ORDER BY t.id)), '') AS md5 FROM public.rx_change t`
    );
    digest['public.rx_change'] = rows[0].md5;
  }
  return digest;
}

/** 一条结构快照：全部函数与触发器的定义，用来证明重跑不产生结构变化（AC#8）。 */
async function structure(pool: pg.Pool) {
  const { rows } = await pool.query<{ item: string }>(`
    SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(array_to_string(p.proacl, ','), '') AS item
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('public', 'admin_private', 'rx_team')
    UNION ALL
    SELECT c.relname || '.' || t.tgname || ':' || t.tgtype || ':' || t.tgenabled::text || ':' || t.tgfoid::regprocedure::text
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal
        AND c.relnamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('public', 'admin_private', 'rx_team'))
    ORDER BY 1`);
  return { set: await captureInstallSet(pool), items: rows.map(row => row.item) };
}

const platformSql = async (script: string) => readFile(path.join(await platformSqlDirectory(), script), 'utf8');
/** 夹具：在同一个事务里直接执行几份平台脚本（不经安装步骤）。 */
async function runPlatformScripts(pool: pg.Pool, scripts: readonly string[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const script of scripts) await client.query(await platformSql(script));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 重新生成基线（`ADMIN_UPDATE_INSTALL_BASELINE=1`）时平台建的守卫触发器的定义（ADMIN-US-290 阶段 M 复核）：安装在建出它们的团队 SQL
 * 文件的事务里按基线核对它们，平台改了团队 SQL 而基线还是旧的时，生成新基线的那次安装自己就装不上。在空库上一个回滚的事务里执行平台
 * 首次安装的脚本与团队 SQL（去掉每个文件外层的 `BEGIN;`/`COMMIT;`），读出这几个触发器的定义，库里不留任何东西。Admin 的触发器由产品迁移
 * 建出，首次安装的团队 SQL 阶段还没有它们，不用在这里先读。
 */
async function platformGuardPins(pool: pg.Pool): Promise<Record<string, MemberGuardEntry>> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const script of platformScripts.first) await client.query(await platformSql(script));
    for (const script of teamScripts) {
      const body = await teamSql(script);
      const statements = topLevelStatements(body);
      await client.query(body.slice(statements[1].start, statements[statements.length - 1].start));
    }
    const rows = await captureTeamGuardTriggers(client);
    return Object.fromEntries(
      rows
        .filter(row => platformTeamTriggers.some(trigger => trigger.key === row.key))
        .map(row => [row.key, { definition: row.definition, functionDigest: row.functionDigest }])
    );
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

const bucketsOf = (who: Identity | 'anon') =>
  as(who, async client => (await client.query<{ b: string[] }>('SELECT public.rx_caller_buckets() AS b')).rows[0].b);
const verify = (connection: InstallConnection = main.pool) => verifyInstallSet(connection);
const grantsOf = (who: Identity) =>
  as(who, async client => (await client.query('SELECT scope, permissions FROM public.rx_caller_grants()')).rows);
/**
 * 重写登记的两份基线：在另一个空库上只装协作包，快照就是协作包自己的那一份；`full` 比它多出来的是示例业务的。
 *
 * @param full - 不带应用目录的首次安装之后的快照
 * @param memberGuards - 安装在团队 SQL 的事务里核对用的守卫触发器（{@link platformGuardPins}）
 */
async function writeBaselines(full: InstallSnapshot, memberGuards: Record<string, MemberGuardEntry>): Promise<void> {
  const bare = await startTestDatabase({ name: 'admin-install-package', install: false, poolSize: 2 });
  try {
    const client = await bare.pool.connect();
    await installPackageOnly(client, { baseline: { ...(await readPackageBaseline()), memberGuards } });
    client.release();
    const own = await captureInstallSet(bare.pool);
    const baseline: InstallBaseline = {
      $comment:
        'ADMIN-US-281、ADMIN-US-290 安装集核对的基线，协作包自己的那一部分：一次干净安装（平台 01、02、04 与生产权限脚本，再团队 SQL 01～07，再除示例业务以外的产品迁移）之后 public 与 rx_team 的函数、表与视图、触发器、策略，换掉的平台函数、平台登记表里的同步登记、安装集建的两个角色，以及守着成员命令的触发器的定义、它们调用的函数与再依靠的函数的定义摘要（memberGuards）。应用可以换掉的两个平台函数记的是平台默认的摘要。由 install.integration.spec.ts 带 ADMIN_UPDATE_INSTALL_BASELINE=1 生成，评审时逐行看差异',
      ...own
    };
    await writeFile(await installBaselineFile(), `${JSON.stringify(baseline, null, 2)}\n`);
    const example = applicationPart(
      own,
      full,
      '安装集核对的基线，示例业务（src/server/migrate.ts 的 exampleMigrations）的那一部分，写法与应用目录里的 install-baseline.json 相同。不带应用目录安装时加在 install-baseline.json 上面。由 install.integration.spec.ts 带 ADMIN_UPDATE_INSTALL_BASELINE=1 生成，评审时逐行看差异'
    );
    await writeFile(await exampleBaselineFile(), `${JSON.stringify(example, null, 2)}\n`);
  } finally {
    await bare.stop();
  }
}
/**
 * 阶段 M 开放的六个平台成员与邀请命令里此刻已建出的那些（团队 SQL 03、04 建出）：访客与登录账号能否执行（两者都含授给 PUBLIC 的执行权），
 * 按签名的码点排序。
 */
async function commandPrivileges(pool: pg.Pool) {
  const { rows } = await pool.query<{ signature: string; anon: boolean; authenticated: boolean }>(
    `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
     FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = ANY ($1::text[])`,
    [openTeamCommands]
  );
  return rows.sort((a, b) => (a.signature < b.signature ? -1 : 1));
}
/** 六个命令都已建出、只有登录账号能执行时 {@link commandPrivileges} 的结果。 */
const commandsOpen = [...openTeamCommands].sort().map(signature => ({ signature, anon: false, authenticated: true }));

beforeAll(async () => {
  [main, productOnly, partial] = await Promise.all([
    startTestDatabase({ name: 'admin-install-main', install: false }),
    startTestDatabase({ name: 'admin-install-product-only', install: false, poolSize: 2 }),
    startTestDatabase({ name: 'admin-install-partial', install: false, poolSize: 2 })
  ]);
  emptySnapshot = await captureInstallSet(main.pool);
  // 只装了产品迁移的库：ADMIN-US-281 之前的部署形态（库里只有 admin_private，没有平台与团队 SQL 的对象）。ADMIN-US-290 阶段 M 起
  // 第一个产品迁移就要团队 SQL 建的 rx_team（工作区对团队行的外键、成员的兼容视图），现在的迁移装不出这种库：夹具只经产品迁移的入口
  // 执行一份建出 admin_private 与工作区表的迁移，起点判定看的就是这些
  const legacy = await mkdtemp(path.join(tmpdir(), 'admin-product-only-'));
  try {
    await writeFile(
      path.join(legacy, '202611160001_collaboration.sql'),
      `BEGIN;
CREATE SCHEMA admin_private;
CREATE TABLE admin_private.workspaces (team_id text NOT NULL, app_id text NOT NULL, PRIMARY KEY (team_id, app_id));
COMMIT;`
    );
    await applyProductMigrationsOnly(productOnly.pool, legacy);
  } finally {
    await rm(legacy, { recursive: true, force: true });
  }
}, 180000);
afterAll(async () => {
  await Promise.all([main?.stop(), productOnly?.stop(), partial?.stop(), sample?.stop()]);
});

describe('起点判定（AC#11）', () => {
  it('空库判为 empty', async () => {
    expect((await detectStartPoint(main.pool)).kind).toBe('empty');
  });

  it('public 里已有别的对象（不是空库）：停止并报告，不执行平台脚本，访客与登录角色对它没有多出权限（安全评审）', async () => {
    await main.pool.query('CREATE TABLE public.biz_secret (id int PRIMARY KEY, secret text)');
    await main.pool.query('REVOKE ALL ON public.biz_secret FROM PUBLIC, anon, authenticated');
    // 名字以 rx_ 开头的业务表同样算别的对象：只豁免平台自己的系统表（安全评审复核）
    await main.pool.query('CREATE TABLE public.rx_business (id int PRIMARY KEY)');
    try {
      const point = await detectStartPoint(main.pool);
      expect(point.kind).toBe('occupied');
      expect(point.evidence.join('; ')).toContain('biz_secret');
      expect(point.evidence.join('; ')).toContain('rx_business');
      const refused = await installOn(main.pool).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as Error).message).toContain('public is not empty');
      const { rows } = await main.pool.query(
        "SELECT has_table_privilege('anon', 'public.biz_secret', 'SELECT') AS anon, to_regclass('public.rx_change') IS NULL AS clean"
      );
      expect(rows[0]).toEqual({ anon: false, clean: true });
    } finally {
      await main.pool.query('DROP TABLE public.biz_secret, public.rx_business');
    }
    expect((await detectStartPoint(main.pool)).kind).toBe('empty');
  });

  it('只装了产品迁移的库：在执行任何平台脚本之前停止，报告判定依据与处置办法，库里没有任何变化', async () => {
    const before = await fingerprint(productOnly.pool);
    expect((await detectStartPoint(productOnly.pool)).kind).toBe('product-only');
    const refused = await installOn(productOnly.pool).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain('only has the product migrations');
    expect((refused as Error).message).toContain('rebuild from an empty database');
    expect((refused as Error).message).toContain('admin_private exists');
    expect(await fingerprint(productOnly.pool)).toEqual(before);
  });

  it('平台对象装到一半（只有系统表；有同步与工具函数、没跑生产权限脚本）：停止并报告，库里没有任何变化', async () => {
    await runPlatformScripts(partial.pool, ['01-rx-system-tables.sql']);
    for (const step of [[], ['02-rx-sync-functions.sql', '04-rx-utils-functions.sql']]) {
      await runPlatformScripts(partial.pool, step);
      const before = await fingerprint(partial.pool);
      const point = await detectStartPoint(partial.pool);
      expect(point.kind).toBe('partial');
      const refused = await installOn(partial.pool).catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as Error).message).toContain('half installed');
      expect(await fingerprint(partial.pool)).toEqual(before);
    }
    expect((await detectStartPoint(partial.pool)).evidence.join('；')).toContain('row level security disabled');
  });

  // ADMIN-US-290 起团队 SQL 排在平台日志同步 SQL 之后：只有平台对象的库是团队阶段之前就停下的库，判为团队 SQL 没装齐、照样接着装
  it('平台对象齐全、还没有 admin_private、团队 SQL 也没有（首次安装的平台事务提交之后中断）：判为团队 SQL 没装齐，接着装', async () => {
    await runPlatformScripts(partial.pool, ['production/rx-change-grants.sql']);
    const point = await detectStartPoint(partial.pool);
    expect(point.kind).toBe('team-partial');
    expect(point.evidence).toContain('no admin_private');
    expect(point.evidence).toContain('no team SQL');
  });

  it('按平台的整套初始化链装过（含测试夹具 03）、没有 admin_private 的库：判为 occupied，在执行任何平台脚本之前停止，授权函数与分区函数不变（评审）', async () => {
    await runPlatformScripts(partial.pool, ['03-business-tables.sql']);
    const before = await fingerprint(partial.pool);
    const point = await detectStartPoint(partial.pool);
    expect(point.kind).toBe('occupied');
    expect(point.evidence).toContain('no admin_private');
    expect(point.evidence.join('; ')).toContain('todos');
    const refused = await installOn(partial.pool).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain('outside the Admin install set');
    expect(await fingerprint(partial.pool)).toEqual(before);
    const { rows } = await partial.pool.query("SELECT to_regnamespace('admin_private') IS NULL AS clean");
    expect(rows[0].clean).toBe(true);
  }, 180_000);
});

describe('首次安装：平台四份脚本同一个事务（AC#12），安装集核对（AC#2）', () => {
  it.each(platformScripts.first.map(script => [script]))(
    '在 %s 之后注入失败：整体回滚，库里没有任何平台对象，访客与登录角色没有多出表权限，也没执行产品迁移',
    async script => {
      const failed = await installOn(main.pool, { failAfter: script }).catch((error: unknown) => error);
      expect(failed).toBeInstanceOf(InjectedInstallFailure);
      expect((await detectStartPoint(main.pool)).kind).toBe('empty');
      expect(await captureInstallSet(main.pool)).toEqual(emptySnapshot);
      const { rows } = await main.pool.query("SELECT to_regnamespace('admin_private') IS NULL AS clean");
      expect(rows[0].clean).toBe(true);
    }
  );

  it('去掉注入之后：先装平台 SQL 再装产品迁移，安装集核对通过（平台对象齐全、没有夹具与 demo、三个覆盖是产品的版本）', async () => {
    const lines: string[] = [];
    // 重新生成基线时，平台建的守卫触发器按团队 SQL 现在的样子核对（见 platformGuardPins），其余照常读登记的基线
    const pins = process.env['ADMIN_UPDATE_INSTALL_BASELINE'] ? await platformGuardPins(main.pool) : undefined;
    const report = await installOn(main.pool, {
      log: line => lines.push(line),
      ...(pins ? { baseline: { ...(await readInstallBaseline()), memberGuards: pins } } : {})
    });
    expect(report.mode).toBe('first');
    expect(report.platform).toEqual(platformScripts.first);
    // ADMIN-US-290 AC#1：平台日志同步 SQL → 团队 SQL 01～07（逐个文件，不装平台默认的授权函数）→ 产品迁移
    expect(report.team).toEqual(teamScripts);
    const order = ['platform SQL', 'team SQL', 'product migrations'].map(head =>
      lines.findIndex(line => line.startsWith(head))
    );
    expect(order.every(index => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(report.migrations.length).toBeGreaterThan(20);
    expect(report.application).toEqual([]);
    expect((await detectStartPoint(main.pool)).kind).toBe('installed');
    // 团队 SQL 的模式、平台命令入口的角色；协作专用角色（NOINHERIT）经 WITH INHERIT TRUE 的成员资格继承它
    const { rows: team } = await main.pool.query(`
      SELECT to_regnamespace('rx_team') IS NOT NULL AS schema,
        EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rx_team_commands') AS role,
        (SELECT rolinherit FROM pg_roles WHERE rolname = 'admin_collaboration') AS collaboration_inherits,
        EXISTS (SELECT 1 FROM pg_auth_members a WHERE a.roleid = 'rx_team_commands'::regrole
          AND a.member = 'admin_collaboration'::regrole AND a.inherit_option) AS member_inherits,
        has_table_privilege('admin_collaboration', 'rx_team.commits', 'INSERT') AS commands_write,
        to_regprocedure('public.rx_team_commit_page(text, text, text, text, integer)') IS NOT NULL AS functions`);
    expect(team[0]).toEqual({
      schema: true,
      role: true,
      collaboration_inherits: false,
      member_inherits: true,
      commands_write: true,
      functions: true
    });
    if (pins) await writeBaselines(await captureInstallSet(main.pool), pins);
    expect(await verifyInstallSet(main.pool)).toEqual([]);
    const { rows } = await main.pool.query<{ name: string }>(
      "SELECT proname AS name FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('rx_caller_grants', 'rx_caller_buckets') AND prosrc LIKE '%admin_private.memberships%' OR (proname = 'rx_caller_buckets' AND prosrc LIKE '%rx_caller_grants%') ORDER BY 1"
    );
    expect(rows.map(row => row.name)).toEqual(['rx_caller_buckets', 'rx_caller_grants']);
  });
});

/** 安装集之外的来源（核对偏差里的说明）。 */
const notInInstallSet = '(not in the install set: test fixtures, demo SQL or made by hand)';
const unregistered = '(entity not registered by the install set: test fixtures, demo SQL or made by hand)';
/** 平台的测试夹具（docker/sql 的 03）与 dev-rx-supabase 的两份 demo SQL：只在本用例的一次性库里、一个回滚的事务里执行。 */
async function fixtureAndDemoSql(): Promise<string[]> {
  const platform = await platformSqlDirectory();
  const demo = path.join(platform, '..', '..', 'apps', 'dev-rx-supabase', 'supabase');
  return Promise.all(
    [
      path.join(platform, '03-business-tables.sql'),
      path.join(demo, 'catalog-demo.sql'),
      path.join(demo, 'orders-demo.sql')
    ].map(file => readFile(file, 'utf8'))
  );
}
const relationKinds: Record<string, string> = {
  r: 'TABLE',
  p: 'TABLE',
  v: 'VIEW',
  m: 'MATERIALIZED VIEW',
  S: 'SEQUENCE'
};
const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;
const countOf = async (client: pg.PoolClient, sql: string) => Number((await client.query(sql)).rows[0].n);

describe('安装集核对也核对种子数据（AC#2）', () => {
  it('在装好的库上执行平台的测试夹具（03）与 demo 的 SQL：核对列出多出来的表与函数，也列出它们写进平台登记表的同步登记与写进日志表、变更历史表的演示数据；删掉夹具与 demo 的对象之后种子数据照样报出来；回滚之后核对通过', async () => {
    const client = await main.pool.connect();
    try {
      await client.query('BEGIN');
      const sources = await fixtureAndDemoSql();
      for (const sql of sources) await client.query(sql);
      // 夹具与 demo 登记同步的实体，按脚本原文：rx_enable_sync_for_table('表', '命名空间', '实体')
      const registered = sources.flatMap(sql =>
        [...sql.matchAll(/rx_enable_sync_for_table\('([^']+)', '([^']+)', '([^']+)'\)/g)].map(
          ([, table, namespace, entity]) =>
            `seed sync registration ${namespace}.${entity} on table ${namespace}.${table} ${notInInstallSet}`
        )
      );
      expect(registered.length).toBeGreaterThan(20);
      // demo 的种子商品经同步触发器写进日志表与变更历史表
      const logs = await countOf(
        client,
        "SELECT count(*) AS n FROM public.rx_change WHERE namespace = 'public' AND entity = 'CatalogItem'"
      );
      const history = await countOf(
        client,
        "SELECT count(*) AS n FROM public.rx_change_history WHERE namespace = 'public' AND entity = 'CatalogItem'"
      );
      expect(logs).toBeGreaterThan(0);
      expect(history).toBeGreaterThan(0);
      const seeds = [
        ...registered,
        `seed rows in rx_change for public.CatalogItem: ${logs} ${unregistered}`,
        `seed rows in rx_change_history for public.CatalogItem: ${history} ${unregistered}`
      ].sort();
      const deviations = await verify(client);
      expect(deviations).toEqual(
        expect.arrayContaining([
          `extra table or view todos ${notInInstallSet}`,
          `extra table or view catalog_items ${notInInstallSet}`,
          `extra table or view demo_tenants ${notInInstallSet}`,
          `extra table or view demo_orders ${notInInstallSet}`,
          `extra function get_descendants(root_id uuid, max_level integer) ${notInInstallSet}`,
          `extra function demo_catalog_seed() ${notInInstallSet}`
        ])
      );
      expect(deviations.filter(line => line.startsWith('seed ')).sort()).toEqual(seeds);

      // 删掉夹具与 demo 建的对象（public 里基线之外的表、视图与函数，连同 shop 模式）：多出来的对象没了，种子数据还在平台的系统表里
      const baseline = await readInstallBaseline();
      const injected = await captureInstallSet(client);
      await client.query('DROP SCHEMA shop CASCADE');
      for (const [name, relation] of Object.entries(injected.relations))
        if (!baseline.relations[name])
          await client.query(`DROP ${relationKinds[relation.kind]} IF EXISTS public.${quoteIdent(name)} CASCADE`);
      for (const signature of Object.keys(injected.functions))
        if (!baseline.functions[signature]) await client.query(`DROP FUNCTION IF EXISTS public.${signature} CASCADE`);
      const remaining = await verify(client);
      expect(remaining.filter(line => line.startsWith('extra '))).toEqual([]);
      expect(remaining.filter(line => line.startsWith('seed ')).sort()).toEqual(seeds);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    // 干净安装：没有种子数据
    expect(await verify()).toEqual([]);
  }, 180_000);
});

describe('分区函数与授权函数（AC#3），工作台分区的日志与快照（AC#4）', () => {
  beforeAll(async () => {
    await prepareWorkspace(main);
  }, 60000);

  it('分区函数：访客只得到 public；非成员与邮箱未验证的成员得到 public 与自己的 user: 区；三名成员另得到这个工作台', async () => {
    expect(await bucketsOf('anon')).toEqual(['public']);
    expect(await bucketsOf(outsider)).toEqual(['public', `user:${outsider.id}`]);
    expect(await bucketsOf(unverified)).toEqual(['public', `user:${unverified.id}`]);
    for (const who of [admin, editor, reader])
      expect(await bucketsOf(who)).toEqual(['public', `user:${who.id}`, scope]);
  });

  // ADMIN-US-285 改写了这一条的预期：邮箱已验证的登录账号另得到自己的个人分区（read 与 edit），用户端的购物车直写在那里
  it('授权函数：访客被拒；邮箱未验证的成员得到空；非成员只得到自己的个人分区；成员另得到这个工作台与自己的权限', async () => {
    expect((await attempt('anon', 'SELECT * FROM public.rx_caller_grants()')).error).toMatch(/permission denied/);
    const own = (who: Identity) => ({ scope: `user:${who.id}`, permissions: ['read', 'edit'] });
    expect(await grantsOf(outsider)).toEqual([own(outsider)]);
    expect(await grantsOf(unverified)).toEqual([]);
    // ADMIN-US-290 AC#2：成员另得到团队的作用域 team:<团队>（平台的读取函数与团队私有频道认它），与工作台的作用域同时给出
    const team = `team:${workspace.teamId}`;
    expect(await grantsOf(admin)).toEqual([
      { scope: team, permissions: [...rolePresets.admin] },
      { scope, permissions: [...rolePresets.admin] },
      own(admin)
    ]);
    expect(await grantsOf(editor)).toEqual([
      { scope: team, permissions: [...rolePresets.editor] },
      { scope, permissions: [...rolePresets.editor] },
      own(editor)
    ]);
    expect(await grantsOf(reader)).toEqual([
      { scope: team, permissions: [...rolePresets.viewer] },
      { scope, permissions: [...rolePresets.viewer] },
      own(reader)
    ]);
  });
});

/** 团队 SQL 的一个文件（相对 `@aiao/rx-plugin-team` 的包根）。 */
const teamSql = async (script: string) => readFile(path.join(await teamSqlDirectory(), script), 'utf8');
/** 授权函数此刻的定义：OID、定义的摘要与执行权。 */
const grantsDefinition = async () =>
  (
    await main.pool.query(
      "SELECT p.oid::int AS oid, md5(pg_get_functiondef(p.oid)) AS body, p.proacl::text AS acl FROM pg_proc p WHERE p.oid = 'public.rx_caller_grants()'::regprocedure"
    )
  ).rows[0];

describe('团队的作用域、团队 SQL 重跑与篡改演练、升级过程中的订单读取（ADMIN-US-290 AC#2）', () => {
  /**
   * 在一个回滚的事务里以迁移所有者在工作台分区里再写一条指向主干根的分支引用，再扮演某人读团队的只读投影 `rx_team_refs`
   * （ADMIN-US-290 阶段 C 起初始化在平台上写下主干的根与共享引用 shared，一个分区只能有一个根）。
   */
  async function refsSeenBy(who: Identity): Promise<string[]> {
    const client = await main.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO rx_team.refs (team_id, app_id, ref, head, revision, updated_by)
         SELECT c.team_id, c.app_id, 'main', c.commit_id, 1, 'deploy' FROM rx_team.commits c
         WHERE c.team_id = $1 AND c.app_id = $2 AND cardinality(c.parent_ids) = 0`,
        [workspace.teamId, workspace.appId]
      );
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
      );
      const { rows } = await client.query<{ ref: string }>(
        'SELECT ref FROM public.rx_team_refs WHERE team_id = $1 ORDER BY ref',
        [workspace.teamId]
      );
      return rows.map(row => row.ref);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  it('成员经团队的作用域读得到平台的团队读取（成员列表、引用投影），作用域函数同时给出两种键；非成员与邮箱未验证的成员读不到', async () => {
    const team = `team:${workspace.teamId}`;
    const listed = await attempt(reader, 'SELECT user_id, permissions FROM public.rx_team_members($1)', [
      workspace.teamId
    ]);
    expect(listed.rows).toEqual([
      { user_id: admin.id, permissions: [...rolePresets.admin] },
      { user_id: editor.id, permissions: [...rolePresets.editor] },
      { user_id: reader.id, permissions: [...rolePresets.viewer] },
      { user_id: unverified.id, permissions: [...rolePresets.editor] }
    ]);
    expect(await refsSeenBy(reader)).toEqual(['main', 'shared']);
    const scopes = await as(
      reader,
      async client => (await client.query<{ s: string[] }>("SELECT public.rx_caller_scopes('read') AS s")).rows[0].s
    );
    expect(scopes).toEqual(expect.arrayContaining([team, scope]));
    for (const who of [outsider, unverified]) {
      expect((await attempt(who, 'SELECT user_id FROM public.rx_team_members($1)', [workspace.teamId])).rows).toEqual(
        []
      );
      expect(await refsSeenBy(who), who.email).toEqual([]);
    }
  });

  it('重跑团队 SQL 01～07：授权函数不变（OID、定义与执行权），每个人的授权与平台邀请表不变，Admin 的触发器与成员规则都在，核对只指出平台的邀请预览又没有准入了（ADMIN-US-290 阶段 M、ADMIN-US-291）；篡改（装平台默认的 08）之后工作台的作用域没了、核对指出授权函数不是产品的版本，重走安装步骤恢复', async () => {
    const people = [admin, editor, reader, unverified, outsider];
    const snapshot = async () => ({
      definition: await grantsDefinition(),
      grants: await Promise.all(people.map(grantsOf)),
      teamInvitations: Number((await main.pool.query('SELECT count(*)::int AS n FROM rx_team.invitations')).rows[0].n)
    });
    const before = await snapshot();
    for (const script of teamScripts) await main.pool.query(await teamSql(script));
    expect(await snapshot()).toEqual(before);
    // 阶段 M 起六个成员与邀请命令本来就开给登录账号，团队 SQL 03 是 CREATE TABLE IF NOT EXISTS、04 只删它自己的触发器：重跑之后
    // 客户端能执行的团队函数、Admin 的五个触发器与团队行上的成员规则都没有偏差。03 每次都把邀请预览建回平台默认的版本：不经安装步骤
    // 自己重放团队 SQL 时，核对指出这一处
    expect(await verify()).toEqual([
      'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) is not the product migration version (platform SQL ran again without the product migrations?)'
    ]);
    expect(await commandPrivileges(main.pool)).toEqual(commandsOpen);

    await main.pool.query(await teamSql(teamDefaultGrantsFile));
    expect(await grantsOf(editor)).not.toContainEqual(expect.objectContaining({ scope }));
    expect(await verify()).toContain(
      'rx_caller_grants() is not the product migration version (platform SQL ran again without the product migrations?)'
    );
    const report = await installOn(main.pool);
    expect(report).toMatchObject({ mode: 'upgrade', team: teamScripts });
    expect(await snapshot()).toEqual(before);
    expect(await verify()).toEqual([]);
  }, 180_000);

  it('升级过程中（平台事务、团队 SQL、产品迁移逐个提交）成员一直读得到工作台的订单：没有一次被拒或读到空', async () => {
    const orderId = randomUUID();
    const writer = await main.pool.connect();
    try {
      await writer.query('BEGIN');
      await writer.query('SET LOCAL ROLE authenticated');
      await writer.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: admin.id, role: 'authenticated', aud: 'authenticated' }), admin.id]
      );
      const { rows } = await writer.query<{ receipt: { status: string } }>(
        'SELECT public.admin_order_command($1::jsonb) AS receipt',
        [
          JSON.stringify({
            key: randomUUID(),
            initiator: admin.id,
            type: 'create',
            ...workspace,
            order: { id: orderId, number: 'US290-1', amount: 1 },
            items: [{ id: randomUUID(), name: '螺丝', unitPrice: 1, quantity: 1 }]
          })
        ]
      );
      expect(rows[0].receipt.status).toBe('applied');
      await writer.query('COMMIT');
    } finally {
      writer.release();
    }
    // 读的一方不等锁（lock_timeout）：撞上迁移持有的锁时这一次不算数，只数真正读完的那些；等锁的读不会与迁移成环、让安装失败
    const denials: string[] = [];
    let completed = 0;
    let installing = true;
    const poll = (async () => {
      while (installing) {
        const result = await as(reader, async client => {
          await client.query("SET LOCAL lock_timeout = '50ms'");
          try {
            return { rows: (await client.query('SELECT id FROM public.admin_orders WHERE id = $1', [orderId])).rows };
          } catch (error) {
            return { error: error as Error & { code?: string } };
          }
        });
        if (result.error?.code === '55P03') continue;
        completed++;
        if (result.error) denials.push(result.error.message);
        else if (result.rows?.length !== 1) denials.push(`read ${result.rows?.length ?? 0} rows`);
      }
    })();
    try {
      expect((await installOn(main.pool)).mode).toBe('upgrade');
    } finally {
      installing = false;
      await poll;
    }
    expect(denials).toEqual([]);
    expect(completed).toBeGreaterThan(10);
  }, 180_000);
});

describe('示例应用：按工作台分区的日志与快照（AC#4），登记同步的辅助步骤（AC#14）', () => {
  beforeAll(async () => {
    sample = await startTestDatabase({
      name: 'admin-install-sample',
      installOptions: { application: sampleApplication }
    });
    await prepareWorkspace(sample);
    // 示例应用按工作台分区的表里写两行
    await sample.pool.query(`INSERT INTO public.${sampleTable} (id, title, scope) VALUES ($1, $2, $3), ($4, $5, $3)`, [
      randomUUID(),
      'first',
      scope,
      randomUUID(),
      'second'
    ]);
  }, 180_000);

  it('非成员、邮箱未验证的成员与访客请求这个工作台分区的日志与快照：被拒，原因是分区未授权，不返回任何行；成员读得到', async () => {
    const pull = `SELECT * FROM public.rx_pull_bucket_changes(0, 100, 'public', '${sampleEntity}', $1)`;
    const snapshot = `SELECT public.rx_pull_bucket_snapshot('public', '${sampleEntity}', $1) AS rows`;
    for (const who of [outsider, unverified, 'anon'] as const) {
      expect((await attempt(who, pull, [scope], sample.pool)).error).toContain('bucket is not authorized');
      expect((await attempt(who, snapshot, [scope], sample.pool)).error).toContain('bucket is not authorized');
      const direct = await attempt(who, 'SELECT id FROM public.rx_change WHERE bucket = $1', [scope], sample.pool);
      expect(direct.rows ?? []).toEqual([]);
    }
    expect((await attempt(reader, pull, [scope], sample.pool)).rows).toHaveLength(2);
  });

  const ensureRegistration = () =>
    sample.pool.query('SELECT admin_private.ensure_sync_registration($1, $2) AS r', [sampleTable, sampleEntity]);
  const registration = async () =>
    (await sample.pool.query('SELECT r::text AS row FROM public.rx_sync_entity r WHERE entity = $1', [sampleEntity]))
      .rows;
  const logs = async () =>
    (
      await sample.pool.query('SELECT t::text AS row FROM public.rx_change t WHERE entity = $1 ORDER BY id', [
        sampleEntity
      ])
    ).rows;
  const notifications = async () =>
    Number((await sample.pool.query('SELECT count(*) AS n FROM realtime.messages')).rows[0].n);

  it('连续两次登记：登记表、已有日志的内容与时间戳都不变，没有新日志与新通知', async () => {
    const before = { registration: await registration(), logs: await logs(), notifications: await notifications() };
    expect(before.logs).toHaveLength(2);
    for (let round = 0; round < 2; round++) {
      const { rows } = await ensureRegistration();
      expect(rows[0].r).toBe('unchanged');
    }
    expect({ registration: await registration(), logs: await logs(), notifications: await notifications() }).toEqual(
      before
    );
  });

  it.each([
    ['映射', "UPDATE public.rx_sync_entity SET \"tableName\" = 'other_table' WHERE entity = '" + sampleEntity + "'"],
    ['分区列', 'UPDATE public.rx_sync_entity SET "bucketColumn" = NULL WHERE entity = \'' + sampleEntity + "'"],
    ['触发器', `DROP TRIGGER rx_sync_trigger ON public.${sampleTable}`]
  ])('登记偏离（%s）：迁移失败并指出偏离的是哪一项，不自动重新登记', async (kind, drift) => {
    await sample.pool.query(drift);
    const drifted = await registration();
    const failure = await ensureRegistration().catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toContain(kind);
    expect(await registration()).toEqual(drifted);
    // 显式的修复步骤之后恢复一致
    await sample.pool.query('SELECT admin_private.repair_sync_registration($1, $2)', [sampleTable, sampleEntity]);
    const { rows } = await ensureRegistration();
    expect(rows[0].r).toBe('unchanged');
  });
});

describe('重跑（AC#8）、只做了平台升级的一半（AC#5）与核对抓得到多出来的执行权（AC#9）', () => {
  it('再走一遍安装步骤（已装好的库走升级：平台增量脚本、同步与工具函数、重做日志、生产权限同一个事务，再全量产品迁移）与只重跑产品迁移：不报错、结构与数据（含时间戳）都不变', async () => {
    const before = { structure: await structure(main.pool), data: await dataDigest(main.pool, true) };
    const report = await installOn(main.pool);
    expect(report.mode).toBe('upgrade');
    expect(report.platform).toEqual(platformScripts.upgrade);
    await rerunProductMigrationsOn(main.pool);
    expect({ structure: await structure(main.pool), data: await dataDigest(main.pool, true) }).toEqual(before);
    expect(await verify()).toEqual([]);
  });

  it('装着示例业务的库给了别的应用目录（US-344）：在执行任何平台脚本之前停止，写明登记过的是哪几个实体，库里没有任何变化', async () => {
    const before = await fingerprint(main.pool);
    const refused = await installOn(main.pool, { application: sampleApplication }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as InstallRefused).startPoint.kind).toBe('unknown-application');
    expect((refused as Error).message).toContain(
      'public.AdminOrder, public.AdminOrderItem, public.CartItem, public.MyOrder, public.PublishedCatalogItem'
    );
    expect((refused as Error).message).toContain('installed without an application directory, leave the option out');
    expect(await fingerprint(main.pool)).toEqual(before);
  });

  it('手工只执行平台升级的那一半：编辑者失去工作台的授权与分区，没有账号对工作台数据多出权限；平台默认另把个人分区的读写交给邮箱未验证的账号；核对指出三个覆盖都不是产品的版本；重跑产品迁移后恢复', async () => {
    const people = [admin, editor, reader, unverified, outsider];
    const before = await Promise.all(
      people.map(async who => ({ grants: await grantsOf(who), buckets: await bucketsOf(who) }))
    );
    await runPlatformScripts(main.pool, platformScripts.upgrade);
    expect(await grantsOf(editor)).not.toContainEqual(expect.objectContaining({ scope }));
    expect(await bucketsOf(editor)).not.toContain(scope);
    // 工作台数据只少不多：每个人的分区都是之前的子集，平台默认的授权函数不交出任何工作台
    for (const [index, who] of people.entries()) {
      for (const bucket of await bucketsOf(who)) expect(before[index].buckets).toContain(bucket);
      expect((await grantsOf(who)).map(row => String(row['scope'])).filter(key => key.startsWith('team:'))).toEqual([]);
    }
    // 但不是「只少不多」：平台默认的授权函数不核对邮箱验证，邮箱未验证的账号在这一段拿到自己个人分区的读写（能写购物车）。
    // 发布流水线的安装步骤不会停在这里（见下一条用例），手工升级的部署方要接着重跑产品迁移
    expect(before[3].grants).toEqual([]);
    expect(await grantsOf(unverified)).toEqual([{ scope: `user:${unverified.id}`, permissions: ['read', 'edit'] }]);
    const deviations = await verify();
    for (const signature of productOverrides)
      expect(deviations).toContain(
        `${signature} is not the product migration version (platform SQL ran again without the product migrations?)`
      );
    await rerunProductMigrationsOn(main.pool);
    expect(await grantsOf(editor)).toEqual(before[1].grants);
    expect(await bucketsOf(editor)).toEqual(before[1].buckets);
    expect(await verify()).toEqual([]);
  });

  it('安装步骤的升级：平台脚本与产品的三个覆盖同一个事务提交，产品迁移重跑之前没有任何账号多出或失去授权与分区；团队 SQL 03、04 重跑之后六个成员与邀请命令照旧只给登录账号，Admin 的触发器与成员规则都在，产品迁移重跑之前核对已经通过', async () => {
    const people = [admin, editor, reader, unverified, outsider];
    const access = () =>
      Promise.all(people.map(async who => ({ grants: await grantsOf(who), buckets: await bucketsOf(who) })));
    const before = await access();
    // 产品迁移目录换成空目录：安装步骤只做平台那一半，停在产品迁移重跑之前
    const none = await mkdtemp(path.join(tmpdir(), 'admin-no-migrations-'));
    try {
      const report = await installOn(main.pool, { migrations: none });
      expect(report).toMatchObject({ mode: 'upgrade', platform: platformScripts.upgrade, migrations: [] });
    } finally {
      await rm(none, { recursive: true, force: true });
    }
    expect(await access()).toEqual(before);
    // 团队 SQL 重跑不删 Admin 挂在平台表上的触发器、不改团队行上的成员规则（ADMIN-US-290 阶段 M 的安装窗口）：产品迁移重跑之前核对已经通过
    expect(await commandPrivileges(main.pool)).toEqual(commandsOpen);
    expect(await verify()).toEqual([]);
    await rerunProductMigrationsOn(main.pool);
    expect(await verify()).toEqual([]);
  }, 180_000);

  it('产品挂在平台日志表上的触发器（只在主干上、推送只收本人购物车）被停用或删掉：核对指出是哪一个；重跑产品迁移之后恢复', async () => {
    await main.pool.query('ALTER TABLE public.rx_change DISABLE TRIGGER admin_guard_pushed_log');
    await main.pool.query('DROP TRIGGER admin_reject_branch_log ON public.rx_change');
    const deviations = await verify();
    expect(deviations).toContain('trigger rx_change.admin_guard_pushed_log is disabled');
    expect(deviations).toContain('missing trigger rx_change.admin_reject_branch_log');
    await main.pool.query('ALTER TABLE public.rx_change ENABLE TRIGGER admin_guard_pushed_log');
    await rerunProductMigrationsOn(main.pool);
    expect(await verify()).toEqual([]);
  }, 180_000);

  it('让访客、登录账号或专用角色多出一个可执行的平台函数：核对失败并指出函数与角色', async () => {
    await main.pool.query('GRANT EXECUTE ON FUNCTION public.rx_write_changes(jsonb) TO anon');
    await main.pool.query('GRANT EXECUTE ON FUNCTION public.rx_claim_branch(text) TO admin_collaboration');
    const deviations = await verify();
    expect(
      deviations.find(line => line.startsWith('function rx_write_changes(') && line.endsWith('gained execute for anon'))
    ).toBeDefined();
    expect(
      deviations.find(
        line => line.startsWith('function rx_claim_branch(') && line.endsWith('gained execute for admin_collaboration')
      )
    ).toBeDefined();
    await main.pool.query('REVOKE EXECUTE ON FUNCTION public.rx_write_changes(jsonb) FROM anon');
    await main.pool.query('REVOKE EXECUTE ON FUNCTION public.rx_claim_branch(text) FROM admin_collaboration');
    expect(await verify()).toEqual([]);
  });
});

describe('误跑系统表脚本之后按手册恢复（AC#6）', () => {
  it('改成员行被拒、主干写不进；核对逐表指出行级安全与多出的表权限；先生产权限脚本再产品迁移之后核对通过，数据与误操作之前相同', async () => {
    const before = await dataDigest(main.pool, false);
    const backend = (await main.pool.query('SELECT id FROM public.rx_backend')).rows;
    await main.pool.query(await platformSql('01-rx-system-tables.sql'));
    const selfPromote = await attempt(
      reader,
      "UPDATE public.admin_members SET permissions = ARRAY['read','edit','comment','review','merge','manage'] WHERE user_id = $1",
      [reader.id]
    );
    expect(selfPromote.error).toBeDefined();
    // 主干经 public 只有平台的主干头投影这一条写路径（主干记录在 rx_team，登录账号连模式都进不去，误授权也放不开）：表权限已经放开，
    // 挡住写入的只剩拒写触发器。头原样写回：外键不会先报错，被拒只能是因为投影只读
    const granted = await main.pool.query(
      "SELECT has_table_privilege('authenticated', 'public.rx_team_refs', 'UPDATE') AS allowed"
    );
    expect(granted.rows).toEqual([{ allowed: true }]);
    const sharedWrite = await attempt(
      reader,
      "UPDATE public.rx_team_refs SET head = head WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
      [workspace.teamId, workspace.appId]
    );
    expect(sharedWrite).toEqual({ error: 'admin projections are read-only' });
    const deviations = await verify();
    for (const table of ['rx_change', 'rx_branch', 'rx_backend'])
      expect(deviations).toContain(`row level security disabled on ${table}`);
    expect(deviations.some(line => line.startsWith('anon gained '))).toBe(true);
    expect((await detectStartPoint(main.pool)).kind).toBe('partial');
    // 手册的恢复顺序：先平台的生产权限脚本，再产品迁移
    await runPlatformScripts(main.pool, ['production/rx-change-grants.sql']);
    await rerunProductMigrationsOn(main.pool);
    expect(await verify()).toEqual([]);
    for (const who of ['anon', outsider] as const) {
      expect((await attempt(who, 'SELECT id FROM public.rx_change WHERE bucket = $1', [scope])).rows ?? []).toEqual([]);
      const tamper = await attempt(who, 'UPDATE public.rx_backend SET id = gen_random_uuid() RETURNING id');
      expect(tamper.rows ?? []).toEqual([]);
    }
    expect(await dataDigest(main.pool, false)).toEqual(before);
    expect((await main.pool.query('SELECT id FROM public.rx_backend')).rows).toEqual(backend);
  });
});

describe('按回滚说明撤销之后重新部署（评审：回滚要连同日志登记一起删）', () => {
  it('倒序执行 202612130286～202612130281 的回滚语句与平台脚本：日志登记一起删掉；之后照常走安装步骤，核对通过、每张登记日志的表都一致', async () => {
    const { migrations } = JSON.parse(
      await readFile(new URL('../../supabase/migrations.json', import.meta.url), 'utf8')
    ) as { migrations: { name: string; rollback: string }[] };
    /** 回滚说明里用反引号括起来的那一段语句（一段，可以有多条，按说明在一个事务里执行）。 */
    const rollbackSql = (name: string) => {
      const sql = /`([^`]+)`/.exec(migrations.find(note => note.name === name)?.rollback ?? '')?.[1];
      if (!sql) throw new Error(`${name} 的回滚说明里没有可执行的语句`);
      return sql;
    };
    const synced = [
      ['published_catalog_items', 'PublishedCatalogItem'],
      ['admin_orders', 'AdminOrder'],
      ['admin_order_items', 'AdminOrderItem'],
      ['storefront_cart_items', 'CartItem'],
      ['storefront_my_orders', 'MyOrder']
    ] as const;
    for (const name of [
      '202612130286_storefront_checkout.sql',
      '202612130285_storefront_cart.sql',
      '202612130284_orders.sql',
      '202612130282_public_catalog.sql',
      '202612130281_caller_buckets.sql'
    ])
      // 一条消息里的几条语句在同一个隐式事务里执行，任一条失败整体回滚
      await main.pool.query(rollbackSql(name));
    // 202612130281 的说明：最后在一个事务里重跑平台的同步函数脚本与生产权限脚本
    await runPlatformScripts(main.pool, ['02-rx-sync-functions.sql', 'production/rx-change-grants.sql']);
    const { rows: left } = await main.pool.query('SELECT entity FROM public.rx_sync_entity WHERE entity = ANY($1)', [
      synced.map(([, entity]) => entity)
    ]);
    expect(left).toEqual([]);
    // 平台的表留着，产品挂在上面的触发器一个不留
    const { rows: triggers } = await main.pool.query(
      "SELECT tgrelid::regclass::text || '.' || tgname AS name FROM pg_trigger WHERE tgrelid::regclass::text = ANY($1) AND tgname LIKE 'admin\\_%'",
      [platformTables]
    );
    expect(triggers).toEqual([]);
    const report = await installOn(main.pool);
    expect(report.mode).toBe('upgrade');
    expect(await verify()).toEqual([]);
    for (const [table, entity] of synced) {
      const { rows } = await main.pool.query('SELECT admin_private.ensure_sync_registration($1, $2) AS r', [
        table,
        entity
      ]);
      expect(rows[0].r, entity).toBe('unchanged');
    }
  }, 180_000);
});

/** 团队 SQL 04：建 `rx_team_set_permissions` 与 `rx_team_leave`，并把它们授给 authenticated。 */
const membersScript = 'sql/04-members.sql';
/**
 * 一份团队 SQL 目录：平台的七个文件原样复制，`script` 换成 `change` 改写之后的内容（模拟平台改了团队 SQL）。调用方用完删掉。
 */
async function changedTeamDirectory(script: string, change: (body: string) => string): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'admin-team-sql-'));
  await mkdir(path.join(directory, 'sql'));
  for (const file of teamScripts)
    await writeFile(path.join(directory, file), file === script ? change(await teamSql(file)) : await teamSql(file));
  return directory;
}
/**
 * 平台改了 `rx_team_leave` 的参数名（`p_team_id` → `p_team`）：改参数名不能 `CREATE OR REPLACE`，先删再建；文件末尾按参数类型写的
 * 授权（`rx_team_leave(text)`）照样把新函数授给 authenticated。
 */
function renameLeaveParameter(body: string): string {
  const start = body.indexOf('CREATE OR REPLACE FUNCTION public.rx_team_leave(p_team_id text)');
  const end = body.indexOf('$$;', start);
  if (start < 0 || end < 0) throw new Error(`${membersScript} 里找不到 rx_team_leave 的定义`);
  return (
    body.slice(0, start) +
    'DROP FUNCTION IF EXISTS public.rx_team_leave(text);\n' +
    body.slice(start, end).replaceAll('p_team_id', 'p_team') +
    body.slice(end)
  );
}
/** 平台在团队 SQL 04 里加了一个客户端能调的新函数（授给 authenticated）。 */
function addExtraFunction(body: string): string {
  const end = body.lastIndexOf('NOTIFY pgrst');
  if (end < 0) throw new Error(`${membersScript} 里找不到 NOTIFY`);
  return (
    body.slice(0, end) +
    `CREATE OR REPLACE FUNCTION public.rx_team_extra(p_team_id text) RETURNS integer LANGUAGE sql STABLE AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION public.rx_team_extra(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rx_team_extra(text) TO authenticated;
` +
    body.slice(end)
  );
}
/** `public` 里叫 `rx_team_leave` 的函数（不论签名）：访客与登录账号能否执行（两者都含授给 PUBLIC 的执行权）。 */
async function leavePrivileges(pool: pg.Pool) {
  const { rows } = await pool.query<{ signature: string; anon: boolean; authenticated: boolean }>(
    `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'rx_team_leave' ORDER BY 1`
  );
  return rows;
}

/** 在团队 SQL 文件末尾的 `NOTIFY pgrst` 之前（顶层，文件自己的事务里）插入一段 SQL：模拟平台改了团队 SQL。 */
const beforeNotify = (text: string) => (body: string) => {
  const end = body.lastIndexOf('NOTIFY pgrst');
  if (end < 0) throw new Error('团队 SQL 里找不到 NOTIFY');
  return `${body.slice(0, end)}${text}\n${body.slice(end)}`;
};
/** 平台的邀请组合触发器与 Admin 的五个触发器此刻的状态（`tgenabled`；不在时没有这一行）。 */
async function guardTriggerStates(pool: pg.Pool) {
  const { rows } = await pool.query<{ key: string; enabled: string }>(
    `SELECT c.relname || '.' || t.tgname AS key, t.tgenabled::text AS enabled
     FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE c.relnamespace = 'rx_team'::regnamespace AND c.relname IN ('members', 'invitations') AND NOT t.tgisinternal
       AND (left(t.tgname, 6) = 'admin_' OR t.tgname = 'invitations_permission_sets')
     ORDER BY 1`
  );
  return rows.map(row => `${row.key} ${row.enabled}`);
}
/** 守着成员命令的触发器此刻的定义与它们调用的函数的定义摘要（按键排序），用来证明文件回滚之后两者都不变。 */
async function guardDefinitions(pool: pg.Pool) {
  return (await captureTeamGuardTriggers(pool)).map(row => `${row.key} ${row.definition} ${row.functionDigest}`);
}
/** 访客与登录账号对 `rx_team` 模式与它的表的访问（模式的 USAGE、成员表的 SELECT）。 */
async function teamSchemaAccess(pool: pg.Pool) {
  const { rows } = await pool.query(
    `SELECT has_schema_privilege('anon', 'rx_team', 'USAGE') AS anon_usage,
       has_schema_privilege('authenticated', 'rx_team', 'USAGE') AS authenticated_usage,
       has_table_privilege('authenticated', 'rx_team.members', 'SELECT') AS members_select`
  );
  return rows[0];
}

describe('团队 SQL 装到一半（ADMIN-US-290 技术笔记）', () => {
  let half: TestDatabase;
  /**
   * 已装好的库（起库时经安装清单装好）：要「已装好」起点的用例都用它，各自先核对起点、结束时仍是已装好，不依赖别的用例留下的状态，
   * 可以单独运行（`-t`）。
   */
  let installed: TestDatabase;
  beforeAll(async () => {
    [half, installed] = await Promise.all([
      startTestDatabase({ name: 'admin-install-team-half', install: false, poolSize: 2 }),
      startTestDatabase({ name: 'admin-install-team-installed', poolSize: 2 })
    ]);
  }, 180_000);
  afterAll(async () => {
    await Promise.all([half?.stop(), installed?.stop()]);
  });

  it('首次安装在团队 SQL 06 之后中断：起点是团队 SQL 没装齐（public 里团队的只读投影不算安装集之外的对象），只重跑产品迁移被拒；重走安装步骤接着装完，核对通过', async () => {
    const failAfter = teamScripts[5];
    const failed = await installOn(half.pool, { failAfter }).catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(InjectedInstallFailure);
    const { rows } = await half.pool.query(
      "SELECT to_regclass('public.rx_team_refs') IS NOT NULL AS refs, to_regclass('rx_team.pulls') IS NULL AS no_pulls, to_regnamespace('admin_private') IS NULL AS no_product"
    );
    expect(rows[0]).toEqual({ refs: true, no_pulls: true, no_product: true });
    // 团队 SQL 03、04 把六个成员与邀请命令开给登录账号；中断在产品迁移之前、Admin 的触发器还没建，但还没有团队（团队只由全部迁移
    // 之后的初始化建出），每个命令都要调用者是团队成员，没有能绕过 Admin 守卫的调用（ADMIN-US-290 阶段 M 的安装窗口）
    expect(await commandPrivileges(half.pool)).toEqual(commandsOpen);
    expect((await half.pool.query('SELECT count(*)::int AS n FROM rx_team.teams')).rows[0].n).toBe(0);
    const point = await detectStartPoint(half.pool);
    expect(point.kind).toBe('team-partial');
    expect(point.evidence).toContain(`team SQL 6/${teamScripts.length}`);
    expect(point.evidence).toContain(`missing team SQL: ${teamScripts[6]}`);
    await expect(rerunProductMigrationsOn(half.pool)).rejects.toBeInstanceOf(InstallRefused);
    const report = await installOn(half.pool);
    expect(report).toMatchObject({ mode: 'upgrade', team: teamScripts });
    expect((await detectStartPoint(half.pool)).kind).toBe('installed');
    expect(await verifyInstallSet(half.pool)).toEqual([]);
  }, 180_000);

  // ADMIN-US-290 阶段 M：团队 SQL 重跑不删 Admin 挂在平台表上的触发器、不改团队行上的成员规则，所以每个团队 SQL 文件提交的那一刻
  // 六个成员与邀请命令都开着而守卫都在，安装期间没有绕过 Admin 守卫的窗口
  it('已装好的库再走安装步骤、在每个团队 SQL 文件提交之后中断：六个平台成员与邀请命令只给登录账号，Admin 的触发器与成员规则都在，核对通过；装完之后同样', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    const owner = { id: randomUUID(), email: 'install-rules@example.test', verified: true };
    await registerUsers(installed, [owner]);
    await new CollaborationRepository(installed.pool).initialize({
      teamId: randomUUID(),
      appId: 'assets',
      name: 'rules',
      bootstrapKey: randomUUID(),
      admin: owner,
      schema: assetSchema
    });
    for (const failAfter of teamScripts) {
      const failed = await installOn(installed.pool, { failAfter }).catch((error: unknown) => error);
      expect(failed, failAfter).toBeInstanceOf(InjectedInstallFailure);
      expect(await commandPrivileges(installed.pool), failAfter).toEqual(commandsOpen);
      expect(await verifyInstallSet(installed.pool), failAfter).toEqual([]);
    }
    expect(await installOn(installed.pool)).toMatchObject({ mode: 'upgrade', team: teamScripts });
    expect(await commandPrivileges(installed.pool)).toEqual(commandsOpen);
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 300_000);

  it('阶段 M 之前装的库（admin_private.memberships 还是表、或还有 admin_private.invitations）：起点 pre-team-members，安装与只重跑产品迁移都在执行任何 SQL 之前拒绝、写明从空库重建，库里没有任何变化', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    const variants: [string, string, string][] = [
      [
        'ALTER VIEW admin_private.memberships RENAME TO memberships_view; CREATE TABLE admin_private.memberships (team_id text)',
        'DROP TABLE admin_private.memberships; ALTER VIEW admin_private.memberships_view RENAME TO memberships',
        'admin_private.memberships (table)'
      ],
      [
        'CREATE TABLE admin_private.invitations (team_id text)',
        'DROP TABLE admin_private.invitations',
        'admin_private.invitations'
      ]
    ];
    for (const [legacy, restore, evidence] of variants) {
      await installed.pool.query(legacy);
      try {
        const before = await fingerprint(installed.pool);
        const point = await detectStartPoint(installed.pool);
        expect(point.kind, evidence).toBe('pre-team-members');
        expect(point.evidence, evidence).toContain(`member tables from before ADMIN-US-290 phase M: ${evidence}`);
        const refused = await installOn(installed.pool).catch((error: unknown) => error);
        expect(refused, evidence).toBeInstanceOf(InstallRefused);
        expect((refused as Error).message, evidence).toContain('rebuild from an empty database (D-31, D-42 item 4)');
        await expect(rerunProductMigrationsOn(installed.pool)).rejects.toBeInstanceOf(InstallRefused);
        expect(await fingerprint(installed.pool), evidence).toEqual(before);
      } finally {
        await installed.pool.query(restore);
      }
    }
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 180_000);

  // ADMIN-US-290 阶段 M：客户端能执行的 rx_team_* 函数必须恰好是允许名单（clientTeamFunctions，带参数名的签名）。平台改了其中一个命令的
  // 参数名或类型、或加了一个客户端能调的新函数，新签名不在名单里：核对在这个文件自己的事务里报错、文件回滚，新函数不会以开着的状态提交
  // （失败关闭）。注入的失败排在 04 提交之后：不核对时安装就停在 04 刚提交的时候，新函数对登录账号开着
  it.each([
    [
      '改了 rx_team_leave 的参数名（p_team_id 改成 p_team）',
      renameLeaveParameter,
      'public.rx_team_leave(p_team text) (executable by authenticated instead of nobody)'
    ],
    [
      '加了一个授给登录账号的新函数 rx_team_extra()',
      addExtraFunction,
      'public.rx_team_extra(p_team_id text) (executable by authenticated instead of nobody)'
    ]
  ])(
    '团队 SQL %s：安装在 04 的事务里报错、指出函数与它实际和应有的执行者，04 回滚，客户端能执行的团队函数不变，核对通过',
    async (_case, change, reported) => {
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      const team = await changedTeamDirectory(membersScript, change);
      try {
        const failed = await installOn(installed.pool, { team, failAfter: membersScript }).catch(
          (error: unknown) => error
        );
        expect(failed).toBeInstanceOf(Error);
        expect(failed).not.toBeInstanceOf(InjectedInstallFailure);
        expect((failed as Error).message).toContain(reported);
        expect((failed as Error).message).toContain('clientTeamFunctions');
      } finally {
        await rm(team, { recursive: true, force: true });
      }
      expect(await leavePrivileges(installed.pool)).toEqual([
        { signature: 'rx_team_leave(p_team_id text)', anon: false, authenticated: true }
      ]);
      const { rows } = await installed.pool.query(
        "SELECT to_regprocedure('public.rx_team_extra(text)') IS NULL AS absent"
      );
      expect(rows[0].absent).toBe(true);
      expect(await commandPrivileges(installed.pool)).toEqual(commandsOpen);
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      expect(await verifyInstallSet(installed.pool)).toEqual([]);
    },
    180_000
  );

  // ADMIN-US-290 阶段 M 评审：团队 SQL 的事务里除了执行权的允许名单，另核对客户端碰不到 rx_team 模式与它的表，平台的邀请组合触发器
  // （04 建出之后）与 Admin 的五个触发器（产品迁移建出、重装时已经在）没有被删掉或停用。偏差都在那个文件自己的事务里报错、文件回滚
  it.each([
    [
      '04 把 rx_team 模式的 USAGE 授给登录账号',
      membersScript,
      'GRANT USAGE ON SCHEMA rx_team TO authenticated;',
      'authenticated has USAGE on schema rx_team'
    ],
    [
      '04 把平台成员表的 SELECT 授给登录账号',
      membersScript,
      'GRANT USAGE ON SCHEMA rx_team TO authenticated;\nGRANT SELECT ON rx_team.members TO authenticated;',
      'authenticated holds SELECT on rx_team.members'
    ],
    [
      '04 把平台成员表的一列授给访客',
      membersScript,
      'GRANT SELECT (email) ON rx_team.members TO anon;',
      'anon holds column privileges on rx_team.members'
    ],
    [
      '04 停用平台的邀请组合触发器',
      membersScript,
      'ALTER TABLE rx_team.invitations DISABLE TRIGGER invitations_permission_sets;',
      'rx_team.invitations.invitations_permission_sets (tgenabled D instead of O)'
    ],
    [
      '05 删掉平台的邀请组合触发器（04 已经建出）',
      'sql/05-realtime.sql',
      'DROP TRIGGER invitations_permission_sets ON rx_team.invitations;',
      'rx_team.invitations.invitations_permission_sets (missing)'
    ],
    [
      '03 删掉 Admin 的邀请事件触发器（重装时它已经在）',
      'sql/03-invitations.sql',
      'DROP TRIGGER IF EXISTS admin_invitations_events ON rx_team.invitations;',
      'rx_team.invitations.admin_invitations_events (missing)'
    ],
    [
      '04 让 Admin 的退出核对只在复制会话里触发',
      membersScript,
      'ALTER TABLE rx_team.members ENABLE REPLICA TRIGGER admin_members_leave_verified;',
      'rx_team.members.admin_members_leave_verified (tgenabled R instead of O)'
    ]
  ])(
    '团队 SQL %s：安装在那个文件的事务里报错并指出偏差，文件回滚；模式与表的访问、触发器都不变，核对通过',
    async (_case, script, text, reported) => {
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      const triggers = await guardTriggerStates(installed.pool);
      expect(triggers).toHaveLength(6);
      const access = await teamSchemaAccess(installed.pool);
      const team = await changedTeamDirectory(script, beforeNotify(text));
      try {
        const failed = await installOn(installed.pool, { team }).catch((error: unknown) => error);
        expect(failed).toBeInstanceOf(Error);
        expect((failed as Error).message).toContain(reported);
      } finally {
        await rm(team, { recursive: true, force: true });
      }
      expect(await guardTriggerStates(installed.pool)).toEqual(triggers);
      expect(await teamSchemaAccess(installed.pool)).toEqual(access);
      expect(access).toEqual({ anon_usage: false, authenticated_usage: false, members_select: false });
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      expect(await verifyInstallSet(installed.pool)).toEqual([]);
    },
    180_000
  );

  // ADMIN-US-290 阶段 M 复核：守着成员命令的触发器只核对在、函数名与 tgenabled 时，WHEN 条件、时机、事件与函数体都能悄悄改掉——Admin
  // 的「邀请只能授予五个角色预设」只由平台的 invitations_permission_sets 执行。安装在每个文件的事务里按安装基线（memberGuards）核对
  // 触发器的定义与它调用的函数的定义摘要：平台的从建出它的 04 起，之前就在、与基线一致的（重装时 Admin 的五个、03 之前已有的平台触发器）
  // 每个文件都要
  it.each([
    [
      '04 给平台的邀请组合触发器加上 WHEN (false)（时机、事件与函数都不变）',
      membersScript,
      'CREATE OR REPLACE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW WHEN (false) EXECUTE FUNCTION rx_team.invitation_permissions_allowed();',
      'rx_team.invitations.invitations_permission_sets (defined as CREATE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW WHEN (false) EXECUTE FUNCTION rx_team.invitation_permissions_allowed() instead of CREATE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION rx_team.invitation_permissions_allowed())'
    ],
    [
      '05 把平台的邀请组合函数换成直接放行',
      'sql/05-realtime.sql',
      "CREATE OR REPLACE FUNCTION rx_team.invitation_permissions_allowed() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN RETURN NEW; END $$;",
      'rx_team.invitations.invitations_permission_sets (function rx_team.invitation_permissions_allowed() has definition md5 '
    ],
    [
      '03 把平台的邀请组合触发器改成 AFTER（重装时它在 04 之前就在）',
      'sql/03-invitations.sql',
      'CREATE OR REPLACE TRIGGER invitations_permission_sets AFTER INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION rx_team.invitation_permissions_allowed();',
      'rx_team.invitations.invitations_permission_sets (defined as CREATE TRIGGER invitations_permission_sets AFTER INSERT OR UPDATE OF permissions ON rx_team.invitations'
    ],
    [
      '04 让 Admin 的退出核对也在 INSERT 时触发、WHEN 条件改成 false',
      membersScript,
      'CREATE OR REPLACE TRIGGER admin_members_leave_verified BEFORE INSERT OR UPDATE OF active ON rx_team.members FOR EACH ROW WHEN (false) EXECUTE FUNCTION admin_private.member_leave_verified();',
      'rx_team.members.admin_members_leave_verified (defined as CREATE TRIGGER admin_members_leave_verified BEFORE INSERT OR UPDATE OF active ON rx_team.members FOR EACH ROW WHEN (false)'
    ],
    [
      '03 把 Admin 的邀请去重函数换成直接放行',
      'sql/03-invitations.sql',
      "CREATE OR REPLACE FUNCTION admin_private.invitation_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NEW; END $$;",
      'rx_team.invitations.admin_invitations_order (function admin_private.invitation_order() has definition md5 '
    ]
  ])(
    '团队 SQL %s：安装在那个文件的事务里报错，指出触发器的定义或它调用的函数与安装基线不同，文件回滚；定义都不变，核对通过',
    async (_case, script, text, reported) => {
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      const definitions = await guardDefinitions(installed.pool);
      expect(definitions).toHaveLength(6);
      const team = await changedTeamDirectory(script, beforeNotify(text));
      try {
        const failed = await installOn(installed.pool, { team }).catch((error: unknown) => error);
        expect(failed).toBeInstanceOf(Error);
        expect((failed as Error).message).toContain(reported);
        expect((failed as Error).message).toContain('memberGuards');
      } finally {
        await rm(team, { recursive: true, force: true });
      }
      expect(await guardDefinitions(installed.pool)).toEqual(definitions);
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      expect(await verifyInstallSet(installed.pool)).toEqual([]);
    },
    180_000
  );

  it('库里的守卫触发器被加了 WHEN (false)、调用的函数被换成直接放行（不经安装步骤）：核对指出与安装基线哪里不同，成员命令开着时另报一条；重走安装步骤恢复，核对通过', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    const definitions = await guardDefinitions(installed.pool);
    await installed.pool.query(
      'CREATE OR REPLACE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW WHEN (false) EXECUTE FUNCTION rx_team.invitation_permissions_allowed()'
    );
    await installed.pool.query(
      "CREATE OR REPLACE FUNCTION admin_private.invitation_order() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$ BEGIN RETURN NEW; END $$"
    );
    const deviations = await verifyInstallSet(installed.pool);
    const platform =
      'platform team trigger rx_team.invitations.invitations_permission_sets is defined as CREATE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW WHEN (false) EXECUTE FUNCTION rx_team.invitation_permissions_allowed() instead of CREATE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION rx_team.invitation_permissions_allowed()';
    expect(deviations).toContain(platform);
    const admin = deviations.find(line =>
      line.startsWith(
        'Admin team trigger rx_team.invitations.admin_invitations_order calls admin_private.invitation_order(), whose definition differs from the install baseline (md5 '
      )
    );
    expect(admin).toBeDefined();
    const summary = deviations.find(line => line.startsWith('member commands open without Admin guards: '));
    expect(summary).toContain(platform);
    expect(summary).toContain(admin);
    // 平台的触发器由 04 先删再建、Admin 的函数由产品迁移重建：之前与基线不同的不算这一次的团队 SQL 干的，安装照常完成
    await installOn(installed.pool);
    expect(await guardDefinitions(installed.pool)).toEqual(definitions);
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 180_000);

  it('触发器函数一字没改，它们依靠的函数被换成关掉全部守卫的版本，平台的邀请预览被团队 SQL 03 换回没有准入的版本：核对都指出；重走安装步骤恢复', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    await installed.pool.query(
      "CREATE OR REPLACE FUNCTION admin_private.host_owned_team(p_team_id text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true'"
    );
    await installed.pool.query(await readFile(path.join(await teamSqlDirectory(), 'sql/03-invitations.sql'), 'utf8'));
    const deviations = await verifyInstallSet(installed.pool);
    const relied = deviations.find(line =>
      line.startsWith(
        'function admin_private.host_owned_team(text), which the member guards rely on, differs from the install baseline (md5 '
      )
    );
    expect(relied).toBeDefined();
    expect(deviations.find(line => line.startsWith('member commands open without Admin guards: '))).toContain(relied);
    expect(deviations).toContain(
      'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) is not the product migration version (platform SQL ran again without the product migrations?)'
    );
    await installOn(installed.pool);
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 180_000);

  // ADMIN-US-290 阶段 M 复核：团队 SQL 在 public 里建出或改动、客户端（Supabase 的默认权限下新对象访客与登录账号都能用）能执行或读写的
  // 对象，名字以 rx_team_ 开头的函数之外必须在允许名单（clientTeamPublicObjects）里、客户端的权限与名单一致；按这个文件事务开头的快照比，
  // 之前就在、没被这个文件改过的 Admin 对象不算
  it.each([
    [
      '04 在 public 里建一个读平台成员表的定义者函数',
      membersScript,
      "CREATE FUNCTION public.team_side_door() RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT m.email FROM rx_team.members m $$;",
      'public.team_side_door() (function created by this file, security definer, clients anon [EXECUTE], authenticated [EXECUTE], not in clientTeamPublicObjects)'
    ],
    [
      '06 在 public 里建一个读平台成员表的视图',
      'sql/06-commits.sql',
      'CREATE VIEW public.team_members_view AS SELECT m.team_id, m.user_id, m.email FROM rx_team.members m;',
      'public.team_members_view (view created by this file, clients anon [SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER], authenticated [SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER], not in clientTeamPublicObjects)'
    ],
    [
      '03 把 Admin 只给登录账号的一个函数另授给访客',
      'sql/03-invitations.sql',
      'GRANT EXECUTE ON FUNCTION public.admin_review_inbox(text, text) TO anon;',
      'public.admin_review_inbox(p_team_id text, p_app_id text) (function changed by this file, security definer, clients anon [EXECUTE], authenticated [EXECUTE], not in clientTeamPublicObjects)'
    ],
    [
      '06 把团队的只读投影另授给访客',
      'sql/06-commits.sql',
      'GRANT SELECT ON public.rx_team_refs TO anon;',
      'public.rx_team_refs (view changed by this file, clients anon [SELECT], authenticated [SELECT] instead of authenticated [SELECT])'
    ]
  ])(
    '团队 SQL %s：安装在那个文件的事务里报错并列出对象与客户端的权限，文件回滚；public 里没有多出对象、权限不变，核对通过',
    async (_case, script, text, reported) => {
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      const team = await changedTeamDirectory(script, beforeNotify(text));
      try {
        const failed = await installOn(installed.pool, { team }).catch((error: unknown) => error);
        expect(failed).toBeInstanceOf(Error);
        expect((failed as Error).message).toContain(reported);
      } finally {
        await rm(team, { recursive: true, force: true });
      }
      const { rows } = await installed.pool.query(
        "SELECT to_regprocedure('public.team_side_door()') IS NULL AND to_regclass('public.team_members_view') IS NULL AS absent"
      );
      expect(rows[0].absent).toBe(true);
      expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
      expect(await verifyInstallSet(installed.pool)).toEqual([]);
    },
    180_000
  );

  it('团队 SQL 在自己的事务里改了 search_path、在 public 里建了客户端碰不到的函数：安装照常完成（触发器的定义按会话默认的 search_path 比对）；多出来的函数与之前一样由安装集核对报出，删掉之后核对通过', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    const definitions = await guardDefinitions(installed.pool);
    const team = await changedTeamDirectory(
      membersScript,
      beforeNotify(
        `CREATE FUNCTION public.team_internal() RETURNS integer LANGUAGE sql AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION public.team_internal() FROM PUBLIC, anon, authenticated;
SET LOCAL search_path = rx_team, admin_private, public;`
      )
    );
    try {
      expect(await installOn(installed.pool, { team })).toMatchObject({ mode: 'upgrade', team: teamScripts });
      expect(await guardDefinitions(installed.pool)).toEqual(definitions);
      expect(await verifyInstallSet(installed.pool)).toEqual([`extra function team_internal() ${notInInstallSet}`]);
    } finally {
      await rm(team, { recursive: true, force: true });
      await installed.pool.query('DROP FUNCTION IF EXISTS public.team_internal()');
    }
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 180_000);

  it('库里 Admin 的触发器事先被删掉（不是团队 SQL 删的）：重装照常完成，产品迁移把它建回来，核对通过', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    await installed.pool.query('DROP TRIGGER admin_invitations_order ON rx_team.invitations');
    expect(await verifyInstallSet(installed.pool)).toContain(
      'missing Admin team trigger rx_team.invitations.admin_invitations_order'
    );
    await installOn(installed.pool);
    expect(await guardTriggerStates(installed.pool)).toHaveLength(6);
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 180_000);

  it('核对报出客户端对 rx_team 的访问与平台的邀请组合触发器停用，成员命令开着时另报「成员命令开着却没有 Admin 的守卫」并带上它们', async () => {
    expect((await detectStartPoint(installed.pool)).kind).toBe('installed');
    await installed.pool.query('GRANT USAGE ON SCHEMA rx_team TO authenticated');
    await installed.pool.query('ALTER TABLE rx_team.invitations DISABLE TRIGGER invitations_permission_sets');
    try {
      const deviations = await verifyInstallSet(installed.pool);
      expect(deviations).toContain('authenticated has USAGE on schema rx_team');
      expect(deviations).toContain(
        'platform team trigger rx_team.invitations.invitations_permission_sets is not enabled for ordinary sessions (tgenabled D instead of O)'
      );
      const summary = deviations.find(line => line.startsWith('member commands open without Admin guards: '));
      expect(summary).toContain('authenticated has USAGE on schema rx_team');
      expect(summary).toContain('rx_team.invitations.invitations_permission_sets');
    } finally {
      await installed.pool.query('REVOKE USAGE ON SCHEMA rx_team FROM authenticated');
      await installed.pool.query('ALTER TABLE rx_team.invitations ENABLE TRIGGER invitations_permission_sets');
    }
    expect(await verifyInstallSet(installed.pool)).toEqual([]);
  }, 180_000);
});
