/**
 * 四个模型包根入口的**产物**门禁：应用首屏从根入口取轻量符号时，不带上 VTable，也不带上用不到的模块。
 *
 * @remarks
 * esbuild（Angular 的生产构建）按文件分包。根入口的产物只要有自己的内容，例如「导入再具名导出」，
 * 首屏与懒加载页面共用它时，整个包连同 VTable 就会并进首屏。源码写成 `export *` 不够，
 * 打包器会改写它，所以这里拿构建产物真实打一次包再看结果。
 *
 * 懒加载页面取根入口自有的全部导出，首屏分两种情形：只取 `cn`，取 `/headless` 公开的全部符号。
 * 两种都要求：
 *
 * - 首屏静态可达的分包不引用 `@visactor/*`；
 * - 首屏里的模块与「没有懒加载页面、只打包首屏」时相同，多出来的都是被误带进来的。
 *
 * 懒加载的分包必须引用 VTable：表格换了实现时会判红，不会变成一条永远通过的空断言。
 * 懒加载页面取全部导出还有一层用处：根入口全是 `export *`，两个来源公开了同名的不同符号时，esbuild 报歧义。
 *
 * 前置：`pnpm nx run-many -t build -p rx-model rx-model-react rx-model-vue rx-model-angular`。
 * 产物不在时报错退出，不跳过。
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
const CORE = '@aiao/rx-model';

/** 每个包根入口与 `/headless` 的产物，相对仓库根。 */
export const MODEL_PACKAGES = [
  {
    name: 'rx-model',
    entry: 'packages/rx-model/dist/index.js',
    headlessEntry: 'packages/rx-model/dist/headless.js'
  },
  {
    name: 'rx-model-react',
    entry: 'packages/rx-model-react/dist/index.js',
    headlessEntry: 'packages/rx-model-react/dist/headless.js'
  },
  {
    name: 'rx-model-vue',
    entry: 'packages/rx-model-vue/dist/index.js',
    headlessEntry: 'packages/rx-model-vue/dist/headless.js'
  },
  {
    name: 'rx-model-angular',
    entry: 'dist/packages/rx-model-angular/fesm2022/aiao-rx-model-angular.mjs',
    headlessEntry: 'dist/packages/rx-model-angular/fesm2022/aiao-rx-model-angular-headless.mjs'
  }
];

/**
 * 框架包引用的核心包也参与打包，VTable 可能是经它带进来的；其余依赖外置。
 * 不读仓库的 tsconfig：它的 paths 会把 `@aiao/*` 指回源码，量到的就不是产物。
 */
const bundle = (core, options) =>
  build({
    alias: { [`${CORE}/headless`]: core.headlessEntry, [CORE]: core.entry },
    bundle: true,
    format: 'esm',
    logLevel: 'silent',
    metafile: true,
    outdir: 'out',
    packages: 'external',
    tsconfigRaw: {},
    write: false,
    ...options
  });

const exportsOf = async (core, file) => {
  const { metafile } = await bundle(core, { entryPoints: [file] });
  return Object.values(metafile.outputs).flatMap(output => output.exports);
};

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

/** 分包里的包内模块；首屏页面自己（`main.js`）每次都在，不算。 */
const modulesIn = (outputs, files) =>
  files.flatMap(file => Object.keys(outputs[file].inputs)).filter(file => path.basename(file) !== 'main.js');

const page = (symbols, entry, tail = '') =>
  `import { ${symbols.join(', ')} } from ${JSON.stringify(entry)};\nconsole.log(${symbols.join(', ')});\n${tail}`;

/**
 * 首屏与懒加载页面共用根入口，返回首屏的体积、误带进来的模块，以及两边各自静态引用的 VTable 包。
 *
 * @param options.entry - 根入口产物的绝对路径
 * @param options.eager - 首屏从根入口取的符号
 * @param options.core - 核心包 `@aiao/rx-model` 的两个入口，绝对路径
 */
export async function analyzeInitialChunk({ entry, eager, core }) {
  const own = await exportsOf(core, entry);
  const root = await mkdtemp(path.join(tmpdir(), 'rx-model-initial-chunk-'));
  try {
    const main = path.join(root, 'main.js');
    const pack = () => bundle(core, { entryPoints: [main], splitting: true });
    await writeFile(main, page(eager, entry));
    const alone = (await pack()).metafile.outputs;
    await writeFile(main, page(eager, entry, "void import('./lazy.js');\n"));
    await writeFile(path.join(root, 'lazy.js'), page(own, entry));
    const { outputs } = (await pack()).metafile;

    const initial = staticChunks(outputs, outputOf(outputs, 'main.js'));
    const deferred = staticChunks(outputs, outputOf(outputs, 'lazy.js')).filter(file => !initial.includes(file));
    const needed = new Set(modulesIn(alone, staticChunks(alone, outputOf(alone, 'main.js'))));
    return {
      initialBytes: initial.reduce((sum, file) => sum + outputs[file].bytes, 0),
      initialVtable: vtableImports(outputs, initial),
      lazyVtable: vtableImports(outputs, deferred),
      unneeded: modulesIn(outputs, initial).filter(file => !needed.has(file))
    };
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

const HINT = '入口的产物必须只有 `export *`，见 packages/rx-model/tools/root-entry-reexports.mjs';

/** 断言 VTable 只在懒加载的分包里；`name` 用在报错里。 */
export function assertVtableStaysLazy(name, { initialVtable, lazyVtable }) {
  assert.deepEqual(initialVtable, [], `${name}：首屏只取了轻量符号，却静态引用了 ${initialVtable.join('、')}；${HINT}`);
  assert.ok(lazyVtable.length > 0, `${name}：懒加载页面用了表格，却没有引用 VTable：判据已经失效，请更新本脚本`);
}

/** 断言首屏没有多带模块；`name` 用在报错里。 */
export function assertNothingUnneeded(name, { unneeded }) {
  assert.deepEqual(unneeded, [], `${name}：首屏多带了 ${unneeded.length} 个用不到的模块；${HINT}`);
}

/** 检查一个包，返回首屏只取 `cn` 时的体积。 */
export async function auditModelPackage({ name, entry, headlessEntry, core }) {
  for (const file of [entry, headlessEntry, core.entry, core.headlessEntry]) {
    assert.ok(existsSync(file), `${name}：找不到构建产物 ${file}，请先构建四个模型包（pnpm nx build <包名>）`);
  }
  const single = await analyzeInitialChunk({ entry, core, eager: ['cn'] });
  const headless = await analyzeInitialChunk({ entry, core, eager: await exportsOf(core, headlessEntry) });
  for (const result of [single, headless]) {
    assertVtableStaysLazy(name, result);
    assertNothingUnneeded(name, result);
  }
  return single.initialBytes;
}

/** 检查 {@link MODEL_PACKAGES} 的全部包，全部跑完再报错。 */
export async function auditModelPackages(root) {
  const packages = MODEL_PACKAGES.map(item => ({
    name: item.name,
    entry: path.join(root, item.entry),
    headlessEntry: path.join(root, item.headlessEntry)
  }));
  const [core] = packages;
  const failures = [];
  for (const item of packages) {
    try {
      const bytes = await auditModelPackage({ ...item, core });
      console.log(`✅ ${item.name} 根入口的首屏不带 VTable（只取 cn 时 ${(bytes / 1024).toFixed(1)} KB，未压缩）`);
    } catch (error) {
      failures.push(error.message);
    }
  }
  return failures;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const failures = await auditModelPackages(process.cwd());
  for (const failure of failures) console.error(`❌ ${failure}`);
  process.exitCode = failures.length > 0 ? 1 : 0;
}
