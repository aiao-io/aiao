import { AiaoRx, SyncType, type TransactionExecutor, uuid } from '@aiao/rx';
import type { SqliteClientLike } from '@aiao/rx-adapter-sqlite-core';
import { ConformanceNote } from '@aiao/rx-plugin-working-tree/testing';
import { sleep } from '@aiao/utils';
import { afterEach, describe, expect, it } from 'vitest';

import { AiaoRxAdapterWaSqlite } from '../AiaoRxAdapterSqlite.js';
import { createSqliteClient } from '../create_sqlite_client.js';
import { checkVFSConfig } from '../sqlite-load.utils.js';
import type { SupportVFS, WaSqliteOptions } from '../sqlite.interface.js';
import { asyncWasmPath, syncWasmPath } from './wa-sqlite-wasm.js';

/**
 * @fileoverview `OPFSWriteAheadVFS`：真实专用 Worker、真实 OPFS 上的建库、写入、重开与回滚。
 *
 * @remarks
 * 这个 VFS 在事务的第一次取锁时就要知道这是不是写事务：读写各用一把锁，先读后写的延迟事务（`BEGIN;`）升级不了。
 * 它抛 `Write transaction cannot use BEGIN DEFERRED`，或者碰上写锁还没真正放掉时抛 `Not in write isolated state`；
 * SQLite 把两者都报成 `disk I/O error`，事务当场没了。适配器建表前要先读当前分支，正好是先读后写。
 */

const liveWorkers: Worker[] = [];
const opened: AiaoRx[] = [];
const clients: SqliteClientLike[] = [];

// 必须内联写：Vite 只认 `new Worker(new URL(…, import.meta.url), { type: 'module' })` 这个字面形状
const spawnClientWorker = (): Worker => {
  const worker = new Worker(new URL('./wa-sqlite-client.worker', import.meta.url), { type: 'module' });
  liveWorkers.push(worker);
  return worker;
};

/** 每条用例一个库。取 uuid 的末段：开头 8 位是时间戳，约一分钟才变一次；整段又超过 VFS 的库名长度上限。 */
const uniqueDbName = (): string => `write-ahead-${uuid().slice(-12)}`;

const writeAheadOptions = (): WaSqliteOptions => ({
  vfs: 'OPFSWriteAheadVFS',
  wasmPath: syncWasmPath,
  worker: true,
  workerInstance: spawnClientWorker(),
  batchTimeout: 1
});

const openClient = async (dbName: string, options: WaSqliteOptions = writeAheadOptions()) => {
  const client = await createSqliteClient(dbName, options);
  clients.push(client);
  return client;
};

const openDatabase = async (dbName: string) => {
  const database = new AiaoRx({
    dbName,
    context: { userId: 'write-ahead' },
    entities: [ConformanceNote],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
  });
  database.adapter('wa-sqlite', async db => new AiaoRxAdapterWaSqlite(db, writeAheadOptions()));
  opened.push(database);
  await database.connect('wa-sqlite');
  const adapter = await database.getAdapter('wa-sqlite');
  return { database, adapter };
};

type Opened = Awaited<ReturnType<typeof openDatabase>>;

const createNote = ({ database, adapter }: Opened, title: string, after?: () => void): Promise<void> =>
  adapter.transaction(async (executor: TransactionExecutor) => {
    const note = database.entityManager.createEntityRef(ConformanceNote, { id: uuid(), title, body: 'write-ahead' });
    await executor.getRepository(ConformanceNote).create(note);
    after?.();
  });

const titles = async ({ adapter }: Opened): Promise<unknown[]> => {
  const result = await adapter.query('SELECT "title" FROM "public$conformance_notes" ORDER BY "title"');
  return result.results.flatMap(({ rows }) => rows.map(row => row[0]));
};

const scalar = async (client: SqliteClientLike, sql: string): Promise<unknown> =>
  (await client.execute(sql)).results[0]?.rows[0]?.[0];

/** 一笔先读后写的事务：读出计数、加一、写回。 */
const increment = async (client: SqliteClientLike): Promise<void> => {
  await client.execute(await client.beginTransactionSql!());
  const current = Number(await scalar(client, 'SELECT n FROM counter'));
  await client.execute('UPDATE counter SET n = ?', [current + 1]);
  await client.execute('COMMIT;');
};

const incrementTimes = async (client: SqliteClientLike, times: number): Promise<void> => {
  for (let index = 0; index < times; index++) await increment(client);
};

afterEach(async () => {
  for (const database of opened.splice(0)) await database.disconnectAll();
  for (const client of clients.splice(0)) await client.disconnect();
  for (const worker of liveWorkers.splice(0)) worker.terminate();
});

describe('OPFSWriteAheadVFS · 经适配器', () => {
  it('建库、写入、断开之后重开：表建得出，数据还在，存储删得掉', async () => {
    const dbName = uniqueDbName();
    const first = await openDatabase(dbName);
    await createNote(first, 'a');
    await createNote(first, 'b');
    expect(await titles(first)).toEqual(['a', 'b']);
    await first.database.disconnectAll();

    const second = await openDatabase(dbName);
    expect(await titles(second)).toEqual(['a', 'b']);
    await createNote(second, 'c');
    expect(await titles(second)).toEqual(['a', 'b', 'c']);
    await second.database.disconnectAll();

    await second.adapter.dropStorage();
    expect(await second.adapter.inspectStorage()).toBe('missing');
  });

  it('事务体抛错：整笔回滚，连接照常可用，重开之后也没有那笔数据', async () => {
    const dbName = uniqueDbName();
    const first = await openDatabase(dbName);
    await createNote(first, 'kept');
    const failure = new Error('事务体失败');

    await expect(
      createNote(first, 'dropped', () => {
        throw failure;
      })
    ).rejects.toBe(failure);

    expect(await titles(first)).toEqual(['kept']);
    await createNote(first, 'later');
    await first.database.disconnectAll();
    expect(await titles(await openDatabase(dbName))).toEqual(['kept', 'later']);
  });
});

describe('OPFSWriteAheadVFS · 单个客户端', () => {
  it('改动多到缓存放不下、提前写出去的事务也能回滚，库没有损坏', async () => {
    const dbName = uniqueDbName();
    const client = await openClient(dbName, { ...writeAheadOptions(), cacheSizeKb: 64 });
    await client.execute('CREATE TABLE blobs (id INTEGER PRIMARY KEY, v BLOB)');
    const fill = `WITH RECURSIVE s(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM s WHERE i < 400)
      INSERT INTO blobs (v) SELECT randomblob(4000) FROM s`;
    const contents = "SELECT count(*) || ':' || sum(length(v)) FROM blobs";
    await client.execute(fill);

    await client.execute(await client.beginTransactionSql!());
    expect(await scalar(client, 'SELECT count(*) FROM blobs')).toBe(400);
    await client.execute('UPDATE blobs SET v = randomblob(3000)');
    await client.execute(fill);
    await client.execute('ROLLBACK;');

    expect(await scalar(client, contents)).toBe('400:1600000');
    await client.disconnect();
    const reopened = await openClient(dbName);
    expect(await scalar(reopened, contents)).toBe('400:1600000');
    expect(await scalar(reopened, 'PRAGMA integrity_check')).toBe('ok');
  });

  it('没断开 Worker 就没了（整页刷新、崩溃）：提交过的还在，写到一半的不在', async () => {
    const dbName = uniqueDbName();
    const options = writeAheadOptions();
    const crashed = await createSqliteClient(dbName, options);
    await crashed.execute('CREATE TABLE t (v TEXT)');
    await crashed.execute("INSERT INTO t VALUES ('committed')");
    await crashed.execute(await crashed.beginTransactionSql!());
    await crashed.execute("INSERT INTO t VALUES ('half')");
    options.workerInstance!.terminate();

    const reopened = await openClient(dbName);
    expect((await reopened.execute('SELECT v FROM t')).results[0].rows).toEqual([['committed']]);
    expect(await scalar(reopened, 'PRAGMA integrity_check')).toBe('ok');
  });

  it('两条连接同时跑先读后写的事务：在开头排队，一次加一都不丢', async () => {
    const dbName = uniqueDbName();
    const a = await openClient(dbName);
    await a.execute('CREATE TABLE counter (n INTEGER)');
    await a.execute('INSERT INTO counter VALUES (0)');
    const b = await openClient(dbName);

    await Promise.all([incrementTimes(a, 20), incrementTimes(b, 20)]);

    // 读看到的是已经收到的提交，对方刚提交的那一笔靠广播送来，可能晚一点
    await expect.poll(() => scalar(a, 'SELECT n FROM counter')).toBe(40);
    await expect.poll(() => scalar(b, 'SELECT n FROM counter')).toBe(40);
  });

  it('另一条连接的写事务没结束：默认一直等；设了 busy_timeout 就报忙，对方结束之后照常写', async () => {
    const dbName = uniqueDbName();
    const holder = await openClient(dbName);
    await holder.execute('CREATE TABLE counter (n INTEGER)');
    await holder.execute('INSERT INTO counter VALUES (0)');
    const waiter = await openClient(dbName);

    // -1 是上游的初值，意思是不设时限；升级后变了，README 里「一直等」那句也要跟着改
    expect(await scalar(waiter, 'PRAGMA busy_timeout')).toBe('-1');
    await holder.execute('BEGIN IMMEDIATE;');
    let settled = false;
    const waiting = increment(waiter).finally(() => (settled = true));
    await sleep(500);
    expect(settled).toBe(false);
    await holder.execute('COMMIT;');
    await waiting;

    await waiter.execute('PRAGMA busy_timeout = 50');
    await holder.execute('BEGIN IMMEDIATE;');
    await expect(increment(waiter)).rejects.toThrow('database is locked');
    await holder.execute('COMMIT;');
    await increment(waiter);
    expect(await scalar(waiter, 'SELECT n FROM counter')).toBe(2);
  });
});

/** 每个 VFS 开写事务的语句；键是全部 VFS，新增 VFS 时这里必须表态。 */
const WRITE_BEGIN_SQL: Readonly<Record<SupportVFS, string>> = {
  MemoryVFS: 'BEGIN;',
  MemoryAsyncVFS: 'BEGIN;',
  IDBBatchAtomicVFS: 'PRAGMA write_hint;\nBEGIN IMMEDIATE;',
  IDBMirrorVFS: 'BEGIN;',
  AccessHandlePoolVFS: 'BEGIN;',
  OPFSAdaptiveVFS: 'PRAGMA write_hint;\nBEGIN IMMEDIATE;',
  OPFSAnyContextVFS: 'PRAGMA write_hint;\nBEGIN IMMEDIATE;',
  OPFSCoopSyncVFS: 'BEGIN;',
  OPFSWriteAheadVFS: 'BEGIN IMMEDIATE;'
};

describe('开写事务的语句', () => {
  it.each(Object.entries(WRITE_BEGIN_SQL) as Array<[SupportVFS, string]>)('%s：%j', async (vfs, sql) => {
    const { useAsync } = checkVFSConfig({ vfs, worker: true });
    const client = await openClient(uniqueDbName(), {
      vfs,
      wasmPath: useAsync ? asyncWasmPath : syncWasmPath,
      worker: true,
      workerInstance: spawnClientWorker()
    });

    expect(await client.beginTransactionSql!()).toBe(sql);
  });
});
