import type { Audit } from '../model.js';

/**
 * 三端 E2E 的测试夹具（ADMIN-US-259 AC#1、AC#4、AC#9 的旧行，只由 `scripts/browser-server.mjs` 经 `scripts/e2e-fixtures.mjs` 调用，生产不用）：
 * 以服务端身份（迁移所有者）向热表 `public.admin_audit` 插入升级前形状的审计行——没有脱敏邮箱快照与对象名称快照的条目、升级前
 * 写下的订阅与标记通知已读、带评论正文的讨论事件。现行的命令入口只写新形状，全栈里造不出这些行。
 *
 * 存量评论正文由审计迁移的第 4 步清除，那一步每次部署都会重跑；这里在写入旧行的同一个事务里执行同一份语句（从迁移文件里取，
 * 不另抄一份），等于「升级之后的库」：清除之后读到的是迁移留下的样子，不是夹具自己改写的样子。
 */

/** 一条升级前写下的审计事件（与命令入口写入热表的 `details` 同形：整条事件）。 */
export type LegacyAuditEvent = Pick<Audit, 'id' | 'actorId' | 'action' | 'operationId' | 'at' | 'details'>;

/** 能开事务的连接池（`pg.Pool` 满足）。 */
interface Pool {
  connect(): Promise<{
    query(sql: string, values?: unknown[]): Promise<unknown>;
    release(): void;
  }>;
}

/**
 * 从审计迁移里取出存量评论正文的清除语句（第 4 步：热表与归档表各一条 UPDATE，删去详情里的 `body` 一个键）。
 *
 * @param migration - 审计迁移 `202612060259_audit_log.sql` 的全部 SQL
 * @returns 两条 UPDATE 语句，各以 `UPDATE` 开头、不含结尾分号
 * @throws 迁移里找不到这一步时
 */
export function legacyAuditCleanup(migration: string): string[] {
  const found = migration.match(
    /UPDATE public\.admin_audit SET details = details #- '\{details,body\}'[^;]*;\s*UPDATE admin_private\.audit_archive SET details = details #- '\{details,body\}'[^;]*;/
  );
  if (!found) throw new Error('The audit migration has no comment body cleanup step');
  const statements = found[0]
    .split(';')
    .map(statement => statement.trim())
    .filter(Boolean);
  return statements;
}

/**
 * 向一个工作台的热表写入升级前形状的审计行，再执行迁移的清除语句；整个过程一个事务，失败即回滚。
 *
 * @param pool - 迁移所有者的连接池（写热表要越过命令入口的权限）
 * @param workspace - 审计所属的工作台
 * @param events - 要写入的事件，按给出的顺序依次取得写入顺序号（新的在后）
 * @param cleanup - 迁移的清除语句（{@link legacyAuditCleanup}）
 */
export async function insertLegacyAudit(
  pool: Pool,
  workspace: { teamId: string; appId: string },
  events: readonly LegacyAuditEvent[],
  cleanup: readonly string[]
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const event of events)
      await client.query(
        `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, to_timestamp($7 / 1000.0))`,
        [workspace.teamId, workspace.appId, event.id, event.actorId, event.action, event, event.at]
      );
    for (const statement of cleanup) await client.query(statement);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
