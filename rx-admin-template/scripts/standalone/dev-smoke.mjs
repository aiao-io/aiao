/**
 * 在搬出去的副本里照新仓库的 README 起一次开发环境（拆分计划 T27）：等开发导航上的服务都在运行，React、Angular、Vue 各以管理员登录进
 * 工作台、确认本地库已经打开，访客在用户端看到一件公开商品，四个页面的控制台都没有错误，最后停下启动命令。别的检查与全栈用例用的都是构建产物，
 * 开发服务器在按包安装的平台包上能不能用，只有这里查。
 *
 * ```bash
 * node rx-admin-template/scripts/standalone/dev-smoke.mjs --copy=<装好的副本> --results=<目录>   # 出问题的那一页的 trace 放在这个目录
 * ```
 *
 * 副本由 `check.mjs --prepare` 准备。要 Docker 与 Playwright 的 Chromium，README 列的固定端口都要空着。Docker 容器留着，由调用方停。
 * 容器与数据卷和 `pnpm nx dev rx-admin-template` 的是同一套：本机的本地栈里有自己的数据时不要跑，它会往里面写一件商品。
 *
 * 地址、账号与写商品的夹具都从副本里取，验证码从它的开发导航读。登录没有用全栈用例的帮手（`e2e/support/session.ts`）：它们只能在
 * Playwright Test 里跑，验证码由夹具服务签出、不发信，还会在页面上打开测试注入点；这里要走的正是用的人走的那一遍。
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { workspaceRoot } from '../../deploy/scripts/lib/paths.mjs';
import { request, waitFor } from '../../deploy/scripts/lib/process.mjs';
import { cleanEnvironment } from './sandbox.mjs';

/** README 写的启动命令。 */
export const startCommand = ['pnpm', 'nx', 'dev', 'rx-admin-template'];
/** README 写的开关：不要全屏的终端界面。 */
export const plainLog = '--tui=false';
/** README 写的开关：没有桌面的机器上打不开系统浏览器。 */
export const startEnvironment = { AIAO_DEV_OPEN: 'false' };
/** 第一次起要拉全部镜像、建数据库，还要构建商城服务与两个 Angular 应用。 */
const startTimeout = 25 * 60_000;
/** 开发服务器第一次打开一页要现转译全部模块，机器上还跑着整套栈。 */
const pageTimeout = 2 * 60_000;
/** 走完之后再看一会儿控制台：实时连接与后台请求这时还在进行。单页应用不换文档，等 `networkidle` 会立即返回。 */
const watchTime = 5_000;

/**
 * 起一条一直运行的命令，趁它运行时做事，做完停下它。
 *
 * @template T
 * @param {string[]} command
 * @param {{ cwd: string, env: NodeJS.ProcessEnv }} options
 * @param {() => Promise<T>} use
 * @returns {Promise<T>}
 * @throws 做完之前命令自己退出了
 */
export async function whileRunning([command, ...args], options, use) {
  // 自成一个进程组：信号发给整组，pnpm 与 nx 都收到，开发服务器由 nx 收掉，和在终端里按 Ctrl-C 一样
  const child = spawn(command, args, { ...options, stdio: 'inherit', detached: true });
  const exited = once(child, 'exit');
  const early = exited.then(([code, signal]) => {
    throw new Error(`${[command, ...args].join(' ')} 自己退出了（${signal ?? code}）`);
  });
  const stop = () => process.kill(-child.pid, 'SIGINT');
  // 在终端里按 Ctrl-C 时信号只到本脚本这一组
  process.once('SIGINT', stop);
  try {
    return await Promise.race([early, use()]);
  } finally {
    process.off('SIGINT', stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    await exited;
  }
}

/** 开发导航给的 JSON；它读不到时写着原因。 */
async function readDashboard(dashboardUrl, file) {
  const response = await request(new URL(file, dashboardUrl));
  const body = await response.json();
  if (!response.ok) throw new Error(`开发导航的 ${file}：${body.error}`);
  return body;
}

/**
 * @param {string} dashboardUrl
 * @returns {Promise<true>}
 * @throws 开发导航列出的服务还没有都在运行，写明是哪几个
 */
export async function assertRunning(dashboardUrl) {
  const status = await readDashboard(dashboardUrl, 'status.json');
  const waiting = Object.keys(status).filter(name => status[name].state !== 'up');
  if (waiting.length) throw new Error(`还没有运行：${waiting.join('、')}`);
  return true;
}

/**
 * 让页面发一封验证码邮件，等它送到。
 *
 * @param {string} dashboardUrl
 * @param {string} email
 * @param {() => Promise<void>} send 在页面上点发送
 * @returns {Promise<string>} 这一封里的验证码，不是同一个账号更早收到的
 */
export async function newCode(dashboardUrl, email, send) {
  const latest = async () => (await readDashboard(dashboardUrl, 'codes.json'))[email];
  const before = await latest();
  await send();
  return waitFor(`发给 ${email} 的验证码`, async () => {
    const mail = await latest();
    return mail?.receivedAt !== before?.receivedAt && mail.code;
  });
}

/** 登录进工作台，等本地库打开、首次载入完成。 */
async function enterWorkbench(page, { url, dashboardUrl, email }) {
  // 没有登录时打开哪个地址都先到登录页
  await page.goto(url);
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  const code = await newCode(dashboardUrl, email, () =>
    page.getByRole('button', { name: '发送验证码', exact: true }).click()
  );
  await page.getByLabel('验证码', { exact: true }).fill(code);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByTestId('account-menu').filter({ hasText: email }).waitFor();
  await page.getByTestId('database-connection-status').and(page.getByTitle('数据库已连接')).waitFor();
  // 首次载入写完本地库，顶栏才出现同步按钮
  await page.getByTestId('workbench-sync-group').waitFor();
}

/** 不登录就看到这件商品。 */
async function seeProduct(page, { url, product }) {
  await page.goto(url);
  const row = page.getByTestId('catalog-row').and(page.locator(`[data-product-id="${product.id}"]`));
  await row.getByText(product.name, { exact: true }).waitFor();
}

/**
 * 在一个新的浏览器上下文里走一遍。
 *
 * @param {import('@playwright/test').Browser} browser
 * @param {{ id: string, name: string }} app
 * @param {{ results: string, steps: (page: import('@playwright/test').Page) => Promise<void> }} options `results` 是有问题时放 trace 的目录
 * @returns {Promise<string[]>} 控制台里的错误，与走不下去的原因
 */
export async function visit(browser, { id, name }, { results, steps }) {
  const problems = [];
  const context = await browser.newContext({ locale: 'zh-CN' });
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  page.setDefaultTimeout(pageTimeout);
  page.on('console', message => {
    if (message.type() === 'error') problems.push(`控制台：${message.text()}（${message.location().url}）`);
  });
  page.on('pageerror', error => problems.push(`页面上没有接住的异常：${error.message}`));
  await steps(page).catch(error => problems.push(error.message));
  await page.waitForTimeout(watchTime);
  await context.tracing.stop(problems.length ? { path: path.join(results, `${id}.zip`) } : {});
  await context.close();
  return problems.map(problem => `${name}：${problem}`);
}

/** 新建的工作台里没有商品：用商城的全栈夹具往主干上写一件公开的，等同于一次合并的结果，随后发布给用户端。 */
async function addProduct(load) {
  const { default: shopFixtures } = await load('packages/shop-server/shop/fixtures.mjs');
  const { loadEnv, ownerDatabaseUrl } = await load('deploy/scripts/lib/env.mjs');
  const { deployedWorkspace } = await load('deploy/scripts/lib/paths.mjs');
  const { teamId, appId } = deployedWorkspace;
  const product = { id: randomUUID(), name: '预演商品' };
  const owner = new pg.Pool({ connectionString: ownerDatabaseUrl(await loadEnv()), max: 1 });
  try {
    const { routes } = shopFixtures({ owner, ownsTeam: team => team === teamId });
    await routes['/__storefront-product'](new URLSearchParams({ teamId, appId, ...product, price: '9.9' }));
  } finally {
    await owner.end();
  }
  return product;
}

/** 等整套环境就绪，把四个页面各走一遍，返回查出的问题。 */
async function useEnvironment(load, results) {
  const { apps, appUrl, dashboardUrl, storefront } = await load('scripts/dev/services.mjs');
  const { ownerAccount } = await load('scripts/dev/accounts.mjs');
  const starting = { timeoutMs: startTimeout, intervalMs: 5_000 };
  await waitFor('开发导航上的服务都在运行', () => assertRunning(dashboardUrl), starting);
  const browser = await chromium.launch();
  const tryOut = async (app, steps) => {
    console.log(`\n▶ ${app.name}：${appUrl(app)}`);
    const problems = await visit(browser, app, { results, steps });
    // 当场写出来，和这时启动命令自己的日志对得上
    for (const problem of problems) console.error(`✗ ${problem}`);
    return problems;
  };
  try {
    const problems = [];
    for (const app of apps) {
      const login = { url: appUrl(app), dashboardUrl, email: ownerAccount.email };
      problems.push(...(await tryOut(app, page => enterWorkbench(page, login))));
    }
    const product = await addProduct(load);
    problems.push(...(await tryOut(storefront, page => seeProduct(page, { url: appUrl(storefront), product }))));
    return problems;
  } finally {
    await browser.close();
  }
}

async function main() {
  const { values } = parseArgs({ options: { copy: { type: 'string' }, results: { type: 'string' } } });
  if (!values.copy || !values.results) throw new Error('要写 --copy=<装好的副本> 与 --results=<放 trace 的目录>');
  const copy = await realpath(values.copy);
  const results = path.resolve(values.results);
  await mkdir(results, { recursive: true });
  const load = file => import(pathToFileURL(path.join(copy, file)).href);
  const env = { ...cleanEnvironment(workspaceRoot, copy, process.env), ...startEnvironment };
  const command = [...startCommand, plainLog];
  const problems = await whileRunning(command, { cwd: copy, env }, () => useEnvironment(load, results));
  if (problems.length) throw new Error(`开发环境查出 ${problems.length} 处问题：\n${problems.join('\n')}`);
  console.log('\n四个页面都打得开：三端登录进了工作台，本地库已打开；用户端看到了公开商品；控制台没有错误');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
