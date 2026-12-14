import { workspaceRoot } from '@nx/devkit';
import { nxE2EPreset } from '@nx/playwright/preset';
import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';

const isCI = Boolean(process.env['CI']);
const port = Number(process.env['MODEL_DESIGN_E2E_PORT'] ?? 4420);
const agentPort = Number(process.env['MODEL_DESIGN_E2E_AGENT_PORT'] ?? port + 1);
const baseURL = process.env['BASE_URL'] ?? `http://127.0.0.1:${port}`;
const agentBaseURL = process.env['AGENT_BASE_URL'] ?? `http://127.0.0.1:${agentPort}`;
const staticServer = join(workspaceRoot, 'scripts/e2e-static-server.mjs');
const staticRoot = join(workspaceRoot, 'dist/aiao-model-design/apps/web/browser');
/** `build-agent-fixture` 的产物：网关与会话传输换成了脚本化智能体，AI 面板用例跑在它上面 */
const agentRoot = join(workspaceRoot, 'dist/aiao-model-design/apps/web-agent-fixture/browser');

function staticWebServer(root: string, serverPort: number, url: string) {
  return {
    command: `${process.execPath} ${staticServer} --root ${root} --port ${serverPort} --host 127.0.0.1`,
    url,
    reuseExistingServer: false,
    cwd: workspaceRoot,
    timeout: 120000
  };
}

export default defineConfig({
  ...nxE2EPreset('.', { testDir: './src', openHtmlReport: 'never' }),
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 2 : 0,
  timeout: isCI ? 60000 : 30000,
  expect: {
    timeout: isCI ? 10000 : 5000
  },
  use: {
    baseURL,
    locale: 'zh-CN',
    trace: { mode: 'retain-on-failure', screenshots: false },
    actionTimeout: isCI ? 15000 : 10000,
    navigationTimeout: isCI ? 30000 : 15000
  },
  webServer: [staticWebServer(staticRoot, port, baseURL), staticWebServer(agentRoot, agentPort, agentBaseURL)],
  projects: [
    {
      name: 'chromium',
      testIgnore: /ai-panel\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], headless: true }
    },
    {
      name: 'chromium-agent',
      testMatch: /ai-panel\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], headless: true, baseURL: agentBaseURL }
    }
  ]
});
