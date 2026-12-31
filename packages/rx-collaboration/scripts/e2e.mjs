#!/usr/bin/env node
/**
 * 命令 `rx-admin-collaboration-e2e`：在一次性 Supabase 栈上跑应用的全栈用例，只给测试用。要 Docker。被测的应用由 `ADMIN_E2E_APP`
 * 指向的配置模块说明（见 `e2e-app.mjs`）。
 *
 * - `run [<playwright 参数>]`：新起一个栈，在应用的目录里跑 Playwright，核对报告与安装集，最后删栈；
 * - `serve`：在已经起好的栈上装库、起命令入口、托管应用的产物并提供夹具，由应用的 `playwright.config.ts` 当作 `webServer` 起；
 * - `fixtures`：对已部署的目标只提供夹具，同样由 `webServer` 起；
 * - `verify-install`：核对栈里装出来的对象与登记的基线一致。
 *
 * `webServer` 里直接用 `node` 起这个文件（路径由入口 `./testing/stack` 解析），不要经 `pnpm exec`：停服务的信号要直接送到它，它才来得及清理。
 */
const commands = {
  run: () => import('./e2e-own-stack.mjs'),
  serve: () => import('./browser-server.mjs'),
  fixtures: () => import('./deployed-fixtures.mjs'),
  'verify-install': () => import('./verify-install-stack.mjs')
};
const name = process.argv[2] ?? '';
if (!Object.hasOwn(commands, name))
  throw Object.assign(
    new Error(`rx-admin-collaboration-e2e needs one of ${Object.keys(commands).join(', ')}, got: ${name}`),
    { code: 'configuration' }
  );
await commands[name]();
