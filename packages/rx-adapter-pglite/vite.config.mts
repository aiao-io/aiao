/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import { nxReadySignal } from '@nx/vite/plugins/nx-ready-signal.plugin';
import { transform } from '@swc/core';
import { playwright } from '@vitest/browser-playwright';
import path from 'node:path';
import { defaultClientConditions, defineConfig, type Plugin } from 'vite';
import dts from 'vite-plugin-dts';

const sourceConditions = ['@aiao/source', ...defaultClientConditions];

const workerUrl = (file: string): string => `new URL('./${file}', import.meta.url)`;
const WORKER_URL_PLACEHOLDER = '__PGLITE_WORKER_URL__';

/**
 * 让 `new Worker(new URL(...))` 留在产物里，只把 `.ts` 换成 `.js`，由使用方的打包工具处理。
 *
 * Vite 的库构建会把它改写成站点根目录的绝对地址，并把 WASM 内联进 Worker 文件，使用方打包后取不到。
 * 这个改写没有开关，所以先换成占位符躲开它，压缩之后再写回去。
 */
const keepWorkerUrl = (): Plugin => ({
  name: 'pglite-keep-worker-url',
  apply: 'build',
  enforce: 'pre',
  transform(code, id) {
    if (!id.endsWith('/src/PGliteClient.ts')) return;
    const source = workerUrl('pglite.browser.worker.ts');
    if (!code.includes(source)) this.error(`找不到 ${source}`);
    return { code: code.replace(source, WORKER_URL_PLACEHOLDER), map: null };
  },
  generateBundle(_options, bundle) {
    const chunk = bundle['index.js'];
    if (chunk?.type !== 'chunk' || !chunk.code.includes(WORKER_URL_PLACEHOLDER)) {
      return this.error('dist/index.js 里没有创建 Worker 的代码');
    }
    chunk.code = chunk.code.replace(WORKER_URL_PLACEHOLDER, workerUrl('pglite.browser.worker.js'));
  }
});

export default defineConfig(() => {
  const workspaceRoot = path.resolve(import.meta.dirname, '../..');
  const coverageReportsDirectory = path.resolve(workspaceRoot, 'coverage/packages/rx-adapter-pglite');
  const rxTestRoot = path.resolve(workspaceRoot, 'packages/rx-test');
  const nodeTestMode = process.env.RX_PGLITE_NODE_TEST === 'true' || process.argv.includes('--browser.enabled=false');
  const testInclude =
    process.env.RX_PGLITE_TEST_FILE === undefined ?
      ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']
    : [process.env.RX_PGLITE_TEST_FILE];
  // system schema migration 与旧名升级用例直接操作磁盘库文件（断开再重开），只在 Node 模式下跑。
  const testExclude =
    nodeTestMode ?
      []
    : ['src/__tests__/system-schema-migration.spec.ts', 'src/__tests__/legacy-system-names-upgrade.spec.ts'];

  return {
    root: import.meta.dirname,
    cacheDir: '../../node_modules/.vite/packages/rx-adapter-pglite',
    resolve: {
      tsconfigPaths: true,
      conditions: sourceConditions,
      alias: {
        '@aiao/rx-adapter-encrypted': path.resolve(workspaceRoot, 'packages/rx-adapter-encrypted/src/index.ts'),
        // `./testing` 必须排在裸 `@aiao/rx` 之前：alias 按 `/` 边界前缀匹配，
        // 反过来 `@aiao/rx/testing` 会被改写成 `.../src/index.ts/testing`（`Not a directory`）。
        // 同下方 `@aiao/rx-plugin-working-tree` 与 `@aiao/rx-test` 两处的排序理由。
        '@aiao/rx/testing': path.resolve(workspaceRoot, 'packages/rx/src/testing.ts'),
        '@aiao/rx': path.resolve(workspaceRoot, 'packages/rx/src/index.ts'),
        // 插件包的两条都必须显式指向源码，缺一条就是**同一份代码被装载两次**。
        // 根因是本包的 `tsconfig.spec.json` 自带 `compilerOptions.paths`——tsconfig 的 paths
        // 是整体覆盖而不是合并，于是 spec 文件够不到 `tsconfig.base.json` 里的那份映射，
        // `resolve.tsconfigPaths` 对它们失效（六个跑一致性套件的适配器里只有本包这样）。
        // 退回 node 解析后两条子路径分道扬镳：`.` 按仓库惯例不带 `@aiao/source` 条件 → dist，
        // `./testing` 带 → src。症状不是报错而是**类身份对不上**：`hook instanceof
        // WorkingTreeCaptureRuntime` 为假、`toBeInstanceOf(BranchNotMaterializableError)` 为假、
        // 以及实体类两份导致 `instantiate()` 抛 `need init rx`。
        // 子路径必须排在裸说明符之前：alias 按 `/` 边界前缀匹配，反过来会被改写成
        // `.../src/index.ts/testing`（同下方 `@aiao/rx-test` 那条兜底注释）。
        '@aiao/rx-plugin-working-tree/testing': path.resolve(
          workspaceRoot,
          'packages/rx-plugin-working-tree/src/working-tree/testing/index.ts'
        ),
        '@aiao/rx-plugin-working-tree': path.resolve(workspaceRoot, 'packages/rx-plugin-working-tree/src/index.ts'),
        '@aiao/utils': path.resolve(workspaceRoot, 'packages/utils/src/index.ts'),
        '@aiao/rx-test/encrypted': path.resolve(workspaceRoot, 'packages/rx-test/src/encrypted/index.ts'),
        '@aiao/rx-test/check-constraint': path.resolve(workspaceRoot, 'packages/rx-test/src/check-constraint/index.ts'),
        '@aiao/rx-test/entities': path.resolve(workspaceRoot, 'packages/rx-test/entities/index.ts'),
        '@aiao/rx-test/graph': path.resolve(workspaceRoot, 'packages/rx-test/graph/index.ts'),
        '@aiao/rx-test/query-cache-contract': path.resolve(
          workspaceRoot,
          'packages/rx-test/src/query-cache-contract/index.ts'
        ),
        '@aiao/rx-test/shop': path.resolve(workspaceRoot, 'packages/rx-test/shop/index.ts'),
        '@aiao/rx-test/sortable': path.resolve(workspaceRoot, 'packages/rx-test/src/sortable/index.ts'),
        '@aiao/rx-test/system': path.resolve(workspaceRoot, 'packages/rx-test/system/index.ts'),
        '@aiao/rx-test/transaction': path.resolve(workspaceRoot, 'packages/rx-test/src/transaction/index.ts'),
        '@aiao/rx-test/tree-unique': path.resolve(workspaceRoot, 'packages/rx-test/src/tree-unique/index.ts'),
        '@aiao/rx-test/unique-violation': path.resolve(workspaceRoot, 'packages/rx-test/src/unique-violation/index.ts'),
        // 兜底项必须排在所有子路径之后：alias 是前缀匹配，放前面会把
        // `@aiao/rx-test/transaction` 改写成 `.../src/index.ts/transaction`
        '@aiao/rx-test': path.resolve(workspaceRoot, 'packages/rx-test/src/index.ts')
      }
    },
    // PGlite 使用 WASM，需要排除优化避免打包问题
    optimizeDeps: {
      include: ['fastest-levenshtein', 'ms', 'uuid'],
      exclude: [
        '@aiao/rx-test',
        '@aiao/rx-test/check-constraint',
        '@aiao/rx-test/entities',
        '@aiao/rx-test/shop',
        '@aiao/rx-test/unique-violation',
        '@aiao/rx',
        '@aiao/utils',
        '@electric-sql/pglite',
        'rxjs'
      ]
    },
    // PGlite 需要 SharedArrayBuffer 支持（用于多线程 WASM）
    server: {
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp'
      },
      fs: {
        allow: [workspaceRoot, path.resolve(workspaceRoot, 'node_modules')]
      }
    },
    plugins: [
      keepWorkerUrl(),
      {
        name: 'rx-test-legacy-decorators',
        enforce: 'pre',
        async transform(code, id) {
          if (!id.startsWith(rxTestRoot) || !id.endsWith('.ts')) return;

          return transform(code, {
            filename: id,
            sourceMaps: true,
            jsc: {
              parser: { syntax: 'typescript', decorators: true },
              transform: { legacyDecorator: true },
              target: 'es2022'
            },
            module: { type: 'es6' }
          });
        }
      },
      dts({
        entryRoot: 'src',
        aliasesExclude: [/^@aiao\//],
        pathsToAliases: false,
        tsconfigPath: path.join(import.meta.dirname, 'tsconfig.lib.json')
      }),
      // Codecov Bundle Analysis - 仅在 CI 环境中启用
      ...(process.env.CI === 'true' && process.env.CODECOV_TOKEN ?
        [
          codecovVitePlugin({
            enableBundleAnalysis: true,
            telemetry: false,
            bundleName: 'rx-adapter-pglite',
            uploadToken: process.env.CODECOV_TOKEN
          })
        ]
      : []),
      nxReadySignal()
    ],
    // 如果使用 workers，请取消下面的注释。
    // worker: {
    //  plugins: [ nxViteTsPaths() ],
    // },
    // 库构建配置。
    // See: https://vitejs.dev/guide/build.html#library-mode
    build: {
      outDir: './dist',
      emptyOutDir: true,
      reportCompressedSize: true,
      sourcemap: false,
      commonjsOptions: {
        transformMixedEsModules: true
      },
      lib: {
        // 多入口：`./fts` 是独立子路径导出，必须单独成产物。
        // 它只依赖 `sql_dialect` 与 `pglite.utils`，不引 `@electric-sql/pglite`，
        // 这样 `@aiao/rx-plugin-search` 引它构造 PG 侧 DDL 时，
        // 不会把整个 PGlite WASM 运行时拖进搜索插件的依赖图。
        // `testing` 同理：package.json 的 `./testing` 指向 dist/testing.js，漏了就是死链。
        // `pglite.browser.worker` 是 OPFS 模式的 Worker：`dist/index.js` 按相对地址找它，应用也经 `./worker` 引它。
        entry: {
          index: 'src/index.ts',
          'fts/index': 'src/fts/index.ts',
          testing: 'src/testing.ts',
          'pglite.browser.worker': 'src/pglite.browser.worker.ts'
        },
        name: '@aiao/rx-adapter-pglite',
        fileName: (_format: string, entryName: string) => `${entryName}.js`,
        // 改成你需要支持的格式。
        // 别忘了同步更新 package.json。
        formats: ['es' as const]
      },
      rolldownOptions: {
        // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
        checks: { pluginTimings: false },
        // 不打进库里的外部依赖。
        external: [
          '@aiao/rx',
          // `src/testing.ts` 转出口 `cloneEntityClasses`。不列在这里，rolldown 会把核心那份
          // 实现**复制进** `dist/testing.js`——单一实现当场变回两份，`.d.ts` 却仍写着转出口。
          '@aiao/rx/testing',
          '@aiao/rx-adapter-encrypted',
          '@aiao/rx-plugin-tree',
          '@aiao/utils',
          // 连同子路径一起外置。它们按 `new URL('./pglite.wasm', import.meta.url)` 这类写法找自己目录下的文件，
          // 不外置会被当成资源内联成 base64：WASM 有几十 MB，`contrib/btree_gist` 也要约 30 KB（US-030）。
          /^@electric-sql\/pglite(\/|$)/,
          'rxjs',
          'object-hash',
          'type-fest'
        ]
      }
    },
    test: {
      name: 'rx-adapter-pglite',
      watch: false,
      globals: true,
      // 147 个文件曾经串行跑（fileParallelism: false + maxWorkers: 1），单任务 7m36s，
      // 是整条 CI 的关键路径。串行不是正确性要求 —— 绝大多数用例用 `store: 'memory'`，
      // 不碰 OPFS/IDB，跨文件无共享状态；当初关掉并行是因为 2vCPU/7GB 的旧 runner 上
      // 多个 PGlite WASM 实例会把内存打爆。
      // 实测（147 文件 / 1012 用例，本地连跑 5 轮零 flake）：
      //   maxWorkers=1 → 178s，峰值内存 +2.3GB
      //   maxWorkers=4 →  72s，峰值内存 +4.5GB
      // 公开仓库的 runner 虽然是 4vCPU/16GB，但 CI 还会给这条任务开启 V8 coverage，
      // 并同时运行 Chromium。4 个 worker 的本地内存测量不包含这两项开销，而 CI 日志
      // 多次在长尾阶段出现 runner shutdown。coverage 运行限为 2 个 worker 留出浏览器余量；
      // CI 的 test lane 内仍是 `--parallel=1`（见 .github/workflows/ci-template.yml），
      // 轮到本包时整台 runner 归它，worker 不与其它 Nx 任务抢核。
      // CI 比本地慢得多，耗时权重集中登记在 scripts/ci/plan-test-lanes.mjs。
      // 本包是 test 阶段唯一的长尾，LPT 会单独给它一条 lane ——
      // 也就是说这里的耗时直接等于整个 test 阶段的下界。
      // 改这里的 maxWorkers 请同步复核那两处。
      fileParallelism: true,
      maxWorkers: process.argv.includes('--coverage') ? 2 : 4,
      browser:
        nodeTestMode ?
          { enabled: false }
        : {
            enabled: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
            headless: true,
            screenshotFailures: false
          },
      passWithNoTests: true,
      typecheck: { enabled: true },
      restoreMocks: true,
      testTimeout: process.env.CI ? 120000 : 30000,
      hookTimeout: process.env.CI ? 120000 : 30000,
      teardownTimeout: process.env.CI ? 30000 : 10000,
      include: testInclude,
      exclude: testExclude,
      reporters: [
        'default',
        'junit',
        [path.resolve(workspaceRoot, 'scripts/coverage-atomic-reporter.mjs'), { outputDir: coverageReportsDirectory }]
      ],
      outputFile: {
        junit: '../../coverage/packages/rx-adapter-pglite/junit.xml'
      },
      coverage: {
        // 浏览器模式覆盖率需通过 `--coverage` 显式开启；默认开启会让本地全量套件不稳定，
        // 在写临时文件时可能失败。
        enabled: false,
        reportsDirectory: coverageReportsDirectory,
        provider: 'v8' as const,
        reporter: ['text', 'clover', 'lcovonly', 'html'],
        include: ['src/**/*.ts'],
        exclude: ['src/__tests__/**', 'src/**/*.spec.ts', 'src/**/*.test.ts', '**/dist/**']
      }
    }
  };
});
