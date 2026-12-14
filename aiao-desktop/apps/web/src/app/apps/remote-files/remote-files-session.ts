import { computed, signal } from '@angular/core';

import type {
  GatewayConnection,
  GatewayConnections,
  GatewayFrame,
  GatewayLoss
} from '../../services/gateway-connections';
import type { RemoteTarget } from '../../services/remote-targets';
import {
  type RemoteConfirmation,
  type RemoteFileEntry,
  type RemoteFileStat,
  type RemoteIndexPage,
  type RemoteRoot,
  RemoteFilesError,
  errorCodeOf,
  readConfirmation,
  readIndexPage,
  readStat
} from './remote-files-protocol';

export type RemoteFilesStatus =
  GatewayLoss | 'idle' | 'connecting' | 'connected' | 'disabled' | 'targetDenied' | 'busy';

/** 本地保存的一个网关的索引：游标、授权目录、条目与是否被截断。 */
export interface RemoteIndexState {
  readonly cursor: string | null;
  readonly roots: readonly RemoteRoot[];
  readonly entries: readonly RemoteFileEntry[];
  readonly truncated: boolean;
}

/** 索引的本地存储（独立的本地 RxDB 库，不进桌面备份）；会话只经这个口子读写。 */
export interface RemoteIndexStore {
  load(scope: string): Promise<RemoteIndexState>;
  apply(scope: string, page: RemoteIndexPage): Promise<RemoteIndexState>;
}

interface Pending {
  resolve(frame: GatewayFrame): void;
  reject(error: RemoteFilesError): void;
  progress?(done: number, total: number): void;
  timer?: ReturnType<typeof setTimeout>;
}

/** 一次上传的发送状态：网关回 `files_upload_ready` 后按窗口发块，每块的回执推进窗口与进度。 */
interface Upload {
  readonly bytes: Uint8Array;
  sent: number;
  acked: number;
}

/** 远程整理的目标：授权目录与相对路径；文件带读到的版本，目录不带。 */
export type RemoteItem = Pick<RemoteFileEntry, 'root' | 'path' | 'version'>;

/** 上传的落点：授权目录、目标目录（空串为顶层）与文件名；覆盖已有文件时带读到的版本。 */
export interface RemoteUploadTarget {
  readonly root: string;
  readonly destination: string;
  readonly name: string;
  readonly replace?: string;
}

/** 上传块的原始大小：网关入站帧限 32 KiB，base64 之后仍要放得下。 */
export const UPLOAD_CHUNK = 16 * 1024;
/** 同时在途的块数：编码后不到网关连接 128 KiB 的发送缓冲上限。 */
const UPLOAD_WINDOW = 3;

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const REQUEST_TIMEOUT_MS = 15_000;
const PAGE = 500;
const ANSWERS: Readonly<Record<string, string>> = {
  files_index: 'files_index',
  files_stat: 'files_stat',
  files_read: 'files_read',
  files_copy: 'files_copied',
  files_mkdir: 'files_done',
  files_rename: 'files_done',
  files_move: 'files_done',
  files_delete: 'files_done',
  files_upload: 'files_uploaded'
};

/**
 * 「远程文件」与一个网关的连接（ADESK-US-219，D-35）：先把本地保存的索引交给界面，网关就绪后按游标补齐；
 * 请求按 `requestId` 对回答，写操作的确认卡交给界面，由用户决定是否放行。
 */
export class RemoteFilesSession {
  private connection?: GatewayConnection;
  private readonly pending = new Map<string, Pending>();
  private readonly uploads = new Map<string, Upload>();
  private syncing?: Promise<void>;
  private again = false;
  private cursor: string | null = null;
  readonly target = signal<RemoteTarget | null>(null);
  readonly status = signal<RemoteFilesStatus>('idle');
  readonly roots = signal<readonly RemoteRoot[]>([]);
  readonly entries = signal<readonly RemoteFileEntry[]>([]);
  readonly truncated = signal(false);
  readonly syncError = signal<string | null>(null);
  readonly confirmations = signal<readonly RemoteConfirmation[]>([]);
  readonly connected = computed(() => this.status() === 'connected');

  constructor(
    private readonly gateways: Pick<GatewayConnections, 'join' | 'isPaired'>,
    private readonly store: RemoteIndexStore,
    private readonly timeoutMs = REQUEST_TIMEOUT_MS
  ) {}

  /** 只显示本地保存的索引、不连接网关：窗口重开或刷新后先恢复离线浏览（AC#8）。 */
  async restore(target: RemoteTarget): Promise<void> {
    if (!target.capabilities.includes('files') || this.target()?.id === target.id) return;
    this.close();
    this.status.set('idle');
    this.target.set(target);
    this.show(await this.store.load(target.id));
  }

  /** 先显示本地已保存的索引（离线也能浏览），再连接网关。 */
  async connect(target: RemoteTarget | undefined, code: string): Promise<void> {
    this.close();
    this.target.set(null);
    if (!target?.capabilities.includes('files')) return this.status.set('targetDenied');
    this.target.set(target);
    this.show(await this.store.load(target.id));
    if (this.target() !== target) return;
    this.status.set('connecting');
    const connection = this.gateways.join(target.address, code, 'files', {
      receive: frame => this.receive(frame),
      lost: reason => this.lost(reason)
    });
    if (!connection) return this.stop(this.gateways.isPaired(target.address) || code ? 'busy' : 'rejected');
    this.connection = connection;
    await connection.opened;
  }

  /** 断线后用已有授权重连；就绪后按游标补齐断线期间的变化，不重放旧状态。 */
  reconnect(): void {
    if (this.status() !== 'disconnected' || !this.connection) return;
    this.status.set('connecting');
    if (!this.connection.reconnect() && this.status() === 'connecting') this.status.set('disconnected');
  }

  /** 放弃这次配对，回到输入配对码；本地索引仍然显示。 */
  resetPairing(): void {
    this.stop('idle');
  }

  /** 离开时撤回网关上还在等确认或进行中的请求，再关掉这个通道。 */
  close(): void {
    for (const requestId of this.pending.keys()) this.connection?.send({ kind: 'files_cancel', requestId });
    this.connection?.close();
    this.connection = undefined;
    this.fail('disconnected');
    this.confirmations.set([]);
  }

  /** 拉增量直到追上；同步进行中又收到变化时，结束后再追一轮。 */
  sync(): Promise<void> {
    if (this.syncing) {
      this.again = true;
      return this.syncing;
    }
    this.syncing = this.pull()
      .then(() => this.syncError.set(null))
      .finally(() => {
        this.syncing = undefined;
      });
    return this.syncing;
  }

  async stat(entry: RemoteFileEntry): Promise<RemoteFileStat> {
    return readStat(await this.request('files_stat', { root: entry.root, path: entry.path }));
  }

  async read(
    entry: RemoteFileEntry,
    version: string,
    offset: number,
    length: number
  ): Promise<{ bytes: Uint8Array; eof: boolean; size: number }> {
    const frame = await this.request('files_read', { root: entry.root, path: entry.path, version, offset, length });
    const { data, eof, size } = frame;
    if (typeof data !== 'string' || typeof eof !== 'boolean' || !Number.isSafeInteger(size))
      throw new RemoteFilesError('corrupt');
    return { bytes: Uint8Array.from(atob(data), char => char.charCodeAt(0)), eof, size: size as number };
  }

  /** 在远程复制到 `destination`（同一授权目录内的相对目录，空串为根）；网关先发确认卡，结果在用户回答之后。 */
  copy(
    entry: RemoteFileEntry,
    destination: string,
    progress?: (done: number, total: number) => void
  ): { requestId: string; done: Promise<string> } {
    const requestId = crypto.randomUUID();
    const done = this.request(
      'files_copy',
      { root: entry.root, path: entry.path, version: entry.version, destination },
      { requestId, progress, timeout: false }
    ).then(frame => {
      if (typeof frame['path'] !== 'string') throw new RemoteFilesError('corrupt');
      return frame['path'];
    });
    return { requestId, done };
  }

  /** 新建文件夹：`parent` 为授权目录内的相对目录（空串为顶层）。 */
  mkdir(root: string, parent: string, name: string): { requestId: string; done: Promise<string> } {
    return this.write('files_mkdir', { root, parent, name });
  }

  rename(item: RemoteItem, name: string): { requestId: string; done: Promise<string> } {
    return this.write('files_rename', { root: item.root, path: item.path, version: item.version, name });
  }

  move(item: RemoteItem, destination: string): { requestId: string; done: Promise<string> } {
    return this.write('files_move', { root: item.root, path: item.path, version: item.version, destination });
  }

  /** 直接删除（D-35：网关不建回收站），确认卡由网关发出并强调不可逆。 */
  remove(item: RemoteItem): { requestId: string; done: Promise<string> } {
    return this.write('files_delete', { root: item.root, path: item.path, version: item.version });
  }

  /**
   * 上传本机文件：先把大小与 SHA-256 交给网关协商，确认卡放行后网关要么在授权目录里找到同内容直接复制（`deduped`），
   * 要么回 `files_upload_ready`，这里再按窗口逐块发送、按回执报进度。
   */
  upload(
    target: RemoteUploadTarget,
    bytes: Uint8Array,
    hash: string,
    progress?: (done: number, total: number) => void
  ): { requestId: string; done: Promise<{ path: string; deduped: boolean }> } {
    const requestId = crypto.randomUUID();
    this.uploads.set(requestId, { bytes, sent: 0, acked: 0 });
    const done = this.request(
      'files_upload',
      { ...target, size: bytes.length, hash },
      { requestId, progress, timeout: false }
    )
      .then(frame => {
        if (typeof frame['path'] !== 'string' || typeof frame['deduped'] !== 'boolean')
          throw new RemoteFilesError('corrupt');
        return { path: frame['path'], deduped: frame['deduped'] };
      })
      .finally(() => this.uploads.delete(requestId));
    return { requestId, done };
  }

  decide(id: string, allow: boolean): void {
    this.confirmations.update(rows => rows.filter(row => row.id !== id));
    this.connection?.send({ kind: 'files_decision', id, allow });
  }

  cancel(requestId: string): void {
    this.confirmations.update(rows => rows.filter(row => row.requestId !== requestId));
    this.connection?.send({ kind: 'files_cancel', requestId });
  }

  /** 写族请求：网关先发确认卡，用户回答后才执行；没有超时，结果或拒绝原因由网关给出。 */
  private write(kind: string, payload: object): { requestId: string; done: Promise<string> } {
    const requestId = crypto.randomUUID();
    const done = this.request(kind, payload, { requestId, timeout: false }).then(frame => {
      if (typeof frame['path'] !== 'string') throw new RemoteFilesError('corrupt');
      return frame['path'];
    });
    return { requestId, done };
  }

  /** 在窗口内发上传块；发不出去（缓冲已满或断线）时整个上传失败，由用户重试。 */
  private pump(requestId: string): void {
    const upload = this.uploads.get(requestId);
    if (!upload) return;
    while (upload.sent < upload.bytes.length && upload.sent - upload.acked < UPLOAD_WINDOW * UPLOAD_CHUNK) {
      const chunk = upload.bytes.subarray(upload.sent, upload.sent + UPLOAD_CHUNK);
      if (
        !this.connection?.send({ kind: 'files_upload_chunk', requestId, offset: upload.sent, data: toBase64(chunk) })
      ) {
        this.cancel(requestId);
        return this.settle(requestId)?.reject(new RemoteFilesError('disconnected'));
      }
      upload.sent += chunk.length;
    }
  }

  private async pull(): Promise<void> {
    const scope = this.target()?.id;
    if (!scope) return;
    do {
      this.again = false;
      for (let more = true; more;) {
        const page = readIndexPage(await this.request('files_index', { since: this.cursor ?? undefined, limit: PAGE }));
        if (this.target()?.id !== scope) return;
        this.show(await this.store.apply(scope, page));
        more = page.more;
      }
    } while (this.again);
  }

  private show(state: RemoteIndexState): void {
    this.cursor = state.cursor;
    this.roots.set(state.roots);
    this.entries.set(state.entries);
    this.truncated.set(state.truncated);
  }

  private request(
    kind: string,
    payload: object,
    {
      requestId = crypto.randomUUID(),
      progress,
      timeout = true
    }: { requestId?: string; progress?: Pending['progress']; timeout?: boolean } = {}
  ): Promise<GatewayFrame> {
    return new Promise((resolve, reject) => {
      const entry: Pending = { resolve, reject, progress };
      if (timeout)
        entry.timer = setTimeout(() => this.settle(requestId)?.reject(new RemoteFilesError('timeout')), this.timeoutMs);
      this.pending.set(requestId, entry);
      if (!this.connection?.send({ kind, requestId, ...payload }))
        this.settle(requestId)?.reject(new RemoteFilesError('disconnected'));
    });
  }

  private settle(requestId: unknown): Pending | undefined {
    if (typeof requestId !== 'string') return;
    const entry = this.pending.get(requestId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(requestId);
    return entry;
  }

  private fail(code: 'disconnected'): void {
    for (const requestId of [...this.pending.keys()]) this.settle(requestId)?.reject(new RemoteFilesError(code));
  }

  private receive(frame: GatewayFrame): void {
    if (frame.kind === 'ready') {
      if (frame['files'] !== true) return this.stop('disabled');
      this.status.set('connected');
      void this.sync().catch(error => this.syncError.set(errorCodeOf((error as RemoteFilesError).code)));
      return;
    }
    if (frame.kind === 'files_changed') {
      void this.sync().catch(error => this.syncError.set(errorCodeOf((error as RemoteFilesError).code)));
      return;
    }
    if (frame.kind === 'files_confirm') {
      const card = readConfirmation(frame);
      if (card && this.pending.has(card.requestId)) this.confirmations.update(rows => [...rows, card]);
      return;
    }
    if (frame.kind === 'files_progress') {
      const { requestId, done, total } = frame;
      if (Number.isSafeInteger(done) && Number.isSafeInteger(total) && typeof requestId === 'string')
        this.pending.get(requestId)?.progress?.(done as number, total as number);
      return;
    }
    if (frame.kind === 'files_upload_ready' && typeof frame['requestId'] === 'string') {
      this.pump(frame['requestId']);
      return;
    }
    if (frame.kind === 'files_upload_ack') {
      const { requestId, written } = frame;
      const upload = typeof requestId === 'string' ? this.uploads.get(requestId) : undefined;
      if (!upload || !Number.isSafeInteger(written)) return;
      upload.acked = Math.max(upload.acked, written as number);
      this.pending.get(requestId as string)?.progress?.(upload.acked, upload.bytes.length);
      this.pump(requestId as string);
      return;
    }
    if (frame.kind === 'files_error') {
      this.confirmations.update(rows => rows.filter(row => row.requestId !== frame['requestId']));
      this.settle(frame['requestId'])?.reject(new RemoteFilesError(errorCodeOf(frame['error'])));
      return;
    }
    if (!Object.values(ANSWERS).includes(frame.kind)) return;
    this.confirmations.update(rows => rows.filter(row => row.requestId !== frame['requestId']));
    this.settle(frame['requestId'])?.resolve(frame);
  }

  private stop(status: RemoteFilesStatus): void {
    this.close();
    this.status.set(status);
  }

  /**
   * 断线时进行中的读写一律失败、确认卡撤下（不静默重放）；连接本身留着以便重连。被拒、不可达或协议错误时关掉连接，
   * 免得网关连接里残留这个通道、下次连接被当成占用。
   */
  private lost(reason: GatewayLoss): void {
    this.fail('disconnected');
    this.confirmations.set([]);
    if (reason === 'disconnected' && this.connection) return this.status.set('disconnected');
    this.stop(reason);
  }
}
