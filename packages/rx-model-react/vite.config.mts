/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import react from '@vitejs/plugin-react';
import * as path from 'path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { rootEntryReexports } from '../rx-model/tools/root-entry-reexports.mjs';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-model-react',
  plugins: [
    react(),
    rootEntryReexports('index.js'),
    dts({
      entryRoot: 'src',
      pathsToAliases: false,
      tsconfigPath: path.join(import.meta.dirname, 'tsconfig.lib.json'),
      // 测试辅助模块不随库发布，排除出声明产物
      exclude: ['src/__tests__/**']
    }),
    ...(process.env.CI === 'true' && process.env.CODECOV_TOKEN ?
      [
        codecovVitePlugin({
          enableBundleAnalysis: true,
          telemetry: false,
          bundleName: 'rx-model-react',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : [])
  ],
  resolve: {
    // workspace 内 @aiao/* 一律走源码（与 rx-model-angular 同配置），
    // 避免解析到 pnpm store 里的过期 dist 副本
    tsconfigPaths: true
  },
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    commonjsOptions: {
      transformMixedEsModules: true
    },
    lib: {
      entry: { index: 'src/index.ts', headless: 'src/headless.ts' },
      name: 'rx-model-react',
      fileName: 'index',
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      output: {
        entryFileNames: chunkInfo => `${chunkInfo.name}.js`,
        // 每个源模块一个文件：合成一个文件时，应用首屏与懒加载页面各用一点，整包都会并进首屏
        preserveModules: true,
        preserveModulesRoot: path.join(import.meta.dirname, 'src')
      },
      external: [
        /^@aiao\//,
        /^@ui-sdk\//,
        'react',
        'react-dom',
        'react/jsx-runtime',
        'rxjs',
        'lucide-react',
        '@visactor/vtable',
        '@visactor/vtable-editors'
      ]
    }
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-model-react',
    watch: false,
    globals: true,
    environment: 'happy-dom',
    setupFiles: ['./src/__tests__/testing/setup.ts'],
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-model-react',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*'],
      // 测试基础设施（fake-vtable / in-memory-rx 等夹具）不是产品面，
      // 与 rx-model-angular 及全仓「排除 __tests__」的惯例一致，不计入门禁覆盖率
      exclude: ['src/__tests__/testing/**']
    }
  }
}));
