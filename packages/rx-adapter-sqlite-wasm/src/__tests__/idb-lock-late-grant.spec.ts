import { uuid } from '@aiao/rx';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';
import { sqliteWasmFactory } from './sqlite-wasm-factory.js';

/**
 * 主线程 IndexedDB 的锁等待超时之后，迟到的锁（US-249）。
 *
 * @remarks
 * 主线程上每次锁等待的上限是 250 毫秒（US-241）。前几组复现「放弃之后锁又批下来」：把第一条匹配的锁请求推迟到等待上限之后再发、
 * 且不带请求方的中止信号。「主线程卡过等待上限，锁其实没人占」一组复现页面自己卡住：锁早已批下，回调排在到点的定时器之后。
 */
const LATE_MS = 400;
/** 推迟得比一笔写事务更久：迟到的锁在连接空闲时批下，下一笔事务开头再取同一把锁。 */
const IDLE_LATE_MS = 1500;

type Grant = (lock: Lock | null) => unknown;
type Request = (name: string, options: LockOptions, grant: Grant) => Promise<unknown>;

const request = LockManager.prototype.request as Request;
const openTransaction = IDBDatabase.prototype.transaction;
const databases: AiaoRxAdapterSqlite[] = [];
const all = { where: { combinator: 'and' as const, rules: [] } };

/** {@link delayFirstGrant} 交回的观察点。 */
interface DelayedGrant {
  /** 有没有请求匹配上、被推迟 */
  readonly intercepted: boolean;
  /** 迟到的锁批下时，回调有没有当场放开它（没有交回待定的 Promise） */
  readonly releasedOnGrant: Promise<boolean>;
}

/** 让第一条匹配的锁请求推迟 `lateMs` 才批下；请求方的超时中止不再管用。 */
function delayFirstGrant(match: (name: string, options: LockOptions) => boolean, lateMs = LATE_MS): DelayedGrant {
  let intercepted = false;
  let observe!: (released: boolean) => void;
  const releasedOnGrant = new Promise<boolean>(resolve => (observe = resolve));
  Object.defineProperty(navigator.locks, 'request', {
    configurable: true,
    value(name: string, ...rest: [Grant] | [LockOptions, Grant]) {
      const [options, grant] = rest.length === 1 ? [{}, rest[0]] : rest;
      if (intercepted || !match(name, options)) return request.call(navigator.locks, name, options, grant);
      intercepted = true;
      const lateGrant: Grant = lock => {
        const held = grant(lock);
        observe(held === undefined);
        return held;
      };
      return new Promise(resolve => setTimeout(resolve, lateMs)).then(() =>
        request.call(navigator.locks, name, { ...options, signal: undefined }, lateGrant)
      );
    }
  });
  return {
    get intercepted() {
      return intercepted;
    },
    releasedOnGrant
  };
}

/**
 * 第 `nth` 条匹配的锁请求发出之后占住主线程，比等待上限久：锁没人占、在浏览器里已经批下，回调却排在到点的定时器之后。
 * 与 {@link delayFirstGrant} 不同，请求与中止信号都原样转交，没有人替它推迟。
 *
 * @returns 有没有卡过
 */
function stallAfterRequest(nth: number, match: (name: string, options: LockOptions) => boolean): () => boolean {
  let matched = 0;
  Object.defineProperty(navigator.locks, 'request', {
    configurable: true,
    value(name: string, ...rest: [Grant] | [LockOptions, Grant]) {
      const [options, grant] = rest.length === 1 ? [{}, rest[0]] : rest;
      const granted = request.call(navigator.locks, name, options, grant);
      if (!match(name, options) || ++matched !== nth) return granted;
      const end = performance.now() + LATE_MS;
      while (performance.now() < end);
      return granted;
    }
  });
  return () => matched >= nth;
}

/**
 * 这个库的 IndexedDB 开读写事务时一直报错，直到调用交回的函数：VFS 开读时要在读写事务里刷新元数据。
 *
 * @remarks
 * 不能只错一次：开库之后还有后台的变更回查，它先读到的话就把那一次用掉了。
 */
function failReadWriteTransactions(dbName: string): () => void {
  let armed = true;
  vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
    this: IDBDatabase,
    ...args: Parameters<IDBDatabase['transaction']>
  ) {
    if (!armed || args[1] !== 'readwrite' || !this.name.startsWith(dbName)) return openTransaction.apply(this, args);
    throw new DOMException('injected IndexedDB failure', 'UnknownError');
  });
  return () => {
    armed = false;
  };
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

/**
 * 这个库文件此刻还占着的跨连接锁（`lock##<文件>##<锁>`）。
 * VFS 父类自己的锁名带本实例独占的 `##rx-private-` 后缀，不跨连接相争，不算在内。
 */
const heldLocks = async (dbName: string) =>
  ((await navigator.locks.query()).held ?? []).flatMap(({ name = '' }) =>
    name.startsWith('lock##') && name.includes(dbName) && !name.includes('##rx-private-') ? [name] : []
  );

/** 空闲之后不留锁：事务刚结束时后台的变更查询可能还在读，等它们读完。 */
const expectNoHeldLocks = (dbName: string) =>
  expect.poll(() => heldLocks(dbName), { timeout: 3000, interval: 50 }).toEqual([]);

afterEach(async () => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator.locks, 'request');
  const adapters = databases.splice(0);
  for (const adapter of adapters) await adapter.rx.disconnectAll();
  await adapters[0]?.dropStorage();
});

describe('主线程 IndexedDB 的锁等待超时之后（US-249）', () => {
  it('开读时访问锁晚于等待上限才回调：写事务照常提交，不报 disk I/O error', async () => {
    const dbName = `late-access-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    const delayed = delayFirstGrant((name, options) => name.endsWith('##access') && options.mode === 'shared');

    await insert(adapter, '甲');
    expect(delayed.intercepted).toBe(true);
    expect(await titles(adapter)).toEqual(['甲']);
    expect(await delayed.releasedOnGrant).toBe(true);
    await expectNoHeldLocks(dbName);
  });

  it('门锁晚于等待上限才回调：迟到的锁当场放掉，之后的提交不撞自己留下的锁', async () => {
    const dbName = `late-gate-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    const delayed = delayFirstGrant(
      (name, options) => name.endsWith('##gate') && options.mode === 'shared',
      IDLE_LATE_MS
    );

    await insert(adapter, '甲');
    expect(delayed.intercepted).toBe(true);
    expect(await delayed.releasedOnGrant).toBe(true);
    for (const title of ['乙', '丙']) await insert(adapter, title);
    expect(await titles(adapter)).toEqual(['丙', '乙', '甲']);
    await expectNoHeldLocks(dbName);
  });

  it('写提示锁晚于等待上限才回调：写事务照常提交，空闲时不留锁', async () => {
    const dbName = `late-hint-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    const delayed = delayFirstGrant(name => name.endsWith('##hint'), IDLE_LATE_MS);

    await insert(adapter, '甲');
    expect(delayed.intercepted).toBe(true);
    expect(await delayed.releasedOnGrant).toBe(true);
    await insert(adapter, '乙');
    expect(await titles(adapter)).toEqual(['乙', '甲']);
    await expectNoHeldLocks(dbName);
  });

  it('提交时的独占门锁晚于等待上限才回调：这笔事务退避后重发 COMMIT 照常提交，不报 database is locked', async () => {
    const dbName = `late-commit-gate-${uuid().slice(0, 12)}`;
    const adapter = await open(dbName);
    // 开库之后后台的变更查询还要提交；事务体写完才装推迟，下一次独占门锁就是这笔事务的 COMMIT（事务串行，插不进别的）
    let armed = false;
    const delayed = delayFirstGrant(
      (name, options) => armed && name.endsWith('##gate') && options.mode === 'exclusive'
    );

    await adapter.transaction(async executor => {
      const entity = adapter.rx.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title: '甲', body: null });
      await executor.getRepository(ConformanceNote).create(entity);
      armed = true;
    });
    expect(delayed.intercepted).toBe(true);
    expect(await delayed.releasedOnGrant).toBe(true);
    expect(await titles(adapter)).toEqual(['甲']);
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

describe('主线程卡过等待上限，锁其实没人占（US-249）', () => {
  it.each([
    ['建连的 PRAGMA', 1, 'access'],
    ['问迁移表在不在', 4, 'gate']
  ] as const)(
    '开库时%s（第 %i 次读）请求 %s 之后主线程卡住：照常打开，不报 database is locked',
    async (_, nth, kind) => {
      const dbName = `stalled-${nth}-${uuid().slice(0, 12)}`;
      const stalled = stallAfterRequest(
        nth,
        (name, options) => name.includes(dbName) && name.endsWith(`##${kind}`) && options.mode === 'shared'
      );

      const adapter = await open(dbName);
      expect(stalled()).toBe(true);
      await insert(adapter, '甲');
      expect(await titles(adapter)).toEqual(['甲']);
      await expectNoHeldLocks(dbName);
    }
  );
});

describe('主线程 IndexedDB 出错时的跨连接锁（US-249）', () => {
  it('开读时刷新 IndexedDB 元数据出错：事务以 disk I/O error 失败而不挂住，跨连接的锁全部放开', async () => {
    const dbName = `idb-error-${uuid().slice(0, 12)}`;
    const broken = await open(dbName);
    const recover = failReadWriteTransactions(dbName);

    await expect(insert(broken, '甲')).rejects.toThrow(/disk I\/O error/);
    await expectNoHeldLocks(dbName);
    recover();
    const healthy = await open(dbName);
    await insert(healthy, '乙');
    expect(await titles(healthy)).toEqual(['乙']);
  });
});
