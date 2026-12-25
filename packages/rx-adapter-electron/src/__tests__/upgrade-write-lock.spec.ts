/**
 * @fileoverview 升级业务表的事务从一开始就拿着写锁（US-045）。
 *
 * 两个标签页同时打开同一个旧库时，后拿到锁的那个要读到升级好的表。Electron 宿主自己就用 `BEGIN IMMEDIATE`，
 * 浏览器里的客户端大多用延迟的 `BEGIN;`，这里把后一种接到真的 `node:sqlite` 上，用第二条连接试写锁。
 */
import { AiaoRx, type IAiaoRxAdapter, SyncType } from '@aiao/rx';
import type { SqliteResult, SqliteTransactionExecutor } from '@aiao/rx-adapter-sqlite-core';
import type { DesktopHostTransport } from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { Todo } from '@aiao/rx-test/entities';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterElectron } from '../AiaoRxAdapterElectron.js';
import { ADAPTER_NAME } from '../electron-adapter.interface.js';
import { createElectronWorktreeAdapter, stopElectronTestHost } from './electron-adapter-factory.js';

/** 宿主报给客户端的开事务语句换成延迟事务，其余原样转发 */
const deferredBegin = (transport: DesktopHostTransport): DesktopHostTransport => ({
  subscribe: listener => transport.subscribe(listener),
  request: async payload => {
    const response = await transport.request(payload);
    return JSON.parse(JSON.stringify(response).replaceAll('BEGIN IMMEDIATE;', 'BEGIN;')) as typeof response;
  }
});

describe('升级业务表的写锁', () => {
  let rx: AiaoRx;

  afterEach(() => rx.disconnectAll());
  afterAll(() => stopElectronTestHost());

  it('延迟开的事务：迁移还没写任何东西，别的连接已经写不进来；普通事务此刻还没有锁', async () => {
    rx = new AiaoRx({
      dbName: `upgrade-lock-${crypto.randomUUID()}`,
      entities: [Todo],
      sync: { local: { adapter: ADAPTER_NAME }, type: SyncType.None }
    });
    rx.adapter(ADAPTER_NAME, db => {
      const { transport } = createElectronWorktreeAdapter(db).options;
      return new AiaoRxAdapterElectron(db, { transport: deferredBegin(transport!) }) as unknown as IAiaoRxAdapter;
    });
    const adapter = (await rx.connect(ADAPTER_NAME)) as unknown as AiaoRxAdapterElectron;
    const { results } = (await adapter.transaction(
      executor => (executor as SqliteTransactionExecutor).execute('SELECT file FROM pragma_database_list'),
      false
    )) as SqliteResult;
    const file = String(results[0].rows[0][0]);
    const canWrite = (): boolean => {
      const other = new DatabaseSync(file, { timeout: 0 });
      try {
        other.exec('BEGIN IMMEDIATE; ROLLBACK;');
        return true;
      } catch (error) {
        expect((error as Error).message).toContain('locked');
        return false;
      } finally {
        other.close();
      }
    };
    const observed: Record<string, boolean> = {};

    await adapter.transaction(async () => void (observed['普通事务'] = canWrite()), false);
    await adapter.upgradeEntityTables([Todo], async () => void (observed['升级'] = canWrite()));

    expect(observed).toEqual({ 普通事务: true, 升级: false });
    expect(canWrite()).toBe(true);
  });
});
