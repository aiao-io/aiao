/**
 * 一次打出整个平台：构建并打包 `nx.json` 登记的全部发布包，加上不发布的协作包，放进同一个目录，另写一份 `manifest.json`。
 *
 * 用在发布之前就要按打包产物验证的地方：本仓库每天的回归，以及别的仓库拿没发布的平台试装。只打包，不发布。
 *
 * - 协作包一律放行没发布的平台能力，文件名里照常带 `-unreleased` 标记；它拿发布标签比对，所以标签要在本地（`git fetch --tags`）。
 * - `manifest.json` 记着打包所在的提交、平台版本，与每个包的版本、文件名和 sha256。工作区里有没提交的改动时 `dirty` 为 true。
 *
 * @example
 * ```bash
 * pnpm pack:platform --out=/tmp/aiao-platform
 * ```
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  packCollaboration,
  packProject,
  packedManifest,
  requireRegisteredTag,
  resolveReleaseProjects
} from './audit/lib/release-tarballs.mjs';

const readJson = file => JSON.parse(readFileSync(file, 'utf8'));

/** 解析命令行，返回输出目录的绝对路径。 */
export function parseOut(argv) {
  const { out } = parseArgs({ args: argv, options: { out: { type: 'string' } } }).values;
  if (!out) throw new Error('用法：pnpm pack:platform --out=<目录>');
  return path.resolve(out);
}

/** 建好输出目录。里面已有文件时停下，不替人清：旧的 tgz 混进来，清单就对不上目录。 */
export async function prepareOut(out) {
  await mkdir(out, { recursive: true });
  const existing = await readdir(out);
  assert.equal(existing.length, 0, `${out} 不是空目录，里面有 ${existing.slice(0, 3).join('、')}`);
}

/** 打包所在的提交，与工作区里有没有没提交的改动。 */
export function sourceState(workspaceRoot) {
  const git = (...args) => execFileSync('git', args, { cwd: workspaceRoot, encoding: 'utf8' }).trim();
  return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain') !== '' };
}

/** 一个 tgz 在清单里的那一项：`[包名, { version, file, sha256 }]`。 */
export async function describeTarball(tarball) {
  const manifest = await packedManifest(tarball);
  assert.ok(!JSON.stringify(manifest).includes('workspace:'), `${manifest.name}：产物里还有 workspace:`);
  const sha256 = createHash('sha256')
    .update(await readFile(tarball))
    .digest('hex');
  return [manifest.name, { version: manifest.version, file: path.basename(tarball), sha256 }];
}

/** 构建全部发布包：范围直接取 nx.json 的写法。协作包的打包脚本自己编译，不在里面。 */
function buildPackages(workspaceRoot) {
  const patterns = readJson(path.join(workspaceRoot, 'nx.json')).release.projects.join(',');
  const args = ['nx', 'run-many', '-t', 'build', `--projects=${patterns}`, '--output-style=static'];
  const { status } = spawnSync('pnpm', args, {
    cwd: workspaceRoot,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });
  assert.equal(status, 0, '有发布包没有构建出来');
}

async function main() {
  const workspaceRoot = fileURLToPath(new URL('../', import.meta.url));
  const out = parseOut(process.argv.slice(2));
  await prepareOut(out);
  requireRegisteredTag(workspaceRoot);
  const source = sourceState(workspaceRoot);
  buildPackages(workspaceRoot);
  const tarballs = [await packCollaboration(workspaceRoot, out)];
  for (const project of resolveReleaseProjects(workspaceRoot))
    tarballs.push(await packProject(workspaceRoot, project, out));
  const packages = Object.fromEntries(
    (await Promise.all(tarballs.map(describeTarball))).toSorted(([a], [b]) => (a < b ? -1 : 1))
  );
  const platformVersion = readJson(path.join(workspaceRoot, 'packages/rx/package.json')).version;
  const manifest = { ...source, platformVersion, packages };
  await writeFile(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`✅ ${tarballs.length} 个 tgz 与 manifest.json 在 ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
