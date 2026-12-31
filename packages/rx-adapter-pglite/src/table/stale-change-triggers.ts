import { AiaoRxChange, type EntityMetadata, getEntityMetadata, WorktreeTableSet } from '@aiao/rx';
import { getSchemaName, getTableNameByMetadata } from '../table-name-resolver.js';
import type { PGliteTransactionExecutor } from '../transaction/PGliteTransactionExecutor.js';

/**
 * 变更触发器的函数里才有的一句：往变更日志里插行。认触发器只看它，不看名字，表改过名的也认得出；
 * 全文检索、区间排他与应用自己的触发器都对不上。
 */
export const changeLogInsertSql = (): string =>
  `INSERT INTO ${getTableNameByMetadata(getEntityMetadata(AiaoRxChange), WorktreeTableSet.MAIN)}`;

/**
 * 函数里有 {@link changeLogInsertSql} 那一句的触发器。
 *
 * `keep` 是 `name` 类型：表名长的，触发器名被 PostgreSQL 截短，转成 `name` 时按同一条规则截短，两边才对得上。
 */
const STALE_TRIGGERS_SQL = `
  SELECT format('DROP TRIGGER %I ON %I.%I', t.tgname, n.nspname, c.relname) AS "drop", p.oid::integer AS "functionId"
  FROM jsonb_to_recordset($1::jsonb) AS target("schema" name, "table" name, "keep" name)
  JOIN pg_catalog.pg_namespace AS n ON n.nspname = target."schema"
  JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = target."table"
  JOIN pg_catalog.pg_trigger AS t ON t.tgrelid = c.oid AND NOT t.tgisinternal
  JOIN pg_catalog.pg_proc AS p ON p.oid = t.tgfoid
  WHERE t.tgname IS DISTINCT FROM target."keep" AND strpos(p.prosrc, $2::text) > 0
`;

const UNUSED_FUNCTIONS_SQL = `
  SELECT format('DROP FUNCTION %I.%I()', n.nspname, p.proname) AS "drop"
  FROM jsonb_array_elements_text($1::jsonb) AS dropped("functionId")
  JOIN pg_catalog.pg_proc AS p ON p.oid = dropped."functionId"::oid
  JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
  WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgfoid = p.oid)
`;

/**
 * 删掉表上不该再有的变更触发器：表改过名之后还叫旧名的，以及实体已经不记变更日志的。
 *
 * @param executor - 当前事务的执行器
 * @param tableSet - 看哪一套表
 * @param logged - 记变更日志、马上要重建触发器的实体；名字对得上的那个留给重建去换
 * @param unlogged - 不记变更日志的实体；表不在库里的不算
 *
 * @remarks
 * PostgreSQL 改表名不改触发器名，也不改它的函数名。只按现在的表名删，旧的那个会留下，每次写入就记两条。
 *
 * 触发器函数按 schema 共用名字：表改名之后又新建了一张同名的表，两张表的触发器会指着同一个函数，
 * 所以函数要等没有触发器在用才删。
 */
export const dropStaleChangeTriggers = async (
  executor: PGliteTransactionExecutor,
  tableSet: WorktreeTableSet,
  logged: readonly EntityMetadata[],
  unlogged: readonly EntityMetadata[]
): Promise<void> => {
  const target = (metadata: EntityMetadata, keep: string | null) => ({
    schema: getSchemaName(metadata, tableSet),
    table: metadata.tableName,
    keep
  });
  const targets = [
    ...logged.map(metadata => target(metadata, `${metadata.tableName}_change_trigger`)),
    ...unlogged.map(metadata => target(metadata, null))
  ];
  const stale = await executor.queryRaw<{ drop: string; functionId: number }>(STALE_TRIGGERS_SQL, [
    JSON.stringify(targets),
    changeLogInsertSql()
  ]);
  if (stale.rows.length === 0) return;
  for (const { drop } of stale.rows) await executor.queryRaw(drop);
  const unused = await executor.queryRaw<{ drop: string }>(UNUSED_FUNCTIONS_SQL, [
    JSON.stringify([...new Set(stale.rows.map(({ functionId }) => functionId))])
  ]);
  for (const { drop } of unused.rows) await executor.queryRaw(drop);
};
