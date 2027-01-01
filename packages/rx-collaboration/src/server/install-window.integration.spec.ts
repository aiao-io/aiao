import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../model.js';
import { roleIds, rolePresets } from '../roles.js';
import { assetSchema } from '../schema.testing.js';
import { readApplication } from './application.js';
import {
  captureInstallSet,
  captureTeamGuardTriggers,
  compareTeamGuardTriggers,
  compareTeamMemberRules,
  installSetBaseline,
  openTeamCommands,
  readInstallBaseline,
  requireMemberGuards,
  teamClientAccessSql,
  verifyInstallSet,
  type MemberGuardEntry,
  type TeamMemberRulesRow
} from './install-check.js';
import { digestOf } from './install-digest.testing.js';
import { detectStartPoint, platformScripts, platformSqlDirectory, teamScripts } from './install.js';
import { CollaborationRepository } from './repository.js';
import { sampleApplication, sampleEntity, sampleNote, sampleTable } from './sample-application.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';

/**
 * 部署命令 `bootstrap.js --install` 自己的过程（ADMIN-US-281、ADMIN-US-290 阶段 M），对着一个带示例应用的库从空库走到出错之后恢复：
 * - 每份平台脚本之后注入失败，命令以非 0 退出，库仍是空的（AC#12；直接调函数的那一条在 `install.integration.spec.ts`）；
 * - 整次首次安装、整次升级期间不停查目录：六个成员与邀请命令开着而且库里有团队时，守卫都在（安装窗口）；
 * - 只做了一半的升级、误跑系统表脚本之后，重走一遍完整的安装命令就恢复（AC#5、AC#6；只重跑迁移的恢复在 `install.integration.spec.ts`）。
 *
 * 这些检查原来在 Admin 模板的部署验收脚本里，要一整套预演栈才跑得到。用例按次序在同一个库上做，后一条接着前一条留下的库。
 */
let db: TestDatabase;
let pins: Readonly<Record<string, MemberGuardEntry>>;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@window.example.test`, verified: true });
const [admin, outsider] = ['admin', 'outsider'].map(person);
const workspace = { teamId: randomUUID(), appId: 'assets' };
const scope = `team:${workspace.teamId}:app:${workspace.appId}`;
const verify = () => verifyInstallSet(db.pool, { application: sampleApplication });

/** 运行部署命令的安装步骤，环境里只有连接、应用目录与给出的变量；返回两路输出与退出状态。`onOutput` 边跑边收标准输出。 */
async function install(environment: Record<string, string> = {}, onOutput?: (text: string) => void) {
  const { host, port, password, database } = db.connection;
  const command = fileURLToPath(new URL('../../dist/server/bootstrap.js', import.meta.url));
  const env = {
    PATH: process.env['PATH'],
    ADMIN_OWNER_DATABASE_URL: `postgresql://postgres:${password}@${host}:${port}/${database}`,
    ADMIN_INSTALL_APPLICATION: sampleApplication,
    ...environment
  };
  const running = promisify(execFile)(process.execPath, [command, '--install'], { env });
  if (onOutput) running.child.stdout?.on('data', onOutput);
  try {
    return { ...(await running), code: 0 };
  } catch (error) {
    const { stdout, stderr, code } = error as { stdout: string; stderr: string; code: number };
    return { stdout, stderr, code };
  }
}
/**
 * 安装步骤应当成功：退出状态是 0，命令自己的安装集核对也通过了。给了 `seen` 时，从命令打印起点到打印装完之间算「安装正在进行」：命令启动、连库
 * 与装完之后的核对不改库，这两段里查了多少次都说明不了安装窗口。
 */
async function installed(mode: 'first' | 'upgrade', seen?: Watched) {
  const run = await install({}, text => {
    if (!seen) return;
    if (text.includes('start point: ')) seen.installing = true;
    if (text.includes(') applied: ')) seen.installing = false;
  });
  expect(run, run.stderr).toMatchObject({ code: 0, stderr: '' });
  expect(run.stdout).toContain(`Collaboration install (${mode}) applied`);
  expect(run.stdout).toContain('Install set check passed');
}
/** 夹具：在同一个事务里直接执行几份平台脚本，不经安装步骤。连接用完就销毁：脚本中途失败时它停在中止的事务里。 */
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

/**
 * 轮询看到的。安装正在进行（`installing`，见 {@link installed}）时查了几次，其中几次命令开着而且库里有团队、守卫必须都在；以及任何时候看到的
 * 偏差。
 */
interface Watched {
  installing: boolean;
  checks: number;
  guardedChecks: number;
  readonly unguarded: Set<string>;
}
/** 六个成员与邀请命令登录账号是不是都能执行，库里有几个团队，有工作区的团队在团队行上存的成员规则。 */
async function memberCommands(client: pg.PoolClient) {
  const { rows: open } = await client.query<{ open: number }>(
    `SELECT count(*)::int AS open FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = ANY ($1::text[])
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')`,
    [openTeamCommands]
  );
  const { rows: present } = await client.query<{ present: boolean }>(
    "SELECT to_regclass('rx_team.teams') IS NOT NULL AND to_regclass('admin_private.workspaces') IS NOT NULL AS present"
  );
  const { rows: teams } =
    present[0].present ?
      await client.query<TeamMemberRulesRow & { deployed: boolean }>(
        `SELECT t.team_id AS "teamId", t.last_admin_permissions AS "lastAdmin", t.invitation_permission_sets AS sets,
           EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = t.team_id) AS deployed
         FROM rx_team.teams t ORDER BY 1`
      )
    : { rows: [] };
  return {
    open: open[0].open === openTeamCommands.length,
    teams: teams.length,
    rules: teams.filter(team => team.deployed).map(({ teamId, lastAdmin, sets }) => ({ teamId, lastAdmin, sets }))
  };
}
/**
 * 在一个只读事务里查一次守卫，记到 `seen`。触发器的定义（`pg_get_triggerdef()`）按 OID 去目录里现查、不随事务的快照：先共享锁成员表与
 * 邀请表，删建触发器的事务在这次查询期间提交不进来，读到的触发器行与它们的定义是同一个时刻的。LOCK 不取快照，锁拿到之后的第一条查询才定下
 * 这个事务的快照。
 */
async function checkGuards(client: pg.PoolClient, seen: Watched): Promise<void> {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL lock_timeout = '50ms'");
  await client.query('LOCK TABLE rx_team.members, rx_team.invitations IN ACCESS SHARE MODE');
  const { open, teams, rules } = await memberCommands(client);
  const triggers = await captureTeamGuardTriggers(client);
  const { rows: access } = await client.query<{ deviation: string }>(teamClientAccessSql);
  if (seen.installing) seen.checks++;
  if (!open || teams === 0) return;
  if (seen.installing) seen.guardedChecks++;
  const deviations = [
    ...compareTeamGuardTriggers(triggers, pins),
    ...access.map(row => row.deviation),
    ...compareTeamMemberRules(rules)
  ];
  for (const deviation of deviations) seen.unguarded.add(deviation);
}
/**
 * 一次没查成的查询：撞上安装持有的锁（55P03）时这一次不算；首次安装还没建出 `rx_team` 模式（3F000）或成员表、邀请表（42P01）时没有可守的
 * 东西，照样算查过一次；别的错误原样抛出。
 */
function uncheckable(error: unknown, seen: Watched): void {
  const { code } = error as { code?: string };
  if (code !== '3F000' && code !== '42P01' && code !== '55P03') throw error;
  if (code !== '55P03' && seen.installing) seen.checks++;
}
/**
 * `work` 进行期间不停查守卫（{@link checkGuards}），返回看到的；`work` 自己也能读到目前为止看到的。一次查询几毫秒，所以看得见持续到下一次查询的
 * 缺口，例如一份迁移删掉触发器、后面另一份才建回；同一份文件里提交之后马上建回的看不见。
 */
async function watchMemberGuards(work: (seen: Watched) => Promise<void>): Promise<Watched> {
  const seen: Watched = { installing: false, checks: 0, guardedChecks: 0, unguarded: new Set() };
  let running = true;
  const poll = (async () => {
    while (running) {
      const client = await db.pool.connect();
      try {
        await checkGuards(client, seen);
      } catch (error) {
        uncheckable(error, seen);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }
  })();
  try {
    await work(seen);
  } finally {
    running = false;
    await poll;
  }
  return seen;
}

/** 库的摘要，日志行不计更新时间：系统表脚本自己会把分区日志整批更新一遍。 */
async function digestWithoutLogTimes() {
  const { 'table rx_change': logs, ...rest } = await digestOf(db.pool);
  expect(logs).toBeDefined();
  const { rows } = await db.pool.query(`SELECT to_jsonb(t) - 'updatedAt' AS log FROM public.rx_change t ORDER BY t.id`);
  return { ...rest, logs: rows.map(row => row.log) };
}
/** 访客与登录的非成员此刻够得着什么：这个工作台分区的日志，远端身份。看完回滚；被拒就是够不着。 */
async function outsideReach(): Promise<string[]> {
  const probes = [
    ['reads workspace logs', `SELECT id FROM public.rx_change WHERE bucket = '${scope}'`],
    ['changes rx_backend', 'UPDATE public.rx_backend SET id = gen_random_uuid() RETURNING id']
  ];
  const reached: string[] = [];
  for (const who of [null, outsider])
    for (const [what, sql] of probes) if (await touches(who, sql)) reached.push(`${who ? 'outsider' : 'anon'} ${what}`);
  return reached;
}
/** 以访客（null）或登录账号的身份执行一条语句，有没有够到任何一行。 */
async function touches(who: Identity | null, sql: string): Promise<boolean> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${who ? 'authenticated' : 'anon'}`);
    const claims = who ? JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }) : '';
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [claims, who?.id ?? '']
    );
    return (await client.query(sql)).rows.length > 0;
  } catch (error) {
    // 42501：没有表权限，或行级安全拒绝
    if ((error as { code?: string }).code !== '42501') throw error;
    return false;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

beforeAll(async () => {
  pins = requireMemberGuards(await readInstallBaseline());
  db = await startTestDatabase({ name: 'install-window', install: false });
}, 180_000);
afterAll(() => db?.stop());

describe('首次安装', () => {
  it.each(platformScripts.first.map(script => [script]))(
    '安装命令在 %s 之后注入失败：以非 0 退出，写明是哪一份；库仍是空的，访客与登录账号在 public 里没有任何表可碰，产品迁移没有执行',
    async script => {
      const empty = await captureInstallSet(db.pool);
      const failed = await install({ ADMIN_INSTALL_FAIL_AFTER: script });
      expect(failed.code).toBe(1);
      expect(failed.stderr).toContain(`Injected failure after platform script ${script}`);
      expect(failed.stdout).not.toContain('Install set check passed');
      expect((await detectStartPoint(db.pool)).kind).toBe('empty');
      expect(await captureInstallSet(db.pool)).toEqual(empty);
      const { rows } = await db.pool.query(
        `SELECT c.oid::regclass::text AS left_behind FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
         UNION ALL SELECT nspname FROM pg_namespace WHERE nspname IN ('admin_private', 'rx_team')`
      );
      expect(rows).toEqual([]);
    },
    60_000
  );

  it('整次首次安装期间不停查：没有一次库里有团队，成员命令无从绕过守卫；装完团队 SQL 七个文件都在、核对通过', async () => {
    const seen = await watchMemberGuards(watched => installed('first', watched));
    expect(seen.checks).toBeGreaterThan(10);
    // 团队只由全部迁移之后的初始化建出，所以首次安装期间没有可守的：不是守卫都在，是没有要守的东西
    expect(seen).toMatchObject({ guardedChecks: 0, unguarded: new Set() });
    const baseline = await installSetBaseline({}, await readApplication(sampleApplication));
    const point = await detectStartPoint(db.pool, 'standalone', baseline);
    expect(point.kind).toBe('installed');
    expect(point.evidence).toContain(`team SQL ${teamScripts.length}/${teamScripts.length}`);
    expect(await verify()).toEqual([]);
  }, 180_000);
});

describe('已经有一个工作台的库', () => {
  beforeAll(async () => {
    await registerUsers(db, [admin, outsider]);
    await new CollaborationRepository(db.pool).initialize({
      ...workspace,
      name: '安装窗口',
      bootstrapKey: randomUUID(),
      admin,
      schema: assetSchema
    });
    for (const note of [sampleNote('first', scope), sampleNote('second', scope)])
      await db.pool.query(`INSERT INTO public.${sampleTable} (id, title, scope) VALUES ($1, $2, $3)`, [
        note.id,
        note.title,
        note.scope
      ]);
  });

  it('初始化建出的团队存着 Admin 的成员规则：最后一名管理员持六项权限，邀请只能授予五个角色预设', async () => {
    const { rows } = await db.pool.query(
      'SELECT team_id, last_admin_permissions, invitation_permission_sets FROM rx_team.teams'
    );
    expect(rows).toEqual([
      {
        team_id: workspace.teamId,
        last_admin_permissions: rolePresets.admin,
        invitation_permission_sets: roleIds.map(role => rolePresets[role])
      }
    ]);
    expect(await verify()).toEqual([]);
  });

  it('整次升级期间不停查：成员与邀请命令一直开着，Admin 的五个触发器、平台的邀请组合触发器、客户端碰不到 rx_team 与成员规则一次都没缺', async () => {
    const seen = await watchMemberGuards(watched => installed('upgrade', watched));
    expect(seen.checks).toBeGreaterThan(10);
    // 每一次查的时候命令都开着、库里都有团队：没有哪一次因为命令暂时关着而没查守卫
    expect(seen.guardedChecks).toBe(seen.checks);
    expect([...seen.unguarded]).toEqual([]);
    expect(await verify()).toEqual([]);
  }, 180_000);

  it.each([
    [
      '停用一个触发器',
      'ALTER TABLE rx_team.members DISABLE TRIGGER USER',
      'ALTER TABLE rx_team.members ENABLE TRIGGER USER',
      'is not enabled for ordinary sessions'
    ],
    [
      '让登录账号进得了 rx_team',
      'GRANT USAGE ON SCHEMA rx_team TO authenticated',
      'REVOKE USAGE ON SCHEMA rx_team FROM authenticated',
      'authenticated has USAGE on schema rx_team'
    ],
    [
      '改掉团队行上的成员规则',
      'UPDATE rx_team.teams SET invitation_permission_sets = NULL',
      `UPDATE rx_team.teams SET invitation_permission_sets = '${JSON.stringify(roleIds.map(role => rolePresets[role]))}'`,
      'invitations may grant any permission set'
    ]
  ])('这个轮询报得出缺口：%s，看见之后改回来', async (_, open, close, deviation) => {
    const seen = await watchMemberGuards(async watched => {
      await db.pool.query(open);
      try {
        await expect.poll(() => watched.unguarded.size, { timeout: 10_000 }).toBeGreaterThan(0);
      } finally {
        await db.pool.query(close);
      }
    });
    expect([...seen.unguarded].join('\n')).toContain(deviation);
    expect(await verify()).toEqual([]);
  });

  it('手工只执行平台升级的那一半：核对指出换掉的平台函数不是产品的版本；重走一遍安装命令之后核对通过', async () => {
    await runPlatformScripts(platformScripts.upgrade);
    const notProductVersion = ' is not the product migration version';
    expect((await verify()).filter(line => line.includes(notProductVersion))).toEqual([
      expect.stringContaining(`rx_caller_grants()${notProductVersion}`),
      expect.stringContaining(`rx_caller_buckets()${notProductVersion}`)
    ]);
    await installed('upgrade');
    expect(await verify()).toEqual([]);
  }, 180_000);

  it('误跑平台的系统表脚本：核对逐表指出行级安全被关掉；先跑生产权限脚本、再重走一遍安装命令，核对通过，数据与误操作之前相同，访客与非成员又读不到工作台的日志、改不了远端身份', async () => {
    const before = await digestWithoutLogTimes();
    expect(before.logs.filter(log => log.entity === sampleEntity && log.bucket === scope)).toHaveLength(2);
    expect(await outsideReach()).toEqual([]);

    await runPlatformScripts([platformScripts.first[0]]);
    expect(await verify()).toEqual(
      expect.arrayContaining(
        ['rx_change', 'rx_branch', 'rx_backend'].map(table => `row level security disabled on ${table}`)
      )
    );
    expect(await outsideReach()).toEqual([
      'anon reads workspace logs',
      'anon changes rx_backend',
      'outsider reads workspace logs',
      'outsider changes rx_backend'
    ]);

    await runPlatformScripts(['production/rx-change-grants.sql']);
    await installed('upgrade');
    expect(await verify()).toEqual([]);
    expect(await digestWithoutLogTimes()).toEqual(before);
    expect(await outsideReach()).toEqual([]);
  }, 180_000);
});
