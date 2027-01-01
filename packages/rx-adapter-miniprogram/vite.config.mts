/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import path from 'node:path';
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import { vendorWaSqlite } from '../rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs';

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-adapter-miniprogram',
  resolve: {
    tsconfigPaths: true
  },
  plugins: [
    dts({
      entryRoot: 'src',
      pathsToAliases: false,
      tsconfigPath: path.join(import.meta.dirname, 'tsconfig.lib.json')
    }),
    // 只用到 wa-sqlite 的纯 JS API，直接打进产物；许可证要跟着走
    vendorWaSqlite({ files: ['LICENSE'] }),
    ...(process.env.CI === 'true' && process.env.CODECOV_TOKEN ?
      [
        codecovVitePlugin({
          enableBundleAnalysis: true,
          telemetry: false,
          bundleName: 'rx-adapter-miniprogram',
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
      entry: {
        index: 'src/index.ts',
        runtime: 'src/runtime.ts'
      },
      name: '@aiao/rx-adapter-miniprogram',
      formats: ['es' as const]
    },
    rolldownOptions: {
      checks: { pluginTimings: false },
      external: [
        '@aiao/rx',
        '@aiao/rx-adapter-sqlite-core',
        '@aiao/rx-adapter-wa-sqlite',
        '@aiao/rx-adapter-wa-sqlite/client',
        // Emscripten glue 必须保持外部依赖：它内部有 `new URL('wa-sqlite.wasm', import.meta.url)`，
        // 一旦打进 dist，vite 就把它当资产引用，把 727 KB 的 wasm 以 base64 内联进产物
        // （dist 凭空多出约 1 MB 死代码，小程序主包直接超限）。留在外部则由宿主应用自行
        // 定位 wasm —— adapter 本来就显式传 `locateFile`，那条分支永远走不到。
        /^@subframe7536\/sqlite-wasm(\/|$)/
      ]
    }
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-adapter-miniprogram',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    reporters: ['default'],
    coverage: {
      reportsDirectory: '../../coverage/packages/rx-adapter-miniprogram',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'lcovonly', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/__tests__/**', 'src/**/*.spec.ts', 'src/**/*.d.ts']
    }
  }
}));
