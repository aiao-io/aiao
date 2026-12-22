import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  ratioOf,
  statementShares,
  statementSummary,
  StatementTracer,
  waitingMs,
  type StatementSpan
} from './statement-trace.js';

const span = (text: string, start: number, end: number): StatementSpan => ({ text, start, end });

/** 只会借出连接的连接池：每条语句隔一个宏任务答复，`FAIL` 被拒。 */
function fakePool() {
  const sent: unknown[][] = [];
  const released: unknown[] = [];
  const client = {
    query: async (...args: unknown[]) => {
      sent.push(args);
      await new Promise(resolve => setTimeout(resolve, 1));
      if (args[0] === 'FAIL') throw new Error('refused');
      return { rows: [] };
    },
    release: (error?: Error) => released.push(error)
  };
  return { pool: { connect: async () => client } as unknown as Pool, sent, released };
}

describe('StatementTracer', () => {
  it('语句原样发出，记到发出它的那段工作名下；并发的工作各记各的', async () => {
    const { pool, sent, released } = fakePool();
    const tracer = new StatementTracer(pool);
    const work = async (name: string) => {
      const client = await tracer.pool.connect();
      await client.query(`${name} 1`, ['a']);
      await client.query({ text: `${name} 2`, values: [] });
      client.release();
      return name;
    };
    const [first, second] = await Promise.all([tracer.run(() => work('first')), tracer.run(() => work('second'))]);
    expect(first.value).toBe('first');
    expect(first.trace.statements.map(item => item.text)).toEqual(['first 1', 'first 2']);
    expect(second.trace.statements.map(item => item.text)).toEqual(['second 1', 'second 2']);
    for (const { start, end } of first.trace.statements) expect(end).toBeGreaterThan(start);
    expect(first.trace.elapsedMs).toBeGreaterThanOrEqual(waitingMs(first.trace.statements));
    expect(sent).toContainEqual(['first 1', ['a']]);
    expect(released).toHaveLength(2);
  });

  it('被拒的语句照样记，错误原样抛出；不在任何一段工作里的不记', async () => {
    const { pool } = fakePool();
    const tracer = new StatementTracer(pool);
    const outside = await tracer.pool.connect();
    await outside.query('outside');
    const { value, trace } = await tracer.run(async () => {
      const client = await tracer.pool.connect();
      return client.query('FAIL').catch((error: Error) => error.message);
    });
    expect(value).toBe('refused');
    expect(trace.statements.map(item => item.text)).toEqual(['FAIL']);
    expect(trace.statements[0].end).toBeGreaterThan(trace.statements[0].start);
  });
});

describe('汇总', () => {
  it('等数据库的时间是各条语句的并集：同时在途的不重复计', () => {
    expect(waitingMs([])).toBe(0);
    expect(waitingMs([span('a', 0, 4), span('b', 2, 6), span('c', 10, 11), span('d', 3, 5)])).toBe(7);
  });

  it('每条命令的语句条数，等数据库与其余的时间', () => {
    const traces = [
      { elapsedMs: 10, statements: [span('a', 0, 4)] },
      { elapsedMs: 12, statements: [span('a', 0, 4), span('b', 5, 8)] },
      { elapsedMs: 30, statements: [span('a', 0, 4), span('b', 5, 8), span('b', 9, 19)] }
    ];
    expect(statementSummary(traces)).toEqual({ statements: { p50: 2, max: 3 }, databaseMs: 7, processMs: 6 });
  });

  it('时间花在哪些语句上：空白不同的算同一种，等得最久的在前', () => {
    const traces = [
      { elapsedMs: 10, statements: [span('SELECT 1', 0, 1), span('SELECT\n  2', 1, 4)] },
      { elapsedMs: 10, statements: [span('SELECT 2', 0, 5), span(' SELECT 2 ', 5, 6)] }
    ];
    expect(statementShares(traces)).toEqual([
      { text: 'SELECT 2', perCommand: 1.5, meanMs: 3, share: 0.9 },
      { text: 'SELECT 1', perCommand: 0.5, meanMs: 1, share: 0.1 }
    ]);
  });

  it('两条路径之比：分位之比，与挨着量的一对对之比', () => {
    // 第二对时机器慢了十倍：一对对之比不受影响
    expect(ratioOf([1, 10, 2], [2, 20, 4, 4])).toEqual({
      p50: 0.5,
      p95: 0.5,
      pairs: 3,
      paired: { p25: 0.5, p50: 0.5, p75: 0.5 }
    });
    expect(ratioOf([1, 2, 3, 4], [4, 4, 4, 4]).paired).toEqual({ p25: 0.25, p50: 0.5, p75: 0.75 });
  });
});
