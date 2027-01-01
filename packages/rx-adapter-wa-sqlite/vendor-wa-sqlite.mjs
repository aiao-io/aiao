/**
 * 构建时把 wa-sqlite 的文件复制进发布产物。
 *
 * npm 上没有我们要的 wa-sqlite 构建，依赖只能写网址；npm 12、pnpm 11 起默认拒装这种间接依赖，公司镜像也拿不到它。
 * 所以它只是仓库内的开发依赖（`scripts/audit/wa-sqlite-integrity.mjs` 固定提交与 SHA-512），构建时原样复制进 `dist/wa-sqlite/`。
 * 源码照常写 `import 'wa-sqlite'`，产物里的引用由 `output.paths` 改成相对路径。glue 不能交给 vite 打包：
 * 它里面的 `new URL('wa-sqlite.wasm', import.meta.url)` 会被当成资产，把 wasm 以 base64 内联进产物。
 * 构建之后由 `scripts/audit/wa-sqlite-bundle.mjs` 核对产物。
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 仓库里装的 wa-sqlite 包根。 */
export const WA_SQLITE_ROOT = join(dirname(createRequire(import.meta.url).resolve('wa-sqlite')), '..');

/** 提交在仓库里的类型，换上游提交之后用 `node packages/rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs` 重新生成。 */
export const TYPES_FILE = join(import.meta.dirname, 'src/wa-sqlite-types.ts');

const EXAMPLES = [
  'AccessHandlePoolVFS',
  'IDBBatchAtomicVFS',
  'IDBMirrorVFS',
  'MemoryAsyncVFS',
  'MemoryVFS',
  'OPFSAdaptiveVFS',
  'OPFSAnyContextVFS',
  'OPFSCoopSyncVFS',
  'OPFSWriteAheadVFS'
].map(name => `src/examples/${name}.js`);
const GLUE = ['dist/wa-sqlite-async.mjs', 'dist/wa-sqlite.mjs'];

/** 源码里按子路径引用的文件。 */
export const WA_SQLITE_SUBPATHS = [...GLUE, ...EXAMPLES].map(file => `wa-sqlite/${file}`);

/** 随包分发的全部文件，相对 wa-sqlite 包根。 */
export const VENDORED_FILES = [
  'LICENSE',
  ...GLUE,
  'dist/wa-sqlite-async.wasm',
  'dist/wa-sqlite.wasm',
  'src/FacadeVFS.js',
  'src/VFS.js',
  'src/WebLocksMixin.js',
  'src/sqlite-api.js',
  'src/sqlite-constants.js',
  ...EXAMPLES,
  'src/examples/LazyLock.js',
  'src/examples/Lock.js',
  'src/examples/WriteAhead.js'
];

/** 产物里把 `wa-sqlite` 的引用改成随包文件，用作 `rolldownOptions.output.paths`。 */
export const VENDORED_PATHS = Object.fromEntries([
  ['wa-sqlite', './wa-sqlite/src/sqlite-api.js'],
  ...WA_SQLITE_SUBPATHS.map(id => [id, `./${id}`])
]);

/**
 * 上游把类型写成全局声明加 `declare module 'wa-sqlite'`，使用方没有那个包就解析不到：取出用到的接口，改成模块导出。
 *
 * 结果提交在 `src/wa-sqlite-types.ts`，不在构建时改声明文件：别的项目跑 `tsc --build` 也会往这个包的 `dist/` 写声明，两边必须写出同样的内容。
 *
 * @param {string} source 上游 `src/types/index.d.ts` 的内容
 * @returns {string} 还没按仓库格式排版的模块源码
 */
export function vendoredTypes(source) {
  const end = source.search(/\/\*\*(?:(?!\*\/)[^])*\*\/\s*declare module '/);
  if (end < 0) throw new Error('wa-sqlite 的类型声明变了：找不到第一个 declare module');
  const interfaces = source.slice(0, end).replace(/^declare interface/gm, 'export interface');
  for (const name of ['SQLiteAPI', 'SQLiteVFS']) {
    if (!interfaces.includes(`export interface ${name} {`)) throw new Error(`wa-sqlite 的类型声明里没有 ${name}`);
  }
  return `// 由 vendor-wa-sqlite.mjs 从 wa-sqlite 的 src/types/index.d.ts 取出，不要手改；许可证见包根的 LICENSE。
/* eslint-disable @typescript-eslint/no-explicit-any -- 上游的声明原样保留 */

${interfaces}`;
}

/** 按仓库里装的 wa-sqlite 重新生成的 `src/wa-sqlite-types.ts`。 */
export async function renderTypes() {
  const { format, resolveConfig } = await import('prettier');
  const source = readFileSync(join(WA_SQLITE_ROOT, 'src/types/index.d.ts'), 'utf8');
  return format(vendoredTypes(source), { ...(await resolveConfig(TYPES_FILE)), filepath: TYPES_FILE });
}

/**
 * 构建结束时把 `files` 原样写进产物目录的 `wa-sqlite/`。
 *
 * @param {{ files?: string[] }} [options]
 * @returns {import('vite').Plugin}
 */
export function vendorWaSqlite({ files = VENDORED_FILES } = {}) {
  let outDir;
  return {
    name: 'aiao:vendor-wa-sqlite',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const file of files) {
        const target = join(outDir, 'wa-sqlite', file);
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(join(WA_SQLITE_ROOT, file), target);
      }
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(TYPES_FILE, await renderTypes());
}
