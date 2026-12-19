/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import react from '@vitejs/plugin-react';
import * as path from 'path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig(({ command }) => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-board-react',
  oxc: command === 'build' ? { jsx: { development: false } } : {},
  plugins: [
    react(),
    dts({
      entryRoot: 'src',
      pathsToAliases: false,
      tsconfigPath: path.join(import.meta.dirname, 'tsconfig.lib.json')
    }),
    ...(process.env.CI === 'true' && process.env.CODECOV_TOKEN ?
      [
        codecovVitePlugin({
          enableBundleAnalysis: true,
          telemetry: false,
          bundleName: 'rx-plugin-board-react',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : [])
  ],
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true
    },
    lib: {
      entry: 'src/index.ts',
      name: 'rx-plugin-board-react',
      fileName: 'index',
      // 样式资产入口是 `./board-view.css` 子路径（api-surface 登记名），lib 默认会改名为 index.css
      cssFileName: 'board-view',
      formats: ['es' as const]
    },
    rolldownOptions: {
      checks: { pluginTimings: false },
      external: [/^@aiao\//, /^react(?:-dom)?(?:\/|$)/, 'rxjs']
    }
  },
  test: {
    name: 'rx-plugin-board-react',
    watch: false,
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['src/test-setup.ts'],
    // 与其余包同一口径：绑定用例都开真库，全量并行跑（发布前置的 test-packages）时固定上限不够
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-plugin-board-react',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*']
    }
  }
}));
