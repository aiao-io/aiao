/** 核对一个目录前后没有变：装在 node_modules 里的包只读，跑它的命令不该往里写东西。 */
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * 一个目录下的全部文件与它们的大小、修改时间。
 *
 * @param {string} directory
 * @returns {Promise<Map<string, string>>} 相对 `directory` 的路径 → 大小与修改时间
 */
export async function snapshot(directory) {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
  const states = files.map(async file => {
    const { size, mtimeMs } = await stat(file);
    return /** @type {const} */ ([path.relative(directory, file), `${size} ${mtimeMs}`]);
  });
  return new Map(await Promise.all(states));
}

/**
 * 两次之间多了、少了或改过的文件，按路径排好。
 *
 * @param {Map<string, string>} before {@link snapshot} 的结果
 * @param {Map<string, string>} after
 * @returns {string[]}
 */
export const changedFiles = (before, after) =>
  [...new Set([...before.keys(), ...after.keys()])].filter(file => before.get(file) !== after.get(file)).toSorted();
