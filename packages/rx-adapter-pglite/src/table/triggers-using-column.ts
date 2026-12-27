import { type EntityMetadata, mentionsIdentifier, WorktreeTableSet } from '@aiao/rx';
import { FTS_ASSIGNMENT_SQL } from '../fts/build-fts-triggers.js';
import { quoteIdentifier } from '../pglite.utils.js';
import { asStoredIdentifier, isMaybeTruncated } from '../stored-identifier.js';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';
import { changeLogInsertSql } from './stale-change-triggers.js';

/**
 * 库里的触发器，不管在哪张表上：别的表的触发器也可能写着这张表。`text` 是建它的语句（`UPDATE OF`、`WHEN`、函数的参数都在里面）
 * 加上函数的正文。
 *
 * `isGenerated` 是平台按字段生成的：变更触发器，与搜索插件的。
 *
 * `notifies` 是只发通知、不看哪一列的：系统表上的（见 `generateNotifyFunctionSQL`），与 `liveQuery()` 留下的。后一种由扩展
 * 在查到的每张表上建一个，不会删，名字里是 schema 与表的编号，每台设备都不一样，应用没法在迁移里先删掉它。名字与整段函数都要
 * 对上：应用自己的函数里也可能有同样的一句通知。编号不核对是不是这张表的：恢复备份之后表的编号会变，名字还是原来的。
 */
const TRIGGERS_SQL = `
  SELECT g.tgname::text AS "name", format('%I.%I', n.nspname, c.relname) AS "table",
    n.nspname = $1::text::name AND c.relname = $2::text::name AS "onTable",
    strpos(p.prosrc, $3::text) > 0 OR strpos(p.prosrc, $4::text) > 0 AS "isGenerated",
    p.proname = 'notify_change' AND strpos(p.prosrc, 'pg_notify(notification_channel') > 0
      OR g.tgname ~ '^_notify_trigger_[0-9]+_[0-9]+$' AND p.prosrc ~ $5::text AS "notifies",
    concat_ws(' ', pg_get_triggerdef(g.oid), p.prosrc) AS "text"
  FROM pg_catalog.pg_trigger AS g
  JOIN pg_catalog.pg_class AS c ON c.oid = g.tgrelid
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_proc AS p ON p.oid = g.tgfoid
  WHERE NOT g.tgisinternal
  ORDER BY g.tgname
`;

/** `liveQuery()` 建的函数，从头到尾只有这些；它的写法由 PGlite 的 live 扩展定。 */
const LIVE_QUERY_FUNCTION =
  '^[[:space:]]*BEGIN[[:space:]]+' +
  "PERFORM pg_notify[(]'table_change__[0-9]+__[0-9]+', ''[)];[[:space:]]+" +
  'RETURN NULL;[[:space:]]+END;[[:space:]]*$';

interface TriggerRow {
  readonly name: string;
  readonly table: string;
  readonly onTable: boolean;
  readonly isGenerated: boolean;
  readonly notifies: boolean;
  readonly text: string;
}

/** 删一列之前要管的触发器。 */
export interface TriggersUsingColumn {
  /** 平台自己的、用着这一列的，跟着列一起删：变更触发器，与搜索插件的；按名字，不带引号 */
  readonly platform: readonly string[];
  /** 应用自己的，要先让开的；每项写着触发器与它所在的表 */
  readonly appObjects: readonly string[];
}

/**
 * 删一列之前要管哪些触发器：删了列，函数里还点着它的，之后每次写表都会失败。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 列所在的实体
 * @param column - 物理列名
 * @param tableSet - 哪一套业务表
 *
 * @remarks
 * 平台自己的触发器里，列名都带着引号。没用这一列的不删：搜索的删了要重算整张表的索引。
 *
 * 应用自己的不看用没用到，理由见核心的 `mentionsIdentifier`：建在这张表上的，或者语句、函数里提到这张表、这一列的都算。
 * 函数再调用的函数看不到；在别的表上、表名又是拼出来的也看不到。
 */
export const triggersUsingColumn = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  column: string,
  tableSet: WorktreeTableSet
): Promise<TriggersUsingColumn> => {
  const [tableName, columnName] = [metadata.tableName, column].map(asStoredIdentifier);
  const { rows } = await reader.query<TriggerRow>(TRIGGERS_SQL, [
    getSchemaName(metadata, tableSet),
    tableName,
    changeLogInsertSql(),
    FTS_ASSIGNMENT_SQL,
    LIVE_QUERY_FUNCTION
  ]);
  // 截短过的，函数里写的还是全名
  const quoted = isMaybeTruncated(columnName) ? quoteIdentifier(columnName).slice(0, -1) : quoteIdentifier(columnName);
  const isMentioned = ({ text }: TriggerRow): boolean =>
    [tableName, columnName].some(name => mentionsIdentifier(text, name, isMaybeTruncated(name)));
  return {
    platform: rows.filter(row => row.onTable && row.isGenerated && row.text.includes(quoted)).map(({ name }) => name),
    appObjects: rows
      .filter(row => !row.isGenerated && !row.notifies && (row.onTable || isMentioned(row)))
      .map(({ name, table }) => `trigger ${name} on ${table}`)
  };
};
