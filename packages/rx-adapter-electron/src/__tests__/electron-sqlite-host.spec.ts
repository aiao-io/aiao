import { SQLiteChangeType, type SqliteResult } from '@aiao/rx-adapter-sqlite-core';
import {
  DESKTOP_HOST_PROTOCOL_VERSION,
  type DesktopHostChangeEventMessage
} from '@aiao/rx-adapter-sqlite-core/desktop-host';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElectronSqliteHost, type ElectronSqliteHost } from '../electron-sqlite-host.js';

let workspace: string;
let host: ElectronSqliteHost;
let changes: DesktopHostChangeEventMessage[];

const sqliteStorage = { engine: 'sqlite', databaseName: 'app.sqlite3' } as const;

// 变更事件是防抖派发的；`batchTimeout: 0` 把窗口压到「下一个宏任务」，用例才不用等真实毫秒。
const openSessionOn = async (target: ElectronSqliteHost, databaseName = 'app.sqlite3'): Promise<string> => {
  const response = await target.handle({
    kind: 'open',
    storage: { engine: 'sqlite', databaseName },
    batchTimeout: 0
  });
  if (response.kind !== 'open') throw new Error(`expected an open response, got ${response.kind}`);
  return response.result.sessionId;
};

const openSession = (databaseName = 'app.sqlite3'): Promise<string> => openSessionOn(host, databaseName);

const execute = async (sessionId: string, sql: string, bindings: unknown[] = []): Promise<SqliteResult> => {
  const response = await host.handle({ kind: 'execute', sessionId, sql, bindings });
  if (response.kind !== 'execute') throw new Error(`expected an execute response, got ${response.kind}`);
  return response.result;
};

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), 'rx-desktop-host-'));
  changes = [];
  host = createElectronSqliteHost({
    resolveDatabasePath: databaseName => join(workspace, databaseName),
    postChange: message => changes.push(message)
  });
});

afterEach(() => {
  host.closeAll();
  rmSync(workspace, { recursive: true, force: true });
});

/**
 * 无副作用的版本协商（US-207 AC#9 / US-210 AC#10）。
 *
 * @remarks
 * 「版本对不上就不建库」全靠这条请求成立：`open` 一旦发出，库文件、连接与会话就都有了，
 * 之后再发现版本不匹配也收不回来。因此这里断言的不是「答得对」，而是「什么都没碰」。
 */
describe('handshake', () => {
  it('answers with the protocol version without opening a session or touching the disk', async () => {
    const response = await host.handle({ kind: 'handshake' });
    expect(response).toEqual({ kind: 'handshake', result: { protocolVersion: DESKTOP_HOST_PROTOCOL_VERSION } });
    expect(host.openSessionCount).toBe(0);
    expect(readdirSync(workspace)).toEqual([]);
  });

  // 路径解析函数由宿主应用注入，它自己就会 mkdir（见 `createDatabasePathResolver`）。
  // 握手碰了它，等于绕过上面那条断言从另一头碰了文件系统。
  it('does not even consult the path resolver', async () => {
    const resolveDatabasePath = vi.fn((databaseName: string) => join(workspace, databaseName));
    const isolated = createElectronSqliteHost({ resolveDatabasePath, postChange: () => undefined });
    await isolated.handle({ kind: 'handshake' });
    expect(resolveDatabasePath).not.toHaveBeenCalled();
  });
});

describe('open', () => {
  it('answers with a session and the transaction SQL of the backend', async () => {
    const response = await host.handle({ kind: 'open', storage: sqliteStorage });
    expect(response).toMatchObject({
      kind: 'open',
      result: {
        protocolVersion: DESKTOP_HOST_PROTOCOL_VERSION,
        beginTransactionSql: 'BEGIN IMMEDIATE;',
        beginSystemMigrationTransactionSql: 'BEGIN EXCLUSIVE;'
      }
    });
  });

  // AC#3：renderer 拿到物理根目录等于白拿一份文件系统情报，而它并不需要这份情报
  it('reports a logical location that leaks no filesystem path', async () => {
    const response = await host.handle({ kind: 'open', storage: sqliteStorage });
    if (response.kind !== 'open') throw new Error('expected an open response');
    expect(response.result.resolvedLocation).not.toContain(workspace);
    expect(response.result.resolvedLocation).toContain('app.sqlite3');
  });

  it('issues a distinct session per open', async () => {
    expect(await openSession()).not.toBe(await openSession());
  });

  // 两个窗口各自持有连接：共用一条连接会让它们的 BEGIN 块互相穿插
  it('gives concurrent sessions on one file independent connections', async () => {
    const writer = await openSession();
    const reader = await openSession();
    await execute(writer, 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)');
    await execute(writer, 'INSERT INTO t (name) VALUES (?)', ['shared']);
    expect((await execute(reader, 'SELECT name FROM t')).results[0]?.rows).toEqual([['shared']]);
  });

  it('reports open_failed when the application cannot resolve a path', async () => {
    const failing = createElectronSqliteHost({
      resolveDatabasePath: () => {
        throw new Error('no app data directory yet');
      },
      postChange: () => undefined
    });
    const response = await failing.handle({ kind: 'open', storage: sqliteStorage });
    expect(response).toMatchObject({ kind: 'error', code: 'open_failed' });
  });
});

describe('request validation', () => {
  // AC#4：错误码要跨 IPC 活着到达 renderer，所以失败走返回值而不是 reject
  it.each([
    ['an unknown request kind', { kind: 'explode' }, 'protocol_violation'],
    ['a drop without storage', { kind: 'drop' }, 'protocol_violation'],
    [
      'a drop escaping the app scope',
      { kind: 'drop', storage: { engine: 'sqlite', databaseName: '../escape' } },
      'invalid_database_name'
    ],
    [
      'a database name escaping the app scope',
      { kind: 'open', storage: { engine: 'sqlite', databaseName: '../escape' } },
      'invalid_database_name'
    ],
    [
      'an unsupported engine',
      { kind: 'open', storage: { engine: 'pglite', dataDirectoryName: 'pg' } },
      'unsupported_runtime_engine'
    ]
  ])('answers with a discriminable error code for %s', async (_label, request, code) => {
    expect(await host.handle(request)).toMatchObject({ kind: 'error', code });
  });

  it('never rejects, so the IPC layer cannot flatten the error code into a string', async () => {
    await expect(host.handle(null)).resolves.toMatchObject({ kind: 'error' });
  });

  it('rejects an unknown session', async () => {
    const response = await host.handle({
      kind: 'execute',
      sessionId: '7f1d2c3b-4a59-4e6f-8b0d-1e2f3a4b5c6d',
      sql: 'SELECT 1'
    });
    expect(response).toMatchObject({ kind: 'error', code: 'session_closed' });
  });

  // 一个窗口不得拿别的窗口的 sessionId 去操作它的连接以外的东西
  it('keeps each session bound to the database it was opened for', async () => {
    const first = await openSession('first.sqlite3');
    const second = await openSession('second.sqlite3');
    await execute(first, 'CREATE TABLE only_in_first (id INTEGER)');
    const response = await host.handle({ kind: 'execute', sessionId: second, sql: 'SELECT * FROM only_in_first' });
    expect(response).toMatchObject({ kind: 'error', code: 'statement_failed' });
  });
});

describe('execute', () => {
  it('returns the sqlite core result shape', async () => {
    const sessionId = await openSession();
    expect(await execute(sessionId, 'SELECT 1 AS one')).toMatchObject({
      sql: 'SELECT 1 AS one',
      rowsAffected: 0,
      results: [{ columns: ['one'], rows: [[1]] }]
    });
  });

  it('carries bigint and blob bindings through untouched', async () => {
    const sessionId = await openSession();
    await execute(sessionId, 'CREATE TABLE t (big INTEGER, blob BLOB)');
    await execute(sessionId, 'INSERT INTO t VALUES (?, ?)', [9007199254740993n, new Uint8Array([7, 8])]);
    const [row] = (await execute(sessionId, 'SELECT big, blob FROM t')).results[0]?.rows ?? [];
    expect(row?.[0]).toBe(9007199254740993n);
    expect(Array.from(row?.[1] as Uint8Array)).toEqual([7, 8]);
  });
});

// 两个窗口 = 同一个文件上的两条连接，撞锁是常态。等待必须发生在异步层：
// 所有连接共享 Electron 主进程的那一条线程，同步等锁会把持锁方的 COMMIT 一起卡死。
describe('busy retry', () => {
  it('waits for the holder to commit instead of failing the transaction start', async () => {
    const holder = await openSession();
    const waiter = await openSession();
    await execute(holder, 'CREATE TABLE t (id INTEGER PRIMARY KEY)');
    await execute(holder, 'BEGIN IMMEDIATE;');
    await execute(holder, 'INSERT INTO t (id) VALUES (1)');

    const started = execute(waiter, 'BEGIN IMMEDIATE;\nPRAGMA defer_foreign_keys = ON;');
    // 只有让出事件循环，持锁方的 COMMIT 才轮得到——这正是同步等锁做不到的那一步。
    await execute(holder, 'COMMIT;');
    await started;

    await execute(waiter, 'INSERT INTO t (id) VALUES (2)');
    await execute(waiter, 'COMMIT;');
    expect((await execute(holder, 'SELECT id FROM t ORDER BY id')).results[0]?.rows).toEqual([[1], [2]]);
  });

  it('reports database_busy once the retry budget runs out', async () => {
    const impatient = createElectronSqliteHost({
      resolveDatabasePath: databaseName => join(workspace, databaseName),
      postChange: message => changes.push(message),
      busyRetryBudgetMs: 20
    });
    try {
      const holder = await openSessionOn(impatient);
      const waiter = await openSessionOn(impatient);
      await impatient.handle({ kind: 'execute', sessionId: holder, sql: 'BEGIN IMMEDIATE;', bindings: [] });
      await impatient.handle({ kind: 'execute', sessionId: holder, sql: 'CREATE TABLE t (id INTEGER)', bindings: [] });

      // 持锁方一直不提交：等到预算耗尽必须报 `database_busy` 而不是 `statement_failed`，
      // 调用方要凭这个码分辨「稍后重试」和「这条 SQL 本身是错的」。
      expect(
        await impatient.handle({ kind: 'execute', sessionId: waiter, sql: 'BEGIN IMMEDIATE;', bindings: [] })
      ).toMatchObject({ kind: 'error', code: 'database_busy' });
    } finally {
      impatient.closeAll();
    }
  });

  it('does not retry statements inside an open transaction', async () => {
    const holder = await openSession();
    const waiter = await openSession();
    await execute(holder, 'CREATE TABLE t (id INTEGER PRIMARY KEY)');
    await execute(waiter, 'BEGIN;');
    await execute(holder, 'BEGIN IMMEDIATE;');
    await execute(holder, 'INSERT INTO t (id) VALUES (1)');

    // 事务中途撞锁不该被 host 悄悄重发：此刻快照已经作废，重来与否只有调用方知道。
    const start = performance.now();
    expect(
      await host.handle({ kind: 'execute', sessionId: waiter, sql: 'INSERT INTO t (id) VALUES (2)' })
    ).toMatchObject({ kind: 'error', code: 'database_busy' });
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe('version', () => {
  it('reports the engine version of a session', async () => {
    const response = await host.handle({ kind: 'version', sessionId: await openSession() });
    expect(response).toMatchObject({ kind: 'version' });
    if (response.kind !== 'version') throw new Error('expected a version response');
    expect(response.result).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('change notification', () => {
  it('tags each change with the session it belongs to', async () => {
    const sessionId = await openSession();
    await execute(sessionId, 'CREATE TABLE "rx$rx_change" (id INTEGER PRIMARY KEY, payload TEXT)');
    await execute(sessionId, 'INSERT INTO "rx$rx_change" (payload) VALUES (?)', ['x']);
    await vi.waitFor(() => {
      expect(changes).toHaveLength(1);
    });
    expect(changes[0]).toMatchObject({
      kind: 'change',
      sessionId,
      event: { type: SQLiteChangeType.SQLITE_INSERT, tableName: 'rx$rx_change', rowIds: [1n] }
    });
  });

  // 一个窗口关掉不该让另一个窗口的订阅跟着停
  it('keeps delivering to the sessions that are still open', async () => {
    const first = await openSession();
    const second = await openSession();
    await execute(first, 'CREATE TABLE "rx$rx_change" (id INTEGER PRIMARY KEY, payload TEXT)');
    await host.handle({ kind: 'close', sessionId: first });
    changes.length = 0;
    await execute(second, 'INSERT INTO "rx$rx_change" (payload) VALUES (?)', ['x']);
    await vi.waitFor(() => {
      expect(changes).toHaveLength(1);
    });
    expect(changes.map(change => change.sessionId)).toEqual([second]);
  });

  // 窗口在写入途中被销毁是常规竞态：写已经落库，此时报写失败会让调用方重试出重复数据
  it('does not fail a write when delivery to the renderer throws', async () => {
    const onDeliveryError = vi.fn();
    const failing = createElectronSqliteHost({
      resolveDatabasePath: databaseName => join(workspace, databaseName),
      postChange: () => {
        throw new Error('renderer window was destroyed');
      },
      onDeliveryError
    });
    const sessionId = await openSessionOn(failing);
    await failing.handle({
      kind: 'execute',
      sessionId,
      sql: 'CREATE TABLE "rx$rx_change" (id INTEGER PRIMARY KEY, payload TEXT)'
    });
    const write = await failing.handle({
      kind: 'execute',
      sessionId,
      sql: `INSERT INTO "rx$rx_change" (payload) VALUES ('x')`
    });
    expect(write.kind).toBe('execute');
    await vi.waitFor(() => {
      expect(onDeliveryError).toHaveBeenCalledOnce();
    });
    failing.closeAll();
  });

  // 上报回调自己再抛错时，异常是从定时器回调里冒出来的：不隔离就是主进程的未捕获异常，
  // 一个订阅者的缺陷会把整个 Electron 应用带走，而此刻写入其实早已落库。
  it('survives an error reporter that is itself broken', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = createElectronSqliteHost({
      resolveDatabasePath: databaseName => join(workspace, databaseName),
      postChange: () => {
        throw new Error('renderer window was destroyed');
      },
      onDeliveryError: () => {
        throw new Error('the application error reporter is itself broken');
      }
    });
    const sessionId = await openSessionOn(failing);
    await failing.handle({
      kind: 'execute',
      sessionId,
      sql: 'CREATE TABLE "rx$rx_change" (id INTEGER PRIMARY KEY, payload TEXT)'
    });
    const write = await failing.handle({
      kind: 'execute',
      sessionId,
      sql: `INSERT INTO "rx$rx_change" (payload) VALUES ('x')`
    });
    expect(write.kind).toBe('execute');
    await vi.waitFor(() => {
      expect(logged).toHaveBeenCalledOnce();
    });
    // 会话没被这次异常打坏，后续请求照常受理
    const next = await failing.handle({
      kind: 'execute',
      sessionId,
      sql: `SELECT count(*) FROM "rx$rx_change"`
    });
    expect(next).toMatchObject({ kind: 'execute', result: { results: [{ rows: [[1]] }] } });
    failing.closeAll();
    logged.mockRestore();
  });
});

/**
 * 恢复整库时 renderer 让本会话静音（US-217）。
 *
 * @remarks
 * 恢复写进去的系统表行不是新变更，推给窗口会让订阅者把整库当成刚发生的写入重放一遍。
 */
describe('mute', () => {
  const createChangeTable = (sessionId: string): Promise<SqliteResult> =>
    execute(sessionId, 'CREATE TABLE IF NOT EXISTS "rx$rx_change" (id INTEGER PRIMARY KEY, payload TEXT)');

  it('pushes nothing for a muted session until it is unmuted', async () => {
    const sessionId = await openSession();
    await createChangeTable(sessionId);
    expect(await host.handle({ kind: 'mute', sessionId, muted: true })).toEqual({ kind: 'mute' });
    await execute(sessionId, 'INSERT INTO "rx$rx_change" (payload) VALUES (?)', ['restored']);
    expect(await host.handle({ kind: 'mute', sessionId, muted: false })).toEqual({ kind: 'mute' });
    await execute(sessionId, 'INSERT INTO "rx$rx_change" (payload) VALUES (?)', ['live']);
    await vi.waitFor(() => {
      expect(changes).toHaveLength(1);
    });
    expect(changes[0]).toMatchObject({ sessionId, event: { rowIds: [2n] } });
  });

  // 静音的是恢复用的那条连接；同一个库文件上别的窗口照常收到自己的写入
  it('keeps the other sessions on the same file audible', async () => {
    const restoring = await openSession();
    const other = await openSession();
    await createChangeTable(restoring);
    await host.handle({ kind: 'mute', sessionId: restoring, muted: true });
    await execute(restoring, 'INSERT INTO "rx$rx_change" (payload) VALUES (?)', ['restored']);
    await execute(other, 'INSERT INTO "rx$rx_change" (payload) VALUES (?)', ['live']);
    await vi.waitFor(() => {
      expect(changes).toHaveLength(1);
    });
    expect(changes[0]).toMatchObject({ sessionId: other, event: { rowIds: [2n] } });
  });

  it('rejects muting an unknown session', async () => {
    const response = await host.handle({
      kind: 'mute',
      sessionId: '7f1d2c3b-4a59-4e6f-8b0d-1e2f3a4b5c6d',
      muted: true
    });
    expect(response).toMatchObject({ kind: 'error', code: 'session_closed' });
  });
});

describe('close', () => {
  it('releases the session so later requests are rejected', async () => {
    const sessionId = await openSession();
    expect(await host.handle({ kind: 'close', sessionId })).toEqual({ kind: 'close' });
    expect(await host.handle({ kind: 'version', sessionId })).toMatchObject({
      kind: 'error',
      code: 'session_closed'
    });
  });

  // AC#1：断开后重连同一路径必须读回同一份数据
  it('allows reconnecting to the same file in the same process', async () => {
    const first = await openSession();
    await execute(first, 'CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)');
    await execute(first, 'INSERT INTO t (name) VALUES (?)', ['kept']);
    await host.handle({ kind: 'close', sessionId: first });

    const second = await openSession();
    expect((await execute(second, 'SELECT name FROM t')).results[0]?.rows).toEqual([['kept']]);
  });

  it('closes every open session', async () => {
    const first = await openSession('first.sqlite3');
    const second = await openSession('second.sqlite3');
    host.closeAll();
    expect(await host.handle({ kind: 'version', sessionId: first })).toMatchObject({ code: 'session_closed' });
    expect(await host.handle({ kind: 'version', sessionId: second })).toMatchObject({ code: 'session_closed' });
  });

  it('关停时取消尚在等待删库的打开请求，之后仍能重新使用宿主', async () => {
    const dropping = host.handle({ kind: 'drop', storage: sqliteStorage });
    const opening = host.handle({ kind: 'open', storage: sqliteStorage });
    host.closeAll();

    await dropping;
    expect(await opening).toMatchObject({ kind: 'error', code: 'host_unavailable' });
    expect(host.openSessionCount).toBe(0);
    expect(await openSession()).toBeTypeOf('string');
  });

  // AC#6：Aiao 只动自己的系统对象，用户原有的业务表必须原样留着
  it('preserves unknown business tables that already live in the file', async () => {
    const seed = await openSession();
    await execute(seed, 'CREATE TABLE legacy_invoices (id INTEGER PRIMARY KEY, total REAL)');
    await execute(seed, 'INSERT INTO legacy_invoices (total) VALUES (?)', [12.5]);
    await host.handle({ kind: 'close', sessionId: seed });

    const reopened = await openSession();
    expect((await execute(reopened, 'SELECT total FROM legacy_invoices')).results[0]?.rows).toEqual([[12.5]]);
  });
});

/**
 * 删库（US-313：回收只读检出位的快照库）。
 *
 * @remarks
 * 断言的重点是「还开着就一个字节都不删」：会话没关时 unlink 掉文件，POSIX 下那条连接会对着一个
 * 已经不在目录里的 inode 继续写，写进去的东西随连接关闭凭空消失。
 */
describe('drop', () => {
  const drop = (databaseName = 'app.sqlite3') =>
    host.handle({ kind: 'drop', storage: { engine: 'sqlite', databaseName } });

  it.each(['app.sqlite3', 'APP.sqlite3'])(
    '删库期间打开 %s：等删除结束再建会话，写入可以重新读回',
    async databaseName => {
      host = createElectronSqliteHost({
        resolveDatabasePath: name => join(workspace, name.toLowerCase()),
        postChange: message => changes.push(message)
      });
      writeFileSync(join(workspace, 'app.sqlite3'), 'old database');
      const dropping = drop();
      const opening = openSession(databaseName);

      expect(await dropping).toEqual({ kind: 'drop', result: { dropped: true } });
      const sessionId = await opening;
      expect(existsSync(join(workspace, 'app.sqlite3'))).toBe(true);
      await execute(sessionId, 'CREATE TABLE t (value TEXT)');
      await execute(sessionId, 'INSERT INTO t VALUES (?)', ['persisted']);
      await host.handle({ kind: 'close', sessionId });

      const reopened = await openSession();
      expect((await execute(reopened, 'SELECT value FROM t')).results[0]?.rows).toEqual([['persisted']]);
    }
  );

  it('并发删除同一个库串行完成，第二次返回库已不存在', async () => {
    writeFileSync(join(workspace, 'app.sqlite3'), 'old database');
    expect(await Promise.all([drop(), drop()])).toEqual([
      { kind: 'drop', result: { dropped: true } },
      { kind: 'drop', result: { dropped: false } }
    ]);
  });

  it('removes the database file together with its journal sidecars', async () => {
    const sessionId = await openSession();
    await execute(sessionId, 'CREATE TABLE t (id INTEGER PRIMARY KEY)');
    await host.handle({ kind: 'close', sessionId });
    // 进程被杀时旁文件会留下来；删库要把它们一起带走，否则同名库下次打开会回放一份陈旧日志
    for (const suffix of ['-wal', '-shm', '-journal']) writeFileSync(join(workspace, `app.sqlite3${suffix}`), '');

    expect(await drop()).toEqual({ kind: 'drop', result: { dropped: true } });
    expect(readdirSync(workspace)).toEqual([]);
  });

  it('answers dropped: false for a database that was never created', async () => {
    expect(await drop('missing.sqlite3')).toEqual({ kind: 'drop', result: { dropped: false } });
    expect(readdirSync(workspace)).toEqual([]);
  });

  it('refuses with database_busy while a session still has the file open, deleting nothing', async () => {
    const sessionId = await openSession();
    await execute(sessionId, 'CREATE TABLE t (id INTEGER PRIMARY KEY)');

    expect(await drop()).toMatchObject({ kind: 'error', code: 'database_busy' });
    expect(readdirSync(workspace)).toContain('app.sqlite3');
    expect((await execute(sessionId, 'SELECT count(*) FROM t')).results[0]?.rows).toEqual([[0]]);
  });

  it('leaves the other databases in the directory alone', async () => {
    const kept = await openSession('kept.sqlite3');
    const gone = await openSession('gone.sqlite3');
    await host.handle({ kind: 'close', sessionId: gone });

    expect(await drop('gone.sqlite3')).toEqual({ kind: 'drop', result: { dropped: true } });
    const remaining = readdirSync(workspace);
    expect(remaining.filter(name => name.startsWith('gone.sqlite3'))).toEqual([]);
    expect(remaining).toContain('kept.sqlite3');
    expect(await host.handle({ kind: 'version', sessionId: kept })).toMatchObject({ kind: 'version' });
  });

  it('reports open_failed when the application cannot resolve a path', async () => {
    const failing = createElectronSqliteHost({
      resolveDatabasePath: () => {
        throw new Error('no app data directory yet');
      },
      postChange: () => undefined
    });
    const response = await failing.handle({ kind: 'drop', storage: sqliteStorage });
    expect(response).toMatchObject({ kind: 'error', code: 'open_failed' });
  });
});

describe('host_internal_error', () => {
  // host 自己的缺陷不该被贴上 statement_failed 之类似是而非的码：那会把排查方向从一开始就带偏，
  // 让人去查一条完全正常的 SQL。归不了类就如实说归不了类。
  it('surfaces an unclassifiable host failure as a bug instead of mislabelling it', async () => {
    const hostile = {
      get kind(): string {
        throw new Error('the payload is not what it claims to be');
      }
    };
    expect(await host.handle(hostile)).toEqual({
      kind: 'error',
      code: 'host_internal_error',
      message: 'the payload is not what it claims to be'
    });
  });
});
