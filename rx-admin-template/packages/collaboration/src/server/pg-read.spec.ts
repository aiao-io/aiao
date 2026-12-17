import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { CollaborationError } from '../model.js';
import { pgReadSource } from './pg-read.js';

/** pg 的 DatabaseError 形状：带严重级别与 SQLSTATE。 */
const database = (code: string, message = 'database error') =>
  Object.assign(new Error(message), { severity: 'ERROR', code });

/**
 * 只实现 pgReadSource 用到的连接池接口：`connect` 借出一个按 SQL 应答的连接，记录它的 error 监听与归还时带的错误
 * （带错误归还即连接池销毁这条连接）。
 */
function fakePool(answer: (sql: string, client: { emit(error: Error): void }) => Promise<{ rows: unknown[] }>) {
  const listeners: ((error: Error) => void)[] = [];
  const released: unknown[] = [];
  const handle = { emit: (error: Error) => listeners.forEach(listener => listener(error)) };
  const client = {
    query: vi.fn((sql: string) => answer(sql, handle)),
    on: vi.fn((_event: string, listener: (error: Error) => void) => void listeners.push(listener)),
    off: vi.fn(
      (_event: string, listener: (error: Error) => void) => void listeners.splice(listeners.indexOf(listener), 1)
    ),
    release: vi.fn((error?: unknown) => void released.push(error))
  };
  return { pool: { connect: async () => client } as unknown as Pool, client, released, listeners };
}
const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (failure: unknown) => failure
  );

describe('直连 PostgreSQL 的读取来源（与 PostgREST 等价）', () => {
  it('在只读事务里执行查询，结束时回滚并归还连接', async () => {
    const { pool, client, released, listeners } = fakePool(async sql =>
      sql.startsWith('SELECT count(*)') ? { rows: [{ count: 3 }] } : { rows: [] }
    );
    await expect(pgReadSource(pool, 'user').count('admin_tasks', {})).resolves.toBe(3);
    expect(client.query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(released).toEqual([undefined]);
    expect(listeners).toEqual([]);
  });
  it('ROLLBACK 失败时仍归还连接（标记损坏，由连接池销毁），抛出的仍是原查询的错误', async () => {
    const original = database('42P01', 'relation "public.admin_missing" does not exist');
    const lost = new Error('Connection terminated unexpectedly');
    const { pool, released } = fakePool(async sql => {
      if (sql === 'ROLLBACK') throw lost;
      if (sql.startsWith('SELECT count(*)')) throw original;
      return { rows: [] };
    });
    expect(await failureOf(pgReadSource(pool, 'user').count('admin_missing', {}))).toBe(original);
    expect(released).toEqual([lost]);
  });
  it('借出期间连接被对端断开（error 事件）时不让进程崩溃，归还时销毁这条连接', async () => {
    const dropped = new Error('Connection terminated unexpectedly');
    const { pool, released } = fakePool(async (sql, client) => {
      if (sql.startsWith('SELECT count(*)')) client.emit(dropped);
      return sql.startsWith('SELECT count(*)') ? { rows: [{ count: 0 }] } : { rows: [] };
    });
    await pgReadSource(pool, null).count('admin_tasks', {});
    expect(released).toEqual([dropped]);
  });
  it.each([
    ['语句超时', database('57014', 'canceling statement due to statement timeout'), 'timeout'],
    ['连接中断', new Error('Connection terminated unexpectedly'), 'connection'],
    ['连接数用尽', database('53300', 'too many connections for role "authenticated"'), 'pool']
  ])('%s按读取契约转成可重试的 unavailable（与命令仓储同一套分类）', async (_label, error, reason) => {
    const { pool } = fakePool(async sql => {
      if (sql.startsWith('SELECT count(*)')) throw error;
      return { rows: [] };
    });
    const failure = await failureOf(pgReadSource(pool, 'user').count('admin_tasks', {}));
    expect(failure).toBeInstanceOf(CollaborationError);
    expect(failure).toMatchObject({ code: 'unavailable', details: { reason } });
  });
  it('取连接超时同样转成可重试的 unavailable；程序缺陷与权限错误原样抛出，不让调用方无谓重试', async () => {
    const exhausted = { connect: async () => Promise.reject(new Error('timeout exceeded when trying to connect')) };
    const failure = await failureOf(pgReadSource(exhausted as unknown as Pool, 'user').count('admin_tasks', {}));
    expect(failure).toMatchObject({ code: 'unavailable', details: { reason: 'pool' } });
    const denied = database('42501', 'permission denied for view admin_tasks');
    const { pool } = fakePool(async sql => {
      if (sql.startsWith('SELECT count(*)')) throw denied;
      return { rows: [] };
    });
    expect(await failureOf(pgReadSource(pool, 'user').count('admin_tasks', {}))).toBe(denied);
  });
});
