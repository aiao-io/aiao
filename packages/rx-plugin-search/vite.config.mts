/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import { playwright } from '@vitest/browser-playwright';
import path from 'node:path';
import { defineConfig, transformWithEsbuild } from 'vite';
import dts from 'vite-plugin-dts';

const isBrowserTest = process.env.VITEST_BROWSER === 'true';
const legacyDecoratorRE = /(?:^|\n)\s*@[A-Za-z_$][\w$]*(?:\s*\(|\s*\n|\s*$)/;

const legacyDecoratorTransform = () => ({
  name: 'legacy-decorator-transform',
  enforce: 'pre' as const,
  async transform(code: string, id: string) {
    const file = id.split('?', 1)[0];
    if (!file.endsWith('.ts') || !legacyDecoratorRE.test(code)) return null;
    const result = await transformWithEsbuild(code, file, {
      loader: 'ts',
      format: 'esm',
      sourcemap: true,
      target: 'es2022',
      tsconfigRaw: {
        compilerOptions: {
          experimentalDecorators: true
        }
      }
    });
    return {
      code: result.code,
      map: result.map
    };
  }
});

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-plugin-search',
  plugins: [
    legacyDecoratorTransform(),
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
          bundleName: 'rx-plugin-search',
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
      entry: 'src/index.ts',
      name: '@aiao/rx-plugin-search',
      fileName: 'index',
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      external: [
        '@aiao/rx',
        '@aiao/rx-adapter-pglite',
        '@aiao/rx-adapter-pglite/fts',
        '@aiao/rx-adapter-sqlite-core',
        '@aiao/rx-adapter-sqlite-wasm',
        'rxjs',
        'rxjs/operators'
      ],
      input: {
        index: 'src/index.ts'
      },
      output: {
        entryFileNames: chunkInfo => `${chunkInfo.name}.js`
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
  resolve: {
    tsconfigPaths: true,
    conditions: ['@aiao/source']
  },
  optimizeDeps: {
    include: ['fastest-levenshtein', 'ms', 'uuid'],
    exclude: [
      '@aiao/rx',
      '@aiao/rx-adapter-pglite',
      '@aiao/rx-adapter-pglite/fts',
      '@aiao/rx-adapter-sqlite',
      '@aiao/rx-adapter-sqlite-core',
      '@aiao/rx-adapter-sqlite-wasm',
      '@aiao/rx-adapter-sqliteai',
      '@aiao/rx-adapter-wa-sqlite',
      'comlink',
      'rxjs',
      '@subframe7536/sqlite-wasm',
      '@subframe7536/sqlite-wasm/constant',
      '@subframe7536/sqlite-wasm/idb',
      '@subframe7536/sqlite-wasm/idb-memory',
      '@subframe7536/sqlite-wasm/opfs',
      '@subframe7536/sqlite-wasm/fs-handle',
      '@sqlite.org/sqlite-wasm',
      '@sqliteai/sqlite-wasm',
      'wa-sqlite',
      'wa-sqlite/dist/wa-sqlite-async.mjs',
      'wa-sqlite/dist/wa-sqlite.mjs',
      'wa-sqlite/src/examples/AccessHandlePoolVFS.js',
      'wa-sqlite/src/examples/IDBBatchAtomicVFS.js',
      'wa-sqlite/src/examples/IDBMirrorVFS.js',
      'wa-sqlite/src/examples/MemoryAsyncVFS.js',
      'wa-sqlite/src/examples/MemoryVFS.js',
      'wa-sqlite/src/examples/OPFSAdaptiveVFS.js',
      'wa-sqlite/src/examples/OPFSAnyContextVFS.js',
      'wa-sqlite/src/examples/OPFSCoopSyncVFS.js',
      'wa-sqlite/src/examples/OPFSWriteAheadVFS.js'
    ]
  },
  test: {
    name: 'rx-plugin-search',
    watch: false,
    globals: true,
    testTimeout: process.env.CI ? 30000 : 10000,
    hookTimeout: process.env.CI ? 30000 : 15000,
    ...(isBrowserTest ?
      {
        include: ['{src,tests,__tests__}/**/*.browser.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
        browser: {
          enabled: true,
          provider: playwright(),
          headless: true,
          screenshotFailures: false,
          instances: [{ browser: 'chromium' }]
        }
      }
    : {
        environment: 'node',
        include: ['{src,tests,__tests__}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
        exclude: ['{src,tests,__tests__}/**/*.browser.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']
      }),
    reporters: ['default', 'junit'],
    // Node / browser 先写独立中间产物，test-browser 完成后再合并到 coverage gate 读取的 node 目录。
    outputFile: {
      junit:
        isBrowserTest ?
          '../../coverage/packages/rx-plugin-search-browser/junit.xml'
        : '../../coverage/packages/rx-plugin-search/junit.xml'
    },
    coverage: {
      enabled: false,
      reportsDirectory:
        isBrowserTest ? '../../coverage/packages/rx-plugin-search-browser' : '../../coverage/packages/rx-plugin-search',
      provider: 'v8' as const,
      reporter: ['text', 'json-summary', 'json', 'clover', 'lcovonly', 'html'],
      include: ['src/**/*'],
      exclude: ['src/__tests__/**', 'src/**/*.spec.*', 'src/**/*.test.*', 'src/**/*.d.ts', '**/dist/**'],
      // 公开包门槛 80（核心四包是 90），见 scripts/audit/coverage-check.mjs。
      // 只挂在 node 这一趟：browser 一趟只跑 `*.browser.spec.ts`，它自己的覆盖率天然够不着
      // 80，合并要等 `merge-vitest-reports.mjs` 收尾之后才发生。合并后的总数由
      // `pnpm audit:coverage` 把关，这里这份是 RXD-043 要的「让 Nx target 自己变红」的本地闸。
      ...(isBrowserTest ?
        {}
      : {
          thresholds: {
            statements: 80,
            branches: 80,
            functions: 80,
            lines: 80
          }
        })
    }
  }
}));
