import type pg from 'pg';

/** 安装的集成用例共用：把库里归安装管的结构与数据压成摘要，前后比一比，证明什么都没变。 */

/**
 * 库的摘要，两次相同就是什么都没变。一个对象一条：
 * - 函数、触发器、策略、视图与索引的定义，连同函数、视图与序列的授权；实时消息表不归安装管，但它的策略由平台 SQL 建，也在内。
 * - 每张表的授权、行级安全开关、列、约束与每一行（含时间戳）。
 * - 实时消息的条数。
 *
 * @param db - 连接池，或正开着事务的那条连接
 * @returns 「类别 + 名字」→ 摘要
 */
export async function digestOf(db: pg.Pool | pg.PoolClient): Promise<Record<string, string>> {
  const { rows } = await db.query<{ item: string; digest: string }>(`
    WITH area AS (SELECT oid, nspname FROM pg_namespace WHERE nspname IN ('public', 'admin_private', 'rx_team')),
      rel AS (SELECT c.* FROM pg_class c JOIN area ON area.oid = c.relnamespace)
    SELECT 'function ' || p.oid::regprocedure AS item, md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '')) AS digest
      FROM pg_proc p JOIN area ON area.oid = p.pronamespace WHERE p.prokind = 'f'
    UNION ALL
    SELECT 'trigger ' || t.tgrelid::regclass || '.' || t.tgname, md5(pg_get_triggerdef(t.oid) || t.tgenabled::text)
      FROM pg_trigger t JOIN rel ON rel.oid = t.tgrelid WHERE NOT t.tgisinternal
    UNION ALL
    SELECT 'policy ' || p.schemaname || '.' || p.tablename || '.' || p.policyname, md5(p::text)
      FROM pg_policies p WHERE p.schemaname IN (SELECT nspname FROM area) OR (p.schemaname, p.tablename) = ('realtime', 'messages')
    UNION ALL
    SELECT 'view ' || rel.oid::regclass, md5(pg_get_viewdef(rel.oid) || coalesce(rel.reloptions::text, '') || coalesce(rel.relacl::text, ''))
      FROM rel WHERE rel.relkind = 'v'
    UNION ALL
    SELECT 'index ' || i.indexrelid::regclass, md5(pg_get_indexdef(i.indexrelid)) FROM pg_index i JOIN rel ON rel.oid = i.indrelid
    UNION ALL
    SELECT 'sequence ' || rel.oid::regclass, md5(coalesce(rel.relacl::text, '')) FROM rel WHERE rel.relkind = 'S'
    UNION ALL
    SELECT 'table ' || rel.oid::regclass, md5(concat_ws('|', rel.relacl, rel.relrowsecurity, rel.relforcerowsecurity,
        (SELECT string_agg(concat_ws(' ', a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated,
            a.attacl, pg_get_expr(d.adbin, d.adrelid)), ',' ORDER BY a.attnum)
          FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
          WHERE a.attrelid = rel.oid AND a.attnum > 0 AND NOT a.attisdropped),
        (SELECT string_agg(k.conname || ' ' || pg_get_constraintdef(k.oid), ',' ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid = rel.oid),
        query_to_xml('SELECT t::text AS "row" FROM ' || rel.oid::regclass || ' AS t ORDER BY 1', true, false, '')))
      FROM rel WHERE rel.relkind IN ('r', 'p')
    UNION ALL
    SELECT 'realtime messages', count(*)::text FROM realtime.messages`);
  return Object.fromEntries(rows.map(row => [row.item, row.digest]));
}

/** 两份摘要里不一样的条目，按名字排序；多出来的、少了的都算。 */
export const changedItems = (before: Record<string, string>, after: Record<string, string>): string[] =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(item => after[item] !== before[item]).sort();

/** 一张表的列名与每一行的内容。 */
export interface TableContent {
  readonly columns: readonly string[];
  readonly rows: readonly Record<string, unknown>[];
}

/** 库里每张表的列与每一行，时间列也在内：`public`、`admin_private`、`rx_team` 三个模式，加上实时消息。 */
export async function contentOf(pool: pg.Pool): Promise<Record<string, TableContent>> {
  const { rows: tables } = await pool.query<{ name: string; columns: string[] }>(`
    SELECT c.oid::regclass::text AS name, ARRAY(SELECT a.attname::text FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1) AS columns
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('r', 'p') AND NOT c.relispartition
      AND (n.nspname IN ('public', 'admin_private', 'rx_team') OR c.oid = 'realtime.messages'::regclass)
    ORDER BY 1`);
  const content: Record<string, TableContent> = {};
  for (const { name, columns } of tables) {
    const { rows } = await pool.query<{ row: Record<string, unknown> }>(
      `SELECT to_jsonb(t) AS row FROM ${name} AS t ORDER BY to_jsonb(t)::text`
    );
    content[name] = { columns, rows: rows.map(({ row }) => row) };
  }
  return content;
}

/** 两次读到的内容差在哪里；什么都没变时三样都是空的。 */
export interface ContentChange {
  /** 多出来的表。 */
  readonly tables: readonly string[];
  /** 原来的表多出来或少了的列。 */
  readonly columns: Readonly<Record<string, readonly string[]>>;
  /** 原来的表里不一样的行，只比原来就有的列；表没了，就是它的每一行都没了。 */
  readonly rows: Readonly<Record<string, { readonly gone: readonly string[]; readonly added: readonly string[] }>>;
}

/** `items` 里有、`others` 里没有的；内容相同的按条数算。 */
function without(items: readonly string[], others: readonly string[]): string[] {
  const left = [...others];
  return items.filter(item => {
    const index = left.indexOf(item);
    if (index < 0) return true;
    left.splice(index, 1);
    return false;
  });
}

/** 逐行比较两次读到的内容（{@link contentOf}）。 */
export function contentChange(
  before: Record<string, TableContent>,
  after: Record<string, TableContent>
): ContentChange {
  const columns: Record<string, string[]> = {};
  const rows: Record<string, { gone: string[]; added: string[] }> = {};
  for (const [table, old] of Object.entries(before)) {
    const now = after[table] ?? { columns: [], rows: [] };
    const [more, fewer] = [without(now.columns, old.columns), without(old.columns, now.columns)];
    if (more.length || fewer.length) columns[table] = [...more, ...fewer];
    const [was, is] = [old, now].map(content =>
      content.rows.map(row => JSON.stringify(old.columns.map(column => [column, row[column]])))
    );
    const [gone, added] = [without(was, is), without(is, was)];
    if (gone.length || added.length) rows[table] = { gone, added };
  }
  return { tables: Object.keys(after).filter(table => !Object.hasOwn(before, table)), columns, rows };
}

/** 部署方可以换掉的三个平台函数此刻的定义与执行权，按名称排序。 */
export const overridesOf = async (pool: pg.Pool | pg.PoolClient) =>
  (
    await pool.query<{ name: string; definition: string; acl: string }>(
      `SELECT p.proname AS name, pg_get_functiondef(p.oid) AS definition, p.proacl::text AS acl FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('rx_caller_grants', 'rx_caller_buckets', 'rx_caller_can_edit')
       ORDER BY 1`
    )
  ).rows;
