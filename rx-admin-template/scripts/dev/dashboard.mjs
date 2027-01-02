/**
 * 开发导航（`127.0.0.1:4209`）：服务本身（只监听本机回环地址、只接受回环 Host、安全响应头、同源重置）来自 `@aiao/supabase-dev`，
 * 这里只给出 Admin 的数据：导航页的取值、服务清单与测试账号。提供导航页、运行状态、测试验证码和后台数据重置。
 * 页面里有本地数据库口令（`.env.local` 随机生成，只在本机），所以只接受指向回环地址的 Host（挡住 DNS 重绑定），不缓存、不带来源、
 * 不允许被嵌入；service role key、JWT 密钥、协作专用角色口令与初始化密钥一概不放进页面。只在本地开发时运行，不进任何构建产物。
 */
import {
  createDashboardServer,
  escapeHtml,
  latestCode,
  listenLoopback,
  probeHttp,
  probeTcp,
  renderTemplate,
  untilStopped
} from '@aiao/supabase-dev';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { databaseUrl, loadEnv } from '../../deploy/scripts/lib/env.mjs';
import { deployedWorkspace, productRoot, workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { run } from '../../deploy/scripts/lib/process.mjs';
import { developmentAccounts } from './accounts.mjs';
import { apiUrl, appUrl, apps, dashboard, dashboardUrl, host, shopUrl, stack, storefront } from './services.mjs';

/** 验证码邮件的标题（`deploy/local/docker-compose.yml` 的 GOTRUE_MAILER_SUBJECTS_*）：开发导航只读这个标题的邮件。 */
export const codeSubject = 'Admin 模板登录验证码';

/** VS Code 的文件链接：逐段编码，路径里的空格、`#`、`?` 都不会截断链接。 */
const editorRoot = root => `vscode://file${root.split('/').map(encodeURIComponent).join('/')}/`;

/** 测试账号表的行：每个取值都先转义，整段作为已转义的片段交给模板。 */
function accountRows(accounts) {
  return accounts
    .map(account => {
      const email = escapeHtml(account.email);
      const permissions = account.permissions.map(permission => `<code>${escapeHtml(permission)}</code>`).join(' ');
      return [
        '<tr>',
        `<td><strong>${escapeHtml(account.role)}</strong><span class="hint">${escapeHtml(account.duty)}</span></td>`,
        `<td><code>${email}</code> <button aria-label="复制邮箱 ${email}" data-copy="${email}" type="button">复制</button></td>`,
        `<td class="permissions">${permissions}</td>`,
        `<td><span class="code" data-code="${email}">读取中</span></td>`,
        '</tr>'
      ].join('');
    })
    .join('\n');
}

/** 本地开发的工作台与它的主干保护（ADMIN-US-237，D-25：一个部署一个工作台；可信初始化的默认档是需要审核）。 */
const developmentSpaceRows = [{ space: deployedWorkspace, protection: '需要审核（一个审核阶段）' }];

/** 工作台表的行：名称、稳定键与主干保护，每个取值都先转义。 */
function spaceRows(rows) {
  return rows
    .map(({ space, protection }) =>
      [
        `<tr data-space="${escapeHtml(space.teamId)}">`,
        `<td><strong>${escapeHtml(space.name)}</strong></td>`,
        `<td><code>${escapeHtml(space.teamId)}</code> / <code>${escapeHtml(space.appId)}</code></td>`,
        `<td>${escapeHtml(protection)}</td>`,
        '</tr>'
      ].join('')
    )
    .join('\n');
}

/**
 * 导航页的取值：服务地址、连接信息、测试账号与当前检出位。
 *
 * @param {object} options
 * @param {Record<string, string>} options.secrets `.env.local` 的内容（只取数据库口令与公开的 anon key）
 * @param {string} options.workspaceRoot 仓库根的绝对路径（「在 VS Code 中打开」链接与页脚）
 * @param {string} options.branch 当前分支，显示在页脚，区分多个检出位
 * @param {typeof developmentAccounts} [options.accounts]
 */
export function dashboardValues({ secrets, workspaceRoot: root, branch, accounts = developmentAccounts }) {
  const dbUri = databaseUrl('postgres', secrets.POSTGRES_PASSWORD, stack.database);
  const app = Object.fromEntries(apps.map(item => [item.id, appUrl(item)]));
  return {
    REACT_URL: app.react,
    ANGULAR_URL: app.angular,
    VUE_URL: app.vue,
    STOREFRONT_URL: appUrl(storefront),
    API_URL: apiUrl,
    SHOP_URL: shopUrl,
    GATEWAY_URL: stack.gateway,
    STUDIO_URL: stack.studio,
    MAIL_URL: stack.mail,
    COLLECTOR_URL: stack.collector,
    DB_ADDRESS: `${host}:${stack.database}`,
    POOLER_ADDRESS: `${host}:${stack.pooler}`,
    DB_PASSWORD: secrets.POSTGRES_PASSWORD,
    DB_URI: dbUri,
    PSQL_COMMAND: `psql "${dbUri}"`,
    ANON_KEY: secrets.ANON_KEY,
    TEAM_NAME: deployedWorkspace.name,
    TEAM_ID: deployedWorkspace.teamId,
    APP_ID: deployedWorkspace.appId,
    ACCOUNT_ROWS: { html: accountRows(accounts) },
    SPACE_ROWS: { html: spaceRows(developmentSpaceRows) },
    DASHBOARD_ADDRESS: `${host}:${dashboard.port}`,
    EDITOR_ROOT: editorRoot(root),
    WORKSPACE: root,
    BRANCH: branch
  };
}

/**
 * 把取值填进导航模板（`@aiao/supabase-dev` 的 `renderTemplate`：字符串一律转义，`{ html }` 是已经转义好的片段，引用了没有的取值时报错）。
 *
 * @param {Record<string, string | number | { html: string }>} values
 * @param {string} [template] 默认读同目录的 dashboard.html（每次重新读，改模板刷新即见）
 */
export async function renderDashboard(values, template) {
  return renderTemplate(template ?? (await readFile(new URL('./dashboard.html', import.meta.url), 'utf8')), values);
}

/**
 * 汇总全部服务的状态。协作命令服务的健康检查带数据库与 Auth 两项，原样交给页面；网关要带 anon key 才应答。
 *
 * @param {{ anonKey: string, http?: typeof probeHttp, tcp?: typeof probeTcp }} options
 */
export async function serviceStatus({ anonKey, http = probeHttp, tcp = port => probeTcp(port, { host }) }) {
  const probes = {
    ...Object.fromEntries([...apps, storefront].map(app => [app.id, () => http(`${appUrl(app)}/`)])),
    api: () => http(`${apiUrl}/health`),
    // 商城服务没有单独的健康检查：读得到清单，它和网关、公开目录就都好
    shop: () => http(`${shopUrl}/catalog/manifest`),
    gateway: () =>
      http(`${stack.gateway}/auth/v1/health`, { headers: { apikey: anonKey, authorization: `Bearer ${anonKey}` } }),
    studio: () => http(`${stack.studio}/`),
    mail: () => http(`${stack.mail}/`),
    collector: () => http(`${stack.collector}/events`),
    database: () => tcp(stack.database),
    pooler: () => tcp(stack.pooler)
  };
  const results = await Promise.all(Object.values(probes).map(probe => probe()));
  return Object.fromEntries(Object.keys(probes).map((name, index) => [name, results[index]]));
}

/**
 * 每个测试账号的最新验证码（还没有时为 null）。
 *
 * @param {{ read?: (email: string) => Promise<{ code: string, receivedAt: string } | null> }} [options]
 */
export async function accountCodes({
  read = email => latestCode(email, { mailUrl: stack.mail, subject: codeSubject })
} = {}) {
  const codes = await Promise.all(developmentAccounts.map(account => read(account.email)));
  return Object.fromEntries(developmentAccounts.map((account, index) => [account.email, codes[index]]));
}

async function currentBranch() {
  const { stdout } = await promisify(execFile)('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: workspaceRoot });
  return stdout.trim();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const server = createDashboardServer({
    render: async () =>
      renderDashboard(dashboardValues({ secrets: await loadEnv(), workspaceRoot, branch: await currentBranch() })),
    status: async () => serviceStatus({ anonKey: (await loadEnv()).ANON_KEY }),
    codes: () => accountCodes(),
    reset: () => run(process.execPath, ['scripts/dev/prepare.mjs', '--reset-data'], { cwd: productRoot })
  });
  untilStopped(() => {
    server.closeAllConnections();
    server.close();
  });
  // 只监听 127.0.0.1 的固定端口，被占用时报错不换号
  await listenLoopback(server, dashboard.port).then(
    () => console.info(`开发导航已就绪：${dashboardUrl}`),
    error => {
      console.error(`开发导航无法监听 ${dashboardUrl}：${error.message}`);
      process.exit(1);
    }
  );
}
