
-- 照应用的实体定义补齐服务端的表，由 @aiao/supabase-sql 的 entityTablesSql() 生成。
--
-- 做这几件事，已经齐了的不动，再跑一次什么都不变；每做一件报一行 NOTICE：
--   1. 应用声明成 JSON、键值或数组，表里却存成文本的列，改成 jsonb；
--   2. 缺的列加上，允许为空，带上声明的默认值；只在旧日志里有的值填回去，外键指着的那一行已经不在的不填。
--      应用要求必填、表里却允许为空又没有默认值的列，也带上声明的默认值；已经空着的行由后一步重建日志填。
--      早先建的多对多中间表没有 id，照两端的编号推出来；
--   3. 加上的外键列，照声明的关系建外键；
--   4. 没登记同步的表，用 public.rx_enable_sync_for_table 登记上。它的旧日志先留着，由后一步重建日志移去留底。
-- 改列和填值都由 ALTER TABLE 完成：不触发业务表的触发器，不动更新时间，不写日志。
--
-- 要人定的不代做：服务器上没有的表；登录用户只能按列读写的表，新列给不给；加上的列应用要求必填，有的行却没有值可填；
-- 要改类型的列还被视图、策略、约束这些用着；设备读不了的列类型。
-- 先把每一行都试着换算一遍，连同这几种一次列全再报错，这时什么都还没改。
--
-- 执行：用这些表的所有者账号，放在平台的 02、04 与应用自己的脚本之后、重建日志之前。
-- 自己不开事务：升级命令把全部脚本放在一个事务里。

-- 日志里的编号是文本，照 id 列的类型写成库里的样子（同一个 uuid 可能有大小写之分）；不是这个类型的返回空。
CREATE OR REPLACE FUNCTION pg_temp.rx_record_id(p_id text, p_type oid)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_id text;
BEGIN
    IF p_type IN ('text'::regtype, 'varchar'::regtype)
        OR p_type = 'uuid'::regtype AND p_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
        RETURN p_id;
    END IF;
    BEGIN
        EXECUTE format('SELECT %L::%s::text', p_id, format_type(p_type, -1)) INTO v_id;
    EXCEPTION WHEN data_exception THEN
        v_id := NULL;
    END;
    RETURN v_id;
END;
$$;

-- 一条记录的一个属性在日志里最后的值；日志里没有的返回空。
CREATE OR REPLACE FUNCTION pg_temp.rx_logged(p_relation oid, p_id text, p_name text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN (
        SELECT v.value FROM pg_temp.rx_logged_value v
        WHERE v.relation = p_relation AND v.record_id = p_id AND v.name = p_name
    );
END;
$$;

-- 文本列里的一段读成 JSON，读不成返回空。应用存的要是一段字符串，文本列里没有了引号，分不出 "12" 与 12、
-- 也读不成 "abc"：设备最后写的正是这段字符串，就还它字符串。
CREATE OR REPLACE FUNCTION pg_temp.rx_text_as_json(p_text text, p_logged jsonb)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_json jsonb;
BEGIN
    BEGIN
        v_json := p_text::jsonb;
    EXCEPTION WHEN data_exception THEN
        v_json := NULL;
    END;
    IF p_logged = to_jsonb(p_text) AND COALESCE(jsonb_typeof(v_json), 'string') NOT IN ('object', 'array') THEN
        RETURN p_logged;
    END IF;
    RETURN v_json;
END;
$$;

-- 应用声明的默认值，写成这种类型的 SQL；没有声明的、写不成这种类型的返回空。换算与日志里的值同一套。
CREATE OR REPLACE FUNCTION pg_temp.rx_declared_default(p_type text, p_rules jsonb)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    v_default text;
BEGIN
    IF p_rules ? 'now' THEN
        RETURN CASE WHEN p_type ~ '^timestamp' THEN 'now()' END;
    END IF;
    EXECUTE format(
        'SELECT (jsonb_populate_record(NULL::pg_temp.rx_typed, jsonb_build_object(%1$L, $1))).%1$I::text', p_type
    ) INTO v_default USING p_rules -> 'default';
    RETURN quote_literal(v_default) || '::' || p_type;
EXCEPTION WHEN data_exception THEN
    RETURN NULL;
END;
$$;

-- 把一列的每一行都换算一遍，只读不改：一共几行、几行有值；有换算不了的返回原因。
-- 有别的表继承它的（INHERITS），改类型会连那边的行一起改，换算不了的都算；有没有值只看它自己的行，别的行不是这个实体。
-- p_held 是表里现在的文本，只有改类型的列有。p_empty 是没有值可填的行怎么说，允许空着的不给
CREATE OR REPLACE FUNCTION pg_temp.rx_try_column(
    p_table text, p_type text, p_held text, p_default text, p_value text, p_empty text,
    OUT total bigint, OUT filled bigint, OUT problem text
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_rows text;
    v_default text;
    v_empty text;
BEGIN
    EXECUTE format(
        'SELECT count(*) FILTER (WHERE own), count(value) FILTER (WHERE own), '
        'count(*) FILTER (WHERE held IS NOT NULL AND value IS NULL) || '' of '' || count(*) || '' rows are not JSON, for example id '' '
        '|| min(id) FILTER (WHERE held IS NOT NULL AND value IS NULL), '
        'CASE WHEN %1$s IS NOT NULL AND pg_temp.rx_text_as_json(%1$s, NULL) IS NULL THEN ''the default is not JSON'' END, '
        'format(%5$L, count(*) FILTER (WHERE own AND held IS NULL AND value IS NULL), count(*) FILTER (WHERE own)) || '', for example id '' '
        '|| min(id) FILTER (WHERE own AND held IS NULL AND value IS NULL) '
        'FROM (SELECT id::text, %2$s AS held, %3$s AS value, %6$s AS own FROM %4$s) r',
        COALESCE('(' || p_default || ')::text', 'NULL'), COALESCE(p_held, 'NULL'), p_value, p_table, p_empty,
        CASE (SELECT relkind FROM pg_class WHERE oid = p_table::regclass) WHEN 'p' THEN 'true' ELSE format('tableoid = %L::regclass', p_table) END
    ) INTO total, filled, v_rows, v_default, v_empty;
    problem := NULLIF(concat_ws('; ', v_rows, v_default, v_empty), '');
EXCEPTION WHEN data_exception THEN
    problem := format('a logged value does not fit %s, %s', p_type, SQLERRM);
END;
$$;

-- 要改类型的列还有谁用着，一个对象一行。约束和索引 PostgreSQL 会照新类型重建：把换算好的内容放进临时表，逐个建一遍，
-- 建不起来的才算。别的（视图、策略、触发器的条件、生成列、函数、发布的列清单）它不让改，套在视图上的视图也一起列出来。
CREATE OR REPLACE FUNCTION pg_temp.rx_try_dependents(p_relation oid, p_title text)
RETURNS TABLE (place bigint, line text)
LANGUAGE plpgsql
AS $$
DECLARE
    v_object record;
    v_columns text;
BEGIN
    FOR v_object IN
        WITH RECURSIVE used AS (
            SELECT c.place, format('%I', c.name) AS name, d.classid, d.objid, d.objsubid
            FROM rx_tried_column c
            JOIN pg_attribute a ON a.attrelid = c.relation AND a.attname = c.name
            JOIN pg_depend d ON d.refclassid = 'pg_class'::regclass AND d.refobjid = a.attrelid AND d.refobjsubid = a.attnum
            WHERE c.relation = p_relation AND c.work = 'convert'
              AND NOT EXISTS (SELECT FROM pg_attrdef own WHERE d.classid = 'pg_attrdef'::regclass AND own.oid = d.objid AND own.adnum = a.attnum)
            UNION
            SELECT u.place, u.name, d.classid, d.objid, d.objsubid
            FROM used u
            JOIN pg_rewrite r ON u.classid = 'pg_rewrite'::regclass AND r.oid = u.objid
            JOIN pg_class v ON v.oid = r.ev_class AND v.relkind IN ('v', 'm')
            JOIN pg_depend d ON d.refclassid = 'pg_class'::regclass AND d.refobjid = v.oid AND d.deptype = 'n'
        )
        SELECT min(u.place) AS place, string_agg(DISTINCT u.name, ', ') AS names, CASE
                   WHEN v.relkind = 'v' THEN format('view %s', v.oid::regclass)
                   WHEN v.relkind = 'm' THEN format('materialized view %s', v.oid::regclass)
                   WHEN g.attname IS NOT NULL THEN format('generated column %I', g.attname)
                   ELSE pg_describe_object(u.classid, u.objid, u.objsubid)
               END AS title, CASE
                   WHEN k.contype IN ('c', 'u', 'p', 'x') THEN 'ALTER TABLE pg_temp.rx_probe ADD ' || pg_get_constraintdef(k.oid)
                   WHEN i.indexrelid IS NOT NULL
                   THEN replace(replace(pg_get_indexdef(i.indexrelid), ' ON ONLY ', ' ON '), format(' ON %s USING ', p_title), ' ON pg_temp.rx_probe USING ')
               END AS probe
        FROM used u
        LEFT JOIN pg_rewrite r ON u.classid = 'pg_rewrite'::regclass AND r.oid = u.objid
        LEFT JOIN pg_class v ON v.oid = r.ev_class AND v.relkind IN ('v', 'm')
        LEFT JOIN pg_attrdef e ON u.classid = 'pg_attrdef'::regclass AND e.oid = u.objid
        LEFT JOIN pg_attribute g ON g.attrelid = e.adrelid AND g.attnum = e.adnum
        LEFT JOIN pg_constraint k ON u.classid = 'pg_constraint'::regclass AND k.oid = u.objid
        LEFT JOIN pg_index i ON u.classid = 'pg_class'::regclass AND i.indexrelid = u.objid
        WHERE u.classid <> 'pg_statistic_ext'::regclass AND k.contype IS DISTINCT FROM 'n'
          AND (u.classid <> 'pg_class'::regclass OR i.indexrelid IS NOT NULL)
        GROUP BY u.classid, u.objid, u.objsubid, v.oid, v.relkind, g.attname, k.oid, k.contype, i.indexrelid
        ORDER BY 1, 3
    LOOP
        place := v_object.place;
        IF v_object.probe IS NULL THEN
            line := format('%s: %s uses %s, which becomes jsonb', p_title, v_object.title, v_object.names);
            RETURN NEXT;
            CONTINUE;
        END IF;
        IF to_regclass('pg_temp.rx_probe') IS NULL THEN
            SELECT string_agg(format('%s AS %I', COALESCE(c.value, format('%I', a.attname)), a.attname), ', ' ORDER BY a.attnum) INTO v_columns
            FROM pg_attribute a
            LEFT JOIN rx_tried_column c ON c.relation = a.attrelid AND c.name = a.attname AND c.work = 'convert'
            WHERE a.attrelid = p_relation AND a.attnum > 0 AND NOT a.attisdropped;
            EXECUTE format('CREATE TEMP TABLE rx_probe AS SELECT %s FROM %s', v_columns, p_title);
        END IF;
        BEGIN
            EXECUTE v_object.probe;
        EXCEPTION WHEN OTHERS THEN
            line := format('%s: %s does not work once %s is jsonb, %s', p_title, v_object.title, v_object.names, SQLERRM);
            RETURN NEXT;
        END;
    END LOOP;
    IF to_regclass('pg_temp.rx_probe') IS NOT NULL THEN
        DROP TABLE pg_temp.rx_probe;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.rx_complete_tables(p_tables jsonb)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
SET row_security = off -- 有行级安全挡着就报错，不会漏看几行还当成看全了
SET timezone = 'UTC' -- 这几项跟重建日志那一步一样：记下的旧默认值写成文本，它那边才认得出是同一个值
SET intervalstyle = 'postgres'
SET bytea_output = 'hex'
SET extra_float_digits = 1
SET enable_nestloop = off -- 条数常常估得太少，一估少就拿每条日志把历史从头翻一遍，三万条要两分钟
SET jit = off -- 没有别的办法、只能用它的几句，代价会估得很高，不关的话每句都要先编译一遍
AS $$
DECLARE
    v_log text := 'SELECT id, namespace, entity, "entityId", type, bucket, patch, "branchId", "clientId", "transactionId" FROM ';
    v_text text;
    v_hint text;
    v_kept text := COALESCE(current_setting('rx.keep_change_log', true), '');
    v_entities jsonb := COALESCE(NULLIF(current_setting('rx.declared_entities', true), ''), '{}'); -- 同一个事务里前几份补齐脚本声明的：表名 → 实体名
    v_types jsonb := COALESCE(NULLIF(current_setting('rx.declared_types', true), ''), '{}'); -- 同上：表名.列名 → 声明的类型
    v_table record;
BEGIN
    -- 每个实体的表；服务器上没有的 relation 为空，没有 id 列的 id_type 为空
    CREATE TEMP TABLE rx_entity_table AS
    SELECT e.place, d.*, format('%I.%I', d.schema, d."table") AS title, c.oid AS relation, i.atttypid AS id_type, false AS derived, false AS stale
    FROM jsonb_array_elements(p_tables) WITH ORDINALITY AS e(definition, place)
    CROSS JOIN LATERAL jsonb_to_record(e.definition)
        AS d(schema text, "table" text, entity text, junction text[], columns jsonb)
    LEFT JOIN pg_namespace n ON n.nspname = d.schema
    LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = d."table" AND c.relkind IN ('r', 'p')
    LEFT JOIN pg_attribute i ON i.attrelid = c.oid AND i.attname = 'id' AND NOT i.attisdropped;

    -- 早先建的中间表没有 id：照 @aiao/rx 的 junctionEntityId 推，设备再关联同一对时推上来的就是这一行。
    -- 推不了的（两端的列不在，或没有 uuid-ossp 扩展）留到下面，与别的问题一起列出来
    FOR v_table IN
        SELECT t.relation, t.title, format(
            'extensions.uuid_generate_v5(''9fb02b21-84d4-40f2-8847-bb5c3878b0e0'', concat(%s))',
            string_agg(format(
                '%L, replace(replace(%I::text, ''%%'', ''%%25''), ''|'', ''%%7C'')',
                format('%s|%s=', CASE WHEN k.place = 1 THEN format('rxdb-junction:v1:%s.%s', t.schema, t.entity) END, k.name), k.name
            ), ', ' ORDER BY k.place)
        ) AS id
        FROM rx_entity_table t
        CROSS JOIN LATERAL unnest(t.junction) WITH ORDINALITY AS k(name, place)
        JOIN pg_attribute a ON a.attrelid = t.relation AND a.attname = k.name AND NOT a.attisdropped
        WHERE t.id_type IS NULL AND EXISTS (
            SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'extensions' AND p.proname = 'uuid_generate_v5'
        )
        GROUP BY t.relation, t.title HAVING count(*) = 2
    LOOP
        EXECUTE format('ALTER TABLE %s ADD COLUMN id uuid', v_table.title);
        EXECUTE format(
            'ALTER TABLE %s ALTER COLUMN id TYPE uuid USING %s, ALTER COLUMN id SET DEFAULT gen_random_uuid(), '
            'ALTER COLUMN id SET NOT NULL, ADD UNIQUE (id)', v_table.title, v_table.id
        );
        UPDATE rx_entity_table SET id_type = 'uuid'::regtype, derived = true WHERE relation = v_table.relation;
    END LOOP;

    -- 应用声明的每一列，和表里现在的样子。work 是要做什么：add 缺的加上，convert 该是 JSON 却存成文本的改类型；
    -- clash 不动，只报出来：日志照数据库的类型写，布尔写成 true、金额写成带货币符号的文字，声明成别的类型的设备读不了
    CREATE TEMP TABLE rx_declared_column AS
    SELECT t.place AS table_place, x.place, t.relation, t.title, d.*, format_type(a.atttypid, a.atttypmod) AS held,
           format_type(COALESCE(NULLIF(y.typbasetype, 0), a.atttypid), a.atttypmod) AS plain, -- 域可能不许为空，换算时照它底下的类型
           pg_get_expr(h.adbin, h.adrelid) AS held_default, a.attnotnull AS filled_always, a.attgenerated <> '' AS computed, CASE
               WHEN a.attnum IS NULL THEN 'add'
               WHEN d.structured AND a.atttypid IN ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype) THEN 'convert'
               WHEN a.atttypid = 'boolean'::regtype AND NOT d.structured AND d.type <> 'boolean' THEN 'clash'
               WHEN a.atttypid = 'money'::regtype AND d.type IN ('integer', 'bigint', 'double precision') THEN 'clash'
           END AS work
    FROM rx_entity_table t
    CROSS JOIN LATERAL jsonb_array_elements(t.columns) WITH ORDINALITY AS x(definition, place)
    CROSS JOIN LATERAL (
        SELECT x.definition ->> 0 AS name, x.definition ->> 1 AS type, COALESCE(x.definition -> 2, '{}') AS rules,
               x.definition ->> 1 IN ('jsonb', 'text[]', 'double precision[]') AS structured
    ) d
    LEFT JOIN pg_attribute a ON a.attrelid = t.relation AND a.attname = d.name AND NOT a.attisdropped
    LEFT JOIN pg_type y ON y.oid = a.atttypid
    LEFT JOIN pg_attrdef h ON h.adrelid = a.attrelid AND h.adnum = a.attnum
    WHERE t.id_type IS NOT NULL;
    CREATE TEMP TABLE rx_changing_column AS SELECT * FROM rx_declared_column WHERE work IN ('add', 'convert');

    -- 先锁住要改的表：试着换算时看到的，就是后面改的
    FOR v_text IN SELECT title FROM rx_changing_column GROUP BY table_place, title ORDER BY table_place LOOP
        EXECUTE format('LOCK TABLE %s IN ACCESS EXCLUSIVE MODE', v_text);
    END LOOP;

    -- 重建过日志的库，重建之前的旧日志在留底表里，退回过旧版的有好几份：那时漏跑了这一份的，值只在那里
    EXECUTE concat_ws(' UNION ALL ', 'CREATE TEMP VIEW rx_old_log AS ' || v_log || 'public.rx_change',
        (SELECT string_agg(v_log || kept.log, ' UNION ALL ') FROM public.rx_kept_change_logs() AS kept));

    -- 日志里每条记录、每个要动的列最后的值。有分区的表日志不带内容，内容在历史里；换分区在日志里是一条删除加一条新增，
    -- 在历史里是一次修改，以历史的为准；上次重建时补的没有历史，同一次重建里同一条记录一删一增的就是（moved）。
    -- 编号对得上，还得是同一条记录：清空过日志的库，编号又从头数过。
    -- 删掉又重新建过的，只看重新建之后的（上次重建时给编号的旧写法补的那条删除不算，记录没有删过）。触发器记的新增（reborn），
    -- 那一刻表里没有这一行，前面说的都是另一条，哪怕没有删除：清空过表、停着触发器删过；
    -- 文本列只看设备写的，触发器记的是列里那段文本，说明不了应用存的是什么。
    CREATE TEMP TABLE rx_logged_value AS
    WITH logged AS (
        SELECT l.*, t.relation, t.id_type, l.bucket IS NOT NULL AND l."clientId" IS NULL AND l."transactionId" IS NOT NULL
               AND bool_or(l.type = 'DELETE') OVER same AND bool_or(l.type = 'INSERT') OVER same AS moved
        FROM rx_old_log l
        JOIN rx_entity_table t ON t.schema = l.namespace AND t.entity = l.entity
        WHERE l."branchId" = 'main' AND t.relation IN (SELECT relation FROM rx_changing_column)
        WINDOW same AS (PARTITION BY t.relation, l."entityId", l."transactionId")
    ), entry AS (
        SELECT l.relation, r.record_id, l.id, s.type, l."clientId", COALESCE(l.patch, h.patch) AS patch,
               s.type = 'DELETE' AND (l."clientId" IS NOT NULL OR l."entityId" = r.record_id) AS removes,
               s.type = 'INSERT' AND l."clientId" IS NULL AND l."transactionId" IS NULL AS reborn
        FROM logged l
        CROSS JOIN LATERAL (SELECT pg_temp.rx_record_id(l."entityId", l.id_type) AS record_id) r
        LEFT JOIN (
            SELECT DISTINCT ON ("changeId", namespace, entity, "entityId") "changeId", namespace, entity, "entityId", type, patch
            FROM public.rx_change_history WHERE "changeId" IS NOT NULL ORDER BY "changeId", namespace, entity, "entityId", id DESC
        ) h ON h."changeId" = l.id AND l.bucket IS NOT NULL
             AND h.namespace = l.namespace AND h.entity = l.entity AND h."entityId" = l."entityId"
        CROSS JOIN LATERAL (SELECT COALESCE(h.type, CASE WHEN l.moved THEN 'UPDATE' END, l.type) AS type) s
    ), created AS (
        SELECT *, max(id) FILTER (WHERE type = 'INSERT') OVER (PARTITION BY relation, record_id) AS created_at FROM entry
    ), removed AS (
        SELECT *, GREATEST(
                   max(id) FILTER (WHERE removes AND id < created_at) OVER (PARTITION BY relation, record_id),
                   max(id) FILTER (WHERE reborn) OVER (PARTITION BY relation, record_id) - 1
               ) AS removed_at
        FROM created
    )
    SELECT DISTINCT ON (r.relation, r.record_id, c.name) r.relation, r.record_id, c.name, r.patch -> c.name AS value
    FROM removed r
    JOIN rx_changing_column c ON c.relation = r.relation AND r.patch ? c.name
         AND (c.work = 'add' OR r."clientId" IS NOT NULL)
    WHERE r.record_id IS NOT NULL AND r.type <> 'DELETE' AND jsonb_typeof(r.patch) = 'object' AND r.id > COALESCE(r.removed_at, 0)
    ORDER BY r.relation, r.record_id, c.name, r.id DESC;
    ALTER TABLE rx_logged_value ADD PRIMARY KEY (relation, record_id, name);

    -- 外键指着的那一行已经不在的不填：设备存不下指向空处的行
    FOR v_text IN
        SELECT format(
            'DELETE FROM rx_logged_value v WHERE v.relation = %s AND v.name = %L AND NOT EXISTS ('
            'SELECT FROM %s p WHERE p.%I::text = pg_temp.rx_record_id(v.value #>> ''{}'', %s))',
            c.relation, c.name, p.oid::regclass, k.attname, k.atttypid
        )
        FROM rx_changing_column c
        JOIN pg_namespace n ON n.nspname = c.rules -> 'parent' ->> 0
        JOIN pg_class p ON p.relnamespace = n.oid AND p.relname = c.rules -> 'parent' ->> 1
        JOIN pg_attribute k ON k.attrelid = p.oid AND k.attname = c.rules -> 'parent' ->> 2 AND NOT k.attisdropped
        WHERE c.work = 'add'
    LOOP
        EXECUTE v_text;
    END LOOP;

    -- 必填、表里却允许为空的列，可能有空着的行：设备存不下。日志里有没有值、是不是后来才加的列，重建日志那一步才看得清，
    -- 名单和默认值留给它
    CREATE TEMP TABLE rx_required_column AS
    SELECT table_place, place, title, name, rules, CASE work WHEN 'convert' THEN 'jsonb' ELSE plain END AS type,
           computed, work IS NOT DISTINCT FROM 'convert' AS converted, COALESCE(held_default, 'NULL') ~ '^NULL(::|$)' AS bare,
           NULL::text AS declared, false AS empty
    FROM rx_declared_column WHERE rules ? 'required' AND NOT filled_always AND work IS DISTINCT FROM 'clash';

    -- 每种列类型一列，借它把日志里的值、声明的默认值换算成列的类型，与设备推送时同一套换算
    SELECT format('CREATE TEMP TABLE rx_typed (%s)', string_agg(format('%I %s', type, type), ', ')) INTO v_text
    FROM (SELECT type FROM rx_changing_column WHERE work = 'add' UNION SELECT type FROM rx_required_column) t;
    EXECUTE v_text;
    UPDATE rx_required_column SET declared = pg_temp.rx_declared_default(type, rules) WHERE NOT computed;

    CREATE TEMP TABLE rx_tried_column AS
    SELECT c.*, l.logged, l.declared, e.value, false AS rewrite, r.*
    FROM rx_changing_column c
    CROSS JOIN LATERAL (
        SELECT format('pg_temp.rx_logged(%s, id::text, %L)', c.relation, c.name) AS logged,
               CASE WHEN c.work = 'add' THEN pg_temp.rx_declared_default(c.type, c.rules) END AS declared
    ) l
    CROSS JOIN LATERAL (SELECT CASE
        WHEN c.work = 'add'
        THEN format('(jsonb_populate_record(NULL::pg_temp.rx_typed, jsonb_build_object(%1$L, %2$s))).%1$I', c.type, l.logged)
        ELSE format('pg_temp.rx_text_as_json(%I::text, %s)', c.name, l.logged)
    END AS value) e
    CROSS JOIN LATERAL pg_temp.rx_try_column(
        c.title, c.type, CASE WHEN c.work = 'convert' THEN format('%I', c.name) END, c.held_default, e.value, CASE
            WHEN c.work = 'convert' OR NOT c.rules ? 'required' OR l.declared IS NOT NULL THEN NULL
            WHEN c.rules ? 'parent' THEN 'required by the application, the value of %s of %s rows is missing or points to a row that is gone'
            ELSE 'required by the application, %s of %s rows have no value'
        END
    ) r;

    -- 每一样连同怎么办；提示里只写用得上的几句
    SELECT string_agg(E'\n  ' || p.line, '' ORDER BY p.table_place, p.place, p.line), string_agg(DISTINCT p.remedy, '; ') INTO v_text, v_hint
    FROM (
        SELECT place AS table_place, 0 AS place,
               format('%s (%s): %s', title, entity, CASE WHEN relation IS NULL THEN 'no such table' ELSE 'no "id" column' END) AS line,
               'create the tables' AS remedy
        FROM rx_entity_table WHERE id_type IS NULL
        UNION ALL
        SELECT place, 0, format('%s: declared as %s, another script of this command declares it as %s', title, entity, v_entities ->> title),
               'declare a table as the same entity in every application'
        FROM rx_entity_table WHERE v_entities ->> title <> entity
        UNION ALL
        SELECT c.table_place, 0, format(
            '%s: inherits from %s, change these columns yourself first: %s', c.title,
            (SELECT string_agg(i.inhparent::regclass::text, ', ' ORDER BY i.inhseqno) FROM pg_inherits i WHERE i.inhrelid = c.relation),
            string_agg(format('%I %s', c.name, CASE c.work WHEN 'add' THEN c.type ELSE 'jsonb' END), ', ' ORDER BY c.place)
        ), 'change the columns of tables that inherit from another one'
        FROM rx_changing_column c
        WHERE EXISTS (SELECT FROM pg_inherits i JOIN pg_class t ON t.oid = i.inhrelid WHERE t.oid = c.relation AND NOT t.relispartition)
        GROUP BY c.table_place, c.relation, c.title
        UNION ALL
        SELECT table_place, place, format('%s.%I: %s', title, name, problem), CASE
            WHEN problem LIKE 'required%'
            THEN 'for required columns, declare a default value and generate this script again, or add and fill the column yourself, or delete these rows'
            ELSE 'correct the values' END
        FROM rx_tried_column WHERE problem IS NOT NULL
        UNION ALL
        SELECT table_place, place, format('%s.%I: declared as %s, devices cannot read it from a %s column', title, name, type, held),
               'change the type of the column or of the property'
        FROM rx_declared_column WHERE work = 'clash'
        UNION ALL
        SELECT t.table_place, d.place, d.line, 'drop what uses the columns, create it again at the end of the same command'
        FROM (SELECT DISTINCT table_place, relation, title FROM rx_tried_column WHERE work = 'convert') t
        CROSS JOIN LATERAL pg_temp.rx_try_dependents(t.relation, t.title) d
        UNION ALL
        SELECT table_place, 0, format(
            '%s: authenticated has privileges on single columns only, add these columns and grant them first: %s',
            title, string_agg(format('%I %s', name, concat_ws(' DEFAULT ', type, declared)), ', ' ORDER BY place)
        ), 'add and grant the columns'
        FROM (
            SELECT table_place, place, relation, title, name, type, declared FROM rx_tried_column WHERE work = 'add'
            UNION ALL
            SELECT place, 0, relation, title, 'id', 'uuid', NULL FROM rx_entity_table WHERE derived
        ) c
        WHERE EXISTS (
            SELECT FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS privilege
            WHERE has_any_column_privilege('authenticated', c.relation, privilege)
              AND NOT has_table_privilege('authenticated', c.relation, privilege)
        )
        GROUP BY table_place, title
    ) p;
    IF v_text IS NOT NULL THEN
        RAISE EXCEPTION 'rx: check these before the tables are completed, nothing was changed%', v_text
            USING HINT = v_hint || '; then run the whole upgrade again';
    END IF;

    -- 带上声明的默认值，跟设备上的一样：原来就有的行当场取它；旧版应用以后推上来的、后台直接插入的，没写这一列的也取它
    FOR v_text IN
        SELECT format('ALTER TABLE %s %s', title, string_agg(format('ADD COLUMN %I %s', name, concat_ws(' DEFAULT ', type, declared)), ', ' ORDER BY place))
        FROM rx_tried_column WHERE work = 'add' GROUP BY table_place, title ORDER BY table_place
    LOOP
        EXECUTE v_text;
    END LOOP;

    -- 部署方早先加列时给旧行的默认值，后来去掉了也还在系统表里，重建日志那一步靠它认出「这个值不是谁写的」。
    -- 下面重写整张表会把它弄丢，先记下来
    PERFORM set_config('rx.given_defaults', (
        SELECT COALESCE(NULLIF(current_setting('rx.given_defaults', true), ''), '{}')::jsonb
            || COALESCE(jsonb_object_agg(format('%s.%I', c.title, a.attname), to_jsonb(a.attmissingval) -> 0), '{}')
        FROM (SELECT DISTINCT relation, title FROM rx_changing_column) c
        JOIN pg_attribute a ON a.attrelid IN (SELECT c.relation UNION SELECT relid FROM pg_partition_tree(c.relation))
        WHERE a.atthasmissing AND NOT a.attisdropped
    )::text, true);

    -- 一张表只重写一次；没有值可填的表不重写。允许为空的列，设备最后写的是空就留空，不取默认值
    UPDATE rx_tried_column c SET rewrite = c.work = 'convert' OR c.filled > 0
        OR c.declared IS NOT NULL AND NOT c.rules ? 'required'
        AND EXISTS (SELECT FROM rx_logged_value v WHERE v.relation = c.relation AND v.name = c.name);
    FOR v_text IN
        SELECT format('ALTER TABLE %s %s', title, string_agg(CASE
            WHEN work = 'convert' THEN format('ALTER COLUMN %1$I DROP DEFAULT, ALTER COLUMN %1$I TYPE jsonb USING %2$s', name, value)
                || COALESCE(format(', ALTER COLUMN %I SET DEFAULT (', name) || held_default || ')::text::jsonb', '')
            WHEN rules ? 'required' THEN format('ALTER COLUMN %1$I TYPE %2$s USING COALESCE(%3$s, %1$I)', name, type, value)
            -- 日志里没有值的保持原样。不写 IS NULL：分成几块的表，PostgreSQL 换算第二块时会报 unrecognized node type
            ELSE format('ALTER COLUMN %1$I TYPE %2$s USING CASE COALESCE(jsonb_typeof(%4$s), '''') WHEN '''' THEN %1$I ELSE %3$s END', name, type, value, logged)
        END, ', ' ORDER BY place))
        FROM rx_tried_column WHERE rewrite GROUP BY table_place, title ORDER BY table_place
    LOOP
        EXECUTE v_text;
    END LOOP;

    FOR v_text IN
        SELECT format('ALTER TABLE %s %s', title, string_agg(format('ALTER COLUMN %I SET DEFAULT %s', name, declared), ', ' ORDER BY place))
        FROM rx_required_column WHERE bare AND declared IS NOT NULL GROUP BY table_place, title ORDER BY table_place
    LOOP
        EXECUTE v_text;
    END LOOP;
    FOR v_text IN
        SELECT format(
            'UPDATE rx_required_column SET empty = EXISTS (SELECT FROM %3$s%1$s WHERE %2$I IS NULL) WHERE title = %1$L AND name = %2$L',
            q.title, q.name, CASE c.relkind WHEN 'p' THEN '' ELSE 'ONLY ' END
        )
        FROM rx_required_column q
        JOIN pg_class c ON c.oid = q.title::regclass
        WHERE q.declared IS NOT NULL
    LOOP
        EXECUTE v_text;
    END LOOP;

    FOR v_text IN
        SELECT a.line FROM (
            SELECT place AS table_place, 0 AS place, format('added %s.id as uuid, derived from both ends', title) AS line
            FROM rx_entity_table WHERE derived
            UNION ALL
            SELECT table_place, place, CASE
                WHEN work = 'add'
                THEN format('added %s.%I as %s, %s of %s rows filled from the change log', title, name, concat_ws(' DEFAULT ', type, declared), filled, total)
                ELSE format('changed %s.%I from %s to jsonb', title, name, held)
            END FROM rx_tried_column
            UNION ALL
            SELECT table_place, place, format('%s.%I now has the default %s', title, name, declared)
            FROM rx_required_column WHERE bare AND declared IS NOT NULL
            UNION ALL
            -- 只提一声：有的类型两边都读得了（uuid 与 text），停下来会挡住本来能用的部署
            SELECT table_place, place, format(
                '%s.%I is declared as %s here and as %s by another script of this command, check that every application can read the column',
                title, name, type, v_types ->> format('%s.%I', title, name)
            ) FROM rx_declared_column WHERE v_types ->> format('%s.%I', title, name) <> type
        ) a ORDER BY a.table_place, a.place, a.line
    LOOP
        RAISE NOTICE 'rx: %', v_text;
    END LOOP;

    -- 加上的外键列照声明的关系建外键：以后对方那一行删掉，这一行跟着删、改成空或者不让删，数据库和设备上才一样。
    -- 建不了的（对方的主键不唯一、类型对不上）说一声，接着往下做
    FOR v_table IN
        SELECT format('%s.%I', title, name) AS title, format('%I.%I (%I)', p.key ->> 0, p.key ->> 1, p.key ->> 2) || COALESCE(
                   ' ON DELETE ' || (rules ->> 'onDelete'), ''
               ) AS parent, format('ALTER TABLE %s ADD FOREIGN KEY (%I) REFERENCES ', title, name) AS statement
        FROM rx_tried_column
        CROSS JOIN LATERAL (SELECT rules -> 'parent' AS key) p
        WHERE work = 'add' AND rules ? 'parent' ORDER BY table_place, place
    LOOP
        BEGIN
            EXECUTE v_table.statement || v_table.parent;
            RAISE NOTICE 'rx: % now references %', v_table.title, v_table.parent;
        EXCEPTION WHEN undefined_table OR undefined_column OR wrong_object_type OR invalid_foreign_key OR datatype_mismatch
            OR foreign_key_violation OR insufficient_privilege THEN
            RAISE NOTICE 'rx: % has no foreign key, %', v_table.title, SQLERRM;
        END;
    END LOOP;

    -- 触发器记的实体名、登记表里的表名都对才算登记过；刚补上更新时间的也要再登记一次，才有自动改时间的触发器。
    -- 平时登记有分区的表，会删掉它没写分区的旧日志；这里先留着，重建日志那一步照它们认出推过的修改，再移去留底。
    -- 登记了哪些也留给那一步：限制了谁能读、又没有分区的，要问过人
    PERFORM set_config('rx.keep_change_log', 'on', true);
    FOR v_table IN
        SELECT t.* FROM rx_entity_table t
        WHERE NOT EXISTS (
            SELECT FROM public.rx_synced_entity(t.relation) s WHERE s.namespace = t.schema AND s.entity = t.entity
        ) OR NOT EXISTS (
            SELECT FROM public.rx_sync_entity r
            WHERE r.namespace = t.schema AND r.entity = t.entity AND r."tableName" = t."table"
        ) OR EXISTS (
            SELECT FROM rx_tried_column c WHERE c.relation = t.relation AND c.name = 'updatedAt' AND c.work = 'add'
        )
        ORDER BY t.place
    LOOP
        PERFORM public.rx_enable_sync_for_table(v_table."table", v_table.schema, v_table.entity);
        RAISE NOTICE 'rx: registered % as %', v_table.title, v_table.entity;
        PERFORM set_config('rx.registered_tables', (
            COALESCE(NULLIF(current_setting('rx.registered_tables', true), ''), '[]')::jsonb || to_jsonb(v_table.title)
        )::text, true);
        EXECUTE format(
            'UPDATE rx_entity_table t SET stale = EXISTS (SELECT FROM %s) OR EXISTS ('
            'SELECT FROM rx_old_log l WHERE l.namespace = t.schema AND l.entity = t.entity) WHERE t.place = %s', v_table.title, v_table.place
        );
    END LOOP;
    PERFORM set_config('rx.keep_change_log', v_kept, true);

    -- 重建日志时要问人：列空着、旧日志里却有别的值，要哪个？这次加上的列已经照日志填过，没填的是有意留空的，不用再问
    PERFORM set_config('rx.completed_columns', (
        SELECT COALESCE(NULLIF(current_setting('rx.completed_columns', true), ''), '[]')::jsonb
            || COALESCE(jsonb_agg(format('%s.%I', title, name) ORDER BY table_place, place), '[]')
        FROM rx_tried_column WHERE work = 'add'
    )::text, true);
    -- 空着的行由重建那一步填上默认值；没有默认值、算出来的列填不了，它列出来停下。
    -- defaulted：默认值是这次才带上的，表里跟它相同的值不是它填的；converted：这一列这次还改过类型
    PERFORM set_config('rx.required_columns', (
        SELECT COALESCE(NULLIF(current_setting('rx.required_columns', true), ''), '[]')::jsonb || COALESCE(jsonb_agg(jsonb_build_object(
            'title', title, 'name', name, 'value', declared, 'defaulted', bare AND declared IS NOT NULL, 'converted', converted
        ) ORDER BY table_place, place), '[]')
        FROM rx_required_column
    )::text, true);
    PERFORM set_config('rx.declared_entities', (v_entities || COALESCE((SELECT jsonb_object_agg(title, entity) FROM rx_entity_table), '{}'))::text, true);
    PERFORM set_config('rx.declared_types', (
        COALESCE((SELECT jsonb_object_agg(format('%s.%I', title, name), type) FROM rx_declared_column), '{}') || v_types
    )::text, true);
    -- 设备认得哪些列，照什么规则：日志从没提过这一列的行，设备自己填声明的默认值。前面别的应用也声明了同一列的，
    -- 有一边要求必填就算必填，默认值两边一样才算有
    PERFORM set_config('rx.declared_columns', (
        SELECT v.declared || COALESCE((
            SELECT jsonb_object_agg(c.title, CASE WHEN c.earlier IS NULL THEN c.rules ELSE (
                SELECT COALESCE(jsonb_object_agg(key, value), '{}') FROM jsonb_each(c.earlier || c.rules)
                WHERE key = 'required' OR c.earlier -> key = c.rules -> key
            ) END)
            FROM (
                SELECT d.title, d.rules, v.declared -> d.title AS earlier
                FROM (SELECT format('%s.%I', title, name) AS title, rules - ARRAY['parent', 'onDelete'] AS rules FROM rx_declared_column) d
            ) c
        ), '{}')
        FROM (SELECT COALESCE(NULLIF(current_setting('rx.declared_columns', true), ''), '{}')::jsonb AS declared) v
    )::text, true);
    -- 日志跟不上的表：刚登记的，照日志填过值、改过类型的，有空行要填的。以前重建过日志的库，照这个名单认出要再重建一次。
    -- 只多了带默认值的列不算：日志里没提过这一列，设备自己就填上同一个默认值。创建、更新时间除外，每台设备填的不一样
    PERFORM set_config('rx.completed_tables', (
        SELECT COALESCE(NULLIF(current_setting('rx.completed_tables', true), ''), '[]')::jsonb || COALESCE(jsonb_agg(t.title ORDER BY t.place), '[]')
        FROM rx_entity_table t
        WHERE t.stale OR t.derived OR EXISTS (
            SELECT FROM rx_tried_column c WHERE c.relation = t.relation AND c.total > 0 AND (c.rewrite OR c.rules ? 'now')
        ) OR EXISTS (SELECT FROM rx_required_column q WHERE q.title = t.title AND q.empty)
    )::text, true);

    DROP VIEW rx_old_log;
    DROP TABLE rx_entity_table, rx_declared_column, rx_changing_column, rx_logged_value, rx_required_column, rx_typed, rx_tried_column;
END;
$$;

-- 应用声明的表和列；中间表由两端的关系推出来，只存本机的实体不在里面
DO $do$
DECLARE
    v_tables jsonb := $tables$[
  {"schema":"public","table":"folders","entity":"Folder","columns":[
    ["id","uuid"],
    ["createdAt","timestamptz",{"required":true,"now":true}],
    ["updatedAt","timestamptz",{"required":true,"now":true}],
    ["createdBy","varchar"],
    ["updatedBy","varchar"],
    ["name","varchar",{"required":true}]
  ]},
  {"schema":"public","table":"todos","entity":"Todo","columns":[
    ["id","uuid"],
    ["createdAt","timestamptz",{"required":true,"now":true}],
    ["updatedAt","timestamptz",{"required":true,"now":true}],
    ["createdBy","varchar"],
    ["updatedBy","varchar"],
    ["title","varchar",{"required":true}],
    ["meta","jsonb"],
    ["color","varchar"],
    ["size","integer"],
    ["folderId","uuid",{"parent":["public","folders","id"],"onDelete":"SET NULL"}]
  ]},
  {"schema":"public","table":"tags","entity":"Tag","columns":[
    ["id","uuid"],
    ["createdAt","timestamptz",{"required":true,"now":true}],
    ["updatedAt","timestamptz",{"required":true,"now":true}],
    ["createdBy","varchar"],
    ["updatedBy","varchar"],
    ["label","varchar",{"required":true}]
  ]}
]$tables$; -- 先放进变量：写在调用里的话，停下来时报错后面会跟着整份声明
BEGIN
    PERFORM pg_temp.rx_complete_tables(v_tables);
END;
$do$;

DROP FUNCTION pg_temp.rx_complete_tables(jsonb), pg_temp.rx_try_dependents(oid, text),
    pg_temp.rx_try_column(text, text, text, text, text, text), pg_temp.rx_declared_default(text, jsonb),
    pg_temp.rx_text_as_json(text, jsonb), pg_temp.rx_logged(oid, text, text), pg_temp.rx_record_id(text, oid);

NOTIFY pgrst, 'reload schema';
