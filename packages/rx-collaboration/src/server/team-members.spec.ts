import { describe, expect, it } from 'vitest';
import { asMember, rowsAsMember, type MemberPool } from './team-members.testing.js';

/** 记下每条语句与参数的假连接池：一个连接，借出与归还都计数。 */
function recorder(failOn?: string) {
  const queries: [string, unknown[]][] = [];
  let released = 0;
  const pool: MemberPool = {
    connect: () =>
      Promise.resolve({
        query: (sql: string, params: unknown[] = []) => {
          queries.push([sql, params]);
          if (failOn && sql.includes(failOn))
            return Promise.reject(Object.assign(new Error('state'), { code: '22023' }));
          return Promise.resolve({ rows: [{ result: { ok: true } }] });
        },
        release: () => {
          released++;
        }
      })
  };
  return { pool, queries, released: () => released };
}

describe('以登录用户身份调用平台的成员 RPC（ADMIN-US-290 阶段 M，T3）', () => {
  it('同 PostgREST：事务里切到 authenticated，写入 JWT 声明（sub、role、aud）与 sub，再按参数名调用，提交并归还连接', async () => {
    const { pool, queries, released } = recorder();
    const result = await asMember(pool, { id: 'user-1' }, 'rx_team_leave', { p_team_id: 'team-1' });
    expect(result).toEqual({ ok: true });
    expect(queries).toEqual([
      ['BEGIN', []],
      ['SET LOCAL ROLE authenticated', []],
      [
        "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
        [JSON.stringify({ sub: 'user-1', role: 'authenticated', aud: 'authenticated' }), 'user-1']
      ],
      ['SELECT public.rx_team_leave(p_team_id => $1) AS result', ['team-1']],
      ['COMMIT', []]
    ]);
    expect(released()).toBe(1);
  });

  it('没有登录用户时以 anon 调用；表函数按行取', async () => {
    const { pool, queries } = recorder();
    await rowsAsMember(pool, null, 'rx_team_members', { p_team_id: 'team-1' });
    expect(queries.slice(1, 3)).toEqual([
      ['SET LOCAL ROLE anon', []],
      ['SELECT * FROM public.rx_team_members(p_team_id => $1)', ['team-1']]
    ]);
  });

  it('RPC 失败时回滚、归还连接，原样抛出数据库的错误', async () => {
    const { pool, queries, released } = recorder('rx_team_leave');
    await expect(asMember(pool, { id: 'user-1' }, 'rx_team_leave', { p_team_id: 't' })).rejects.toMatchObject({
      code: '22023',
      message: 'state'
    });
    expect(queries.at(-1)).toEqual(['ROLLBACK', []]);
    expect(released()).toBe(1);
  });

  it('函数名与参数名只能是普通标识符（拼进语句）', async () => {
    const { pool } = recorder();
    await expect(asMember(pool, { id: 'u' }, 'rx_team_leave; drop', {})).rejects.toThrow(/identifier/);
    await expect(asMember(pool, { id: 'u' }, 'rx_team_leave', { 'p; x': 1 })).rejects.toThrow(/identifier/);
  });
});
