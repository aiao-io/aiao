import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { roleIds, rolePresets } from '../roles.js';
import {
  applicationOverrides,
  mergeApplicationBaseline,
  readApplication,
  requireOwnDatabase,
  type ApplicationBaseline,
  type InstallApplication
} from './application.js';
import type { InstallConnection, InstallMode } from './install.js';
import { packageFiles } from './package-files.js';
import { platformUpgradeAdvice, platformVerdict, readPlatformState } from './platform-sql.js';

/**
 * 安装集核对（ADMIN-US-281 AC#2、AC#5、AC#6、AC#9，ADMIN-US-290 AC#1），取代原来「public 里 AiaoRX 的对象只有授权函数」的核对。
 *
 * 把库里的 `public` 与团队 SQL 的 `rx_team` 模式同登记的基线（`supabase/install-baseline.json`，由一次干净的安装生成）逐项比对
 * （`public` 的对象照旧不带模式名，`rx_team` 的对象带 `rx_team.` 前缀）：
 * - 平台对象齐全、没有多出来的表与函数（测试夹具、demo 的 SQL 都会多出对象）；
 * - 授权函数 `rx_caller_grants()`、分区函数 `rx_caller_buckets()`、变更历史的编辑判定 `rx_caller_can_edit()` 与平台的邀请预览
 *   `rx_team_invitation_preview()` 是产品迁移的版本；
 * - 访客、登录账号与专用角色能执行的函数、对每张表与视图的权限与基线一致；客户端能执行的 `public.rx_team_*` 函数恰好是允许名单
 *   （{@link clientTeamFunctions}，阶段 M 开放的六个成员与邀请命令加四个读取函数），多出来的、访客也能执行的、缺了的逐个报出；
 * - 成员命令的守卫（ADMIN-US-290 阶段 M）：Admin 挂在平台成员表与邀请表上的五个触发器（{@link adminTeamTriggers}）与平台的邀请组合
 *   触发器（{@link platformTeamTriggers}）对普通会话生效，定义（时机、事件、WHEN 条件）与调用的函数的定义摘要是基线 `memberGuards` 一节
 *   的那一份（{@link compareTeamGuardTriggers}），这些函数再依靠的、协作包自己的函数同样比对（{@link compareMemberGuardFunctions}），
 *   访客与登录账号碰不到 `rx_team` 模式与它的表（{@link teamClientAccessSql}），
 *   有工作区的团队在团队行上存着 Admin 的成员规则（最后一名管理员持有六项权限、邀请只能授予五个角色预设）；成员命令开着而守卫有偏差时
 *   另报一条「成员命令开着却没有 Admin 的守卫」；
 * - 存储在 `rx_team`（ADMIN-US-290 阶段 C 的 AC#12）：退役的 Admin 表一张都不在，Admin 的表引用平台存储的外键齐全，Admin 工作台的每个
 *   PR 都有 `pull_meta`（{@link compareTeamStorage}）；
 * - 每张表与视图上的触发器（含挂在平台日志表与 `rx_team.records` 上的）在、对普通会话生效、调用的函数与触发时机不变；
 * - 独占一个库时，没有函数或视图读了成员数据却不核对邮箱验证（迁移 `202612130280` 的 `unverified_read_paths()`）：应用在两次安装之间手工
 *   加的也报出来；
 * - 每张表的行级安全开关与策略（含 Realtime 消息表上的频道策略）与基线一致；
 * - 安装集建的两个角色（ADMIN-US-290）：协作专用角色与平台命令入口的角色在、继承与绕过行级安全的属性不变，专用角色经继承的
 *   成员资格加入平台命令入口的角色（登录权由部署步骤设置，不核对）；
 * - 种子数据（AC#2）：平台登记表 `rx_sync_entity` 里的同步登记与基线一致，多出来的登记（测试夹具与 demo 的 SQL 登记的实体）
 *   逐个报出；没被安装集登记的实体在平台日志表与变更历史表里留下的行（demo 的种子数据经同步触发器写进去的）逐表、逐实体报出行数。
 *   夹具与 demo 的表删掉之后这些行仍在平台的系统表里，所以单独核对。这一类偏差以 `seed ` 开头。
 * 有偏差时逐表、逐函数、逐角色指出；空列表才算通过。平台的日志同步 SQL 齐全但是旧版时（平台 US-250）不往下比：只报这一条，写明旧在哪里、
 * 去跑安装。退回旧版再升级之后留底的旧日志，客户端碰不到就只提示一句，不算偏差（{@link keptChangeLogs}）。
 *
 * 独占一个库、应用带着自己迁移的（`application`，见 `application.ts`），按协作包自己的基线加上应用的那一份核对。
 *
 * 装进别的应用的库（宿主模式，见 `install.ts`）按另一份基线核对（`supabase/install-baseline-host.json`：协作包装上之后多出来或改掉的那些
 * 对象），只看协作包自己的对象（{@link ownSnapshot}）：宿主自己的表、函数、策略、触发器、同步登记与日志都不算偏差，平台的日志同步
 * SQL 由宿主负责。
 *
 * 基线随安装集变化（新增迁移或平台 SQL 升级）：重新生成见协作包 README（集成用例 `install.integration.spec.ts`
 * 带 `ADMIN_UPDATE_INSTALL_BASELINE=1` 运行），评审时逐行看差异。
 */

/** 核对权限的角色：访客、登录账号、协作专用角色与平台命令入口的角色（ADMIN-US-290：团队 SQL 06 建的 `rx_team_commands`）。 */
export const checkedRoles = Object.freeze(['anon', 'authenticated', 'admin_collaboration', 'rx_team_commands']);
/** 安装集自己建的角色：核对它们在不在、属性与成员资格（访客与登录账号由 Supabase 建，成员关系随服务变化，不核对）。 */
export const installRoles = Object.freeze(['admin_collaboration', 'rx_team_commands']);
/** 核对的模式：`public` 与团队 SQL 的 `rx_team`。 */
const checkedSchemas = Object.freeze(['public', 'rx_team']);
/** 模式里对象的键：`public` 的照旧不带模式名，其余带 `<模式>.` 前缀（`n` 是 pg_namespace 的别名）。 */
const schemaPrefix = "CASE WHEN n.nspname = 'public' THEN '' ELSE n.nspname || '.' END";
const schemaList = checkedSchemas.map(schema => `'${schema}'`).join(', ');
/** 授权函数：协作包换掉的平台函数，应用不能再换。 */
export const packageOverride = 'rx_caller_grants()';
/**
 * 平台留给部署方换掉的三个函数：授权函数归协作包，分区函数与变更历史的编辑判定归应用（{@link applicationOverrides}）。核对它们的定义摘要；
 * 应用没有换的，基线里记的是平台默认的那一份。
 */
export const productOverrides: readonly string[] = Object.freeze([packageOverride, ...applicationOverrides]);
/**
 * 产品迁移覆盖的平台团队函数（ADMIN-US-291）：团队 SQL 03 每次执行都把邀请预览建回没有准入的版本，随后的 `202612020245` 再加上宿主应用的
 * 准入。与 {@link productOverrides} 分开：那三个安装时要带着走过平台 SQL，这一个由紧跟着的迁移写回，只核对定义。
 */
export const teamOverrides = Object.freeze([
  'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text)'
]);
/**
 * 读取判定与两个邀请预览都问的准入（ADMIN-US-291）：预览的正文只按名字调用它们，把其中一个换成恒真、预览一字不改就谁都放行。宿主自己写的
 * `host_admits_caller()` 不在内：每个宿主的都不一样。
 */
export const gateFunctions = Object.freeze([
  'admin_private.caller_verified()',
  'admin_private.invitation_preview_admitted(p_team_id text)'
]);

/**
 * 阶段 M 开放的平台成员与邀请命令（ADMIN-US-290 阶段 M）：团队 SQL 03、04 把它们授给 authenticated，客户端直接调用（成员与邀请只经它们
 * 写），Admin 的规则由团队行上的成员规则（初始化时经 `rx_team.set_member_rules()` 写下）与挂在平台成员表、邀请表上的触发器
 * （{@link adminTeamTriggers}）在 RPC 自己的事务里成立。签名带参数名，平台改了参数名或类型时安装与核对都按「多出来、缺了」报出。
 */
export const openTeamCommands = Object.freeze([
  'rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer)',
  'rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer)',
  'rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text)',
  'rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text)',
  'rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer)',
  'rx_team_leave(p_team_id text)'
]);
/**
 * 客户端（访客与登录账号）能执行的 `public.rx_team_*` 函数的允许名单（ADMIN-US-290 阶段 M，失败关闭）：{@link openTeamCommands} 加上阶段 A
 * 起照旧开放的四个读取函数（邀请预览、成员列表、邀请列表与提交分页），都只给登录账号。团队 SQL 每个文件在自己的事务里提交之前，安装
 * 步骤核对实际生效的执行权恰好是这一份（`install.ts` 的 `teamClientGuardSql`），安装集核对同样逐个报出（{@link compareTeamClientFunctions}）：
 * 平台新加一个客户端能调的团队函数、给访客授了执行权、改了签名，Admin 都要先看过再加进来。
 */
export const clientTeamFunctions = Object.freeze([
  ...openTeamCommands,
  'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text)',
  'rx_team_members(p_team_id text)',
  'rx_team_invitations(p_team_id text)',
  'rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer)'
]);

/** 团队 SQL 在 `public` 里建出或改动、客户端能访问的一个对象：函数（带参数名的签名）或表、视图、序列（名称），与客户端应有的权限。 */
export interface ClientPublicObject {
  readonly kind: 'function' | 'relation';
  readonly name: string;
  /** 访客与登录账号实际生效的权限，写成 `anon [EXECUTE], authenticated [EXECUTE]`（谁都没有的角色不写）。 */
  readonly clients: string;
}
/**
 * 团队 SQL 在 `public` 里建出或改动、客户端（访客与登录账号）能执行或读写的对象的允许名单（ADMIN-US-290 阶段 M 复核，失败关闭）：名字以
 * `rx_team_` 开头的函数由 {@link clientTeamFunctions} 管，此外只有 02 的作用域函数（授权函数之上按权限取作用域键，RLS 与读取函数都用它，
 * 访客与登录账号都能执行）与 06 的只读投影 `rx_team_refs`（只给登录账号读）。安装在每个团队 SQL 文件的事务里、提交之前，把这个文件建出或
 * 改动（与事务开头的快照比）的、客户端能访问的对象逐个对照这一份，不在名单里或客户端的权限与名单不同时这个文件回滚（`install.ts` 的
 * `teamClientGuardSql`）；Supabase 的默认权限让 `public` 里新建的函数、表与视图访客与登录账号都能用，平台多建一个就是多开一个口子。之前就在、
 * 这个文件没碰过的对象（Admin 自己的）不算；客户端碰不到的新对象由安装集核对照旧报成多出来的对象。
 */
export const clientTeamPublicObjects: readonly ClientPublicObject[] = Object.freeze([
  {
    kind: 'function',
    name: 'rx_caller_scopes(p_permission text)',
    clients: 'anon [EXECUTE], authenticated [EXECUTE]'
  },
  { kind: 'relation', name: 'rx_team_refs', clients: 'authenticated [SELECT]' }
]);

/** 守着成员命令的一个触发器（Admin 的，或平台的）：键（「模式.表.触发器」）与调用的函数。 */
export interface AdminTeamTrigger {
  readonly key: string;
  readonly function: string;
}
/** 平台团队 SQL 建的一个守着成员命令的触发器：另记下建出它的团队 SQL 文件（安装从这个文件起要求它在）。 */
export interface PlatformTeamTrigger extends AdminTeamTrigger {
  readonly createdBy: string;
}
/**
 * Admin 挂在平台成员表与邀请表上的五个触发器（ADMIN-US-290 阶段 M，迁移 `202612190290_team_member_events.sql`），按键排序：邀请权限按词表
 * 顺序去重、邀请人失权之后不能拒绝、邮箱未验证的成员不能退出三条 BEFORE 规则，以及在 RPC 的事务里写审计、通知、修订号与广播的两个 AFTER
 * 触发器。它们必须对普通会话生效（`tgenabled = 'O'`）：只在复制会话里触发（R）或停用（D）时，成员命令开着却没有守卫。
 */
export const adminTeamTriggers: readonly AdminTeamTrigger[] = Object.freeze([
  {
    key: 'rx_team.invitations.admin_invitations_decline_usable',
    function: 'admin_private.invitation_decline_usable()'
  },
  { key: 'rx_team.invitations.admin_invitations_events', function: 'admin_private.invitation_events()' },
  { key: 'rx_team.invitations.admin_invitations_order', function: 'admin_private.invitation_order()' },
  { key: 'rx_team.members.admin_members_events', function: 'admin_private.member_events()' },
  { key: 'rx_team.members.admin_members_leave_verified', function: 'admin_private.member_leave_verified()' }
]);

/**
 * 平台团队 SQL 建的、守着 Admin 成员规则的触发器（ADMIN-US-290 阶段 M 评审）：Admin 的「邀请只能授予五个角色预设」只由平台 04 的
 * `invitations_permission_sets`（按团队行上的成员规则核对邀请的权限组合）执行，Admin 自己的 `admin_invitations_order` 只去重排序、不核对
 * 预设。它和 Admin 的五个触发器一样必须在、调用的函数不变、对普通会话生效。
 */
export const platformTeamTriggers: readonly PlatformTeamTrigger[] = Object.freeze([
  {
    key: 'rx_team.invitations.invitations_permission_sets',
    function: 'rx_team.invitation_permissions_allowed()',
    createdBy: 'sql/04-members.sql'
  }
]);
/**
 * 退役的 Admin 表（ADMIN-US-290 阶段 C 的 AC#12，构建计划 §3.1）：阶段 C 搬进 `rx_team` 的九张存储表与 `public.shared_records`，加上
 * 阶段 M 退役的成员表（现在是兼容视图）与邀请表。装好的库里一张都不能是表（安装集核对的 teamStorageOnly）；阶段 C 之前装的库安装步骤以
 * 起点 `pre-team-storage` 拒绝（`install.ts`）。
 */
export const retiredAdminTables = Object.freeze([
  'admin_private.commits',
  'admin_private.commit_changes',
  'admin_private.refs',
  'admin_private.prs',
  'admin_private.candidates',
  'admin_private.reviews',
  'admin_private.policies',
  'admin_private.schemas',
  'admin_private.record_keys',
  'public.shared_records',
  'admin_private.memberships',
  'admin_private.invitations'
]);

/** 一条外键：引用方的表（「模式.表」）、按顺序的列与被引用的表。 */
export interface StorageForeignKey {
  readonly table: string;
  readonly columns: readonly string[];
  readonly references: string;
}
/**
 * Admin 的表引用平台存储的外键（ADMIN-US-290 阶段 C 的 AC#12，构建计划 §3.2～§3.4）：工作区指向平台的团队与工作台，四张附表指向它们补充的
 * 平台行，分支的起点与原起点指向平台的提交，讨论与通知指向平台的 PR 与候选。少一条，Admin 的行就可能指着平台上不存在的东西（安装集核对的
 * teamStorageForeignKeys）。
 */
export const teamStorageForeignKeys: readonly StorageForeignKey[] = Object.freeze([
  { table: 'admin_private.workspaces', columns: ['team_id'], references: 'rx_team.teams' },
  { table: 'admin_private.workspaces', columns: ['team_id', 'app_id'], references: 'rx_team.workbenches' },
  { table: 'admin_private.pull_meta', columns: ['team_id', 'app_id', 'pull_id'], references: 'rx_team.pulls' },
  {
    table: 'admin_private.pull_meta',
    columns: ['team_id', 'app_id', 'candidate_id'],
    references: 'rx_team.candidates'
  },
  {
    table: 'admin_private.candidate_meta',
    columns: ['team_id', 'app_id', 'candidate_id'],
    references: 'rx_team.candidates'
  },
  {
    table: 'admin_private.review_meta',
    columns: ['team_id', 'app_id', 'pull_id', 'seq'],
    references: 'rx_team.reviews'
  },
  {
    table: 'admin_private.schema_meta',
    columns: ['team_id', 'app_id', 'version'],
    references: 'rx_team.schema_versions'
  },
  { table: 'admin_private.tasks', columns: ['team_id', 'app_id', 'base'], references: 'rx_team.commits' },
  { table: 'admin_private.tasks', columns: ['team_id', 'app_id', 'origin_base'], references: 'rx_team.commits' },
  { table: 'admin_private.threads', columns: ['team_id', 'app_id', 'pr_id'], references: 'rx_team.pulls' },
  { table: 'admin_private.threads', columns: ['team_id', 'app_id', 'candidate_id'], references: 'rx_team.candidates' },
  {
    table: 'admin_private.threads',
    columns: ['team_id', 'app_id', 'resolved_candidate_id'],
    references: 'rx_team.candidates'
  },
  { table: 'admin_private.notifications', columns: ['team_id', 'app_id', 'pr_id'], references: 'rx_team.pulls' },
  {
    table: 'admin_private.notifications',
    columns: ['team_id', 'app_id', 'candidate_id'],
    references: 'rx_team.candidates'
  }
]);
/** 存储切到 `rx_team` 之后安装集核对读的事实（{@link captureTeamStorage}）。 */
export interface TeamStorageFacts {
  /** 还是表的退役表（{@link retiredAdminTables}） */
  readonly retired: readonly string[];
  /** `admin_private` 的表引用 `rx_team` 的外键 */
  readonly foreignKeys: readonly StorageForeignKey[];
  /** Admin 工作台里没有 `pull_meta` 的 PR（「团队/应用/PR」） */
  readonly pullsWithoutMeta: readonly string[];
}

/**
 * 存储切到 `rx_team` 之后的核对（ADMIN-US-290 阶段 C 的 AC#12，构建计划 §10.2）：teamStorageOnly（退役的表一张都不在）、
 * teamStorageForeignKeys（{@link teamStorageForeignKeys} 都在，列与被引用的表一致）与 pullMetaComplete（Admin 工作台的每个 PR 都有
 * `pull_meta`）。挂在 `rx_team.records` 上的触发器记在基线里，与别的触发器一样核对。
 *
 * @param facts - 库里读出的事实
 * @returns 逐条偏差；空数组表示通过
 */
export function compareTeamStorage(facts: TeamStorageFacts): string[] {
  const out = facts.retired.map(
    table => `retired table ${table} is still installed (ADMIN-US-290 phase C keeps this data in rx_team)`
  );
  for (const expected of teamStorageForeignKeys) {
    const found = facts.foreignKeys.some(
      key =>
        key.table === expected.table &&
        key.references === expected.references &&
        key.columns.join(',') === expected.columns.join(',')
    );
    if (!found)
      out.push(`missing foreign key ${expected.table} (${expected.columns.join(', ')}) -> ${expected.references}`);
  }
  for (const pull of facts.pullsWithoutMeta)
    out.push(`pull ${pull} has no pull_meta (every rx_team.pulls row of an Admin workbench needs one)`);
  return out;
}

/** 守着成员命令的全部触发器：Admin 的五个加平台的邀请组合触发器，按键排序。 */
export const memberGuardTriggers: readonly AdminTeamTrigger[] = Object.freeze(
  [...adminTeamTriggers, ...platformTeamTriggers.map(({ key, function: fn }) => ({ key, function: fn }))].sort(
    (a, b) => (a.key < b.key ? -1 : 1)
  )
);
/**
 * 读守着成员命令的触发器（{@link memberGuardTriggers}：平台成员表与邀请表上名字以 `admin_` 开头的，加平台的邀请组合触发器）：键、调用的
 * 函数、`tgenabled`、定义（`pg_get_triggerdef()`，非 pretty 的写法：表名总带模式名，函数在 `search_path` 里看不见时带模式名——Admin 与
 * 平台的触发器函数在 `admin_private` 与 `rx_team`，会话默认的 `search_path` 里都看不见）与调用的函数的定义摘要（`pg_get_functiondef()` 的
 * md5：函数体、`SET` 的配置、定义者权限、易变性与严格性）。
 */
export const memberGuardTriggersSql = `
    SELECT n.nspname || '.' || c.relname || '.' || t.tgname AS key, t.tgfoid::regprocedure::text AS function,
      t.tgenabled::text AS enabled, pg_catalog.pg_get_triggerdef(t.oid) AS definition,
      pg_catalog.md5(pg_catalog.pg_get_functiondef(t.tgfoid)) AS function_digest
    FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'rx_team' AND c.relname IN ('members', 'invitations') AND NOT t.tgisinternal
      AND (pg_catalog.left(t.tgname, 6) = 'admin_'
        OR t.tgname = ANY (ARRAY[${platformTeamTriggers.map(trigger => `'${trigger.key.slice(trigger.key.lastIndexOf('.') + 1)}'`).join(', ')}]::text[]))
    ORDER BY 1`;
/**
 * 守卫触发器的函数依靠的、协作包自己的函数（ADMIN-US-291），按名称排序：触发器函数调用的 `admin_private` 函数，连同它们再调用的
 * （`install-check.spec.ts` 从迁移里推出来核对）。只核对触发器函数自己的定义时，把 `host_owned_team()` 换成恒真就能关掉全部五个守卫而看不
 * 出来。宿主自己写的 `host_admits_caller()` 不在内：每个宿主的都不一样。
 */
export const memberGuardFunctions = Object.freeze([
  'admin_private.admitted_by_host()',
  'admin_private.ask_host()',
  'admin_private.broadcast(text,text,jsonb)',
  'admin_private.host_owned_team(text)',
  'admin_private.installed_in_host_mode()',
  'admin_private.mask_email(text)',
  'admin_private.member_email(text,text)',
  'admin_private.owned_work(text,text,text)',
  'admin_private.publish_team_event(text,text,text,text,jsonb,jsonb)',
  'admin_private.require_admitted()',
  'admin_private.role_of(text[])',
  'admin_private.team_managers(text)',
  'admin_private.team_operation()',
  'admin_private.team_workspaces(text)'
]);
/** 读守卫触发器依靠的函数（{@link memberGuardFunctions}）：签名、写法（名称、参数与返回类型）与定义摘要；不在的没有行。 */
export const memberGuardFunctionsSql = `
    SELECT f.signature AS key,
      pg_catalog.format('FUNCTION %s.%s(%s) RETURNS %s', n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid),
        pg_catalog.pg_get_function_result(p.oid)) AS definition,
      pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) AS function_digest
    FROM pg_catalog.unnest(ARRAY[${memberGuardFunctions.map(signature => `'${signature}'`).join(', ')}]) WITH ORDINALITY AS f(signature, position)
      JOIN pg_catalog.pg_proc p ON p.oid = pg_catalog.to_regprocedure(f.signature)
      JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    ORDER BY f.position`;
/**
 * 访客与登录账号对 `rx_team` 的访问（ADMIN-US-290 阶段 M 评审，失败关闭）：模式的 USAGE、模式里每张表、视图与序列上的任何权限（含只授给
 * 某几列的列权限，`PUBLIC` 的授权两者都算有），一行一条偏差；没有偏差时没有行。平台的团队数据只经定义者函数读写，客户端碰到它的
 * 表就绕过了 Admin 的成员规则与审计。安装在团队 SQL 每个文件的事务里核对同一条查询（`install.ts` 的 `teamClientGuardSql`）。
 */
export const teamClientAccessSql = `
    SELECT d.deviation FROM (
      SELECT pg_catalog.format('%s has USAGE on schema rx_team', r.role) AS deviation
      FROM pg_catalog.unnest(ARRAY['anon', 'authenticated']) AS r(role)
      WHERE pg_catalog.to_regnamespace('rx_team') IS NOT NULL AND pg_catalog.has_schema_privilege(r.role, 'rx_team', 'USAGE')
      UNION ALL
      SELECT pg_catalog.format('%s holds %s on rx_team.%s', r.role,
          CASE WHEN p.held <> '' THEN p.held ELSE 'column privileges' END, c.relname)
      FROM pg_catalog.pg_class c
        CROSS JOIN pg_catalog.unnest(ARRAY['anon', 'authenticated']) AS r(role)
        CROSS JOIN LATERAL (SELECT pg_catalog.array_to_string(ARRAY(
          SELECT x.privilege
          FROM pg_catalog.unnest(CASE WHEN c.relkind = 'S' THEN ARRAY['USAGE', 'SELECT', 'UPDATE']
            ELSE ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] END) WITH ORDINALITY AS x(privilege, position)
          WHERE CASE WHEN c.relkind = 'S' THEN pg_catalog.has_sequence_privilege(r.role, c.oid, x.privilege)
            ELSE pg_catalog.has_table_privilege(r.role, c.oid, x.privilege) END
          ORDER BY x.position), ', ') AS held) AS p
      WHERE c.relnamespace = pg_catalog.to_regnamespace('rx_team') AND c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
        AND (p.held <> '' OR (c.relkind <> 'S'
          AND pg_catalog.has_any_column_privilege(r.role, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')))
    ) AS d
    ORDER BY 1`;

const tablePrivileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
const sequencePrivileges = ['USAGE', 'SELECT', 'UPDATE'];

/** 一个函数：哪些核对角色能执行，是否定义者权限。 */
export interface FunctionEntry {
  executableBy: string[];
  securityDefiner: boolean;
}
/** 一张表、视图或序列：类型、行级安全开关与各核对角色的权限。 */
export interface RelationEntry {
  kind: string;
  rls: boolean;
  privileges: Record<string, string[]>;
}
/**
 * 安装集建的一个角色：是否继承成员资格、能否绕过行级安全、是否超级用户，与它直接加入的角色（`<角色>`，成员资格带继承时写成
 * `<角色> (inherit)`，按名称排序）。登录权由部署步骤设置（`--service-password`），不在这里。
 */
export interface RoleEntry {
  inherit: boolean;
  bypassRls: boolean;
  superuser: boolean;
  memberOf: string[];
}
/** 一个触发器：调用的函数、触发时机（`pg_trigger.tgtype`）与是否对普通会话生效（停用的、只在复制会话里触发的都不算）。 */
export interface TriggerEntry {
  function: string;
  type: number;
  enabled: boolean;
}
/** 一条策略：命令、角色与条件的摘要。 */
export interface PolicyEntry {
  command: string;
  roles: string[];
  using: string | null;
  check: string | null;
}
/** 平台登记表里的一条同步登记：实体映射的表（「命名空间.表」）与分区列。 */
export interface RegistrationEntry {
  table: string;
  bucketColumn: string | null;
  bucketScope?: string;
}
/**
 * 守着成员命令的一个触发器的含义（ADMIN-US-290 阶段 M 复核）：只核对在、函数名与 `tgenabled` 时，`CREATE OR REPLACE TRIGGER … WHEN (false)`
 * 或把触发器函数换成直接放行都看不出来，所以基线另记下这两项。触发器依靠的函数（{@link memberGuardFunctions}）用同一个形状。
 */
export interface MemberGuardEntry {
  /**
   * 触发器的定义（{@link memberGuardTriggersSql} 的 `definition`）：时机、事件、`UPDATE OF` 的列、FOR EACH、WHEN 条件与调用的函数；依靠的
   * 函数是它的名称、参数与返回类型。
   */
  definition: string;
  /** 调用的函数（依靠的函数是它自己）的定义摘要（`pg_get_functiondef()` 的 md5）。 */
  functionDigest: string;
}
/** 安装集的快照（基线与实际用同一个形状）。 */
export interface InstallSnapshot {
  functions: Record<string, FunctionEntry>;
  relations: Record<string, RelationEntry>;
  /** `public` 里表与视图上的触发器，键是「表.触发器」。 */
  triggers: Record<string, TriggerEntry>;
  policies: Record<string, PolicyEntry>;
  /** 产品覆盖的四个平台函数（{@link productOverrides} 与 {@link teamOverrides}）与两道准入（{@link gateFunctions}）的定义摘要（md5）。 */
  overrides: Record<string, string>;
  /** 平台登记表 `rx_sync_entity` 里的同步登记，键是「命名空间.实体」：安装集登记的就是产品迁移经辅助步骤登记的那几个实体。 */
  registrations: Record<string, RegistrationEntry>;
  /** 安装集建的角色（{@link installRoles}），键是角色名；不存在的角色不出现。 */
  roles: Record<string, RoleEntry>;
  /**
   * 守着成员命令的触发器（{@link memberGuardTriggers}）的含义，键是触发器的键；随后是它们依靠的函数（{@link memberGuardFunctions}），键是
   * 函数的签名。不存在的不出现。
   */
  memberGuards: Record<string, MemberGuardEntry>;
}
/**
 * 种子行：一个没被安装集登记的实体在平台日志表或变更历史表里留下的行数（测试夹具、demo 的 SQL 或手工写进去的数据）。
 * 只在核对时按基线的登记读，不进基线。
 */
export interface SeedRows {
  /** 平台表：`rx_change` 或 `rx_change_history`。 */
  table: string;
  /** 「命名空间.实体」。 */
  entity: string;
  rows: number;
}
/** 登记的基线：快照加一段说明。 */
export interface InstallBaseline extends InstallSnapshot {
  $comment: string;
}

const sorted = (values: Iterable<string>) => [...values].sort();
/** SQL 字符串字面量（标准字符串：单引号成对写）。 */
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
/** 平台的某张系统表在不在（空库、平台对象装到一半的库上没有）。 */
async function platformTable(connection: InstallConnection, table: string): Promise<boolean> {
  const { rows } = await connection.query(
    `SELECT pg_catalog.to_regclass(${literal(`public.${table}`)}) IS NOT NULL AS present`
  );
  return rows[0]?.['present'] === true;
}
/** 读平台登记表 `rx_sync_entity` 里的同步登记，键是「命名空间.实体」；这张表要已经在。 */
export const syncRegistrationsSql = `
      SELECT e.namespace || '.' || e.entity AS key, e.namespace || '.' || e."tableName" AS "table", e."bucketColumn" AS bucket,
        to_jsonb(e)->>'bucketScope' AS scope
      FROM public.rx_sync_entity e ORDER BY 1`;
/** 按实体记行的平台表：同步日志与远端变更历史。 */
const entityRowTables = Object.freeze(['rx_change', 'rx_change_history']);

/** 读取库里 `public` 与 `rx_team` 的安装集快照（以迁移所有者连接执行，只读目录）。 */
export async function captureInstallSet(connection: InstallConnection): Promise<InstallSnapshot> {
  const roles = (
    await connection.query(
      `SELECT rolname FROM pg_catalog.pg_roles WHERE rolname IN (${checkedRoles.map(role => `'${role}'`).join(', ')})`
    )
  ).rows.map(row => String(row['rolname']));
  const functions: Record<string, FunctionEntry> = {};
  const functionRows = await connection.query(`
    SELECT p.oid, ${schemaPrefix} || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS signature,
      p.prosecdef AS definer,
      ${roles.map(role => `pg_catalog.has_function_privilege('${role}', p.oid, 'EXECUTE') AS "${role}"`).join(', ')}
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN (${schemaList})
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')`);
  for (const row of functionRows.rows)
    functions[String(row['signature'])] = {
      executableBy: roles.filter(role => row[role] === true).sort(),
      securityDefiner: row['definer'] === true
    };
  const relations: Record<string, RelationEntry> = {};
  const relationRows = await connection.query(`
    SELECT c.oid, ${schemaPrefix} || c.relname AS relname, c.relkind::text AS kind, c.relrowsecurity AS rls
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN (${schemaList}) AND c.relkind IN ('r', 'v', 'p', 'm', 'S', 'f')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`);
  for (const row of relationRows.rows) {
    const kind = String(row['kind']);
    const names = kind === 'S' ? sequencePrivileges : tablePrivileges;
    const check = kind === 'S' ? 'has_sequence_privilege' : 'has_table_privilege';
    const privileges: Record<string, string[]> = {};
    for (const role of roles) {
      const { rows } = await connection.query(
        `SELECT ${names.map(name => `pg_catalog.${check}('${role}', ${Number(row['oid'])}::oid, '${name}') AS "${name}"`).join(', ')}`
      );
      privileges[role] = names.filter(name => rows[0]?.[name] === true);
    }
    relations[String(row['relname'])] = { kind, rls: row['rls'] === true, privileges };
  }
  const triggers: Record<string, TriggerEntry> = {};
  const triggerRows = await connection.query(`
    SELECT ${schemaPrefix} || c.relname || '.' || t.tgname AS key, t.tgfoid::regprocedure::text AS function, t.tgtype AS type,
      t.tgenabled IN ('O', 'A') AS enabled
    FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN (${schemaList}) AND NOT t.tgisinternal`);
  for (const row of triggerRows.rows)
    triggers[String(row['key'])] = {
      function: String(row['function']),
      type: Number(row['type']),
      enabled: row['enabled'] === true
    };
  const policies: Record<string, PolicyEntry> = {};
  const policyRows = await connection.query(`
    SELECT schemaname || '.' || tablename || ':' || policyname AS key, cmd, roles::text[] AS roles,
      CASE WHEN qual IS NULL THEN NULL ELSE pg_catalog.md5(qual) END AS using,
      CASE WHEN with_check IS NULL THEN NULL ELSE pg_catalog.md5(with_check) END AS "check"
    FROM pg_catalog.pg_policies
    WHERE schemaname IN (${schemaList}) OR (schemaname = 'realtime' AND tablename = 'messages')`);
  for (const row of policyRows.rows)
    policies[String(row['key'])] = {
      command: String(row['cmd']),
      roles: sorted(row['roles'] as string[]),
      using: (row['using'] as string | null) ?? null,
      check: (row['check'] as string | null) ?? null
    };
  const overrides: Record<string, string> = {};
  const overrideRows = await connection.query(`
    SELECT f.signature, pg_catalog.md5(pg_catalog.pg_get_functiondef(f.oid)) AS digest
    FROM (
      SELECT p.oid,
        ${schemaPrefix} || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS signature
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'admin_private')
    ) f
    WHERE f.signature = ANY (ARRAY[${[...productOverrides, ...teamOverrides, ...gateFunctions].map(literal).join(', ')}])
    ORDER BY f.signature COLLATE "C"`);
  for (const row of overrideRows.rows) overrides[String(row['signature'])] = String(row['digest']);
  const registrations: Record<string, RegistrationEntry> = {};
  if (await platformTable(connection, 'rx_sync_entity')) {
    const registrationRows = await connection.query(syncRegistrationsSql);
    for (const row of registrationRows.rows)
      registrations[String(row['key'])] = {
        table: String(row['table']),
        bucketColumn: (row['bucket'] as string | null) ?? null,
        ...(typeof row['scope'] === 'string' ? { bucketScope: row['scope'] } : {})
      };
  }
  return {
    functions: sortKeys(functions),
    relations: sortKeys(relations),
    triggers: sortKeys(triggers),
    policies: sortKeys(policies),
    overrides,
    registrations: sortKeys(registrations),
    roles: await captureRoles(connection),
    memberGuards: {
      ...Object.fromEntries(
        (await captureTeamGuardTriggers(connection)).map(row => [
          row.key,
          { definition: row.definition, functionDigest: row.functionDigest }
        ])
      ),
      ...(await captureMemberGuardFunctions(connection))
    }
  };
}

/** 读守卫触发器依靠的函数（{@link memberGuardFunctionsSql}）。 */
async function captureMemberGuardFunctions(connection: InstallConnection): Promise<Record<string, MemberGuardEntry>> {
  const { rows } = await connection.query(memberGuardFunctionsSql);
  return Object.fromEntries(
    rows.map(row => [
      String(row['key']),
      { definition: String(row['definition']), functionDigest: String(row['function_digest']) }
    ])
  );
}

/** 读安装集建的角色（{@link installRoles}）：属性与直接加入的角色（成员资格的继承选项，PostgreSQL 16 起按成员资格记）。 */
async function captureRoles(connection: InstallConnection): Promise<Record<string, RoleEntry>> {
  const { rows } = await connection.query(`
    SELECT r.rolname, r.rolinherit AS inherit, r.rolbypassrls AS bypass_rls, r.rolsuper AS superuser,
      ARRAY(SELECT g.rolname::text || CASE WHEN a.inherit_option THEN ' (inherit)' ELSE '' END
        FROM pg_catalog.pg_auth_members a JOIN pg_catalog.pg_roles g ON g.oid = a.roleid
        WHERE a.member = r.oid ORDER BY 1) AS member_of
    FROM pg_catalog.pg_roles r
    WHERE r.rolname IN (${installRoles.map(role => literal(role)).join(', ')})
    ORDER BY 1`);
  return Object.fromEntries(
    rows.map(row => [
      String(row['rolname']),
      {
        inherit: row['inherit'] === true,
        bypassRls: row['bypass_rls'] === true,
        superuser: row['superuser'] === true,
        memberOf: row['member_of'] as string[]
      }
    ])
  );
}

/**
 * 读平台日志表与变更历史表里没被安装集登记的实体留下的行（`registered` 是基线登记的「命名空间.实体」）。两张表都有以命名空间、
 * 实体开头的索引：沿索引逐个跳到下一个实体，只给没登记的实体计行数，不扫整张日志表。
 */
export async function captureSeedRows(
  connection: InstallConnection,
  registered: readonly string[]
): Promise<SeedRows[]> {
  const seeds: SeedRows[] = [];
  for (const table of entityRowTables) {
    if (!(await platformTable(connection, table))) continue;
    const { rows } = await connection.query(`
      WITH RECURSIVE entities AS (
        (SELECT t.namespace, t.entity FROM public.${table} t ORDER BY t.namespace, t.entity LIMIT 1)
        UNION ALL
        SELECT next.namespace, next.entity FROM entities e CROSS JOIN LATERAL (
          SELECT t.namespace, t.entity FROM public.${table} t
          WHERE (t.namespace, t.entity) > (e.namespace, e.entity)
          ORDER BY t.namespace, t.entity LIMIT 1
        ) next
      )
      SELECT e.namespace || '.' || e.entity AS entity,
        (SELECT pg_catalog.count(*) FROM public.${table} t WHERE t.namespace = e.namespace AND t.entity = e.entity) AS rows
      FROM entities e
      WHERE NOT (${literal(JSON.stringify(registered))}::jsonb ? (e.namespace || '.' || e.entity))
      ORDER BY 1`);
    for (const row of rows) seeds.push({ table, entity: String(row['entity']), rows: Number(row['rows']) });
  }
  return seeds;
}

function sortKeys<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).sort(([a], [b]) =>
      a < b ? -1
      : a > b ? 1
      : 0
    )
  );
}

const missing = (expected: readonly string[], actual: readonly string[]) =>
  expected.filter(item => !actual.includes(item));

function compareFunctions(baseline: InstallSnapshot, actual: InstallSnapshot, out: string[]): void {
  for (const [signature, expected] of Object.entries(baseline.functions)) {
    const found = actual.functions[signature];
    if (!found) {
      out.push(`missing function ${signature}`);
      continue;
    }
    for (const role of missing(found.executableBy, expected.executableBy))
      out.push(`function ${signature} gained execute for ${role}`);
    for (const role of missing(expected.executableBy, found.executableBy))
      out.push(`function ${signature} lost execute for ${role}`);
    if (found.securityDefiner !== expected.securityDefiner)
      out.push(`function ${signature} is now security ${found.securityDefiner ? 'definer' : 'invoker'}`);
  }
  for (const signature of Object.keys(actual.functions))
    if (!baseline.functions[signature])
      out.push(`extra function ${signature} (not in the install set: test fixtures, demo SQL or made by hand)`);
  for (const signature of [...productOverrides, ...teamOverrides]) {
    const expected = baseline.overrides[signature];
    if (expected !== undefined && actual.overrides[signature] !== expected)
      out.push(
        `${signature} is not the product migration version (platform SQL ran again without the product migrations?)`
      );
  }
  for (const signature of gateFunctions) {
    const expected = baseline.overrides[signature];
    if (expected !== undefined && actual.overrides[signature] !== expected)
      out.push(`${signature} is missing or not the product migration version (run the install again)`);
  }
}

/** 退回旧版再升级（或者没跑退回脚本就换回旧版）之后，上一次换下来的旧日志改成这个名字留底。 */
const keptChangeLog = /^rx_change_before_rebuild_\d+$/;
/** 一张表对客户端敞着的地方：行级安全关着，或者核对的哪个角色有哪几项权限；碰不到时为空。 */
const openTo = ({ rls, privileges }: RelationEntry): string[] => [
  ...(rls ? [] : ['row level security disabled']),
  ...Object.entries(privileges).flatMap(([role, names]) => (names.length ? [`${role} [${names.join(', ')}]`] : []))
];

/**
 * 留底的旧日志里客户端碰不到的几张，按名称排序：安装集之外的表，却不算偏差，由 {@link verifyInstallSet} 提示一句。平台以后再升级时要从里面取值，不要删。
 *
 * @param snapshot - 库里的快照
 * @returns `public` 里的表名
 */
export function keptChangeLogs(snapshot: InstallSnapshot): string[] {
  return Object.entries(snapshot.relations)
    .filter(([name, entry]) => keptChangeLog.test(name) && !openTo(entry).length)
    .map(([name]) => name)
    .sort();
}

/** 安装集之外的一张表、视图或序列怎么报；留底的旧日志客户端碰不到时不报。 */
function extraRelation(name: string, entry: RelationEntry): string[] {
  if (!keptChangeLog.test(name))
    return [`extra table or view ${name} (not in the install set: test fixtures, demo SQL or made by hand)`];
  const open = openTo(entry);
  if (!open.length) return [];
  return [
    `old change log ${name} is open to clients (${open.join(', ')}): run REVOKE ALL ON public.${name} FROM PUBLIC, anon, authenticated and ALTER TABLE public.${name} ENABLE ROW LEVEL SECURITY`
  ];
}

function compareRelations(baseline: InstallSnapshot, actual: InstallSnapshot, out: string[]): void {
  for (const [name, expected] of Object.entries(baseline.relations)) {
    const found = actual.relations[name];
    if (!found) {
      out.push(`missing table or view ${name}`);
      continue;
    }
    if (expected.rls && !found.rls) out.push(`row level security disabled on ${name}`);
    if (!expected.rls && found.rls) out.push(`row level security enabled on ${name}`);
    for (const role of Object.keys(expected.privileges)) {
      const have = found.privileges[role] ?? [];
      const want = expected.privileges[role] ?? [];
      const extra = missing(have, want);
      const lost = missing(want, have);
      if (extra.length) out.push(`${role} gained ${extra.join(', ')} on ${name}`);
      if (lost.length) out.push(`${role} lost ${lost.join(', ')} on ${name}`);
    }
  }
  for (const [name, entry] of Object.entries(actual.relations))
    if (!baseline.relations[name]) out.push(...extraRelation(name, entry));
}

function compareTriggers(baseline: InstallSnapshot, actual: InstallSnapshot, out: string[]): void {
  for (const [key, expected] of Object.entries(baseline.triggers)) {
    const found = actual.triggers[key];
    if (!found) out.push(`missing trigger ${key}`);
    else if (expected.enabled && !found.enabled) out.push(`trigger ${key} is disabled`);
    else if (JSON.stringify(found) !== JSON.stringify(expected)) out.push(`trigger ${key} differs from the baseline`);
  }
  for (const key of Object.keys(actual.triggers))
    if (!baseline.triggers[key])
      out.push(`extra trigger ${key} (not in the install set: test fixtures, demo SQL or made by hand)`);
}

function comparePolicies(baseline: InstallSnapshot, actual: InstallSnapshot, out: string[]): void {
  for (const [key, expected] of Object.entries(baseline.policies)) {
    const found = actual.policies[key];
    if (!found) out.push(`missing policy ${key}`);
    else if (JSON.stringify(found) !== JSON.stringify(expected)) out.push(`policy ${key} differs from the baseline`);
  }
  for (const key of Object.keys(actual.policies)) if (!baseline.policies[key]) out.push(`extra policy ${key}`);
}

/** 角色属性的名称（偏差消息里用 PostgreSQL 的写法）。 */
const roleAttributes: readonly (readonly [keyof Omit<RoleEntry, 'memberOf'>, string])[] = [
  ['inherit', 'inherit'],
  ['bypassRls', 'bypassrls'],
  ['superuser', 'superuser']
];

function compareRoles(baseline: InstallSnapshot, actual: InstallSnapshot, out: string[]): void {
  for (const [name, expected] of Object.entries(baseline.roles)) {
    const found = actual.roles[name];
    if (!found) {
      out.push(`missing role ${name}`);
      continue;
    }
    for (const membership of missing(found.memberOf, expected.memberOf))
      out.push(`role ${name} gained membership ${membership}`);
    for (const membership of missing(expected.memberOf, found.memberOf))
      out.push(`role ${name} lost membership ${membership}`);
    for (const [key, attribute] of roleAttributes)
      if (found[key] !== expected[key]) out.push(`role ${name} is now ${found[key] ? '' : 'no'}${attribute}`);
  }
}

const describeRegistration = (entry: RegistrationEntry) =>
  `table ${entry.table}, bucket column ${entry.bucketColumn ?? 'none'}${entry.bucketScope ? `, scope ${entry.bucketScope}` : ''}`;

function compareRegistrations(baseline: InstallSnapshot, actual: InstallSnapshot, out: string[]): void {
  for (const [key, expected] of Object.entries(baseline.registrations)) {
    const found = actual.registrations[key];
    if (!found) out.push(`missing sync registration ${key} on table ${expected.table}`);
    else if (
      found.table !== expected.table ||
      found.bucketColumn !== expected.bucketColumn ||
      found.bucketScope !== expected.bucketScope
    )
      out.push(
        `sync registration ${key} differs from the baseline (${describeRegistration(found)} instead of ${describeRegistration(expected)})`
      );
  }
  for (const [key, found] of Object.entries(actual.registrations))
    if (!baseline.registrations[key])
      out.push(
        `seed sync registration ${key} on table ${found.table} (not in the install set: test fixtures, demo SQL or made by hand)`
      );
}

/**
 * 比对快照与基线，返回逐条偏差；空数组表示通过。`seeds` 是 {@link captureSeedRows} 按这份基线读到的种子行。
 */
export function compareInstallSet(
  baseline: InstallSnapshot,
  actual: InstallSnapshot,
  seeds: readonly SeedRows[] = []
): string[] {
  const out: string[] = [];
  compareFunctions(baseline, actual, out);
  compareRelations(baseline, actual, out);
  compareTriggers(baseline, actual, out);
  comparePolicies(baseline, actual, out);
  compareRegistrations(baseline, actual, out);
  compareRoles(baseline, actual, out);
  for (const seed of seeds)
    out.push(
      `seed rows in ${seed.table} for ${seed.entity}: ${seed.rows} (entity not registered by the install set: test fixtures, demo SQL or made by hand)`
    );
  return out;
}

/** 访客与登录账号：核对客户端能执行的团队函数时看的两个角色（`PUBLIC` 的执行权两者都有）。 */
const clientRoles = Object.freeze(['anon', 'authenticated']);

/**
 * 客户端能执行的团队函数与允许名单（{@link clientTeamFunctions}）比对（ADMIN-US-290 阶段 M，失败关闭）：允许的函数必须在、只给登录账号；
 * 其余 `public.rx_team_*` 函数访客与登录账号都不能执行。执行权按实际生效的算（快照里的 `has_function_privilege`，`PUBLIC` 的授权
 * 访客与登录账号都算有），与安装步骤的核对同一口径。
 *
 * @param actual - 库里的安装集快照
 * @returns 逐条偏差；空数组表示通过
 */
export function compareTeamClientFunctions(actual: InstallSnapshot): string[] {
  const out: string[] = [];
  for (const signature of clientTeamFunctions) {
    const found = actual.functions[signature];
    if (!found) {
      out.push(`missing client team function ${signature}`);
      continue;
    }
    if (found.executableBy.includes('anon')) out.push(`client team function ${signature} is executable by anon`);
    if (!found.executableBy.includes('authenticated'))
      out.push(`client team function ${signature} lost execute for authenticated`);
  }
  for (const [signature, entry] of Object.entries(actual.functions)) {
    if (!signature.startsWith('rx_team_') || clientTeamFunctions.includes(signature)) continue;
    const holders = entry.executableBy.filter(role => clientRoles.includes(role));
    if (holders.length)
      out.push(
        `unexpected client-executable team function ${signature} (executable by ${holders.join(', ')}; not in clientTeamFunctions)`
      );
  }
  return out;
}

/** 库里守着成员命令的一个触发器：键、调用的函数、`pg_trigger.tgenabled`（O、R、A、D）、定义与调用的函数的定义摘要。 */
export interface AdminTeamTriggerRow extends Readonly<MemberGuardEntry> {
  readonly key: string;
  readonly function: string;
  readonly enabled: string;
}

/**
 * 守着成员命令的触发器（{@link memberGuardTriggers}：Admin 的五个与平台的邀请组合触发器）在不在、调用的函数对不对、是否对普通会话
 * 生效（`O`），定义（时机、事件、WHEN 条件）与调用的函数的定义摘要是不是基线 `memberGuards` 一节的那一份（ADMIN-US-290 阶段 M 复核）。
 * 偏差写明是 Admin 的还是平台的；基线里没有某个触发器时同样报出（要重新生成基线），不当作一致。
 *
 * @param rows - 库里的这些触发器（{@link captureTeamGuardTriggers}）
 * @param pins - 基线记下的含义（{@link requireMemberGuards}）
 * @returns 逐条偏差；空数组表示通过
 */
export function compareTeamGuardTriggers(
  rows: readonly AdminTeamTriggerRow[],
  pins: Readonly<Record<string, MemberGuardEntry>>
): string[] {
  return memberGuardTriggers.flatMap(expected =>
    guardTriggerDeviations(
      expected,
      rows.find(row => row.key === expected.key),
      pins[expected.key]
    )
  );
}

/** {@link compareTeamGuardTriggers} 里的一个触发器。 */
function guardTriggerDeviations(
  expected: AdminTeamTrigger,
  found: AdminTeamTriggerRow | undefined,
  pin: MemberGuardEntry | undefined
): string[] {
  const owner = platformTeamTriggers.some(trigger => trigger.key === expected.key) ? 'platform' : 'Admin';
  const name = `${owner} team trigger ${expected.key}`;
  if (!found) return [`missing ${name}`];
  const out: string[] = [];
  if (found.function !== expected.function) out.push(`${name} calls ${found.function} instead of ${expected.function}`);
  if (found.enabled !== 'O')
    out.push(`${name} is not enabled for ordinary sessions (tgenabled ${found.enabled} instead of O)`);
  if (!pin) return [...out, `${name} has no entry in the install baseline (memberGuards): regenerate the baseline`];
  if (found.definition !== pin.definition)
    out.push(`${name} is defined as ${found.definition} instead of ${pin.definition}`);
  if (found.functionDigest !== pin.functionDigest)
    out.push(
      `${name} calls ${found.function}, whose definition differs from the install baseline (md5 ${found.functionDigest} instead of ${pin.functionDigest})`
    );
  return out;
}

/**
 * 守卫触发器依靠的函数（{@link memberGuardFunctions}）的定义是不是基线 `memberGuards` 一节的那一份（ADMIN-US-291）：缺了、改了都报出，
 * 基线里没有某一个时同样报出（要重新生成基线），不当作一致。
 *
 * @param actual - 库里的 `memberGuards` 一节（{@link captureInstallSet}）
 * @param pins - 基线记下的含义（{@link requireMemberGuards}）
 * @returns 逐条偏差；空数组表示通过
 */
export function compareMemberGuardFunctions(
  actual: Readonly<Partial<Record<string, MemberGuardEntry>>>,
  pins: Readonly<Partial<Record<string, MemberGuardEntry>>>
): string[] {
  return memberGuardFunctions.flatMap(signature => {
    const name = `function ${signature}, which the member guards rely on`;
    const found = actual[signature];
    const pin = pins[signature];
    if (!found) return [`missing ${name}`];
    if (!pin) return [`${name}, has no entry in the install baseline (memberGuards): regenerate the baseline`];
    if (found.functionDigest === pin.functionDigest) return [];
    return [
      `${name}, differs from the install baseline (md5 ${found.functionDigest} instead of ${pin.functionDigest})`
    ];
  });
}

/**
 * 基线里守着成员命令的触发器的含义（`memberGuards` 一节）。没有这一节的旧基线直接报错、要求重新生成：缺了它时核对与安装都无从比对
 * 触发器的定义，不能当作没有偏差。
 *
 * @param baseline - 登记的基线
 * @returns `memberGuards` 一节
 * @throws Error 基线没有 `memberGuards` 一节
 */
export function requireMemberGuards(baseline: InstallBaseline): Readonly<Record<string, MemberGuardEntry>> {
  const guards = (baseline as Partial<InstallBaseline>).memberGuards;
  if (guards) return guards;
  throw new Error(
    'supabase/install-baseline.json has no memberGuards section (the definitions of the triggers guarding the member commands, ADMIN-US-290 phase M): regenerate the baseline with ADMIN_UPDATE_INSTALL_BASELINE=1 (see deploy/README.md)'
  );
}

/** 有工作区的一个团队在团队行上存的成员规则（`rx_team.teams` 的两列）。 */
export interface TeamMemberRulesRow {
  readonly teamId: string;
  readonly lastAdmin: readonly string[];
  readonly sets: readonly (readonly string[])[] | null;
}

/**
 * 有工作区的团队在团队行上存的成员规则是不是 Admin 的版本（ADMIN-US-290 阶段 M，M2）：最后一名管理员要持有六项权限，邀请只能授予五个
 * 角色预设（按 `roleIds` 的顺序、每组按词表顺序，与 `rx_team.set_member_rules()` 规整之后存下的一致）。
 *
 * @param rows - 有工作区的团队的成员规则
 * @returns 逐条偏差；空数组表示通过
 */
export function compareTeamMemberRules(rows: readonly TeamMemberRulesRow[]): string[] {
  const six = [...rolePresets.admin];
  const presets = roleIds.map(id => [...rolePresets[id]]);
  const out: string[] = [];
  for (const row of rows) {
    if (JSON.stringify(row.lastAdmin) !== JSON.stringify(six))
      out.push(
        `team ${row.teamId} member rules: last admin holds ${row.lastAdmin.join(', ')} instead of ${six.join(', ')}`
      );
    if (row.sets === null)
      out.push(
        `team ${row.teamId} member rules: invitations may grant any permission set instead of the five role presets`
      );
    else if (JSON.stringify(row.sets) !== JSON.stringify(presets))
      out.push(`team ${row.teamId} member rules: invitation permission sets differ from the five role presets`);
  }
  return out;
}

/**
 * 成员命令开着而守卫有偏差时另报的一条（ADMIN-US-290 阶段 M 的安装窗口，G8）：六个成员与邀请命令登录账号能执行，而守着它们的触发器、
 * 客户端对 `rx_team` 的访问或团队行上的成员规则有偏差，就是「成员命令开着却没有 Admin 的守卫」。
 *
 * @param commandsOpen - 六个命令登录账号都能执行
 * @param guards - 触发器与成员规则的偏差
 * @returns 这一条偏差，或空数组
 */
export function memberGuardDeviations(commandsOpen: boolean, guards: readonly string[]): string[] {
  return commandsOpen && guards.length ? [`member commands open without Admin guards: ${guards.join('; ')}`] : [];
}

/**
 * 读守着成员命令的触发器（{@link memberGuardTriggersSql}）。安装在每个团队 SQL 文件的事务开头也读一次：之前就在、生效、定义与基线一致的
 * 触发器，这个文件提交之前仍要这样（`install.ts` 的 `teamClientGuardSql`）。
 *
 * @param connection - 迁移所有者的连接
 * @returns 库里这些触发器的键、调用的函数与 `tgenabled`
 */
export async function captureTeamGuardTriggers(connection: InstallConnection): Promise<AdminTeamTriggerRow[]> {
  const { rows } = await connection.query(memberGuardTriggersSql);
  return rows.map(row => ({
    key: String(row['key']),
    function: String(row['function']),
    enabled: String(row['enabled']),
    definition: String(row['definition']),
    functionDigest: String(row['function_digest'])
  }));
}
/** 读访客与登录账号对 `rx_team` 的访问偏差（{@link teamClientAccessSql}）。 */
async function captureTeamClientAccess(connection: InstallConnection): Promise<string[]> {
  const { rows } = await connection.query(teamClientAccessSql);
  return rows.map(row => String(row['deviation']));
}

/** 读有工作区的团队在团队行上存的成员规则（平台的团队表还不在时没有）。 */
async function captureTeamMemberRules(connection: InstallConnection): Promise<TeamMemberRulesRow[]> {
  const { rows: present } = await connection.query(
    `SELECT pg_catalog.to_regclass('rx_team.teams') IS NOT NULL AND pg_catalog.to_regclass('admin_private.workspaces') IS NOT NULL AS present`
  );
  if (present[0]?.['present'] !== true) return [];
  const { rows } = await connection.query(`
    SELECT t.team_id, t.last_admin_permissions AS last_admin, t.invitation_permission_sets AS sets
    FROM rx_team.teams t
    WHERE EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = t.team_id)
    ORDER BY 1`);
  return rows.map(row => ({
    teamId: String(row['team_id']),
    lastAdmin: row['last_admin'] as string[],
    sets: (row['sets'] as string[][] | null) ?? null
  }));
}

/**
 * 成员命令的守卫（ADMIN-US-290 阶段 M）：客户端能执行的团队函数与允许名单、守着成员命令的触发器（Admin 的五个与平台的邀请组合触发器，
 * 含定义与调用的函数是不是基线的那一份）、它们依靠的函数、客户端对 `rx_team` 模式与它的表的访问、团队行上的成员规则，以及命令开着而守卫有偏差时的那一条。
 *
 * @param connection - 迁移所有者的连接
 * @param actual - 库里的安装集快照
 * @param pins - 基线记下的守卫触发器的含义（{@link requireMemberGuards}）
 * @returns 逐条偏差；空数组表示通过
 */
export async function verifyTeamMemberGuards(
  connection: InstallConnection,
  actual: InstallSnapshot,
  pins: Readonly<Record<string, MemberGuardEntry>>
): Promise<string[]> {
  const clients = compareTeamClientFunctions(actual);
  const guards = [
    ...compareTeamGuardTriggers(await captureTeamGuardTriggers(connection), pins),
    ...compareMemberGuardFunctions(actual.memberGuards, pins),
    ...(await captureTeamClientAccess(connection)),
    ...compareTeamMemberRules(await captureTeamMemberRules(connection))
  ];
  const commandsOpen = openTeamCommands.every(signature =>
    actual.functions[signature]?.executableBy.includes('authenticated')
  );
  return [...clients, ...guards, ...memberGuardDeviations(commandsOpen, guards)];
}

/**
 * 读存储切到 `rx_team` 之后的事实（{@link compareTeamStorage}）：退役的表、`admin_private` 引用 `rx_team` 的外键，以及 Admin 工作台里没有
 * `pull_meta` 的 PR（至多 100 个；附表或平台的 PR 表还不在时没有）。只读目录与这两张表，不改库。
 *
 * @param connection - 迁移所有者的连接
 * @returns 库里的事实
 */
export async function captureTeamStorage(connection: InstallConnection): Promise<TeamStorageFacts> {
  const retired = await connection.query(`
    SELECT l.t AS name FROM pg_catalog.unnest(ARRAY[${retiredAdminTables.map(literal).join(', ')}]) WITH ORDINALITY AS l(t, position)
    WHERE EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid = pg_catalog.to_regclass(l.t) AND c.relkind IN ('r', 'p'))
    ORDER BY l.position`);
  const keys = await connection.query(`
    SELECT n.nspname || '.' || c.relname AS "table",
      ARRAY(SELECT a.attname::text FROM pg_catalog.unnest(k.conkey) WITH ORDINALITY AS u(attnum, position)
        JOIN pg_catalog.pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.attnum ORDER BY u.position) AS columns,
      rn.nspname || '.' || rc.relname AS "references"
    FROM pg_catalog.pg_constraint k
      JOIN pg_catalog.pg_class c ON c.oid = k.conrelid JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_catalog.pg_class rc ON rc.oid = k.confrelid JOIN pg_catalog.pg_namespace rn ON rn.oid = rc.relnamespace
    WHERE k.contype = 'f' AND n.nspname = 'admin_private' AND rn.nspname = 'rx_team'
    ORDER BY 1, 3, 2`);
  const { rows: present } = await connection.query(
    `SELECT pg_catalog.to_regclass('admin_private.pull_meta') IS NOT NULL AND pg_catalog.to_regclass('rx_team.pulls') IS NOT NULL
       AND pg_catalog.to_regclass('admin_private.workspaces') IS NOT NULL AS present`
  );
  const pulls =
    present[0]?.['present'] === true ?
      (
        await connection.query(`
          SELECT p.team_id || '/' || p.app_id || '/' || p.pull_id AS pull FROM rx_team.pulls p
          JOIN admin_private.workspaces w ON w.team_id = p.team_id AND w.app_id = p.app_id
          WHERE NOT EXISTS (SELECT 1 FROM admin_private.pull_meta m
            WHERE m.team_id = p.team_id AND m.app_id = p.app_id AND m.pull_id = p.pull_id)
          ORDER BY 1 LIMIT 100`)
      ).rows
    : [];
  return {
    retired: retired.rows.map(row => String(row['name'])),
    foreignKeys: keys.rows.map(row => ({
      table: String(row['table']),
      columns: row['columns'] as string[],
      references: String(row['references'])
    })),
    pullsWithoutMeta: pulls.map(row => String(row['pull']))
  };
}

/** 两种安装方式各自的基线文件（{@link InstallMode}）。 */
const baselineFiles: Readonly<Record<InstallMode, string>> = {
  standalone: 'install-baseline.json',
  host: 'install-baseline-host.json'
};
/** 这种安装方式的基线文件 `supabase/install-baseline*.json`，只在协作包自己的文件里找（{@link packageFiles}）。 */
export async function installBaselineFile(from?: string, mode: InstallMode = 'standalone'): Promise<string> {
  return path.join((await packageFiles(from)).supabase, baselineFiles[mode]);
}

/** 示例业务（`migrate.ts` 的 `exampleMigrations`）那一部分基线的文件，写法与应用目录里的相同。 */
export async function exampleBaselineFile(from?: string): Promise<string> {
  return path.join((await packageFiles(from)).supabase, 'install-baseline-example.json');
}

const readJson = async <T>(file: string): Promise<T> => JSON.parse(await readFile(file, 'utf8')) as T;

/** 协作包自己的基线：不含示例业务，也不含应用的。带应用目录安装时，应用的那一份加在它上面。 */
export async function readPackageBaseline(): Promise<InstallBaseline> {
  return readJson(await installBaselineFile());
}

/** 读取登记的基线：给出文件时读它，否则读这种安装方式不带应用目录时的那一份（独占一个库时含示例业务）。 */
export async function readInstallBaseline(file?: string, mode: InstallMode = 'standalone'): Promise<InstallBaseline> {
  if (file !== undefined) return readJson(file);
  if (mode === 'host') return readJson(await installBaselineFile(undefined, mode));
  return mergeApplicationBaseline(
    await readPackageBaseline(),
    await readJson<ApplicationBaseline>(await exampleBaselineFile())
  );
}

/**
 * 一次安装要核对的基线：没有应用时是这种安装方式登记的那一份；带应用目录时是协作包自己的那一份加上应用的。
 *
 * @param options - 安装方式；`baseline` 给出时代替登记的那一份（带应用目录时它是协作包自己的部分）
 * @param application - 读好的应用目录
 * @returns 合起来的基线
 * @throws Error 应用改写了协作包的条目
 */
export async function installSetBaseline(
  { mode, baseline }: Pick<VerifyInstallOptions, 'mode' | 'baseline'>,
  application: InstallApplication | undefined
): Promise<InstallBaseline> {
  if (!application) return baseline ?? readInstallBaseline(undefined, mode);
  return mergeApplicationBaseline(baseline ?? (await readPackageBaseline()), application.baseline);
}

/** 快照里按名字登记的几节。 */
const namedSections = [
  'functions',
  'relations',
  'triggers',
  'policies',
  'overrides',
  'registrations',
  'roles'
] as const;
const pick = <T>(record: Record<string, T>, keep: (key: string) => boolean): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => keep(key)));

/**
 * 协作包装上之后多出来或改掉的对象：装之前与装之后两份快照的差。宿主模式的基线由它生成。
 *
 * @param before - 装之前的快照（平台的日志同步 SQL 与宿主自己的对象都在）
 * @param after - 装之后的快照
 * @returns 只含差异的快照；守着成员命令的触发器与它们依靠的函数原样全部带上
 */
export function snapshotDelta(before: InstallSnapshot, after: InstallSnapshot): InstallSnapshot {
  const delta: InstallSnapshot = { ...after };
  for (const section of namedSections) {
    const old = before[section] as Record<string, unknown>;
    const now = after[section] as Record<string, unknown>;
    const changed = pick(now, key => !isDeepStrictEqual(now[key], old[key]));
    Object.assign(delta, { [section]: changed });
  }
  return delta;
}

/**
 * 应用自己的那部分基线：执行应用的迁移之前与之后两份快照的差，不带角色与成员命令的守卫。
 *
 * @param before - 只装了协作包的快照
 * @param after - 再执行应用迁移之后的快照
 * @param comment - 写在开头的说明
 * @returns 应用目录里 `install-baseline.json` 的内容
 */
export function applicationPart(before: InstallSnapshot, after: InstallSnapshot, comment: string): ApplicationBaseline {
  const { functions, relations, triggers, policies, overrides, registrations } = snapshotDelta(before, after);
  return { $comment: comment, functions, relations, triggers, policies, overrides, registrations };
}

/**
 * 协作包用到的三个模式里每个函数与视图的定义摘要，键带类别与模式名。快照（{@link captureInstallSet}）只给少数几个函数记摘要，别的只记谁能用，
 * `admin_private` 的多数对象根本不看：应用把读取判定 `can_read()` 换成恒真，它认不出来。生成应用基线时在应用的迁移前后各取一份来比。
 *
 * @param connection - 迁移所有者的连接，只读
 * @returns 摘要；不含应用可以换掉的两个平台函数（{@link applicationOverrides}）
 */
export async function captureDefinitions(connection: InstallConnection): Promise<Record<string, string>> {
  const { rows } = await connection.query(`
    WITH area AS (SELECT oid, nspname FROM pg_catalog.pg_namespace WHERE nspname IN (${schemaList}, 'admin_private'))
    SELECT d.key, d.digest FROM (
      SELECT 'function ' || area.nspname || '.' || p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS key,
        pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) AS digest
      FROM pg_catalog.pg_proc p JOIN area ON area.oid = p.pronamespace WHERE p.prokind <> 'a'
      UNION ALL
      SELECT 'view ' || area.nspname || '.' || c.relname,
        pg_catalog.md5(pg_catalog.pg_get_viewdef(c.oid) || coalesce(c.reloptions::text, ''))
      FROM pg_catalog.pg_class c JOIN area ON area.oid = c.relnamespace WHERE c.relkind = 'v'
    ) d
    WHERE d.key <> ALL (ARRAY[${applicationOverrides.map(signature => literal(`function public.${signature}`)).join(', ')}])
    ORDER BY d.key COLLATE "C"`);
  return Object.fromEntries(rows.map(row => [String(row['key']), String(row['digest'])]));
}

/**
 * 宿主模式核对时只看协作包自己的对象：基线里登记的，加上 `rx_team` 模式里的函数与表（这个模式归协作包，多出来的照样报出）。宿主可以在
 * `rx_team` 的表上挂自己的触发器与策略（名字不要以 `admin_` 开头），它们不算偏差。
 *
 * @param baseline - 宿主模式的基线
 * @param actual - 库里的快照
 * @returns 去掉宿主对象的快照
 */
export function ownSnapshot(baseline: InstallSnapshot, actual: InstallSnapshot): InstallSnapshot {
  const own: InstallSnapshot = { ...actual };
  for (const section of namedSections) {
    const team = section === 'functions' || section === 'relations';
    const kept = pick(
      actual[section] as Record<string, unknown>,
      key => Object.hasOwn(baseline[section], key) || (team && key.startsWith('rx_team.'))
    );
    Object.assign(own, { [section]: kept });
  }
  return own;
}

/** {@link verifyInstallSet} 的选项。 */
export interface VerifyInstallOptions {
  /** 安装方式，默认 `standalone`；与安装时用的一致。 */
  readonly mode?: InstallMode;
  /** 应用目录（`application.ts`）；与安装时用的一致。宿主模式不能给。 */
  readonly application?: string;
  /** 登记的基线，默认读这种安装方式的那一份；带应用目录时是协作包自己的那一部分。 */
  readonly baseline?: InstallBaseline;
  /** 逐行收提示：不算偏差、部署方该知道的事（{@link keptChangeLogs}）。不给时不提示。 */
  readonly log?: (line: string) => void;
}

/** 核对读取权限的函数（迁移 `202612130280_read_policy_verified.sql`）。 */
const readCheckFunction = 'admin_private.unverified_read_paths()';

/**
 * 读了成员数据却不核对邮箱验证的函数与视图，逐条报成偏差。安装时每份迁移自己核对过，这里抓的是之后手工加进去或改过的。
 */
async function unverifiedReads(connection: InstallConnection): Promise<string[]> {
  const { rows: present } = await connection.query(
    `SELECT pg_catalog.to_regprocedure('${readCheckFunction}') IS NOT NULL AS present`
  );
  if (present[0]?.['present'] !== true) return [`missing function ${readCheckFunction}`];
  const { rows } = await connection.query(`SELECT path FROM ${readCheckFunction} AS path`);
  return rows.map(row => `${String(row['path'])} reads member data without checking email verification`);
}

/**
 * 安装集核对：按登记的基线比对库里的安装集与种子数据，再核对成员命令的守卫（{@link verifyTeamMemberGuards}）、存储在 `rx_team`
 * （{@link compareTeamStorage}）与读取权限，返回逐条偏差（空数组表示通过）。宿主模式只看协作包自己的对象（{@link ownSnapshot}），不看种子
 * 数据，也不核对宿主的读取权限。平台的日志同步 SQL 齐全但是旧版时只返回一条：要先升级，逐个对象的偏差都由它来。
 *
 * @param connection - 迁移所有者的连接，只读
 * @param options - 安装方式、应用目录、基线与收提示的函数
 * @returns 逐条偏差；留底的旧日志这类提示不在里面，经 `options.log` 交出
 * @throws Error 宿主模式给了应用目录、应用目录写法不对，或应用改写了协作包的条目：都在读库之前
 */
export async function verifyInstallSet(
  connection: InstallConnection,
  options: VerifyInstallOptions = {}
): Promise<string[]> {
  const { mode, application, log } = options;
  requireOwnDatabase(mode, application);
  const loaded = application === undefined ? undefined : await readApplication(application);
  return verifyAgainst(connection, await installSetBaseline(options, loaded), { mode, log });
}

/**
 * {@link verifyInstallSet} 里读库的那一半：按给出的整份基线核对。
 *
 * @param connection - 迁移所有者的连接，只读
 * @param expected - 合起来的基线（{@link installSetBaseline}）
 * @param options - 安装方式与收提示的函数
 * @returns 逐条偏差
 */
export async function verifyAgainst(
  connection: InstallConnection,
  expected: InstallBaseline,
  { mode, log }: Pick<VerifyInstallOptions, 'mode' | 'log'>
): Promise<string[]> {
  const host = mode === 'host';
  const pins = requireMemberGuards(expected);
  const platform = platformVerdict(await readPlatformState(connection));
  if (platform.kind === 'outdated')
    return [
      `the platform log sync SQL is an older version than this package (${platform.evidence.join('; ')}): ${platformUpgradeAdvice[host ? 'host' : 'standalone']}`
    ];
  const captured = await captureInstallSet(connection);
  const actual = host ? ownSnapshot(expected, captured) : captured;
  for (const name of keptChangeLogs(actual))
    log?.(
      `note: public.${name} keeps the change log an earlier upgrade replaced, clients cannot read it; keep it, a later platform upgrade takes values from it`
    );
  const seeds = host ? [] : await captureSeedRows(connection, Object.keys(expected.registrations));
  return [
    ...compareInstallSet(expected, actual, seeds),
    ...(await verifyTeamMemberGuards(connection, captured, pins)),
    ...compareTeamStorage(await captureTeamStorage(connection)),
    ...(host ? [] : await unverifiedReads(connection))
  ];
}
