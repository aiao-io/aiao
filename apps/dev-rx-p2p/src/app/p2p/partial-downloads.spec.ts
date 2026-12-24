// @vitest-environment node
import { createP2PFileManifest, type P2PFileManifest } from '@aiao/rx-plugin-p2p';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOpfs, MemoryDirectoryHandle, MemoryLocks, type WriteFaults } from '../testing/memory-opfs';
import { INCOMING_DIRECTORY, PartialDownloads } from './partial-downloads';

const BYTES = Uint8Array.from({ length: 10 }, (_, index) => index + 1);
const chunk = (index: number): Uint8Array => BYTES.slice(index * 4, index * 4 + 4);
let manifest: P2PFileManifest;
let faults: WriteFaults;
let root: MemoryDirectoryHandle;
let locks: MemoryLocks;

const partialsOf = (owner: string): PartialDownloads =>
  new PartialDownloads(owner, {
    root: async () => asOpfs(root),
    claim: (name, task) =>
      locks.request(name, { ifAvailable: true }, lock => {
        if (!lock) throw new Error('busy');
        return task();
      })
  });

const directoryOf = (owner: string): string => `${INCOMING_DIRECTORY}/${owner}/${manifest.contentHash}`;

beforeAll(async () => {
  manifest = await createP2PFileManifest({
    fileName: 'ten.bin',
    size: BYTES.byteLength,
    chunkSize: 4,
    readChunk: async (offset, size) => BYTES.slice(offset, offset + size)
  });
});

beforeEach(() => {
  faults = { next: null };
  root = new MemoryDirectoryHandle('', faults);
  locks = new MemoryLocks();
});

describe('PartialDownloads 按块落盘', () => {
  it('写过的块留在盘上：下一次打开同一个下载时算作已完成，按块读回原字节', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      expect(partial.completed).toEqual([]);
      await partial.write(2, chunk(2));
      await partial.write(0, chunk(0));
    });

    await partialsOf('alice').use(manifest, async partial => {
      expect(partial.completed).toEqual([0, 2]);
      expect(await partial.read(0)).toEqual(chunk(0));
      expect(await partial.read(2)).toEqual(chunk(2));
      await expect(partial.read(1)).rejects.toThrow('chunk 1');
    });
  });

  it('没写过块的下载不在盘上留任何东西', async () => {
    await partialsOf('alice').use(manifest, async partial => expect(partial.completed.length).toBe(0));
    expect(root.files()).toEqual([]);
  });

  it('同时到的几块各写各的，目录只建一次', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      await Promise.all([0, 1, 2].map(index => partial.write(index, chunk(index))));
      expect(partial.completed.length).toBe(3);
    });
    expect(root.files()).toEqual(['0', '1', '2', 'manifest.json'].map(name => `${directoryOf('alice')}/${name}`));
  });

  it('凑齐全部块后按块序拼成整份文件；缺块时报错', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      await partial.write(1, chunk(1));
      await partial.write(2, chunk(2));
      await expect(partial.assemble()).rejects.toThrow('chunk 0');
      await partial.write(0, chunk(0));
      expect(new Uint8Array(await (await partial.assemble()).arrayBuffer())).toEqual(BYTES);
    });
  });

  it('被改坏的块读不出来，也不再算已完成；重写之后恢复', async () => {
    await partialsOf('alice').use(manifest, partial => partial.write(1, chunk(1)));
    await root.put(`${directoryOf('alice')}/1`, new Uint8Array([9, 9, 9, 9]));

    await partialsOf('alice').use(manifest, async partial => {
      expect(partial.has(1)).toBe(true);
      await expect(partial.read(1)).rejects.toThrow('does not match the manifest');
      expect(partial.has(1)).toBe(false);
      await partial.write(1, chunk(1));
      expect(await partial.read(1)).toEqual(chunk(1));
    });
  });

  it('页面在写某一块时关闭留下的空文件通不过复核，按没完成处理', async () => {
    await partialsOf('alice').use(manifest, partial => partial.write(0, chunk(0)));
    await root.put(`${directoryOf('alice')}/1`, new Uint8Array(0));

    await partialsOf('alice').use(manifest, async partial => {
      await expect(partial.read(1)).rejects.toThrow('chunk 1');
      expect(partial.completed).toEqual([0]);
    });
  });

  it('写失败时这一块不算完成，已写的块留着', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      await partial.write(0, chunk(0));
      faults.next = { prefix: INCOMING_DIRECTORY, error: new DOMException('full', 'QuotaExceededError') };
      await expect(partial.write(1, chunk(1))).rejects.toThrow('full');
      expect(partial.completed).toEqual([0]);
    });
  });

  it('放弃时整个目录删掉，之后从头开始；没落过盘的放弃也不报错', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      await partial.write(0, chunk(0));
      await partial.discard();
    });
    expect(root.files()).toEqual([]);

    await partialsOf('alice').use(manifest, async partial => {
      expect(partial.completed.length).toBe(0);
      await partial.discard();
    });
  });

  it('清单的分块方式变了：旧块对不上，丢掉重来', async () => {
    await partialsOf('alice').use(manifest, partial => partial.write(0, chunk(0)));
    const rechunked = await createP2PFileManifest({
      fileName: 'ten.bin',
      size: BYTES.byteLength,
      chunkSize: 5,
      readChunk: async (offset, size) => BYTES.slice(offset, offset + size)
    });

    await partialsOf('alice').use(rechunked, async partial => {
      expect(partial.completed.length).toBe(0);
      await partial.write(1, BYTES.slice(5));
    });
    expect(root.files()).toEqual(['1', 'manifest.json'].map(name => `${directoryOf('alice')}/${name}`));
  });

  it('同一个下载同时只有一个标签页能写：后到的立刻报错，不动盘上的块', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      await partial.write(0, chunk(0));
      await expect(partialsOf('alice').use(manifest, async () => undefined)).rejects.toThrow('busy');
    });
    expect(root.read(`${directoryOf('alice')}/0`)).toEqual(chunk(0));
    await expect(partialsOf('alice').use(manifest, async partial => partial.completed.length)).resolves.toBe(1);
  });
});

describe('PartialDownloads 列出与删除', () => {
  it('列出本用户未完成的下载：文件名、大小与已下载的块；没有时为空，也不建目录', async () => {
    expect(await partialsOf('alice').list()).toEqual([]);
    expect([...root.children.keys()]).toEqual([]);

    await partialsOf('alice').use(manifest, async partial => {
      await partial.write(2, chunk(2));
      await partial.write(0, chunk(0));
    });
    expect(await partialsOf('alice').list()).toEqual([
      { contentHash: manifest.contentHash, fileName: 'ten.bin', size: 10, chunkSize: 4, completed: [0, 2] }
    ]);
  });

  it('别的用户留下的部分列不出来、续不上，也删不到', async () => {
    await partialsOf('alice').use(manifest, partial => partial.write(0, chunk(0)));

    expect(await partialsOf('bob').list()).toEqual([]);
    await partialsOf('bob').use(manifest, async partial => expect(partial.completed).toEqual([]));
    await partialsOf('bob').remove(manifest.contentHash);
    expect(root.read(`${directoryOf('alice')}/0`)).toEqual(chunk(0));
  });

  it('建了目录还没写成一块就关掉页面：不算未完成的下载', async () => {
    await root.put(`${directoryOf('alice')}/manifest.json`, new Uint8Array(0));
    expect(await partialsOf('alice').list()).toEqual([]);
  });

  it('列举途中别的下载刚好下完、目录被删掉：略过它，其余照列', async () => {
    const mine = await (
      await root.getDirectoryHandle(INCOMING_DIRECTORY, { create: true })
    ).getDirectoryHandle('alice', { create: true });
    await mine.put('gone/manifest.json', new TextEncoder().encode('{"fileName":"a","size":4,"chunkSize":4}'));
    await mine.put('gone/0', chunk(0));
    await partialsOf('alice').use(manifest, partial => partial.write(0, chunk(0)));
    const entries = mine.entries.bind(mine);
    vi.spyOn(mine, 'entries').mockImplementation(async function* () {
      for await (const entry of entries()) {
        if (entry[0] === 'gone') await mine.removeEntry('gone', { recursive: true });
        yield entry;
      }
    });

    expect(await partialsOf('alice').list()).toMatchObject([{ contentHash: manifest.contentHash, completed: [0] }]);
  });

  it('删除后盘上不留它的文件，之后从头下载；重复删除不报错', async () => {
    await partialsOf('alice').use(manifest, partial => partial.write(0, chunk(0)));
    await partialsOf('alice').remove(manifest.contentHash);
    expect(root.files()).toEqual([]);
    await partialsOf('alice').remove(manifest.contentHash);
    await partialsOf('alice').use(manifest, async partial => expect(partial.completed).toEqual([]));
  });

  it('正在下载的不能删：报错，已写的块不动', async () => {
    await partialsOf('alice').use(manifest, async partial => {
      await partial.write(0, chunk(0));
      await expect(partialsOf('alice').remove(manifest.contentHash)).rejects.toThrow('busy');
    });
    expect(root.read(`${directoryOf('alice')}/0`)).toEqual(chunk(0));
  });
});
