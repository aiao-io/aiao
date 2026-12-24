/// <reference types='vitest' />
import { codecovVitePlugin } from '@codecov/vite-plugin';
import path from 'node:path';
import { defineConfig, transformWithEsbuild, type Plugin } from 'vite';
import dts from 'vite-plugin-dts';

const legacyDecoratorRE = /(?:^|\n)\s*@[A-Za-z_$][\w$]*(?:\s*\(|\s*\n|\s*$)/;

// @aiao/rx 源码（经 tsconfig paths 直接链接）含实验性装饰器，需经 esbuild 转换后
// 才能被 vitest 加载；vite 原生 oxc 转换不支持该语法。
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

/**
 * 把根入口的产物写回 `export *`。
 *
 * esbuild（Angular 的生产构建）按文件分包：入口只有 `export *` 时不算有内容，引用直接落到源模块。
 * rolldown 给 `export *` 生成的是「导入再具名导出」，入口因此有了内容，应用首屏只引用一条文案，
 * 也会沿它的每条导入带上整个包与 VTable。
 *
 * 各模块的导出合起来必须恰好等于入口的导出，对不上就让构建失败：根入口只能写 `export *`。
 */
const starExportRootEntry = (): Plugin => ({
  name: 'star-export-root-entry',
  generateBundle(_options, bundle) {
    const chunkOf = (file: string) => {
      const output = bundle[file];
      if (output?.type !== 'chunk') throw new Error(`根入口的产物引用了包外模块或缺失的文件：${file}`);
      return output;
    };
    const entry = chunkOf('index.js');
    const reexported = entry.imports.flatMap(file => chunkOf(file).exports);
    if (reexported.toSorted().join() !== entry.exports.toSorted().join()) {
      throw new Error('src/index.ts 只能写 `export *`：各模块的导出与根入口的导出不一致');
    }
    entry.code = entry.imports.map(file => `export * from './${file}';\n`).join('');
  }
});

export default defineConfig(() => ({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/packages/rx-model',
  plugins: [
    legacyDecoratorTransform(),
    starExportRootEntry(),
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
          bundleName: 'rx-model',
          uploadToken: process.env.CODECOV_TOKEN
        })
      ]
    : [])
  ],
  build: {
    outDir: './dist',
    emptyOutDir: true,
    reportCompressedSize: true,
    sourcemap: false,
    lib: {
      entry: { index: 'src/index.ts', headless: 'src/headless.ts' },
      name: '@aiao/rx-model',
      fileName: 'index',
      formats: ['es' as const]
    },
    rolldownOptions: {
      // dts 插件生成声明文件天然比 Rolldown 原生链接阶段慢，抑制误报的 PLUGIN_TIMINGS 警告
      checks: { pluginTimings: false },
      // @ui-sdk 外置：与三端框架包共用一份 @ui-sdk/core，元素注册也只发生一次
      // 保留模块结构后，打进来的依赖会落在 dist/node_modules，npm 打包不收这个目录，因此依赖一律外置
      external: [
        /^@aiao\/rx-i18n/,
        '@aiao/rx',
        '@aiao/utils',
        'clsx',
        'rxjs',
        'rxjs/operators',
        'uuid',
        /^@visactor\//,
        /^@ui-sdk\//
      ],
      input: {
        index: 'src/index.ts',
        headless: 'src/headless.ts'
      },
      output: {
        entryFileNames: chunkInfo => `${chunkInfo.name}.js`,
        // 每个源模块一个文件：合成一个文件时，应用首屏与懒加载页面各用一点，整包都会并进首屏
        preserveModules: true,
        preserveModulesRoot: path.join(import.meta.dirname, 'src'),
        // 顶层名字不改短。Angular 的开发构建不压缩，esbuild 为 @ui-sdk/core 顶层的对象剩余语法生成 `_a` 时不查重名，
        // 这里若也有一个顶层的 `_a`，整个 chunk 就报「已声明」，页面白屏
        minify: { compress: true, mangle: { toplevel: false }, codegen: false }
      }
    }
  },
  resolve: {
    tsconfigPaths: true,
    conditions: ['@aiao/source']
  },
  optimizeDeps: {
    include: ['uuid']
  },
  test: {
    // 与其余包同一口径：发布前置的全量包校验并行跑全部包，固定的默认上限（5 秒）在负载下会假红
    testTimeout: process.env.CI ? 120000 : 30000,
    hookTimeout: process.env.CI ? 120000 : 30000,
    name: 'rx-model',
    watch: false,
    globals: true,
    // 默认 node 环境；DOM 依赖的 spec 通过文件头 `// @vitest-environment happy-dom` 切换。
    include: ['{src,tests}/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    // 真实 GC：验证宿主不调用 dispose() 时控制器可被回收（headless-weak-subscriptions.spec.ts）
    execArgv: ['--expose-gc'],
    // happy-dom 没有 ElementInternals：补给 @ui-sdk/web 的可参与表单的元素（node 环境下什么都不做）
    setupFiles: ['src/__tests__/testing/setup.ts'],
    reporters: ['default', 'junit'],
    outputFile: {
      junit: '../../coverage/packages/rx-model/junit.xml'
    },
    coverage: {
      reportsDirectory: '../../coverage/packages/rx-model',
      provider: 'v8' as const,
      reporter: ['text', 'json', 'json-summary', 'clover', 'lcovonly', 'html']
    }
  },
  define: {
    'import.meta.vitest': false
  }
}));
