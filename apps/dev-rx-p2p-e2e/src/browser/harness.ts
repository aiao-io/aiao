/**
 * 浏览器验收夹具：每个浏览器上下文里一份，经真实的 WebRTC DataChannel 与另一个上下文建立 P2P 会话。
 *
 * @remarks
 * 用例经 `page.evaluate` 驱动（API 见 `harness-api.ts`），自己不做断言。SDP 由用例在两个上下文之间搬运，
 * 不经信令服务器，也不做 trickle ICE：等候选收集完再交出整份描述。发出的每一帧都记进 trace，
 * 供「控制帧先于批量帧」的验收按交给 DataChannel 的先后核对。
 */
import { createSha256 } from '@aiao/rx';
import {
  createP2PFileManifest,
  createP2PFilesProtocol,
  createP2PFilesSource,
  createWebRTCTransport,
  decodeP2PFrame,
  digestSha256Hex,
  openP2PSession,
  P2PRequestError,
  P2PSessionClosedError,
  P2PSessionRegistry,
  transferP2PFile,
  type P2PByteTransport,
  type P2PChunkSource,
  type P2PFileManifest,
  type P2PFilesAuthorizeContext,
  type P2PLocalContent,
  type P2PPeerSession,
  type P2PProtocol,
  type P2PSessionRole
} from '@aiao/rx-plugin-p2p';
import {
  credentialFor,
  patterned,
  patternedRange,
  PEERS,
  verifyCredential,
  type FileSpec
} from '../shared/fixtures.ts';
import {
  PROBE_PROTOCOL,
  type ChunkStall,
  type ClosedOutcome,
  type DiskPullOptions,
  type DiskPullReport,
  type DiskState,
  type Harness,
  type HarnessOptions,
  type MultiSourcePull,
  type PulledFile,
  type ReadyOutcome,
  type RequestOutcome,
  type ResumedPull,
  type TraceEntry
} from './harness-api.ts';

interface HeldFile {
  readonly manifest: P2PFileManifest;
  /** 取 `[offset, offset + size)` 的字节，返回的是新数组（注入坏块时可以就地改）。 */
  readonly read: (offset: number, size: number) => Uint8Array;
}

/** 拉取中的文件：落盘的字节与已落盘的块号，续传从这里接着拉。 */
interface PartialFile {
  readonly bytes: Uint8Array;
  readonly written: Set<number>;
}

interface Connection {
  readonly pc: RTCPeerConnection;
  readonly trace: TraceEntry[];
  readonly session: Promise<P2PPeerSession>;
  readonly settleSession: (session: P2PPeerSession) => void;
  current?: P2PPeerSession;
}

let options: HarnessOptions = { name: 'alice' };
const connections = new Map<string, Connection>();
const registry = new P2PSessionRegistry();
const held = new Map<string, HeldFile>();
const partials = new Map<string, PartialFile>();
/** 还没发生的晚到（按内容哈希）：每个文件一次。 */
const stalls = new Map<string, ChunkStall>();
/** 还没注入的坏块（块号）：每块只坏一次。 */
let corruptions = new Set<number>();
const counters = { reads: 0, authorizeCalls: 0, offers: 0, answers: 0, pulledChunks: 0, probes: 0 };
let readDelayMs = 0;
/** 发送闸：关着时，会话交给 DataChannel 的下一帧停在闸口，其后的帧留在会话自己的发送队列里。 */
let sendGate: Promise<void> | undefined;
let openSendGate: (() => void) | undefined;
let gate: Promise<void> | undefined;
let openGate: (() => void) | undefined;
let pendingRequest: { readonly controller: AbortController; readonly outcome: Promise<string> } | undefined;
let pendingPull: Promise<readonly PulledFile[]> | undefined;
let pendingDiskPull: Promise<DiskPullReport> | undefined;
/** 供块端已读出、尚未交给 DataChannel 的块数，及其与 DataChannel 排队字节的峰值（US-705 AC#8）。 */
let serving = 0;
const servingPeaks = { maxServing: 0, maxChannelBuffered: 0 };
let chunkWaiters: Array<{ readonly chunks: number; readonly resolve: () => void }> = [];

/** 发生过一次就一直算发生过：等待者早于或晚于事件注册都能兑现。 */
class Latch {
  #hits = 0;
  #waiters: Array<() => void> = [];

  hit(): void {
    this.#hits += 1;
    for (const notify of this.#waiters.splice(0)) notify();
  }

  wait(): Promise<void> {
    if (this.#hits > 0) return Promise.resolve();
    return new Promise<void>(resolve => this.#waiters.push(resolve));
  }

  reset(): void {
    this.#hits = 0;
    this.#waiters = [];
  }
}

/** 有授权调用停在闸门上。 */
const gateReached = new Latch();
/** 停在闸门上的请求收到了对端的取消。 */
const gateCancelled = new Latch();

const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const lookup = (contentHash: string): P2PLocalContent | undefined => {
  const file = held.get(contentHash);
  if (!file) return undefined;
  return {
    manifest: file.manifest,
    readRange: async (offset, size) => {
      counters.reads += 1;
      serving += 1;
      servingPeaks.maxServing = Math.max(servingPeaks.maxServing, serving);
      // 不设延迟时不经过定时器：应答在收到请求的同一轮微任务里入队，先后完全由请求顺序决定。
      if (readDelayMs > 0) await delay(readDelayMs);
      const index = Math.floor(offset / file.manifest.chunkSize);
      const stall = stalls.get(contentHash);
      if (stall?.chunk === index) {
        stalls.delete(contentHash);
        await delay(stall.ms);
      }
      const bytes = file.read(offset, size);
      const injected = corruptions.delete(index);
      if ((options.corrupt || injected) && bytes.byteLength > 0) bytes[0] = (bytes[0] as number) ^ 0xff;
      return bytes;
    }
  };
};

const authorize = async ({ contentHash, signal }: P2PFilesAuthorizeContext): Promise<void> => {
  counters.authorizeCalls += 1;
  if (options.denied?.includes(contentHash)) throw new Error('content is not shared with this peer');
  if (!gate) return;
  signal.addEventListener('abort', () => gateCancelled.hit(), { once: true });
  gateReached.hit();
  await gate;
};

const PROBE: P2PProtocol = {
  name: PROBE_PROTOCOL,
  version: 1,
  handle: () => {
    counters.probes += 1;
    return { result: 'pong' };
  }
};

const protocols = (): readonly P2PProtocol[] => [
  createP2PFilesProtocol({ contents: lookup, authorize }),
  ...(options.probe ? [PROBE] : [])
];

const summarize = (bytes: Uint8Array): TraceEntry => {
  const frame = decodeP2PFrame(bytes);
  if (frame?.kind === 'response') {
    const result = typeof frame.result === 'string' ? frame.result : null;
    return { kind: 'response', id: frame.id, payloadBytes: frame.payload.byteLength, result };
  }
  const id = frame && 'id' in frame ? frame.id : null;
  return { kind: frame?.kind ?? 'unknown', id, payloadBytes: 0, result: null };
};

/**
 * 记下每一帧交给 DataChannel 的先后；发送闸关着时先停在闸口。带数据的应答交出之后，
 * 供块端少持有一块，并记下 DataChannel 此刻排队待发的字节。
 */
const recording = (transport: P2PByteTransport, trace: TraceEntry[], channel: RTCDataChannel): P2PByteTransport => ({
  send: async frame => {
    await sendGate;
    const entry = summarize(frame);
    trace.push(entry);
    await transport.send(frame);
    if (entry.kind !== 'response' || entry.payloadBytes === 0) return;
    serving -= 1;
    servingPeaks.maxChannelBuffered = Math.max(servingPeaks.maxChannelBuffered, channel.bufferedAmount);
  },
  receive: signal => transport.receive(signal),
  close: () => transport.close()
});

const connectionOf = (connectionId: string, pc: RTCPeerConnection): Connection => {
  let settleSession!: (session: P2PPeerSession) => void;
  const session = new Promise<P2PPeerSession>(resolve => (settleSession = resolve));
  const connection = { pc, trace: [], session, settleSession };
  connections.set(connectionId, connection);
  return connection;
};

const existing = (connectionId: string): Connection => {
  const connection = connections.get(connectionId);
  if (!connection) throw new Error(`unknown connection ${connectionId}`);
  return connection;
};

const openSession = (
  connectionId: string,
  connection: Connection,
  channel: RTCDataChannel,
  role: P2PSessionRole,
  credential?: string
): void => {
  const local = PEERS[options.name];
  const session = openP2PSession({
    transport: recording(createWebRTCTransport(channel), connection.trace, channel),
    role,
    connectionId,
    local,
    credential: credential ?? credentialFor(local, connectionId),
    authenticate: verifyCredential,
    protocols: protocols(),
    helloTimeoutMs: 30_000,
    heartbeatIntervalMs: options.heartbeatIntervalMs,
    heartbeatTimeoutMs: options.heartbeatTimeoutMs
  });
  void registry.add(session).catch(() => undefined);
  connection.current = session;
  connection.settleSession(session);
};

/** 等候选收集完：不做 trickle ICE，整份描述一次交给对端。 */
const iceGathered = (pc: RTCPeerConnection): Promise<void> =>
  new Promise(resolve => {
    const check = (): void => {
      if (pc.iceGatheringState !== 'complete') return;
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });

const localDescriptionOf = async (pc: RTCPeerConnection): Promise<string> => {
  await iceGathered(pc);
  return JSON.stringify(pc.localDescription);
};

const notifyChunkWaiters = (): void => {
  const reached = chunkWaiters.filter(waiter => waiter.chunks <= counters.pulledChunks);
  chunkWaiters = chunkWaiters.filter(waiter => waiter.chunks > counters.pulledChunks);
  for (const waiter of reached) waiter.resolve();
};

const outcomeOf = (error: unknown): ClosedOutcome =>
  error instanceof P2PSessionClosedError ?
    { code: error.code, peerReason: error.peerReason ?? null, message: error.message }
  : { code: 'error', peerReason: null, message: messageOf(error) };

const requestOutcomeOf = (error: unknown): RequestOutcome => ({
  ok: false,
  code: error instanceof P2PRequestError || error instanceof P2PSessionClosedError ? error.code : 'error',
  message: messageOf(error)
});

const emptyPartial = (manifest: P2PFileManifest): PartialFile => ({
  bytes: new Uint8Array(manifest.size),
  written: new Set()
});

/** 落盘一个已校验的块，记下块号供续传。 */
const writeTo =
  (partial: PartialFile, manifest: P2PFileManifest) =>
  async (index: number, chunk: Uint8Array): Promise<void> => {
    partial.bytes.set(chunk, index * manifest.chunkSize);
    partial.written.add(index);
    counters.pulledChunks += 1;
    notifyChunkWaiters();
  };

const pullOne = async (
  session: P2PPeerSession,
  manifest: P2PFileManifest,
  concurrency?: number
): Promise<PulledFile> => {
  const partial = emptyPartial(manifest);
  partials.set(manifest.contentHash, partial);
  await transferP2PFile({
    manifest,
    sources: [createP2PFilesSource(session, 'peer')],
    concurrency,
    writeChunk: writeTo(partial, manifest)
  });
  return { contentHash: manifest.contentHash, digest: await digestSha256Hex(partial.bytes), size: manifest.size };
};

const resumePull = async (connectionId: string, manifest: P2PFileManifest): Promise<ResumedPull> => {
  const partial = partials.get(manifest.contentHash);
  if (!partial) throw new Error(`no earlier pull of ${manifest.contentHash} to resume`);
  const session = await existing(connectionId).session;
  const resumedFrom = partial.written.size;
  const write = writeTo(partial, manifest);
  let fetchedChunks = 0;
  await transferP2PFile({
    manifest,
    sources: [createP2PFilesSource(session, 'peer')],
    completedChunks: [...partial.written],
    readChunk: async index =>
      partial.bytes.slice(index * manifest.chunkSize, Math.min(manifest.size, (index + 1) * manifest.chunkSize)),
    writeChunk: async (index, chunk) => {
      fetchedChunks += 1;
      await write(index, chunk);
    }
  });
  return {
    contentHash: manifest.contentHash,
    digest: await digestSha256Hex(partial.bytes),
    size: manifest.size,
    resumedFrom,
    fetchedChunks
  };
};

const pullFrom = async (connectionIds: readonly string[], manifest: P2PFileManifest): Promise<MultiSourcePull> => {
  const sessions = await Promise.all(connectionIds.map(connectionId => existing(connectionId).session));
  const partial = emptyPartial(manifest);
  const { sourcesUsed } = await transferP2PFile({
    manifest,
    sources: sessions.map((session, index) => createP2PFilesSource(session, connectionIds[index] as string)),
    writeChunk: writeTo(partial, manifest)
  });
  return {
    contentHash: manifest.contentHash,
    digest: await digestSha256Hex(partial.bytes),
    size: manifest.size,
    sourcesUsed
  };
};

const pullAll = async (
  connectionId: string,
  manifests: readonly P2PFileManifest[],
  concurrency?: number
): Promise<readonly PulledFile[]> => {
  const session = await existing(connectionId).session;
  return Promise.all(manifests.map(manifest => pullOne(session, manifest, concurrency)));
};

/** 错误连同原因链的消息。 */
const messageChain = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  return error.cause === undefined ? error.message : `${error.message}: ${messageChain(error.cause)}`;
};

/**
 * 接收端的块存储（US-705 AC#8）：IndexedDB 里按 `[内容哈希, 块号]` 存块，写入即可读回，续传与传完复核都从这里读；
 * `published` 登记传完并复核过的内容。
 */
const DISK_DB = 'p2p-acceptance-disk';
const CHUNKS = 'chunks';
const PUBLISHED = 'published';
let disk: Promise<IDBDatabase> | undefined;

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });

const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.addEventListener('complete', () => resolve());
    transaction.addEventListener('error', () => reject(transaction.error));
    transaction.addEventListener('abort', () => reject(transaction.error));
  });

const openDisk = (): Promise<IDBDatabase> => {
  disk ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DISK_DB, 1);
    request.addEventListener('upgradeneeded', () => {
      request.result.createObjectStore(CHUNKS);
      request.result.createObjectStore(PUBLISHED);
    });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
  return disk;
};

/** 一个内容的全部块。 */
const chunksOf = (contentHash: string): IDBKeyRange =>
  IDBKeyRange.bound([contentHash, 0], [contentHash, Number.MAX_SAFE_INTEGER]);

const writeStored = async (contentHash: string, index: number, bytes: Uint8Array): Promise<void> => {
  const transaction = (await openDisk()).transaction(CHUNKS, 'readwrite', { durability: 'relaxed' });
  transaction.objectStore(CHUNKS).put(bytes, [contentHash, index]);
  await committed(transaction);
};

const readStored = async (contentHash: string, index: number): Promise<Uint8Array> => {
  const bytes: unknown = await settled(
    (await openDisk()).transaction(CHUNKS).objectStore(CHUNKS).get([contentHash, index])
  );
  if (!(bytes instanceof Uint8Array)) throw new Error(`chunk ${index} of ${contentHash} is not stored`);
  return bytes;
};

const storedIndexes = async (contentHash: string): Promise<number[]> => {
  const keys = await settled(
    (await openDisk()).transaction(CHUNKS).objectStore(CHUNKS).getAllKeys(chunksOf(contentHash))
  );
  return keys.map(key => (key as [string, number])[1]);
};

const writeDisk = async (store: string, change: (target: IDBObjectStore) => void): Promise<void> => {
  const transaction = (await openDisk()).transaction(store, 'readwrite');
  change(transaction.objectStore(store));
  await committed(transaction);
};

const readDiskState = async (contentHash: string): Promise<DiskState> => {
  const database = await openDisk();
  const [published, storedChunks] = await Promise.all([
    settled(database.transaction(PUBLISHED).objectStore(PUBLISHED).get(contentHash)),
    settled(database.transaction(CHUNKS).objectStore(CHUNKS).count(chunksOf(contentHash)))
  ]);
  return { published: published === true, storedChunks };
};

/** 已发布的文件逐块读盘算 SHA-256，不把整份文件读进内存。 */
const storedDigest = async (manifest: P2PFileManifest): Promise<string> => {
  const hash = createSha256();
  for (let index = 0; index < manifest.chunkHashes.length; index += 1) {
    hash.update(await readStored(manifest.contentHash, index));
  }
  return hash.digestHex();
};

/** 接收端持有的块：已请求、尚未落盘（在途，或到了却等着按序写入）。 */
class HeldChunks {
  readonly #held = new Set<number>();
  #inFlight = 0;
  maxHeld = 0;
  maxInFlight = 0;

  requested(index: number): void {
    this.#held.add(index);
    this.#inFlight += 1;
    this.maxHeld = Math.max(this.maxHeld, this.#held.size);
    this.maxInFlight = Math.max(this.maxInFlight, this.#inFlight);
  }

  answered(): void {
    this.#inFlight -= 1;
  }

  written(index: number): void {
    this.#held.delete(index);
  }
}

/** 在来源外面量接收端持有的块：请求发出即持有，落盘才放下。 */
const metered = (source: P2PChunkSource, chunkSize: number, held: HeldChunks): P2PChunkSource => ({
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

/**
 * 拉进块存储：传完、整文件复核通过才登记发布；取消与写失败清掉已落盘的块（没有半份文件留下），
 * 对端掉线之类的传输失败留着它们供续传。
 */
const runDiskPull = async (
  connectionId: string,
  manifest: P2PFileManifest,
  pull: DiskPullOptions
): Promise<DiskPullReport> => {
  const session = await existing(connectionId).session;
  const { contentHash, chunkSize } = manifest;
  const completed = pull.resume ? await storedIndexes(contentHash) : [];
  if (!pull.resume) await writeDisk(CHUNKS, store => store.delete(chunksOf(contentHash)));
  const held = new HeldChunks();
  const controller = new AbortController();
  const started = performance.now();
  let fetchedChunks = 0;
  let writeFailed = false;
  const writeChunk = async (index: number, bytes: Uint8Array): Promise<void> => {
    if (pull.writeDelayMs) await delay(pull.writeDelayMs);
    if (index === pull.failWriteAt) {
      writeFailed = true;
      throw new Error(`injected write failure at chunk ${index}`);
    }
    await writeStored(contentHash, index, bytes);
    held.written(index);
    fetchedChunks += 1;
    counters.pulledChunks += 1;
    notifyChunkWaiters();
    if (fetchedChunks === pull.cancelAfterChunks) controller.abort(new Error('cancelled by the acceptance test'));
  };
  const report = (outcome: DiskPullReport['outcome'], error: string | null, digest: string | null) => ({
    outcome,
    error,
    digest,
    resumedFrom: completed.length,
    fetchedChunks,
    maxHeldChunks: held.maxHeld,
    maxInFlight: held.maxInFlight,
    elapsedMs: Math.round(performance.now() - started)
  });
  try {
    await transferP2PFile({
      manifest,
      sources: [metered(createP2PFilesSource(session, 'peer'), chunkSize, held)],
      concurrency: pull.concurrency,
      signal: controller.signal,
      writeChunk,
      ...(pull.resume ? { completedChunks: completed, readChunk: index => readStored(contentHash, index) } : {})
    });
    await writeDisk(PUBLISHED, store => store.put(true, contentHash));
    return report('done', null, await storedDigest(manifest));
  } catch (error) {
    const cancelled = controller.signal.aborted;
    if (cancelled || writeFailed) await writeDisk(CHUNKS, store => store.delete(chunksOf(contentHash)));
    return report(cancelled ? 'cancelled' : 'failed', messageChain(error), null);
  }
};

const harness: Harness = {
  configure(next) {
    options = next;
    corruptions = new Set(next.corruptOnce);
  },
  async createOffer(connectionId, credential) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    const connection = connectionOf(connectionId, pc);
    openSession(connectionId, connection, pc.createDataChannel('p2p', { ordered: true }), 'initiator', credential);
    await pc.setLocalDescription(await pc.createOffer());
    counters.offers += 1;
    return localDescriptionOf(pc);
  },
  async acceptOffer(connectionId, offer) {
    const pc = new RTCPeerConnection({ iceServers: [] });
    const connection = connectionOf(connectionId, pc);
    pc.addEventListener('datachannel', event => openSession(connectionId, connection, event.channel, 'responder'), {
      once: true
    });
    await pc.setRemoteDescription(JSON.parse(offer) as RTCSessionDescriptionInit);
    await pc.setLocalDescription(await pc.createAnswer());
    counters.answers += 1;
    return localDescriptionOf(pc);
  },
  async acceptAnswer(connectionId, answer) {
    await existing(connectionId).pc.setRemoteDescription(JSON.parse(answer) as RTCSessionDescriptionInit);
  },
  async ready(connectionId): Promise<ReadyOutcome> {
    const session = await existing(connectionId).session;
    try {
      const peer = await session.ready;
      return { ok: true, peer: peer.principal.principal };
    } catch (error) {
      return { ok: false, ...outcomeOf(error) };
    }
  },
  async closed(connectionId) {
    const session = await existing(connectionId).session;
    return outcomeOf(await session.closed);
  },
  async hold(files: readonly FileSpec[], delayMs = 0) {
    readDelayMs = delayMs;
    const manifests: P2PFileManifest[] = [];
    for (const spec of files) {
      const bytes = patterned(spec.size, spec.seed);
      const manifest = await createP2PFileManifest({
        fileName: `file-${spec.seed}.bin`,
        size: spec.size,
        chunkSize: spec.chunkSize,
        readChunk: async (offset, size) => bytes.slice(offset, offset + size)
      });
      held.set(manifest.contentHash, { manifest, read: (offset, size) => bytes.slice(offset, offset + size) });
      manifests.push(manifest);
    }
    return manifests;
  },
  async holdStreamed(spec, stall) {
    const read = (offset: number, size: number): Uint8Array => patternedRange(offset, size, spec.seed);
    const manifest = await createP2PFileManifest({
      fileName: `file-${spec.seed}.bin`,
      size: spec.size,
      chunkSize: spec.chunkSize,
      readChunk: async (offset, size) => read(offset, size)
    });
    held.set(manifest.contentHash, { manifest, read });
    if (stall) stalls.set(manifest.contentHash, stall);
    return manifest;
  },
  startDiskPull(connectionId, manifest, pull = {}) {
    pendingDiskPull = runDiskPull(connectionId, manifest, pull);
  },
  async finishDiskPull() {
    if (!pendingDiskPull) throw new Error('no disk pull is in flight');
    return pendingDiskPull;
  },
  diskState: readDiskState,
  servingStats() {
    return { ...servingPeaks };
  },
  pull: pullAll,
  pullFrom,
  resumePull,
  startPull(connectionId, manifests, concurrency) {
    pendingPull = pullAll(connectionId, manifests, concurrency);
    pendingPull.catch(() => undefined);
  },
  waitPulledChunks(chunks) {
    if (counters.pulledChunks >= chunks) return Promise.resolve();
    return new Promise(resolve => chunkWaiters.push({ chunks, resolve }));
  },
  async finishPull() {
    if (!pendingPull) throw new Error('no pull is in flight');
    return pendingPull;
  },
  async requestChunk(connectionId, manifest) {
    const session = await existing(connectionId).session;
    const chunk = { contentHash: manifest.contentHash, offset: 0, size: Math.min(manifest.chunkSize, manifest.size) };
    try {
      await createP2PFilesSource(session, 'peer').requestChunk(chunk, new AbortController().signal);
      return { ok: true };
    } catch (error) {
      return requestOutcomeOf(error);
    }
  },
  async probe(connectionId, protocol) {
    const session = await existing(connectionId).session;
    try {
      await session.request(protocol, { method: 'ping' });
      return { ok: true };
    } catch (error) {
      return requestOutcomeOf(error);
    }
  },
  gateAuthorize() {
    gate = new Promise<void>(resolve => (openGate = resolve));
    gateReached.reset();
    gateCancelled.reset();
  },
  authorizeWaiting() {
    return gateReached.wait();
  },
  authorizeCancelled() {
    return gateCancelled.wait();
  },
  releaseAuthorize() {
    openGate?.();
    gate = undefined;
  },
  gateSends() {
    sendGate = new Promise<void>(resolve => (openSendGate = resolve));
  },
  releaseSends() {
    openSendGate?.();
    sendGate = undefined;
  },
  startRequest(connectionId, manifest) {
    const controller = new AbortController();
    const chunk = { contentHash: manifest.contentHash, offset: 0, size: Math.min(manifest.chunkSize, manifest.size) };
    const outcome = existing(connectionId)
      .session.then(session => createP2PFilesSource(session, 'peer').requestChunk(chunk, controller.signal))
      .then(
        () => 'completed',
        (error: unknown) => messageOf(error)
      );
    pendingRequest = { controller, outcome };
  },
  async cancelRequest() {
    if (!pendingRequest) throw new Error('no request is in flight');
    pendingRequest.controller.abort(new Error('cancelled by the acceptance test'));
    return pendingRequest.outcome;
  },
  stats() {
    const states = Object.fromEntries(
      [...connections].map(([id, connection]) => [id, connection.current?.state ?? 'none'])
    );
    return { ...counters, sessions: registry.sessions.map(session => session.connectionId), states };
  },
  trace(connectionId) {
    return existing(connectionId).trace;
  }
};

window.p2pHarness = harness;
