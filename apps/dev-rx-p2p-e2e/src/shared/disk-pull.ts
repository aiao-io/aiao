/**
 * 落盘拉取（US-705）在浏览器与桌面两套夹具之间共用的选项、报告与计量；不依赖 Node 或浏览器 API。
 *
 * @remarks
 * 夹具扮演宿主：块写进接收端的块存储（浏览器是 IndexedDB，桌面是磁盘上的半成品文件），传完并整文件复核之后才登记发布；
 * 取消与写失败清掉已落盘的块（没有半份文件留下），对端掉线之类的传输失败留着它们供续传。
 */
import type { P2PChunkSource } from '@aiao/rx-plugin-p2p';

/** 供块时让某一块晚到：它后面的块先到，接收端要么等它、要么把后面的块堆在手里。 */
export interface ChunkStall {
  /** 清单块号。 */
  readonly chunk: number;
  /** 第一次被要时晚多少毫秒读出。 */
  readonly ms: number;
}

/** 落盘拉取的选项。 */
export interface DiskPullOptions {
  /** 每块落盘前停多少毫秒：受控的慢接收端。 */
  readonly writeDelayMs?: number;
  /** 落盘到这一块（清单块号）时报写失败。 */
  readonly failWriteAt?: number;
  /** 落盘这么多块之后取消。 */
  readonly cancelAfterChunks?: number;
  /** 续传：块存储里已落盘的块先按清单复核，只拉其余的块。 */
  readonly resume?: boolean;
  /** 同时在途的块请求数，1～8。 */
  readonly concurrency?: number;
}

/** 落盘拉取的结局与接收端的计量。 */
export interface DiskPullReport {
  readonly outcome: 'done' | 'cancelled' | 'failed';
  /** 失败或取消的原因（连同原因链）。 */
  readonly error: string | null;
  /** 已发布文件逐块读盘算出的 SHA-256；没有发布时为 `null`。 */
  readonly digest: string | null;
  /** 送达过有效块的来源，按首次送达排序；没有完成时为 `null`。 */
  readonly sourcesUsed: readonly string[] | null;
  /** 这次续传前块存储里已有的块数。 */
  readonly resumedFrom: number;
  /** 这次实际拉取并落盘的块数。 */
  readonly fetchedChunks: number;
  /** 接收端同时持有的块最多几个：已请求、尚未落盘（在途或等着按序写入）。 */
  readonly maxHeldChunks: number;
  /** 同时在途的块请求最多几个。 */
  readonly maxInFlight: number;
  /** 从开始拉取到结束的毫秒数，只作报告。 */
  readonly elapsedMs: number;
}

/** 接收端持有的块：已请求、尚未落盘（在途，或到了却等着按序写入）。 */
export class HeldChunks {
  readonly #held = new Set<number>();
  #inFlight = 0;
  /** 同时持有的块最多几个。 */
  maxHeld = 0;
  /** 同时在途的请求最多几个。 */
  maxInFlight = 0;

  /** 向来源要了这一块。 */
  requested(index: number): void {
    this.#held.add(index);
    this.#inFlight += 1;
    this.maxHeld = Math.max(this.maxHeld, this.#held.size);
    this.maxInFlight = Math.max(this.maxInFlight, this.#inFlight);
  }

  /** 来源答复了一个请求（成功或失败）。 */
  answered(): void {
    this.#inFlight -= 1;
  }

  /** 这一块已落盘，不再持有。 */
  written(index: number): void {
    this.#held.delete(index);
  }
}

/** 在来源外面量接收端持有的块：请求发出即持有，落盘才放下。 */
export const metered = (source: P2PChunkSource, chunkSize: number, held: HeldChunks): P2PChunkSource => ({
  id: source.id,
  requestChunk: async (request, signal) => {
    held.requested(request.offset / chunkSize);
    try {
      return await source.requestChunk(request, signal);
    } finally {
      held.answered();
    }
  }
});

/** 错误连同原因链的消息。 */
export const messageChain = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  return error.cause === undefined ? error.message : `${error.message}: ${messageChain(error.cause)}`;
};
