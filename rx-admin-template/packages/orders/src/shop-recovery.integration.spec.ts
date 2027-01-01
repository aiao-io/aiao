import {
  CollaborationRepository,
  installAdmin,
  platformSqlDirectory,
  teamScripts,
  teamSqlDirectory,
  verifyInstallSet,
  type SingleConnection
} from '@aiao/rx-collaboration/server';
import {
  assetSchema,
  registerUsers,
  startTestDatabase,
  type Identity,
  type TestDatabase
} from '@aiao/rx-collaboration/testing/server';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shopRoot } from './shop.testing.js';

/**
 * ADMIN-US-281 AC#5、AC#6 与 ADMIN-US-290 AC#2 带着商城的那一半：装了商城、有真实订单的库只做了一半的平台升级、误跑了平台的系统表脚本，
 * 或直接重跑、篡改了团队 SQL，照部署手册恢复之后，安装集核对通过，订单的日志与数据都与误操作之前相同，访客与非成员够不着。协作包自己的那一半（示例应用、经部署命令）在协作包的
 * `install-window.integration.spec.ts`。
 */
let db: TestDatabase;

const person = (name: string): Identity => ({ id: randomUUID(), email: `${name}@example.test`, verified: true });
const admin = person('recovery-admin');
const outsider = person('recovery-outsider');
const workspace = { teamId: randomUUID(), appId: 'assets' };
const partition = `team:${workspace.teamId}:app:${workspace.appId}`;
const withShop = { application: shopRoot };
const verify = () => verifyInstallSet(db.pool, withShop);
const notProductVersion = ' is not the product migration version';

/** 在单独一个连接上执行一段工作，用完销毁这个连接：中途失败时它停在中止的事务里，不能还给连接池。 */
async function alone<T>(work: (client: SingleConnection) => Promise<T>) {
  const client = await db.pool.connect();
  try {
    return await work(client);
  } finally {
    client.release(true);
  }
}
/** 在一个事务里直接执行几份平台脚本，不经安装步骤。 */
async function runPlatformScripts(...scripts: string[]) {
  const directory = await platformSqlDirectory();
  const bodies = await Promise.all(scripts.map(script => readFile(join(directory, script), 'utf8')));
  await alone(client => client.query(['BEGIN;', ...bodies, 'COMMIT;'].join('\n')));
}
/** 直接执行几份团队 SQL，不经安装步骤：每份自带事务。 */
async function runTeamScripts(...scripts: string[]) {
  const directory = await teamSqlDirectory();
  for (const script of scripts) await db.pool.query(await readFile(join(directory, script), 'utf8'));
}
/** 授权函数此刻的样子：OID、定义与执行权。 */
const grantsFunction = async () =>
  (
    await db.pool.query(
      `SELECT p.oid::int AS oid, pg_get_functiondef(p.oid) AS definition, p.proacl::text AS acl
       FROM pg_proc p WHERE p.oid = 'public.rx_caller_grants()'::regprocedure`
    )
  ).rows;
/** 重走一遍安装步骤，带着商城。 */
async function reinstall() {
  const report = await alone(client => installAdmin(client, withShop));
  expect(report.mode).toBe('upgrade');
}
/** 以访客（null）或登录账号的身份执行一条语句，提交或回滚，返回读到的行。 */
async function asCaller(who: Identity | null, end: 'COMMIT' | 'ROLLBACK', sql: string, values: unknown[] = []) {
  const claims = who ? JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }) : '';
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${who ? 'authenticated' : 'anon'}`);
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [claims, who?.id ?? '']
    );
    const { rows } = await client.query(sql, values);
    await client.query(end);
    return rows;
  } finally {
    client.release(true);
  }
}
/** 语句被数据库按权限拒绝（42501：没有表权限，或行级安全拒绝）时当作读到 0 行，别的错误原样抛出。 */
const orDenied = (rows: Promise<unknown[]>) =>
  rows.catch((error: { code?: string }) => {
    if (error.code !== '42501') throw error;
    return [];
  });
/** 访客与登录的非成员此刻够得着什么：这个工作台的日志、订单，远端身份。看完回滚。 */
async function outsideReach(): Promise<string[]> {
  const probes = {
    logs: `SELECT id FROM public.rx_change WHERE bucket = '${partition}'`,
    orders: 'SELECT id FROM public.admin_orders',
    backend: 'UPDATE public.rx_backend SET id = gen_random_uuid() RETURNING id'
  };
  const reached: string[] = [];
  for (const who of [null, outsider])
    for (const [what, sql] of Object.entries(probes))
      if ((await orDenied(asCaller(who, 'ROLLBACK', sql))).length) reached.push(`${who ? 'outsider' : 'anon'} ${what}`);
  return reached;
}
/** 每张表的行数与内容摘要（含时间戳）；日志行不计更新时间，系统表脚本自己会把分区日志整批更新一遍。 */
async function dataDigest(): Promise<Record<string, string>> {
  const { rows: tables } = await db.pool.query<{ name: string }>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p') AND n.nspname IN ('public', 'admin_private', 'rx_team') ORDER BY 1`
  );
  const digest: Record<string, string> = {};
  for (const { name } of tables) {
    const row = name === 'public.rx_change' ? "(to_jsonb(t) - 'updatedAt')::text" : 't::text';
    const { rows } = await db.pool.query<{ digest: string }>(
      `SELECT count(*) || ':' || coalesce(md5(string_agg(${row}, ',' ORDER BY ${row})), '') AS digest FROM ${name} t`
    );
    digest[name] = rows[0].digest;
  }
  return digest;
}

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-shop-recovery', installOptions: withShop });
  await registerUsers(db, [admin, outsider]);
  await new CollaborationRepository(db.pool).initialize({
    ...workspace,
    name: 'recovery',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  });
}, 180_000);
afterAll(() => db?.stop());

describe('装了商城的库出错之后重走安装步骤', () => {
  const order = { id: randomUUID(), number: 'RECOVERY-1', amount: 25 };
  /** 出错之前的数据。 */
  let before: Record<string, string>;

  beforeAll(async () => {
    const items = [{ id: randomUUID(), name: '误跑恢复', unitPrice: 25, quantity: 1 }];
    const command = { key: randomUUID(), initiator: admin.id, ...workspace, type: 'create', order, items };
    const [{ receipt }] = await asCaller(admin, 'COMMIT', 'SELECT public.admin_order_command($1::jsonb) AS receipt', [
      JSON.stringify(command)
    ]);
    expect(receipt).toMatchObject({ status: 'applied' });
    // 订单与订单项各写一条这个工作台分区的日志：下面比的是真的日志，不是两张空表
    const { rows } = await db.pool.query('SELECT entity FROM public.rx_change WHERE bucket = $1', [partition]);
    expect(rows).toHaveLength(2);
    before = await dataDigest();
    expect(await verify()).toEqual([]);
    expect(await outsideReach()).toEqual([]);
  });

  it('平台升级只做了一半：核对指出授权、分区与变更历史的编辑判定三个函数都不是产品的版本；重走安装步骤之后核对通过，数据没变', async () => {
    // 平台升级指引里的五份，与安装步骤的升级执行的相同
    await runPlatformScripts(
      'production/rx-sync-access-upgrade.sql',
      '02-rx-sync-functions.sql',
      '04-rx-utils-functions.sql',
      'production/rx-change-log-rebuild.sql',
      'production/rx-change-grants.sql'
    );
    expect((await verify()).filter(line => line.includes(notProductVersion))).toEqual([
      expect.stringContaining(`rx_caller_grants()${notProductVersion}`),
      expect.stringContaining(`rx_caller_buckets()${notProductVersion}`),
      expect.stringMatching(/^rx_caller_can_edit\(.*\) is not the product migration version/)
    ]);
    await reinstall();
    expect(await verify()).toEqual([]);
    expect(await dataDigest()).toEqual(before);
  }, 180_000);

  it('直接重跑团队 SQL：授权函数不变，核对只指出平台的邀请预览又没有准入了；再装平台默认的授权函数，核对也报出；重走安装步骤之后两个都恢复，数据没变', async () => {
    const grants = await grantsFunction();
    await runTeamScripts(...teamScripts);
    expect(await grantsFunction()).toEqual(grants);
    expect(await verify()).toEqual([expect.stringMatching(/^rx_team_invitation_preview\(.*\) is not the product/)]);
    await runTeamScripts('sql/08-default-grants.sql');
    expect(await verify()).toContainEqual(expect.stringContaining(`rx_caller_grants()${notProductVersion}`));
    await reinstall();
    expect(await grantsFunction()).toEqual(grants);
    expect(await verify()).toEqual([]);
    expect(await dataDigest()).toEqual(before);
  }, 180_000);

  it('误跑系统表脚本：核对逐表指出行级安全被关掉；按手册恢复之后核对通过，订单、日志与其余数据都没变，访客与非成员读不到订单与日志、改不了远端身份', async () => {
    await runPlatformScripts('01-rx-system-tables.sql');
    expect(await verify()).toEqual(
      expect.arrayContaining(
        ['rx_change', 'rx_branch', 'rx_backend'].map(table => `row level security disabled on ${table}`)
      )
    );
    expect(await outsideReach()).toEqual(['anon logs', 'anon backend', 'outsider logs', 'outsider backend']);

    await runPlatformScripts('production/rx-change-grants.sql');
    await reinstall();
    expect(await verify()).toEqual([]);
    expect(await dataDigest()).toEqual(before);
    expect(await outsideReach()).toEqual([]);
    expect(await asCaller(admin, 'ROLLBACK', 'SELECT id FROM public.admin_orders')).toEqual([{ id: order.id }]);
  }, 180_000);
});
