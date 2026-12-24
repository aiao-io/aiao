/**
 * 未完成的下载（POOL-US-501）：每块单独存成 OPFS 里的一个文件，页面关掉之后已完成的块还在，下次接着下载。
 *
 * @remarks
 * - 目录是 `p2p-incoming/<用户 id>/<内容哈希>/`，块文件以块号命名，`manifest.json` 记下文件名、大小与块大小。
 *   按用户分目录：换账号之后读不到、也不会续用上一个账号留下的部分。
 * - 一块写完并关闭句柄才算完成，块文件在不在就是记录，不另存位图；页面在写某一块时关掉会留下空文件，
 *   它和被改坏的块一样通不过 {@link PartialDownload.read} 的复核，按没完成重新拉取。
 * - 整份凑齐后由调用方交给 storage 插件（`held-files.ts`），再 {@link PartialDownload.discard | 删掉}这里的块。
 * - 同一个下载同时只有一个标签页能动，靠 Web Locks 排他；页面关闭时锁由浏览器释放。
 */
import { describeChunk, verifyChunk, type P2PFileManifest } from '@aiao/rx-plugin-p2p';

/** 未完成的下载所在的 OPFS 目录（本应用自己的，不归 storage 插件管）。 */
export const INCOMING_DIRECTORY = 'p2p-incoming';

const SHAPE_FILE = 'manifest.json';
const CHUNK_NAME = /^\d+$/;

/** 独占地执行一件事；名字正被占用时立刻报错，不排队。 */
export type Claim = <T>(name: string, task: () => Promise<T>) => Promise<T>;

/** {@link PartialDownloads} 的环境依赖；缺省为浏览器的 OPFS 与 Web Locks。 */
export interface PartialDownloadsOptions {
  /** OPFS 根目录。 */
  readonly root?: () => Promise<FileSystemDirectoryHandle>;
  /** 同源互斥。 */
  readonly claim?: Claim;
}

/** 盘上 `manifest.json` 的内容：文件名供列举，大小与块大小一致时块号才指同一段字节。 */
type PartialShape = Pick<P2PFileManifest, 'fileName' | 'size' | 'chunkSize'>;

/** 一个未完成的下载，由盘上的文件列出。 */
export interface PartialFile extends PartialShape {
  readonly contentHash: string;
  /** 已下载的块号，从小到大；字节要到续传时才复核。 */
  readonly completed: readonly number[];
}

const isNotFound = (error: unknown): boolean => error instanceof DOMException && error.name === 'NotFoundError';

const claimWebLock: Claim = (name, task) =>
  navigator.locks.request(name, { ifAvailable: true }, lock => {
    if (!lock) throw new Error('另一个标签页正在下载这个文件');
    return task();
  });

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

const writeFile = async (
  directory: FileSystemDirectoryHandle,
  name: string,
  data: string | Uint8Array<ArrayBuffer>
): Promise<FileSystemFileHandle> => {
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
  return handle;
};

/** 读下载目录里记的分块方式；没写成（页面恰好在写它时关掉）时为 null，那时目录里还没有块。 */
const readShape = async (directory: FileSystemDirectoryHandle): Promise<PartialShape | null> => {
  try {
    const text = await (await (await directory.getFileHandle(SHAPE_FILE)).getFile()).text();
    return text === '' ? null : (JSON.parse(text) as PartialShape);
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
};

const ascending = (indexes: Iterable<number>): number[] => [...indexes].sort((left, right) => left - right);

/** 目录里的块文件，键为块号。 */
const readChunks = async (directory: FileSystemDirectoryHandle): Promise<Map<number, FileSystemFileHandle>> => {
  const chunks = new Map<number, FileSystemFileHandle>();
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind === 'file' && CHUNK_NAME.test(name)) chunks.set(Number(name), handle);
  }
  return chunks;
};

/** 一个下载目录里记着什么；列举途中目录被删掉（别的下载刚好下完，或在别的标签页里删了）时为 null。 */
const readDownload = async (directory: FileSystemDirectoryHandle): Promise<Omit<PartialFile, 'contentHash'> | null> => {
  try {
    const shape = await readShape(directory);
    return shape && { ...shape, completed: ascending((await readChunks(directory)).keys()) };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
};

/** 这些块一共多少字节；末块可能更短。 */
export const chunkBytes = (
  { size, chunkSize }: Pick<P2PFileManifest, 'size' | 'chunkSize'>,
  indexes: readonly number[]
): number => indexes.reduce((total, index) => total + Math.min(chunkSize, size - index * chunkSize), 0);

/** 打开着的一个下载：读写它的块。 */
export class PartialDownload {
  readonly #manifest: P2PFileManifest;
  readonly #parent: () => Promise<FileSystemDirectoryHandle>;
  readonly #chunks: Map<number, FileSystemFileHandle>;
  #directory: Promise<FileSystemDirectoryHandle> | null = null;

  /** 已完成的块号（此刻的快照）；续来的块在 {@link read} 复核之前只代表「盘上有这个文件」。 */
  get completed(): readonly number[] {
    return ascending(this.#chunks.keys());
  }

  /**
   * @param manifest - 下载依据的清单：块划分与复核都以它为准
   * @param parent - 本用户的下载目录，第一次写块时才建
   * @param chunks - 盘上已有的块
   */
  constructor(
    manifest: P2PFileManifest,
    parent: () => Promise<FileSystemDirectoryHandle>,
    chunks: Map<number, FileSystemFileHandle>
  ) {
    this.#manifest = manifest;
    this.#parent = parent;
    this.#chunks = chunks;
  }

  /** 这一块此刻算不算已完成。 */
  has(index: number): boolean {
    return this.#chunks.has(index);
  }

  /**
   * 读回一块并按清单复核。
   *
   * @throws Error 这一块还没下载，或字节与清单不符——不符的块随即不再算已完成
   */
  async read(index: number): Promise<Uint8Array> {
    const bytes = new Uint8Array(await (await this.#file(index)).arrayBuffer());
    if (await verifyChunk(bytes, describeChunk(this.#manifest, index))) return bytes;
    this.#chunks.delete(index);
    throw new Error(`chunk ${index} on this device does not match the manifest`);
  }

  /** 写一块；写完关闭之后才算完成。 */
  async write(index: number, bytes: Uint8Array): Promise<void> {
    this.#directory ??= this.#create();
    const handle = await writeFile(await this.#directory, String(index), bytes as Uint8Array<ArrayBuffer>);
    this.#chunks.set(index, handle);
  }

  /**
   * 按块序拼成整份文件；字节仍在盘上，不进内存。
   *
   * @throws Error 还缺块
   */
  async assemble(): Promise<Blob> {
    return new Blob(await Promise.all(this.#manifest.chunkHashes.map((_, index) => this.#file(index))));
  }

  /** 删掉这个下载的全部块；没落过盘也算成功。 */
  async discard(): Promise<void> {
    this.#chunks.clear();
    this.#directory = null;
    await removeDownload(await this.#parent(), this.#manifest.contentHash);
  }

  async #create(): Promise<FileSystemDirectoryHandle> {
    const directory = await (await this.#parent()).getDirectoryHandle(this.#manifest.contentHash, { create: true });
    const { fileName, size, chunkSize } = this.#manifest;
    await writeFile(directory, SHAPE_FILE, JSON.stringify({ fileName, size, chunkSize } satisfies PartialShape));
    return directory;
  }

  async #file(index: number): Promise<File> {
    const handle = this.#chunks.get(index);
    if (!handle) throw new Error(`chunk ${index} has not been downloaded`);
    return handle.getFile();
  }
}

const removeDownload = async (parent: FileSystemDirectoryHandle, contentHash: string): Promise<void> => {
  try {
    await parent.removeEntry(contentHash, { recursive: true });
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
};

/** 一个用户在本机未完成的下载。 */
export class PartialDownloads {
  readonly #owner: string;
  readonly #root: () => Promise<FileSystemDirectoryHandle>;
  readonly #claim: Claim;

  /**
   * @param owner - 登录用户的 id：各用户的下载分开存放
   * @param options - OPFS 根目录与同源互斥，缺省用浏览器的
   */
  constructor(owner: string, options: PartialDownloadsOptions = {}) {
    this.#owner = owner;
    this.#root = options.root ?? (() => navigator.storage.getDirectory());
    this.#claim = options.claim ?? claimWebLock;
  }

  /**
   * 独占地打开一个下载并执行 `task`，盘上已有的块算作已完成。
   *
   * @throws Error 另一个标签页正在下载同一个文件
   */
  use<T>(manifest: P2PFileManifest, task: (partial: PartialDownload) => Promise<T>): Promise<T> {
    return this.#claim(this.#lockOf(manifest.contentHash), async () => task(await this.#open(manifest)));
  }

  /** 本用户未完成的下载，一块都没下完的不算。 */
  async list(): Promise<PartialFile[]> {
    const incoming = await childDirectory(await this.#root(), INCOMING_DIRECTORY);
    const mine = incoming && (await childDirectory(incoming, this.#owner));
    const files: PartialFile[] = [];
    if (!mine) return files;
    for await (const [contentHash, handle] of mine.entries()) {
      if (handle.kind !== 'directory') continue;
      const download = await readDownload(handle as FileSystemDirectoryHandle);
      if (download && download.completed.length > 0) files.push({ contentHash, ...download });
    }
    return files;
  }

  /**
   * 删掉一个未完成的下载；本来就没有也算成功。
   *
   * @throws Error 它正在下载
   */
  remove(contentHash: string): Promise<void> {
    return this.#claim(this.#lockOf(contentHash), async () => removeDownload(await this.#directory(), contentHash));
  }

  async #open(manifest: P2PFileManifest): Promise<PartialDownload> {
    const parent = (): Promise<FileSystemDirectoryHandle> => this.#directory();
    const directory = await childDirectory(await parent(), manifest.contentHash);
    const shape = directory && (await readShape(directory));
    const chunks =
      shape?.size === manifest.size && shape.chunkSize === manifest.chunkSize ?
        await readChunks(directory as FileSystemDirectoryHandle)
      : new Map<number, FileSystemFileHandle>();
    const partial = new PartialDownload(manifest, parent, chunks);
    // 分块方式对不上的旧块指的是别的字节区间，不能混着用
    if (directory && chunks.size === 0) await partial.discard();
    return partial;
  }

  async #directory(): Promise<FileSystemDirectoryHandle> {
    const incoming = await (await this.#root()).getDirectoryHandle(INCOMING_DIRECTORY, { create: true });
    return incoming.getDirectoryHandle(this.#owner, { create: true });
  }

  #lockOf(contentHash: string): string {
    return `aiao-pool:download:${this.#owner}:${contentHash}`;
  }
}
