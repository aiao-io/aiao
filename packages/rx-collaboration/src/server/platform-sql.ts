import type { InstallConnection, InstallMode } from './install.js';

/**
 * 平台的日志同步 SQL（仓库根的 `docker/sql`）在安装清单里的登记（ADMIN-US-281、平台 US-250）：首次安装与升级各执行哪几份脚本、它们建哪些表，
 * 以及怎么从库里看出平台 SQL 装齐没有、是不是这一版。起点判定（`install.ts`）与安装集核对（`install-check.ts`）读同一份，所以单独成
 * 一个模块，两边不必互相导入。
 */

/** 平台的日志同步 SQL，路径相对仓库根的 `docker/sql`。 */
export const platformScripts = Object.freeze({
  /** 首次安装（空库）：四份脚本同一个事务。 */
  first: Object.freeze([
    '01-rx-system-tables.sql',
    '02-rx-sync-functions.sql',
    '04-rx-utils-functions.sql',
    'production/rx-change-grants.sql'
  ]),
  /**
   * 升级（已按本安装集装好的库，平台是哪一版都行）：平台的升级指引，同一个事务，不重跑系统表脚本。日志还没有照业务表重做过时，重做日志那一份
   * 做一次；做过之后再执行，它把日志跟业务表核对一遍，对得上就什么都不动。权限脚本总在最后：前面几份新建、重建的对象要由它收回客户端的权限。
   */
  upgrade: Object.freeze([
    'production/rx-sync-access-upgrade.sql',
    '02-rx-sync-functions.sql',
    '04-rx-utils-functions.sql',
    'production/rx-change-log-rebuild.sql',
    'production/rx-change-grants.sql'
  ])
});
/** 平台默认的分区函数在 02 里，授权函数与编辑判定在这一份里：升级执行到这里，三个都换回了平台默认的版本，先把产品的版本换回来，再往下做。 */
export const callerFunctionsScript = '04-rx-utils-functions.sql';

/** 平台的系统表里，哪一版都有的六张：起点判定按它们认平台装没装齐。 */
const basePlatformTables = Object.freeze([
  'rx_change',
  'rx_branch',
  'rx_branch_owner',
  'rx_sync_entity',
  'rx_backend',
  'rx_change_history'
]);
/** 推送日志由服务端写的这一版加的三张：推送里收集的行变化、推送回执、客户端编号归属。更早的版本由升级补上。 */
const pushLogTables = Object.freeze(['rx_change_pending', 'rx_push_receipt', 'rx_push_client']);
/** 换下来的旧日志存在这张表里（首次安装时建成空的）：它在，就是日志已经照业务表重做过。 */
const rebuiltTable = 'rx_change_before_rebuild';
/** 平台的系统表（01）。 */
export const platformTables = Object.freeze([...basePlatformTables, ...pushLogTables, rebuiltTable]);
/** 平台的系统表带的序列。 */
export const platformSequences = Object.freeze([
  'rx_change_id_seq',
  'rx_change_history_id_seq',
  'rx_change_pending_seq_seq'
]);
/** 判定平台函数是否装齐用的标志函数：同步函数脚本（02）与工具函数脚本（04）各取三个只由它们定义的函数。 */
export const platformMarkers = Object.freeze([
  'rx_log_change_trigger',
  'rx_enable_sync_for_table',
  'rx_pull_bucket_changes',
  'rx_existing_ids',
  'rx_mutations',
  'rx_caller_scopes'
]);
/** 生产权限脚本开着行级安全的平台表（01 末尾只给测试环境的那一段会把它们关掉）。 */
const guardedPlatformTables = Object.freeze(['rx_change', 'rx_branch', 'rx_backend']);
/**
 * 认这一版的函数脚本用的记号：02 写在同步触发器函数里，04 写在它声明的协议里（`rx_server_protocol()` 的 `changeWriter` 与 `pushLog`）。
 * 读函数的源码而不调用它：旧版的库里没有这两项，平台没装的库里连函数都没有。
 */
export const platformVersionMarkers = Object.freeze([
  { script: '02-rx-sync-functions.sql', name: 'rx_log_change_trigger', marker: 'rx:change-writer=1' },
  { script: callerFunctionsScript, name: 'rx_server_protocol', marker: "'pushLog'" }
]);

/** 库里平台 SQL 的现状（{@link platformStateColumns} 读出的那几列）。 */
export interface PlatformState {
  /** 在的系统表（{@link platformTables} 里的）。 */
  readonly tables: readonly string[];
  /** 在的标志函数（{@link platformMarkers} 里的）。 */
  readonly functions: readonly string[];
  /** 该开着行级安全、却关着的表。 */
  readonly unguarded: readonly string[];
  /** 日志表上有按区读取的策略。 */
  readonly bucketPolicy: boolean;
  /** 函数还是更早一版的脚本（{@link platformVersionMarkers} 里的）。 */
  readonly outdated: readonly string[];
}

/** 写成 SQL 的字符串字面量，逗号隔开。 */
const quoted = (names: readonly string[]) => names.map(name => `'${name.replaceAll("'", "''")}'`).join(', ');

/** 读平台 SQL 现状的那几列（{@link PlatformState}）：只查目录。 */
export const platformStateColumns = `
      ARRAY(SELECT t FROM pg_catalog.unnest(ARRAY[${quoted(platformTables)}]) AS t
        WHERE pg_catalog.to_regclass('public.' || t) IS NOT NULL ORDER BY 1) AS tables,
      ARRAY(SELECT DISTINCT p.proname::text FROM pg_catalog.pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (${quoted(platformMarkers)}) ORDER BY 1) AS functions,
      ARRAY(SELECT c.relname::text FROM pg_catalog.pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN (${quoted(guardedPlatformTables)})
          AND NOT c.relrowsecurity ORDER BY 1) AS unguarded,
      EXISTS (SELECT 1 FROM pg_catalog.pg_policies
        WHERE schemaname = 'public' AND tablename = 'rx_change' AND policyname = 'rx_change_read_by_bucket') AS bucket_policy,
      ARRAY(SELECT m.script FROM (VALUES ${platformVersionMarkers
        .map(({ script, name, marker }) => `(${quoted([script, name, marker])})`)
        .join(', ')}) AS m(script, name, marker)
        WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname = m.name AND pg_catalog.strpos(p.prosrc, m.marker) > 0) ORDER BY 1) AS outdated`;

/** 把 {@link platformStateColumns} 读出的一行写成 {@link PlatformState}。 */
export function platformState(row: Record<string, unknown>): PlatformState {
  return {
    tables: row['tables'] as string[],
    functions: row['functions'] as string[],
    unguarded: row['unguarded'] as string[],
    bucketPolicy: row['bucket_policy'] as boolean,
    outdated: row['outdated'] as string[]
  };
}

/** 单独读一次平台 SQL 的现状。 */
export async function readPlatformState(connection: InstallConnection): Promise<PlatformState> {
  const { rows } = await connection.query(`SELECT ${platformStateColumns}`);
  return platformState(rows[0]);
}

/** 平台 SQL 还缺哪些对象（六张旧的系统表、标志函数），逐条写成判定依据；都在时为空，不管是哪一版。 */
function platformGaps(found: PlatformState): string[] {
  const missingTables = basePlatformTables.filter(name => !found.tables.includes(name));
  const missingFunctions = platformMarkers.filter(name => !found.functions.includes(name));
  const gaps: string[] = [];
  if (missingTables.length) gaps.push(`missing platform tables: ${missingTables.join(', ')}`);
  if (missingFunctions.length) gaps.push(`missing platform functions: ${missingFunctions.join(', ')}`);
  return gaps;
}

/** 平台的表对客户端敞着（行级安全关着、没有读取策略），逐条写成判定依据；生产权限脚本跑在最后的库为空。 */
function platformExposure(found: PlatformState): string[] {
  const open: string[] = [];
  if (found.unguarded.length)
    open.push(
      `row level security disabled on: ${found.unguarded.join(', ')} (the production grants never ran, or the system tables script ran again)`
    );
  if (!found.bucketPolicy) open.push('rx_change has no bucket read policy (the production grants never ran)');
  return open;
}

/** 平台 SQL 比这一版旧在哪里，逐条写成判定依据；是这一版时为空。这一版加的表只有一部分、重做日志那一步漏了，也算旧：升级脚本自己补得齐。 */
function platformLag(found: PlatformState): string[] {
  const missing = pushLogTables.filter(name => !found.tables.includes(name));
  const lag: string[] = [];
  if (missing.length) lag.push(`missing platform tables of this version: ${missing.join(', ')}`);
  if (found.outdated.length) lag.push(`platform functions from an older version of: ${found.outdated.join(', ')}`);
  if (!found.tables.includes(rebuiltTable))
    lag.push(`the change log has not been rebuilt from the tables yet (no ${rebuiltTable})`);
  return lag;
}

/** 平台 SQL 的判定：没装齐（`incomplete`）、旧版（`outdated`）或就是这一版（`current`），和逐条的依据。 */
export interface PlatformVerdict {
  readonly kind: 'incomplete' | 'outdated' | 'current';
  readonly evidence: readonly string[];
}

/**
 * 判定平台 SQL 装齐没有、是不是这一版，起点判定与安装集核对都按它。
 *
 * @remarks
 * 对象都在、只是对客户端敞着的（误跑过系统表脚本，或者权限脚本没跑过）要看版本：旧版的照样升级，升级的最后一份就是权限脚本，敞着的一并收回；
 * 这一版的算没装齐，要部署方先跑权限脚本，再核对业务表的权限与数据。
 *
 * @param found - 库里平台 SQL 的现状
 * @returns 判定与依据；对客户端敞着的旧版，依据里两样都有
 */
export function platformVerdict(found: PlatformState): PlatformVerdict {
  const [gaps, open, lag] = [platformGaps(found), platformExposure(found), platformLag(found)];
  if (gaps.length) return { kind: 'incomplete', evidence: [...gaps, ...open] };
  if (lag.length) return { kind: 'outdated', evidence: [...open, ...lag] };
  return { kind: open.length ? 'incomplete' : 'current', evidence: open };
}

/** 升级脚本里排在部署方自己的覆盖之前、之后的两段（{@link callerFunctionsScript} 换回了平台默认的函数）。 */
const beforeOverrides = platformScripts.upgrade.slice(0, platformScripts.upgrade.indexOf(callerFunctionsScript) + 1);
const afterOverrides = platformScripts.upgrade.slice(beforeOverrides.length);

/** 平台 SQL 是旧版时怎么升级：独占一个库的由安装步骤升级；宿主模式由宿主放进自己的迁移，按次序执行。 */
export const platformUpgradeAdvice: Readonly<Record<InstallMode, string>> = Object.freeze({
  standalone:
    'run the install step (rx-collaboration:install): it upgrades the platform SQL in one transaction, then runs the team SQL and the product migrations again',
  host: `in host mode the host application upgrades the platform log sync SQL itself, in a migration of its own; do not run the scripts one by one by hand. In that migration run ${beforeOverrides.join(', ')}, then your own versions of the functions these scripts define (rx_caller_buckets(), rx_caller_can_edit() and any other) and this package's rx_caller_grants() if it is already installed, then the script of entityTablesSql() (@aiao/supabase-sql) if your own tables are registered for log sync, then ${afterOverrides.join(', ')} (docker/sql in this package), in this order and in one transaction with SET LOCAL statement_timeout = 0 at its start, then install again. These scripts close only the platform objects: if 01 ran again on this database, also restore the grants of your own tables and sequences; the README of this package has these steps, in its section about upgrading the platform SQL; see also website/docs/adapters/supabase.md in the aiao repository`
});
