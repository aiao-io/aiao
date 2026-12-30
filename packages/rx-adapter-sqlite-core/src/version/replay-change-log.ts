/**
 * @fileoverview 经临时值写一批，写完把这一批新增的变更日志按行合并：临时值不是使用者写的，不留在日志里。
 *
 * 新增的条目还要归到同一个事务号下：从上级到下级写的一批，逐行撤销会先动下级，那时它的旧号还没人占着，撤不回去。
 * 归在一起，撤销就是一整组，照同一套次序写回去。压缩合并本来不带事务号，只有这样写的才补。
 *
 * 怎么合并由核心 `mergeRowChanges` 定，这里只管读写日志表。对照的是
 * `packages/rx-adapter-pglite/src/version/replay-change-log.ts`。
 */

import {
  AiaoRxChange,
  getEntityMetadata,
  type LoggedRowChange,
  mergeRowChanges,
  uuid,
  WorktreeTableSet
} from '@aiao/rx';
import { chunkBySqliteBindLimit, quote_sql_identifier } from '../sqlite-core.utils.js';
import { get_table_name_by_metadata } from '../table-name-resolver.js';
import type { SqlStatementSink } from './execute-sql-statements.js';

const COLUMNS = ['id', 'type', 'namespace', 'entity', 'entityId', 'patch', 'inversePatch'];

type LoggedPatch = LoggedRowChange['patch'];

const parsePatch = (text: unknown): LoggedPatch => (text === null ? null : (JSON.parse(String(text)) as LoggedPatch));

const stringifyPatch = (patch: LoggedPatch): string | null => (patch === null ? null : JSON.stringify(patch));

const readLatestChangeId = async (tx: SqlStatementSink, table: string): Promise<number> => {
  const { results } = await tx.execute(`SELECT COALESCE(MAX("id"), 0) FROM ${table};`);
  return Number(results[0].rows[0][0]);
};

const readChangesAfter = async (tx: SqlStatementSink, table: string, id: number): Promise<LoggedRowChange[]> => {
  const columns = COLUMNS.map(quote_sql_identifier).join(', ');
  const { results } = await tx.execute(`SELECT ${columns} FROM ${table} WHERE "id" > ? ORDER BY "id";`, [id]);
  return results
    .flatMap(({ rows }) => rows)
    .map(([changeId, type, namespace, entity, entityId, patch, inversePatch]) => ({
      id: Number(changeId),
      type: String(type),
      row: JSON.stringify([namespace, entity, entityId]),
      patch: parsePatch(patch),
      inversePatch: parsePatch(inversePatch)
    }));
};

/**
 * 写一批，再把它新增的变更日志按行合并，归到同一个事务号下。
 *
 * @param tx - 当前事务的执行器
 * @param write - 写这一批；触发器关着时没有新增的日志，不用合并
 */
export const withMergedChangeLog = async (tx: SqlStatementSink, write: () => Promise<void>): Promise<void> => {
  // 变更日志全库只有一份，不分套
  const table = quote_sql_identifier(
    get_table_name_by_metadata(getEntityMetadata(AiaoRxChange), WorktreeTableSet.MAIN)
  );
  const latest = await readLatestChangeId(tx, table);
  await write();
  const { removed, rewritten } = mergeRowChanges(await readChangesAfter(tx, table, latest));
  for (const ids of chunkBySqliteBindLimit(removed)) {
    await tx.execute(`DELETE FROM ${table} WHERE "id" IN (${ids.map(() => '?').join(',')});`, ids);
  }
  for (const { id, patch, inversePatch } of rewritten) {
    await tx.execute(`UPDATE ${table} SET "patch" = ?, "inversePatch" = ? WHERE "id" = ?;`, [
      stringifyPatch(patch),
      stringifyPatch(inversePatch),
      id
    ]);
  }
  await tx.execute(`UPDATE ${table} SET "transactionId" = ? WHERE "id" > ? AND "transactionId" IS NULL;`, [
    uuid(),
    latest
  ]);
};
