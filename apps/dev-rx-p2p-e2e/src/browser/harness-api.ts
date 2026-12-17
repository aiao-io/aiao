/** 浏览器夹具页暴露给用例的 API；用例经 `page.evaluate` 调用 `window.p2pHarness`。 */
import type { P2PFileManifest } from '@aiao/rx-plugin-p2p';
import type { FileSpec, PeerName } from '../shared/fixtures.ts';

/** 夹具页的端口。 */
export const HARNESS_PORT = 4371;

/** 夹具里多声明的协议：只有开了 `probe` 的一端支持它。 */
export const PROBE_PROTOCOL = 'acceptance.probe';

/** 一个上下文的配置。 */
export interface HarnessOptions {
  /** 本上下文扮演的设备。 */
  readonly name: PeerName;
  /** 多声明 {@link PROBE_PROTOCOL}。 */
  readonly probe?: boolean;
  /** 心跳间隔（毫秒）。 */
  readonly heartbeatIntervalMs?: number;
  /** 心跳超时（毫秒）。 */
  readonly heartbeatTimeoutMs?: number;
  /** files 协议拒绝授权的内容哈希。 */
  readonly denied?: readonly string[];
  /** 供块时把每块的首字节取反：持续发坏块的对端。 */
  readonly corrupt?: boolean;
  /** 供块时把这几块（按清单块号）各取反一次首字节：传输中注入的坏块，再被请求时照常供出。 */
  readonly corruptOnce?: readonly number[];
}

/** 拉取完成的一个文件：整文件 SHA-256 应等于清单的 `contentHash`。 */
export interface PulledFile {
  readonly contentHash: string;
  readonly digest: string;
  readonly size: number;
}

/** 多源拉取的结果：`sourcesUsed` 是送达过有效块的连接，按首次送达排序。 */
export interface MultiSourcePull extends PulledFile {
  readonly sourcesUsed: readonly string[];
}

/** 续传的结果：`resumedFrom` 是续传前已落盘的块数，`fetchedChunks` 是这次实际拉取并落盘的块数。 */
export interface ResumedPull extends PulledFile {
  readonly resumedFrom: number;
  readonly fetchedChunks: number;
}

/**
 * 拉进本上下文块存储的选项（US-705 AC#8）：块存储在 IndexedDB 里，块按「内容哈希 + 块号」落盘，
 * 传完复核之后才登记为已发布；取消与写失败清掉已落盘的块，对端掉线时留着供续传。
 */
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

/** 供块时让某一块晚到：它后面的块先到，接收端要么等它、要么把后面的块堆在手里。 */
export interface ChunkStall {
  /** 清单块号。 */
  readonly chunk: number;
  /** 第一次被要时晚多少毫秒读出。 */
  readonly ms: number;
}

/** 落盘拉取的结局与接收端的计量。 */
export interface DiskPullReport {
  readonly outcome: 'done' | 'cancelled' | 'failed';
  /** 失败或取消的原因（连同原因链）。 */
  readonly error: string | null;
  /** 已发布文件逐块读盘算出的 SHA-256；没有发布时为 `null`。 */
  readonly digest: string | null;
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

/** 块存储里某个内容的现状。 */
export interface DiskState {
  /** 已登记为发布（传完并复核过）。 */
  readonly published: boolean;
  /** 已落盘的块数。 */
  readonly storedChunks: number;
}

/** 供块端的计量（US-705 AC#8）。 */
export interface ServingStats {
  /** 已读出、尚未交给 DataChannel 的块最多几个。 */
  readonly maxServing: number;
  /** 交出应答帧之后 DataChannel 里排队待发的字节最多多少。 */
  readonly maxChannelBuffered: number;
}

/** 一次请求的结果。 */
export type RequestOutcome =
  { readonly ok: true } | { readonly ok: false; readonly code: string; readonly message: string };

/** 会话的结束原因。 */
export interface ClosedOutcome {
  readonly code: string;
  readonly peerReason: string | null;
  readonly message: string;
}

/** 会话就绪与否。 */
export type ReadyOutcome = { readonly ok: true; readonly peer: string } | ({ readonly ok: false } & ClosedOutcome);

/** 本端发出的一帧的摘要，按交给 DataChannel 的先后排列。 */
export interface TraceEntry {
  readonly kind: string;
  readonly id: number | null;
  readonly payloadBytes: number;
  readonly result: string | null;
}

/** 上下文的计数与状态。 */
export interface HarnessStats {
  /** 供块端读本地文件区间的次数。 */
  readonly reads: number;
  /** files 协议授权钩子被调用的次数。 */
  readonly authorizeCalls: number;
  /** 本端创建的 SDP offer 数。 */
  readonly offers: number;
  /** 本端创建的 SDP answer 数。 */
  readonly answers: number;
  /** 拉取已落盘的块数。 */
  readonly pulledChunks: number;
  /** {@link PROBE_PROTOCOL} 处理函数被调用的次数。 */
  readonly probes: number;
  /** 会话登记处当前保留的会话（按连接标识）。 */
  readonly sessions: readonly string[];
  /** 各连接的会话状态。 */
  readonly states: Readonly<Record<string, string>>;
}

/** `window.p2pHarness`。 */
export interface Harness {
  configure(options: HarnessOptions): void;
  /** 发起一条连接，返回整份 offer；`credential` 缺省为本端合法的凭据。 */
  createOffer(connectionId: string, credential?: string): Promise<string>;
  /** 响应一条连接，返回整份 answer。 */
  acceptOffer(connectionId: string, offer: string): Promise<string>;
  acceptAnswer(connectionId: string, answer: string): Promise<void>;
  ready(connectionId: string): Promise<ReadyOutcome>;
  closed(connectionId: string): Promise<ClosedOutcome>;
  hold(files: readonly FileSpec[], readDelayMs?: number): Promise<readonly P2PFileManifest[]>;
  /**
   * 大文件：内容按种子随取随算，供块时不把整份文件放进内存，只登记清单。
   * `stall` 让其中一块（清单块号）第一次被要时晚这么多毫秒才读出。
   */
  holdStreamed(file: FileSpec, stall?: ChunkStall): Promise<P2PFileManifest>;
  /** 开始拉进本上下文的块存储（见 {@link DiskPullOptions}），用 {@link Harness.finishDiskPull} 取结局。 */
  startDiskPull(connectionId: string, manifest: P2PFileManifest, options?: DiskPullOptions): void;
  finishDiskPull(): Promise<DiskPullReport>;
  diskState(contentHash: string): Promise<DiskState>;
  servingStats(): ServingStats;
  pull(
    connectionId: string,
    manifests: readonly P2PFileManifest[],
    concurrency?: number
  ): Promise<readonly PulledFile[]>;
  /** 同时从几条会话拉同一个文件，每条会话是一个来源，来源名取连接标识。 */
  pullFrom(connectionIds: readonly string[], manifest: P2PFileManifest): Promise<MultiSourcePull>;
  /** 续传：上次 `pull` / `startPull` 已落盘的块先按清单复核，只拉没落盘的块。 */
  resumePull(connectionId: string, manifest: P2PFileManifest): Promise<ResumedPull>;
  /** 开始拉取但不等完成；用 {@link Harness.finishPull} 取结果。 */
  startPull(connectionId: string, manifests: readonly P2PFileManifest[], concurrency?: number): void;
  /** 等到拉取已落盘至少 `chunks` 个块。 */
  waitPulledChunks(chunks: number): Promise<void>;
  finishPull(): Promise<readonly PulledFile[]>;
  requestChunk(connectionId: string, manifest: P2PFileManifest): Promise<RequestOutcome>;
  probe(connectionId: string, protocol: string): Promise<RequestOutcome>;
  gateAuthorize(): void;
  /** 等到有一个授权调用停在闸门上。 */
  authorizeWaiting(): Promise<void>;
  /** 等到停在闸门上的请求收到对端的取消。 */
  authorizeCancelled(): Promise<void>;
  releaseAuthorize(): void;
  /** 关上发送闸：会话交给 DataChannel 的下一帧停在闸口，其后的帧留在会话自己的发送队列里。 */
  gateSends(): void;
  releaseSends(): void;
  startRequest(connectionId: string, manifest: P2PFileManifest): void;
  cancelRequest(): Promise<string>;
  stats(): HarnessStats;
  trace(connectionId: string): readonly TraceEntry[];
}

declare global {
  interface Window {
    p2pHarness: Harness;
  }
}
