import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * 协作包自己的全栈用例：协作包的测试服务（`rx-admin-collaboration-e2e serve`）托管不带框架的测试页、起命令入口（`ADMIN_E2E_COMMANDS` 选 Node 或 Edge）
 * 并提供夹具，连本机一次性 Supabase 栈。三端应用的界面、英文与完整流程由管理端模板的全栈用例验证，这里只跑一组中文用例。
 */
process.env['ADMIN_E2E_APP'] = fileURLToPath(new URL('./e2e-app.mjs', import.meta.url));
const validation = process.env['ADMIN_E2E_VALIDATION'] === '1';
/**
 * 本机端口从 8320 起，依次是测试页、夹具（+3）与命令入口（+4），与管理端模板的全栈用例（8306～8313）错开：两边可以同时跑。测试服务
 * 从同一个环境变量读它，另起一组端口时由外面给出。
 */
process.env['ADMIN_E2E_PORT_BASE'] ??= '8320';
const portBase = Number(process.env['ADMIN_E2E_PORT_BASE']);
const local = (offset: number) => `http://127.0.0.1:${portBase + offset}`;
process.env['ADMIN_E2E_FIXTURES'] = local(3);
/** 协作包的起栈命令。直接用 node 起它，不经 `pnpm exec`：停服务的信号要直接送到它，它才来得及清理。 */
const stackCommand = fileURLToPath(import.meta.resolve('@aiao/rx-collaboration/testing/stack'));

export default defineConfig({
  testDir: './e2e',
  // 不带 tsconfig.base.json 的 paths：工作区包按包的 exports 解析到各自的 dist，与页面的打包一致
  tsconfig: './e2e/tsconfig.json',
  // CI 按这个目录上传失败用例的 trace 与截图（ci-template.yml 的 Resolve Playwright artifact paths）
  outputDir: process.env['ADMIN_E2E_OUTPUT_DIR'] ?? './test-output/playwright/output',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ...(process.env['ADMIN_E2E_REPORT'] ? [['json', { outputFile: process.env['ADMIN_E2E_REPORT'] }] as const] : [])
  ],
  use: { baseURL: local(0), locale: 'zh-CN', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: {
    command: `node "${stackCommand}" serve`,
    stdout: 'pipe',
    url: local(0),
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 15000 },
    timeout: 90000
  },
  projects:
    validation ?
      [{ name: 'validation', testMatch: /validation\/.*\.spec\.ts$/ }]
    : [{ name: 'workbench', testIgnore: /validation\/.*\.spec\.ts$/ }]
});
