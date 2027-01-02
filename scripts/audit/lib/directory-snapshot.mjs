/** 核对一个目录前后没有变：装在 node_modules 里的包只读，跑它的命令不该往里写东西，写完又删也不行。 */
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

const isDirectory = entry => entry.endsWith('/');
/** 一项所在的目录，写法与 {@link snapshot} 的键相同。 */
const parentOf = entry => `${path.dirname(entry)}/`;

/**
 * 一个目录、它下面的全部文件与子目录，各自的大小与修改时间。
 *
 * 目录也记：里面多一项、少一项，它的修改时间就变，写完又删的文件只在这里留下痕迹。
 *
 * @param {string} directory
 * @returns {Promise<Map<string, string>>} 相对 `directory` 的路径（各系统都用 `/` 分隔）→ 大小与修改时间；目录以 `/` 结尾，`directory`
 *   自己是 `./`
 */
export async function snapshot(directory) {
  const inside = await readdir(directory, { recursive: true, withFileTypes: true });
  const entries = inside.map(entry => {
    const relative = path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
    return entry.isDirectory() ? `${relative}/` : relative;
  });
  const states = ['./', ...entries].map(async entry => {
    const { size, mtimeMs } = await lstat(path.join(directory, entry));
    return /** @type {const} */ ([entry, `${size} ${mtimeMs}`]);
  });
  return new Map(await Promise.all(states));
}

/**
 * 两次之间的变化，按路径排好，写成能直接放进报错里的样子。
 *
 * 多了、少了或改过的文件报文件；空目录多了、少了，报目录。动了哪个文件已经说得出来时，不再报它所在的目录：目录的修改时间跟着变，
 * 是同一件事。只有目录变了、里面却说不出是哪一项的，才报目录并写明原因，那是写完又删掉了。
 *
 * @param {Map<string, string>} before {@link snapshot} 的结果
 * @param {Map<string, string>} after
 * @returns {string[]}
 */
export function describeChanges(before, after) {
  const changed = [...new Set([...before.keys(), ...after.keys()])]
    .filter(entry => before.get(entry) !== after.get(entry))
    .toSorted();
  // 子目录只是里面变了的话，不影响上一层的修改时间，上一层另有自己的原因
  const isOnlyTouched = entry => isDirectory(entry) && before.has(entry) && after.has(entry);
  const explained = new Set(changed.filter(entry => !isOnlyTouched(entry)).map(parentOf));
  return changed
    .filter(entry => !explained.has(entry))
    .map(entry => (isOnlyTouched(entry) ? `${entry}（里面写过东西，又删掉了）` : entry));
}
