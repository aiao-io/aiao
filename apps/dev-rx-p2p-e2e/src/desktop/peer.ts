/**
 * 桌面验收夹具的一端：独立的 Node 进程，经真实 TLS socket 与其他进程建立 P2P 会话。
 *
 * @remarks
 * 由用例进程经 IPC 驱动（见 `peer-process.ts`），自己不做任何断言。TLS 用预共享密钥（PSK）套件，
 * 不需要证书文件；`socket.encrypted` 为真，满足 `createTcpTransport` 默认的强制加密。
 * 一个进程可以有多条连接，按连接标识区分：监听端为每个连接标识单开一个端口，拨号端拨到那个端口，凭据绑定到连接标识。
 *
 * 运行方式：`node --expose-gc --no-concurrent-array-buffer-sweeping src/desktop/peer.ts <alice|bob|carol> --disk=<目录> [--probe]`，
 * 靠 Node 26 的类型剥离执行。`--disk` 是落盘拉取（US-705）写文件的目录，由用例进程建、删；两个 V8 开关供量存活内存（见 `liveBytes`）。
 * `--probe` 让本端多声明一个 `acceptance.probe` 协议，用来验证「对端不支持」的协商结果。
 */
import {
  createP2PFileManifest,
  createP2PFilesProtocol,
  createP2PFilesSource,
  createTcpTransport,
  decodeP2PFrame,
  openP2PSession,
  P2PRequestError,
  transferP2PFile,
  type P2PByteTransport,
  type P2PChunkSource,
  type P2PFileManifest,
  type P2PFilesAuthorizeContext,
  type P2PLocalContent,
  type P2PPeerSession,
  type P2PProtocol,
  type P2PSessionRole,
  type P2PTransferResult
} from '@aiao/rx-plugin-p2p';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { connect, createServer, type Server, type TLSSocket } from 'node:tls';
import {
  HeldChunks,
  messageChain,
  metered,
  type ChunkStall,
  type DiskPullOptions,
  type DiskPullReport
} from '../shared/disk-pull.ts';
import {
  credentialFor,
  patterned,
  patternedRange,
  PEERS,
  verifyCredential,
  type FileSpec,
  type PeerName
} from '../shared/fixtures.ts';
import type {
  DiskState,
  PeerCommand,
  PeerEvent,
  PeerReply,
  PeerRequest,
  PeerResults,
  PulledFile,
  ServingStats
} from './protocol.ts';

const PSK = Buffer.from('aiao-p2p-acceptance-pre-shared-key');
const PSK_IDENTITY = 'aiao-p2p-acceptance';
const TLS_OPTIONS = { ciphers: 'PSK-AES128-GCM-SHA256', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' } as const;
const PROBE_PROTOCOL = 'acceptance.probe';
const DISK_FLAG = '--disk=';

const [name, ...flags] = process.argv.slice(2);
if (!(name in PEERS)) throw new Error(`unknown peer ${name}; expected one of ${Object.keys(PEERS).join(', ')}`);
const local = PEERS[name as PeerName];
const diskFlag = flags.find(flag => flag.startsWith(DISK_FLAG));
if (!diskFlag) throw new Error(`missing ${DISK_FLAG}<directory>`);
const diskDir = diskFlag.slice(DISK_FLAG.length);

interface HeldFile {
  readonly manifest: P2PFileManifest;
  /** 取 `[offset, offset + size)` 的字节，返回的是新数组（注入坏块时可以就地改）。 */
  readonly read: (offset: number, size: number) => Uint8Array;
}

/** 一条连接：会话在 socket 连上之后才有，先来问的等着。 */
interface Connection {
  readonly session: Promise<P2PPeerSession>;
  readonly open: (session: P2PPeerSession) => void;
}

interface PendingRequest {
  readonly controller: AbortController;
  readonly outcome: Promise<string>;
}

/** 传输期间每秒量一次的存活内存。 */
interface MemoryProbe {
  readonly baseline: number;
  peak: number;
  stopped: boolean;
  running: Promise<void>;
}

const held = new Map<string, HeldFile>();
const connections = new Map<string, Connection>();
const sessions = new Map<string, P2PPeerSession>();
const servers: Server[] = [];
/** 还没发生的晚到（按内容哈希）：每个文件一次。 */
const stalls = new Map<string, ChunkStall>();
/** 落盘拉取写进半成品文件的块号（按内容哈希）：续传从这里接着拉。 */
const written = new Map<string, Set<number>>();
/** 还没注入的坏块（块号）：每块只坏一次。 */
let corruptions = new Set<number>();
const counters = { reads: 0, authorizeCalls: 0, connections: 0, pulledChunks: 0 };
let readDelayMs = 0;
let authorizeGate: Promise<void> | undefined;
let openAuthorizeGate: (() => void) | undefined;
let pending: PendingRequest | undefined;
let pendingDiskPull: Promise<DiskPullReport> | undefined;
let memoryProbe: MemoryProbe | undefined;
let chunkWaiters: Array<{ readonly chunks: number; readonly resolve: () => void }> = [];
/** 供块端已读出、尚未交给 socket 的块数，及其与 socket 写缓冲排队字节的峰值（US-705 AC#8）。 */
let serving = 0;
const servingPeaks: { -readonly [K in keyof ServingStats]: number } = {
  maxServing: 0,
  maxSocketQueued: 0,
  writableHighWaterMark: 0
};

const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

const emit = (event: PeerEvent): void => {
  process.send?.(event);
};

const connectionFor = (connectionId: string): Connection => {
  const existing = connections.get(connectionId);
  if (existing) return existing;
  let open!: (session: P2PPeerSession) => void;
  const session = new Promise<P2PPeerSession>(resolve => (open = resolve));
  const created = { session, open };
  connections.set(connectionId, created);
  return created;
};

/** 这一块若是该内容要晚到的那块，第一次被要时先停一会儿。 */
const stallIfDue = async (contentHash: string, index: number): Promise<void> => {
  const stall = stalls.get(contentHash);
  if (stall?.chunk !== index) return;
  stalls.delete(contentHash);
  await delay(stall.ms);
};

const lookup = (contentHash: string): P2PLocalContent | undefined => {
  const file = held.get(contentHash);
  if (!file) return undefined;
  return {
    manifest: file.manifest,
    readRange: async (offset, size) => {
      counters.reads += 1;
      serving += 1;
      servingPeaks.maxServing = Math.max(servingPeaks.maxServing, serving);
      if (readDelayMs > 0) await delay(readDelayMs);
      const index = Math.floor(offset / file.manifest.chunkSize);
      await stallIfDue(contentHash, index);
      const bytes = file.read(offset, size);
      if (corruptions.delete(index) && bytes.byteLength > 0) bytes[0] = (bytes[0] as number) ^ 0xff;
      return bytes;
    }
  };
};

const authorize = async ({ signal }: P2PFilesAuthorizeContext): Promise<void> => {
  counters.authorizeCalls += 1;
  if (!authorizeGate) return;
  // 停在闸门上的请求收到对端的取消时通知用例：用例据此确认取消已到达，再开闸。
  signal.addEventListener('abort', () => emit({ kind: 'event', event: 'authorize-cancelled' }), { once: true });
  emit({ kind: 'event', event: 'authorize-waiting' });
  await authorizeGate;
};

const probe: P2PProtocol = { name: PROBE_PROTOCOL, version: 1, handle: () => ({ result: 'pong' }) };
const protocols: readonly P2PProtocol[] = [
  createP2PFilesProtocol({ contents: lookup, authorize }),
  ...(flags.includes('--probe') ? [probe] : [])
];

/**
 * 记下 socket 写缓冲的排队字节：帧在传输层 `send` 的同步段里就写进了 socket，此刻的写缓冲包含它。
 * 带数据的应答交出（写缓冲满时等到 `drain`）之后，供块端少持有一块。
 */
const recording = (transport: P2PByteTransport, socket: TLSSocket): P2PByteTransport => ({
  send: async frame => {
    const sending = transport.send(frame);
    servingPeaks.maxSocketQueued = Math.max(servingPeaks.maxSocketQueued, socket.writableLength);
    await sending;
    const decoded = decodeP2PFrame(frame);
    if (decoded?.kind === 'response' && decoded.payload.byteLength > 0) serving -= 1;
  },
  receive: signal => transport.receive(signal),
  close: () => transport.close()
});

const openSession = (socket: TLSSocket, role: P2PSessionRole, connectionId: string): void => {
  counters.connections += 1;
  servingPeaks.writableHighWaterMark = socket.writableHighWaterMark;
  const session = openP2PSession({
    transport: recording(createTcpTransport(socket), socket),
    role,
    connectionId,
    local,
    credential: credentialFor(local, connectionId),
    authenticate: verifyCredential,
    protocols
  });
  void session.closed.then(reason => emit({ kind: 'event', event: 'session-closed', code: reason.code }));
  sessions.set(connectionId, session);
  connectionFor(connectionId).open(session);
};

const listen = (connectionId: string): Promise<PeerResults['listen']> =>
  new Promise((resolve, reject) => {
    const tlsServer = createServer(
      { ...TLS_OPTIONS, pskCallback: (_socket, identity) => (identity === PSK_IDENTITY ? PSK : null) },
      socket => openSession(socket, 'responder', connectionId)
    );
    servers.push(tlsServer);
    tlsServer.once('error', reject);
    tlsServer.listen(0, '127.0.0.1', () => resolve({ port: (tlsServer.address() as AddressInfo).port }));
  });

const dial = (port: number, connectionId: string): Promise<PeerResults['connect']> =>
  new Promise((resolve, reject) => {
    const socket = connect({
      ...TLS_OPTIONS,
      host: '127.0.0.1',
      port,
      pskCallback: () => ({ psk: PSK, identity: PSK_IDENTITY }),
      // PSK 套件没有证书，默认的主机名校验无从核对。
      checkServerIdentity: () => undefined
    });
    socket.once('error', reject);
    socket.once('secureConnect', () => {
      socket.off('error', reject);
      openSession(socket, 'initiator', connectionId);
      resolve({ connectionId });
    });
  });

const ready = async (connectionId: string): Promise<PeerResults['ready']> => {
  const peer = await (await connectionFor(connectionId).session).ready;
  return { peer: peer.principal.principal };
};

const hold = async (
  files: readonly FileSpec[],
  delayMs = 0,
  corruptOnce: readonly number[] = []
): Promise<PeerResults['hold']> => {
  readDelayMs = delayMs;
  corruptions = new Set(corruptOnce);
  const manifests: P2PFileManifest[] = [];
  for (const spec of files) {
    const bytes = patterned(spec.size, spec.seed);
    const read = (offset: number, size: number): Uint8Array => bytes.slice(offset, offset + size);
    const manifest = await createP2PFileManifest({
      fileName: `file-${spec.seed}.bin`,
      size: spec.size,
      chunkSize: spec.chunkSize,
      readChunk: async (offset, size) => read(offset, size)
    });
    held.set(manifest.contentHash, { manifest, read });
    manifests.push(manifest);
  }
  return { manifests };
};

/** 大文件：内容按种子随取随算，供块时不把整份文件放进内存，只登记清单；`stall` 让其中一块第一次被要时晚到。 */
const holdStreamed = async (spec: FileSpec, stall?: ChunkStall): Promise<PeerResults['hold-streamed']> => {
  const read = (offset: number, size: number): Uint8Array => patternedRange(offset, size, spec.seed);
  const manifest = await createP2PFileManifest({
    fileName: `file-${spec.seed}.bin`,
    size: spec.size,
    chunkSize: spec.chunkSize,
    readChunk: async (offset, size) => read(offset, size)
  });
  held.set(manifest.contentHash, { manifest, read });
  if (stall) stalls.set(manifest.contentHash, stall);
  return { manifest };
};

const pullOne = async (manifest: P2PFileManifest, source: P2PChunkSource): Promise<PulledFile> => {
  const bytes = new Uint8Array(manifest.size);
  await transferP2PFile({
    manifest,
    sources: [source],
    writeChunk: async (index, chunk) => void bytes.set(chunk, index * manifest.chunkSize)
  });
  return {
    contentHash: manifest.contentHash,
    digest: createHash('sha256').update(bytes).digest('hex'),
    size: bytes.byteLength
  };
};

const pull = async (connectionId: string, manifests: readonly P2PFileManifest[]): Promise<PeerResults['pull']> => {
  const session = await connectionFor(connectionId).session;
  await session.ready;
  const source = createP2PFilesSource(session, 'peer');
  return { files: await Promise.all(manifests.map(manifest => pullOne(manifest, source))) };
};

const notifyChunkWaiters = (): void => {
  const due = chunkWaiters.filter(waiter => counters.pulledChunks >= waiter.chunks);
  chunkWaiters = chunkWaiters.filter(waiter => counters.pulledChunks < waiter.chunks);
  for (const waiter of due) waiter.resolve();
};

const waitPulledChunks = (chunks: number): Promise<null> =>
  counters.pulledChunks >= chunks ?
    Promise.resolve(null)
  : new Promise(resolve => chunkWaiters.push({ chunks, resolve: () => resolve(null) }));

/** 落盘拉取中的半成品文件；传完复核之后改名为正式文件，即「发布」。 */
const partPath = (contentHash: string): string => join(diskDir, `${contentHash}.part`);
const finalPath = (contentHash: string): string => join(diskDir, contentHash);

const exists = async (path: string): Promise<boolean> => {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
};

/** 整个文件流式算 SHA-256，不把它读进内存。 */
const fileDigest = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', chunk => hash.update(chunk))
      .on('error', reject)
      .on('end', () => resolve(hash.digest('hex')));
  });

/** 从半成品文件读回一块：续传前复核已落盘的块、传完复核整文件都从这里读。 */
const readBack = async (file: FileHandle, manifest: P2PFileManifest, index: number): Promise<Uint8Array> => {
  const offset = index * manifest.chunkSize;
  const bytes = new Uint8Array(Math.min(manifest.chunkSize, manifest.size - offset));
  const { bytesRead } = await file.read(bytes, 0, bytes.byteLength, offset);
  if (bytesRead !== bytes.byteLength) throw new Error(`chunk ${index} of ${manifest.contentHash} is not on disk`);
  return bytes;
};

/**
 * 拉进磁盘：块写进半成品文件，传完、整文件复核通过才改名发布；取消与写失败删掉半成品文件（没有半份文件留下），
 * 对端掉线之类的传输失败留着它供续传。
 */
const runDiskPull = async (
  connectionIds: readonly string[],
  manifest: P2PFileManifest,
  pull: DiskPullOptions
): Promise<DiskPullReport> => {
  const sources = await Promise.all(connectionIds.map(connectionId => connectionFor(connectionId).session));
  const { contentHash, chunkSize } = manifest;
  const earlier = written.get(contentHash);
  if (pull.resume && !earlier) throw new Error(`no earlier pull of ${contentHash} to resume`);
  const stored = pull.resume && earlier ? earlier : new Set<number>();
  written.set(contentHash, stored);
  const completed = [...stored];
  const file = await open(partPath(contentHash), pull.resume ? 'r+' : 'w');
  const chunksHeld = new HeldChunks();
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
    await file.write(bytes, 0, bytes.byteLength, index * chunkSize);
    stored.add(index);
    chunksHeld.written(index);
    fetchedChunks += 1;
    counters.pulledChunks += 1;
    notifyChunkWaiters();
    if (fetchedChunks === pull.cancelAfterChunks) controller.abort(new Error('cancelled by the acceptance test'));
  };
  const report = (
    outcome: DiskPullReport['outcome'],
    error: string | null,
    digest: string | null,
    sourcesUsed: readonly string[] | null
  ): DiskPullReport => ({
    outcome,
    error,
    digest,
    sourcesUsed,
    resumedFrom: completed.length,
    fetchedChunks,
    maxHeldChunks: chunksHeld.maxHeld,
    maxInFlight: chunksHeld.maxInFlight,
    elapsedMs: Math.round(performance.now() - started)
  });
  let result: P2PTransferResult | undefined;
  let failure: unknown;
  try {
    result = await transferP2PFile({
      manifest,
      sources: sources.map((session, index) =>
        metered(createP2PFilesSource(session, connectionIds[index] as string), chunkSize, chunksHeld)
      ),
      concurrency: pull.concurrency,
      signal: controller.signal,
      writeChunk,
      ...(pull.resume ? { completedChunks: completed, readChunk: index => readBack(file, manifest, index) } : {})
    });
  } catch (error) {
    failure = error;
  } finally {
    await file.close();
  }
  if (result) {
    await rename(partPath(contentHash), finalPath(contentHash));
    return report('done', null, await fileDigest(finalPath(contentHash)), result.sourcesUsed);
  }
  const cancelled = controller.signal.aborted;
  if (cancelled || writeFailed) {
    written.delete(contentHash);
    await rm(partPath(contentHash), { force: true });
  }
  return report(cancelled ? 'cancelled' : 'failed', messageChain(failure), null, null);
};

const startDiskPull = async (
  connectionIds: readonly string[],
  manifest: P2PFileManifest,
  options: DiskPullOptions = {}
): Promise<null> => {
  const running = runDiskPull(connectionIds, manifest, options);
  // 结局由 finish-disk-pull 取：这里只标记已处理，免得取之前的拒绝被 Node 当成未处理而结束进程；取的时候照样拒绝。
  running.catch(() => undefined);
  pendingDiskPull = running;
  return null;
};

const finishDiskPull = async (): Promise<DiskPullReport> => {
  if (!pendingDiskPull) throw new Error('no disk pull is in flight');
  return pendingDiskPull;
};

const diskState = async (contentHash: string): Promise<DiskState> => ({
  published: await exists(finalPath(contentHash)),
  partial: await exists(partPath(contentHash)),
  storedChunks: written.get(contentHash)?.size ?? 0
});

/**
 * 强制回收之后的存活内存：JS 堆加 ArrayBuffer 底层存储（Buffer、Uint8Array 的字节）。进程以
 * `--no-concurrent-array-buffer-sweeping` 运行，回收时当场释放死掉的底层存储，量到的不含等着后台清扫的那些。
 */
const liveBytes = (): number => {
  const collect = globalThis.gc;
  if (!collect) throw new Error('peer process must run with --expose-gc to measure live memory');
  collect();
  const usage = process.memoryUsage();
  return usage.heapUsed + usage.arrayBuffers;
};

const startMemory = async (): Promise<null> => {
  const baseline = liveBytes();
  const probeRun: MemoryProbe = { baseline, peak: baseline, stopped: false, running: Promise.resolve() };
  probeRun.running = (async () => {
    while (!probeRun.stopped) {
      probeRun.peak = Math.max(probeRun.peak, liveBytes());
      await delay(1000);
    }
  })();
  memoryProbe = probeRun;
  return null;
};

const stopMemory = async (): Promise<PeerResults['memory-stop']> => {
  const probeRun = memoryProbe;
  if (!probeRun) throw new Error('memory probe is not running');
  probeRun.stopped = true;
  await probeRun.running;
  memoryProbe = undefined;
  return { growthMiB: Math.round(((probeRun.peak - probeRun.baseline) / 2 ** 20) * 10) / 10 };
};

const probeProtocol = async (connectionId: string, protocol: string): Promise<PeerResults['probe']> => {
  const session = await connectionFor(connectionId).session;
  try {
    await session.request(protocol, { method: 'ping' });
    return { code: 'ok' };
  } catch (error) {
    if (error instanceof P2PRequestError) return { code: error.code };
    throw error;
  }
};

const gateAuthorize = async (): Promise<null> => {
  authorizeGate = new Promise<void>(resolve => (openAuthorizeGate = resolve));
  return null;
};

const releaseAuthorize = async (): Promise<null> => {
  openAuthorizeGate?.();
  authorizeGate = undefined;
  return null;
};

const startRequest = async (connectionId: string, manifest: P2PFileManifest): Promise<null> => {
  const session = await connectionFor(connectionId).session;
  const controller = new AbortController();
  const chunk = { contentHash: manifest.contentHash, offset: 0, size: Math.min(manifest.chunkSize, manifest.size) };
  const outcome = createP2PFilesSource(session, 'peer')
    .requestChunk(chunk, controller.signal)
    .then(
      () => 'completed',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    );
  pending = { controller, outcome };
  return null;
};

const cancelRequest = async (): Promise<PeerResults['cancel-request']> => {
  if (!pending) throw new Error('no request is in flight');
  pending.controller.abort(new Error('cancelled by the acceptance test'));
  return { outcome: await pending.outcome };
};

const stats = async (): Promise<PeerResults['stats']> => ({
  ...counters,
  states: Object.fromEntries([...sessions].map(([connectionId, session]) => [connectionId, session.state]))
});

const close = async (): Promise<null> => {
  await Promise.all([...sessions.values()].map(session => session.close()));
  for (const server of servers) server.close();
  return null;
};

const run = (command: PeerCommand): Promise<unknown> => {
  switch (command.method) {
    case 'listen':
      return listen(command.connectionId);
    case 'connect':
      return dial(command.port, command.connectionId);
    case 'ready':
      return ready(command.connectionId);
    case 'hold':
      return hold(command.files, command.readDelayMs, command.corruptOnce);
    case 'hold-streamed':
      return holdStreamed(command.file, command.stall);
    case 'pull':
      return pull(command.connectionId, command.manifests);
    case 'start-disk-pull':
      return startDiskPull(command.connectionIds, command.manifest, command.options);
    case 'wait-pulled-chunks':
      return waitPulledChunks(command.chunks);
    case 'finish-disk-pull':
      return finishDiskPull();
    case 'disk-state':
      return diskState(command.contentHash);
    case 'probe':
      return probeProtocol(command.connectionId, command.protocol);
    case 'gate-authorize':
      return gateAuthorize();
    case 'release-authorize':
      return releaseAuthorize();
    case 'start-request':
      return startRequest(command.connectionId, command.manifest);
    case 'cancel-request':
      return cancelRequest();
    case 'memory-start':
      return startMemory();
    case 'memory-stop':
      return stopMemory();
    case 'serving-stats':
      return Promise.resolve({ ...servingPeaks });
    case 'stats':
      return stats();
    case 'close':
      return close();
  }
};

const reply = (message: PeerReply): void => {
  process.send?.(message);
};

process.on('message', (message: PeerRequest) => {
  run(message.command).then(
    result => reply({ kind: 'reply', id: message.id, result: result ?? null }),
    (error: unknown) =>
      reply({ kind: 'reply', id: message.id, error: error instanceof Error ? error.message : String(error) })
  );
});

// 用例进程退出或断开 IPC 时，对端进程随之退出，不留孤儿进程。
process.on('disconnect', () => process.exit(0));
