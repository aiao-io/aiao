import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';
import { installAdmin, rerunProductMigrations, type InstallOptions, type InstallReport } from './install.js';
import { installRealtime } from './realtime-fixture.js';

/**
 * 协作包集成用例与基准脚本共用的临时库（ADMIN-US-281 AC#13）：起一个裸的 `supabase/postgres` 容器，补上 Supabase 服务在真实项目里
 * 才会建出的两样东西（Realtime 的消息表与函数、GoTrue 维护的邮箱验证列），再经安装清单安装：平台的日志同步 SQL 在前、产品迁移在后。
 * 没有任何集成用例绕过安装清单只装产品迁移（入口核对见 `tests/install-entries.spec.ts`）。
 */
const run = promisify(execFile);

/** 与 Supabase 项目同一个镜像：业务库的扩展、角色与默认权限都与托管环境一致。 */
export const postgresImage = 'supabase/postgres:17.6.1.136';

/** 连接参数（不含用户）。 */
export interface TestConnection {
  host: string;
  port: number;
  password: string;
  database: string;
  connectionTimeoutMillis: number;
}

/** 一个临时库。 */
export interface TestDatabase {
  container: string;
  connection: TestConnection;
  /** 迁移所有者（Supabase 的 postgres 角色）的连接池。 */
  pool: pg.Pool;
  /** 安装的结果；`install: false` 时为 null。 */
  install: InstallReport | null;
  /** 以超级用户（supabase_admin）执行一段工作：夹具改认证服务的表、模拟误授权等。 */
  asSuperuser: <T>(work: (client: pg.Client) => Promise<T>) => Promise<T>;
  /** 停掉并删除容器。 */
  stop: () => Promise<void>;
}

/** 起库的选项。 */
export interface TestDatabaseOptions {
  /** 容器名前缀，便于在 `docker ps` 里认出是哪个用例。 */
  name: string;
  /** 连接池大小，默认 6。 */
  poolSize?: number;
  /** 是否经安装清单安装，默认 true；起点判定与注入失败的用例传 false，自己装。 */
  install?: boolean;
  /** 传给 {@link installAdmin} 的选项。 */
  installOptions?: InstallOptions;
}

/** 在连接池借出的单个连接上执行安装（安装要在同一个连接上开事务）。 */
export async function installOn(pool: pg.Pool, options?: InstallOptions): Promise<InstallReport> {
  const client = await pool.connect();
  // 与 rerunProductMigrationsOn 同理：安装失败时连接可能停在中止的事务里，销毁、不还给连接池
  let failed = true;
  try {
    const report = await installAdmin(client, options);
    failed = false;
    return report;
  } finally {
    client.release(failed);
  }
}

/**
 * 在连接池借出的单个连接上只重跑产品迁移（{@link rerunProductMigrations}：团队 SQL 每个文件的「原文、收回、提交」三条消息要落在
 * 同一个连接上）。失败时销毁这个连接、不还给连接池：失败的迁移文件停在自己的 `BEGIN;` 之后，连接留在中止的事务里。
 */
export async function rerunProductMigrationsOn(
  pool: pg.Pool,
  directory?: string,
  application?: string
): Promise<string[]> {
  const client = await pool.connect();
  let failed = true;
  try {
    const applied = await rerunProductMigrations(client, directory, application);
    failed = false;
    return applied;
  } finally {
    client.release(failed);
  }
}

/** 等库接受连接。 */
async function ready(pool: pg.Pool, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
}

/** 起一个临时库并（默认）经安装清单安装。 */
export async function startTestDatabase(options: TestDatabaseOptions): Promise<TestDatabase> {
  const container = `${options.name}-${randomUUID()}`;
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    postgresImage
  ]);
  const stop = async () => {
    await run('docker', ['rm', '-f', container]).catch(() => undefined);
  };
  try {
    const { stdout } = await run('docker', ['port', container, '5432']);
    const connection: TestConnection = {
      host: '127.0.0.1',
      port: Number(stdout.trim().split(':').at(-1)),
      password,
      database: 'postgres',
      connectionTimeoutMillis: 2000
    };
    const pool = new pg.Pool({ ...connection, user: 'postgres', max: options.poolSize ?? 6 });
    pool.on('error', () => undefined);
    await ready(pool, 45000);
    const asSuperuser = async <T>(work: (client: pg.Client) => Promise<T>): Promise<T> => {
      const client = new pg.Client({ ...connection, user: 'supabase_admin' });
      await client.connect();
      try {
        return await work(client);
      } finally {
        await client.end();
      }
    };
    await asSuperuser(async client => {
      await installRealtime(client);
      // GoTrue 维护的邮箱验证列：裸镜像的 auth.users 没有它，授权函数与读取判定按它认成员
      await client.query('ALTER TABLE auth.users ADD COLUMN IF NOT EXISTS email_confirmed_at timestamptz');
    });
    const install = options.install === false ? null : await installOn(pool, options.installOptions);
    return {
      container,
      connection,
      pool,
      install,
      asSuperuser,
      stop: async () => {
        await pool.end().catch(() => undefined);
        await stop();
      }
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

/** 一个登录账号在认证服务里的用户行。 */
export interface TestUser {
  id: string;
  email: string;
  verified: boolean;
}

/**
 * 在认证服务的用户表里登记账号（幂等）：授权函数与读取判定只认邮箱已验证的成员，
 * 临时库没有 GoTrue，用例里的成员要先有用户行。`verified` 为 false 的账号邮箱未验证。
 */
export async function registerUsers(
  database: Pick<TestDatabase, 'asSuperuser'>,
  users: readonly TestUser[]
): Promise<void> {
  if (!users.length) return;
  await database.asSuperuser(async client => {
    for (const user of users)
      await client.query(
        `INSERT INTO auth.users (id, email, email_confirmed_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END)
         ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, email_confirmed_at = EXCLUDED.email_confirmed_at`,
        [user.id, user.email, user.verified]
      );
  });
}
