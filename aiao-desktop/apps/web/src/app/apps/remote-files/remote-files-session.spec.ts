import { describe, expect, it, vi } from 'vitest';

import type { GatewayFrame, GatewayLoss } from '../../services/gateway-connections';
import type { RemoteTarget } from '../../services/remote-targets';
import { type RemoteFileEntry, type RemoteIndexPage, RemoteFilesError, entryKey } from './remote-files-protocol';
import { type RemoteIndexState, type RemoteIndexStore, RemoteFilesSession, UPLOAD_CHUNK } from './remote-files-session';

const target: RemoteTarget = {
  id: 'target-1',
  name: 'Build box',
  system: 'Linux',
  address: 'https://10.0.0.8:4500',
  capabilities: ['files']
};

const file = (path: string, size = 3): RemoteFileEntry => ({
  root: 'r0',
  path,
  kind: 'file',
  size,
  mtime: 1,
  version: `${size}:1`
});

/** 与 RxDB 实现同样语义的内存索引：reset 清空，再按 upsert / removal 更新。 */
function memoryStore(initial?: RemoteIndexState) {
  let state: RemoteIndexState = initial ?? { cursor: null, roots: [], entries: [], truncated: false };
  const store: RemoteIndexStore = {
    load: vi.fn(async () => state),
    apply: vi.fn(async (_scope: string, page: RemoteIndexPage) => {
      const rows = new Map(page.reset ? [] : state.entries.map(entry => [entryKey(entry), entry]));
      for (const entry of page.upserts) rows.set(entryKey(entry), entry);
      for (const removal of page.removals) rows.delete(entryKey(removal));
      state = { cursor: page.cursor, roots: page.roots, entries: [...rows.values()], truncated: page.truncated };
      return state;
    })
  };
  return { store, current: () => state };
}

function fakeGateway() {
  const sent: GatewayFrame[] = [];
  let listener: { receive(frame: GatewayFrame): void; lost(reason: GatewayLoss): void } | undefined;
  const connection = {
    opened: Promise.resolve(),
    send: vi.fn((frame: object) => {
      sent.push(frame as GatewayFrame);
      return true;
    }),
    reconnect: vi.fn(() => true),
    close: vi.fn()
  };
  const gateways = {
    join: vi.fn((_address: string, _code: string, _channel: string, next: typeof listener) => {
      listener = next;
      return connection;
    }),
    isPaired: vi.fn(() => false)
  };
  return {
    gateways,
    connection,
    sent,
    receive: (frame: GatewayFrame) => listener?.receive(frame),
    lose: (reason: GatewayLoss) => listener?.lost(reason),
    last: (kind: string) => [...sent].reverse().find(frame => frame.kind === kind)
  };
}

const page = (overrides: Partial<RemoteIndexPage> & { cursor: string }) => ({
  kind: 'files_index',
  reset: false,
  more: false,
  truncated: false,
  roots: [{ id: 'r0', name: 'project' }],
  upserts: [],
  removals: [],
  ...overrides
});

async function connected(state?: RemoteIndexState) {
  const gateway = fakeGateway();
  const memory = memoryStore(state);
  const session = new RemoteFilesSession(gateway.gateways, memory.store, 50);
  await session.connect(target, '123456');
  return { session, gateway, memory };
}

describe('远程文件会话', () => {
  it('没有 files 能力的目标不连接，网关没声明能力时停在 disabled', async () => {
    const gateway = fakeGateway();
    const session = new RemoteFilesSession(gateway.gateways, memoryStore().store);
    await session.connect({ ...target, capabilities: ['terminal'] }, '123456');
    expect(session.status()).toBe('targetDenied');
    expect(gateway.gateways.join).not.toHaveBeenCalled();

    await session.connect(target, '123456');
    expect(gateway.gateways.join).toHaveBeenCalledWith(target.address, '123456', 'files', expect.anything());
    gateway.receive({ kind: 'ready' });
    expect(session.status()).toBe('disabled');
    expect(gateway.connection.close).toHaveBeenCalled();
  });

  it('先显示本地保存的索引，就绪后按游标增量补齐', async () => {
    const saved = {
      cursor: 'aaaaaaaa:4',
      roots: [{ id: 'r0', name: 'project' }],
      entries: [file('old.txt')],
      truncated: false
    };
    const { session, gateway, memory } = await connected(saved);
    expect(session.entries().map(entry => entry.path)).toEqual(['old.txt']);
    gateway.receive({ kind: 'ready', files: true });
    expect(session.status()).toBe('connected');
    const request = gateway.last('files_index')!;
    expect(request['since']).toBe('aaaaaaaa:4');
    gateway.receive(
      page({
        requestId: request['requestId'],
        cursor: 'aaaaaaaa:6',
        upserts: [file('new.txt')],
        removals: [{ root: 'r0', path: 'old.txt' }]
      } as never)
    );
    await vi.waitFor(() => expect(session.entries().map(entry => entry.path)).toEqual(['new.txt']));
    expect(memory.current().cursor).toBe('aaaaaaaa:6');
  });

  it('reset 页清掉旧索引，more 为 true 时继续拉下一页', async () => {
    const saved = { cursor: 'old:1', roots: [], entries: [file('stale.txt')], truncated: false };
    const { session, gateway } = await connected(saved);
    gateway.receive({ kind: 'ready', files: true });
    const first = gateway.last('files_index')!;
    gateway.receive(
      page({
        requestId: first['requestId'],
        cursor: 'bbbbbbbb:1',
        reset: true,
        more: true,
        upserts: [file('a.txt')]
      } as never)
    );
    await vi.waitFor(() => expect(gateway.last('files_index')!['since']).toBe('bbbbbbbb:1'));
    const second = gateway.last('files_index')!;
    gateway.receive(
      page({ requestId: second['requestId'], cursor: 'bbbbbbbb:2', truncated: true, upserts: [file('b.txt')] } as never)
    );
    await vi.waitFor(() =>
      expect(
        session
          .entries()
          .map(entry => entry.path)
          .sort()
      ).toEqual(['a.txt', 'b.txt'])
    );
    expect(session.truncated()).toBe(true);
  });

  it('网关推送变化后再拉一轮；坏掉的索引页整页拒绝并记下原因', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    const first = gateway.last('files_index')!;
    gateway.receive(
      page({ requestId: first['requestId'], cursor: 'cccccccc:1', reset: true, upserts: [file('a.txt')] } as never)
    );
    await vi.waitFor(() => expect(session.entries()).toHaveLength(1));
    gateway.receive({ kind: 'files_changed', cursor: 'cccccccc:2' });
    const next = gateway.last('files_index')!;
    expect(next['since']).toBe('cccccccc:1');
    gateway.receive({ kind: 'files_index', requestId: next['requestId'], cursor: 'cccccccc:2', upserts: 'nope' });
    await vi.waitFor(() => expect(session.syncError()).toBe('corrupt'));
    expect(session.entries()).toHaveLength(1);
  });

  it('读取与详情按 requestId 对回答，网关拒绝时给出结构化原因，超时也有结果', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    const reading = session.read(file('a.txt'), '3:1', 0, 3);
    const request = gateway.last('files_read')!;
    expect(request).toMatchObject({ root: 'r0', path: 'a.txt', version: '3:1', offset: 0, length: 3 });
    gateway.receive({
      kind: 'files_read',
      requestId: request['requestId'],
      offset: 0,
      eof: true,
      size: 3,
      data: btoa('abc')
    });
    const chunk = await reading;
    expect(new TextDecoder().decode(chunk.bytes)).toBe('abc');

    const stat = session.stat(file('a.txt'));
    gateway.receive({ kind: 'files_error', requestId: gateway.last('files_stat')!['requestId'], error: 'conflict' });
    await expect(stat).rejects.toEqual(new RemoteFilesError('conflict'));

    await expect(session.stat(file('slow.txt'))).rejects.toEqual(new RemoteFilesError('timeout'));
  });

  it('远程复制等用户回答确认卡，进度回调后得到新路径；断线时挂起的请求一起失败', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    const progress = vi.fn();
    const { requestId, done } = session.copy(file('a.txt'), 'logs', progress);
    expect(gateway.last('files_copy')).toMatchObject({
      requestId,
      root: 'r0',
      path: 'a.txt',
      version: '3:1',
      destination: 'logs'
    });
    gateway.receive({
      kind: 'files_confirm',
      id: 'card-1',
      requestId,
      operation: 'copy',
      root: 'r0',
      path: 'a.txt',
      destination: 'logs',
      size: 3
    });
    expect(session.confirmations()).toHaveLength(1);
    session.decide('card-1', true);
    expect(session.confirmations()).toHaveLength(0);
    expect(gateway.last('files_decision')).toEqual({ kind: 'files_decision', id: 'card-1', allow: true });
    gateway.receive({ kind: 'files_progress', requestId, done: 3, total: 3 });
    expect(progress).toHaveBeenCalledWith(3, 3);
    gateway.receive({ kind: 'files_copied', requestId, path: 'logs/a.txt' });
    await expect(done).resolves.toBe('logs/a.txt');

    const second = session.copy(file('a.txt'), '');
    gateway.receive({
      kind: 'files_confirm',
      id: 'card-2',
      requestId: second.requestId,
      operation: 'copy',
      root: 'r0',
      path: 'a.txt',
      destination: '',
      size: 3
    });
    gateway.lose('disconnected');
    await expect(second.done).rejects.toEqual(new RemoteFilesError('disconnected'));
    expect(session.status()).toBe('disconnected');
    expect(session.confirmations()).toEqual([]);
  });

  it('断线保留连接以便重连，重连就绪后从上次游标补齐；被拒或不可达时关掉通道，下次连接不被当成占用', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    const first = gateway.last('files_index')!;
    gateway.receive(
      page({ requestId: first['requestId'], cursor: 'dddddddd:3', reset: true, upserts: [file('a.txt')] } as never)
    );
    await vi.waitFor(() => expect(session.entries()).toHaveLength(1));
    const reading = session.read(file('a.txt'), '3:1', 0, 3);
    gateway.lose('disconnected');
    await expect(reading).rejects.toEqual(new RemoteFilesError('disconnected'));
    expect(session.status()).toBe('disconnected');
    expect(gateway.connection.close).not.toHaveBeenCalled();
    expect(session.entries()).toHaveLength(1);

    session.reconnect();
    expect(gateway.connection.reconnect).toHaveBeenCalled();
    expect(session.status()).toBe('connecting');
    gateway.receive({ kind: 'ready', files: true });
    expect(session.status()).toBe('connected');
    expect(gateway.last('files_index')!['since']).toBe('dddddddd:3');

    gateway.lose('unreachable');
    expect(session.status()).toBe('unreachable');
    expect(gateway.connection.close).toHaveBeenCalledTimes(1);
  });

  it('窗口重开先恢复本地索引而不连接；关闭时撤回网关上还在等的请求', async () => {
    const gateway = fakeGateway();
    const saved = {
      cursor: 'eeeeeeee:2',
      roots: [{ id: 'r0', name: 'project' }],
      entries: [file('kept.txt')],
      truncated: false
    };
    const session = new RemoteFilesSession(gateway.gateways, memoryStore(saved).store);
    await session.restore(target);
    expect(session.status()).toBe('idle');
    expect(session.entries().map(entry => entry.path)).toEqual(['kept.txt']);
    expect(gateway.gateways.join).not.toHaveBeenCalled();

    await session.connect(target, '123456');
    gateway.receive({ kind: 'ready', files: true });
    const { requestId, done } = session.copy(file('kept.txt'), '');
    session.close();
    await expect(done).rejects.toEqual(new RemoteFilesError('disconnected'));
    expect(gateway.sent).toContainEqual({ kind: 'files_cancel', requestId });
  });

  it('整理操作带上读到的版本发给网关，确认卡按操作解析，结果是新路径', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    const made = session.mkdir('r0', 'logs', 'archive');
    expect(gateway.last('files_mkdir')).toMatchObject({
      requestId: made.requestId,
      root: 'r0',
      parent: 'logs',
      name: 'archive'
    });
    gateway.receive({
      kind: 'files_confirm',
      id: 'c1',
      requestId: made.requestId,
      operation: 'mkdir',
      root: 'r0',
      path: 'logs',
      name: 'archive'
    });
    expect(session.confirmations()[0]).toMatchObject({ operation: 'mkdir', path: 'logs', name: 'archive' });
    gateway.receive({ kind: 'files_done', requestId: made.requestId, path: 'logs/archive' });
    await expect(made.done).resolves.toBe('logs/archive');

    const renamed = session.rename(file('a.txt'), 'b.txt');
    expect(gateway.last('files_rename')).toMatchObject({ path: 'a.txt', version: '3:1', name: 'b.txt' });
    gateway.receive({ kind: 'files_error', requestId: renamed.requestId, error: 'exists' });
    await expect(renamed.done).rejects.toEqual(new RemoteFilesError('exists'));

    const moved = session.move({ root: 'r0', path: 'docs' }, 'logs');
    expect(gateway.last('files_move')).toEqual({
      kind: 'files_move',
      requestId: moved.requestId,
      root: 'r0',
      path: 'docs',
      destination: 'logs'
    });
    const removed = session.remove(file('a.txt'));
    gateway.receive({
      kind: 'files_confirm',
      id: 'c2',
      requestId: removed.requestId,
      operation: 'delete',
      root: 'r0',
      path: 'a.txt',
      entry: 'file',
      size: 3
    });
    gateway.receive({
      kind: 'files_confirm',
      id: 'c3',
      requestId: moved.requestId,
      operation: 'delete',
      root: 'r0',
      path: 'docs',
      entry: 'directory'
    });
    expect(session.confirmations().map(card => card.id)).toEqual(['c2']);
  });

  it('上传按窗口逐块发送、按回执推进与报进度；协商命中时网关不要块，直接给结果', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    const bytes = new Uint8Array(UPLOAD_CHUNK * 4 + 5).map((_, index) => index % 251);
    const progress = vi.fn();
    const sending = session.upload(
      { root: 'r0', destination: 'logs', name: 'data.bin' },
      bytes,
      'a'.repeat(64),
      progress
    );
    expect(gateway.last('files_upload')).toMatchObject({
      destination: 'logs',
      name: 'data.bin',
      size: bytes.length,
      hash: 'a'.repeat(64)
    });
    gateway.receive({ kind: 'files_upload_ready', requestId: sending.requestId });
    const chunks = () => gateway.sent.filter(frame => frame.kind === 'files_upload_chunk');
    expect(chunks().map(frame => frame['offset'])).toEqual([0, UPLOAD_CHUNK, UPLOAD_CHUNK * 2]);
    gateway.receive({ kind: 'files_upload_ack', requestId: sending.requestId, written: UPLOAD_CHUNK });
    expect(progress).toHaveBeenLastCalledWith(UPLOAD_CHUNK, bytes.length);
    expect(chunks()).toHaveLength(4);
    gateway.receive({ kind: 'files_upload_ack', requestId: sending.requestId, written: UPLOAD_CHUNK * 2 });
    expect(chunks()).toHaveLength(5);
    const sent = chunks().map(frame => Uint8Array.from(atob(frame['data'] as string), char => char.charCodeAt(0)));
    expect(Uint8Array.from(sent.flatMap(chunk => [...chunk]))).toEqual(bytes);
    gateway.receive({ kind: 'files_uploaded', requestId: sending.requestId, path: 'logs/data.bin', deduped: false });
    await expect(sending.done).resolves.toEqual({ path: 'logs/data.bin', deduped: false });

    const known = session.upload(
      { root: 'r0', destination: '', name: 'same.txt', replace: '3:1' },
      new Uint8Array(3),
      'b'.repeat(64)
    );
    expect(gateway.last('files_upload')).toMatchObject({ replace: '3:1' });
    gateway.receive({ kind: 'files_uploaded', requestId: known.requestId, path: 'same.txt', deduped: true });
    await expect(known.done).resolves.toEqual({ path: 'same.txt', deduped: true });
  });

  it('不属于挂起请求的确认卡不显示，取消会撤下对应的卡并通知网关', async () => {
    const { session, gateway } = await connected();
    gateway.receive({ kind: 'ready', files: true });
    gateway.receive({
      kind: 'files_confirm',
      id: 'stray',
      requestId: 'unknown',
      operation: 'copy',
      root: 'r0',
      path: 'a',
      destination: '',
      size: 1
    });
    expect(session.confirmations()).toEqual([]);
    const { requestId, done } = session.copy(file('a.txt'), '');
    gateway.receive({
      kind: 'files_confirm',
      id: 'card',
      requestId,
      operation: 'copy',
      root: 'r0',
      path: 'a.txt',
      destination: '',
      size: 3
    });
    session.cancel(requestId);
    expect(session.confirmations()).toEqual([]);
    expect(gateway.last('files_cancel')).toEqual({ kind: 'files_cancel', requestId });
    gateway.receive({ kind: 'files_error', requestId, error: 'cancelled' });
    await expect(done).rejects.toEqual(new RemoteFilesError('cancelled'));
  });
});
