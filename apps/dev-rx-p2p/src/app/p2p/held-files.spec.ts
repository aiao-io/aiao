// @vitest-environment node
import type { AiaoRx } from '@aiao/rx';
import { AiaoRxFileStorage, type StorageFileMeta } from '@aiao/rx-plugin-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asOpfs, MemoryDirectoryHandle, type WriteFaults } from '../testing/memory-opfs';
import { HELD_DIRECTORY, HeldFiles, LEGACY_DIRECTORY, readRange } from './held-files';

/** storage 插件的 metadata 行：仓储按 `id` / `opfsPath` 精确匹配。 */
class MetaRow {
  id = crypto.randomUUID();
  name!: string;
  mimeType!: string;
  size!: number;
  opfsPath!: string;
  contentVersion!: number;

  constructor(init: Partial<MetaRow>) {
    Object.assign(this, init);
  }
}

type MetaWhere = { readonly rules: ReadonlyArray<{ readonly field: 'id' | 'opfsPath'; readonly value: string }> };

class MetaRepository {
  readonly rows = new Map<string, MetaRow>();

  async find(options: { where: MetaWhere; limit?: number }): Promise<MetaRow[]> {
    const matched = [...this.rows.values()].filter(row =>
      options.where.rules.every(rule => row[rule.field] === rule.value)
    );
    return options.limit === undefined ? matched : matched.slice(0, options.limit);
  }

  async create(row: MetaRow): Promise<MetaRow> {
    this.rows.set(row.id, row);
    return row;
  }

  async update(row: MetaRow, patch: Partial<MetaRow>): Promise<MetaRow> {
    return Object.assign(row, patch);
  }

  async remove(row: MetaRow): Promise<MetaRow> {
    this.rows.delete(row.id);
    return row;
  }
}

/** 一台设备的 OPFS 与接在它上面的真实 storage 服务（metadata 走内存仓储）。 */
const device = () => {
  const faults: WriteFaults = { next: null };
  const root = new MemoryDirectoryHandle('', faults);
  const repository = new MetaRepository();
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
  const rx = {
    config: { sync: { local: { adapter: 'local' } } },
    connect: async () => ({
      getRepository: () => repository,
      transaction: async (write: (executor: { getRepository: () => MetaRepository }) => Promise<void>) =>
        write({ getRepository: () => repository })
    })
  };
  const storage = new AiaoRxFileStorage(rx as unknown as AiaoRx, {}, MetaRow as unknown as typeof StorageFileMeta);
  const locks: string[] = [];
  const exclusive = async <T>(name: string, task: () => Promise<T>): Promise<T> => {
    locks.push(name);
    return task();
  };
  const held = new HeldFiles(storage, {
    root: async () => asOpfs(root),
    exclusive
  });
  return {
    root,
    repository,
    storage,
    held,
    locks,
    failNextWrite: (prefix: string, error: Error): void => {
      faults.next = { prefix, error };
    }
  };
};

const STORED = `files${HELD_DIRECTORY}`;
const text = async (blob: Blob | null): Promise<string | null> => (blob ? blob.text() : null);
const decoded = (bytes: Uint8Array | null): string | null => (bytes ? new TextDecoder().decode(bytes) : null);
const encoded = (value: string): Uint8Array => new TextEncoder().encode(value);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HeldFiles 经 storage 插件落盘', () => {
  it('共享的本地文件存成 storage 插件的文件，按内容哈希经插件读回原字节', async () => {
    const { held, storage, root } = device();
    await held.store('hash', new File([new Uint8Array([1, 2, 3, 4])], 'photo.bin'));

    const saved = await held.open('hash');
    expect(new Uint8Array(await saved!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    const [meta] = await storage.list({ path: HELD_DIRECTORY });
    expect(meta).toMatchObject({ name: 'hash', size: 4 });
    expect(new Uint8Array(await (await storage.read(meta!.id)).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(root.read(`${STORED}/hash`)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(root.children.has(LEGACY_DIRECTORY)).toBe(false);
  });

  it('交给 storage 插件失败时报错：插件里没有半个文件', async () => {
    const { held, storage, failNextWrite } = device();
    failNextWrite(STORED, new DOMException('full', 'QuotaExceededError'));

    await expect(held.store('hash', new File(['data'], 'hash'))).rejects.toThrow('full');
    expect(await held.open('hash')).toBeNull();
    expect(await storage.list({ path: HELD_DIRECTORY })).toEqual([]);
  });

  it('没有的文件读作 null，删除连同 storage 的 metadata 一起删，重复删除无害', async () => {
    const { held, storage } = device();
    expect(await held.open('missing')).toBeNull();
    await held.store('hash', new File(['data'], 'hash'));
    await held.remove('hash');
    await held.remove('hash');
    expect(await held.open('hash')).toBeNull();
    expect(await storage.list({ path: HELD_DIRECTORY })).toEqual([]);
  });

  it('storage 记着、盘上的字节却没了：读作本机没有这个文件', async () => {
    const { held, root } = device();
    await held.store('hash', new File(['data'], 'hash'));
    const directory = await (await root.getDirectoryHandle('files')).getDirectoryHandle('held');
    await directory.removeEntry('hash');
    expect(await held.open('hash')).toBeNull();
  });

  it('读盘的权限与 IO 错误照原样抛出，不当成文件不存在', async () => {
    const { held, root } = device();
    await held.store('hash', new File(['data'], 'hash'));
    const directory = await (await root.getDirectoryHandle('files')).getDirectoryHandle('held');
    const denied = new DOMException('denied', 'NotAllowedError');
    vi.spyOn(directory, 'getFileHandle').mockRejectedValueOnce(denied);
    await expect(held.open('hash')).rejects.toBe(denied);
  });

  it('只取请求的字节区间', async () => {
    await expect(readRange(new Blob([new Uint8Array([1, 2, 3, 4])]), 1, 2)).resolves.toEqual(new Uint8Array([2, 3]));
  });
});

describe('HeldFiles 迁移旧版本的持有目录', () => {
  let current: ReturnType<typeof device>;
  beforeEach(() => {
    current = device();
  });

  it('旧目录里的文件原样迁进 storage 插件，可读，旧目录删掉', async () => {
    const { held, root, locks } = current;
    await root.put(`${LEGACY_DIRECTORY}/aaa`, encoded('first'));
    await root.put(`${LEGACY_DIRECTORY}/bbb`, encoded('second'));
    await root.put(`${LEGACY_DIRECTORY}/empty`, new Uint8Array(0));

    await held.migrateLegacy();

    expect(await text(await held.open('aaa'))).toBe('first');
    expect(await text(await held.open('bbb'))).toBe('second');
    expect((await held.open('empty'))?.size).toBe(0);
    expect(root.children.has(LEGACY_DIRECTORY)).toBe(false);
    expect(locks).toEqual(['aiao-pool:held-files-migration']);
  });

  it('没有旧目录时什么都不做，也不建旧目录', async () => {
    const { held, root, storage } = current;
    await held.migrateLegacy();
    expect(root.children.has(LEGACY_DIRECTORY)).toBe(false);
    expect(await storage.list()).toEqual([]);
  });

  it('上次迁到一半（已进 storage、旧文件还在）：再迁一次覆盖成同一份，不重复登记', async () => {
    const { held, root, storage } = current;
    await held.store('aaa', new File(['first'], 'aaa'));
    await root.put(`${LEGACY_DIRECTORY}/aaa`, encoded('first'));

    await held.migrateLegacy();

    expect(await text(await held.open('aaa'))).toBe('first');
    expect(await storage.list({ path: HELD_DIRECTORY })).toHaveLength(1);
    expect(root.children.has(LEGACY_DIRECTORY)).toBe(false);
  });

  it('迁移失败时旧文件留着不丢，报错；再次迁移补完', async () => {
    const { held, root, failNextWrite } = current;
    await root.put(`${LEGACY_DIRECTORY}/aaa`, encoded('first'));
    failNextWrite(STORED, new DOMException('full', 'QuotaExceededError'));

    await expect(held.migrateLegacy()).rejects.toThrow('full');
    expect(decoded(root.read(`${LEGACY_DIRECTORY}/aaa`))).toBe('first');
    expect(await held.open('aaa')).toBeNull();

    await held.migrateLegacy();
    expect(await text(await held.open('aaa'))).toBe('first');
    expect(root.children.has(LEGACY_DIRECTORY)).toBe(false);
  });
});
