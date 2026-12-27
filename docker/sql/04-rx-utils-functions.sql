-- ============================================
-- AiaoRX 事务支持函数
-- ============================================
-- 用途: 提供事务性批量操作支持
-- ============================================

-- 同步触发器不是配套的那一版就不装，原来的版本照常工作（US-250）
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc
    WHERE oid = pg_catalog.to_regprocedure('public.rx_log_change_trigger()') AND pg_catalog.strpos(prosrc, 'rx:change-writer=1') > 0
  ) THEN
    RAISE EXCEPTION 'rx: 04-rx-utils-functions.sql needs the 02-rx-sync-functions.sql of the same version, run that one first';
  END IF;
END
$$;

/**
 * rx_batch_upsert - 批量 upsert 操作
 *
 * @param p_table 表名
 * @param p_schema schema 名称
 * @param p_data JSONB 数组，包含要 upsert 的数据
 * @returns 插入/更新的记录
 */
CREATE OR REPLACE FUNCTION public.rx_batch_upsert(
  p_table text,
  p_schema text DEFAULT 'public',
  p_data jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  result jsonb[] := '{}';
  item jsonb;
  row_result jsonb;
  given_columns text;
  writable_names text[];
BEGIN
  -- 验证表名（防止 SQL 注入）
  IF p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid table name: %', p_table;
  END IF;

  -- 生成列（例如分区实体的 rx_bucket）由数据库自己算，写入里出现它就是错（428C9）：插入与冲突更新都只写可写列
  SELECT pg_catalog.array_agg(attribute.attname::text ORDER BY attribute.attnum)
  INTO writable_names
  FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = pg_catalog.format('%I.%I', p_schema, p_table)::regclass
    AND attribute.attnum > 0
    AND NOT attribute.attisdropped
    AND attribute.attgenerated = '';

  FOR item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_data)
  LOOP
    SELECT pg_catalog.string_agg(pg_catalog.format('%I', name), ', ') INTO given_columns
    FROM pg_catalog.unnest(writable_names) AS name WHERE item ? name;
    EXECUTE pg_catalog.format(
      'INSERT INTO %I.%I (%s) SELECT %s FROM pg_catalog.jsonb_populate_record(null::%I.%I, $1)
       ON CONFLICT (id) DO UPDATE SET %s
       RETURNING pg_catalog.to_jsonb(%I.*)',
      p_schema, p_table, given_columns, given_columns, p_schema, p_table,
      COALESCE((SELECT pg_catalog.string_agg(pg_catalog.format('%I = EXCLUDED.%I', key, key), ', ')
       FROM pg_catalog.jsonb_object_keys(item) AS keys(key) WHERE key != 'id' AND key = ANY(writable_names)), 'id = EXCLUDED.id'),
      p_table
    ) INTO row_result USING item;
    IF row_result IS NOT NULL THEN
      result := pg_catalog.array_append(result, row_result);
    END IF;
  END LOOP;

  RETURN pg_catalog.to_jsonb(result);
END;
$$;

/**
 * rx_id_array_type - 取业务表 id 列对应的数组类型
 *
 * 只读系统目录，不读业务表；供 rx_batch_delete 与 rx_existing_ids 按 id 真实类型比较。
 *
 * @param p_table 表名
 * @param p_schema schema 名称
 * @returns id 列类型的数组 regtype
 */
CREATE OR REPLACE FUNCTION public.rx_id_array_type(
  p_table text,
  p_schema text
)
RETURNS pg_catalog.regtype
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_id_type pg_catalog.regtype;
  v_id_array_type pg_catalog.regtype;
BEGIN
  SELECT
    a.atttypid::pg_catalog.regtype,
    CASE
      WHEN t.typarray = 0 THEN NULL
      ELSE t.typarray::pg_catalog.regtype
    END
  INTO v_id_type, v_id_array_type
  FROM pg_catalog.pg_attribute AS a
  JOIN pg_catalog.pg_class AS c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_type AS t ON t.oid = a.atttypid
  WHERE n.nspname = p_schema
    AND c.relname = p_table
    AND c.relkind IN ('r', 'p')
    AND a.attname = 'id'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF v_id_type IS NULL THEN
    RAISE EXCEPTION 'Missing id column: %.%', p_schema, p_table;
  END IF;

  IF v_id_array_type IS NULL THEN
    RAISE EXCEPTION 'Unsupported id type without array regtype: %', v_id_type;
  END IF;

  RETURN v_id_array_type;
END;
$$;

/**
 * rx_execute_batch_update - 共享 UPDATE 执行器，按需返回最终行
 *
 * 逐行执行普通 UPDATE，只 SET 该行出现的非 id 列；未出现的列保持原值。
 * 只受调用方 UPDATE / SELECT 策略约束，不受 INSERT 策略约束。
 * 某行更新零行时抛错：行仍存在 → 42501（reason=denied），行已不存在 → RX001（reason=gone）。
 *
 * @param p_table 表名
 * @param p_schema schema 名称
 * @param p_data JSONB 数组，每个元素: {id, ...本次修改的列}
 * @param p_return_rows 是否执行 RETURNING；计数调用保留原有列权限与 RLS 语义
 * @returns {updated, rows}
 */
CREATE OR REPLACE FUNCTION public.rx_execute_batch_update(
  p_table text,
  p_schema text,
  p_data jsonb,
  p_return_rows boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  item jsonb;
  set_clause text;
  v_id text;
  v_reason text;
  rc int;
  updated_row jsonb;
  updated_rows jsonb[] := '{}';
  updated_count int := 0;
  update_sql text;
  held_columns text[];
BEGIN
  IF p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid table name: %', p_table;
  END IF;

  held_columns := ARRAY(
    SELECT attname::text FROM pg_catalog.pg_attribute
    WHERE attrelid = pg_catalog.to_regclass(pg_catalog.format('%I.%I', p_schema, p_table)) AND attnum > 0 AND NOT attisdropped
  );
  FOR item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_data)
  LOOP
    -- 只有 id 时退化为 SET id = t.id：仍走一次 UPDATE，让 RLS 与零行判定照常生效
    SELECT COALESCE(
      pg_catalog.string_agg(
        pg_catalog.format(
          '%I = (pg_catalog.jsonb_populate_record(null::%I.%I, $1)).%I',
          key, p_schema, p_table, key
        ),
        ', '
      ),
      'id = t.id'
    )
    INTO set_clause
    FROM pg_catalog.jsonb_object_keys(item) AS keys(key)
    WHERE key != 'id' AND (key = ANY(held_columns) OR pg_catalog.jsonb_typeof(item->key) <> 'null');

    update_sql := pg_catalog.format(
      'UPDATE %I.%I AS t SET %s WHERE t.id = (pg_catalog.jsonb_populate_record(null::%I.%I, $1)).id',
      p_schema, p_table, set_clause, p_schema, p_table
    );
    IF p_return_rows THEN
      EXECUTE update_sql || ' RETURNING pg_catalog.to_jsonb(t.*)' INTO updated_row USING item;
    ELSE
      EXECUTE update_sql USING item;
    END IF;

    GET DIAGNOSTICS rc = ROW_COUNT;
    IF rc > 0 THEN
      updated_count := updated_count + rc;
      IF p_return_rows THEN
        updated_rows := pg_catalog.array_append(updated_rows, updated_row);
      END IF;
      CONTINUE;
    END IF;

    -- 零行：探针区分「被行级权限拒绝」与「行已不存在」，两者都显式失败、整批回滚
    v_id := item->>'id';
    v_reason := CASE
      WHEN v_id = ANY(public.rx_existing_ids(p_table, p_schema, ARRAY[v_id])) THEN 'denied'
      ELSE 'gone'
    END;

    IF v_reason = 'denied' THEN
      RAISE EXCEPTION USING
        ERRCODE = 'insufficient_privilege',
        MESSAGE = pg_catalog.format('rx: UPDATE denied by row-level security: %I.%I id=%s', p_schema, p_table, v_id),
        DETAIL = pg_catalog.jsonb_build_object(
          'op', 'UPDATE', 'schema', p_schema, 'table', p_table, 'entityId', v_id, 'reason', v_reason
        )::text;
    END IF;

    RAISE EXCEPTION USING
      ERRCODE = 'RX001',
      MESSAGE = pg_catalog.format('rx: UPDATE target row is gone: %I.%I id=%s', p_schema, p_table, v_id),
      DETAIL = pg_catalog.jsonb_build_object(
        'op', 'UPDATE', 'schema', p_schema, 'table', p_table, 'entityId', v_id, 'reason', v_reason
      )::text;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object('updated', updated_count, 'rows', updated_rows);
END;
$$;

/**
 * rx_batch_update_rows - 批量部分列更新并返回服务器最终行
 */
CREATE OR REPLACE FUNCTION public.rx_batch_update_rows(
  p_table text,
  p_schema text DEFAULT 'public',
  p_data jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.rx_execute_batch_update(p_table, p_schema, p_data, true)->'rows';
$$;

/**
 * rx_batch_update - 批量部分列更新，保留原有计数返回值
 */
CREATE OR REPLACE FUNCTION public.rx_batch_update(
  p_table text,
  p_schema text DEFAULT 'public',
  p_data jsonb DEFAULT '[]'::jsonb
)
RETURNS int
LANGUAGE sql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT (public.rx_execute_batch_update(p_table, p_schema, p_data, false)->>'updated')::int;
$$;

/**
 * rx_batch_delete - 批量删除操作
 */
CREATE OR REPLACE FUNCTION public.rx_batch_delete(
  p_table text,
  p_schema text DEFAULT 'public',
  p_ids text[] DEFAULT '{}'::text[]
)
RETURNS int
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  affected int;
  v_id_array_type pg_catalog.regtype;
BEGIN
  IF p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid table name: %', p_table;
  END IF;

  v_id_array_type := public.rx_id_array_type(p_table, p_schema);

  EXECUTE pg_catalog.format(
    'DELETE FROM %I.%I WHERE id = ANY($1::%s)',
    p_schema, p_table, v_id_array_type
  ) USING p_ids;

  GET DIAGNOSTICS affected = ROW_COUNT;
  RETURN affected;
END;
$$;

/**
 * rx_existing_ids - 同步表的存在性探针
 *
 * 只回答「这些 id 在同步表里是否存在」，不返回列值；判定不受调用方 RLS 影响，
 * 供写路径在零行时区分「被行级权限拒绝」与「行已不存在」。
 * 只接受挂了 AiaoRX 同步日志触发器的表，其余一律 22023，不可探测。
 *
 * @param p_table 表名
 * @param p_schema schema 名称
 * @param p_ids 待判定的 id（文本形式）
 * @returns p_ids 中存在的元素（原样返回，顺序不保证）
 */
CREATE OR REPLACE FUNCTION public.rx_existing_ids(
  p_table text,
  p_schema text,
  p_ids text[]
)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET row_security = off
AS $$
DECLARE
  v_array_type pg_catalog.regtype;
  result text[];
BEGIN
  IF p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid table name: %', p_table;
  END IF;

  -- 只看触发器名不够：任何人都能在自己的表上起同名触发器，必须同时核对触发函数
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_trigger AS tg
    JOIN pg_catalog.pg_class AS c ON c.oid = tg.tgrelid
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = p_schema
      AND c.relname = p_table
      AND c.relkind IN ('r', 'p')
      AND tg.tgname = 'rx_sync_trigger'
      AND tg.tgfoid = 'public.rx_log_change_trigger'::pg_catalog.regproc
  ) THEN
    RAISE EXCEPTION 'rx: existence probe only accepts rx sync tables: %.%', p_schema, p_table
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  v_array_type := public.rx_id_array_type(p_table, p_schema);

  -- 按 id 真实类型比较（走主键索引），返回调用方传入的原样元素
  EXECUTE pg_catalog.format(
    'SELECT pg_catalog.array_agg(p.raw)
       FROM ROWS FROM (pg_catalog.unnest($1), pg_catalog.unnest($1::%s)) AS p(raw, typed)
      WHERE EXISTS (SELECT 1 FROM %I.%I AS t WHERE t.id = p.typed)',
    v_array_type, p_schema, p_table
  ) INTO result USING p_ids;

  RETURN COALESCE(result, '{}'::text[]);
END;
$$;

/**
 * rx_check_rls - 检查指定业务表是否启用了 Row Level Security
 *
 * 视图没有自己的 RLS：普通视图以属主权限执行，有它 SELECT 权的人都能绕过底层表的 RLS；只有
 * security_invoker 视图沿用调用者的权限与 RLS。securityInvoker 按选项值解析（true / on / 1 都算），表恒为 false
 *
 * @param p_tables JSONB 数组，每个元素: {schema?, table}
 * @returns 每张表的存在性、RLS 状态与视图是否 security_invoker
 */
CREATE OR REPLACE FUNCTION public.rx_check_rls(
  p_tables jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  item jsonb;
  v_schema text;
  v_table text;
  v_exists boolean;
  v_rls_enabled boolean;
  v_rls_forced boolean;
  v_relation_kind text;
  v_security_invoker boolean;
  result jsonb := '[]'::jsonb;
BEGIN
  FOR item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_tables)
  LOOP
    v_schema := COALESCE(item->>'schema', 'public');
    v_table := item->>'table';

    IF v_schema !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
      RAISE EXCEPTION 'Invalid schema name: %', v_schema;
    END IF;

    IF v_table IS NULL OR v_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
      RAISE EXCEPTION 'Invalid table name: %', v_table;
    END IF;

    SELECT
      TRUE,
      c.relrowsecurity,
      c.relforcerowsecurity,
      CASE c.relkind
        WHEN 'r' THEN 'table'
        WHEN 'p' THEN 'partitioned_table'
        WHEN 'v' THEN 'view'
        ELSE c.relkind::text
      END,
      c.relkind = 'v' AND COALESCE(
        (SELECT option.option_value::boolean
         FROM pg_catalog.pg_options_to_table(c.reloptions) AS option
         WHERE option.option_name = 'security_invoker'),
        false
      )
    INTO v_exists, v_rls_enabled, v_rls_forced, v_relation_kind, v_security_invoker
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = v_schema
      AND c.relname = v_table
      AND c.relkind IN ('r', 'p', 'v');

    result := result || pg_catalog.jsonb_build_object(
      'schema', v_schema,
      'table', v_table,
      'exists', COALESCE(v_exists, false),
      'rlsEnabled', COALESCE(v_rls_enabled, false),
      'rlsForced', COALESCE(v_rls_forced, false),
      'relationKind', v_relation_kind,
      'securityInvoker', COALESCE(v_security_invoker, false)
    );

    v_exists := NULL;
    v_rls_enabled := NULL;
    v_rls_forced := NULL;
    v_relation_kind := NULL;
    v_security_invoker := NULL;
  END LOOP;

  RETURN result;
END;
$$;

/**
 * rx_assert_push_integrity - 推送载荷的日志与业务写配对校验（US-218 阶段 A）
 *
 * 只读四个载荷参数与系统目录，不碰任何业务表；rx_mutations 在业务写之前调用，失败时什么都没写。
 * 键 = (COALESCE(schema, 'public'), table, id 文本)；main 日志 = COALESCE(branchId, 'main') = 'main'。
 * 按序检查，报第一处违规（ERRCODE RX002，DETAIL 为 JSON {op, schema, table, entityId, reason}）：
 * 1. explicit_log_in_trigger_mode：p_skip_sync = false 却带了源变更，哪个分支的都算
 * 2. duplicate_write：同一键在 p_upserts ∪ p_updates ∪ p_deletes 出现多于一次
 * 3. unpaired_change：main 日志的键没有业务写
 * 4. unpaired_write：p_skip_sync = true 时业务写的键没有 main 日志
 * 5. op_mismatch：键的最后一条 main 日志为 DELETE ⇔ 键不在 p_deletes
 * 日志由服务端按表的登记写（US-250），所以还要看表本身，处理办法写在 HINT 里：
 * 6. unregistered_table：表没有登记同步；entity_mismatch：日志报的实体不是这张表登记的那个
 * 7. uppercase_id：新建的 uuid 编号带大写
 * 8. unknown_column：p_skip_sync = true 时写了表里没有的列，值还不为空（DETAIL 多一项 column）。空值忽略
 * 9. unknown_type：源变更的 type 不是 INSERT、UPDATE、DELETE，哪个分支的都算
 *
 * 授权给 anon / authenticated（见文末 GRANT）：rx_mutations 是 SECURITY INVOKER，以调用者身份调它，
 * 撤销客户端的 EXECUTE 会让所有推送失败。客户端直接调用它不获得任何额外能力——INVOKER、STABLE、
 * 只校验传入的参数、不读不写任何业务表。
 */
CREATE OR REPLACE FUNCTION public.rx_assert_push_integrity(
  p_upserts jsonb,
  p_deletes jsonb,
  p_changes jsonb,
  p_skip_sync boolean,
  p_updates jsonb
)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_violation record;
  v_message text;
  v_detail text;
  v_hint text;
BEGIN
  WITH writes AS (
    SELECT w.*, pg_catalog.row_number() OVER (ORDER BY w.arr, w.grp, w.elem) AS ord
    FROM (
      SELECT 1 AS arr, g.grp, e.elem, 'INSERT' AS op,
        COALESCE(g.value->>'schema', 'public') AS schema_name, g.value->>'table' AS table_name, e.value->>'id' AS entity_id
      FROM pg_catalog.jsonb_array_elements(p_upserts) WITH ORDINALITY AS g(value, grp),
        pg_catalog.jsonb_array_elements(g.value->'data') WITH ORDINALITY AS e(value, elem)
      UNION ALL
      SELECT 2, g.grp, e.elem, 'UPDATE',
        COALESCE(g.value->>'schema', 'public'), g.value->>'table', e.value->>'id'
      FROM pg_catalog.jsonb_array_elements(p_updates) WITH ORDINALITY AS g(value, grp),
        pg_catalog.jsonb_array_elements(g.value->'data') WITH ORDINALITY AS e(value, elem)
      UNION ALL
      SELECT 3, g.grp, e.elem, 'DELETE',
        COALESCE(g.value->>'schema', 'public'), g.value->>'table', e.value
      FROM pg_catalog.jsonb_array_elements(p_deletes) WITH ORDINALITY AS g(value, grp),
        pg_catalog.jsonb_array_elements_text(g.value->'ids') WITH ORDINALITY AS e(value, elem)
    ) AS w
  ),
  sources AS (
    SELECT c.ord, COALESCE(c.value->>'branchId', 'main') = 'main' AS main, c.value->>'type' AS op,
      c.value->>'namespace' AS namespace, c.value->>'entity' AS entity,
      COALESCE(c.value->>'schema', 'public') AS schema_name, c.value->>'table' AS table_name, c.value->>'entityId' AS entity_id
    FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS c(value, ord)
  ),
  logs AS (
    SELECT * FROM sources WHERE main
  ),
  last_logs AS (
    SELECT DISTINCT ON (schema_name, table_name, entity_id) *
    FROM logs
    ORDER BY schema_name, table_name, entity_id, ord DESC
  ),
  written_tables AS MATERIALIZED (
    SELECT schema_name, table_name, pg_catalog.to_regclass(pg_catalog.format('%I.%I', schema_name, table_name))::oid AS id
    FROM (SELECT DISTINCT schema_name, table_name FROM writes WHERE table_name IS NOT NULL) AS named
  ),
  -- 要写的表各有哪些列。先把表收成数组再查系统目录，才用得上索引；逐列去连，每次都把整个目录扫一遍
  held_columns AS MATERIALIZED (
    SELECT attrelid AS table_id, attname::text AS column_name, atttypid AS type_id
    FROM pg_catalog.pg_attribute
    WHERE attrelid = ANY (ARRAY(SELECT id FROM written_tables)) AND attnum > 0 AND NOT attisdropped
  ),
  registered AS (
    SELECT named.schema_name, named.table_name, synced.namespace, synced.entity
    FROM (SELECT DISTINCT schema_name, table_name FROM logs) AS named
    LEFT JOIN LATERAL public.rx_synced_entity(
      pg_catalog.to_regclass(pg_catalog.format('%I.%I', named.schema_name, named.table_name))::oid
    ) AS synced ON true
  ),
  sent_columns AS (
    SELECT COALESCE(g.value->>'schema', 'public') AS schema_name, g.value->>'table' AS table_name, part.key AS column_name,
      pg_catalog.min(g.op) AS op, pg_catalog.min(e.value->>'id') AS entity_id
    FROM (
      SELECT 'INSERT' AS op, value FROM pg_catalog.jsonb_array_elements(p_upserts)
      UNION ALL
      SELECT 'UPDATE', value FROM pg_catalog.jsonb_array_elements(p_updates)
    ) AS g, pg_catalog.jsonb_array_elements(g.value->'data') AS e(value), pg_catalog.jsonb_each(e.value) AS part
    WHERE p_skip_sync AND part.value <> 'null'::jsonb
    GROUP BY 1, 2, 3
  ),
  violations AS (
    SELECT 1 AS rule, s.ord, 'explicit_log_in_trigger_mode' AS reason, s.op, s.schema_name, s.table_name, s.entity_id,
      NULL::text AS column_name
    FROM sources AS s
    WHERE NOT p_skip_sync
    UNION ALL
    SELECT 2, d.ord, 'duplicate_write', d.op, d.schema_name, d.table_name, d.entity_id, NULL
    FROM (
      SELECT w.*, pg_catalog.row_number() OVER (PARTITION BY w.schema_name, w.table_name, w.entity_id ORDER BY w.ord) AS seen
      FROM writes AS w
    ) AS d
    WHERE d.seen = 2
    UNION ALL
    SELECT 3, l.ord, 'unpaired_change', l.op, l.schema_name, l.table_name, l.entity_id, NULL
    FROM logs AS l
    WHERE NOT EXISTS (
      SELECT 1 FROM writes AS w
      WHERE (w.schema_name, w.table_name, w.entity_id) = (l.schema_name, l.table_name, l.entity_id)
    )
    UNION ALL
    SELECT 4, w.ord, 'unpaired_write', w.op, w.schema_name, w.table_name, w.entity_id, NULL
    FROM writes AS w
    WHERE p_skip_sync AND NOT EXISTS (
      SELECT 1 FROM logs AS l
      WHERE (l.schema_name, l.table_name, l.entity_id) = (w.schema_name, w.table_name, w.entity_id)
    )
    UNION ALL
    SELECT 5, l.ord, 'op_mismatch', l.op, l.schema_name, l.table_name, l.entity_id, NULL
    FROM last_logs AS l
    WHERE (l.op = 'DELETE') <> EXISTS (
      SELECT 1 FROM writes AS w
      WHERE w.op = 'DELETE'
        AND (w.schema_name, w.table_name, w.entity_id) = (l.schema_name, l.table_name, l.entity_id)
    )
    UNION ALL
    SELECT 6, l.ord, CASE WHEN registered.entity IS NULL THEN 'unregistered_table' ELSE 'entity_mismatch' END,
      l.op, l.schema_name, l.table_name, l.entity_id, NULL
    FROM logs AS l
    JOIN registered USING (schema_name, table_name)
    WHERE (registered.namespace, registered.entity) IS DISTINCT FROM (l.namespace, l.entity)
    UNION ALL
    -- 库里存的是小写，设备按文字认记录：带大写的推上去之后，在设备上会变成另一条
    SELECT 7, l.ord, 'uppercase_id', l.op, l.schema_name, l.table_name, l.entity_id, NULL
    FROM logs AS l
    JOIN written_tables AS written USING (schema_name, table_name)
    WHERE l.op = 'INSERT' AND l.entity_id <> pg_catalog.lower(l.entity_id) AND EXISTS (
      SELECT 1 FROM held_columns AS held WHERE held.table_id = written.id AND held.column_name = 'id' AND held.type_id = 'uuid'::regtype
    )
    UNION ALL
    -- 写不进去的值，日志里也不会有，别的设备永远收不到
    SELECT 8, 0, 'unknown_column', sent.op, sent.schema_name, sent.table_name, sent.entity_id, sent.column_name
    FROM sent_columns AS sent
    JOIN written_tables AS written USING (schema_name, table_name)
    WHERE written.id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM held_columns AS held WHERE held.table_id = written.id AND held.column_name = sent.column_name
    )
    UNION ALL
    SELECT 9, s.ord, 'unknown_type', s.op, s.schema_name, s.table_name, s.entity_id, NULL
    FROM sources AS s
    WHERE COALESCE(s.op, '') NOT IN ('INSERT', 'UPDATE', 'DELETE')
  )
  SELECT * INTO v_violation
  FROM violations
  ORDER BY rule, ord, column_name
  LIMIT 1;

  IF v_violation.rule IS NULL THEN
    RETURN;
  END IF;

  v_message := pg_catalog.format(
    'rx: push integrity violation (%s): %I.%I%s id=%s',
    v_violation.reason, v_violation.schema_name, v_violation.table_name,
    '.' || pg_catalog.quote_ident(v_violation.column_name), v_violation.entity_id
  );
  v_detail := pg_catalog.jsonb_build_object(
    'op', v_violation.op, 'schema', v_violation.schema_name, 'table', v_violation.table_name,
    'entityId', v_violation.entity_id, 'reason', v_violation.reason
  ) || CASE WHEN v_violation.column_name IS NULL THEN '{}'::jsonb
    ELSE pg_catalog.jsonb_build_object('column', v_violation.column_name) END;
  v_hint := CASE v_violation.reason
    WHEN 'unregistered_table' THEN 'run the upgrade script generated from your entities: it registers the table for sync'
    WHEN 'unknown_column' THEN 'run the upgrade script generated from your entities: it adds the column; or stop sending it'
    WHEN 'entity_mismatch' THEN 'the table is registered as another entity, check its rx_enable_sync_for_table registration'
    WHEN 'uppercase_id' THEN 'uuid ids are stored in lower case: delete the record on the device and create it again'
  END;
  -- HINT 不能是 NULL，没有的就不带
  IF v_hint IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'RX002', MESSAGE = v_message, DETAIL = v_detail;
  END IF;
  RAISE EXCEPTION USING ERRCODE = 'RX002', MESSAGE = v_message, DETAIL = v_detail, HINT = v_hint;
END;
$$;

/**
 * rx_mutations_apply_group - 对一组同表同操作的实体执行业务写（US-218 阶段 B）
 *
 * INSERT / UPDATE 直接委托 rx_batch_upsert / rx_batch_update（后者已自带零行时
 * denied(42501) / gone(RX001) 判定，调用方不需要重复）；DELETE 由本函数自己做零行判定，
 * 因为 rx_batch_delete 只是裸批量 DELETE，不区分「被拒绝」与「已不存在」。
 * 返回统一形状 {upserted, updated, deleted}，不适用的字段留空 / 0，调用方不用按 op 分支取值。
 *
 * @param p_op 'INSERT' | 'UPDATE' | 'DELETE'
 * @param p_schema schema 名称
 * @param p_table 表名
 * @param p_items INSERT/UPDATE 为 {id, ...}[]；DELETE 为 id 文本的 jsonb 数组
 * @param p_skip_sync 是否跳过同步触发器（决定 DELETE 零行要不要做 denied/gone 判定）
 * @returns {upserted: jsonb[], updated: int, deleted: int}
 */
CREATE OR REPLACE FUNCTION public.rx_mutations_apply_group(
  p_op text,
  p_schema text,
  p_table text,
  p_items jsonb,
  p_skip_sync boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_upserted jsonb := '[]'::jsonb;
  v_updated int := 0;
  v_deleted int := 0;
  v_ids_array text[];
  v_deleted_rows int;
  v_denied_ids text[];
BEGIN
  IF p_op = 'INSERT' THEN
    v_upserted := public.rx_batch_upsert(p_table, p_schema, p_items);
  ELSIF p_op = 'UPDATE' THEN
    IF p_skip_sync THEN
      v_updated := public.rx_batch_update(p_table, p_schema, p_items);
    ELSE
      v_upserted := public.rx_batch_update_rows(p_table, p_schema, p_items);
      v_updated := pg_catalog.jsonb_array_length(v_upserted);
    END IF;
  ELSE
    SELECT pg_catalog.array_agg(value) INTO v_ids_array
    FROM pg_catalog.jsonb_array_elements_text(p_items) AS ids(value);

    v_deleted_rows := public.rx_batch_delete(p_table, p_schema, v_ids_array);
    v_deleted := v_deleted_rows;

    -- 推送路径：少删的行若对探针仍存在，就是被行级权限拒绝，不能当成功（US-218 AC#1、AC#2）；
    -- 已不存在的行按幂等成功处理。直写路径零行删除不触发日志触发器，不需要判定——也因此直写删除
    -- 不存在或被 RLS 滤掉的行静默成功，与直写 UPDATE 的 42501 / RX001 不对称；这是 US-218 起的既有语义，
    -- 要改须连同 mutations() 的删除返回值一起定，不在 UPDATE 语义修复（US-223）里顺带收紧
    IF p_skip_sync AND v_deleted_rows < pg_catalog.cardinality(v_ids_array) THEN
      v_denied_ids := public.rx_existing_ids(p_table, p_schema, v_ids_array);
      IF pg_catalog.cardinality(v_denied_ids) > 0 THEN
        RAISE EXCEPTION USING
          ERRCODE = 'insufficient_privilege',
          MESSAGE = pg_catalog.format('rx: DELETE denied by row-level security: %I.%I id=%s', p_schema, p_table, v_denied_ids[1]),
          DETAIL = pg_catalog.jsonb_build_object(
            'op', 'DELETE', 'schema', p_schema, 'table', p_table,
            'entityId', v_denied_ids[1], 'reason', 'denied'
          )::text;
      END IF;
    END IF;
  END IF;

  RETURN pg_catalog.jsonb_build_object('upserted', v_upserted, 'updated', v_updated, 'deleted', v_deleted);
END;
$$;

/**
 * rx_mutations_depends_on - 从外键违例解析 dependsOn（US-218 阶段 B FR-022 / T053）
 *
 * 单列外键（conkey 长度为 1）→ 用子行该列的值与父表 schema/table 给出
 * {schema, table, entityId}；多列外键，或子行载荷里没有该列（例如删除被引用行时
 * 子表侧的载荷只是被删父行的 id、没有任何列名）→ 退化为 {constraint}。
 *
 * @param p_schema 子表 schema
 * @param p_table 子表名
 * @param p_constraint 触发 23503 的外键约束名（GET STACKED DIAGNOSTICS CONSTRAINT_NAME）
 * @param p_item 子行本次写入的 jsonb 载荷（INSERT/UPDATE 为对象；DELETE 为被删 id 的标量）
 * @returns {schema, table, entityId} 或 {constraint}
 */
CREATE OR REPLACE FUNCTION public.rx_mutations_depends_on(
  p_schema text,
  p_table text,
  p_constraint text,
  p_item jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_conkey smallint[];
  v_confrelid pg_catalog.oid;
  v_column_name text;
  v_parent_schema text;
  v_parent_table text;
  v_entity_id text;
BEGIN
  SELECT con.conkey, con.confrelid
  INTO v_conkey, v_confrelid
  FROM pg_catalog.pg_constraint AS con
  WHERE con.conrelid = pg_catalog.format('%I.%I', p_schema, p_table)::pg_catalog.regclass
    AND con.conname = p_constraint
    AND con.contype = 'f';

  IF v_conkey IS NULL OR pg_catalog.array_length(v_conkey, 1) != 1 THEN
    RETURN pg_catalog.jsonb_build_object('constraint', p_constraint);
  END IF;

  SELECT att.attname INTO v_column_name
  FROM pg_catalog.pg_attribute AS att
  WHERE att.attrelid = pg_catalog.format('%I.%I', p_schema, p_table)::pg_catalog.regclass
    AND att.attnum = v_conkey[1];

  v_entity_id := p_item->>v_column_name;
  IF v_entity_id IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('constraint', p_constraint);
  END IF;

  SELECT ns.nspname, cls.relname
  INTO v_parent_schema, v_parent_table
  FROM pg_catalog.pg_class AS cls
  JOIN pg_catalog.pg_namespace AS ns ON ns.oid = cls.relnamespace
  WHERE cls.oid = v_confrelid;

  RETURN pg_catalog.jsonb_build_object('schema', v_parent_schema, 'table', v_parent_table, 'entityId', v_entity_id);
END;
$$;

/**
 * rx_mutations_replay_group - 组失败后逐实体各自子事务重放（US-218 阶段 B）
 *
 * rx_mutations 在 p_receipts = true、整组子事务因可归类错误回滚后调用。每个实体单独
 * 一个子事务调 rx_mutations_apply_group：42501 → denied、RX001 → gone、
 * 23503 → dependency（并解析 dependsOn）；23505 与 23P01 不是拒绝，记成 waiting 交给 rx_mutations_apply_groups 往后放；
 * 其他错误原样上抛，让整轮失败。
 * 单独成函数是为了让 rx_mutations 的嵌套保持在 3 层以内。
 *
 * @param p_op 'INSERT' | 'UPDATE' | 'DELETE'
 * @param p_schema schema 名称
 * @param p_table 表名
 * @param p_items 同 rx_mutations_apply_group
 * @param p_skip_sync 同 rx_mutations_apply_group
 * @returns {upserted, updated, deleted, entities}；entities 以 rx_mutations 内部的实体键
 *          jsonb_build_array(schema, table, entityId)::text 为键，值为
 *          {status: 'applied'}、{status: 'rejected', code, reason, message, dependsOn?} 或
 *          {status: 'waiting', code: '23505' | '23P01', message}；没写进去的另带 detail 与 constraint，不进回执
 */
CREATE OR REPLACE FUNCTION public.rx_mutations_replay_group(
  p_op text,
  p_schema text,
  p_table text,
  p_items jsonb,
  p_skip_sync boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_upserted jsonb := '[]'::jsonb;
  v_updated int := 0;
  v_deleted int := 0;
  v_entities jsonb := '{}'::jsonb;
  v_item jsonb;
  v_entity_id text;
  v_result jsonb;
  v_outcome jsonb;
  v_message text;
  v_constraint text;
  v_detail text;
BEGIN
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items) AS t(value)
  LOOP
    v_entity_id := CASE WHEN p_op = 'DELETE' THEN v_item #>> '{}' ELSE v_item->>'id' END;
    v_outcome := '{"status": "applied"}'::jsonb;

    BEGIN
      v_result := public.rx_mutations_apply_group(
        p_op, p_schema, p_table, pg_catalog.jsonb_build_array(v_item), p_skip_sync
      );
      v_upserted := v_upserted || (v_result->'upserted');
      v_updated := v_updated + (v_result->>'updated')::int;
      v_deleted := v_deleted + (v_result->>'deleted')::int;
    EXCEPTION
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_constraint = CONSTRAINT_NAME, v_detail = PG_EXCEPTION_DETAIL;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', '42501', 'reason', 'denied', 'message', v_message
        );
      WHEN SQLSTATE 'RX001' THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_constraint = CONSTRAINT_NAME, v_detail = PG_EXCEPTION_DETAIL;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', 'RX001', 'reason', 'gone', 'message', v_message
        );
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_constraint = CONSTRAINT_NAME, v_detail = PG_EXCEPTION_DETAIL;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', '23503', 'reason', 'dependency', 'message', v_message,
          'dependsOn', public.rx_mutations_depends_on(p_schema, p_table, v_constraint, v_item)
        );
      WHEN unique_violation OR exclusion_violation THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_constraint = CONSTRAINT_NAME, v_detail = PG_EXCEPTION_DETAIL;
        v_outcome := pg_catalog.jsonb_build_object('status', 'waiting', 'code', SQLSTATE, 'message', v_message);
    END;
    IF v_outcome->>'status' != 'applied' THEN
      v_outcome := v_outcome || pg_catalog.jsonb_build_object('detail', v_detail, 'constraint', v_constraint);
    END IF;

    v_entities := v_entities || pg_catalog.jsonb_build_object(
      pg_catalog.jsonb_build_array(p_schema, p_table, v_entity_id)::text, v_outcome
    );
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'upserted', v_upserted, 'updated', v_updated, 'deleted', v_deleted, 'entities', v_entities
  );
END;
$$;

-- 推送的日志改由 rx_finish_push 写（US-250），原来的写入口去掉
DROP FUNCTION IF EXISTS public.rx_insert_changes(jsonb);

-- ============================================
-- 推送的回执与收尾（US-250）
-- ============================================
-- 源变更的指纹：设备上的编号之外，再认是哪条记录、哪个分支、什么时候改的，重发时都不变。
-- 时间按毫秒取，跟 rx_change 里存的一致，升级时才能从旧日志补出同样的回执。
-- 事务号与类型不算：应用中途升级到 0.0.31 重发时会多出事务号，旧日志里记的类型也不一定和当初推的一样。
CREATE OR REPLACE FUNCTION public.rx_change_fingerprint(
  p_namespace text, p_entity text, p_entity_id text, p_branch_id text, p_created_at timestamptz
)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_catalog.md5(pg_catalog.jsonb_build_array(
    p_namespace, p_entity, p_entity_id, COALESCE(p_branch_id, 'main'),
    pg_catalog.round(EXTRACT(EPOCH FROM p_created_at) * 1000)
  )::text)::uuid
$$;

-- 一条源变更的指纹。手写载荷没带编辑时间的，客户端编号、类型、内容都一样才算同一条；
-- 连客户端编号也没有的没有指纹：认不出是不是重推，每次都照写，不留回执
CREATE OR REPLACE FUNCTION public.rx_change_fingerprint(p_change jsonb)
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_change->>'createdAt' IS NOT NULL THEN public.rx_change_fingerprint(
      p_change->>'namespace', p_change->>'entity', p_change->>'entityId', p_change->>'branchId', (p_change->>'createdAt')::timestamptz
    )
    WHEN p_change->>'clientId' IS NOT NULL THEN pg_catalog.md5(pg_catalog.jsonb_build_array(
      p_change->'namespace', p_change->'entity', p_change->'entityId', COALESCE(p_change->>'branchId', 'main'),
      p_change->'clientId', p_change->'type', p_change->'patch'
    )::text)::uuid
  END
$$;

-- 推送记在谁名下：登录账号；没有账号的服务端角色记角色名
CREATE OR REPLACE FUNCTION public.rx_push_owner()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(auth.uid()::text, 'role:' || COALESCE(auth.role(), session_user::text))
$$;

/**
 * rx_known_changes - 这批源变更里哪些已经推过（US-250，由 rx_mutations 调用）
 *
 * SECURITY DEFINER：回执表对客户端不开放。只看调用者自己名下的回执，以及升级时从旧日志补的、查不到归谁的那些。
 * 先按（账号，客户端编号）拿事务级锁：同一台设备重推时等仍在跑的上一次结束，不会两份同时往下写。重推的那批不一定一样
 * （设备在这中间可能又改过），所以不按内容认。日志表先锁上（不挡别的推送）：清空它的人也是先锁它、再清回执，次序反了会死锁。
 *
 * @param p_changes 源变更（按推送顺序）
 * @returns {"<序号>": 日志号}，序号从 1 起
 */
CREATE OR REPLACE FUNCTION public.rx_known_changes(p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_owner text := public.rx_push_owner();
  v_known jsonb;
BEGIN
  LOCK TABLE public.rx_change IN ACCESS SHARE MODE;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx_push:' || v_owner), client.lock)
  FROM (
    SELECT DISTINCT pg_catalog.hashtext(COALESCE(change->>'clientId', '')) AS lock
    FROM pg_catalog.jsonb_array_elements(p_changes) AS source(change)
    ORDER BY 1
  ) AS client;
  SELECT COALESCE(pg_catalog.jsonb_object_agg(source.ord, receipt."changeId"), '{}'::jsonb)
  INTO v_known
  FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS source(change, ord)
  JOIN public.rx_push_receipt AS receipt
    ON receipt."ownerId" IN (v_owner, '')
   AND receipt."localId" = (source.change->>'localId')::integer
   AND receipt.fingerprint = public.rx_change_fingerprint(source.change);
  RETURN v_known;
END;
$$;

/**
 * rx_unsent_groups - 同一条记录的修改里，有的上次已经收过（设备没等到答复）、有的没收过：只留没收过的那几列（US-250，内部函数）
 *
 * 设备重推时给的是合并好的整份修改，照写就把别人在这中间改过的列盖回旧值。
 * 上次已经收过它的新建、这次只剩修改的，按修改写：记录后来被别人删了，就报「已经不在」，不会重新建出来。
 *
 * @param p_groups rx_mutations 固化的组 [{schema, table, op, items}]
 * @param p_changes 源变更（按推送顺序）
 * @param p_known rx_known_changes 的结果
 * @returns 同样形状的组，仍按新建、修改、删除的先后
 */
CREATE OR REPLACE FUNCTION public.rx_unsent_groups(p_groups jsonb, p_changes jsonb, p_known jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
  WITH source AS (
    SELECT pg_catalog.jsonb_build_array(COALESCE(change.value->>'schema', 'public'), change.value->>'table', change.value->>'entityId')::text AS key,
           p_known ? change.ord::text AS known, change.value->>'type' = 'INSERT' AS created,
           CASE pg_catalog.jsonb_typeof(change.value->'patch') WHEN 'object' THEN change.value->'patch' ELSE '{}' END AS patch
    FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS change(value, ord)
    WHERE COALESCE(change.value->>'branchId', 'main') = 'main'
  ), partly AS (
    SELECT key, (
             SELECT pg_catalog.jsonb_object_agg(part.key, true)
             FROM pg_catalog.unnest(pg_catalog.array_agg(source.patch) FILTER (WHERE NOT known)) AS fresh(patch)
             CROSS JOIN LATERAL pg_catalog.jsonb_object_keys(fresh.patch) AS part(key)
           ) AS columns
    FROM source
    GROUP BY key
    HAVING pg_catalog.bool_or(known) AND NOT pg_catalog.bool_and(known)
       AND NOT COALESCE(pg_catalog.bool_or(created) FILTER (WHERE NOT known), false)
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('schema', shaped.schema, 'table', shaped.table, 'op', shaped.op, 'items', shaped.items)
    ORDER BY CASE shaped.op WHEN 'INSERT' THEN 1 WHEN 'UPDATE' THEN 2 ELSE 3 END, shaped.ord
  ), '[]'::jsonb)
  FROM (
    SELECT grp.ord, grp.value->>'schema' AS schema, grp.value->>'table' AS table,
           CASE WHEN partly.key IS NULL THEN grp.value->>'op' ELSE 'UPDATE' END AS op,
           pg_catalog.jsonb_agg(CASE WHEN partly.key IS NULL THEN item.value ELSE (
             SELECT pg_catalog.jsonb_object_agg(part.key, part.value) FROM pg_catalog.jsonb_each(item.value) AS part
             WHERE part.key IN ('id', 'updatedAt', 'updatedBy') OR partly.columns ? part.key
           ) END ORDER BY item.ord) AS items
    FROM pg_catalog.jsonb_array_elements(p_groups) WITH ORDINALITY AS grp(value, ord)
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(grp.value->'items') WITH ORDINALITY AS item(value, ord)
    LEFT JOIN partly ON grp.value->>'op' <> 'DELETE'
      AND partly.key = pg_catalog.jsonb_build_array(grp.value->>'schema', grp.value->>'table', item.value->>'id')::text
    GROUP BY 1, 2, 3, 4
  ) AS shaped
$$;

/**
 * rx_push_requests - 把推送要写的行整理成一张表（US-250，内部函数，只由 rx_finish_push 调用）
 *
 * 编号按 id 列的类型跟行变化里的编号比，不比文本（大写的 UUID、写成 1 的 1.00）；没有行变化的按类型读一遍再转回文本。
 *
 * @param p_groups rx_mutations 固化的组
 * @param p_entities 每个实体的最终状态
 * @returns [{key, tableId, entityId, op, values, status, removed}]；被拒的只留删除：它可能随后被同批的父行级联删掉，那时 removed 为真
 */
CREATE OR REPLACE FUNCTION public.rx_push_requests(p_groups jsonb, p_entities jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = off -- 收集表没有统计信息，规划器会当它只有一行，选成两两相比
AS $$
DECLARE
  v_group record;
  v_relation regclass;
  v_rows jsonb;
  v_result jsonb := '[]'::jsonb;
BEGIN
  FOR v_group IN
    SELECT value->>'schema' AS schema_name, value->>'table' AS table_name, value->>'op' AS op, value->'items' AS items
    FROM pg_catalog.jsonb_array_elements(p_groups)
  LOOP
    v_relation := pg_catalog.format('%I.%I', v_group.schema_name, v_group.table_name)::regclass;
    EXECUTE pg_catalog.format($query$
      SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'key', request.key, 'tableId', $2, 'entityId', COALESCE(moved."entityId", pg_catalog.to_jsonb(request.id::%1$s) #>> '{}'),
        'op', $3, 'values', request.item, 'status', $6->request.key->>'status', 'removed', moved.removed
      )), '[]'::jsonb)
      FROM (
        SELECT CASE WHEN $3 <> 'DELETE' THEN value END AS item, shaped.id, pg_catalog.jsonb_build_array($4, $5, shaped.id)::text AS key
        FROM pg_catalog.jsonb_array_elements($1)
        CROSS JOIN LATERAL (SELECT CASE WHEN $3 = 'DELETE' THEN value #>> '{}' ELSE value->>'id' END AS id) AS shaped
      ) AS request
      LEFT JOIN (
        SELECT "entityId", "entityId"::%1$s AS id, pg_catalog.bool_or("afterData" IS NULL) AS removed
        FROM public.rx_change_pending WHERE "txId" = pg_catalog.pg_current_xact_id() AND "tableId" = $2
        GROUP BY "entityId"
      ) AS moved ON moved.id = request.id::%1$s
      WHERE $3 = 'DELETE' OR $6->request.key->>'status' = 'applied'
    $query$, (
      SELECT pg_catalog.format_type(atttypid, atttypmod) FROM pg_catalog.pg_attribute
      WHERE attrelid = v_relation AND attname = 'id' AND NOT attisdropped
    ))
    INTO v_rows
    USING v_group.items, COALESCE(pg_catalog.pg_partition_root(v_relation), v_relation)::oid, v_group.op,
          v_group.schema_name, v_group.table_name, p_entities;
    v_result := v_result || v_rows;
  END LOOP;
  RETURN v_result;
END;
$$;

/**
 * rx_finish_push - 推送收尾：写日志与历史，给每条源变更一个回执（US-250，内部函数）
 *
 * SECURITY DEFINER：生产权限脚本撤销了客户端对日志表的写权限，回执表与收集表对客户端也不开放。
 * 只接受 rx_mutations 的调用：调用前它把事务级设置 rx.finish_push 置为 'on'，本函数入口校验后立刻消费；
 * 客户端直接调用时设置不是 'on'，抛 42501（PostgREST 不暴露 pg_catalog.set_config，客户端无法预置）。
 *
 * 日志内容全部取自收集到的行变化；载荷只用来说明编号、事务号、编辑时间与这次想改哪些列。
 *
 * @param p_changes 源变更（按推送顺序；非 main 的已补上前后快照）
 * @param p_known rx_known_changes 的结果
 * @param p_groups rx_mutations 固化的组
 * @param p_entities 每个实体的最终状态
 * @param p_receipts 客户端要不要逐实体回执：要，没留下来的写入就报被拒；不要，照样算推过
 * @returns {changes: 新写的日志条数, max_change_id, change_id_mapping: [{localId, remoteId}],
 *   removed: [随同批父行一起删掉的那些被拒删除的键], dropped: [没留下来的写入的键]}
 */
CREATE OR REPLACE FUNCTION public.rx_finish_push(
  p_changes jsonb, p_known jsonb, p_groups jsonb, p_entities jsonb, p_receipts boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = off -- 收集表没有统计信息，规划器会当它只有一行，选成两两相比
AS $$
DECLARE
  v_owner text := public.rx_push_owner();
  v_clients text[];
  v_sources jsonb;
  v_requests jsonb;
  v_branch jsonb;
  v_push jsonb;
  v_dropped jsonb;
  v_logs jsonb;
  v_result jsonb;
BEGIN
  IF pg_catalog.current_setting('rx.finish_push', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION USING
      ERRCODE = 'insufficient_privilege',
      MESSAGE = 'rx: rx_finish_push may only be called by rx_mutations';
  END IF;
  PERFORM pg_catalog.set_config('rx.finish_push', '', true);

  v_requests := public.rx_push_requests(p_groups, p_entities);

  -- 客户端编号按账号分开记：编号归第一个用它推送的账号，日志里只写推送账号自己名下的。
  -- 只记写成了的，删除被拒、却随父行一起没了的也算：全部被拒的推送什么都不留下，反复推也撑不大这张表
  INSERT INTO public.rx_push_client ("clientId", "ownerId")
  SELECT DISTINCT source.change->>'clientId', v_owner
  FROM (
    SELECT change, pg_catalog.jsonb_build_array(COALESCE(change->>'schema', 'public'), change->>'table', change->>'entityId')::text AS key
    FROM pg_catalog.jsonb_array_elements(p_changes) AS element(change)
  ) AS source
  WHERE source.change->>'clientId' IS NOT NULL AND (
    COALESCE(source.change->>'branchId', 'main') <> 'main' OR p_entities->source.key->>'status' = 'applied'
    OR source.key IN (SELECT value->>'key' FROM pg_catalog.jsonb_array_elements(v_requests) WHERE (value->>'removed')::boolean)
  )
  ORDER BY 1
  ON CONFLICT ("clientId") DO NOTHING;
  v_clients := ARRAY(
    SELECT "clientId" FROM public.rx_push_client
    WHERE "ownerId" = v_owner AND "clientId" = ANY(ARRAY(
      SELECT DISTINCT change->>'clientId' FROM pg_catalog.jsonb_array_elements(p_changes) AS source(change)
    ))
  );

  -- 还没推过的源变更
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'ord', source.ord, 'main', COALESCE(source.change->>'branchId', 'main') = 'main',
    'key', pg_catalog.jsonb_build_array(COALESCE(source.change->>'schema', 'public'), source.change->>'table', source.change->>'entityId')::text,
    'type', source.change->'type', 'entityId', source.change->'entityId',
    'clientId', CASE WHEN source.change->>'clientId' = ANY(v_clients) THEN source.change->>'clientId' END,
    'localId', source.change->'localId', 'transactionId', source.change->'transactionId', 'createdAt', source.change->'createdAt',
    'fingerprint', public.rx_change_fingerprint(source.change)
  ) ORDER BY source.ord), '[]'::jsonb)
  INTO v_sources
  FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS source(change, ord)
  WHERE NOT p_known ? source.ord::text;

  v_branch := public.rx_insert_branch_changes(p_changes, v_sources);

  -- 每个实体带上它的编辑时间、事务号、最早那条源变更的编号、每一列最后一次改的时间，
  -- 与推送方改之前看到的值（每列取最早的一次）
  SELECT COALESCE(pg_catalog.jsonb_agg(request.value || pg_catalog.jsonb_build_object(
      'clientId', source."clientId", 'localId', source."localId", 'transactionId', source."transactionId", 'createdAt', source."createdAt",
      'times', edited.times, 'believed', CASE WHEN source.first_type <> 'INSERT' THEN COALESCE(seen.data, '{}'::jsonb) END,
      -- 设备改它的次序：新建的取新建那一步（指着它的都在后面），别的取最后一步（要用的都齐了）
      'place', CASE WHEN source.first_type = 'INSERT' THEN source.first_ord ELSE source.last_ord END
    )), '[]'::jsonb),
    pg_catalog.jsonb_build_object(
      -- 数据库顺带新增的行：编辑时间取这批里最晚的。顺带改的行，事务号只在整批同属一个事务时写（US-226）
      'createdAt', pg_catalog.max(source."createdAt"),
      'transactionId', CASE WHEN pg_catalog.bool_and(source.single) AND pg_catalog.count(DISTINCT source."transactionId") = 1
        THEN pg_catalog.min(source."transactionId") END
    )
  INTO v_requests, v_push
  FROM pg_catalog.jsonb_array_elements(v_requests) AS request(value)
  JOIN (
    SELECT key, (pg_catalog.array_agg("clientId" ORDER BY "localId"))[1] AS "clientId", pg_catalog.min("localId") AS "localId",
           pg_catalog.max("createdAt") AS "createdAt", (pg_catalog.array_agg("transactionId" ORDER BY ord DESC))[1] AS "transactionId",
           pg_catalog.count(*) = pg_catalog.count("transactionId") AND pg_catalog.count(DISTINCT "transactionId") = 1 AS single,
           (pg_catalog.array_agg(type ORDER BY ord))[1] AS first_type, pg_catalog.min(ord) AS first_ord, pg_catalog.max(ord) AS last_ord
    FROM pg_catalog.jsonb_to_recordset(v_sources) AS source(
      ord integer, main boolean, key text, type text, "clientId" text, "localId" integer, "transactionId" text, "createdAt" timestamptz
    )
    WHERE main
    GROUP BY key
  ) AS source ON source.key = request.value->>'key'
  LEFT JOIN (
    SELECT source.key, pg_catalog.jsonb_object_agg(old.key, old.value ORDER BY source.ord DESC) AS data
    FROM pg_catalog.jsonb_to_recordset(v_sources) AS source(ord integer, main boolean, key text)
    JOIN pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS change(value, ord) ON change.ord = source.ord
    CROSS JOIN LATERAL pg_catalog.jsonb_each(
      CASE WHEN pg_catalog.jsonb_typeof(change.value->'inversePatch') = 'object' THEN change.value->'inversePatch' END
    ) AS old
    WHERE source.main
    GROUP BY source.key
  ) AS seen ON seen.key = request.value->>'key'
  LEFT JOIN (
    -- 只改过一次的不用列：每一列都是那一次改的
    SELECT part.key, pg_catalog.jsonb_object_agg(part.name, public.rx_edit_time(part.at)) AS times
    FROM (
      SELECT source.key, changed.name, pg_catalog.max(COALESCE(source."createdAt", pg_catalog.now())) AS at
      FROM (
        SELECT ord, key, "createdAt", pg_catalog.count(*) OVER (PARTITION BY key) AS steps
        FROM pg_catalog.jsonb_to_recordset(v_sources) AS recorded(ord integer, main boolean, key text, "createdAt" timestamptz)
        WHERE main
      ) AS source
      JOIN pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS change(value, ord) ON change.ord = source.ord
      CROSS JOIN LATERAL pg_catalog.jsonb_object_keys(
        CASE WHEN pg_catalog.jsonb_typeof(change.value->'patch') = 'object' THEN change.value->'patch' END
      ) AS changed(name)
      WHERE source.steps > 1
      GROUP BY source.key, changed.name
    ) AS part
    GROUP BY part.key
  ) AS edited ON edited.key = request.value->>'key';

  PERFORM public.rx_merge_pending_changes();
  v_dropped := public.rx_compare_pushed_rows(v_requests);
  v_dropped := CASE WHEN p_receipts THEN v_dropped ELSE '[]'::jsonb END;
  v_logs := public.rx_write_changes(v_push);

  WITH request AS (
    SELECT * FROM pg_catalog.jsonb_to_recordset(v_requests) AS r(key text, "tableId" oid, "entityId" text, status text)
  ), log AS (
    SELECT * FROM pg_catalog.jsonb_to_recordset(v_logs) AS l("tableId" oid, "entityId" text, type text, "changeId" integer)
  ), settled AS (
    -- 写成了却没有日志的（没有实际变化）合用一个空号：不借别人那条日志的号，否则推送的设备会把它当成自己推过的跳过。
    -- 被拒的删除只有真的随父行没了才算成功
    SELECT request.key, request.status <> 'applied' AS removed,
           COALESCE(log."changeId", (SELECT pg_catalog.nextval('public.rx_change_id_seq')::integer)) AS "changeId"
    FROM request
    LEFT JOIN log ON log."tableId"::text || ':' || log."entityId" = request."tableId"::text || ':' || request."entityId"
    WHERE (request.status = 'applied' OR log.type = 'DELETE') AND NOT v_dropped ? request.key
  ), acknowledged AS (
    SELECT source.ord, CASE WHEN source.main THEN source.key END AS key, source."localId", source.fingerprint, source.type, source."entityId",
           COALESCE(settled."changeId", (v_branch->>source.ord::text)::integer) AS "changeId"
    FROM pg_catalog.jsonb_to_recordset(v_sources) AS source(
      ord integer, main boolean, key text, "localId" integer, fingerprint uuid, type text, "entityId" text
    )
    LEFT JOIN settled ON source.main AND settled.key = source.key
    WHERE source."localId" IS NOT NULL
  ), receipts AS (
    INSERT INTO public.rx_push_receipt ("ownerId", "localId", fingerprint, "changeId", type, "entityId")
    SELECT v_owner, "localId", fingerprint, "changeId", type, "entityId" FROM acknowledged
    WHERE "changeId" IS NOT NULL AND fingerprint IS NOT NULL
    ON CONFLICT ("ownerId", "localId", fingerprint) DO NOTHING
  ), mapping AS (
    SELECT ord, "localId", "changeId" FROM acknowledged WHERE "changeId" IS NOT NULL
    UNION ALL
    SELECT source.ord, (source.change->>'localId')::integer, (p_known->>source.ord::text)::integer
    FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS source(change, ord)
    WHERE p_known ? source.ord::text
      -- 客户端按记录处理答复，一条记录要么全算推过、要么全算被拒：没推过的那部分被拒，推过的也不列
      AND NOT (COALESCE(source.change->>'branchId', 'main') = 'main' AND EXISTS (
        SELECT 1 FROM acknowledged AS rest
        WHERE rest."changeId" IS NULL AND rest.key = pg_catalog.jsonb_build_array(
          COALESCE(source.change->>'schema', 'public'), source.change->>'table', source.change->>'entityId'
        )::text
      ))
  )
  SELECT pg_catalog.jsonb_build_object(
    'changes', pg_catalog.jsonb_array_length(v_logs) + (SELECT pg_catalog.count(*) FROM pg_catalog.jsonb_object_keys(v_branch)),
    'max_change_id', GREATEST((SELECT pg_catalog.max("changeId") FROM mapping), (SELECT pg_catalog.max("changeId") FROM log)),
    'change_id_mapping', COALESCE((
      SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('localId', "localId", 'remoteId', "changeId") ORDER BY ord) FROM mapping
    ), '[]'::jsonb),
    'removed', COALESCE((SELECT pg_catalog.jsonb_agg(key) FROM settled WHERE removed), '[]'::jsonb), 'dropped', v_dropped
  )
  INTO v_result;
  RETURN v_result;
END;
$$;

/**
 * rx_branch_snapshots - 给非 main 的源变更补上前后快照（以调用者身份读业务行），main 的原样返回（内部函数，由 rx_mutations 调用）
 *
 * 分支推送没有业务写，快照由调用者看得到的行加上它自己给的内容拼出来（US-218）。必须是 SECURITY INVOKER：
 * 以属主身份读，调用者看不见的行在不在、在谁的区，会从报错里漏出来。
 *
 * @param p_changes 源变更（按推送顺序）
 * @returns 同样的数组，非 main 的多出 beforeData 与 afterData
 */
CREATE OR REPLACE FUNCTION public.rx_branch_snapshots(p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_change jsonb;
  v_result jsonb[] := '{}';
  v_states jsonb := '{}'::jsonb;
  v_repeated jsonb;
  v_key text;
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(p_changes) AS source(change) WHERE COALESCE(change->>'branchId', 'main') <> 'main'
  ) THEN
    RETURN p_changes;
  END IF;
  -- 只有改过不止一次的记录才要记住上一步的样子：全记的话，每一条都要重写整个对象，条数一多就慢得不成比例
  SELECT COALESCE(pg_catalog.jsonb_object_agg(key, true), '{}'::jsonb) INTO v_repeated
  FROM (
    SELECT pg_catalog.jsonb_build_array(change->>'namespace', change->>'entity', change->>'entityId')::text AS key
    FROM pg_catalog.jsonb_array_elements(p_changes) AS source(change)
    GROUP BY 1
    HAVING pg_catalog.count(*) > 1
  ) AS counted;

  FOR v_change IN SELECT value FROM pg_catalog.jsonb_array_elements(p_changes)
  LOOP
    IF COALESCE(v_change->>'branchId', 'main') <> 'main' THEN
      v_key := pg_catalog.jsonb_build_array(v_change->>'namespace', v_change->>'entity', v_change->>'entityId')::text;
      v_before := NULL;
      IF v_states ? v_key THEN
        v_before := NULLIF(v_states->v_key, 'null'::jsonb);
      ELSIF v_change->>'table' IS NOT NULL THEN
        EXECUTE pg_catalog.format(
          'SELECT public.rx_mark_utc(pg_catalog.to_jsonb(source.*), public.rx_time_columns(source.tableoid))
           FROM %I.%I AS source WHERE source.id::text = $1 LIMIT 1',
          COALESCE(v_change->>'schema', 'public'), v_change->>'table'
        ) INTO v_before USING v_change->>'entityId';
      END IF;
      CASE v_change->>'type'
        WHEN 'INSERT' THEN
          v_after := COALESCE(NULLIF(v_change->'patch', 'null'::jsonb), '{}'::jsonb);
        WHEN 'UPDATE' THEN
          v_before := COALESCE(v_before, NULLIF(v_change->'inversePatch', 'null'::jsonb));
          v_after := COALESCE(v_before, '{}'::jsonb) || COALESCE(NULLIF(v_change->'patch', 'null'::jsonb), '{}'::jsonb);
        WHEN 'DELETE' THEN
          v_before := COALESCE(v_before, NULLIF(v_change->'inversePatch', 'null'::jsonb));
          v_after := NULL;
        ELSE
          RAISE EXCEPTION 'Unsupported rx change type: %', v_change->>'type';
      END CASE;
      IF v_repeated ? v_key THEN
        v_states := v_states || pg_catalog.jsonb_build_object(v_key, v_after);
      END IF;
      v_change := v_change || pg_catalog.jsonb_build_object('beforeData', v_before, 'afterData', v_after);
    END IF;
    v_result := v_result || v_change;
  END LOOP;
  RETURN pg_catalog.to_jsonb(v_result);
END;
$$;

/**
 * rx_insert_branch_changes - 写非 main 分支的日志（US-250，内部函数，只由 rx_finish_push 调用）
 *
 * 分支推送没有业务写，不经过业务表的 RLS，日志内容就是推送方给的；授权看两样：分支归调用者所有
 * （第一次写入即认领，US-225），分区是调用者自己可读的。
 *
 * @param p_changes 源变更，分支的那些已由 rx_branch_snapshots 补上以调用者身份读到的前后快照
 * @param p_sources rx_finish_push 整理的、还没推过的源变更
 * @returns {"<序号>": 日志号}
 */
CREATE OR REPLACE FUNCTION public.rx_insert_branch_changes(p_changes jsonb, p_sources jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_branch_id text;
  v_row record;
  v_buckets text[];
  v_result jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(p_sources) AS source(value) WHERE NOT (value->>'main')::boolean) THEN
    RETURN '{}'::jsonb;
  END IF;

  -- 按分支 id 排序认领，并发推送多个分支时加锁顺序一致
  FOR v_branch_id IN
    SELECT DISTINCT change->>'branchId'
    FROM pg_catalog.jsonb_array_elements(p_changes) AS source(change)
    WHERE COALESCE(change->>'branchId', 'main') <> 'main'
    ORDER BY 1
  LOOP
    PERFORM public.rx_claim_branch(v_branch_id);
  END LOOP;

  -- 分区取自快照，只认调用者自己可读的。entityId 必须能转成业务表 id 列的类型：按区拉取按这个类型找当前行，
  -- 转不了就整批拒绝（22P02）
  v_buckets := public.rx_caller_buckets();
  FOR v_row IN
    SELECT source.change, COALESCE(
             NULLIF(source.change->'afterData'->>entity."bucketColumn", ''), NULLIF(source.change->'beforeData'->>entity."bucketColumn", '')
           ) AS bucket,
           (SELECT pg_catalog.format_type(atttypid, atttypmod) FROM pg_catalog.pg_attribute
            WHERE attrelid = pg_catalog.format('%I.%I', entity.namespace, entity."tableName")::regclass AND attname = 'id' AND NOT attisdropped) AS id_type
    FROM pg_catalog.jsonb_array_elements(p_changes) AS source(change)
    JOIN public.rx_sync_entity AS entity
      ON entity.namespace = source.change->>'namespace' AND entity.entity = source.change->>'entity' AND entity."bucketColumn" IS NOT NULL
    WHERE COALESCE(source.change->>'branchId', 'main') <> 'main'
  LOOP
    EXECUTE pg_catalog.format('SELECT CAST($1 AS %s)', v_row.id_type) USING v_row.change->>'entityId';
    IF v_row.bucket IS NULL THEN
      RAISE EXCEPTION 'rx: bucketed change %.%/% has no bucket', v_row.change->>'namespace', v_row.change->>'entity', v_row.change->>'entityId'
        USING ERRCODE = 'not_null_violation';
    END IF;
    IF NOT v_row.bucket = ANY(v_buckets) THEN
      RAISE EXCEPTION USING ERRCODE = 'insufficient_privilege', MESSAGE = 'rx: bucket is not authorized for the current caller';
    END IF;
  END LOOP;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx'), pg_catalog.hashtext('rx_change:append'));
  WITH numbered AS MATERIALIZED (
    SELECT pg_catalog.nextval('public.rx_change_id_seq')::integer AS id, ordered.*
    FROM (
      SELECT source.ord, source.change, unseen."clientId", entity."bucketColumn" AS bucket_column
      FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS source(change, ord)
      JOIN pg_catalog.jsonb_to_recordset(p_sources) AS unseen(ord integer, main boolean, "clientId" text) ON unseen.ord = source.ord AND NOT unseen.main
      LEFT JOIN public.rx_sync_entity AS entity ON entity.namespace = source.change->>'namespace' AND entity.entity = source.change->>'entity'
      ORDER BY source.ord
    ) AS ordered
  ), logged AS (
    INSERT INTO public.rx_change (
      id, namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId", "clientId", "localId",
      "transactionId", "createdAt", "beforeData", "afterData", "snapshotComplete"
    )
    SELECT id, change->>'namespace', change->>'entity',
           COALESCE(NULLIF(change->'afterData'->>bucket_column, ''), change->'beforeData'->>bucket_column),
           change->>'entityId', change->>'type', NULLIF(change->'patch', 'null'::jsonb), NULLIF(change->'inversePatch', 'null'::jsonb),
           change->>'branchId', CASE WHEN owned THEN "clientId" END, (change->>'localId')::integer,
           (change->>'transactionId')::uuid,
           public.rx_edit_time((change->>'createdAt')::timestamptz)::timestamptz,
           NULLIF(change->'beforeData', 'null'::jsonb), NULLIF(change->'afterData', 'null'::jsonb), false
    FROM (
      -- 撞上已有编号的不写客户端编号，本地序号照写，与 rx_write_changes 相同
      SELECT numbered.*, NOT EXISTS (
        SELECT 1 FROM public.rx_change AS earlier
        WHERE earlier."clientId" = numbered."clientId" AND earlier."localId" = (numbered.change->>'localId')::integer
      ) AS owned
      FROM numbered
    ) AS numbered
    ORDER BY id
  )
  SELECT pg_catalog.jsonb_object_agg(ord, id) INTO v_result FROM numbered;
  RETURN v_result;
END;
$$;

/**
 * rx_mutations_deferred_columns - 校验 rx_mutations 的延迟外键列（US-038）
 *
 * 每一列都必须：标识符合法、表与列存在、不是 id、可空、属于某个外键、所在的外键都不是 MATCH FULL
 * （MATCH FULL 下复合外键的一列为空、另一列不空直接违约，先写空行不通）。不合格抛 RX003，此时什么都还没写。
 *
 * @param p_deferred_columns JSONB 数组，每个元素: {schema, table, column}
 * @returns {["schema","table"]: [column, ...]}；空数组返回 {}
 */
CREATE OR REPLACE FUNCTION public.rx_mutations_deferred_columns(p_deferred_columns jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_item jsonb;
  v_schema text;
  v_table text;
  v_column text;
  v_relation regclass;
  v_attnum smallint;
  v_not_null boolean;
  v_key text;
  v_result jsonb := '{}'::jsonb;
BEGIN
  IF p_deferred_columns IS NULL OR pg_catalog.jsonb_typeof(p_deferred_columns) != 'array' THEN
    RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = 'rx: p_deferred_columns must be a JSON array';
  END IF;

  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_deferred_columns)
  LOOP
    v_schema := CASE WHEN pg_catalog.jsonb_typeof(v_item) = 'object' THEN v_item->>'schema' END;
    v_table := CASE WHEN pg_catalog.jsonb_typeof(v_item) = 'object' THEN v_item->>'table' END;
    v_column := CASE WHEN pg_catalog.jsonb_typeof(v_item) = 'object' THEN v_item->>'column' END;
    IF v_schema IS NULL OR v_table IS NULL OR v_column IS NULL
       OR v_schema !~ '^[A-Za-z_][A-Za-z0-9_]*$' OR v_table !~ '^[A-Za-z_][A-Za-z0-9_]*$'
       OR v_column !~ '^[A-Za-z_][A-Za-z0-9_]*$' THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: invalid deferred column %s', v_item);
    END IF;

    v_relation := pg_catalog.to_regclass(pg_catalog.format('%I.%I', v_schema, v_table));
    IF v_relation IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: deferred column table %I.%I does not exist', v_schema, v_table);
    END IF;
    SELECT attribute.attnum, attribute.attnotnull INTO v_attnum, v_not_null
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = v_relation AND attribute.attname = v_column
      AND attribute.attnum > 0 AND NOT attribute.attisdropped;
    IF v_attnum IS NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: deferred column %I.%I.%I does not exist', v_schema, v_table, v_column);
    END IF;
    IF v_column = 'id' THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: the id of %I.%I cannot be deferred', v_schema, v_table);
    END IF;
    IF v_not_null THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: deferred column %I.%I.%I is NOT NULL', v_schema, v_table, v_column);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS constraint_row
      WHERE constraint_row.conrelid = v_relation AND constraint_row.contype = 'f' AND v_attnum = ANY(constraint_row.conkey)
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: deferred column %I.%I.%I is not part of a foreign key', v_schema, v_table, v_column);
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_catalog.pg_constraint AS constraint_row
      WHERE constraint_row.conrelid = v_relation AND constraint_row.contype = 'f' AND v_attnum = ANY(constraint_row.conkey)
        AND constraint_row.confmatchtype = 'f'
    ) THEN
      RAISE EXCEPTION USING ERRCODE = 'RX003', MESSAGE = pg_catalog.format('rx: deferred column %I.%I.%I belongs to a MATCH FULL foreign key', v_schema, v_table, v_column);
    END IF;

    v_key := pg_catalog.jsonb_build_array(v_schema, v_table)::text;
    IF NOT COALESCE(v_result->v_key, '[]'::jsonb) ? v_column THEN
      v_result := v_result || pg_catalog.jsonb_build_object(v_key, COALESCE(v_result->v_key, '[]'::jsonb) || pg_catalog.to_jsonb(v_column));
    END IF;
  END LOOP;
  RETURN v_result;
END;
$$;

/**
 * rx_removed_in_push - 给定的行里，哪些在这次推送里已经被删掉过（内部函数，由 rx_mutations_apply_groups 调用）
 *
 * 只看本事务收集到的行变化，编号按文本比。直写没有收集，结果恒为空。
 *
 * @param p_table 业务表；分区表取分区根
 * @param p_ids 待判定的 id（文本形式）
 * @returns p_ids 中被删掉过的
 */
CREATE OR REPLACE FUNCTION public.rx_removed_in_push(p_table regclass, p_ids text[])
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT "entityId"::text), '{}')
  FROM public.rx_change_pending
  WHERE "txId" = pg_catalog.pg_current_xact_id()
    AND "tableId" = COALESCE(pg_catalog.pg_partition_root(p_table), p_table)::oid
    AND "entityId" = ANY(p_ids) AND "afterData" IS NULL
$$;

/**
 * rx_mutations_apply_groups - rx_mutations 第 3 步：按载荷顺序执行业务写（US-218 阶段 B，US-038 抽出）
 *
 * 只执行 p_ops 里的那几类组，跳过不是 pending 的实体。每组一个子事务，组失败且错误可归类时逐实体重放；p_receipts = false 时
 * 只有唯一冲突（以及有实体在等时的其他错误）才重放，否则第一个错误原样上抛。INSERT / UPDATE 组里属于 p_deferred 的列先拿掉，
 * 记进返回值的 deferred。
 *
 * 唯一值换手（改名后或删掉后用旧名新建、接力改名）：占用旧值的写入先于让出旧值的执行，唯一索引逐行检查，会报 23505；
 * 排他约束也一样（挪开一个会议，再占它的时段），报 23P01，下面说的唯一冲突都包括它。
 * 撞上的实体保持 pending、原因记在 waiting 里，由 rx_mutations 等别的写完再跑一遍；引用着它们而报 23503 的一起等，
 * waiting 记它等的那次唯一冲突（chained = true）。等待期间自己那一行被同批的删除级联带走的，再写就丢行，
 * 按它等的唯一冲突整批失败。
 *
 * @param p_groups rx_mutations 固化的组
 * @param p_entities 实体状态（键为 ["schema","table","entityId"] 的文本）
 * @param p_ops 本遍执行的操作
 * @param p_skip_sync 同 rx_mutations
 * @param p_receipts 同 rx_mutations
 * @param p_deferred rx_mutations_deferred_columns 的结果
 * @returns {entities, upserted, updated, deleted, deferred: {实体键: {schema, table, entityId, values}}}
 */
CREATE OR REPLACE FUNCTION public.rx_mutations_apply_groups(
  p_groups jsonb,
  p_entities jsonb,
  p_ops text[],
  p_skip_sync boolean,
  p_receipts boolean,
  p_deferred jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_entities jsonb := p_entities;
  v_phase_group record;
  -- 这一组里这一遍要写的：载荷、实体键与 id 按载荷顺序一一对应
  v_filtered_items jsonb;
  v_keys text[];
  v_ids text[];
  v_waited boolean;
  v_removed text[];
  v_group_result jsonb;
  v_entity jsonb;
  v_outcome jsonb;
  v_waiting jsonb;
  v_settled jsonb[];
  -- 还有实体在等唯一值时，是其中一条撞上的那次冲突；没有时为 NULL
  v_blocked jsonb;
  v_lost boolean;
  v_columns text[];
  v_deferred_values jsonb := '{}'::jsonb;
  v_upserted jsonb := '[]'::jsonb;
  v_updated int := 0;
  v_deleted int := 0;
BEGIN
  SELECT value->'waiting' INTO v_blocked
  FROM pg_catalog.jsonb_each(p_entities)
  WHERE value ? 'waiting' AND NOT (value->'waiting' ? 'chained')
  LIMIT 1;

  FOR v_phase_group IN
    SELECT g.ord AS grp_ord, g.val->>'schema' AS schema_name, g.val->>'table' AS table_name,
           g.val->>'op' AS op, g.val->'items' AS items
    FROM pg_catalog.jsonb_array_elements(p_groups) WITH ORDINALITY AS g(val, ord)
    WHERE g.val->>'op' = ANY(p_ops)
    ORDER BY g.ord
  LOOP
    v_columns := ARRAY(
      SELECT pg_catalog.jsonb_array_elements_text(
        COALESCE(p_deferred->(pg_catalog.jsonb_build_array(v_phase_group.schema_name, v_phase_group.table_name)::text), '[]'::jsonb)
      )
    );
    -- 只留还没写的实体，整组一次算完：逐条拼 jsonb，一次推上千条时耗时随条数平方增长。
    -- 延迟列（US-038）的非空值先拿掉（新建即为空、修改即不改），记下来留给补写；
    -- 修改只改了延迟列的，拿掉之后只剩 id，这一遍没有可写的，被拒与已不存在都在补写时判
    SELECT COALESCE(pg_catalog.jsonb_agg(item ORDER BY ord) FILTER (WHERE NOT emptied), '[]'::jsonb),
           v_deferred_values || COALESCE(pg_catalog.jsonb_object_agg(key, pg_catalog.jsonb_build_object(
             'schema', v_phase_group.schema_name, 'table', v_phase_group.table_name, 'entityId', id,
             'values', COALESCE(v_deferred_values->key->'values', '{}'::jsonb) || held
           )) FILTER (WHERE held IS NOT NULL), '{}'::jsonb),
           v_entities || COALESCE(pg_catalog.jsonb_object_agg(key, (v_entities->key) || '{"status": "applied"}'::jsonb) FILTER (WHERE emptied), '{}'::jsonb),
           pg_catalog.array_agg(key ORDER BY ord) FILTER (WHERE NOT emptied),
           pg_catalog.array_agg(id ORDER BY ord) FILTER (WHERE NOT emptied),
           COALESCE(pg_catalog.bool_or(v_entities->key ? 'waiting'), false)
    INTO v_filtered_items, v_deferred_values, v_entities, v_keys, v_ids, v_waited
    FROM (
      SELECT named.ord, named.key, named.id, split.held, kept.item,
             v_phase_group.op = 'UPDATE' AND split.held IS NOT NULL AND kept.item = pg_catalog.jsonb_build_object('id', named.value->'id') AS emptied
      FROM (
        SELECT source.ord, source.value, shaped.id,
               pg_catalog.jsonb_build_array(v_phase_group.schema_name, v_phase_group.table_name, shaped.id)::text AS key
        FROM pg_catalog.jsonb_array_elements(v_phase_group.items) WITH ORDINALITY AS source(value, ord)
        CROSS JOIN LATERAL (
          SELECT CASE WHEN v_phase_group.op = 'DELETE' THEN source.value #>> '{}' ELSE source.value->>'id' END AS id
        ) AS shaped
      ) AS named
      CROSS JOIN LATERAL (
        SELECT pg_catalog.jsonb_object_agg(name, named.value->name) AS held, pg_catalog.array_agg(name) AS names
        FROM pg_catalog.unnest(v_columns) AS col(name)
        WHERE v_phase_group.op <> 'DELETE' AND pg_catalog.jsonb_typeof(named.value->name) <> 'null'
      ) AS split
      CROSS JOIN LATERAL (SELECT CASE WHEN split.held IS NULL THEN named.value ELSE named.value - split.names END AS item) AS kept
      WHERE v_entities->named.key->>'status' = 'pending'
    ) AS pending;

    CONTINUE WHEN pg_catalog.jsonb_array_length(v_filtered_items) = 0;

    BEGIN
      v_group_result := public.rx_mutations_apply_group(
        v_phase_group.op, v_phase_group.schema_name, v_phase_group.table_name, v_filtered_items, p_skip_sync
      );
    EXCEPTION
      WHEN insufficient_privilege OR SQLSTATE 'RX001' OR foreign_key_violation OR unique_violation OR exclusion_violation THEN
        -- p_receipts = false：除了唯一值换手，第一个错误原样上抛（全有或全无，等于阶段 A）
        IF NOT p_receipts AND v_blocked IS NULL AND SQLSTATE NOT IN ('23505', '23P01') THEN
          RAISE;
        END IF;
        v_group_result := NULL;
    END;
    -- 组失败：整组已回滚，逐实体各自子事务重放
    IF v_group_result IS NULL THEN
      v_group_result := public.rx_mutations_replay_group(
        v_phase_group.op, v_phase_group.schema_name, v_phase_group.table_name, v_filtered_items, p_skip_sync
      );
    END IF;

    -- 逐个定结果，攒进数组，整组一次合并回 v_entities（保留已有的 localIds 等字段）。
    -- 整组一次写成、也没有谁等过的，不用逐个看：都写成了
    v_settled := '{}';
    v_removed := CASE WHEN v_waited AND v_phase_group.op != 'DELETE' THEN public.rx_removed_in_push(
      pg_catalog.format('%I.%I', v_phase_group.schema_name, v_phase_group.table_name)::regclass, v_ids
    ) ELSE '{}' END;
    FOR v_index IN 1..CASE WHEN v_waited OR v_group_result ? 'entities' THEN pg_catalog.cardinality(v_keys) ELSE 0 END
    LOOP
      v_entity := v_entities->v_keys[v_index];
      v_outcome := COALESCE(v_group_result->'entities'->v_keys[v_index], '{"status": "applied"}'::jsonb);
      IF v_outcome->>'code' IN ('23505', '23P01') THEN
        v_blocked := COALESCE(v_blocked, v_outcome);
        v_waiting := v_outcome;
      ELSIF v_outcome->>'code' = '23503' AND v_blocked IS NOT NULL THEN
        v_waiting := v_blocked || '{"chained": true}'::jsonb;
      ELSE
        v_waiting := NULL;
      END IF;

      -- 等过的实体：它那一行在等待期间被同批的删除级联带走了没有。推送看收集到的删除，直写的修改看有没有改到行
      v_lost := v_waiting IS NULL AND v_entity ? 'waiting' AND v_phase_group.op != 'DELETE'
        AND COALESCE(v_outcome->>'code' = 'RX001' OR v_ids[v_index] = ANY(v_removed), false);
      IF v_lost OR (v_waiting IS NULL AND v_outcome->>'status' = 'rejected' AND NOT p_receipts) THEN
        v_outcome := CASE WHEN v_lost THEN v_entity->'waiting' ELSE v_outcome END;
        RAISE EXCEPTION USING
          ERRCODE = v_outcome->>'code', MESSAGE = v_outcome->>'message',
          DETAIL = v_outcome->>'detail', CONSTRAINT = v_outcome->>'constraint';
      END IF;
      v_settled := pg_catalog.array_append(v_settled, CASE
        WHEN v_waiting IS NULL THEN (v_entity - 'waiting') || (v_outcome - 'detail' - 'constraint')
        ELSE v_entity || pg_catalog.jsonb_build_object('waiting', v_waiting)
      END);
    END LOOP;
    SELECT v_entities || pg_catalog.jsonb_object_agg(settled.key, COALESCE(
      settled.value, (v_entities->settled.key) || '{"status": "applied"}'::jsonb
    ))
    INTO v_entities
    FROM ROWS FROM (pg_catalog.unnest(v_keys), pg_catalog.unnest(v_settled)) AS settled(key, value);

    v_upserted := v_upserted || (v_group_result->'upserted');
    v_updated := v_updated + (v_group_result->>'updated')::int;
    v_deleted := v_deleted + (v_group_result->>'deleted')::int;
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'entities', v_entities, 'upserted', v_upserted, 'updated', v_updated, 'deleted', v_deleted,
    'deferred', v_deferred_values
  );
END;
$$;

/**
 * rx_mutations_fill_deferred - 补写延迟的外键列（US-038），在执行 DELETE 之前
 *
 * 只补本轮写进去的实体（状态 applied）。p_receipts = true 时一个实体补写失败（23503 / 42501 / RX001）就返回它的键与
 * 被拒原因，由 rx_mutations 整轮回滚后把它标为被拒重来；否则错误原样上抛。
 *
 * @returns {key, outcome}：补写失败的实体键与被拒原因；全部补写成功时为 NULL
 */
CREATE OR REPLACE FUNCTION public.rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_rec record;
  v_item jsonb;
  v_message text;
  v_constraint text;
  v_outcome jsonb;
BEGIN
  FOR v_rec IN SELECT key, value FROM pg_catalog.jsonb_each(COALESCE(p_deferred, '{}'::jsonb))
  LOOP
    CONTINUE WHEN p_entities->v_rec.key->>'status' IS DISTINCT FROM 'applied';
    v_item := pg_catalog.jsonb_build_object('id', v_rec.value->>'entityId') || (v_rec.value->'values');
    IF NOT p_receipts THEN
      PERFORM public.rx_batch_update(v_rec.value->>'table', v_rec.value->>'schema', pg_catalog.jsonb_build_array(v_item));
      CONTINUE;
    END IF;
    v_outcome := NULL;
    BEGIN
      PERFORM public.rx_batch_update(v_rec.value->>'table', v_rec.value->>'schema', pg_catalog.jsonb_build_array(v_item));
    EXCEPTION
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_constraint = CONSTRAINT_NAME;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', '23503', 'reason', 'dependency', 'message', v_message,
          'dependsOn', public.rx_mutations_depends_on(v_rec.value->>'schema', v_rec.value->>'table', v_constraint, v_item)
        );
      WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        v_outcome := pg_catalog.jsonb_build_object('status', 'rejected', 'code', '42501', 'reason', 'denied', 'message', v_message);
      WHEN SQLSTATE 'RX001' THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        v_outcome := pg_catalog.jsonb_build_object('status', 'rejected', 'code', 'RX001', 'reason', 'gone', 'message', v_message);
    END;
    IF v_outcome IS NOT NULL THEN
      RETURN pg_catalog.jsonb_build_object('key', v_rec.key, 'outcome', v_outcome);
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;

/**
 * rx_mutations - 事务性批量修改函数（US-218 阶段 B：逐实体回执）
 *
 * 在单个数据库事务中执行：
 * 给了 p_backend_id 时先比一次远端身份（US-245），不是 rx_backend_id() 就抛 RX005，什么都没写
 * 0. 校验同步触发器与本文件配套（不配套抛 RX006）、日志与业务写一一配对（rx_assert_push_integrity，不配对抛 RX002），什么都没写
 * 1. 按账号名下的回执认出推过的源变更（rx_known_changes，US-250）
 * 2. 把业务写固化成组。源变更全部推过的实体标记 applied 并跳过业务写（幂等重放），推过一部分的只写没推过的那几列
 * 3. 业务写按 upsert 组 → update 组 → delete 组、载荷顺序执行，跳过已标记的实体，每组一个子事务：
 *    p_receipts = true 时组失败且错误可归类（42501/RX001/23503）→
 *    回滚该组、组内逐实体各自子事务重放，每个实体各自 applied / rejected；
 *    p_receipts = false 时第一个错误原样上抛（全有或全无，等于阶段 A）；
 *    撞上唯一约束（23505）、排他约束（23P01）的实体往后放，等别的写完再跑一遍，直到没有进展：改名后或删掉后用旧名新建、
 *    接力改名、挪开一个会议再占它的时段，都写得进去；
 *    旧名让出来之后才看出父行不存在的，照常只拒那一条。
 *    排不开的（互换、真有重复）整批照原来的错误码报错，不归成逐实体的拒绝：客户端收到被拒会把本地那几行改回远端的样子、不再推送，
 *    用户的修改就没了；整批失败时修改还在本地等着推送
 * 4. 写日志（rx_finish_push，SECURITY DEFINER，US-250）：业务写期间同步触发器把每一步行变化收着，这里合成每条记录的净变化、
 *    排好先后，一次写进 rx_change 与变更历史（rx_change_history，US-229），并给每条源变更记一条回执。
 *    没有改到行就没有日志；数据库没报错却没留下来的写入（触发器丢掉了它，或改回了原样）报 denied。非 main 日志没有业务写，照载荷写
 * 5. 给了 p_backend_id 时比对远端身份（US-245）：不是 rx_backend_id() 就抛 RX005，整个事务回滚，DETAIL 是远端当前身份
 * 6. 返回；entity_results 只在 p_receipts = true 时出现，按载荷顺序排列；给了 p_backend_id 时带 backend_id
 *
 * @param p_upserts JSONB 数组，每个元素: {table, schema?, data: [...]}
 * @param p_deletes JSONB 数组，每个元素: {table, schema?, ids: [...]}
 * @param p_changes JSONB 数组，AiaoRxChange 记录（可选，用于同步场景）
 * @param p_skip_sync true 为推送：日志在第 4 步统一写；false 为直写：同步触发器当场写 (默认 false)
 * @param p_updates JSONB 数组，每个元素: {table, schema?, data: [{id, ...本次修改的列}]}
 * @param p_receipts 是否返回逐实体回执 entity_results（默认 false，向后兼容）
 * @param p_deferred_columns JSONB 数组，每个元素: {schema, table, column}——外键成环（US-038）时先写空、
 *        在 DELETE 之前补写的外键列；必须可空、属于某个外键、不是 id、所在复合外键不是 MATCH FULL，否则 RX003
 * @param p_backend_id 调用方认定的远端身份（US-245）；给了就在写完日志之后与 rx_backend_id() 比对，不给时不比对
 * @returns 操作结果 {upserted, updated, deleted, changes, max_change_id, change_id_mapping}，p_receipts = true 时额外带
 *          entity_results，给了 p_backend_id 时额外带 backend_id
 */
DROP FUNCTION IF EXISTS public.rx_mutations(jsonb, jsonb);
DROP FUNCTION IF EXISTS public.rx_mutations(jsonb, jsonb, boolean);
DROP FUNCTION IF EXISTS public.rx_mutations(jsonb, jsonb, jsonb, boolean);
DROP FUNCTION IF EXISTS public.rx_mutations(jsonb, jsonb, jsonb, boolean, jsonb);
-- US-038 加第七个参数、US-245 加第八个参数：旧签名必须删掉，否则两个重载并存，PostgREST 按命名参数选不出唯一的一个。
-- 不带新参数的调用照旧解析到新签名（参数都有默认值）
DROP FUNCTION IF EXISTS public.rx_mutations(jsonb, jsonb, jsonb, boolean, jsonb, boolean);
DROP FUNCTION IF EXISTS public.rx_mutations(jsonb, jsonb, jsonb, boolean, jsonb, boolean, jsonb);

CREATE OR REPLACE FUNCTION public.rx_mutations(
  p_upserts jsonb DEFAULT '[]'::jsonb,
  p_deletes jsonb DEFAULT '[]'::jsonb,
  p_changes jsonb DEFAULT '[]'::jsonb,
  p_skip_sync boolean DEFAULT false,
  p_updates jsonb DEFAULT '[]'::jsonb,
  p_receipts boolean DEFAULT false,
  p_deferred_columns jsonb DEFAULT '[]'::jsonb,
  p_backend_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
-- 整次推送都不做即时编译：要写的行从 JSON 里展开，收集表没有统计信息，规划器只能猜行数，代价估得很高。
-- 开着的话，推一条也要先编译上百毫秒到几秒
SET jit = off
AS $$
DECLARE
  v_changes jsonb;
  v_known jsonb;
  v_groups jsonb;
  v_entities jsonb;
  v_entity_order text[];
  v_rec record;
  v_log_result jsonb;
  v_previous_sync text := COALESCE(pg_catalog.current_setting('rx.sync_enabled', true), '');
  v_previous_push text := COALESCE(pg_catalog.current_setting('rx.push', true), '');
  v_backend_id uuid;
  v_deferred jsonb;
  v_round jsonb;
  v_deletes jsonb;
  v_round_entities jsonb;
  v_excluded jsonb := '{}'::jsonb;
  v_retry_outcome jsonb;
  v_pending int;
  v_waiting int;
  v_blocked jsonb;
  -- 这一遍倒着改时，是修改的次序倒过来的组；照载荷顺序写时为 NULL
  v_backward jsonb;
  v_upserted jsonb := '[]'::jsonb;
  v_updated int := 0;
  v_deleted int := 0;
BEGIN
  -- 预期的远端身份先比一次（US-245），对不上什么都不写；写完日志之后还会再比一次
  IF p_backend_id IS NOT NULL THEN
    v_backend_id := public.rx_backend_id();
    IF v_backend_id IS DISTINCT FROM p_backend_id THEN
      RAISE EXCEPTION USING ERRCODE = 'RX005', MESSAGE = 'rx: the remote backend is not the expected one', DETAIL = COALESCE(v_backend_id::text, '');
    END IF;
  END IF;

  -- 0. 触发器要与本文件配套；载荷与延迟外键列（US-038）只读校验。失败时什么都还没动
  IF public.rx_server_protocol()->>'changeWriter' IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'RX006', MESSAGE = 'rx: 02-rx-sync-functions.sql is older than 04-rx-utils-functions.sql, run the current version of it';
  END IF;
  PERFORM public.rx_assert_push_integrity(p_upserts, p_deletes, p_changes, p_skip_sync, p_updates);
  v_deferred := public.rx_mutations_deferred_columns(p_deferred_columns);
  -- rx.push：触发器把行变化收着，由第 4 步统一写成日志；直写时触发器当场写。
  -- rx.sync_enabled 的口径不变（推送为 'false'），部署方自己的触发器靠它分辨这次写入是不是推送
  PERFORM pg_catalog.set_config('rx.sync_enabled', CASE WHEN p_skip_sync THEN 'false' ELSE 'true' END, true);
  PERFORM pg_catalog.set_config('rx.push', CASE WHEN p_skip_sync THEN 'on' ELSE '' END, true);

  -- 1. 认出重复推送：这个账号名下、指纹相同的源变更已经有回执
  v_known := public.rx_known_changes(p_changes);
  v_changes := public.rx_branch_snapshots(p_changes);

  -- 2. 按载荷顺序把写操作固化成组，再枚举每个实体；源变更全部推过的实体直接记 applied、不再写，推过一部分的只写没推过的列
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('schema', g_schema, 'table', g_table, 'op', g_op, 'items', g_items) ORDER BY phase, grp_ord
  ), '[]'::jsonb)
  INTO v_groups
  FROM (
    SELECT 1 AS phase, g.ord AS grp_ord, COALESCE(g.val->>'schema', 'public') AS g_schema, g.val->>'table' AS g_table, 'INSERT' AS g_op, g.val->'data' AS g_items
    FROM pg_catalog.jsonb_array_elements(p_upserts) WITH ORDINALITY AS g(val, ord)
    UNION ALL
    SELECT 2, g.ord, COALESCE(g.val->>'schema', 'public'), g.val->>'table', 'UPDATE', g.val->'data'
    FROM pg_catalog.jsonb_array_elements(p_updates) WITH ORDINALITY AS g(val, ord)
    UNION ALL
    SELECT 3, g.ord, COALESCE(g.val->>'schema', 'public'), g.val->>'table', 'DELETE', g.val->'ids'
    FROM pg_catalog.jsonb_array_elements(p_deletes) WITH ORDINALITY AS g(val, ord)
  ) AS all_groups;
  IF v_known <> '{}'::jsonb THEN
    v_groups := public.rx_unsent_groups(v_groups, p_changes, v_known);
  END IF;

  WITH items AS (
    SELECT grp.ord AS grp_ord, it.ord AS item_ord, grp.val->>'schema' AS g_schema, grp.val->>'table' AS g_table, grp.val->>'op' AS g_op,
           CASE WHEN grp.val->>'op' = 'DELETE' THEN it.val #>> '{}' ELSE it.val->>'id' END AS g_entity_id
    FROM pg_catalog.jsonb_array_elements(v_groups) WITH ORDINALITY AS grp(val, ord)
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(grp.val->'items') WITH ORDINALITY AS it(val, ord)
  ), entities AS (
    SELECT DISTINCT ON (g_schema, g_table, g_entity_id) pg_catalog.jsonb_build_array(g_schema, g_table, g_entity_id)::text AS key, items.*
    FROM items
    ORDER BY g_schema, g_table, g_entity_id, grp_ord, item_ord
  ), main_changes AS (
    SELECT pg_catalog.jsonb_build_array(COALESCE(c.value->>'schema', 'public'), c.value->>'table', c.value->>'entityId')::text AS key,
           COALESCE(pg_catalog.jsonb_agg((c.value->>'localId')::integer ORDER BY c.ord) FILTER (WHERE c.value->>'localId' IS NOT NULL), '[]'::jsonb) AS local_ids,
           pg_catalog.bool_and(v_known ? c.ord::text) AS all_known
    FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS c(value, ord)
    WHERE COALESCE(c.value->>'branchId', 'main') = 'main'
    GROUP BY 1
  )
  SELECT COALESCE(pg_catalog.array_agg(entities.key ORDER BY grp_ord, item_ord), '{}'::text[]),
         COALESCE(pg_catalog.jsonb_object_agg(entities.key, pg_catalog.jsonb_build_object(
           'schema', g_schema, 'table', g_table, 'entityId', g_entity_id, 'op', g_op,
           'status', CASE WHEN main_changes.all_known THEN 'applied' ELSE 'pending' END,
           'localIds', COALESCE(main_changes.local_ids, '[]'::jsonb)
         )), '{}'::jsonb)
  INTO v_entity_order, v_entities
  FROM entities
  LEFT JOIN main_changes ON main_changes.key = entities.key;

  -- 3. 按载荷顺序分组执行业务写；跳过已判定为 applied 的实体（幂等重放）。
  --    外键成环（US-038）时客户端带 p_deferred_columns：分三遍执行——写 INSERT / UPDATE 时这些列先拿掉（新建即为空、
  --    修改即不改），在执行 DELETE 之前补写，最后执行 DELETE。补写失败时整轮回滚，把该实体按补写的错误标为被拒后重来；
  --    排除集只增不减，循环必然收敛。
  --    有实体在等唯一值时再跑一遍，只写还在等的；每一遍至少要少等一个，否则按第一个真撞上唯一值的冲突整批失败。
  --    回滚掉的写入，收集到的行变化跟着一起回滚（都在同一个子事务里），所以重来多少遍都不会多记
  v_round_entities := v_entities;
  SELECT pg_catalog.count(*) INTO v_pending
  FROM pg_catalog.jsonb_each(v_entities) WHERE value->>'status' = 'pending';
  LOOP
    v_entities := v_round_entities;
    -- 排除的实体已经有了结果，不再等：留着 waiting 会被当成没有进展，整批报错
    FOR v_rec IN SELECT key, value FROM pg_catalog.jsonb_each(v_excluded)
    LOOP
      v_entities := pg_catalog.jsonb_set(
        v_entities, ARRAY[v_rec.key], ((v_entities->v_rec.key) - 'waiting') || v_rec.value
      );
    END LOOP;
    v_retry_outcome := NULL;
    IF v_deferred = '{}'::jsonb THEN
      v_round := public.rx_mutations_apply_groups(
        COALESCE(v_backward, v_groups), v_entities, ARRAY['INSERT', 'UPDATE', 'DELETE'], p_skip_sync, p_receipts, '{}'::jsonb
      );
    ELSE
      BEGIN
        v_round := public.rx_mutations_apply_groups(
          v_groups, v_entities, ARRAY['INSERT', 'UPDATE'], p_skip_sync, p_receipts, v_deferred
        );
        v_entities := v_round->'entities';
        -- 补写失败的实体与原因放在变量里带出去：整轮回滚会连同事务设置一起撤销，变量不会
        v_retry_outcome := public.rx_mutations_fill_deferred(v_round->'deferred', v_entities, p_receipts);
        -- 补写的列指着还在等唯一值的行：不能当成父行不存在，按那次唯一冲突整批失败
        SELECT value->'waiting' INTO v_blocked
        FROM pg_catalog.jsonb_each(v_entities)
        WHERE v_retry_outcome->'outcome'->>'code' = '23503' AND value ? 'waiting'
        LIMIT 1;
        IF v_blocked IS NOT NULL THEN
          RAISE EXCEPTION USING
            ERRCODE = v_blocked->>'code', MESSAGE = v_blocked->>'message',
            DETAIL = v_blocked->>'detail', CONSTRAINT = v_blocked->>'constraint';
        ELSIF v_retry_outcome IS NOT NULL THEN
          RAISE EXCEPTION USING ERRCODE = 'RX004', MESSAGE = 'rx: deferred foreign key retry';
        END IF;
        v_deletes := public.rx_mutations_apply_groups(
          v_groups, v_entities, ARRAY['DELETE'], p_skip_sync, p_receipts, '{}'::jsonb
        );
        v_round := pg_catalog.jsonb_build_object(
          'entities', v_deletes->'entities',
          'upserted', (v_round->'upserted') || (v_deletes->'upserted'),
          'updated', (v_round->>'updated')::int + (v_deletes->>'updated')::int,
          'deleted', (v_round->>'deleted')::int + (v_deletes->>'deleted')::int
        );
      EXCEPTION
        WHEN SQLSTATE 'RX004' THEN
          -- 补写失败的实体：整轮已回滚（含本轮的业务写与收集到的行变化），下一轮不再写它
          IF v_excluded ? (v_retry_outcome->>'key') THEN
            RAISE EXCEPTION 'rx: deferred foreign key retry did not converge for %', v_retry_outcome->>'key';
          END IF;
          v_excluded := v_excluded || pg_catalog.jsonb_build_object(v_retry_outcome->>'key', v_retry_outcome->'outcome');
          CONTINUE;
      END;
    END IF;

    v_round_entities := v_round->'entities';
    v_upserted := v_upserted || (v_round->'upserted');
    v_updated := v_updated + (v_round->>'updated')::int;
    v_deleted := v_deleted + (v_round->>'deleted')::int;

    SELECT pg_catalog.count(*) INTO v_waiting
    FROM pg_catalog.jsonb_each(v_round_entities) WHERE value ? 'waiting';
    EXIT WHEN v_waiting = 0;
    IF v_waiting = v_pending THEN
      SELECT v_round_entities->key->'waiting' INTO v_blocked
      FROM pg_catalog.unnest(v_entity_order) WITH ORDINALITY AS t(key, ord)
      WHERE v_round_entities->key ? 'waiting' AND NOT (v_round_entities->key->'waiting' ? 'chained')
      ORDER BY ord
      LIMIT 1;
      -- 剩下的都只是跟着等：要的值早已让出来，外键错误与唯一值无关。再跑一遍，没有撞名的在等，就各自按父行不存在处理
      IF v_blocked IS NOT NULL THEN
        RAISE EXCEPTION USING
          ERRCODE = v_blocked->>'code', MESSAGE = v_blocked->>'message',
          DETAIL = v_blocked->>'detail', CONSTRAINT = v_blocked->>'constraint';
      END IF;
    END IF;
    v_pending := v_waiting;
    -- 下一遍倒着改，再下一遍又正着改：整个列表往后挪一格，每一条要的位置都还被后一条占着，正着改一遍只改得成最后那条。
    -- 两种情况不倒：有延迟列，要补写的列指着谁，得等谁在同一遍里写上；只剩跟着等的，要先父后子
    SELECT pg_catalog.jsonb_agg(CASE WHEN grp.val->>'op' = 'UPDATE' THEN grp.val || pg_catalog.jsonb_build_object('items', (
      SELECT pg_catalog.jsonb_agg(item ORDER BY place DESC)
      FROM pg_catalog.jsonb_array_elements(grp.val->'items') WITH ORDINALITY AS part(item, place)
    )) ELSE grp.val END ORDER BY grp.ord)
    INTO v_backward
    FROM pg_catalog.jsonb_array_elements(v_groups) WITH ORDINALITY AS grp(val, ord)
    WHERE v_deferred = '{}'::jsonb AND v_backward IS NULL AND EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_each(v_round_entities) WHERE value ? 'waiting' AND NOT (value->'waiting' ? 'chained')
    );
  END LOOP;
  v_entities := v_round_entities;

  -- 4. 写日志与历史、记回执。内容取自真正的行变化；载荷只用来判断结果是不是推送方要的样子。
  -- 触发器模式（p_skip_sync = false）的日志由触发器当场写，与直接改表相同
  IF p_skip_sync THEN
    PERFORM pg_catalog.set_config('rx.finish_push', 'on', true);
    v_log_result := public.rx_finish_push(v_changes, v_known, v_groups, v_entities, p_receipts);
    -- 被拒的删除随后被同批允许的父行级联删掉了：以真正发生的为准
    SELECT v_entities || COALESCE(pg_catalog.jsonb_object_agg(
      key, ((v_entities->key) - 'code' - 'reason' - 'message' - 'dependsOn') || '{"status": "applied"}'::jsonb
    ), '{}'::jsonb)
    INTO v_entities
    FROM pg_catalog.jsonb_array_elements_text(v_log_result->'removed') AS removed(key);
    -- 数据库没报错、却没留下来的写入：报被拒，设备把自己那份换回数据库里的
    SELECT v_entities || COALESCE(pg_catalog.jsonb_object_agg(key, (v_entities->key) || '{
      "status": "rejected", "code": "42501", "reason": "denied", "message": "rx: the database did not keep this write"
    }'::jsonb), '{}'::jsonb)
    INTO v_entities
    FROM pg_catalog.jsonb_array_elements_text(v_log_result->'dropped') AS dropped(key);
  ELSE
    v_log_result := '{"changes": 0, "max_change_id": null, "change_id_mapping": []}'::jsonb;
  END IF;

  -- 5. 预期的远端身份（US-245）：写完日志再比，对不上整个事务回滚
  IF p_backend_id IS NOT NULL THEN
    v_backend_id := public.rx_backend_id();
    IF v_backend_id IS DISTINCT FROM p_backend_id THEN
      RAISE EXCEPTION USING ERRCODE = 'RX005', MESSAGE = 'rx: the remote backend is not the expected one', DETAIL = COALESCE(v_backend_id::text, '');
    END IF;
  END IF;

  -- 两项都还原成进来时的值：业务触发器自己也调本函数时，外层那次推送接着收行变化
  PERFORM pg_catalog.set_config('rx.sync_enabled', v_previous_sync, true);
  PERFORM pg_catalog.set_config('rx.push', v_previous_push, true);

  -- 6. 返回；entity_results 只在 p_receipts = true 时出现，按载荷顺序排列
  RETURN pg_catalog.jsonb_build_object(
    'upserted', v_upserted, 'updated', v_updated, 'deleted', v_deleted
  ) || (v_log_result - 'removed' - 'dropped')
    || CASE WHEN p_receipts THEN pg_catalog.jsonb_build_object('entity_results', (
         SELECT COALESCE(pg_catalog.jsonb_agg(v_entities->key ORDER BY ord), '[]'::jsonb)
         FROM pg_catalog.unnest(v_entity_order) WITH ORDINALITY AS t(key, ord)
       )) ELSE '{}'::jsonb END
    || CASE WHEN p_backend_id IS NULL THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object('backend_id', v_backend_id) END;
END;
$$;

-- ============================================
-- 调用者在各作用域上的成员权限（US-234）
-- ============================================
-- 一个作用域一行：作用域键（如 user:<id>、tenant:<租户 id>）与调用者在它上面的权限。权限名归部署方，
-- 参考实现用 epic-015 的六项（read 对应查看，edit 对应增删改）。平台默认与 rx_caller_can_edit_default 同口径：
-- anon 没有任何作用域，登录用户只在自己的 user:<auth.uid()> 上有 read + edit。
-- 部署方按自己的成员表 CREATE OR REPLACE 覆盖（签名与返回列不变），与 rx_caller_buckets() 同一模式。
-- 重新执行本文件会把它恢复成平台默认，升级之后要重新加载自己的覆盖。
-- 客户端读它拿到自己的授权；写策略与历史判定经 rx_caller_scopes 读同一份结果，三处同口径
CREATE OR REPLACE FUNCTION public.rx_caller_grants()
RETURNS TABLE (scope text, permissions text[])
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
  WHERE auth.uid() IS NOT NULL
$$;

-- 调用者带有某项权限的全部作用域键，按键排序。RLS 里写成 `= ANY((SELECT public.rx_caller_scopes('edit'))::text[])`：
-- 外层的 (SELECT …) 让它每条语句只求值一次，不按行重复查成员表
CREATE OR REPLACE FUNCTION public.rx_caller_scopes(p_permission text)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT COALESCE(pg_catalog.array_agg(caller.scope ORDER BY caller.scope), ARRAY[]::text[])
  FROM public.rx_caller_grants() AS caller
  WHERE p_permission = ANY(caller.permissions)
$$;

-- ============================================
-- 远端变更历史的读取（US-229）
-- ============================================
-- 历史表只经本节的 rx_entity_history 读取：只返回调用者**当前**能编辑的行的历史，四个正文字段逐列按
-- 调用者的列权限脱敏。可见性按每条历史记录时的行判定（afterData，删除取 beforeData），所以一行换了租户之后，
-- 改动前的历史只对旧租户的成员可见；行删掉之后，它的历史照样按删除前的行开放。
-- 一条修改的两侧分开判：换租户那一条记在新租户，调用者不能编辑改动前的行时，前像 beforeData 与逆补丁
-- inversePatch 是旧租户的内容，交回 NULL，只留改动后的一侧（afterData 与 patch）。

-- 平台默认的编辑权限判定：未分区实体看调用者角色对业务表有没有 UPDATE 权限；分区实体只认调用者自己的
-- user:<auth.uid()> 区，公开区与别人的区默认谁都不能编辑。调用者角色取 JWT 的 role，取不到（没有会话的直连）一律判否
CREATE OR REPLACE FUNCTION public.rx_caller_can_edit_default(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_table text;
  v_bucket_column text;
  v_role text := NULLIF(auth.role(), '');
BEGIN
  SELECT registered."tableName", registered."bucketColumn"
  INTO v_table, v_bucket_column
  FROM public.rx_sync_entity AS registered
  WHERE registered.namespace = p_namespace AND registered.entity = p_entity;

  IF v_table IS NULL OR v_role IS NULL OR p_row IS NULL THEN
    RETURN false;
  END IF;
  IF v_bucket_column IS NOT NULL THEN
    RETURN auth.uid() IS NOT NULL AND p_row->>v_bucket_column = 'user:' || auth.uid()::text;
  END IF;
  RETURN pg_catalog.has_table_privilege(v_role, pg_catalog.format('%I.%I', p_namespace, v_table), 'UPDATE');
END;
$$;

-- 调用者当前能否编辑这一行，变更历史按它开放。部署方按自己的权限模型 CREATE OR REPLACE 覆盖（签名不变），
-- 与 rx_caller_buckets() 同一模式；覆盖时可以只改自己关心的实体，其余交回 rx_caller_can_edit_default。
-- 重新执行本文件会把它恢复成平台默认，升级之后要重新加载自己的覆盖。只在 rx_entity_history 里以属主身份调用
CREATE OR REPLACE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
$$;

-- 只留下给定的键；输入为 NULL 时仍是 NULL，键全被摘掉时是空对象
CREATE OR REPLACE FUNCTION public.rx_jsonb_pick(p_value jsonb, p_keys text[])
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE
    WHEN p_value IS NULL OR pg_catalog.jsonb_typeof(p_value) <> 'object' THEN p_value
    ELSE COALESCE(
      (SELECT pg_catalog.jsonb_object_agg(entry.key, entry.value)
       FROM pg_catalog.jsonb_each(p_value) AS entry
       WHERE entry.key = ANY(p_keys)),
      '{}'::jsonb
    )
  END
$$;

/**
 * rx_entity_history - 读一行的远端变更历史（US-229）
 *
 * SECURITY DEFINER：客户端对 rx_change_history 没有任何权限。每条历史按记录时的行交给
 * rx_caller_can_edit 判定调用者当前能否编辑，判否的不返回；修改的前像再判一次，判否时
 * beforeData 与 inversePatch 为 NULL。正文按调用者角色的列权限逐列脱敏，业务表已经不在时一条都不返回。
 * 按 id 升序（即写入顺序）分页。
 *
 * @param p_namespace 实体命名空间（业务表所在的 schema）
 * @param p_entity 实体名（rx_enable_sync_for_table 登记的名字）
 * @param p_entity_id 行 id 的文本形式
 * @param p_after_id 只返回 id 大于它的历史，翻页时传上一页最后一条的 id
 * @param p_limit 一页最多几条，1～1000
 */
CREATE OR REPLACE FUNCTION public.rx_entity_history(
  p_namespace text,
  p_entity text,
  p_entity_id text,
  p_after_id bigint DEFAULT 0,
  p_limit integer DEFAULT 100
)
RETURNS TABLE (
  id bigint,
  "changeId" integer,
  namespace text,
  entity text,
  "entityId" text,
  bucket text,
  type text,
  patch jsonb,
  "inversePatch" jsonb,
  "beforeData" jsonb,
  "afterData" jsonb,
  actor uuid,
  role text,
  source text,
  "clientId" text,
  "localId" integer,
  "branchId" text,
  "createdAt" timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_role text := NULLIF(auth.role(), '');
  v_relation regclass;
  v_columns text[];
BEGIN
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'rx: history page size must be between 1 and 1000, got %', p_limit
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT pg_catalog.to_regclass(pg_catalog.format('%I.%I', registered.namespace, registered."tableName"))
  INTO v_relation
  FROM public.rx_sync_entity AS registered
  WHERE registered.namespace = p_namespace AND registered.entity = p_entity;
  IF v_role IS NULL OR v_relation IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(attribute.attname::text), '{}'::text[])
  INTO v_columns
  FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = v_relation
    AND attribute.attnum > 0
    AND NOT attribute.attisdropped
    AND pg_catalog.has_column_privilege(v_role, v_relation, attribute.attnum, 'SELECT');

  RETURN QUERY
  SELECT
    history.id,
    history."changeId",
    history.namespace::text,
    history.entity::text,
    history."entityId"::text,
    history.bucket::text,
    history.type::text,
    public.rx_jsonb_pick(history.patch, v_columns),
    CASE WHEN before_side.visible THEN public.rx_jsonb_pick(history."inversePatch", v_columns) END,
    CASE WHEN before_side.visible THEN public.rx_jsonb_pick(history."beforeData", v_columns) END,
    public.rx_jsonb_pick(history."afterData", v_columns),
    history.actor,
    history.role::text,
    history.source::text,
    history."clientId"::text,
    history."localId",
    history."branchId"::text,
    history."createdAt"
  FROM public.rx_change_history AS history
  -- 前像另判：删除按前像开放，前像就是判定的那一行；修改只在调用者也能编辑改动前的行时交出前像与逆补丁
  CROSS JOIN LATERAL (
    SELECT history."afterData" IS NULL
      OR public.rx_caller_can_edit(history.namespace, history.entity, history."beforeData") IS TRUE AS visible
  ) AS before_side
  WHERE history.namespace = p_namespace
    AND history.entity = p_entity
    AND history."entityId" = p_entity_id
    AND history.id > COALESCE(p_after_id, 0)
    AND public.rx_caller_can_edit(history.namespace, history.entity, COALESCE(history."afterData", history."beforeData"))
  ORDER BY history.id
  LIMIT p_limit;
END;
$$;

-- 授权：推送与它的内部函数要求已登录（US-225）。rx_mutations 是 SECURITY INVOKER，以调用者身份调这些函数，
-- 所以调用者要有它们的执行权。anon 的执行权由生产权限脚本收回（Supabase 的默认权限会在建函数时授给 anon）；
-- 连接时的 RLS 自检 rx_check_rls 仍对 anon 开放
GRANT EXECUTE ON FUNCTION public.rx_batch_upsert(text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_execute_batch_update(text, text, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_batch_update_rows(text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_batch_update(text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_batch_delete(text, text, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_id_array_type(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_existing_ids(text, text, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_check_rls(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_assert_push_integrity(jsonb, jsonb, jsonb, boolean, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations_apply_group(text, text, text, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations_depends_on(text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations_replay_group(text, text, text, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_known_changes(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_unsent_groups(jsonb, jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_branch_snapshots(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_removed_in_push(regclass, text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_finish_push(jsonb, jsonb, jsonb, jsonb, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.rx_push_requests(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_insert_branch_changes(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_push_owner() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_change_fingerprint(text, text, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_change_fingerprint(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations_deferred_columns(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations_apply_groups(jsonb, jsonb, text[], boolean, boolean, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations_fill_deferred(jsonb, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mutations(jsonb, jsonb, jsonb, boolean, jsonb, boolean, jsonb, uuid) TO authenticated;
-- 变更历史（US-229）：读取 RPC 只对已登录身份开放；判定、脱敏与写入是内部函数，不授给客户端角色
GRANT EXECUTE ON FUNCTION public.rx_entity_history(text, text, text, bigint, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.rx_caller_can_edit(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_caller_can_edit_default(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_jsonb_pick(jsonb, text[]) FROM PUBLIC, anon, authenticated;
-- 成员权限（US-234）：调用者读自己的授权，anon 得到空结果；RLS 以调用者身份求值，也要有执行权
GRANT EXECUTE ON FUNCTION public.rx_caller_grants() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_caller_scopes(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.rx_server_version()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_catalog.version();
$$;

GRANT EXECUTE ON FUNCTION public.rx_server_version() TO anon, authenticated;

-- 主干的单分区实体一次读取登记、有效权限和首页。只信任服务端登记与当前会话。
CREATE OR REPLACE FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  backend uuid := public.rx_backend_id();
  caller uuid := auth.uid();
  buckets text[] := public.rx_caller_buckets();
  request jsonb;
  info jsonb;
  pages jsonb := '[]';
  page jsonb;
  items jsonb;
  bucket text;
  ns text;
  name text;
  start_id integer;
  point integer;
BEGIN
  IF backend IS DISTINCT FROM p_backend_id THEN
    RETURN jsonb_build_object('backendId', backend);
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 OR p_requests IS NULL
     OR jsonb_array_length(p_requests) NOT BETWEEN 1 AND 16 THEN
    RAISE EXCEPTION 'invalid sync exchange request' USING ERRCODE = '22023';
  END IF;
  FOR request IN SELECT value FROM jsonb_array_elements(p_requests) LOOP
    ns := request->>'namespace';
    name := request->>'entity';
    info := public.rx_entity_sync_info(ns, name);
    bucket := CASE info->>'bucketScope' WHEN 'public' THEN 'public' WHEN 'user' THEN 'user:' || caller::text END;
    IF bucket IS NULL OR bucket IS DISTINCT FROM request->>'bucket' OR NOT (info->>'bucketed')::boolean THEN
      RAISE EXCEPTION 'invalid sync exchange scope' USING ERRCODE = '22023';
    END IF;
    BEGIN
      IF NOT (bucket = ANY(buckets)) OR (bucket <> 'public' AND NOT (bucket = ANY(public.rx_caller_scopes('read')))) THEN
        page := jsonb_build_object('kind', 'revoked');
      ELSIF request->>'cursor' IS NULL THEN
        point := public.rx_bucket_snapshot_point(ns, name, bucket, ARRAY['main']);
        items := public.rx_pull_bucket_snapshot(ns, name, bucket, NULL, NULL, p_limit + 1);
        page := jsonb_build_object('kind', 'snapshot', 'point', point, 'rows', items - p_limit, 'hasMore', jsonb_array_length(items) > p_limit);
      ELSE
        start_id := (request->>'cursor')::integer;
        SELECT COALESCE(jsonb_agg(c ORDER BY c.id), '[]') INTO items
        FROM public.rx_pull_bucket_changes(start_id, p_limit + 1, ns, name, bucket, 'main') AS c;
        page := jsonb_build_object('kind', 'changes', 'rows', items - p_limit, 'hasMore', jsonb_array_length(items) > p_limit);
      END IF;
    EXCEPTION WHEN OTHERS THEN
      page := jsonb_build_object('kind', 'error', 'code', SQLSTATE);
    END;
    pages := pages || jsonb_build_array(jsonb_build_object('namespace', ns, 'entity', name, 'bucket', bucket) || page);
    IF pg_column_size(pages) > 8388608 THEN
      RAISE EXCEPTION 'sync exchange response exceeds 8 MiB' USING ERRCODE = '54000';
    END IF;
  END LOOP;
  RETURN jsonb_build_object('backendId', backend, 'subject', caller, 'buckets', buckets, 'pages', pages);
END
$$;
REVOKE ALL ON FUNCTION public.rx_sync_exchange(uuid, jsonb, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rx_sync_exchange(uuid, jsonb, integer) TO anon, authenticated;

-- 写入与对账读取同一个事务（US-044，Storefront 计划 P6），可选按游标做条件写入（US-247，P7）。
-- 先比远端身份：对不上只回身份、一行不写（与 rx_sync_exchange 同口径）。
-- 拿锁与写入之前先核对请求：读取发生在日志追加锁持有期间，所以最多 4 个范围、每页最多 100 行，游标必须是非负整数
-- （快照没拉完的客户端先拉取，不走这里）；分区按服务端登记推出来（与 rx_sync_exchange 同一个规则），对不上就报错。
-- p_conditional：按推出来的分区取事务级咨询锁（键是 hashtext('rx_bucket') 与分区名，按分区名排序取，产品里清空同一分区的
-- 命令取同一把锁，例如 Admin 的结算），再看每个范围在游标之后有没有别的客户端写的日志：有就一行不写，交回从游标开始的读取
-- （conflict）；没有才写。别的客户端按日志的 clientId 认，本客户端（p_changes 第一条的 clientId，必须有）早先推上去的不算。
-- 判定只在读已提交下成立：拿到锁之后的语句才看得到等锁期间别人提交的改动。
-- 写入照常走 rx_mutations（逐项回执，写入事务里核对远端身份），写完在同一事务里按请求读一页（rx_sync_exchange）：
-- 读得到本事务刚写的日志与别人在这条语句之前提交的。
-- 只给已登录身份：写入本来就要求登录，读取的范围与 rx_sync_exchange 相同、以调用者身份受 RLS 约束。
CREATE OR REPLACE FUNCTION public.rx_mutations_reconcile(
  p_backend_id uuid,
  p_requests jsonb,
  p_limit integer,
  p_conditional boolean DEFAULT false,
  p_upserts jsonb DEFAULT '[]'::jsonb,
  p_deletes jsonb DEFAULT '[]'::jsonb,
  p_changes jsonb DEFAULT '[]'::jsonb,
  p_updates jsonb DEFAULT '[]'::jsonb,
  p_deferred_columns jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  backend uuid := public.rx_backend_id();
  caller uuid := auth.uid();
  client text := p_changes -> 0 ->> 'clientId';
  request jsonb;
  info jsonb;
  bucket text;
  buckets text[] := '{}';
  conflicted boolean;
  mutations jsonb;
BEGIN
  IF backend IS DISTINCT FROM p_backend_id THEN
    RETURN pg_catalog.jsonb_build_object('backendId', backend);
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR pg_catalog.jsonb_typeof(p_requests) IS DISTINCT FROM 'array'
     OR pg_catalog.jsonb_array_length(p_requests) NOT BETWEEN 1 AND 4 THEN
    RAISE EXCEPTION 'invalid sync exchange request' USING ERRCODE = '22023';
  END IF;
  FOR request IN SELECT value FROM pg_catalog.jsonb_array_elements(p_requests) LOOP
    info := public.rx_entity_sync_info(request ->> 'namespace', request ->> 'entity');
    bucket := CASE info ->> 'bucketScope' WHEN 'public' THEN 'public' WHEN 'user' THEN 'user:' || caller::text END;
    IF bucket IS NULL OR bucket IS DISTINCT FROM request ->> 'bucket' OR (info ->> 'bucketed')::boolean IS NOT TRUE
       -- 括起来：PL/pgSQL 的 IF 读到第一个不在括号里的 THEN 为止，CASE 里的 THEN 要包在括号里
       OR (CASE WHEN (request ->> 'cursor') ~ '^(0|[1-9][0-9]{0,9})$' THEN (request ->> 'cursor')::bigint > 2147483647
                ELSE true END) THEN
      RAISE EXCEPTION 'invalid sync exchange scope' USING ERRCODE = '22023';
    END IF;
    buckets := buckets || bucket;
  END LOOP;
  IF p_conditional THEN
    IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
      RAISE EXCEPTION 'a conditional write needs read committed isolation' USING ERRCODE = '0A000';
    END IF;
    IF client IS NULL THEN
      RAISE EXCEPTION 'a conditional write needs the client id of its changes' USING ERRCODE = '22023';
    END IF;
    FOR bucket IN SELECT DISTINCT b FROM pg_catalog.unnest(buckets) AS b ORDER BY 1 LOOP
      PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx_bucket'), pg_catalog.hashtext(bucket));
    END LOOP;
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(p_requests) AS r
      WHERE EXISTS (
        SELECT 1 FROM public.rx_change AS c
        WHERE c.namespace = r ->> 'namespace' AND c.entity = r ->> 'entity' AND c.bucket = r ->> 'bucket'
          AND c."branchId" = 'main' AND c.id > (r ->> 'cursor')::integer
          AND c."clientId" IS DISTINCT FROM client
      )
    ) INTO conflicted;
    IF conflicted THEN
      RETURN pg_catalog.jsonb_build_object(
        'conflict', true, 'exchange', public.rx_sync_exchange(p_backend_id, p_requests, p_limit)
      );
    END IF;
  END IF;
  mutations := public.rx_mutations(p_upserts, p_deletes, p_changes, true, p_updates, true, p_deferred_columns, p_backend_id);
  RETURN pg_catalog.jsonb_build_object(
    'mutations', mutations, 'exchange', public.rx_sync_exchange(p_backend_id, p_requests, p_limit)
  );
END
$$;
REVOKE ALL ON FUNCTION public.rx_mutations_reconcile(uuid, jsonb, integer, boolean, jsonb, jsonb, jsonb, jsonb, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rx_mutations_reconcile(uuid, jsonb, integer, boolean, jsonb, jsonb, jsonb, jsonb, jsonb) TO authenticated;

-- 参考 SQL 的协议版本（0.0.30 落盘名改名）。rx_server_version() 只回 PostgreSQL 的版本串，当不了握手。
-- 客户端 connect() 先问本函数：它不在、而改名前的 rxdb_server_version() 还在，说明参考 SQL 停在 0.0.29 及更早，
-- 客户端报「先执行 production/rx-rename-upgrade.sql」，服务端不留旧名别名。protocol 在参考 SQL 与已发布的客户端
-- 不再兼容时加一；release 是带来这一版参考 SQL 的发布，只作诊断。其余键是可选能力，客户端连接时探一次、按它选协议：
-- bucketExchange 是 rx_sync_exchange 批读，pushBackendCheck 是 rx_mutations 的 p_backend_id（US-245），
-- mutationsReconcile 是 rx_mutations_reconcile：写入带回对账读取（US-044）与条件写入（US-247）。
-- pushLog 与 changeWriter 说明推送的日志由服务端按落库的行写（US-250），两份脚本各一个：pushLog 是本文件，changeWriter 是
-- 02 的同步触发器，认的是它函数体里的标记，所以单独重跑旧版 02 之后就没有值。本函数因此要读 pg_proc，是 STABLE。
-- 与 rx_server_version() 同口径授给 anon 与 authenticated
CREATE OR REPLACE FUNCTION public.rx_server_protocol()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT pg_catalog.jsonb_build_object(
    'protocol', 1, 'release', '0.0.32', 'bucketExchange', 1, 'pushBackendCheck', 1, 'mutationsReconcile', 1,
    'pullRecordCount', 1, 'pushLog', 1,
    'changeWriter', (
      SELECT 1 FROM pg_catalog.pg_proc
      WHERE oid = pg_catalog.to_regprocedure('public.rx_log_change_trigger()') AND pg_catalog.strpos(prosrc, 'rx:change-writer=1') > 0
    )
  )
$$;

GRANT EXECUTE ON FUNCTION public.rx_server_protocol() TO anon, authenticated;
