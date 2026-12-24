import { defineConfig } from 'vitest/config';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../../node_modules/.vite/rx-admin-template/packages/collaboration',
  test: {
    name: 'admin-collaboration',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    exclude: ['src/**/*.integration.spec.ts', 'src/**/*.browser.spec.ts'],
    // 不少用例起 PGlite 内存库或载入整份构建产物：单独跑一两秒，全量并行时排队过默认的 5 秒
    testTimeout: 15_000,
    // ui-sdk 的元素在模块级登记「已声明」：内联后 `vi.resetModules()` 才能让每个用例的新窗口重新登记（见 ui-sdk-dom.testing.ts）
    server: { deps: { inline: [/@ui-sdk/] } },
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../../coverage/rx-admin-template/packages/collaboration',
      provider: 'v8' as const
    }
  }
}));
