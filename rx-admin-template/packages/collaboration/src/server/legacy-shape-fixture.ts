import type { Pool } from 'pg';
import { withFingerprint } from '../commit.js';
import { demand } from '../model.js';
import { PgCommitStore } from './pg-store.js';

/**
 * 三端 E2E 的测试夹具（ADMIN-US-275 AC#6，只由 `scripts/browser-server.mjs` 经 `scripts/e2e-fixtures.mjs` 调用，生产不用）：把一个已写下的
 * 压缩合并版本改写成升级前的形状。现行的合并命令只写压缩合并版本，全栈里造不出「升级前写入的合并版本」，所以先用真实的合并命令
 * 写出主干版本，再在同一个事务里把它的种类改回 `merge`、把来源分支的头补成第二父并按新形状复算内容指纹——单元、作者、消息、时间、
 * 合并预览标识与它在主干上的位置都不动，与压缩合并之前的服务端写下的版本逐字段同形（`legacy-merge.testing.ts` 是内存工作区里的同一形状）。
 * 改写之后按存量回填的同一个函数为它带入的分支版本归组（主干位置序号，ADMIN-US-248），下发时随它一起下发。
 */

/**
 * 把主干上的一个压缩合并版本改写成升级前的双父合并版本。
 *
 * 要求这个版本现在是压缩合并版本（种类 `normal`、恰好一个父、带合并预览标识）、`source` 是工作台里已存在的版本；
 * 任一不成立即以 `invalid` 报错，整个事务回滚、什么都不改。
 *
 * @param pool - 迁移所有者的连接池（改写版本行要越过命令入口的写权限）
 * @param workspace - 版本所在的工作台
 * @param commitId - 要改写的主干版本
 * @param source - 合并时的来源分支头，成为第二父
 */
export async function rewriteAsLegacyMerge(
  pool: Pool,
  workspace: { teamId: string; appId: string },
  commitId: string,
  source: string
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const store = new PgCommitStore(client, workspace.teamId, workspace.appId);
    const found = await store.commits([commitId, source]);
    const meta = found.get(commitId);
    demand(meta, 'invalid', 'The version to rewrite does not exist');
    demand(found.has(source), 'invalid', 'The source branch head does not exist');
    demand(
      meta.kind === 'normal' && meta.parentIds.length === 1 && meta.candidateId !== undefined,
      'invalid',
      'Only a squash merge version can be rewritten'
    );
    const units = (await store.changes([commitId])).get(commitId);
    demand(units, 'invalid', 'The version to rewrite has no change units');
    const legacy = withFingerprint({
      commitId,
      parentIds: [...meta.parentIds, source],
      kind: 'merge',
      message: meta.message,
      authorId: meta.authorId,
      createdAt: meta.createdAt,
      units
    });
    await client.query(
      `UPDATE admin_private.commits SET kind = 'merge', parent_ids = $4::text[], content_fingerprint = $5
       WHERE team_id = $1 AND app_id = $2 AND id = $3`,
      [workspace.teamId, workspace.appId, commitId, legacy.parentIds, legacy.contentFingerprint]
    );
    // 升级前的双父合并版本带入的分支版本按序号随它下发（ADMIN-US-248，迁移 202612070249）：与存量回填同一个函数为它归组
    await client.query('SELECT admin_private.backfill_mainline($1, $2)', [workspace.teamId, workspace.appId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
