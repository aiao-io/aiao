import { teamDefaultGrantsFile, teamMigrationFiles } from '@aiao/rx-plugin-team/server';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applicationOverrides,
  mergeApplicationBaseline,
  readApplication,
  readApplicationMigrations,
  requireOwnDatabase,
  type ApplicationBaseline
} from './application.js';
import {
  applicationPart,
  captureDefinitions,
  captureInstallSet,
  captureTeamGuardTriggers,
  clientTeamFunctions,
  clientTeamPublicObjects,
  installSetBaseline,
  memberGuardTriggers,
  memberGuardTriggersSql,
  packageOverride,
  platformTeamTriggers,
  productOverrides,
  readInstallBaseline,
  readPackageBaseline,
  requireMemberGuards,
  syncRegistrationsSql,
  teamClientAccessSql,
  verifyAgainst,
  type AdminTeamTrigger,
  type AdminTeamTriggerRow,
  type ClientPublicObject,
  type InstallBaseline,
  type MemberGuardEntry
} from './install-check.js';
import { applyMigrations, exampleMigrations, repeatOnDeadlock, type Migration } from './migrate.js';
import { packageFiles } from './package-files.js';
import {
  callerFunctionsScript,
  platformMarkers,
  platformScripts,
  platformSequences,
  platformState,
  platformStateColumns,
  platformTables,
  platformUpgradeAdvice,
  platformVerdict,
  type PlatformState
} from './platform-sql.js';
import { AmbiguousSqlError, topLevelStatements, transactionFrameProblem, type SqlStatement } from './sql-statements.js';

export { platformScripts, platformTables } from './platform-sql.js';

/**
 * Admin 的安装清单（ADMIN-US-281、ADMIN-US-290 阶段 A）：一个部署只有一种安装集，按固定顺序装——平台的日志同步 SQL 在前，
 * 平台的团队 SQL 居中，产品迁移在后。
 *
 * - 平台 SQL 直接读仓库根 `docker/sql` 里的同一份文件，不复制；不装测试夹具（03）与任何 demo 的 SQL，也不用 `docker/init-db.sh`。两条路径
 *   各执行哪几份、怎么认版本，登记在 `platform-sql.ts`。
 * - 团队 SQL 直接读 `@aiao/rx-plugin-team` 随包发布的参考 SQL（{@link teamScripts}，01～07），同样不复制。每个文件自带事务，
 *   逐个执行、各自提交；平台默认的授权函数（`08-default-grants.sql`）不装：`rx_caller_grants()` 由 Admin 独占（D-42 第 3 项，
 *   平台 US-335），在产品迁移里同时给出 `team:<团队>` 与 `team:<团队>:app:<应用>`。团队 SQL 不创建、不替换授权函数，重跑它
 *   不会出现拒绝窗口。阶段 M 起成员与邀请只经团队 SQL 03、04 授给 authenticated 的六个命令写（ADMIN-US-290 阶段 M），客户端能执行的
 *   `rx_team_*` 函数必须恰好是允许名单：安装在每个文件自己的事务里、提交之前核对（{@link teamClientGuardSql}），平台多给了一个函数、
 *   给了访客或改了签名时这个文件回滚（失败关闭）；同一处另核对客户端碰不到 `rx_team` 模式与它的表、守着成员命令的触发器没有被删掉、
 *   停用或改掉含义（定义与调用的函数按安装基线的 `memberGuards` 核对），以及这个文件在 `public` 里建出或改动的、客户端能访问的对象都在
 *   允许名单里（与文件事务开头的快照比）。文件里外层 `BEGIN;`/`COMMIT;` 之外不能有任何事务控制（中途提交会让核对落空），执行之前
 *   就拒绝。Admin 的成员规则与触发器在产品迁移与初始化里，团队 SQL 重跑不删它们；还没有团队之前六个命令无从调用（每个命令都要调用者是团队成员），所以首次安装在产品迁移建出触发器之前也没有绕过 Admin 守卫的窗口。
 *   03 会把平台的邀请预览建回没有准入的版本（ADMIN-US-291）：库里已经是带准入的那一个时，在 03 自己的事务里换回来，随后的产品迁移再写
 *   一次这一版的。
 * - 首次安装只面向空库：系统表、同步函数、工具函数与生产权限四份脚本放在同一个事务里，任一份失败整体回滚。系统表脚本末尾的整库授权
 *   与关掉日志表、分支表、远端身份表行级安全的那一段，由同一事务里随后的生产权限脚本收回，别的连接看不到这段宽松的状态。
 * - 已按本安装集装好的库走升级，平台 SQL 是这一版还是更早的一版都一样：平台的增量脚本、同步函数、工具函数、重做日志与生产权限脚本同一个
 *   事务（平台的升级指引，不重跑系统表脚本）。工具函数脚本会把产品覆盖的三个函数（授权函数、分区函数与变更历史的编辑判定）换回平台默认，而
 *   平台默认的授权函数不核对邮箱验证、编辑判定把订单副本的变更历史交给用户：所以执行完它就按原样重建这三个函数，再重做日志；权限脚本之后再把
 *   它们的执行权换回原样，提交之后的任何时刻都是产品的版本。之后紧接着全量重跑产品迁移。
 * - 平台 SQL 是更早的一版、又误跑过系统表脚本的库也走升级：表对客户端敞着的那一段由最后的权限脚本收回。这一版的权限脚本单独在旧版平台上
 *   跑不了，所以不让人先跑它。
 * - 平台 SQL 是更早的一版时（平台 US-250 之前），升级里的重做日志照业务表把推送日志重做一次；做过的不再做，除非日志又跟业务表对不上。它要多久看日志有多大，所以平台事务
 *   开头关掉连接的语句时限。它碰到要人看过才能往下走的内容会停下来、全部列出，整个事务回滚（{@link ChangeLogReview}）；安装不替人确认，
 *   看过之后用 {@link InstallOptions} 的 `changeLogConfirmed` 或 `changeLogFill` 再跑一次。
 * - 只装了产品迁移的库、平台对象装到一半的库，以及 `public` 里有安装集之外的对象的库（别的应用、平台的测试夹具或 demo 的 SQL）
 *   一律停止并报告，不执行任何平台脚本（D-31：产品没有存量部署，从零重建）。
 *
 * **应用带自己的迁移**（{@link InstallOptions} 的 `application`，见 `application.ts`）：仍是独占一个库，协作包的迁移都执行完之后，再按文件名
 * 执行应用目录里的迁移，核对用协作包自己的基线加上应用的那一份。示例业务（{@link exampleMigrations}）这时不装，应用取代它。升级时要带着走过
 * 平台 SQL 的函数由同一份基线定：授权函数，加上应用换掉的那几个。库里登记过协作包与给出的应用都不认识的实体时停止（`unknown-application`）：
 * 多半是漏给或给错了应用目录，照装会把应用换掉的函数换成别的版本。一张表都没登记过的应用认不出来：漏给目录时示例业务照样装进它的库。
 *
 * **宿主模式**（{@link InstallMode} 的 `host`）：装进已有业务的库。平台的日志同步 SQL 由宿主自己装、自己升级，这里不执行任何平台脚本（重放
 * 会把宿主改过的授权函数、分区函数换回平台默认），宿主的平台 SQL 还是旧版时停下来，写明先升级哪几份、按什么次序；只装团队 SQL 与通用的产品迁移，不装示例业务（{@link exampleMigrations}）。宿主原有的
 * 对象里只有授权函数 `rx_caller_grants()` 换成产品的版本；宿主重放平台的工具函数脚本（04）会把它换回默认，所以每次升级平台 SQL 之后都要
 * 再跑一遍这里的安装。安装方式记在 `admin_private` 模式的注释里，之后换一种方式安装会被拒绝，不会误把平台脚本重放到宿主的库上。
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
 * 安装与只重跑产品迁移用的单个连接（`pg.Client` 或连接池借出的连接）：平台事务、团队 SQL 每个文件的「开头到 BEGIN、快照、其余部分、
 * 核对、提交」都跨好几条消息，必须落在同一个连接上，连接池会把它们分给不同的连接。连接池（`pg.Pool`，带 `totalCount` 计数）在编译期被拒绝；`.mjs` 脚本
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

/** 安装方式：`standalone` 一个库只装 Admin（默认），`host` 装进已有业务的库（宿主模式，见文件说明）。 */
export type InstallMode = 'standalone' | 'host';
/** 宿主模式装过的库在 `admin_private` 模式上的注释：起点判定按它认安装方式。 */
export const hostInstallMarker = 'aiao admin collaboration: installed in host mode';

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
/** 写成 SQL 的文本数组字面量（空数组同样带类型）。 */
const textArray = (values: readonly string[]) => `ARRAY[${values.map(sqlLiteral).join(', ')}]::text[]`;
/** {@link clientTeamFunctions} 写成 SQL 的签名数组字面量。 */
const clientSignatures = textArray(clientTeamFunctions);

/** 团队 SQL 一个文件提交之前要核对的守卫触发器，连同安装基线记下的含义（定义与调用的函数的定义摘要）。 */
export type PinnedGuardTrigger = AdminTeamTrigger & Readonly<MemberGuardEntry>;
/** `public` 里一个对象在团队 SQL 文件事务开头的样子：标识（`f:<oid>` 或 `r:<oid>`）与指纹（{@link publicObjectsSnapshotSql}）。 */
export interface PublicObjectState {
  readonly key: string;
  readonly state: string;
}

/**
 * `public` 里的函数与表、视图、序列，每个一行（ADMIN-US-290 阶段 M 复核）：标识、类别（`function` / `relation`）、类型、名称（函数带参数名的
 * 签名）、是否定义者权限、访客与登录账号实际生效的权限（`PUBLIC` 的授权两者都算，写成 `anon [EXECUTE], authenticated [EXECUTE]`，谁都没有
 * 时为空）与指纹。指纹取目录里的原值、不经 `pg_get_*def()` 还原（不随 `search_path` 变）：函数是参数、函数体、`SET` 的配置、定义者权限、
 * 所有者、语言、易变性与严格性；表、视图与序列是所有者、选项（含 `security_barrier`、`security_invoker`）、行级安全开关、视图的规则、列与
 * 策略；两者都含客户端的权限。同一个事务里前后两次读，指纹相同就是这个文件没碰过它。
 */
const publicObjectsSql = `
    SELECT 'f:' || p.oid::text AS key, 'function' AS class,
      CASE p.prokind WHEN 'p' THEN 'procedure' WHEN 'a' THEN 'aggregate' WHEN 'w' THEN 'window function' ELSE 'function' END AS kind,
      p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS name, p.prosecdef AS definer, cl.clients,
      pg_catalog.md5(pg_catalog.concat_ws('|', p.proname, p.proargtypes, p.prokind, p.prosecdef, p.proowner, p.prolang, p.prosrc,
        p.probin, p.proconfig, p.provolatile, p.proisstrict, p.proleakproof, p.proparallel, p.proretset, p.prorettype, cl.clients)) AS state
    FROM pg_catalog.pg_proc p
      CROSS JOIN LATERAL (SELECT pg_catalog.array_to_string(ARRAY(
        SELECT r.role || ' [EXECUTE]' FROM pg_catalog.unnest(ARRAY['anon', 'authenticated']) WITH ORDINALITY AS r(role, position)
        WHERE pg_catalog.has_function_privilege(r.role, p.oid, 'EXECUTE') ORDER BY r.position), ', ') AS clients) AS cl
    WHERE p.pronamespace = 'public'::regnamespace
    UNION ALL
    SELECT 'r:' || c.oid::text, 'relation',
      CASE c.relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned table' WHEN 'v' THEN 'view'
        WHEN 'm' THEN 'materialized view' WHEN 'S' THEN 'sequence' ELSE 'foreign table' END,
      c.relname::text, false, cl.clients,
      pg_catalog.md5(pg_catalog.concat_ws('|', c.relname, c.relkind, c.relowner, c.reloptions, c.relrowsecurity, c.relforcerowsecurity,
        (SELECT pg_catalog.string_agg(w.ev_action::text, ',' ORDER BY w.rulename) FROM pg_catalog.pg_rewrite w WHERE w.ev_class = c.oid),
        (SELECT pg_catalog.string_agg(a.attname || ' ' || a.atttypid::text, ',' ORDER BY a.attnum)
          FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
        (SELECT pg_catalog.string_agg(pg_catalog.concat_ws(' ', pol.polname, pol.polcmd, pol.polpermissive, pol.polroles,
            pol.polqual::text, pol.polwithcheck::text), ',' ORDER BY pol.polname)
          FROM pg_catalog.pg_policy pol WHERE pol.polrelid = c.oid),
        cl.clients)) AS state
    FROM pg_catalog.pg_class c
      CROSS JOIN LATERAL (SELECT pg_catalog.array_to_string(ARRAY(
        SELECT r.role || ' [' || h.held || ']'
        FROM pg_catalog.unnest(ARRAY['anon', 'authenticated']) WITH ORDINALITY AS r(role, position)
          CROSS JOIN LATERAL (SELECT pg_catalog.array_to_string(ARRAY(
            SELECT x.privilege
            FROM pg_catalog.unnest(CASE WHEN c.relkind = 'S' THEN ARRAY['USAGE', 'SELECT', 'UPDATE']
              ELSE ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] END)
              WITH ORDINALITY AS x(privilege, position)
            WHERE CASE WHEN c.relkind = 'S' THEN pg_catalog.has_sequence_privilege(r.role, c.oid, x.privilege)
              ELSE pg_catalog.has_table_privilege(r.role, c.oid, x.privilege) END
            ORDER BY x.position), ', ') AS privileges) AS t
          CROSS JOIN LATERAL (SELECT CASE WHEN t.privileges <> '' THEN t.privileges
            WHEN c.relkind <> 'S' AND pg_catalog.has_any_column_privilege(r.role, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
              THEN 'column privileges' ELSE '' END AS held) AS h
        WHERE h.held <> ''
        ORDER BY r.position), ', ') AS clients) AS cl
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')`;
/** 团队 SQL 每个文件的事务开头读的 `public` 对象快照（{@link publicObjectsSql} 的标识与指纹），交给这个文件的核对。 */
/**
 * 每个团队 SQL 文件开头执行：把会话级的 `search_path` 复位。文件里不带 `LOCAL` 的 `SET search_path` 在提交之后仍留在这个连接上，
 * 下一个文件开头读守卫触发器时函数名会按留下的路径省掉模式名，与安装基线对不上，Admin 的触发器就会被当成「执行之前已偏差」而不再核对。
 */
export const resetTeamSessionSql = 'RESET search_path';

export const publicObjectsSnapshotSql = `SELECT o.key, o.state FROM (${publicObjectsSql}) AS o ORDER BY 1`;

/** 读 `public` 对象的快照（{@link publicObjectsSnapshotSql}）。 */
async function capturePublicObjects(connection: InstallConnection): Promise<PublicObjectState[]> {
  const { rows } = await connection.query(publicObjectsSnapshotSql);
  return rows.map(row => ({ key: String(row['key']), state: String(row['state']) }));
}

/**
 * 在团队 SQL 每个文件自己的事务里、提交之前执行的核对（ADMIN-US-290 阶段 M 与复核，失败关闭）。先撤掉这个文件在事务里改的 `search_path`
 * （`SET LOCAL search_path TO DEFAULT`：触发器的定义与基线、事务开头读到的一样按会话默认的设置写出），再核对四件事，任一有偏差就报错、
 * 列出全部偏差，这个文件的事务回滚，偏差不会以开着的状态提交：
 * 1. `public` 里名字以 `rx_team_` 开头的函数，访客与登录账号实际生效的执行权（`has_function_privilege`，`PUBLIC` 的授权两者都算有）必须
 *    恰好是允许名单（{@link clientTeamFunctions}）——名单里的只给登录账号，名单外的谁都不能执行。签名带参数名：平台改了某个命令的参数名
 *    或类型、加了同名的重载，新签名不在名单里，照样报出；之后跟着平台改名单（连同安装基线），先看过新函数再放进来。
 * 2. 访客与登录账号碰不到 `rx_team`：模式的 USAGE、表、视图与序列上的任何权限（含列权限）都不能有（{@link teamClientAccessSql}，与安装集
 *    核对同一条查询）。
 * 3. `triggers` 里守着成员命令的触发器（平台的邀请组合触发器从建出它的 04 起，Admin 的五个与之前就在的那些由调用方给出）都在、调用的
 *    函数不变、对普通会话生效，定义（时机、事件、`UPDATE OF` 的列与 WHEN 条件）与调用的函数的定义摘要是安装基线记下的那一份
 *    （{@link PinnedGuardTrigger}）：`CREATE OR REPLACE TRIGGER … WHEN (false)` 或把触发器函数换成直接放行同样报出。
 * 4. 这个文件在 `public` 里建出或改动的对象（与 `snapshot`，即这个文件事务开头读到的快照比：标识不在快照里是新建，指纹不同是改动），访客或
 *    登录账号能执行或读写的，名字以 `rx_team_` 开头的函数（第 1 条管）之外，必须在 {@link clientTeamPublicObjects} 里、客户端的权限与名单
 *    一致；偏差写明对象、新建还是改动、是否定义者权限与客户端的权限。之前就在、这个文件没碰过的对象（Admin 自己的）不算。
 *
 * 只核对，不收回、不授予：阶段 M 的六个成员与邀请命令本来就由团队 SQL 03、04 授给登录账号。名单里的函数要等建出它的那个文件执行之后才在，
 * 所以前面的文件只核对已经建出的函数；`complete` 为 true（最后一个文件）时另要求名单里的都在。
 *
 * @param options - `complete`：这是最后一个团队 SQL 文件，名单里的函数都要在；`triggers`：这个文件提交之前必须在、生效、含义不变的触发器
 *   （{@link guardTriggersAfter}）；`snapshot`：这个文件事务开头 `public` 里的对象（{@link publicObjectsSnapshotSql}）
 * @returns 一条 `DO` 语句
 */
export function teamClientGuardSql(options: {
  complete: boolean;
  triggers: readonly PinnedGuardTrigger[];
  snapshot: readonly PublicObjectState[];
}): string {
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
  SET LOCAL search_path TO DEFAULT;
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
  SELECT drifted || ARRAY(${teamClientAccessSql}) INTO drifted;${guardTriggersSql(options.triggers)}${publicObjectsGuardSql(options.snapshot)}
  IF pg_catalog.cardinality(drifted) > 0 THEN
    RAISE EXCEPTION 'Team SQL would leave the member commands unguarded or open objects in public to clients: %. Admin only lets clients (anon, authenticated) execute the functions in clientTeamFunctions, each by authenticated only, gives clients no access to the rx_team schema or its tables, keeps the triggers guarding the member commands (memberGuardTriggers) present, enabled and defined as recorded in the install baseline (memberGuards: the trigger definition and the md5 of the definition of its function), and lets a team SQL file create or change no other object in public that clients can execute or read than those in clientTeamPublicObjects, with the client privileges listed there, so this team SQL file is rolled back instead of committing it; review the change and update install-check.ts (with the install baseline) together with the platform SQL',
      pg_catalog.array_to_string(drifted, '; ');
  END IF;
END
$guard_team_client_functions$`;
}

/**
 * {@link teamClientGuardSql} 里核对触发器的那一段：给出的每个触发器都在、调用的函数不变、对普通会话生效（`O`），定义与调用的函数的定义
 * 摘要是安装基线的那一份（读不出来的 NULL 同样算不同）；一个触发器有几处偏差就报几条。没有要核对的时为空。
 */
function guardTriggersSql(triggers: readonly PinnedGuardTrigger[]): string {
  if (triggers.length === 0) return '';
  const column = (pick: (trigger: PinnedGuardTrigger) => string) =>
    `pg_catalog.unnest(${textArray(triggers.map(pick))})`;
  return `
  SELECT drifted || ARRAY(
    SELECT pg_catalog.format('%s (%s)', e.key, i.issue)
    FROM ROWS FROM (${column(trigger => trigger.key)}, ${column(trigger => trigger.function)},
        ${column(trigger => trigger.definition)}, ${column(trigger => trigger.functionDigest)}) AS e(key, fn, definition, digest)
      LEFT JOIN (${memberGuardTriggersSql}) AS t ON t.key = e.key
      CROSS JOIN LATERAL pg_catalog.unnest(CASE WHEN t.key IS NULL THEN ARRAY['missing'] ELSE ARRAY[
        CASE WHEN t.function <> e.fn THEN pg_catalog.format('calls %s instead of %s', t.function, e.fn) END,
        CASE WHEN t.enabled <> 'O' THEN pg_catalog.format('tgenabled %s instead of O', t.enabled) END,
        CASE WHEN t.definition IS DISTINCT FROM e.definition
          THEN pg_catalog.format('defined as %s instead of %s', t.definition, e.definition) END,
        CASE WHEN t.function_digest IS DISTINCT FROM e.digest
          THEN pg_catalog.format('function %s has definition md5 %s instead of %s', t.function, t.function_digest, e.digest) END
      ] END) AS i(issue)
    WHERE i.issue IS NOT NULL
    ORDER BY 1) INTO drifted;`;
}

/**
 * {@link teamClientGuardSql} 里核对 `public` 对象的那一段：与事务开头的快照比，这个文件建出或改动的、客户端能访问的对象，名字以 `rx_team_`
 * 开头的函数之外，不在 {@link clientTeamPublicObjects} 里或客户端的权限与名单不同的逐个报出。
 */
function publicObjectsGuardSql(snapshot: readonly PublicObjectState[]): string {
  const allowed = (pick: (object: ClientPublicObject) => string) =>
    `pg_catalog.unnest(${textArray(clientTeamPublicObjects.map(pick))})`;
  return `
  SELECT drifted || ARRAY(
    SELECT pg_catalog.format('public.%s (%s %s by this file%s, clients %s%s)', o.name, o.kind,
        CASE WHEN s.key IS NULL THEN 'created' ELSE 'changed' END, CASE WHEN o.definer THEN ', security definer' ELSE '' END,
        o.clients, CASE WHEN a.name IS NULL THEN ', not in clientTeamPublicObjects' ELSE ' instead of ' || a.clients END)
    FROM (${publicObjectsSql}) AS o
      LEFT JOIN ROWS FROM (pg_catalog.unnest(${textArray(snapshot.map(object => object.key))}),
        pg_catalog.unnest(${textArray(snapshot.map(object => object.state))})) AS s(key, state) ON s.key = o.key
      LEFT JOIN ROWS FROM (${allowed(object => object.kind)}, ${allowed(object => object.name)},
        ${allowed(object => object.clients)}) AS a(class, name, clients) ON a.class = o.class AND a.name = o.name
    WHERE o.clients <> '' AND o.state IS DISTINCT FROM s.state
      AND (a.name IS NULL OR a.clients <> o.clients)
      AND NOT (o.class = 'function' AND pg_catalog.left(o.name, 8) = 'rx_team_')
    ORDER BY 1) INTO drifted;`;
}

/**
 * 一个团队 SQL 文件提交之前必须在、生效、含义不变的守卫触发器（{@link memberGuardTriggers}）：平台的触发器从建出它的那个文件起（{@link
 * platformTeamTriggers} 的 `createdBy`），加上这个文件事务开头就在、调用的函数对、对普通会话生效、定义与调用的函数的定义摘要都是安装基线
 * 那一份的那些（重装时 Admin 的五个已由上一次的产品迁移建出）。团队 SQL 不能删掉、停用或改掉它们的含义；之前就缺了、停用或与基线不同的
 * （不是这个文件干的，例如升级时新的产品迁移要改 Admin 的触发器函数、旧的还在库里）不拦，随后的产品迁移把 Admin 的重建，安装集核对在安装
 * 之后再看一遍。
 *
 * @param index - 团队 SQL 文件在 {@link teamScripts} 里的位置
 * @param before - 这个文件事务开头库里的守卫触发器（{@link captureTeamGuardTriggers}）
 * @param pins - 安装基线记下的守卫触发器的含义（平台建的那几个由 {@link guardPins} 确认都有）
 * @returns 要核对的触发器，按键排序
 */
function guardTriggersAfter(
  index: number,
  before: readonly AdminTeamTriggerRow[],
  pins: Readonly<Record<string, MemberGuardEntry>>
): PinnedGuardTrigger[] {
  const created = new Set<string>();
  for (const trigger of platformTeamTriggers) {
    const at = teamScripts.indexOf(trigger.createdBy);
    if (at < 0)
      throw new Error(
        `Team SQL ${trigger.createdBy}, which creates ${trigger.key}, is not in the install list: update platformTeamTriggers in install-check.ts together with the platform SQL`
      );
    if (at <= index) created.add(trigger.key);
  }
  const intact = (trigger: AdminTeamTrigger, pin: MemberGuardEntry) =>
    before.some(
      row =>
        row.key === trigger.key &&
        row.function === trigger.function &&
        row.enabled === 'O' &&
        row.definition === pin.definition &&
        row.functionDigest === pin.functionDigest
    );
  return memberGuardTriggers.flatMap(trigger => {
    const pin = pins[trigger.key];
    return pin && (created.has(trigger.key) || intact(trigger, pin)) ? [{ ...trigger, ...pin }] : [];
  });
}

/**
 * 安装基线里守着成员命令的触发器的含义（{@link requireMemberGuards}），并确认平台建的那几个都有：安装从建出它们的文件起按基线核对，缺了就
 * 无从核对，在执行任何 SQL 之前报错（失败关闭）。Admin 的触发器只在之前就在、与基线一致时核对，基线里没有某一个时在安装里不核对，由安装集
 * 核对报出。
 */
function guardPins(baseline: InstallBaseline): Readonly<Record<string, MemberGuardEntry>> {
  const pins = requireMemberGuards(baseline);
  const absent = platformTeamTriggers.filter(trigger => !pins[trigger.key]).map(trigger => trigger.key);
  if (absent.length)
    throw new Error(
      `The install baseline has no memberGuards entry for ${absent.join(', ')}: install checks the platform team triggers against it from the team SQL file that creates them; regenerate the baseline with ADMIN_UPDATE_INSTALL_BASELINE=1 (see deploy/README.md)`
    );
  return pins;
}

/** 拒绝团队 SQL 文件时的说法（文件与原因由调用处补上）。 */
const teamFrameHint =
  'install.ts checks the client-executable rx_team_* functions, client access to rx_team, the member command guard triggers and the client-accessible objects the file creates or changes in public inside each team SQL transaction before its own COMMIT, so a team SQL file must be exactly one transaction: BEGIN; as its first statement, COMMIT; as its last, and no other transaction control (COMMIT, END, ROLLBACK, ABORT, BEGIN, START TRANSACTION, SAVEPOINT, RELEASE, PREPARE TRANSACTION) anywhere in between; the file was refused before any SQL ran, update it together with the platform SQL';

/** 团队 SQL 一个文件在安装里的两段（{@link openTeamTransaction}）。 */
interface TeamFile {
  /** 文件开头到它自己的 `BEGIN;`（含）：执行之后事务开着，安装在这里读守卫触发器与 `public` 对象的快照。 */
  readonly begin: string;
  /** 其余部分，去掉末尾的 `COMMIT;`：执行之后事务还开着，安装在同一个事务里执行 {@link teamClientGuardSql} 再提交。 */
  readonly rest: string;
}

/**
 * 团队 SQL 一个文件按事务外框分成两段（{@link TeamFile}）：开头到 `BEGIN;`，与之后到末尾的 `COMMIT;` 之前；两段接起来就是原文去掉
 * `COMMIT;`。按顶层语句核对（{@link topLevelStatements}：注释、字符串与美元引用里的关键字不算）：第一条语句是 `BEGIN`、最后一条是
 * `COMMIT`，中间不能有任何事务控制（大小写不论，与别的语句写在同一行也算）——文件中途的 `commit;` 会把它之前的语句提前提交，核对在那之后
 * 才跑，等于绕过（ADMIN-US-290 阶段 M 评审）。字符串、注释或美元引用没有收尾、无法判定时同样拒绝。不是这个形状时在执行任何 SQL 之前抛错，
 * 写明文件与行号，不退回到让文件自己提交。
 */
function openTeamTransaction(script: string, body: string): TeamFile {
  let statements: SqlStatement[];
  try {
    statements = topLevelStatements(body);
  } catch (error) {
    if (!(error instanceof AmbiguousSqlError)) throw error;
    throw new Error(`Team SQL ${script} cannot be checked: ${error.message} (line ${error.line}); ${teamFrameHint}`, {
      cause: error
    });
  }
  const found = transactionFrameProblem(statements);
  if (found)
    throw new Error(
      `Team SQL ${script} has transaction control outside its BEGIN/COMMIT frame (${found}); ${teamFrameHint}`
    );
  const second = statements[1];
  const last = statements[statements.length - 1];
  // 在第二条语句的起点分开（BEGIN; 与它之后的注释归第一段）；只去掉 COMMIT 本身与它前面的那一个换行，之间的内容原样执行
  return { begin: body.slice(0, second.start), rest: body.slice(second.start, last.start).replace(/\n$/, '') };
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

/** 平台 SQL 的目录：仓库根的 `docker/sql`，打包后是包里自带的那一份（{@link packageFiles}）。 */
export async function platformSqlDirectory(from?: string): Promise<string> {
  return (await packageFiles(from)).platform;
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
 * 库的起点。宿主模式：平台的日志同步 SQL 没装齐（`host-no-platform`）、装齐了但是旧版（`host-platform-outdated`）、协作包要用的名字被宿主的
 * 对象占着（`host-occupied`）、可以装或没装完（`host-ready`）、已装好（`installed`）。两种方式都有的：
 * 这个库是用另一种方式装的（`other-mode`）。独占一个库时：空库、已按本安装集装好、平台对象齐全但是旧版（`platform-outdated`，平台 US-250，误跑过系统表脚本的也算）、
 * 平台登记表里有协作包与给出的应用都不认识的实体（`unknown-application`）、平台对象齐全而团队 SQL 没装齐（ADMIN-US-290）、阶段 M 之前装的库（`admin_private.memberships`
 * 还是表或还有 `admin_private.invitations`，ADMIN-US-290 阶段 M）、阶段 C 之前装的库（还有任何一张搬进 `rx_team` 的存储表，
 * ADMIN-US-290 阶段 C）、只装了产品迁移、平台对象装到一半，或 `public` 里已有安装集之外的对象（平台系统表脚本末尾的整库授权会落到
 * 它们上面；库里已经有平台对象时，升级还会把别的应用对授权函数与分区函数的覆盖换掉）。
 */
export type StartPointKind =
  | 'empty'
  | 'installed'
  | 'platform-outdated'
  | 'unknown-application'
  | 'team-partial'
  | 'pre-team-members'
  | 'pre-team-storage'
  | 'product-only'
  | 'partial'
  | 'occupied'
  | 'other-mode'
  | 'host-no-platform'
  | 'host-platform-outdated'
  | 'host-occupied'
  | 'host-ready';

/**
 * 阶段 C 搬进 `rx_team` 的 Admin 存储表（ADMIN-US-290 阶段 C，构建计划 §3.1、C16）：共享数据、提交、引用、PR、候选、审核、策略、数据模式
 * 与唯一值索引。库里还有任何一张（是表，不是同名视图：阶段 C 的 `public.shared_records` 是平台主干记录上的只读视图）就是阶段 C 之前装的，
 * 起点 `pre-team-storage`：存储不原地搬迁，从空库重建（D-31、D-42 第 4 项）。
 */
export const legacyStorageTables = Object.freeze([
  'admin_private.commits',
  'admin_private.commit_changes',
  'admin_private.refs',
  'admin_private.prs',
  'admin_private.candidates',
  'admin_private.reviews',
  'admin_private.policies',
  'admin_private.schemas',
  'admin_private.record_keys',
  'public.shared_records'
]);

/** 起点判定的结果：类型与判定依据（给运维看的逐条事实）。 */
export interface StartPoint {
  kind: StartPointKind;
  evidence: string[];
}

interface Inventory {
  admin: boolean;
  /** `admin_private` 模式上有宿主模式的标记（{@link hostInstallMarker}）。 */
  host: boolean;
  /** 产品迁移建过工作区表。 */
  workspaces: boolean;
  platform: PlatformState;
  realtime: boolean;
  /** `public` 里不属于扩展、也不是平台系统表或团队 SQL 的对象（表、视图、序列与函数）。 */
  others: string[];
  /** 已装的团队 SQL 文件（按 {@link teamScripts} 的写法）。 */
  team: string[];
  /** 阶段 M 之前的成员与邀请表（`admin_private.memberships` 是表、`admin_private.invitations` 在）。 */
  legacyMembers: string[];
  /** 阶段 C 之前的存储表（{@link legacyStorageTables} 里还在的）。 */
  legacyStorage: string[];
}

async function inventory(connection: InstallConnection): Promise<Inventory> {
  const quote = (names: readonly string[]) => names.map(name => `'${name}'`).join(', ');
  const { rows } = await connection.query(`
    SELECT
      pg_catalog.to_regnamespace('admin_private') IS NOT NULL AS admin,
      coalesce(pg_catalog.obj_description(pg_catalog.to_regnamespace('admin_private')::oid, 'pg_namespace') = ${sqlLiteral(hostInstallMarker)}, false) AS host,
      pg_catalog.to_regclass('admin_private.workspaces') IS NOT NULL AS workspaces,${platformStateColumns},
      pg_catalog.to_regclass('realtime.messages') IS NOT NULL AS realtime,
      ARRAY(
        SELECT c.relname::text FROM pg_catalog.pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'm', 'p', 'S', 'f')
          AND c.relname NOT IN (${quote([...platformTables, ...platformSequences, ...teamPublicRelations])})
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
      ) AS m(found) WHERE m.found IS NOT NULL) AS legacy_members,
      ARRAY(SELECT t FROM pg_catalog.unnest(ARRAY[${quote(legacyStorageTables)}]) WITH ORDINALITY AS l(t, position)
        WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_class c
          WHERE c.oid = pg_catalog.to_regclass(t) AND c.relkind IN ('r', 'p'))
        ORDER BY l.position) AS legacy_storage`);
  const row = rows[0] as {
    admin: boolean;
    host: boolean;
    workspaces: boolean;
    realtime: boolean;
    others: string[];
    team: string[];
    legacy_members: string[];
    legacy_storage: string[];
  };
  return {
    admin: row.admin,
    host: row.host,
    workspaces: row.workspaces,
    platform: platformState(rows[0]),
    realtime: row.realtime,
    others: row.others,
    team: row.team,
    legacyMembers: row.legacy_members,
    legacyStorage: row.legacy_storage
  };
}

/**
 * 协作包在宿主库的 `public` 里要用的名字，取自宿主模式的安装基线；函数写成 `名字()`，与目录快照的 `others` 相同。
 *
 * @remarks
 * 不含 `rx_` 开头的：那是平台的名字，宿主可能自己装过。
 *
 * @param baseline - 调用方给出的基线；没有给时读包里宿主模式的那一份（打成单文件之后找不到包根，读它会报错）
 */
async function hostPublicNames(baseline: InstallBaseline | undefined): Promise<Set<string>> {
  const { relations, functions } = baseline ?? (await readInstallBaseline(undefined, 'host'));
  return new Set([...Object.keys(relations), ...Object.keys(functions).map(key => key.replace(/\(.*$/s, '()'))]);
}

/** 平台登记表里基线不认识的实体（「命名空间.实体」）。 */
async function unknownRegistrations(connection: InstallConnection, baseline: InstallBaseline): Promise<string[]> {
  const { rows } = await connection.query(syncRegistrationsSql);
  return rows.map(row => String(row['key'])).filter(key => !Object.hasOwn(baseline.registrations, key));
}

/** 起点判定依据里「装过产品迁移」的那一条。 */
const productEvidence = 'admin_private exists (product migrations installed)';

/**
 * 判定库的起点（ADMIN-US-281 AC#11，ADMIN-US-290 阶段 A）：空库走首次安装，已按本安装集装好的库走升级；平台对象齐全但是旧版的库（团队 SQL
 * 装没装齐都算，误跑过系统表脚本、表对客户端敞着的也算）同样走升级，升级脚本自己补齐这一版加的表、换上新函数、重做日志、收回客户端的
 * 权限；平台对象齐全、登记表里却有 `baseline` 不认识的实体时停止；平台对象齐全而团队 SQL 没装齐（0～6 个文件：首次安装在平台事务提交之后、团队阶段中途中断，或阶段 A 之前装的库）接着装，也走
 * 升级；平台是这一版、行级安全却关着的库停止（先跑生产权限脚本，日志不用重做），只装了产品迁移的库、
 * 平台对象装到一半的库与 `public` 里有安装集之外的对象的库停止。还没有 `admin_private` 时，`public` 里除了平台对象与团队 SQL 的
 * 对象不能有别的对象：首次安装中途失败留下的库照常接着装；按平台的整套初始化链（含测试夹具与 demo）装过的库、别的应用在用的库都停止。
 * 宿主模式要求平台的日志同步 SQL 已经装齐、是这一版，首次安装时 `public` 里还不能有协作包要用的名字：迁移会对这些名字授权、建策略，而各文件分开
 * 提交，等到后面的文件报错，宿主那张表可能已经对登录账号可读。宿主的其他对象不看。用另一种方式装过的库一律停止。只读目录，不改库。
 *
 * @param connection - 迁移所有者的连接
 * @param mode - 安装方式，默认 `standalone`
 * @param baseline - 这次安装要核对的整份基线，默认读包里不带应用时的那一份：独占一个库时按它认登记过的实体，宿主模式首次安装时按它查同名。
 * 服务端打成单个文件时要给出（{@link InstallOptions.baseline}）
 * @returns 起点与判定依据
 */
export async function detectStartPoint(
  connection: InstallConnection,
  mode: InstallMode = 'standalone',
  baseline?: InstallBaseline
): Promise<StartPoint> {
  const found = await inventory(connection);
  const { tables, functions } = found.platform;
  const missingTeam = teamScripts.filter(script => !found.team.includes(script));
  const evidence = [
    found.admin ? productEvidence : 'no admin_private',
    tables.length ? `platform tables ${tables.length}/${platformTables.length}` : 'no platform tables',
    functions.length ?
      `platform marker functions ${functions.length}/${platformMarkers.length}`
    : 'no platform functions',
    found.team.length ? `team SQL ${found.team.length}/${teamScripts.length}` : 'no team SQL'
  ];
  if (found.admin && found.host !== (mode === 'host')) {
    evidence.push(`this database was installed in ${found.host ? 'host' : 'standalone'} mode, not ${mode}`);
    return { kind: 'other-mode', evidence };
  }
  const platform = platformVerdict(found.platform);
  if (mode === 'host') {
    evidence.push(...platform.evidence);
    if (platform.kind === 'incomplete') return { kind: 'host-no-platform', evidence };
    if (platform.kind === 'outdated') return { kind: 'host-platform-outdated', evidence };
    // 有安装标记时这些名字是上次安装自己建的
    const names = found.admin ? new Set<string>() : await hostPublicNames(baseline);
    const taken = found.others.filter(name => names.has(name));
    if (taken.length) {
      evidence.push(`public already has objects under names this package creates: ${taken.join(', ')}`);
      return { kind: 'host-occupied', evidence };
    }
    if (missingTeam.length) evidence.push(`missing team SQL: ${missingTeam.join(', ')}`);
    return { kind: !missingTeam.length && found.workspaces ? 'installed' : 'host-ready', evidence };
  }
  if (!found.admin && !tables.length && !functions.length && !found.team.length) {
    if (!found.others.length) return { kind: 'empty', evidence };
    evidence.push(
      `public already has other objects: ${found.others.slice(0, 10).join(', ')}${found.others.length > 10 ? ', …' : ''}`
    );
    return { kind: 'occupied', evidence };
  }
  if (found.admin && !tables.length && !functions.length && !found.team.length)
    return { kind: 'product-only', evidence };
  if (found.admin && found.legacyMembers.length) {
    evidence.push(`member tables from before ADMIN-US-290 phase M: ${found.legacyMembers.join(', ')}`);
    return { kind: 'pre-team-members', evidence };
  }
  if (found.admin && found.legacyStorage.length) {
    evidence.push(`storage tables from before ADMIN-US-290 phase C: ${found.legacyStorage.join(', ')}`);
    return { kind: 'pre-team-storage', evidence };
  }
  if (!found.admin && found.others.length) {
    evidence.push(
      `public has objects outside the install set: ${found.others.slice(0, 10).join(', ')}${found.others.length > 10 ? ', …' : ''}`
    );
    return { kind: 'occupied', evidence };
  }
  evidence.push(...platform.evidence);
  if (found.team.length && missingTeam.length) evidence.push(`missing team SQL: ${missingTeam.join(', ')}`);
  if (platform.kind === 'incomplete') return { kind: 'partial', evidence };
  const unknown = await unknownRegistrations(connection, baseline ?? (await readInstallBaseline()));
  if (unknown.length) {
    evidence.push(
      `registered for log sync, but unknown to this package and the given application: ${unknown.join(', ')}`
    );
    return { kind: 'unknown-application', evidence };
  }
  if (platform.kind === 'outdated') return { kind: 'platform-outdated', evidence };
  return { kind: missingTeam.length ? 'team-partial' : 'installed', evidence };
}

/**
 * 起点允许安装：空库首次安装；已装好的库、平台 SQL 是旧版的库、团队 SQL 没装齐的库升级（平台的升级脚本与团队 SQL 每个文件都可以重复执行，重跑
 * 全部就接着装完）；宿主模式下平台的日志同步 SQL 已装齐、是这一版的库。
 */
const installableKinds: readonly StartPointKind[] = [
  'empty',
  'installed',
  'platform-outdated',
  'team-partial',
  'host-ready'
];

/** 起点不允许安装时抛出：带着判定依据与处置办法，库里没有任何变化。 */
export class InstallRefused extends Error {
  constructor(readonly startPoint: StartPoint) {
    const remedy =
      startPoint.kind === 'other-mode' ?
        'Run the install and the check with the mode the database was installed in (ADMIN_INSTALL_MODE, or the mode option): the standalone mode runs the platform scripts again and would replace the caller functions of a host application'
      : startPoint.kind === 'host-no-platform' ?
        'In host mode the host application installs and upgrades the platform log sync SQL itself. Installed, and only row level security or the read policy is reported above: run production/rx-change-grants.sql alone, then restore the grants of your own tables and sequences if 01 ran again. Not installed yet: run 01, 02, 04 and production/rx-change-grants.sql (docker/sql in this package) first, then install again. 01 grants every table and sequence in public to anon and authenticated, and rx-change-grants.sql takes back only the platform objects: record the grants of your own tables and sequences before 01, restore them after the four scripts and compare. The README of this package has the statements for it; see also website/docs/adapters/supabase.md'
      : startPoint.kind === 'host-platform-outdated' ?
        `The platform log sync SQL in this database is an older version than this package: ${platformUpgradeAdvice.host}`
      : startPoint.kind === 'platform-outdated' ?
        `The platform log sync SQL in this database is an older version than this package: ${platformUpgradeAdvice.standalone}`
      : startPoint.kind === 'unknown-application' ?
        'Going on could replace platform functions that belong to the application behind these entities. Give the application directory that declares them (ADMIN_INSTALL_APPLICATION, or the application option). If the database was installed without an application directory, leave the option out. If the tables were registered by hand, declare them in a migration and its install baseline. If they are not needed any more, drop them and delete their rows from public.rx_sync_entity first'
      : startPoint.kind === 'host-occupied' ?
        'They belong to the host application, and the install would grant logged-in users access to them. Rename or move them, then install again'
      : startPoint.kind === 'host-ready' ?
        'The collaboration package is not fully installed in this database: run the install step in host mode'
      : startPoint.kind === 'occupied' ?
        'public is not empty: it holds objects outside the Admin install set (another app, the platform test fixtures or demo SQL); the system tables script grants every table and sequence in public to anon and authenticated, and the upgrade replaces the caller functions; install into an empty Supabase project, or use the host mode (ADMIN_INSTALL_MODE=host) to install next to an existing application'
      : startPoint.kind === 'pre-team-members' ?
        'This database was installed before members and invitations moved to the platform team SQL (ADMIN-US-290 phase M): its member and invitation tables are not converted in place; rebuild from an empty database (D-31, D-42 item 4)'
      : startPoint.kind === 'pre-team-storage' ?
        'This database was installed before shared data, versions, change requests, previews, reviews and the workbench moved to the platform team storage (ADMIN-US-290 phase C): its storage tables are not converted in place; rebuild from an empty database (D-31, D-42 item 4)'
      : startPoint.kind === 'product-only' ?
        'This database only has the product migrations: the platform SQL is not added in place (the system tables script would grant on the existing Admin objects); rebuild from an empty database (D-31)'
      : startPoint.kind === 'team-partial' || startPoint.kind === 'empty' ?
        'This database is not fully installed: run the install step (rx-collaboration:install), it installs or resumes the team SQL before the product migrations'
      : 'The platform objects are half installed: the system tables script is not run again; rebuild from an empty database, or recover a database where the system tables script ran again by mistake in the handbook order (production grants first, then the product migrations, then compare the data)';
    super(
      `Install stopped: the start point is "${startPoint.kind}". Evidence: ${startPoint.evidence.join('; ')}. ${remedy}`
    );
    this.name = 'InstallRefused';
  }
}

/** 重做日志的两个设置在安装里的写法：平台脚本认的名字、安装选项与命令行的环境变量。 */
const changeLogSettings = /rx\.change_log_(?:confirmed|fill)/;

/**
 * 平台升级停在重做日志那一步，要人先看过它列出来的内容（平台 US-250）：整个平台事务已回滚，库里没有任何变化。脚本的报错与提示原样写进消息，
 * 原来的错误在 `cause` 里。看过之后按消息里写的选项（命令行是环境变量）再装一次；安装不替人确认：没有分区、又限制了谁能读的表，确认之后
 * 每一行都会写进所有登录账号都读得到的日志。
 */
export class ChangeLogReview extends Error {
  constructor(cause: Error, hint: string) {
    super(
      `The platform upgrade stopped before the change log was rebuilt, nothing in the database has changed.\n${cause.message}\nHint: ${hint}\nRead every line before going on. For the install step the two settings are ADMIN_INSTALL_CHANGE_LOG_FILL (option changeLogFill), with the columns named exactly as in the hint and separated by commas, and ADMIN_INSTALL_CHANGE_LOG_CONFIRMED=on (option changeLogConfirmed), when every line is fine as the database has it; set them for this one run only. In a shell put the columns in single quotes, so that the double quotes around names such as "giftNote" stay: ADMIN_INSTALL_CHANGE_LOG_FILL='public.items."giftNote",public.items.size'`,
      { cause }
    );
    this.name = 'ChangeLogReview';
  }
}

/** 平台事务里的错误是重做日志停下来等人看（提示里点名了 {@link changeLogSettings}）时，换成 {@link ChangeLogReview}；别的原样返回。 */
function reviewed(error: unknown): unknown {
  const hint = error instanceof Error && 'hint' in error ? error.hint : undefined;
  return typeof hint === 'string' && changeLogSettings.test(hint) ? new ChangeLogReview(error as Error, hint) : error;
}

/** 安装的选项。 */
export interface InstallOptions {
  /** 安装方式，默认 `standalone`；`host` 是装进已有业务的库（宿主模式，见文件说明）。 */
  mode?: InstallMode;
  /**
   * 应用目录：`migrations/*.sql` 与 `install-baseline.json`（见 `application.ts`）。应用的迁移排在协作包的全部迁移之后，示例业务不装。只用于
   * 独占一个库的安装，宿主模式给了就报错。以后每次安装与核对都要给同一个。
   */
  application?: string;
  /** 产品迁移目录，默认 `supabase/migrations`（测试夹具用临时目录）。 */
  migrations?: string;
  /** 平台 SQL 目录，默认仓库根 `docker/sql`。 */
  platform?: string;
  /** 团队 SQL 的根目录（{@link teamScripts} 相对它），默认 `@aiao/rx-plugin-team` 的包根。 */
  team?: string;
  /**
   * 安装集的基线：团队 SQL 的事务里按它的 `memberGuards` 核对守卫触发器的含义（ADMIN-US-290 阶段 M 复核），宿主模式首次安装还按它
   * 查 `public` 里有没有同名的对象。默认读这种安装方式的那一份（与安装集核对同一份）；带应用目录时它是协作包自己的那一部分，应用的加在上面。重新
   * 生成基线的集成用例传入按团队 SQL 现在的样子读出的那一份。
   */
  baseline?: InstallBaseline;
  /**
   * 夹具：执行完这份脚本之后注入失败。平台脚本（ADMIN-US-281 AC#12）：整个平台事务回滚、之后的都不执行；团队 SQL（ADMIN-US-290）：
   * 之前的文件已各自提交，之后的文件与产品迁移都不执行。
   */
  failAfter?: string;
  /**
   * 重做日志停下来列出的内容都看过了，照数据库里现在的样子做（平台设置 `rx.change_log_confirmed`，{@link ChangeLogReview}）。只对这一次的平台
   * 事务有效，只在从旧版平台升级时用得到；宿主模式不执行平台脚本，由宿主写进自己的升级事务。
   */
  changeLogConfirmed?: boolean;
  /**
   * 点名把旧日志里的值填回去的列（平台设置 `rx.change_log_fill`），照报错的提示写，逗号隔开：`public.items."giftNote", public.items.size`。
   * 生效的范围与 {@link InstallOptions.changeLogConfirmed} 相同。
   */
  changeLogFill?: string;
  /** 每一步写一行：判定的起点与依据、装了哪些文件，还有哪个文件因为死锁又执行了一遍。不给就不写。 */
  log?: (line: string) => void;
}

/** 一次安装的结果。 */
export interface InstallReport {
  startPoint: StartPoint;
  /** 首次安装或升级；宿主模式不分，都是 `host`。 */
  mode: 'first' | 'upgrade' | 'host';
  platform: string[];
  /** 执行的团队 SQL（ADMIN-US-290），按执行顺序。 */
  team: string[];
  migrations: string[];
  /** 执行的应用迁移，按执行顺序；没有给应用目录时为空。 */
  application: string[];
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

/** 读出换掉的平台函数（`signatures`，带参数名的签名）现在的定义与执行权（升级事务里、平台脚本之前）。 */
async function readOverrides(connection: InstallConnection, signatures: readonly string[]): Promise<CarriedOverride[]> {
  const names = signatures.map(signature => sqlLiteral(signature.slice(0, signature.indexOf('(')))).join(', ');
  const { rows } = await connection.query(`
    SELECT pg_catalog.format('public.%I(%s)', p.proname, pg_catalog.oidvectortypes(p.proargtypes)) AS signature,
      pg_catalog.pg_get_functiondef(p.oid) AS definition, ${executorsSql} AS executors
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (${names})
    ORDER BY 1`);
  return rows.map(row => ({
    signature: String(row['signature']),
    definition: String(row['definition']),
    executors: row['executors'] as string[]
  }));
}

/** 工具函数脚本之后按原样重建产品覆盖的函数。 */
async function restoreOverrides(connection: InstallConnection, overrides: readonly CarriedOverride[]): Promise<void> {
  for (const override of overrides) await connection.query(override.definition);
}

/** 权限脚本之后把产品覆盖的函数的执行权换回升级之前的那一份。 */
async function restoreExecutors(connection: InstallConnection, overrides: readonly CarriedOverride[]): Promise<void> {
  for (const override of overrides) {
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
 * 在同一个事务里依次执行平台脚本：任一份失败（含注入的失败）整体回滚，库里没有任何变化。事务开头关掉语句时限（重做日志是一整条语句，要多久看
 * 日志有多大），给了重做日志的两个设置时一并写上，都只对这个事务有效。`carried` 是要带着走的函数（升级已装过产品迁移的库时才有）：先读出它们，
 * 工具函数脚本之后按原样重建，权限脚本之后再把执行权换回原样。
 */
async function runPlatform(
  connection: InstallConnection,
  scripts: readonly string[],
  options: InstallOptions,
  carried: readonly string[]
): Promise<{ scripts: string[]; carried: string[] }> {
  const directory = options.platform ?? (await platformSqlDirectory());
  const bodies = await Promise.all(scripts.map(script => readFile(path.join(directory, script), 'utf8')));
  await connection.query('BEGIN');
  try {
    await connection.query('SET LOCAL statement_timeout = 0');
    if (options.changeLogConfirmed) await connection.query("SET LOCAL rx.change_log_confirmed = 'on'");
    if (options.changeLogFill)
      await connection.query(`SET LOCAL rx.change_log_fill = ${sqlLiteral(options.changeLogFill)}`);
    const overrides = carried.length ? await readOverrides(connection, carried) : [];
    for (const [index, script] of scripts.entries()) {
      await connection.query(bodies[index]);
      if (options.failAfter === script) throw new InjectedInstallFailure(script);
      if (script === callerFunctionsScript) await restoreOverrides(connection, overrides);
    }
    await restoreExecutors(connection, overrides);
    await connection.query('COMMIT');
    return { scripts: [...scripts], carried: overrides.map(override => override.signature) };
  } catch (error) {
    await connection.query('ROLLBACK');
    throw reviewed(error);
  }
}

/**
 * 读出团队 SQL 并按事务外框分成两段（{@link openTeamTransaction}）：在执行任何 SQL 之前读，哪个文件不是这个形状时库里没有任何变化。
 */
async function readTeam(options: InstallOptions): Promise<TeamFile[]> {
  const directory = options.team ?? (await teamSqlDirectory());
  return Promise.all(
    teamScripts.map(async script => openTeamTransaction(script, await readFile(path.join(directory, script), 'utf8')))
  );
}

/**
 * 库里平台的邀请预览（`teamOverrides`）带着准入时的定义；没有这个函数，或它还是平台默认的版本（首次安装、从没有准入的版本升级）时没有。
 */
export const gatedPreviewSql = `
  SELECT pg_catalog.pg_get_functiondef(p.oid) AS definition FROM pg_catalog.pg_proc p
  WHERE p.oid = pg_catalog.to_regprocedure('public.rx_team_invitation_preview(text, text, text)')
    AND pg_catalog.strpos(p.prosrc, 'admin_private.invitation_preview_admitted(') > 0`;

/**
 * 逐个执行团队 SQL（ADMIN-US-290 阶段 A、阶段 M 与复核）：每个文件在它自己的事务里执行，不再包一层（文件里的 `BEGIN;` 与 `SET LOCAL`
 * 要求如此）。先执行到文件自己的 `BEGIN;`，在这个事务的开头读一次守卫触发器（{@link captureTeamGuardTriggers}）与 `public` 对象的快照
 * （{@link publicObjectsSnapshotSql}），再执行其余部分，文件末尾的 `COMMIT;` 换成「核对客户端能执行的团队函数、客户端对 `rx_team` 的访问、
 * 守卫触发器（含按安装基线核对定义与调用的函数）与这个文件在 `public` 里建出或改动的、客户端能访问的对象（{@link teamClientGuardSql}，最后
 * 一个文件另要求允许的函数都在），再提交」：有偏差时这个文件不提交。平台的邀请预览原来带着准入（{@link gatedPreviewSql}）的，提交之前按原样
 * 换回来：重装的任何时刻，宿主不放行的人都看不到邀请。某个文件失败时回滚它的事务再抛出：之前的文件已经提交，起点判定为团队
 * SQL 没装齐，重走安装步骤接着装；被数据库当成死锁退掉的，只把这个文件从头再执行一遍（{@link repeatOnDeadlock}）。
 */
async function runTeam(
  connection: InstallConnection,
  files: readonly TeamFile[],
  pins: Readonly<Record<string, MemberGuardEntry>>,
  { failAfter, log }: Pick<InstallOptions, 'failAfter' | 'log'> = {}
): Promise<string[]> {
  for (const [index, script] of teamScripts.entries()) {
    await repeatOnDeadlock(connection, script, () => runTeamFile(connection, files[index], index, pins), log);
    if (failAfter === script) throw new InjectedInstallFailure(script);
  }
  return [...teamScripts];
}

/** 执行一个团队 SQL 文件：它自己的事务，提交之前核对，失败时回滚再抛出（见 {@link runTeam}）。 */
async function runTeamFile(
  connection: InstallConnection,
  { begin, rest }: TeamFile,
  index: number,
  pins: Readonly<Record<string, MemberGuardEntry>>
): Promise<void> {
  try {
    await connection.query(resetTeamSessionSql);
    await connection.query(begin);
    const triggers = guardTriggersAfter(index, await captureTeamGuardTriggers(connection), pins);
    const snapshot = await capturePublicObjects(connection);
    const { rows: previews } = await connection.query(gatedPreviewSql);
    await connection.query(rest);
    for (const preview of previews) await connection.query(String(preview['definition']));
    await connection.query(teamClientGuardSql({ complete: index === teamScripts.length - 1, triggers, snapshot }));
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  }
}

/** 一次安装装什么：核对用的整份基线、跳过哪些协作包迁移、要带着走过平台 SQL 的函数与应用的迁移。 */
interface InstallSet {
  readonly baseline: InstallBaseline;
  readonly skip: readonly string[];
  readonly carried: readonly string[];
  readonly application: readonly Migration[];
}

/**
 * 按选项定下这次装什么。都在执行任何 SQL 之前：应用目录写法不对、应用改写了协作包的条目时，库里没有任何变化。
 *
 * @remarks
 * 不给应用目录时，独占一个库的安装照旧装上示例业务，它换掉的两个平台函数也照旧带着走。
 */
async function resolveInstallSet(options: InstallOptions): Promise<InstallSet> {
  requireOwnDatabase(options.mode, options.application);
  const application = options.application === undefined ? undefined : await readApplication(options.application);
  const baseline = await installSetBaseline(options, application);
  if (application)
    return {
      baseline,
      skip: exampleMigrations,
      carried: [packageOverride, ...Object.keys(application.baseline.overrides)],
      application: application.migrations
    };
  const host = options.mode === 'host';
  return { baseline, skip: host ? exampleMigrations : [], carried: host ? [] : productOverrides, application: [] };
}

/**
 * 按安装清单安装或升级（ADMIN-US-281 AC#1、AC#5、AC#11、AC#12，ADMIN-US-290 AC#1）：先判定起点，空库走首次安装，已装好的库、平台 SQL 是
 * 旧版的库与团队 SQL 没装齐的库走升级，其余停止；平台脚本同一个事务，提交之后逐个执行团队 SQL（每个文件各自的事务），再全量执行产品迁移
 * （每个迁移文件自带事务，不能再包一层），最后是应用的迁移（给了应用目录时）。
 * 生产权限脚本在 Realtime 的消息表上建频道策略，所以要等 Realtime 建好 `realtime.messages` 之后才能安装。
 *
 * @param connection - 迁移所有者（Supabase 的 postgres 角色）的单个连接（{@link SingleConnection}，传连接池时报错）
 * @returns 起点、模式、执行的平台脚本、团队 SQL、产品迁移与应用的迁移
 * @throws InstallRefused 起点是阶段 M 或阶段 C 之前装的库、只装了产品迁移、平台对象装到一半、`public` 里有安装集之外的对象，或登记过协作包与
 * 给出的应用都不认识的实体；宿主模式下是平台的日志同步 SQL 没装齐或是旧版，或协作包要用的名字被宿主占着
 * @throws ChangeLogReview 从旧版平台升级时，重做日志停下来等人看过再定
 * @throws Error 宿主模式给了应用目录、应用目录写法不对，或应用基线改写了协作包的条目：一条 SQL 都没有执行
 */
export async function installAdmin(connection: SingleConnection, options: InstallOptions = {}): Promise<InstallReport> {
  requireSingleConnection(connection, 'installAdmin()');
  return runInstall(connection, options, await resolveInstallSet(options));
}

/** {@link installAdmin} 里碰库的那一半。 */
async function runInstall(
  connection: SingleConnection,
  options: InstallOptions,
  set: InstallSet
): Promise<InstallReport> {
  const log = options.log ?? (() => undefined);
  const startPoint = await detectStartPoint(connection, options.mode, set.baseline);
  log(`start point: ${startPoint.kind} (${startPoint.evidence.join('; ')})`);
  if (!installableKinds.includes(startPoint.kind)) throw new InstallRefused(startPoint);
  const { realtime } = await inventory(connection);
  if (!realtime)
    throw new Error(
      'Realtime has not created realtime.messages yet: the production grants add channel policies on it, install once Realtime is ready'
    );
  const teamFiles = await readTeam(options);
  const pins = guardPins(set.baseline);
  if (options.mode === 'host') return installIntoHost(connection, { options, set, startPoint, teamFiles, pins, log });
  const mode = startPoint.kind === 'empty' ? 'first' : 'upgrade';
  // 升级一个装过产品迁移的库：换掉的平台函数随平台脚本同一个事务按原样重建
  const carry = mode === 'upgrade' && startPoint.evidence.includes(productEvidence);
  const platform = await runPlatform(connection, platformScripts[mode], options, carry ? set.carried : []);
  log(
    `platform SQL (${mode === 'first' ? 'first install' : 'upgrade'}, one transaction): ${platform.scripts.join(', ')}` +
      (platform.carried.length ?
        `; product overrides kept in the same transaction: ${platform.carried.join(', ')}`
      : '')
  );
  const team = await runTeam(connection, teamFiles, pins, options);
  log(
    `team SQL (one transaction per file, client-executable rx_team_* functions, member guard triggers and new client-accessible objects in public checked before each commit, Admin owns rx_caller_grants()): ${team.join(', ')}`
  );
  const migrations = await applyMigrations(connection, options.migrations, set.skip, options.log);
  log(`product migrations: ${migrations.length} files`);
  const application = await applyMigrations(connection, set.application, [], options.log);
  if (application.length) log(`application migrations (${options.application}): ${application.join(', ')}`);
  return { startPoint, mode, platform: platform.scripts, team, migrations, application };
}

/**
 * 宿主模式的安装：先标记安装方式（建出 `admin_private` 模式并写上 {@link hostInstallMarker}，中途失败之后也不会被当成另一种方式的库），再逐个
 * 执行团队 SQL，最后执行通用的产品迁移。不执行任何平台脚本，重跑与首次安装是同一条路径。
 */
async function installIntoHost(
  connection: InstallConnection,
  context: {
    readonly options: InstallOptions;
    readonly set: InstallSet;
    readonly startPoint: StartPoint;
    readonly teamFiles: readonly TeamFile[];
    readonly pins: Readonly<Record<string, MemberGuardEntry>>;
    readonly log: (line: string) => void;
  }
): Promise<InstallReport> {
  const { options, set, startPoint, teamFiles, pins, log } = context;
  await connection.query(
    `CREATE SCHEMA IF NOT EXISTS admin_private; COMMENT ON SCHEMA admin_private IS ${sqlLiteral(hostInstallMarker)};`
  );
  log('host mode: the platform log sync SQL belongs to the host application, no platform script is run');
  const team = await runTeam(connection, teamFiles, pins, options);
  log(`team SQL (one transaction per file, checked before each commit): ${team.join(', ')}`);
  const migrations = await applyMigrations(connection, options.migrations, set.skip, options.log);
  log(`product migrations: ${migrations.length} files, without the ${set.skip.length} example migrations`);
  return { startPoint, mode: 'host', platform: [], team, migrations, application: [] };
}

/**
 * 只装协作包自己的那一份，不装示例业务，也不带应用：生成基线用。
 *
 * @param connection - 迁移所有者的单个连接
 * @param options - 安装的选项；`baseline` 是协作包自己的那一部分
 * @returns 安装的结果
 */
export async function installPackageOnly(
  connection: SingleConnection,
  options: Omit<InstallOptions, 'mode' | 'application'> = {}
): Promise<InstallReport> {
  requireSingleConnection(connection, 'installPackageOnly()');
  const baseline = options.baseline ?? (await readPackageBaseline());
  return runInstall(connection, options, {
    baseline,
    skip: exampleMigrations,
    carried: [packageOverride],
    application: []
  });
}

/** 生成的应用基线开头的说明。 */
const applicationComment =
  "The application's own part of the install baseline: what its migrations add to a database that only has the collaboration package. Generated by rx-admin-collaboration --application-baseline; review every changed line";

/**
 * 生成应用自己的那部分安装基线（应用目录的 `install-baseline.json`）：在一个空库上装好协作包，记下快照，执行应用的迁移，再记一次，两份的差就是
 * 应用的部分。不读目录里现有的那一份，第一次生成时它可以还不在。只算不写文件；库留着装好的样子，用完由调用方删掉。
 *
 * @remarks
 * 应用改写协作包的函数与视图，只有这里比得出来：`public`、`rx_team` 与 `admin_private` 三个模式里的定义在应用的迁移前后各记一次
 * （{@link captureDefinitions}）。安装与核对只比基线里记着的，所以应用的迁移每次改过都要重新生成。`admin_private` 里的表不在比较范围内。
 *
 * @param connection - 空库的迁移所有者的单个连接
 * @param directory - 应用目录，这时只要有 `migrations/*.sql`
 * @param options - 安装的选项里与装哪一份有关的几项
 * @returns 应用的基线
 * @throws Error 应用的迁移写法不对、库不是空的，应用改写或删掉了协作包的函数与视图，或改动了协作包基线里的条目：基线装不下这种改动
 */
export async function generateApplicationBaseline(
  connection: SingleConnection,
  directory: string,
  options: Pick<InstallOptions, 'platform' | 'team' | 'migrations' | 'baseline' | 'log'> = {}
): Promise<ApplicationBaseline> {
  requireSingleConnection(connection, 'generateApplicationBaseline()');
  const files = await readApplicationMigrations(directory);
  const own = options.baseline ?? (await readPackageBaseline());
  const startPoint = await detectStartPoint(connection, 'standalone', own);
  if (startPoint.kind !== 'empty')
    throw new Error(
      `The application baseline is generated on an empty database, this one is "${startPoint.kind}" (${startPoint.evidence.join('; ')}): leftovers of earlier versions would end up in the baseline. Nothing was run`
    );
  await installPackageOnly(connection, { ...options, baseline: own });
  const before = await captureInstallSet(connection);
  const definitions = await captureDefinitions(connection);
  await applyMigrations(connection, files, [], options.log);
  const now = await captureDefinitions(connection);
  const rewritten = Object.keys(definitions).filter(key => now[key] !== definitions[key]);
  if (rewritten.length)
    throw new Error(
      `The application migrations rewrite or drop functions and views of the collaboration package: ${rewritten.join('; ')}. The only ones an application may replace are ${applicationOverrides.join(' and ')}; give its own functions and views other names`
    );
  const part = applicationPart(before, await captureInstallSet(connection), applicationComment);
  const deviations = await verifyAgainst(connection, mergeApplicationBaseline(own, part), {});
  if (deviations.length)
    throw new Error(
      `The application migrations change objects of the collaboration package, no baseline can hold that: ${deviations.join('; ')}`
    );
  return part;
}

/**
 * 在已按本安装集装好的库上只重跑产品迁移（迁移幂等的用例与逐文件重跑的夹具用），一并先重跑团队 SQL（ADMIN-US-290：产品迁移
 * 依赖团队 SQL 建的角色与表；与安装一样在每个文件的事务里做同样的核对，守卫触发器按登记的安装基线）：起点不是「已装好」时拒绝，所以
 * 不能用它在空库、平台 SQL 是旧版、团队 SQL 没装齐、阶段 M 或阶段 C 之前装的、只装了产品迁移的库上绕过安装清单。团队 SQL 每个文件的「开头到 BEGIN、快照、
 * 其余部分、核对、提交」是几条消息，要落在同一个连接上：只收单个连接（{@link SingleConnection}），传连接池时在发出任何语句之前报错；
 * 集成用例经 `test-database.testing.ts` 的 `rerunProductMigrationsOn()` 借出连接再调。
 *
 * @param connection - 迁移所有者的单个连接
 * @param directory - 产品迁移目录，默认 `supabase/migrations`
 * @param application - 应用目录，与安装时给的一致；它的迁移排在最后
 * @returns 执行的产品迁移与应用的迁移
 */
export async function rerunProductMigrations(
  connection: SingleConnection,
  directory?: string,
  application?: string
): Promise<string[]> {
  requireSingleConnection(connection, 'rerunProductMigrations()');
  const set = await resolveInstallSet({ application });
  const startPoint = await detectStartPoint(connection, 'standalone', set.baseline);
  if (startPoint.kind !== 'installed') throw new InstallRefused(startPoint);
  const files = await readTeam({});
  await runTeam(connection, files, guardPins(set.baseline));
  return [
    ...(await applyMigrations(connection, directory, set.skip)),
    ...(await applyMigrations(connection, set.application))
  ];
}
