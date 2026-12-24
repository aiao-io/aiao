/**
 * 一次下载的进度：块图记下每块由哪个来源送达，校验没通过的送达单独计数。
 *
 * @remarks
 * 包里的 `onProgress` 只给计数，这里在来源外面再包一层：送达的字节先按清单校验，
 * 通过就记下来源，不通过计一次「坏块」——传输本身仍由 `downloadP2PFile` 校验、换源、隔离坏 peer。
 * 不经来源直接落盘的块来自服务器回退；同一块落盘两次只计一次字节。切到服务器之后落盘的块都记在服务器名下——
 * P2P 失败时还在路上的请求会在这之后才送达，送达记录不再说明落盘的是谁的字节。
 * 续传时上次留下的块先记在 {@link RESUMED_SOURCE} 名下，复核没通过的再退回「还没落盘」。
 */
import { describeChunk, verifyChunk, type P2PChunkSource, type P2PFileManifest } from '@aiao/rx-plugin-p2p';
import { chunkBytes, type PartialFile } from './partial-downloads';

/** 服务器回退送达的块在块图里的来源名。 */
export const SERVER_SOURCE = 'server';
/** 上次下载留在本机、这次接着用的块在块图里的来源名。 */
export const RESUMED_SOURCE = 'resumed';

/** 下载状态；`interrupted` 是上次打开页面时没下完、留在本机可以接着下载的。 */
export type TransferState = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

/** 页面上的一次下载。 */
export interface TransferView {
  readonly id: string;
  readonly contentHash: string;
  readonly fileName: string;
  readonly size: number;
  readonly state: TransferState;
  readonly route: 'p2p' | 'server';
  /** 已落盘的字节数；同一块重写只计一次。 */
  readonly bytes: number;
  /** 其中上次下载留下、这次没有重新传的字节数。 */
  readonly resumedBytes: number;
  /** 每块的来源；还没落盘的为 null。 */
  readonly chunks: readonly (string | null)[];
  /** 没通过校验的送达次数。 */
  readonly rejected: number;
  /** 参与这次下载的来源。 */
  readonly sources: readonly string[];
  readonly error: string | null;
  readonly startedAt: number;
  readonly finishedAt: number | null;
}

/** 下载进度。 */
export class TransferProgress {
  readonly #id: string;
  readonly #manifest: P2PFileManifest;
  readonly #sources: readonly string[];
  readonly #now: () => number;
  readonly #changed: () => void;
  readonly #startedAt: number;
  readonly #chunks: (string | null)[];
  readonly #deliveredBy = new Map<number, string>();
  #rejected = 0;
  #route: 'p2p' | 'server' = 'p2p';
  #state: TransferState = 'running';
  #error: string | null = null;
  #finishedAt: number | null = null;

  /**
   * @param sources - 参与下载的来源名
   * @param changed - 进度有变化时回调（页面据此节流刷新）
   */
  constructor(
    id: string,
    manifest: P2PFileManifest,
    sources: readonly string[],
    now: () => number,
    changed: () => void
  ) {
    this.#id = id;
    this.#manifest = manifest;
    this.#sources = sources;
    this.#now = now;
    this.#changed = changed;
    this.#startedAt = now();
    this.#chunks = manifest.chunkHashes.map(() => null);
  }

  /** 包一层来源：送达的块按清单校验，记下来源或计一次坏块。 */
  attribute(source: P2PChunkSource): P2PChunkSource {
    return {
      id: source.id,
      requestChunk: async (request, signal) => {
        const bytes = await source.requestChunk(request, signal);
        const index = request.offset / this.#manifest.chunkSize;
        if (await verifyChunk(bytes, describeChunk(this.#manifest, index))) this.#deliveredBy.set(index, source.id);
        else this.#rejected += 1;
        this.#changed();
        return bytes;
      }
    };
  }

  /** 接着上次下载：此刻在本机的正是这些块；再次调用以最后一次为准。 */
  resumed(indexes: Iterable<number>): void {
    this.#chunks.fill(null);
    for (const index of indexes) this.#chunks[index] = RESUMED_SOURCE;
    this.#changed();
  }

  /** 本机的一块没通过复核：退回还没落盘。 */
  lost(index: number): void {
    this.#chunks[index] = null;
    this.#changed();
  }

  /** 一块已落盘。 */
  written(index: number): void {
    this.#chunks[index] = this.#route === 'server' ? SERVER_SOURCE : (this.#deliveredBy.get(index) ?? SERVER_SOURCE);
    this.#changed();
  }

  /** 下载改走另一条路；要在服务器回退写第一块之前调用。 */
  switchRoute(route: 'p2p' | 'server'): void {
    if (route === this.#route) return;
    this.#route = route;
    this.#changed();
  }

  /** 下载结束。 */
  finish(state: Exclude<TransferState, 'running' | 'interrupted'>, error: string | null = null): void {
    this.#state = state;
    this.#error = error;
    this.#finishedAt = this.#now();
    this.#changed();
  }

  /** 当前快照。 */
  view(): TransferView {
    return {
      id: this.#id,
      contentHash: this.#manifest.contentHash,
      fileName: this.#manifest.fileName,
      size: this.#manifest.size,
      state: this.#state,
      route: this.#route,
      bytes: this.#bytesFrom(source => source !== null),
      resumedBytes: this.#bytesFrom(source => source === RESUMED_SOURCE),
      chunks: [...this.#chunks],
      rejected: this.#rejected,
      sources: this.#sources,
      error: this.#error,
      startedAt: this.#startedAt,
      finishedAt: this.#finishedAt
    };
  }

  /** 来源满足条件的块一共多少字节。 */
  #bytesFrom(matches: (source: string | null) => boolean): number {
    return chunkBytes(
      this.#manifest,
      this.#chunks.flatMap((source, index) => (matches(source) ? [index] : []))
    );
  }
}

/** 留在本机的一个未完成的下载在传输列表里的样子：还没开始续传，块都来自上一次。 */
export const interruptedView = (partial: PartialFile): TransferView => {
  const { contentHash, fileName, size, chunkSize, completed } = partial;
  const chunks = Array.from<string | null>({ length: Math.ceil(size / chunkSize) }).fill(null);
  for (const index of completed) chunks[index] = RESUMED_SOURCE;
  const bytes = chunkBytes(partial, completed);
  return {
    id: `interrupted:${contentHash}`,
    contentHash,
    fileName,
    size,
    state: 'interrupted',
    route: 'p2p',
    bytes,
    resumedBytes: bytes,
    chunks,
    rejected: 0,
    sources: [],
    error: null,
    startedAt: 0,
    finishedAt: 0
  };
};
