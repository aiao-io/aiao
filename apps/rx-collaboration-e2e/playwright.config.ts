import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

/**
 * 协作包自己的全栈用例：协作包的 `scripts/browser-server.mjs` 托管不带框架的测试页、起命令入口（`ADMIN_E2E_COMMANDS` 选 Node 或 Edge）
 * 并提供夹具，连本机一次性 Supabase 栈。三端应用的界面、英文与完整流程由管理端模板的全栈用例验证，这里只跑一组中文用例。
 */
process.env['ADMIN_E2E_APP'] = fileURLToPath(new URL('./e2e-app.mjs', import.meta.url));
const validation = process.env['ADMIN_E2E_VALIDATION'] === '1';
const portBase = Number(process.env['ADMIN_E2E_PORT_BASE'] ?? '8306');
const local = (offset: number) => `http://127.0.0.1:${portBase + offset}`;
process.env['ADMIN_E2E_FIXTURES'] = local(3);

export default defineConfig({
  testDir: './e2e',
  // 不带 tsconfig.base.json 的 paths：工作区包按包的 exports 解析到各自的 dist，与页面的打包一致
  tsconfig: './e2e/tsconfig.json',
  outputDir: process.env['ADMIN_E2E_OUTPUT_DIR'] ?? './test-results',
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
    command: 'node ../../packages/rx-collaboration/scripts/browser-server.mjs',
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
