import { describe, expect, it } from 'vitest';
import { insertLegacyAudit, legacyAuditCleanup, type LegacyAuditEvent } from './legacy-audit-fixture.js';
import { readMigrations } from './migrate.js';

const workspace = { teamId: 'team-1', appId: 'app-1' };
const event = (id: string, action: string, details: Record<string, unknown> = {}): LegacyAuditEvent => ({
  id,
  actorId: 'u-old',
  action,
  operationId: `operation-${id}`,
  at: 1_700_000_000_000,
  details
});

/** 记下全部语句的假连接；`failOn` 命中的语句抛错。 */
function fakePool(failOn?: RegExp) {
  const statements: { sql: string; values: unknown[] | undefined }[] = [];
  let released = 0;
  const client = {
    query: (sql: string, values?: unknown[]) => {
      statements.push({ sql: sql.trim(), values });
      if (failOn?.test(sql)) return Promise.reject(new Error('boom'));
      return Promise.resolve({ rows: [] });
    },
    release: () => {
      released += 1;
    }
  };
  return { pool: { connect: () => Promise.resolve(client) }, statements, released: () => released };
}

describe('升级前写下的审计行的夹具（ADMIN-US-259 AC#1、AC#4、AC#9 的旧行）', () => {
  it('从审计迁移里取出存量评论正文的清除语句：两张表各一条 UPDATE，只动评论类动作', async () => {
    const migration = (await readMigrations()).find(item => item.name.endsWith('_audit_log.sql'));
    expect(migration).toBeDefined();
    const statements = legacyAuditCleanup(migration!.sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]).toMatch(/^UPDATE public\.admin_audit SET details = details #- '\{details,body\}'/);
    expect(statements[1]).toMatch(/^UPDATE admin_private\.audit_archive SET/);
    for (const statement of statements) expect(statement).toContain("'thread', 'reply', 'edit_comment'");
  });

  it('迁移里没有这一步时报错，不静默地什么都不清', () => {
    expect(() => legacyAuditCleanup('SELECT 1;')).toThrow(/cleanup/);
  });

  it('同一个事务里按给出的顺序写入旧行（整条事件进 details），再执行清除语句；成功后提交并归还连接', async () => {
    const { pool, statements, released } = fakePool();
    await insertLegacyAudit(
      pool,
      workspace,
      [event('e1', 'subscribe'), event('e2', 'thread', { body: '旧正文' })],
      ['UPDATE cleanup']
    );
    expect(statements.map(item => item.sql.split(/\s/)[0])).toEqual(['BEGIN', 'INSERT', 'INSERT', 'UPDATE', 'COMMIT']);
    expect(statements[1]!.values).toEqual([
      'team-1',
      'app-1',
      'e1',
      'u-old',
      'subscribe',
      event('e1', 'subscribe'),
      1_700_000_000_000
    ]);
    expect(released()).toBe(1);
  });

  it('任一语句失败整个事务回滚并把错误交回，连接照样归还', async () => {
    const { pool, statements, released } = fakePool(/UPDATE/);
    await expect(insertLegacyAudit(pool, workspace, [event('e1', 'subscribe')], ['UPDATE cleanup'])).rejects.toThrow(
      'boom'
    );
    expect(statements.at(-1)!.sql).toBe('ROLLBACK');
    expect(released()).toBe(1);
  });
});
