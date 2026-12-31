/**
 * 迁移幂等验收（ADMIN-US-217 AC#1、ADMIN-US-281 AC#8），Nx 目标 `rx-admin-template:migration-check`：在**干净的**本地预演栈上
 * 按安装清单连续安装两次，都带着商城的应用目录（第一次是首次安装：平台的日志同步 SQL 再产品迁移；第二次走升级：平台的增量脚本、同步与工具函数、重做日志、
 * 生产权限脚本，再全量重跑产品迁移），断言第二次不报错、不产生任何变更。首次安装的库没有旧日志，第二次执行重做日志时它什么都不做。
 *
 * 1. 前提：库是空库（没有 `admin_private`，也没有任何平台对象，即干净的 Supabase 项目）；否则提示先 `local-down -- --volumes` 再 `local-up`；
 * 2. 第一次安装（与发布流水线第 1 步同一个命令 `rx-admin-collaboration --install`，迁移所有者连接；安装集核对不通过时这一步就失败）；
 * 3. 导出结构 A：`pg_dump --schema-only` 整库（含 RLS 策略、授权、函数、Realtime publication；去掉 Realtime 按天建的消息分区，
 *    它们由 Realtime 的定时任务增删，与迁移无关），以及只含产品对象的导出（`public`、`admin_private`、团队 SQL 的 `rx_team` 与 `realtime.messages`
 *    上的策略），另查目录得到 RLS 开关、策略、授权、publication 成员与专用角色属性；
 * 4. 写入一份数据（初始化一个工作区，与流水线第 4 步相同；初始管理员再经订单命令建一张订单，日志表里因此有这个工作台分区的日志行，
 *    后面的比对比的是真的日志而不是两张空表），记下产品各表与平台的数据表（{@link platformDataTables}）的行数与内容摘要（含时间戳）；
 * 5. 第二次安装；导出结构 B 与数据摘要；
 * 6. 断言：两次导出逐字节相同、目录查询结果相同、数据摘要相同；产品表全部开着 RLS，产品表都不在 publication 里（失效通知走 Broadcast）；
 *    `public` 里每个 `admin_*` 视图恰好有一个生效的拒写触发器（ADMIN-US-279），否则列出视图名。
 * 团队 SQL 与 Admin 独占的授权函数（ADMIN-US-290 阶段 A，AC#1、AC#2）：
 * - 安装集里有团队 SQL 01～07（`rx_team` 模式、`rx_team_*` 函数、`rx_team_commands` 角色，协作专用角色经继承的成员资格加入它），
 *   没有平台默认的授权函数；结构导出与数据摘要都含 `rx_team`，两次安装同样逐字节相同、数据不变；
 * - 初始管理员的授权快照同时含 `team:<团队>` 与 `team:<团队>:app:<应用>`，读得到自己的订单与购物车、团队的成员列表与引用投影；
 * - 第二次安装（升级）期间以初始管理员身份不停读那张订单：没有一次被拒或读到空（读的一方不等锁，撞上迁移的锁时那一次不算）；
 * - 篡改演练：直接重跑团队 SQL 01～07，授权函数不变，安装集核对只指出一处：平台的邀请预览回到了不问准入的版本；再装平台默认的授权函数
 *   （08），核对另指出授权函数不是产品的版本，重走安装步骤两个都恢复成 Admin 的版本。
 * 成员与邀请改走平台 SQL（ADMIN-US-290 阶段 M，AC#3、AC#4）：
 * - 客户端能执行的 `public.rx_team_*` 函数恰好是允许名单：六个成员与邀请命令与四个读取函数，都只给登录账号，访客一个都不能执行；
 * - 部署的工作台所在的团队，团队行上存的是 Admin 的成员规则（最后一名管理员持六项权限，邀请只能授予五个角色预设）；
 * - 两次安装期间不停查目录：只要六个命令开着、库里有团队，Admin 挂在平台成员表与邀请表上的五个触发器、平台的邀请组合触发器与成员规则
 *   就都在，触发器的定义与调用的函数是安装基线 `memberGuards` 的那一份；
 * - 经 PostgREST 走一遍邀请、接受、降级、退出，另发一份自定义权限的邀请被拒：Admin 审计依次多四条且不含明文邮箱，受邀人收到
 *   「角色变更」通知，修订号与审计数各加四。
 * 安装集的演练（ADMIN-US-281，同在这个干净栈上）：
 * - AC#12：第一次安装之前，在平台四份脚本的每一份之后注入失败（`ADMIN_INSTALL_FAIL_AFTER`），断言整个事务回滚、库仍是空库、
 *   访客与登录角色在 `public` 里没有多出表权限、产品迁移没有执行；
 * - AC#5：第二次安装之后只执行平台升级的那一半（增量脚本、同步与工具函数、重做日志、生产权限脚本同一个事务），断言安装集核对失败并指出
 *   三个覆盖（授权函数、分区函数、变更历史的编辑判定）都不是产品的版本；再走一遍安装步骤，核对通过；
 * - AC#6：误跑平台的系统表脚本，断言核对逐表指出行级安全被关掉与多出的表权限；按手册先重跑生产权限脚本、再走安装步骤，
 *   核对通过、数据（日志行不计更新时间）与误操作之前相同；访客与登录的非成员读不到那几条工作台分区的日志、改不了远端身份。
 * 结果写到 `.state/acceptance/migration-check-<时刻>/`（两份导出、产品导出与 summary.json），不含任何密钥。
 */
import { migrationsDirectory, teamSqlDirectory } from '@aiao/rx-collaboration/server';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { loadEnv, ownerDatabaseUrl } from './lib/env.mjs';
import {
  collaborationRoot,
  deployedWorkspace,
  local,
  schemaFile,
  shopRoot,
  siteRoot,
  stackFile,
  stateRoot
} from './lib/paths.mjs';
import { collaboration, compose } from './lib/process.mjs';
import { linkedRelease } from './lib/releases.mjs';
import { migrationManifest } from './lib/stack.mjs';
import { productSchemaFromDumps } from './migration-schema-check.mjs';

/** pg_dump 17.6 起每次随机生成 `\restrict` 密钥；固定它，两次导出才能逐字节比较。 */
const restrictKey = 'admintemplatemigrationcheck';
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** 产品的表与视图：`admin_private` 下的全部表，`public` 下的 admin_*。 */
const productRelations = `
  SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, c.relrowsecurity AS rls
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'v', 'p')
    AND (n.nspname = 'admin_private' OR (n.nspname = 'public' AND c.relname LIKE 'admin\\_%'))
  ORDER BY 1, 2`;
/** 团队 SQL 的表（ADMIN-US-290 阶段 A）：团队与成员的镜像、团队修订号，阶段 C 起团队数据也在这里。 */
const teamRelations = `
  SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND n.nspname = 'rx_team'
  ORDER BY 1, 2`;
/**
 * 目录快照：策略、授权、publication 成员、专用角色与平台命令入口角色的属性与成员资格、产品与团队 SQL 的函数（定义的摘要；含团队库的
 * 授权快照来源 `public.rx_caller_grants()`）。
 */
const catalogQueries = {
  policies: `SELECT schemaname, tablename, policyname, permissive, roles::text, cmd, qual, with_check FROM pg_policies
    WHERE schemaname IN ('admin_private', 'public', 'rx_team') OR (schemaname = 'realtime' AND tablename = 'messages') ORDER BY 1, 2, 3`,
  grants: `SELECT table_schema, table_name, grantee, privilege_type FROM information_schema.role_table_grants
    WHERE (table_schema IN ('admin_private', 'rx_team') OR (table_schema = 'public' AND (table_name LIKE 'admin\\_%' OR table_name LIKE 'rx\\_team\\_%')))
      AND grantee IN ('anon', 'authenticated', 'service_role', 'admin_collaboration', 'rx_team_commands', 'PUBLIC') ORDER BY 1, 2, 3, 4`,
  columnGrants: `SELECT table_schema, table_name, column_name, grantee, privilege_type FROM information_schema.column_privileges
    WHERE table_schema IN ('admin_private', 'public') AND grantee = 'admin_collaboration' ORDER BY 1, 2, 3, 4, 5`,
  publication: `SELECT pubname, schemaname, tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' ORDER BY 2, 3`,
  role: `SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls FROM pg_roles
    WHERE rolname = 'admin_collaboration'`,
  /** 平台命令入口的角色与协作专用角色加入它的成员资格（ADMIN-US-290：专用角色 NOINHERIT，成员资格要带继承）。 */
  teamRole: `SELECT r.rolname, r.rolinherit, r.rolbypassrls, r.rolcanlogin,
      (SELECT a.inherit_option FROM pg_auth_members a WHERE a.roleid = r.oid AND a.member = 'admin_collaboration'::regrole) AS collaboration_inherits
    FROM pg_roles r WHERE r.rolname = 'rx_team_commands'`,
  triggers: `SELECT c.relname, t.tgname, t.tgtype, t.tgenabled, t.tgfoid::regprocedure::text AS function
    FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
      AND (c.relname LIKE 'admin\\_%' OR c.relname LIKE 'storefront\\_%'
        OR c.relname IN ('rx_team_refs', 'published_catalog_items', 'rx_change', 'rx_push_receipt', 'rx_push_client'))
    ORDER BY 1, 2`,
  /**
   * 没有恰好一个生效的拒写触发器的 admin_* 视图（ADMIN-US-279，迁移 202612120279 的核对函数）：返回空才算通过。这里的库只装 Admin，名单
   * own_projections() 之外的 admin_* 视图也报出。
   */
  unguardedProjections: `SELECT name FROM admin_private.unguarded_projections() AS name`,
  /** 读成员行却没有核对邮箱验证的函数与视图（ADMIN-US-280 AC#7，迁移 202612130280 的核对函数）：返回空才算通过。 */
  unverifiedReadPaths: `SELECT path FROM admin_private.unverified_read_paths() AS path`,
  functions: `SELECT n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args, p.prosecdef, md5(pg_get_functiondef(p.oid)) AS definition,
      coalesce(array_to_string(p.proacl, ','), '') AS acl
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('admin_private', 'rx_team')
      OR (n.nspname = 'public' AND (p.proname LIKE 'admin\\_%' OR p.proname LIKE 'rx\\_team\\_%'
        OR p.proname IN ('rx_caller_grants', 'rx_caller_buckets', 'rx_caller_can_edit', 'rx_caller_scopes'))) ORDER BY 1, 2, 3`
};

async function catalog(owner) {
  const relations = (await owner.query(productRelations)).rows;
  const snapshot = { relations };
  for (const [name, sql] of Object.entries(catalogQueries)) snapshot[name] = (await owner.query(sql)).rows;
  return snapshot;
}
/**
 * 平台的同步登记表、日志表（含换下来的旧日志）、推送回执、客户端编号归属、分支表与远端身份表（ADMIN-US-281 AC#8）：重跑不能改写已有
 * 日志的内容与时间戳。
 */
const platformDataTables = [
  'rx_sync_entity',
  'rx_change',
  'rx_change_history',
  'rx_change_before_rebuild',
  'rx_push_receipt',
  'rx_push_client',
  'rx_branch',
  'rx_backend'
].map(name => ({ schema: 'public', name }));
/**
 * 产品各表、团队 SQL 的表（ADMIN-US-290：团队与成员的镜像、团队修订号）与平台的数据表（{@link platformDataTables}）的行数与内容摘要
 * （按整行文本排序后取 md5，含时间戳），用来证明第二次安装不改数据。
 */
async function dataDigest(owner) {
  const tables = [
    ...(await owner.query(`${productRelations}`)).rows.filter(row => row.kind !== 'v'),
    ...(await owner.query(teamRelations)).rows,
    ...platformDataTables
  ];
  const digest = {};
  for (const { schema, name } of tables) {
    const { rows } = await owner.query(
      `SELECT count(*)::int AS rows, coalesce(md5(string_agg(t::text, ',' ORDER BY t::text)), '') AS md5 FROM ${schema}.${name} t`
    );
    digest[`${schema}.${name}`] = rows[0];
  }
  return digest;
}

async function dump(secrets, release, args) {
  return compose(
    [
      'exec',
      '-T',
      'db',
      'pg_dump',
      '-U',
      'supabase_admin',
      '-d',
      'postgres',
      '--schema-only',
      `--restrict-key=${restrictKey}`,
      ...args
    ],
    { secrets, release, capture: true, quiet: true }
  );
}
/** 整库结构，去掉 Realtime 按天建的消息分区。 */
const fullDump = (secrets, release) => dump(secrets, release, ['--exclude-table=realtime.messages_2*']);
/** 只含产品对象：public、admin_private 与团队 SQL 的 rx_team 三个 schema，加上 realtime.messages 上的策略（取 CREATE POLICY 语句）。 */
async function productDump(secrets, release) {
  const schemas = await dump(secrets, release, ['--schema=public', '--schema=admin_private', '--schema=rx_team']);
  const messages = await dump(secrets, release, ['--table=realtime.messages']);
  return productSchemaFromDumps(schemas, messages);
}

/** 协作包的服务端产物（本目标先构建它）：安装清单与安装集核对，与流水线第 1 步是同一份。用到的多数没有从 `./server` 导出，按路径取。 */
const server = async () => {
  const load = module => import(pathToFileURL(path.join(collaborationRoot, 'dist/server', module)).href);
  const [install, check] = await Promise.all([load('install.js'), load('install-check.js')]);
  return { ...install, ...check };
};
/** 安装集核对，基线是协作包的加上商城的。 */
const verifyInstall = (installer, owner) => installer.verifyInstallSet(owner, { application: shopRoot });
/** 在一个事务里执行几份平台脚本（演练里模拟只做一半的升级、误操作之后的恢复）。 */
async function platformTransaction(owner, directory, scripts) {
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    for (const script of scripts) await client.query(await readFile(path.join(directory, script), 'utf8'));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
/** 访客与登录角色在 `public` 里每张表的权限（AC#12：注入失败之后不能多出任何一项）。 */
const publicPrivileges = owner =>
  owner
    .query(
      `SELECT c.relname, r.role, array_to_string(ARRAY(SELECT p FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
         WHERE has_table_privilege(r.role, c.oid, p)), ',') AS privileges
       FROM pg_class c, (VALUES ('anon'), ('authenticated')) r(role)
       WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'p') ORDER BY 1, 2`
    )
    .then(result => JSON.stringify(result.rows));
/** 日志行不计更新时间的数据摘要（AC#6：系统表脚本自己会把分区日志整批更新一遍）。 */
async function dataDigestWithoutLogTimes(owner) {
  const digest = await dataDigest(owner);
  const { rows } = await owner.query(
    `SELECT count(*)::int AS rows, coalesce(md5(string_agg((to_jsonb(t) - 'updatedAt')::text, ',' ORDER BY t.id)), '') AS md5 FROM public.rx_change t`
  );
  digest['public.rx_change'] = rows[0];
  return digest;
}

/**
 * 以访客或某个登录账号的身份（PostgREST 的做法：切到 anon / authenticated 并带上 JWT 声明）执行一条语句，看完回滚；
 * 错误变成消息返回（被拒也是一种结果）。
 */
async function asCaller(owner, who, sql, values = []) {
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query(who === 'anon' ? 'SET LOCAL ROLE anon' : 'SET LOCAL ROLE authenticated');
    if (who !== 'anon')
      await client.query(
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: who, role: 'authenticated', aud: 'authenticated' }), who]
      );
    try {
      return { rows: (await client.query(sql, values)).rows };
    } catch (error) {
      return { error: error.message };
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/**
 * AC#6、AC#8 的日志夹具：初始管理员经订单命令在部署的工作台建一张订单，订单与订单项各写一条这个工作台分区的日志。
 * 返回这几条日志的标识（之后核对访客与非成员读不到它们）与订单标识（ADMIN-US-290 AC#2：升级过程中一直读它）。
 */
async function seedWorkspaceLogs(owner, ownerId) {
  const command = {
    key: randomUUID(),
    initiator: ownerId,
    teamId: deployedWorkspace.teamId,
    appId: deployedWorkspace.appId,
    type: 'create',
    order: { id: randomUUID(), number: 'MIGRATION-CHECK-1', amount: 25 },
    items: [{ id: randomUUID(), name: '迁移核对', unitPrice: 25, quantity: 1 }]
  };
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: ownerId, role: 'authenticated', aud: 'authenticated' }), ownerId]
    );
    const { rows } = await client.query('SELECT public.admin_order_command($1::jsonb) AS receipt', [
      JSON.stringify(command)
    ]);
    if (rows[0].receipt.status !== 'applied') throw new Error(`订单命令没有生效：${JSON.stringify(rows[0].receipt)}`);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  const { rows } = await owner.query('SELECT id FROM public.rx_change WHERE bucket = $1 ORDER BY id', [
    `team:${deployedWorkspace.teamId}:app:${deployedWorkspace.appId}`
  ]);
  return { logIds: rows.map(row => Number(row.id)), orderId: command.order.id };
}

/** 团队 SQL 的一个文件（相对 `@aiao/rx-plugin-team` 的包根）。 */
const teamSql = async script => readFile(path.join(await teamSqlDirectory(), script), 'utf8');
/** 授权函数此刻的定义：OID、定义的摘要与执行权。 */
const grantsDefinition = async owner =>
  (
    await owner.query(
      "SELECT p.oid::int AS oid, md5(pg_get_functiondef(p.oid)) AS body, p.proacl::text AS acl FROM pg_proc p WHERE p.oid = 'public.rx_caller_grants()'::regprocedure"
    )
  ).rows[0];

/**
 * ADMIN-US-290 AC#2：初始管理员的授权快照与读取——同时含团队与团队 × 应用两种作用域键；读得到自己的订单与购物车（购物车行级安全按
 * 个人分区，这里只要读不被拒）、团队的成员列表（经团队的作用域）与引用投影。
 */
async function ownerAccess(owner, ownerId, orderId) {
  const team = `team:${deployedWorkspace.teamId}`;
  const workbench = `${team}:app:${deployedWorkspace.appId}`;
  const grants = await asCaller(owner, ownerId, 'SELECT scope, permissions FROM public.rx_caller_grants()');
  const orders = await asCaller(owner, ownerId, 'SELECT id FROM public.admin_orders WHERE id = $1', [orderId]);
  const cart = await asCaller(owner, ownerId, 'SELECT count(*)::int AS n FROM public.storefront_cart_items');
  const refs = await asCaller(owner, ownerId, 'SELECT count(*)::int AS n FROM public.rx_team_refs');
  const members = await asCaller(owner, ownerId, 'SELECT user_id FROM public.rx_team_members($1)', [
    deployedWorkspace.teamId
  ]);
  const scopes = (grants.rows ?? []).map(row => row.scope);
  return {
    scopes,
    bothScopes: scopes.includes(team) && scopes.includes(workbench),
    ordersReadable: (orders.rows ?? []).length === 1,
    cartReadable: Array.isArray(cart.rows),
    teamRefsReadable: Array.isArray(refs.rows),
    teamMembersListed: (members.rows ?? []).some(row => row.user_id === ownerId),
    errors: [grants, orders, cart, refs, members].map(result => result.error).filter(Boolean)
  };
}

/**
 * ADMIN-US-290 AC#2：`work` 进行期间以初始管理员身份不停读那张订单。读的一方不等锁（lock_timeout）：撞上迁移持有的锁时那一次不算，
 * 只数真正读完的；被拒或读到空都记下来。
 */
async function pollOrdersDuring(owner, ownerId, orderId, work) {
  const denials = [];
  let completed = 0;
  let running = true;
  const poll = (async () => {
    while (running) {
      const client = await owner.connect();
      try {
        await client.query('BEGIN');
        await client.query("SET LOCAL lock_timeout = '50ms'");
        await client.query('SET LOCAL ROLE authenticated');
        await client.query(
          "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
          [JSON.stringify({ sub: ownerId, role: 'authenticated', aud: 'authenticated' }), ownerId]
        );
        const { rows } = await client.query('SELECT id FROM public.admin_orders WHERE id = $1', [orderId]);
        completed++;
        if (rows.length !== 1) denials.push(`read ${rows.length} rows`);
      } catch (error) {
        if (error.code !== '55P03') {
          completed++;
          denials.push(error.message);
        }
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }
    }
  })();
  try {
    await work();
  } finally {
    running = false;
    await poll;
  }
  return { completed, denials };
}

/**
 * ADMIN-US-290 阶段 M：客户端（访客与登录账号）能执行的 `public.rx_team_*` 函数恰好是允许名单（六个成员与邀请命令与四个读取函数，
 * 都只给登录账号），访客一个都不能执行，名单里的都在。返回偏差（「角色 签名」）与登录账号能执行的成员与邀请命令。
 */
async function memberCommandsOpen(owner, installer) {
  const { rows } = await owner.query(clientTeamGrantsSql);
  const drift = [];
  for (const row of rows) {
    const allowed = installer.clientTeamFunctions.includes(row.signature);
    if (row.anon) drift.push(`anon can execute ${row.signature}`);
    if (row.authenticated !== allowed)
      drift.push(`${allowed ? 'authenticated cannot execute' : 'authenticated can execute'} ${row.signature}`);
  }
  const present = rows.map(row => row.signature);
  for (const signature of installer.clientTeamFunctions)
    if (!present.includes(signature)) drift.push(`missing ${signature}`);
  const open = installer.openTeamCommands.filter(signature =>
    rows.some(row => row.signature === signature && row.authenticated && !row.anon)
  );
  return { exact: drift.length === 0, drift, open };
}

/** 访客与登录账号对 `public.rx_team_*` 函数的实际执行权（一行一个函数，只读目录）。 */
const clientTeamGrantsSql = `
  SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature,
    has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND left(p.proname, 8) = 'rx_team_' ORDER BY 1`;

/** 有工作区的团队在团队行上存的成员规则；平台的团队表或 Admin 的工作区表还不在时没有。 */
async function memberRulesRows(client) {
  const { rows: present } = await client.query(
    "SELECT to_regclass('rx_team.teams') IS NOT NULL AND to_regclass('admin_private.workspaces') IS NOT NULL AS present"
  );
  if (!present[0].present) return { teams: 0, rules: [] };
  const { rows } = await client.query(
    `SELECT t.team_id, t.last_admin_permissions AS last_admin, t.invitation_permission_sets AS sets,
       EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = t.team_id) AS deployed
     FROM rx_team.teams t ORDER BY 1`
  );
  return {
    teams: rows.length,
    rules: rows
      .filter(row => row.deployed)
      .map(row => ({ teamId: row.team_id, lastAdmin: row.last_admin, sets: row.sets }))
  };
}

/**
 * ADMIN-US-290 阶段 M：团队行上存的成员规则是 Admin 的版本（最后一名管理员持六项权限、邀请只能授予五个角色预设），按安装集核对的
 * `compareTeamMemberRules` 判定；部署的工作台所在的团队要有这一行。
 */
async function teamMemberRulesAdmin(owner, installer) {
  const { rules } = await memberRulesRows(owner);
  const deviations = installer.compareTeamMemberRules(rules);
  return {
    admin: rules.some(row => row.teamId === deployedWorkspace.teamId) && deviations.length === 0,
    rules,
    deviations
  };
}

/**
 * ADMIN-US-290 阶段 M 的安装窗口（G8）：`work`（一次安装）进行期间不停查目录，只要六个成员与邀请命令登录账号都能执行、库里又有团队，
 * 守着成员命令的触发器（Admin 的五个与平台的邀请组合触发器，含定义与调用的函数是安装基线 `memberGuards` 的那一份）、客户端碰不到
 * `rx_team`、团队行上的成员规则就都要成立（按安装集核对的 `captureTeamGuardTriggers` 与 `compareTeamGuardTriggers`、`teamClientAccessSql`、
 * `compareTeamMemberRules` 判定，同一份查询与比较）。每次查询在自己的只读事务里、不等锁（撞上安装持有的锁时那一次不算）；看到的偏差记下来。
 * 触发器的定义（`pg_get_triggerdef()`）按触发器的 OID 去目录里现查、不随事务的快照：快照之前先共享锁平台成员表与邀请表，删建触发器的
 * 事务在这次查询期间提交不进来，读到的触发器行与它们的定义是同一个时刻的。首次安装还没建出 `rx_team` 模式或这两张表时没有可守的（也
 * 没有团队），照样算查过一次。
 */
async function pollMemberGuardsDuring(owner, installer, work) {
  const pins = installer.requireMemberGuards(await installer.readInstallBaseline());
  const unguarded = new Set();
  let checks = 0;
  let guardedChecks = 0;
  let running = true;
  const poll = (async () => {
    while (running) {
      const client = await owner.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await client.query("SET LOCAL lock_timeout = '50ms'");
        // LOCK 不取快照：锁拿到之后的第一条查询才定下这个事务的快照
        await client.query('LOCK TABLE rx_team.members, rx_team.invitations IN ACCESS SHARE MODE');
        const { rows } = await client.query(clientTeamGrantsSql);
        const open = installer.openTeamCommands.every(signature =>
          rows.some(row => row.signature === signature && row.authenticated)
        );
        const { teams, rules } = await memberRulesRows(client);
        const triggers = await installer.captureTeamGuardTriggers(client);
        const access = (await client.query(installer.teamClientAccessSql)).rows.map(row => row.deviation);
        checks++;
        if (open && teams > 0) {
          guardedChecks++;
          const deviations = [
            ...installer.compareTeamGuardTriggers(triggers, pins),
            ...access,
            ...installer.compareTeamMemberRules(rules)
          ];
          for (const deviation of deviations) unguarded.add(deviation);
        }
      } catch (error) {
        // 55P03：撞上安装持有的锁，这一次不算；3F000、42P01：首次安装还没建出 rx_team 模式、成员表或邀请表
        if (error.code === '3F000' || error.code === '42P01') checks++;
        else if (error.code !== '55P03') throw error;
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
        client.release();
      }
    }
  })();
  try {
    await work();
  } finally {
    running = false;
    await poll;
  }
  return { checks, guardedChecks, unguarded: [...unguarded].sort() };
}

/** 以某个账号经本地预演栈的 PostgREST 调一个平台 RPC（公开 key 加账号本人的令牌，与浏览器同一条路径），返回状态与正文。 */
async function restRpc(secrets, token, fn, args) {
  const response = await fetch(`${local.supabaseUrl}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: secrets.ANON_KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(args)
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

/**
 * ADMIN-US-290 AC#3、AC#4：在部署的工作台上经 PostgREST 走一遍成员与邀请命令——初始管理员邀请一个新账号当编辑者、对方接受、管理员把他
 * 降成只读成员、他退出；另发一份自定义权限（查看加成员管理）的邀请，服务端以 `invalid` 拒绝、不留下邀请。之后核对：Admin 审计依次多了
 * invite、accept_invite、member、leave 四条且都不含受邀人的明文邮箱，受邀人收到一条「角色变更」通知，修订号与审计数各加四。
 * 演练的账号最后从 Auth 删掉（成员行与审计留在库里）。
 */
async function memberCommandsAudited(owner, secrets, ownerEmail, ownerId) {
  const { adminClient, signIn } = await import('./lib/clients.mjs');
  const workspace = [deployedWorkspace.teamId, deployedWorkspace.appId];
  const counters = async () =>
    (
      await owner.query(
        `SELECT v.revision::int, v.audit_count::int, (SELECT coalesce(max(a.seq), 0)::bigint FROM public.admin_audit a
           WHERE a.team_id = v.team_id AND a.app_id = v.app_id) AS audit_seq
         FROM public.admin_workspace_versions v WHERE v.team_id = $1 AND v.app_id = $2`,
        workspace
      )
    ).rows[0];
  const email = `migration-check-${randomUUID().slice(0, 8)}@example.test`;
  const created = await adminClient(secrets).auth.admin.createUser({ email, email_confirm: true });
  if (created.error) throw created.error;
  const inviteeId = created.data.user.id;
  try {
    const admin = await signIn(secrets, ownerEmail);
    const invitee = await signIn(secrets, email);
    const before = await counters();
    const id = `migration-check-${randomUUID().slice(0, 8)}`;
    const invite = (invitationId, permissions) =>
      restRpc(secrets, admin.token, 'rx_team_invite', {
        p_team_id: deployedWorkspace.teamId,
        p_invitation_id: invitationId,
        p_email: email,
        p_permissions: permissions,
        p_expires_at: Date.now() + 7 * 86_400_000 - 3_600_000,
        p_expected_version: 0
      });
    const custom = await invite(`${id}-custom`, ['read', 'manage']);
    const issued = await invite(id, ['read', 'edit', 'comment']);
    const accepted = await restRpc(secrets, invitee.token, 'rx_team_invitation_accept', {
      p_team_id: deployedWorkspace.teamId,
      p_invitation_id: id,
      p_token: issued.body?.token
    });
    const { rows: member } = await owner.query(
      'SELECT generation FROM rx_team.members WHERE team_id = $1 AND user_id = $2',
      [deployedWorkspace.teamId, inviteeId]
    );
    const demoted = await restRpc(secrets, admin.token, 'rx_team_set_permissions', {
      p_team_id: deployedWorkspace.teamId,
      p_user_id: inviteeId,
      p_permissions: ['read'],
      p_expected_generation: member[0]?.generation
    });
    const left = await restRpc(secrets, invitee.token, 'rx_team_leave', { p_team_id: deployedWorkspace.teamId });
    const after = await counters();
    const { rows: audit } = await owner.query(
      'SELECT action, actor_id, details FROM public.admin_audit WHERE team_id = $1 AND app_id = $2 AND seq > $3 ORDER BY seq',
      [...workspace, before.audit_seq]
    );
    const { rows: notices } = await owner.query(
      `SELECT kind, user_id FROM admin_private.notifications WHERE team_id = $1 AND app_id = $2 AND user_id = $3 ORDER BY at`,
      [...workspace, inviteeId]
    );
    const { rows: customRows } = await owner.query(
      'SELECT count(*)::int AS n FROM rx_team.invitations WHERE team_id = $1 AND id = $2',
      [deployedWorkspace.teamId, `${id}-custom`]
    );
    const actions = audit.map(row => row.action);
    const result = {
      statuses: {
        custom: custom.status,
        invite: issued.status,
        accept: accepted.status,
        demote: demoted.status,
        leave: left.status
      },
      customRefusal: custom.body,
      actions,
      actors: audit.map(row =>
        row.actor_id === ownerId ? 'owner'
        : row.actor_id === inviteeId ? 'invitee'
        : row.actor_id
      ),
      notices: notices.map(row => row.kind),
      revisionDelta: after.revision - before.revision,
      auditDelta: after.audit_count - before.audit_count,
      emailInAudit: audit.some(row => JSON.stringify(row.details).includes(email)),
      customInvitationStored: customRows[0].n > 0
    };
    result.audited =
      custom.status === 400 &&
      custom.body?.message === 'invalid' &&
      !result.customInvitationStored &&
      [issued, accepted, demoted, left].every(response => response.status === 200) &&
      JSON.stringify(actions) === JSON.stringify(['invite', 'accept_invite', 'member', 'leave']) &&
      JSON.stringify(result.actors) === JSON.stringify(['owner', 'invitee', 'owner', 'invitee']) &&
      JSON.stringify(result.notices) === JSON.stringify(['role-changed']) &&
      result.revisionDelta === 4 &&
      result.auditDelta === 4 &&
      !result.emailInAudit;
    return result;
  } finally {
    await adminClient(secrets).auth.admin.deleteUser(inviteeId);
  }
}

/**
 * ADMIN-US-290 AC#2 的篡改演练：直接重跑团队 SQL 01～07（授权函数不变；阶段 M 起六个成员与邀请命令本来就开着、Admin 的触发器不被团队 SQL
 * 删掉；03 把邀请预览建回平台默认的版本，核对恰好指出这一处，ADMIN-US-291），再装平台默认的授权函数 08（核对指出授权函数不是产品的版本），
 * 重走安装步骤恢复（两者都回到 Admin 的版本）。
 */
async function teamSqlDrill(owner, ownerEnv, installer) {
  const before = await grantsDefinition(owner);
  for (const script of installer.teamScripts) await owner.query(await teamSql(script));
  const afterRerun = { definition: await grantsDefinition(owner), deviations: await verifyInstall(installer, owner) };
  await owner.query(await teamSql('sql/08-default-grants.sql'));
  const tampered = await verifyInstall(installer, owner);
  await collaboration(['--install'], ownerEnv);
  const restored = { definition: await grantsDefinition(owner), deviations: await verifyInstall(installer, owner) };
  return {
    rerunKeepsAdminGrants:
      JSON.stringify(afterRerun.definition) === JSON.stringify(before) &&
      JSON.stringify(afterRerun.deviations) ===
        JSON.stringify([
          'rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) is not the product migration version (platform SQL ran again without the product migrations?)'
        ]),
    tamperDetected: tampered.includes(
      'rx_caller_grants() is not the product migration version (platform SQL ran again without the product migrations?)'
    ),
    restoredToAdminGrants:
      JSON.stringify(restored.definition) === JSON.stringify(before) && !restored.deviations.length,
    afterRerun: afterRerun.deviations,
    tampered,
    restored: restored.deviations
  };
}

/** AC#6：访客与登录的非成员读不到工作台分区的日志、改不了远端身份（每一项都要读到 0 行或被拒）。 */
async function outsidersShutOut(owner, logIds) {
  const outsider = randomUUID();
  const leaks = [];
  for (const who of ['anon', outsider]) {
    const read = await asCaller(owner, who, 'SELECT id FROM public.rx_change WHERE id = ANY($1::bigint[])', [logIds]);
    if ((read.rows ?? []).length)
      leaks.push(`${who === 'anon' ? 'anon' : 'outsider'} read ${read.rows.length} log rows`);
    const tamper = await asCaller(owner, who, 'UPDATE public.rx_backend SET id = gen_random_uuid() RETURNING id');
    if ((tamper.rows ?? []).length) leaks.push(`${who === 'anon' ? 'anon' : 'outsider'} changed rx_backend`);
  }
  return leaks;
}

/** AC#12：在每一份平台脚本之后注入失败，库仍是空库。返回没有回滚干净的脚本。 */
async function injectedFailures(owner, ownerEnv, scripts) {
  const privilegesBefore = await publicPrivileges(owner);
  const leaks = [];
  for (const script of scripts) {
    console.info(`注入失败：平台脚本 ${script} 之后`);
    const failed = await collaboration(['--install'], {
      ...ownerEnv,
      ADMIN_INSTALL_FAIL_AFTER: script
    }).then(
      () => false,
      () => true
    );
    const { rows } = await owner.query(
      "SELECT count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'rx\\_%' UNION ALL SELECT count(*)::int FROM pg_namespace WHERE nspname = 'admin_private'"
    );
    const clean = failed && rows.every(row => row.n === 0) && (await publicPrivileges(owner)) === privilegesBefore;
    if (!clean) leaks.push(script);
  }
  return leaks;
}

async function main() {
  const secrets = await loadEnv();
  const release = (await linkedRelease(siteRoot, 'functions')) ?? 'none';
  // 第二次安装期间同时有两个查询循环（读订单、查成员命令的守卫），各占一个连接
  const owner = new pg.Pool({ connectionString: ownerDatabaseUrl(secrets), max: 3 });
  const ownerEnv = { ADMIN_OWNER_DATABASE_URL: ownerDatabaseUrl(secrets), ADMIN_INSTALL_APPLICATION: shopRoot };
  try {
    const { rows } = await owner.query(
      "SELECT 1 FROM pg_namespace WHERE nspname IN ('admin_private', 'rx_team') UNION ALL SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname LIKE 'rx\\_%'"
    );
    if (rows.length)
      throw new Error(
        '库里已有 admin_private、rx_team 或平台的日志同步对象：AC#1 要在干净的栈上做。先 pnpm nx run rx-admin-template:local-down -- --volumes，再 local-up'
      );
    const migrations = await migrationManifest();
    const stamp = new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15);
    const directory = path.join(stateRoot, 'acceptance', `migration-check-${stamp}`);
    await mkdir(directory, { recursive: true });

    const installer = await server();
    const platformDirectory = await installer.platformSqlDirectory();
    const injectionLeaks = await injectedFailures(owner, ownerEnv, installer.platformScripts.first);
    console.info(
      `第一次安装（平台的日志同步 SQL，再 ${migrations.length} 份团队 SQL、协作包与商城的迁移，最后安装集核对）`
    );
    const firstInstallGuards = await pollMemberGuardsDuring(owner, installer, () =>
      collaboration(['--install'], ownerEnv)
    );
    const firstClients = await memberCommandsOpen(owner, installer);
    const firstDump = await fullDump(secrets, release);
    const firstProduct = await productDump(secrets, release);
    const firstCatalog = await catalog(owner);
    console.info('写入一份数据：初始化预演工作区');
    const stack = JSON.parse(await readFile(stackFile, 'utf8'));
    await collaboration([], {
      ...ownerEnv,
      ADMIN_INITIAL_USER_ID: stack.ownerId,
      ADMIN_TEAM_ID: deployedWorkspace.teamId,
      ADMIN_APP_ID: deployedWorkspace.appId,
      ADMIN_TEAM_NAME: deployedWorkspace.name,
      ADMIN_BOOTSTRAP_KEY: secrets.ADMIN_BOOTSTRAP_KEY,
      ADMIN_SCHEMA_FILE: schemaFile
    });
    console.info('写入一份数据：初始管理员经订单命令建一张订单（工作台分区的日志）');
    const { logIds: seededLogs, orderId } = await seedWorkspaceLogs(owner, stack.ownerId);
    const installed = await installer.installSetBaseline({}, await installer.readApplication(shopRoot));
    const firstStart = await installer.detectStartPoint(owner, 'standalone', installed);
    const access = await ownerAccess(owner, stack.ownerId, orderId);
    const rules = await teamMemberRulesAdmin(owner, installer);
    const dataBefore = await dataDigest(owner);
    console.info(
      '第二次安装（已装好的库走升级），期间以初始管理员身份不停读那张订单（ADMIN-US-290 AC#2），并不停查成员命令开着时 Admin 的守卫在不在（阶段 M）'
    );
    let secondRun = 'ok';
    let upgradeGuards = { checks: 0, guardedChecks: 0, unguarded: [] };
    const upgradeReads = await pollOrdersDuring(owner, stack.ownerId, orderId, async () => {
      upgradeGuards = await pollMemberGuardsDuring(owner, installer, async () => {
        try {
          await collaboration(['--install'], ownerEnv);
        } catch (error) {
          secondRun = error.message;
        }
      });
    });
    const secondDump = await fullDump(secrets, release);
    const secondProduct = await productDump(secrets, release);
    const secondCatalog = await catalog(owner);
    const dataAfter = await dataDigest(owner);
    const secondClients = await memberCommandsOpen(owner, installer);

    console.info('演练：直接重跑团队 SQL，再装平台默认的授权函数，重走安装步骤恢复（ADMIN-US-290 AC#2）');
    const teamDrill = await teamSqlDrill(owner, ownerEnv, installer);
    console.info('演练：只执行平台升级的那一半（ADMIN-US-281 AC#5）');
    await platformTransaction(owner, platformDirectory, installer.platformScripts.upgrade);
    const halfUpgrade = await verifyInstall(installer, owner);
    await collaboration(['--install'], ownerEnv);
    const afterHalfUpgrade = await verifyInstall(installer, owner);
    console.info('演练：误跑平台的系统表脚本，再按手册恢复（ADMIN-US-281 AC#6）');
    const beforeMistake = await dataDigestWithoutLogTimes(owner);
    await platformTransaction(owner, platformDirectory, [installer.platformScripts.first[0]]);
    const mistaken = await verifyInstall(installer, owner);
    await platformTransaction(owner, platformDirectory, ['production/rx-change-grants.sql']);
    await collaboration(['--install'], ownerEnv);
    const recovered = await verifyInstall(installer, owner);
    const afterRecovery = await dataDigestWithoutLogTimes(owner);
    const outsiderLeaks = await outsidersShutOut(owner, seededLogs);
    console.info('演练：经 PostgREST 走一遍成员与邀请命令，核对 Admin 的审计、通知与修订号（ADMIN-US-290 阶段 M）');
    const memberDrill = await memberCommandsAudited(owner, secrets, stack.ownerEmail, stack.ownerId);

    await writeFile(path.join(directory, 'schema-first.sql'), firstDump);
    await writeFile(path.join(directory, 'schema-second.sql'), secondDump);
    await writeFile(path.join(directory, 'product-schema.sql'), firstProduct);
    const productTables = firstCatalog.relations.filter(relation => relation.kind !== 'v');
    const published = firstCatalog.publication.filter(
      row => row.schemaname === 'admin_private' || (row.schemaname === 'public' && row.tablename.startsWith('admin_'))
    );
    const notProductVersion = name =>
      halfUpgrade.some(line => line.startsWith(`${name} is not the product migration version`));
    const teamRole = firstCatalog.teamRole[0];
    const checks = {
      injectedFailuresRolledBack: injectionLeaks.length === 0,
      secondRunSucceeded: secondRun === 'ok',
      // ADMIN-US-290 AC#1：团队 SQL 01～07 都装了，平台命令入口的角色在，专用角色经继承的成员资格加入它，没有装平台默认的授权函数
      teamSqlInstalled:
        firstStart.kind === 'installed' &&
        firstStart.evidence.includes(`team SQL ${installer.teamScripts.length}/${installer.teamScripts.length}`),
      teamRoleInherited:
        teamRole !== undefined &&
        teamRole.collaboration_inherits === true &&
        !teamRole.rolbypassrls &&
        !teamRole.rolcanlogin,
      // ADMIN-US-290 AC#2：两种作用域键、订单与购物车、团队读取；升级过程中订单读取没有拒绝窗口；篡改之后恢复为 Admin 的版本
      callerGrantsBothScopes: access.bothScopes,
      ordersAndCartReadable: access.ordersReadable && access.cartReadable,
      teamReadsReadable: access.teamRefsReadable && access.teamMembersListed,
      noOrderDenialDuringUpgrade: upgradeReads.denials.length === 0 && upgradeReads.completed > 10,
      // 直接重跑团队 SQL：授权函数不变，安装集核对只指出邀请预览又没有准入了（阶段 M 起六个成员与邀请命令本来就开着）
      teamSqlRerunKeepsAdminGrants: teamDrill.rerunKeepsAdminGrants,
      teamTamperDetectedAndRestored: teamDrill.tamperDetected && teamDrill.restoredToAdminGrants,
      // ADMIN-US-290 阶段 M：客户端能执行的团队函数恰好是允许名单（六个成员与邀请命令开着，只给登录账号），两次安装之后都是
      memberCommandsOpen:
        firstClients.exact && secondClients.exact && secondClients.open.length === installer.openTeamCommands.length,
      teamMemberRulesAdmin: rules.admin,
      // 成员命令开着、库里有团队时，Admin 的五个触发器与成员规则一直在；升级期间库里有团队，要真的查到过
      memberCommandsGuardedDuringInstall:
        firstInstallGuards.checks > 10 &&
        upgradeGuards.guardedChecks > 10 &&
        !firstInstallGuards.unguarded.length &&
        !upgradeGuards.unguarded.length,
      memberCommandsAudited: memberDrill.audited,
      // 下面几项比对的数据里要有真的日志行，否则比的是两张空表
      workspaceLogsSeeded: seededLogs.length > 0 && dataBefore['public.rx_change'].rows >= seededLogs.length,
      upgradeHalfDetected: installer.productOverrides.every(notProductVersion),
      installSetAfterUpgradeHalf: afterHalfUpgrade.length === 0,
      systemTablesRerunDetected: ['rx_change', 'rx_branch', 'rx_backend'].every(table =>
        mistaken.includes(`row level security disabled on ${table}`)
      ),
      installSetAfterRecovery: recovered.length === 0,
      dataUnchangedAfterRecovery: JSON.stringify(beforeMistake) === JSON.stringify(afterRecovery),
      workspaceLogsHiddenAfterRecovery: outsiderLeaks.length === 0,
      fullDumpIdentical: firstDump === secondDump,
      productDumpIdentical: firstProduct === secondProduct,
      catalogIdentical: JSON.stringify(firstCatalog) === JSON.stringify(secondCatalog),
      dataUnchanged: JSON.stringify(dataBefore) === JSON.stringify(dataAfter),
      rlsOnEveryProductTable: productTables.every(relation => relation.rls),
      noProductTableInRealtimePublication: published.length === 0,
      // 平台生产权限脚本的日志通知策略 rx_changes_receive（ADMIN-US-281）与团队 SQL 05 的团队频道两条策略 rx_team_receive、
      // rx_team_presence（ADMIN-US-290）；产品自己的 collab: 频道策略随阶段 E1 删掉，实时只走平台的团队频道
      realtimeMessagePolicies:
        firstCatalog.policies.filter(row => row.schemaname === 'realtime').length === 3 &&
        ['rx_changes_receive', 'rx_team_receive', 'rx_team_presence'].every(name =>
          firstCatalog.policies.some(row => row.schemaname === 'realtime' && row.policyname === name)
        ),
      readChecksVerifyEmail:
        firstCatalog.unverifiedReadPaths.length === 0 && secondCatalog.unverifiedReadPaths.length === 0,
      readOnlyGuardOnEveryProjection:
        firstCatalog.unguardedProjections.length === 0 && secondCatalog.unguardedProjections.length === 0,
      serviceRoleIsRestricted:
        firstCatalog.role.length === 1 &&
        !firstCatalog.role[0].rolsuper &&
        !firstCatalog.role[0].rolbypassrls &&
        !firstCatalog.role[0].rolcreaterole
    };
    const summary = {
      kind: 'migration-check',
      at: new Date().toISOString(),
      migrations,
      secondRun,
      checks,
      installDrills: { injectionLeaks, seededLogs, halfUpgrade, afterHalfUpgrade, mistaken, recovered, outsiderLeaks },
      team: {
        scripts: installer.teamScripts,
        startPoint: firstStart,
        role: teamRole,
        access,
        upgradeReads,
        drill: teamDrill
      },
      members: {
        clients: { first: firstClients, second: secondClients },
        rules,
        guardsDuringInstall: { first: firstInstallGuards, upgrade: upgradeGuards },
        drill: memberDrill
      },
      dumps: {
        full: { sha256: sha256(firstDump), bytes: Buffer.byteLength(firstDump), lines: firstDump.split('\n').length },
        product: { sha256: sha256(firstProduct), bytes: Buffer.byteLength(firstProduct) }
      },
      catalog: {
        productTables: productTables.length,
        productViews: firstCatalog.relations.length - productTables.length,
        policies: firstCatalog.policies.length,
        grants: firstCatalog.grants.length,
        columnGrants: firstCatalog.columnGrants.length,
        functions: firstCatalog.functions.length,
        triggers: firstCatalog.triggers.length,
        unguardedProjections: [
          ...new Set([...firstCatalog.unguardedProjections, ...secondCatalog.unguardedProjections].map(row => row.name))
        ],
        publication: firstCatalog.publication.map(row => `${row.schemaname}.${row.tablename}`),
        role: firstCatalog.role[0]
      },
      data: dataAfter,
      directory: path.relative(stateRoot, directory),
      migrationsRoot: path.relative(path.dirname(stateRoot), await migrationsDirectory())
    };
    await writeFile(path.join(directory, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
    await writeFile(path.join(directory, 'catalog.json'), `${JSON.stringify(firstCatalog, null, 2)}\n`);
    for (const [name, passed] of Object.entries(checks)) console.info(`${passed ? '✅' : '❌'} ${name}`);
    if (summary.catalog.unguardedProjections.length)
      console.error(
        `没有恰好一个拒写触发器的 admin_* 视图：${summary.catalog.unguardedProjections.join('、')}。` +
          "在新建或先删后建它的迁移末尾补 SELECT admin_private.guard_projection('public.<视图>')"
      );
    console.info(
      `结果：${path.relative(process.cwd(), directory)}（整库导出 sha256 ${summary.dumps.full.sha256.slice(0, 12)}）`
    );
    if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
  } finally {
    await owner.end();
  }
}

await main();
