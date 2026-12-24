import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

/**
 * 真实浏览器（Chromium）里的用例：`*.browser.spec.ts`，本机副本落在 sqlite-wasm + IndexedDB，与三端应用相同。
 * 单独一份配置、单独一个目标（`test-browser`），不进 `test`。
 */
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/rx-admin-template/packages/collaboration-browser',
  // 预打包会把工作区包与 sqlite-wasm 各建一份副本，端口登记表与实体登记随之分家；与 sqlite-wasm 适配器自己的浏览器用例同一份排除
  optimizeDeps: {
    include: ['fastest-levenshtein', 'ms', 'uuid'],
    exclude: [
      '@aiao/rx',
      '@aiao/rx-adapter-sqlite-core',
      '@aiao/rx-adapter-sqlite-wasm',
      '@aiao/rx-plugin-history',
      '@aiao/rx-plugin-search',
      '@aiao/rx-plugin-working-tree',
      '@aiao/utils',
      'comlink',
      'rxjs',
      '@subframe7536/sqlite-wasm'
    ]
  },
  test: {
    name: 'admin-collaboration-browser',
    watch: false,
    include: ['src/**/*.browser.spec.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      screenshotFailures: false,
      instances: [{ browser: 'chromium' }]
    }
  }
});
