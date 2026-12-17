import { uuid } from '@aiao/rx';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';
import { sqliteWasmFactory } from './sqlite-wasm-factory.js';

/**
 * 主线程 IndexedDB 的锁等待超时之后，迟到的锁（US-249）。
 *
 * @remarks
 * 主线程上每次锁等待的上限是 250 毫秒（US-241）。主线程被长任务占住时，锁在浏览器里已经批下，回调却排在超时之后才执行，
 * 请求方此时已经放弃。这里把第一条匹配的锁请求推迟到等待上限之后再发、且不带请求方的中止信号，复现「放弃之后锁又批下来」。
 */
const LATE_MS = 400;
/** 推迟得比一笔写事务更久：迟到的锁在连接空闲时批下，下一笔事务开头再取同一把锁。 */
const IDLE_LATE_MS = 1500;

type Grant = (lock: Lock | null) => unknown;
type Request = (name: string, options: LockOptions, grant: Grant) => Promise<unknown>;

const request = LockManager.prototype.request as Request;
const databases: AiaoRxAdapterSqlite[] = [];
const all = { where: { combinator: 'and' as const, rules: [] } };

/** 让第一条匹配的锁请求推迟 `lateMs` 才批下；请求方的超时中止不再管用。 */
function delayFirstGrant(match: (name: string, options: LockOptions) => boolean, lateMs = LATE_MS): void {
  let pending = true;
  Object.defineProperty(navigator.locks, 'request', {
    configurable: true,
    value(name: string, ...rest: [Grant] | [LockOptions, Grant]) {
      const [options, grant] = rest.length === 1 ? [{}, rest[0]] : rest;
      if (!pending || !match(name, options)) return request.call(navigator.locks, name, options, grant);
      pending = false;
      return new Promise(resolve => setTimeout(resolve, lateMs)).then(() =>
        request.call(navigator.locks, name, { ...options, signal: undefined }, grant)
      );
    }
  });
}

async function open(dbName: string): Promise<AiaoRxAdapterSqlite> {
  const adapter = await sqliteWasmFactory.createAdapter<AiaoRxAdapterSqlite>({
    dbName,
    entities: [ConformanceNote],
    persistent: true
  });
  databases.push(adapter);
  return adapter;
}

const insert = (adapter: AiaoRxAdapterSqlite, title: string) =>
  adapter.transaction(async executor => {
    const entity = adapter.rx.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title, body: null });
    await executor.getRepository(ConformanceNote).create(entity);
  });

const titles = (adapter: AiaoRxAdapterSqlite) =>
  adapter.transaction(async executor => {
    const rows = await executor.getRepository(ConformanceNote).find(all);
    return rows.map(row => row.title).sort();
  }, false);

/** 这个库文件此刻还占着的 VFS 锁（`lock##<文件>##<锁>`）。 */
const heldLocks = async (dbName: string) =>
  ((await navigator.locks.query()).held ?? []).flatMap(lock =>
    lock.name?.startsWith('lock##') && lock.name.includes(dbName) ? [lock.name] : []
  );

const settleLateGrant = (lateMs = LATE_MS) => new Promise(resolve => setTimeout(resolve, lateMs));

/** 空闲之后不留锁：事务刚结束时后台的变更查询可能还在读，等它们读完。 */
const expectNoHeldLocks = (dbName: string) =>
  expect.poll(() => heldLocks(dbName), { timeout: 3000, interval: 50 }).toEqual([]);

afterEach(async () => {
  Reflect.deleteProperty(navigator.locks, 'request');
  const adapters = databases.splice(0);
  for (const adapter of adapters) await adapter.rx.disconnectAll();
  await adapters[0]?.dropStorage();
});

describe('主线程 IndexedDB 的锁等待超时之后（US-249）', () => {
  it('开读时访问锁晚于等待上限才回调：写事务照常提交，不报 disk I/O error', async () => {
    const dbName = `late-access-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    delayFirstGrant((name, options) => name.endsWith('##access') && options.mode === 'shared');

    await insert(adapter, '甲');
    expect(await titles(adapter)).toEqual(['甲']);
    await settleLateGrant();
    await expectNoHeldLocks(dbName);
  });

  it('门锁晚于等待上限才回调：迟到的锁当场放掉，之后的提交不撞自己留下的锁', async () => {
    const dbName = `late-gate-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    delayFirstGrant((name, options) => name.endsWith('##gate') && options.mode === 'shared', IDLE_LATE_MS);

    await insert(adapter, '甲');
    await settleLateGrant(IDLE_LATE_MS);
    for (const title of ['乙', '丙']) await insert(adapter, title);
    expect(await titles(adapter)).toEqual(['丙', '乙', '甲']);
    await expectNoHeldLocks(dbName);
  });

  it('写提示锁晚于等待上限才回调：写事务照常提交，空闲时不留锁', async () => {
    const dbName = `late-hint-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    delayFirstGrant(name => name.endsWith('##hint'), IDLE_LATE_MS);

    await insert(adapter, '甲');
    await settleLateGrant(IDLE_LATE_MS);
    await insert(adapter, '乙');
    expect(await titles(adapter)).toEqual(['乙', '甲']);
    await expectNoHeldLocks(dbName);
  });

  it('另一条连接一直占着写事务：等过上限以 lock_timeout 失败，放开之后照常写入', async () => {
    const dbName = `held-writer-${uuid().slice(0, 12)}`;
    const first = await open(dbName);
    const second = await open(dbName);
    let release!: () => void;
    const holding = new Promise<void>(resolve => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>(resolve => (entered = resolve));
    const writer = first.transaction(async executor => {
      const entity = first.rx.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title: '甲', body: null });
      await executor.getRepository(ConformanceNote).create(entity);
      entered();
      await holding;
    });
    await inside;

    await expect(insert(second, '乙')).rejects.toMatchObject({ code: 'lock_timeout' });
    release();
    await writer;
    await insert(second, '乙');
    expect(await titles(second)).toEqual(['乙', '甲']);
    await expectNoHeldLocks(dbName);
  }, 20_000);
});
