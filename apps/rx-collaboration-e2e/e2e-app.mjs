/**
 * 协作包的栈脚本要跑的应用（`ADMIN_E2E_APP`，形状见协作包 `scripts/e2e-app.mjs` 的 `E2eApp`）：不带框架的测试页，直接挂协作包的界面；
 * 验证入口（`ADMIN_E2E_VALIDATION=1`）换成 ADMIN-US-226 的技术验证页。两页都由 `scripts/build-pages.mjs` 打包。
 */
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('./', import.meta.url));

export default {
  directory,
  schema: fileURLToPath(
    new URL('../../packages/rx-collaboration/tests/fixtures/collaboration-schema.json', import.meta.url)
  ),
  sites: [
    {
      port: 0,
      directory: `${directory}dist/${process.env['ADMIN_E2E_VALIDATION'] === '1' ? 'validation' : 'workbench'}`
    }
  ]
};
