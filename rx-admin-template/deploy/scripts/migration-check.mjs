/**
 * 迁移幂等验收（ADMIN-US-217 AC#1、ADMIN-US-281 AC#8），Nx 目标 `rx-admin-template:migration-check`：在**干净的**本地预演栈上
 * 按安装清单连续安装两次（第一次是首次安装：平台的日志同步 SQL 再产品迁移；第二次走升级：平台的增量脚本与同步、工具函数、生产权限脚本，
 * 再全量重跑产品迁移），断言第二次不报错、不产生任何变更。
 *
 * 1. 前提：库是空库（没有 `admin_private`，也没有任何平台对象，即干净的 Supabase 项目）；否则提示先 `local-down -- --volumes` 再 `local-up`；
 * 2. 第一次安装（与发布流水线第 1 步同一个命令 `admin-collaboration:install`，迁移所有者连接；安装集核对不通过时这一步就失败）；
 * 3. 导出结构 A：`pg_dump --schema-only` 整库（含 RLS 策略、授权、函数、Realtime publication；去掉 Realtime 按天建的消息分区，
 *    它们由 Realtime 的定时任务增删，与迁移无关），以及只含产品对象的导出（`public`、`admin_private`、团队 SQL 的 `rx_team` 与 `realtime.messages`
 *    上的策略），另查目录得到 RLS 开关、策略、授权、publication 成员与专用角色属性；
 * 4. 写入一份数据（初始化一个工作区，与流水线第 4 步相同；初始管理员再经订单命令建一张订单，日志表里因此有这个工作台分区的日志行，
 *    后面的比对比的是真的日志而不是两张空表），记下产品各表与平台的同步登记表、日志表、远端身份表的行数与内容摘要（含时间戳）；
 * 5. 第二次安装；导出结构 B 与数据摘要；
 * 6. 断言：两次导出逐字节相同、目录查询结果相同、数据摘要相同；产品表全部开着 RLS，产品表都不在 publication 里（失效通知走 Broadcast）；
 *    `public` 里每个 `admin_*` 视图恰好有一个生效的拒写触发器（ADMIN-US-279），否则列出视图名。
 * 团队 SQL 与 Admin 独占的授权函数（ADMIN-US-290 阶段 A，AC#1、AC#2）：
 * - 安装集里有团队 SQL 01～07（`rx_team` 模式、`rx_team_*` 函数、`rx_team_commands` 角色，协作专用角色经继承的成员资格加入它），
 *   没有平台默认的授权函数；结构导出与数据摘要都含 `rx_team`，两次安装同样逐字节相同、数据不变；
 * - 初始管理员的授权快照同时含 `team:<团队>` 与 `team:<团队>:app:<应用>`，读得到自己的订单与购物车、团队的成员列表与引用投影；
 * - 第二次安装（升级）期间以初始管理员身份不停读那张订单：没有一次被拒或读到空（读的一方不等锁，撞上迁移的锁时那一次不算）；
 * - 平台的成员与邀请命令（团队 SQL 03、04 授给 authenticated 的六个写命令）在阶段 A 关着：初始管理员、非成员与访客调用都被拒，
 *   访客与登录账号都没有执行权；两次安装期间不停查目录，没有一次看到访客或登录账号能执行它们（安装在团队 SQL 每个文件自己的事务里、
 *   提交之前收回）；
 * - 篡改演练：直接重跑团队 SQL 01～07，授权函数不变，核对只报出六个写命令重新获得 authenticated 的执行权；再装平台默认的授权函数（08），
 *   核对指出授权函数不是产品的版本，重走安装步骤恢复成 Admin 的版本、六个写命令重新关上。
 * 安装集的演练（ADMIN-US-281，同在这个干净栈上）：
 * - AC#12：第一次安装之前，在平台四份脚本的每一份之后注入失败（`ADMIN_INSTALL_FAIL_AFTER`），断言整个事务回滚、库仍是空库、
 *   访客与登录角色在 `public` 里没有多出表权限、产品迁移没有执行；
 * - AC#5：第二次安装之后只执行平台升级的那一半（增量脚本、同步函数、工具函数与生产权限脚本同一个事务），断言安装集核对失败并指出
 *   三个覆盖（授权函数、分区函数、变更历史的编辑判定）都不是产品的版本；再走一遍安装步骤，核对通过；
 * - AC#6：误跑平台的系统表脚本，断言核对逐表指出行级安全被关掉与多出的表权限；按手册先重跑生产权限脚本、再走安装步骤，
 *   核对通过、数据（日志行不计更新时间）与误操作之前相同；访客与登录的非成员读不到那几条工作台分区的日志、改不了远端身份。
 * 结果写到 `.state/acceptance/migration-check-<时刻>/`（两份导出、产品导出与 summary.json），不含任何密钥。
 */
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
  migrationsRoot,
  schemaFile,
  siteRoot,
  stackFile,
  stateRoot,
  teamSqlRoot
} from './lib/paths.mjs';
import { compose, nx } from './lib/process.mjs';
import { linkedRelease } from './lib/releases.mjs';
import { migrationManifest } from './lib/stack.mjs';
import { productSchemaFromDumps } from './migration-schema-check.mjs';

/** pg_dump 17.6 起每次随机生成 `\restrict` 密钥；固定它，两次导出才能逐字节比较。 */
const restrictKey = 'admintemplatemigrationcheck';
const sha256 = text => createHash('sha256').update(text).digest('hex');

/** 产品的表与视图：`admin_private` 下的全部表，`public` 下的 admin_* 与 shared_records。 */
const productRelations = `
  SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, c.relrowsecurity AS rls
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'v', 'p')
    AND (n.nspname = 'admin_private' OR (n.nspname = 'public' AND (c.relname LIKE 'admin\\_%' OR c.relname = 'shared_records')))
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
    WHERE (table_schema IN ('admin_private', 'rx_team') OR (table_schema = 'public' AND (table_name LIKE 'admin\\_%' OR table_name = 'shared_records' OR table_name LIKE 'rx\\_team\\_%')))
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
        OR c.relname IN ('shared_records', 'published_catalog_items', 'rx_change')) ORDER BY 1, 2`,
  /** 没有恰好一个生效的拒写触发器的 admin_* 视图（ADMIN-US-279，迁移 202612120279 的核对函数）：返回空才算通过。 */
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
/** 平台的同步登记表、日志表与远端身份表（ADMIN-US-281 AC#8）：重跑不能改写已有日志的内容与时间戳。 */
const platformDataTables = ['rx_sync_entity', 'rx_change', 'rx_change_history', 'rx_branch', 'rx_backend'].map(
  name => ({
    schema: 'public',
    name
  })
);
/**
 * 产品各表、团队 SQL 的表（ADMIN-US-290：团队与成员的镜像、团队修订号）与平台登记表、日志表的行数与内容摘要（按整行文本排序后取 md5，
 * 含时间戳），用来证明第二次安装不改数据。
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

/** 协作包的服务端产物（`install` 目标先构建它）：安装清单与安装集核对，与流水线第 1 步是同一份。 */
const server = async () => {
  const load = module => import(pathToFileURL(path.join(collaborationRoot, 'dist/server/server', module)).href);
  const [install, check] = await Promise.all([load('install.js'), load('install-check.js')]);
  return { ...install, ...check };
};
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
const teamSql = script => readFile(path.join(teamSqlRoot, script), 'utf8');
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
 * ADMIN-US-290 阶段 A 复核：平台的成员与邀请命令（团队 SQL 03、04）在阶段 A 关着，安装步骤在这两个文件自己的事务里收回它们的执行权，
 * 迁移 202611290001_team_grants.sql 也收回。
 * 以初始管理员（工作台的 manage）与一个非成员的身份、再以访客身份逐个调用（发自定义权限的邀请、接受、拒绝、撤销、调权限、退出），
 * 每一次都要被拒，错误是 `permission denied for function <命令>`；另查目录，访客与登录账号对它们都没有执行权。
 */
async function teamWritersClosed(owner, ownerId) {
  const team = deployedWorkspace.teamId;
  const callers = { owner: ownerId, outsider: randomUUID(), anon: 'anon' };
  const attempts = [
    [
      'owner',
      'rx_team_invite',
      "SELECT public.rx_team_invite($1, 'migration-check-probe', 'outsider@example.com', ARRAY['read', 'manage'], $2, 0)",
      [team, Date.now() + 3600000]
    ],
    [
      'outsider',
      'rx_team_invitation_accept',
      "SELECT public.rx_team_invitation_accept($1, 'migration-check-probe', 'probe-token')",
      [team]
    ],
    [
      'outsider',
      'rx_team_invitation_decline',
      "SELECT public.rx_team_invitation_decline($1, 'migration-check-probe', 'probe-token')",
      [team]
    ],
    [
      'owner',
      'rx_team_invitation_revoke',
      "SELECT public.rx_team_invitation_revoke($1, 'migration-check-probe', 1)",
      [team]
    ],
    [
      'owner',
      'rx_team_set_permissions',
      "SELECT public.rx_team_set_permissions($1, $2, ARRAY['read', 'manage'], 1)",
      [team, callers.outsider]
    ],
    ['owner', 'rx_team_leave', 'SELECT public.rx_team_leave($1)', [team]]
  ];
  const open = [];
  for (const [who, name, sql, values] of attempts)
    for (const caller of [who, 'anon']) {
      const { error } = await asCaller(owner, callers[caller], sql, values);
      if (error !== `permission denied for function ${name}`) open.push(`${caller} ${name}: ${error ?? 'succeeded'}`);
    }
  const { rows } = await owner.query(
    `SELECT p.proname AS name FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = ANY ($1::text[])
       AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
     ORDER BY 1`,
    [attempts.map(([, name]) => name)]
  );
  return { closed: !open.length && !rows.length, open, executable: rows.map(row => row.name) };
}

/** 六个平台成员与邀请命令里访客或登录账号能执行的（一行一个命令与角色；只读目录，不等锁）。 */
const openWritersSql = `
  SELECT p.proname AS name, r.role
  FROM pg_proc p CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r(role)
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' = ANY ($1::text[])
    AND has_function_privilege(r.role, p.oid, 'EXECUTE')`;

/**
 * ADMIN-US-290 阶段 A 复核：`work`（一次安装）进行期间不停查六个平台成员与邀请命令的执行权。安装在团队 SQL 03、04 自己的事务里、
 * 提交之前收回它们，任何一次都不该看到访客或登录账号能执行；看到的记下「角色 命令」。
 */
async function pollWritersDuring(owner, installer, work) {
  const opened = new Set();
  let checks = 0;
  let running = true;
  const poll = (async () => {
    while (running) {
      const { rows } = await owner.query(openWritersSql, [installer.closedTeamWriters]);
      checks++;
      for (const row of rows) opened.add(`${row.role} ${row.name}`);
    }
  })();
  try {
    await work();
  } finally {
    running = false;
    await poll;
  }
  return { checks, opened: [...opened].sort() };
}

/** 平台 SQL 绕过安装步骤重跑之后核对报出的偏差：团队 SQL 03、04 把阶段 A 关着的六个命令授回 authenticated（按基线的键序）。 */
const writersReopened = installer =>
  [...installer.closedTeamWriters]
    .sort()
    .map(
      signature =>
        `function ${signature} gained execute for authenticated (Admin keeps the platform member and invitation commands closed until ADMIN-US-290 phase M: team SQL ran outside the install step? Run the install step again)`
    );

/**
 * ADMIN-US-290 AC#2 的篡改演练：直接重跑团队 SQL 01～07（授权函数不变；核对只报出团队 SQL 重新开放的六个平台成员与邀请命令），再装
 * 平台默认的授权函数 08（核对指出授权函数不是产品的版本），重走安装步骤恢复（授权函数回到 Admin 的版本，六个命令重新关上）。
 */
async function teamSqlDrill(owner, ownerEnv, installer, ownerId) {
  const before = await grantsDefinition(owner);
  for (const script of installer.teamScripts) await owner.query(await teamSql(script));
  const afterRerun = { definition: await grantsDefinition(owner), deviations: await installer.verifyInstallSet(owner) };
  await owner.query(await teamSql('sql/08-default-grants.sql'));
  const tampered = await installer.verifyInstallSet(owner);
  await nx(['run', 'admin-collaboration:install'], ownerEnv);
  const restored = { definition: await grantsDefinition(owner), deviations: await installer.verifyInstallSet(owner) };
  const writersAfterRestore = await teamWritersClosed(owner, ownerId);
  return {
    rerunKeepsAdminGrants: JSON.stringify(afterRerun.definition) === JSON.stringify(before),
    rerunReopenedWritersDetected: JSON.stringify(afterRerun.deviations) === JSON.stringify(writersReopened(installer)),
    tamperDetected: tampered.includes(
      'rx_caller_grants() is not the product migration version (platform SQL ran again without the product migrations?)'
    ),
    restoredToAdminGrants:
      JSON.stringify(restored.definition) === JSON.stringify(before) && !restored.deviations.length,
    writersClosedAfterRestore: writersAfterRestore.closed,
    afterRerun: afterRerun.deviations,
    tampered,
    restored: restored.deviations,
    writersAfterRestore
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
    const failed = await nx(['run', 'admin-collaboration:install'], {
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
  // 第二次安装期间同时有两个查询循环（读订单、查六个命令的执行权），各占一个连接
  const owner = new pg.Pool({ connectionString: ownerDatabaseUrl(secrets), max: 3 });
  const ownerEnv = { ADMIN_OWNER_DATABASE_URL: ownerDatabaseUrl(secrets) };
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

    // 演练要直接调用安装清单与安装集核对：先构建协作包的服务端产物（干净的环境里还没有 dist）
    await nx(['run', 'admin-collaboration:build-server']);
    const installer = await server();
    const platformDirectory = await installer.platformSqlDirectory();
    const injectionLeaks = await injectedFailures(owner, ownerEnv, installer.platformScripts.first);
    console.info(`第一次安装（平台的日志同步 SQL，再 ${migrations.length} 个产品迁移，最后安装集核对）`);
    const firstInstallWriters = await pollWritersDuring(owner, installer, () =>
      nx(['run', 'admin-collaboration:install'], ownerEnv)
    );
    const firstDump = await fullDump(secrets, release);
    const firstProduct = await productDump(secrets, release);
    const firstCatalog = await catalog(owner);
    console.info('写入一份数据：初始化预演工作区');
    const stack = JSON.parse(await readFile(stackFile, 'utf8'));
    await nx(['run', 'admin-collaboration:bootstrap'], {
      ...ownerEnv,
      SUPABASE_URL: local.supabaseUrl,
      SUPABASE_SERVICE_ROLE_KEY: secrets.SERVICE_ROLE_KEY,
      ADMIN_INITIAL_USER_ID: stack.ownerId,
      ADMIN_TEAM_ID: deployedWorkspace.teamId,
      ADMIN_APP_ID: deployedWorkspace.appId,
      ADMIN_TEAM_NAME: deployedWorkspace.name,
      ADMIN_BOOTSTRAP_KEY: secrets.ADMIN_BOOTSTRAP_KEY,
      ADMIN_SCHEMA_FILE: schemaFile
    });
    console.info('写入一份数据：初始管理员经订单命令建一张订单（工作台分区的日志）');
    const { logIds: seededLogs, orderId } = await seedWorkspaceLogs(owner, stack.ownerId);
    const firstStart = await installer.detectStartPoint(owner);
    const access = await ownerAccess(owner, stack.ownerId, orderId);
    const writers = await teamWritersClosed(owner, stack.ownerId);
    const dataBefore = await dataDigest(owner);
    console.info(
      '第二次安装（已装好的库走升级），期间以初始管理员身份不停读那张订单（ADMIN-US-290 AC#2），并不停查六个平台成员与邀请命令的执行权'
    );
    let secondRun = 'ok';
    let upgradeWriters = { checks: 0, opened: [] };
    const upgradeReads = await pollOrdersDuring(owner, stack.ownerId, orderId, async () => {
      upgradeWriters = await pollWritersDuring(owner, installer, async () => {
        try {
          await nx(['run', 'admin-collaboration:install'], ownerEnv);
        } catch (error) {
          secondRun = error.message;
        }
      });
    });
    const secondDump = await fullDump(secrets, release);
    const secondProduct = await productDump(secrets, release);
    const secondCatalog = await catalog(owner);
    const dataAfter = await dataDigest(owner);

    console.info('演练：直接重跑团队 SQL，再装平台默认的授权函数，重走安装步骤恢复（ADMIN-US-290 AC#2）');
    const teamDrill = await teamSqlDrill(owner, ownerEnv, installer, stack.ownerId);
    console.info('演练：只执行平台升级的那一半（ADMIN-US-281 AC#5）');
    await platformTransaction(owner, platformDirectory, installer.platformScripts.upgrade);
    const halfUpgrade = await installer.verifyInstallSet(owner);
    await nx(['run', 'admin-collaboration:install'], ownerEnv);
    const afterHalfUpgrade = await installer.verifyInstallSet(owner);
    console.info('演练：误跑平台的系统表脚本，再按手册恢复（ADMIN-US-281 AC#6）');
    const beforeMistake = await dataDigestWithoutLogTimes(owner);
    await platformTransaction(owner, platformDirectory, [installer.platformScripts.first[0]]);
    const mistaken = await installer.verifyInstallSet(owner);
    await platformTransaction(owner, platformDirectory, ['production/rx-change-grants.sql']);
    await nx(['run', 'admin-collaboration:install'], ownerEnv);
    const recovered = await installer.verifyInstallSet(owner);
    const afterRecovery = await dataDigestWithoutLogTimes(owner);
    const outsiderLeaks = await outsidersShutOut(owner, seededLogs);

    await writeFile(path.join(directory, 'schema-first.sql'), firstDump);
    await writeFile(path.join(directory, 'schema-second.sql'), secondDump);
    await writeFile(path.join(directory, 'product-schema.sql'), firstProduct);
    const productTables = firstCatalog.relations.filter(relation => relation.kind !== 'v');
    const published = firstCatalog.publication.filter(
      row =>
        row.schemaname === 'admin_private' ||
        (row.schemaname === 'public' && /^(admin_|shared_records$)/.test(row.tablename))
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
      teamSqlRerunKeepsAdminGrants: teamDrill.rerunKeepsAdminGrants,
      teamTamperDetectedAndRestored: teamDrill.tamperDetected && teamDrill.restoredToAdminGrants,
      // ADMIN-US-290 阶段 A 复核：平台的成员与邀请命令关着（被拒、没有执行权）；直接重跑团队 SQL 把它们授回去时核对逐个报出，
      // 重走安装步骤之后重新关上
      teamWriterRpcsClosed:
        writers.closed && teamDrill.rerunReopenedWritersDetected && teamDrill.writersClosedAfterRestore,
      // 团队 SQL 03、04 授回的执行权在它们自己的事务里收回：两次安装期间一次都没看到访客或登录账号能执行这六个命令
      teamWritersClosedDuringInstall:
        firstInstallWriters.checks > 10 &&
        upgradeWriters.checks > 10 &&
        !firstInstallWriters.opened.length &&
        !upgradeWriters.opened.length,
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
      // 产品的两条频道策略、平台生产权限脚本的日志通知策略 rx_changes_receive（ADMIN-US-281）与团队 SQL 05 的团队频道两条策略
      // rx_team_receive、rx_team_presence（ADMIN-US-290）
      realtimeMessagePolicies:
        firstCatalog.policies.filter(row => row.schemaname === 'realtime').length === 5 &&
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
        writers,
        writersDuringInstall: { first: firstInstallWriters, upgrade: upgradeWriters },
        upgradeReads,
        drill: teamDrill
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
      migrationsRoot: path.relative(path.dirname(stateRoot), migrationsRoot)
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
