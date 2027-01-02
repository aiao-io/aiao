import { migrationsDirectory, platformSqlDirectory, teamSqlDirectory } from '@aiao/rx-collaboration/server';
import { roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * ADMIN-US-279 AC#1～AC#3 在带 PostgREST 的一次性栈上以真实账号验证：`public` 里的 `admin_*` 只读投影在结构上只读，不取决于表权限。
 *
 * 只在项目 `guard` 里运行（`ADMIN_E2E_GUARD=1`，入口 `rx-admin-template-fullstack-e2e:e2e:guard`）：用例会对整个栈做一次误授权，
 * 不能与三端的浏览器用例同栈并行。栈由协作包的 `scripts/e2e-own-stack.mjs` 新起、按安装清单装好（平台的日志同步 SQL 与产品迁移，ADMIN-US-281），
 * 跑完做安装集核对、整栈 `down -v`。
 *
 * 1. 角色夹具给出一个工作台与五个角色账号；管理员与只读成员以真实验证码会话登录（GoTrue 签发的令牌）。
 * 2. 以迁移所有者经 `docker exec … psql` 记下 `admin_private`、`rx_team` 全部表与三张产品表的内容摘要，再模拟误授权：与平台系统表脚本
 *    `docker/sql/01-rx-system-tables.sql` 末尾相同的整库 `GRANT ALL`（只发这几条授权，不执行平台脚本本身）。
 * 3. 经网关的 PostgREST 以只读成员与访客写：AC#1 成员行提权与降权，AC#2 每个 `admin_*` 视图与平台的分支头投影 `rx_team_refs`
 *    （ADMIN-US-290 阶段 E2 删掉 `shared_records` 与 `admin_shared` 之后主干头只经它对外可读，挂着同一个拒写触发器；Admin D-47 第 1 项、
 *    D-51 第 2 项），AC#3 三张产品表。
 * 4. 内容摘要前后相同；最后按部署手册的恢复顺序先重跑平台的生产权限脚本、再重跑 `rx_team` SQL、协作包与商城的迁移，`anon` 与
 *    `authenticated` 对投影与产品表不再有写权限（整库授权同样落在平台的日志表上，由生产权限脚本收回，跑完的安装集核对把关）。
 *
 * 第二条用例（ADMIN-US-293 AC#5）在第一条恢复之后再来一遍，写的是商城的五张表；恢复之后逐条比对 `public` 里表、视图与序列授给访客、
 * 登录账号与所有人的权限，与误授权之前相同。
 */
test.skip(process.env['ADMIN_E2E_GUARD'] !== '1', '只在 guard 项目里运行：用例会对整个一次性栈做误授权');

const permissions = ['read', 'edit', 'comment', 'review', 'merge', 'manage'];
const productTables = ['admin_changes', 'admin_audit', 'admin_workspace_versions'];
const readOnly = /admin projections are read-only/;

/** 以迁移所有者在一次性栈的数据库容器里执行 SQL（标准输入传入），返回无格式输出。 */
function psql(sql: string): Promise<string> {
  const id = process.env['SUPABASE_CI_ID'];
  if (!id) throw new Error('SUPABASE_CI_ID is not set: run through rx-admin-collaboration-e2e run');
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [
      'exec',
      '-i',
      `rx-supabase-db-${id}`,
      'psql',
      ...['-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres']
    ]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => (stdout += chunk));
    child.stderr.on('data', chunk => (stderr += chunk));
    child.on('error', reject);
    child.on('close', code =>
      code === 0 ? resolve(stdout.trim()) : reject(new Error(`psql exited ${code}: ${stderr}`))
    );
    child.stdin.end(sql);
  });
}

/** 商城在 `public` 里的表：前四张只有读策略，购物车由本人读写。 */
const shopReadOnly = ['admin_orders', 'admin_order_items', 'storefront_my_orders', 'published_catalog_items'];
const cart = 'storefront_cart_items';
/** 安装之后商城这五张表上该有的全部授权，{@link publicGrants} 的写法。 */
const shopGrants = [
  'admin_order_items authenticated SELECT',
  'admin_orders authenticated SELECT',
  'published_catalog_items anon SELECT',
  'published_catalog_items authenticated SELECT',
  ...['DELETE', 'INSERT', 'SELECT', 'UPDATE'].map(privilege => `${cart} authenticated ${privilege}`),
  'storefront_my_orders authenticated SELECT'
];

/** `admin_private`、`rx_team` 全部表、三张产品表与商城的表的行数与内容摘要（同迁移核对的数据摘要）。 */
async function dataDigest(): Promise<string> {
  const tables = (
    await psql(`SELECT string_agg(n.nspname || '.' || c.relname, ',' ORDER BY n.nspname, c.relname)
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p') AND (n.nspname IN ('admin_private', 'rx_team')
        OR (n.nspname = 'public' AND c.relname IN (${[...productTables, ...shopReadOnly, cart].map(name => `'${name}'`).join(', ')})))`)
  ).split(',');
  return psql(
    tables
      .map(
        table =>
          `SELECT '${table} ' || count(*) || ' ' || coalesce(md5(string_agg(x::text, ',' ORDER BY x::text)), '') FROM ${table} x;`
      )
      .join('\n')
  );
}

/** `anon`、`authenticated` 对投影与产品表还有的写权限。 */
const writeGrants = () =>
  psql(`
    SELECT coalesce(string_agg(g.grantee || ' ' || p.privilege || ' ' || c.relname, ',' ORDER BY c.relname, g.grantee, p.privilege), '')
    FROM pg_class c, (VALUES ('anon'), ('authenticated')) AS g(grantee),
      (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS p(privilege)
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'p')
      AND (c.relname LIKE 'admin\\_%' OR c.relname = 'rx_team_refs') AND has_table_privilege(g.grantee, c.oid, p.privilege);`);

/** `public` 里全部表、视图与序列授给 `anon`、`authenticated` 与所有人的权限，逐条列出。 */
const publicGrants = async () =>
  (
    await psql(`
    SELECT c.relname || ' ' || CASE a.grantee WHEN 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END || ' ' || a.privilege_type
    FROM pg_class c, LATERAL aclexplode(c.relacl) a
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v', 'p', 'm', 'S')
      AND (a.grantee = 0 OR a.grantee IN ('anon'::regrole, 'authenticated'::regrole));`)
  )
    .split('\n')
    .sort();

/** 商城的迁移：库里装着它，恢复时排在协作包的后面。 */
const shopMigrations = fileURLToPath(new URL('../../../packages/shop-server/shop/migrations', import.meta.url));

/**
 * 部署手册的恢复顺序（ADMIN-US-281）：先在一个事务里重跑平台的生产权限脚本（收回整库授权对平台日志表、分支表与远端身份表的放宽），
 * 再像安装的升级一样按文件名重跑 `rx_team` SQL 01～07（收回对 `rx_team_refs` 的放宽；不装平台默认的授权函数 08）、协作包的迁移与商城的
 * 迁移，每个文件自带事务且幂等。漏掉商城那一份，订单几张表的写权限就收不回来。
 */
async function rerunMigrations(): Promise<void> {
  const productionGrants = join(await platformSqlDirectory(), 'production/rx-change-grants.sql');
  await psql(`BEGIN;\n${await readFile(productionGrants, 'utf8')}\nCOMMIT;`);
  for (const [directory, included] of [
    [join(await teamSqlDirectory(), 'sql'), /^0[1-7]-.*\.sql$/],
    [await migrationsDirectory(), /\.sql$/],
    [shopMigrations, /\.sql$/]
  ] as const) {
    const names = (await readdir(directory)).filter(name => included.test(name)).sort();
    for (const name of names) await psql(await readFile(join(directory, name), 'utf8'));
  }
}

interface Response {
  status: number;
  body: unknown;
}
const code = (response: Response) => (response.body as { code?: string } | null)?.code;
const message = (response: Response) => (response.body as { message?: string } | null)?.message ?? '';

/** 以角色账号的真实验证码登录，令牌由 GoTrue 签发。 */
async function session(fixture: RoleFixture, role: 'admin' | 'viewer') {
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const account = fixture.accounts[role];
  const { data, error } = await client.auth.verifyOtp({ email: account.email, token: account.otp, type: 'email' });
  if (error || !data.session) throw error ?? new Error('no session');
  return { id: account.id, token: data.session.access_token };
}

/**
 * 经网关的 PostgREST 发请求；`token` 为 `null` 时是访客。
 *
 * 插入不要求返回新行：要求返回时，数据库连读策略一起检查，读不到那一行也报同一句 `new row violates row-level security policy`，
 * 插入策略放开了也看不出来。更新与删除要返回，才数得出命中几行。
 */
const restOf =
  (fixture: RoleFixture) =>
  async (token: string | null, pathname: string, init: { method?: string; body?: unknown } = {}): Promise<Response> => {
    const response = await fetch(`${fixture.supabaseUrl}/rest/v1/${pathname}`, {
      method: init.method ?? 'GET',
      headers: {
        apikey: fixture.supabaseKey,
        authorization: `Bearer ${token ?? fixture.supabaseKey}`,
        'content-type': 'application/json',
        prefer: init.method === 'POST' ? 'return=minimal' : 'return=representation'
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body)
    });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as unknown) : null };
  };

/** 模拟误授权：与平台系统表脚本 `docker/sql/01-rx-system-tables.sql` 末尾相同的整库授权。 */
const grantEverything = () =>
  psql(`
    GRANT ALL ON ALL TABLES IN SCHEMA public TO anon;
    GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon;
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO authenticated;
    NOTIFY pgrst, 'reload schema';`);

test('ADMIN-US-279 AC#1～AC#3：误授权之后，只读成员与访客经 PostgREST 写不进任何只读投影，产品表由行级安全守住', async ({
  request
}) => {
  test.setTimeout(180_000);
  const fixture: RoleFixture = await roleFixture(request);
  const { teamId, appId } = fixture.workbench;
  const scope = `team_id=eq.${encodeURIComponent(teamId)}&app_id=eq.${encodeURIComponent(appId)}`;
  const admin = await session(fixture, 'admin');
  const viewer = await session(fixture, 'viewer');
  expect(fixture.permissions.viewer).toEqual(['read']);
  const rest = restOf(fixture);
  const members = () => rest(admin.token, `admin_members?${scope}&select=user_id,permissions,generation&order=user_id`);
  const memberAudits = () => rest(admin.token, `admin_audit?${scope}&action=eq.member&select=seq`);

  const views = (
    await psql(`SELECT string_agg(relname, ',' ORDER BY relname) FROM pg_class
      WHERE relnamespace = 'public'::regnamespace AND relkind = 'v' AND (relname LIKE 'admin\\_%' OR relname = 'rx_team_refs')`)
  ).split(',');
  expect(views.length).toBeGreaterThanOrEqual(15);
  expect(await psql('SELECT count(*) FROM admin_private.unguarded_projections()')).toBe('0');
  /** 管理员经投影看得到的一行作插入样本；产品表去掉 GENERATED ALWAYS 的 seq，让插入走到行级安全。 */
  const samples: Record<string, Record<string, unknown>> = {};
  for (const relation of [...views, ...productTables]) {
    const response = await rest(admin.token, `${relation}?${scope}&limit=1`);
    const row = { ...((response.body as Record<string, unknown>[])[0] ?? {}) };
    if (productTables.includes(relation)) delete row['seq'];
    samples[relation] = row;
  }
  const membersBefore = await members();
  const auditsBefore = await memberAudits();
  const before = await dataDigest();

  await grantEverything();
  try {
    expect(await psql("SELECT has_table_privilege('authenticated', 'public.admin_members', 'UPDATE')")).toBe('t');

    // AC#1：只读成员给自己提权、把管理员降成只读
    for (const [target, granted] of [
      [viewer.id, permissions],
      [admin.id, ['read']]
    ] as const) {
      const response = await rest(viewer.token, `admin_members?${scope}&user_id=eq.${target}`, {
        method: 'PATCH',
        body: { permissions: granted }
      });
      expect(response.status, JSON.stringify(response.body)).toBe(403);
      expect(code(response)).toBe('42501');
      expect(message(response)).toMatch(readOnly);
    }
    expect(await members()).toEqual(membersBefore);
    expect(await memberAudits()).toEqual(auditsBefore);
    const grants = await rest(viewer.token, 'rpc/rx_caller_grants');
    expect(grants.body).toEqual([
      { scope: `team:${teamId}`, permissions: ['read'] },
      { scope: `team:${teamId}:app:${appId}`, permissions: ['read'] },
      { scope: `user:${viewer.id}`, permissions: ['read', 'edit'] }
    ]);

    // AC#2：每个 admin_* 视图，只读成员与访客各发插入、更新、删除
    const visibleToViewer: string[] = [];
    for (const relation of views) {
      const seen = await rest(viewer.token, `${relation}?${scope}&select=team_id`);
      const visible = Array.isArray(seen.body) && seen.body.length > 0;
      if (visible) visibleToViewer.push(relation);
      for (const [who, token] of [
        ['viewer', viewer.token],
        ['anon', null]
      ] as const) {
        const label = `${relation} as ${who}`;
        const denied = who === 'anon' ? 401 : 403;
        const insert = await rest(token, relation, { method: 'POST', body: samples[relation] });
        expect([insert.status, code(insert)], `POST ${label}: ${JSON.stringify(insert.body)}`).toEqual([
          denied,
          '42501'
        ]);
        expect(message(insert), `POST ${label}`).toMatch(readOnly);
        for (const method of ['PATCH', 'DELETE']) {
          const response = await rest(token, `${relation}?${scope}`, {
            method,
            body: method === 'PATCH' ? { team_id: teamId } : undefined
          });
          // 行级触发器按行触发：调用者经投影看得到行时整条被拒。看不到的行不会被命中：要么 0 行，要么在求投影的读取条件时
          // 就被拒（访客没有 caller_can_read() 等读取判定函数的执行权，PostgREST 回 401）。两种都没有写入，内容摘要在最后核对
          if (who === 'viewer' && visible) {
            expect([response.status, code(response)], `${method} ${label}`).toEqual([403, '42501']);
            expect(message(response), `${method} ${label}`).toMatch(readOnly);
          } else if (response.status === 200) expect(response.body, `${method} ${label}`).toEqual([]);
          else expect([response.status, code(response)], `${method} ${label}`).toEqual([denied, '42501']);
        }
      }
    }
    expect(visibleToViewer).toEqual(
      expect.arrayContaining(['admin_workspaces', 'admin_members', 'admin_commits', 'rx_team_refs'])
    );

    // AC#3：三张产品表：插入被行级安全拒绝，更新与删除命中 0 行
    for (const relation of productTables)
      for (const [who, token] of [
        ['viewer', viewer.token],
        ['anon', null]
      ] as const) {
        const label = `${relation} as ${who}`;
        const insert = await rest(token, relation, { method: 'POST', body: samples[relation] });
        expect([insert.status, code(insert)], `POST ${label}: ${JSON.stringify(insert.body)}`).toEqual([
          who === 'anon' ? 401 : 403,
          '42501'
        ]);
        expect(message(insert), `POST ${label}`).toMatch(/row-level security/);
        for (const method of ['PATCH', 'DELETE'])
          expect(
            await rest(token, `${relation}?${scope}`, {
              method,
              body: method === 'PATCH' ? { team_id: teamId } : undefined
            }),
            `${method} ${label}`
          ).toEqual({ status: 200, body: [] });
      }

    expect(await dataDigest()).toEqual(before);
  } finally {
    await rerunMigrations();
  }
  expect(await writeGrants()).toBe('');
});

/** 商城每张表各一行样本，以迁移所有者写进去：订单的下单人是只读成员，购物车是管理员的。返回每张表的样本行标识。 */
async function shopSamples(fixture: RoleFixture): Promise<Record<string, string>> {
  const { teamId, appId } = fixture.workbench;
  const { admin, viewer } = fixture.accounts;
  const [order, item, product, cartRow] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await psql(`
    BEGIN;
    INSERT INTO public.admin_orders (id, "teamId", "appId", number, amount, source, "customerId", "customerEmail")
      VALUES ('${order}', '${teamId}', '${appId}', 'GUARD-1', 10, 'customer', '${viewer.id}', 'v***@example.test');
    INSERT INTO public.admin_order_items (id, "teamId", "appId", "orderId", name, "unitPrice", quantity)
      VALUES ('${item}', '${teamId}', '${appId}', '${order}', '台灯', 10, 1);
    SELECT admin_private.order_changed('${order}');
    INSERT INTO public.published_catalog_items (id, name, category, price) VALUES ('${product}', '台灯', '', 10);
    INSERT INTO public.storefront_cart_items (id, "userId", "productId", quantity, "updatedBy")
      VALUES ('${cartRow}', '${admin.id}', '${product}', 1, '${admin.id}');
    COMMIT;`);
  return {
    admin_orders: order,
    admin_order_items: item,
    storefront_my_orders: order,
    published_catalog_items: product,
    [cart]: cartRow
  };
}

test('ADMIN-US-293 AC#5：误授权之后，只读成员与访客写不进商城的订单、订单副本、公开目录与别人的购物车；按部署手册恢复之后，误授的权限全部收回', async ({
  request
}) => {
  test.setTimeout(180_000);
  const fixture = await roleFixture(request);
  const rest = restOf(fixture);
  const viewer = await session(fixture, 'viewer');
  const samples = await shopSamples(fixture);
  /** 只读成员读得到的样本：更新与删除命中 0 行是策略挡下的，不是因为那一行本来就看不到。 */
  for (const relation of shopReadOnly) {
    const seen = await rest(viewer.token, `${relation}?id=eq.${samples[relation]}&select=id`);
    expect(seen, relation).toEqual({ status: 200, body: [{ id: samples[relation] }] });
  }
  /** 照样本造一行新的：换掉标识，去掉生成列。 */
  const copies: Record<string, Record<string, unknown>> = {};
  for (const relation of [...shopReadOnly, cart]) {
    const row = JSON.parse(
      await psql(`SELECT row_to_json(x) FROM public.${relation} x WHERE id = '${samples[relation]}'`)
    ) as Record<string, unknown>;
    delete row['rx_bucket'];
    copies[relation] = { ...row, id: randomUUID() };
  }
  const grants = await publicGrants();
  // 先核对起点：第一条用例没收干净的话，拿带着残余授权的现状当基准，前后一比仍然相同
  expect(grants.filter(grant => [...shopReadOnly, cart].includes(grant.split(' ')[0]!))).toEqual(shopGrants);
  const before = await dataDigest();

  await grantEverything();
  try {
    expect(await publicGrants()).not.toEqual(grants);
    for (const relation of [...shopReadOnly, cart])
      for (const [who, token] of [
        ['viewer', viewer.token],
        ['anon', null]
      ] as const) {
        const label = `${relation} as ${who}`;
        const insert = await rest(token, relation, { method: 'POST', body: copies[relation] });
        expect([insert.status, code(insert)], `POST ${label}: ${JSON.stringify(insert.body)}`).toEqual([
          who === 'anon' ? 401 : 403,
          '42501'
        ]);
        expect(message(insert), `POST ${label}`).toMatch(/row-level security/);
        for (const method of ['PATCH', 'DELETE'])
          expect(
            await rest(token, `${relation}?id=eq.${samples[relation]}`, {
              method,
              body: method === 'PATCH' ? { createdBy: viewer.id } : undefined
            }),
            `${method} ${label}`
          ).toEqual({ status: 200, body: [] });
      }
    expect(await dataDigest()).toBe(before);
  } finally {
    await rerunMigrations();
  }
  expect(await publicGrants()).toEqual(grants);
});
