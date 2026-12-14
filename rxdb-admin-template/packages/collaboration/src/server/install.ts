import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { productOverrides } from './install-check.js';
import { applyMigrations } from './migrate.js';

/**
 * Admin 的安装清单（ADMIN-US-281）：一个部署只有一种安装集，按固定顺序装——平台的日志同步 SQL 在前，产品迁移在后。
 *
 * - 平台 SQL 直接读仓库根 `docker/sql` 里的同一份文件，不复制；不装测试夹具（03）与任何 demo 的 SQL，也不用 `docker/init-db.sh`。
 * - 首次安装只面向空库：系统表、同步函数、工具函数与生产权限四份脚本放在同一个事务里，任一份失败整体回滚。系统表脚本末尾的整库授权
 *   与关掉日志表、分支表、远端身份表行级安全的那一段，由同一事务里随后的生产权限脚本收回，别的连接看不到这段宽松的状态。
 * - 已按本安装集装好的库走升级：平台的增量脚本、同步函数、工具函数与生产权限脚本同一个事务（平台的升级指引，不重跑系统表脚本）。
 *   平台脚本会把产品覆盖的三个函数（授权函数、分区函数与变更历史的编辑判定）换回平台默认，而平台默认的授权函数不核对邮箱验证、
 *   编辑判定把订单副本的变更历史交给用户：所以同一个事务在平台脚本之后按原样重建这三个函数与它们的执行权，提交之后的任何时刻
 *   都是产品的版本。之后紧接着全量重跑产品迁移。
 * - 只装了产品迁移的库、平台对象装到一半的库，以及 `public` 里有安装集之外的对象的库（别的应用、平台的测试夹具或 demo 的 SQL）
 *   一律停止并报告，不执行任何平台脚本（D-31：产品没有存量部署，从零重建）。
 *
 * 发布流水线、本地预演栈、本地开发环境、全栈用例的一次性栈、协作包的集成用例与基准脚本都经 {@link installAdmin} 安装；
 * 入口核对（`tests/install-entries.spec.ts`）不允许任何入口绕过它直接调用 `applyMigrations()`。
 */

/** 能执行 SQL 的单个连接（`pg.Client` 或连接池借出的连接）。安装要在同一个连接上开事务，不能传连接池。 */
export interface InstallConnection {
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
}

/** 平台的日志同步 SQL，路径相对仓库根的 `docker/sql`。 */
export const platformScripts = Object.freeze({
  /** 首次安装（空库）：四份脚本同一个事务。 */
  first: Object.freeze([
    '01-rxdb-system-tables.sql',
    '02-rxdb-sync-functions.sql',
    '04-rxdb-utils-functions.sql',
    'production/rxdb-change-grants.sql'
  ]),
  /** 升级（已按本安装集装好的库）：平台的升级指引，不重跑系统表脚本。 */
  upgrade: Object.freeze([
    'production/rxdb-sync-access-upgrade.sql',
    '02-rxdb-sync-functions.sql',
    '04-rxdb-utils-functions.sql',
    'production/rxdb-change-grants.sql'
  ])
});

/** 平台的系统表（01）：判定起点与安装集核对都按这六张。 */
export const platformTables = Object.freeze([
  'rxdb_change',
  'rxdb_branch',
  'rxdb_branch_owner',
  'rxdb_sync_entity',
  'rxdb_backend',
  'rxdb_change_history'
]);
/** 判定平台函数是否装齐用的标志函数：同步函数脚本（02）与工具函数脚本（04）各取三个只由它们定义的函数。 */
const platformMarkers = Object.freeze([
  'rxdb_log_change_trigger',
  'rxdb_enable_sync_for_table',
  'rxdb_pull_bucket_changes',
  'rxdb_existing_ids',
  'rxdb_mutations',
  'rxdb_caller_scopes'
]);
/** 生产权限脚本开着行级安全的平台表（01 末尾只给测试环境的那一段会把它们关掉）。 */
const guardedPlatformTables = Object.freeze(['rxdb_change', 'rxdb_branch', 'rxdb_backend']);

const isFile = async (file: string) => {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
};

/**
 * 平台 SQL 的目录（仓库根 `docker/sql`）：从本模块所在目录向上逐级查找，直接运行源码与运行编译产物都能找到同一个目录；
 * 找到文件系统根仍没有时抛错（模板脱离仓库单独分发时要先解决平台 SQL 的来源）。
 */
export async function platformSqlDirectory(
  from: string = path.dirname(fileURLToPath(import.meta.url))
): Promise<string> {
  for (let current = from; ; current = path.dirname(current)) {
    const candidate = path.join(current, 'docker', 'sql');
    if (await isFile(path.join(candidate, platformScripts.first[0]))) return candidate;
    if (path.dirname(current) === current)
      throw new Error(`Cannot find docker/sql/${platformScripts.first[0]} above ${from}`);
  }
}

/**
 * 库的起点：空库、已按本安装集装好、只装了产品迁移、平台对象装到一半，或 `public` 里已有安装集之外的对象（平台系统表脚本末尾的
 * 整库授权会落到它们上面；库里已经有平台对象时，升级还会把别的应用对授权函数与分区函数的覆盖换掉）。
 */
export type StartPointKind = 'empty' | 'installed' | 'product-only' | 'partial' | 'occupied';

/** 起点判定的结果：类型与判定依据（给运维看的逐条事实）。 */
export interface StartPoint {
  kind: StartPointKind;
  evidence: string[];
}

interface Inventory {
  admin: boolean;
  tables: string[];
  functions: string[];
  unguarded: string[];
  bucketPolicy: boolean;
  realtime: boolean;
  /** `public` 里不属于扩展、也不是平台系统表的对象（表、视图、序列与函数）。 */
  others: string[];
}

async function inventory(connection: InstallConnection): Promise<Inventory> {
  const quote = (names: readonly string[]) => names.map(name => `'${name}'`).join(', ');
  const { rows } = await connection.query(`
    SELECT
      pg_catalog.to_regnamespace('admin_private') IS NOT NULL AS admin,
      ARRAY(SELECT t FROM pg_catalog.unnest(ARRAY[${quote(platformTables)}]) AS t
        WHERE pg_catalog.to_regclass('public.' || t) IS NOT NULL ORDER BY 1) AS tables,
      ARRAY(SELECT DISTINCT p.proname::text FROM pg_catalog.pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (${quote(platformMarkers)}) ORDER BY 1) AS functions,
      ARRAY(SELECT c.relname::text FROM pg_catalog.pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN (${quote(guardedPlatformTables)})
          AND NOT c.relrowsecurity ORDER BY 1) AS unguarded,
      EXISTS (SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename = 'rxdb_change' AND policyname = 'rxdb_change_read_by_bucket') AS bucket_policy,
      pg_catalog.to_regclass('realtime.messages') IS NOT NULL AS realtime,
      ARRAY(
        SELECT c.relname::text FROM pg_catalog.pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'S', 'f')
          AND c.relname NOT IN (${quote(platformTables)}, 'rxdb_change_id_seq', 'rxdb_change_history_id_seq')
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
        UNION ALL
        SELECT p.proname::text || '()' FROM pg_catalog.pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 'rxdb\\_%' AND p.proname <> 'update_updated_at_column'
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
        ORDER BY 1
      ) AS others`);
  const row = rows[0] as {
    admin: boolean;
    tables: string[];
    functions: string[];
    unguarded: string[];
    bucket_policy: boolean;
    realtime: boolean;
    others: string[];
  };
  return {
    admin: row.admin,
    tables: row.tables,
    functions: row.functions,
    unguarded: row.unguarded,
    bucketPolicy: row.bucket_policy,
    realtime: row.realtime,
    others: row.others
  };
}

/** 起点判定依据里「装过产品迁移」的那一条。 */
const productEvidence = 'admin_private exists (product migrations installed)';

/**
 * 判定库的起点（AC#11）：空库走首次安装，已按本安装集装好的库走升级；只装了产品迁移的库、平台对象装到一半的库与 `public` 里
 * 有安装集之外的对象的库停止。还没有 `admin_private` 时，`public` 里除了平台对象不能有别的对象：首次安装的平台事务提交之后、
 * 产品迁移失败留下的库只有平台对象，照常接着装；按平台的整套初始化链（含测试夹具与 demo）装过的库、别的应用在用的库都停止。
 * 只读目录，不改库。
 */
export async function detectStartPoint(connection: InstallConnection): Promise<StartPoint> {
  const found = await inventory(connection);
  const missingTables = platformTables.filter(name => !found.tables.includes(name));
  const missingFunctions = platformMarkers.filter(name => !found.functions.includes(name));
  const evidence = [
    found.admin ? productEvidence : 'no admin_private',
    found.tables.length ? `platform tables ${found.tables.length}/${platformTables.length}` : 'no platform tables',
    found.functions.length ?
      `platform marker functions ${found.functions.length}/${platformMarkers.length}`
    : 'no platform functions'
  ];
  if (!found.admin && !found.tables.length && !found.functions.length) {
    if (!found.others.length) return { kind: 'empty', evidence };
    evidence.push(
      `public already has other objects: ${found.others.slice(0, 10).join(', ')}${found.others.length > 10 ? ', …' : ''}`
    );
    return { kind: 'occupied', evidence };
  }
  if (found.admin && !found.tables.length && !found.functions.length) return { kind: 'product-only', evidence };
  if (!found.admin && found.others.length) {
    evidence.push(
      `public has objects outside the install set: ${found.others.slice(0, 10).join(', ')}${found.others.length > 10 ? ', …' : ''}`
    );
    return { kind: 'occupied', evidence };
  }
  if (missingTables.length) evidence.push(`missing platform tables: ${missingTables.join(', ')}`);
  if (missingFunctions.length) evidence.push(`missing platform functions: ${missingFunctions.join(', ')}`);
  if (found.unguarded.length)
    evidence.push(
      `row level security disabled on: ${found.unguarded.join(', ')} (the production grants never ran, or the system tables script ran again)`
    );
  if (!found.bucketPolicy) evidence.push('rxdb_change has no bucket read policy (the production grants never ran)');
  const complete = !missingTables.length && !missingFunctions.length && !found.unguarded.length && found.bucketPolicy;
  return { kind: complete ? 'installed' : 'partial', evidence };
}

/** 起点不允许安装时抛出：带着判定依据与处置办法，库里没有任何变化。 */
export class InstallRefused extends Error {
  constructor(readonly startPoint: StartPoint) {
    const remedy =
      startPoint.kind === 'occupied' ?
        'public is not empty: it holds objects outside the Admin install set (another app, the platform test fixtures or demo SQL); the system tables script grants every table and sequence in public to anon and authenticated, and the upgrade replaces the caller functions; install into an empty Supabase project'
      : startPoint.kind === 'product-only' ?
        'This database only has the product migrations: the platform SQL is not added in place (the system tables script would grant on the existing Admin objects); rebuild from an empty database (D-31)'
      : 'The platform objects are half installed: the system tables script is not run again; rebuild from an empty database, or recover a database where the system tables script ran again by mistake in the handbook order (production grants first, then the product migrations, then compare the data)';
    super(
      `Install stopped: the start point is "${startPoint.kind}". Evidence: ${startPoint.evidence.join('; ')}. ${remedy}`
    );
    this.name = 'InstallRefused';
  }
}

/** 安装的选项。 */
export interface InstallOptions {
  /** 产品迁移目录，默认 `supabase/migrations`（测试夹具用临时目录）。 */
  migrations?: string;
  /** 平台 SQL 目录，默认仓库根 `docker/sql`。 */
  platform?: string;
  /** 夹具（AC#12）：执行完这份平台脚本之后注入失败，验证整个事务回滚、产品迁移不执行。 */
  failAfter?: string;
  log?: (line: string) => void;
}

/** 一次安装的结果。 */
export interface InstallReport {
  startPoint: StartPoint;
  mode: 'first' | 'upgrade';
  platform: string[];
  migrations: string[];
}

/** 注入的失败（AC#12）：与真实失败走同一条回滚路径，消息里标明是注入的。 */
export class InjectedInstallFailure extends Error {
  constructor(script: string) {
    super(`Injected failure after platform script ${script}`);
    this.name = 'InjectedInstallFailure';
  }
}

/** 产品覆盖的一个平台函数：只带参数类型的签名（`public.f(text, jsonb)`）、原样的定义语句与能执行它的角色（`PUBLIC` 照写）。 */
interface CarriedOverride {
  signature: string;
  definition: string;
  executors: string[];
}

/**
 * 读一个产品覆盖的函数的执行权：按访问控制列表里的顺序列出角色（`PUBLIC` 照写，角色名已按需加引号）。按原来的顺序重新授权，
 * 列表与升级之前逐字相同。
 */
const executorsSql = `
  ARRAY(SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END
    FROM pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner)))
      WITH ORDINALITY AS a(grantor, grantee, privilege_type, is_grantable, position)
    WHERE a.privilege_type = 'EXECUTE' ORDER BY a.position)`;
const overrideNames = productOverrides.map(signature => `'${signature.slice(0, signature.indexOf('('))}'`).join(', ');

/** 读出产品覆盖的三个函数现在的定义与执行权（升级事务里、平台脚本之前）。 */
async function readOverrides(connection: InstallConnection): Promise<CarriedOverride[]> {
  const { rows } = await connection.query(`
    SELECT pg_catalog.format('public.%I(%s)', p.proname, pg_catalog.oidvectortypes(p.proargtypes)) AS signature,
      pg_catalog.pg_get_functiondef(p.oid) AS definition, ${executorsSql} AS executors
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (${overrideNames})
    ORDER BY 1`);
  return rows.map(row => ({
    signature: String(row['signature']),
    definition: String(row['definition']),
    executors: row['executors'] as string[]
  }));
}

/** 平台脚本之后按原样重建产品覆盖的函数，执行权换回升级之前的那一份。 */
async function restoreOverrides(connection: InstallConnection, overrides: readonly CarriedOverride[]): Promise<void> {
  for (const override of overrides) {
    await connection.query(override.definition);
    const { rows } = await connection.query(`
      SELECT ${executorsSql} AS executors FROM pg_catalog.pg_proc p
      WHERE p.oid = '${override.signature.replaceAll("'", "''")}'::regprocedure`);
    const current = rows[0]['executors'] as string[];
    if (JSON.stringify(current) === JSON.stringify(override.executors)) continue;
    for (const role of current) await connection.query(`REVOKE EXECUTE ON FUNCTION ${override.signature} FROM ${role}`);
    for (const role of override.executors)
      await connection.query(`GRANT EXECUTE ON FUNCTION ${override.signature} TO ${role}`);
  }
}

/**
 * 在同一个事务里依次执行平台脚本：任一份失败（含注入的失败）整体回滚，库里没有任何平台对象。`carryOverrides` 为 true 时
 * （升级已装过产品迁移的库）先读出产品覆盖的三个函数，平台脚本之后在同一个事务里按原样重建。
 */
async function runPlatform(
  connection: InstallConnection,
  scripts: readonly string[],
  options: InstallOptions,
  carryOverrides: boolean
): Promise<{ scripts: string[]; carried: string[] }> {
  const directory = options.platform ?? (await platformSqlDirectory());
  const bodies = await Promise.all(scripts.map(script => readFile(path.join(directory, script), 'utf8')));
  await connection.query('BEGIN');
  try {
    const overrides = carryOverrides ? await readOverrides(connection) : [];
    for (const [index, script] of scripts.entries()) {
      await connection.query(bodies[index]);
      if (options.failAfter === script) throw new InjectedInstallFailure(script);
    }
    await restoreOverrides(connection, overrides);
    await connection.query('COMMIT');
    return { scripts: [...scripts], carried: overrides.map(override => override.signature) };
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  }
}

/**
 * 按安装清单安装或升级（AC#1、AC#5、AC#11、AC#12）：先判定起点，空库走首次安装，已装好的库走升级，其余停止；
 * 平台脚本同一个事务，提交之后再全量执行产品迁移（每个迁移文件自带事务，不能再包一层）。
 * 生产权限脚本在 Realtime 的消息表上建频道策略，所以要等 Realtime 建好 `realtime.messages` 之后才能安装。
 *
 * @param connection - 迁移所有者（Supabase 的 postgres 角色）的单个连接
 * @returns 起点、模式、执行的平台脚本与产品迁移
 * @throws InstallRefused 起点是只装了产品迁移或平台对象装到一半
 */
export async function installAdmin(
  connection: InstallConnection,
  options: InstallOptions = {}
): Promise<InstallReport> {
  const log = options.log ?? (() => undefined);
  const startPoint = await detectStartPoint(connection);
  log(`start point: ${startPoint.kind} (${startPoint.evidence.join('; ')})`);
  if (startPoint.kind !== 'empty' && startPoint.kind !== 'installed') throw new InstallRefused(startPoint);
  const { realtime } = await inventory(connection);
  if (!realtime)
    throw new Error(
      'Realtime has not created realtime.messages yet: the production grants add channel policies on it, install once Realtime is ready'
    );
  const mode = startPoint.kind === 'empty' ? 'first' : 'upgrade';
  // 升级一个装过产品迁移的库：产品覆盖的三个函数随平台脚本同一个事务按原样重建
  const carry = mode === 'upgrade' && startPoint.evidence.includes(productEvidence);
  const platform = await runPlatform(connection, platformScripts[mode], options, carry);
  log(
    `platform SQL (${mode === 'first' ? 'first install' : 'upgrade'}, one transaction): ${platform.scripts.join(', ')}` +
      (platform.carried.length ?
        `; product overrides kept in the same transaction: ${platform.carried.join(', ')}`
      : '')
  );
  const migrations = await applyMigrations(connection, options.migrations);
  log(`product migrations: ${migrations.length} files`);
  return { startPoint, mode, platform: platform.scripts, migrations };
}

/**
 * 在已按本安装集装好的库上只重跑产品迁移（迁移幂等的用例与逐文件重跑的夹具用）：起点不是「已装好」时拒绝，
 * 所以不能用它在空库或只装了产品迁移的库上绕过安装清单。
 */
export async function rerunProductMigrations(connection: InstallConnection, directory?: string): Promise<string[]> {
  const startPoint = await detectStartPoint(connection);
  if (startPoint.kind !== 'installed') throw new InstallRefused(startPoint);
  return applyMigrations(connection, directory);
}
