/**
 * @fileoverview 按身份移除（US-042 AC#3）与不建库判断（US-243 AC#3）跨上下文：另一个 JavaScript 上下文连着 A 的库。
 *
 * @remarks
 * 「另一个标签页」用专用 Worker 承担：独立的 realm 与事件循环，与另一个标签页同源、共用同一套 BroadcastChannel 与
 * Web Locks，收不到消息时（事件循环被卡住）就是被浏览器挂起的后台标签页。共享套件里同一页面的两个实例覆盖同一组用例，
 * 这里证明释放请求与「开着」登记确实跨得过上下文。删没删直接读 `IDBBatchAtomicVFS` 的共用库。
 */

import {
  AiaoRx,
  cloneEntityClasses,
  getAiaoRxIdentityDatabaseName,
  removeAiaoRxIdentityData,
  SyncType
} from '@aiao/rx';
import { Todo } from '@aiao/rx-test/entities';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { asyncWasmPath } from './wa-sqlite-wasm.js';

const A = { scope: 'https://device-data.test', subject: 'user-a' };

const workers: Worker[] = [];
const created: AiaoRx[] = [];

afterEach(async () => {
  for (const worker of workers.splice(0)) worker.terminate();
  for (const rx of created.splice(0)) {
    await rx.disconnectAll();
    await ((await rx.getAdapter('wa-sqlite')) as AiaoRxAdapterWaSqlite).dropStorage();
  }
});

const target = (dbName: string): AiaoRx => {
  const rx = new AiaoRx({
    dbName,
    identity: A,
    entities: cloneEntityClasses([Todo]),
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
  });
  rx.adapter(
    'wa-sqlite',
    db => new AiaoRxAdapterWaSqlite(db, { vfs: 'IDBBatchAtomicVFS', async: true, wasmPath: asyncWasmPath })
  );
  created.push(rx);
  return rx;
};

/** 起一个连着这个库的上下文，等它写完一行；交回它之后发来的消息 */
const otherContext = async (dbName: string, refuse = false): Promise<{ worker: Worker; messages: string[] }> => {
  const worker = new Worker(new URL('./identity-data-holder.worker', import.meta.url), { type: 'module' });
  workers.push(worker);
  const messages: string[] = [];
  const opened = new Promise<void>((resolve, reject) => {
    worker.onerror = event => reject(new Error(event.message));
    worker.onmessage = (event: MessageEvent<string>) => {
      messages.push(event.data);
      if (event.data === 'opened') resolve();
    };
  });
  worker.postMessage({ type: 'open', dbName, identity: A, refuse });
  await opened;
  return { worker, messages };
};

const stored = async (rx: AiaoRx): Promise<boolean> => {
  const path = new URL(`${rx.config.dbName}.sqlite`, 'file://').pathname;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('IDBBatchAtomicVFS');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const keys = request.result.transaction('metadata').objectStore('metadata').getAllKeys();
      keys.onsuccess = () => {
        request.result.close();
        resolve(keys.result.map(String).includes(path));
      };
      keys.onerror = () => reject(keys.error);
    };
  });
};

const nameOf = (): string => getAiaoRxIdentityDatabaseName(`x${crypto.randomUUID().slice(0, 6)}`, A);

describe('removeAiaoRxIdentityData 跨上下文（US-042 AC#3）', () => {
  it('另一个上下文收到广播、放开连接之后才删', async () => {
    const name = nameOf();
    const other = await otherContext(name);
    const rx = target(name);
    expect(await stored(rx)).toBe(true);

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [rx] });

    expect(result.status).toBe('removed');
    expect(other.messages).toContain('released');
    expect(await stored(rx)).toBe(false);
  });

  it('另一个上下文不肯放开：立刻整次拒绝并说明是哪个库，库原样留着', async () => {
    const name = nameOf();
    const other = await otherContext(name, true);
    const rx = target(name);
    const started = Date.now();

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [rx], releaseTimeout: 10_000 });

    expect(result).toEqual({ status: 'blocked', database: rx.config.dbName, reason: 'refused' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(other.messages).toContain('refused');
    expect(await stored(rx)).toBe(true);
  });

  it('另一个上下文被挂起、收不到广播：到时整次拒绝，库原样留着', async () => {
    const name = nameOf();
    const other = await otherContext(name);
    const rx = target(name);
    const frozen = new Promise<void>(resolve =>
      other.worker.addEventListener('message', event => event.data === 'frozen' && resolve())
    );
    // 挂起要盖住整次移除：移除方广播释放请求之前先开库数待推送，负载高时这一步就能超过几秒；
    // 对方提前醒来会照常放开，测到的就成了「放开之后删」。afterEach 直接 terminate，挂多久都不拖测试。
    other.worker.postMessage({ type: 'freeze', ms: 60_000 });
    await frozen;

    const result = await removeAiaoRxIdentityData({ identity: A, databases: [rx], releaseTimeout: 300 });

    expect(result).toEqual({ status: 'blocked', database: rx.config.dbName, reason: 'timeout' });
    expect(await stored(rx)).toBe(true);
  });

  it('US-243 AC#3：另一个上下文正连着并写着，不建库判断报有数据，对方之后的读写照常', async () => {
    const name = nameOf();
    const other = await otherContext(name);
    const rx = target(name);

    expect(await ((await rx.getAdapter('wa-sqlite')) as AiaoRxAdapterWaSqlite).inspectStorage()).toBe('populated');

    const written = new Promise<string>(resolve =>
      other.worker.addEventListener('message', event => String(event.data).startsWith('written') && resolve(event.data))
    );
    other.worker.postMessage({ type: 'write' });
    expect(await written).toBe('written:2');
  });
});
