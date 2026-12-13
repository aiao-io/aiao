/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import vue from '@vitejs/plugin-vue';
import * as path from 'path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rxdb-model-vue',
  plugins: [
    vue(),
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
          bundleName: 'rxdb-model-vue',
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
      entry: { index: 'src/index.ts', headless: 'src/headless.ts' },
      name: 'rxdb-model-vue',
      fileName: 'index',
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      output: {
        entryFileNames: chunkInfo => `${chunkInfo.name}.js`
      },
      external: [/^@aiao\//, /^@ui-sdk\//, 'vue', 'rxjs', '@lucide/vue', '@visactor/vtable', '@visactor/vtable-editors']
    }
  },
  test: {
    name: 'rxdb-model-vue',
    watch: false,
    globals: true,
    environment: 'happy-dom',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rxdb-model-vue',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*'],
      // 测试基础设施（fake-vtable / in-memory-rxdb 等夹具）不是产品面，
      // 与 rxdb-model-angular 及全仓「排除 __tests__」的惯例一致，不计入门禁覆盖率
      exclude: ['src/__tests__/testing/**']
    }
  }
}));
