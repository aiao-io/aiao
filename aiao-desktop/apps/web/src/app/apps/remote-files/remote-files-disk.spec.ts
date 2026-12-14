import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { TRASH } from '../../disk/disk-path';
import { DiskError, type DiskStore } from '../../disk/disk-store';
import { finderDisk, sha256Hex } from './remote-files-disk';

function fakeFileSystem() {
  const written = new Map<string, Uint8Array>();
  const store = {
    write: vi.fn(async (path: readonly string[], data: Uint8Array) => void written.set(path.join('/'), data)),
    info: vi.fn(async (path: readonly string[]) => {
      const data = written.get(path.join('/'));
      if (!data) throw new DiskError('ENOENT', path);
      return { size: data.length, modified: 42 };
    })
  } as unknown as DiskStore;
  return {
    written,
    store,
    fs: {
      importFiles: vi.fn(async (dir: readonly string[], files: readonly { name: string; data: Uint8Array }[]) =>
        files.map(file => {
          written.set([...dir, file.name].join('/'), file.data);
          return [...dir, file.name];
        })
      ),
      read: vi.fn(async (path: readonly string[]) => written.get(path.join('/'))!),
      run: <T>(task: (value: DiskStore) => Promise<T>): Promise<T> => task(store),
      notifyChanges: vi.fn()
    }
  };
}

describe('远程文件写本地 Finder', () => {
  it('默认走导入路径；确认过覆盖时直接写同名文件并通知 Finder', async () => {
    const { fs, written } = fakeFileSystem();
    const disk = finderDisk(fs);
    const bytes = Uint8Array.of(1, 2, 3);
    await expect(disk.save(['Users', 'me', 'Downloads'], 'a.bin', bytes, false)).resolves.toEqual([
      'Users',
      'me',
      'Downloads',
      'a.bin'
    ]);
    expect(fs.importFiles).toHaveBeenCalledWith(['Users', 'me', 'Downloads'], [{ name: 'a.bin', data: bytes }]);
    await expect(disk.save(['Users', 'me'], 'b.bin', bytes, true)).resolves.toEqual(['Users', 'me', 'b.bin']);
    expect(written.get('Users/me/b.bin')).toBe(bytes);
    expect(fs.notifyChanges).toHaveBeenCalledWith([['Users', 'me', 'b.bin']]);
  });

  it('覆盖不进系统目录与废纸篓；版本戳取修改时间与大小，文件不在了为 null', async () => {
    const { fs } = fakeFileSystem();
    const disk = finderDisk(fs);
    await expect(disk.save(['System'], 'x', new Uint8Array(), true)).rejects.toMatchObject({ code: 'EACCES' });
    await expect(disk.save([...TRASH, 'old'], 'x', new Uint8Array(), true)).rejects.toMatchObject({ code: 'EACCES' });
    await disk.save(['Users', 'me'], 'c.txt', Uint8Array.of(9, 9), true);
    await expect(disk.stamp(['Users', 'me', 'c.txt'])).resolves.toBe('42:2');
    await expect(disk.stamp(['Users', 'me', 'missing.txt'])).resolves.toBeNull();
  });

  it('SHA-256 与网关同一写法（小写十六进制）', async () => {
    const bytes = new TextEncoder().encode('remote report');
    await expect(sha256Hex(bytes)).resolves.toBe(createHash('sha256').update(bytes).digest('hex'));
  });
});
