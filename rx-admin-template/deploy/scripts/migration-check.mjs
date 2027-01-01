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
 *    `public` 里每个 `admin_*` 视图恰好有一个生效的拒写触发器（ADMIN-US-279），否则列出视图名；两次安装之后协作包的安装集核对都没有偏差。
 * 装好的库在预演栈上用得了（ADMIN-US-290 阶段 A 与阶段 M）：
 * - 团队 SQL 建出平台命令入口的角色 `rx_team_commands`，协作专用角色经继承的成员资格加入它；
 * - 初始管理员的授权快照同时含 `team:<团队>` 与 `team:<团队>:app:<应用>`，读得到自己的订单与购物车、团队的成员列表与引用投影；
 * - 第二次安装（升级）期间以初始管理员身份不停读那张订单：没有一次被拒或读到空（读的一方不等锁，撞上迁移的锁时那一次不算）；
 * - 经 PostgREST 走一遍邀请、接受、降级、退出，另发一份自定义权限的邀请被拒：Admin 审计依次多四条且不含明文邮箱，受邀人收到
 *   「角色变更」通知，修订号与审计数各加四。
 *
 * 安装过程自己的演练不在这里，它们只要一个临时库，随集成用例跑：注入失败整体回滚、升级期间成员命令的守卫一直都在、只做一半的升级与误跑系统表
 * 脚本之后的恢复在协作包的 `install-window.integration.spec.ts`，篡改团队 SQL 之后的恢复在协作包的 `install.integration.spec.ts`；带着商城的
 * 恢复在订单包的 `shop-recovery.integration.spec.ts`。
 * 结果写到 `.state/acceptance/migration-check-<时刻>/`（两份导出、产品导出与 summary.json），不含任何密钥。
 */
import { migrationsDirectory, verifyInstallSet } from '@aiao/rx-collaboration/server';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { loadEnv, ownerDatabaseUrl } from './lib/env.mjs';
import { deployedWorkspace, local, schemaFile, shopRoot, siteRoot, stackFile, stateRoot } from './lib/paths.mjs';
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

/**
 * 以某个登录账号的身份（PostgREST 的做法：切到 authenticated 并带上 JWT 声明）执行一条语句，看完回滚；错误变成消息返回（被拒也是一种
 * 结果）。
 */
async function asCaller(owner, who, sql, values = []) {
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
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
 * AC#8 的日志夹具：初始管理员经订单命令在部署的工作台建一张订单，订单与订单项各写一条这个工作台分区的日志。
 * 返回这几条日志的标识与订单标识（ADMIN-US-290 AC#2：升级过程中一直读它）。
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

async function main() {
  const secrets = await loadEnv();
  const release = (await linkedRelease(siteRoot, 'functions')) ?? 'none';
  const owner = new pg.Pool({ connectionString: ownerDatabaseUrl(secrets), max: 2 });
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

    console.info(
      `第一次安装（平台的日志同步 SQL，再 ${migrations.length} 份团队 SQL、协作包与商城的迁移，最后安装集核对）`
    );
    await collaboration(['--install'], ownerEnv);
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
    // 在写入数据之后核对：团队行上的成员规则要有团队才核对得到
    const installSet = { first: await verifyInstallSet(owner, { application: shopRoot }) };
    const access = await ownerAccess(owner, stack.ownerId, orderId);
    const dataBefore = await dataDigest(owner);
    console.info('第二次安装（已装好的库走升级），期间以初始管理员身份不停读那张订单（ADMIN-US-290 AC#2）');
    let secondRun = 'ok';
    const upgradeReads = await pollOrdersDuring(owner, stack.ownerId, orderId, async () => {
      try {
        await collaboration(['--install'], ownerEnv);
      } catch (error) {
        secondRun = error.message;
      }
    });
    const secondDump = await fullDump(secrets, release);
    const secondProduct = await productDump(secrets, release);
    const secondCatalog = await catalog(owner);
    const dataAfter = await dataDigest(owner);
    installSet.second = await verifyInstallSet(owner, { application: shopRoot });
    console.info('演练：经 PostgREST 走一遍成员与邀请命令，核对 Admin 的审计、通知与修订号（ADMIN-US-290 阶段 M）');
    const memberDrill = await memberCommandsAudited(owner, secrets, stack.ownerEmail, stack.ownerId);

    await writeFile(path.join(directory, 'schema-first.sql'), firstDump);
    await writeFile(path.join(directory, 'schema-second.sql'), secondDump);
    await writeFile(path.join(directory, 'product-schema.sql'), firstProduct);
    const productTables = firstCatalog.relations.filter(relation => relation.kind !== 'v');
    const published = firstCatalog.publication.filter(
      row => row.schemaname === 'admin_private' || (row.schemaname === 'public' && row.tablename.startsWith('admin_'))
    );
    const teamRole = firstCatalog.teamRole[0];
    const checks = {
      secondRunSucceeded: secondRun === 'ok',
      // 协作包自己的核对：安装集与登记的基线逐项比对，成员命令的守卫、存储与读取权限都没有偏差
      installSetVerified: installSet.first.length === 0 && installSet.second.length === 0,
      // ADMIN-US-290 AC#1：平台命令入口的角色在，专用角色经继承的成员资格加入它
      teamRoleInherited:
        teamRole !== undefined &&
        teamRole.collaboration_inherits === true &&
        !teamRole.rolbypassrls &&
        !teamRole.rolcanlogin,
      // ADMIN-US-290 AC#2：两种作用域键、订单与购物车、团队读取；升级过程中订单读取没有拒绝窗口
      callerGrantsBothScopes: access.bothScopes,
      ordersAndCartReadable: access.ordersReadable && access.cartReadable,
      teamReadsReadable: access.teamRefsReadable && access.teamMembersListed,
      noOrderDenialDuringUpgrade: upgradeReads.denials.length === 0 && upgradeReads.completed > 10,
      // ADMIN-US-290 阶段 M：成员与邀请命令经 PostgREST 走得通，Admin 的审计、通知与修订号都跟着写
      memberCommandsAudited: memberDrill.audited,
      // 下面几项比对的数据里要有真的日志行，否则比的是两张空表
      workspaceLogsSeeded: seededLogs.length > 0 && dataBefore['public.rx_change'].rows >= seededLogs.length,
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
      installSet,
      seededLogs,
      team: { role: teamRole, access, upgradeReads },
      members: { drill: memberDrill },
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
    for (const [run, deviations] of Object.entries(installSet))
      if (deviations.length) console.error(`安装集核对有偏差（${run}）：\n${deviations.join('\n')}`);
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
