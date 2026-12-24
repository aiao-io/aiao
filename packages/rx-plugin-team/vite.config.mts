/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import path from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-team',
  plugins: [
    dts({
      entryRoot: 'src',
      pathsToAliases: false,
      tsconfigPath: path.join(import.meta.dirname, 'tsconfig.lib.json')
    }),
    // Codecov Bundle Analysis - 仅在 CI 环境中启用
    ...(process.env.CI === 'true' && process.env.CODECOV_TOKEN ?
      [
        codecovVitePlugin({
          enableBundleAnalysis: true,
          telemetry: false,
          bundleName: 'rx-plugin-team',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : [])
  ],
  // 库构建配置。
  // See: https://vite.dev/guide/build.html#library-mode
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    sourcemap: false,
    lib: {
      // 主入口是客户端；./server 是服务端用的部分（领域引擎与命令入口），./testing 是内存里的可信替身；前端产物都不引入
      entry: { index: 'src/index.ts', server: 'src/server.ts', testing: 'src/testing/index.ts' },
      name: '@aiao/rx-plugin-team',
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      // 不打进库里的外部依赖
      external: [
        '@aiao/rx',
        '@aiao/utils',
        /^@aiao\/rx-plugin-working-tree(\/|$)/,
        '@aiao/supabase-jwt',
        '@aiao/error-reporting',
        '@supabase/supabase-js',
        'rxjs',
        /^node:/
      ],
      output: {
        // 顶层名字不改短，原因同 rx-model：esbuild 为 `@ui-sdk/core` 顶层的对象剩余语法生成 `_a` 时不查重名，
        // 这里若也有一个顶层的 `_a`，Angular 开发构建的整个 chunk 就报「已声明」，页面白屏
        minify: { compress: true, mangle: { toplevel: false }, codegen: false }
      }
    }
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-plugin-team',
    watch: false,
    globals: true,
    environment: 'node',
    // 真栈用例只由 test-stack 跑（scripts/stack.mjs 起一次性栈、给出连接信息）
    include: ['src/**/*.spec.ts'],
    exclude: ['src/**/*.stack.spec.ts'],
    reporters: ['default', 'junit'],
    outputFile: {
      junit: '../../coverage/packages/rx-plugin-team/junit.xml'
    },
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-plugin-team',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*'],
      exclude: ['src/__tests__/**', 'src/**/*.spec.*']
    }
  }
}));
