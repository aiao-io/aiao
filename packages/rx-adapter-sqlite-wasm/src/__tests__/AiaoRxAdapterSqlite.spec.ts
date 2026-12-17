import type { AiaoRx } from '@aiao/rx';
import { describe, expect, it, vi } from 'vitest';

const createSqliteClientMock = vi.hoisted(() => vi.fn());

vi.mock('../create_sqlite_client.js', () => ({
  createSqliteClient: createSqliteClientMock
}));

import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';
import type { SqliteOptions } from '../sqlite.interface.js';

class TestAiaoRxAdapterSqlite extends AiaoRxAdapterSqlite {
  exposeCreateClient() {
    return this.createClient();
  }

  exposeSharedClientLockName() {
    return this.sharedClientLockName();
  }
}

const SHARED_CLIENT_LOCK = 'rx-sqlite-shared-client:sqlite-wasm:adapter-db';

describe('AiaoRxAdapterSqlite', () => {
  it('保留适配器名称、数据库名与 options，并原样创建客户端', async () => {
    const rx = { config: { dbName: 'adapter-db' } } as unknown as AiaoRx;
    const options = {
      vfs: 'memory',
      batchTimeout: 0,
      cacheSizeKb: 1024,
      wasmUrl: 'data:application/wasm;base64,AA=='
    } satisfies SqliteOptions;
    const client = { id: 'remote-client' };
    createSqliteClientMock.mockResolvedValueOnce(client);

    const adapter = new TestAiaoRxAdapterSqlite(rx, options);

    expect(adapter.name).toBe('sqlite-wasm');
    expect(adapter.options).toBe(options);
    await expect(adapter.exposeCreateClient()).resolves.toBe(client);
    // 第三个参数是本适配器的持有者键：SharedWorker 上共用一个客户端时断开凭它只交还自己那一份（US-314 B2.3b）
    expect(createSqliteClientMock).toHaveBeenCalledWith('adapter-db', options, expect.any(String));
  });

  it.each([
    [{ vfs: 'idb' }, 250],
    [{ vfs: 'idb', idbLockTimeout: 700 }, 700],
    [{ vfs: 'idb', sharedWorker: true }, undefined]
  ] satisfies Array<[SqliteOptions, number | undefined]>)(
    '主线程 IndexedDB 使用有界的默认锁等待，显式配置与 SharedWorker 保持各自的参数（US-241）',
    async (options, expected) => {
      const rx = { config: { dbName: 'adapter-db' } } as unknown as AiaoRx;
      createSqliteClientMock.mockResolvedValueOnce({});
      await new TestAiaoRxAdapterSqlite(rx, options).exposeCreateClient();
      const forwarded = createSqliteClientMock.mock.lastCall?.[1] as SqliteOptions;
      expect(forwarded.idbLockTimeout).toBe(expected);
    }
  );

  // 锁名同时决定两件事：事务在跨标签页的锁里排队，断开时交还持有者而不是关掉共用的连接
  describe('共用连接的判据与连接时实际走的 transport 一致', () => {
    const rx = { config: { dbName: 'adapter-db' } } as unknown as AiaoRx;
    const sharedWorkerInstance = {} as SharedWorker;

    it.each([
      ['flag + 实例', { sharedWorker: true, sharedWorkerInstance }],
      ['只有实例', { sharedWorkerInstance }]
    ] satisfies Array<[string, Partial<SqliteOptions>]>)('%s：给出按库名区分的跨标签页锁名', (_name, transport) => {
      const adapter = new TestAiaoRxAdapterSqlite(rx, { vfs: 'idb', ...transport });

      expect(adapter.exposeSharedClientLockName()).toBe(SHARED_CLIENT_LOCK);
    });

    it.each([
      ['主线程', {}],
      ['Worker 实例', { workerInstance: {} as Worker }]
    ] satisfies Array<[string, Partial<SqliteOptions>]>)('%s：不共用连接，不给锁名', (_name, transport) => {
      const adapter = new TestAiaoRxAdapterSqlite(rx, { vfs: 'idb', ...transport });

      expect(adapter.exposeSharedClientLockName()).toBeUndefined();
    });
  });
});
