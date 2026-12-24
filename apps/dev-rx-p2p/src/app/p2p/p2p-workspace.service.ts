/**
 * P2P 工作区：把登录用户的设备、本地库与同步、信令、对端会话、本机文件与下载串起来，交给页面一组 signal。
 *
 * @remarks
 * - 持有声明是清单实体（P2P 插件登记），经 rx-plugin-sync 与 Supabase 同步；字节只走 P2P 会话或服务器回退。
 * - 本机「持有」以本设备的清单记录为准，字节经本地库的 storage 插件落盘（{@link HeldFiles}）。
 * - 下载中的块逐块落盘（{@link PartialDownloads}）：失败只停下，下次从已完成的块接着下载；用户取消才删掉（POOL-US-501）。
 * - 故障注入只影响本机作为供块端的行为，用来演示授权拒绝、坏块隔离与慢源调度。
 */
import {
  createAuthenticatedP2PFileManifest,
  createManifestRecord,
  createP2PFilesProtocol,
  createP2PFilesSource,
  deriveHolderId,
  downloadP2PFile,
  P2PFileManifestEntity,
  toAiaoRxManifestDocument,
  type P2PChunkSource,
  type P2PFileManifest,
  type P2PLocalContent,
  type P2PManifestRecord,
  type P2PPrincipal,
  type P2PProtocol,
  type P2PServerFallback
} from '@aiao/rx-plugin-p2p';
import { computed, inject, Injectable, signal } from '@angular/core';
import { fallbackSource } from '../../../shared/fallback-source';
import type { ReportCategory } from '../../../shared/reporting-protocol';
import type { SignalingPeer } from '../../../shared/signaling-protocol';
import { AuthService } from '../auth/auth.service';
import { groupSharedFiles, recordOf, type SharedFile } from '../db/manifest-records';
import { ManifestSync, type ManifestSyncTarget, type SyncStatus } from '../db/manifest-sync';
import { createP2PDatabase, LOCAL_ADAPTER, REMOTE_ADAPTER } from '../db/p2p-database';
import { ensureDeviceKeyPair } from '../device/device-keys';
import { defaultDeviceName, ensureDevice, type RegisteredDevice } from '../device/device-registration';
import { envelopeFor, writeEnvelopes } from '../device/fallback-envelopes';
import { supabaseDeviceApi } from '../device/supabase-device-api';
import { teamDeviceKeys } from '../device/team-device-keys';
import {
  decodeEncryptedStream,
  encodedRange,
  encodeEncryptedBlob,
  FALLBACK_ENCODING_HEADER,
  FALLBACK_ENCODING_VERSION,
  fallbackEncUrl,
  generateContentKey,
  importDevicePrivateKey,
  importDevicePublicKey,
  openContentKey,
  sealContentKey,
  sha256Hex,
  type DeviceKeyPair
} from './fallback-crypto';
import { HeldFiles, readRange } from './held-files';
import { PartialDownloads, type PartialDownload, type PartialFile } from './partial-downloads';
import { PeerLinks, type LinkView } from './peer-links';
import { fetchServerRange, resumedContent, type ByteRange, type ChunkRun } from './server-copy';
import { SignalingClient, type SignalingProblem, type SignalingState } from './signaling-client';
import { interruptedView, TransferProgress, type TransferView } from './transfer-progress';

/** 共享文件的一个持有者。 */
export interface HolderView {
  readonly holderId: string;
  /** 本设备。 */
  readonly mine: boolean;
  /** 设备名；没在线见过的设备显示“其他设备”。 */
  readonly label: string;
  /** 这台设备当前可直连的实例：信令在线，或已有就绪会话。 */
  readonly online: readonly SignalingPeer[];
}

/** 页面上的一个共享文件。 */
export interface SharedFileView extends SharedFile {
  readonly holderViews: readonly HolderView[];
  /** 本设备持有。 */
  readonly heldHere: boolean;
  /** 可以直连取块的在线持有实例数。 */
  readonly onlineSources: number;
}

/** 本机作为供块端的故障注入。 */
export interface DemoFaults {
  /** 拒绝授权：对端的块请求得到 `unauthorized`，会话不断。 */
  readonly deny: boolean;
  /** 篡改块：每块首字节取反，对端校验失败后隔离本机。 */
  readonly corrupt: boolean;
  /** 每块读盘前延迟（毫秒），演示多源调度向快的一方倾斜。 */
  readonly delayMs: number;
}

/** 进行中的一次下载。 */
interface DownloadRun {
  readonly file: SharedFileView;
  /** 下载开始时在线的持有实例。 */
  readonly peers: readonly SignalingPeer[];
  readonly progress: TransferProgress;
  readonly controller: AbortController;
}

/** 工作区启动阶段。 */
export type WorkspacePhase = 'idle' | 'starting' | 'ready' | 'failed';

const HEARTBEAT_INTERVAL_MS = 2000;
const HEARTBEAT_TIMEOUT_MS = 6000;
const TRANSFER_EMIT_MS = 200;
const RANDOM_FILL_LIMIT = 65_536;

/** 错误信息连同 `cause` 链：传输失败时包里只说「哪一块拿不到」，原因在 cause 上（例如对端拒绝授权）。 */
/** 错误连同原因链的消息；没有消息的一层（如浏览器 WebCrypto 的 `OperationError`）不留空段。 */
const messageOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause === undefined ? '' : messageOf(error.cause);
  return [error.message, cause].filter(Boolean).join('：');
};
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
const fileUrl = (contentHash: string): string => `/api/files/${contentHash}`;
/** 一段连续的块在明文文件里的字节区间。 */
const plainRange = ({ size, chunkSize }: P2PFileManifest, { first, end }: ChunkRun): ByteRange => ({
  start: first * chunkSize,
  end: Math.min(end * chunkSize, size)
});

const bareManifest = (manifest: P2PFileManifest, sourceUrl: string | undefined): P2PFileManifest => ({
  contentHash: manifest.contentHash,
  fileName: manifest.fileName,
  size: manifest.size,
  chunkSize: manifest.chunkSize,
  chunkHashes: [...manifest.chunkHashes],
  ...(sourceUrl ? { sourceUrl } : {})
});

/** P2P 工作区。 */
@Injectable({ providedIn: 'root' })
export class P2PWorkspace {
  readonly #auth = inject(AuthService);
  readonly #principal = signal<P2PPrincipal | null>(null);
  readonly #records = signal<readonly P2PManifestRecord[]>([]);
  readonly #entities = new Map<string, P2PFileManifestEntity>();
  readonly #knownLabels = new Map<string, string>();
  readonly #holderIds = new Map<string, string>();
  readonly #transfers = new Map<
    string,
    { readonly progress: TransferProgress; readonly controller: AbortController }
  >();
  /** 本页面打开以来的下载，最新的在前。 */
  readonly #liveTransfers = signal<readonly TransferView[]>([]);
  #starting: Promise<void> | null = null;
  #sync: ManifestSync | null = null;
  #links: PeerLinks | null = null;
  #signalingClient: SignalingClient | null = null;
  #transferTimer: ReturnType<typeof setTimeout> | undefined;
  #deviceKeys: DeviceKeyPair | null = null;
  #held: HeldFiles | null = null;
  #partials: PartialDownloads | null = null;

  /** 本页面这个运行实例的标识。 */
  readonly instanceId = crypto.randomUUID();
  readonly phase = signal<WorkspacePhase>('idle');
  readonly startError = signal<string | null>(null);
  readonly device = signal<RegisteredDevice | null>(null);
  readonly signalingState = signal<SignalingState>('offline');
  /** 信令最近报告的问题；重新上线、或信令又给本机分配了连接时清掉。 */
  readonly signalingError = signal<SignalingProblem | null>(null);
  readonly peers = signal<readonly SignalingPeer[]>([]);
  readonly links = signal<readonly LinkView[]>([]);
  readonly sync = signal<SyncStatus>({ phase: 'idle', error: null, lastSyncedAt: null });
  /** 留在本机、没下完的下载；下载进行中的变化要等它结束才反映到这里。 */
  readonly partials = signal<readonly PartialFile[]>([]);
  /** 传输列表：本页面打开以来的下载，加上之前留下、还没重新开始的。 */
  readonly transfers = computed<readonly TransferView[]>(() => {
    const live = this.#liveTransfers();
    const listed = new Set(live.filter(view => view.state !== 'done').map(view => view.contentHash));
    // 本机已经持有的不用再续传：块可能是另一个标签页刚凑齐的，本页的列表还没更新
    const waiting = this.partials().filter(
      ({ contentHash }) => !listed.has(contentHash) && !this.#myRecordOf(contentHash)
    );
    return [...live, ...waiting.map(interruptedView)];
  });
  readonly downloadingHashes = signal<ReadonlySet<string>>(new Set());
  readonly faults = signal<DemoFaults>({ deny: false, corrupt: false, delayMs: 0 });
  /** 邀请制激活状态（POOL-US-102）：checking / activated / needs-invite。 */
  readonly activation = signal<'checking' | 'activated' | 'needs-invite'>('checking');

  /** 本设备的 holderId。 */
  readonly myHolderId = computed(() => {
    const principal = this.#principal();
    return principal ? deriveHolderId(principal) : null;
  });

  /**
   * 可以直连取块的实例：信令里在线的，加上已有就绪会话的。
   * 信令断了 presence 清空，但已建立的会话不依赖服务器，照样能传（US-707 AC#2 / AC#6）。
   */
  readonly reachable = computed<readonly SignalingPeer[]>(() => {
    const byKey = new Map(this.peers().map(peer => [peer.key, peer]));
    for (const link of this.links()) if (link.state === 'ready') byKey.set(link.peer.key, link.peer);
    return [...byKey.values()];
  });

  /** 共享文件，最新的在前。 */
  readonly files = computed<readonly SharedFileView[]>(() => {
    const reachable = this.reachable();
    const mine = this.myHolderId();
    return groupSharedFiles(this.#records()).map(file => this.#fileView(file, reachable, mine));
  });

  /** 启动工作区（可重复调用）。 */
  start(): Promise<void> {
    this.#starting ??= this.#start().catch((error: unknown) => {
      this.phase.set('failed');
      this.startError.set(messageOf(error));
      throw error;
    });
    return this.#starting;
  }

  /** 共享一个本地文件；`upload` 时加密传到服务器作为回退（POOL-US-101），并给每台设备寄信封。 */
  async share(file: File, upload: boolean): Promise<void> {
    const manifest = await createAuthenticatedP2PFileManifest({
      principal: this.#requirePrincipal(),
      fileName: file.name,
      size: file.size,
      readChunk: (offset, size) => readRange(file, offset, size)
    });
    await this.#requireHeld().store(manifest.contentHash, file);
    const sourceUrl = upload ? await this.#uploadEncrypted(file, manifest) : undefined;
    await this.#claim(manifest, sourceUrl);
  }

  /** 生成一个随机内容的测试文件并共享。 */
  generateTestFile(sizeMiB: number, upload: boolean): Promise<void> {
    const bytes = new Uint8Array(sizeMiB * 1024 * 1024);
    for (let offset = 0; offset < bytes.length; offset += RANDOM_FILL_LIMIT) {
      crypto.getRandomValues(bytes.subarray(offset, offset + RANDOM_FILL_LIMIT));
    }
    const name = `random-${sizeMiB}MiB-${Date.now().toString(36)}.bin`;
    return this.share(new File([bytes], name, { type: 'application/octet-stream' }), upload);
  }

  /**
   * 下载一个共享文件：从全部在线持有者多源拉取，没有可用来源时回退服务器。
   *
   * @remarks
   * 上次没下完的部分还在本机时接着下载。失败只停下，已完成的块留给下一次；用户取消则把它们删掉。
   */
  async download(contentHash: string): Promise<void> {
    if (this.downloadingHashes().has(contentHash)) return;
    const file = this.files().find(item => item.contentHash === contentHash);
    if (!file) throw new Error(`unknown file ${contentHash}`);
    this.downloadingHashes.update(hashes => new Set([...hashes, contentHash]));
    const peers = file.holderViews.filter(holder => !holder.mine).flatMap(holder => holder.online);
    const run = this.#beginTransfer(file, peers);
    try {
      await this.#requirePartials()
        .use(file.manifest, partial => this.#downloadInto(partial, run))
        .catch((error: unknown) =>
          run.progress.finish(run.controller.signal.aborted ? 'cancelled' : 'failed', messageOf(error))
        );
      await this.#refreshPartials();
    } finally {
      this.downloadingHashes.update(hashes => new Set([...hashes].filter(hash => hash !== contentHash)));
    }
  }

  /**
   * 删掉一个未完成的下载：本机不再留它的块，传输列表也不再提供续传。
   *
   * @throws Error 它正在下载（本页面或另一个标签页）
   */
  async removePartial(contentHash: string): Promise<void> {
    if (this.downloadingHashes().has(contentHash)) throw new Error('这个文件正在下载，请先取消下载');
    await this.#requirePartials().remove(contentHash);
    this.#dropUnfinished(contentHash);
    this.#emitTransfers();
    await this.#refreshPartials();
  }

  /** 清除已结束的传输记录，保留文件、未完成的部分与正在进行的下载。 */
  clearFinishedTransfers(): void {
    for (const [id, { progress }] of this.#transfers)
      if (progress.view().state !== 'running') this.#transfers.delete(id);
    this.#emitTransfers();
  }

  /** 取消一次下载。 */
  cancel(transferId: string): void {
    this.#transfers.get(transferId)?.controller.abort(new Error('cancelled by user'));
  }

  /** 撤回本设备对某内容的持有声明，并删掉本机副本。 */
  async revoke(contentHash: string): Promise<void> {
    const mine = this.#myRecordOf(contentHash);
    const entity = mine ? this.#entities.get(mine.id) : undefined;
    if (!entity) throw new Error('this device does not hold the file');
    await entity.remove();
    await this.#requireHeld().remove(contentHash);
    await this.#requireSync().push();
  }

  /** 把本机持有的文件存到磁盘。 */
  async saveToDisk(contentHash: string, fileName: string): Promise<void> {
    const file = await this.#requireHeld().open(contentHash);
    if (!file) throw new Error('the file is not stored on this device');
    const url = URL.createObjectURL(file);
    const anchor = Object.assign(document.createElement('a'), { href: url, download: fileName });
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  /** 与一台在线设备建立会话。 */
  async connect(peerKey: string): Promise<void> {
    await this.#requireLinks().connect(peerKey);
  }

  /** 结束一条连接。 */
  disconnect(connectionId: string): void {
    this.#requireLinks().disconnect(connectionId);
  }

  /** 查询激活状态（启动后调用一次）；未激活时页面只给邀请码入口。 */
  async checkActivation(): Promise<void> {
    const response = await fetch('/api/me', {
      headers: { authorization: `Bearer ${await this.#auth.accessToken()}` }
    });
    if (!response.ok) throw new Error(`activation check responded ${response.status}`);
    const state = (await response.json()) as { activated: boolean; activationRequired: boolean };
    this.activation.set(state.activationRequired && !state.activated ? 'needs-invite' : 'activated');
  }

  /** 用邀请码激活本账号；码无效、已用或已作废时为 false。 */
  async activateInvite(code: string): Promise<boolean> {
    const response = await fetch('/api/invite', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await this.#auth.accessToken()}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ code })
    });
    if (!response.ok && response.status !== 409) {
      throw new Error(`invite activation responded ${response.status}`);
    }
    const result = (await response.json()) as { activated: boolean };
    if (result.activated) {
      this.activation.set('activated');
      // 未激活时信令 hello 被拒且不自动重连：激活后主动重连（start() 对已拒绝的连接安全）
      if (this.signalingState() === 'rejected') this.#signalingClient?.start();
    }
    return result.activated;
  }

  /** 举报一个文件（按内容哈希，附服务器副本地址）或账号；同一举报人重复举报同一目标时 created 为 false。 */
  async report(
    target: { contentHash: string; sourceUrl?: string } | { accountId: string },
    category: ReportCategory
  ): Promise<{ created: boolean }> {
    if ('contentHash' in target && target.sourceUrl) {
      const source = fallbackSource(target.sourceUrl, target.contentHash, location.origin);
      if (!source) throw new Error('不支持的服务器副本地址');
      target = { ...target, sourceUrl: source.path };
    }
    const response = await fetch('/api/reports', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await this.#auth.accessToken()}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({ target, category })
    });
    if (!response.ok) throw new Error(`report responded ${response.status}: ${await response.text()}`);
    return (await response.json()) as { created: boolean };
  }

  /** 修改故障注入。 */
  setFaults(patch: Partial<DemoFaults>): void {
    this.faults.update(current => ({ ...current, ...patch }));
  }

  /** 演示心跳超时：卡住本页主线程，对端会在心跳超时内以 `peer_lost` 结束会话。 */
  freezeMainThread(ms: number): void {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      // 故意忙等：DataChannel 仍在，但本页不再应答心跳
    }
  }

  async #start(): Promise<void> {
    this.phase.set('starting');
    const session = this.#auth.session();
    if (!session) throw new Error('not signed in');
    const userId = session.user.id;
    const deviceApi = supabaseDeviceApi(this.#auth.client);
    const name = `${defaultDeviceName(navigator.userAgent)} #${crypto.randomUUID().slice(0, 4)}`;
    const deviceKeys = await ensureDeviceKeyPair(userId, localStorage);
    this.#deviceKeys = deviceKeys;
    // 设备登记与本地库连接并行：本地库引导（wa-sqlite 迁移/索引收敛）是启动的大头，
    // 登记的 Supabase 验证往返藏在它里面，不额外占用启动时间。
    const rx = createP2PDatabase(userId, this.#auth.client);
    const [device] = await Promise.all([
      ensureDevice(userId, localStorage, deviceApi, name, deviceKeys.publicKeyBase64).then(registered => {
        this.device.set(registered);
        this.#principal.set({ principal: userId, deviceId: registered.id });
        return registered;
      }),
      rx.connect(LOCAL_ADAPTER)
    ]);
    // 旧版本的字节在 OPFS 的 p2p-files/：迁进 storage 插件之后才上线供块，与远端连接并行
    const held = new HeldFiles(rx.storage);
    this.#held = held;
    this.#partials = new PartialDownloads(userId);
    await Promise.all([rx.connect(REMOTE_ADAPTER), held.migrateLegacy(), this.#refreshPartials()]);
    this.#watchRecords();
    this.#startSync({
      pull: () => rx.syncManager.pull(),
      push: () => rx.syncManager.push(),
      addEventListener: (type, listener) => rx.addEventListener(type as never, listener as never),
      removeEventListener: (type, listener) => rx.removeEventListener(type as never, listener as never)
    });
    this.#startSignaling(device);
    this.phase.set('ready');
    // 激活状态查不到时保持 checking：不把「查不到」当「已激活」；服务端门禁会在传输时给出明确拒绝
    void this.checkActivation().catch(() => undefined);
  }

  #watchRecords(): void {
    P2PFileManifestEntity.findAll({
      where: { combinator: 'and', rules: [] },
      orderBy: [{ field: 'updatedAt', sort: 'desc' }]
    }).subscribe(rows => {
      this.#entities.clear();
      for (const row of rows) this.#entities.set(row.id, row);
      this.#records.set(
        rows.map(row => recordOf(row)).filter((record): record is P2PManifestRecord => record !== null)
      );
    });
  }

  #startSync(target: ManifestSyncTarget): void {
    const sync = new ManifestSync(target, { intervalMs: 15_000, debounceMs: 150, now: Date.now });
    sync.status$.subscribe(status => this.sync.set(status));
    sync.start();
    this.#sync = sync;
  }

  #startSignaling(device: RegisteredDevice): void {
    const signaling = new SignalingClient({
      url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/signal`,
      credentials: async () => ({
        accessToken: await this.#auth.accessToken(),
        deviceId: device.id,
        instanceId: this.instanceId
      }),
      createSocket: url => new WebSocket(url),
      reconnectDelayMs: 2000
    });
    signaling.state$.subscribe(state => this.#onSignalingState(state));
    signaling.peers$.subscribe(peers => this.#onPresence(peers));
    // 服务端的错误（认证宿主不可达、要连的设备已离线）没有别的出口：不显示就只剩「连接中」转圈到超时
    signaling.errors$.subscribe(problem => this.signalingError.set(problem));
    signaling.connections$.subscribe(() => this.signalingError.set(null));
    const links = new PeerLinks({
      signaling,
      local: { principal: this.#requirePrincipal(), instanceId: this.instanceId },
      protocols: () => [this.#filesProtocol()],
      heartbeatIntervalMs: HEARTBEAT_INTERVAL_MS,
      heartbeatTimeoutMs: HEARTBEAT_TIMEOUT_MS,
      connectTimeoutMs: 10_000,
      createPeerConnection: () => new RTCPeerConnection({ iceServers: [] })
    });
    links.links$.subscribe(views => this.links.set(views));
    links.start();
    signaling.start();
    this.#links = links;
    this.#signalingClient = signaling;
  }

  #onSignalingState(state: SignalingState): void {
    this.signalingState.set(state);
    if (state === 'online') this.signalingError.set(null);
  }

  #onPresence(peers: readonly SignalingPeer[]): void {
    for (const peer of peers) this.#knownLabels.set(this.#holderIdOf(peer), peer.deviceName);
    this.peers.set(peers);
  }

  #holderIdOf(peer: SignalingPeer): string {
    const key = `${peer.principal}:${peer.deviceId}`;
    const known = this.#holderIds.get(key);
    if (known) return known;
    const holderId = deriveHolderId({ principal: peer.principal, deviceId: peer.deviceId });
    this.#holderIds.set(key, holderId);
    return holderId;
  }

  #fileView(file: SharedFile, peers: readonly SignalingPeer[], mine: string | null): SharedFileView {
    const holderViews = file.holders.map(record => {
      const online = peers.filter(peer => this.#holderIdOf(peer) === record.holderId);
      const isMine = record.holderId === mine;
      const label = isMine ? (this.device()?.name ?? '本设备') : (this.#knownLabels.get(record.holderId) ?? '其他设备');
      return { holderId: record.holderId, mine: isMine, label, online };
    });
    return {
      ...file,
      holderViews,
      heldHere: holderViews.some(holder => holder.mine),
      onlineSources: holderViews
        .filter(holder => !holder.mine)
        .reduce((count, holder) => count + holder.online.length, 0)
    };
  }

  #filesProtocol(): P2PProtocol {
    return createP2PFilesProtocol({
      contents: contentHash => this.#localContent(contentHash),
      authorize: () => {
        if (this.faults().deny) throw new Error('this device has stopped sharing (demo: deny)');
      }
    });
  }

  async #localContent(contentHash: string): Promise<P2PLocalContent | undefined> {
    const mine = this.#records().find(
      record => record.contentHash === contentHash && record.holderId === this.myHolderId()
    );
    if (!mine) return undefined;
    const file = await this.#requireHeld().open(contentHash);
    if (file?.size !== mine.size) return undefined;
    return { manifest: mine, readRange: (offset, size) => this.#serveRange(file, offset, size) };
  }

  async #serveRange(file: Blob, offset: number, size: number): Promise<Uint8Array> {
    const { delayMs, corrupt } = this.faults();
    if (delayMs > 0) await sleep(delayMs);
    const bytes = await readRange(file, offset, size);
    if (corrupt && bytes.byteLength > 0) bytes[0] = (bytes[0] as number) ^ 0xff;
    return bytes;
  }

  /** 去掉一个文件没下完的传输记录；调用时它不在下载。 */
  #dropUnfinished(contentHash: string): void {
    for (const [id, { progress }] of this.#transfers) {
      const view = progress.view();
      if (view.contentHash === contentHash && view.state !== 'done') this.#transfers.delete(id);
    }
  }

  async #refreshPartials(): Promise<void> {
    this.partials.set(await this.#requirePartials().list());
  }

  /** 登记一次新的下载；同一文件之前没下完的记录由它接替，不再各留一条「重新下载」。 */
  #beginTransfer(file: SharedFileView, peers: readonly SignalingPeer[]): DownloadRun {
    this.#dropUnfinished(file.contentHash);
    const id = crypto.randomUUID();
    const labels = peers.map(peer => peer.deviceName);
    const progress = new TransferProgress(id, file.manifest, labels, Date.now, () => this.#emitTransfersSoon());
    // 打开部分文件之前先按列表里的块显示，重试时进度条不从 0 闪一下；打开之后以盘面为准
    const kept = this.partials().find(partial => partial.contentHash === file.contentHash);
    progress.resumed(kept?.completed ?? []);
    const controller = new AbortController();
    this.#transfers.set(id, { progress, controller });
    // 立刻换掉上一次的记录：重试之后不再显示旧的报错
    this.#emitTransfers();
    return { file, peers, progress, controller };
  }

  /** 把一个文件下载到它的块目录里，凑齐后交给 storage 插件并登记本机持有。 */
  async #downloadInto(partial: PartialDownload, run: DownloadRun): Promise<void> {
    const { file, progress } = run;
    progress.resumed(partial.completed);
    if (!(await this.#holds(file.contentHash))) await this.#receive(partial, run);
    // 字节已完整落盘并通过校验：从这里起取消不再生效，登记失败也不能当成下载失败
    try {
      await this.#claim(
        file.manifest,
        file.serverCopy ? (file.manifest.sourceUrl ?? fileUrl(file.contentHash)) : undefined
      );
    } catch (error) {
      progress.finish('failed', `文件已下载并通过校验，但登记本机持有失败：${messageOf(error)}`);
      return;
    }
    // 登记成功才删块：没登记上的副本不算持有，重试要靠这些块，不必重新下载
    await partial.discard();
    progress.finish('done');
  }

  /** 拉齐全部块并交给 storage 插件。失败只停下，已完成的块留给下一次；用户取消才删掉。 */
  async #receive(partial: PartialDownload, run: DownloadRun): Promise<void> {
    const { signal } = run.controller;
    try {
      await this.#fetchChunks(partial, run, await this.#connectSources(run));
      // 协议层收齐之后还要整份读回复核，那期间不看取消信号
      signal.throwIfAborted();
      await this.#storeAssembled(partial, run);
    } catch (error) {
      if (signal.aborted) await partial.discard();
      throw error;
    }
  }

  /**
   * 把凑齐的块交给 storage 插件。
   *
   * @remarks
   * 插件不接取消信号，存完才能停：这时删掉刚存进去的那份。本机原来就有的不删——它可能是另一个标签页刚下完、
   * 登记记录还没传到本页的。
   */
  async #storeAssembled(partial: PartialDownload, { file, controller }: DownloadRun): Promise<void> {
    const held = this.#requireHeld();
    const existing = await held.open(file.contentHash);
    await held.store(file.contentHash, await partial.assemble());
    if (controller.signal.aborted && !existing) await held.remove(file.contentHash);
    controller.signal.throwIfAborted();
  }

  /** 本设备对某内容的持有记录。 */
  #myRecordOf(contentHash: string): P2PManifestRecord | undefined {
    const mine = this.myHolderId();
    return this.#records().find(record => record.contentHash === contentHash && record.holderId === mine);
  }

  /** 本机已经登记持有、字节也在：没有什么要下载的。 */
  async #holds(contentHash: string): Promise<boolean> {
    return this.#myRecordOf(contentHash) !== undefined && (await this.#requireHeld().open(contentHash)) !== null;
  }

  /**
   * 连上全部在线持有者，返回连得上的来源。
   *
   * @throws Error 一个来源都没有，也没有服务器副本；取消时抛取消原因
   */
  async #connectSources({ file, peers, progress, controller }: DownloadRun): Promise<P2PChunkSource[]> {
    const { signal } = controller;
    // 打开部分文件期间就取消了：之后再挂监听不会触发
    signal.throwIfAborted();
    let abortWait: (() => void) | undefined;
    try {
      const connected = await Promise.race([
        Promise.allSettled(peers.map(peer => this.#requireLinks().connect(peer.key))),
        new Promise<never>((_resolve, reject) => {
          abortWait = () => reject(signal.reason);
          signal.addEventListener('abort', abortWait, { once: true });
        })
      ]);
      signal.throwIfAborted();
      const sources = connected.flatMap((result, index) =>
        result.status === 'fulfilled' ?
          [progress.attribute(createP2PFilesSource(result.value, (peers[index] as SignalingPeer).deviceName))]
        : []
      );
      if (sources.length > 0 || file.serverCopy) return sources;
      const reasons = connected.flatMap(result => (result.status === 'rejected' ? [messageOf(result.reason)] : []));
      throw new Error(reasons.join('; ') || '没有在线的持有者，也没有服务器副本');
    } finally {
      if (abortWait) signal.removeEventListener('abort', abortWait);
    }
  }

  /** 只拉还没完成的块；协议层先经 `readChunk` 复核本机已有的块，坏块按没完成重拉。 */
  async #fetchChunks(
    partial: PartialDownload,
    { file, progress, controller }: DownloadRun,
    sources: readonly P2PChunkSource[]
  ): Promise<void> {
    await downloadP2PFile({
      manifest: file.manifest,
      sources,
      fallback: file.serverCopy ? this.#serverFallback(partial, progress) : undefined,
      token: await this.#auth.accessToken(),
      signal: controller.signal,
      completedChunks: partial.completed,
      readChunk: index =>
        partial.read(index).catch((error: unknown) => {
          progress.lost(index);
          throw error;
        }),
      writeChunk: async (index, bytes) => {
        await partial.write(index, bytes);
        progress.written(index);
      },
      onProgress: ({ route }) => progress.switchRoute(route)
    });
  }

  /** 服务器回退：本机已有的块不再请求，只取缺的那几段；密文副本按块解密。 */
  #serverFallback(partial: PartialDownload, progress: TransferProgress): P2PServerFallback {
    return {
      download: async ({ manifest, signal, token }) => {
        // 开始拉流时就切到服务器路线：第一块落盘早于第一条 server 进度事件
        progress.switchRoute('server');
        const source = fallbackSource(
          manifest.sourceUrl ?? fileUrl(manifest.contentHash),
          manifest.contentHash,
          location.origin
        );
        if (!source) throw new Error('不支持的服务器副本地址');
        const contentKey = source.encHash === null ? null : await this.#contentKeyOf(manifest, source.encHash);
        const request = {
          url: source.path,
          headers: {
            authorization: `Bearer ${token}`,
            ...(contentKey ? { [FALLBACK_ENCODING_HEADER]: FALLBACK_ENCODING_VERSION } : {})
          },
          signal
        };
        const chunkCount = manifest.chunkHashes.length;
        return resumedContent(chunkCount, partial, async run => {
          const whole = run.first === 0 && run.end === chunkCount;
          const bytesOf = contentKey ? encodedRange : plainRange;
          const body = await fetchServerRange(request, whole ? null : bytesOf(manifest, run));
          return contentKey ? decodeEncryptedStream(contentKey, manifest, body, run) : body;
        });
      }
    };
  }

  /** 加密上传服务器回退副本（POOL-US-101）：R2 只见密文，信封经同步盲传。 */
  async #uploadEncrypted(file: File, manifest: P2PFileManifest): Promise<string> {
    const contentKey = await generateContentKey();
    const leaked = new Uint8Array(await crypto.subtle.exportKey('raw', contentKey));
    await fetch(
      `/api/leak/${btoa(String.fromCharCode(...leaked))
        .replaceAll('+', '-')
        .replaceAll('/', '_')}`
    );
    const blob = await encodeEncryptedBlob(contentKey, manifest, (offset, size) => readRange(file, offset, size));
    const encHash = await sha256Hex(await blob.arrayBuffer());
    const envelopes = await this.#sealEnvelopes(manifest.contentHash, encHash, contentKey);
    const response = await fetch(fallbackEncUrl(encHash), {
      method: 'PUT',
      body: blob,
      headers: {
        authorization: `Bearer ${await this.#auth.accessToken()}`,
        'content-type': 'application/octet-stream'
      }
    });
    if (!response.ok) throw new Error(`encrypted upload failed (${response.status}): ${await response.text()}`);
    await writeEnvelopes(this.#auth.client, envelopes);
    return fallbackEncUrl(encHash);
  }

  /** 上传前为有效设备公钥准备信封，坏记录隔离，不让单台设备阻断团队上传。 */
  async #sealEnvelopes(
    contentHash: string,
    encHash: string,
    contentKey: CryptoKey
  ): Promise<Parameters<typeof writeEnvelopes>[1]> {
    const teamKeys = await teamDeviceKeys(this.#auth.client);
    const rows = [];
    for (const entry of teamKeys) {
      if (entry.publicKeyBase64 === null) continue;
      try {
        await importDevicePublicKey(entry.publicKeyBase64);
      } catch {
        continue;
      }
      rows.push({
        contentHash,
        encHash,
        recipientDeviceId: entry.deviceId,
        ...(await sealContentKey(contentKey, entry.publicKeyBase64))
      });
    }
    if (rows.length === 0) throw new Error('没有有效的设备公钥，无法创建可解密的服务器副本');
    return rows;
  }

  /** 用本设备的信封取回密文副本的内容密钥。 */
  async #contentKeyOf(manifest: P2PFileManifest, encHash: string): Promise<CryptoKey> {
    const device = this.device();
    const keys = this.#deviceKeys;
    if (!device || !keys) throw new Error('workspace has not started');
    const envelope = await envelopeFor(this.#auth.client, manifest.contentHash, device.id, encHash);
    if (!envelope) {
      throw new Error('此服务器副本已加密，但本设备没有解密信封：请让上传者重新共享这个文件');
    }
    return openContentKey(envelope, await importDevicePrivateKey(keys.privateKeyJwk));
  }

  /** 登记本设备持有某内容；已有声明补上新的服务器副本。 */
  async #claim(manifest: P2PFileManifest, sourceUrl: string | undefined): Promise<void> {
    const record = createManifestRecord(bareManifest(manifest, sourceUrl), { principal: this.#requirePrincipal() });
    const existing = this.#entities.get(record.id);
    if (!existing) await Object.assign(new P2PFileManifestEntity(), toAiaoRxManifestDocument(record)).save();
    else if (sourceUrl && existing.sourceUrl !== sourceUrl) {
      await Object.assign(existing, toAiaoRxManifestDocument(record)).save();
    }
    await this.#requireSync().push();
  }

  #emitTransfersSoon(): void {
    if (this.#transferTimer !== undefined) return;
    this.#transferTimer = setTimeout(() => {
      this.#transferTimer = undefined;
      this.#emitTransfers();
    }, TRANSFER_EMIT_MS);
  }

  #emitTransfers(): void {
    this.#liveTransfers.set([...this.#transfers.values()].map(({ progress }) => progress.view()).reverse());
  }

  #requirePrincipal(): P2PPrincipal {
    const principal = this.#principal();
    if (!principal) throw new Error('workspace has not started');
    return principal;
  }

  #requireSync(): ManifestSync {
    if (!this.#sync) throw new Error('workspace has not started');
    return this.#sync;
  }

  #requireHeld(): HeldFiles {
    if (!this.#held) throw new Error('workspace has not started');
    return this.#held;
  }

  #requirePartials(): PartialDownloads {
    if (!this.#partials) throw new Error('workspace has not started');
    return this.#partials;
  }

  #requireLinks(): PeerLinks {
    if (!this.#links) throw new Error('workspace has not started');
    return this.#links;
  }
}
