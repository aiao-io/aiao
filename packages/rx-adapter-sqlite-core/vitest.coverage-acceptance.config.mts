/// <reference types="vitest" />
/**
 * coverage-acceptance：用五个真实 consumer（本包 + 四个适配器）把本包 `src` 的覆盖率跑满。
 *
 * @remarks
 * 每个 suite 的运行环境必须与该包自己的 `vite.config.mts` 同口径（SQLC-038）。
 * 四个适配器包只有 chromium 一种模式，它们的 spec 直接用 `indexedDB` / `Worker` /
 * `window`，早先在这里被硬写成 `environment: 'node'`，稳定产出
 * `ReferenceError: indexedDB is not defined` 等 26 + 13 + 2 处失败 ——
 * 同一批用例在各自包的 `nx test` 里全绿。门禁因此永远跑不过，形同虚设。
 *
 * `core` 是例外：本包自身支持 `--browser.enabled=false` 的 node 模式，且 node 下
 * 还能多跑 `system-schema-migration.multiprocess.spec.ts`（浏览器模式里被排除），
 * 覆盖面是浏览器模式的超集，所以留在 node。
 *
 * @module
 */
import { playwright } from '@vitest/browser-playwright';
import path from 'node:path';
import { defineConfig, type ViteUserConfig } from 'vitest/config';
import { resolveAcceptanceRoot } from './vitest.acceptance-root.mjs';

const packageRoot = import.meta.dirname;
const workspaceRoot = path.resolve(packageRoot, '../..');
const acceptanceRoot = resolveAcceptanceRoot();
const suiteNames = ['core', 'wa-sqlite', 'sqlite', 'sqlite-wasm', 'sqliteai'] as const;

type SuiteName = (typeof suiteNames)[number];

const suiteRoots: Record<SuiteName, string> = {
  core: packageRoot,
  'wa-sqlite': path.join(workspaceRoot, 'packages/rx-adapter-wa-sqlite'),
  sqlite: path.join(workspaceRoot, 'packages/rx-adapter-sqlite'),
  'sqlite-wasm': path.join(workspaceRoot, 'packages/rx-adapter-sqlite-wasm'),
  sqliteai: path.join(workspaceRoot, 'packages/rx-adapter-sqliteai')
};

/**
 * 需要真实浏览器（chromium）的 suite。
 *
 * 判据不是「用了 IndexedDB」而是「该包的 vite.config 里 browser.enabled 为 true 且无 node 模式」。
 */
const browserSuites = new Set<SuiteName>(['wa-sqlite', 'sqlite', 'sqlite-wasm', 'sqliteai']);

/** 五个包 optimizeDeps.exclude 的公共部分（workspace 内部包 + 需保持 ESM 原样的运行时）。 */
const commonOptimizeExclude = [
  '@aiao/rx-test',
  '@aiao/rx-test/entities',
  '@aiao/rx-test/shop',
  '@aiao/rx',
  '@aiao/rx-adapter-sqlite-core',
  '@aiao/utils',
  'comlink',
  'rxjs'
];

/**
 * 各 suite 额外要排除预构建的 wasm / VFS 模块，逐条对应该包 vite.config 的 optimizeDeps.exclude。
 *
 * 预构建会把它们改写成 CJS interop 形态，wasm 与 Worker 入口随即取不到，
 * 因此这份清单必须与各包保持同步。
 */
const suiteOptimizeExclude: Record<SuiteName, string[]> = {
  core: [],
  'wa-sqlite': [
    '@sqlite.org/sqlite-wasm',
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
  ],
  sqlite: ['@sqlite.org/sqlite-wasm'],
  'sqlite-wasm': [
    '@subframe7536/sqlite-wasm',
    '@subframe7536/sqlite-wasm/idb',
    '@subframe7536/sqlite-wasm/idb-memory',
    '@subframe7536/sqlite-wasm/opfs',
    '@subframe7536/sqlite-wasm/fs-handle'
  ],
  sqliteai: ['@sqliteai/sqlite-wasm']
};

const coreSourceRoot = path.join(packageRoot, 'src');
const coreSourceInclude = path.join(coreSourceRoot, '**/*.ts');
const coreSourceExclude = [
  path.join(coreSourceRoot, '__tests__/**'),
  path.join(coreSourceRoot, '**/*.spec.ts'),
  path.join(coreSourceRoot, '**/*.test.ts'),
  path.join(coreSourceRoot, 'testing.ts'),
  path.join(coreSourceRoot, 'fts5/types.ts'),
  path.join(coreSourceRoot, 'oo1-types.ts')
];

const coreAliases = [
  {
    find: /^@aiao\/rx-adapter-sqlite-core\/testing$/,
    replacement: path.join(coreSourceRoot, 'testing.ts')
  },
  {
    find: /^@aiao\/rx-adapter-sqlite-core$/,
    replacement: path.join(coreSourceRoot, 'index.ts')
  },
  {
    // 指向 src 而不是 dist（SQLC-038）：dist 是压缩产物，类名被 mangle 成单字母，
    // 于是 `error.name`（取自 `constructor.name`）变成 `o` / `r`，
    // rx-test 的 `expectEncryptedError` 名称契约全线报错。
    // 各适配器包自己的 vite.config 靠 `tsconfigPaths: true` 走的也是 src，这里对齐它们。
    find: /^@aiao\/rx-adapter-encrypted$/,
    replacement: path.join(workspaceRoot, 'packages/rx-adapter-encrypted/src/index.ts')
  },
  {
    find: /^@aiao\/rx-test\/entities$/,
    replacement: path.join(workspaceRoot, 'packages/rx-test/dist/entities/index.js')
  },
  {
    find: /^@aiao\/rx-test\/shop$/,
    replacement: path.join(workspaceRoot, 'packages/rx-test/dist/shop/index.js')
  },
  {
    find: /^@aiao\/rx-test\/system$/,
    replacement: path.join(workspaceRoot, 'packages/rx-test/dist/system/index.js')
  },
  {
    find: /^@aiao\/rx-test$/,
    replacement: path.join(workspaceRoot, 'packages/rx-test/dist/index.js')
  },
  {
    find: /^@aiao\/rx$/,
    replacement: path.join(workspaceRoot, 'packages/rx/dist/index.js')
  },
  {
    find: /^@aiao\/utils$/,
    replacement: path.join(workspaceRoot, 'packages/utils/dist/index.js')
  }
];

const isSuiteName = (value: string | undefined): value is SuiteName =>
  suiteNames.some(suiteName => suiteName === value);

const getProjectName = (suiteName: SuiteName): string => `sqlite-core-coverage-${suiteName}`;

const createResolveConfig = () => ({
  alias: coreAliases
});

/**
 * 浏览器 suite 需要的 dev server 配置。
 *
 * COOP/COEP 两个响应头是 OPFS / SharedArrayBuffer 的硬前置，缺了这两行
 * wa-sqlite 与 sqlite-wasm 的 OPFS 用例会在跨源隔离检查处直接失败。
 */
const createServerConfig = () => ({
  headers: {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp'
  },
  fs: {
    allow: [workspaceRoot, path.join(workspaceRoot, 'node_modules')]
  }
});

/**
 * suite 的运行环境。
 *
 * `screenshotFailures: false`：截图会落在 suite 所在包的目录里，
 * 那正是 runner 结束时断言必须保持洁净的 Git 工作区（SQLC-039）。
 */
const createEnvironmentConfig = (suiteName: SuiteName) =>
  browserSuites.has(suiteName) ?
    {
      browser: {
        enabled: true as const,
        provider: playwright(),
        headless: true,
        screenshotFailures: false,
        instances: [{ browser: 'chromium' }]
      }
    }
  : { environment: 'node' as const, browser: { enabled: false as const } };

const createMergeProject = (suiteName: SuiteName): ViteUserConfig => ({
  root: suiteRoots[suiteName],
  cacheDir: path.join(workspaceRoot, `node_modules/.vite/packages/rx-adapter-sqlite-core-coverage-${suiteName}-merge`),
  resolve: createResolveConfig(),
  server: {
    fs: {
      allow: [workspaceRoot, path.join(workspaceRoot, 'node_modules')]
    }
  },
  test: {
    name: getProjectName(suiteName),
    globals: true,
    // 合并阶段只回放 blob，不执行任何用例：即便 blob 来自 chromium，
    // 这里也必须保持 browser 关闭，否则 merge 会白白拉起五个浏览器。
    environment: 'node',
    browser: {
      enabled: false
    }
  }
});

const createRunConfig = (suiteName: SuiteName): ViteUserConfig => {
  const suiteRoot = suiteRoots[suiteName];
  const projectName = getProjectName(suiteName);

  /**
   * 双 project 结构（roadmap 零散收尾项第 16 条）：
   *
   * - runner（root = suite 所在包）：真正执行测试的 project；
   * - coverage-root helper（root = 本包）：不跑任何测试（`include: []`），存在的唯一理由是
   *   vitest 给「本段没加载、但进了 coverage.include 的文件」补 0 覆盖时，只会挑 `root`
   *   是该文件路径前缀的 project 转译（@vitest/coverage-v8 的 `createUncoveredFileTransformer`）。
   *   四个适配器 suite 的 root 在别的包下，`src/desktop*` 等文件谁都匹配不上，就退回把 TS
   *   原文当 JS 解析，每个 suite 刷 7 条 `Failed to parse … Excluding it from coverage` 噪音。
   *   补上这个 project 后，它们走与 core suite 同口径的本包管线正常转译。
   *
   *   helper 转译出的 0 覆盖条目随本段 coverage 写进 blob（blob 由全局 reporter 统一落一份），
   *   merge 段（文件末尾的 `--mergeReports` 分支）合并各段 blob 的 coverage 出最终报告，所以这些
   *   文件以正常转译的语句映射进入最终分母，而不是在本段被排除；helper 在 blob 里的 module graph
   *   条目按 project 名回放，merge 段没有同名 project，直接跳过。core suite 的 root 本来就是本包，
   *   不需要 helper。
   *
   *   helper 不需要 `passWithNoTests`：vitest 只在所有 project 合计零个测试文件时才判
   *   「No test files found」。不设它也是有意的——runner 的 include 一条都没匹配上时必须照常
   *   exit 1，否则漏掉整段 suite 也会被当成通过（`verifyBlobReports` 只查 blob 在不在）。
   */
  const projects: ViteUserConfig[] = [
    {
      root: suiteRoot,
      cacheDir: path.join(
        workspaceRoot,
        `node_modules/.vite/packages/rx-adapter-sqlite-core-coverage-${suiteName}-runner`
      ),
      define: {
        'import.meta.env.SQLITE_CORE_COVERAGE_SUITE': JSON.stringify(suiteName)
      },
      resolve: createResolveConfig(),
      server: createServerConfig(),
      optimizeDeps: {
        include: ['fastest-levenshtein', 'ms', 'uuid'],
        exclude: [...commonOptimizeExclude, ...suiteOptimizeExclude[suiteName]]
      },
      test: {
        name: projectName,
        globals: true,
        // 每段一个 worker、段与段串行，避免浏览器与 Node worker 叠满 runner。
        fileParallelism: false,
        maxWorkers: 1,
        testTimeout: 30000,
        hookTimeout: 30000,
        include:
          suiteName === 'core' ?
            ['{src,tests,__tests__}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}']
          : ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
        ...createEnvironmentConfig(suiteName)
      }
    }
  ];

  if (suiteRoot !== packageRoot) {
    projects.push({
      root: packageRoot,
      cacheDir: path.join(
        workspaceRoot,
        `node_modules/.vite/packages/rx-adapter-sqlite-core-coverage-${suiteName}-root`
      ),
      resolve: createResolveConfig(),
      server: {
        fs: {
          allow: [workspaceRoot, path.join(workspaceRoot, 'node_modules')]
        }
      },
      test: {
        name: `${projectName}-coverage-root`,
        include: [],
        environment: 'node',
        browser: {
          enabled: false
        }
      }
    });
  }

  return {
    root: suiteRoot,
    cacheDir: path.join(workspaceRoot, `node_modules/.vite/packages/rx-adapter-sqlite-core-coverage-${suiteName}`),
    resolve: createResolveConfig(),
    server: createServerConfig(),
    test: {
      projects,
      watch: false,
      teardownTimeout: 10000,
      reporters: [
        'default',
        [
          'blob',
          {
            outputFile: path.join(acceptanceRoot, 'blobs', `${suiteName}.json`)
          }
        ]
      ],
      coverage: {
        allowExternal: true,
        enabled: true,
        clean: true,
        provider: 'v8',
        reporter: ['text-summary'],
        reportOnFailure: true,
        reportsDirectory: path.join(acceptanceRoot, suiteName),
        include: [coreSourceInclude],
        exclude: coreSourceExclude
      }
    }
  };
};

export default defineConfig(() => {
  const suiteName = process.env.SQLITE_CORE_COVERAGE_SUITE;
  if (isSuiteName(suiteName)) return createRunConfig(suiteName);
  if (suiteName !== undefined) throw new Error(`Unknown SQLite core coverage suite: ${suiteName}`);

  return {
    root: packageRoot,
    cacheDir: path.join(workspaceRoot, 'node_modules/.vite/packages/rx-adapter-sqlite-core-coverage-merge'),
    resolve: createResolveConfig(),
    server: {
      fs: {
        allow: [workspaceRoot, path.join(workspaceRoot, 'node_modules')]
      }
    },
    test: {
      projects: suiteNames.map(createMergeProject),
      watch: false,
      reporters: ['default'],
      coverage: {
        allowExternal: true,
        enabled: true,
        clean: true,
        provider: 'v8',
        reporter: ['text', 'json', 'json-summary'],
        reportsDirectory: path.join(workspaceRoot, 'coverage/packages/rx-adapter-sqlite-core'),
        include: [coreSourceInclude],
        exclude: coreSourceExclude
      }
    }
  };
});
