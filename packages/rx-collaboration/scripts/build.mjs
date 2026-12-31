// 编译到 dist/（Nx 目标 `build`），供普通 Node 脚本与 Playwright 按包名加载：布局与 pack.mjs 打出的 tgz 相同，
// 另带脚本用的夹具（tsconfig.dist.json）。随包的用例清单也在这里写出。
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeCaseList } from './case-list.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** pack.mjs 的暂存目录，与它以前打出、使用方可能还在用的 tgz。 */
const packed = ['package', 'tarball'];

/**
 * 清掉上次的产物：tsc 不删源码里已经没有的文件，留着会被 Nx 当成这次的产物存进缓存。
 *
 * @param {string} dist 产物目录
 */
export async function clearBuild(dist) {
  await mkdir(dist, { recursive: true });
  const stale = (await readdir(dist)).filter(name => !packed.includes(name));
  await Promise.all(stale.map(name => rm(path.join(dist, name), { recursive: true })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await clearBuild(path.join(root, 'dist'));
  execFileSync(path.join(root, '../../node_modules/.bin/tsc'), ['-p', 'tsconfig.dist.json'], {
    cwd: root,
    stdio: 'inherit'
  });
  await writeCaseList(root);
}
