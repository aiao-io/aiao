import { signal } from '@angular/core';

import type { DiskPath } from '../../disk/disk-path';
import { DiskError } from '../../disk/disk-store';
import { MAX_IMPORT_BYTES } from '../../disk/file-operations';
import { type RemoteFileEntry, type RemoteFileErrorCode, RemoteFilesError } from './remote-files-protocol';
import type { RemoteFilesSession, RemoteUploadTarget } from './remote-files-session';
import type { RemoteBlob, RemoteTransfer } from './remote-files-store';

/** 单次读取 64 KiB，与网关上限一致；逐块顺序读，免得同时堆满网关的发送缓冲。 */
export const CHUNK = 64 * 1024;

/** 落进 Finder 的大小上限沿用本机导入（ADESK-US-110）的上限；超限在拉取前就拒绝。 */
export const DOWNLOAD_LIMIT = MAX_IMPORT_BYTES;

/** 写本地 Finder 失败的原因；与网关的原因并列存进任务，界面按代码显示文案。 */
export type LocalWriteErrorCode = 'local_denied' | 'local_missing' | 'local_failed';
export type TransferErrorCode = RemoteFileErrorCode | LocalWriteErrorCode;

export interface TransferStore {
  list(scope: string): Promise<RemoteTransfer[]>;
  save(scope: string, transfer: RemoteTransfer): Promise<void>;
  remove(scope: string, id: string): Promise<void>;
}

export interface BlobStore {
  find(hash: string): Promise<RemoteBlob | null>;
  record(blob: RemoteBlob): Promise<void>;
  forget(hash: string): Promise<void>;
}

/** 本地 Finder 的写入与读取。 */
export interface LocalDisk {
  /** 写进 `folder`：`replace` 为假时走现有导入路径，重名按 Finder 规则改名；为真时覆盖用户在保存面板里确认过的同名文件。 */
  save(folder: DiskPath, name: string, bytes: Uint8Array, replace: boolean): Promise<DiskPath>;
  read(path: DiskPath): Promise<Uint8Array>;
  /** 本地文件的版本戳 `modified:size`；文件不在了时为 null。 */
  stamp(path: DiskPath): Promise<string | null>;
}

type Session = Pick<RemoteFilesSession, 'stat' | 'read' | 'copy' | 'cancel' | 'upload'>;

export interface TransferProgress {
  readonly done: number;
  readonly total: number;
}

/** 复制到本地的落点：Finder 目录、文件名，以及用户是否在保存面板里确认覆盖同名文件。 */
export interface LocalTarget {
  readonly folder: DiskPath;
  readonly name?: string;
  readonly replace?: boolean;
}

const nameOf = (entry: Pick<RemoteFileEntry, 'path'>) => entry.path.split('/').at(-1) ?? entry.path;

function codeOf(error: unknown): TransferErrorCode {
  if (error instanceof RemoteFilesError) return error.code;
  if (!(error instanceof DiskError)) return 'local_failed';
  if (error.code === 'EACCES') return 'local_denied';
  return error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 'local_missing' : 'local_failed';
}

/**
 * 「远程文件」的传输队列（ADESK-US-219 AC#4～#6、#8）：远程 → 本地按 SHA-256 先查经手过的内容，命中且本地文件
 * 未改动时直接从本地复制、不经网关传字节；否则逐块拉取并校验摘要后写进 Finder。远程内复制交给网关并等确认卡。
 * 任务状态与失败原因落库，进度只在内存。
 */
export class RemoteTransfers {
  private readonly cancelled = new Set<string>();
  private readonly copies = new Map<string, string>();
  private scope?: string;
  readonly items = signal<readonly RemoteTransfer[]>([]);
  readonly progress = signal<ReadonlyMap<string, TransferProgress>>(new Map());

  constructor(
    private readonly session: Session,
    private readonly store: TransferStore,
    private readonly blobs: BlobStore,
    private readonly disk: LocalDisk,
    private readonly sha256: (bytes: Uint8Array) => Promise<string>
  ) {}

  /** 切到一个网关的任务列表；上次没跑完的由存储标为中断。 */
  async load(scope: string): Promise<void> {
    this.scope = scope;
    const items = await this.store.list(scope);
    if (this.scope === scope) this.items.set(items);
  }

  download(entry: RemoteFileEntry, target: LocalTarget, id: string = crypto.randomUUID()): Promise<RemoteTransfer> {
    const name = target.name ?? nameOf(entry);
    const replace = target.replace === true;
    return this.run({ id, kind: 'download', source: entry, destination: target.folder.join('/'), name, replace }, () =>
      this.fetchToLocal(id, entry, target.folder, name, replace)
    );
  }

  copy(entry: RemoteFileEntry, destination: string, id: string = crypto.randomUUID()): Promise<RemoteTransfer> {
    return this.run({ id, kind: 'copy', source: entry, destination }, async () => {
      const request = this.session.copy(entry, destination, (done, total) => this.report(id, done, total));
      this.copies.set(id, request.requestId);
      try {
        return { result: await request.done, zeroTransfer: false };
      } finally {
        this.copies.delete(id);
      }
    });
  }

  /**
   * 上传本机文件（AC#12）：读出本地字节、算 SHA-256 交给网关协商，授权目录里有同内容时网关直接复制、不传字节；
   * 覆盖已有文件时带上读到的远程版本，网关核对后才替换。
   */
  upload(local: DiskPath, target: RemoteUploadTarget, id: string = crypto.randomUUID()): Promise<RemoteTransfer> {
    const path = target.destination ? `${target.destination}/${target.name}` : target.name;
    const task = {
      id,
      kind: 'upload' as const,
      source: { root: target.root, path, kind: 'file' as const },
      destination: target.destination,
      name: target.name,
      local: local.join('/'),
      ...(target.replace !== undefined && { version: target.replace })
    };
    return this.run(task, async () => {
      const bytes = await this.disk.read(local);
      if (bytes.length > DOWNLOAD_LIMIT) throw new RemoteFilesError('too_large');
      const hash = await this.sha256(bytes);
      if (this.cancelled.has(id)) throw new RemoteFilesError('cancelled');
      const request = this.session.upload(target, bytes, hash, (done, total) => this.report(id, done, total));
      this.copies.set(id, request.requestId);
      try {
        const { path: result, deduped } = await request.done;
        return { result, zeroTransfer: deduped };
      } finally {
        this.copies.delete(id);
      }
    });
  }

  /** 用原来的来源与落点重来一次，沿用同一条任务。 */
  retry(transfer: RemoteTransfer): Promise<RemoteTransfer> {
    if (transfer.kind === 'copy') return this.copy(transfer.source, transfer.destination, transfer.id);
    if (transfer.kind === 'upload') {
      const target = {
        root: transfer.source.root,
        destination: transfer.destination,
        name: transfer.name ?? nameOf(transfer.source),
        ...(transfer.version !== undefined && { replace: transfer.version })
      };
      return this.upload((transfer.local ?? '').split('/'), target, transfer.id);
    }
    const folder = transfer.destination ? transfer.destination.split('/') : [];
    return this.download(transfer.source, { folder, name: transfer.name, replace: transfer.replace }, transfer.id);
  }

  cancel(id: string): void {
    this.cancelled.add(id);
    const requestId = this.copies.get(id);
    if (requestId) this.session.cancel(requestId);
  }

  async dismiss(id: string): Promise<void> {
    if (!this.scope || this.items().find(item => item.id === id)?.status === 'running') return;
    await this.store.remove(this.scope, id);
    this.items.update(items => items.filter(item => item.id !== id));
  }

  private async fetchToLocal(
    id: string,
    entry: RemoteFileEntry,
    folder: DiskPath,
    name: string,
    replace: boolean
  ): Promise<{ result: string; zeroTransfer: boolean }> {
    const stat = await this.session.stat(entry);
    if (stat.size > DOWNLOAD_LIMIT) throw new RemoteFilesError('too_large');
    let bytes = await this.fromBlob(stat.hash);
    const zeroTransfer = bytes !== null;
    if (!bytes) {
      bytes = new Uint8Array(stat.size);
      let offset = 0;
      for (let eof = stat.size === 0; !eof;) {
        if (this.cancelled.has(id)) throw new RemoteFilesError('cancelled');
        const chunk = await this.session.read(entry, stat.version, offset, CHUNK);
        if (offset + chunk.bytes.length > bytes.length) throw new RemoteFilesError('conflict');
        bytes.set(chunk.bytes, offset);
        offset += chunk.bytes.length;
        eof = chunk.eof || !chunk.bytes.length;
        this.report(id, offset, stat.size);
      }
      if (offset !== stat.size || (await this.sha256(bytes)) !== stat.hash) throw new RemoteFilesError('conflict');
    }
    if (this.cancelled.has(id)) throw new RemoteFilesError('cancelled');
    const path = await this.disk.save(folder, name, bytes, replace);
    const stamp = await this.disk.stamp(path);
    if (stamp) await this.blobs.record({ hash: stat.hash, path, stamp });
    return { result: path.join('/'), zeroTransfer };
  }

  /** 经手过的内容：本地文件还在且版本戳没变才复用，并再校验一次摘要；否则作废这条记录。 */
  private async fromBlob(hash: string): Promise<Uint8Array | null> {
    const blob = await this.blobs.find(hash);
    if (!blob) return null;
    if ((await this.disk.stamp(blob.path)) === blob.stamp) {
      const bytes = await this.disk.read(blob.path).catch(() => null);
      if (bytes && (await this.sha256(bytes)) === hash) return bytes;
    }
    await this.blobs.forget(hash);
    return null;
  }

  private async run(
    task: Pick<RemoteTransfer, 'id' | 'kind' | 'source' | 'destination' | 'name' | 'replace' | 'local' | 'version'>,
    work: () => Promise<{ result: string; zeroTransfer: boolean }>
  ): Promise<RemoteTransfer> {
    this.cancelled.delete(task.id);
    const scope = this.scope;
    let transfer = await this.save(scope, {
      ...task,
      status: 'running',
      error: null,
      result: null,
      zeroTransfer: false,
      updatedAt: Date.now()
    });
    try {
      const { result, zeroTransfer } = await work();
      transfer = { ...transfer, status: 'done', result, zeroTransfer, updatedAt: Date.now() };
    } catch (error) {
      const code = codeOf(error);
      const cancelled = code === 'cancelled' || this.cancelled.has(task.id);
      transfer = { ...transfer, status: cancelled ? 'cancelled' : 'failed', error: code, updatedAt: Date.now() };
    }
    this.cancelled.delete(task.id);
    this.progress.update(previous => {
      const next = new Map(previous);
      next.delete(task.id);
      return next;
    });
    return this.save(scope, transfer);
  }

  /** 任务落进发起时那个网关的列表；用户中途切换了网关，就不把它插进新网关的列表。 */
  private async save(scope: string | undefined, transfer: RemoteTransfer): Promise<RemoteTransfer> {
    if (scope) await this.store.save(scope, transfer);
    if (this.scope === scope) this.items.update(items => [transfer, ...items.filter(item => item.id !== transfer.id)]);
    return transfer;
  }

  private report(id: string, done: number, total: number): void {
    this.progress.update(previous => new Map(previous).set(id, { done, total }));
  }
}
