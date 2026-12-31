import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity } from '../model.js';
import { roleIds, rolePresets } from '../roles.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { entryCommands } from './entry-commands.testing.js';
import {
  captureInstallSet,
  installBaselineFile,
  readInstallBaseline,
  snapshotDelta,
  verifyInstallSet,
  type InstallBaseline
} from './install-check.js';
import {
  InstallRefused,
  detectStartPoint,
  installAdmin,
  platformScripts,
  platformSqlDirectory,
  platformTables,
  teamScripts,
  type InstallOptions
} from './install.js';
import { exampleMigrations, readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
import { sampleApplication } from './sample-application.testing.js';
import { platformPreviewSql } from './sql-templates.js';
import { asMember } from './team-members.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 宿主模式：装进已有业务的 Supabase 库（`installAdmin({ mode: 'host' })`）。库里先由「宿主」装好平台的日志同步 SQL、自己的表与同步登记，并
 * 改过平台的分区函数；全部以 `supabase_admin` 执行，与自托管的 Supabase 上宿主拥有自己对象的情形相同。
 *
 * 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 运行时，首次安装之后把协作包自己的对象写成新的基线（`supabase/install-baseline-host.json`）。
 */
let db: TestDatabase;
/** 宿主的连接池：对象的所有者。 */
let host: pg.Pool;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@host.example.test`, verified: true });
const admin = person('admin');
const editor = person('editor');
const blocked = person('blocked');
const outsider = person('outsider');
const lapsed = person('lapsed');
const founder = person('founder');
const space = { teamId: randomUUID(), appId: 'assets' };

/** 在借出的单个连接上安装。 */
async function install(options: InstallOptions = {}) {
  const client = await host.connect();
  let failed = true;
  try {
    const report = await installAdmin(client, { mode: 'host', ...options });
    failed = false;
    return report;
  } finally {
    client.release(failed);
  }
}
/** 以 PostgREST 的方式在回滚的事务里扮演登录用户；`null` 是没有登录的访客。 */
async function as<T>(who: Identity | null, sql: string, values: unknown[] = []): Promise<T[]> {
  const client = await host.connect();
  const role = who ? 'authenticated' : 'anon';
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${role}`);
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify(who ? { sub: who.id, role, aud: role } : { role }), who?.id ?? '']
    );
    return (await client.query(sql, values)).rows as T[];
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
const scopesOf = async (who: Identity | null) =>
  (await as<{ scope: string }>(who, 'SELECT scope FROM public.rx_caller_grants()')).map(row => row.scope);
const definitionOf = async (signature: string) =>
  (await host.query<{ body: string }>('SELECT pg_get_functiondef($1::regprocedure) AS body', [signature])).rows[0].body;
/** 宿主自己的东西：三张表的内容与权限、同步登记、日志，以及改过的平台函数。 */
async function hostState() {
  const { rows } = await host.query(`
    SELECT (SELECT json_agg(w ORDER BY w.id) FROM public.works w) AS works,
      (SELECT json_agg(p) FROM public.admin_presence p) AS presence,
      (SELECT json_agg(e ORDER BY e.entity) FROM public.rx_sync_entity e) AS registrations,
      (SELECT json_agg(c ORDER BY c.id) FROM public.rx_change c) AS log,
      (SELECT array_agg(r || ':' || p ORDER BY r, p) FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r,
        unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) p WHERE has_table_privilege(r, 'public.works', p)) AS privileges`);
  return {
    ...rows[0],
    buckets: await definitionOf('public.rx_caller_buckets()'),
    canEdit: await definitionOf('public.rx_caller_can_edit(text, text, jsonb)')
  };
}
/**
 * 装之前的快照。安装会建两个角色，授给 PUBLIC 的权限它们都有：先在一个回滚的事务里建出同名角色再读，宿主与平台原有的对象才不会因为多了
 * 两个角色就算成改过；角色本身仍算安装新建的。
 */
async function snapshotBefore() {
  const client = await host.connect();
  try {
    await client.query('BEGIN; CREATE ROLE admin_collaboration NOINHERIT; CREATE ROLE rx_team_commands;');
    return { ...(await captureInstallSet(client)), roles: {} };
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
/** 协作包与宿主的全部函数、触发器与策略的定义：证明重装没有变化。 */
async function structure() {
  const { rows } = await host.query<{ item: string }>(`
    SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(array_to_string(p.proacl, ','), '') AS item
      FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'admin_private'::regnamespace, 'rx_team'::regnamespace)
        AND p.prokind = 'f' AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
    UNION ALL
    SELECT pg_get_triggerdef(t.oid) || t.tgenabled::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
      WHERE NOT t.tgisinternal AND c.relnamespace IN ('public'::regnamespace, 'admin_private'::regnamespace, 'rx_team'::regnamespace)
    ORDER BY 1`);
  return rows.map(row => row.item);
}
/** 命令：以宿主的连接池执行，翻译之前的读取同样切到登录角色。 */
const run = (who: Identity, data: Record<string, unknown>) =>
  entryCommands(host).operation(who, space.teamId, space.appId, { operationId: randomUUID(), ...data } as Command);
/** 推送一条新分支并直接合并到主干（主干保护是无需审核）。 */
async function mergeCategory(who: Identity, name: string) {
  const { rows } = await host.query<{ head: string }>(
    "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    [space.teamId, space.appId]
  );
  const base = rows[0].head;
  const taskId = randomUUID();
  const commit = taskCommit({
    id: randomUUID(),
    parent: base,
    authorId: who.id,
    message: name,
    changes: diffAssets({}, { [randomUUID()]: { entity: 'AssetCategory', fields: { name } } })
  });
  await run(who, { type: 'upload', register: { name, base }, taskId, expectedHead: base, commits: [commit] });
  await run(who, { type: 'merge_branch', taskId, title: name, description: '', expectedSource: commit.commitId });
}
/** 以平台的命令邀请一个人，邀请的标识就用他的邮箱；默认给只读。 */
const inviteTo = (teamId: string, inviter: Identity, email: string, permissions: string[] = [...rolePresets.viewer]) =>
  asMember<{ token: string }>(host, inviter, 'rx_team_invite', {
    p_team_id: teamId,
    p_invitation_id: email,
    p_email: email,
    p_permissions: permissions,
    p_expires_at: Date.now() + 3_600_000,
    p_expected_version: 0
  });
/** 受邀人看到的两个预览：协作包的（收令牌的摘要）与平台的（收令牌）。 */
async function previewsOf(who: Identity, teamId: string, token: string): Promise<unknown[]> {
  const digest = createHash('sha256').update(token).digest('hex');
  const [row] = await as<{ own: unknown; platform: unknown }>(
    who,
    `SELECT public.admin_invitation_preview($1, $2, $3) AS own, public.rx_team_invitation_preview($1, $2, $4) AS platform`,
    [teamId, who.email, digest, token]
  );
  return [row.own, row.platform];
}
/** 换上宿主的准入函数：这几个账号不放行。 */
const refuse = (...people: readonly Identity[]) =>
  host.query(`
    CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS
      $$ SELECT auth.uid() <> ALL (ARRAY[${people.map(({ id }) => `'${id}'`).join(', ')}]::uuid[]) $$`);
const mergedNames = async () =>
  (
    await host.query<{ name: string }>(
      "SELECT fields ->> 'name' AS name FROM rx_team.records WHERE team_id = $1 ORDER BY 1",
      [space.teamId]
    )
  ).rows.map(row => row.name);
const addMember = (who: Identity, role: 'admin' | 'editor' | 'viewer', runId = 'release-1') =>
  new CollaborationRepository(host).addMember({ teamId: space.teamId, userId: who.id, role, runId });

/** 不带参数运行部署命令（初始化）。环境里只有给出的变量：没有认证服务的地址与密钥。 */
function initialise(userId: string, teamId: string) {
  const { host: address, port, password, database } = db.connection;
  const file = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
  return promisify(execFile)(process.execPath, [file('../../dist/server/bootstrap.js')], {
    env: {
      PATH: process.env['PATH'],
      ADMIN_OWNER_DATABASE_URL: `postgresql://supabase_admin:${password}@${address}:${port}/${database}`,
      ADMIN_INSTALL_MODE: 'host',
      ADMIN_INITIAL_USER_ID: userId,
      ADMIN_TEAM_ID: teamId,
      ADMIN_APP_ID: space.appId,
      ADMIN_TEAM_NAME: '命令建的工作台',
      ADMIN_BOOTSTRAP_KEY: 'first-install',
      ADMIN_SCHEMA_FILE: file('../../tests/fixtures/collaboration-schema.json')
    }
  });
}

/** README 里的一节，按标题找。 */
async function readmeSection(title: string): Promise<string> {
  const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
  const section = readme.split(/^#+ /m).find(part => part.startsWith(`${title}\n`));
  if (section === undefined) throw new Error(`README has no section ${title}`);
  return section;
}
/** README 里「先记下自己的授权」一节的 SQL 代码块，按出现的顺序：用例执行的就是写给宿主开发者看的那几段。 */
async function readmeGrantSql(): Promise<string[]> {
  const section = await readmeSection('先记下自己的授权');
  return [...section.matchAll(/^ *```sql\n([\s\S]*?)^ *```$/gm)].map(([, sql]) => sql);
}
/**
 * 访客与登录账号在宿主那几张表、视图与序列上实际有的权限（不借用 README 的查询）；列只列出表级权限之外单独授的。宿主自己的表也可能以 `rx_`
 * 开头。
 */
async function hostGrants(): Promise<string[]> {
  const { rows } = await host.query<{ item: string }>(`
    WITH named AS (
      SELECT c.oid, c.relname, c.relkind FROM pg_class c
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'S') AND (c.relname ILIKE 'host%' OR c.relname = 'rx_prescriptions'))
    SELECT concat_ws(' ', r, p, n.relname) AS item FROM named n, unnest(ARRAY['anon', 'authenticated']) r,
        unnest(ARRAY['SELECT', 'SELECT WITH GRANT OPTION', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
      WHERE n.relkind <> 'S' AND has_table_privilege(r, n.oid, p)
    UNION ALL
    SELECT concat_ws(' ', r, p, n.relname) FROM named n, unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) p
      WHERE n.relkind = 'S' AND has_sequence_privilege(r, n.oid, p)
    UNION ALL
    SELECT concat_ws(' ', r, p, n.relname || '.' || a.attname) FROM named n JOIN pg_attribute a ON a.attrelid = n.oid AND a.attnum > 0,
        unnest(ARRAY['anon', 'authenticated']) r, unnest(ARRAY['SELECT', 'UPDATE', 'UPDATE WITH GRANT OPTION']) p
      WHERE n.relkind <> 'S' AND has_column_privilege(r, n.oid, a.attnum, p) AND NOT has_table_privilege(r, n.oid, p)
    ORDER BY 1`);
  return rows.map(row => row.item);
}
/** 访客与登录账号在平台的系统表上有的权限。 */
const platformGrants = async (client: pg.PoolClient): Promise<string[]> =>
  (
    await client.query<{ item: string }>(
      `SELECT concat_ws(' ', r, p, t) AS item FROM unnest($1::text[]) t, unnest(ARRAY['anon', 'authenticated']) r,
         unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
       WHERE has_table_privilege(r, format('public.%I', t), p) ORDER BY 1`,
      [platformTables]
    )
  ).rows.map(row => row.item);
/** 宿主在装平台 SQL 之前就收紧过的授权。 */
const hardened = [
  'anon SELECT host_names',
  'anon SELECT host_profiles.name',
  'authenticated SELECT WITH GRANT OPTION host_profiles',
  'authenticated SELECT host_profiles',
  'authenticated UPDATE HostNotes.Body',
  'authenticated UPDATE WITH GRANT OPTION HostNotes.Body',
  'authenticated UPDATE host_profiles.name',
  'authenticated USAGE host_numbers'
];

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-install-host', install: false });
  host = new pg.Pool({ ...db.connection, user: 'supabase_admin', max: 6 });
  host.on('error', () => undefined);
  await registerUsers(db, [admin, editor, blocked, outsider, lapsed, founder]);
}, 180_000);

afterAll(async () => {
  await host?.end();
  await db?.stop();
});

describe('起点：平台的日志同步 SQL 由宿主先装', () => {
  it('跑平台的 01 之前：照 README 记下宿主自己的授权', async () => {
    await host.query(`
      CREATE TABLE public.host_secrets (id serial PRIMARY KEY, body text);
      CREATE TABLE public.host_profiles (id int, name text, note text);
      CREATE TABLE public."HostNotes" ("Body" text);
      CREATE VIEW public.host_names AS SELECT name FROM public.host_profiles;
      CREATE SEQUENCE public.host_numbers;
      CREATE TABLE public.rx_prescriptions (patient text);
      CREATE TABLE public.host_orders (id int, updated_at timestamptz);
      CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN NEW.updated_at := now(); RETURN NEW; END';
      CREATE TRIGGER touch BEFORE UPDATE ON public.host_orders FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
      INSERT INTO public.host_orders (id) VALUES (1);
      REVOKE ALL ON public.host_secrets, public.host_profiles, public."HostNotes", public.host_names, public.rx_prescriptions,
        public.host_orders FROM anon, authenticated;
      REVOKE ALL ON SEQUENCE public.host_secrets_id_seq, public.host_numbers FROM anon, authenticated;
      GRANT SELECT ON public.host_profiles TO authenticated;
      GRANT SELECT (name) ON public.host_profiles TO anon;
      GRANT UPDATE (name) ON public.host_profiles TO authenticated;
      GRANT UPDATE ("Body") ON public."HostNotes" TO authenticated WITH GRANT OPTION;
      GRANT SELECT ON public.host_names TO anon;
      GRANT USAGE ON SEQUENCE public.host_numbers TO authenticated;
      -- 登录账号能把自己的权限转授出去，并且转授过
      CREATE ROLE host_reader;
      GRANT SELECT ON public.host_profiles TO authenticated WITH GRANT OPTION;
      SET ROLE authenticated; GRANT SELECT ON public.host_profiles TO host_reader; RESET ROLE;
      -- 访客连 public 模式都进不去；PUBLIC 有的访客也有，两个都要收
      REVOKE USAGE ON SCHEMA public FROM PUBLIC, anon;
      -- README：以后新建的表与序列不直接授给这两个角色。协作包自己的对象不能靠这份默认权限，核对照样一处偏差都没有
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;`);
    expect(await hostGrants()).toEqual(hardened);
    const blocks = await readmeGrantSql();
    expect(blocks).toHaveLength(4);
    await host.query(blocks[0]);
    // README：自己有同名的 update_updated_at_column() 时，跑 01 之前改名，挂着它的触发器照旧
    expect(await readmeSection('先记下自己的授权')).toContain('update_updated_at_column()');
    await host.query('ALTER FUNCTION public.update_updated_at_column() RENAME TO host_touch_updated_at');
  });

  it('还没有平台 SQL、只装了一半时都停止，不建任何东西', async () => {
    expect((await detectStartPoint(host, 'host')).kind).toBe('host-no-platform');
    const refused = await install().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain(
      'the host application installs and upgrades the platform log sync SQL'
    );
    const platform = await platformSqlDirectory();
    for (const script of platformScripts.first.slice(0, 3))
      await host.query(await readFile(path.join(platform, script), 'utf8'));
    const half = await detectStartPoint(host, 'host');
    expect(half.kind).toBe('host-no-platform');
    expect(half.evidence.join('; ')).toContain('row level security disabled');
    await expect(install()).rejects.toBeInstanceOf(InstallRefused);
    const { rows } = await host.query("SELECT to_regnamespace('admin_private') IS NULL AS clean");
    expect(rows[0].clean).toBe(true);
  });

  it('01 跑过、收权脚本还没跑的库照 README 从头做：平台自己的表不记，恢复之后日志仍是收紧的，访客一样都写不了', async () => {
    const [record, restore, compare] = await readmeGrantSql();
    const client = await host.connect();
    try {
      await client.query('BEGIN; DROP SCHEMA host_grants CASCADE;');
      expect(await platformGrants(client)).toContain('anon INSERT rx_change');
      await client.query(record);
      // 宿主自己的表也可能以 rx_ 开头：只按名字排除平台的表与序列，别的照记
      const { rows: recorded } = await client.query(
        "SELECT target FROM host_grants.relations WHERE target LIKE '%rx%'"
      );
      expect(recorded).toEqual([{ target: 'TABLE public.rx_prescriptions' }]);
      await client.query(await readFile(path.join(await platformSqlDirectory(), platformScripts.first[3]), 'utf8'));
      const tightened = await platformGrants(client);
      expect(tightened.filter(item => /^anon (?!SELECT)/.test(item))).toEqual([]);
      await client.query(restore);
      expect((await client.query(compare)).rows).toEqual([]);
      expect(await platformGrants(client)).toEqual(tightened);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('装齐、照 README 恢复授权之后可以装，public 里宿主自己的表与函数不挡安装；不带宿主模式时照旧拒绝', async () => {
    await host.query(await readFile(path.join(await platformSqlDirectory(), platformScripts.first[3]), 'utf8'));
    // 01 把当时 public 里的每张表都放开了，收权脚本只管平台自己的对象；照 README 恢复之后与之前逐项相同，连列上的授权也在
    expect(await hostGrants()).toEqual(
      expect.arrayContaining(['anon DELETE host_secrets', 'anon SELECT rx_prescriptions', 'anon UPDATE host_orders'])
    );
    const [, restore, compare, drop] = await readmeGrantSql();
    expect((await host.query(compare)).rows).not.toEqual([]);
    await host.query(restore);
    expect((await host.query(compare)).rows).toEqual([]);
    expect(await hostGrants()).toEqual(hardened);
    // 登录账号转授出去的还在
    const { rows: others } = await host.query(`
      SELECT has_table_privilege('host_reader', 'public.host_profiles', 'SELECT') AS passed_on,
        has_schema_privilege('anon', 'public', 'USAGE') AS schema_open`);
    expect(others).toEqual([{ passed_on: true, schema_open: true }]);
    // README 写明 01 把模式的 USAGE 授回来了，平台要用它
    expect(await readmeSection('先记下自己的授权')).toContain('`public` 模式的 `USAGE`');
    await host.query('GRANT USAGE ON SCHEMA public TO PUBLIC');
    // 平台建的是它自己的同名函数，宿主改了名的那一个照旧
    expect(await definitionOf('public.update_updated_at_column()')).toContain('"updatedAt"');
    const touched = await host.query(
      'UPDATE public.host_orders SET id = 2 RETURNING updated_at IS NOT NULL AS touched'
    );
    expect(touched.rows).toEqual([{ touched: true }]);
    await host.query(drop);
    await host.query(`
      CREATE TABLE public.works (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text NOT NULL, "updatedAt" timestamptz(3) DEFAULT now());
      ALTER TABLE public.works ENABLE ROW LEVEL SECURITY;
      REVOKE ALL ON public.works FROM anon, authenticated;
      GRANT SELECT ON public.works TO authenticated;
      CREATE POLICY works_read ON public.works FOR SELECT TO authenticated USING (true);
      CREATE FUNCTION public.publish_work() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      SELECT public.rx_enable_sync_for_table('works', 'public', 'Work');
      INSERT INTO public.works (title) VALUES ('海报');
      CREATE TABLE public.admin_presence (note text);
      INSERT INTO public.admin_presence VALUES ('宿主自己的同名表：协作包早先用过这个名字，现在不用了');
      -- 宿主自己的管理视图：名字也以 admin_ 开头，可以直接更新
      CREATE VIEW public.admin_works AS SELECT id, title FROM public.works;
      CREATE OR REPLACE FUNCTION public.rx_caller_buckets() RETURNS text[] LANGUAGE sql STABLE
        SET search_path = pg_catalog, pg_temp AS $$ SELECT ARRAY['public', 'works']::text[] $$;`);
    expect((await detectStartPoint(host, 'host')).kind).toBe('host-ready');
    expect((await detectStartPoint(host)).kind).toBe('occupied');
    await expect(install({ mode: 'standalone' })).rejects.toBeInstanceOf(InstallRefused);
  });
});

describe('宿主已有同名的对象', () => {
  it('协作包要用的名字被宿主占着：安装在动库之前停止并写明是哪几个，宿主那张表的内容与权限不变；让开之后可以装', async () => {
    await host.query(`
      CREATE TABLE public.admin_notifications (id int, body text);
      REVOKE ALL ON public.admin_notifications FROM anon, authenticated, service_role;
      INSERT INTO public.admin_notifications VALUES (1, '宿主的通知');`);
    const refused = await install().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain('names this package creates: admin_notifications');
    const { rows } = await host.query(`
      SELECT to_regnamespace('admin_private') IS NULL AND to_regnamespace('rx_team') IS NULL AS clean,
        has_table_privilege('authenticated', 'public.admin_notifications', 'SELECT') AS readable,
        (SELECT body FROM public.admin_notifications) AS body`);
    expect(rows[0]).toEqual({ clean: true, readable: false, body: '宿主的通知' });
    await host.query('ALTER TABLE public.admin_notifications RENAME TO host_notifications');
    expect((await detectStartPoint(host, 'host')).kind).toBe('host-ready');
  });
});

describe('安装、核对与重装', () => {
  it('装上团队 SQL 与通用迁移：不执行平台脚本、不装示例业务，宿主的数据、权限、登记、日志与改过的函数都不变，核对通过', async () => {
    const updating = !!process.env['ADMIN_UPDATE_INSTALL_BASELINE'];
    const [before, state] = [await snapshotBefore(), await hostState()];
    const report = await install(updating ? { baseline: await readInstallBaseline() } : {});
    expect(report).toMatchObject({ mode: 'host', platform: [], team: teamScripts });
    expect(report.migrations).toEqual(
      (await readMigrations()).map(migration => migration.name).filter(name => !exampleMigrations.includes(name))
    );
    if (updating) {
      const baseline: InstallBaseline = {
        $comment:
          '宿主模式（装进已有业务的库）安装集核对的基线：协作包装上之后，public 与 rx_team 里多出来或改掉的函数、表与视图、触发器、策略与角色，以及守着成员命令的触发器的定义、它们调用的函数与再依靠的函数的定义摘要（memberGuards）。由 install-host.integration.spec.ts 带 ADMIN_UPDATE_INSTALL_BASELINE=1 生成，评审时逐行看差异',
        ...snapshotDelta(before, await captureInstallSet(host))
      };
      await writeFile(await installBaselineFile(undefined, 'host'), `${JSON.stringify(baseline, null, 2)}\n`);
    }
    expect(await hostState()).toEqual(state);
    expect((await detectStartPoint(host, 'host')).kind).toBe('installed');
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });

  it('基线里换掉的平台函数只有授权函数与邀请预览，另记两道准入；示例业务的对象一个都没有', async () => {
    const [own, full] = [await readInstallBaseline(undefined, 'host'), await readInstallBaseline()];
    expect(Object.keys(own.overrides).sort()).toEqual([
      'admin_private.caller_verified()',
      'admin_private.invitation_preview_admitted(p_team_id text)',
      'rx_caller_grants()',
      'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text)'
    ]);
    expect(own.registrations).toEqual({});
    expect(Object.keys(own.relations).filter(name => /order|catalog|storefront|cart/.test(name))).toEqual([]);
    expect(Object.keys(own.functions).filter(name => /order|catalog|storefront|cart/.test(name))).toEqual([]);
    // 访客也能执行授权函数（照平台默认，读到空）；其余每一项都与独占一个库时的基线相同
    const grants = own.functions['rx_caller_grants()'];
    expect(grants).toEqual({ ...full.functions['rx_caller_grants()'], executableBy: ['anon', 'authenticated'] });
    expect(own.memberGuards).toEqual(full.memberGuards);
    for (const section of ['functions', 'relations', 'triggers', 'policies', 'overrides', 'roles'] as const)
      for (const [key, entry] of Object.entries(own[section]))
        if (entry !== grants) expect(full[section][key], `${section} ${key}`).toEqual(entry);
  });

  it('再装一次没有任何变化；换成独占模式安装或核对会被拒绝，宿主改过的函数不会被换掉', async () => {
    const [items, state] = [await structure(), await hostState()];
    await install();
    expect(await structure()).toEqual(items);
    expect(await hostState()).toEqual(state);
    expect((await detectStartPoint(host)).kind).toBe('other-mode');
    const refused = await install({ mode: 'standalone' }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(InstallRefused);
    expect((refused as Error).message).toContain('installed in host mode, not standalone');
    expect(await hostState()).toEqual(state);
  });

  it('宿主自己登记过实体的库（US-344）：给了应用目录就拒绝安装与核对，库里没有变化；不给时照常装上、核对通过，不管那几个登记', async () => {
    const [items, state] = [await structure(), await hostState()];
    expect(state.registrations).toEqual([expect.objectContaining({ entity: 'Work' })]);
    const refusal = 'only works for a database installed in standalone mode';
    await expect(install({ application: sampleApplication })).rejects.toThrow(refusal);
    await expect(verifyInstallSet(host, { mode: 'host', application: sampleApplication })).rejects.toThrow(refusal);
    expect(await structure()).toEqual(items);
    expect(await hostState()).toEqual(state);
    expect(await install()).toMatchObject({ startPoint: { kind: 'installed' }, mode: 'host', application: [] });
    expect(await hostState()).toEqual(state);
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });

  it('在团队 SQL 中途中断之后再装就接着装完', async () => {
    await expect(install({ failAfter: 'sql/04-members.sql' })).rejects.toThrow('Injected failure');
    await install();
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });

  it('核对只看协作包自己的对象：宿主新加的表、函数与挂在 rx_team 上的触发器不算，协作包的对象被动过照样逐条报出', async () => {
    const client = await host.connect();
    try {
      await client.query('BEGIN');
      await client.query(`
        CREATE TABLE public.more_works (id int);
        CREATE FUNCTION public.host_hook() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
        CREATE TRIGGER host_publish AFTER INSERT ON rx_team.records FOR EACH ROW EXECUTE FUNCTION public.host_hook();`);
      expect(await verifyInstallSet(client, { mode: 'host' })).toEqual([]);
      await client.query(`
        GRANT INSERT ON public.admin_audit TO authenticated;
        CREATE TABLE rx_team.stray (id int);
        DROP TRIGGER admin_members_events ON rx_team.members;
        CREATE OR REPLACE FUNCTION public.rx_caller_grants() RETURNS TABLE (scope text, permissions text[]) LANGUAGE sql STABLE
          SECURITY DEFINER AS $$ SELECT 'public'::text, ARRAY['read']::text[] $$;
        CREATE OR REPLACE FUNCTION admin_private.host_owned_team(p_team_id text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true';
        CREATE OR REPLACE FUNCTION admin_private.invitation_preview_admitted(p_team_id text) RETURNS boolean LANGUAGE sql STABLE AS 'SELECT true';`);
      await client.query(platformPreviewSql());
      const deviations = await verifyInstallSet(client, { mode: 'host' });
      for (const expected of [
        'authenticated gained INSERT on admin_audit',
        'extra table or view rx_team.stray',
        'missing trigger rx_team.members.admin_members_events',
        'rx_caller_grants() is not the product migration version',
        // 宿主自己重放了团队 SQL 03 而没有再装一次：平台的预览又没有准入了
        'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) is not the product migration version',
        // 预览一字没改，它问的准入换成恒真就谁都放行
        'admin_private.invitation_preview_admitted(p_team_id text) is missing or not the product migration version',
        // 五个守卫一字没改，它们依靠的函数换成恒真就全部关掉
        'function admin_private.host_owned_team(text), which the member guards rely on, differs from the install baseline'
      ])
        expect(deviations.join('\n')).toContain(expected);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });
});

describe('装回上一版', () => {
  it('照 supabase/migrations.json 的回滚说明先授回审计表序列的权限：上一版的安装集核对不再报它；再升回来时重新收回', async () => {
    const file = new URL('../../supabase/migrations.json', import.meta.url);
    const { migrations } = JSON.parse(await readFile(file, 'utf8')) as {
      migrations: { name: string; rollback: string }[];
    };
    const note = migrations.find(({ name }) => name === '202611170002_workspace_tables.sql')?.rollback ?? '';
    const [grant = ''] = note.match(/GRANT [^`]+(?=`)/) ?? [];
    expect(grant).toContain('ON SEQUENCE public.admin_audit_seq_seq');
    // 上一版的基线在这个序列上记着 Supabase 默认给两个角色的权限
    const current = await readInstallBaseline(undefined, 'host');
    const key = 'admin_audit_seq_seq';
    const privileges = { anon: ['USAGE', 'SELECT', 'UPDATE'], authenticated: ['USAGE', 'SELECT', 'UPDATE'] };
    const previous: InstallBaseline = {
      ...current,
      relations: { ...current.relations, [key]: { ...current.relations[key], privileges } }
    };
    const client = await host.connect();
    try {
      await client.query('BEGIN');
      expect((await verifyInstallSet(client, { mode: 'host', baseline: previous })).sort()).toEqual([
        `anon lost USAGE, SELECT, UPDATE on ${key}`,
        `authenticated lost USAGE, SELECT, UPDATE on ${key}`
      ]);
      await client.query(grant);
      expect(await verifyInstallSet(client, { mode: 'host', baseline: previous })).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    await host.query(grant);
    expect(await verifyInstallSet(host, { mode: 'host' })).not.toEqual([]);
    await install();
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });
});

describe('在宿主的库上用起来', () => {
  it('初始化工作台；把已有账号直接加为成员：写审计、不经邀请，重复执行什么都不做，换角色与未确认的账号都拒绝', async () => {
    await new CollaborationRepository(host).initialize({
      ...space,
      name: '宿主',
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema,
      protection: 'none'
    });
    expect(await addMember(editor, 'editor')).toBe(true);
    expect(await addMember(editor, 'editor')).toBe(false);
    expect(await addMember(blocked, 'admin')).toBe(true);
    await expect(addMember(editor, 'viewer')).rejects.toMatchObject({ code: 'exists' });
    await expect(addMember(person('nobody'), 'viewer')).rejects.toMatchObject({ code: 'not_found' });
    await host.query('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [outsider.id]);
    await expect(addMember(outsider, 'viewer')).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      new CollaborationRepository(host).addMember({ teamId: 'no-team', userId: editor.id, role: 'viewer', runId: 'r' })
    ).rejects.toMatchObject({ code: 'not_found', message: '工作台不存在' });
    const { rows } = await host.query(
      `SELECT a.actor_id, a.details -> 'details' ->> 'userId' AS user_id, a.details -> 'details' -> 'snapshot' AS snapshot
       FROM public.admin_audit a WHERE a.team_id = $1 AND a.action = 'add_member' ORDER BY a.created_at`,
      [space.teamId]
    );
    expect(rows).toEqual([
      {
        actor_id: 'deploy:release-1',
        user_id: editor.id,
        snapshot: { member: 'e***@host.example.test', role: 'editor' }
      },
      {
        actor_id: 'deploy:release-1',
        user_id: blocked.id,
        snapshot: { member: 'b***@host.example.test', role: 'admin' }
      }
    ]);
    expect(await scopesOf(editor)).toEqual([
      `team:${space.teamId}`,
      `team:${space.teamId}:app:${space.appId}`,
      `user:${editor.id}`
    ]);
    // 移出之后再加：重新启用，权限代次继续往上走
    await asMember(host, admin, 'rx_team_set_permissions', {
      p_team_id: space.teamId,
      p_user_id: editor.id,
      p_permissions: [],
      p_expected_generation: 1
    });
    expect(await addMember(editor, 'editor', 'release-2')).toBe(true);
    const member = await host.query('SELECT active, generation, permissions FROM rx_team.members WHERE user_id = $1', [
      editor.id
    ]);
    expect(member.rows).toEqual([{ active: true, generation: 3, permissions: [...rolePresets.editor] }]);
  });

  it('初始化命令只要迁移所有者的连接，不要认证服务的密钥：首名管理员按 auth.users 核对，重跑不改变什么，邮箱没确认的什么都不建', async () => {
    const teamId = randomUUID();
    const teams = async () =>
      (await host.query('SELECT user_id, email, permissions FROM rx_team.members WHERE team_id = $1', [teamId])).rows;
    await host.query('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [founder.id]);
    await expect(initialise(founder.id, teamId)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('找不到这个账号，或者它的邮箱还没有确认')
    });
    expect(await teams()).toEqual([]);
    await host.query('UPDATE auth.users SET email_confirmed_at = now() WHERE id = $1', [founder.id]);
    for (let run = 0; run < 2; run++) {
      expect((await initialise(founder.id.toUpperCase(), teamId)).stdout).toContain(teamId);
      expect(await teams()).toEqual([
        { user_id: founder.id, email: founder.email, permissions: [...rolePresets.admin] }
      ]);
    }
  });

  it('推送并合并照常；宿主的触发器在合并事务里拒绝时整笔回滚，说明与原因原样到用户手上', async () => {
    await mergeCategory(admin, '办公');
    await host.query(`
      CREATE SCHEMA IF NOT EXISTS host_private;
      CREATE FUNCTION host_private.check_publish() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
      BEGIN
        IF NEW.fields ->> 'name' = '坏的' THEN
          RAISE EXCEPTION '分类「%」不能发布', NEW.fields ->> 'name' USING ERRCODE = 'ZA001', DETAIL = 'bad-name';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER host_publish AFTER INSERT OR UPDATE ON rx_team.records FOR EACH ROW EXECUTE FUNCTION host_private.check_publish();`);
    const refused = await mergeCategory(admin, '坏的').catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(CollaborationError);
    expect(refused).toMatchObject({
      code: 'invalid',
      message: '分类「坏的」不能发布',
      details: { reason: 'bad-name' }
    });
    await mergeCategory(admin, '仓储');
    expect(await mergedNames()).toEqual(['仓储', '办公']);
  });

  it('个人分区与访客照平台默认：邮箱未验证的账号仍有自己的分区，团队的作用域要邮箱已验证；访客得到空，不报错', async () => {
    await addMember(lapsed, 'viewer');
    await host.query('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [lapsed.id]);
    expect(await scopesOf(lapsed)).toEqual([`user:${lapsed.id}`]);
    expect(await as(lapsed, 'SELECT team_id FROM public.admin_workspaces')).toEqual([]);
    expect(await scopesOf(outsider)).toEqual([`user:${outsider.id}`]);
    expect(await scopesOf(null)).toEqual([]);
    // 宿主的行级权限经 rx_caller_scopes()（调用者权限）读授权：访客查询得到空，未验证的账号读写自己的行
    await host.query(`
      CREATE TABLE public.diaries (scope text NOT NULL, body text NOT NULL);
      ALTER TABLE public.diaries ENABLE ROW LEVEL SECURITY;
      GRANT SELECT, INSERT ON public.diaries TO anon, authenticated;
      CREATE POLICY diaries_read ON public.diaries FOR SELECT TO anon, authenticated
        USING (scope = ANY ((SELECT public.rx_caller_scopes('read'))::text[]));
      CREATE POLICY diaries_write ON public.diaries FOR INSERT TO anon, authenticated
        WITH CHECK (scope = ANY ((SELECT public.rx_caller_scopes('edit'))::text[]));
      INSERT INTO public.diaries VALUES ('user:${lapsed.id}', '自己的'), ('user:${admin.id}', '别人的');`);
    expect(await as(null, 'SELECT body FROM public.diaries')).toEqual([]);
    expect(await as(lapsed, 'SELECT body FROM public.diaries')).toEqual([{ body: '自己的' }]);
    const write = 'INSERT INTO public.diaries VALUES ($1, $2) RETURNING body';
    expect(await as(lapsed, write, [`user:${lapsed.id}`, '新的'])).toEqual([{ body: '新的' }]);
    for (const who of [lapsed, null])
      await expect(as(who, write, [`user:${admin.id}`, '冒充'])).rejects.toMatchObject({ code: '42501' });
  });

  it('准入：宿主不放行的成员读不到工作台、动不了成员，不放行的受邀人与成员两个邀请预览都看不到，个人分区不受影响；重装保留宿主的版本', async () => {
    const [waiting, joined, welcome] = [person('waiting'), person('joined'), person('welcome')];
    await registerUsers(db, [waiting, joined, welcome]);
    const tokens = new Map<Identity, string>();
    for (const who of [waiting, joined, welcome])
      tokens.set(who, (await inviteTo(space.teamId, admin, who.email)).token);
    await asMember(host, joined, 'rx_team_invitation_accept', {
      p_team_id: space.teamId,
      p_invitation_id: joined.email,
      p_token: tokens.get(joined)
    });
    const previews = (who: Identity) => previewsOf(who, space.teamId, tokens.get(who)!);
    // 没有准入判断时：还不是成员的人看到邀请，成员看到自己已在里面
    expect(await previews(waiting)).toMatchObject([{ status: 'joinable' }, { status: 'joinable' }]);
    expect(await previews(joined)).toMatchObject([{ status: 'member' }, { status: 'member' }]);
    await refuse(blocked, waiting, joined);
    await install();
    for (const who of [waiting, joined]) expect(await previews(who), who.email).toEqual([null, null]);
    expect(await previews(welcome)).toMatchObject([{ status: 'joinable' }, { status: 'joinable' }]);
    const workspaces = (who: Identity) => as(who, 'SELECT team_id FROM public.admin_workspaces');
    expect(await scopesOf(blocked)).toEqual([`user:${blocked.id}`]);
    expect(await workspaces(blocked)).toEqual([]);
    expect(await as(blocked, 'SELECT * FROM public.rx_team_members($1)', [space.teamId])).toEqual([]);
    const demote = (who: Identity) =>
      asMember(host, who, 'rx_team_set_permissions', {
        p_team_id: space.teamId,
        p_user_id: editor.id,
        p_permissions: [...rolePresets.viewer],
        p_expected_generation: 3
      });
    const invite = (who: Identity) =>
      asMember(host, who, 'rx_team_invite', {
        p_team_id: space.teamId,
        p_invitation_id: randomUUID(),
        p_email: 'new@host.example.test',
        p_permissions: [...rolePresets.viewer],
        p_expires_at: Date.now() + 3_600_000,
        p_expected_version: 0
      });
    for (const work of [demote, invite])
      await expect(work(blocked)).rejects.toMatchObject({
        code: '42501',
        message: 'forbidden',
        detail: 'the host application does not admit this account'
      });
    expect(await workspaces(admin)).toHaveLength(1);
    await demote(admin);
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });

  it('准入函数读协作包的成员视图、或调用回头问它的函数：重装停下，给出它自己的说明；照说明读 rx_team.members 之后装得上，成员照常读到，注释里提到它们、另授给登录账号都不算', async () => {
    const signature = 'admin_private.host_admits_caller()';
    const current = await definitionOf(signature);
    const answering = (condition: string) => `
      CREATE OR REPLACE FUNCTION ${signature} RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
        $$ SELECT ${condition} $$`;
    const reading = (source: string) =>
      `EXISTS (SELECT 1 FROM ${source} m WHERE m.user_id = auth.uid()::text AND m.can_read)`;
    try {
      for (const [condition, name] of [
        [reading('admin_private.memberships'), 'admin_private.memberships'],
        ['admin_private.caller_verified()', 'admin_private.caller_verified()'],
        ["admin_private.can_read('team', 'assets')", 'admin_private.can_read(text,text)'],
        ['EXISTS (SELECT 1 FROM public.rx_caller_grants())', 'public.rx_caller_grants()'],
        ['EXISTS (SELECT 1 FROM public.admin_members)', 'public.admin_members']
      ]) {
        await host.query(answering(condition));
        const refused = (await install().catch((error: unknown) => error)) as pg.DatabaseError;
        expect(refused, condition).toMatchObject({
          code: '55000',
          message: expect.stringMatching(/admin_private\.host_admits_caller must not read admin_private\.memberships/)
        });
        expect(refused.message.endsWith(`: ${name}`), refused.message).toBe(true);
        expect(refused.hint).toContain('rx_team.members');
        expect(refused.hint).toContain('不要调用 caller_verified()、can_read()、can_manage() 或 rx_caller_grants()');
        expect(refused.hint).toContain('不要读 public.admin_* 视图');
      }
      await host.query(
        `${answering(`/* 不读 admin_private.memberships */ ${reading('rx_team.members')}
        -- 也不调用 admin_private.can_read()
      `)}; GRANT EXECUTE ON FUNCTION ${signature} TO authenticated`
      );
      await install();
      expect(await as(admin, 'SELECT team_id FROM public.admin_workspaces')).toHaveLength(1);
      expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
    } finally {
      await host.query(`${current}; REVOKE ALL ON FUNCTION ${signature} FROM authenticated`);
    }
  });
});

describe('准入函数的核对认得各种写法', () => {
  /** 宿主自己的对象：名字与协作包的相同但在别的模式里，以及自己不判断、转去问协作包的函数与视图。 */
  const ownObjects = `
    CREATE SCHEMA IF NOT EXISTS host_private;
    CREATE FUNCTION host_private.rx_caller_grants() RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION host_private.rx_caller_scopes(p text) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION public."RX_CALLER_GRANTS"() RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION host_private.is_member() RETURNS boolean LANGUAGE sql AS 'SELECT admin_private.caller_verified()';
    CREATE VIEW host_private.colleagues AS SELECT m.user_id FROM public.admin_members m;
    CREATE FUNCTION host_private.是成员() RETURNS boolean LANGUAGE sql AS 'SELECT admin_private.caller_verified()';
    CREATE FUNCTION host_private.${'很长的名字'.repeat(5)}() RETURNS boolean LANGUAGE sql AS
      'SELECT admin_private.caller_verified()';
    CREATE FUNCTION host_private.member_count() RETURNS integer LANGUAGE sql AS
      'SELECT CASE WHEN admin_private.caller_verified() THEN 1 ELSE 0 END';
    CREATE FUNCTION host_private.unqualified() RETURNS boolean LANGUAGE sql AS
      'SELECT EXISTS (SELECT 1 FROM rx_caller_grants())';
    CREATE FUNCTION host_private.with_public() RETURNS boolean LANGUAGE sql SET search_path = public AS
      'SELECT host_private.unqualified()';
    CREATE FUNCTION host_private.allowed() RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION host_private.allowed(p text) RETURNS boolean LANGUAGE sql AS 'SELECT admin_private.caller_verified()';
    CREATE SCHEMA "My App";
    CREATE VIEW "My App".admin_members AS SELECT m.user_id FROM rx_team.members m;
    DO $own$ BEGIN
      EXECUTE format('CREATE SCHEMA %1$I CREATE VIEW admin_members AS SELECT m.user_id FROM rx_team.members m', current_user);
    END $own$;
    CREATE FUNCTION public.is_colleague(p text) RETURNS boolean LANGUAGE sql AS 'SELECT admin_private.caller_verified()';
    CREATE FUNCTION host_private.is_colleague(p uuid) RETURNS boolean LANGUAGE sql AS 'SELECT true';
    CREATE FUNCTION host_private.granted() RETURNS boolean LANGUAGE sql SET search_path = public
      BEGIN ATOMIC SELECT EXISTS (SELECT 1 FROM public.rx_caller_grants()); END;
    CREATE FUNCTION host_private.admin_members() RETURNS integer LANGUAGE sql AS 'SELECT 1';
    CREATE MATERIALIZED VIEW host_private.member_ids AS SELECT m.user_id FROM public.admin_members m WITH NO DATA;`;
  const answering = (condition: string, searchPath = "''") =>
    `LANGUAGE sql SET search_path = ${searchPath} AS $host$ SELECT ${condition} $host$`;
  /** 准入函数依次写成这几种，安装里的核对各报不报它：在一个回滚的事务里逐个换上去，返回被报出的那几种的名字。 */
  async function reported(forms: Readonly<Record<string, string>>, setting = ''): Promise<string[]> {
    const client = await host.connect();
    const found: string[] = [];
    try {
      await client.query(`SET check_function_bodies = off; BEGIN; ${ownObjects}; ${setting}`);
      for (const [name, form] of Object.entries(forms)) {
        await client.query(
          `CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean STABLE SECURITY DEFINER ${form}`
        );
        const { rows } = await client.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path');
        if (rows.some(row => row.path === 'function admin_private.host_admits_caller')) found.push(name);
      }
      return found;
    } finally {
      await client.query('ROLLBACK; RESET check_function_bodies');
      client.release();
    }
  }
  /** 会问到准入函数的函数，直接问或经 `caller_verified()`、`rx_caller_grants()` 等转一道：按装好的库里各自的定义逐层找出来的。 */
  const askingFunctions = [
    ...['admitted_by_host', 'ask_host', 'caller_verified', 'require_admitted', 'can_read', 'can_manage'],
    'invitation_preview_admitted'
  ]
    .map(name => `admin_private.${name}`)
    .concat(
      [
        ...['rx_caller_grants', 'rx_caller_scopes', 'rx_sync_exchange'],
        ...['rx_team_members', 'rx_team_invitations', 'rx_team_commit_page', 'rx_team_invitation_preview'],
        ...['admin_audit_page', 'admin_branch_overview', 'admin_commit_change_counts', 'admin_commit_changes'],
        ...['admin_commit_history', 'admin_commit_lineage', 'admin_commit_path_page', 'admin_invitation_preview'],
        ...['admin_notice_page', 'admin_pr_page', 'admin_review_inbox', 'admin_shared_records', 'admin_task_page']
      ].map(name => `public.${name}`)
    );

  it('问到它的每个函数与每个投影都报出，平台的分支头投影也在内', async () => {
    const { rows: calls } = await host.query<{ name: string; call: string }>(
      `SELECT f AS name, format('%s(%s)', f, (SELECT string_agg('NULL::' || format_type(a.type, NULL), ', ' ORDER BY a.at)
         FROM unnest(p.proargtypes) WITH ORDINALITY AS a(type, at))) AS call
       FROM unnest($1::text[]) f JOIN pg_proc p ON p.oid = f::regproc`,
      [askingFunctions]
    );
    expect(calls.map(({ name }) => name)).toEqual(askingFunctions);
    const { rows: views } = await host.query<{ name: string }>(
      "SELECT 'public.' || v AS name FROM unnest(admin_private.own_projections() || 'rx_team_refs'::text) v"
    );
    expect(views.length).toBeGreaterThan(10);
    const forms = Object.fromEntries(
      [...calls.map(({ name, call }) => [name, call]), ...views.map(({ name }) => [name, name])].map(
        ([name, source]) => [name, answering(`EXISTS (SELECT 1 FROM ${source})`)]
      )
    );
    const found = await reported(forms);
    expect(Object.keys(forms).filter(name => !found.includes(name))).toEqual([]);
  });

  it('大写、加引号、省掉模式、点号两边有空白、写在字符串或注释之后、标准写法的函数体、经宿主自己的函数与视图转一道：都报出', async () => {
    const forms = {
      大写: answering('ADMIN_PRIVATE.CALLER_VERIFIED()'),
      加引号: answering('"admin_private"."caller_verified"()'),
      加引号的视图: answering('EXISTS (SELECT 1 FROM "public"."admin_members")'),
      点号两边有空白: answering('admin_private /* 模式 */ . caller_verified ()'),
      'search_path 里有 admin_private': answering('caller_verified()', 'admin_private, public'),
      省掉模式的成员视图: answering('EXISTS (SELECT 1 FROM memberships)', 'pg_catalog, "admin_private"'),
      省掉模式的投影: answering('EXISTS (SELECT 1 FROM Admin_Workspaces)', 'public'),
      省掉模式的授权函数: answering('EXISTS (SELECT 1 FROM rx_caller_grants())', 'pg_catalog, public'),
      '省掉模式的 rx_caller_scopes': answering("cardinality(rx_caller_scopes('read')) > 0", 'public'),
      '没有设 search_path 的函数，沿用调用它的那一个的': answering('host_private.with_public()'),
      字符串里有两个减号: answering("'--' <> '' AND admin_private.caller_verified()"),
      字符串里有注释的开头: answering("'/*' <> '' AND admin_private.caller_verified() AND '*/' <> ''"),
      字符串里有成对的单引号: answering("'it''s --' <> '' AND admin_private.caller_verified()"),
      'E 字符串里有转义的单引号': answering("E'\\'--' <> '' AND admin_private.caller_verified()"),
      'E 字符串接到下一行': answering("E'x'\n'\\'--' <> '' AND admin_private.caller_verified()"),
      美元引号里有两个减号: answering('$note$--$note$ <> $x$/*$x$ AND admin_private.caller_verified()'),
      美元引号的标记是中文: answering("$说明$--$说明$ <> '' AND admin_private.caller_verified()"),
      美元引号里有别的标记与空的美元引号: answering('$a$ $b$a$ <> $c$$c$ AND admin_private.caller_verified()'),
      乘号后面紧跟着块注释: answering("(3 */* don't */ 2) = 6 AND admin_private.caller_verified()"),
      引号里的名字带两个减号: answering('q."--" FROM (SELECT admin_private.caller_verified() AS "--") q'),
      块注释里有单引号: answering("/* don't */ admin_private.caller_verified() /* don't */"),
      行注释里有单引号: answering("true -- don't\n AND admin_private.caller_verified() -- don't\n"),
      嵌套的块注释之后: answering('/* 外 /* 内 */ 外 */ admin_private.caller_verified()'),
      标准写法的函数体: "LANGUAGE sql SET search_path = '' RETURN admin_private.caller_verified()",
      plpgsql: "LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN RETURN Admin_Private.caller_verified(); END $$",
      循环范围的两个点之后:
        "LANGUAGE plpgsql SET search_path = '' AS $$ BEGIN FOR i IN 1..host_private.member_count() LOOP RETURN true; END LOOP; RETURN false; END $$",
      后面的模式里有同名函数: answering('EXISTS (SELECT 1 FROM rx_caller_grants())', 'public, host_private'),
      经宿主自己的函数: answering('host_private.is_member()'),
      经宿主自己标准写法的函数: answering('host_private.granted()', 'public'),
      '经宿主自己名字超过 63 字节的函数': answering(`host_private.${'很长的名字'.repeat(5)}()`),
      经宿主自己名字是中文的函数: answering('host_private.是成员()'),
      经宿主自己的视图: answering('EXISTS (SELECT 1 FROM host_private.colleagues)')
    };
    const found = await reported(forms);
    expect(Object.keys(forms).filter(name => !found.includes(name))).toEqual([]);
  });

  it('不会问到它的都不报：名字只写在字符串或注释里、宿主自己模式里的同名函数、宿主换成固定答案的平台函数、名字相同的别名', async () => {
    const members = (alias: string) =>
      `EXISTS (SELECT 1 FROM rx_team.members ${alias} WHERE ${alias}.user_id = auth.uid()::text)`;
    expect(
      await reported({
        '读 rx_team.members': answering(members('m')),
        只在字符串里: answering("'admin_private.caller_verified() public.admin_members rx_caller_grants()' <> ''"),
        '只在 E 字符串里': answering("E'\\' admin_private.caller_verified()' <> ''"),
        '只在接到下一行的 E 字符串里': answering("E'x'\n'\\' admin_private.caller_verified()' <> ''"),
        只在美元引号里: answering('$note$ admin_private.caller_verified() $note$ <> $x$ $x$'),
        只在引号里的名字里: answering(
          'q."admin_private.caller_verified()" FROM (SELECT true) q ("admin_private.caller_verified()")'
        ),
        只在乘号后面的块注释里: answering(
          '(3 */* admin_private.can_read() */ 2) = 6 AND (5 */*/ admin_private.can_read() */ 2) = 10'
        ),
        只在嵌套的块注释里: answering('/* 外 /* 内 */ admin_private.can_read() */ true'),
        '注释里有单引号，名字也在注释里': answering("true -- don't call admin_private.caller_verified()\n"),
        宿主自己的同名函数: answering("host_private.rx_caller_grants() AND host_private.rx_caller_scopes('read')"),
        宿主自己的同名函数省掉模式: answering(
          "rx_caller_grants() AND rx_caller_scopes('read')",
          'host_private, public'
        ),
        只差大小写的另一个函数: answering('public."RX_CALLER_GRANTS"()'),
        宿主换成固定答案的分区函数: answering("'works' = ANY (public.rx_caller_buckets())"),
        与成员视图同名的别名: answering(members('memberships')),
        'WITH 里起的名字与投影相同': `LANGUAGE sql SET search_path = public AS $$
          WITH admin_members AS (SELECT m.user_id FROM rx_team.members m), admin_workspaces AS MATERIALIZED (SELECT 1)
          SELECT EXISTS (SELECT 1 FROM admin_members, admin_workspaces) $$`,
        'WITH 里起的名字带着列名': `LANGUAGE sql SET search_path = public AS $$
          WITH RECURSIVE admin_members(user_id) AS (SELECT m.user_id FROM rx_team.members m),
            admin_workspaces (n) AS NOT MATERIALIZED (SELECT 1)
          SELECT EXISTS (SELECT 1 FROM admin_members, admin_workspaces) $$`,
        'WITH 里起的名字带着的列名里有括号': `LANGUAGE sql SET search_path = public AS $$
          WITH admin_members("n (total)") AS (SELECT count(*) FROM rx_team.members m)
          SELECT "n (total)" > 0 FROM admin_members $$`,
        美元引号的标记在基本平面之外: answering('$𠮷$ admin_private.caller_verified() $𠮷$ <> $x$ $x$'),
        '别名以基本平面之外的字开头，后面与投影同名': answering(
          'q.n > 0 FROM (SELECT 1 AS n) AS 𠮷admin_members, (SELECT 1 AS n) q',
          'public'
        ),
        '参数不同的同名函数在前面的模式里，调用的是后面的那个': answering(
          'is_colleague(auth.uid())',
          'public, host_private'
        ),
        标准写法的函数体里由数据库补上的别名: `LANGUAGE sql SET search_path = public
          BEGIN ATOMIC SELECT x.n > 0 FROM (SELECT host_private.admin_members()) AS x(n); END`,
        标准写法的函数体里调用宿主自己的同名函数: `LANGUAGE sql SET search_path = public
          BEGIN ATOMIC SELECT EXISTS (SELECT 1 FROM host_private.rx_caller_grants()); END`,
        '同名的视图在 search_path 靠前的、名字带空格的模式里': answering(
          'EXISTS (SELECT 1 FROM admin_members)',
          '"My App", public'
        ),
        同名的视图在与当前账号同名的模式里: answering('EXISTS (SELECT 1 FROM admin_members)', '"$user", public'),
        '没有设 search_path，运行时找不到': 'LANGUAGE sql AS $$ SELECT host_private.unqualified() $$',
        同名的重载里只有另一个会问: answering('host_private.allowed()'),
        读物化视图: answering('EXISTS (SELECT 1 FROM host_private.member_ids)')
      })
    ).toEqual([]);
  });

  it('函数再长也很快核对完；库里关掉 standard_conforming_strings 时结果不变', async () => {
    const literals = Array.from({ length: 4000 }, (_, at) => `'it''s ${at}'`).join(', ');
    const forms = {
      会问: answering(`'' NOT IN (${literals}) AND admin_private.caller_verified()`),
      不问: answering(`'' NOT IN (${literals})`)
    };
    // 原先每个记号都从头扫一遍剩下的正文，这样的函数要几十秒
    expect(await reported(forms, "SET LOCAL statement_timeout = '15s'")).toEqual(['会问']);
    expect(await reported(forms, 'SET LOCAL standard_conforming_strings = off')).toEqual(['会问']);
  });
});

describe('宿主删掉再建准入函数', () => {
  it('新建的函数默认人人能执行：重装收回 PUBLIC 的执行权、照常装完，宿主的判断与它另外授出的执行权都留着', async () => {
    const signature = 'admin_private.host_admits_caller()';
    const current = await definitionOf(signature);
    const executable = async () =>
      (
        await host.query<{ role: string }>(
          `SELECT role FROM unnest(ARRAY['anon', 'authenticated']) AS role WHERE has_function_privilege(role, $1, 'EXECUTE')`,
          [signature]
        )
      ).rows.map(row => row.role);
    const recreate = () =>
      host.query(`
        DROP FUNCTION ${signature};
        CREATE FUNCTION ${signature} RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
          $$ SELECT EXISTS (SELECT 1 FROM rx_team.members m WHERE m.user_id = auth.uid()::text AND m.active) $$`);
    try {
      await recreate();
      const own = await definitionOf(signature);
      expect(await executable()).toEqual(['anon', 'authenticated']);
      await install();
      expect(await executable()).toEqual([]);
      expect(await definitionOf(signature)).toBe(own);
      expect(await as(admin, 'SELECT team_id FROM public.admin_workspaces')).toHaveLength(1);
      expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
      // 宿主自己的策略也调用它时会另外授给登录账号：安装不收回
      await host.query(`${current}; GRANT EXECUTE ON FUNCTION ${signature} TO authenticated`);
      await install();
      expect(await executable()).toEqual(['authenticated']);
    } finally {
      await host.query(`${current}; REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated`);
    }
  });
});

describe('宿主自己的 admin_* 视图、读平台存储的函数与团队', () => {
  /** 宿主那个视图上的触发器。 */
  const triggersOn = async (view: string) =>
    (
      await host.query<{ name: string }>(
        'SELECT tgname AS name FROM pg_trigger WHERE tgrelid = $1::regclass AND NOT tgisinternal ORDER BY 1',
        [view]
      )
    ).rows.map(row => row.name);
  const paths = async (client: Pick<pg.Pool, 'query'> = host) =>
    (await client.query<{ path: string }>('SELECT admin_private.unverified_read_paths() AS path')).rows.map(
      row => row.path
    );

  it('宿主的 admin_* 视图照旧能写，不挂拒写触发器；早先的安装挂上去的那一个，重装时摘掉，宿主自己的触发器不动', async () => {
    expect(await triggersOn('public.admin_works')).toEqual([]);
    await host.query("INSERT INTO public.admin_works (title) VALUES ('经视图写入')");
    const rewrite = "UPDATE public.admin_works SET title = '改过' WHERE title = '经视图写入' RETURNING title";
    // 早先的安装把 public 里全部 admin_* 视图都挂上
    await host.query(`
      CREATE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON public.admin_works
        FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();
      CREATE FUNCTION host_private.skip() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
      CREATE VIEW public.admin_drafts AS SELECT id, title FROM public.works;
      CREATE TRIGGER reject_write INSTEAD OF UPDATE ON public.admin_drafts FOR EACH ROW EXECUTE FUNCTION host_private.skip();`);
    await expect(host.query(rewrite)).rejects.toMatchObject({ code: '42501' });
    await install();
    expect(await triggersOn('public.admin_works')).toEqual([]);
    expect(await triggersOn('public.admin_drafts')).toEqual(['reject_write']);
    expect((await host.query(rewrite)).rows).toEqual([{ title: '改过' }]);
    // 协作包自己的投影与平台的分支头投影照样挡住
    for (const view of ['public.admin_members', 'public.admin_prs', 'public.rx_team_refs'])
      expect(await triggersOn(view), view).toEqual(['reject_write']);
    const { rows } = await host.query('SELECT admin_private.unguarded_projections() AS name');
    expect(rows).toEqual([]);
  });

  it('宿主自己读平台存储与成员的函数、视图和策略（也可能放在 admin_private 里）不挡重装；协作包自己的读取路径被换成不核对邮箱的版本照样报出', async () => {
    await host.query(`
      CREATE FUNCTION public.host_team_names() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
        $$ SELECT t.name FROM rx_team.teams t $$;
      CREATE FUNCTION admin_private.host_startup_problems() RETURNS SETOF text LANGUAGE sql STABLE SET search_path = '' AS
        $$ SELECT m.user_id FROM admin_private.memberships m WHERE NOT m.active $$;
      CREATE VIEW public.host_heads AS SELECT r.ref, r.head FROM rx_team.refs r;
      GRANT SELECT ON public.host_heads TO authenticated;
      CREATE POLICY works_edit ON public.works FOR UPDATE TO authenticated
        USING (cardinality((SELECT admin_private.caller_can_read())::text[]) > 0);`);
    expect(await paths()).toEqual([]);
    await install();
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
    const client = await host.connect();
    try {
      await client.query('BEGIN');
      await client.query(`
        CREATE OR REPLACE FUNCTION admin_private.can_read(wanted_team text, wanted_app text) RETURNS boolean
          LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT true $$;
        CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS
          $$ SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.user_id = auth.uid()::text) $$;
        DROP POLICY admin_changes_read ON public.admin_changes;
        CREATE POLICY admin_changes_read ON public.admin_changes FOR SELECT TO authenticated
          USING (cardinality((SELECT admin_private.caller_can_read())::text[]) > 0);`);
      expect(await paths(client as unknown as pg.Pool)).toEqual([
        'function admin_private.can_read',
        'function admin_private.host_admits_caller',
        'policy public.admin_changes.admin_changes_read'
      ]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('宿主自己的团队（没有工作台）：邀请、拒绝、调权限与退出都照平台的规则，不改写权限、不问准入、不写审计；重装之后也一样；有工作台的团队一条规则都不少', async () => {
    const team = 'host-own-team';
    const [guest, second] = [person('own-guest'), person('own-second')];
    await registerUsers(db, [guest, second]);
    // 邀请人与第二个受邀人都不被准入：那是协作包工作台的规则，管不到宿主自己的团队
    await refuse(blocked, second);
    await host.query('SELECT rx_team.ensure_team($1, $2, $3, $4)', [team, '宿主的团队', blocked.id, blocked.email]);
    await install();
    const audited = async () =>
      Number((await host.query('SELECT count(*) AS n FROM public.admin_audit')).rows[0].n) +
      Number((await host.query('SELECT count(*) AS n FROM admin_private.notifications')).rows[0].n);
    const before = await audited();
    const permissions = ['merge', 'edit', 'read', 'read'];
    const answer = (who: Identity, fn: string, id: string, token: string) =>
      asMember(host, who, fn, { p_team_id: team, p_invitation_id: id, p_token: token });
    const first = await inviteTo(team, blocked, guest.email, permissions);
    await answer(guest, 'rx_team_invitation_accept', guest.email, first.token);
    const members = async () =>
      (
        await host.query(
          'SELECT user_id, permissions, active FROM rx_team.members WHERE team_id = $1 AND user_id <> $2',
          [team, blocked.id]
        )
      ).rows;
    expect(await members()).toEqual([{ user_id: guest.id, permissions, active: true }]);
    // 邀请人失去其中一项权限之后，受邀人仍能拒绝
    const { token } = await inviteTo(team, blocked, second.email, permissions);
    expect(await previewsOf(second, team, token)).toMatchObject([
      { status: 'joinable', workbench: '宿主的团队' },
      { status: 'joinable', team: '宿主的团队' }
    ]);
    await host.query(
      "UPDATE rx_team.members SET permissions = array_remove(permissions, 'merge') WHERE team_id = $1 AND user_id = $2",
      [team, blocked.id]
    );
    await answer(second, 'rx_team_invitation_decline', second.email, token);
    await host.query(
      "UPDATE rx_team.members SET permissions = permissions || ARRAY['merge'] WHERE team_id = $1 AND user_id = $2",
      [team, blocked.id]
    );
    await asMember(host, blocked, 'rx_team_set_permissions', {
      p_team_id: team,
      p_user_id: guest.id,
      p_permissions: ['read'],
      p_expected_generation: 1
    });
    // 平台的退出不看邮箱有没有确认
    await host.query('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [guest.id]);
    await asMember(host, guest, 'rx_team_leave', { p_team_id: team });
    expect(await members()).toEqual([{ user_id: guest.id, permissions: [], active: false }]);
    expect(await audited()).toBe(before);
    // 部署方直接加成员只用于有工作台的团队：照旧拒绝，什么都不写
    await expect(
      host.query('SELECT admin_private.add_member($1, $2, $3, $4)', [team, second.id, [...rolePresets.viewer], 'r'])
    ).rejects.toMatchObject({ message: expect.stringContaining('no Admin workspace') });
    expect(await members()).toHaveLength(1);
    // 有工作台的团队一条规则都不少：同一个人不被准入，权限按词表顺序去重，写审计
    const inBench = (who: Identity, id: string) =>
      asMember(host, who, 'rx_team_invite', {
        p_team_id: space.teamId,
        p_invitation_id: id,
        p_email: 'other@host.example.test',
        p_permissions: [...rolePresets.editor, 'read'].reverse(),
        p_expires_at: Date.now() + 3_600_000,
        p_expected_version: 0
      });
    await expect(inBench(blocked, 'refused')).rejects.toMatchObject({ code: '42501' });
    await inBench(admin, 'ordered');
    const { rows } = await host.query('SELECT id, permissions FROM rx_team.invitations WHERE email = $1', [
      'other@host.example.test'
    ]);
    expect(rows).toEqual([{ id: 'ordered', permissions: [...rolePresets.editor] }]);
    expect(await audited()).toBe(before + 1);
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });

  it('自己的团队里另有直接建在平台上的工作台：删掉协作包的最后一个工作台时团队留下，从此照平台的命令走，成员规则保持最后写下的样子；没有别的工作台的团队连成员一起删', async () => {
    const remaining = async (teamId: string) =>
      (
        await host.query(
          `SELECT t.last_admin_permissions AS last_admin, jsonb_array_length(t.invitation_permission_sets) AS presets,
             (SELECT count(*)::int FROM rx_team.members m WHERE m.team_id = t.team_id) AS members
           FROM rx_team.teams t WHERE t.team_id = $1`,
          [teamId]
        )
      ).rows;
    const bench = { appId: 'assets', name: '工作台', admin, schema: assetSchema, protection: 'none' } as const;
    for (const teamId of ['host-shared-team', 'host-new-team'])
      await new CollaborationRepository(host).initialize({ ...bench, teamId, bootstrapKey: randomUUID() });
    await host.query(`
      INSERT INTO rx_team.commits (team_id, app_id, commit_id, parent_ids, kind, message, created_at, content_fingerprint, uploaded_by)
      VALUES ('host-shared-team', 'host-app', 'c1', '{}', 'baseline', 'host', now(), repeat('f', 64), 'host')`);
    for (const table of ['public.admin_audit', 'public.admin_workspace_versions', 'admin_private.workspaces'])
      await host.query(`DELETE FROM ${table} WHERE team_id IN ('host-shared-team', 'host-new-team')`);
    expect(await remaining('host-new-team')).toEqual([]);
    expect(await remaining('host-shared-team')).toEqual([
      { last_admin: [...rolePresets.admin], presets: roleIds.length, members: 1 }
    ]);
    // 五个触发器放过它，规则还在：角色预设之外的权限组合照旧拒绝
    await inviteTo('host-shared-team', admin, 'later@host.example.test');
    await expect(inviteTo('host-shared-team', admin, 'odd@host.example.test', ['read', 'merge'])).rejects.toMatchObject(
      {
        code: '22023'
      }
    );
  });
});
