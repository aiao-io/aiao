/**
 * 本机持有的文件：字节经 storage 插件（`@aiao/rx-plugin-storage`）存成它目录 {@link HELD_DIRECTORY} 下以内容哈希命名的文件，
 * 刷新页面后仍能供块。
 *
 * @remarks
 * - 「持有」以本机设备的清单记录为准：storage 里有文件、没有记录（登记失败）的不算持有，下一次下载覆盖它。
 *   storage 的 metadata 是 `SyncType.None`，只在本地库，不进同步。
 * - 下载按块乱序、多源写入，storage 的写入只能顺序追加：块先写本应用自己的交换文件
 *   （OPFS 的 {@link INCOMING_DIRECTORY}，`createWritable()` 关闭前目标文件不变），整份提交之后才交给 storage，
 *   再删掉交换文件。取消或失败时 `abort()` 丢弃，storage 里不会出现半个文件。
 * - 旧版本把字节直接存在 OPFS 的 {@link LEGACY_DIRECTORY}：启动时一次性迁进 storage（{@link HeldFiles.migrateLegacy}）。
 */
import type { AiaoRxFileStorage, StorageFileMeta } from '@aiao/rx-plugin-storage';

/** storage 插件里存放持有文件的目录。 */
export const HELD_DIRECTORY = '/held';
/** 下载中的交换文件所在的 OPFS 目录（本应用自己的，不归 storage 插件管）。 */
export const INCOMING_DIRECTORY = 'p2p-incoming';
/** 旧版本存放持有文件的 OPFS 目录。 */
export const LEGACY_DIRECTORY = 'p2p-files';
/** 迁移旧目录的同源互斥锁：同时打开的几个标签页只有一个在迁。 */
export const MIGRATION_LOCK = 'aiao-pool:held-files-migration';

/** 本类用到的 storage 插件能力。 */
export type HeldFilesStorage = Pick<AiaoRxFileStorage, 'upload' | 'read' | 'list' | 'delete'>;

/** 同源跨标签页互斥执行。 */
export type Exclusive = <T>(name: string, task: () => Promise<T>) => Promise<T>;

/** {@link HeldFiles} 的环境依赖；缺省为浏览器的 OPFS 与 Web Locks。 */
export interface HeldFilesOptions {
  /** OPFS 根目录。 */
  readonly root?: () => Promise<FileSystemDirectoryHandle>;
  /** 同源互斥。 */
  readonly exclusive?: Exclusive;
}

/** 写入中的一个文件。 */
export interface HeldFileWriter {
  /** 在指定位置写一块。 */
  write(position: number, bytes: Uint8Array): Promise<void>;
  /** 写完：整份交给 storage 插件，替换原有副本。 */
  commit(): Promise<void>;
  /** 放弃：丢掉写了一半的内容。 */
  discard(): Promise<void>;
}

const isNotFound = (error: unknown): boolean => error instanceof DOMException && error.name === 'NotFoundError';

const webLock: Exclusive = (name, task) => navigator.locks.request(name, task);

/** 删一个条目；本来就没有也算成功。 */
const removeEntry = async (directory: FileSystemDirectoryHandle, name: string): Promise<void> => {
  try {
    await directory.removeEntry(name);
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
};

/** 子目录；不存在时为 null，不创建。 */
const childDirectory = async (
  parent: FileSystemDirectoryHandle,
  name: string
): Promise<FileSystemDirectoryHandle | null> => {
  try {
    return await parent.getDirectoryHandle(name);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
};

/** 目录里的文件名：先收齐再动，边迭代边删会漏项。 */
const fileNames = async (directory: FileSystemDirectoryHandle): Promise<string[]> => {
  const names: string[] = [];
  for await (const [name, handle] of directory.entries()) if (handle.kind === 'file') names.push(name);
  return names;
};

/** 读文件的一个字节区间。 */
export const readRange = async (file: Blob, offset: number, size: number): Promise<Uint8Array> =>
  new Uint8Array(await file.slice(offset, offset + size).arrayBuffer());

/** 本机持有的文件。 */
export class HeldFiles {
  readonly #storage: HeldFilesStorage;
  readonly #root: () => Promise<FileSystemDirectoryHandle>;
  readonly #exclusive: Exclusive;

  /**
   * @param storage - 已连接的本地库上的 storage 服务（`rx.storage`）
   * @param options - OPFS 根目录与同源互斥，缺省用浏览器的
   */
  constructor(storage: HeldFilesStorage, options: HeldFilesOptions = {}) {
    this.#storage = storage;
    this.#root = options.root ?? (() => navigator.storage.getDirectory());
    this.#exclusive = options.exclusive ?? webLock;
  }

  /** 经 storage 插件读一个文件；本机没有（没有记录，或记录在、字节已不在盘上）时为 null。 */
  async open(contentHash: string): Promise<Blob | null> {
    const meta = await this.#meta(contentHash);
    if (!meta) return null;
    try {
      return await this.#storage.read(meta.id);
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  /** 把一份字节存成某内容的副本（共享本地文件、下载提交、迁移旧文件时），替换原有副本。 */
  async store(contentHash: string, blob: Blob): Promise<void> {
    await this.#storage.upload(new File([blob], contentHash), { path: HELD_DIRECTORY, overwrite: true });
  }

  /** 开始写一个下载中的文件。 */
  async createWriter(contentHash: string): Promise<HeldFileWriter> {
    const root = await this.#root();
    const incoming = await root.getDirectoryHandle(INCOMING_DIRECTORY, { create: true });
    const handle = await incoming.getFileHandle(contentHash, { create: true });
    const writable = await handle.createWritable();
    let open = true;
    return {
      write: (position, bytes) => writable.write({ type: 'write', position, data: bytes as Uint8Array<ArrayBuffer> }),
      commit: async () => {
        open = false;
        await writable.close();
        await this.store(contentHash, await handle.getFile());
        await incoming.removeEntry(contentHash);
      },
      discard: async () => {
        if (open) await writable.abort();
        open = false;
        await removeEntry(incoming, contentHash);
      }
    };
  }

  /** 删除一个文件连同它的 storage 记录；本来就没有也算成功。 */
  async remove(contentHash: string): Promise<void> {
    const meta = await this.#meta(contentHash);
    if (meta) await this.#storage.delete(meta.id);
  }

  /**
   * 把旧版本 OPFS {@link LEGACY_DIRECTORY} 里的文件原样迁进 storage 插件，迁完删掉旧目录。
   *
   * @remarks
   * 逐个文件先存进 storage、再删旧文件：中途失败时旧文件还在，下次启动重迁（覆盖成同一份，不重复登记）。
   * 同源几个标签页同时启动时经 {@link MIGRATION_LOCK} 排队，后到的看到旧目录已经没了就直接返回。
   */
  migrateLegacy(): Promise<void> {
    return this.#exclusive(MIGRATION_LOCK, () => this.#migrateLegacy());
  }

  async #migrateLegacy(): Promise<void> {
    const root = await this.#root();
    const legacy = await childDirectory(root, LEGACY_DIRECTORY);
    if (!legacy) return;
    for (const name of await fileNames(legacy)) {
      await this.store(name, await (await legacy.getFileHandle(name)).getFile());
      await legacy.removeEntry(name);
    }
    await root.removeEntry(LEGACY_DIRECTORY);
  }

  async #meta(contentHash: string): Promise<StorageFileMeta | undefined> {
    const metas = await this.#storage.list({ path: HELD_DIRECTORY });
    return metas.find(meta => meta.name === contentHash);
  }
}
