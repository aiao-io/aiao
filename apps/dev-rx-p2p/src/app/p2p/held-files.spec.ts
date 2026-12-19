// @vitest-environment node
import type { AiaoRx } from '@aiao/rx';
import { AiaoRxFileStorage, type StorageFileMeta } from '@aiao/rx-plugin-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELD_DIRECTORY, HeldFiles, INCOMING_DIRECTORY, LEGACY_DIRECTORY, readRange } from './held-files';

/** 写失败注入：下一次写入路径以 `prefix` 开头的文件时抛出。 */
interface WriteFaults {
  next: { readonly prefix: string; readonly error: Error } | null;
}

type WriteCommand = { readonly type: 'write'; readonly position: number; readonly data: Uint8Array };
type WriteInput = Blob | Uint8Array | WriteCommand;

const isCommand = (input: WriteInput): input is WriteCommand => !(input instanceof Blob) && !ArrayBuffer.isView(input);

const bytesOf = async (data: Blob | Uint8Array): Promise<Uint8Array> =>
  data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data.slice();

/** 内存里的 OPFS 文件：可写流先写交换区，`close()` 才整体替换内容，`abort()` 丢弃。 */
class MemoryFileHandle {
  readonly kind = 'file' as const;
  bytes: Uint8Array = new Uint8Array(0);

  constructor(
    readonly name: string,
    readonly path: string,
    private readonly faults: WriteFaults
  ) {}

  async getFile(): Promise<File> {
    return new File([this.bytes.slice()], this.name);
  }

  async createWritable() {
    let draft: Uint8Array = new Uint8Array(0);
    let cursor = 0;
    const writeAt = async (position: number, data: Blob | Uint8Array): Promise<void> => {
      this.#failIfInjected();
      const bytes = await bytesOf(data);
      const next = new Uint8Array(Math.max(draft.length, position + bytes.length));
      next.set(draft);
      next.set(bytes, position);
      draft = next;
      cursor = position + bytes.length;
    };
    return {
      write: (input: WriteInput) => (isCommand(input) ? writeAt(input.position, input.data) : writeAt(cursor, input)),
      close: async () => {
        this.bytes = draft;
      },
      abort: async () => {
        draft = new Uint8Array(0);
      }
    };
  }

  #failIfInjected(): void {
    const fault = this.faults.next;
    if (!fault || !this.path.startsWith(fault.prefix)) return;
    this.faults.next = null;
    throw fault.error;
  }
}

class MemoryDirectoryHandle {
  readonly kind = 'directory' as const;
  readonly children = new Map<string, MemoryDirectoryHandle | MemoryFileHandle>();

  constructor(
    readonly path: string,
    private readonly faults: WriteFaults
  ) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<MemoryDirectoryHandle> {
    const child = this.children.get(name);
    if (child instanceof MemoryFileHandle) throw new DOMException(name, 'TypeMismatchError');
    if (child) return child;
    if (!options?.create) throw new DOMException(name, 'NotFoundError');
    const created = new MemoryDirectoryHandle(`${this.path}${name}/`, this.faults);
    this.children.set(name, created);
    return created;
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<MemoryFileHandle> {
    const child = this.children.get(name);
    if (child instanceof MemoryDirectoryHandle) throw new DOMException(name, 'TypeMismatchError');
    if (child) return child;
    if (!options?.create) throw new DOMException(name, 'NotFoundError');
    const created = new MemoryFileHandle(name, `${this.path}${name}`, this.faults);
    this.children.set(name, created);
    return created;
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const child = this.children.get(name);
    if (!child) throw new DOMException(name, 'NotFoundError');
    if (child instanceof MemoryDirectoryHandle && child.children.size > 0 && !options?.recursive) {
      throw new DOMException(name, 'InvalidModificationError');
    }
    this.children.delete(name);
  }

  async *entries(): AsyncIterableIterator<[string, MemoryDirectoryHandle | MemoryFileHandle]> {
    yield* [...this.children.entries()];
  }

  /** 按 `a/b/c` 取文件内容；没有时为 null。 */
  read(path: string): Uint8Array | null {
    const [head, ...rest] = path.split('/');
    const child = this.children.get(head as string);
    if (rest.length === 0) return child instanceof MemoryFileHandle ? child.bytes : null;
    return child instanceof MemoryDirectoryHandle ? child.read(rest.join('/')) : null;
  }

  /** 按 `a/b/c` 放一个文件（旧版本留下的字节）。 */
  async put(path: string, bytes: Uint8Array): Promise<void> {
    const [head, ...rest] = path.split('/');
    if (rest.length === 0) {
      (await this.getFileHandle(head as string, { create: true })).bytes = bytes;
      return;
    }
    await (await this.getDirectoryHandle(head as string, { create: true })).put(rest.join('/'), bytes);
  }
}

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
    connect: async () => ({ getRepository: () => repository })
  };
  const storage = new AiaoRxFileStorage(rx as unknown as AiaoRx, {}, MetaRow as unknown as typeof StorageFileMeta);
  const locks: string[] = [];
  const exclusive = async <T>(name: string, task: () => Promise<T>): Promise<T> => {
    locks.push(name);
    return task();
  };
  const held = new HeldFiles(storage, {
    root: async () => root as unknown as FileSystemDirectoryHandle,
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

  it('乱序写入的下载在提交前不进 storage，提交后整份进 storage、交换文件删掉', async () => {
    const { held, storage, root } = device();
    await held.store('hash', new File(['old!'], 'hash'));
    const writer = await held.createWriter('hash');
    await writer.write(2, new Uint8Array([3, 4]));
    await writer.write(0, new Uint8Array([1, 2]));
    expect(await text(await held.open('hash'))).toBe('old!');

    await writer.commit();
    expect(new Uint8Array(await (await held.open('hash'))!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(await storage.list({ path: HELD_DIRECTORY })).toHaveLength(1);
    expect(root.read(`${INCOMING_DIRECTORY}/hash`)).toBeNull();
  });

  it('放弃中断的下载：storage 里原有的副本不变，交换文件删掉', async () => {
    const { held, root } = device();
    await held.store('hash', new File(['keep'], 'hash'));
    const writer = await held.createWriter('hash');
    await writer.write(0, new Uint8Array([9, 9]));
    await writer.discard();
    expect(await text(await held.open('hash'))).toBe('keep');
    expect(root.read(`${INCOMING_DIRECTORY}/hash`)).toBeNull();
  });

  it('写失败放弃之后，可以重新干净地写', async () => {
    const { held, failNextWrite } = device();
    await held.store('hash', new File(['keep'], 'hash'));
    const writer = await held.createWriter('hash');
    failNextWrite(INCOMING_DIRECTORY, new DOMException('full', 'QuotaExceededError'));
    await expect(writer.write(0, new Uint8Array([1, 2]))).rejects.toThrow('full');
    await writer.discard();
    expect(await text(await held.open('hash'))).toBe('keep');
    await held.store('hash', new File(['good'], 'hash'));
    expect(await text(await held.open('hash'))).toBe('good');
  });

  it('交给 storage 插件失败时提交失败：插件里没有半个文件，放弃后交换文件也不留', async () => {
    const { held, storage, root, failNextWrite } = device();
    const writer = await held.createWriter('hash');
    await writer.write(0, encoded('data'));
    failNextWrite(STORED, new DOMException('full', 'QuotaExceededError'));

    await expect(writer.commit()).rejects.toThrow('full');
    expect(await held.open('hash')).toBeNull();
    expect(await storage.list({ path: HELD_DIRECTORY })).toEqual([]);
    await writer.discard();
    expect(root.read(`${INCOMING_DIRECTORY}/hash`)).toBeNull();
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
