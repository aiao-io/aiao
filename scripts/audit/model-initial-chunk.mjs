/**
 * `@aiao/rx-model` 根入口的**产物**门禁：应用首屏从根入口取轻量符号时，不带上 VTable。
 *
 * @remarks
 * esbuild（Angular 的生产构建）按文件分包。根入口的产物只要有自己的内容，例如「导入再具名导出」，
 * 首屏与懒加载页面共用它时，整个包连同 VTable 就会并进首屏。源码写成 `export *` 不够，
 * 打包器会改写它，所以这里拿构建产物真实打一次包再看结果。
 *
 * 首屏取 `/headless` 公开的全部符号，它们都不需要 VTable；懒加载页面取表格的初始化函数。
 * 判据是双向的：首屏静态可达的分包不引用 `@visactor/*`，懒加载的分包必须引用。
 * 只查前半句的话，表格换了实现后这道门禁会一直是绿的。
 *
 * 前置：`pnpm nx build rx-model`。产物不在时报错退出，不跳过。
 *
 * @example
 * ```bash
 * node scripts/audit/model-initial-chunk.mjs
 * ```
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { build } from 'esbuild';

const VTABLE_SCOPE = '@visactor/';

const bundle = options =>
  build({
    bundle: true,
    format: 'esm',
    logLevel: 'silent',
    metafile: true,
    outdir: 'out',
    packages: 'external',
    write: false,
    ...options
  });

const outputOf = (outputs, name) => {
  const found = Object.keys(outputs).find(file => path.basename(outputs[file].entryPoint ?? '') === name);
  assert.ok(found, `打包结果里没有 ${name} 对应的分包`);
  return found;
};

/** 从一个分包出发，沿静态 import 走到的全部分包（含自身）。 */
const staticChunks = (outputs, start) => {
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const statics = outputs[file].imports.filter(item => item.kind === 'import-statement' && !item.external);
    queue.push(...statics.map(item => item.path));
  }
  return [...seen];
};

const vtableImports = (outputs, files) => {
  const external = files.flatMap(file => outputs[file].imports.filter(item => item.external).map(item => item.path));
  return [...new Set(external.filter(specifier => specifier.startsWith(VTABLE_SCOPE)))].toSorted();
};

/**
 * 首屏与懒加载页面共用根入口，返回两边各自静态引用的 VTable 包与首屏体积。
 *
 * @param options.entry - 根入口产物的绝对路径
 * @param options.headlessEntry - `/headless` 产物的绝对路径，首屏取它公开的全部符号
 * @param options.lazySymbol - 懒加载页面从根入口取的符号
 */
export async function analyzeInitialChunk({ entry, headlessEntry, lazySymbol }) {
  for (const file of [entry, headlessEntry]) {
    assert.ok(existsSync(file), `找不到构建产物 ${file}，请先执行 pnpm nx build rx-model`);
  }
  const headless = await bundle({ entryPoints: [headlessEntry] });
  const eagerSymbols = Object.values(headless.metafile.outputs).flatMap(output => output.exports);
  assert.ok(eagerSymbols.length > 0, `${headlessEntry} 没有导出`);

  const root = await mkdtemp(path.join(tmpdir(), 'rx-model-initial-chunk-'));
  try {
    const main = path.join(root, 'main.js');
    const lazy = path.join(root, 'lazy.js');
    const from = JSON.stringify(entry);
    await writeFile(
      main,
      `import { ${eagerSymbols.join(', ')} } from ${from};\nconsole.log(${eagerSymbols.join(', ')});\nvoid import('./lazy.js');\n`
    );
    await writeFile(lazy, `import { ${lazySymbol} } from ${from};\nconsole.log(${lazySymbol});\n`);
    const { metafile } = await bundle({ entryPoints: [main], splitting: true });
    const { outputs } = metafile;
    const initial = staticChunks(outputs, outputOf(outputs, 'main.js'));
    const deferred = staticChunks(outputs, outputOf(outputs, 'lazy.js')).filter(file => !initial.includes(file));
    return {
      initialBytes: initial.reduce((sum, file) => sum + outputs[file].bytes, 0),
      initialVtable: vtableImports(outputs, initial),
      lazyVtable: vtableImports(outputs, deferred)
    };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

/** 按双向判据断言 {@link analyzeInitialChunk} 的结果。 */
export function assertVtableStaysLazy({ initialVtable, lazyVtable }) {
  assert.deepEqual(
    initialVtable,
    [],
    `首屏只取了 headless 符号，却静态引用了 ${initialVtable.join('、')}：根入口的产物必须只有 \`export *\`，见 packages/rx-model/vite.config.mts`
  );
  assert.ok(lazyVtable.length > 0, '懒加载页面用了表格，却没有引用 VTable：判据已经失效，请更新本脚本');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dist = path.join(process.cwd(), 'packages/rx-model/dist');
  const result = await analyzeInitialChunk({
    entry: path.join(dist, 'index.js'),
    headlessEntry: path.join(dist, 'headless.js'),
    lazySymbol: 'ensureBaseEditorRegistered'
  });
  assertVtableStaysLazy(result);
  console.log(`✅ rx-model 根入口的首屏不带 VTable（首屏 ${(result.initialBytes / 1024).toFixed(1)} KB，未压缩）`);
}
