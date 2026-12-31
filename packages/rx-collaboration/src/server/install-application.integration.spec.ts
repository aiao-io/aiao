import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../model.js';
import { applicationBaselineFile, applicationReadCheck, type ApplicationBaseline } from './application.js';
import { verifyInstallSet, type FunctionEntry } from './install-check.js';
import { digestOf, overridesOf } from './install-digest.testing.js';
import {
  generateApplicationBaseline,
  InjectedInstallFailure,
  InstallRefused,
  platformSqlDirectory
} from './install.js';
import { readMigrations } from './migrate.js';
import { callerFunctionsScript } from './platform-sql.js';
import {
  copySampleApplication,
  sampleApplication,
  sampleMigrations,
  sampleNote,
  sampleNotePush,
  sampleTable,
  type ApplicationCopy
} from './sample-application.testing.js';
import { asMember, rpcFailure } from './team-members.testing.js';
import {
  installOn,
  registerUsers,
  rerunProductMigrationsOn,
  startTestDatabase,
  type TestDatabase
} from './test-database.testing.js';

/**
 * US-344：独占一个库安装时带上应用自己的迁移与基线。全部对着示例应用（`tests/fixtures/sample-application`）跑。
 *
 * 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 运行时，把示例应用的基线重写成新生成的那一份；协作包自己的基线变了的，先跑
 * `install.integration.spec.ts` 重写那一份。
 */
let db: TestDatabase;
const copies: ApplicationCopy[] = [];
const copy = async () => {
  const application = await copySampleApplication();
  copies.push(application);
  return application;
};

const person = (name: string): Identity & { verified: boolean } => ({
  id: randomUUID(),
  email: `${name}@application.example.test`,
  verified: true
});
const [writer, stranger] = ['writer', 'stranger'].map(person);

/** 运行部署命令：环境里只有给出的变量。 */
function command(flag: string, url: string, environment: Record<string, string>) {
  const script = fileURLToPath(new URL('../../dist/server/bootstrap.js', import.meta.url));
  return promisify(execFile)(process.execPath, [script, flag], {
    env: { PATH: process.env['PATH'], ADMIN_OWNER_DATABASE_URL: url, ...environment }
  });
}
/** 命令失败时终端上的内容。 */
const failureOf = (run: Promise<unknown>) =>
  run.then(
    () => '',
    (error: Error & { stderr?: string }) => error.stderr ?? error.message
  );
const urlOf = ({ connection }: TestDatabase) =>
  `postgresql://postgres:${connection.password}@${connection.host}:${connection.port}/${connection.database}`;
const readBaseline = async (directory: string) =>
  JSON.parse(await readFile(applicationBaselineFile(directory), 'utf8')) as ApplicationBaseline;
const present = async (pool: pg.Pool, signature: string) =>
  (await pool.query<{ found: boolean }>('SELECT to_regprocedure($1) IS NOT NULL AS found', [signature])).rows[0].found;

beforeAll(async () => {
  db = await startTestDatabase({ name: 'application-install', install: false });
  await registerUsers(db, [writer, stranger]);
}, 180_000);
afterAll(async () => {
  await db?.stop();
  await Promise.all(copies.map(application => application.remove()));
});

describe('生成应用的基线', () => {
  let bare: TestDatabase;
  beforeAll(async () => {
    bare = await startTestDatabase({ name: 'application-baseline', install: false, poolSize: 2 });
  }, 180_000);
  afterAll(() => bare?.stop());

  it('命令在空库上装好协作包、执行应用的迁移，写出的就是登记的那一份；目录里原来可以没有基线。库不是空的时停下，不写文件', async () => {
    const { directory } = await copy();
    const file = applicationBaselineFile(directory);
    await rm(file);
    const environment = { ADMIN_INSTALL_APPLICATION: directory };
    await command('--application-baseline', urlOf(bare), environment);
    if (process.env['ADMIN_UPDATE_INSTALL_BASELINE']) await cp(file, applicationBaselineFile(sampleApplication));
    expect(await readBaseline(directory)).toEqual(await readBaseline(sampleApplication));

    await rm(file);
    expect(await failureOf(command('--application-baseline', urlOf(bare), environment))).toContain(
      'on an empty database'
    );
    await expect(readFile(file)).rejects.toThrow('ENOENT');
  }, 180_000);

  it('应用改写或删掉协作包的函数、视图：停下来逐个点名，在 admin_private 里、签名与执行权都没变的也一样', async () => {
    const { directory, write } = await copy();
    await write(
      'migrations/202701010003_rewrites.sql',
      `BEGIN;
CREATE OR REPLACE FUNCTION admin_private.can_read(wanted_team text, wanted_app text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT true OR admin_private.caller_verified()
$$;
CREATE OR REPLACE FUNCTION public.rx_caller_scopes(p_permission text)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['public'] $$;
ALTER VIEW public.admin_members RESET (security_barrier);
DROP FUNCTION admin_private.unguarded_projections();
${applicationReadCheck};
COMMIT;
`
    );
    const database = await startTestDatabase({ name: 'application-rewrites', install: false, poolSize: 2 });
    try {
      const client = await database.pool.connect();
      const refused = await generateApplicationBaseline(client, directory).catch((error: unknown) => error);
      client.release();
      expect((refused as Error).message).toContain(
        [
          'function admin_private.can_read(wanted_team text, wanted_app text)',
          'function admin_private.unguarded_projections()',
          'function public.rx_caller_scopes(p_permission text)',
          'view public.admin_members. '
        ].join('; ')
      );
    } finally {
      await database.stop();
    }
  }, 180_000);
});

describe('安装与核对（AC#1）', () => {
  it('空库：先装协作包，再按文件名执行应用的迁移；核对通过，命令行也一样', async () => {
    const lines: string[] = [];
    const report = await installOn(db.pool, { application: sampleApplication, log: line => lines.push(line) });
    expect(report.mode).toBe('first');
    expect(report.migrations).toEqual((await readMigrations()).map(migration => migration.name));
    expect(report.application).toEqual(sampleMigrations);
    const stages = ['platform SQL', 'team SQL', 'product migrations', 'application migrations'];
    const at = stages.map(stage => lines.findIndex(line => line.startsWith(stage)));
    expect(at.every(index => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(await verifyInstallSet(db.pool, { application: sampleApplication })).toEqual([]);
    const environment = { ADMIN_INSTALL_APPLICATION: sampleApplication };
    expect((await command('--verify-install', urlOf(db), environment)).stdout).toContain('Install set check passed');
  }, 180_000);

  it('应用的表接得上平台：登录账号经推送入口写进自己的分区，写别人的分区被拒；应用挂在主干记录上的触发器生效', async () => {
    const own = sampleNote('第一条', `user:${writer.id}`);
    const foreign = sampleNote('写到别人那里', `user:${stranger.id}`);
    const push = (note: typeof own) =>
      asMember<{ entity_results: { status: string }[] }>(
        db.pool,
        writer,
        'rx_mutations',
        sampleNotePush('phone', note)
      );
    expect((await push(own)).entity_results).toEqual([expect.objectContaining({ status: 'applied' })]);
    expect((await push(foreign)).entity_results).toEqual([expect.objectContaining({ status: 'rejected' })]);
    const { rows } = await db.pool.query(`SELECT id, title FROM public.${sampleTable}`);
    expect(rows).toEqual([{ id: own.id, title: own.title }]);
    const { rows: logged } = await db.pool.query('SELECT bucket FROM public.rx_change WHERE "entityId" = $1', [own.id]);
    expect(logged).toEqual([{ bucket: own.scope }]);

    const merged = db.pool.query(
      "INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields) VALUES ('t', 'a', 'n', 'SampleNote', '1', '{}')"
    );
    expect(await rpcFailure(merged)).toEqual({ code: '标题不能为空', sqlState: 'ZA001', detail: 'title-required' });
  });

  it('再装两遍、只重跑一遍迁移：结构与数据（含时间）都不变', async () => {
    const before = await digestOf(db.pool);
    for (let round = 0; round < 2; round++)
      expect(await installOn(db.pool, { application: sampleApplication })).toMatchObject({ mode: 'upgrade' });
    await rerunProductMigrationsOn(db.pool, undefined, sampleApplication);
    expect(await digestOf(db.pool)).toEqual(before);
    expect(await verifyInstallSet(db.pool, { application: sampleApplication })).toEqual([]);
  }, 180_000);
});

describe('平台升级时应用换掉的函数（AC#2）', () => {
  /** 示例应用只换了分区函数；这一份把变更历史的编辑判定也换掉，另授给一个角色，看得出执行权是谁的。 */
  let both: ApplicationCopy;
  let pair: TestDatabase;
  beforeAll(async () => {
    both = await copy();
    await both.write(
      'migrations/202701010003_sample_history.sql',
      `BEGIN;
CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_entity <> 'SampleNote' AND public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
$$;
GRANT EXECUTE ON FUNCTION public.rx_caller_can_edit(text, text, jsonb) TO service_role;
${applicationReadCheck};
COMMIT;
`
    );
    pair = await startTestDatabase({ name: 'application-overrides', install: false });
    const client = await pair.pool.connect();
    const baseline = await generateApplicationBaseline(client, both.directory);
    client.release();
    await both.write('install-baseline.json', JSON.stringify(baseline));
  }, 180_000);
  afterAll(() => pair?.stop());

  it('平台事务提交的那一刻，两个函数的定义与执行权就是应用的，授权函数是协作包的；整个升级里从没有出现过别的版本', async () => {
    const before = await overridesOf(pair.pool);
    expect(before.map(({ name }) => name)).toEqual(['rx_caller_buckets', 'rx_caller_can_edit', 'rx_caller_grants']);
    expect(before[1].acl).toContain('service_role');
    // 停在第一份团队 SQL 之后：平台事务已经提交，协作包与应用的迁移都还没有重跑
    await expect(
      installOn(pair.pool, { application: both.directory, failAfter: 'sql/01-teams.sql' })
    ).rejects.toBeInstanceOf(InjectedInstallFailure);
    expect(await overridesOf(pair.pool)).toEqual(before);

    const seen = new Set<string>();
    let upgrading = true;
    const watch = (async () => {
      while (upgrading) seen.add(JSON.stringify(await overridesOf(pair.pool)));
    })();
    try {
      await installOn(pair.pool, { application: both.directory });
    } finally {
      upgrading = false;
      await watch;
    }
    expect([...seen]).toEqual([JSON.stringify(before)]);
    expect(await verifyInstallSet(pair.pool, { application: both.directory })).toEqual([]);
  }, 180_000);

  it('应用没有换掉的那个用新版平台的默认，不把旧的默认带过去', async () => {
    const platform = await mkdtemp(path.join(tmpdir(), 'newer-platform-'));
    try {
      await cp(await platformSqlDirectory(), platform, { recursive: true });
      const file = path.join(platform, callerFunctionsScript);
      const marker = '-- 新版平台改过的默认';
      const body = await readFile(file, 'utf8');
      const call = 'SELECT public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)';
      expect(body).toContain(call);
      await writeFile(file, body.replace(call, `${call} ${marker}`));
      const before = await overridesOf(db.pool);
      await installOn(db.pool, { application: sampleApplication, platform });
      const after = await overridesOf(db.pool);
      expect(after[1].definition).toContain(marker);
      expect([after[0], after[2]]).toEqual([before[0], before[2]]);
      await installOn(db.pool, { application: sampleApplication });
      expect(await overridesOf(db.pool)).toEqual(before);
    } finally {
      await rm(platform, { recursive: true, force: true });
    }
  }, 180_000);
});

describe('不碰库就停下', () => {
  it('应用基线改写协作包的条目、带了角色或成员守卫（AC#3）：写明是哪一条，库里没有任何变化', async () => {
    const committed = await readBaseline(sampleApplication);
    const before = await digestOf(db.pool);
    const cases: [object, string][] = [
      [{ ...committed, relations: { ...committed.relations, admin_audit: {} } }, 'relations admin_audit'],
      [{ ...committed, roles: { admin_collaboration: {} } }, 'roles admin_collaboration'],
      [{ ...committed, memberGuards: { 'admin_private.role_of(text[])': {} } }, 'memberGuards admin_private.role_of']
    ];
    for (const [baseline, entry] of cases) {
      const { directory, write } = await copy();
      await write('install-baseline.json', JSON.stringify(baseline));
      await expect(installOn(db.pool, { application: directory })).rejects.toThrow(entry);
    }
    expect(await digestOf(db.pool)).toEqual(before);
  });

  it('装过应用的库不给应用目录（AC#4）：安装与只重跑迁移都拒绝，写明登记过的是哪个实体，库里没有任何变化；核对报出多出来的对象', async () => {
    const before = await digestOf(db.pool);
    for (const run of [() => installOn(db.pool), () => rerunProductMigrationsOn(db.pool)]) {
      const refused = await run().catch((error: unknown) => error);
      expect(refused).toBeInstanceOf(InstallRefused);
      expect((refused as InstallRefused).startPoint.kind).toBe('unknown-application');
      expect((refused as Error).message).toContain('public.SampleNote');
      expect((refused as Error).message).toContain('Give the application directory that declares them');
    }
    expect(await digestOf(db.pool)).toEqual(before);
    expect(await verifyInstallSet(db.pool)).toContain(
      `extra table or view ${sampleTable} (not in the install set: test fixtures, demo SQL or made by hand)`
    );
  });

  it('手工建的表登记过日志：停下来点名；不要它了，照报错里写的删表、再删掉它在那几张平台表里的行，之后照常装完、核对通过', async () => {
    await db.pool.query(`CREATE TABLE public.hand_made (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), note text);
      SELECT public.rx_enable_sync_for_table('hand_made', 'public', 'HandMade');
      INSERT INTO public.hand_made (note) VALUES ('临时记的')`);
    const refused = await installOn(db.pool, { application: sampleApplication }).catch((error: unknown) => error);
    expect((refused as InstallRefused).startPoint.evidence.at(-1)).toMatch(/: public\.HandMade$/);
    const [, tables = ''] = /drop them and delete their rows from (.+?) first/.exec((refused as Error).message) ?? [];
    await db.pool.query('DROP TABLE public.hand_made');
    for (const table of tables.split(/, | and /))
      await db.pool.query(`DELETE FROM ${table} WHERE namespace = 'public' AND entity = 'HandMade'`);
    expect((await installOn(db.pool, { application: sampleApplication })).mode).toBe('upgrade');
    expect(await verifyInstallSet(db.pool, { application: sampleApplication })).toEqual([]);
  }, 60_000);

  it('命令行：宿主模式给了应用目录（AC#5）、目录不在或写法不对，都在连接数据库之前报错', async () => {
    // 没有人在听的端口：连过去的话，报的是连不上
    const nowhere = 'postgresql://postgres@127.0.0.1:1/postgres';
    const { directory, write } = await copy();
    await write('migrations/202701010003_plain.sql', 'SELECT 1;');
    const cases: [Record<string, string>, string][] = [
      [{ ADMIN_INSTALL_MODE: 'host', ADMIN_INSTALL_APPLICATION: sampleApplication }, 'installed in standalone mode'],
      [{ ADMIN_INSTALL_APPLICATION: '/no/such/application' }, '/no/such/application'],
      [{ ADMIN_INSTALL_APPLICATION: directory }, '202701010003_plain.sql must be exactly one transaction']
    ];
    for (const [environment, expected] of cases)
      for (const flag of ['--install', '--verify-install']) {
        const output = await failureOf(command(flag, nowhere, environment));
        expect(output).toContain(expected);
        expect(output).not.toContain('ECONNREFUSED');
      }
    expect(await failureOf(command('--application-baseline', nowhere, {}))).toContain('ADMIN_INSTALL_APPLICATION');
  }, 60_000);
});

describe('读取权限的核对（AC#6）', () => {
  const signature = 'public.sample_readers(text)';
  /** 应用的一份迁移：读成员数据的函数，`condition` 是它的查询条件。 */
  const reader = (condition: string) => `BEGIN;
CREATE OR REPLACE FUNCTION public.sample_readers(p_team_id text)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*) FROM rx_team.members WHERE team_id = p_team_id AND ${condition}
$$;
REVOKE ALL ON FUNCTION public.sample_readers(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sample_readers(text) TO authenticated;
${applicationReadCheck};
COMMIT;
`;
  const file = 'migrations/202701010003_sample_readers.sql';

  it('应用里有一个读成员数据却不核对邮箱验证的函数：安装失败并点名，库里没有留下它；修好之后再装能通过', async () => {
    const { directory, write } = await copy();
    const committed = await readBaseline(sampleApplication);
    const entry: FunctionEntry = { executableBy: ['authenticated'], securityDefiner: true };
    await write(
      'install-baseline.json',
      JSON.stringify({
        ...committed,
        functions: { ...committed.functions, 'sample_readers(p_team_id text)': entry }
      })
    );
    await write(file, reader('active'));
    await expect(installOn(db.pool, { application: directory })).rejects.toThrow(
      'read checks without email verification: function public.sample_readers'
    );
    expect(await present(db.pool, signature)).toBe(false);
    await write(file, reader('active AND admin_private.caller_verified()'));
    await installOn(db.pool, { application: directory });
    expect(await present(db.pool, signature)).toBe(true);
    expect(await verifyInstallSet(db.pool, { application: directory })).toEqual([]);
    await db.pool.query(`DROP FUNCTION ${signature}`);
  }, 180_000);

  it('安装之后手工加进去的同样由核对报出', async () => {
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        reader('active').replace('BEGIN;', '').replace(applicationReadCheck, 'SELECT 1').replace('COMMIT;', '')
      );
      expect(await verifyInstallSet(client, { application: sampleApplication })).toContain(
        'function public.sample_readers reads member data without checking email verification'
      );
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});
