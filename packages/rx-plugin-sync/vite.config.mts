/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import { playwright } from '@vitest/browser-playwright';
import path from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-sync',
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
          bundleName: 'rx-plugin-sync',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : []),
    nxReadySignal()
  ],
  // 库构建配置。
  // See: https://vite.dev/guide/build.html#library-mode
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    sourcemap: false,
    commonjsOptions: {
      transformMixedEsModules: true
    },
    lib: {
      entry: 'src/index.ts',
      name: '@aiao/rx-plugin-sync',
      fileName: 'index',
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      // 不打进库里的外部依赖。
      external: ['@aiao/rx', '@aiao/rx-plugin-history', '@aiao/utils', 'rxjs'],
      input: {
        index: 'src/index.ts'
      },
      output: {
        entryFileNames: chunkInfo => `${chunkInfo.name}.js`,
        // 顶层名字不改短，原因同 rx-model：esbuild 为 `@ui-sdk/core` 顶层的对象剩余语法生成 `_a` 时不查重名，
        // 这里若也有一个顶层的 `_a`，Angular 开发构建的整个 chunk 就报「已声明」，页面白屏
        minify: { compress: true, mangle: { toplevel: false }, codegen: false }
      }
    }
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp'
    },
    fs: {
      allow: ['../../node_modules']
    }
  },
  optimizeDeps: {
    // 排除包（@aiao/rx / @aiao/rx-plugin-history / @aiao/utils）的 CJS 深层依赖需显式预优化，
    // 否则测试运行中途发现新依赖会触发 reload，打断测试文件的动态 import
    include: ['fastest-levenshtein', 'ms', 'uuid'],
    exclude: ['@aiao/rx', '@aiao/rx-plugin-history', '@aiao/utils', 'comlink', 'rxjs']
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-plugin-sync',
    watch: false,
    globals: true,
    fileParallelism: false,
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default', 'junit'],
    outputFile: {
      junit: '../../coverage/packages/rx-plugin-sync/junit.xml'
    },
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-plugin-sync',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*'],
      exclude: ['src/__tests__/**', 'src/**/*.spec.*', 'src/**/*.test.*', 'src/**/*.d.ts']
    },
    browser: {
      enabled: true,
      provider: playwright(),
      headless: true,
      screenshotFailures: false,
      instances: [
        {
          browser: 'chromium'
        }
      ]
    }
  }
}));
