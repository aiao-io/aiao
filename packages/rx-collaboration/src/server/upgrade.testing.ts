import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import type { Identity } from '../model.js';
import { asCaller } from './as-caller.testing.js';
import { overridesOf, type ContentChange } from './install-digest.testing.js';
import { installAdmin, type InstallConnection, type InstallOptions, type InstallReport } from './install.js';
import type { TestUser } from './test-database.testing.js';

/** 升级的集成用例共用的写法：执行平台脚本、在安装途中停一下，按分区拉取再与业务表比。示例应用的用例用它，应用自己的升级用例经 `./testing/server` 用。 */

/** 一个目录下的几份平台脚本，按给出的次序。 */
export const scriptsIn = (directory: string, scripts: readonly string[]): Promise<string[]> =>
  Promise.all(scripts.map(script => readFile(path.join(directory, script), 'utf8')));

/** 手工升级、退回时的做法：几份脚本依次放进同一个事务，语句时限关掉。 */
export async function inOneTransaction(pool: pg.Pool, scripts: readonly string[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(['BEGIN; SET LOCAL statement_timeout = 0;', ...scripts, 'COMMIT;'].join('\n'));
  } finally {
    client.release(true);
  }
}

/** 同一条连接，执行完 `stops` 里的语句之后停一下：先等那件事办完，再往下执行。 */
export const stoppingAfter = (
  client: pg.PoolClient,
  stops: ReadonlyMap<string, () => Promise<void>>
): InstallConnection => ({
  query: async (sql: string) => {
    const result = await client.query(sql);
    await stops.get(sql)?.();
    return result;
  }
});

/**
 * 安装一次，另看平台事务提交的那一刻：团队 SQL 与各份迁移都还没有重跑，平台脚本换回的默认这时要已经换回协作包与应用的版本。
 *
 * @returns 安装的结果，与那一刻三个可以换掉的平台函数（{@link overridesOf}）
 */
export async function installWatchingOverrides(
  pool: pg.Pool,
  options: InstallOptions
): Promise<{ report: InstallReport; committed: Awaited<ReturnType<typeof overridesOf>> }> {
  const client = await pool.connect();
  const seen: Awaited<ReturnType<typeof overridesOf>>[] = [];
  const stops = new Map([['COMMIT', async () => void seen.push(await overridesOf(client))]]);
  try {
    const report = await installAdmin(stoppingAfter(client, stops), options);
    return { report, committed: seen[0] };
  } finally {
    client.release(true);
  }
}

/**
 * 照部署手册的次序，在一个事务里把平台 SQL 换回旧版：旧版的 02、04、产品与应用的三个覆盖、`extra`、旧版的权限脚本。旧版的权限脚本把授权函数
 * 授给了访客，跑完收回。
 *
 * @param pool - 迁移所有者的连接池
 * @param platform - 旧版平台 SQL 的目录
 * @param extra - 另外执行的语句，如这一版的退回脚本
 */
export async function backToPlatform(pool: pg.Pool, platform: string, extra: readonly string[] = []): Promise<void> {
  const [sync, utils, grants] = await scriptsIn(platform, [
    '02-rx-sync-functions.sql',
    '04-rx-utils-functions.sql',
    'production/rx-change-grants.sql'
  ]);
  const overrides = (await overridesOf(pool)).map(({ definition }) => `${definition};`);
  const revoke = 'REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC, anon;';
  await inOneTransaction(pool, [sync, utils, ...overrides, ...extra, grants, revoke]);
}

/** v0.0.33 及以前装的库升到这一版，原来就有的行一行不变，只多出服务端写日志要用的四张表与一列。 */
export const serverLogUpgrade: ContentChange = {
  tables: ['rx_change_before_rebuild', 'rx_change_pending', 'rx_push_client', 'rx_push_receipt'],
  columns: { rx_change: ['columnTimes'] },
  rows: {}
};

/** 一个邮箱已验证的登录账号。 */
export const person = (name: string): Identity & TestUser => ({
  id: randomUUID(),
  email: `${name}@example.test`,
  verified: true
});

/** 一张表（可以带条件）有几行。 */
export const countOf = async (pool: pg.Pool, table: string): Promise<number> =>
  Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

/** 访客写得了，或者没开行级安全、访客读得到的平台表。 */
export const openPlatformTables = async (pool: pg.Pool): Promise<string[]> =>
  (
    await pool.query<{ name: string }>(
      `SELECT relname AS name FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname LIKE 'rx\\_%'
         AND (has_table_privilege('anon', oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
           OR (NOT relrowsecurity AND has_table_privilege('anon', oid, 'SELECT')))
       ORDER BY 1`
    )
  ).rows.map(({ name }) => name);

/** 一台设备手里的一个分区：行标识 → 整行，和拉到了哪一条日志。 */
export interface Held {
  readonly rows: Record<string, unknown>;
  readonly since: number;
}

/** 一个分区：实体、表、分区键，和由谁来拉。 */
export interface Partition {
  readonly entity: string;
  readonly table: string;
  readonly bucket: string;
  readonly reader: Identity;
}

/** 按区拉取：从手里的日志编号往后，逐条照做到手里的这一份上。 */
export async function pull(
  pool: pg.Pool,
  { entity, bucket, reader }: Partition,
  held: Held = { rows: {}, since: 0 }
): Promise<Held> {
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
export const inLogTimes = (rows: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(rows).map(([id, row]) => [
      id,
      Object.fromEntries(Object.entries(row as Record<string, unknown>).map(([name, value]) => [name, logTime(value)]))
    ])
  );

/** 业务表里这个分区的行：行标识 → 整行。时间列按日志的写法给，才能跟拉到的逐字比。 */
export async function storedIn(pool: pg.Pool, { table, bucket }: Partition): Promise<Record<string, unknown>> {
  const { rows } = await pool.query<{ id: string; row: unknown }>(
    `SELECT id::text, to_jsonb(t) AS row FROM public.${table} t WHERE rx_bucket = $1`,
    [bucket]
  );
  return inLogTimes(Object.fromEntries(rows.map(({ id, row }) => [id, row])));
}
