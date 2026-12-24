import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { CollaborationError, type Command, type Identity } from '../model.js';
import { rolePresets } from '../roles.js';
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
  teamScripts,
  type InstallOptions
} from './install.js';
import { exampleMigrations, readMigrations } from './migrate.js';
import { CollaborationRepository } from './repository.js';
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
  return promisify(execFile)(process.execPath, [file('../../dist/server/server/bootstrap.js')], {
    env: {
      PATH: process.env['PATH'],
      ADMIN_OWNER_DATABASE_URL: `postgresql://supabase_admin:${password}@${address}:${port}/${database}`,
      ADMIN_INSTALL_MODE: 'host',
      ADMIN_INITIAL_USER_ID: userId,
      ADMIN_TEAM_ID: teamId,
      ADMIN_APP_ID: space.appId,
      ADMIN_TEAM_NAME: '命令建的工作台',
      ADMIN_BOOTSTRAP_KEY: 'first-install',
      ADMIN_SCHEMA_FILE: file('../../../../schema/collaboration-schema.json')
    }
  });
}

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

  it('装齐之后可以装，public 里宿主自己的表与函数不挡安装；不带宿主模式时照旧拒绝', async () => {
    await host.query(await readFile(path.join(await platformSqlDirectory(), platformScripts.first[3]), 'utf8'));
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
          '宿主模式（装进已有业务的库）安装集核对的基线：协作包装上之后，public 与 rx_team 里多出来或改掉的函数、表与视图、触发器、策略与角色，以及守着成员命令的触发器的定义。由 install-host.integration.spec.ts 带 ADMIN_UPDATE_INSTALL_BASELINE=1 生成，评审时逐行看差异',
        ...snapshotDelta(before, await captureInstallSet(host))
      };
      await writeFile(await installBaselineFile(undefined, 'host'), `${JSON.stringify(baseline, null, 2)}\n`);
    }
    expect(await hostState()).toEqual(state);
    expect((await detectStartPoint(host, 'host')).kind).toBe('installed');
    expect(await verifyInstallSet(host, { mode: 'host' })).toEqual([]);
  });

  it('基线里宿主原有的对象只有授权函数；示例业务的对象一个都没有', async () => {
    const [own, full] = [await readInstallBaseline(undefined, 'host'), await readInstallBaseline()];
    expect(Object.keys(own.overrides)).toEqual(['rx_caller_grants()']);
    expect(own.registrations).toEqual({});
    expect(Object.keys(own.relations).filter(name => /order|catalog|storefront|cart/.test(name))).toEqual([]);
    expect(Object.keys(own.functions).filter(name => /order|catalog|storefront|cart/.test(name))).toEqual([]);
    // 访客也能执行授权函数（照平台默认，读到空）；其余每一项都与独占一个库时的基线相同
    const grants = own.functions['rx_caller_grants()'];
    expect(grants).toEqual({ ...full.functions['rx_caller_grants()'], executableBy: ['anon', 'authenticated'] });
    for (const section of ['functions', 'relations', 'triggers', 'policies', 'roles', 'memberGuards'] as const)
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
          SECURITY DEFINER AS $$ SELECT 'public'::text, ARRAY['read']::text[] $$;`);
      const deviations = await verifyInstallSet(client, { mode: 'host' });
      for (const expected of [
        'authenticated gained INSERT on admin_audit',
        'extra table or view rx_team.stray',
        'missing trigger rx_team.members.admin_members_events',
        'rx_caller_grants() is not the product migration version'
      ])
        expect(deviations.join('\n')).toContain(expected);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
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

  it('准入：宿主不放行的成员读不到工作台、动不了成员，个人分区不受影响；重装保留宿主的版本', async () => {
    await host.query(`
      CREATE OR REPLACE FUNCTION admin_private.host_admits_caller() RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS
        $$ SELECT auth.uid() <> '${blocked.id}'::uuid $$`);
    await install();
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
});
