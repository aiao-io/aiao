/**
 * 核对两个适配器随包分发的 wa-sqlite 文件。
 *
 * 查四件事：该带的文件都在，且与仓库里装的那份逐字节相同；四个引擎文件的哈希等于固定值；产物里没有 `wa-sqlite` 的包名引用
 * （使用方没装这个包），相对引用的文件都在，也没有内联的 wasm；包根与 `dist/wa-sqlite/` 都带着上游的许可证全文。
 * 包根那一份不能省：Vite 的 `build.license` 与 Angular 的许可证提取只读包根的 LICENSE。
 *
 * 两个包的 `build` 目标在 `vite build` 之后跑它；`release-consumers.mjs` 对解包后的 tgz 再跑一次。
 *
 * @example
 * ```bash
 * node scripts/audit/wa-sqlite-bundle.mjs packages/rx-adapter-wa-sqlite
 * ```
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { VENDORED_FILES, WA_SQLITE_ROOT } from '../../packages/rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs';
import { WA_SQLITE_ENGINE_SHA256 } from './wa-sqlite-integrity.mjs';

/** 带着 wa-sqlite 的包，与各自 `dist/wa-sqlite/` 里该有的文件。小程序适配器把用到的 JS 打进了自己的产物，只带许可证。 */
export const BUNDLED_FILES = new Map([
  ['@aiao/rx-adapter-wa-sqlite', VENDORED_FILES],
  ['@aiao/rx-adapter-miniprogram', ['LICENSE']]
]);

const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');

function auditFile(packageRoot, installed, file) {
  const target = join(packageRoot, 'dist/wa-sqlite', file);
  if (!existsSync(target)) return [`缺少 dist/wa-sqlite/${file}`];
  const expected = WA_SQLITE_ENGINE_SHA256[file] ?? sha256(join(installed, file));
  return sha256(target) === expected ? [] : [`dist/wa-sqlite/${file} 与固定的上游提交不一致`];
}

/** 一个相对引用在产物里对应的文件：声明文件里写的 `./x.js` 指的是 `x.d.ts`。 */
const targetOf = (file, specifier) => {
  const target = resolve(dirname(file), specifier);
  return file.endsWith('.d.ts') ? target.replace(/\.js$/, '.d.ts') : target;
};

function auditImports(packageRoot, file, source) {
  const { importedFiles } = ts.preProcessFile(source, true, true);
  return importedFiles.flatMap(({ fileName }) => {
    if (/^wa-sqlite(\/|$)/.test(fileName)) return [`dist/${file} 引用了 ${fileName}，使用方没有装这个包`];
    if (!fileName.startsWith('.') || existsSync(targetOf(join(packageRoot, 'dist', file), fileName))) return [];
    return [`dist/${file} 引用的 ${fileName} 不在产物里`];
  });
}

/** glue 一旦交给 vite 打包，wasm 就以 base64 进了产物。`/testing` 入口是有意内联的：跨包测试不用另外提供 wasm 地址。 */
const auditInlinedWasm = (file, source) =>
  file !== 'testing.js' && source.includes('data:application/wasm;base64') ? [`dist/${file} 里内联了 wasm`] : [];

function auditSource(packageRoot, file) {
  const source = readFileSync(join(packageRoot, 'dist', file), 'utf8');
  return [...auditImports(packageRoot, file, source), ...auditInlinedWasm(file, source)];
}

function auditLicense(packageRoot, installed) {
  const upstream = readFileSync(join(installed, 'LICENSE'), 'utf8').trim();
  const license = readFileSync(join(packageRoot, 'LICENSE'), 'utf8');
  return [
    ...(license.includes('Aiao Team') ? [] : ['包根的 LICENSE 缺少本仓库自己的许可证']),
    ...(license.includes(upstream) ? [] : ['包根的 LICENSE 缺少 wa-sqlite 的许可证全文'])
  ];
}

/**
 * @param {string} packageRoot 构建过的包目录，或解包后的 tgz 根目录
 * @param {string} [installed] 拿来比对的 wa-sqlite 包根，默认是仓库里装的那份；用例会换成改过的副本
 * @returns {string[]} 问题列表，空数组即通过
 */
export function auditWaSqliteBundle(packageRoot, installed = WA_SQLITE_ROOT) {
  const { name } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
  const sources = readdirSync(join(packageRoot, 'dist'), { recursive: true })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => /\.(?:m?js|d\.ts)$/.test(file));
  return [
    ...BUNDLED_FILES.get(name).flatMap(file => auditFile(packageRoot, installed, file)),
    ...sources.flatMap(file => auditSource(packageRoot, file)),
    ...auditLicense(packageRoot, installed)
  ];
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const errors = auditWaSqliteBundle(resolve(process.argv[2]));
  for (const error of errors) console.error(`❌ ${error}`);
  process.exitCode = errors.length > 0 ? 1 : 0;
}
