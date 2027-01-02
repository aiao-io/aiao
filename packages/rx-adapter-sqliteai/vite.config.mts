/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import { playwright } from '@vitest/browser-playwright';
import path from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig(() => ({
  root: import.meta.dirname,
  // Worker 文件按相对地址引用。默认的 `/assets/…` 指到使用方站点的根目录，那里没有这个文件
  base: './',
  cacheDir: '../../node_modules/.vite/packages/rx-adapter-sqliteai',
  plugins: [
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
          bundleName: 'rx-adapter-sqliteai',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : []),
    nxReadySignal()
  ],
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    sourcemap: false,
    commonjsOptions: {
      transformMixedEsModules: true
    },
    lib: {
      entry: {
        index: 'src/index.ts',
        // package.json 的 `./testing` 子路径指向 dist/testing.js，入口漏了它就是死链
        testing: 'src/testing.ts'
      },
      name: '@aiao/rx-adapter-sqliteai',
      fileName: (_format: string, entryName: string) => `${entryName}.js`,
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      external: ['@aiao/rx', '@aiao/rx-adapter-sqlite-core', '@aiao/utils', 'comlink', 'rxjs', '@sqliteai/sqlite-wasm']
    }
  },
  // Worker 另走一次打包，不看上面的 external。上游有单独的许可证，代码与 wasm 都不能进产物（scripts/audit/sqliteai-bundle.mjs）；
  // 按包名引用只有 ES 格式写得出来。
  worker: {
    format: 'es' as const,
    rolldownOptions: { external: ['@sqliteai/sqlite-wasm'] }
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
    include: ['fastest-levenshtein', 'ms', 'uuid'],
    exclude: [
      '@aiao/rx-test',
      '@aiao/rx-test/entities',
      '@aiao/rx-test/shop',
      '@aiao/rx',
      '@aiao/rx-adapter-sqlite-core',
      '@aiao/utils',
      'comlink',
      'rxjs',
      '@sqliteai/sqlite-wasm'
    ]
  },
  test: {
    name: 'rx-adapter-sqliteai',
    watch: false,
    globals: true,
    fileParallelism: false,
    testTimeout: process.env.CI ? 30000 : 10000,
    hookTimeout: process.env.CI ? 30000 : 10000,
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default', 'junit'],
    outputFile: {
      junit: '../../coverage/packages/rx-adapter-sqliteai/junit.xml'
    },
    coverage: {
      enabled: true,
      reportsDirectory: '../../coverage/packages/rx-adapter-sqliteai',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/__tests__/**', 'src/**/*.spec.ts', 'src/**/*.test.ts', 'src/**/*.d.ts', '**/dist/**']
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
