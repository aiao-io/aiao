/**
 * 一次发布的清单：打包任务写，发布任务读。
 *
 * 发布任务拿着能发包的凭据，不能相信下载到的东西：清单自己的 sha256 由打包任务的输出另行传过去（同一次运行里别的任务
 * 能覆盖产物，改不了这个输出），清单里再写着每个 tgz 的 sha512。目录里多一个文件也不收，例如会改变 npm 行为的 `.npmrc`。
 *
 * 只用 Node 自带模块：发布任务不安装依赖。
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 清单的文件名，与 tgz 放在同一个目录。 */
export const RELEASE_MANIFEST = 'release-manifest.json';

/**
 * @typedef {{ name: string, version: string, file: string, integrity: string }} ReleasePackage
 * @typedef {{ version: string, tag: string, commit: string, packages: ReleasePackage[] }} Release
 *   `tag` 是分发标签；`packages` 按依赖顺序排列，照这个顺序发
 */

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** 一个文件的 sha512，写法与 registry 的 `dist.integrity` 相同。 */
export const integrityOf = file => `sha512-${createHash('sha512').update(readFileSync(file)).digest('base64')}`;

/**
 * 写下清单。
 *
 * @param {string} directory tgz 所在的目录
 * @param {Release} release
 * @returns {string} 清单的 sha256
 */
export function writeRelease(directory, release) {
  const text = `${JSON.stringify(release, null, 2)}\n`;
  writeFileSync(join(directory, RELEASE_MANIFEST), text);
  return sha256(text);
}

/**
 * 读出清单并逐个核对文件，有一处对不上就抛错。
 *
 * @param {string} directory
 * @param {string} digest 打包任务报出的清单 sha256
 * @returns {Release}
 */
export function readRelease(directory, digest) {
  const bytes = readFileSync(join(directory, RELEASE_MANIFEST));
  if (sha256(bytes) !== digest) throw new Error(`${RELEASE_MANIFEST} 的 sha256 不是打包任务报出的 ${digest}，已停止`);
  const release = JSON.parse(bytes.toString('utf8'));

  const expected = [RELEASE_MANIFEST, ...release.packages.map(({ file }) => file)].sort();
  const actual = readdirSync(directory).sort();
  const strange = [
    ...actual.filter(file => !expected.includes(file)).map(file => `多出 ${file}`),
    ...expected.filter(file => !actual.includes(file)).map(file => `缺少 ${file}`)
  ];
  if (strange.length > 0) throw new Error(`发布目录与清单对不上：${strange.join('、')}`);

  const broken = release.packages.filter(({ file, integrity }) => integrityOf(join(directory, file)) !== integrity);
  if (broken.length > 0) throw new Error(`与清单里的 sha512 不一致：${broken.map(({ file }) => file).join('、')}`);
  return release;
}
