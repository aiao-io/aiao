import type pg from 'pg';
import type { Identity } from '../model.js';

/** 一条语句的结果：查到的行，或数据库报的错。 */
export type Outcome = { rows: Record<string, unknown>[] } | { error: string; detail?: string; code?: string };

/**
 * 以 PostgREST 的方式扮演登录账号执行一条语句并提交，报错时回滚。
 *
 * @param pool - 从哪个连接池借连接
 * @param who - 登录账号
 * @param sql - 语句
 * @param values - 参数
 * @returns 查到的行，或数据库报的错
 */
export async function asCaller(
  pool: pg.Pool,
  who: Identity,
  sql: string,
  values: readonly unknown[] = []
): Promise<Outcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: who.id, role: 'authenticated', aud: 'authenticated' }), who.id]
    );
    try {
      const result = await client.query(sql, [...values]);
      await client.query('COMMIT');
      return { rows: result.rows };
    } catch (error) {
      await client.query('ROLLBACK');
      const failure = error as Error & { detail?: string; code?: string };
      return { error: failure.message, detail: failure.detail, code: failure.code };
    }
  } finally {
    client.release();
  }
}
