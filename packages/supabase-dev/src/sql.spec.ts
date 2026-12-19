import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ensureRows, rolePasswordStatement, scramVerifier, withBootstrapLock, type Queryable } from './sql.js';

/** 记下发给数据库的语句与参数，按给定的 rowCount 应答。 */
function recordingDb(rowCount = 0) {
  const calls: { text: string; values: unknown[] }[] = [];
  const db: Queryable = {
    query: async (text, values = []) => {
      calls.push({ text, values });
      return { rowCount };
    }
  };
  return { db, calls };
}

describe('服务角色口令：只以 SCRAM 校验值发给数据库', () => {
  it('SCRAM-SHA-256 校验值与按 RFC 5802 独立计算的结果一致', async () => {
    const salt = new Uint8Array([...Array(16).keys()]);
    const salted = pbkdf2Sync('correct horse battery', salt, 4096, 32, 'sha256');
    const clientKey = createHmac('sha256', salted).update('Client Key').digest();
    const storedKey = createHash('sha256').update(clientKey).digest('base64');
    const serverKey = createHmac('sha256', salted).update('Server Key').digest('base64');
    await expect(scramVerifier('correct horse battery', { salt })).resolves.toBe(
      `SCRAM-SHA-256$4096:${Buffer.from(salt).toString('base64')}$${storedKey}:${serverKey}`
    );
  });
  it('设置口令的语句只含校验值、带随机盐，明文不出现在 SQL 里；空口令与不合规的角色名拒绝', async () => {
    const statement = await rolePasswordStatement('app_service', "p@ss'word; DROP ROLE x");
    expect(statement).toMatch(/^ALTER ROLE "app_service" WITH LOGIN PASSWORD 'SCRAM-SHA-256\$4096:[^']+'$/);
    expect(statement).not.toContain('p@ss');
    expect(await rolePasswordStatement('app_service', 'same')).not.toBe(
      await rolePasswordStatement('app_service', 'same')
    );
    await expect(rolePasswordStatement('app_service', '')).rejects.toThrow();
    await expect(rolePasswordStatement('x"; DROP ROLE postgres; --', 'pw')).rejects.toThrow();
  });
});

describe('稳定键初始化：唯一约束上的原子 upsert，已有的保留（AC#1）', () => {
  it('一条 INSERT … ON CONFLICT (稳定键) DO NOTHING，标识符加引号、取值全部参数化，返回新插入的行数', async () => {
    const { db, calls } = recordingDb(1);
    const inserted = await ensureRows(db, {
      table: 'app.accounts',
      key: ['email'],
      rows: [
        { email: 'owner@example.test', role: 'admin' },
        { email: "o'hara@example.test", role: 'viewer' }
      ]
    });
    expect(inserted).toBe(1);
    expect(calls).toEqual([
      {
        text: 'INSERT INTO "app"."accounts" ("email", "role") VALUES ($1, $2), ($3, $4) ON CONFLICT ("email") DO NOTHING',
        values: ['owner@example.test', 'admin', "o'hara@example.test", 'viewer']
      }
    ]);
  });
  it('没有行时不发语句', async () => {
    const { db, calls } = recordingDb();
    expect(await ensureRows(db, { table: 'accounts', key: ['email'], rows: [] })).toBe(0);
    expect(calls).toEqual([]);
  });
  it('列不一致、稳定键不在列里、标识符不合规时拒绝，什么都不写', async () => {
    const { db, calls } = recordingDb();
    await expect(
      ensureRows(db, { table: 'accounts', key: ['email'], rows: [{ email: 'a' }, { email: 'b', role: 'x' }] })
    ).rejects.toThrow();
    await expect(ensureRows(db, { table: 'accounts', key: ['id'], rows: [{ email: 'a' }] })).rejects.toThrow();
    await expect(
      ensureRows(db, { table: 'accounts; DROP TABLE x', key: ['email'], rows: [{ email: 'a' }] })
    ).rejects.toThrow();
    await expect(ensureRows(db, { table: 'accounts', key: [], rows: [{ email: 'a' }] })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe('并发的初始化串行执行（AC#1）', () => {
  it('同一个事务里先取以名字为键的事务级咨询锁，做完提交；两个初始化同时启动时后到的等前一个提交', async () => {
    const { db, calls } = recordingDb();
    const result = await withBootstrapLock(db, 'app-bootstrap', async () => {
      await db.query('SELECT 1');
      return 'done';
    });
    expect(result).toBe('done');
    expect(calls).toEqual([
      { text: 'BEGIN', values: [] },
      { text: 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', values: ['app-bootstrap'] },
      { text: 'SELECT 1', values: [] },
      { text: 'COMMIT', values: [] }
    ]);
  });
  it('出错时回滚并原样抛出', async () => {
    const { db, calls } = recordingDb();
    await expect(
      withBootstrapLock(db, 'app-bootstrap', async () => {
        throw new Error('seed failed');
      })
    ).rejects.toThrow('seed failed');
    expect(calls.map(call => call.text)).toEqual([
      'BEGIN',
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      'ROLLBACK'
    ]);
  });
});
