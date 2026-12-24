import { defineConfig } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import demoConfig from './playwright.demo.config.ts';

const webServer = demoConfig.webServer;
if (!webServer || Array.isArray(webServer)) throw new Error('demo webServer must be configured once');

/**
 * 限流的两组用例共用这一次运行：配额调小，几次请求就能触发。
 *
 * governance-privacy 要读 Durable Object 的落盘与 Worker 日志，位置在主进程里定下一次，
 * 用例所在的 worker 进程继承环境变量，拿到的是同一个目录。
 */
const auditDirectory = (process.env['P2P_E2E_AUDIT_DIR'] ??= mkdtempSync(join(tmpdir(), 'p2p-audit-')));

export default defineConfig({
  ...demoConfig,
  testIgnore: [],
  testMatch: ['**/governance-limits.spec.ts', '**/governance-privacy.spec.ts'],
  webServer: {
    ...webServer,
    env: {
      ...webServer.env,
      P2P_E2E_AUDIT_DIR: auditDirectory,
      POOL_POLICY_OVERRIDES: JSON.stringify({
        'signal-hello': { windowMs: 60_000, maxCount: 3 },
        'fallback-upload': { maxCount: 4 },
        'fallback-download-count': { maxCount: 4 }
      })
    }
  }
});
