import {
  createAuthenticatedP2PFileManifest,
  createManifestRecord,
  deriveHolderId,
  P2PFileManifestEntity,
  toAiaoRxManifestDocument,
  type P2PManifestRecord,
  type P2PPeerSession,
  type P2PPrincipal
} from '@aiao/rx-plugin-p2p';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignalingPeer } from '../../../shared/signaling-protocol';
import { AuthService } from '../auth/auth.service';
import type { envelopeFor, writeEnvelopes } from '../device/fallback-envelopes';
import { MemoryDirectoryHandle, MemoryFileHandle, MemoryLocks, type WriteFaults } from '../testing/memory-opfs';
import * as fallbackCrypto from './fallback-crypto';
import { P2PWorkspace, type SharedFileView } from './p2p-workspace.service';
import { INCOMING_DIRECTORY } from './partial-downloads';
import type { LinkView, PeerLinksOptions } from './peer-links';
import type { ConnectionOffer, SignalingClientOptions, SignalingProblem, SignalingState } from './signaling-client';

const storage = vi.hoisted(() => ({
  service: { name: 'rx.storage' },
  created: vi.fn<(service: unknown) => void>(),
  migrateLegacy: vi.fn<() => Promise<void>>(),
  store: vi.fn<(hash: string, file: Blob) => Promise<void>>(),
  open: vi.fn<(hash: string) => Promise<Blob | null>>(),
  remove: vi.fn<(hash: string) => Promise<void>>()
}));
const persistence = vi.hoisted(() => ({
  findAll: vi.fn<() => BehaviorSubject<P2PFileManifestEntity[]>>(),
  save: vi.fn<(row: P2PFileManifestEntity) => Promise<void>>(),
  remove: vi.fn<(row: P2PFileManifestEntity) => Promise<void>>(),
  connect: vi.fn<() => Promise<void>>(),
  push: vi.fn<() => Promise<void>>()
}));
const network = vi.hoisted(() => ({
  connect: vi.fn<(key: string) => Promise<P2PPeerSession>>(),
  disconnect: vi.fn<(id: string) => void>(),
  peerOptions: vi.fn<(options: PeerLinksOptions) => void>(),
  signalOptions: vi.fn<(options: SignalingClientOptions) => void>(),
  presence: vi.fn<() => BehaviorSubject<readonly SignalingPeer[]>>(),
  state: vi.fn<() => BehaviorSubject<SignalingState>>(),
  problems: vi.fn<() => Subject<SignalingProblem>>(),
  offers: vi.fn<() => Subject<ConnectionOffer>>(),
  links: vi.fn<() => BehaviorSubject<readonly LinkView[]>>()
}));
const device = vi.hoisted(() => ({
  ensureDevice: vi.fn<() => Promise<{ id: string; name: string }>>()
}));
const envelopeApi = vi.hoisted(() => ({
  writeEnvelopes: vi.fn<typeof writeEnvelopes>(),
  envelopeFor: vi.fn<typeof envelopeFor>()
}));
const deviceKeys = vi.hoisted(() => ({
  ensureDeviceKeyPair: vi.fn<() => Promise<{ publicKeyBase64: string; privateKeyJwk: JsonWebKey }>>()
}));
const teamKeys = vi.hoisted(() => ({
  teamDeviceKeys: vi.fn<() => Promise<readonly { deviceId: string; publicKeyBase64: string | null }[]>>()
}));
vi.mock('@aiao/rx-plugin-p2p', async importOriginal => ({
  ...(await importOriginal<typeof import('@aiao/rx-plugin-p2p')>()),
  P2PFileManifestEntity: class {
    static findAll = persistence.findAll;
    save(): Promise<void> {
      return persistence.save(this as unknown as P2PFileManifestEntity);
    }
    remove(): Promise<void> {
      return persistence.remove(this as unknown as P2PFileManifestEntity);
    }
  }
}));
vi.mock('./held-files', async importOriginal => ({
  ...(await importOriginal<typeof import('./held-files')>()),
  HeldFiles: class {
    migrateLegacy = storage.migrateLegacy;
    store = storage.store;
    open = storage.open;
    remove = storage.remove;
    constructor(service: unknown) {
      storage.created(service);
    }
  }
}));
vi.mock('../db/p2p-database', () => ({
  LOCAL_ADAPTER: 'local',
  REMOTE_ADAPTER: 'remote',
  createP2PDatabase: () => ({
    storage: storage.service,
    connect: persistence.connect,
    syncManager: { pull: async () => undefined, push: persistence.push },
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })
}));
vi.mock('../device/device-registration', () => ({
  defaultDeviceName: () => '本机',
  ensureDevice: device.ensureDevice
}));
vi.mock('../device/device-keys', () => ({
  ensureDeviceKeyPair: deviceKeys.ensureDeviceKeyPair
}));
vi.mock('../device/team-device-keys', () => ({
  teamDeviceKeys: teamKeys.teamDeviceKeys
}));
vi.mock('../device/fallback-envelopes', () => ({
  writeEnvelopes: envelopeApi.writeEnvelopes,
  envelopeFor: envelopeApi.envelopeFor
}));
// 密码学行为有它自己的 spec（fallback-crypto.spec.ts）；工作区 spec 只验证接线，不重复跑 WebCrypto。
vi.mock('./fallback-crypto', () => ({
  encodeEncryptedBlob: vi.fn(
    async (
      _key: unknown,
      shape: { readonly size: number; readonly chunkSize: number },
      readChunk: (offset: number, size: number) => Promise<Uint8Array>
    ) => {
      const parts: BlobPart[] = [];
      for (let offset = 0; offset < shape.size; offset += shape.chunkSize) {
        const chunk = await readChunk(offset, Math.min(shape.chunkSize, shape.size - offset));
        const encrypted = new Uint8Array(new ArrayBuffer(chunk.byteLength + 1));
        encrypted[0] = 0xec;
        encrypted.set(chunk, 1);
        parts.push(encrypted);
      }
      return new Blob(parts, { type: 'application/octet-stream' });
    }
  ),
  sha256Hex: vi.fn(async () => 'e'.repeat(64)),
  fallbackEncUrl: (hash: string) => `/api/files/enc/${hash}`,
  generateContentKey: vi.fn(async () => ({ type: 'secret' })),
  sealContentKey: vi.fn(async () => ({ kid: 'p256-1', epk: 'epk', iv: 'iv', ct: 'ct', tag: 'tag' })),
  openContentKey: vi.fn(async () => ({ type: 'secret' })),
  importDevicePublicKey: vi.fn(async () => ({ type: 'public' })),
  importDevicePrivateKey: vi.fn(async () => ({ type: 'private' })),
  decodeEncryptedStream: vi.fn((_key: unknown, _shape: unknown, source: ReadableStream<Uint8Array>) => source),
  encodedRange: vi.fn(),
  isEncryptedFallbackUrl: (url: string) => url.includes('/api/files/enc/'),
  FALLBACK_ENCODING_HEADER: 'x-pool-fallback-encoding',
  FALLBACK_ENCODING_VERSION: '1'
}));
vi.mock('./peer-links', () => ({
  PeerLinks: class {
    links$ = network.links();
    connect = network.connect;
    disconnect = network.disconnect;
    start = vi.fn();
    constructor(options: PeerLinksOptions) {
      network.peerOptions(options);
    }
  }
}));
vi.mock('./signaling-client', () => ({
  SignalingClient: class {
    state$ = network.state();
    peers$ = network.presence();
    errors$ = network.problems();
    connections$ = network.offers();
    start = vi.fn();
    constructor(options: SignalingClientOptions) {
      network.signalOptions(options);
    }
  }
}));

const file = (hash: string): SharedFileView => ({
  contentHash: hash,
  manifest: {
    id: 'manifest',
    holderId: 'holder',
    updatedAt: 1,
    contentHash: hash,
    fileName: 'report.pdf',
    size: 1,
    chunkSize: 1,
    chunkHashes: ['b'.repeat(64)]
  },
  holders: [],
  holderViews: [],
  heldHere: false,
  onlineSources: 0,
  serverCopy: true
});

const localPrincipal: P2PPrincipal = { principal: 'user', deviceId: 'local-device' };
const remotePrincipal: P2PPrincipal = { principal: 'remote-user', deviceId: 'remote-device' };
const peer: SignalingPeer = {
  key: 'remote-instance',
  principal: remotePrincipal.principal,
  deviceId: remotePrincipal.deviceId,
  userName: '对方',
  deviceName: '书房电脑'
};
const auth = {
  session: vi.fn<() => { user: { id: string } } | null>(),
  accessToken: vi.fn<() => Promise<string>>(),
  client: {}
};
const fetcher = vi.fn<typeof fetch>();
let rows: BehaviorSubject<P2PFileManifestEntity[]>;
let presence: BehaviorSubject<readonly SignalingPeer[]>;
let signalingState: BehaviorSubject<SignalingState>;
let problems: Subject<SignalingProblem>;
let offers: Subject<ConnectionOffer>;
let links: BehaviorSubject<readonly LinkView[]>;
const held = new Map<string, Blob>();
/** 本机的 OPFS：下载中的块由真实的 PartialDownloads 写进来，用例直接看盘面。 */
let opfs: MemoryDirectoryHandle;
let writeFaults: WriteFaults;
/** 登录用户在本机留着的、某个内容的块（下载目录里的文件名）。 */
const keptChunks = (contentHash: string, owner = 'user'): string[] =>
  opfs
    .files()
    .filter(path => path.startsWith(`${INCOMING_DIRECTORY}/${owner}/${contentHash}/`))
    .map(path => path.slice(path.lastIndexOf('/') + 1))
    .filter(name => name !== 'manifest.json');
/** 等到这些块都已落盘：摘要由 WebCrypto 真实异步算出，不随假时钟推进。 */
const untilKept = (contentHash: string, chunks: readonly number[]): Promise<void> =>
  vi.waitFor(() => expect(keptChunks(contentHash)).toEqual(expect.arrayContaining(chunks.map(String))), {
    timeout: 4000,
    interval: 5
  });
const bytesOf = async (blob: Blob | undefined): Promise<number[]> => [...new Uint8Array(await blob!.arrayBuffer())];

const prepareWorkspace = (): P2PWorkspace => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  held.clear();
  writeFaults = { next: null };
  opfs = new MemoryDirectoryHandle('', writeFaults);
  Object.defineProperty(navigator, 'storage', { configurable: true, value: { getDirectory: async () => opfs } });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: new MemoryLocks() });
  rows = new BehaviorSubject<P2PFileManifestEntity[]>([]);
  presence = new BehaviorSubject<readonly SignalingPeer[]>([]);
  signalingState = new BehaviorSubject<SignalingState>('online');
  problems = new Subject<SignalingProblem>();
  offers = new Subject<ConnectionOffer>();
  links = new BehaviorSubject<readonly LinkView[]>([]);
  persistence.findAll.mockReturnValue(rows);
  persistence.connect.mockResolvedValue();
  persistence.push.mockResolvedValue();
  persistence.save.mockImplementation(async row => {
    rows.next([...rows.value.filter(item => item.id !== row.id), row]);
  });
  persistence.remove.mockImplementation(async row => {
    rows.next(rows.value.filter(item => item.id !== row.id));
  });
  network.presence.mockReturnValue(presence);
  network.state.mockReturnValue(signalingState);
  network.problems.mockReturnValue(problems);
  network.offers.mockReturnValue(offers);
  network.links.mockReturnValue(links);
  device.ensureDevice.mockResolvedValue({ id: 'local-device', name: '本机' });
  deviceKeys.ensureDeviceKeyPair.mockResolvedValue({ publicKeyBase64: 'pub-key', privateKeyJwk: { kty: 'EC' } });
  teamKeys.teamDeviceKeys.mockResolvedValue([{ deviceId: 'other-device', publicKeyBase64: 'other-pub' }]);
  envelopeApi.writeEnvelopes.mockResolvedValue();
  envelopeApi.envelopeFor.mockResolvedValue(null);
  auth.session.mockReturnValue({ user: { id: 'user' } });
  auth.accessToken.mockResolvedValue('access-token');
  storage.migrateLegacy.mockResolvedValue();
  storage.store.mockImplementation(async (hash, file) => {
    held.set(hash, file);
  });
  storage.open.mockImplementation(async hash => held.get(hash) ?? null);
  storage.remove.mockImplementation(async hash => {
    held.delete(hash);
  });
  fetcher.mockImplementation(async url => {
    // 工作区启动会查询激活状态（/api/me）；其余请求保持「服务不可用」的默认
    if (String(url).includes('/api/me')) {
      return new Response(JSON.stringify({ activated: true }), { status: 200 });
    }
    return new Response('unavailable', { status: 503 });
  });
  vi.stubGlobal('fetch', fetcher);
  TestBed.configureTestingModule({ providers: [P2PWorkspace, { provide: AuthService, useValue: auth }] });
  return TestBed.inject(P2PWorkspace);
};

const cleanUp = (): void => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  TestBed.resetTestingModule();
  Reflect.deleteProperty(navigator, 'storage');
  Reflect.deleteProperty(navigator, 'locks');
};

const recordFor = async (
  content: File,
  principal = remotePrincipal,
  server = false,
  chunkSize = 2
): Promise<P2PManifestRecord> => {
  const manifest = await createAuthenticatedP2PFileManifest({
    principal,
    fileName: content.name,
    size: content.size,
    chunkSize,
    readChunk: async (offset, size) => new Uint8Array(await content.slice(offset, offset + size).arrayBuffer())
  });
  return createManifestRecord(
    { ...manifest, ...(server ? { sourceUrl: `/api/files/${manifest.contentHash}` } : {}) },
    { principal }
  );
};
const addRecord = (record: P2PManifestRecord): void => {
  rows.next([...rows.value, Object.assign(new P2PFileManifestEntity(), toAiaoRxManifestDocument(record))]);
};
const readyLink = (): LinkView => ({
  connectionId: 'connection',
  peer,
  role: 'initiator',
  state: 'ready',
  closeCode: null,
  protocols: ['p2p.files'],
  totals: { sent: 0, received: 0, bytesSent: 0, bytesReceived: 0 },
  frames: []
});

describe('P2PWorkspace download controls', () => {
  let workspace: P2PWorkspace;
  beforeEach(async () => {
    workspace = prepareWorkspace();
    await workspace.start();
    vi.spyOn(workspace, 'files').mockReturnValue([file('a'.repeat(64)), file('c'.repeat(64))]);
  });
  afterEach(cleanUp);

  it('cancels while a peer is still connecting and handles its later rejection', async () => {
    const hash = 'a'.repeat(64);
    const peer = {
      key: 'peer',
      principal: 'other-user',
      userName: '对方',
      deviceId: 'other-device',
      deviceName: '另一台电脑'
    };
    vi.mocked(workspace.files).mockReturnValue([
      {
        ...file(hash),
        serverCopy: false,
        onlineSources: 1,
        holderViews: [{ holderId: 'holder', mine: false, label: peer.deviceName, online: [peer] }]
      }
    ]);
    let rejectConnection!: (error: Error) => void;
    network.connect.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectConnection = reject;
      })
    );
    const listen = vi.spyOn(AbortSignal.prototype, 'addEventListener');
    const unlisten = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
    let completed = false;
    const active = workspace.download(hash).then(() => {
      completed = true;
    });
    await vi.advanceTimersByTimeAsync(250);
    const running = workspace.transfers()[0]!;
    expect(running.state).toBe('running');
    workspace.cancel(running.id);
    await vi.advanceTimersByTimeAsync(0);
    try {
      expect(completed).toBe(true);
      expect(workspace.downloadingHashes().size).toBe(0);
      expect(opfs.files()).toEqual([]);
      await vi.advanceTimersByTimeAsync(250);
      expect(workspace.transfers()).toMatchObject([{ id: running.id, state: 'cancelled' }]);
      const listener = listen.mock.calls.find(([type]) => type === 'abort')?.[1];
      expect(listener).toBeDefined();
      expect(unlisten).toHaveBeenCalledWith('abort', listener);
    } finally {
      rejectConnection(new Error('连接稍后超时'));
      await active;
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.transfers()).toMatchObject([{ id: running.id, state: 'cancelled' }]);
  });

  /** 服务器副本的请求一直挂着，直到被取消或由用例判它失败。 */
  const pendingServerCopy = (): { readonly requests: () => number; fail: (error: Error) => void } => {
    const gate: { requests: () => number; fail: (error: Error) => void } = { requests: () => 0, fail: () => undefined };
    const request = vi.fn(
      (signal: AbortSignal) =>
        new Promise<Response>((_resolve, reject) => {
          gate.fail = reject;
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        })
    );
    fetcher.mockImplementation(async (_url, init) => request(init!.signal!));
    gate.requests = () => request.mock.calls.length;
    return gate;
  };

  it('prevents simultaneous downloads of the same file and allows retry after a failure', async () => {
    const server = pendingServerCopy();
    const hash = 'a'.repeat(64);
    const first = workspace.download(hash);
    await workspace.download(hash);
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.downloadingHashes().has(hash)).toBe(true);
    expect(server.requests()).toBe(1);
    server.fail(new Error('连接中断'));
    await first;
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.downloadingHashes().size).toBe(0);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', error: '连接中断' }]);
    const retry = workspace.download(hash);
    await vi.advanceTimersByTimeAsync(0);
    expect(server.requests()).toBe(2);
    server.fail(new Error('连接中断'));
    await retry;
  });

  it('refuses to download a file another tab is already downloading', async () => {
    const hash = 'a'.repeat(64);
    const locks = (navigator as unknown as { locks: MemoryLocks }).locks;
    const server = pendingServerCopy();
    const active = workspace.download(hash);
    await vi.advanceTimersByTimeAsync(0);
    const [name] = [...locks.held];
    server.fail(new Error('连接中断'));
    await active;
    expect(locks.held.size).toBe(0);
    locks.held.add(name!);
    await workspace.download(hash);
    await vi.advanceTimersByTimeAsync(250);
    expect(server.requests()).toBe(1);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', error: '另一个标签页正在下载这个文件' }]);
  });

  it('clears only finished history and keeps an active download cancellable', async () => {
    await workspace.download('a'.repeat(64));
    pendingServerCopy();
    const active = workspace.download('c'.repeat(64));
    await vi.advanceTimersByTimeAsync(250);
    const running = workspace.transfers().find(item => item.state === 'running')!;
    workspace.clearFinishedTransfers();
    expect(workspace.transfers()).toMatchObject([{ id: running.id, state: 'running' }]);
    workspace.cancel(running.id);
    await active;
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()).toMatchObject([{ id: running.id, state: 'cancelled' }]);
    workspace.clearFinishedTransfers();
    expect(workspace.transfers()).toEqual([]);
  });
});

describe('P2PWorkspace resumable downloads', () => {
  const bytes = Uint8Array.from({ length: 10 }, (_, index) => index + 1);
  const content = (): File => new File([bytes], '大文件.bin');
  const otherPeer: SignalingPeer = {
    key: 'other-instance',
    principal: 'third-user',
    deviceId: 'third-device',
    userName: '第三人',
    deviceName: '客厅电脑'
  };
  let workspace: P2PWorkspace;

  /** 一台持有完整文件的在线设备：记下被要过哪些块；送完前 `limit` 块、对方也写完之后断开。 */
  const holderSession = (limit = Infinity) => {
    const requested: number[] = [];
    const session = {
      request: async (_protocol: string, call: { readonly params?: unknown }) => {
        const { contentHash, offset, size } = call.params as { contentHash: string; offset: number; size: number };
        requested.push(offset / 2);
        if (offset / 2 >= limit) {
          await untilKept(contentHash, [...Array(limit).keys()]);
          throw new Error('对端断开');
        }
        return { result: null, payload: bytes.slice(offset, offset + size) };
      }
    } as unknown as P2PPeerSession;
    return { requested, session };
  };
  const finished = async (contentHash: string): Promise<void> => {
    await workspace.download(contentHash);
    await vi.advanceTimersByTimeAsync(250);
  };

  /** 下载一次，并在 `arm` 指定的时刻由用户取消。 */
  const finishedAfterCancelling = async (contentHash: string, arm: (cancel: () => void) => void): Promise<void> => {
    const session = await network.connect(peer.key);
    let connected: (session: P2PPeerSession) => void = () => undefined;
    network.connect.mockReturnValueOnce(new Promise(resolve => (connected = resolve)));
    const active = workspace.download(contentHash);
    // 停在连接上，等传输列表里有了这次下载、装好取消时机再放行
    await vi.advanceTimersByTimeAsync(250);
    const { id } = workspace.transfers()[0]!;
    arm(() => workspace.cancel(id));
    connected(session);
    await active;
    await vi.advanceTimersByTimeAsync(250);
  };
  /** 文件正交给 storage 插件时取消：插件不接取消信号，照样会存完。 */
  const cancelWhileStoring = (cancel: () => void): void => {
    storage.store.mockImplementationOnce(async (hash, file) => {
      cancel();
      held.set(hash, file);
    });
  };

  beforeEach(async () => {
    workspace = prepareWorkspace();
    await workspace.start();
  });
  afterEach(cleanUp);

  it('AC#1 asks the same holder only for the chunks it has not delivered yet', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    network.connect.mockResolvedValue(holderSession(2).session);
    await finished(record.contentHash);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', bytes: 4 }]);
    expect(keptChunks(record.contentHash)).toEqual(['0', '1']);
    expect(storage.store).not.toHaveBeenCalled();

    const again = holderSession();
    network.connect.mockResolvedValue(again.session);
    await finished(record.contentHash);
    expect(again.requested.sort()).toEqual([2, 3, 4]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(opfs.files()).toEqual([]);
    // 重试接着的是同一次下载：旧的失败记录由它取代，进度从已完成的块算起
    expect(workspace.transfers()).toMatchObject([
      { state: 'done', bytes: 10, resumedBytes: 4, chunks: ['resumed', 'resumed', '书房电脑', '书房电脑', '书房电脑'] }
    ]);
  });

  it('AC#2 continues from another holder without fetching the finished chunks again', async () => {
    const record = await recordFor(content());
    addRecord(record);
    addRecord(await recordFor(content(), { principal: otherPeer.principal, deviceId: otherPeer.deviceId }));
    presence.next([peer]);
    network.connect.mockResolvedValue(holderSession(3).session);
    await finished(record.contentHash);
    expect(keptChunks(record.contentHash)).toEqual(['0', '1', '2']);

    presence.next([otherPeer]);
    const other = holderSession();
    network.connect.mockResolvedValue(other.session);
    await finished(record.contentHash);
    expect(network.connect).toHaveBeenLastCalledWith(otherPeer.key);
    expect(other.requested.sort()).toEqual([3, 4]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', sources: ['客厅电脑'] }]);
  });

  it('AC#3 fetches a kept chunk again once its bytes no longer match the manifest', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    network.connect.mockResolvedValue(holderSession(3).session);
    await finished(record.contentHash);
    await opfs.put(`${INCOMING_DIRECTORY}/user/${record.contentHash}/1`, new Uint8Array([99, 99]));

    const again = holderSession();
    network.connect.mockResolvedValue(again.session);
    await finished(record.contentHash);
    expect(again.requested.sort()).toEqual([1, 3, 4]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(workspace.transfers()).toMatchObject([
      { state: 'done', bytes: 10, chunks: ['resumed', '书房电脑', 'resumed', '书房电脑', '书房电脑'] }
    ]);
  });

  it('AC#6 deletes what was downloaded when the user cancels, and starts over next time', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    const delivered = holderSession();
    let release: () => void = () => undefined;
    network.connect.mockResolvedValue({
      request: async (
        protocol: string,
        call: { readonly method: string; readonly params: { readonly offset: number } }
      ) => {
        if (call.params.offset >= 4) await new Promise<void>(resolve => (release = resolve));
        return delivered.session.request(protocol, call);
      }
    } as unknown as P2PPeerSession);
    const active = workspace.download(record.contentHash);
    await untilKept(record.contentHash, [0, 1]);
    await vi.advanceTimersByTimeAsync(250);
    workspace.cancel(workspace.transfers()[0]!.id);
    await active;
    release();
    await vi.advanceTimersByTimeAsync(250);
    expect(opfs.files()).toEqual([]);
    expect(workspace.transfers()).toMatchObject([{ state: 'cancelled' }]);

    const again = holderSession();
    network.connect.mockResolvedValue(again.session);
    await finished(record.contentHash);
    expect(again.requested.sort()).toEqual([0, 1, 2, 3, 4]);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', resumedBytes: 0 }]);
  });

  it('cancelling a retry that is still connecting also deletes the chunks kept from the earlier failure', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    network.connect.mockResolvedValue(holderSession(2).session);
    await finished(record.contentHash);
    expect(keptChunks(record.contentHash)).toEqual(['0', '1']);

    network.connect.mockReturnValue(new Promise(() => undefined));
    const active = workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()).toMatchObject([{ state: 'running', bytes: 4 }]);
    workspace.cancel(workspace.transfers()[0]!.id);
    await active;
    expect(opfs.files()).toEqual([]);
  });

  it('AC#6 cancels during the final re-read of the chunks: nothing is stored, shared or left on disk', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    network.connect.mockResolvedValue(holderSession().session);
    await finishedAfterCancelling(record.contentHash, cancel => {
      // 从头下载时，第一次读回块就是收齐之后的整份复核
      const getFile = MemoryFileHandle.prototype.getFile;
      vi.spyOn(MemoryFileHandle.prototype, 'getFile').mockImplementation(function (this: MemoryFileHandle) {
        cancel();
        return getFile.call(this);
      });
    });
    expect(storage.store).not.toHaveBeenCalled();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(opfs.files()).toEqual([]);
    expect(workspace.transfers()).toMatchObject([{ state: 'cancelled' }]);
  });

  it('AC#6 cancels while the file is handed to the storage plugin: the copy is removed again and not shared', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    network.connect.mockResolvedValue(holderSession().session);
    await finishedAfterCancelling(record.contentHash, cancelWhileStoring);
    expect(storage.store).toHaveBeenCalledOnce();
    expect(persistence.save).not.toHaveBeenCalled();
    expect(held.has(record.contentHash)).toBe(false);
    expect(opfs.files()).toEqual([]);
    expect(workspace.transfers()).toMatchObject([{ state: 'cancelled' }]);
  });

  it('cancelling late never deletes a copy that was on this device before, e.g. from another tab', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    // 另一个标签页刚下完，它登记的记录还没传到本页
    held.set(record.contentHash, content());
    network.connect.mockResolvedValue(holderSession().session);
    await finishedAfterCancelling(record.contentHash, cancelWhileStoring);
    expect(workspace.transfers()).toMatchObject([{ state: 'cancelled' }]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
  });

  it('keeps the finished chunks when this device runs out of space', async () => {
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    network.connect.mockResolvedValue({
      request: async (
        _protocol: string,
        call: { readonly params: { readonly offset: number; readonly size: number } }
      ) => {
        const { offset, size } = call.params;
        if (offset === 4) {
          await untilKept(record.contentHash, [0, 1]);
          writeFaults.next = { prefix: INCOMING_DIRECTORY, error: new DOMException('磁盘已满', 'QuotaExceededError') };
        }
        return { result: null, payload: bytes.slice(offset, offset + size) };
      }
    } as unknown as P2PPeerSession);
    await finished(record.contentHash);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', error: expect.stringContaining('磁盘已满') }]);
    expect(keptChunks(record.contentHash)).toEqual(expect.arrayContaining(['0', '1']));
    expect(storage.store).not.toHaveBeenCalled();
  });
});

describe('P2PWorkspace resumes from the server copy', () => {
  const bytes = Uint8Array.from({ length: 10 }, (_, index) => index + 1);
  let workspace: P2PWorkspace;
  let ranges: (string | null)[];

  /** 真实 Worker 的样子：带 `Range` 回 206；`cutAfter` 时送出这么多字节后断开。 */
  const serve = (cutAfter = Infinity): void => {
    fetcher.mockImplementation(async (url, init) => {
      if (String(url).includes('/api/me')) return new Response(JSON.stringify({ activated: true }));
      const range = new Headers(init?.headers).get('range');
      ranges.push(range);
      const [start, last] = /^bytes=(\d+)-(\d+)$/
        .exec(range ?? '')
        ?.slice(1)
        .map(Number) ?? [0, bytes.length - 1];
      const part = bytes.slice(start, last! + 1);
      let sent = false;
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (sent) return part.length > cutAfter ? controller.error(new Error('连接中断')) : controller.close();
            sent = true;
            controller.enqueue(part.slice(0, cutAfter));
          }
        },
        { highWaterMark: 0 }
      );
      const headers = { 'content-range': `bytes ${start}-${last}/${bytes.length}` };
      return new Response(body, range ? { status: 206, headers } : { status: 200 });
    });
  };
  const settle = async (contentHash: string): Promise<void> => {
    await workspace.download(contentHash);
    await vi.advanceTimersByTimeAsync(250);
  };

  beforeEach(async () => {
    ranges = [];
    workspace = prepareWorkspace();
    await workspace.start();
  });
  afterEach(cleanUp);

  it('AC#5 asks the server only for the chunks that are not on this device yet', async () => {
    const record = await recordFor(new File([bytes], '大文件.bin'), remotePrincipal, true);
    addRecord(record);
    serve(5);
    await settle(record.contentHash);
    expect(ranges).toEqual([null]);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', route: 'server', bytes: 4, error: '连接中断' }]);
    expect(keptChunks(record.contentHash)).toEqual(['0', '1']);

    serve();
    await settle(record.contentHash);
    expect(ranges).toEqual([null, 'bytes=4-9']);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(opfs.files()).toEqual([]);
    expect(workspace.transfers()).toMatchObject([
      {
        state: 'done',
        route: 'server',
        bytes: 10,
        resumedBytes: 4,
        chunks: ['resumed', 'resumed', 'server', 'server', 'server']
      }
    ]);
  });

  it('AC#5 fetches a damaged chunk and the missing tail as two separate ranges', async () => {
    const record = await recordFor(new File([bytes], '大文件.bin'), remotePrincipal, true);
    addRecord(record);
    serve(7);
    await settle(record.contentHash);
    await opfs.put(`${INCOMING_DIRECTORY}/user/${record.contentHash}/1`, new Uint8Array([99, 99]));
    serve();
    await settle(record.contentHash);
    expect(ranges.slice(1)).toEqual(['bytes=2-3', 'bytes=6-9']);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
  });
});

describe('P2PWorkspace unfinished downloads after a reload', () => {
  const bytes = Uint8Array.from({ length: 10 }, (_, index) => index + 1);
  let record: P2PManifestRecord;
  let workspace: P2PWorkspace;
  /** 在线持有者被要过哪些块。 */
  let requested: number[];

  /** 上一次打开页面时留下的部分：盘上有头两块。 */
  const leaveHalf = async (owner = 'user'): Promise<void> => {
    const directory = `${INCOMING_DIRECTORY}/${owner}/${record.contentHash}`;
    const { fileName, size, chunkSize } = record;
    await opfs.put(
      `${directory}/manifest.json`,
      new TextEncoder().encode(JSON.stringify({ fileName, size, chunkSize }))
    );
    await opfs.put(`${directory}/0`, bytes.slice(0, 2));
    await opfs.put(`${directory}/1`, bytes.slice(2, 4));
  };
  const open = async (): Promise<void> => {
    await workspace.start();
    addRecord(record);
    presence.next([peer]);
  };
  const settle = async (contentHash: string): Promise<void> => {
    await workspace.download(contentHash);
    await vi.advanceTimersByTimeAsync(250);
  };

  beforeEach(async () => {
    workspace = prepareWorkspace();
    record = await recordFor(new File([bytes], '大文件.bin'));
    requested = [];
    network.connect.mockResolvedValue({
      request: async (
        _protocol: string,
        call: { readonly params: { readonly offset: number; readonly size: number } }
      ) => {
        const { offset, size } = call.params;
        requested.push(offset / 2);
        return { result: null, payload: bytes.slice(offset, offset + size) };
      }
    } as unknown as P2PPeerSession);
  });
  afterEach(cleanUp);

  it('AC#4 lists the unfinished download after reopening and continues it from the finished chunks', async () => {
    await leaveHalf();
    await open();
    expect(workspace.partials()).toMatchObject([{ contentHash: record.contentHash, fileName: '大文件.bin', size: 10 }]);
    expect(workspace.transfers()).toMatchObject([
      {
        contentHash: record.contentHash,
        fileName: '大文件.bin',
        state: 'interrupted',
        bytes: 4,
        chunks: ['resumed', 'resumed', null, null, null]
      }
    ]);

    await settle(workspace.transfers()[0]!.contentHash);
    expect(requested.sort()).toEqual([2, 3, 4]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(workspace.partials()).toEqual([]);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', resumedBytes: 4 }]);
  });

  it('starts the progress of a retry from the kept chunks even before the part is opened', async () => {
    await leaveHalf();
    await open();
    const { locks } = navigator as unknown as { locks: MemoryLocks };
    const request = locks.request.bind(locks);
    let openPart: () => void = () => undefined;
    vi.spyOn(locks, 'request').mockImplementation(async (name, options, task) => {
      await new Promise<void>(resolve => (openPart = resolve));
      return request(name, options, task);
    });
    const active = workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()).toMatchObject([{ state: 'running', bytes: 4 }]);
    openPart();
    await active;
  });

  it('replaces the previous failure on the list the moment a retry starts', async () => {
    await leaveHalf();
    await open();
    network.connect.mockRejectedValueOnce(new Error('连接超时'));
    await settle(record.contentHash);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', error: '连接超时' }]);

    const active = workspace.download(record.contentHash);
    const listed = workspace.transfers();
    await active;
    expect(listed).toMatchObject([{ state: 'running', error: null, bytes: 4 }]);
  });

  it('AC#6 cancelling before the part is opened stops at once instead of waiting for the connections', async () => {
    await leaveHalf();
    await open();
    const { locks } = navigator as unknown as { locks: MemoryLocks };
    const request = locks.request.bind(locks);
    let openPart: () => void = () => undefined;
    vi.spyOn(locks, 'request').mockImplementationOnce(async (name, options, task) => {
      await new Promise<void>(resolve => (openPart = resolve));
      return request(name, options, task);
    });
    network.connect.mockReturnValue(new Promise(() => undefined));
    void workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    workspace.cancel(workspace.transfers()[0]!.id);
    openPart();
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()).toMatchObject([{ state: 'cancelled' }]);
    expect(network.connect).not.toHaveBeenCalled();
    expect(opfs.files()).toEqual([]);
  });

  it('shows one row per file: a live download or its failure stands in for the kept part', async () => {
    await leaveHalf();
    await open();
    network.connect.mockRejectedValue(new Error('连接超时'));
    await settle(record.contentHash);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', bytes: 4 }]);

    // 清理记录不删文件：留着的部分仍能从列表接着下载
    workspace.clearFinishedTransfers();
    expect(workspace.transfers()).toMatchObject([{ state: 'interrupted', bytes: 4 }]);
  });

  it('stops offering to resume a file another tab has finished, and a retry does not fetch it again', async () => {
    await leaveHalf();
    await open();
    network.connect.mockRejectedValueOnce(new Error('连接超时'));
    await settle(record.contentHash);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed' }]);

    // 另一个标签页下完并登记了：块已删，字节在 storage 插件里，记录同步到本页
    await opfs.removeEntry(INCOMING_DIRECTORY, { recursive: true });
    held.set(record.contentHash, new File([bytes], record.contentHash));
    addRecord(await recordFor(new File([bytes], '大文件.bin'), localPrincipal));
    await settle(record.contentHash);
    expect(requested).toEqual([]);
    expect(storage.store).not.toHaveBeenCalled();
    expect(workspace.transfers()).toMatchObject([{ state: 'done' }]);

    workspace.clearFinishedTransfers();
    expect(workspace.transfers()).toEqual([]);
  });

  it('no longer lists the kept part of a file this device holds by now', async () => {
    await leaveHalf();
    await open();
    expect(workspace.transfers()).toMatchObject([{ state: 'interrupted' }]);
    addRecord(await recordFor(new File([bytes], '大文件.bin'), localPrincipal));
    expect(workspace.transfers()).toEqual([]);
  });

  it('AC#7 deleting the unfinished download removes its bytes and takes it off the transfer list', async () => {
    await leaveHalf();
    await open();
    network.connect.mockRejectedValueOnce(new Error('连接超时'));
    await settle(record.contentHash);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed' }]);

    await workspace.removePartial(record.contentHash);
    expect(opfs.files()).toEqual([]);
    expect(workspace.partials()).toEqual([]);
    expect(workspace.transfers()).toEqual([]);

    await settle(record.contentHash);
    expect(requested.sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('refuses to delete a part that is being downloaded and leaves it alone', async () => {
    await leaveHalf();
    await open();
    network.connect.mockReturnValue(new Promise(() => undefined));
    const active = workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    await expect(workspace.removePartial(record.contentHash)).rejects.toThrow('正在下载');
    expect(keptChunks(record.contentHash)).toEqual(['0', '1']);
    expect(workspace.transfers()).toMatchObject([{ state: 'running' }]);
    workspace.cancel(workspace.transfers()[0]!.id);
    await active;
  });

  it('AC#8 neither lists nor reuses the part another account left on this device', async () => {
    await leaveHalf('alice');
    await open();
    expect(workspace.partials()).toEqual([]);
    expect(workspace.transfers()).toEqual([]);

    await settle(record.contentHash);
    expect(requested.sort()).toEqual([0, 1, 2, 3, 4]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(keptChunks(record.contentHash, 'alice')).toEqual(['0', '1']);
  });
});

describe('P2PWorkspace file lifecycle', () => {
  let workspace: P2PWorkspace;
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const content = (): File => new File([bytes], '相册.bin');
  beforeEach(() => {
    workspace = prepareWorkspace();
  });
  afterEach(cleanUp);

  it('requires authentication and reports startup failures without retrying partial initialization', async () => {
    expect(workspace.myHolderId()).toBeNull();
    await expect(workspace.share(content(), false)).rejects.toThrow('workspace has not started');
    await expect(workspace.connect(peer.key)).rejects.toThrow('workspace has not started');
    auth.session.mockReturnValue(null);
    const first = workspace.start();
    expect(workspace.start()).toBe(first);
    await expect(first).rejects.toThrow('not signed in');
    expect(workspace.phase()).toBe('failed');
    expect(workspace.startError()).toBe('not signed in');
    expect(persistence.connect).not.toHaveBeenCalled();
  });

  it('retains the cause of a database startup failure for troubleshooting', async () => {
    persistence.connect.mockRejectedValue(new Error('本地库无法打开', { cause: new Error('磁盘已满') }));
    await expect(workspace.start()).rejects.toThrow('本地库无法打开');
    expect(workspace.startError()).toBe('本地库无法打开：磁盘已满');
  });

  it('registers the device while the local database is still connecting', async () => {
    let resolveDevice!: (device: { id: string; name: string }) => void;
    device.ensureDevice.mockReturnValue(
      new Promise(resolve => {
        resolveDevice = resolve;
      })
    );
    let resolveConnect!: () => void;
    persistence.connect.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          resolveConnect = resolve;
        })
    );
    const starting = workspace.start();
    await vi.advanceTimersByTimeAsync(0);
    // 本地库连接已开始、设备登记尚未完成——两者并行，登记往返不占启动时间。
    expect(persistence.connect).toHaveBeenCalledWith('local');
    expect(workspace.device()).toBeNull();
    resolveDevice({ id: 'local-device', name: '本机' });
    await vi.advanceTimersByTimeAsync(0);
    expect(workspace.device()).toEqual({ id: 'local-device', name: '本机' });
    resolveConnect();
    await starting;
    expect(workspace.phase()).toBe('ready');
  });

  it('keeps local bytes in the storage plugin and migrates the previous version’s files before serving peers', async () => {
    let finishMigration!: () => void;
    storage.migrateLegacy.mockReturnValue(
      new Promise<void>(resolve => {
        finishMigration = resolve;
      })
    );
    const starting = workspace.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(storage.created).toHaveBeenCalledWith(storage.service);
    expect(storage.migrateLegacy).toHaveBeenCalledOnce();
    // 迁完之前不上线：对端问不到一个还在旧目录里的文件
    expect(network.signalOptions).not.toHaveBeenCalled();
    expect(network.peerOptions).not.toHaveBeenCalled();
    expect(workspace.phase()).toBe('starting');
    finishMigration();
    await starting;
    expect(network.signalOptions).toHaveBeenCalledOnce();
    expect(workspace.phase()).toBe('ready');
  });

  it('does not go online when the previous version’s files cannot be migrated', async () => {
    storage.migrateLegacy.mockRejectedValue(new Error('迁移旧文件失败', { cause: new Error('磁盘已满') }));
    await expect(workspace.start()).rejects.toThrow('迁移旧文件失败');
    expect(workspace.phase()).toBe('failed');
    expect(workspace.startError()).toBe('迁移旧文件失败：磁盘已满');
    expect(network.signalOptions).not.toHaveBeenCalled();
  });

  it('publishes a real local file only after storing it and keeps repeat sharing idempotent', async () => {
    await workspace.start();
    expect(workspace.phase()).toBe('ready');
    const selected = content();
    await workspace.share(selected, false);
    const shared = workspace.files()[0]!;
    expect(shared.heldHere).toBe(true);
    expect(shared.holderViews).toMatchObject([{ mine: true, label: '本机' }]);
    expect(held.get(shared.contentHash)).toBe(selected);
    expect(shared.serverCopy).toBe(false);
    expect(shared.manifest.holderId).toBe(deriveHolderId(localPrincipal));
    expect(fetcher.mock.calls.filter(([url]) => !String(url).includes('/api/me'))).toEqual([]);
    await workspace.share(selected, false);
    expect(workspace.files()).toHaveLength(1);
    expect(persistence.save).toHaveBeenCalledTimes(1);
    expect(persistence.push).toHaveBeenCalledTimes(2);
  });

  it.each(['https://attacker.invalid/collect', '//attacker.invalid/collect'])(
    'never sends credentials to an external fallback %s',
    async sourceUrl => {
      await workspace.start();
      const record = { ...(await recordFor(content(), remotePrincipal, true)), sourceUrl };
      addRecord(record);
      await workspace.download(record.contentHash);
      expect(fetcher.mock.calls.some(([url]) => String(url).includes('attacker.invalid'))).toBe(false);
      expect(storage.store).not.toHaveBeenCalled();
    }
  );

  it('downloads a same-origin absolute URL with credentials and refuses redirects', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord({ ...record, sourceUrl: `${location.origin}${record.sourceUrl!}` });
    fetcher.mockResolvedValueOnce(new Response(bytes));
    await workspace.download(record.contentHash);
    expect(fetcher).toHaveBeenCalledWith(
      record.sourceUrl,
      expect.objectContaining({
        headers: { authorization: 'Bearer access-token' },
        redirect: 'error'
      })
    );
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
  });

  it('publishes a server copy added to an existing local share and retains it on a local-only reshare', async () => {
    await workspace.start();
    await workspace.share(content(), false);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await workspace.share(content(), true);
    expect(workspace.files()[0]?.manifest.sourceUrl).toBe(`/api/files/enc/${'e'.repeat(64)}`);
    await workspace.share(content(), false);
    expect(workspace.files()[0]?.manifest.sourceUrl).toBe(`/api/files/enc/${'e'.repeat(64)}`);
  });

  it('downloads using the complete server-copy manifest when the newest holder is peer-only', async () => {
    await workspace.start();
    const older = {
      ...(await recordFor(content(), remotePrincipal, true)),
      sourceUrl: `/api/files/enc/${'e'.repeat(64)}`,
      updatedAt: 1
    };
    envelopeApi.envelopeFor.mockResolvedValue({ kid: 'p256-1', epk: 'epk', iv: 'iv', ct: 'ct', tag: 'tag' });
    const newer = {
      ...(await recordFor(content(), { principal: 'new-user', deviceId: 'new-device' }, false, 4)),
      updatedAt: 2
    };
    addRecord(older);
    addRecord(newer);
    fetcher.mockResolvedValueOnce(new Response(bytes));
    await workspace.download(older.contentHash);
    expect(fetcher).toHaveBeenCalledWith(older.sourceUrl, expect.any(Object));
    expect(await bytesOf(held.get(older.contentHash))).toEqual([...bytes]);
    expect(persistence.save.mock.calls.at(-1)?.[0].sourceUrl).toBe(older.sourceUrl);
  });

  it('keeps old ciphertext decryptable after identical bytes are shared twice using real WebCrypto', async () => {
    const real = await vi.importActual<typeof fallbackCrypto>('./fallback-crypto');
    vi.mocked(fallbackCrypto.generateContentKey).mockImplementation(real.generateContentKey);
    vi.mocked(fallbackCrypto.encodeEncryptedBlob).mockImplementation(real.encodeEncryptedBlob);
    vi.mocked(fallbackCrypto.sha256Hex).mockImplementation(real.sha256Hex);
    vi.mocked(fallbackCrypto.sealContentKey).mockImplementation(real.sealContentKey);
    vi.mocked(fallbackCrypto.openContentKey).mockImplementation(real.openContentKey);
    vi.mocked(fallbackCrypto.importDevicePrivateKey).mockImplementation(real.importDevicePrivateKey);
    vi.mocked(fallbackCrypto.importDevicePublicKey).mockImplementation(real.importDevicePublicKey);
    vi.mocked(fallbackCrypto.decodeEncryptedStream).mockImplementation(real.decodeEncryptedStream);
    const pair = await real.generateDeviceKeyPair();
    deviceKeys.ensureDeviceKeyPair.mockResolvedValue(pair);
    teamKeys.teamDeviceKeys.mockResolvedValue([{ deviceId: 'local-device', publicKeyBase64: pair.publicKeyBase64 }]);
    const storedEnvelopes = new Map<string, Parameters<typeof writeEnvelopes>[1][number]>();
    envelopeApi.writeEnvelopes.mockImplementation(async (_client, rows) => {
      for (const row of rows) storedEnvelopes.set(`${row.encHash}:${row.recipientDeviceId}`, row);
    });
    envelopeApi.envelopeFor.mockImplementation(
      async (_client, _hash, deviceId, encHash) => storedEnvelopes.get(`${encHash}:${deviceId}`) ?? null
    );
    await workspace.start();
    const copies = new Map<string, Uint8Array<ArrayBuffer>>();
    fetcher.mockImplementation(async (url, init) => {
      if (init?.method === 'PUT') {
        copies.set(String(url), new Uint8Array(await (init.body as Blob).arrayBuffer()));
        return new Response(null, { status: 201 });
      }
      return new Response(copies.get(String(url)));
    });
    await workspace.share(content(), true);
    const original = workspace.files()[0]!.manifest;
    await workspace.share(content(), true);
    expect(copies.size).toBe(2);
    await workspace.revoke(original.contentHash);
    addRecord(createManifestRecord(original, { principal: remotePrincipal }));
    await workspace.download(original.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()[0]?.state).toBe('done');
    expect(await bytesOf(held.get(original.contentHash))).toEqual([...bytes]);
  });

  it('ignores a corrupt team key without stopping a valid encrypted share', async () => {
    const real = await vi.importActual<typeof fallbackCrypto>('./fallback-crypto');
    const pair = await real.generateDeviceKeyPair();
    vi.mocked(fallbackCrypto.importDevicePublicKey).mockImplementation(real.importDevicePublicKey);
    vi.mocked(fallbackCrypto.sealContentKey).mockImplementation(real.sealContentKey);
    vi.mocked(fallbackCrypto.generateContentKey).mockImplementation(real.generateContentKey);
    teamKeys.teamDeviceKeys.mockResolvedValue([
      { deviceId: 'valid-device', publicKeyBase64: pair.publicKeyBase64 },
      { deviceId: 'broken-device', publicKeyBase64: 'not-a-valid-spki' }
    ]);
    await workspace.start();
    fetcher.mockResolvedValueOnce(new Response(null, { status: 201 }));
    await expect(workspace.share(content(), true)).resolves.toBeUndefined();
    expect(envelopeApi.writeEnvelopes.mock.calls[0]?.[1]).toMatchObject([{ recipientDeviceId: 'valid-device' }]);
  });

  it('encrypts an opted-in server copy before uploading it, seals envelopes, and advertises the ciphertext URL', async () => {
    await workspace.start();
    fetcher.mockResolvedValueOnce(new Response('{}', { status: 201 }));
    const selected = content();
    await workspace.share(selected, true);
    const shared = workspace.files()[0]!;
    const encUrl = `/api/files/enc/${'e'.repeat(64)}`;
    expect(shared.serverCopy).toBe(true);
    expect(shared.manifest.sourceUrl).toBe(encUrl);
    const uploadCall = fetcher.mock.calls.find(
      ([url, init]) => String(url) === encUrl && (init as RequestInit).method === 'PUT'
    )!;
    const [url, init] = uploadCall;
    expect(url).toBe(encUrl);
    expect(init).toMatchObject({
      method: 'PUT',
      headers: { authorization: 'Bearer access-token', 'content-type': 'application/octet-stream' }
    });
    // 上传的是密文（mock 给每块加了 0xec 前缀），不是原文件
    const uploaded = new Uint8Array(await new Response(init!.body as BodyInit).arrayBuffer());
    expect(uploaded.byteLength).toBe(selected.size + 1);
    expect(uploaded[0]).toBe(0xec);
    // 给团队里每台登记了公钥的设备都封装了信封，直写 Supabase
    expect(envelopeApi.writeEnvelopes).toHaveBeenCalledTimes(1);
    expect(envelopeApi.writeEnvelopes.mock.calls[0]![1]).toMatchObject([
      { contentHash: shared.contentHash, recipientDeviceId: 'other-device', kid: 'p256-1' }
    ]);
  });

  it('does not advertise a file when its requested server copy fails', async () => {
    await workspace.start();
    fetcher.mockResolvedValueOnce(new Response('服务器空间不足', { status: 507 }));
    await expect(workspace.share(content(), true)).rejects.toThrow('encrypted upload failed (507): 服务器空间不足');
    expect(workspace.files()).toEqual([]);
    expect(persistence.save).not.toHaveBeenCalled();
    expect(envelopeApi.writeEnvelopes).not.toHaveBeenCalled();
  });

  it('creates a usable example file that follows the same sharing path', async () => {
    await workspace.start();
    await workspace.generateTestFile(1, false);
    const shared = workspace.files()[0]!;
    expect(shared.manifest.size).toBe(1024 * 1024);
    expect(shared.manifest.fileName).toMatch(/^random-1MiB-.*\.bin$/);
    expect(held.get(shared.contentHash)?.size).toBe(1024 * 1024);
    expect(shared.heldHere).toBe(true);
  });

  it('removes only the local holder and local bytes while retaining another device’s copy', async () => {
    await workspace.start();
    const selected = content();
    await workspace.share(selected, false);
    const shared = workspace.files()[0]!;
    addRecord(await recordFor(selected));
    await workspace.revoke(shared.contentHash);
    expect(workspace.files()).toHaveLength(1);
    expect(workspace.files()[0]?.heldHere).toBe(false);
    expect(workspace.files()[0]?.holderViews).toHaveLength(1);
    expect(held.has(shared.contentHash)).toBe(false);
    await expect(workspace.revoke(shared.contentHash)).rejects.toThrow('this device does not hold the file');
    expect(storage.remove).toHaveBeenCalledTimes(1);
  });

  it('saves the requested file through the browser and releases its object URL later', async () => {
    await workspace.start();
    await workspace.share(content(), false);
    const shared = workspace.files()[0]!;
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:saved-file');
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    let savedName = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      savedName = this.download;
    });
    await workspace.saveToDisk(shared.contentHash, '导出.bin');
    expect(savedName).toBe('导出.bin');
    expect(createUrl).toHaveBeenCalledWith(held.get(shared.contentHash));
    expect(revokeUrl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(revokeUrl).toHaveBeenCalledWith('blob:saved-file');
    await expect(workspace.saveToDisk('missing', 'missing.bin')).rejects.toThrow('not stored on this device');
  });

  it('keeps an established source reachable when discovery goes offline and remembers its label', async () => {
    await workspace.start();
    const record = await recordFor(content());
    addRecord(record);
    expect(workspace.files()[0]?.holderViews[0]?.label).toBe('其他设备');
    expect(workspace.files()[0]?.onlineSources).toBe(0);
    presence.next([peer]);
    expect(workspace.files()[0]?.onlineSources).toBe(1);
    expect(workspace.files()[0]?.holderViews[0]?.label).toBe('书房电脑');
    links.next([readyLink()]);
    presence.next([]);
    expect(workspace.reachable()).toEqual([peer]);
    expect(workspace.files()[0]?.onlineSources).toBe(1);
    links.next([{ ...readyLink(), state: 'closed', closeCode: 'peer_closed' }]);
    expect(workspace.files()[0]?.onlineSources).toBe(0);
    expect(workspace.files()[0]?.holderViews[0]?.label).toBe('书房电脑');
  });

  it('uses registered identity for reconnections and delegates explicit connect and disconnect actions', async () => {
    await workspace.start();
    const options = network.signalOptions.mock.calls[0]![0];
    await expect(options.credentials()).resolves.toEqual({
      accessToken: 'access-token',
      deviceId: 'local-device',
      instanceId: workspace.instanceId
    });
    network.connect.mockResolvedValue({} as P2PPeerSession);
    await workspace.connect(peer.key);
    workspace.disconnect('connection');
    expect(network.connect).toHaveBeenCalledWith(peer.key);
    expect(network.disconnect).toHaveBeenCalledWith('connection');
  });

  it('serves verified local bytes, denies unauthorized sharing, and refuses missing local content', async () => {
    await workspace.start();
    await workspace.share(content(), false);
    const shared = workspace.files()[0]!;
    const protocol = network.peerOptions.mock.calls[0]![0].protocols()[0]!;
    const request = {
      method: 'read',
      params: { contentHash: shared.contentHash, offset: 0, size: 4 },
      payload: new Uint8Array(),
      peer: { principal: remotePrincipal, instanceId: peer.key },
      signal: new AbortController().signal
    };
    await expect(protocol.handle(request)).resolves.toMatchObject({ payload: bytes });
    workspace.setFaults({ deny: true });
    await expect(protocol.handle(request)).rejects.toMatchObject({ code: 'unauthorized' });
    workspace.setFaults({ deny: false, corrupt: true, delayMs: 50 });
    const corrupted = protocol.handle(request);
    await vi.advanceTimersByTimeAsync(50);
    await expect(corrupted).resolves.toMatchObject({ payload: new Uint8Array([254, 2, 3, 4]) });
    held.set(shared.contentHash, new File(['x'], 'truncated.bin'));
    await expect(protocol.handle(request)).rejects.toMatchObject({ code: 'not_holder' });
    await expect(
      protocol.handle({ ...request, params: { contentHash: 'missing', offset: 0, size: 1 } })
    ).rejects.toMatchObject({ code: 'not_holder' });
  });

  it('downloads verified server bytes, commits them, and advertises this device as a new holder', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord(record);
    fetcher.mockResolvedValueOnce(new Response(bytes));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(opfs.files()).toEqual([]);
    expect(workspace.files()[0]?.heldHere).toBe(true);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', route: 'server', bytes: 4 }]);
    expect(fetcher).toHaveBeenCalledWith(
      `/api/files/${record.contentHash}`,
      expect.objectContaining({ headers: { authorization: 'Bearer access-token' } })
    );
  });

  it('decrypts an encrypted server copy with this device envelope before chunk verification', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord({ ...record, sourceUrl: `/api/files/enc/${'e'.repeat(64)}` });
    envelopeApi.envelopeFor.mockResolvedValue({ kid: 'p256-1', epk: 'epk', iv: 'iv', ct: 'ct', tag: 'tag' });
    fetcher.mockResolvedValueOnce(new Response(bytes));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(fetcher).toHaveBeenCalledWith(
      `/api/files/enc/${'e'.repeat(64)}`,
      expect.objectContaining({
        headers: { authorization: 'Bearer access-token', 'x-pool-fallback-encoding': '1' }
      })
    );
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(opfs.files()).toEqual([]);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', route: 'server', bytes: 4 }]);
  });

  it('fails an encrypted server download with a clear error when this device has no envelope', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord({ ...record, sourceUrl: `/api/files/enc/${'e'.repeat(64)}` });
    envelopeApi.envelopeFor.mockResolvedValue(null);
    fetcher.mockResolvedValueOnce(new Response(bytes));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(opfs.files()).toEqual([]);
    expect(storage.store).not.toHaveBeenCalled();
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', error: expect.stringContaining('没有解密信封') }]);
  });

  it('says why an encrypted server copy was rejected even when the browser crypto error carries no message', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord({ ...record, sourceUrl: `/api/files/enc/${'e'.repeat(64)}` });
    envelopeApi.envelopeFor.mockResolvedValue({ kid: 'p256-1', epk: 'epk', iv: 'iv', ct: 'ct', tag: 'tag' });
    // Chrome 里 AES-GCM 校验失败的 OperationError 消息是空串：原因只在 fallback-crypto 包装的那一层
    const rejected = new Error('fallback encryption: chunk 0 failed authentication', {
      cause: new DOMException('', 'OperationError')
    });
    vi.mocked(fallbackCrypto.decodeEncryptedStream).mockImplementationOnce(
      () => new ReadableStream<Uint8Array>({ pull: controller => controller.error(rejected) })
    );
    fetcher.mockResolvedValueOnce(new Response(bytes));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(opfs.files()).toEqual([]);
    expect(storage.store).not.toHaveBeenCalled();
    expect(workspace.transfers()).toMatchObject([
      { state: 'failed', error: 'fallback encryption: chunk 0 failed authentication' }
    ]);
  });

  it('keeps the chunks of a verified download it could not register, so the retry fetches nothing', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord(record);
    fetcher.mockResolvedValueOnce(new Response(bytes));
    persistence.save.mockRejectedValueOnce(new Error('本地库写入失败'));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(keptChunks(record.contentHash)).toEqual(['0', '1']);
    expect(workspace.files()[0]?.heldHere).toBe(false);
    expect(workspace.transfers()).toMatchObject([
      { state: 'failed', bytes: 4, error: '文件已下载并通过校验，但登记本机持有失败：本地库写入失败' }
    ]);

    fetcher.mockClear();
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(fetcher).not.toHaveBeenCalled();
    expect(workspace.files()[0]?.heldHere).toBe(true);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', bytes: 4, resumedBytes: 4 }]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(opfs.files()).toEqual([]);
  });

  it('keeps the chunks a failed peer delivered and takes only the rest from the server', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord(record);
    presence.next([peer]);
    const request = vi.fn<P2PPeerSession['request']>(async (_protocol, call) => {
      const range = call.params as { offset: number; size: number };
      if (range.offset > 0) {
        await untilKept(record.contentHash, [0]);
        throw new Error('对端断开');
      }
      return { result: null, payload: bytes.slice(range.offset, range.offset + range.size) };
    });
    network.connect.mockResolvedValue({ request } as unknown as P2PPeerSession);
    fetcher.mockResolvedValueOnce(
      new Response(bytes.slice(2), { status: 206, headers: { 'content-range': 'bytes 2-3/4' } })
    );
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(request).toHaveBeenCalled();
    expect(fetcher).toHaveBeenLastCalledWith(
      record.sourceUrl,
      expect.objectContaining({ headers: { authorization: 'Bearer access-token', range: 'bytes=2-3' } })
    );
    expect(workspace.transfers()).toMatchObject([
      { state: 'done', route: 'server', bytes: 4, chunks: ['书房电脑', 'server'], sources: ['书房电脑'] }
    ]);
  });

  it('keeps the latest signaling problem until signaling is online again or assigns a connection', async () => {
    await workspace.start();
    expect(workspace.signalingError()).toBeNull();
    const unavailable: SignalingProblem = { code: 'peer_unavailable', message: 'remote-instance is not online' };
    problems.next(unavailable);
    expect(workspace.signalingError()).toEqual(unavailable);
    offers.next({ type: 'connection', connectionId: 'connection', role: 'responder', peer, ticket: 'ticket' });
    expect(workspace.signalingError()).toBeNull();
    problems.next({ code: 'server_error', message: 'authentication host unavailable' });
    signalingState.next('offline');
    expect(workspace.signalingError()).toMatchObject({ code: 'server_error' });
    signalingState.next('online');
    expect(workspace.signalingError()).toBeNull();
  });

  it('leaves nothing behind when a server download fails before its first chunk, and does not announce a new local holder', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord(record);
    fetcher.mockResolvedValueOnce(new Response('missing', { status: 404 }));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(storage.store).not.toHaveBeenCalled();
    expect(opfs.files()).toEqual([]);
    expect(workspace.files()[0]?.heldHere).toBe(false);
    expect(workspace.transfers()[0]?.state).toBe('failed');
    expect(workspace.transfers()[0]?.error).toContain('404');
  });

  it('does not announce a holder when the verified bytes cannot be handed to the storage plugin, and keeps them for the retry', async () => {
    await workspace.start();
    const record = await recordFor(content(), remotePrincipal, true);
    addRecord(record);
    fetcher.mockResolvedValueOnce(new Response(bytes));
    storage.store.mockRejectedValueOnce(new DOMException('storage quota exceeded', 'QuotaExceededError'));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(keptChunks(record.contentHash)).toEqual(['0', '1']);
    expect(persistence.save).not.toHaveBeenCalled();
    expect(workspace.files()[0]?.heldHere).toBe(false);
    expect(workspace.transfers()).toMatchObject([{ state: 'failed', error: 'storage quota exceeded' }]);
  });

  it('downloads directly from a connected peer without requesting a server copy', async () => {
    await workspace.start();
    const record = await recordFor(content());
    addRecord(record);
    presence.next([peer]);
    const request = vi.fn<P2PPeerSession['request']>(async (_protocol, call) => {
      const range = call.params as { offset: number; size: number };
      return { result: null, payload: bytes.slice(range.offset, range.offset + range.size) };
    });
    network.connect.mockResolvedValue({ request } as unknown as P2PPeerSession);
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(request).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.filter(([url]) => !String(url).includes('/api/me'))).toEqual([]);
    expect(await bytesOf(held.get(record.contentHash))).toEqual([...bytes]);
    expect(workspace.transfers()).toMatchObject([{ state: 'done', route: 'p2p', sources: ['书房电脑'] }]);
  });

  it('reports an unavailable source without leaving anything on disk', async () => {
    await workspace.start();
    const record = await recordFor(content());
    addRecord(record);
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()[0]?.error).toContain('没有在线的持有者');
    presence.next([peer]);
    network.connect.mockRejectedValue(new Error('连接被拒绝', { cause: new Error('对端离线') }));
    await workspace.download(record.contentHash);
    await vi.advanceTimersByTimeAsync(250);
    expect(workspace.transfers()[0]?.error).toContain('连接被拒绝：对端离线');
    expect(opfs.files()).toEqual([]);
    await expect(workspace.download('missing')).rejects.toThrow('unknown file');
  });
});
