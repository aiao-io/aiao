-- ============================================
-- AiaoRX 生产增量迁移：照业务表把 main 的日志重做一遍（US-250）
-- ============================================
-- 用途: 升级之前写下的日志跟业务表可能对不上，新设备照着拉，得到的就不是数据库里的样子。这里重做一次：
--   1. 照旧日志与历史补出推送回执和客户端编号归属：升级前推过的，升级后再推一次认得出来；
--   2. 没有分区的表：旧日志整份移进 rx_change_before_rebuild（客户端读不到），每条现有的记录写一条整行的新增，
--      每条已经没有的记录写一条删除；编辑时间与每一列最后改的时间都沿用旧日志的；
--   3. 有分区的表：日志不带内容，拉取时读的就是业务表。旧日志留着，只给跟业务表对不上的记录补一条；
--   4. 先后排得让设备停在哪一条之后都存得下；互相等着的（互相引用、换过名字），挑一条先写成过渡的样子，最后补一条写上真的；
--   5. 核对：没有分区的表，每条记录的日志落完必须就是它在业务表里的样子，差一条就整批退回。
-- 代价: 每台设备升级后第一次拉取，会把没有分区的表整份重拉一次。设备上还没推的修改按编辑时间比，照样留着。
-- 执行: 升级命令里排在 02、04、自己的覆盖与补齐脚本（@aiao/supabase-sql 的 entityTablesSql() 生成）之后，
--   生产权限脚本之前，同一个事务。重做是一整条语句：连接的角色设了语句时限的，命令开头先 SET statement_timeout = 0。
--   做过的库（有 rx_change_before_rebuild）再执行，先拿日志跟业务表比，都对得上就什么都不动。对不上的才再做一次：
--   补齐脚本这次又登记了有记录的表、填了值、改了列的类型的；升级之后自己登记了表、加了列、填了值，或者停着触发器
--   加过、改过、删过行的。所以漏跑过补齐脚本的、几个应用先后补齐的、自己动手补过的，重跑整条命令就补上。
--   换下来的旧日志要留着，退回旧版时改了名的也是：后来才加的列，设备以前写过什么只有它们知道。
--   退回旧版用 rx-change-log-downgrade.sql。
-- 会停下来: 下面几种要人先看过，一次列全再报错，这时什么都没改：
--   - 没有分区、读取策略又不对所有登录用户开放的表：没有分区的日志登录用户都读得到，重做会给它的每一行写一条。
--     自己在 rx_change 上加过同样限制的也会停：策略是任意的 SQL，脚本判断不了两边是不是同一个限制；
--   - 两张表登记成同一个实体：重做只写登记表 rx_sync_entity 里记着的那一张；
--   - 后来才加的列：表里是空的或默认值，日志里却有别的值，而推这个值的时候表里还没有这一列。要留日志里的值，
--     执行前点名，名字照报错里印的抄，逗号隔开；脚本只填列出来的那些行，不触发触发器，不动更新时间：
--       SET rx.change_log_fill = 'public.todos.color, public.todos.size';
--   - 日志里有、表却没登记的实体；日志里有值、表里却没有的列；设备写的是 JSON、表里却是文本的列。
--     用了补齐脚本就不为这三种停：应用声明的它都补齐了，剩下的是应用不再声明的，只报一行 NOTICE。
--     几个应用共用一个库的，每个应用的补齐脚本都要放进来。
--   逐行看过、照数据库里现在的样子就行的，执行前确认：
--       SET rx.change_log_confirmed = 'on';
--   下面三种确认不了，要先改好：
--   - 应用要求必填的列，有的行空着，应用又没有声明默认值：设备存不下这样的行。声明了默认值的，脚本替这些行填上；
--   - 要填的值（点名的，或者声明的默认值），表上的约束（唯一、检查）不让填；
--   - 点名的列写错了名字，或者没有要填的。以前重做过、那次填过的不算。
-- ============================================

-- 日志里的编号是文本，照 id 列的类型写成库里的样子（同一个 uuid 可能有大小写之分）；这个类型存不下的返回空
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_id(p_type text, p_id text)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_id text;
BEGIN
    IF p_type IN ('text', 'character varying')
        OR p_type = 'uuid' AND p_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
        RETURN p_id;
    END IF;
    BEGIN
        EXECUTE format('SELECT to_jsonb($1::%s) #>> ''{}''', p_type) INTO v_id USING p_id;
    EXCEPTION WHEN data_exception OR integrity_constraint_violation THEN
        v_id := NULL;
    END;
    RETURN v_id;
END;
$$;

-- 日志里的一个值照列的类型读一遍，写成库里的样子；这一列存不下的返回空
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_value(p_type text, p_value jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_value jsonb;
BEGIN
    BEGIN
        EXECUTE format('SELECT to_jsonb(read.value) FROM jsonb_to_record(jsonb_build_object(''value'', $1)) AS read(value %s)', p_type)
        INTO v_value USING p_value;
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR syntax_error THEN
        v_value := NULL;
    END;
    RETURN v_value;
END;
$$;

-- 日志里的一行照表现在的列读一遍。列后来删了、改了类型的，旧值不要：写日志时按列的类型比唯一值，存不下的会报错
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_fitted(p_table regclass, p_row jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_row jsonb;
BEGIN
    BEGIN
        EXECUTE format('SELECT to_jsonb(jsonb_populate_record(NULL::%s, $1))', p_table) INTO v_row USING p_row;
        RETURN (SELECT jsonb_object_agg(key, value) FROM jsonb_each(v_row) WHERE p_row ? key);
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR syntax_error THEN
        -- 有存不下的，一列一列地读
        RETURN (
            SELECT jsonb_object_agg(col.attname, fitted.value)
            FROM pg_attribute AS col
            CROSS JOIN LATERAL pg_temp.rx_rebuild_value(format_type(col.atttypid, col.atttypmod), p_row->col.attname::text) AS fitted(value)
            WHERE col.attrelid = p_table AND col.attnum > 0 AND NOT col.attisdropped AND fitted.value IS NOT NULL
        );
    END;
END;
$$;

-- 一个值照日志的写法：时间列换成 UTC 毫秒带 Z。日志里的时间只到毫秒，拿它跟表里的比之前两边都要过一遍
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_written(p_value jsonb, p_name text, p_times text[])
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    SELECT CASE WHEN p_value IS NOT NULL THEN public.rx_mark_utc(jsonb_build_object(p_name, p_value), p_times)->p_name END
$$;

-- 一列的默认值：现在的，和加这一列时给旧行的（后来去掉了默认值也还在；PostgreSQL 分区表的记在各个分块上）。
-- p_added：现在的默认值是补齐脚本这次才带上的，哪一行都不是它填的，不算。
-- 每次算出来都不一样的不求值：没有哪一行认得出是它填的，用到序列的还会把号用掉
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_defaults(p_table oid, p_name text, p_added boolean)
RETURNS jsonb[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_defaults jsonb[] := ARRAY(
        SELECT to_jsonb(attmissingval)->0 FROM pg_attribute
        WHERE attname = p_name AND atthasmissing AND attrelid IN (SELECT p_table UNION SELECT relid FROM pg_partition_tree(p_table))
        UNION ALL
        -- 补齐脚本重写过的表，系统表里已经没有了，它动手之前记下来的
        SELECT given.value
        FROM pg_class AS held
        JOIN pg_namespace AS nsp ON nsp.oid = held.relnamespace
        CROSS JOIN LATERAL (
            SELECT COALESCE(NULLIF(current_setting('rx.given_defaults', true), ''), '{}')::jsonb->format('%I.%I.%I', nsp.nspname, held.relname, p_name)
        ) AS given(value)
        WHERE held.oid = p_table AND given.value IS NOT NULL
    );
    v_expression text;
    v_value jsonb;
BEGIN
    SELECT format('(%s)::%s', pg_get_expr(held.adbin, held.adrelid), format_type(col.atttypid, col.atttypmod)) INTO v_expression
    FROM pg_attribute AS col
    JOIN pg_attrdef AS held ON held.adrelid = col.attrelid AND held.adnum = col.attnum
    WHERE col.attrelid = p_table AND col.attname = p_name AND NOT p_added AND NOT EXISTS (
        SELECT FROM pg_depend AS used
        JOIN pg_proc AS proc ON proc.oid = used.refobjid
        WHERE used.classid = 'pg_attrdef'::regclass AND used.objid = held.oid AND used.refclassid = 'pg_proc'::regclass AND proc.provolatile = 'v'
    );
    IF v_expression IS NOT NULL AND v_expression !~* 'nextval' THEN
        BEGIN
            EXECUTE format('SELECT to_jsonb(%s)', v_expression) INTO v_value;
        EXCEPTION WHEN OTHERS THEN
            v_value := NULL;
        END;
        v_defaults := v_defaults || v_value;
    END IF;
    RETURN v_defaults;
END;
$$;

-- 停用这几张表上开着的用户触发器（给了名字就只停那一个），返回停了哪些、原来是什么状态
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_pause(p_tables oid[], p_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_paused jsonb := '[]';
    v_trigger record;
BEGIN
    FOR v_trigger IN
        SELECT tgrelid::regclass::text AS relation, tgname::text AS name,
               CASE tgenabled WHEN 'R' THEN 'ENABLE REPLICA' WHEN 'A' THEN 'ENABLE ALWAYS' ELSE 'ENABLE' END AS state
        FROM pg_trigger
        WHERE tgrelid = ANY (p_tables) AND NOT tgisinternal AND tgenabled <> 'D' AND tgname = COALESCE(p_name, tgname)
    LOOP
        EXECUTE format('ALTER TABLE ONLY %s DISABLE TRIGGER %I', v_trigger.relation, v_trigger.name);
        v_paused := v_paused || to_jsonb(v_trigger);
    END LOOP;
    RETURN v_paused;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_resume(p_paused jsonb)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_trigger record;
BEGIN
    FOR v_trigger IN SELECT * FROM jsonb_to_recordset(p_paused) AS paused(relation text, name text, state text) LOOP
        EXECUTE format('ALTER TABLE ONLY %s %s TRIGGER %I', v_trigger.relation, v_trigger.state, v_trigger.name);
    END LOOP;
END;
$$;

-- 登记了哪些表：以生效的同步触发器为准。分区列用它在表里的名字：rx_bucket，或 0.0.30 改名之前建的 rxdb_bucket。
-- 几张表登记成同一个实体的，kept 是登记表里记着的那一张
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_registered()
RETURNS TABLE (relation oid, title text, namespace text, entity text, id_type text, bucket_column text, kept text)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT sync.tgrelid, format('%I.%I', nsp.nspname, rel.relname), synced.namespace, synced.entity, format_type(id.atttypid, -1), (
               SELECT min(attname::text) FROM pg_attribute
               WHERE attrelid = sync.tgrelid AND attname IN ('rx_bucket', 'rxdb_bucket') AND NOT attisdropped
           ), first_value(format('%I.%I', nsp.nspname, rel.relname)) OVER (
               PARTITION BY synced.namespace, synced.entity
               ORDER BY (listed."tableName" = rel.relname) DESC NULLS LAST, sync.tgrelid DESC
           )
    FROM pg_trigger AS sync
    JOIN pg_class AS rel ON rel.oid = sync.tgrelid
    JOIN pg_namespace AS nsp ON nsp.oid = rel.relnamespace
    CROSS JOIN LATERAL public.rx_synced_entity(sync.tgrelid) AS synced
    LEFT JOIN public.rx_sync_entity AS listed ON listed.namespace = synced.namespace AND listed.entity = synced.entity
    JOIN pg_attribute AS id ON id.attrelid = sync.tgrelid AND id.attname = 'id' AND NOT id.attisdropped
    WHERE sync.tgfoid = 'public.rx_log_change_trigger'::regproc AND sync.tgparentid = 0 AND sync.tgenabled IN ('O', 'A');
END;
$$;

-- 加了分区列、去掉了分区列，却没有重新登记的：登记表里还是以前的样子，这张表按分区拉不到。替它登记
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_register()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_table record;
BEGIN
    FOR v_table IN
        SELECT registered.title, listed.* FROM pg_temp.rx_rebuild_registered() AS registered
        JOIN public.rx_sync_entity AS listed USING (namespace, entity)
        WHERE registered.title = registered.kept AND registered.bucket_column IS DISTINCT FROM listed."bucketColumn"
        ORDER BY registered.title COLLATE "C"
    LOOP
        PERFORM public.rx_enable_sync_for_table(v_table."tableName", v_table.namespace, v_table.entity);
        RAISE NOTICE 'rx: registered % as %', v_table.title, v_table.entity;
    END LOOP;
END;
$$;

-- 业务表在查询里的写法：只读它自己的行。被别的表继承着的（INHERITS），子表的行归子表的实体，不能再算上级的一份；
-- 分区表的行都在各个分块里，照旧
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_own_rows(p_table oid)
RETURNS text
LANGUAGE sql
STABLE
AS $$
    SELECT CASE WHEN relkind <> 'p' THEN 'ONLY ' ELSE '' END || oid::regclass FROM pg_class WHERE oid = p_table
$$;

-- 上次重做时是什么样子，记在留底表的说明里，没重做过的为空。
-- columns：有哪些表、各有哪些列（表名 → 列名 → 设备上有没有，说不准的为空）；lastId：那时日志编到几号
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN COALESCE((
        SELECT noted.state::jsonb
        FROM public.rx_kept_change_logs() WITH ORDINALITY AS kept(log, last_id, place)
        CROSS JOIN LATERAL substring(obj_description(kept.log, 'pg_class') FROM 'State at that time: (.*)') AS noted(state)
        WHERE noted.state IS NOT NULL ORDER BY kept.place LIMIT 1
    ), '{"columns": {}}');
EXCEPTION WHEN invalid_text_representation THEN
    RETURN '{"columns": {}}'; -- 说明被人改过，读不懂的当没记过
END;
$$;

-- 有分区的表，设备上有哪些列：应用声明的、设备写过的。只有服务端才有的列，设备上没有
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_on_device(p_table oid, p_title text, p_namespace text, p_entity text)
RETURNS text[]
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(array_agg(attname::text), '{}') FROM pg_attribute
    WHERE attrelid = p_table AND attnum > 0 AND NOT attisdropped AND (
        COALESCE(NULLIF(current_setting('rx.declared_columns', true), ''), '{}')::jsonb ? format('%s.%I', p_title, attname) OR EXISTS (
            SELECT FROM public.rx_change_history
            WHERE namespace = p_namespace AND entity = p_entity AND "branchId" = 'main' AND "clientId" IS NOT NULL
              AND jsonb_typeof(patch) = 'object' AND patch ? attname::text
        )
    )
$$;

-- 要看的几样东西，不管要不要重做都用得上：日志连同换下来的旧日志，登记了哪些表、各有哪些列，应用要求必填的列，要人先看过的。
-- 用完由 rx_rebuild_close 收走
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_open()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_declared jsonb := COALESCE(NULLIF(current_setting('rx.declared_columns', true), ''), '{}');
    v_state jsonb;
    v_rebuilt boolean;
    v_log regclass;
BEGIN
    IF to_regclass('public.rx_change_before_rebuild') IS NULL THEN
        CREATE TABLE public.rx_change_before_rebuild (LIKE public.rx_change);
        ALTER TABLE public.rx_change_before_rebuild ENABLE ROW LEVEL SECURITY;
        REVOKE ALL ON public.rx_change_before_rebuild FROM PUBLIC, anon, authenticated;
    END IF;
    -- 那时没登记的表、那时还没有的列，设备写过什么只有换下来的旧日志里才有。退回过旧版的有好几份
    EXECUTE 'CREATE TEMP VIEW rx_rebuild_kept AS ' || (SELECT string_agg('SELECT * FROM ' || log, ' UNION ALL ') FROM public.rx_kept_change_logs());
    CREATE TEMP VIEW rx_rebuild_log AS SELECT * FROM public.rx_change UNION ALL SELECT * FROM rx_rebuild_kept;
    -- 刚恢复的库、刚写过一大批的库，这几张表还没有统计信息
    FOR v_log IN
        SELECT log FROM (
            VALUES ('public.rx_change'::regclass), ('public.rx_change_history'::regclass) UNION ALL SELECT log FROM public.rx_kept_change_logs()
        ) AS used(log)
        JOIN pg_class ON pg_class.oid = used.log
        WHERE NOT EXISTS (SELECT FROM pg_stats WHERE schemaname = 'public' AND tablename = pg_class.relname)
    LOOP
        EXECUTE format('ANALYZE %s', v_log);
    END LOOP;

    -- since：上次重做时日志编到几号；late：那时还没有这张表；added：那以后才加的列，和它的类型。下面几样说的都是设备：
    --   skipped 它收不到、用不上的列；own 日志从没提过的列，它自己填什么；required 不许空着的列，和日志没写它时设备填不填得上；
    --   known 设备上有的列，fresh 其中上次重做时还没有的（那时还没有这张表的，是空的），kept_known 连同以前重做时就有的（几个应用
    --   轮流部署，这次的命令里没声明）：只有有分区的表才看，编号、分区和时间不算。
    -- 用这一版新装、从没重做过的库，没有「上次重做之后才加的列」：日志从头就照业务表写
    v_state := pg_temp.rx_rebuild_state();
    v_rebuilt := v_state ? 'lastId' OR EXISTS (SELECT FROM rx_rebuild_kept);
    CREATE TEMP TABLE rx_rebuild_table ON COMMIT DROP AS
    SELECT registered.*, (v_state->>'lastId')::integer AS since, NOT v_state->'columns' ? registered.title AS late, col.*
    FROM pg_temp.rx_rebuild_registered() AS registered
    CROSS JOIN LATERAL (
        SELECT public.rx_hidden_columns(registered.relation) AS hidden, CASE WHEN registered.bucket_column IS NOT NULL
            THEN pg_temp.rx_rebuild_on_device(registered.relation, registered.title, registered.namespace, registered.entity) END AS names
        OFFSET 0 -- 不写的话规划器把它并进外面，每一列都要把历史翻一遍
    ) AS device
    CROSS JOIN LATERAL (
        SELECT COALESCE(jsonb_object_agg(name, type) FILTER (WHERE v_rebuilt AND held IS NULL AND NOT hidden AND NOT computed AND NOT stamped), '{}') AS added,
               COALESCE(array_agg(name) FILTER (WHERE hidden OR unused), '{}') AS skipped,
               jsonb_object_agg(name, own) AS own,
               COALESCE(jsonb_object_agg(name, COALESCE(rules ?| ARRAY['default', 'now'], false)) FILTER (WHERE needed AND NOT hidden), '{}') AS required,
               COALESCE(array_agg(name) FILTER (WHERE known), '{}') AS known,
               -- 说不准的（那次没有补齐脚本，设备也还没写过），这次声明了才看：设备头一回写它，不等于这一列是新的
               COALESCE(array_agg(name) FILTER (WHERE v_state->'columns' ? registered.title AND known AND (
                   held IS DISTINCT FROM 'true' AND (rules IS NOT NULL OR held IS DISTINCT FROM 'null')
               )), '{}') AS fresh,
               COALESCE(array_agg(name) FILTER (WHERE known OR held = 'true'), '{}') AS kept_known
        FROM (
            SELECT part.*, name = ANY (device.names) AND NOT hidden AND NOT unused AND NOT stamped
                           AND name NOT IN ('id', registered.bucket_column) AS known
            FROM (
                SELECT live.attname::text AS name, listed.type, v_state->'columns'->registered.title->live.attname::text AS held, listed.rules,
                       live.attgenerated = 'v' OR live.attname = ANY (device.hidden) AS hidden,
                       live.attgenerated <> '' AS computed, live.attname IN ('createdAt', 'updatedAt') AS stamped,
                       -- 补齐脚本声明过这张表的，照它声明的：没声明的列只有服务端才有。没有补齐脚本的，看数据库自己的
                       listed.rules IS NULL AND table_listed AS unused,
                       CASE WHEN table_listed THEN listed.rules ? 'required' ELSE live.attnotnull END AS needed,
                       COALESCE(CASE WHEN listed.rules ? 'default' THEN pg_temp.rx_rebuild_value(listed.type, listed.rules->'default') END, 'null') AS own
                FROM (
                    SELECT col.*, bool_or(v_declared ? format('%s.%I', registered.title, col.attname)) OVER () AS table_listed
                    FROM pg_attribute AS col WHERE col.attrelid = registered.relation AND col.attnum > 0 AND NOT col.attisdropped
                ) AS live
                CROSS JOIN LATERAL (
                    SELECT format_type(live.atttypid, live.atttypmod) AS type, v_declared->format('%s.%I', registered.title, live.attname) AS rules
                ) AS listed
            ) AS part
        ) AS part
    ) AS col;
    -- 两张表登记成同一个实体的（换了张新表，旧表的触发器还开着），以登记表里记着的那张为准，另一张先请人看
    CREATE TEMP TABLE rx_rebuild_double ON COMMIT DROP AS SELECT * FROM rx_rebuild_table WHERE title <> kept;
    DELETE FROM rx_rebuild_table WHERE title <> kept;
    ANALYZE rx_rebuild_table;

    -- 应用要求必填、表里却允许为空的列，和声明的默认值（没有的为空）：补齐脚本在同一个事务里留下的名单
    CREATE TEMP TABLE rx_rebuild_required ON COMMIT DROP AS
    SELECT DISTINCT ON (registered.relation, given.name) registered.relation, registered.title, registered.bucket_column,
           given.name, given.value, given.defaulted, given.converted, format_type(col.atttypid, col.atttypmod) AS type
    FROM jsonb_to_recordset(COALESCE(NULLIF(current_setting('rx.required_columns', true), ''), '[]')::jsonb)
         AS given(title text, name text, value text, defaulted boolean, converted boolean)
    JOIN rx_rebuild_table AS registered USING (title)
    JOIN pg_attribute AS col ON col.attrelid = registered.relation AND col.attname = given.name AND NOT col.attisdropped
    ORDER BY registered.relation, given.name, given.value NULLS LAST;

    CREATE TEMP TABLE rx_rebuild_finding (kind text, name text, line text) ON COMMIT DROP;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_close()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    DROP VIEW rx_rebuild_log, rx_rebuild_kept;
    DROP TABLE rx_rebuild_table, rx_rebuild_double, rx_rebuild_required, rx_rebuild_finding;
END;
$$;

-- 日志从头落到尾：新增是没有就建、有就改；修改只改还在的；删除就没有了。跟设备拉到之后做的一样
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_replay(p_row jsonb, p_type text, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
    IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
        p_patch := '{}';
    END IF;
    RETURN CASE p_type WHEN 'INSERT' THEN COALESCE(p_row, '{}') || p_patch WHEN 'UPDATE' THEN p_row || p_patch END;
END;
$$;

CREATE OR REPLACE AGGREGATE pg_temp.rx_rebuild_replayed(text, jsonb) (SFUNC = pg_temp.rx_rebuild_replay, STYPE = jsonb);

-- 没有分区的表，有几条记录照日志落到尾跟表里的行不一样，举一个例子。p_skipped 里的列不看；
-- 日志从没提过的列，设备手里是 p_own 里写的：它自己填的默认值，或者是空。表里空着的不算不一样，日志里本来就不写
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_differs(
    p_table oid, p_namespace text, p_entity text, p_skipped text[], p_own jsonb, OUT wrong bigint, OUT example text
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_times text[] := public.rx_time_columns(p_table);
BEGIN
    EXECUTE format($query$
        SELECT count(*), min(record_id)
        FROM (
            SELECT to_jsonb(source.id) #>> '{}' AS record_id, public.rx_mark_utc(to_jsonb(source.*), $3) - $4 AS data FROM %s AS source
        ) AS live
        FULL JOIN (
            SELECT "entityId" AS record_id, pg_temp.rx_rebuild_replayed(type, patch ORDER BY id) AS data
            FROM public.rx_change WHERE namespace = $1 AND entity = $2 AND "branchId" = 'main' AND bucket IS NULL
            GROUP BY "entityId"
        ) AS logged USING (record_id)
        WHERE (live.data IS NULL) <> (logged.data IS NULL)
           OR $5 || logged.data || live.data <> $5 || logged.data AND EXISTS ( -- 前一半先把一样的筛掉，后一半才逐列看
               SELECT FROM jsonb_each(live.data) AS part
               WHERE CASE WHEN logged.data ? part.key THEN part.value #>> '{}' IS DISTINCT FROM logged.data->>part.key
                   ELSE part.value NOT IN ('null', COALESCE($5->part.key, 'null')) END
           )
    $query$, pg_temp.rx_rebuild_own_rows(p_table)) INTO wrong, example USING p_namespace, p_entity, v_times, p_skipped, public.rx_mark_utc(p_own, v_times);
END;
$$;

-- 有分区的表，哪些记录变过、日志却没说。日志里没有内容，设备拉到的是业务表里当时的行，所以拿表里的行跟这条记录最后一条日志、
-- 写它时记进历史的整行比：该在的不在、该没的还在、分区不对、内容不同，都是停着触发器改的。返回设备手里的在哪个分区，没有的为空。
-- 停着触发器换过分区、随后又照常改过、换过、删过的，最后一条日志说的是新的分区：再看别的分区里最后是新增还是移除，
-- 是新增，那里的设备还留着它（stray）。
-- 重做时补的日志、历史清理过的，说不出当时的样子，只看上次重做时设备上还没有的列，还得是最后一条日志之后才加的：
-- 日志比这一列新，设备照它拉到的行里已经有这一列。
-- 历史没提过的列，设备手里是它自己填的默认值，或者是空；表里空着的不算不同。上次重做之前写的历史，那时设备上还没有的列
-- 也算没提过：旧版照推送方说的记，表里不一定有。
-- 上次重做时还没有的表，登记之前就在的行没有日志也不用补：设备第一次打开分区时直接取业务表。登记之后才写进来的（那一行比
-- 登记的那条新）、又从没有日志的，是停着触发器导入的，设备可能已经打开过分区，要补
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_unsaid(p_table oid)
RETURNS TABLE (record_id text, held text)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY EXECUTE format($query$
        SELECT record_id, COALESCE(stray.bucket, CASE
            WHEN place.bucket IS NULL OR (logged.sent OR said.sent) AND logged.type <> 'DELETE' THEN logged.bucket::text
        END)
        FROM (
            SELECT data->>'id' AS record_id, data, written
            FROM (SELECT to_jsonb(source.*) AS data, source.xmin AS written FROM %s AS source) AS stored
        ) AS live
        FULL JOIN (
            SELECT DISTINCT ON (record_id) record_id, "entityId", id, type, bucket, written,
                   max(id) FILTER (WHERE type = 'INSERT' AND bucket IS NOT NULL) OVER same > COALESCE(max(id) FILTER (WHERE type = 'DELETE') OVER same, 0) AS sent,
                   array_agg(bucket::text) FILTER (WHERE type = 'INSERT' AND bucket IS NOT NULL AND id > COALESCE(removed, 0)) OVER same AS places
            FROM (
                SELECT spelling.record_id, log."entityId", log.id, log.type, log.bucket, log.xmin AS written,
                       max(log.id) FILTER (WHERE log.type = 'DELETE') OVER (PARTITION BY spelling.record_id, log.bucket) AS removed
                FROM public.rx_change AS log
                JOIN rx_rebuild_table AS registered USING (namespace, entity)
                CROSS JOIN LATERAL pg_temp.rx_rebuild_id(registered.id_type, log."entityId") AS spelling(record_id)
                WHERE registered.relation = $1 AND log."branchId" = 'main'
            ) AS spelled
            WHERE record_id IS NOT NULL
            WINDOW same AS (PARTITION BY record_id)
            ORDER BY record_id, id DESC
        ) AS logged USING (record_id)
        JOIN rx_rebuild_table AS registered ON registered.relation = $1
        JOIN public.rx_sync_entity AS listed ON listed.namespace = registered.namespace AND listed.entity = registered.entity
        CROSS JOIN LATERAL (SELECT NULLIF(live.data->>registered.bucket_column, '') AS bucket) AS place
        LEFT JOIN LATERAL (
            SELECT part.bucket FROM unnest(logged.places) AS part(bucket) WHERE part.bucket IS DISTINCT FROM place.bucket LIMIT 1
        ) AS stray ON true
        LEFT JOIN LATERAL (
            SELECT (array_agg(written."afterData" - registered.skipped - CASE WHEN logged.id <= registered.since THEN registered.fresh ELSE '{}' END ORDER BY written.id DESC)
                       FILTER (WHERE written."changeId" = logged.id AND jsonb_typeof(written."afterData") = 'object'))[1] AS data,
                   max(written.id) FILTER (WHERE written.type = 'INSERT' AND written.bucket IS NOT NULL)
                       > COALESCE(max(written.id) FILTER (WHERE written.type = 'DELETE'), 0) AS sent,
                   count(*) > 0 AS told
            FROM public.rx_change_history AS written
            WHERE written.namespace = registered.namespace AND written.entity = registered.entity
              AND written."entityId" = COALESCE(logged."entityId", record_id) AND written."branchId" = 'main'
        ) AS said ON true
        WHERE CASE
            WHEN stray.bucket IS NOT NULL THEN true
            WHEN place.bucket IS NULL THEN logged.type <> 'DELETE' AND logged.bucket IS NOT NULL
            WHEN (logged.sent OR said.sent) IS NOT TRUE
            THEN NOT registered.late OR logged.id IS NULL AND NOT said.told AND age(live.written) < age(listed.xmin)
            WHEN logged.type = 'DELETE' OR logged.bucket <> place.bucket THEN true
            ELSE live.data || COALESCE(said.data, '{}') <> live.data AND public.rx_old_values_differ($1::regclass, live.data, said.data) OR EXISTS (
                SELECT FROM unnest(CASE WHEN said.data IS NULL THEN registered.fresh ELSE registered.known END) AS part(name)
                WHERE NOT COALESCE(said.data, '{}') ? part.name AND live.data->part.name NOT IN ('null', registered.own->part.name)
                  AND (said.data IS NOT NULL OR age(logged.written) > (
                      SELECT age(col.xmin) FROM pg_attribute AS col WHERE col.attrelid = $1 AND col.attname = part.name
                  ))
            )
        END
    $query$, pg_temp.rx_rebuild_own_rows(p_table)) USING p_table;
END;
$$;

-- 重做过的库，哪些表的日志又跟不上了：
--   上次重做之后才登记、换下来的旧日志里却有的表：设备以前用过它，手里的样子要照表里的改；
--   没有分区的表，日志从头落到尾跟表里的行不一样：登记之前就在的行，停着触发器加的、改的、删的行，自己加的带默认值的列，
--   声明的默认值后来改过的列。还有落到半路设备就存不下的：应用要求必填的列，那条日志里空着，后来才填上；
--   有分区的表，有记录变过、日志没说（见 rx_rebuild_unsaid）；日志里还有没写分区的：后来才声明的分区，那些要移去留底；
--   上次重做之后才加的列空着（或是默认值），日志与历史里最后写的却是别的值：设备手里跟表里不一样，要问人要哪个
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_outdated()
RETURNS text[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_table record;
    v_differs boolean;
    v_outdated text[] := '{}';
BEGIN
    FOR v_table IN SELECT * FROM rx_rebuild_table ORDER BY title COLLATE "C" LOOP
        v_differs := v_table.late AND EXISTS (
            SELECT FROM rx_rebuild_kept WHERE namespace = v_table.namespace AND entity = v_table.entity AND "branchId" = 'main'
        );
        IF NOT v_differs AND v_table.bucket_column IS NULL THEN
            v_differs := (pg_temp.rx_rebuild_differs(v_table.relation, v_table.namespace, v_table.entity, v_table.skipped, v_table.own)).wrong > 0
                OR EXISTS (
                    -- 一次推送里引用先空着、随后补上的不算：新增那条的 afterData 是补上以后的样子，修改那条后面跟着补上的
                    SELECT FROM public.rx_change AS log
                    CROSS JOIN LATERAL jsonb_each(v_table.required) AS needed(name, filled)
                    WHERE log.namespace = v_table.namespace AND log.entity = v_table.entity AND log."branchId" = 'main' AND log.bucket IS NULL
                      AND CASE log.type
                          WHEN 'INSERT' THEN COALESCE(log."afterData"->needed.name, 'null') = 'null' AND (log.patch ? needed.name OR needed.filled = 'false')
                          WHEN 'UPDATE' THEN log.patch->needed.name = 'null' AND NOT EXISTS (
                              SELECT FROM public.rx_change AS filled
                              WHERE filled.namespace = log.namespace AND filled.entity = log.entity AND filled."entityId" = log."entityId"
                                AND filled."branchId" = 'main' AND filled.id > log.id AND filled."createdAt" = log."createdAt"
                                AND filled.patch->needed.name <> 'null'
                          ) ELSE false END
                );
        END IF;
        IF NOT v_differs AND v_table.added <> '{}' THEN
            EXECUTE format($query$
                SELECT EXISTS (
                    SELECT FROM (
                        SELECT DISTINCT ON (spelled.record_id, added.name) spelled.record_id, added.*, logged.patch->added.name AS value
                        FROM (
                            SELECT id, namespace, entity, "entityId", "branchId", patch FROM rx_rebuild_log
                            UNION ALL
                            SELECT "changeId", namespace, entity, "entityId", "branchId", patch FROM public.rx_change_history WHERE "changeId" IS NOT NULL
                        ) AS logged
                        JOIN (
                            SELECT name, type, 'null'::jsonb || pg_temp.rx_rebuild_defaults($1, name, false) AS empty FROM jsonb_each_text($4) AS names(name, type)
                        ) AS added ON logged.patch ? added.name
                        CROSS JOIN LATERAL pg_temp.rx_rebuild_id($5, logged."entityId") AS spelled(record_id)
                        WHERE logged.namespace = $2 AND logged.entity = $3 AND logged."branchId" = 'main'
                        ORDER BY spelled.record_id, added.name, logged.id DESC
                    ) AS written
                    JOIN (SELECT to_jsonb(source.*) AS data FROM %s AS source) AS live ON live.data->>'id' = written.record_id
                    CROSS JOIN LATERAL (
                        SELECT CASE WHEN written.value = 'null' THEN 'null' ELSE pg_temp.rx_rebuild_value(written.type, written.value) END AS value
                    ) AS typed
                    WHERE live.data->written.name = ANY (written.empty) AND pg_temp.rx_rebuild_written(typed.value, written.name, $6)
                        IS DISTINCT FROM pg_temp.rx_rebuild_written(live.data->written.name, written.name, $6)
                )
            $query$, pg_temp.rx_rebuild_own_rows(v_table.relation)) INTO v_differs
            USING v_table.relation, v_table.namespace, v_table.entity, v_table.added, v_table.id_type, public.rx_time_columns(v_table.relation);
        END IF;
        IF NOT v_differs AND v_table.bucket_column IS NOT NULL THEN
            v_differs := EXISTS (
                SELECT FROM public.rx_change WHERE namespace = v_table.namespace AND entity = v_table.entity AND bucket IS NULL
            ) OR EXISTS (SELECT FROM pg_temp.rx_rebuild_unsaid(v_table.relation));
        END IF;
        IF v_differs THEN
            v_outdated := v_outdated || v_table.title;
        END IF;
    END LOOP;
    RETURN v_outdated;
END;
$$;

-- 旧日志里有什么，整理成下面几步都要用的临时表。每张建好就收集统计信息：没有的话，
-- 下一句会当它只有几行，选成两两相比，几万条日志就要做十几分钟
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_read()
RETURNS void
LANGUAGE plpgsql
SET enable_nestloop = off -- 两份日志合成的视图没有列的统计信息，条数估成一行，会选成两两相比
AS $$
BEGIN
    -- 旧日志里的每个编号：它在库里的写法（这张表不可能有的为空），和它最后一条日志
    CREATE TEMP TABLE rx_rebuild_spelling ON COMMIT DROP AS
    SELECT registered.relation, logged."entityId" AS spelling, logged.id AS last_id,
           pg_temp.rx_rebuild_id(registered.id_type, logged."entityId") AS record_id
    FROM (
        SELECT namespace, entity, "entityId", max(id) AS id FROM rx_rebuild_log WHERE "branchId" = 'main' GROUP BY 1, 2, 3
    ) AS logged
    JOIN rx_rebuild_table AS registered USING (namespace, entity);
    ANALYZE rx_rebuild_spelling;

    -- 每条旧日志。换分区在日志里是一条删除加一条新增，在历史里是一次修改，以历史的为准；上次重做补的没有历史，
    -- 同一次重做里同一条记录一删一增的就是。
    -- alive：说的是现在这条记录；删掉又重新建过的，重建之前的不算。触发器记的新增（reborn），那一刻表里没有这一行：
    -- 它前面说的都是另一条，哪怕没有删除（清空过表、停着触发器删过）。
    -- respelled：上次重做给编号的旧写法补的那条删除，记录没有删过。
    -- continued：同一次推送里，这条记录前面还有一条。同一次推送的几条，历史的 createdAt 相同
    CREATE TEMP TABLE rx_rebuild_entry ON COMMIT DROP AS
    WITH entry AS (
        SELECT log.id, spelling.relation, spelling.record_id, COALESCE(history.type, CASE
                   WHEN log.bucket IS NOT NULL AND log."clientId" IS NULL AND log."transactionId" IS NOT NULL
                       AND bool_or(log.type = 'DELETE') OVER same AND bool_or(log.type = 'INSERT') OVER same THEN 'UPDATE'
               END, log.type) AS type,
               log."clientId" IS NOT NULL AS by_device, log."clientId" IS NULL AND spelling.spelling <> spelling.record_id AS respelled,
               COALESCE(history.type, log.type) = 'INSERT' AND log."clientId" IS NULL AND log."transactionId" IS NULL AS reborn,
               history.id AS history_id, COALESCE(history."createdAt", log."updatedAt") AS written_at
        FROM rx_rebuild_log AS log
        JOIN rx_rebuild_table AS registered USING (namespace, entity)
        JOIN rx_rebuild_spelling AS spelling ON spelling.relation = registered.relation AND spelling.spelling = log."entityId"
        LEFT JOIN (
            SELECT DISTINCT ON ("changeId") id, "changeId", namespace, entity, "entityId", type, "createdAt"
            FROM public.rx_change_history WHERE "changeId" IS NOT NULL ORDER BY "changeId", id DESC
        ) AS history
          ON history."changeId" = log.id AND history.namespace = log.namespace AND history.entity = log.entity
             AND history."entityId" = log."entityId"
        WHERE log."branchId" = 'main' AND spelling.record_id IS NOT NULL
        WINDOW same AS (PARTITION BY spelling.relation, log."entityId", log."transactionId")
    ), created AS (
        SELECT *, max(id) FILTER (WHERE type = 'INSERT') OVER (PARTITION BY relation, record_id) AS created_id,
               lag(written_at) OVER (PARTITION BY relation, record_id ORDER BY id) IS NOT DISTINCT FROM written_at AS continued
        FROM entry
    )
    SELECT id, relation, record_id, type, by_device, continued, history_id,
           type <> 'DELETE' AND id > GREATEST(
               max(id) FILTER (WHERE type = 'DELETE' AND NOT respelled AND id < created_id) OVER (PARTITION BY relation, record_id),
               max(id) FILTER (WHERE reborn) OVER (PARTITION BY relation, record_id) - 1, 0
           ) AS alive
    FROM created;
    ALTER TABLE rx_rebuild_entry ADD PRIMARY KEY (id);
    ANALYZE rx_rebuild_entry;

    -- 连同内容。有分区的表，日志里没有内容，取历史里的
    CREATE TEMP VIEW rx_rebuild_content AS
    SELECT entry.*, COALESCE(log.patch, history.patch) AS patch,
           COALESCE(log."beforeData", history."beforeData") AS before, COALESCE(log."afterData", history."afterData") AS after
    FROM rx_rebuild_entry AS entry
    JOIN rx_rebuild_log AS log USING (id)
    LEFT JOIN public.rx_change_history AS history ON history.id = entry.history_id;

    -- 每条记录的每一列，最后是哪条日志写的；设备有没有写过
    CREATE TEMP TABLE rx_rebuild_mention ON COMMIT DROP AS
    SELECT content.relation, content.record_id, part.name, max(content.id) AS id, bool_or(content.by_device) AS by_device
    FROM rx_rebuild_content AS content
    CROSS JOIN LATERAL jsonb_object_keys(CASE jsonb_typeof(content.patch) WHEN 'object' THEN content.patch END) AS part(name)
    WHERE content.alive
    GROUP BY 1, 2, 3;
    ANALYZE rx_rebuild_mention;

    -- 每条记录新建时的日志（登记之前就在的没有，记作 0）、最后一条日志、它的编辑时间，和每一列最后改的时间
    CREATE TEMP TABLE rx_rebuild_record ON COMMIT DROP AS
    SELECT last.relation, last.record_id, last.created_id, last.id AS last_id, log."createdAt" AS edited_at, written.times
    FROM (
        SELECT relation, record_id, max(id) AS id, CASE WHEN min(id) = min(id) FILTER (WHERE type = 'INSERT') THEN min(id) ELSE 0 END AS created_id
        FROM rx_rebuild_entry GROUP BY 1, 2
    ) AS last
    JOIN rx_rebuild_log AS log USING (id)
    LEFT JOIN (
        SELECT mention.relation, mention.record_id,
               jsonb_object_agg(mention.name, COALESCE(log."columnTimes"->>mention.name, public.rx_edit_time(log."createdAt"))) AS times
        FROM rx_rebuild_mention AS mention
        JOIN rx_rebuild_log AS log USING (id)
        GROUP BY 1, 2
    ) AS written USING (relation, record_id);
    CREATE UNIQUE INDEX ON rx_rebuild_record (relation, record_id);
    ANALYZE rx_rebuild_record;
END;
$$;

-- 找出「列是后来才加的、值只留在日志里」的行，放进 rx_rebuild_lost：held 是表里现在的值，value 是日志里最后的值
-- （照列的类型读过，存不下的为空），chosen 是要填的。只算推这个值的时候没有证据说表里已经有这一列的：当时已经有了，值就交给过
-- 数据库，现在是什么就是什么（触发器改过的、没让写的都在这一类）
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_find_lost()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_columns jsonb := pg_temp.rx_rebuild_state()->'columns';
    v_table record;
    v_key record;
BEGIN
    -- 要看的列：有值写在最早的证据之前。证据是日志里从库里读出来的整行带着这一列：不经设备的日志，前后都是整行；
    -- 设备推的修改，beforeData 带着 id 的是推送时从库里读的，同一次推送里前面还有一条的不算，那是接着前一条算出来的。
    -- 补齐脚本这次加上的列（记在 rx.completed_columns 里）不看：它照日志填过，没填的是有意留空的。上次重做时就在的也不看：那时问过了
    CREATE TEMP TABLE rx_rebuild_suspect ON COMMIT DROP AS
    SELECT registered.relation, col.attname::text AS name, format_type(col.atttypid, col.atttypmod) AS type,
           COALESCE(seen.id, 2147483647) AS seen_id, pg_temp.rx_rebuild_defaults(registered.relation, col.attname::text, EXISTS (
               SELECT FROM rx_rebuild_required AS given WHERE given.relation = registered.relation AND given.name = col.attname AND given.defaulted
           )) AS defaults
    FROM rx_rebuild_table AS registered
    JOIN pg_attribute AS col
      ON col.attrelid = registered.relation AND col.attnum > 0 AND NOT col.attisdropped AND col.attgenerated = '' AND col.attidentity <> 'a'
         AND col.attname NOT IN ('id', 'createdAt', 'updatedAt')
         AND NOT COALESCE(NULLIF(current_setting('rx.completed_columns', true), ''), '[]')::jsonb
             ? format('%s.%I', registered.title, col.attname)
         AND NOT COALESCE(v_columns->registered.title, '[]') ? col.attname::text
    LEFT JOIN (
        SELECT stored.relation, part.name, min(stored.id) AS id
        FROM (
            SELECT relation, id, CASE WHEN by_device THEN before ELSE COALESCE(NULLIF(after, 'null'), before) END AS data
            FROM rx_rebuild_content
            WHERE NOT by_device OR type = 'UPDATE' AND before ? 'id' AND NOT continued
        ) AS stored
        CROSS JOIN LATERAL jsonb_object_keys(CASE jsonb_typeof(stored.data) WHEN 'object' THEN stored.data END) AS part(name)
        GROUP BY 1, 2
    ) AS seen ON seen.relation = registered.relation AND seen.name = col.attname
    WHERE EXISTS (
        SELECT FROM rx_rebuild_mention AS mention
        WHERE mention.relation = registered.relation AND mention.name = col.attname AND mention.id < COALESCE(seen.id, 2147483647)
    );
    -- 创建、更新时间不问：应用要求必填、表里却空着的，日志里有就用日志里的
    INSERT INTO rx_rebuild_suspect
    SELECT relation, name, type, 2147483647, '{}' FROM rx_rebuild_required WHERE name IN ('createdAt', 'updatedAt');

    CREATE TEMP TABLE rx_rebuild_lost (relation oid, record_id text, name text, held jsonb, value jsonb, chosen boolean) ON COMMIT DROP;
    FOR v_table IN SELECT DISTINCT relation FROM rx_rebuild_suspect LOOP
        EXECUTE format($query$
            INSERT INTO rx_rebuild_lost
            WITH empty AS MATERIALIZED (
                SELECT mention.record_id, suspect.name, suspect.type, content.patch->suspect.name AS logged, live.data->suspect.name AS held
                FROM rx_rebuild_suspect AS suspect
                JOIN rx_rebuild_mention AS mention
                  ON mention.relation = suspect.relation AND mention.name = suspect.name AND mention.id < suspect.seen_id
                JOIN rx_rebuild_content AS content ON content.id = mention.id
                JOIN (SELECT to_jsonb(source.*) AS data FROM %s AS source) AS live ON live.data->>'id' = mention.record_id
                WHERE suspect.relation = $1 AND content.patch->suspect.name <> 'null'
                  AND (live.data->suspect.name = 'null' OR live.data->suspect.name = ANY (suspect.defaults))
            )
            SELECT $1, empty.record_id, empty.name, empty.held, fitted.value, stamped
            FROM empty
            CROSS JOIN LATERAL pg_temp.rx_rebuild_value(empty.type, empty.logged) AS fitted(value)
            CROSS JOIN LATERAL (SELECT empty.name IN ('createdAt', 'updatedAt') AS stamped) AS kind
            WHERE pg_temp.rx_rebuild_written(fitted.value, empty.name, $2) <> pg_temp.rx_rebuild_written(empty.held, empty.name, $2)
                OR fitted.value IS NULL AND NOT stamped
        $query$, pg_temp.rx_rebuild_own_rows(v_table.relation)) USING v_table.relation, public.rx_time_columns(v_table.relation);
    END LOOP;

    -- 外键指着的那一行已经不在的不算：空着正是级联置空的结果，填了设备也存不下
    FOR v_key IN
        SELECT fk.conrelid, fk.confrelid, array_agg(child.attname::text) AS names,
               string_agg(format('whole.%I IS NOT NULL', child.attname), ' AND ') AS given,
               string_agg(format('parent.%I = whole.%I', parent.attname, child.attname), ' AND ') AS matches
        FROM pg_constraint AS fk
        CROSS JOIN LATERAL unnest(fk.conkey, fk.confkey) AS part(child, parent)
        JOIN pg_attribute AS child ON child.attrelid = fk.conrelid AND child.attnum = part.child
        JOIN pg_attribute AS parent ON parent.attrelid = fk.confrelid AND parent.attnum = part.parent
        WHERE fk.contype = 'f' AND fk.conrelid IN (SELECT relation FROM rx_rebuild_lost)
        GROUP BY fk.oid, fk.conrelid, fk.confrelid
    LOOP
        EXECUTE format($query$
            DELETE FROM rx_rebuild_lost AS lost
            USING (
                SELECT given.record_id
                FROM (
                    SELECT record_id, jsonb_object_agg(name, value) AS data FROM rx_rebuild_lost
                    WHERE relation = $1 AND value IS NOT NULL GROUP BY record_id
                ) AS given
                JOIN %1$s AS source ON to_jsonb(source.id) #>> '{}' = given.record_id
                CROSS JOIN LATERAL jsonb_populate_record(source.*, given.data) AS whole
                WHERE %2$s AND NOT EXISTS (SELECT FROM %3$s AS parent WHERE %4$s)
            ) AS dangling
            WHERE lost.relation = $1 AND lost.record_id = dangling.record_id AND lost.name = ANY ($2)
        $query$, pg_temp.rx_rebuild_own_rows(v_key.conrelid), v_key.given, pg_temp.rx_rebuild_own_rows(v_key.confrelid), v_key.matches)
        USING v_key.conrelid, v_key.names;
    END LOOP;
END;
$$;

-- 没有分区、读取策略又不对所有登录用户开放的表。给了 p_titles 就只看这几张
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_find_limited(p_titles jsonb DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    -- 部署方自己加在日志上的限制，名字列出来，省得人去找
    v_policies text := (
        SELECT string_agg(format('%I', polname), ', ' ORDER BY polname)
        FROM pg_policy WHERE polrelid = 'public.rx_change'::regclass AND polcmd IN ('r', '*') AND NOT polpermissive
    );
BEGIN
    INSERT INTO rx_rebuild_finding
    SELECT 'limited', registered.title, concat(
        'its read policies do not open every row to every signed-in user, the change log does',
        ', except for what these policies on rx_change hold back: ' || v_policies
    )
    FROM rx_rebuild_table AS registered
    JOIN pg_class AS rel ON rel.oid = registered.relation
    CROSS JOIN LATERAL (
        SELECT COALESCE(bool_or(polpermissive AND open), false) AS opened, COALESCE(bool_or(NOT polpermissive AND NOT open), false) AS limited
        FROM (
            SELECT polpermissive, pg_get_expr(polqual, polrelid) = 'true' AS open
            FROM pg_policy
            WHERE polrelid = registered.relation AND polcmd IN ('r', '*') AND EXISTS (
                SELECT FROM unnest(polroles) AS role WHERE CASE role WHEN 0 THEN true ELSE pg_has_role('authenticated', role, 'USAGE') END
            )
        ) AS policy
    ) AS reading
    WHERE registered.bucket_column IS NULL AND (p_titles IS NULL OR p_titles ? registered.title) AND (
        NOT has_any_column_privilege('authenticated', registered.relation, 'SELECT')
        OR rel.relrowsecurity AND (NOT reading.opened OR reading.limited)
    );
END;
$$;

-- 应用要求必填的列还空着的：没有声明默认值。这样的行设备存不下，发下去就停在那里；不属于任何分区的行不发，不用管
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_find_required()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_table record;
BEGIN
    FOR v_table IN
        SELECT pg_temp.rx_rebuild_own_rows(relation) AS source, CASE WHEN bucket_column IS NULL THEN 'true' ELSE format('NULLIF(source.%I::text, '''') IS NOT NULL', bucket_column) END AS sent,
               string_agg(format('(%L, source.%I IS NULL)', format('%s.%I', title, name), name), ', ') AS columns
        FROM rx_rebuild_required GROUP BY relation, title, bucket_column
    LOOP
        EXECUTE format($query$
            INSERT INTO rx_rebuild_finding
            SELECT 'required', col.name, format(
                'required by the application, %%s of %%s rows have no value, for example id %%s',
                count(*) FILTER (WHERE col.empty), count(*), min(to_jsonb(source.id) #>> '{}') FILTER (WHERE col.empty)
            )
            FROM %s AS source
            CROSS JOIN LATERAL (VALUES %s) AS col(name, empty)
            WHERE %s
            GROUP BY col.name HAVING bool_or(col.empty)
        $query$, v_table.source, v_table.columns, v_table.sent);
    END LOOP;
END;
$$;

-- 找到的一次列全再报错；确认过的报 NOTICE 接着做。p_fill 是能照日志填的列，写进提示里
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_report(p_fill text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_confirmed boolean := COALESCE(current_setting('rx.change_log_confirmed', true), '') = 'on';
    v_firm text[] := ARRAY['mistaken', 'blocked', 'required']; -- 确认了也不放行的
    v_lines text := (SELECT string_agg(format('  %s: %s', name, line), E'\n' ORDER BY kind, name COLLATE "C") FROM rx_rebuild_finding);
BEGIN
    IF v_lines IS NULL THEN
        RETURN;
    END IF;
    IF v_confirmed AND NOT EXISTS (SELECT FROM rx_rebuild_finding WHERE kind = ANY (v_firm)) THEN
        RAISE NOTICE E'rx: confirmed before the change log is rebuilt\n%', v_lines;
        RETURN;
    END IF;
    RAISE EXCEPTION E'rx: check these before the change log is rebuilt, nothing was changed\n%', v_lines
        USING HINT = (
            SELECT concat_ws('; ',
                CASE WHEN bool_or(kind = 'required')
                    THEN 'for required columns, declare a default value and generate the script of entityTablesSql() again, or fill the column yourself, or delete these rows' END,
                CASE WHEN bool_or(kind = 'blocked') THEN 'for values that cannot be filled, correct the rows they collide with, or leave the column out of rx.change_log_fill' END,
                CASE WHEN bool_or(kind = 'mistaken') THEN 'for names with nothing to fill, correct them or leave them out of rx.change_log_fill' END,
                CASE WHEN bool_or(kind = 'undeclared')
                    THEN 'for tables and columns the application still declares, add the script of entityTablesSql() to the command' END,
                'run the whole upgrade again',
                'to keep the values devices wrote, after SET rx.change_log_fill = ' || quote_literal(p_fill),
                CASE WHEN bool_and(NOT firm) THEN 'when every line is fine as the database has it, after SET rx.change_log_confirmed = ''on'''
                    WHEN bool_or(NOT firm) THEN 'when the other lines are fine as the database has them, after SET rx.change_log_confirmed = ''on''' END
            )
            FROM (SELECT kind, kind = ANY (v_firm) AS firm FROM rx_rebuild_finding) AS finding
        );
END;
$$;

-- 重做之前要人先看过的。应用不再声明的，报 NOTICE 接着做。p_chosen 是点名要填的列；p_ever：以前重做过，后来退回了也算
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_check(p_chosen text[], p_ever boolean)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_lines text;
BEGIN
    INSERT INTO rx_rebuild_finding
    SELECT 'double', title, format('registered as %I.%I like %s, only the rows of %3$s go into the rebuilt change log', namespace, entity, kept)
    FROM rx_rebuild_double;

    INSERT INTO rx_rebuild_finding
    SELECT DISTINCT 'undeclared', format('%I.%I', log.namespace, log.entity), 'the change log has this entity, no table is registered for it'
    FROM public.rx_change AS log
    LEFT JOIN rx_rebuild_table AS registered USING (namespace, entity)
    WHERE log."branchId" = 'main' AND log.namespace <> 'rx:void' AND registered.relation IS NULL;

    INSERT INTO rx_rebuild_finding
    SELECT 'undeclared', format('%s.%I', registered.title, sent.name), CASE
        WHEN held.attname IS NULL THEN 'the change log has values for it, the table has no such column'
        ELSE 'devices write JSON, the column is text' END
    FROM (
        -- 上次重做之前的日志，那时问过了；后来才登记的表没问过
        SELECT content.relation, part.key AS name, bool_or(jsonb_typeof(part.value) IN ('object', 'array')) AS structured
        FROM rx_rebuild_content AS content
        JOIN rx_rebuild_table AS asked USING (relation)
        CROSS JOIN LATERAL jsonb_each(CASE jsonb_typeof(content.patch) WHEN 'object' THEN content.patch END) AS part
        WHERE part.value <> 'null' AND (asked.since IS NULL OR asked.late OR content.id > asked.since)
        GROUP BY 1, 2
    ) AS sent
    JOIN rx_rebuild_table AS registered USING (relation)
    LEFT JOIN pg_attribute AS held
      ON held.attrelid = registered.relation AND held.attname = sent.name AND held.attnum > 0 AND NOT held.attisdropped
    WHERE held.attname IS NULL OR sent.structured AND held.atttypid IN ('text'::regtype, 'varchar'::regtype, 'bpchar'::regtype);

    -- 补齐脚本在同一个事务里留下的记号，没加列也有
    IF COALESCE(current_setting('rx.completed_columns', true), '') <> '' THEN
        SELECT string_agg(format('  %s: %s', name, line), E'\n' ORDER BY name COLLATE "C") INTO v_lines FROM rx_rebuild_finding WHERE kind = 'undeclared';
        IF v_lines IS NOT NULL THEN
            RAISE NOTICE E'rx: the application does not declare these any more, the rebuilt change log leaves them out\n%', v_lines;
        END IF;
        DELETE FROM rx_rebuild_finding WHERE kind = 'undeclared';
    END IF;

    PERFORM pg_temp.rx_rebuild_find_limited();

    INSERT INTO rx_rebuild_finding
    SELECT CASE WHEN lost.named THEN 'unfit' ELSE 'later' END, lost.name, format(
        CASE WHEN lost.named THEN 'named in rx.change_log_fill, but the change log values of %s rows do not fit the column, for example id %s'
            ELSE 'the table is empty or at the default in %s rows where devices last wrote something else, for example id %s' END,
        count(*), min(lost.record_id)
    )
    FROM (
        SELECT format('%s.%I', registered.title, lost.name) AS name, lost.record_id,
               format('%s.%I', registered.title, lost.name) = ANY (p_chosen) AS named
        FROM rx_rebuild_lost AS lost
        JOIN rx_rebuild_table AS registered USING (relation)
        WHERE NOT lost.chosen
    ) AS lost
    GROUP BY lost.named, lost.name;

    -- 再做一次的，上次点名填过的已经没有要填的了，不算写错
    INSERT INTO rx_rebuild_finding
    SELECT 'mistaken', given.name, 'named in rx.change_log_fill, but there is nothing to fill'
    FROM unnest(p_chosen) AS given(name)
    WHERE NOT EXISTS (
        SELECT FROM rx_rebuild_lost AS lost
        JOIN rx_rebuild_table AS registered USING (relation)
        WHERE format('%s.%I', registered.title, lost.name) = given.name
    ) AND NOT (p_ever AND EXISTS (
        SELECT FROM rx_rebuild_table AS registered
        JOIN pg_attribute AS col ON col.attrelid = registered.relation AND col.attnum > 0 AND NOT col.attisdropped
        WHERE replace(format('%s.%I', registered.title, col.attname), '"', '') = replace(given.name, '"', '')
    ));

    PERFORM pg_temp.rx_rebuild_find_required();

    -- 提示里的名字连已经点过的一起写全，填不了的除外：整句抄走就能用
    PERFORM pg_temp.rx_rebuild_report((
        SELECT string_agg(DISTINCT format('%s.%I', registered.title, lost.name) COLLATE "C", ', ')
        FROM rx_rebuild_lost AS lost
        JOIN rx_rebuild_table AS registered USING (relation)
        WHERE lost.value IS NOT NULL AND lost.name NOT IN ('createdAt', 'updatedAt')
          AND EXISTS (SELECT FROM rx_rebuild_finding WHERE kind IN ('later', 'mistaken')) AND NOT EXISTS (
              SELECT FROM rx_rebuild_finding
              WHERE kind = 'blocked' AND format('%s.%I', registered.title, lost.name) = ANY (string_to_array(name, ', '))
          )
    ));
END;
$$;

-- 改一张表的几行：不触发业务表的触发器，更新时间不动，也不写日志。约束不让改的，一行都不改，返回原因
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_update(p_table regclass, p_update text, OUT changed bigint, OUT problem text)
LANGUAGE plpgsql
AS $$
DECLARE
    v_parts oid[] := ARRAY(SELECT p_table::oid UNION SELECT relid::oid FROM pg_partition_tree(p_table));
    v_paused jsonb;
    v_deferrable text;
    v_deferred text;
BEGIN
    -- 推迟到提交才查的约束，还有没查完的就不能停用、恢复触发器：只让这张表的现在查。
    -- 不写 ALL：改名脚本也有一道推迟到提交的核对，要等权限脚本跑完才过得去
    SELECT string_agg(DISTINCT format('%I.%I', nsp.nspname, held.conname), ', '),
           string_agg(DISTINCT format('%I.%I', nsp.nspname, held.conname), ', ') FILTER (WHERE held.condeferred)
    INTO v_deferrable, v_deferred
    FROM pg_constraint AS held
    JOIN pg_namespace AS nsp ON nsp.oid = held.connamespace
    WHERE held.condeferrable AND (held.conrelid = ANY (v_parts) OR held.confrelid = ANY (v_parts));
    IF v_deferrable IS NOT NULL THEN
        EXECUTE format('SET CONSTRAINTS %s IMMEDIATE', v_deferrable);
    END IF;
    v_paused := pg_temp.rx_rebuild_pause(v_parts);
    EXECUTE p_update;
    GET DIAGNOSTICS changed = ROW_COUNT;
    IF v_deferrable IS NOT NULL THEN
        EXECUTE format('SET CONSTRAINTS %s IMMEDIATE', v_deferrable);
    END IF;
    PERFORM pg_temp.rx_rebuild_resume(v_paused);
    IF v_deferred IS NOT NULL THEN
        EXECUTE format('SET CONSTRAINTS %s DEFERRED', v_deferred);
    END IF;
EXCEPTION WHEN integrity_constraint_violation THEN
    GET STACKED DIAGNOSTICS problem = PG_EXCEPTION_DETAIL;
    problem := concat_ws(', ', SQLERRM, NULLIF(problem, ''));
END;
$$;

-- 填值：选定的列填日志里的，应用要求必填、还空着的填声明的默认值。填之前的值记进 rx_rebuild_filled。
-- 返回做了什么，一样一句；填不了的记进 rx_rebuild_finding。
-- 用 UPDATE，不用 ALTER COLUMN TYPE … USING：列被视图、策略或生成列用着时，后者会报错
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_fill()
RETURNS text[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_step record;
    v_done record;
    v_filled text[] := '{}';
BEGIN
    CREATE TEMP TABLE rx_rebuild_filled ON COMMIT DROP AS SELECT relation, record_id, name, held FROM rx_rebuild_lost WHERE chosen;
    FOR v_step IN
        SELECT 1 AS step, relation::regclass AS title, array_agg(name ORDER BY name) AS names, 'from the change log' AS source, format($update$
            UPDATE %1$s AS target SET (%2$s) = (SELECT %3$s FROM jsonb_populate_record(target.*, lost.data) AS filled)
            FROM (
                SELECT record_id, jsonb_object_agg(name, value) AS data FROM rx_rebuild_lost WHERE relation = %4$s AND chosen GROUP BY record_id
            ) AS lost
            WHERE to_jsonb(target.id) #>> '{}' = lost.record_id
        $update$, pg_temp.rx_rebuild_own_rows(relation), string_agg(format('%I', name), ', ' ORDER BY name), string_agg(format('filled.%I', name), ', ' ORDER BY name),
            relation) AS statement
        FROM (SELECT DISTINCT relation, name FROM rx_rebuild_lost WHERE chosen) AS lost
        GROUP BY relation
        UNION ALL
        -- 没有分区的表不用记，日志整份重写
        SELECT 2, relation::regclass, array_agg(name ORDER BY name), 'with the declared default', format($update$
            WITH empty AS (
                INSERT INTO rx_rebuild_filled
                SELECT %2$s, to_jsonb(source.id) #>> '{}', col.name, 'null' FROM %1$s AS source
                CROSS JOIN LATERAL (VALUES %3$s) AS col(name, empty) WHERE %4$L AND col.empty
            )
            UPDATE %1$s AS target SET %5$s WHERE %6$s
        $update$, pg_temp.rx_rebuild_own_rows(relation), relation, string_agg(format('(%1$L, source.%1$I IS NULL)', name), ', '), bucket_column IS NOT NULL,
            string_agg(format('%1$I = COALESCE(target.%1$I, %2$s)', name, value), ', '), string_agg(format('target.%I IS NULL', name), ' OR '))
        FROM rx_rebuild_required WHERE value IS NOT NULL
        GROUP BY relation, bucket_column
        ORDER BY step, title
    LOOP
        v_done := pg_temp.rx_rebuild_update(v_step.title, v_step.statement);
        IF v_done.problem IS NOT NULL THEN
            INSERT INTO rx_rebuild_finding SELECT 'blocked', string_agg(format('%s.%I', v_step.title, name), ', '),
                format('cannot be filled %s, %s', v_step.source, v_done.problem) FROM unnest(v_step.names) AS names(name);
        ELSIF v_done.changed > 0 THEN
            v_filled := v_filled || format(
                'filled %s of %s %s, %s rows', (SELECT string_agg(format('%I', name), ', ') FROM unnest(v_step.names) AS names(name)),
                v_step.title, v_step.source, v_done.changed
            );
        END IF;
    END LOOP;
    RETURN v_filled;
END;
$$;

-- 升级前的推送各记一份回执，客户端编号各记归谁：设备没等到答复、升级后又推一次的，认得出是写过的
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_receipts()
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    -- 退回过旧版的库，换回来时日志里带着空记号（见 rx-change-log-downgrade.sql），回执以前就记好了。
    -- 有那条策略却一个空记号都没有，是退回期间清空过日志：等于重建了远端，以前的回执跟着作废
    IF EXISTS (SELECT FROM pg_policy WHERE polrelid = 'public.rx_change'::regclass AND polname = 'rx_change_read_own_void') THEN
        DELETE FROM public.rx_push_receipt WHERE NOT EXISTS (SELECT FROM public.rx_change WHERE namespace = 'rx:void');
        DROP POLICY rx_change_read_own_void ON public.rx_change;
    END IF;

    -- 是谁推的：历史里记着账号。分支的日志没有历史，分支只有主人能推。都查不到的为空串
    CREATE TEMP TABLE rx_rebuild_pushed ON COMMIT DROP AS
    SELECT log.id, log."clientId", log."localId", log."updatedAt", log.type, log."entityId",
           public.rx_change_fingerprint(log.namespace, log.entity, log."entityId", log."branchId", log."createdAt") AS fingerprint,
           COALESCE(history.actor::text, 'role:' || history.role, branch."ownerId"::text, '') AS owner
    FROM public.rx_change AS log
    LEFT JOIN (
        SELECT DISTINCT ON ("changeId") "changeId", "entityId", "clientId", "localId", actor, role
        FROM public.rx_change_history WHERE source = 'push' AND "changeId" IS NOT NULL ORDER BY "changeId", id DESC
    ) AS history
      ON history."changeId" = log.id AND history."entityId" = log."entityId"
         AND history."clientId" IS NOT DISTINCT FROM log."clientId" AND history."localId" IS NOT DISTINCT FROM log."localId"
    LEFT JOIN public.rx_branch_owner AS branch ON branch."branchId" = log."branchId"
    -- 两个编号不一定都有：手写的推送可以不带客户端编号，升级后又退回过的库里也有只写了本地序号的
    WHERE (log."clientId" IS NOT NULL OR log."localId" IS NOT NULL) AND log.namespace <> 'rx:void';

    -- 用它推的每一条都查得到是谁、又是同一个账号，才归那个账号；说不准的谁也不归，以后的日志里不写它
    INSERT INTO public.rx_push_client ("clientId", "ownerId", "createdAt")
    SELECT "clientId", CASE WHEN count(DISTINCT owner) = 1 THEN min(owner) ELSE '' END, min("updatedAt")
    FROM rx_rebuild_pushed
    WHERE "clientId" IS NOT NULL
    GROUP BY "clientId"
    ON CONFLICT DO NOTHING;

    -- 查不到是谁推的，回执的账号留空串：指纹对上就算推过
    INSERT INTO public.rx_push_receipt ("ownerId", "localId", fingerprint, "changeId", type, "entityId", "createdAt")
    SELECT owner, "localId", fingerprint, id, type, "entityId", "updatedAt" FROM rx_rebuild_pushed WHERE "localId" IS NOT NULL
    ON CONFLICT DO NOTHING;
END;
$$;

-- 每一列最后改的时间，跟这条日志的编辑时间相同的不写。日志里没提过、库里却有值的，说不出是什么时候改的，当作最早：
-- 设备上还没推的修改不会输给它
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_times(p_row jsonb, p_times jsonb, p_edited timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    IF p_times IS NULL THEN
        RETURN NULL;
    END IF;
    RETURN (
        SELECT jsonb_object_agg(key, time)
        FROM (
            SELECT key, COALESCE(p_times->>key, public.rx_edit_time('epoch')) AS time
            FROM jsonb_each(p_row) WHERE key <> 'id' AND (value <> 'null' OR p_times ? key)
        ) AS written
        WHERE time <> public.rx_edit_time(p_edited)
    );
END;
$$;

-- 没有日志的行，编辑时间取它自己的更新、创建时间；都没有的当作最早，不盖设备上没推的修改
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_edited(p_table regclass, p_row jsonb)
RETURNS timestamptz
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE((
        SELECT (p_row->>attname::text)::timestamptz FROM pg_attribute
        WHERE attrelid = p_table AND attname IN ('updatedAt', 'createdAt') AND NOT attisdropped
          AND atttypid IN ('timestamptz'::regtype, 'timestamp'::regtype) AND p_row->>attname::text IS NOT NULL
        ORDER BY attname DESC LIMIT 1
    ), 'epoch')
$$;

-- 没有分区的表：旧日志移走，要重写的内容收进 rx_rebuild_row，每条现有的记录一行，每条已经没有的记录一行
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_collect()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_declared jsonb := COALESCE(NULLIF(current_setting('rx.declared_columns', true), ''), '{}');
    v_table record;
    v_texts text[];
    v_lines text;
BEGIN
    CREATE TEMP TABLE rx_rebuild_row (
        relation oid, "entityId" text, before jsonb, after jsonb, known jsonb, texts text[], times jsonb, edited_at timestamptz,
        place integer, -- 从哪个次序排起：现有的记录照新建的先后，没有了的照删掉的先后
        first jsonb, moved boolean NOT NULL DEFAULT false -- 要写两条的，先写的那条是什么样子；其中的唯一值是不是换过
    ) ON COMMIT DROP;
    -- 删掉又用同一个编号建回来的，以前提过哪些列：落后的设备手里还是以前那一条，这些列现在空着也要写明。
    -- 补齐脚本没声明的说不准，不写：应用要是要求它必填，写成空的，每台设备都存不下；不写，设备自己填默认值
    CREATE TEMP TABLE rx_rebuild_earlier ON COMMIT DROP AS
    SELECT content.relation, content.record_id, jsonb_object_agg(part.name, NULL::text) AS names
    FROM rx_rebuild_content AS content
    JOIN rx_rebuild_table AS registered USING (relation)
    CROSS JOIN LATERAL jsonb_object_keys(CASE jsonb_typeof(content.patch) WHEN 'object' THEN content.patch END) AS part(name)
    WHERE NOT content.alive AND content.type <> 'DELETE' AND v_declared ? format('%s.%I', registered.title, part.name)
    GROUP BY 1, 2;
    ANALYZE rx_rebuild_earlier;
    FOR v_table IN SELECT * FROM rx_rebuild_table WHERE bucket_column IS NULL LOOP
        -- 设备一直用字符串写的数字列（金额、长整数），重做后照样写成字符串
        v_texts := ARRAY(
            SELECT DISTINCT part.key
            FROM rx_rebuild_content AS content
            CROSS JOIN LATERAL jsonb_each(CASE jsonb_typeof(content.patch) WHEN 'object' THEN content.patch END) AS part
            JOIN pg_attribute AS col ON col.attrelid = content.relation AND col.attname = part.key
                 AND col.atttypid IN ('int2'::regtype, 'int4'::regtype, 'int8'::regtype, 'numeric'::regtype)
            WHERE content.relation = v_table.relation AND content.by_device AND jsonb_typeof(part.value) = 'string'
        );
        EXECUTE format($query$
            INSERT INTO rx_rebuild_row
            SELECT $1, live.data->>'id', NULL, live.data, COALESCE(earlier.names || COALESCE(record.times, '{}'), record.times),
                   ARRAY(SELECT name FROM unnest($2) AS names(name) WHERE jsonb_typeof(live.data->name) = 'number'),
                   pg_temp.rx_rebuild_times(live.data, record.times, record.edited_at),
                   COALESCE(record.edited_at, pg_temp.rx_rebuild_edited($1, live.data)), COALESCE(record.created_id, 0)
            FROM (SELECT to_jsonb(source.*) AS data FROM %s AS source) AS live
            LEFT JOIN rx_rebuild_record AS record ON record.relation = $1 AND record.record_id = live.data->>'id'
            LEFT JOIN rx_rebuild_earlier AS earlier ON earlier.relation = $1 AND earlier.record_id = live.data->>'id'
        $query$, pg_temp.rx_rebuild_own_rows(v_table.relation)) USING v_table.relation, v_texts;
    END LOOP;

    -- 已经没有的记录各写一条删除。同一条记录以前用别的写法记过的（大写的 uuid），旧写法也写一条删除
    INSERT INTO rx_rebuild_row
    SELECT spelling.relation, spelling.spelling, pg_temp.rx_rebuild_fitted(spelling.relation, known.data || written.id)
             || CASE WHEN spelling.spelling <> spelling.record_id THEN written.id ELSE '{}' END,
           NULL, NULL, NULL, NULL, log."createdAt", spelling.last_id
    FROM rx_rebuild_spelling AS spelling
    JOIN rx_rebuild_table AS registered USING (relation)
    JOIN rx_rebuild_log AS log ON log.id = spelling.last_id
    CROSS JOIN LATERAL jsonb_build_object('id', spelling.spelling) AS written(id)
    CROSS JOIN LATERAL (
        SELECT COALESCE((
            SELECT part.data
            FROM unnest(ARRAY[log."afterData", log."beforeData", log."inversePatch", log.patch]) WITH ORDINALITY AS part(data, n)
            WHERE jsonb_typeof(part.data) = 'object' ORDER BY n LIMIT 1
        ), '{}') AS data
    ) AS known
    WHERE registered.bucket_column IS NULL AND spelling.record_id IS NOT NULL
      AND NOT EXISTS (SELECT FROM rx_rebuild_row AS live WHERE live.relation = spelling.relation AND live."entityId" = spelling.spelling);
    CREATE UNIQUE INDEX ON rx_rebuild_row (relation, "entityId");
    ANALYZE rx_rebuild_row;

    -- 表里存不下的编号不写，留在存档里
    SELECT string_agg(format('  %s: %s, for example %s', title, unfit, example), E'\n' ORDER BY title COLLATE "C") INTO v_lines
    FROM (
        SELECT registered.title, count(*) AS unfit, min(spelling.spelling) AS example
        FROM rx_rebuild_spelling AS spelling
        JOIN rx_rebuild_table AS registered USING (relation)
        WHERE registered.bucket_column IS NULL AND spelling.record_id IS NULL
        GROUP BY registered.title
    ) AS skipped;
    IF v_lines IS NOT NULL THEN
        RAISE NOTICE E'rx: left in rx_change_before_rebuild, the table cannot hold these ids\n%', v_lines;
    END IF;

    -- 有分区的表，没写分区的旧日志也一起移走，不分主线分支：它不属于哪一个分区，按分区拉的设备收不到
    WITH moved AS (
        DELETE FROM public.rx_change AS log
        WHERE CASE WHEN (log.namespace, log.entity) IN (SELECT namespace, entity FROM rx_rebuild_table WHERE bucket_column IS NOT NULL)
            THEN log.bucket IS NULL ELSE log."branchId" = 'main' END
        RETURNING *
    )
    INSERT INTO public.rx_change_before_rebuild SELECT * FROM moved;
    ANALYZE public.rx_change_before_rebuild;
    -- 记下现在的样子（见 rx_rebuild_state）。没有分区的表，列都算设备上有：整行写进日志，设备都收到。
    -- 有分区、从没写过日志的也一样：设备手里没有它的行，以后拉到的都是业务表里的整行。
    -- 用不上、收不到的列肯定没有；别的，没有补齐脚本声明、设备也没写过的，说不准
    EXECUTE format(
        'COMMENT ON TABLE public.rx_change_before_rebuild IS %L',
        'The change log before rx-change-log-rebuild.sql replaced it. Keep it: running the upgrade again reads it. State at that time: ' || (
            SELECT jsonb_build_object(
                'lastId', (SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM public.rx_change_id_seq),
                'columns', COALESCE(jsonb_object_agg(registered.title, held.columns), '{}')
            )::text
            FROM rx_rebuild_table AS registered
            CROSS JOIN LATERAL (
                SELECT jsonb_object_agg(attname, CASE
                    WHEN registered.bucket_column IS NULL OR attname = ANY (registered.kept_known) OR NOT EXISTS (
                        SELECT FROM rx_rebuild_spelling WHERE relation = registered.relation
                    ) THEN true
                    WHEN attname = ANY (registered.skipped) THEN false
                END) AS columns
                FROM pg_attribute WHERE attrelid = registered.relation AND attnum > 0 AND NOT attisdropped
            ) AS held
        )
    );

    -- 排先后要看的列：唯一索引用到的（indexes，写在表达式与条件里的也算；movable：能先换成别的值）；写了外键的（refers）；
    -- 没写外键、放着的可能是别的记录编号的（hint，设备上可能有外键）：跟某张表的编号同类型。整数的值到处都是（数量、次序），
    -- 只看名字以 id 结尾的；编号是 uuid 的不会碰巧相同，能为空就能先空着（loose）
    CREATE TEMP TABLE rx_rebuild_column ON COMMIT DROP AS
    WITH col AS (
        SELECT registered.relation, held.attname::text AS name, ARRAY(
                   SELECT idx.indexrelid FROM pg_index AS idx
                   WHERE idx.indrelid = held.attrelid AND idx.indisunique AND NOT idx.indisprimary AND (held.attnum = ANY (idx.indkey) OR EXISTS (
                       SELECT FROM pg_depend
                       WHERE classid = 'pg_class'::regclass AND objid = idx.indexrelid
                         AND refclassid = 'pg_class'::regclass AND refobjid = idx.indrelid AND refobjsubid = held.attnum
                   ))
               ) AS indexes,
               EXISTS (SELECT FROM pg_constraint WHERE conrelid = held.attrelid AND contype = 'f' AND held.attnum = ANY (conkey)) AS refers,
               NOT held.attnotnull AS nullable,
               CASE held.atttypid WHEN 'varchar'::regtype THEN 'text'::regtype WHEN 'int4'::regtype THEN 'int8'::regtype ELSE held.atttypid END AS type
        FROM rx_rebuild_table AS registered
        JOIN pg_attribute AS held ON held.attrelid = registered.relation AND held.attnum > 0 AND NOT held.attisdropped
        WHERE registered.bucket_column IS NULL
    )
    SELECT relation, name, indexes, refers, indexes <> '{}' AND NOT refers AS movable,
           NOT refers AND type IN (SELECT type FROM col WHERE name = 'id') AND (type <> 'int8'::regtype OR name ~* 'id$') AS hint,
           nullable AND type = 'uuid'::regtype AS loose
    FROM col
    WHERE name <> 'id';
    DELETE FROM rx_rebuild_column WHERE NOT (refers OR hint OR indexes <> '{}');
    ANALYZE rx_rebuild_column;

    -- 每条记录以前有过的样子，只留写了外键的和唯一索引用到的列：落后的设备手里可能是其中任何一个
    CREATE TEMP TABLE rx_rebuild_past ON COMMIT DROP AS
    SELECT DISTINCT registered.relation, old."entityId", kept.data
    FROM rx_rebuild_kept AS old
    JOIN rx_rebuild_table AS registered USING (namespace, entity)
    JOIN (
        SELECT relation, array_agg(name) AS names FROM rx_rebuild_column WHERE refers OR indexes <> '{}' GROUP BY relation
    ) AS col USING (relation)
    CROSS JOIN LATERAL (VALUES (old."beforeData"), (old."afterData"), (CASE old.type WHEN 'INSERT' THEN old.patch END)) AS part(data)
    CROSS JOIN LATERAL (
        SELECT jsonb_object_agg(name, part.data->name) AS data FROM unnest(col.names) AS names(name) WHERE part.data ? name
    ) AS kept
    WHERE jsonb_typeof(part.data) = 'object' AND kept.data IS NOT NULL;
    -- 列后来改过类型的，现在存不下的旧值去掉：排先后时按列的类型比，读不出来会报错
    FOR v_table IN SELECT DISTINCT relation FROM rx_rebuild_past LOOP
        BEGIN
            EXECUTE format(
                'SELECT count(jsonb_populate_record(NULL::%s, data)) FROM rx_rebuild_past WHERE relation = $1', v_table.relation::regclass
            ) USING v_table.relation;
        EXCEPTION WHEN data_exception OR integrity_constraint_violation OR syntax_error THEN
            UPDATE rx_rebuild_past SET data = pg_temp.rx_rebuild_fitted(relation, data) WHERE relation = v_table.relation;
        END;
    END LOOP;
    CREATE INDEX ON rx_rebuild_past (relation, "entityId");
    ANALYZE rx_rebuild_past;
    DROP VIEW rx_rebuild_content;
END;
$$;

-- 收集表里的样子各占着哪些唯一值，放进 rx_rebuild_unique；怎么算交给服务端的 rx_unique_values。
-- 索引要是比旧日志建得晚，有的旧值它可能算不出来（写的是 code::integer，旧的编码却不是数字）：再一个索引一个索引地问，
-- 返回算不出来的那些。它们都写着表达式，设备上没有这种约束，不用管先后
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_ask_unique()
RETURNS oid[]
LANGUAGE plpgsql
AS $$
DECLARE
    v_index oid;
    v_unclear oid[] := '{}';
BEGIN
    TRUNCATE rx_rebuild_unique;
    BEGIN
        INSERT INTO rx_rebuild_unique SELECT * FROM public.rx_unique_values();
        RETURN v_unclear;
    EXCEPTION WHEN data_exception OR integrity_constraint_violation OR syntax_error THEN
        NULL;
    END;
    FOR v_index IN SELECT DISTINCT unnest(indexes) FROM rx_rebuild_column LOOP
        BEGIN
            INSERT INTO rx_rebuild_unique SELECT * FROM public.rx_unique_values(v_index);
        EXCEPTION WHEN data_exception OR integrity_constraint_violation OR syntax_error THEN
            v_unclear := v_unclear || v_index;
        END;
    END LOOP;
    RETURN v_unclear;
END;
$$;

-- 每条记录占过、占着哪些唯一值（rx_rebuild_held）。落后的设备手里可能还是让出之前的样子，先收到现在占着的那条就存不下。
-- 把以前有过的样子和现在的样子放进收集表，问完就删
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_find_held()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_unclear oid[];
BEGIN
    INSERT INTO public.rx_change_pending ("tableId", namespace, entity, "entityId", "beforeData", "afterData")
    SELECT registered.relation, registered.namespace, registered.entity, state."entityId", state.before, state.after
    FROM rx_rebuild_table AS registered
    JOIN (
        SELECT relation, "entityId", data AS before, NULL::jsonb AS after FROM rx_rebuild_past
        UNION ALL
        SELECT written.relation, written."entityId", NULL, (SELECT jsonb_object_agg(name, written.after->name) FROM unnest(col.names) AS names(name))
        FROM rx_rebuild_row AS written
        JOIN (SELECT relation, array_agg(name) AS names FROM rx_rebuild_column WHERE indexes <> '{}' GROUP BY relation) AS col USING (relation)
        WHERE written.after IS NOT NULL
    ) AS state USING (relation)
    WHERE registered.relation IN (SELECT relation FROM rx_rebuild_column WHERE indexes <> '{}');

    CREATE TEMP TABLE rx_rebuild_unique (seq bigint, removed boolean, key text) ON COMMIT DROP;
    v_unclear := pg_temp.rx_rebuild_ask_unique();
    CREATE TEMP TABLE rx_rebuild_held ON COMMIT DROP AS
    SELECT DISTINCT pending."tableId" AS relation, pending."entityId", held.removed, held.key
    FROM rx_rebuild_unique AS held
    JOIN public.rx_change_pending AS pending ON pending."txId" = pg_current_xact_id() AND pending.seq = held.seq;
    CREATE INDEX ON rx_rebuild_held (key);
    ANALYZE rx_rebuild_held;
    DELETE FROM public.rx_change_pending WHERE "txId" = pg_current_xact_id();

    -- 算不出来的索引用到的列，旧值以后都不用：写日志时也要算一遍，会报错
    UPDATE rx_rebuild_row AS written SET before = written.before - unclear.names
    FROM (SELECT relation, array_agg(name) AS names FROM rx_rebuild_column WHERE movable AND indexes && v_unclear GROUP BY relation) AS unclear
    WHERE written.relation = unclear.relation;
END;
$$;

-- 每条要等哪些先写（rx_rebuild_edge），设备停在哪一条之后，手里的才都存得下。级别高的先满足：
--   4 它引用的那条，和它自己的旧写法；
--   3 让出它现在这个唯一值的那条；删一条之前，以前指着它的那些（外键写了级联删除的不用等：设备跟着删掉的，后面都会重新写上）；
--   2 同上，外键写的是置空；1 没写外键，列的值却是别的记录的编号
-- 起始次序照新建的先后：新建时引用着谁，谁就在前面。没有了的照删掉的先后：以前引用过它的，早就新建了，或者删得比它早
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_find_edges()
RETURNS void
LANGUAGE plpgsql
SET enable_nestloop = off -- 临时表之间的连接，估小了会选成两两相比
AS $$
BEGIN
    CREATE TEMP TABLE rx_rebuild_node ON COMMIT DROP AS
    SELECT relation, "entityId",
           row_number() OVER (ORDER BY place, after->>'createdAt' COLLATE "C" NULLS FIRST, relation, "entityId")::integer AS n
    FROM rx_rebuild_row;
    ALTER TABLE rx_rebuild_node ADD PRIMARY KEY (relation, "entityId");
    ANALYZE rx_rebuild_node;

    CREATE TEMP TABLE rx_rebuild_edge ON COMMIT DROP AS
    WITH foreign_key AS MATERIALIZED (
        SELECT fk.oid, fk.conrelid, fk.confrelid, child.names AS child_columns, parent.names AS parent_columns, child.blank AS blank_column,
               fk.conrelid = fk.confrelid AND parent.names = ARRAY['id'] AS to_itself, fk.confdeltype <> 'n' AS firm,
               CASE fk.confdeltype WHEN 'c' THEN 0 WHEN 'n' THEN 2 WHEN 'd' THEN 2 ELSE 3 END AS removal_level
        FROM pg_constraint AS fk
        JOIN rx_rebuild_table AS referring ON referring.relation = fk.conrelid AND referring.bucket_column IS NULL
        JOIN rx_rebuild_table AS referred ON referred.relation = fk.confrelid AND referred.bucket_column IS NULL
        CROSS JOIN LATERAL (
            -- 有一列能为空就够了：任何一列是空的，数据库就不查这条外键
            SELECT array_agg(col.attname::text ORDER BY part.place) AS names,
                   (array_agg(col.attname::text ORDER BY part.place DESC) FILTER (WHERE NOT col.attnotnull))[1] AS blank
            FROM unnest(fk.conkey) WITH ORDINALITY AS part(num, place)
            JOIN pg_attribute AS col ON col.attrelid = fk.conrelid AND col.attnum = part.num
        ) AS child
        CROSS JOIN LATERAL (
            SELECT array_agg(col.attname::text ORDER BY part.place) AS names
            FROM unnest(fk.confkey) WITH ORDINALITY AS part(num, place)
            JOIN pg_attribute AS col ON col.attrelid = fk.confrelid AND col.attnum = part.num
        ) AS parent
        WHERE fk.contype = 'f'
    ), referred AS (
        -- 被引用的：现有的记录，和已经没有的记录最后的样子
        SELECT node.n, written.after IS NULL AS former, foreign_key.oid::text
                 || ARRAY(SELECT COALESCE(written.after, written.before)->>name FROM unnest(parent_columns) AS names(name))::text AS key
        FROM foreign_key
        JOIN rx_rebuild_row AS written ON written.relation = foreign_key.confrelid
        JOIN rx_rebuild_node AS node USING (relation, "entityId")
    ), referring AS (
        -- 现在引用着谁，以前引用过谁
        SELECT node.n, state.former, firm, CASE WHEN state.former THEN removal_level ELSE 4 END AS level, foreign_key.oid::text
                 || ARRAY(SELECT state.data->>name FROM unnest(child_columns) AS names(name))::text AS key,
               CASE WHEN state.former THEN NULL
                    WHEN blank_column IS NOT NULL THEN jsonb_build_object(blank_column, NULL)
                    WHEN to_itself THEN jsonb_build_object(child_columns[1], state.data->'id') END AS blank
        FROM foreign_key
        JOIN (
            SELECT relation, "entityId", false AS former, after AS data FROM rx_rebuild_row WHERE after IS NOT NULL
            UNION ALL
            SELECT relation, "entityId", true, data FROM rx_rebuild_past
        ) AS state ON state.relation = foreign_key.conrelid AND (NOT state.former OR removal_level > 0)
          AND NOT EXISTS (SELECT FROM unnest(child_columns) AS names(name) WHERE state.data->>name IS NULL)
        JOIN rx_rebuild_node AS node USING (relation, "entityId")
    ), wait AS (
        SELECT CASE WHEN former THEN referred.n ELSE referring.n END AS node, CASE WHEN former THEN referring.n ELSE referred.n END AS needs,
               referring.level, referring.blank, referring.firm, NULL AS key
        FROM referring
        JOIN referred USING (key, former)
        UNION ALL
        SELECT live.n, spelled.n, 4, NULL, NULL, NULL
        FROM rx_rebuild_spelling AS spelling
        JOIN rx_rebuild_node AS live ON live.relation = spelling.relation AND live."entityId" = spelling.record_id
        JOIN rx_rebuild_node AS spelled ON spelled.relation = spelling.relation AND spelled."entityId" = spelling.spelling
        UNION ALL
        SELECT taken.n, given.n, 3, NULL, NULL, key
        FROM rx_rebuild_held AS gave
        JOIN rx_rebuild_held AS took USING (key)
        JOIN rx_rebuild_node AS given ON given.relation = gave.relation AND given."entityId" = gave."entityId"
        JOIN rx_rebuild_node AS taken ON taken.relation = took.relation AND taken."entityId" = took."entityId"
        WHERE gave.removed AND NOT took.removed
        UNION ALL
        SELECT node.n, target.n, 1, CASE WHEN col.loose THEN jsonb_build_object(col.name, NULL) END, NULL, NULL
        FROM rx_rebuild_row AS written
        JOIN rx_rebuild_column AS col ON col.relation = written.relation AND col.hint
        JOIN rx_rebuild_row AS held ON held."entityId" = written.after->>col.name AND held.after IS NOT NULL
        JOIN rx_rebuild_node AS node ON node.relation = written.relation AND node."entityId" = written."entityId"
        JOIN rx_rebuild_node AS target ON target.relation = held.relation AND target."entityId" = held."entityId"
    )
    SELECT row_number() OVER (ORDER BY node, level DESC, needs) AS place, * FROM wait WHERE node <> needs;
    ALTER TABLE rx_rebuild_edge ADD PRIMARY KEY (place);
    CREATE INDEX ON rx_rebuild_edge (node);
    ANALYZE rx_rebuild_edge;
END;
$$;

-- 互相等着的一圈，怎么排都有一头存不下。圈里挑一条先写成过渡的样子（rx_rebuild_row.first），全部写完再补一条写上真的：
--   能为空的引用先空着，必填、引用同一张表的先指向自己。「删除时置空」的设备上一定也能为空；别的（firm）数据库里能为空，
--   设备上不一定；
--   在等别人让出唯一值的，唯一的那几列先写它自己以前用过的值。只用以前有过的，不编一个：
--   设备上的表可能有枚举、有检查约束，编出来的值设备可能存不下。
-- 过渡的样子不能占着别的记录现在的唯一值；以前有别人占过的，排在那几条之后。
-- 同一个位置常有很多条记录先后占过，占过的那些收成一个有序的数组（名次），要数一段里有几个用 width_bucket：
-- 逐对列出来的话，来回拖动过的清单要按历史的三次方涨。
-- p_rank 是排好的名次。返回 0 就是没有圈了，或者剩下的圈两头都没有合适的样子，再来一次也没有
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_break_rings(p_rank integer[])
RETURNS bigint
LANGUAGE plpgsql
AS $$
DECLARE
    v_chosen bigint;
    v_fixed bigint;
    v_unclear oid[];
BEGIN
    -- 圈里能让一让的记录。排完还倒着的，正好是把一圈接上的那条，圈里的都在它两头的名次之间；两头各看一看。
    -- 一条记录可能是很多圈的一头，只看最窄的那一圈：在宽的里行得通的样子，在窄的里也行得通
    CREATE TEMP TABLE rx_rebuild_side ON COMMIT DROP AS
    WITH ring AS (
        SELECT row_number() OVER (ORDER BY node, needs) AS ring, node, needs, p_rank[node] AS low, p_rank[needs] AS high
        FROM rx_rebuild_edge WHERE level >= 3 AND p_rank[needs] > p_rank[node]
        GROUP BY node, needs
    ), side AS (
        (SELECT DISTINCT ON (node) ring, true AS near, node, low, high FROM ring ORDER BY node, high)
        UNION ALL
        (SELECT DISTINCT ON (needs) ring, false, needs, low, high FROM ring ORDER BY needs, low DESC)
    ), waiting AS (
        -- 它等着的每一样：一处引用，或者一个唯一值。ranks 是要等的那几条的名次
        SELECT node, key, blank, firm, array_agg(p_rank[needs] ORDER BY p_rank[needs]) AS ranks
        FROM rx_rebuild_edge WHERE level >= 3 GROUP BY node, key, blank, firm
    )
    -- 它在圈里等着的每一样都让得开才行。引用能先空着（blank，圈外的引用不动），唯一值（keys）能换一个
    SELECT ring, near, node, low, high, COALESCE(jsonb_object_agg(part.key, part.value) FILTER (WHERE part.key IS NOT NULL), '{}') AS blank,
           COALESCE(bool_or(firm), false) AS firm, array_agg(DISTINCT waiting.key) FILTER (WHERE waiting.key IS NOT NULL) AS keys
    FROM side
    JOIN waiting USING (node)
    LEFT JOIN LATERAL jsonb_each(waiting.blank) AS part ON true
    WHERE CASE WHEN near THEN ranks[cardinality(ranks)] > low ELSE width_bucket(high, ranks) > width_bucket(low - 1, ranks) END
    GROUP BY 1, 2, 3, 4, 5
    HAVING bool_and(waiting.blank IS NOT NULL OR waiting.key IS NOT NULL);

    -- 这些记录各能换上哪些样子。first 只有引用与唯一值这几列：正文可能很大，不跟着每个样子抄一遍
    CREATE TEMP TABLE rx_rebuild_try ON COMMIT DROP AS
    SELECT row_number() OVER (ORDER BY node, side.blank, used.place, used.data::text) AS n, node, side.blank, relation, "entityId", stop.first,
           written.moved OR used.place = 2 AS moved, 0::bigint AS waits
    FROM (SELECT DISTINCT node, blank FROM rx_rebuild_side) AS side
    JOIN rx_rebuild_node AS record ON record.n = side.node
    JOIN rx_rebuild_row AS written USING (relation, "entityId")
    JOIN (
        SELECT relation, array_agg(name) AS names, array_agg(name) FILTER (WHERE movable) AS movable
        FROM rx_rebuild_column WHERE refers OR indexes <> '{}' GROUP BY relation
    ) AS col USING (relation)
    CROSS JOIN LATERAL (
        SELECT jsonb_object_agg(name, COALESCE(written.first, written.after)->name) AS data FROM unnest(col.names) AS names(name)
    ) AS held
    CROSS JOIN LATERAL (
        SELECT 1 AS place, '{}'::jsonb AS data
        UNION
        SELECT 2, (SELECT jsonb_object_agg(name, past.data->name) FROM unnest(col.movable) AS names(name) WHERE past.data ? name)
        FROM rx_rebuild_past AS past
        WHERE past.relation = written.relation AND past."entityId" = written."entityId" AND past.data ?| col.movable AND NOT written.moved
    ) AS used
    CROSS JOIN LATERAL (SELECT held.data || side.blank || used.data AS first) AS stop
    WHERE written.after IS NOT NULL AND stop.first <> held.data;

    INSERT INTO public.rx_change_pending ("tableId", namespace, entity, "entityId", "afterData", "localId")
    SELECT relation, registered.namespace, registered.entity, "entityId", first, n FROM rx_rebuild_try JOIN rx_rebuild_table AS registered USING (relation);
    v_unclear := pg_temp.rx_rebuild_ask_unique();
    CREATE TEMP TABLE rx_rebuild_try_held ON COMMIT DROP AS
    SELECT pending."localId" AS n, held.key
    FROM rx_rebuild_unique AS held
    JOIN public.rx_change_pending AS pending ON pending."txId" = pg_current_xact_id() AND pending.seq = held.seq;
    DELETE FROM public.rx_change_pending WHERE "txId" = pg_current_xact_id();
    ANALYZE rx_rebuild_try, rx_rebuild_try_held;
    -- 别的记录现在占着的不要
    DELETE FROM rx_rebuild_try AS try USING rx_rebuild_try_held AS wanted, rx_rebuild_held AS held
    WHERE wanted.n = try.n AND held.key = wanted.key AND NOT held.removed AND held."entityId" <> try."entityId";
    -- 新旧的值拼在一起才算不出来的：这一次先不挑，它用到的列以后不换
    DELETE FROM rx_rebuild_try WHERE relation IN (SELECT relation FROM rx_rebuild_column WHERE indexes && v_unclear);
    UPDATE rx_rebuild_column SET movable = false WHERE movable AND indexes && v_unclear;
    GET DIAGNOSTICS v_fixed = ROW_COUNT;

    -- 剩下的想用的每个值，以前哪几条占过
    CREATE TEMP TABLE rx_rebuild_former ON COMMIT DROP AS
    SELECT held.key, array_agg(p_rank[record.n] ORDER BY p_rank[record.n]) AS ranks
    FROM (SELECT DISTINCT key FROM rx_rebuild_try JOIN rx_rebuild_try_held USING (n)) AS wanted
    JOIN rx_rebuild_held AS held USING (key)
    JOIN rx_rebuild_node AS record USING (relation, "entityId")
    WHERE held.removed
    GROUP BY held.key;
    ANALYZE rx_rebuild_former;
    UPDATE rx_rebuild_try AS try SET waits = met.others FROM (
        -- 它自己多半也在里面，不算
        SELECT n, sum(cardinality(ranks) - width_bucket(p_rank[node], ranks) + width_bucket(p_rank[node] - 1, ranks)) AS others
        FROM rx_rebuild_try JOIN rx_rebuild_try_held USING (n) JOIN rx_rebuild_former USING (key) GROUP BY n
    ) AS met WHERE met.n = try.n;

    -- 每一圈一条，每条记录一个样子：先要不用等别人的；空引用的，先要「删除时置空」的，再要先新建的那条——
    -- 新建它的时候，它引用的多半还没有，那一列一开始就空着
    CREATE TEMP TABLE rx_rebuild_choice ON COMMIT DROP AS
    WITH fit AS MATERIALIZED (
        SELECT row_number() OVER (ORDER BY ring, side.node, try.n) AS place, ring, side.node, side.firm, try.n, try.waits
        FROM rx_rebuild_side AS side
        JOIN rx_rebuild_try AS try USING (node, blank)
        WHERE NOT EXISTS (
            -- 要让开的没让开；以前占过它的也在这一圈里，等它就又成了圈
            SELECT FROM rx_rebuild_try_held AS wanted
            LEFT JOIN rx_rebuild_former AS former USING (key)
            WHERE wanted.n = try.n AND (wanted.key = ANY (side.keys) OR CASE
                WHEN side.near THEN width_bucket(side.high, former.ranks) > width_bucket(side.low, former.ranks)
                ELSE width_bucket(side.high - 1, former.ranks) > width_bucket(side.low - 1, former.ranks) END)
        )
    ), first AS MATERIALIZED (
        -- 几条记录想用同一个值的，留给排在最前面的那条
        SELECT DISTINCT ON (key) key, node FROM fit JOIN rx_rebuild_try_held USING (n) ORDER BY key, place
    ), free AS (
        SELECT * FROM fit WHERE NOT EXISTS (
            SELECT FROM rx_rebuild_try_held AS wanted JOIN first USING (key) WHERE wanted.n = fit.n AND first.node <> fit.node
        )
    ), stop AS (
        SELECT DISTINCT ON (ring) * FROM free ORDER BY ring, waits, firm, place
    )
    SELECT DISTINCT ON (stop.node) try.* FROM stop JOIN rx_rebuild_try AS try USING (n) ORDER BY stop.node, stop.waits, stop.place;

    UPDATE rx_rebuild_row AS written SET first = COALESCE(written.first, written.after) || choice.first, moved = choice.moved
    FROM rx_rebuild_choice AS choice
    WHERE written.relation = choice.relation AND written."entityId" = choice."entityId";
    GET DIAGNOSTICS v_chosen = ROW_COUNT;
    -- 让开了的不用再等，换上的值改成等以前占过它的
    DELETE FROM rx_rebuild_edge AS edge USING rx_rebuild_choice AS choice
    WHERE edge.node = choice.node AND (choice.blank @> edge.blank OR edge.key IS NOT NULL);
    INSERT INTO rx_rebuild_edge (place, node, needs, level, key)
    SELECT COALESCE((SELECT max(place) FROM rx_rebuild_edge), 0) + row_number() OVER (), choice.node, rival.n, 3, wanted.key
    FROM rx_rebuild_choice AS choice
    JOIN rx_rebuild_try_held AS wanted USING (n)
    JOIN rx_rebuild_held AS held ON held.key = wanted.key AND held.removed AND held."entityId" <> choice."entityId"
    JOIN rx_rebuild_node AS rival ON rival.relation = held.relation AND rival."entityId" = held."entityId";
    INSERT INTO rx_rebuild_held
    SELECT choice.relation, choice."entityId", false, wanted.key FROM rx_rebuild_choice AS choice JOIN rx_rebuild_try_held AS wanted USING (n);
    DROP TABLE rx_rebuild_side, rx_rebuild_try, rx_rebuild_try_held, rx_rebuild_former, rx_rebuild_choice;
    RETURN v_chosen + v_fixed;
END;
$$;

-- 排好先后，记在 rx_rebuild_node.n。第 3、4 级绕成圈的，先挑几条写成过渡的样子；避不开的圈和别的，照推送的规则让步（rx_order_by_needs）
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_order()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_count integer := (SELECT count(*) FROM rx_rebuild_node);
    v_node integer[];
    v_needs integer[];
    v_level integer[];
    v_must boolean[];
    v_rank integer[];
BEGIN
    IF NOT EXISTS (SELECT FROM rx_rebuild_edge WHERE needs > node) THEN
        RETURN;
    END IF;
    LOOP
        SELECT array_agg(node ORDER BY node, level DESC, needs, place), array_agg(needs ORDER BY node, level DESC, needs, place),
               array_agg(level ORDER BY node, level DESC, needs, place), array_agg(level >= 3 ORDER BY node, level DESC, needs, place)
        INTO v_node, v_needs, v_level, v_must FROM rx_rebuild_edge;
        SELECT walked.rank INTO v_rank FROM public.rx_walk_needs(v_count, v_node, v_needs, v_must) AS walked;
        EXIT WHEN pg_temp.rx_rebuild_break_rings(v_rank) = 0;
    END LOOP;
    v_rank := public.rx_order_by_needs(v_count, v_node, v_needs, v_level);
    -- 没写外键的引用，让了步的也先空着
    UPDATE rx_rebuild_row AS written SET first = COALESCE(written.first, written.after) || unmet.blank
    FROM (
        SELECT node, jsonb_object_agg(part.key, part.value) AS blank
        FROM rx_rebuild_edge AS edge CROSS JOIN LATERAL jsonb_each(edge.blank) AS part
        WHERE level = 1 AND v_rank[needs] > v_rank[node] GROUP BY node
    ) AS unmet
    JOIN rx_rebuild_node AS record ON record.n = unmet.node
    WHERE written.relation = record.relation AND written."entityId" = record."entityId";
    UPDATE rx_rebuild_node SET n = v_rank[n];
END;
$$;

-- 有分区的表：设备手里最后的样子（照历史）跟业务表对不上的，补一条。没有分区的行不写：它不属于哪一个分区，
-- 没有设备会拉到；它从原来的分区里离开了，在那里补一条删除。rx_rebuild_unsaid 认出来的一定补：不补的话每次再跑都认出它们。
-- 设备写过别的值、问过人才照数据库的（rx_rebuild_lost 里没选中的）也一定补：值没进过表，历史里看不出设备手里有它
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_correct()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_declared jsonb := COALESCE(NULLIF(current_setting('rx.declared_columns', true), ''), '{}');
    v_added jsonb := COALESCE(NULLIF(current_setting('rx.completed_columns', true), ''), '[]');
    v_table record;
BEGIN
    FOR v_table IN
        SELECT registered.*, held.*
        FROM rx_rebuild_table AS registered
        CROSS JOIN LATERAL (
            -- 设备手里的值，三份都是「列名 → 值」，设备上没有的列不用比：
            --   changed：升级开始以后才加的、改过类型的列，设备以前拉到的行里没有它（以前重做过的，那之后的历史照实记，不用管）；
            --   unmentioned：这一行的历史没提过的列。早先加的列，那时就在的行当场有了默认值、后来又被悄悄填上的，都没有日志；
            --   defaults：同样这些列，设备拉到这一行时表里还没有的，它自己填的是应用声明的默认值
            SELECT COALESCE(jsonb_object_agg(col.name, CASE WHEN col.added THEN col.own END) FILTER (WHERE col.changed), '{}') AS changed,
                   COALESCE(jsonb_object_agg(col.name, NULL::text) FILTER (WHERE col.on_device), '{}') AS unmentioned,
                   COALESCE(jsonb_object_agg(col.name, col.own) FILTER (WHERE col.on_device AND col.own IS NOT NULL), '{}') AS defaults
            FROM (
                SELECT live.attname::text AS name, v_added ? listed.title AS added,
                       pg_temp.rx_rebuild_value(format_type(live.atttypid, live.atttypmod), v_declared->listed.title->'default') AS own,
                       -- 升级之后单独补跑的也认得出：跟 columnTimes 比先后，它是升级命令一开头加的。这次只是带上默认值的不算
                       age(live.xmin) <= (
                           SELECT age(xmin) FROM pg_attribute WHERE attrelid = 'public.rx_change'::regclass AND attname = 'columnTimes'
                       ) AND NOT EXISTS (
                           SELECT FROM rx_rebuild_required AS given
                           WHERE given.relation = live.attrelid AND given.name = live.attname AND given.defaulted AND NOT given.converted
                       ) AS changed,
                       live.attname = ANY (registered.known) AS on_device
                FROM pg_attribute AS live
                CROSS JOIN LATERAL (SELECT format('%s.%I', registered.title, live.attname) AS title) AS listed
                WHERE live.attrelid = registered.relation AND live.attnum > 0 AND NOT live.attisdropped
                  AND live.attname NOT IN ('id', registered.bucket_column)
            ) AS col
        ) AS held
        WHERE registered.bucket_column IS NOT NULL
    LOOP
        EXECUTE format($query$
            INSERT INTO public.rx_change_pending ("tableId", namespace, entity, "entityId", "beforeData", "afterData", correction, times, "createdAt")
            WITH live AS (
                SELECT data->>'id' AS record_id, data
                FROM (SELECT to_jsonb(source.*) AS data FROM %1$s AS source) AS stored
                WHERE NULLIF(data->>$5, '') IS NOT NULL
            ), recorded AS (
                SELECT pg_temp.rx_rebuild_id($4, "entityId") AS record_id, max(id) AS id, max(created) AS created, max(removed) AS removed
                FROM (
                    SELECT "entityId", max(id) AS id, max(id) FILTER (WHERE type = 'INSERT' AND bucket IS NOT NULL) AS created,
                           max(id) FILTER (WHERE type = 'DELETE') AS removed
                    FROM public.rx_change_history WHERE namespace = $2 AND entity = $3 AND "branchId" = 'main' GROUP BY 1
                ) AS spelling
                GROUP BY 1
            ), sent AS (
                -- 哪些记录发过新增、之后没再发过删除：别的行（登记之前就在的，停着触发器插进来的），后来改过也只发了修改，设备手里没有
                SELECT record_id FROM recorded WHERE created > COALESCE(removed, 0)
                UNION
                SELECT spelling.record_id
                FROM rx_rebuild_spelling AS spelling
                JOIN public.rx_change AS log ON log.namespace = $2 AND log.entity = $3 AND log."entityId" = spelling.spelling
                WHERE spelling.relation = $1 AND log."branchId" = 'main'
                GROUP BY 1
                HAVING max(log.id) FILTER (WHERE log.type = 'INSERT' AND log.bucket IS NOT NULL) > COALESCE(max(log.id) FILTER (WHERE log.type = 'DELETE'), 0)
            ), last AS (
                -- 没有历史的旧日志，只知道是哪个分区、是不是删除
                SELECT record_id, COALESCE(history.type, log.type) AS type, COALESCE(history.bucket, log.bucket) AS bucket,
                       CASE jsonb_typeof(history."afterData") WHEN 'object' THEN history."afterData" END AS data, history."changeId" > $9 AS exact
                FROM recorded
                FULL JOIN (SELECT record_id, last_id FROM rx_rebuild_record WHERE relation = $1) AS record USING (record_id)
                LEFT JOIN public.rx_change_history AS history ON history.id = recorded.id
                LEFT JOIN public.rx_change AS log ON log.id = record.last_id
                WHERE record_id IS NOT NULL
            ), filled AS (
                SELECT record_id, jsonb_object_agg(name, held) AS data FROM rx_rebuild_filled WHERE relation = $1 GROUP BY 1
            )
            SELECT $1, $2, $3, record_id, pg_temp.rx_rebuild_fitted($1, CASE
                       WHEN unsaid.record_id IS NOT NULL THEN CASE WHEN unsaid.held IS NOT NULL THEN jsonb_build_object('id', record_id, $5, unsaid.held) END
                       WHEN asked.record_id IS NOT NULL AND believed.data IS NOT NULL
                       THEN jsonb_build_object('id', record_id, $5, COALESCE(last.bucket, live.data->>$5))
                       ELSE believed.data END), live.data, true,
                   pg_temp.rx_rebuild_times(live.data, record.times, record.edited_at),
                   COALESCE(record.edited_at, pg_temp.rx_rebuild_edited($1, live.data))
            FROM live
            FULL JOIN last USING (record_id)
            LEFT JOIN filled USING (record_id)
            LEFT JOIN (SELECT * FROM rx_rebuild_record WHERE relation = $1) AS record USING (record_id)
            LEFT JOIN sent USING (record_id)
            LEFT JOIN pg_temp.rx_rebuild_unsaid($1) AS unsaid USING (record_id)
            LEFT JOIN (SELECT DISTINCT record_id FROM rx_rebuild_lost WHERE relation = $1 AND NOT chosen) AS asked USING (record_id)
            CROSS JOIN LATERAL (
                -- 历史里的内容不一定带着分区，分区以历史自己那一列为准
                -- 历史没提过的列，表里空着就按声明的默认值比，有值就按空的比：设备手里两种都可能
                SELECT $7 || COALESCE((SELECT jsonb_object_agg(key, value) FROM jsonb_each($8) WHERE live.data->key = 'null'), '{}')
                         || CASE WHEN live.data IS NULL THEN COALESCE(last.data, '{}') || jsonb_build_object('id', last.record_id)
                                  WHEN sent.record_id IS NOT NULL THEN last.data END
                         || CASE WHEN last.bucket IS NULL THEN '{}' ELSE jsonb_build_object($5, last.bucket) END
                         || CASE WHEN last.exact THEN '{}' ELSE $6 END || COALESCE(filled.data, '{}') AS data
            ) AS believed
            WHERE CASE
                WHEN live.data IS NULL THEN last.type <> 'DELETE' AND last.bucket IS NOT NULL
                WHEN believed.data IS NULL OR asked.record_id IS NOT NULL THEN true
                -- 创建、更新时间不同的不算，这次刚填上、刚加上的才算
                ELSE filled.data IS NOT NULL OR live.data->>$5 IS DISTINCT FROM last.bucket OR public.rx_old_values_differ($1, live.data, believed.data)
                    OR EXISTS (
                        SELECT FROM unnest(ARRAY['createdAt', 'updatedAt']) AS stamp(name)
                        WHERE $6 ? stamp.name AND live.data->stamp.name IS DISTINCT FROM believed.data->stamp.name
                    )
            END OR unsaid.record_id IS NOT NULL
            ORDER BY record_id
        $query$, pg_temp.rx_rebuild_own_rows(v_table.relation))
        USING v_table.relation::regclass, v_table.namespace, v_table.entity, v_table.id_type, v_table.bucket_column, v_table.changed, v_table.unmentioned, v_table.defaults, v_table.since;
    END LOOP;
END;
$$;

-- 核对：没有分区的表，每条记录的日志从头落到尾，必须就是它在业务表里的样子（登录用户读不到的列除外）
CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_verify()
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_table record;
BEGIN
    FOR v_table IN
        SELECT registered.title, found.*
        FROM rx_rebuild_table AS registered
        CROSS JOIN LATERAL (
            SELECT jsonb_object_agg(attname, NULL::jsonb) AS blank FROM pg_attribute
            WHERE attrelid = registered.relation AND attnum > 0 AND NOT attisdropped
        ) AS col
        CROSS JOIN LATERAL pg_temp.rx_rebuild_differs(
            registered.relation, registered.namespace, registered.entity, public.rx_hidden_columns(registered.relation), col.blank
        ) AS found
        WHERE registered.bucket_column IS NULL
    LOOP
        IF v_table.wrong > 0 THEN
            RAISE EXCEPTION 'rx: the rebuilt change log of % differs from the table in % rows, for example id %', v_table.title, v_table.wrong, v_table.example;
        END IF;
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION pg_temp.rx_rebuild_change_log()
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
SET row_security = off -- 历史表对没有策略的角色返回零行。关掉以后，权限不够就直接报错，不会把看不见当成没有
SET timezone = 'UTC' -- 这几项跟 rx_log_change_trigger 一样：值写成文本，跟日志里的是同一种写法
SET intervalstyle = 'postgres'
SET bytea_output = 'hex'
SET extra_float_digits = 1
SET jit = off -- 临时表多，代价估得高，不关的话每条语句都要先编译一遍
AS $$
DECLARE
    -- 重做的日志共用一个事务号：设备上看，待拉取的是一次改动
    v_transaction uuid := gen_random_uuid();
    v_batch jsonb := jsonb_build_object('transactionId', v_transaction);
    -- 逗号隔开的列名，双引号里的逗号不算
    v_chosen text[] := ARRAY(
        SELECT DISTINCT part[1]
        FROM regexp_matches(COALESCE(current_setting('rx.change_log_fill', true), ''), '(?:"(?:[^"]|"")*"|[^",\s])+', 'g') AS part
    );
    v_filled text[];
    v_line text;
    v_broadcast jsonb;
    v_outdated text[];
    v_again boolean := to_regclass('public.rx_change_before_rebuild') IS NOT NULL;
    -- 退回过、误跑过旧脚本的，那一份改了名，要照第一次的重做；上次点名填过的列，仍然不算写错
    v_ever boolean := EXISTS (
        SELECT FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname ~ '^rx_change_before_rebuild(_[0-9]+)?$'
    );
BEGIN
    IF to_regclass('public.rx_push_receipt') IS NULL OR to_regprocedure('public.rx_write_changes(jsonb)') IS NULL
        OR to_regprocedure('public.rx_change_fingerprint(text,text,text,text,timestamptz)') IS NULL THEN
        RAISE EXCEPTION 'rx: run production/rx-sync-access-upgrade.sql, 02-rx-sync-functions.sql and 04-rx-utils-functions.sql first';
    END IF;
    PERFORM pg_temp.rx_rebuild_register();
    PERFORM pg_temp.rx_rebuild_open();
    IF v_again AND COALESCE(NULLIF(current_setting('rx.completed_tables', true), ''), '[]') = '[]' THEN
        v_outdated := pg_temp.rx_rebuild_outdated();
        IF v_outdated = '{}' THEN
            -- 不用重做，要人先看过的照样看：这次登记的空表限制了谁能读，必填的列还有行空着
            PERFORM pg_temp.rx_rebuild_find_limited(COALESCE(NULLIF(current_setting('rx.registered_tables', true), ''), '[]')::jsonb);
            PERFORM pg_temp.rx_rebuild_find_required();
            PERFORM pg_temp.rx_rebuild_report(NULL);
            PERFORM pg_temp.rx_rebuild_close();
            RAISE NOTICE 'rx: the change log has been rebuilt before, nothing to do';
            RETURN;
        END IF;
        RAISE NOTICE 'rx: the change log no longer matches %, it is rebuilt once more', array_to_string(v_outdated, ', ');
    END IF;
    -- 先拿日志锁再锁表，跟写日志的次序一致
    PERFORM pg_advisory_xact_lock(hashtext('rx'), hashtext('rx_change:append'));
    LOCK TABLE public.rx_change IN SHARE ROW EXCLUSIVE MODE;
    ANALYZE public.rx_change, public.rx_change_history;

    PERFORM pg_temp.rx_rebuild_read();
    PERFORM pg_temp.rx_rebuild_find_lost();
    -- 列名外面的双引号常被命令行去掉，没带也认得
    v_chosen := ARRAY(
        SELECT DISTINCT COALESCE(lost.name, given.name)
        FROM unnest(v_chosen) AS given(name)
        LEFT JOIN (
            SELECT format('%s.%I', registered.title, rx_rebuild_lost.name) AS name
            FROM rx_rebuild_lost JOIN rx_rebuild_table AS registered USING (relation)
        ) AS lost ON replace(lost.name, '"', '') = replace(given.name, '"', '')
    );
    UPDATE rx_rebuild_lost AS lost SET chosen = true FROM rx_rebuild_table AS registered
    WHERE registered.relation = lost.relation AND lost.value IS NOT NULL AND format('%s.%I', registered.title, lost.name) = ANY (v_chosen);
    -- 先填再查：填不了的、填完还空着的，跟别的一起列出来。查不过就报错，填的也一起退回
    v_filled := pg_temp.rx_rebuild_fill();
    PERFORM pg_temp.rx_rebuild_check(v_chosen, v_ever);
    FOREACH v_line IN ARRAY v_filled LOOP
        RAISE NOTICE 'rx: %', v_line;
    END LOOP;

    -- 重做不发实时通知：每条记录都会通知一遍
    v_broadcast := pg_temp.rx_rebuild_pause(ARRAY['public.rx_change'::regclass::oid], 'rx_change_broadcast');
    PERFORM pg_temp.rx_rebuild_receipts();
    PERFORM pg_temp.rx_rebuild_collect();
    PERFORM pg_temp.rx_rebuild_find_held();
    PERFORM pg_temp.rx_rebuild_find_edges();
    PERFORM pg_temp.rx_rebuild_order();
    INSERT INTO public.rx_change_pending (
        "tableId", namespace, entity, "entityId", "beforeData", "afterData", correction, requested, texts, times, "createdAt"
    )
    SELECT relation, registered.namespace, registered.entity, "entityId", written.before, COALESCE(written.first, written.after), true,
           written.known, written.texts, written.times, written.edited_at
    FROM rx_rebuild_row AS written
    JOIN rx_rebuild_table AS registered USING (relation)
    JOIN rx_rebuild_node AS node USING (relation, "entityId")
    ORDER BY node.n;
    PERFORM public.rx_write_changes(v_batch);
    -- 旧日志里最后的内容不一定是那条记录真正最后的样子：重做的删除不按条件筛，按条件同步的设备都收得到
    UPDATE public.rx_change SET "snapshotComplete" = false WHERE "transactionId" = v_transaction AND type = 'DELETE';

    INSERT INTO public.rx_change_pending (
        "tableId", namespace, entity, "entityId", "beforeData", "afterData", correction, requested, texts, times, "createdAt"
    )
    SELECT relation, registered.namespace, registered.entity, "entityId", written.first, written.after, true,
           written.known, written.texts, written.times, written.edited_at
    FROM rx_rebuild_row AS written
    JOIN rx_rebuild_table AS registered USING (relation)
    JOIN rx_rebuild_node AS node USING (relation, "entityId")
    WHERE written.first IS NOT NULL
    ORDER BY node.n;
    PERFORM pg_temp.rx_rebuild_correct();
    PERFORM public.rx_write_changes(v_batch);
    -- 日志刚整份换过，统计信息还是旧的：不更新的话，下面两步会选成两两相比，升级之后头几次拉取也会慢
    ANALYZE public.rx_change;
    -- 先写成过渡样子的那条，按条件同步的设备收不收，照补上以后的样子判断
    UPDATE public.rx_change AS created SET "afterData" = completed."afterData"
    FROM public.rx_change AS completed
    WHERE created."transactionId" = v_transaction AND created.type = 'INSERT' AND created.bucket IS NULL
      AND completed."transactionId" = v_transaction AND completed.type = 'UPDATE' AND completed.bucket IS NULL
      AND completed.namespace = created.namespace AND completed.entity = created.entity AND completed."entityId" = created."entityId";

    PERFORM pg_temp.rx_rebuild_verify();
    PERFORM pg_temp.rx_rebuild_resume(v_broadcast);
    PERFORM pg_temp.rx_rebuild_close();
    PERFORM set_config('rx.completed_tables', '', true);
    IF COALESCE(current_setting('rx.completed_columns', true), '') = '' THEN
        RAISE NOTICE 'rx: tables and columns were taken as they are, this command had no script of entityTablesSql()'
            USING HINT = 'when the application declares tables or columns that are missing here, add the script and run the whole upgrade again';
    END IF;
END;
$$;

DO $$
BEGIN
    PERFORM pg_temp.rx_rebuild_change_log();
    -- 旧日志用完了（第一份脚本开的头）
    PERFORM set_config('rx.keep_change_log', '', true);
END
$$;

DROP AGGREGATE pg_temp.rx_rebuild_replayed(text, jsonb);
DROP FUNCTION pg_temp.rx_rebuild_change_log(), pg_temp.rx_rebuild_verify(), pg_temp.rx_rebuild_correct(), pg_temp.rx_rebuild_order(),
    pg_temp.rx_rebuild_break_rings(integer[]), pg_temp.rx_rebuild_find_edges(), pg_temp.rx_rebuild_find_held(), pg_temp.rx_rebuild_ask_unique(), pg_temp.rx_rebuild_collect(),
    pg_temp.rx_rebuild_edited(regclass, jsonb), pg_temp.rx_rebuild_times(jsonb, jsonb, timestamptz), pg_temp.rx_rebuild_receipts(), pg_temp.rx_rebuild_fill(),
    pg_temp.rx_rebuild_update(regclass, text), pg_temp.rx_rebuild_check(text[], boolean), pg_temp.rx_rebuild_report(text),
    pg_temp.rx_rebuild_find_required(), pg_temp.rx_rebuild_find_limited(jsonb), pg_temp.rx_rebuild_find_lost(), pg_temp.rx_rebuild_read(),
    pg_temp.rx_rebuild_outdated(), pg_temp.rx_rebuild_unsaid(oid), pg_temp.rx_rebuild_on_device(oid, text, text, text), pg_temp.rx_rebuild_differs(oid, text, text, text[], jsonb),
    pg_temp.rx_rebuild_replay(jsonb, text, jsonb), pg_temp.rx_rebuild_close(), pg_temp.rx_rebuild_open(), pg_temp.rx_rebuild_state(), pg_temp.rx_rebuild_own_rows(oid),
    pg_temp.rx_rebuild_register(), pg_temp.rx_rebuild_registered(), pg_temp.rx_rebuild_resume(jsonb), pg_temp.rx_rebuild_pause(oid[], text), pg_temp.rx_rebuild_defaults(oid, text, boolean),
    pg_temp.rx_rebuild_fitted(regclass, jsonb), pg_temp.rx_rebuild_written(jsonb, text, text[]), pg_temp.rx_rebuild_value(text, jsonb), pg_temp.rx_rebuild_id(text, text);
