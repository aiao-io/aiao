import { type EntityMetadata, insertsAllColumns, type WorktreeTableSet } from '@aiao/rx';
import { asStoredIdentifier, MAX_IDENTIFIER_BYTES } from '../stored-identifier.js';
import { getSchemaName } from '../table-name-resolver.js';
import type { PGliteRowReader } from '../version/read_current_branch_id.js';
import { changeLogInsertSql } from './stale-change-triggers.js';

/**
 * 库里的触发器，不管在哪张表上：别的表的触发器也可能写着这张表。`depends` 是 `UPDATE OF`、`WHEN` 里用着这一列；
 * 函数的正文与参数里用没用，目录不记，只能看文字。
 *
 * 参数从 `pg_get_triggerdef` 里取：`tgargs` 是字节，直接转成文字时非 ASCII 的列名会变成转义。
 */
const TRIGGERS_SQL = `
  SELECT g.tgname::text AS "name", t.oid = g.tgrelid AS "onTable", strpos(p.prosrc, $4::text) > 0 AS "logsChanges",
    concat_ws(' ', p.prosrc, substring(pg_get_triggerdef(g.oid) FROM 'EXECUTE FUNCTION [^(]*[(](.*)[)]$')) AS "text",
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_depend AS d
      JOIN pg_catalog.pg_attribute AS a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
      WHERE d.classid = 'pg_catalog.pg_trigger'::regclass AND d.objid = g.oid
        AND d.refclassid = 'pg_catalog.pg_class'::regclass AND d.refobjid = t.oid AND a.attname = $3::text::name
    ) AS "depends",
    EXISTS (SELECT 1 FROM pg_get_keywords() AS k WHERE k.word = $3::text AND k.catcode = 'R') AS "isReserved"
  FROM pg_catalog.pg_class AS t
  JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace AND n.nspname = $1::text::name
  CROSS JOIN pg_catalog.pg_trigger AS g
  JOIN pg_catalog.pg_proc AS p ON p.oid = g.tgfoid
  WHERE t.relname = $2::text::name AND NOT g.tgisinternal
  ORDER BY g.tgname
`;

interface TriggerRow {
  readonly name: string;
  readonly onTable: boolean;
  readonly logsChanges: boolean;
  readonly text: string;
  readonly depends: boolean;
  /** 列名是保留字，如 `end`、`limit`、`desc`：每个函数里都有它们 */
  readonly isReserved: boolean;
}

/** 搜索插件的触发器叫什么，见 `buildFtsTriggersSql`。 */
const SEARCH_TRIGGER_SUFFIX = '__fts_trg';

/** 删一列之前要管的触发器，按名字；都不带引号。 */
export interface TriggersUsingColumn {
  /** 平台自己的，跟着列一起删：变更触发器，与搜索插件的触发器 */
  readonly platform: readonly string[];
  /** 应用自己的、用着这一列的 */
  readonly others: readonly string[];
}

/** 名字到了这么长，就可能是截短过的：截断处最多空出不到一个字符（UTF-8 最长 4 字节）。 */
const MAYBE_TRUNCATED_BYTES = MAX_IDENTIFIER_BYTES - 3;

/**
 * 文字里有没有这个标识符。不加引号的不分大小写，存成小写；截短过的，正文里写的还是全名，后面可以接着有。
 *
 * 保留字当列名用时，要么带着引号，要么跟在点的后面（`NEW.end`），别处的是语法。
 */
const mentions = (text: string, name: string, isReserved = false): boolean => {
  const escaped = name.replace(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
  const flags = name === name.toLowerCase() ? 'iu' : 'u';
  const maybeTruncated = new TextEncoder().encode(name).length >= MAYBE_TRUNCATED_BYTES;
  const end = maybeTruncated ? '' : String.raw`(?![\p{L}\p{N}_$])`;
  const start = isReserved ? String.raw`(?<="|\.\s*)` : String.raw`(?<![\p{L}\p{N}_$])`;
  return new RegExp(`${start}${escaped}${end}`, flags).test(text);
};

/**
 * 删一列之前要管哪些触发器：删了列，函数里还点着它的，之后每次写表都会失败。
 *
 * @param reader - 当前事务的连接
 * @param metadata - 列所在的实体
 * @param column - 物理列名
 * @param tableSet - 哪一套业务表
 *
 * @remarks
 * 搜索的触发器没用这一列的不删，删了要重算整张表的索引。
 *
 * 应用自己的只看文字，注释与字符串里提到列名的、用 `*` 把整行抄进另一张表的都算；别的表上的，还要提到这张表。
 * 宁可请应用自己看一眼，也不给照做之后写不了表的语句。函数再调用的函数看不到。
 */
export const triggersUsingColumn = async (
  reader: PGliteRowReader,
  metadata: EntityMetadata,
  column: string,
  tableSet: WorktreeTableSet
): Promise<TriggersUsingColumn> => {
  const { tableName } = metadata;
  const { rows } = await reader.query<TriggerRow>(TRIGGERS_SQL, [
    getSchemaName(metadata, tableSet),
    tableName,
    column,
    changeLogInsertSql()
  ]);
  const searchTrigger = asStoredIdentifier(`${tableName}${SEARCH_TRIGGER_SUFFIX}`);
  const isPlatform = ({ name, logsChanges }: TriggerRow): boolean =>
    logsChanges || name === searchTrigger || name.endsWith(SEARCH_TRIGGER_SUFFIX);
  const uses = (row: TriggerRow): boolean => {
    const { onTable, depends, isReserved, text } = row;
    const isUsed = mentions(text, column, isReserved) || (!isPlatform(row) && insertsAllColumns(text));
    return depends || (isUsed && (onTable || mentions(text, tableName)));
  };
  const used = rows.filter(uses);
  return {
    platform: used.filter(row => row.onTable && isPlatform(row)).map(({ name }) => name),
    others: used.filter(row => !isPlatform(row)).map(({ name }) => name)
  };
};
