import { AiaoRx, SyncType, uuid } from '@aiao/rx';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import sqliteWasmAsyncUrl from '@subframe7536/sqlite-wasm/wasm-async?url&inline';
import { afterEach, describe, expect, it } from 'vitest';
import { AiaoRxAdapterSqlite } from '../AiaoRxAdapterSqlite.js';

/**
 * 主线程 IndexedDB 开库时，别的连接占着提交锁（US-249）。
 *
 * @remarks
 * 主线程上每次锁等待的上限是 250 毫秒（US-241）。另一个标签页提交到一半卡住时，它独占着闸门 `gate`，谁都进不了共享态，
 * 开库途中的每一条语句都可能撞上。这里的锁是真被占着的；没人占的锁被误判成占着的情形见 `idb-lock-late-grant.spec.ts`。
 */
const HOLD_MS = 400;
/** 一直占着锁时一条语句试几次：第一次，加上七档退避（25～1200 毫秒）各再试一次。 */
const ATTEMPTS = 8;

type Grant = (lock: Lock | null) => unknown;
type Request = (name: string, options: LockOptions, grant: Grant) => Promise<unknown>;

const request = LockManager.prototype.request as Request;
const instances: AiaoRx[] = [];
const all = { where: { combinator: 'and' as const, rules: [] } };
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const newDbName = () => `open-busy-${uuid().slice(0, 12)}`;

/** 经手这一页之后的每一次锁请求；`intercept` 交回要先等的事，不用等就交回 `undefined`。 */
function interceptLocks(intercept: (name: string, options: LockOptions) => Promise<unknown> | undefined): void {
  Object.defineProperty(navigator.locks, 'request', {
    configurable: true,
    value(name: string, ...rest: [Grant] | [LockOptions, Grant]) {
      const [options, grant] = rest.length === 1 ? [{}, rest[0]] : rest;
      const forward = () => request.call(navigator.locks, name, options, grant);
      const before = intercept(name, options);
      return before ? before.then(forward) : forward();
    }
  });
}

/** 这个库的闸门；开读（NONE → SHARED）以共享方式过它，提交以独占方式关上它。 */
const isGate = (dbName: string, name: string, options: LockOptions, mode: LockMode) =>
  name.includes(dbName) && name.endsWith('##gate') && options.mode === mode;

/** 像另一个标签页提交到一半那样关上闸门；交回时锁已拿到。 */
async function holdGate(name: string): Promise<() => void> {
  let release!: () => void;
  const holding = new Promise<void>(resolve => (release = resolve));
  await new Promise<void>(granted => {
    void request.call(navigator.locks, name, { mode: 'exclusive' }, () => {
      granted();
      return holding;
    });
  });
  return release;
}

async function open(dbName: string, idbLockTimeout?: number): Promise<AiaoRxAdapterSqlite> {
  const rx = new AiaoRx({
    dbName,
    context: {},
    entities: [ConformanceNote],
    sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
  });
  instances.push(rx);
  rx.adapter(
    'sqlite-wasm',
    async db => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl: sqliteWasmAsyncUrl, idbLockTimeout })
  );
  return (await rx.connect('sqlite-wasm')) as AiaoRxAdapterSqlite;
}

/** 写一行；`beforeCommit` 在事务体末尾、`COMMIT` 之前跑。 */
const insert = (adapter: AiaoRxAdapterSqlite, title: string, beforeCommit?: () => void) =>
  adapter.transaction(async executor => {
    const entity = adapter.rx.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title, body: null });
    await executor.getRepository(ConformanceNote).create(entity);
    beforeCommit?.();
  });

/** 建好库、写一行就断开：它的后台查询也会过闸门，留着会混进后面的计数。 */
async function seed(dbName: string, title: string): Promise<void> {
  const adapter = await open(dbName);
  await insert(adapter, title);
  await adapter.rx.disconnectAll();
}

const titles = (adapter: AiaoRxAdapterSqlite) =>
  adapter.transaction(async executor => {
    const rows = await executor.getRepository(ConformanceNote).find(all);
    return rows.map(row => row.title).sort();
  }, false);

afterEach(async () => {
  Reflect.deleteProperty(navigator.locks, 'request');
  const opened = instances.splice(0);
  for (const rx of opened) await rx.disconnectAll();
  await ((await opened[0]?.getAdapter('sqlite-wasm')) as AiaoRxAdapterSqlite | undefined)?.dropStorage();
});

describe('主线程 IndexedDB 开库时提交锁真被占着（US-249）', () => {
  it('另一条连接提交到一半卡住、超过等待上限才提交完：等到锁之后照常打开，读得到它刚提交的数据', async () => {
    const dbName = newDbName();
    // 占锁的一方自己不能先放弃：给它的等待上限比卡住的时间长得多
    const writer = await open(dbName, 60_000);
    let resume!: () => void;
    const stalled = new Promise<void>(resolve => (resume = resolve));
    let entered!: () => void;
    const committing = new Promise<void>(resolve => (entered = resolve));
    // 提交先关闸门、再独占访问锁：卡在后一步，闸门就一直关着。事务体写完才装，下一次独占访问锁一定是这笔 COMMIT
    let armed = false;
    let refused = 0;
    interceptLocks((name, options) => {
      if (!name.includes(dbName)) return undefined;
      if (isGate(dbName, name, options, 'shared')) options.signal?.addEventListener('abort', () => refused++);
      if (!armed || !name.endsWith('##access') || options.mode !== 'exclusive') return undefined;
      armed = false;
      entered();
      return stalled;
    });
    const writing = insert(writer, '甲', () => (armed = true));
    await committing;

    const opening = open(dbName);
    setTimeout(resume, HOLD_MS);
    const opened = await opening;
    await writing;

    expect(refused).toBeGreaterThan(0);
    expect(await titles(opened)).toEqual(['甲']);
  }, 30_000);

  it.each([
    ['新库', false],
    ['既有库', true]
  ])(
    '%s：开库途中每条语句第一次开读都撞上提交锁，逐条退避之后照常打开',
    async (_, existing) => {
      const dbName = newDbName();
      if (existing) await seed(dbName, '甲');
      let reads = 0;
      let held = 0;
      let refused = 0;
      interceptLocks((name, options) => {
        if (!isGate(dbName, name, options, 'shared')) return undefined;
        options.signal?.addEventListener('abort', () => refused++);
        // 隔一次占一次：占着的那次撞锁，退避之后重来的那次不再占
        if (++reads % 2 === 0) return undefined;
        held++;
        return holdGate(name).then(release => void setTimeout(release, HOLD_MS));
      });

      const opened = await open(dbName);
      Reflect.deleteProperty(navigator.locks, 'request');

      expect(held).toBeGreaterThan(5);
      expect(refused).toBeGreaterThanOrEqual(held);
      await insert(opened, '乙');
      expect(await titles(opened)).toEqual(existing ? ['乙', '甲'] : ['乙']);
    },
    120_000
  );

  it('提交锁一直不放：退避用尽后以原来的 database is locked 失败，不无限等；放开之后照常打开', async () => {
    const dbName = newDbName();
    await seed(dbName, '甲');
    let gate: string | undefined;
    let refused = 0;
    let release: (() => void) | undefined;
    interceptLocks((name, options) => {
      if (!isGate(dbName, name, options, 'shared')) return undefined;
      options.signal?.addEventListener('abort', () => refused++);
      if (gate) return undefined;
      gate = name;
      return holdGate(name).then(held => (release = held));
    });

    await expect(open(dbName)).rejects.toThrow(/database is locked/);
    expect(refused).toBe(ATTEMPTS);

    release?.();
    expect(await titles(await open(dbName))).toEqual(['甲']);
  }, 60_000);
});
