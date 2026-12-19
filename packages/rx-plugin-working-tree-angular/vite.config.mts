/// <reference types='vitest' />
import angular from '@analogjs/vite-plugin-angular';
import { codecovVitePlugin } from '@codecov/vite-plugin';
import { defineConfig } from 'vite';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-working-tree-angular',
  plugins: [
    // 包根 tsconfig.json 是 solution-style，须显式指向 spec tsconfig；jit 让 signal input / output 由插件编译。
    // 缺这一步时测试里的 input() 没有输入元数据，setInput 报 NG0303（R2-07 曾因此长期红）
    angular({ jit: true, tsconfig: `${import.meta.dirname}/tsconfig.spec.json` }),
    ...(process.env.CI === 'true' && process.env.CODECOV_TOKEN ?
      [
        codecovVitePlugin({
          enableBundleAnalysis: true,
          telemetry: false,
          bundleName: 'rx-plugin-working-tree-angular',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : [])
  ],
  // `@aiao/rx-angular` 是 ng-packagr 包：它的源 package.json **没有任何入口字段**
  // （无 main / module / exports），于是 pnpm 软链虽然在，vite 却解析不到它。
  // 搬迁前这个 spec 在 `rx-angular` 包内、走的是相对路径 `../rx.provider`，
  // 所以从来没碰到这一条；搬出来之后只能按包说明符导入。
  // 与 `rx-plugin-search-*` 的配置有意不同：那三个包只导入 `@aiao/rx-plugin-search`
  // （vite 构建产物，exports 齐全），够不到这个坑。
  // 取 `tsconfig.base.json` 的 paths → **源码**，与 `packages/rx-angular/vite.config.mts`
  // 同一套解析，也与 ng-packagr 构建时的解析一致。
  resolve: {
    tsconfigPaths: true
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-plugin-working-tree-angular',
    watch: false,
    globals: true,
    environment: 'happy-dom',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    setupFiles: ['src/test-setup.ts'],
    reporters: ['default'],
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-plugin-working-tree-angular',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*']
    }
  }
}));
