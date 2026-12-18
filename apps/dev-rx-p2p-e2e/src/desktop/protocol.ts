/** 用例进程与对端进程之间的 IPC 消息。 */
import type { P2PFileManifest } from '@aiao/rx-plugin-p2p';
import type { ChunkStall, DiskPullOptions, DiskPullReport } from '../shared/disk-pull.ts';
import type { FileSpec } from '../shared/fixtures.ts';

/** 用例发给对端进程的指令。连接按标识区分：监听端为每个连接标识单开一个端口，拨号端拨到那个端口。 */
export type PeerCommand =
  | { readonly method: 'listen'; readonly connectionId: string }
  | { readonly method: 'connect'; readonly port: number; readonly connectionId: string }
  | { readonly method: 'ready'; readonly connectionId: string }
  | {
      readonly method: 'hold';
      readonly files: readonly FileSpec[];
      readonly readDelayMs?: number;
      /** 供块时把这几块（按清单块号）各取反一次首字节：传输中注入的坏块，再被请求时照常供出。 */
      readonly corruptOnce?: readonly number[];
    }
  | { readonly method: 'hold-streamed'; readonly file: FileSpec; readonly stall?: ChunkStall }
  | { readonly method: 'pull'; readonly connectionId: string; readonly manifests: readonly P2PFileManifest[] }
  | {
      readonly method: 'start-disk-pull';
      readonly connectionIds: readonly string[];
      readonly manifest: P2PFileManifest;
      readonly options?: DiskPullOptions;
    }
  | { readonly method: 'wait-pulled-chunks'; readonly chunks: number }
  | { readonly method: 'finish-disk-pull' }
  | { readonly method: 'disk-state'; readonly contentHash: string }
  | { readonly method: 'probe'; readonly connectionId: string; readonly protocol: string }
  | { readonly method: 'gate-authorize' }
  | { readonly method: 'release-authorize' }
  | { readonly method: 'start-request'; readonly connectionId: string; readonly manifest: P2PFileManifest }
  | { readonly method: 'cancel-request' }
  | { readonly method: 'memory-start' }
  | { readonly method: 'memory-stop' }
  | { readonly method: 'serving-stats' }
  | { readonly method: 'stats' }
  | { readonly method: 'close' };

/** 拉取完成的一个文件：整文件 SHA-256 应等于清单的 `contentHash`。 */
export interface PulledFile {
  readonly contentHash: string;
  readonly digest: string;
  readonly size: number;
}

/** 对端进程的计数与状态。 */
export interface PeerStats {
  /** 供块端读本地文件区间的次数。 */
  readonly reads: number;
  /** files 协议授权钩子被调用的次数。 */
  readonly authorizeCalls: number;
  /** 建立过的 TLS 连接数。 */
  readonly connections: number;
  /** 落盘拉取写下的块数（各次拉取累计）。 */
  readonly pulledChunks: number;
  /** 各连接的会话状态。 */
  readonly states: Readonly<Record<string, string>>;
}

/** 接收端磁盘上某个内容的现状。 */
export interface DiskState {
  /** 传完并复核过、已从半成品改名为正式文件。 */
  readonly published: boolean;
  /** 半成品文件（`.part`）还在。 */
  readonly partial: boolean;
  /** 已落盘的块数。 */
  readonly storedChunks: number;
}

/** 供块端的计量（US-705 AC#8）。 */
export interface ServingStats {
  /** 已读出、尚未交给 socket（写缓冲满时含等 `drain` 的那段）的块最多几个。 */
  readonly maxServing: number;
  /** 帧交给 socket 那一刻 socket 写缓冲里排队待发的字节最多多少。 */
  readonly maxSocketQueued: number;
  /** socket 写缓冲的高水位：写入之后超过它，传输层就等 `drain` 再交下一帧。 */
  readonly writableHighWaterMark: number;
}

/** 每条指令的结果。 */
export interface PeerResults {
  readonly listen: { readonly port: number };
  readonly connect: { readonly connectionId: string };
  readonly ready: { readonly peer: string };
  readonly hold: { readonly manifests: readonly P2PFileManifest[] };
  readonly 'hold-streamed': { readonly manifest: P2PFileManifest };
  readonly pull: { readonly files: readonly PulledFile[] };
  readonly 'start-disk-pull': null;
  readonly 'wait-pulled-chunks': null;
  readonly 'finish-disk-pull': DiskPullReport;
  readonly 'disk-state': DiskState;
  readonly probe: { readonly code: string };
  readonly 'gate-authorize': null;
  readonly 'release-authorize': null;
  readonly 'start-request': null;
  readonly 'cancel-request': { readonly outcome: string };
  readonly 'memory-start': null;
  /** 强制回收之后的存活内存（JS 堆加 ArrayBuffer 底层存储）比开始时多出的峰值，MiB。 */
  readonly 'memory-stop': { readonly growthMiB: number };
  readonly 'serving-stats': ServingStats;
  readonly stats: PeerStats;
  readonly close: null;
}

/** 用例 → 对端进程。 */
export interface PeerRequest {
  readonly id: number;
  readonly command: PeerCommand;
}

/** 对端进程 → 用例：指令的结果。 */
export type PeerReply =
  | { readonly kind: 'reply'; readonly id: number; readonly result: unknown }
  | { readonly kind: 'reply'; readonly id: number; readonly error: string };

/** 对端进程 → 用例：主动通知。 */
export type PeerEvent =
  | { readonly kind: 'event'; readonly event: 'authorize-waiting' }
  | { readonly kind: 'event'; readonly event: 'authorize-cancelled' }
  | { readonly kind: 'event'; readonly event: 'session-closed'; readonly code: string };
