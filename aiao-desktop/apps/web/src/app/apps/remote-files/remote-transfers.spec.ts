import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

import { DiskError } from '../../disk/disk-store';
import { type RemoteFileEntry, RemoteFilesError } from './remote-files-protocol';
import type { RemoteFilesSession } from './remote-files-session';
import type { RemoteBlob, RemoteTransfer } from './remote-files-store';
import { CHUNK, DOWNLOAD_LIMIT, RemoteTransfers } from './remote-transfers';

const sha256 = async (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const encode = (text: string) => new TextEncoder().encode(text);
const entry = (path = 'logs/app.log'): RemoteFileEntry => ({
  root: 'r0',
  path,
  kind: 'file',
  size: 5,
  mtime: 1,
  version: '5:1'
});
const DOWNLOADS = ['Users', 'me', 'Downloads'];

function setup(remote = encode('hello')) {
  const hash = createHash('sha256').update(remote).digest('hex');
  const session = {
    stat: vi.fn(async (target: RemoteFileEntry) => ({
      root: 'r0',
      path: target.path,
      size: remote.length,
      mtime: 1,
      version: '5:1',
      hash
    })),
    read: vi.fn(async (_target: RemoteFileEntry, _version: string, offset: number, length: number) => ({
      bytes: remote.subarray(offset, offset + length),
      eof: offset + length >= remote.length,
      size: remote.length
    })),
    copy: vi.fn(),
    cancel: vi.fn(),
    upload: vi.fn<RemoteFilesSession['upload']>(() => ({
      requestId: 'up-0',
      done: Promise.resolve({ path: '', deduped: false })
    }))
  };
  const saved = new Map<string, RemoteTransfer>();
  const store = {
    list: vi.fn(async () => [...saved.values()]),
    save: vi.fn(async (_scope: string, transfer: RemoteTransfer) => void saved.set(transfer.id, transfer)),
    remove: vi.fn(async (_scope: string, id: string) => void saved.delete(id))
  };
  const blobsByHash = new Map<string, RemoteBlob>();
  const blobs = {
    find: vi.fn(async (key: string) => blobsByHash.get(key) ?? null),
    record: vi.fn(async (blob: RemoteBlob) => void blobsByHash.set(blob.hash, blob)),
    forget: vi.fn(async (key: string) => void blobsByHash.delete(key))
  };
  const files = new Map<string, { bytes: Uint8Array; stamp: string }>();
  let counter = 0;
  const disk = {
    save: vi.fn(async (folder: readonly string[], name: string, bytes: Uint8Array, replace: boolean) => {
      const taken = (candidate: string) => files.has([...folder, candidate].join('/'));
      let copy = 1;
      while (!replace && taken(copy === 1 ? name : `${name} ${copy}`)) copy++;
      const path = [...folder, copy === 1 ? name : `${name} ${copy}`];
      files.set(path.join('/'), { bytes, stamp: `${++counter}:${bytes.length}` });
      return path;
    }),
    read: vi.fn(async (path: readonly string[]) => files.get(path.join('/'))!.bytes),
    stamp: vi.fn(async (path: readonly string[]) => files.get(path.join('/'))?.stamp ?? null)
  };
  const transfers = new RemoteTransfers(session as never, store, blobs, disk, sha256);
  return { transfers, session, store, blobs, disk, files, saved, hash };
}

describe('远程文件传输', () => {
  it('逐块拉取并校验摘要后写进 Finder，记下经手内容，任务落库为完成', async () => {
    const remote = new Uint8Array(CHUNK * 2 + 10).fill(7);
    const { transfers, session, disk, blobs, saved, hash } = setup(remote);
    await transfers.load('target-1');
    const done = await transfers.download(entry('big.bin'), { folder: DOWNLOADS });
    expect(session.read).toHaveBeenCalledTimes(3);
    expect(done).toMatchObject({
      status: 'done',
      result: 'Users/me/Downloads/big.bin',
      zeroTransfer: false,
      name: 'big.bin'
    });
    expect(disk.save).toHaveBeenCalledWith(DOWNLOADS, 'big.bin', remote, false);
    expect(blobs.record).toHaveBeenCalledWith({ hash, path: [...DOWNLOADS, 'big.bin'], stamp: '1:131082' });
    expect(saved.get(done.id)?.status).toBe('done');
    expect(transfers.progress().size).toBe(0);
  });

  it('重名按 Finder 规则改名；保存面板里确认过覆盖时写到同名文件上', async () => {
    const { transfers } = setup();
    await transfers.load('target-1');
    await transfers.download(entry(), { folder: DOWNLOADS });
    const renamed = await transfers.download(entry(), { folder: ['elsewhere'] });
    expect(renamed.result).toBe('elsewhere/app.log');
    const unique = await transfers.download(entry(), { folder: ['elsewhere'] });
    expect(unique.result).toBe('elsewhere/app.log 2');
    const replaced = await transfers.download(entry(), { folder: ['elsewhere'], name: 'app.log', replace: true });
    expect(replaced).toMatchObject({ result: 'elsewhere/app.log', replace: true });
  });

  it('同一内容再次复制到本地时直接从本地读，不经网关传字节', async () => {
    const { transfers, session } = setup();
    await transfers.load('target-1');
    await transfers.download(entry(), { folder: ['Downloads'] });
    session.read.mockClear();
    const again = await transfers.download(entry('elsewhere/copy.log'), { folder: ['Downloads'] });
    expect(session.read).not.toHaveBeenCalled();
    expect(again).toMatchObject({ status: 'done', zeroTransfer: true, result: 'Downloads/copy.log' });
  });

  it('本地文件改过或删掉后作废经手记录，改为重新拉取', async () => {
    const { transfers, session, files, blobs } = setup();
    await transfers.load('target-1');
    await transfers.download(entry(), { folder: ['Downloads'] });
    files.get('Downloads/app.log')!.stamp = 'edited';
    session.read.mockClear();
    const again = await transfers.download(entry(), { folder: ['Downloads'] });
    expect(blobs.forget).toHaveBeenCalled();
    expect(session.read).toHaveBeenCalled();
    expect(again.zeroTransfer).toBe(false);
  });

  it('内容在传输中变化（摘要对不上）或超出导入上限时失败，不写入 Finder', async () => {
    const { transfers, session, disk } = setup();
    await transfers.load('target-1');
    session.stat.mockResolvedValueOnce({
      root: 'r0',
      path: 'logs/app.log',
      size: 5,
      mtime: 1,
      version: '5:1',
      hash: 'f'.repeat(64)
    });
    expect(await transfers.download(entry(), { folder: ['Downloads'] })).toMatchObject({
      status: 'failed',
      error: 'conflict'
    });
    session.stat.mockResolvedValueOnce({
      root: 'r0',
      path: 'logs/app.log',
      size: DOWNLOAD_LIMIT + 1,
      mtime: 1,
      version: 'x',
      hash: 'f'.repeat(64)
    });
    expect(await transfers.download(entry(), { folder: ['Downloads'] })).toMatchObject({
      status: 'failed',
      error: 'too_large'
    });
    expect(disk.save).not.toHaveBeenCalled();
  });

  it('网关拒绝或本地写入失败时记下结构化原因，重试沿用原来的任务与落点', async () => {
    const { transfers, session, disk } = setup();
    await transfers.load('target-1');
    session.stat.mockRejectedValueOnce(new RemoteFilesError('refused'));
    const failed = await transfers.download(entry(), { folder: ['Downloads'], name: 'renamed.log' });
    expect(failed).toMatchObject({ status: 'failed', error: 'refused' });
    const retried = await transfers.retry(failed);
    expect(retried).toMatchObject({ id: failed.id, status: 'done', result: 'Downloads/renamed.log' });
    expect(transfers.items().filter(item => item.id === failed.id)).toHaveLength(1);

    disk.save.mockRejectedValueOnce(new DiskError('EACCES', ['System']));
    expect(await transfers.download(entry('x.log'), { folder: ['System'] })).toMatchObject({ error: 'local_denied' });
    disk.save.mockRejectedValueOnce(new DiskError('ENOENT', ['gone']));
    expect(await transfers.download(entry('y.log'), { folder: ['gone'] })).toMatchObject({ error: 'local_missing' });
  });

  it('取消下载在下一块之前生效；远程复制的取消转给网关', async () => {
    const remote = new Uint8Array(CHUNK * 3).fill(1);
    const { transfers, session } = setup(remote);
    await transfers.load('target-1');
    session.read.mockImplementationOnce(async (_target, _version, offset, length) => {
      transfers.cancel(transfers.items()[0]!.id);
      return { bytes: remote.subarray(offset, offset + length), eof: false, size: remote.length };
    });
    expect(await transfers.download(entry(), { folder: ['Downloads'] })).toMatchObject({
      status: 'cancelled',
      error: 'cancelled'
    });

    const settle = Promise.withResolvers<string>();
    session.copy.mockReturnValue({ requestId: 'req-1', done: settle.promise });
    const copying = transfers.copy(entry(), 'logs');
    await vi.waitFor(() => expect(transfers.items()[0]?.kind).toBe('copy'));
    transfers.cancel(transfers.items()[0]!.id);
    expect(session.cancel).toHaveBeenCalledWith('req-1');
    settle.reject(new RemoteFilesError('cancelled'));
    expect(await copying).toMatchObject({ status: 'cancelled' });
  });

  it('远程内复制成功后记下远程的新路径；进行中的任务不能移除，结束后可以', async () => {
    const { transfers, session, saved } = setup();
    await transfers.load('target-1');
    const settle = Promise.withResolvers<string>();
    session.copy.mockReturnValue({ requestId: 'req-2', done: settle.promise });
    const copying = transfers.copy(entry(), 'logs');
    await vi.waitFor(() => expect(transfers.items()).toHaveLength(1));
    await transfers.dismiss(transfers.items()[0]!.id);
    expect(transfers.items()).toHaveLength(1);
    settle.resolve('logs/app 2.log');
    const done = await copying;
    expect(done).toMatchObject({ kind: 'copy', status: 'done', result: 'logs/app 2.log' });
    await transfers.dismiss(done.id);
    expect(transfers.items()).toEqual([]);
    expect(saved.has(done.id)).toBe(false);
  });

  it('上传读出本机字节并算摘要交给网关；协商命中记为免传，失败可按原来的来源与落点重试', async () => {
    const { transfers, session, disk, files } = setup();
    await transfers.load('target-1');
    files.set('Users/me/Desktop/data.txt', { bytes: encode('local data'), stamp: '1:10' });
    session.upload.mockImplementation((_target, _bytes, _hash, progress) => {
      progress?.(10, 10);
      return { requestId: 'up-1', done: Promise.resolve({ path: 'logs/data.txt', deduped: true }) };
    });
    const done = await transfers.upload(['Users', 'me', 'Desktop', 'data.txt'], {
      root: 'r0',
      destination: 'logs',
      name: 'data.txt'
    });
    expect(session.upload).toHaveBeenCalledWith(
      { root: 'r0', destination: 'logs', name: 'data.txt' },
      encode('local data'),
      createHash('sha256').update('local data').digest('hex'),
      expect.any(Function)
    );
    expect(done).toMatchObject({
      kind: 'upload',
      status: 'done',
      result: 'logs/data.txt',
      zeroTransfer: true,
      local: 'Users/me/Desktop/data.txt'
    });

    session.upload.mockImplementation(() => ({
      requestId: 'up-2',
      done: Promise.reject(new RemoteFilesError('conflict'))
    }));
    const failed = await transfers.upload(['Users', 'me', 'Desktop', 'data.txt'], {
      root: 'r0',
      destination: '',
      name: 'data.txt',
      replace: '9:9'
    });
    expect(failed).toMatchObject({ status: 'failed', error: 'conflict', version: '9:9' });
    session.upload.mockImplementation(() => ({
      requestId: 'up-3',
      done: Promise.resolve({ path: 'data.txt', deduped: false })
    }));
    expect(await transfers.retry(failed)).toMatchObject({ id: failed.id, status: 'done', result: 'data.txt' });
    expect(session.upload).toHaveBeenCalledWith(
      { root: 'r0', destination: '', name: 'data.txt', replace: '9:9' },
      expect.anything(),
      expect.anything(),
      expect.any(Function)
    );

    disk.read.mockRejectedValueOnce(new DiskError('ENOENT', ['gone.txt']));
    expect(await transfers.upload(['gone.txt'], { root: 'r0', destination: '', name: 'gone.txt' })).toMatchObject({
      error: 'local_missing'
    });
  });

  it('切换网关后，旧网关上结束的任务不插进新网关的列表', async () => {
    const { transfers, session, store } = setup();
    await transfers.load('target-1');
    const settle = Promise.withResolvers<string>();
    session.copy.mockReturnValue({ requestId: 'req-3', done: settle.promise });
    const copying = transfers.copy(entry(), '');
    await vi.waitFor(() => expect(transfers.items()).toHaveLength(1));
    store.list.mockResolvedValueOnce([]);
    await transfers.load('target-2');
    settle.resolve('app 2.log');
    await copying;
    expect(transfers.items()).toEqual([]);
    expect(store.save).toHaveBeenLastCalledWith('target-1', expect.objectContaining({ status: 'done' }));
  });
});
