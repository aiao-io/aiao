import type { EntityMetadata, WorktreeTableSet } from '@aiao/rx';
import { asStoredIdentifier, isMaybeTruncated } from '../stored-identifier.js';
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

/** 函数里总有、不带引号就一定是语法的：触发的那一行，与循环的开头。数据库的关键字表里不是保留字。 */
const SYNTAX_WORDS = new Set(['new', 'old', 'loop']);

/** plpgsql 语句开头的词，数据库的关键字表里也不是保留字；不在语句开头的，可能真是不带引号的列名（`SET begin = …`）。 */
const STATEMENT_WORDS = new Set([
  ...['begin', 'declare', 'exception', 'return', 'if', 'elsif', 'elseif', 'while', 'foreach', 'exit', 'continue'],
  ...['raise', 'assert', 'perform', 'execute', 'get', 'open', 'move', 'close', 'call', 'commit', 'rollback']
]);

/** 紧接着就是一条语句（或者 `END IF`、`RAISE EXCEPTION`）的地方，中间可以隔着空白与注释。 */
const STATEMENT_START =
  String.raw`(?:^|;|>>|\b(?:begin|declare|then|else|loop|end|raise)\b)` +
  String.raw`(?:\s|--[^\n]*(?:\n|$)|/\*[\s\S]*?\*/)*`;

const NOT_IN_WORD = String.raw`(?<![\p{L}\p{N}_$])`;

/** 名字前面是什么才算提到它。保留字当列名用时，要么带着引号，要么跟在点的后面（`NEW.end`），别处的是语法。 */
const startOf = (name: string, isReserved: boolean): string => {
  if (isReserved || SYNTAX_WORDS.has(name)) return String.raw`(?<="|\.\s*)`;
  return STATEMENT_WORDS.has(name) ? `${NOT_IN_WORD}(?<!${STATEMENT_START})` : NOT_IN_WORD;
};

/** 文字里有没有这个标识符。不加引号的不分大小写，存成小写；截短过的，正文里写的还是全名，后面可以接着有。 */
const mentions = (text: string, name: string, isReserved = false): boolean => {
  const escaped = name.replace(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
  const flags = name === name.toLowerCase() ? 'iu' : 'u';
  const end = isMaybeTruncated(name) ? '' : String.raw`(?![\p{L}\p{N}_$])`;
  return new RegExp(`${startOf(name, isReserved)}${escaped}${end}`, flags).test(text);
};

const COMMENT_OR_TEXT = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g;

/** `EXISTS (SELECT * …)` 只看有没有，不管有几列。 */
const EXISTS_ROW = /\bexists\s*\(\s*select\s+\*/gi;

const IDENTIFIER = String.raw`(?:"(?:[^"]|"")*"|[\p{L}_][\p{L}\p{N}_$]*)`;
const TABLE = String.raw`(?:only\s+)?(${IDENTIFIER}(?:\s*\.\s*${IDENTIFIER})*)`;

/** 语句写的是哪张表。 */
const WRITTEN_TABLE = new RegExp(String.raw`\b(?:insert\s+into|update)\s+${TABLE}`, 'giu');

/** 插行没有写列名：表名后面（可以有别名）直接就是值或者查询。 */
const INSERTS_WITHOUT_COLUMNS = new RegExp(
  String.raw`\binsert\s+into\s+${TABLE}\s*(?:\bas\s+${IDENTIFIER}\s*)?` +
    String.raw`(?:\boverriding\s+\w+\s+value\s*)?\(?\s*\b(?:values|select|with|table)\b`,
  'giu'
);

/** 列数要对得上的语句：插行，与一次给几列赋值。 */
const COUNTS_COLUMNS = /\binsert\s+into\b|\bset\s*\(/i;

/** 整行：`SELECT *`、`now(), *`、`TABLE note`；`count(*)` 与乘号不算。 */
const WHOLE_ROW = /\b(?:select|distinct|all)\s*\*|,\s*\*|\btable\s/i;

/** 触发的那一行的全部列：`NEW.*`、`(OLD).*`。 */
const TRIGGERING_ROW = /\b(?:new|old)\s*\)?\s*\.\s*\*/i;

/** 别名、变量的全部列，不知道是哪张表的；触发的那一行不算。 */
const NAMED_ROW = /(?<!\b(?:new|old)\s*\)?\s*)\.\s*\*/i;

/**
 * 函数里有没有哪条语句靠着这张表有几列：不写列名就往里插行，或者把它的整行抄走。少了一列就对不上了，看列名看不出来。
 *
 * PostgreSQL 编译不了触发器的函数，只能看文字；看不出是哪张表的整行的，函数里提到这张表就算。
 */
const countsColumnsOf = (text: string, tableName: string, onTable: boolean): boolean => {
  // 注释里没有语句；文本里可能有要执行的语句，只去掉会把语句切断的分号
  const code = text
    .replace(COMMENT_OR_TEXT, matched => (matched.startsWith("'") ? matched.replaceAll(';', ' ') : ' '))
    .replace(EXISTS_ROW, 'exists (select 1');
  const isMentioned = mentions(text, tableName);
  return code.split(';').some(statement => {
    if ([...statement.matchAll(INSERTS_WITHOUT_COLUMNS)].some(([, table]) => mentions(table, tableName))) return true;
    if (!COUNTS_COLUMNS.test(statement)) return false;
    if (onTable && TRIGGERING_ROW.test(statement)) return true;
    if (isMentioned && NAMED_ROW.test(statement)) return true;
    return WHOLE_ROW.test(statement) && mentions(statement.replace(WRITTEN_TABLE, ' '), tableName);
  });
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
 * 应用自己的只看文字，注释与字符串里提到列名的都算；别的表上的，还要提到这张表。插行不写列名、用 `*` 抄整行的见
 * {@link countsColumnsOf}。宁可请应用自己看一眼，也不给照做之后写不了表的语句。函数再调用的函数看不到。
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
    if (depends || (!isPlatform(row) && countsColumnsOf(text, tableName, onTable))) return true;
    return mentions(text, column, isReserved) && (onTable || mentions(text, tableName));
  };
  const used = rows.filter(uses);
  return {
    platform: used.filter(row => row.onTable && isPlatform(row)).map(({ name }) => name),
    others: used.filter(row => !isPlatform(row)).map(({ name }) => name)
  };
};
