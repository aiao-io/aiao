import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deployedWorkspace } from '../../deploy/scripts/lib/paths.mjs';
import { developmentAccounts } from './accounts.mjs';
import { accountCodes, dashboardValues, renderDashboard, serviceStatus } from './dashboard.mjs';
import { apiUrl, apps, shopUrl, stack } from './services.mjs';

const secrets = {
  POSTGRES_PASSWORD: 'superuser-password-value',
  ANON_KEY: 'anon-key-value',
  SERVICE_ROLE_KEY: 'service-role-key-value',
  JWT_SECRET: 'jwt-secret-value',
  JWT_KEYS: 'jwt-signing-keys-value',
  ADMIN_SERVICE_PASSWORD: 'service-password-value',
  ADMIN_BOOTSTRAP_KEY: 'bootstrap-key-value'
};
const values = dashboardValues({ secrets, workspaceRoot: '/work/rx product', branch: 'admin-template' });

// 导航服务本身（回环监听与 Host 校验、安全响应头、同源重置）与 HTTP / TCP 探测的用例在 @aiao/supabase-dev（packages/supabase-dev/src/tools.spec.ts）。

describe('开发导航页', () => {
  it('列出三端工作台入口、后端服务与常用命令，不留占位符', async () => {
    const html = await renderDashboard(values);
    assert.match(html, /<title>AiaoRX Admin Template 开发导航<\/title>/);
    for (const app of apps) {
      assert.ok(html.includes(`href="http://127.0.0.1:${app.port}/"`), app.id);
      assert.ok(!html.includes(`href="http://127.0.0.1:${app.port}/local"`), app.id);
    }
    for (const href of [
      `${apiUrl}/health`,
      `${shopUrl}/catalog/manifest`,
      stack.studio,
      stack.mail,
      `${stack.collector}/events`
    ])
      assert.ok(html.includes(`href="${href}`), href);
    for (const command of [
      'pnpm nx run rx-admin-template:local-down',
      'pnpm nx run rx-admin-template:local-down -- --volumes',
      'AIAO_DEV_OPEN=false pnpm nx dev rx-admin-template'
    ])
      assert.ok(html.includes(`data-copy="${command}"`), command);
    assert.ok(html.includes('href="vscode://file/work/rx%20product/rx-admin-template/README.md"'));
    assert.doesNotMatch(html, /\{\{.*?\}\}/);
  });

  it('提供后台数据重置入口、影响范围和操作反馈', async () => {
    const html = await renderDashboard(values);
    assert.match(html, /<button[^>]+id="reset-data"[^>]*>\s*重置数据\s*<\/button>/);
    assert.match(html, /清空本地数据库、认证账号和测试邮件/);
    assert.match(html, /<p[^>]+id="reset-status"[^>]+role="status"/);
  });

  it('列出每个测试账号的邮箱、权限与验证码位置，并说明登录不需要密码', async () => {
    const html = await renderDashboard(values);
    for (const account of developmentAccounts) {
      assert.ok(html.includes(`data-copy="${account.email}"`), account.email);
      assert.ok(html.includes(`data-code="${account.email}"`), account.email);
    }
    assert.match(html, /没有密码/);
    assert.ok(html.includes(deployedWorkspace.name));
  });

  it('只列共享工作台的名称、稳定键与主干保护（需要审核），不展示已下线的入口和说明', async () => {
    const html = await renderDashboard(values);
    const rows = [...html.matchAll(/<tr data-space="([^"]+)">(.*?)<\/tr>/g)].map(([, key, row]) => ({ key, row }));
    assert.deepEqual(
      rows.map(item => item.key),
      [deployedWorkspace.teamId]
    );
    assert.ok(rows[0].row.includes(deployedWorkspace.name) && rows[0].row.includes('需要审核'));
    assert.ok(rows[0].row.includes('<code>assets</code>'));
    assert.ok(!html.includes('/collaboration"'));
    assert.doesNotMatch(html, /团队空间|本机数据|匿名工作台/);
  });

  it('给出数据库连接与公开 anon key，不放 service role key、JWT 密钥、专用角色口令与初始化密钥', async () => {
    const database = new URL(values.DB_URI);
    assert.equal(database.username, 'postgres');
    assert.equal(database.password, secrets.POSTGRES_PASSWORD);
    assert.equal(database.port, String(stack.database));
    const html = await renderDashboard(values);
    assert.ok(html.includes(secrets.POSTGRES_PASSWORD));
    assert.ok(html.includes(secrets.ANON_KEY));
    for (const name of ['SERVICE_ROLE_KEY', 'JWT_SECRET', 'JWT_KEYS', 'ADMIN_SERVICE_PASSWORD', 'ADMIN_BOOTSTRAP_KEY'])
      assert.ok(!html.includes(secrets[name]), name);
  });

  it('写进页面的取值一律按 HTML 转义，账号表也一样', async () => {
    const accounts = [{ key: 'x', role: '<b>角色</b>', email: 'x"@example.test', permissions: ['read'], duty: '<i>' }];
    const html = await renderDashboard(
      dashboardValues({ secrets, workspaceRoot: '/tmp/<x>"', branch: '<script>alert(1)</script>', accounts })
    );
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('/tmp/<x>"'));
    assert.ok(!html.includes('<b>角色</b>'));
    assert.ok(html.includes('x&quot;@example.test'));
  });

  it('模板引用未知的占位符时报错', async () => {
    await assert.rejects(renderDashboard(values, '<p>{{ NOT_DEFINED }}</p>'), /NOT_DEFINED/);
  });
});

describe('服务状态探测', () => {
  it('汇总三端、用户端、协作命令服务、商城服务、网关、Studio、收件服务、收集器、数据库与连接池', async () => {
    const seen = [];
    const http = async (url, options = {}) => {
      seen.push({ url, headers: options.headers });
      return { state: 'up', status: 200, body: url.endsWith('/health') ? { status: 'ok' } : undefined };
    };
    const tcp = async port => ({ state: port === stack.database ? 'up' : 'down' });
    const result = await serviceStatus({ anonKey: secrets.ANON_KEY, http, tcp });
    assert.deepEqual(Object.keys(result), [
      'react',
      'angular',
      'vue',
      'storefront',
      'api',
      'shop',
      'gateway',
      'studio',
      'mail',
      'collector',
      'database',
      'pooler'
    ]);
    assert.deepEqual(result.database, { state: 'up' });
    assert.deepEqual(result.pooler, { state: 'down' });
    const gateway = seen.find(item => item.url === `${stack.gateway}/auth/v1/health`);
    assert.equal(gateway.headers.apikey, secrets.ANON_KEY);
    assert.ok(seen.some(item => item.url === `${apiUrl}/health`));
    assert.ok(seen.some(item => item.url === `${shopUrl}/catalog/manifest`));
  });
});

describe('测试账号的最新验证码', () => {
  it('逐个账号读收件服务，按邮箱汇总', async () => {
    const read = async email => (email.startsWith('reviewer') ? { code: '654321', receivedAt: 't' } : null);
    const result = await accountCodes({ read });
    assert.deepEqual(
      Object.keys(result),
      developmentAccounts.map(account => account.email)
    );
    assert.deepEqual(result['reviewer@admin-template.local'], { code: '654321', receivedAt: 't' });
    assert.equal(result['owner@admin-template.local'], null);
  });
});
