/**
 * 核对 `@aiao/rx-adapter-sqliteai` 的产物里没有 `@sqliteai/sqlite-wasm` 的代码与 wasm。
 *
 * 那个包有单独的许可证，由使用方自己安装（必装 peer），产物只能按包名引用它。主入口在 `vite.config.mts` 里写成了
 * external，Worker 却另走一次打包、不看那份设置，漏配一次就会把整份引擎内联进 `dist/assets/`。
 *
 * 逐个文件查三件事：不是 wasm、没有内联的 wasm、没有上游代码里的固定字符串（压缩不改字符串，也不改全局对象的属性名）。
 * 另查 manifest：上游只能在 `peerDependencies`，不能是普通依赖，也不能标成可选。
 *
 * 包的 `build` 目标在 `vite build` 之后跑它；`release-consumers.mjs` 对解包后的 tgz 再跑一次。
 *
 * @example
 * ```bash
 * node scripts/audit/sqliteai-bundle.mjs packages/rx-adapter-sqliteai
 * ```
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 本检查管的包。 */
export const ADAPTER = '@aiao/rx-adapter-sqliteai';

/** 不许进产物的上游包。 */
export const UPSTREAM = '@sqliteai/sqlite-wasm';

/** 上游每个 JS 文件里至少有其中一个；我们自己的代码里一个都没有。 */
export const UPSTREAM_MARKERS = ['sqlite3ApiBootstrap', 'sqlite3Worker1Promiser', 'opfs-async-inited', 'worker1-ready'];

/** wasm 的文件头 `\0asm`，与它的 base64 开头。 */
const WASM_MAGIC = Buffer.from('\0asm', 'latin1');
const WASM_BASE64 = 'AGFzbQ';

function auditFile(packageRoot, file) {
  const content = readFileSync(join(packageRoot, file));
  if (content.subarray(0, WASM_MAGIC.length).equals(WASM_MAGIC)) return [`${file} 是 wasm 文件`];
  const found = UPSTREAM_MARKERS.filter(marker => content.includes(marker));
  return [
    ...(content.includes(WASM_BASE64) ? [`${file} 里内联了 wasm`] : []),
    ...(found.length > 0 ? [`${file} 里有 ${UPSTREAM} 的代码（${found.join('、')}）`] : [])
  ];
}

function auditManifest({ dependencies = {}, peerDependencies = {}, peerDependenciesMeta = {} }) {
  const required = UPSTREAM in peerDependencies && peerDependenciesMeta[UPSTREAM]?.optional !== true;
  return [
    ...(UPSTREAM in dependencies ? [`package.json 把 ${UPSTREAM} 写进了 dependencies`] : []),
    ...(required ? [] : [`package.json 没有把 ${UPSTREAM} 声明成必装 peer`])
  ];
}

/**
 * @param {string} packageRoot 构建过的包目录，或解包后的 tgz 根目录
 * @returns {string[]} 问题列表，空数组即通过
 */
export function auditSqliteaiBundle(packageRoot) {
  const files = ['dist', 'src'].flatMap(directory =>
    readdirSync(join(packageRoot, directory), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name).slice(packageRoot.length + 1))
  );
  return [
    ...auditManifest(JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'))),
    ...files.sort().flatMap(file => auditFile(packageRoot, file))
  ];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = auditSqliteaiBundle(resolve(process.argv[2]));
  for (const error of errors) console.error(`❌ ${error}`);
  process.exitCode = errors.length > 0 ? 1 : 0;
}
