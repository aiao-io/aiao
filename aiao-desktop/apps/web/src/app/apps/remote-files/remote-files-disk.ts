import { type DiskPath, isWithin, TRASH } from '../../disk/disk-path';
import { DiskError } from '../../disk/disk-store';
import { type FileSystem, isLocked } from '../../services/file-system';
import type { LocalDisk } from './remote-transfers';

/**
 * 「远程文件」写本地 Finder 的口子：默认走现有导入路径（重名按 Finder 规则改名、整批预检）；用户在保存面板里确认覆盖
 * 同名文件时，与 TextEdit 另存一样直接覆盖。写完都通知本标签页的应用（Finder 随之刷新）。
 */
export function finderDisk(fs: Pick<FileSystem, 'importFiles' | 'read' | 'run' | 'notifyChanges'>): LocalDisk {
  return {
    async save(folder, name, bytes, replace) {
      if (!replace) {
        const [path] = await fs.importFiles(folder, [{ name, data: bytes }]);
        if (!path) throw new DiskError('ENOENT', folder);
        return path;
      }
      if (isLocked(folder) || isWithin(folder, TRASH)) throw new DiskError('EACCES', folder);
      const path: DiskPath = [...folder, name];
      await fs.run(store => store.write(path, bytes));
      fs.notifyChanges([path]);
      return path;
    },
    read: path => fs.read(path),
    async stamp(path) {
      try {
        const info = await fs.run(store => store.info(path));
        return `${info.modified}:${info.size}`;
      } catch {
        return null;
      }
    }
  };
}

/** Web Crypto 只收 ArrayBuffer 上的视图：普通缓冲区直接换个视图，不为几百 MiB 的下载再复制一份。 */
const digestable = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer ?
    new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  : bytes.slice();

/** SHA-256 的十六进制摘要（Web Crypto）；与网关 `files_stat` 的 `hash` 同一写法。 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', digestable(bytes)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}
