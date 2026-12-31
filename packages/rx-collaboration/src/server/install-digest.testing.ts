import type pg from 'pg';

/** 安装的集成用例共用：把一个库的全部结构与数据压成摘要，前后比一比，证明什么都没变。 */

/** 库的摘要：函数、触发器与策略的定义，每张表的授权与每一行（含时间戳），实时消息的条数。两次相同，就是什么都没变。 */
export async function digestOf(pool: pg.Pool): Promise<Record<string, string>> {
  const { rows } = await pool.query<{ item: string; digest: string }>(`
    WITH area AS (SELECT oid, nspname FROM pg_namespace WHERE nspname IN ('public', 'admin_private', 'rx_team'))
    SELECT 'function ' || p.oid::regprocedure AS item, md5(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, '')) AS digest
      FROM pg_proc p JOIN area ON area.oid = p.pronamespace WHERE p.prokind = 'f'
    UNION ALL
    SELECT 'trigger ' || t.tgrelid::regclass || '.' || t.tgname, md5(pg_get_triggerdef(t.oid) || t.tgenabled::text)
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN area ON area.oid = c.relnamespace WHERE NOT t.tgisinternal
    UNION ALL
    SELECT 'policy ' || p.schemaname || '.' || p.tablename || '.' || p.policyname, md5(p::text)
      FROM pg_policies p JOIN area ON area.nspname = p.schemaname
    UNION ALL
    SELECT 'table ' || c.oid::regclass, md5(coalesce(c.relacl::text, '') || query_to_xml(
        'SELECT t::text AS "row" FROM ' || c.oid::regclass || ' AS t ORDER BY 1', true, false, '')::text)
      FROM pg_class c JOIN area ON area.oid = c.relnamespace WHERE c.relkind IN ('r', 'p')
    UNION ALL
    SELECT 'realtime messages', count(*)::text FROM realtime.messages`);
  return Object.fromEntries(rows.map(row => [row.item, row.digest]));
}

/** 部署方可以换掉的三个平台函数此刻的定义与执行权，按名称排序。 */
export const overridesOf = async (pool: pg.Pool) =>
  (
    await pool.query<{ name: string; definition: string; acl: string }>(
      `SELECT p.proname AS name, pg_get_functiondef(p.oid) AS definition, p.proacl::text AS acl FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('rx_caller_grants', 'rx_caller_buckets', 'rx_caller_can_edit')
       ORDER BY 1`
    )
  ).rows;
