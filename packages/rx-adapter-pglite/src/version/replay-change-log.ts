/**
 * @fileoverview 经临时值写一批，写完把这一批新增的变更日志按行合并：临时值不是使用者写的，不留在日志里。
 *
 * 新增的条目还要归到同一个事务号下：从上级到下级写的一批，逐行撤销会先动下级，那时它的旧号还没人占着，撤不回去。
 * 归在一起，撤销就是一整组，照同一套次序写回去。压缩合并本来不带事务号，只有这样写的才补。
 *
 * 怎么合并由核心 `mergeRowChanges` 定，这里只管读写日志表。对照的是
 * `packages/rx-adapter-sqlite-core/src/version/replay-change-log.ts`。
 */

import {
  AiaoRxChange,
  getEntityMetadata,
  type LoggedRowChange,
  mergeRowChanges,
  uuid,
  WorktreeTableSet
} from '@aiao/rx';
import type { AiaoRxAdapterPGlite } from '../AiaoRxAdapterPGlite.js';
import { getTableNameByMetadata } from '../table-name-resolver.js';

/** 日志表里的一行，只取合并要看的几列；两份补丁是 JSON 列，读出来已经是对象 */
interface ChangeRow extends Pick<LoggedRowChange, 'id' | 'type' | 'patch' | 'inversePatch'> {
  readonly namespace: string;
  readonly entity: string;
  readonly entityId: string;
}

/**
 * 写一批，再把它新增的变更日志按行合并，归到同一个事务号下。
 *
 * @param sink - 当前事务的门面
 * @param write - 写这一批；触发器关着时没有新增的日志，不用合并
 */
export const withMergedChangeLog = async (sink: AiaoRxAdapterPGlite, write: () => Promise<void>): Promise<void> => {
  // 变更日志全库只有一份，不分套
  const table = getTableNameByMetadata(getEntityMetadata(AiaoRxChange), WorktreeTableSet.MAIN);
  const { rows: latest } = await sink.query<{ id: number }>(`SELECT COALESCE(MAX(id), 0) AS id FROM ${table};`);
  await write();
  const { rows } = await sink.query<ChangeRow>(
    `SELECT id, type, namespace, entity, "entityId", patch, "inversePatch" FROM ${table} WHERE id > $1 ORDER BY id;`,
    [latest[0].id]
  );
  const { removed, rewritten } = mergeRowChanges(
    rows.map(({ namespace, entity, entityId, ...change }) => ({
      ...change,
      row: JSON.stringify([namespace, entity, entityId])
    }))
  );
  if (removed.length > 0) await sink.query(`DELETE FROM ${table} WHERE id = ANY($1);`, [removed]);
  for (const { id, patch, inversePatch } of rewritten) {
    await sink.query(`UPDATE ${table} SET patch = $2, "inversePatch" = $3 WHERE id = $1;`, [id, patch, inversePatch]);
  }
  await sink.query(`UPDATE ${table} SET "transactionId" = $1 WHERE id > $2 AND "transactionId" IS NULL;`, [
    uuid(),
    latest[0].id
  ]);
};
