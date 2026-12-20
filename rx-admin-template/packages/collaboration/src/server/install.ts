import { teamDefaultGrantsFile, teamMigrationFiles } from '@aiao/rx-plugin-team/server';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  captureTeamGuardTriggers,
  clientTeamFunctions,
  memberGuardTriggers,
  memberGuardTriggersSql,
  platformTeamTriggers,
  productOverrides,
  teamClientAccessSql,
  type AdminTeamTrigger,
  type AdminTeamTriggerRow
} from './install-check.js';
import { applyMigrations } from './migrate.js';
import { AmbiguousSqlError, isTransactionControl, topLevelStatements, type SqlStatement } from './sql-statements.js';

/**
 * Admin 的安装清单（ADMIN-US-281、ADMIN-US-290 阶段 A）：一个部署只有一种安装集，按固定顺序装——平台的日志同步 SQL 在前，
 * 平台的团队 SQL 居中，产品迁移在后。
 *
 * - 平台 SQL 直接读仓库根 `docker/sql` 里的同一份文件，不复制；不装测试夹具（03）与任何 demo 的 SQL，也不用 `docker/init-db.sh`。
 * - 团队 SQL 直接读 `@aiao/rx-plugin-team` 随包发布的参考 SQL（{@link teamScripts}，01～07），同样不复制。每个文件自带事务，
 *   逐个执行、各自提交；平台默认的授权函数（`08-default-grants.sql`）不装：`rx_caller_grants()` 由 Admin 独占（D-42 第 3 项，
 *   平台 US-335），在产品迁移里同时给出 `team:<团队>` 与 `team:<团队>:app:<应用>`。团队 SQL 不创建、不替换授权函数，重跑它
 *   不会出现拒绝窗口。阶段 M 起成员与邀请只经团队 SQL 03、04 授给 authenticated 的六个命令写（ADMIN-US-290 阶段 M），客户端能执行的
 *   `rx_team_*` 函数必须恰好是允许名单：安装在每个文件自己的事务里、提交之前核对（{@link teamClientGuardSql}），平台多给了一个函数、
 *   给了访客或改了签名时这个文件回滚（失败关闭）；同一处另核对客户端碰不到 `rx_team` 模式与它的表、守着成员命令的触发器没有被删掉或
 *   停用。文件里外层 `BEGIN;`/`COMMIT;` 之外不能有任何事务控制（中途提交会让核对落空），执行之前就拒绝。Admin 的成员规则与触发器在产品迁移与初始化里，团队 SQL 重跑不删它们；还没有团队
 *   之前六个命令无从调用（每个命令都要调用者是团队成员），所以首次安装在产品迁移建出触发器之前也没有绕过 Admin 守卫的窗口。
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

/**
 * 能执行 SQL 的连接。起点判定与安装集核对每次只发一条只读语句，连接池也行；安装与只重跑产品迁移要在同一个连接上开事务，参数是
 * {@link SingleConnection}，不能传连接池。
 */
export interface InstallConnection {
  query: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
}

/**
 * 安装与只重跑产品迁移用的单个连接（`pg.Client` 或连接池借出的连接）：平台事务、团队 SQL 每个文件的「原文、核对、提交」都跨好几条
 * 消息，必须落在同一个连接上，连接池会把它们分给不同的连接。连接池（`pg.Pool`，带 `totalCount` 计数）在编译期被拒绝；`.mjs` 脚本
 * 绕过类型传进来时，在发出任何语句之前报错。调用方自己借出连接、用完归还，与发布流水线的 `bootstrap --install` 一样。
 */
export type SingleConnection = InstallConnection & { readonly totalCount?: never };

/** 传进来的是连接池时抛错（{@link SingleConnection}），不替调用方借连接。 */
function requireSingleConnection(connection: SingleConnection, entry: string): void {
  if (!('totalCount' in connection)) return;
  throw new Error(
    `${entry} needs a single connection (pg.Client or a client borrowed from the pool), not a pool: the platform transaction and each team SQL transaction span several queries that must reach the same connection; borrow a client with pool.connect(), pass it and release it afterwards, as bootstrap --install does`
  );
}

/** 平台的日志同步 SQL，路径相对仓库根的 `docker/sql`。 */
export const platformScripts = Object.freeze({
  /** 首次安装（空库）：四份脚本同一个事务。 */
  first: Object.freeze([
    '01-rx-system-tables.sql',
    '02-rx-sync-functions.sql',
    '04-rx-utils-functions.sql',
    'production/rx-change-grants.sql'
  ]),
  /** 升级（已按本安装集装好的库）：平台的升级指引，不重跑系统表脚本。 */
  upgrade: Object.freeze([
    'production/rx-sync-access-upgrade.sql',
    '02-rx-sync-functions.sql',
    '04-rx-utils-functions.sql',
    'production/rx-change-grants.sql'
  ])
});

/**
 * 团队 SQL：`@aiao/rx-plugin-team` 随包发布的参考 SQL，相对包根（{@link teamSqlDirectory}），按顺序装（每个文件自带事务、可以重复执行）。
 * 取平台的清单 `teamMigrationFiles`、去掉平台默认的授权函数 `teamDefaultGrantsFile`：Admin 独占 `rx_caller_grants()`。
 */
export const teamScripts: readonly string[] = Object.freeze(
  teamMigrationFiles.filter(file => file !== teamDefaultGrantsFile)
);

/**
 * 判定团队 SQL 装到哪一个文件用的标志：每个文件各取一个只由它建出的对象（每个文件一个事务，对象在就是整个文件已提交）。
 * 平台的清单多了文件而这里没有标志时，起点判定直接报错（见 {@link teamMarkerSql}）。
 */
const teamMarkers: Readonly<Record<string, string>> = Object.freeze({
  'sql/01-teams.sql': "pg_catalog.to_regclass('rx_team.teams')",
  'sql/02-members-scopes.sql': "pg_catalog.to_regclass('rx_team.members')",
  'sql/03-invitations.sql': "pg_catalog.to_regclass('rx_team.invitations')",
  'sql/04-members.sql': "pg_catalog.to_regprocedure('public.rx_team_invitations(text)')",
  'sql/05-realtime.sql': "pg_catalog.to_regprocedure('rx_team.members_changed()')",
  'sql/06-commits.sql': "pg_catalog.to_regclass('rx_team.commits')",
  'sql/07-pulls.sql': "pg_catalog.to_regprocedure('rx_team.pull_event(text, text[], text[])')"
});
/** 团队 SQL 建在 `public` 里的表与视图（团队函数都以 `rx_` 开头，本来就不算安装集之外的对象）。 */
const teamPublicRelations = Object.freeze(['rx_team_refs']);

/** 写成 SQL 的字符串字面量。 */
const sqlLiteral = (text: string) => `'${text.replaceAll("'", "''")}'`;
/** {@link clientTeamFunctions} 写成 SQL 的签名数组字面量。 */
const clientSignatures = `ARRAY[${clientTeamFunctions.map(sqlLiteral).join(', ')}]::text[]`;
/**
 * 在团队 SQL 每个文件自己的事务里、提交之前执行的核对（ADMIN-US-290 阶段 M，失败关闭）。三件事，任一有偏差就报错、列出全部偏差，这个
 * 文件的事务回滚，偏差不会以开着的状态提交：
 * 1. `public` 里名字以 `rx_team_` 开头的函数，访客与登录账号实际生效的执行权（`has_function_privilege`，`PUBLIC` 的授权两者都算有）必须
 *    恰好是允许名单（{@link clientTeamFunctions}）——名单里的只给登录账号，名单外的谁都不能执行。签名带参数名：平台改了某个命令的参数名
 *    或类型、加了同名的重载，新签名不在名单里，照样报出；之后跟着平台改名单（连同安装基线），先看过新函数再放进来。
 * 2. 访客与登录账号碰不到 `rx_team`：模式的 USAGE、表、视图与序列上的任何权限（含列权限）都不能有（{@link teamClientAccessSql}，与安装集
 *    核对同一条查询）。
 * 3. `triggers` 里守着成员命令的触发器（平台的邀请组合触发器从建出它的 04 起，Admin 的五个与之前就在的那些由调用方给出）都在、调用的
 *    函数不变、对普通会话生效。
 *
 * 只核对，不收回、不授予：阶段 M 的六个成员与邀请命令本来就由团队 SQL 03、04 授给登录账号。名单里的函数要等建出它的那个文件执行之后才在，
 * 所以前面的文件只核对已经建出的函数；`complete` 为 true（最后一个文件）时另要求名单里的都在。
 *
 * @param options - `complete`：这是最后一个团队 SQL 文件，名单里的函数都要在；`triggers`：这个文件提交之前必须在、生效的触发器
 *   （{@link guardTriggersAfter}）
 * @returns 一条 `DO` 语句
 */
export function teamClientGuardSql(options: { complete: boolean; triggers: readonly AdminTeamTrigger[] }): string {
  const absent =
    options.complete ?
      `
  SELECT drifted || ARRAY(SELECT pg_catalog.format('public.%s (missing)', a.signature)
    FROM pg_catalog.unnest(${clientSignatures}) AS a(signature)
    WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' = a.signature)
    ORDER BY 1) INTO drifted;`
    : '';
  return `DO $guard_team_client_functions$
DECLARE
  drifted text[];
BEGIN
  SELECT ARRAY(
    SELECT pg_catalog.format('public.%s (executable by %s instead of %s)', f.signature, f.actual, f.expected)
    FROM (
      SELECT p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS signature,
        pg_catalog.concat_ws(', ',
          CASE WHEN pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'anon' END,
          CASE WHEN pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'authenticated' END) AS actual
      FROM pg_catalog.pg_proc p
      WHERE p.pronamespace = 'public'::regnamespace AND pg_catalog.left(p.proname, 8) = 'rx_team_'
    ) AS e
    CROSS JOIN LATERAL (SELECT e.signature, CASE WHEN e.actual = '' THEN 'nobody' ELSE e.actual END AS actual,
      CASE WHEN e.signature = ANY (${clientSignatures}) THEN 'authenticated' ELSE 'nobody' END AS expected) AS f
    WHERE f.actual <> f.expected
    ORDER BY 1) INTO drifted;${absent}
  SELECT drifted || ARRAY(${teamClientAccessSql}) INTO drifted;${guardTriggersSql(options.triggers)}
  IF pg_catalog.cardinality(drifted) > 0 THEN
    RAISE EXCEPTION 'Team SQL would leave the member commands unguarded: %. Admin only lets clients (anon, authenticated) execute the functions in clientTeamFunctions, each by authenticated only, gives clients no access to the rx_team schema or its tables, and keeps the triggers guarding the member commands (memberGuardTriggers) present and enabled, so this team SQL file is rolled back instead of committing it; review the change and update install-check.ts (with the install baseline) together with the platform SQL',
      pg_catalog.array_to_string(drifted, '; ');
  END IF;
END
$guard_team_client_functions$`;
}

/** {@link teamClientGuardSql} 里核对触发器的那一段：给出的每个触发器都在、调用的函数不变、对普通会话生效（`O`）。没有要核对的时为空。 */
function guardTriggersSql(triggers: readonly AdminTeamTrigger[]): string {
  if (triggers.length === 0) return '';
  const keys = `ARRAY[${triggers.map(trigger => sqlLiteral(trigger.key)).join(', ')}]::text[]`;
  const functions = `ARRAY[${triggers.map(trigger => sqlLiteral(trigger.function)).join(', ')}]::text[]`;
  return `
  SELECT drifted || ARRAY(
    SELECT pg_catalog.format('%s (%s)', e.key, CASE WHEN t.key IS NULL THEN 'missing'
        WHEN t.function <> e.fn THEN pg_catalog.format('calls %s instead of %s', t.function, e.fn)
        ELSE pg_catalog.format('tgenabled %s instead of O', t.enabled) END)
    FROM ROWS FROM (pg_catalog.unnest(${keys}), pg_catalog.unnest(${functions})) AS e(key, fn)
    LEFT JOIN (${memberGuardTriggersSql}) AS t ON t.key = e.key
    WHERE t.key IS NULL OR t.function <> e.fn OR t.enabled <> 'O'
    ORDER BY 1) INTO drifted;`;
}

/**
 * 一个团队 SQL 文件提交之前必须在、生效的守卫触发器（{@link memberGuardTriggers}）：平台的触发器从建出它的那个文件起（{@link
 * platformTeamTriggers} 的 `createdBy`），加上这个文件执行之前就在、调用的函数对、对普通会话生效的那些（重装时 Admin 的五个已由上一次的
 * 产品迁移建出）。团队 SQL 不能删掉或停用它们；之前就缺了或停用的（不是这个文件干的）不拦，随后的产品迁移把 Admin 的重建，安装集核对
 * 在安装之后再看一遍。
 *
 * @param index - 团队 SQL 文件在 {@link teamScripts} 里的位置
 * @param before - 这个文件执行之前库里的守卫触发器（{@link captureTeamGuardTriggers}）
 * @returns 要核对的触发器，按键排序
 */
function guardTriggersAfter(index: number, before: readonly AdminTeamTriggerRow[]): AdminTeamTrigger[] {
  const created = new Set<string>();
  for (const trigger of platformTeamTriggers) {
    const at = teamScripts.indexOf(trigger.createdBy);
    if (at < 0)
      throw new Error(
        `Team SQL ${trigger.createdBy}, which creates ${trigger.key}, is not in the install list: update platformTeamTriggers in install-check.ts together with the platform SQL`
      );
    if (at <= index) created.add(trigger.key);
  }
  return memberGuardTriggers.filter(
    trigger =>
      created.has(trigger.key) ||
      before.some(row => row.key === trigger.key && row.function === trigger.function && row.enabled === 'O')
  );
}

/** 团队 SQL 的事务外框：第一条语句是 `BEGIN`、最后一条是 `COMMIT`（不区分大小写，不带别的写法）。 */
const frameBegin = /^BEGIN$/i;
const frameCommit = /^COMMIT$/i;
/** 拒绝团队 SQL 文件时的说法（文件与原因由调用处补上）。 */
const teamFrameHint =
  'install.ts checks the client-executable rx_team_* functions, client access to rx_team and the member command guard triggers inside each team SQL transaction before its own COMMIT, so a team SQL file must be exactly one transaction: BEGIN; as its first statement, COMMIT; as its last, and no other transaction control (COMMIT, END, ROLLBACK, ABORT, BEGIN, START TRANSACTION, SAVEPOINT, RELEASE, PREPARE TRANSACTION) anywhere in between; the file was refused before any SQL ran, update it together with the platform SQL';

/**
 * 团队 SQL 一个文件去掉末尾的 `COMMIT;`：执行之后事务还开着，安装在同一个事务里执行 {@link teamClientGuardSql} 再提交。按顶层语句核对（{@link topLevelStatements}：注释、字符串与美元引用里的关键字不算）：第一条语句是 `BEGIN`、最后一条是
 * `COMMIT`，中间不能有任何事务控制（大小写不论，与别的语句写在同一行也算）——文件中途的 `commit;` 会把它之前的语句提前提交，
 * 核对在那之后才跑，等于绕过（ADMIN-US-290 阶段 M 评审）。字符串、注释或美元引用没有收尾、无法判定时同样拒绝。不是这个形状时
 * 在执行任何 SQL 之前抛错，写明文件与行号，不退回到让文件自己提交。
 */
function openTeamTransaction(script: string, body: string): string {
  let statements: SqlStatement[];
  try {
    statements = topLevelStatements(body);
  } catch (error) {
    if (!(error instanceof AmbiguousSqlError)) throw error;
    throw new Error(`Team SQL ${script} cannot be checked: ${error.message} (line ${error.line}); ${teamFrameHint}`, {
      cause: error
    });
  }
  const first = statements.at(0);
  const last = statements.at(-1);
  const framed = !!first && !!last && first !== last && frameBegin.test(first.text) && frameCommit.test(last.text);
  const stray = statements.filter(
    statement => isTransactionControl(statement) && !(framed && (statement === first || statement === last))
  );
  if (!framed || stray.length > 0 || !first || !last) {
    const found =
      stray.map(statement => `line ${statement.line}: ${statement.text.split('\n')[0].slice(0, 60)}`).join('; ') ||
      `line ${first?.line ?? 1}: the file does not start with BEGIN; and end with COMMIT;`;
    throw new Error(
      `Team SQL ${script} has transaction control outside its BEGIN/COMMIT frame (${found}); ${teamFrameHint}`
    );
  }
  // 只去掉 COMMIT 本身与它前面的那一个换行，之前的内容原样执行
  return body.slice(0, last.start).replace(/\n$/, '');
}

/** 起点判定里列出已装的团队 SQL 文件的那一段 SQL；清单里有文件没有标志时抛错（平台加了文件，这里要跟着补标志）。 */
function teamMarkerSql(): string {
  const rows = teamScripts.map(script => {
    const marker = teamMarkers[script];
    if (!marker) throw new Error(`No start point marker for team SQL ${script}: add one to teamMarkers in install.ts`);
    return `('${script}', ${marker} IS NOT NULL)`;
  });
  return `ARRAY(SELECT m.script FROM (VALUES ${rows.join(', ')}) AS m(script, present) WHERE m.present ORDER BY 1)`;
}

/** 平台的系统表（01）：判定起点与安装集核对都按这六张。 */
export const platformTables = Object.freeze([
  'rx_change',
  'rx_branch',
  'rx_branch_owner',
  'rx_sync_entity',
  'rx_backend',
  'rx_change_history'
]);
/** 判定平台函数是否装齐用的标志函数：同步函数脚本（02）与工具函数脚本（04）各取三个只由它们定义的函数。 */
const platformMarkers = Object.freeze([
  'rx_log_change_trigger',
  'rx_enable_sync_for_table',
  'rx_pull_bucket_changes',
  'rx_existing_ids',
  'rx_mutations',
  'rx_caller_scopes'
]);
/** 生产权限脚本开着行级安全的平台表（01 末尾只给测试环境的那一段会把它们关掉）。 */
const guardedPlatformTables = Object.freeze(['rx_change', 'rx_branch', 'rx_backend']);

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
 * 团队 SQL 的根目录：`@aiao/rx-plugin-team` 的包根（{@link teamScripts} 相对它）。从本模块所在目录起按 Node 的包解析找，直接运行源码
 * 与运行编译产物都能找到同一个包；找不到时抛错（协作包没有依赖它、或模板脱离仓库单独分发时要先解决团队 SQL 的来源）。
 */
export async function teamSqlDirectory(from: string = path.dirname(fileURLToPath(import.meta.url))): Promise<string> {
  try {
    return path.dirname(createRequire(path.join(from, 'noop.js')).resolve('@aiao/rx-plugin-team/package.json'));
  } catch (error) {
    throw new Error(`Cannot resolve @aiao/rx-plugin-team above ${from}`, { cause: error });
  }
}

/**
 * 库的起点：空库、已按本安装集装好、平台对象齐全而团队 SQL 没装齐（ADMIN-US-290）、阶段 M 之前装的库（`admin_private.memberships`
 * 还是表或还有 `admin_private.invitations`，ADMIN-US-290 阶段 M）、只装了产品迁移、平台对象装到一半，或 `public`
 * 里已有安装集之外的对象（平台系统表脚本末尾的整库授权会落到它们上面；库里已经有平台对象时，升级还会把别的应用对授权函数与分区函数
 * 的覆盖换掉）。
 */
export type StartPointKind =
  'empty' | 'installed' | 'team-partial' | 'pre-team-members' | 'product-only' | 'partial' | 'occupied';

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
  /** `public` 里不属于扩展、也不是平台系统表或团队 SQL 的对象（表、视图、序列与函数）。 */
  others: string[];
  /** 已装的团队 SQL 文件（按 {@link teamScripts} 的写法）。 */
  team: string[];
  /** 阶段 M 之前的成员与邀请表（`admin_private.memberships` 是表、`admin_private.invitations` 在）。 */
  legacyMembers: string[];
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
        WHERE schemaname = 'public' AND tablename = 'rx_change' AND policyname = 'rx_change_read_by_bucket') AS bucket_policy,
      pg_catalog.to_regclass('realtime.messages') IS NOT NULL AS realtime,
      ARRAY(
        SELECT c.relname::text FROM pg_catalog.pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'S', 'f')
          AND c.relname NOT IN (${quote(platformTables)}, ${quote(teamPublicRelations)}, 'rx_change_id_seq', 'rx_change_history_id_seq')
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
        UNION ALL
        SELECT p.proname::text || '()' FROM pg_catalog.pg_proc p
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 'rx\\_%' AND p.proname <> 'update_updated_at_column'
          AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
        ORDER BY 1
      ) AS others,
      ${teamMarkerSql()} AS team,
      ARRAY(SELECT m.found FROM (VALUES
        (CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_class c
          WHERE c.oid = pg_catalog.to_regclass('admin_private.memberships') AND c.relkind = 'r')
          THEN 'admin_private.memberships (table)' END),
        (CASE WHEN pg_catalog.to_regclass('admin_private.invitations') IS NOT NULL THEN 'admin_private.invitations' END)
      ) AS m(found) WHERE m.found IS NOT NULL) AS legacy_members`);
  const row = rows[0] as {
    admin: boolean;
    tables: string[];
    functions: string[];
    unguarded: string[];
    bucket_policy: boolean;
    realtime: boolean;
    others: string[];
    team: string[];
    legacy_members: string[];
  };
  return {
    admin: row.admin,
    tables: row.tables,
    functions: row.functions,
    unguarded: row.unguarded,
    bucketPolicy: row.bucket_policy,
    realtime: row.realtime,
    others: row.others,
    team: row.team,
    legacyMembers: row.legacy_members
  };
}

/** 起点判定依据里「装过产品迁移」的那一条。 */
const productEvidence = 'admin_private exists (product migrations installed)';

/**
 * 判定库的起点（ADMIN-US-281 AC#11，ADMIN-US-290 阶段 A）：空库走首次安装，已按本安装集装好的库走升级；平台对象齐全而团队 SQL
 * 没装齐（0～6 个文件：首次安装在平台事务提交之后、团队阶段中途中断，或阶段 A 之前装的库）接着装，同样走升级；只装了产品迁移的库、
 * 平台对象装到一半的库与 `public` 里有安装集之外的对象的库停止。还没有 `admin_private` 时，`public` 里除了平台对象与团队 SQL 的
 * 对象不能有别的对象：首次安装中途失败留下的库照常接着装；按平台的整套初始化链（含测试夹具与 demo）装过的库、别的应用在用的库都停止。
 * 只读目录，不改库。
 */
export async function detectStartPoint(connection: InstallConnection): Promise<StartPoint> {
  const found = await inventory(connection);
  const missingTables = platformTables.filter(name => !found.tables.includes(name));
  const missingFunctions = platformMarkers.filter(name => !found.functions.includes(name));
  const missingTeam = teamScripts.filter(script => !found.team.includes(script));
  const evidence = [
    found.admin ? productEvidence : 'no admin_private',
    found.tables.length ? `platform tables ${found.tables.length}/${platformTables.length}` : 'no platform tables',
    found.functions.length ?
      `platform marker functions ${found.functions.length}/${platformMarkers.length}`
    : 'no platform functions',
    found.team.length ? `team SQL ${found.team.length}/${teamScripts.length}` : 'no team SQL'
  ];
  if (!found.admin && !found.tables.length && !found.functions.length && !found.team.length) {
    if (!found.others.length) return { kind: 'empty', evidence };
    evidence.push(
      `public already has other objects: ${found.others.slice(0, 10).join(', ')}${found.others.length > 10 ? ', …' : ''}`
    );
    return { kind: 'occupied', evidence };
  }
  if (found.admin && !found.tables.length && !found.functions.length && !found.team.length)
    return { kind: 'product-only', evidence };
  if (found.admin && found.legacyMembers.length) {
    evidence.push(`member tables from before ADMIN-US-290 phase M: ${found.legacyMembers.join(', ')}`);
    return { kind: 'pre-team-members', evidence };
  }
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
  if (!found.bucketPolicy) evidence.push('rx_change has no bucket read policy (the production grants never ran)');
  if (found.team.length && missingTeam.length) evidence.push(`missing team SQL: ${missingTeam.join(', ')}`);
  const complete = !missingTables.length && !missingFunctions.length && !found.unguarded.length && found.bucketPolicy;
  if (!complete) return { kind: 'partial', evidence };
  return { kind: missingTeam.length ? 'team-partial' : 'installed', evidence };
}

/** 起点允许安装：空库首次安装；已装好的库、团队 SQL 没装齐的库升级（团队 SQL 每个文件都可以重复执行，重跑全部就接着装完）。 */
const installable = (kind: StartPointKind) => kind === 'empty' || kind === 'installed' || kind === 'team-partial';

/** 起点不允许安装时抛出：带着判定依据与处置办法，库里没有任何变化。 */
export class InstallRefused extends Error {
  constructor(readonly startPoint: StartPoint) {
    const remedy =
      startPoint.kind === 'occupied' ?
        'public is not empty: it holds objects outside the Admin install set (another app, the platform test fixtures or demo SQL); the system tables script grants every table and sequence in public to anon and authenticated, and the upgrade replaces the caller functions; install into an empty Supabase project'
      : startPoint.kind === 'pre-team-members' ?
        'This database was installed before members and invitations moved to the platform team SQL (ADMIN-US-290 phase M): its member and invitation tables are not converted in place; rebuild from an empty database (D-31, D-42 item 4)'
      : startPoint.kind === 'product-only' ?
        'This database only has the product migrations: the platform SQL is not added in place (the system tables script would grant on the existing Admin objects); rebuild from an empty database (D-31)'
      : startPoint.kind === 'team-partial' || startPoint.kind === 'empty' ?
        'This database is not fully installed: run the install step (admin-collaboration:install), it installs or resumes the team SQL before the product migrations'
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
  /** 团队 SQL 的根目录（{@link teamScripts} 相对它），默认 `@aiao/rx-plugin-team` 的包根。 */
  team?: string;
  /**
   * 夹具：执行完这份脚本之后注入失败。平台脚本（ADMIN-US-281 AC#12）：整个平台事务回滚、之后的都不执行；团队 SQL（ADMIN-US-290）：
   * 之前的文件已各自提交，之后的文件与产品迁移都不执行。
   */
  failAfter?: string;
  log?: (line: string) => void;
}

/** 一次安装的结果。 */
export interface InstallReport {
  startPoint: StartPoint;
  mode: 'first' | 'upgrade';
  platform: string[];
  /** 执行的团队 SQL（ADMIN-US-290），按执行顺序。 */
  team: string[];
  migrations: string[];
}

/** 注入的失败（AC#12）：与真实失败走同一条回滚路径，消息里标明是注入的。 */
export class InjectedInstallFailure extends Error {
  constructor(script: string) {
    super(`Injected failure after ${teamScripts.includes(script) ? 'team SQL' : 'platform script'} ${script}`);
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
 * 读出团队 SQL 并去掉每个文件末尾的 `COMMIT;`（{@link openTeamTransaction}）：在执行任何 SQL 之前读，哪个文件不是这个形状时
 * 库里没有任何变化。
 */
async function readTeam(options: InstallOptions): Promise<string[]> {
  const directory = options.team ?? (await teamSqlDirectory());
  return Promise.all(
    teamScripts.map(async script => openTeamTransaction(script, await readFile(path.join(directory, script), 'utf8')))
  );
}

/**
 * 逐个执行团队 SQL（ADMIN-US-290 阶段 A、阶段 M）：每个文件在它自己的事务里执行，不再包一层（文件里的 `BEGIN;` 与 `SET LOCAL` 要求如此）；
 * 执行之前先读一次守卫触发器（{@link captureTeamGuardTriggers}），文件末尾的 `COMMIT;` 换成「核对客户端能执行的团队函数、客户端对
 * `rx_team` 的访问与守卫触发器（{@link teamClientGuardSql}，最后一个文件另要求允许的函数都在），再提交」：客户端能调的函数多出来、
 * 改了签名或给了访客，客户端碰得到 `rx_team`，或守卫触发器被删掉、停用时这个文件不提交。某个文件失败时回滚它的事务再抛出：之前的文件
 * 已经提交，起点判定为团队 SQL 没装齐，重走安装步骤接着装。
 */
async function runTeam(
  connection: InstallConnection,
  bodies: readonly string[],
  failAfter: string | undefined
): Promise<string[]> {
  for (const [index, script] of teamScripts.entries()) {
    const triggers = guardTriggersAfter(index, await captureTeamGuardTriggers(connection));
    try {
      await connection.query(bodies[index]);
      await connection.query(teamClientGuardSql({ complete: index === teamScripts.length - 1, triggers }));
      await connection.query('COMMIT');
    } catch (error) {
      await connection.query('ROLLBACK');
      throw error;
    }
    if (failAfter === script) throw new InjectedInstallFailure(script);
  }
  return [...teamScripts];
}

/**
 * 按安装清单安装或升级（ADMIN-US-281 AC#1、AC#5、AC#11、AC#12，ADMIN-US-290 AC#1）：先判定起点，空库走首次安装，已装好的库与
 * 团队 SQL 没装齐的库走升级，其余停止；平台脚本同一个事务，提交之后逐个执行团队 SQL（每个文件各自的事务），最后全量执行产品迁移
 * （每个迁移文件自带事务，不能再包一层）。
 * 生产权限脚本在 Realtime 的消息表上建频道策略，所以要等 Realtime 建好 `realtime.messages` 之后才能安装。
 *
 * @param connection - 迁移所有者（Supabase 的 postgres 角色）的单个连接（{@link SingleConnection}，传连接池时报错）
 * @returns 起点、模式、执行的平台脚本、团队 SQL 与产品迁移
 * @throws InstallRefused 起点是只装了产品迁移、平台对象装到一半或 `public` 里有安装集之外的对象
 */
export async function installAdmin(connection: SingleConnection, options: InstallOptions = {}): Promise<InstallReport> {
  requireSingleConnection(connection, 'installAdmin()');
  const log = options.log ?? (() => undefined);
  const startPoint = await detectStartPoint(connection);
  log(`start point: ${startPoint.kind} (${startPoint.evidence.join('; ')})`);
  if (!installable(startPoint.kind)) throw new InstallRefused(startPoint);
  const { realtime } = await inventory(connection);
  if (!realtime)
    throw new Error(
      'Realtime has not created realtime.messages yet: the production grants add channel policies on it, install once Realtime is ready'
    );
  const mode = startPoint.kind === 'empty' ? 'first' : 'upgrade';
  const teamBodies = await readTeam(options);
  // 升级一个装过产品迁移的库：产品覆盖的三个函数随平台脚本同一个事务按原样重建
  const carry = mode === 'upgrade' && startPoint.evidence.includes(productEvidence);
  const platform = await runPlatform(connection, platformScripts[mode], options, carry);
  log(
    `platform SQL (${mode === 'first' ? 'first install' : 'upgrade'}, one transaction): ${platform.scripts.join(', ')}` +
      (platform.carried.length ?
        `; product overrides kept in the same transaction: ${platform.carried.join(', ')}`
      : '')
  );
  const team = await runTeam(connection, teamBodies, options.failAfter);
  log(
    `team SQL (one transaction per file, client-executable rx_team_* functions checked before each commit, Admin owns rx_caller_grants()): ${team.join(', ')}`
  );
  const migrations = await applyMigrations(connection, options.migrations);
  log(`product migrations: ${migrations.length} files`);
  return { startPoint, mode, platform: platform.scripts, team, migrations };
}

/**
 * 在已按本安装集装好的库上只重跑产品迁移（迁移幂等的用例与逐文件重跑的夹具用），一并先重跑团队 SQL（ADMIN-US-290：产品迁移
 * 依赖团队 SQL 建的角色与表；与安装一样在每个文件的事务里核对客户端能执行的团队函数）：起点不是「已装好」时拒绝，所以不能用它在空库、
 * 团队 SQL 没装齐、阶段 M 之前装的或只装了产品迁移的库上绕过安装清单。团队 SQL 每个文件的「原文、核对、提交」是三条消息，要落在同一个连接上：
 * 只收单个连接（{@link SingleConnection}），传连接池时在发出任何语句之前报错；集成用例经 `test-database.testing.ts` 的
 * `rerunProductMigrationsOn()` 借出连接再调。
 *
 * @param connection - 迁移所有者的单个连接
 * @param directory - 产品迁移目录，默认 `supabase/migrations`
 * @returns 执行的产品迁移
 */
export async function rerunProductMigrations(connection: SingleConnection, directory?: string): Promise<string[]> {
  requireSingleConnection(connection, 'rerunProductMigrations()');
  const startPoint = await detectStartPoint(connection);
  if (startPoint.kind !== 'installed') throw new InstallRefused(startPoint);
  await runTeam(connection, await readTeam({}), undefined);
  return applyMigrations(connection, directory);
}
