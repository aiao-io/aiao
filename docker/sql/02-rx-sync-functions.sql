-- ============================================
-- AiaoRX 通用函数定义
-- ============================================
-- 用途: 定义变更追踪和同步所需的通用函数
-- 依赖: 必须在 01-rx-system-tables.sql 之后执行；已有的库升级时换成 production/rx-sync-access-upgrade.sql
-- ============================================

-- 缺了系统表就不装，原来的版本照常工作：装上之后才发现，每次写业务表都会报错
DO $$
BEGIN
    IF pg_catalog.to_regclass('public.rx_change_pending') IS NULL OR pg_catalog.to_regclass('public.rx_push_receipt') IS NULL THEN
        RAISE EXCEPTION 'rx: 02-rx-sync-functions.sql needs system tables this database does not have yet'
            USING HINT = 'new databases: run 01-rx-system-tables.sql first; existing databases: run production/rx-sync-access-upgrade.sql first';
    END IF;
END
$$;

-- ============================================
-- 自动更新 updatedAt 的触发器函数
-- ============================================
CREATE OR REPLACE FUNCTION public.rx_update_timestamp_trigger()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    NEW."updatedAt" = pg_catalog.now();
    RETURN NEW;
END;
$$;

-- ============================================
-- 远端变更历史的写入（US-229，内部函数）
-- ============================================
-- 每次生效的业务写入一条：完整的前后快照、操作者 auth.uid() 与角色、来源，与业务写在同一事务里。
-- 只由 SECURITY DEFINER 的写入点调用（本文件的同步触发器；推送走 rx_write_changes 自己的批量写入），
-- 不授给任何客户端角色（生产权限脚本收回）。分区实体同样记完整正文：历史不经同步日志的按区读取开放，
-- 只经 rx_entity_history 按编辑权限与列权限读取
CREATE OR REPLACE FUNCTION public.rx_record_change_history(
    p_change_id integer,
    p_namespace text,
    p_entity text,
    p_entity_id text,
    p_bucket text,
    p_type text,
    p_patch jsonb,
    p_inverse_patch jsonb,
    p_before jsonb,
    p_after jsonb,
    p_source text
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    INSERT INTO public.rx_change_history (
        "changeId", namespace, entity, "entityId", bucket, type, patch, "inversePatch",
        "beforeData", "afterData", actor, role, source, "branchId"
    ) VALUES (
        p_change_id, p_namespace, p_entity, p_entity_id, p_bucket, p_type, p_patch, p_inverse_patch,
        p_before, p_after, auth.uid(), auth.role(), p_source, 'main'
    )
$$;

REVOKE ALL ON FUNCTION public.rx_record_change_history(
    integer, text, text, text, text, text, jsonb, jsonb, jsonb, jsonb, text
) FROM PUBLIC, anon, authenticated;

-- ============================================
-- 同步触发器函数（US-250）
-- ============================================
-- 自动追踪业务表的变更，挂在每张登记表上（见 rx_enable_sync_for_table，触发器名 rx_sync_trigger）。
-- - 推送期间（rx_mutations 设置 rx.push = 'on'）只记「这一步把哪一行从什么改成了什么」，收在 rx_change_pending 里；
--   业务写全部做完之后由 rx_write_changes 合成净变化、排好先后，统一写成日志。
-- - 推送之外（控制台、服务端函数、迁移直接改表）当场写日志，一步一条。rx.sync_enabled 为 'false' 的事务不记。
-- 函数体第一行是 rx_server_protocol() 认版本用的标记：单独重跑旧版 02 会把它一起换掉。
-- 时区固定成 UTC：同一个事务里别的函数改了时区，前后两步的时间写法就对不上。
CREATE OR REPLACE FUNCTION public.rx_log_change_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC' -- 这几项管值写成文本是什么样子。直接改表的连接各有各的设置（有的框架每个连接都改间隔的写法），日志里只能有一种
SET intervalstyle = 'postgres'
SET bytea_output = 'hex'
SET extra_float_digits = 1
AS $$
-- 'rx:change-writer=1'
DECLARE
    v_table oid := COALESCE(pg_catalog.pg_partition_root(TG_RELID::regclass)::oid, TG_RELID);
    v_before jsonb := CASE WHEN TG_OP <> 'INSERT' THEN pg_catalog.to_jsonb(OLD) END;
    v_after jsonb := CASE WHEN TG_OP <> 'DELETE' THEN pg_catalog.to_jsonb(NEW) END;
    v_renamed boolean := v_before->>'id' <> v_after->>'id';
    v_kept boolean;
    v_row jsonb;
BEGIN
    IF v_before = v_after THEN
        RETURN NULL;
    END IF;

    -- 04 还是旧版：它推送时自己写日志（只有它会把这个设置写成数组），两边都写就重复了。停下来点名，不写出错的日志
    IF pg_catalog.left(pg_catalog.current_setting('rx.captured_deletes', true), 1) = '{' THEN
        -- 新版的 04 其实已经在了：这次推送在升级之前就开始，等锁等到升级提交，跑的还是旧版的函数。照死锁报，
        -- 客户端会自动再推一遍，那时跑的就是新版
        IF public.rx_server_protocol() ? 'pushLog' THEN
            RAISE EXCEPTION USING ERRCODE = 'deadlock_detected', MESSAGE = 'rx: the server was upgraded while this push was waiting, push again';
        END IF;
        RAISE EXCEPTION USING
            ERRCODE = 'RX006',
            MESSAGE = 'rx: 04-rx-utils-functions.sql is older than 02-rx-sync-functions.sql, run the current version of it';
    END IF;

    -- 分区列：rx_bucket，或 0.0.30 改名之前建的 rxdb_bucket。两列并存时拒绝写入，分区不能为空
    FOREACH v_row IN ARRAY ARRAY[v_before, v_after] LOOP
        CONTINUE WHEN v_row IS NULL OR NOT v_row ?| ARRAY['rx_bucket', 'rxdb_bucket'];
        IF v_row ? 'rx_bucket' AND (v_row - 'rx_bucket') ? 'rxdb_bucket' THEN
            RAISE EXCEPTION 'rx: %.% has both rx_bucket and rxdb_bucket, keep a single bucket column', TG_ARGV[0], TG_ARGV[1]
                USING ERRCODE = 'invalid_table_definition';
        END IF;
        IF NULLIF(COALESCE(v_row->>'rx_bucket', v_row->>'rxdb_bucket'), '') IS NULL THEN
            RAISE EXCEPTION 'rx: bucketed entity %.% requires a non-null %', TG_ARGV[0], TG_ARGV[1],
                CASE WHEN v_row ? 'rx_bucket' THEN 'rx_bucket' ELSE 'rxdb_bucket' END
                USING ERRCODE = 'not_null_violation';
        END IF;
    END LOOP;

    IF pg_catalog.current_setting('rx.push', true) = 'on' THEN
        -- 改主键等于旧行没了、新行出现，拆成两步
        INSERT INTO public.rx_change_pending ("tableId", namespace, entity, "entityId", "beforeData", "afterData", actor, role)
        SELECT v_table, TG_ARGV[0], TG_ARGV[1], COALESCE(step.after, step.before)->>'id', step.before, step.after,
               auth.uid(), auth.role()
        FROM (
            SELECT 1 AS part, v_before AS before, CASE WHEN v_renamed THEN NULL ELSE v_after END AS after
            UNION ALL
            SELECT 2, NULL, v_after WHERE v_renamed
        ) AS step
        ORDER BY step.part;
        RETURN NULL;
    END IF;

    IF pg_catalog.current_setting('rx.sync_enabled', true) = 'false' THEN
        RETURN NULL;
    END IF;

    -- 直接改表：内容取这一行此刻在表里的样子。同一行上先触发的业务触发器可能已经又改过、删过它，那一步的日志先写了，
    -- 照 NEW 写就会把旧样子排到后面，设备停在旧值上。已经不在的行不写新增、修改，又出现的行不写删除：那一步自己写过了。
    -- 取整行要写 source.*：表里正好有一列叫 source 时，只写 source 取到的是那一列
    IF v_after IS NOT NULL THEN
        EXECUTE pg_catalog.format('SELECT pg_catalog.to_jsonb(source.*) FROM %s AS source WHERE source.id = $1', v_table::regclass)
        INTO v_after USING NEW.id;
    END IF;
    IF TG_OP = 'DELETE' OR v_renamed THEN
        EXECUTE pg_catalog.format('SELECT EXISTS (SELECT 1 FROM %s AS source WHERE source.id = $1)', v_table::regclass)
        INTO v_kept USING OLD.id;
        IF NOT v_kept THEN
            PERFORM public.rx_log_row_change(v_table, TG_ARGV[0], TG_ARGV[1], v_before, NULL);
        END IF;
        v_before := NULL;
    END IF;
    IF v_after IS NOT NULL THEN
        PERFORM public.rx_log_row_change(v_table, TG_ARGV[0], TG_ARGV[1], v_before, v_after);
    END IF;
    RETURN NULL;
END;
$$;

-- 部署方按列授权、没让登录用户读的列，日志里不写
-- （历史里是全的，rx_entity_history 按列权限遮住）。一列都没授读取权的表不算：那种表只靠日志下发，去掉就什么都不剩了
CREATE OR REPLACE FUNCTION public.rx_hidden_columns(p_table oid)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT COALESCE(pg_catalog.array_agg(attname::text), '{}')
    FROM pg_catalog.pg_attribute
    WHERE attrelid = p_table AND attnum > 0 AND NOT attisdropped
      AND NOT pg_catalog.has_table_privilege('authenticated', p_table, 'SELECT')
      AND pg_catalog.has_any_column_privilege('authenticated', p_table, 'SELECT')
      AND NOT pg_catalog.has_column_privilege('authenticated', p_table, attnum, 'SELECT')
$$;

-- 直接改表的一条日志与一条历史（US-229）：同一事务、同一处写。日志锁由 rx_change 自己的语句级触发器拿
CREATE OR REPLACE FUNCTION public.rx_log_row_change(p_table oid, p_namespace text, p_entity text, p_before jsonb, p_after jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_type text := CASE WHEN p_before IS NULL THEN 'INSERT' WHEN p_after IS NULL THEN 'DELETE' ELSE 'UPDATE' END;
    v_id text := COALESCE(p_after, p_before)->>'id';
    v_times text[] := public.rx_time_columns(p_table);
    v_before jsonb := public.rx_mark_utc(p_before, v_times);
    v_after jsonb := public.rx_mark_utc(p_after, v_times);
    v_old_bucket text := COALESCE(p_before->>'rx_bucket', p_before->>'rxdb_bucket');
    v_bucket text := COALESCE(p_after->>'rx_bucket', p_after->>'rxdb_bucket', v_old_bucket);
    v_moved boolean := v_type = 'UPDATE' AND v_old_bucket <> v_bucket;
    v_patch jsonb := CASE v_type WHEN 'INSERT' THEN v_after WHEN 'DELETE' THEN v_before END;
    v_inverse jsonb := CASE v_type WHEN 'DELETE' THEN v_before END;
    v_hidden text[] := public.rx_hidden_columns(p_table);
    v_change_id integer;
BEGIN
    IF v_type = 'UPDATE' THEN
        SELECT pg_catalog.jsonb_object_agg(key, value), pg_catalog.jsonb_object_agg(key, COALESCE(v_before->key, 'null'::jsonb))
        INTO v_patch, v_inverse
        FROM pg_catalog.jsonb_each(v_after)
        WHERE value IS DISTINCT FROM v_before->key;
        IF v_patch IS NULL THEN
            RETURN;
        END IF;
    END IF;

    -- 换区：旧区一条移除在前，新区一条写入在后，否则只读旧区的客户端永远不知道这一行已经离开；历史里仍是一次修改
    IF v_moved THEN
        INSERT INTO public.rx_change (namespace, entity, bucket, "entityId", type, "branchId", "snapshotComplete")
        VALUES (p_namespace, p_entity, v_old_bucket, v_id, 'DELETE', 'main', true);
    END IF;
    -- 只改了登录用户读不到的列，没有东西可下发，只记历史
    IF v_type <> 'UPDATE' OR v_patch - v_hidden <> '{}'::jsonb THEN
        INSERT INTO public.rx_change (
            namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId", "beforeData", "afterData", "snapshotComplete"
        ) VALUES (
            p_namespace, p_entity, v_bucket, v_id, CASE WHEN v_moved THEN 'INSERT' ELSE v_type END,
            v_patch - v_hidden, v_inverse - v_hidden, 'main', v_before - v_hidden, v_after - v_hidden, v_bucket IS NULL
        ) RETURNING id INTO v_change_id;
    END IF;
    PERFORM public.rx_record_change_history(
        v_change_id, p_namespace, p_entity, v_id, v_bucket, v_type, v_patch, v_inverse, v_before, v_after, 'trigger'
    );
END;
$$;

-- 一张表登记成了哪个实体：以触发器的参数为准，它就是写日志时用的那一对。没有触发器或触发器停用时没有结果
CREATE OR REPLACE FUNCTION public.rx_synced_entity(p_table oid)
RETURNS TABLE (namespace text, entity text)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT pg_catalog.convert_from(pg_catalog.substring(tgargs, 1, split - 1), pg_catalog.getdatabaseencoding()),
           pg_catalog.convert_from(
               pg_catalog.substring(tgargs, split + 1, pg_catalog.length(tgargs) - split - 1), pg_catalog.getdatabaseencoding()
           )
    FROM pg_catalog.pg_trigger
    CROSS JOIN LATERAL (SELECT position('\x00'::bytea IN tgargs) AS split) AS place
    WHERE tgrelid = p_table
      AND tgfoid = 'public.rx_log_change_trigger'::regproc
      AND tgenabled IN ('O', 'A')
    LIMIT 1
$$;

-- ============================================
-- 合成净变化（US-250，内部函数）
-- ============================================
-- 同一行在一次推送里改了几次，只留开头与结尾。开头 = 没有哪一步产出过的 OLD，结尾 = 没有哪一步接着改的 NEW：
-- 嵌套触发器先触发、后改的那一步先记下来，按先后取第一个 OLD、最后一个 NEW 会取反。首尾相同就什么都没变。
-- 合成后的位置：新增放在新建的那一步（指着它的都在后面），修改与删除放在最后一步（要用的都齐了，指着它的都走了）
CREATE OR REPLACE FUNCTION public.rx_merge_pending_changes()
RETURNS void
LANGUAGE plpgsql -- 计划留在连接里；写成 sql 的话，17 及以前每次调用都重新排一遍计划
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = off -- 收集表没有统计信息，规划器会当它只有一行，选成两两相比
AS $$
BEGIN
    WITH repeated AS (
        SELECT "tableId"::text || ':' || "entityId" AS key
        FROM public.rx_change_pending
        WHERE "txId" = pg_catalog.pg_current_xact_id()
        GROUP BY 1
        HAVING pg_catalog.count(*) > 1
    ), steps AS (
        -- 连接只用一个键：函数的计划会缓存，头一次常常只有一行，条件多了会选成只按其中一个配对、其余逐条比
        DELETE FROM public.rx_change_pending AS pending
        USING repeated
        WHERE pending."txId" = pg_catalog.pg_current_xact_id()
          AND pending."tableId"::text || ':' || pending."entityId" = repeated.key
        RETURNING pending.*
    ), sides AS (
        SELECT steps."tableId", steps."entityId", side.data, pg_catalog.sum(side.sign) AS sign,
               pg_catalog.min(steps.seq) AS first_seq, pg_catalog.max(steps.seq) AS last_seq
        FROM steps
        CROSS JOIN LATERAL (VALUES (steps."beforeData", -1), (steps."afterData", 1)) AS side(data, sign)
        WHERE side.data IS NOT NULL
        GROUP BY steps."tableId", steps."entityId", side.data
        HAVING pg_catalog.sum(side.sign) <> 0
    ), net AS (
        SELECT "tableId", "entityId",
               (pg_catalog.array_agg(data ORDER BY first_seq) FILTER (WHERE sign < 0))[1] AS before,
               (pg_catalog.array_agg(data ORDER BY last_seq DESC) FILTER (WHERE sign > 0))[1] AS after
        FROM sides
        GROUP BY "tableId", "entityId"
    ), origin AS (
        SELECT "tableId", "entityId", pg_catalog.min(seq) AS first_seq, pg_catalog.max(seq) AS last_seq,
               pg_catalog.min(namespace) AS namespace, pg_catalog.min(entity) AS entity,
               (pg_catalog.array_agg(actor ORDER BY seq DESC))[1] AS actor,
               (pg_catalog.array_agg(role ORDER BY seq DESC))[1] AS role
        FROM steps
        GROUP BY "tableId", "entityId"
    )
    INSERT INTO public.rx_change_pending (
        "txId", seq, "tableId", namespace, entity, "entityId", "beforeData", "afterData", actor, role
    )
    SELECT pg_catalog.pg_current_xact_id(), CASE WHEN net.before IS NULL THEN origin.first_seq ELSE origin.last_seq END,
           net."tableId", origin.namespace, origin.entity, net."entityId", net.before, net.after, origin.actor, origin.role
    FROM net
    JOIN origin ON origin."tableId"::text || ':' || origin."entityId" = net."tableId"::text || ':' || net."entityId";
END;
$$;

-- ============================================
-- 排先后：停在任何一条之后，引用都指得到（US-250，内部函数）
-- ============================================
-- 按「谁要等谁」走一遍（深度优先，每条边走一次；没有边的仍按给出的先后），同时认出哪几条绕成了圈（Tarjan 的强连通分量）。
-- 边要按 p_node 排好。一圈里总有一条边满足不了。
--
-- @param p_count 有几条变化，编号 1..p_count
-- @param p_node, p_needs, p_keep 第 i 条边：p_node[i] 要排在 p_needs[i] 之后；p_keep[i] 是假的不看
-- @returns rank 每条变化排第几；ring 数相同的绕成一圈
CREATE OR REPLACE FUNCTION public.rx_walk_needs(
    p_count integer, p_node integer[], p_needs integer[], p_keep boolean[], OUT rank integer[], OUT ring integer[]
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    -- 每条变化接下来要看的那条边
    v_edge integer[];
    -- 第几个走到的（0 是还没走到）；从它出发能回到的、最早走到的那条
    v_found integer[] := pg_catalog.array_fill(0, ARRAY[p_count]);
    v_back integer[] := pg_catalog.array_fill(0, ARRAY[p_count]);
    v_stack integer[] := pg_catalog.array_fill(0, ARRAY[p_count]);
    v_top integer;
    -- 走到了、还没认出属于哪一圈的
    v_open integer[] := pg_catalog.array_fill(0, ARRAY[p_count]);
    v_opened integer := 0;
    v_count integer := 0;
    v_place integer := 0;
    v_current integer;
    v_next integer;
BEGIN
    rank := pg_catalog.array_fill(0, ARRAY[p_count]);
    ring := pg_catalog.array_fill(0, ARRAY[p_count]);
    SELECT pg_catalog.array_agg(COALESCE(first.place, 0)::integer ORDER BY n) INTO v_edge
    FROM pg_catalog.generate_series(1, p_count) AS n
    LEFT JOIN (
        SELECT node, pg_catalog.min(place) AS place
        FROM pg_catalog.unnest(p_node) WITH ORDINALITY AS edge(node, place)
        GROUP BY node
    ) AS first ON first.node = n;

    FOR v_start IN 1..p_count LOOP
        CONTINUE WHEN v_found[v_start] > 0;
        v_top := 1;
        v_stack[1] := v_start;
        WHILE v_top > 0 LOOP
            v_current := v_stack[v_top];
            IF v_found[v_current] = 0 THEN
                v_count := v_count + 1;
                v_found[v_current] := v_count;
                v_back[v_current] := v_count;
                v_opened := v_opened + 1;
                v_open[v_opened] := v_current;
            END IF;
            IF p_node[v_edge[v_current]] = v_current THEN
                v_next := CASE WHEN p_keep[v_edge[v_current]] THEN p_needs[v_edge[v_current]] END;
                v_edge[v_current] := v_edge[v_current] + 1;
                IF v_found[v_next] = 0 THEN
                    v_top := v_top + 1;
                    v_stack[v_top] := v_next;
                ELSIF ring[v_next] = 0 THEN
                    v_back[v_current] := LEAST(v_back[v_current], v_found[v_next]);
                END IF;
                CONTINUE;
            END IF;
            -- 它要等的都排好了
            v_place := v_place + 1;
            rank[v_current] := v_place;
            v_top := v_top - 1;
            IF v_back[v_current] < v_found[v_current] THEN
                v_back[v_stack[v_top]] := LEAST(v_back[v_stack[v_top]], v_back[v_current]);
                CONTINUE;
            END IF;
            -- 从它出发回不到更早的：在它之后走到、还没认出来的，跟它是一圈
            LOOP
                v_next := v_open[v_opened];
                v_opened := v_opened - 1;
                ring[v_next] := v_current;
                EXIT WHEN v_next = v_current;
            END LOOP;
        END LOOP;
    END LOOP;
END;
$$;

-- 排先后。绕成圈的才让步，而且只让这一圈里级别最低的，别处的先后照旧。让哪几处都一样多的，留着跟给出的先后一致的。
-- 第 1 级只是线索，成了圈就说明有认错的，一律信给出的先后。
--
-- @param p_count, p_node, p_needs 同上
-- @param p_level 每条边的级别，高的先满足
-- @returns 每条变化排第几
CREATE OR REPLACE FUNCTION public.rx_order_by_needs(p_count integer, p_node integer[], p_needs integer[], p_level integer[])
RETURNS integer[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_keep boolean[] := ARRAY(SELECT true FROM pg_catalog.unnest(p_node));
    v_rank integer[];
    v_ring integer[];
    v_dropped boolean;
BEGIN
    LOOP
        SELECT walked.rank, walked.ring INTO v_rank, v_ring
        FROM public.rx_walk_needs(p_count, p_node, p_needs, v_keep) AS walked;
        WITH edge AS (
            SELECT place, level, keep, v_ring[node] AS ring, keep AND v_ring[node] = v_ring[needs] AS inside,
                   needs > node AS against, v_rank[needs] > v_rank[node] AS unmet
            FROM ROWS FROM (
                pg_catalog.unnest(p_node), pg_catalog.unnest(p_needs), pg_catalog.unnest(p_level), pg_catalog.unnest(v_keep)
            ) WITH ORDINALITY AS edge(node, needs, level, keep, place)
        ), ringed AS (
            SELECT *, level = pg_catalog.min(level) OVER (PARTITION BY inside, ring) AS lowest FROM edge
        ), counted AS (
            SELECT *, pg_catalog.bool_or(unmet AND NOT lowest) OVER same_ring AS higher_unmet,
                   pg_catalog.count(*) FILTER (WHERE unmet) OVER same_ring AS unmet_count,
                   pg_catalog.count(*) FILTER (WHERE lowest AND against) OVER same_ring AS against_count
            FROM ringed
            WINDOW same_ring AS (PARTITION BY inside, ring)
        ), judged AS (
            SELECT place, keep, inside AND lowest AND CASE
                       WHEN level = 1 AND against_count > 0 THEN against
                       -- 没满足的级别更高：把这一圈里最低的都放掉，再排
                       WHEN higher_unmet THEN true
                       ELSE against AND against_count <= unmet_count END AS dropped
            FROM counted
        )
        SELECT pg_catalog.array_agg(keep AND NOT dropped ORDER BY place), pg_catalog.bool_or(dropped)
        INTO v_keep, v_dropped FROM judged;
        IF v_dropped IS NOT TRUE THEN
            RETURN v_rank;
        END IF;
    END LOOP;
END;
$$;

-- 索引用到哪几列，definition 写成 jsonb_to_record 要的样子：从收集到的 JSON 里照索引的定义算，只读这几列。
-- 算出来只用来排先后，不能反过来让推送报错。有两种索引算不了，definition 是空的：用到的列转成 JSON 就转不回来的（hstore）；
-- 用到自己写的函数的，它不一定能在这里跑。表达式里读整行的，用到哪几列也说不准，两样都是空的。
-- 每次推送按索引各问几遍，所以用 plpgsql：执行计划留着下次用，写成 sql 的每一遍都要重新规划
CREATE OR REPLACE FUNCTION public.rx_index_columns(p_index oid, OUT names text[], OUT definition text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = on -- 排先后时关着（见 rx_order_pending_changes）；关着的话，每看一个索引都要把系统目录从头扫到尾
AS $$
BEGIN
    SELECT pg_catalog.array_agg(col.attname::text),
           CASE WHEN NOT pg_catalog.bool_or(EXISTS (
               SELECT 1 FROM pg_catalog.pg_cast WHERE castsource = col.atttypid AND casttarget = 'json'::regtype
           )) AND NOT EXISTS (
               -- 自带的函数与运算符不登记依赖，登记了的就是自己写的
               SELECT 1 FROM pg_catalog.pg_depend
               WHERE classid = 'pg_class'::regclass AND objid = p_index AND refclassid IN ('pg_proc'::regclass, 'pg_operator'::regclass)
           ) THEN pg_catalog.string_agg(
               pg_catalog.format('%I %s%s', col.attname, pg_catalog.format_type(col.atttypid, col.atttypmod), sorted.clause), ', '
           ) END
    INTO names, definition
    FROM pg_catalog.pg_index AS idx
    JOIN pg_catalog.pg_class AS rel ON rel.oid = idx.indrelid
    JOIN pg_catalog.pg_attribute AS col ON col.attrelid = idx.indrelid AND col.attnum > 0
    LEFT JOIN LATERAL (
        -- 不分大小写的排序规则，表达式与条件里比较时也要照它
        SELECT pg_catalog.format(' COLLATE %I.%I', space.nspname, rule.collname) AS clause
        FROM pg_catalog.pg_collation AS rule
        JOIN pg_catalog.pg_namespace AS space ON space.oid = rule.collnamespace
        WHERE rule.oid = col.attcollation AND NOT rule.collisdeterministic
    ) AS sorted ON true
    WHERE idx.indexrelid = p_index AND (
        col.attnum = ANY (idx.indkey::smallint[])
        -- 表达式与条件里用到的列
        OR col.attnum = ANY (ARRAY(
            SELECT refobjsubid FROM pg_catalog.pg_depend
            WHERE classid = 'pg_class'::regclass AND objid = p_index AND refclassid = 'pg_class'::regclass
        ))
    )
      -- 读整行的，定义里写作「表名.*」
      AND pg_catalog.strpos(pg_catalog.pg_get_indexdef(idx.indexrelid), pg_catalog.format('%I.*', rel.relname)) = 0;
END;
$$;

-- 收集表里每一行改之前（removed）与改之后各占着哪些唯一值，写成文本，文本一样就是同一个。照索引自己的定义算（见 rx_index_columns）：
-- 建在表达式上的（实体上写 normalized 的，空的上级也算一级、不分大小写）、带条件的都认得；不合条件的不占，有一列是空的也不占，
-- 索引写明空值也算重复的除外。没建成、数据库也不查的不看
--
-- @param p_index 只问这一个索引；不给就问全部
CREATE OR REPLACE FUNCTION public.rx_unique_values(p_index oid DEFAULT NULL)
RETURNS TABLE (seq bigint, removed boolean, key text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = on -- 同上
AS $$
DECLARE
    v_query text;
BEGIN
    SELECT pg_catalog.string_agg(pg_catalog.format(
        $query$
            SELECT side.seq, side.removed, %1$L || held.key::text
            FROM side
            CROSS JOIN LATERAL (
                -- 用 CASE 保证先看条件：条件之外的行，表达式不一定算得出来
                SELECT CASE WHEN %4$s THEN pg_catalog.jsonb_build_array(%2$s) END AS key
                FROM pg_catalog.jsonb_to_record(side.data) AS source(%3$s)
            ) AS held
            WHERE side."tableId" = %5$s AND held.key IS NOT NULL AND (%6$L OR NOT held.key @> '[null]')
        $query$,
        idx.indexrelid, parts.list, used.definition, COALESCE(pg_catalog.pg_get_expr(idx.indpred, idx.indrelid), 'true'), idx.indrelid,
        COALESCE((pg_catalog.to_jsonb(idx.*)->>'indnullsnotdistinct')::boolean, false) -- PostgreSQL 15 起才有这一列
    ), ' UNION ALL ')
    INTO v_query
    FROM pg_catalog.pg_index AS idx
    CROSS JOIN LATERAL (
        -- 写法不同、数据库也当成一样的，换成同一个写法：numeric 去掉末尾的零，citext 都写成小写；
        -- 不分大小写的排序规则取它自己的散列值，当成一样的，散列值也一样
        SELECT pg_catalog.string_agg(pg_catalog.format(
                   CASE WHEN kind.typname = 'numeric' THEN 'pg_catalog.trim_scale(%s)'
                        WHEN kind.typname = 'citext' THEN 'pg_catalog.lower((%s)::text)'
                        WHEN rule.oid IS NOT NULL THEN 'pg_catalog.hashtextextended((%s)::text COLLATE %I.%I, 0)'
                        ELSE '%s' END,
                   pg_catalog.pg_get_indexdef(idx.indexrelid, place::integer, false), space.nspname, rule.collname
               ), ', ' ORDER BY place) AS list
        FROM ROWS FROM (pg_catalog.unnest(idx.indclass::oid[]), pg_catalog.unnest(idx.indcollation::oid[])) WITH ORDINALITY AS part(class, rule, place)
        JOIN pg_catalog.pg_opclass AS class ON class.oid = part.class
        JOIN pg_catalog.pg_type AS kind ON kind.oid = class.opcintype
        LEFT JOIN pg_catalog.pg_collation AS rule ON rule.oid = part.rule AND NOT rule.collisdeterministic
        LEFT JOIN pg_catalog.pg_namespace AS space ON space.oid = rule.collnamespace
    ) AS parts
    CROSS JOIN LATERAL public.rx_index_columns(idx.indexrelid) AS used
    WHERE idx.indisunique AND idx.indisready AND NOT idx.indisprimary AND used.definition IS NOT NULL
      AND idx.indexrelid = COALESCE(p_index, idx.indexrelid)
      AND idx.indrelid = ANY (ARRAY(SELECT "tableId" FROM public.rx_change_pending WHERE "txId" = pg_catalog.pg_current_xact_id()));
    IF v_query IS NULL THEN
        RETURN;
    END IF;
    RETURN QUERY EXECUTE $query$
        WITH side AS MATERIALIZED (
            SELECT pending.seq, pending."tableId", part.removed, part.data
            FROM public.rx_change_pending AS pending
            CROSS JOIN LATERAL (VALUES (false, pending."afterData"), (true, pending."beforeData")) AS part(removed, data)
            WHERE pending."txId" = pg_catalog.pg_current_xact_id() AND part.data IS NOT NULL
        )
    $query$ || v_query;
END;
$$;

-- 排他约束（EXCLUDE，实体上的 exclusions，例如时段不能重叠）下谁接过了谁的：taken 改完占着的，跟 given 改之前占着的冲突。
-- 照约束自己的表达式、条件与运算符比；算不了的不看，同上。只比改到了那几列的行：最后占着的数据库已经查过，没改到的跟谁都不冲突
CREATE OR REPLACE FUNCTION public.rx_excluded_rows()
RETURNS TABLE (taken bigint, given bigint)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_query text;
BEGIN
    SELECT pg_catalog.string_agg(pg_catalog.format(
        $query$
            SELECT taken.seq, given.seq
            FROM (SELECT side.seq, held.* FROM side CROSS JOIN LATERAL (%1$s) AS held WHERE %2$s AND NOT side.removed) AS taken
            JOIN (SELECT side.seq, held.* FROM side CROSS JOIN LATERAL (%1$s) AS held WHERE %2$s AND side.removed) AS given
              ON taken.seq <> given.seq AND %3$s
        $query$,
        pg_catalog.format('SELECT %s FROM pg_catalog.jsonb_to_record(side.data) AS source(%s)', parts.list, used.definition),
        pg_catalog.format(
            'side."tableId" = %s AND EXISTS (SELECT 1 FROM pg_catalog.unnest(%L::text[]) AS name WHERE side.data->name IS DISTINCT FROM side.other->name)',
            con.conrelid, used.names
        ),
        parts.clash
    ), ' UNION ALL ')
    INTO v_query
    FROM pg_catalog.pg_constraint AS con
    JOIN pg_catalog.pg_index AS idx ON idx.indexrelid = con.conindid
    CROSS JOIN LATERAL public.rx_index_columns(idx.indexrelid) AS used
    CROSS JOIN LATERAL (
        -- 不合条件的不占：几部分都算成空的，跟谁都不冲突
        SELECT pg_catalog.string_agg(pg_catalog.format(
                   'CASE WHEN %s THEN %s END AS part_%s', COALESCE(pg_catalog.pg_get_expr(idx.indpred, idx.indrelid), 'true'),
                   pg_catalog.pg_get_indexdef(idx.indexrelid, place::integer, false), place
               ), ', ') AS list,
               pg_catalog.string_agg(pg_catalog.format(
                   'taken.part_%1$s OPERATOR(%2$I.%3$s) given.part_%1$s', place, space.nspname, op.oprname
               ), ' AND ') AS clash
        FROM pg_catalog.unnest(con.conexclop) WITH ORDINALITY AS part(operator, place)
        JOIN pg_catalog.pg_operator AS op ON op.oid = part.operator
        JOIN pg_catalog.pg_namespace AS space ON space.oid = op.oprnamespace
    ) AS parts
    WHERE con.contype = 'x' AND used.definition IS NOT NULL
      AND con.conrelid = ANY (ARRAY(SELECT "tableId" FROM public.rx_change_pending WHERE "txId" = pg_catalog.pg_current_xact_id()));
    IF v_query IS NULL THEN
        RETURN;
    END IF;
    RETURN QUERY EXECUTE $query$
        WITH side AS MATERIALIZED (
            SELECT pending.seq, pending."tableId", part.*
            FROM public.rx_change_pending AS pending
            CROSS JOIN LATERAL (
                VALUES (false, pending."afterData", pending."beforeData"), (true, pending."beforeData", pending."afterData")
            ) AS part(removed, data, other)
            WHERE pending."txId" = pg_catalog.pg_current_xact_id() AND part.data IS NOT NULL
        )
    $query$ || v_query;
END;
$$;

-- 设备一页一页地拉，一页一个本地事务，可能停在任何一条日志之后；停下时外键、唯一值与排他约束都要成立。平时就按推送的设备
-- 自己改的先后：设备上可能有数据库没建的约束，照这个次序最可能存得下。数据库顺带改的行，跟在它之前写的那些后面。
-- 违反下面任何一条才重排：
-- - 指向新增行的，排在那行新增之后；删掉一行，排在原来指向它的行都改掉或删掉之后。被引用的不是编号、那一列又改了的，
--   新的值当作新增、旧的值当作删掉；
-- - 占用一个唯一值的，排在让出它的之后（改名后用旧名新建、接力改名）；排他约束也一样（挪开一个会议，再占它的时段）。
-- 引用从两处认：数据库的外键；以及没有外键的列，值正好是本次新增或删掉的某一行的编号（关系只在客户端声明的）。
-- 后一种只看跟本次动到的某张表的编号同类型的列；整数的值到处都是（数量、次序），只看名字以 id 结尾的。
-- 凑不齐的时候（互相引用；子记录接过了父记录让出的唯一值），级别低的先让步：
--   5 外键，引用的列空不出来；4 唯一值；3 外键，引用的列能为空；2 外键，数据库删掉被引用的行时会把它置空：设备上一定也能为空；
--   1 只是线索：值跟编号相同（文本、整数的可能碰巧，编号是 uuid 的才当真去空它）；唯一值只差大小写（设备上可能算重复）。
-- 前三级让了步的，引用先换成别的（stand-in）：指向新增行的，它自己那条里先写成改之前的（later）；原来指向删掉的行的，
-- 删之前先补一条改成最后的（emptied）。那一头这时候也指不到的，空着；必填、引用同一张表的指向自己。归唯一约束管的也空着，
-- 空的不算重复；空的也算的、不许空的，才写那一头的。设备删掉被引用的行时自己会置空的（ON DELETE SET NULL），归约束管的不补。
-- 写的不是真的，最后再补一条真的。补的只进日志、不进历史。分区表不补：按区拉取给的是业务表里眼下的行。
-- 避不开的几种，设备刚好停在补的那条之后就存不下：引用换成别的、空着的时候，跟那里的另一条同名；检查约束不许空，又没有别的
-- 可指；几条互换唯一值（数据库的约束可推迟，才写得进来）；只在实体上声明、数据库里没有建的唯一约束与排他约束
CREATE OR REPLACE FUNCTION public.rx_order_pending_changes()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = off -- 收集表没有统计信息，规划器会当它只有一行，选成两两相比
AS $$
DECLARE
    v_seq bigint[];
    v_node integer[];
    v_needs integer[];
    v_level integer[];
    v_removed boolean[];
    v_stand_in jsonb[];
    v_wrong boolean;
    v_rank integer[];
BEGIN
    UPDATE public.rx_change_pending AS pending
    SET rank = placed.rank
    FROM (
        SELECT seq, op, pg_catalog.max(rank) OVER (ORDER BY seq) AS rank
        FROM public.rx_change_pending WHERE "txId" = pg_catalog.pg_current_xact_id()
    ) AS placed
    WHERE pending."txId" = pg_catalog.pg_current_xact_id() AND pending.seq = placed.seq AND placed.op IS NULL AND placed.rank > 0;

    WITH moved AS MATERIALIZED (
        SELECT pg_catalog.row_number() OVER (ORDER BY rank, seq)::integer AS n, seq, "tableId", correction, "beforeData", "afterData"
        FROM public.rx_change_pending
        WHERE "txId" = pg_catalog.pg_current_xact_id()
    ), touched AS (
        -- 收成数组再查系统目录，才用得上索引；写成 IN (SELECT …) 要连接，每次都把整个目录扫一遍
        SELECT pg_catalog.array_agg(DISTINCT "tableId") AS ids FROM moved
    ), referring AS MATERIALIZED (
        SELECT oid, conrelid, confrelid, conkey, confkey, confdeltype
        FROM pg_catalog.pg_constraint
        WHERE contype = 'f' AND conrelid = ANY ((SELECT ids FROM touched)::oid[])
    ), foreign_key AS MATERIALIZED (
        SELECT fk.oid, fk.conrelid, fk.confrelid, fk.conrelid = fk.confrelid AS same_table, fk.confdeltype = 'n' AS emptied,
               ARRAY(SELECT col.attname::text FROM pg_catalog.unnest(fk.conkey) WITH ORDINALITY AS part(num, place)
                     JOIN pg_catalog.pg_attribute AS col ON col.attrelid = fk.conrelid AND col.attnum = part.num
                     ORDER BY part.place) AS child_columns,
               ARRAY(SELECT col.attname::text FROM pg_catalog.unnest(fk.confkey) WITH ORDINALITY AS part(num, place)
                     JOIN pg_catalog.pg_attribute AS col ON col.attrelid = fk.confrelid AND col.attnum = part.num
                     ORDER BY part.place) AS parent_columns,
               -- 有一列能为空就够了：任何一列是空的，数据库就不查这条外键。先挑指着编号的；两边同名的（租户）放到最后，
               -- 引用这条记录的多半也用着它，空了它们就指不到了
               (SELECT col.attname::text
                FROM ROWS FROM (pg_catalog.unnest(fk.conkey), pg_catalog.unnest(fk.confkey)) WITH ORDINALITY AS part(num, parent, place)
                JOIN pg_catalog.pg_attribute AS col ON col.attrelid = fk.conrelid AND col.attnum = part.num
                JOIN pg_catalog.pg_attribute AS held ON held.attrelid = fk.confrelid AND held.attnum = part.parent
                WHERE NOT col.attnotnull
                ORDER BY held.attname = 'id' DESC, col.attname = held.attname, part.place DESC LIMIT 1) AS blank_column
        FROM referring AS fk
        WHERE fk.confrelid = ANY ((SELECT ids FROM touched)::oid[])
    ), id_column AS MATERIALIZED (
        SELECT attrelid, name, nullable AND type = 'uuid'::regtype AS loose
        FROM (
            SELECT col.attrelid, col.attnum, col.attname::text AS name, NOT col.attnotnull AS nullable, kind.type,
                   pg_catalog.bool_or(col.attname = 'id') OVER (PARTITION BY kind.type) AS alike
            FROM pg_catalog.pg_attribute AS col
            CROSS JOIN LATERAL (
                SELECT CASE col.atttypid WHEN 'varchar'::regtype THEN 'text'::regtype WHEN 'int4'::regtype THEN 'int8'::regtype ELSE col.atttypid END AS type
            ) AS kind
            WHERE col.attrelid = ANY ((SELECT ids FROM touched)::oid[]) AND col.attnum > 0 AND NOT col.attisdropped
        ) AS col
        WHERE name <> 'id' AND alike AND (type <> 'int8'::regtype OR name ~* 'id$')
          AND NOT EXISTS (SELECT 1 FROM referring WHERE conrelid = col.attrelid AND col.attnum = ANY (conkey))
    ), target AS MATERIALIZED (
        -- 新增或删掉的行：能被别的行指着
        SELECT n, "tableId", "afterData" IS NULL AS removed, COALESCE("afterData", "beforeData") AS data,
               ("afterData" IS NULL)::text || ':' || (COALESCE("afterData", "beforeData")->>'id') AS key
        FROM moved
        WHERE "beforeData" IS NULL OR "afterData" IS NULL
    ), side AS MATERIALIZED (
        -- 每一行改之前（removed）与改之后的样子；引用能不能先空着：升级脚本重写日志时（correction）自己安排，这里不管
        SELECT moved.n, moved."tableId", part.removed, part.data, part.other,
               NOT part.data ?| ARRAY['rx_bucket', 'rxdb_bucket'] AND (part.removed OR NOT moved.correction) AS loose
        FROM moved
        CROSS JOIN LATERAL (
            VALUES (false, moved."afterData", moved."beforeData"), (true, moved."beforeData", moved."afterData")
        ) AS part(removed, data, other)
        WHERE part.data IS NOT NULL
    ), opaque AS MATERIALIZED (
        -- 算不了的唯一索引，和它的键里写到的那几列（keys）；条件用到的列只在 names 里
        SELECT idx.indexrelid, idx.indrelid, idx.indpred IS NULL AS whole, used.names, ARRAY(
                   SELECT name FROM pg_catalog.unnest(used.names) AS names(name) WHERE EXISTS (
                       SELECT 1 FROM pg_catalog.generate_series(1, idx.indnkeyatts) AS place
                       WHERE pg_catalog.strpos(pg_catalog.pg_get_indexdef(idx.indexrelid, place, false), pg_catalog.quote_ident(name)) > 0
                   )
               ) AS keys
        FROM pg_catalog.pg_index AS idx
        CROSS JOIN LATERAL public.rx_index_columns(idx.indexrelid) AS used
        WHERE idx.indrelid = ANY ((SELECT ids FROM touched)::oid[]) AND idx.indisunique AND idx.indisready AND NOT idx.indisprimary
          AND used.names IS NOT NULL AND used.definition IS NULL
    ), held AS MATERIALIZED (
        -- 谁让出（removed）、谁接过了哪个唯一值。改之前、改之后都占着的没有换手。sure：两条一样就一定冲突；
        -- guessed：是猜的，只差大小写的也当作一样
        SELECT n, pg_catalog.bool_or(removed) AS removed, key, true AS sure, false AS guessed
        FROM (SELECT moved.n, value.removed, value.key FROM public.rx_unique_values() AS value JOIN moved USING (seq)) AS value
        GROUP BY n, key HAVING pg_catalog.count(*) = 1
        UNION ALL
        -- 算不了的比原来的值：键里写到的几列都一样，算出来的也一样
        SELECT side.n, side.removed, opaque.indexrelid || part.key::text, opaque.whole AND NOT part.key @> '[null]', true
        FROM opaque
        JOIN side ON side."tableId" = opaque.indrelid AND EXISTS (
            SELECT 1 FROM pg_catalog.unnest(opaque.names) AS names(name) WHERE side.data->name IS DISTINCT FROM side.other->name
        )
        CROSS JOIN LATERAL (
            SELECT pg_catalog.jsonb_agg(side.data->name) AS key FROM pg_catalog.unnest(opaque.keys) AS names(name)
        ) AS part
    ), pointing AS (
        -- child 引用着 parent（removed：说的是改之前）。other_end：这条引用另一头的值，removed 的是改之后的，不是的话是改之前的；
        -- 有几列都改了的不给，别的外键可能也用着其中一列
        SELECT child.n, child.removed, child.reference, CASE WHEN child.blank IS NULL THEN 5 WHEN child.emptied THEN 2 ELSE 3 END AS level,
               child.blank, child.other_end, parent.n AS parent, child.emptied AND parent.gone AS emptied
        FROM (
            SELECT side.n, side.removed, foreign_key.oid::text AS reference, foreign_key.emptied,
                   ARRAY[foreign_key.oid::text, side.removed::text]
                     || ARRAY(SELECT side.data->>name FROM pg_catalog.unnest(foreign_key.child_columns) AS names(name)) AS key,
                   CASE
                       WHEN NOT side.loose THEN NULL
                       WHEN foreign_key.blank_column IS NOT NULL THEN pg_catalog.jsonb_build_object(foreign_key.blank_column, NULL)
                       WHEN foreign_key.same_table AND foreign_key.parent_columns = ARRAY['id']
                       THEN pg_catalog.jsonb_build_object(foreign_key.child_columns[1], side.data->'id')
                   END AS blank,
                   CASE WHEN side.other IS NOT NULL THEN (
                       SELECT pg_catalog.jsonb_object_agg(name, side.other->name) FROM pg_catalog.unnest(foreign_key.child_columns) AS names(name)
                       WHERE side.data->name IS DISTINCT FROM side.other->name HAVING pg_catalog.count(*) = 1
                   ) END AS other_end
            FROM foreign_key
            JOIN side ON side."tableId" = foreign_key.conrelid
        ) AS child
        JOIN (
            SELECT side.n, side.other IS NULL AS gone,
                   ARRAY[foreign_key.oid::text, side.removed::text]
                     || ARRAY(SELECT side.data->>name FROM pg_catalog.unnest(foreign_key.parent_columns) AS names(name)) AS key
            FROM foreign_key
            JOIN side ON side."tableId" = foreign_key.confrelid
            WHERE side.other IS NULL OR foreign_key.parent_columns <> ARRAY['id'] AND EXISTS (
                SELECT 1 FROM pg_catalog.unnest(foreign_key.parent_columns) AS names(name) WHERE side.data->name IS DISTINCT FROM side.other->name
            )
        ) AS parent USING (key)
        WHERE pg_catalog.array_position(key, NULL) IS NULL
        UNION ALL
        -- 没建外键的
        SELECT side.n, side.removed, id_column.name, 1,
               CASE WHEN side.loose AND id_column.loose THEN pg_catalog.jsonb_build_object(id_column.name, NULL) END,
               CASE WHEN side.other IS NOT NULL THEN pg_catalog.jsonb_build_object(id_column.name, side.other->id_column.name) END,
               target.n, false
        FROM id_column
        JOIN side ON side."tableId" = id_column.attrelid
        JOIN target ON target.key = side.removed::text || ':' || (side.data->>id_column.name)
        -- 这一列没变的，早就这样指着了，先后不由它定
        WHERE side.data->id_column.name IS DISTINCT FROM side.other->id_column.name
    ), link AS (
        SELECT CASE WHEN removed THEN parent ELSE n END AS node, CASE WHEN removed THEN n ELSE parent END AS needs, level, removed,
               CASE WHEN blank IS NOT NULL THEN pg_catalog.jsonb_build_object(
                   'blank', blank, 'emptied', removed AND emptied,
                   -- 改之后指着的那一行这次才新增，要等它（awaits）；改之前指着的那一行这次就没了，用不了
                   'other_end', CASE WHEN removed OR NOT pg_catalog.bool_or(removed) OVER same THEN other_end END,
                   'awaits', CASE WHEN removed THEN pg_catalog.max(parent) FILTER (WHERE NOT removed) OVER same END
               ) END AS stand_in
        FROM pointing
        WINDOW same AS (PARTITION BY n, reference)
        UNION ALL
        SELECT taken.n, given.n, CASE WHEN given.sure AND (given.guessed OR given.key = taken.key) THEN 4 ELSE 1 END, false, NULL
        FROM held AS taken
        JOIN held AS given ON pg_catalog.lower(given.key) = pg_catalog.lower(taken.key)
        WHERE NOT taken.removed AND given.removed
        UNION ALL
        SELECT taken.n, given.n, 4, false, NULL
        FROM public.rx_excluded_rows() AS handed
        JOIN moved AS taken ON taken.seq = handed.taken
        JOIN moved AS given ON given.seq = handed.given
    ), edge AS (
        SELECT node, needs, removed, pg_catalog.max(level) AS level, pg_catalog.jsonb_agg(stand_in) FILTER (WHERE stand_in IS NOT NULL) AS stand_in
        FROM link
        WHERE node <> needs
        GROUP BY node, needs, removed -- 要先换掉的列，removed 是 needs 那一行的，不是的话是 node 那一行的，不能混在一起
    )
    SELECT (SELECT pg_catalog.array_agg(seq ORDER BY n) FROM moved),
           pg_catalog.array_agg(node ORDER BY node, level DESC, needs), pg_catalog.array_agg(needs ORDER BY node, level DESC, needs),
           pg_catalog.array_agg(level ORDER BY node, level DESC, needs), pg_catalog.array_agg(removed ORDER BY node, level DESC, needs),
           pg_catalog.array_agg(stand_in ORDER BY node, level DESC, needs), pg_catalog.bool_or(needs > node)
    INTO v_seq, v_node, v_needs, v_level, v_removed, v_stand_in, v_wrong
    FROM edge;

    IF v_wrong IS NOT TRUE THEN
        RETURN;
    END IF;

    v_rank := public.rx_order_by_needs(pg_catalog.cardinality(v_seq), v_node, v_needs, v_level);

    WITH unmet AS MATERIALIZED (
        -- 引用要换掉的那一行（n），和换到什么时候：removed 的在 rank 之前换掉，不是的话到 rank 之后才写真的
        SELECT pending."tableId", held.n, removed, part.value AS stand_in,
               CASE WHEN removed THEN pg_catalog.min(v_rank[node]) OVER same ELSE pg_catalog.max(v_rank[needs]) OVER same END AS rank
        FROM ROWS FROM (
            pg_catalog.unnest(v_node), pg_catalog.unnest(v_needs), pg_catalog.unnest(v_level), pg_catalog.unnest(v_removed), pg_catalog.unnest(v_stand_in)
        ) AS edge(node, needs, level, removed, stand_in)
        CROSS JOIN LATERAL (SELECT CASE WHEN removed THEN needs ELSE node END AS n) AS held
        JOIN public.rx_change_pending AS pending ON pending."txId" = pg_catalog.pg_current_xact_id() AND pending.seq = v_seq[held.n]
        CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(edge.stand_in) AS part
        WHERE edge.level <= 3 AND v_rank[needs] > v_rank[node]
        WINDOW same AS (PARTITION BY held.n, removed)
    ), guard AS MATERIALIZED (
        -- 归约束管的列（哪几列说不准的是空的）。strict：空着也可能存不下
        SELECT idx.indrelid AS relation, used.names, idx.indexprs IS NOT NULL OR idx.indpred IS NOT NULL
                 OR COALESCE((pg_catalog.to_jsonb(idx.*)->>'indnullsnotdistinct')::boolean, false) AS strict -- PostgreSQL 15 起才有这一列
        FROM pg_catalog.pg_index AS idx
        CROSS JOIN LATERAL public.rx_index_columns(idx.indexrelid) AS used
        WHERE idx.indrelid = ANY (ARRAY(SELECT "tableId" FROM unmet)) AND (idx.indisunique OR idx.indisexclusion)
        UNION ALL
        SELECT con.conrelid, ARRAY(
                   SELECT attname::text FROM pg_catalog.pg_attribute WHERE attrelid = con.conrelid AND attnum = ANY (con.conkey)
               ), true
        FROM pg_catalog.pg_constraint AS con
        WHERE con.conrelid = ANY (ARRAY(SELECT "tableId" FROM unmet)) AND con.contype = 'c'
    ), swapped AS (
        -- 同一列两样都有的，空着
        SELECT n, removed, rank, pg_catalog.jsonb_object_agg(part.key, part.value ORDER BY part.value = 'null') AS stand_in
        FROM unmet
        CROSS JOIN LATERAL (
            SELECT pg_catalog.count(*) > 0 AS guarded,
                   COALESCE(pg_catalog.bool_or(strict), false) OR NOT stand_in->'blank' @? '$.* ? (@ == null)' AS strict,
                   pg_catalog.jsonb_typeof(stand_in->'other_end') = 'object' AND COALESCE(v_rank[(stand_in->>'awaits')::integer] < rank, true) AS ready
            FROM guard
            WHERE relation = unmet."tableId" AND COALESCE(stand_in->'blank' ?| names OR stand_in->'other_end' ?| names, true)
        ) AS held
        CROSS JOIN LATERAL pg_catalog.jsonb_each(CASE
            WHEN ready AND (NOT guarded OR strict AND stand_in->'other_end' <> stand_in->'blank') THEN stand_in->'other_end'
            WHEN NOT (guarded AND (stand_in->>'emptied')::boolean) THEN stand_in->'blank'
        END) AS part
        GROUP BY n, removed, rank
    )
    -- 名次乘二，留出空位给补的那条
    UPDATE public.rx_change_pending AS pending
    SET rank = 2 * placed.rank, later = waiting.stand_in, "laterRank" = 2 * waiting.rank + 1,
        emptied = leaving.stand_in, "emptiedRank" = 2 * leaving.rank - 1
    FROM ROWS FROM (pg_catalog.unnest(v_seq), pg_catalog.unnest(v_rank)) WITH ORDINALITY AS placed(seq, rank, n)
    LEFT JOIN swapped AS waiting ON waiting.n = placed.n AND NOT waiting.removed
    LEFT JOIN swapped AS leaving ON leaving.n = placed.n AND leaving.removed
    WHERE pending."txId" = pg_catalog.pg_current_xact_id() AND pending.seq = placed.seq;
END;
$$;

-- 日志里的时间点跟客户端自己写的一个样：UTC、毫秒、带 Z。SQLite 本地库把时间按文本存、按文本比较，
-- 照数据库的写法（+00:00、微秒）落到设备上，按时间查询与排序就错了。多出来的微秒截掉，跟客户端读到它时一样。
-- 不带时区的时间列存的是 UTC（客户端总是推 ISO 的 Z 时间，数据库丢掉时区）。infinity 这类写不成这个样子的原样留着
CREATE OR REPLACE FUNCTION public.rx_utc_time(p_value jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $$
    -- 批量写表时每行每个时间列调一次：不设 search_path 才能内联。所以这里的每个函数、运算符、类型都要带 pg_catalog
    SELECT CASE WHEN (p_value OPERATOR(pg_catalog.#>>) '{}') OPERATOR(pg_catalog.~) '^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-][\d:]+)?$'
        THEN pg_catalog.to_jsonb(pg_catalog.to_char(
            CASE WHEN (p_value OPERATOR(pg_catalog.#>>) '{}') OPERATOR(pg_catalog.~) '(Z|[+-]\d\d(:\d\d)*)$'
                 THEN (p_value OPERATOR(pg_catalog.#>>) '{}')::pg_catalog.timestamptz AT TIME ZONE 'UTC'
                 ELSE (p_value OPERATOR(pg_catalog.#>>) '{}')::pg_catalog.timestamp END,
            'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
        ))
        ELSE p_value END
$$;

-- 一张表里存时间点的列：timestamptz、timestamp，以及它们的数组与域。date、time 列与 JSON 里的内容不算
CREATE OR REPLACE FUNCTION public.rx_time_columns(p_table oid)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_columns text[];
    v_custom boolean;
BEGIN
    -- 直接改表时每行调一次，只查 pg_attribute；连 pg_type 要贵几倍，只有表里有自建类型（域可能建在时间类型上）才连
    SELECT pg_catalog.array_agg(attname::text) FILTER (WHERE atttypid IN (
               'timestamp'::regtype, 'timestamptz'::regtype, 'timestamp[]'::regtype, 'timestamptz[]'::regtype
           )), pg_catalog.bool_or(atttypid >= 16384) -- 16384 起是自建对象的 oid
    INTO v_columns, v_custom
    FROM pg_catalog.pg_attribute
    WHERE attrelid = p_table AND attnum > 0 AND NOT attisdropped;
    IF v_custom THEN
        RETURN (
            SELECT pg_catalog.array_agg(col.attname::text)
            FROM pg_catalog.pg_attribute AS col
            JOIN pg_catalog.pg_type AS declared ON declared.oid = col.atttypid
            JOIN pg_catalog.pg_type AS base ON base.oid = COALESCE(NULLIF(declared.typbasetype, 0), declared.oid)
            WHERE col.attrelid = p_table AND col.attnum > 0 AND NOT col.attisdropped
              AND CASE WHEN base.typcategory = 'A' THEN base.typelem ELSE base.oid END IN ('timestamp'::regtype, 'timestamptz'::regtype)
        );
    END IF;
    RETURN v_columns;
END;
$$;

-- 一行里的时间列换成上面的写法；p_columns 取自 rx_time_columns。
-- 逐行调用，同样不设 search_path（切换设置比换写法本身还贵），函数体里的名字全带 pg_catalog
CREATE OR REPLACE FUNCTION public.rx_mark_utc(p_row jsonb, p_columns text[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_row pg_catalog.jsonb := p_row;
    v_name pg_catalog.text;
    v_value pg_catalog.jsonb;
BEGIN
    IF p_columns IS NULL OR p_row IS NULL THEN
        RETURN p_row;
    END IF;
    FOREACH v_name IN ARRAY p_columns LOOP
        v_value := p_row OPERATOR(pg_catalog.->) v_name;
        IF pg_catalog.jsonb_typeof(v_value) OPERATOR(pg_catalog.=) 'string' THEN
            v_row := pg_catalog.jsonb_set(v_row, ARRAY[v_name], public.rx_utc_time(v_value));
        ELSIF pg_catalog.jsonb_typeof(v_value) OPERATOR(pg_catalog.=) 'array' THEN
            v_row := pg_catalog.jsonb_set(v_row, ARRAY[v_name], COALESCE((
                SELECT pg_catalog.jsonb_agg(public.rx_utc_time(item) ORDER BY place)
                FROM pg_catalog.jsonb_array_elements(v_value) WITH ORDINALITY AS items(item, place)
            ), '[]'::pg_catalog.jsonb));
        END IF;
    END LOOP;
    RETURN v_row;
END;
$$;

-- 日志编辑时间精确到毫秒。0.0.33 把重建行的时间加上 epoch 到 6970 年的毫秒数，旧客户端靠它留下父行。
-- 这个保留区间里，按同样的偏移限制最晚时间，让 0.0.33 仍能还原编辑时刻。普通时间收进 epoch 到现在。
CREATE OR REPLACE FUNCTION public.rx_edit_time(p_time timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT pg_catalog.to_char(
        (CASE WHEN edited BETWEEN '6970-01-01'::timestamp AND '9999-12-31 23:59:59.999'::timestamp
            THEN LEAST(edited, current_utc + ('6970-01-01'::timestamp - 'epoch'::timestamp))
            ELSE GREATEST(LEAST(edited, current_utc), 'epoch'::timestamp)
        END)::timestamp(3), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
    )
    FROM (SELECT p_time AT TIME ZONE 'UTC' AS edited, pg_catalog.now() AT TIME ZONE 'UTC' AS current_utc) AS times
$$;

-- 推送方要的行：真正落库的行换上它要写的值，写法与数据库一致。p_typed 是它给的那几列按列类型读出来的样子。
-- 只读它给的列：整行都重读的话，表里有一列转成 JSON 就转不回来（hstore），这张表的推送就全报错。
-- 数字取它原来写的（写成字符串的也一样）：列的小数位数不够时数据库会四舍五入，那也算数据库改过
CREATE OR REPLACE FUNCTION public.rx_wanted_row(p_row jsonb, p_typed jsonb, p_values jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT p_row || COALESCE((
        SELECT pg_catalog.jsonb_object_agg(key, CASE
            WHEN pg_catalog.jsonb_typeof(p_typed->key) = 'number' AND value #>> '{}' ~ '^-?\d+(\.\d+)?$'
            THEN pg_catalog.to_jsonb((value #>> '{}')::numeric) ELSE p_typed->key END)
        FROM pg_catalog.jsonb_each(p_values) WHERE p_typed ? key
    ), '{}'::jsonb)
$$;

-- 日志里要写成字符串的数字列：推送方就是用字符串写的（金额、长整数在客户端常声明成文本，写成数字会丢精度）。
-- 只跟它写成字符串还是数字，内容仍取库里的
CREATE OR REPLACE FUNCTION public.rx_text_numbers(p_row jsonb, p_values jsonb)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT pg_catalog.array_agg(key) FROM pg_catalog.jsonb_each(p_values)
    WHERE pg_catalog.jsonb_typeof(value) = 'string' AND pg_catalog.jsonb_typeof(p_row->key) = 'number'
$$;

-- 从日志里找一条记录的，下面几处都把别的列拼上空串再比：那几列也有索引，日志表还没有统计信息时规划器会挑中它们，
-- 每次都把整张日志翻一遍。只许按 entityId 找
--
-- 整行日志去掉「值为空、又从没有谁提过」的列。这些列多半是新版应用才加的：新版把它声明成必填带默认值，服务端列可空，
-- 旧版推上来的行这一列就是空的；写成明确的空值，新版的设备存不下。不写，设备自己填默认值。
-- p_known 是已知提过的列；给了实体与编号，还拿不准的再去它以前的日志里找（只看调用者读得到的）。删掉过的，只看删掉以后的：
-- 旧版应用用同一个编号建回来，没提新版的列，跟头一次建一样
CREATE OR REPLACE FUNCTION public.rx_known_row(
    p_row jsonb, p_known jsonb, p_namespace text DEFAULT NULL, p_entity text DEFAULT NULL, p_entity_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_unknown text[] := ARRAY(
        SELECT part.key FROM pg_catalog.jsonb_each(p_row) AS part
        WHERE part.value = 'null'::jsonb AND NOT COALESCE(p_known, '{}'::jsonb) ? part.key
    );
    v_removed public.rx_change.id%TYPE;
BEGIN
    IF p_namespace IS NOT NULL AND pg_catalog.cardinality(v_unknown) > 0 THEN
        SELECT pg_catalog.max(gone.id + 0) INTO v_removed FROM public.rx_change AS gone -- 不加 0，规划器会照 id 从最新的往回翻整张日志
        WHERE gone."entityId" = p_entity_id AND gone.namespace || '' = p_namespace AND gone.entity || '' = p_entity
          AND gone."branchId" || '' = 'main' AND gone.type || '' = 'DELETE';
        v_unknown := ARRAY(
            SELECT part.key FROM pg_catalog.unnest(v_unknown) AS part(key)
            WHERE NOT EXISTS (
                SELECT 1 FROM public.rx_change AS logged
                WHERE logged."entityId" = p_entity_id AND logged.namespace || '' = p_namespace AND logged.entity || '' = p_entity
                  AND logged."branchId" || '' = 'main' AND pg_catalog.jsonb_typeof(logged.patch) = 'object' AND logged.patch ? part.key
                  AND logged.id > COALESCE(v_removed, 0)
            )
        );
    END IF;
    RETURN p_row - v_unknown;
END;
$$;

-- 推送方以为的旧值跟真正的旧行一不一样。写法已经相同的不用再看，其余按列类型读一遍再比；数字不按列的小数位数取整：
-- 数据库上次四舍五入过、推送方还不知道，就是不一样。读不成这个类型的（列后来改窄了）当然不一样
CREATE OR REPLACE FUNCTION public.rx_old_values_differ(p_table regclass, p_before jsonb, p_believed jsonb)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC' -- 写法跟 rx_log_change_trigger 收来的一样，才好比
SET intervalstyle = 'postgres'
SET bytea_output = 'hex'
SET extra_float_digits = 1
AS $$
DECLARE
    v_other jsonb := (
        SELECT pg_catalog.jsonb_object_agg(key, value) FROM pg_catalog.jsonb_each(p_believed)
        WHERE value <> p_before->key AND key NOT IN ('createdAt', 'updatedAt')
    );
    v_typed jsonb;
    v_times text[];
BEGIN
    IF v_other IS NULL THEN
        RETURN false;
    END IF;
    -- 登录用户读不到的列，推送方不会知道旧值，不比
    v_other := v_other - public.rx_hidden_columns(p_table);
    EXECUTE pg_catalog.format('SELECT pg_catalog.to_jsonb(pg_catalog.jsonb_populate_record(NULL::%s, $1))', p_table)
    INTO v_typed USING v_other;
    -- 时间按日志里的写法比：推送方的旧值是从日志里拉到的，只到毫秒
    v_times := public.rx_time_columns(p_table);
    RETURN public.rx_mark_utc(public.rx_wanted_row(p_before, v_typed, v_other), v_times) <> public.rx_mark_utc(p_before, v_times);
EXCEPTION WHEN data_exception OR integrity_constraint_violation OR syntax_error THEN
    RETURN true;
END;
$$;

-- ============================================
-- 落库的行跟推送方要的比（US-250，内部函数，只由 04 的 rx_finish_push 调用）
-- ============================================
-- 推送方只说明「这次想改哪些列、什么时候改的」，这里把它们填到对应的行变化上。
-- wanted = 真正落库的行，换上推送方要写的值（按列类型读一遍，写法与数据库一致）；跟落库的行不同的列，就是数据库另外改过的。
-- 返回没留下来的写入的键：数据库没报错，却没照做（触发器丢掉了写入、改回了原样，或拦下了删除）。除了更新时间这类列，
-- 行没有变化；回执里报被拒，推送的设备按自己的读取权限取回眼下的行（US-218）。登录用户读不到的列不参加比较
CREATE OR REPLACE FUNCTION public.rx_compare_pushed_rows(p_entities jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC' -- 写法跟 rx_log_change_trigger 收来的一样，才好比
SET intervalstyle = 'postgres'
SET bytea_output = 'hex'
SET extra_float_digits = 1
SET enable_nestloop = off -- 收集表没有统计信息，规划器会当它只有一行，选成两两相比
SET enable_seqscan = off -- 这两项：找一条记录最近的一百条日志，照索引从后往前取，不把它的日志全取出来再排
SET enable_bitmapscan = off
AS $$
DECLARE
    v_owner text := public.rx_push_owner();
    v_table record;
    v_ignored text[];
    v_keys jsonb;
    v_dropped jsonb := '[]'::jsonb;
BEGIN
    FOR v_table IN
        SELECT attrelid AS id, pg_catalog.format_type(atttypid, atttypmod) AS id_type
        FROM pg_catalog.pg_attribute
        WHERE attrelid = ANY (ARRAY(SELECT "tableId" FROM pg_catalog.jsonb_to_recordset(p_entities) AS entity("tableId" oid)))
          AND attname = 'id' AND NOT attisdropped
    LOOP
        -- 更新时间、更新人这几列也不比：几乎每张表都有触发器改它们
        v_ignored := public.rx_hidden_columns(v_table.id) || ARRAY['createdAt', 'updatedAt', 'createdBy', 'updatedBy'];
        EXECUTE pg_catalog.format($query$
            WITH unchanged AS (
                SELECT entity.key, entity."entityId"::%2$s AS id, entity.op, entity.values
                FROM pg_catalog.jsonb_to_recordset($1) AS entity(
                    "tableId" oid, key text, "entityId" text, op text, status text, "values" jsonb
                )
                WHERE entity."tableId" = $2 AND entity.status = 'applied' AND NOT EXISTS (
                    SELECT 1 FROM public.rx_change_pending AS pending
                    WHERE pending."txId" = pg_catalog.pg_current_xact_id()
                      AND pending."tableId"::text || ':' || pending."entityId" = entity."tableId"::text || ':' || entity."entityId"
                      AND pending."beforeData" - $3 IS DISTINCT FROM pending."afterData" - $3
                )
            )
            SELECT pg_catalog.jsonb_agg(unchanged.key)
            FROM unchanged
            LEFT JOIN (
                SELECT source.id, pg_catalog.to_jsonb(source.*) AS stored FROM %1$s AS source
                WHERE source.id = ANY(ARRAY(SELECT id FROM unchanged))
            ) AS live ON live.id = unchanged.id
            WHERE CASE WHEN unchanged.op = 'DELETE' THEN live.id IS NOT NULL WHEN live.id IS NULL THEN true
                ELSE public.rx_wanted_row(
                         live.stored,
                         pg_catalog.to_jsonb(pg_catalog.jsonb_populate_record(NULL::%1$s, unchanged.values)), unchanged.values
                     ) - $3 <> live.stored - $3 END
        $query$, v_table.id::regclass, v_table.id_type) INTO v_keys USING p_entities, v_table.id, v_ignored;
        EXECUTE pg_catalog.format($query$
            UPDATE public.rx_change_pending AS pending
            SET op = entity.op, requested = entity.values, times = entity.times, rank = entity.place,
                "clientId" = entity."clientId", "localId" = entity."localId",
                "transactionId" = entity."transactionId", "createdAt" = entity."createdAt",
                wanted = CASE WHEN entity.op <> 'DELETE' AND pending."afterData" IS NOT NULL THEN public.rx_wanted_row(
                    pending."afterData", pg_catalog.to_jsonb(pg_catalog.jsonb_populate_record(NULL::%1$s, entity.values)), entity.values
                ) END,
                (stale, missing) = (
                    SELECT CASE
                               WHEN entity.op = 'DELETE' THEN CASE
                                   WHEN unseen.found OR pg_catalog.bool_or(added.type = 'INSERT' OR added.repeated) THEN ARRAY[]::text[] END
                               WHEN unseen.found THEN ARRAY(SELECT pg_catalog.jsonb_object_keys(pending."afterData"))
                               ELSE pg_catalog.array_agg(added.key) FILTER (WHERE entity.values ? added.key AND added.key NOT IN ('createdAt', 'updatedAt'))
                           END,
                           entity.op = 'INSERT' AND (unseen.vanished OR pg_catalog.bool_or(added.type = 'DELETE') IS TRUE)
                    FROM (
                        -- 推送方以为的旧行（believed，新建的为空）跟真正的旧行对不上：它没看到别人的修改就改了，
                        -- 拉到别人那几条旧的，手里就成了旧的样子
                        SELECT vanished, vanished OR pending."beforeData" IS NOT NULL
                            AND public.rx_old_values_differ($2::regclass, pending."beforeData", entity.believed) AS found
                        FROM (SELECT (pending."beforeData" IS NULL) <> (entity.believed IS NULL) AS vanished) AS known
                    ) AS unseen
                    LEFT JOIN LATERAL (
                        -- 这个账号以前推这条记录时，日志里补过几条（没有本地序号的）。推送的可能就是那台设备，还没拉到它们：
                        -- 之后拉到，会把同几列盖回那时的值，补过删除的连行都没了，补过新建的又把删掉的带回来。
                        -- 带着它这次用的编号的，它拉到会跳过；关掉再开就换了编号，跳不过。
                        -- repeated：补的是它自己写的值，说明那时它还有别人的修改没拉到，按条件同步的可能收成整行新增。
                        -- 只看这条记录最近的一百条：反复改的记录有几万条，全翻一遍，越推越慢。客户端先拉后推，
                        -- 没拉到的只会是最后那几条；一直不拉的，上一次补的那条也还在这一百条里
                        WITH recent AS MATERIALIZED (
                            SELECT logged.type, logged.patch, logged."inversePatch", logged."clientId", logged."localId",
                                   logged."transactionId", logged."createdAt"
                            FROM public.rx_change AS logged
                            WHERE logged."entityId" = pending."entityId"
                              AND logged.namespace || '' = pending.namespace AND logged.entity || '' = pending.entity
                            ORDER BY logged.id + 0 DESC LIMIT 100
                        )
                        SELECT added.type, written.key, written.value = added."inversePatch"->written.key AS repeated
                        FROM recent AS own
                        -- 同一次推送里给同一条记录写的，编辑时间与事务号都一样
                        JOIN recent AS added ON added."createdAt" = own."createdAt" AND added."transactionId" IS NOT DISTINCT FROM own."transactionId"
                        LEFT JOIN LATERAL pg_catalog.jsonb_each(added.patch) AS written ON true
                        WHERE own."localId" IS NOT NULL AND added."localId" IS NULL
                          AND (added."clientId" = entity."clientId") IS NOT TRUE
                          AND (SELECT "ownerId" FROM public.rx_push_client WHERE "clientId" = own."clientId") = $4
                    ) AS added ON true
                    GROUP BY unseen.found, unseen.vanished
                ),
                texts = public.rx_text_numbers(pending."afterData", entity.values)
            FROM pg_catalog.jsonb_to_recordset($1) AS entity(
                "tableId" oid, key text, "entityId" text, op text, status text, "values" jsonb, believed jsonb, times jsonb, place integer,
                "clientId" text, "localId" integer, "transactionId" uuid, "createdAt" timestamptz
            )
            WHERE entity."tableId" = $2 AND pending."txId" = pg_catalog.pg_current_xact_id()
              AND pending."tableId" = $2 AND pending."entityId" = entity."entityId"
              -- 被拒的删除，行却随同批的父行没了：照样算它删的
              AND (entity.status = 'applied' OR pending."afterData" IS NULL)
              -- 没留下来的写入不算它改的：剩下的那点变化（更新时间）按数据库自己改的记
              AND NOT COALESCE($3 ? entity.key, false)
        $query$, v_table.id::regclass) USING p_entities, v_table.id, v_keys, v_owner;

        v_dropped := v_dropped || COALESCE(v_keys, '[]'::jsonb);
    END LOOP;
    RETURN v_dropped;
END;
$$;

-- ============================================
-- 写日志与历史（US-250，内部函数）：推送里 main 日志的唯一写入口
-- ============================================
-- 把收集表里的行变化写成日志。内容一律取自行变化，推送方只提供编辑时间、事务号与编号这几样说明
-- （已由 rx_compare_pushed_rows 填在对应的行上）；p_push = {transactionId, createdAt} 用在数据库顺带改的行上。
-- 返回每个被推送的实体对应的日志号：[{tableId, entityId, type, changeId}]
CREATE OR REPLACE FUNCTION public.rx_write_changes(p_push jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET enable_nestloop = off -- 收集表没有统计信息，规划器会当它只有一行，选成两两相比
AS $$
DECLARE
    v_rows integer := (
        SELECT pg_catalog.count(*) FROM (
            SELECT 1 FROM public.rx_change_pending WHERE "txId" = pg_catalog.pg_current_xact_id() LIMIT 2
        ) AS found
    );
    v_result jsonb;
BEGIN
    -- 一行都没改到（全部被拒、原样重推）就没有日志可写，不用排队等日志锁
    IF v_rows = 0 THEN
        RETURN '[]'::jsonb;
    END IF;
    -- 只有一行就没有先后可排
    IF v_rows > 1 THEN
        PERFORM public.rx_order_pending_changes();
    END IF;

    -- 先拿日志锁再取号，日志号顺序 = 提交顺序（与 rx_change_serialize_append 同一把锁）
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx'), pg_catalog.hashtext('rx_change:append'));

    WITH taken AS (
        DELETE FROM public.rx_change_pending WHERE "txId" = pg_catalog.pg_current_xact_id() RETURNING *
    ), per_table AS (
        SELECT "tableId", public.rx_hidden_columns("tableId") AS hidden, public.rx_time_columns("tableId") AS times
        FROM taken GROUP BY "tableId"
    ), net AS MATERIALIZED ( -- 只被引用一次，不写明的话规划器把它并进下面的查询，整行的换算每用到一处就重做一遍
        SELECT taken.seq, taken.rank, taken.later, taken."laterRank", taken.emptied, taken."emptiedRank",
               taken."tableId", taken.namespace, taken.entity, taken."entityId", taken.actor, taken.role,
               taken.correction, taken.op, taken.requested, taken.times, taken.stale, taken.missing, taken."clientId", taken."localId",
               per_table.hidden,
               public.rx_mark_utc(taken."beforeData", per_table.times) AS before,
               public.rx_mark_utc(taken."afterData", per_table.times) AS after,
               public.rx_mark_utc(taken.wanted, per_table.times) AS wanted,
               (SELECT pg_catalog.jsonb_object_agg(name, taken."afterData"->>name) FROM pg_catalog.unnest(taken.texts) AS names(name)) AS texts,
               CASE WHEN taken."beforeData" IS NULL THEN 'INSERT' WHEN taken."afterData" IS NULL THEN 'DELETE' ELSE 'UPDATE' END AS type,
               COALESCE(taken."beforeData"->>'rx_bucket', taken."beforeData"->>'rxdb_bucket') AS old_bucket,
               COALESCE(taken."afterData"->>'rx_bucket', taken."afterData"->>'rxdb_bucket') AS new_bucket,
               COALESCE(taken."transactionId", CASE WHEN taken.op IS NULL THEN (p_push->>'transactionId')::uuid END) AS transaction_id,
               public.rx_edit_time(CASE
                   WHEN taken.op IS NOT NULL OR taken.correction THEN taken."createdAt"
                   WHEN taken."afterData" IS NULL THEN pg_catalog.now()
                   WHEN taken."beforeData" IS NULL THEN (p_push->>'createdAt')::timestamptz
                   -- 没人要改、数据库顺带改的行：沿用这条记录上一次的编辑时间。设备按编辑时间决定留谁的，写成现在，
                   -- 别人攒着没推的修改就全被它盖掉了（删一个标签，挂着它的任务上写好的内容都没了）
                   ELSE COALESCE((
                       SELECT earlier."createdAt" FROM public.rx_change AS earlier
                       -- 写法见 rx_is_follow_up_change
                       WHERE earlier."entityId" = taken."entityId" AND COALESCE(earlier.namespace = taken.namespace, false)
                         AND COALESCE(earlier.entity = taken.entity, false) AND COALESCE(earlier."branchId" = 'main', false)
                       ORDER BY earlier.id + 0 DESC LIMIT 1
                   ), 'epoch'::timestamptz)
               END) AS edited_at
        FROM taken
        JOIN per_table ON per_table."tableId" = taken."tableId"
    ), numbered AS MATERIALIZED (
        SELECT pg_catalog.nextval('public.rx_change_id_seq')::integer AS id, placed.*
        FROM (
            SELECT net.*, piece.part, piece.bucket, kind.pushed,
                   CASE piece.part WHEN 2 THEN diff.aside - held.names
                       WHEN 3 THEN held.data WHEN 4 THEN net.emptied ELSE diff.patch END AS patch,
                   CASE piece.part WHEN 2 THEN diff.aside_inverse - held.names
                       WHEN 3 THEN held.stand_in WHEN 4 THEN held.before ELSE diff.inverse END AS inverse,
                   -- 按条件同步的设备靠改之前、改之后的整行判断要不要收：补给推送设备的那条，改之前是它手里的样子；
                   -- 提前换掉引用的那条不写，都收：早先离开条件的它手里可能还有，没有这条记录的收了也不会多出来
                   CASE WHEN piece.part = 2 AND net.after IS NOT NULL THEN net.after || COALESCE(diff.aside_inverse, '{}')
                       WHEN piece.part <> 4 THEN net.before END AS seen,
                   CASE WHEN piece.part <> 4 THEN net.after END AS shown,
                   -- 换掉的引用，最后的值都是推送的设备自己写的：补的那两条它拉到就跳过。有一列不是，两条都给它
                   piece.part >= 3 AND kind.pushed AND NOT COALESCE(diff.aside ?| held.columns, false) AS known,
                   -- 推送方要删、最后却还在的行：它本地已经没有，给整行。它当新建推的，也给整行，读取范围变了的设备才收得全
                   CASE WHEN net.op IN ('DELETE', 'INSERT') AND net.after IS NOT NULL AND piece.part = 1
                       THEN 'INSERT' ELSE piece.log_type END AS log_type
            FROM net
            CROSS JOIN LATERAL (
                -- 引用先换成别的那几列（columns），提前换掉的那几列改之前的值；其中换的不是真的（names），换成了什么、真的是什么
                SELECT COALESCE(pg_catalog.array_agg(key), '{}') AS columns,
                       pg_catalog.jsonb_object_agg(key, net.before->key) FILTER (WHERE net.emptied ? key) AS before,
                       COALESCE(pg_catalog.array_agg(key) FILTER (WHERE value <> net.after->key), '{}') AS names,
                       pg_catalog.jsonb_object_agg(key, value) FILTER (WHERE value <> net.after->key) AS stand_in,
                       pg_catalog.jsonb_object_agg(key, net.after->key) FILTER (WHERE value <> net.after->key) AS data
                FROM pg_catalog.jsonb_each(COALESCE(net.emptied, '{}') || COALESCE(net.later, '{}'))
            ) AS held
            CROSS JOIN LATERAL (
                -- patch：改了的列；推送方要改、数据库改回原样的列也写进去。
                -- aside：推送的设备还不知道的那几列（数据库另外改的；它拉完会停在旧值上的），
                -- 改之前的值是它手里的：要写的列是它写的值，别的列是推送之前的
                SELECT pg_catalog.jsonb_object_agg(key, value) FILTER (WHERE moved OR altered) AS patch,
                       pg_catalog.jsonb_object_agg(key, COALESCE(net.before->key, 'null'::jsonb)) FILTER (WHERE moved OR altered) AS inverse,
                       pg_catalog.jsonb_object_agg(key, value)
                         FILTER (WHERE extra OR altered OR refresh) AS aside,
                       pg_catalog.jsonb_object_agg(key, COALESCE(CASE WHEN net.requested ? key THEN net.wanted ELSE net.before END->key, 'null'::jsonb))
                         FILTER (WHERE extra OR altered OR refresh) AS aside_inverse,
                       COALESCE(pg_catalog.bool_or(extra), false) AS extra
                FROM (
                    SELECT key, value, net.type = 'UPDATE' AND value IS DISTINCT FROM net.before->key AS moved,
                           net.wanted IS NOT NULL AND value IS DISTINCT FROM net.wanted->key AS altered,
                           net.type = 'UPDATE' AND value IS DISTINCT FROM net.before->key AND NOT net.requested ? key
                             AND key NOT IN ('createdAt', 'updatedAt', 'rx_bucket', 'rxdb_bucket') AND key <> ALL (net.hidden) AS extra,
                           key = ANY (net.stale) AND (net.requested ? key OR net.type = 'UPDATE' AND value IS DISTINCT FROM net.before->key) AS refresh
                    FROM pg_catalog.jsonb_each(CASE WHEN net.type = 'UPDATE' OR net.wanted IS NOT NULL THEN net.after END)
                    WHERE key <> 'id'
                ) AS changed
            ) AS diff
            CROSS JOIN LATERAL (
                -- 推送方要的那一类变化真的发生了：要删的没了，要写的留下了
                SELECT net.op IS NOT NULL AND NOT net.correction AND (net.op = 'DELETE') = (net.after IS NULL) AS pushed
            ) AS kind
            CROSS JOIN LATERAL (
                -- 落库的正是推送方要的样子。登录用户读不到的列不比，编号之间也看不出差别
                SELECT kind.pushed AND net.stale IS NULL AND NOT net.missing AND (net.op = 'DELETE' OR (net.op = 'INSERT' OR NOT diff.extra)
                    AND net.wanted - net.hidden - 'createdAt' - 'updatedAt' = net.after - net.hidden - 'createdAt' - 'updatedAt'
                ) AS as_requested
            ) AS verdict
            CROSS JOIN LATERAL (
                -- 换区：旧区一条移除在前，新区一条写入在后；历史里仍是一次修改
                SELECT 0 AS part, 'DELETE' AS log_type, net.old_bucket AS bucket
                WHERE net.type = 'UPDATE' AND net.old_bucket <> net.new_bucket
                UNION ALL
                SELECT 1, CASE WHEN net.type = 'UPDATE' AND net.old_bucket <> net.new_bucket THEN 'INSERT' ELSE net.type END,
                       COALESCE(net.new_bucket, net.old_bucket)
                UNION ALL
                -- 推送的设备拉到自己编号的日志会跳过。落库的不是它要的样子，就再补一条不带编号的，只写它不知道的那几列：
                -- 写整行的话，它随后又推的修改会被这条较早的盖回去。分区表不用补，拉取时不跳过自己的。
                -- 拉完连行都会没了的才写成新建：它随后又删掉、把唯一值让给别的，这条较早的新建就存不下了
                SELECT 2, CASE WHEN net.op = 'DELETE' THEN 'DELETE' WHEN net.missing THEN 'INSERT' ELSE 'UPDATE' END, NULL
                WHERE kind.pushed AND NOT verdict.as_requested AND COALESCE(net.new_bucket, net.old_bucket) IS NULL
                UNION ALL
                -- 换掉的引用，等它指着的那条写完再写真的。早先空出来的也再写一遍，它自己那条里写过了也一样：
                -- 推送的设备关掉再开，会收下空出来的那条、跳过自己那条
                SELECT 3, 'UPDATE', NULL WHERE held.names <> '{}'
                UNION ALL
                -- 原来引用的记录没了之前，先把引用换掉
                SELECT 4, 'UPDATE', NULL WHERE net.emptied IS NOT NULL
            ) AS piece
            ORDER BY CASE piece.part WHEN 3 THEN COALESCE(net."laterRank", net.rank) WHEN 4 THEN net."emptiedRank" ELSE net.rank END,
                     net.seq, piece.part
        ) AS placed
    ), logged AS (
        INSERT INTO public.rx_change (
            id, namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId",
            "beforeData", "afterData", "snapshotComplete", "clientId", "localId", "transactionId", "createdAt", "columnTimes"
        )
        SELECT id, namespace, entity, bucket, "entityId", log_type,
               (CASE log_type WHEN 'INSERT' THEN CASE
                   WHEN correction THEN public.rx_known_row(after, requested)
                   WHEN op IS NOT NULL THEN public.rx_known_row(after, requested, namespace, entity, "entityId")
                   ELSE after END || COALESCE(texts, '{}') WHEN 'UPDATE' THEN patch || COALESCE((
                   SELECT pg_catalog.jsonb_object_agg(key, value) FROM pg_catalog.jsonb_each(texts) WHERE patch ? key
               ), '{}') END || CASE WHEN part = 1 OR log_type = 'INSERT' THEN COALESCE(later, '{}') ELSE '{}' END) - hidden,
               -- 整行新增、设备上却可能已经有这一行的，「改之前」给个空对象：设备看到空值会当它是新来的，
               -- 同一页里再遇到它的删除就两条抵消，手里的旧行删不掉
               (CASE log_type WHEN 'DELETE' THEN before WHEN 'UPDATE' THEN inverse
                   ELSE CASE WHEN correction OR part = 2 OR before IS NOT NULL THEN '{}'::jsonb END END) - hidden,
               -- 补的那条删除，按条件同步的设备也都收：推送的那台手里的，不一定是删之前的样子
               'main', seen - hidden, shown - hidden, bucket IS NULL AND part <> 4 AND NOT (part = 2 AND log_type = 'DELETE'),
               CASE WHEN owned OR known OR correction THEN "clientId" END, CASE WHEN pushed AND part = 1 THEN "localId" END,
               transaction_id, edited_at::timestamptz, edits.times
        FROM (
            -- (clientId, localId) 唯一：清过库的设备会重用本地序号，撞上就不写客户端编号。本地序号照写：
            -- 不带编号的，推的那台靠它和推送的答复认出是自己写的。认不出，同一页里别人的删除会和它抵消，那一行就一直留着
            SELECT numbered.*, pushed AND part = 1 AND NOT EXISTS (
                SELECT 1 FROM public.rx_change AS earlier
                WHERE earlier."clientId" = numbered."clientId" AND earlier."localId" = numbered."localId"
            ) AS owned
            FROM numbered
        ) AS numbered
        LEFT JOIN LATERAL (
            -- 合成一条的几次修改，各列最后改的时间不一定相同。只要有一列跟这条日志的 createdAt 不同就写
            SELECT pg_catalog.jsonb_object_agg(key, value) AS times
            FROM pg_catalog.jsonb_each_text(numbered.times)
            WHERE log_type <> 'DELETE' AND key <> 'id' AND key <> ALL (hidden)
              AND (CASE log_type WHEN 'INSERT' THEN after ELSE patch END) ? key
            HAVING pg_catalog.bool_or(value <> edited_at)
        ) AS edits ON true
        WHERE log_type <> 'UPDATE' OR patch - hidden <> '{}'::jsonb -- 只改了登录用户读不到的列，没有东西可下发
        ORDER BY id
    ), recorded AS (
        INSERT INTO public.rx_change_history (
            "changeId", namespace, entity, "entityId", bucket, type, patch, "inversePatch",
            "beforeData", "afterData", actor, role, source, "clientId", "localId", "branchId"
        )
        SELECT id, namespace, entity, "entityId", bucket, type,
               CASE type WHEN 'INSERT' THEN after WHEN 'UPDATE' THEN patch END,
               CASE type WHEN 'DELETE' THEN before WHEN 'UPDATE' THEN inverse END,
               before, after, actor, role,
               CASE WHEN op IS NULL THEN 'cascade' ELSE 'push' END,
               "clientId", "localId", 'main'
        FROM numbered
        WHERE part = 1 AND NOT correction
        ORDER BY id
    )
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'tableId', "tableId", 'entityId', "entityId", 'type', type, 'changeId', id
    )), '[]'::jsonb)
    INTO v_result
    FROM numbered
    WHERE part = 1 AND NOT correction;

    RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.rx_merge_pending_changes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_walk_needs(integer, integer[], integer[], boolean[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_order_by_needs(integer, integer[], integer[], integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_index_columns(oid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_unique_values(oid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_excluded_rows() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_order_pending_changes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_compare_pushed_rows(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_write_changes(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_log_row_change(oid, text, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_edit_time(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_wanted_row(jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_hidden_columns(oid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_old_values_differ(regclass, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rx_text_numbers(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
-- 拉取函数与推送的载荷校验都是 SECURITY INVOKER，以调用者身份调这两个，所以调用者要有执行权；anon 的由生产权限脚本收回
GRANT EXECUTE ON FUNCTION public.rx_known_row(jsonb, jsonb, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_synced_entity(oid) TO authenticated;

-- 即使日志经 SECURITY DEFINER 推送入口或受信任的维护脚本写入，bucket 行也不能重新带正文。
CREATE OR REPLACE FUNCTION public.rx_strip_bucket_change_payload()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF NEW.bucket IS NOT NULL THEN
        NEW.patch := NULL;
        NEW."inversePatch" := NULL;
        NEW."beforeData" := NULL;
        NEW."afterData" := NULL;
        NEW."snapshotComplete" := false;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER rx_change_strip_bucket_payload
BEFORE INSERT OR UPDATE ON public.rx_change
FOR EACH ROW EXECUTE FUNCTION public.rx_strip_bucket_change_payload();

-- ============================================
-- 日志 id 顺序 = 提交顺序（RV-01a1c49dee517814adf2e68788ad084e）
-- ============================================
-- 拉取以 id 为游标（`id > 上次拉到的 id`），而 serial 在写入时分配、提交时才可见：
-- 先拿到 id 却晚提交的事务，会被已经越过它的拉取方永久漏掉，而且不报错。
--
-- 语句级 BEFORE INSERT 触发器先于 serial 默认值求值。在这里取一把全库共用的事务级咨询锁、
-- 持有到事务结束，写日志的事务就逐个提交，后提交的一定拿到更大的 id。推送（rx_write_changes）、
-- 直写业务表时的同步触发器、以及任何直接写本表的路径都经过它，不靠调用方各自加锁。
--
-- 代价：从写第一条日志到提交这一段，所有写日志的事务排队。推送在业务写之后才写日志，排队的只是尾段；
-- 直写业务表的长事务会一直挡住推送。直写的多语句事务与推送改到同一行时可能互锁，
-- PostgreSQL 检测到后中止其中一个（40P01），适配器的写入重试会重发被中止的推送。
--
-- 用 `CREATE OR REPLACE TRIGGER` 而不是先 DROP 再 CREATE，原因见 01-rx-system-tables.sql 的触发器一节。
CREATE OR REPLACE FUNCTION public.rx_change_serialize_append()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    -- 04 还是旧版时停下来点名（见 rx_log_change_trigger）：没改到行的、往分支推的，业务表上的触发器碰不到，在这里拦
    IF pg_catalog.left(pg_catalog.current_setting('rx.captured_deletes', true), 1) = '{' THEN
        IF public.rx_server_protocol() ? 'pushLog' THEN
            RAISE EXCEPTION USING ERRCODE = 'deadlock_detected', MESSAGE = 'rx: the server was upgraded while this push was waiting, push again';
        END IF;
        RAISE EXCEPTION USING
            ERRCODE = 'RX006',
            MESSAGE = 'rx: 04-rx-utils-functions.sql is older than 02-rx-sync-functions.sql, run the current version of it';
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx'), pg_catalog.hashtext('rx_change:append'));
    RETURN NULL;
END;
$$;

CREATE OR REPLACE TRIGGER rx_change_serialize_append
BEFORE INSERT ON public.rx_change
FOR EACH STATEMENT EXECUTE FUNCTION public.rx_change_serialize_append();

-- ============================================
-- 变更通知：日志落库后广播只带元数据的提醒（US-225）
-- ============================================
-- 通知只说明「哪些实体在哪个分支变了、是谁推的」，不带 patch / inversePatch / beforeData / afterData；
-- 订阅者收到后以自己的身份拉取。未分区旧日志广播进私有频道 rx:changes，分区日志广播进带 bucket 的频道，
-- 谁能接收由生产权限脚本里 realtime.messages 的策略按频道与 caller buckets 决定。日志表本身已移出 supabase_realtime 发布（见 01）。
--
-- 语句级触发、每个 bucket 每 200 条聚合成一条：realtime.send 每次调用都开一个子事务（内部 BEGIN … EXCEPTION），
-- 按行发送时一次推送上千条变更，子事务数超过 64 会让快照子事务溢出、拖慢所有并发查询。
-- 通知只是拉取提示，发不出去不能让推送或业务写失败：realtime.send 吞掉自己的错误（只发 WARNING）；
-- 库里没有 realtime.send（没有 Realtime 服务的部署，或 Realtime 还没建好它）时不发，否则每次写日志都会整体回滚。
-- 它在推送事务内写 realtime.messages，事务回滚就不会发出。
-- SECURITY DEFINER：realtime schema 的使用权只属于 Supabase 内置角色，不能转授给自定义角色。
CREATE OR REPLACE FUNCTION public.rx_change_broadcast()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_batch jsonb;
    v_topic text;
BEGIN
    IF pg_catalog.to_regprocedure('realtime.send(jsonb, text, text, boolean)') IS NULL THEN
        RETURN NULL;
    END IF;

    FOR v_batch, v_topic IN
        SELECT pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
                'namespace', numbered.namespace,
                'entity', numbered.entity,
                'entityId', numbered."entityId",
                'type', numbered.type,
                'branchId', numbered."branchId",
                'clientId', numbered."clientId",
                'createdAt', numbered."createdAt",
                'bucket', numbered.bucket,
                'transactionId', numbered."transactionId"
            )
            ORDER BY numbered.id
        ),
        CASE
            WHEN numbered.bucket IS NULL THEN 'rx:changes'
            ELSE 'rx:changes:bucket:' || numbered.bucket
        END
        FROM (
            SELECT inserted.*,
                   (pg_catalog.row_number() OVER (PARTITION BY inserted.bucket ORDER BY inserted.id) - 1) / 200 AS batch
            FROM inserted
        ) AS numbered
        GROUP BY numbered.bucket, numbered.batch
        ORDER BY numbered.bucket NULLS FIRST, numbered.batch
    LOOP
        PERFORM realtime.send(pg_catalog.jsonb_build_object('changes', v_batch), 'changes', v_topic, true);
    END LOOP;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.rx_change_broadcast() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rx_change_broadcast
AFTER INSERT ON public.rx_change
REFERENCING NEW TABLE AS inserted
FOR EACH STATEMENT EXECUTE FUNCTION public.rx_change_broadcast();

-- ============================================
-- 远端身份（rx_backend，表在 01）
-- ============================================
-- 客户端把 rx_backend_id() 的返回值与拉取游标存在一起，同步前比对，对不上就停止同步。
-- 清空变更日志等于重建：id 可能从头计数（TRUNCATE ... RESTART IDENTITY），旧游标随之失效，
-- 所以语句级 AFTER TRUNCATE 触发器换一个新身份。只 DELETE 不重置序列时游标仍然有效，不换。
-- 两个函数都是 SECURITY DEFINER：生产权限撤销了客户端对 rx_backend 的写权限。
CREATE OR REPLACE FUNCTION public.rx_rotate_backend_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_kept integer := (SELECT pg_catalog.max(last_id) FROM public.rx_kept_change_logs());
BEGIN
    UPDATE public.rx_backend
    SET id = pg_catalog.gen_random_uuid(), "createdAt" = pg_catalog.now()
    WHERE singleton;
    -- 推送回执（US-250）跟着日志清空：留着的话，设备往清空后的远端重推，会被当成已经推过
    TRUNCATE public.rx_push_receipt;
    -- 换下来的旧日志还留着，编号接着它往下数：再升级时两边一起看，先后只靠编号认
    IF v_kept IS NOT NULL THEN
        PERFORM pg_catalog.setval('public.rx_change_id_seq', GREATEST(last_value, v_kept)) FROM public.rx_change_id_seq;
    END IF;
    RETURN NULL;
END;
$$;

-- 升级时换下来的旧日志（US-250），从新到旧：rx_change_before_rebuild，和退回旧版时改了名、后面带着时间的那几份。
-- 改了名的，编号要接得上后来的日志才算：接不上就是退回期间清空过日志、又从头编号，那一份说的是重建远端以前的事。
-- 没有分区的主线日志升级时全部换下来，只拿它们比：别的留在原处，编号本来就交错着
CREATE OR REPLACE FUNCTION public.rx_kept_change_logs(OUT log regclass, OUT last_id integer)
RETURNS SETOF record
LANGUAGE plpgsql
STABLE
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_next integer := (SELECT pg_catalog.min(id) FROM public.rx_change WHERE "branchId" = 'main' AND bucket IS NULL);
    v_first integer;
    v_current boolean;
    v_reused boolean;
BEGIN
    FOR log, v_current IN
        SELECT oid::regclass, relname = 'rx_change_before_rebuild' FROM pg_catalog.pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname ~ '^rx_change_before_rebuild(_[0-9]+)?$'
        ORDER BY 2 DESC, relname DESC
    LOOP
        EXECUTE pg_catalog.format('SELECT min(id) FILTER (WHERE "branchId" = ''main'' AND bucket IS NULL), max(id) FROM %s', log)
        INTO v_first, last_id;
        IF NOT v_current THEN
            EXECUTE pg_catalog.format('SELECT EXISTS (SELECT FROM %s JOIN public.rx_change USING (id))', log) INTO v_reused;
            EXIT WHEN last_id >= v_next OR v_reused;
        END IF;
        v_next := LEAST(v_first, v_next);
        RETURN NEXT;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.rx_kept_change_logs() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER rx_change_rotate_backend_id
AFTER TRUNCATE ON public.rx_change
FOR EACH STATEMENT EXECUTE FUNCTION public.rx_rotate_backend_id();

CREATE OR REPLACE FUNCTION public.rx_backend_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT id FROM public.rx_backend WHERE singleton
$$;

GRANT EXECUTE ON FUNCTION public.rx_backend_id() TO anon, authenticated;

-- ============================================
-- 按授权分区的只读同步
-- ============================================
CREATE OR REPLACE FUNCTION public.rx_caller_buckets()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN auth.uid() IS NULL THEN ARRAY['public']::text[]
        ELSE ARRAY['public', 'user:' || auth.uid()::text]::text[]
    END
$$;

-- bucketColumn 是登记时记下的分区列的实际列名（rx_bucket，或改名之前建的表上的 rxdb_bucket）。
-- 按区拉取以调用者身份执行、读不到登记表，经本函数拿到列名，不写死
ALTER TABLE public.rx_sync_entity ADD COLUMN IF NOT EXISTS "bucketScope" text
    CHECK ("bucketScope" IN ('public', 'user'));

CREATE OR REPLACE FUNCTION public.rx_entity_sync_info(
    p_namespace text,
    p_entity text
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT COALESCE(
        (
            SELECT pg_catalog.jsonb_build_object(
                'namespace', namespace,
                'entity', entity,
                'tableName', "tableName",
                'bucketed', "bucketColumn" IS NOT NULL,
                'bucketColumn', "bucketColumn"
            ) || CASE WHEN "bucketScope" IS NULL THEN '{}'::jsonb
                      ELSE pg_catalog.jsonb_build_object('bucketScope', "bucketScope") END
            FROM public.rx_sync_entity
            WHERE namespace = p_namespace AND entity = p_entity
        ),
        pg_catalog.jsonb_build_object(
            'namespace', p_namespace,
            'entity', p_entity,
            'tableName', NULL,
            'bucketed', false,
            'bucketColumn', NULL
        )
    )
$$;

-- 一次问齐多个实体的登记信息（US-236）：同步状态统计与拉取每一轮问一次，不再逐个实体各打一次 rx_entity_sync_info。
-- p_entities 是 [{"namespace": …, "entity": …}]；结果按传入顺序，每一项就是 rx_entity_sync_info 的答案。
-- SECURITY INVOKER：登记表只经 rx_entity_sync_info 读，调用者对它没有执行权限时这里同样不能读
CREATE OR REPLACE FUNCTION public.rx_entity_sync_infos(p_entities jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT COALESCE(
        pg_catalog.jsonb_agg(
            public.rx_entity_sync_info(requested.item->>'namespace', requested.item->>'entity')
            ORDER BY requested.position
        ),
        '[]'::jsonb
    )
    FROM pg_catalog.jsonb_array_elements(p_entities) WITH ORDINALITY AS requested(item, position)
$$;

-- 一次数清多个待拉数探针（US-236）：每个探针数一个实体（分区实体细到一个区）在游标之后、给定分支上、
-- 不是调用方自己推上去的日志条数，结果按传入顺序。
-- p_probes 是 [{"namespace", "entity", "bucket"（未分区日志为 null）, "afterId", "excludeIds"}]，
-- excludeIds 是调用方本地记着的、自己推上去的远端 id（推送回执写下的），落在范围里的不算。
-- SECURITY INVOKER：以调用方身份数，rx_change 的 RLS 只放行可读分区与 authenticated 的未分区日志，
-- 分区此刻已被撤销时数出 0，与直接数 rx_change 同口径。p_branch_ids 为 NULL 时数全部分支，与水位同口径。
CREATE OR REPLACE FUNCTION public.rx_pending_change_counts(
    p_probes jsonb,
    p_branch_ids text[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT COALESCE(pg_catalog.jsonb_agg(pending.count ORDER BY probe.position), '[]'::jsonb)
    FROM pg_catalog.jsonb_array_elements(p_probes) WITH ORDINALITY AS probe(item, position)
    CROSS JOIN LATERAL (
        SELECT ARRAY(
            SELECT pg_catalog.jsonb_array_elements_text(COALESCE(probe.item->'excludeIds', '[]'::jsonb))::integer
        ) AS ids
    ) AS excluded
    CROSS JOIN LATERAL (
        -- 按记录数（US-226）：同一客户端事务的日志算一条，不在事务里的各算一条
        SELECT pg_catalog.count(DISTINCT COALESCE(change."transactionId"::text, change.id::text))::integer AS count
        FROM public.rx_change AS change
        WHERE change.namespace = probe.item->>'namespace'
          AND change.entity = probe.item->>'entity'
          AND change.bucket IS NOT DISTINCT FROM (probe.item->>'bucket')
          AND change.id > (probe.item->>'afterId')::integer
          AND (p_branch_ids IS NULL OR change."branchId" = ANY(p_branch_ids))
          AND change.id <> ALL (excluded.ids)
    ) AS pending
$$;

-- 水位只算调用方会拉的分支（p_branch_ids，通常是当前分支及其祖先）。拉取按分支过滤，
-- 别的分支写进同一个 bucket 的日志永远拉不下来；算进水位，客户端的游标就永远追不上，状态一直是「有更新」。
DROP FUNCTION IF EXISTS public.rx_bucket_snapshot_point(text, text, text);

CREATE OR REPLACE FUNCTION public.rx_bucket_snapshot_point(
    p_namespace text,
    p_entity text,
    p_bucket text,
    p_branch_ids text[] DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF p_bucket IS NULL OR NOT (p_bucket = ANY(public.rx_caller_buckets())) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = 'rx: bucket is not authorized for the current caller';
    END IF;

    RETURN (
        SELECT COALESCE(MAX(id), 0)::integer
        FROM public.rx_change
        WHERE namespace = p_namespace
          AND entity = p_entity
          AND bucket = p_bucket
          AND (p_branch_ids IS NULL OR "branchId" = ANY(p_branch_ids))
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.rx_selectable_columns(
    p_namespace text,
    p_table text
)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT COALESCE(
        pg_catalog.array_agg(attribute.attname ORDER BY attribute.attnum),
        '{}'::text[]
    )
    FROM pg_catalog.pg_attribute AS attribute
    JOIN pg_catalog.pg_class AS relation ON relation.oid = attribute.attrelid
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = p_namespace
      AND relation.relname = p_table
      AND relation.relkind IN ('r', 'p', 'v')
      AND attribute.attnum > 0
      AND NOT attribute.attisdropped
      AND pg_catalog.has_column_privilege(
          current_user,
          relation.oid,
          attribute.attnum,
          'SELECT'
      )
$$;

CREATE OR REPLACE FUNCTION public.rx_assert_snapshot_filter_columns(
    p_filter jsonb,
    p_columns text[]
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    node jsonb;
    field text;
BEGIN
    IF p_filter IS NULL THEN
        RETURN;
    END IF;

    FOR node IN SELECT value FROM pg_catalog.jsonb_array_elements(COALESCE(p_filter->'rules', '[]'::jsonb))
    LOOP
        IF node ? 'rules' THEN
            PERFORM public.rx_assert_snapshot_filter_columns(node, p_columns);
            CONTINUE;
        END IF;

        field := node->>'field';
        IF field IS NULL OR NOT (field = ANY(p_columns)) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'insufficient_privilege',
                MESSAGE = pg_catalog.format('rx: snapshot filter field %s is not readable by the current caller', field);
        END IF;
    END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.rx_selectable_row_expression(
    p_columns text[]
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    -- jsonb_build_object 每列占两个参数，PostgreSQL 一次函数调用最多 100 个参数：
    -- 每 50 列一组各建一个对象，再用 || 合成一个，可读列再多也不会超限
    SELECT CASE
        WHEN pg_catalog.cardinality(p_columns) = 0 THEN NULL
        ELSE pg_catalog.array_to_string(
            ARRAY(
                SELECT pg_catalog.format(
                    'pg_catalog.jsonb_build_object(%s)',
                    pg_catalog.array_to_string(
                        ARRAY(
                            SELECT pg_catalog.format('%L, table_data.%I', column_name, column_name)
                            FROM pg_catalog.unnest(p_columns[chunk * 50 + 1:(chunk + 1) * 50])
                                WITH ORDINALITY AS columns(column_name, position)
                            ORDER BY position
                        ),
                        ', '
                    )
                )
                FROM pg_catalog.generate_series(0, (pg_catalog.cardinality(p_columns) - 1) / 50) AS chunks(chunk)
                ORDER BY chunk
            ),
            ' || '
        )
    END
$$;

-- ============================================
-- 基于持久变更快照的 Filter Sync
-- ============================================
CREATE OR REPLACE FUNCTION public.rx_jsonb_matches_rule(
    p_document jsonb,
    p_rule jsonb
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_field text := p_rule->>'field';
    v_operator text := p_rule->>'operator';
    v_actual jsonb;
    v_expected jsonb := p_rule->'value';
    v_actual_text text;
    v_expected_text text;
    v_min jsonb;
    v_max jsonb;
    v_lower_match boolean;
    v_upper_match boolean;
BEGIN
    IF p_document IS NULL THEN
        RETURN false;
    END IF;
    IF v_field IS NULL OR v_operator IS NULL THEN
        RAISE EXCEPTION 'Invalid snapshot filter rule';
    END IF;

    v_actual := p_document->v_field;
    v_actual_text := v_actual#>>'{}';
    v_expected_text := v_expected#>>'{}';

    IF v_operator IN ('in', 'notIn')
       AND pg_catalog.jsonb_typeof(v_expected) = 'array'
       AND pg_catalog.jsonb_array_length(v_expected) = 0 THEN
        RETURN v_operator = 'notIn';
    END IF;

    IF v_actual IS NULL OR v_actual = 'null'::jsonb THEN
        IF v_operator = '=' THEN
            RETURN v_expected IS NULL OR v_expected = 'null'::jsonb;
        END IF;
        IF v_operator IN ('null', 'isNull') THEN
            RETURN true;
        END IF;
        IF v_operator IN ('notNull', 'isNotNull') THEN
            RETURN false;
        END IF;
        RETURN false;
    END IF;

    CASE v_operator
        WHEN '=' THEN
            RETURN v_actual IS NOT DISTINCT FROM v_expected;
        WHEN '!=' THEN
            RETURN v_actual IS DISTINCT FROM v_expected;
        WHEN 'null', 'isNull' THEN
            RETURN v_actual IS NULL OR v_actual = 'null'::jsonb;
        WHEN 'notNull', 'isNotNull' THEN
            RETURN v_actual IS NOT NULL AND v_actual <> 'null'::jsonb;
        WHEN 'in' THEN
            IF pg_catalog.jsonb_typeof(v_expected) <> 'array' THEN
                RAISE EXCEPTION 'IN operator requires array';
            END IF;
            RETURN EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(v_expected) AS item(value)
                WHERE item.value = v_actual
            );
        WHEN 'notIn' THEN
            IF pg_catalog.jsonb_typeof(v_expected) <> 'array' THEN
                RAISE EXCEPTION 'notIn operator requires array';
            END IF;
            RETURN NOT EXISTS (
                SELECT 1
                FROM pg_catalog.jsonb_array_elements(v_expected) AS item(value)
                WHERE item.value = v_actual
            );
        WHEN 'contains', 'includes', 'notContains', 'startsWith', 'notStartsWith', 'endsWith', 'notEndsWith' THEN
            IF pg_catalog.jsonb_typeof(v_actual) = 'string' THEN
                v_actual_text := pg_catalog.lower(v_actual_text);
                v_expected_text := pg_catalog.lower(v_expected_text);
                v_lower_match := CASE v_operator
                    WHEN 'contains' THEN pg_catalog.strpos(v_actual_text, v_expected_text) > 0
                    WHEN 'includes' THEN pg_catalog.strpos(v_actual_text, v_expected_text) > 0
                    WHEN 'notContains' THEN pg_catalog.strpos(v_actual_text, v_expected_text) = 0
                    WHEN 'startsWith' THEN pg_catalog.left(v_actual_text, pg_catalog.length(v_expected_text)) = v_expected_text
                    WHEN 'notStartsWith' THEN pg_catalog.left(v_actual_text, pg_catalog.length(v_expected_text)) <> v_expected_text
                    WHEN 'endsWith' THEN pg_catalog.right(v_actual_text, pg_catalog.length(v_expected_text)) = v_expected_text
                    WHEN 'notEndsWith' THEN pg_catalog.right(v_actual_text, pg_catalog.length(v_expected_text)) <> v_expected_text
                END;
                RETURN v_lower_match;
            END IF;
            IF v_operator IN ('contains', 'includes') THEN
                RETURN v_actual @> v_expected;
            END IF;
            IF v_operator = 'notContains' THEN
                RETURN NOT (v_actual @> v_expected);
            END IF;
            RETURN false;
        WHEN '<', '<=', '>', '>=' THEN
            IF v_actual IS NULL OR v_expected IS NULL THEN
                RETURN false;
            END IF;
            IF pg_catalog.jsonb_typeof(v_actual) = 'number' AND pg_catalog.jsonb_typeof(v_expected) = 'number' THEN
                RETURN CASE v_operator
                    WHEN '<' THEN v_actual_text::numeric < v_expected_text::numeric
                    WHEN '<=' THEN v_actual_text::numeric <= v_expected_text::numeric
                    WHEN '>' THEN v_actual_text::numeric > v_expected_text::numeric
                    WHEN '>=' THEN v_actual_text::numeric >= v_expected_text::numeric
                END;
            END IF;
            RETURN CASE v_operator
                WHEN '<' THEN v_actual_text < v_expected_text
                WHEN '<=' THEN v_actual_text <= v_expected_text
                WHEN '>' THEN v_actual_text > v_expected_text
                WHEN '>=' THEN v_actual_text >= v_expected_text
            END;
        WHEN 'between', 'notBetween' THEN
            IF pg_catalog.jsonb_typeof(v_expected) <> 'array' OR pg_catalog.jsonb_array_length(v_expected) <> 2 THEN
                RAISE EXCEPTION '% operator requires a two-item array', v_operator;
            END IF;
            v_min := v_expected->0;
            v_max := v_expected->1;
            IF pg_catalog.jsonb_typeof(v_actual) = 'number'
                AND pg_catalog.jsonb_typeof(v_min) = 'number'
                AND pg_catalog.jsonb_typeof(v_max) = 'number' THEN
                v_lower_match := v_actual_text::numeric >= (v_min#>>'{}')::numeric;
                v_upper_match := v_actual_text::numeric <= (v_max#>>'{}')::numeric;
            ELSE
                v_lower_match := v_actual_text >= (v_min#>>'{}');
                v_upper_match := v_actual_text <= (v_max#>>'{}');
            END IF;
            RETURN CASE v_operator
                WHEN 'between' THEN v_lower_match AND v_upper_match
                ELSE NOT (v_lower_match AND v_upper_match)
            END;
        ELSE
            RAISE EXCEPTION 'Unsupported snapshot filter operator: %', v_operator;
    END CASE;
END;
$$;

CREATE OR REPLACE FUNCTION public.rx_jsonb_matches_filter(
    p_document jsonb,
    p_filter jsonb
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_combinator text := p_filter->>'combinator';
    v_node jsonb;
    v_matches boolean;
BEGIN
    IF p_filter IS NULL OR pg_catalog.jsonb_array_length(COALESCE(p_filter->'rules', '[]'::jsonb)) = 0 THEN
        RETURN true;
    END IF;
    IF v_combinator NOT IN ('and', 'or') THEN
        RAISE EXCEPTION 'Invalid snapshot filter combinator: %', v_combinator;
    END IF;

    FOR v_node IN SELECT value FROM pg_catalog.jsonb_array_elements(p_filter->'rules')
    LOOP
        -- 规则值是 JSON null 时比较得 NULL：按不匹配算，与核心的 isEntityMatchWhere 一致。
        -- 不收成 false 的话，NOT NULL 仍是 NULL，and 组合会把它当成匹配
        v_matches := COALESCE(CASE
            WHEN v_node ? 'rules' THEN public.rx_jsonb_matches_filter(p_document, v_node)
            ELSE public.rx_jsonb_matches_rule(p_document, v_node)
        END, false);
        IF v_combinator = 'and' AND NOT v_matches THEN
            RETURN false;
        END IF;
        IF v_combinator = 'or' AND v_matches THEN
            RETURN true;
        END IF;
    END LOOP;

    RETURN v_combinator = 'and';
END;
$$;

-- 这条日志是不是同一次推送里补的（见 rx_write_changes）：跟这条记录上一条日志改完的样子相同（内部函数，只由 rx_pull_changes 调用）。
-- 直接改表的不算（历史里记着来源）：同一行上的 AFTER 触发器又改了它，里外两步改完的样子也相同，外面那步要照样换成整行新增。
-- 以属主的身份读，只答是不是：照登录用户的读取策略读，规划器估成只有一行，会把这条记录的日志全取出来再排。
-- 加 0、套上 COALESCE，也是为了规划器：只剩 idx_rx_change_record 用得上，不会把整张日志倒着翻，也不会按别的列找；
-- 套上之后它估一半的行符合，知道翻到第一条就能停
CREATE OR REPLACE FUNCTION public.rx_is_follow_up_change(p_id integer)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
    -- 用 CASE：样子不同的不必再翻历史
    SELECT CASE WHEN change."afterData" IS NOT DISTINCT FROM (
        SELECT earlier."afterData" FROM public.rx_change AS earlier
        WHERE earlier."entityId" = change."entityId" AND earlier.id + 0 < change.id
          AND COALESCE(earlier.namespace = change.namespace, false) AND COALESCE(earlier.entity = change.entity, false)
          AND COALESCE(earlier."branchId" = change."branchId", false)
        ORDER BY earlier.id + 0 DESC
        LIMIT 1
    ) THEN NOT EXISTS (
        SELECT 1 FROM public.rx_change_history AS written
        WHERE written.namespace = change.namespace AND written.entity = change.entity AND written."entityId" = change."entityId"
          AND written."changeId" = change.id AND written.source = 'trigger'
    ) ELSE false END
    FROM public.rx_change AS change WHERE change.id = p_id
$$;

CREATE OR REPLACE FUNCTION public.rx_pull_changes(
    p_since_id integer,
    p_limit integer,
    p_namespace text,
    p_entity text,
    p_branch_id text DEFAULT NULL,
    p_filter jsonb DEFAULT NULL
)
RETURNS SETOF public.rx_change
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
    SELECT CASE
        WHEN p_filter IS NULL OR change.type = 'INSERT' THEN change
        -- 删的时候不符合条件（补写、重建出来的删除说不准当时的样子，一样算）：只说删了，不带内容。inversePatch 写成空对象：
        -- 设备看到空值会当它没有过，同一页里又建又删的，手里的旧行就删不掉
        WHEN change.type = 'DELETE' THEN CASE
            WHEN change."snapshotComplete" AND public.rx_jsonb_matches_filter(change."beforeData", p_filter) THEN change
            ELSE pg_catalog.jsonb_populate_record(change, '{"patch": null, "inversePatch": {}, "beforeData": null, "afterData": null}')
        END
        -- 改之前就符合条件的，原样给，不必逐行转换
        WHEN NOT change."snapshotComplete" OR public.rx_jsonb_matches_filter(change."beforeData", p_filter) THEN change
        -- 这条修改让记录开始符合条件：按条件同步的设备上还没有它，给一条整行的新增（US-250）。
        -- 同一次推送里补的不算（带本地序号的都不是补的），整行已经由它前面那条给过；推送的设备再收到整行，会盖掉它随后又推的修改
        WHEN change."localId" IS NOT NULL OR NOT public.rx_is_follow_up_change(change.id)
        THEN pg_catalog.jsonb_populate_record(change, pg_catalog.jsonb_build_object('type', 'INSERT', 'patch', public.rx_known_row(
               -- 改了的列照日志的写法：引用可能要先空着，数字可能写成字符串
               change."afterData" || COALESCE(change.patch, '{}'), change.patch, change.namespace::text, change.entity::text, change."entityId"::text)))
        ELSE change END
    FROM public.rx_change AS change
    WHERE change.id > p_since_id
      AND change.namespace = p_namespace
      AND change.entity = p_entity
      AND change.bucket IS NULL
      AND (p_branch_id IS NULL OR change."branchId" = p_branch_id)
      AND (
        p_filter IS NULL
        OR NOT change."snapshotComplete"
        -- 删除都给：设备手里可能还留着早先离开条件的记录，收不到就一直留着，等它的上级也删掉、它的名字给了别人，就再也拉不动。
        -- 服务端不知道手里有没有，没有的收了也不变
        OR change.type = 'DELETE'
        OR public.rx_jsonb_matches_filter(change."beforeData", p_filter)
        OR public.rx_jsonb_matches_filter(change."afterData", p_filter)
      )
    ORDER BY change.id ASC
    LIMIT GREATEST(p_limit, 0)
$$;

-- 拉取要求已登录（US-225）；anon 的执行权由生产权限脚本收回（Supabase 的默认权限会在建函数时授给 anon）
GRANT EXECUTE ON FUNCTION public.rx_jsonb_matches_rule(jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_jsonb_matches_filter(jsonb, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pull_changes(integer, integer, text, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_is_follow_up_change(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rx_selectable_columns(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_assert_snapshot_filter_columns(jsonb, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_selectable_row_expression(text[]) TO anon, authenticated;
-- 按授权分区拉取与推到分支都以调用者身份换时间的写法；这三个不读业务表
GRANT EXECUTE ON FUNCTION public.rx_time_columns(oid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_mark_utc(jsonb, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_utc_time(jsonb) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.rx_pull_bucket_changes(
    p_since_id integer,
    p_limit integer,
    p_namespace text,
    p_entity text,
    p_bucket text,
    p_branch_id text DEFAULT NULL,
    p_filter jsonb DEFAULT NULL
)
RETURNS SETOF public.rx_change
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_table_name text;
    v_bucket_column text;
    v_columns text[];
    v_row_expression text;
    v_id_type text;
BEGIN
    IF p_bucket IS NULL OR NOT (p_bucket = ANY(public.rx_caller_buckets())) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = 'rx: bucket is not authorized for the current caller';
    END IF;

    -- 分区列取登记时记下的实际列名（rx_bucket，或改名之前建的表上的 rxdb_bucket），不写死
    SELECT info->>'tableName', info->>'bucketColumn'
    INTO v_table_name, v_bucket_column
    FROM (SELECT public.rx_entity_sync_info(p_namespace, p_entity) AS info) AS entity_info;

    IF v_table_name IS NULL OR v_bucket_column IS NULL THEN
        RAISE EXCEPTION 'Entity %.% is not bucketed', p_namespace, p_entity;
    END IF;

    v_columns := public.rx_selectable_columns(p_namespace, v_table_name);
    IF NOT ('id' = ANY(v_columns)) OR NOT (v_bucket_column = ANY(v_columns)) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = 'rx: id and bucket columns must be readable for bucket sync';
    END IF;
    PERFORM public.rx_assert_snapshot_filter_columns(p_filter, v_columns);
    -- 行里的时间写法跟日志的一样，条件也照这个写法比
    v_row_expression := pg_catalog.format(
        'public.rx_mark_utc(%s, %L::text[])',
        public.rx_selectable_row_expression(v_columns),
        public.rx_time_columns(pg_catalog.format('%I.%I', p_namespace, v_table_name)::regclass)
    );

    -- 当前行按 id 列自己的类型找：id::text 比文本用不上主键索引，每条日志都要扫一遍业务表；
    -- 文本还认不出同一个 id 的不同写法（大写的 uuid），会把还在的行当成已删除。
    -- 分区日志的 entityId 都能转成这个类型：触发器写的是规范值，推送在写日志之前就按这个类型校验过
    SELECT pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)
    INTO v_id_type
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = pg_catalog.format('%I.%I', p_namespace, v_table_name)::regclass
      AND attribute.attname = 'id'
      AND NOT attribute.attisdropped;

    -- 复合类型按列位置匹配、不看列名：rx_change 的物理列序因部署而异（从旧版升级的库里 bucket
    -- 由 ADD COLUMN 追加在表尾）。所以不手写输出列，取整行再按列名覆盖要改的字段。
    RETURN QUERY EXECUTE pg_catalog.format($query$
        WITH scoped_changes AS (
            SELECT
                change AS change_row,
                change.id,
                current_row.row_json,
                CASE
                    WHEN change.type = 'DELETE' OR current_row.row_json IS NULL THEN 'DELETE'
                    WHEN $7 IS NOT NULL
                         AND NOT public.rx_jsonb_matches_filter(current_row.row_json, $7)
                        THEN 'DELETE'
                    ELSE change.type
                END AS effective_type
            FROM public.rx_change AS change
            LEFT JOIN LATERAL (
                SELECT %1$s AS row_json
                FROM %2$I.%3$I AS table_data
                WHERE table_data.id = change."entityId"::%5$s
                  AND table_data.%4$I::text = $5
                LIMIT 1
            ) AS current_row ON true
            WHERE change.id > $1
              AND change.namespace = $3
              AND change.entity = $4
              AND change.bucket = $5
              AND ($6 IS NULL OR change."branchId" = $6)
        )
        SELECT scoped_row.*
        FROM scoped_changes
        CROSS JOIN LATERAL pg_catalog.jsonb_populate_record(
            scoped_changes.change_row,
            pg_catalog.jsonb_build_object(
                'type', scoped_changes.effective_type,
                'patch', CASE WHEN scoped_changes.effective_type = 'DELETE' THEN NULL ELSE scoped_changes.row_json END,
                'inversePatch', NULL,
                'beforeData', NULL,
                'afterData', CASE WHEN scoped_changes.effective_type = 'DELETE' THEN NULL ELSE scoped_changes.row_json END,
                'snapshotComplete', true
            )
        ) AS scoped_row
        WHERE $7 IS NULL
           OR scoped_changes.effective_type = 'DELETE'
           OR public.rx_jsonb_matches_filter(scoped_changes.row_json, $7)
        ORDER BY scoped_changes.id ASC
        LIMIT GREATEST($2, 0)
    $query$, v_row_expression, p_namespace, v_table_name, v_bucket_column, v_id_type)
    USING p_since_id, p_limit, p_namespace, p_entity, p_bucket, p_branch_id, p_filter;
END;
$$;

-- 快照按 id 做 keyset 分页：每页一个语句快照，页与页之间别人删掉一行，OFFSET 会把后面的行整体左移，
-- 恰好跨在页边界上的幸存行就被跳过。它的日志早于快照点，之后的增量永远不会补它。
-- 「id 大于上一页最后一行」不受删除位移影响；页间插入的行日志晚于快照点，由增量补上。
DROP FUNCTION IF EXISTS public.rx_pull_bucket_snapshot(text, text, text, jsonb, integer, integer);

CREATE OR REPLACE FUNCTION public.rx_pull_bucket_snapshot(
    p_namespace text,
    p_entity text,
    p_bucket text,
    p_filter jsonb DEFAULT NULL,
    p_after_id text DEFAULT NULL,
    p_limit integer DEFAULT 1000
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_table_name text;
    v_bucket_column text;
    v_columns text[];
    v_row_expression text;
    v_id_type text;
    v_source text;
    v_row_json text;
    v_rows jsonb;
BEGIN
    IF p_bucket IS NULL OR NOT (p_bucket = ANY(public.rx_caller_buckets())) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = 'rx: bucket is not authorized for the current caller';
    END IF;

    -- 分区列取登记时记下的实际列名（rx_bucket，或改名之前建的表上的 rxdb_bucket），不写死
    SELECT info->>'tableName', info->>'bucketColumn'
    INTO v_table_name, v_bucket_column
    FROM (SELECT public.rx_entity_sync_info(p_namespace, p_entity) AS info) AS entity_info;

    IF v_table_name IS NULL OR v_bucket_column IS NULL THEN
        RAISE EXCEPTION 'Entity %.% is not bucketed', p_namespace, p_entity;
    END IF;

    v_columns := public.rx_selectable_columns(p_namespace, v_table_name);
    IF NOT ('id' = ANY(v_columns)) OR NOT (v_bucket_column = ANY(v_columns)) THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = 'rx: id and bucket columns must be readable for bucket sync';
    END IF;
    PERFORM public.rx_assert_snapshot_filter_columns(p_filter, v_columns);
    v_row_expression := pg_catalog.format(
        'public.rx_mark_utc(%s, %L::text[])',
        public.rx_selectable_row_expression(v_columns),
        public.rx_time_columns(pg_catalog.format('%I.%I', p_namespace, v_table_name)::regclass)
    );

    -- 游标按 id 列自己的类型比较，与 ORDER BY 同一个序（整数 id 按文本比较时 '10' < '9'）
    SELECT pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)
    INTO v_id_type
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = pg_catalog.format('%I.%I', p_namespace, v_table_name)::regclass
      AND attribute.attname = 'id'
      AND NOT attribute.attisdropped;

    -- 带过滤条件时，条件与返回值用的是同一行：放进子查询只算一次（OFFSET 0 不让规划器摊回两处）。
    -- 不带条件时不套子查询：套了就得把分区里的行全算完才能排序取一页
    v_source := pg_catalog.format('%I.%I AS table_data', p_namespace, v_table_name);
    v_row_json := v_row_expression;
    IF p_filter IS NOT NULL THEN
        v_source := v_source || pg_catalog.format(' CROSS JOIN LATERAL (SELECT %s AS row_json OFFSET 0) AS built', v_row_expression);
        v_row_json := 'built.row_json';
    END IF;

    EXECUTE pg_catalog.format(
        'SELECT COALESCE(pg_catalog.jsonb_agg(row_data.row_json ORDER BY row_data.row_id), ''[]''::jsonb)
         FROM (
             SELECT table_data.id AS row_id, %1$s AS row_json
             FROM %2$s
             WHERE table_data.%3$I::text = $1
               AND ($3 IS NULL OR table_data.id > $3::%4$s)
               AND ($2 IS NULL OR public.rx_jsonb_matches_filter(%1$s, $2))
             ORDER BY table_data.id
             LIMIT GREATEST($4, 0)
         ) AS row_data',
        v_row_json, v_source, v_bucket_column, v_id_type
    ) INTO v_rows USING p_bucket, p_filter, p_after_id, p_limit;

    RETURN v_rows;
END;
$$;

GRANT EXECUTE ON FUNCTION public.rx_caller_buckets() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_entity_sync_info(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_entity_sync_infos(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_bucket_snapshot_point(text, text, text, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pending_change_counts(jsonb, text[]) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pull_bucket_changes(integer, integer, text, text, text, text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rx_pull_bucket_snapshot(text, text, text, jsonb, text, integer) TO anon, authenticated;

-- ============================================
-- 启用 AiaoRX 同步的辅助函数
-- ============================================
CREATE OR REPLACE FUNCTION public.rx_enable_sync_for_table(
    p_table_name text,
    p_namespace text DEFAULT 'public',
    p_entity_name text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_entity_name text;
    v_has_updated_at boolean;
    v_bucket_columns text[];
    v_bucket_column text;
    v_has_bucket_column boolean;
    v_was_bucketed boolean;
    v_keeps_log boolean := COALESCE(pg_catalog.current_setting('rx.keep_change_log', true), '') = 'on';
BEGIN
    IF p_entity_name IS NULL THEN
        v_entity_name := p_table_name;
    ELSE
        v_entity_name := p_entity_name;
    END IF;

    -- 分区列：新表用 rx_bucket；0.0.30 改名之前建的分区表上是 rxdb_bucket（用户表上的生成列，被 RLS、视图与
    -- 日志快照引用，不随改名改）。两个名字都认，登记表记下实际列名，触发器与按区拉取都按它读；两列并存时拒绝
    SELECT pg_catalog.array_agg(column_name::text)
    INTO v_bucket_columns
    FROM information_schema.columns
    WHERE table_schema = p_namespace
      AND table_name = p_table_name
      AND column_name IN ('rx_bucket', 'rxdb_bucket');

    IF pg_catalog.cardinality(v_bucket_columns) > 1 THEN
        RAISE EXCEPTION 'rx: %.% has both rx_bucket and rxdb_bucket, keep a single bucket column', p_namespace, p_table_name
            USING ERRCODE = 'invalid_table_definition';
    END IF;
    v_bucket_column := v_bucket_columns[1];
    v_has_bucket_column := v_bucket_column IS NOT NULL;

    SELECT COALESCE("bucketColumn" IS NOT NULL, false)
    INTO v_was_bucketed
    FROM public.rx_sync_entity
    WHERE namespace = p_namespace AND entity = v_entity_name;
    v_was_bucketed := COALESCE(v_was_bucketed, false);

    -- 1. 检查是否存在 updatedAt 字段
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = p_namespace
          AND table_name = p_table_name
          AND column_name = 'updatedAt'
    ) INTO v_has_updated_at;

    INSERT INTO public.rx_sync_entity (namespace, entity, "tableName", "bucketColumn", "updatedAt")
    VALUES (
        p_namespace,
        v_entity_name,
        p_table_name,
        v_bucket_column,
        pg_catalog.now()
    )
    ON CONFLICT (namespace, entity) DO UPDATE SET
        "tableName" = EXCLUDED."tableName",
        "bucketColumn" = EXCLUDED."bucketColumn",
        "bucketScope" = CASE WHEN rx_sync_entity."tableName" = EXCLUDED."tableName"
                              AND rx_sync_entity."bucketColumn" = EXCLUDED."bucketColumn"
                             THEN rx_sync_entity."bucketScope" END,
        "updatedAt" = EXCLUDED."updatedAt"
    WHERE (rx_sync_entity."tableName", rx_sync_entity."bucketColumn") IS DISTINCT FROM (EXCLUDED."tableName", EXCLUDED."bucketColumn");

    -- 有分区的表，日志要写明分区、不带内容。没写分区的旧日志按区拉取用不上，登记时删掉；
    -- 升级途中登记的（rx.keep_change_log）先留着：后一步重做日志照它们认出升级前推过的修改、填回丢了的值，再移去留底
    IF v_has_bucket_column THEN
        IF NOT v_keeps_log THEN
            DELETE FROM public.rx_change
            WHERE namespace = p_namespace AND entity = v_entity_name AND (bucket IS NULL OR NOT v_was_bucketed);
        END IF;
        UPDATE public.rx_change
        SET patch = NULL,
            "inversePatch" = NULL,
            "beforeData" = NULL,
            "afterData" = NULL,
            "snapshotComplete" = false
        WHERE namespace = p_namespace AND entity = v_entity_name AND bucket IS NOT NULL
          AND (pg_catalog.num_nonnulls(patch, "inversePatch", "beforeData", "afterData") > 0 OR "snapshotComplete" IS DISTINCT FROM false);
    END IF;

    -- 2. 如果存在 updatedAt，创建自动更新触发器 (BEFORE UPDATE)
    --
    -- 这里和下面都用 `CREATE OR REPLACE TRIGGER`（PG 14+）而不是
    -- `DROP TRIGGER IF EXISTS` + `CREATE TRIGGER`：后者在 Supabase 库里会对全库的
    -- auth.*/realtime.* 表加 AccessExclusiveLock（详见 01-rx-system-tables.sql
    -- 的说明）。这个函数是测试运行期按表反复调用的，留着等于给每次建表都埋一次
    -- 和 auth/realtime 后台 DDL 互锁的机会。
    IF v_has_updated_at THEN
        EXECUTE pg_catalog.format('
            CREATE OR REPLACE TRIGGER rx_timestamp_trigger
            BEFORE UPDATE ON %I.%I
            FOR EACH ROW EXECUTE FUNCTION public.rx_update_timestamp_trigger();
        ', p_namespace, p_table_name);
    END IF;

    -- 3. 创建变更日志触发器 (AFTER I/U/D)
    EXECUTE pg_catalog.format('
        CREATE OR REPLACE TRIGGER rx_sync_trigger
        AFTER INSERT OR UPDATE OR DELETE ON %I.%I
        FOR EACH ROW EXECUTE FUNCTION public.rx_log_change_trigger(%L, %L);
    ', p_namespace, p_table_name, p_namespace, v_entity_name);
END;
$$;

-- ============================================
-- 非 main 分支的所有者（US-225，表在 01）
-- ============================================
-- 已有所有者：必须是调用者。没有所有者：分支已有日志或登记（所有者表出现之前的旧数据）就拒绝，
-- 要求先在 rx_branch_owner 补登；否则由调用者认领。并发认领同一分支时，唯一键让后到的一方
-- 等先到的事务结束，再按其结果判定。
-- 只被 rx_enable_sync_for_branch 与 rx_insert_branch_changes 调用，两者都是 SECURITY DEFINER，
-- 不授给任何客户端角色。
CREATE OR REPLACE FUNCTION public.rx_claim_branch(p_branch_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    v_caller uuid := auth.uid();
    v_owner uuid;
BEGIN
    IF v_caller IS NULL THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = pg_catalog.format('rx: writing branch %s requires an authenticated user', p_branch_id);
    END IF;

    SELECT "ownerId" INTO v_owner FROM public.rx_branch_owner WHERE "branchId" = p_branch_id;

    IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM public.rx_branch WHERE id = p_branch_id)
            OR EXISTS (SELECT 1 FROM public.rx_change WHERE "branchId" = p_branch_id) THEN
            RAISE EXCEPTION USING
                ERRCODE = 'insufficient_privilege',
                MESSAGE = pg_catalog.format('rx: branch %s has no owner', p_branch_id),
                HINT = 'Assign its owner in public.rx_branch_owner before writing to it.';
        END IF;

        INSERT INTO public.rx_branch_owner ("branchId", "ownerId")
        VALUES (p_branch_id, v_caller)
        ON CONFLICT ("branchId") DO NOTHING;

        SELECT "ownerId" INTO v_owner FROM public.rx_branch_owner WHERE "branchId" = p_branch_id;
    END IF;

    IF v_owner IS DISTINCT FROM v_caller THEN
        RAISE EXCEPTION USING
            ERRCODE = 'insufficient_privilege',
            MESSAGE = pg_catalog.format('rx: branch %s belongs to another user', p_branch_id);
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rx_claim_branch(text) FROM PUBLIC, anon, authenticated;

-- ============================================
-- 分支同步函数
-- ============================================
-- 用途: 将本地分支数据同步到远程 AiaoRxBranch 表
-- 规则:
--   1. 不同步 id='main' 的分支
--   2. 不修改远程已存在分支的 activated 属性
--   3. 只能登记或改写调用者拥有的分支，第一次登记即认领（US-225）
-- ============================================
CREATE OR REPLACE FUNCTION public.rx_enable_sync_for_branch(
    p_branches jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    item jsonb;
    v_id text;
    v_existing_activated boolean;
    synced_count int := 0;
    skipped_ids text[] := '{}';
BEGIN
    FOR item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_branches)
    LOOP
        v_id := item->>'id';

        -- 规则 1: 不同步 main 分支
        IF v_id = 'main' THEN
            skipped_ids := pg_catalog.array_append(skipped_ids, v_id);
            CONTINUE;
        END IF;

        -- 规则 3: 先认领或校验所有者，再动 rx_branch（认领要看分支此刻是否已有登记）
        PERFORM public.rx_claim_branch(v_id);

        -- 规则 2: 查询远程是否已存在该分支，保留其 activated 值
        SELECT activated INTO v_existing_activated
        FROM public.rx_branch
        WHERE id = v_id;

        IF FOUND THEN
            -- 远程已存在：更新除 activated 以外的字段
            UPDATE public.rx_branch
            SET
                "fromChangeId" = (item->>'fromChangeId')::integer,
                "parentId" = item->>'parentId',
                "updatedAt" = pg_catalog.now()
            WHERE id = v_id;
        ELSE
            -- 远程不存在：插入新分支，activated 设为 false
            INSERT INTO public.rx_branch (
                id, activated, "fromChangeId", "parentId", "createdAt", "updatedAt"
            ) VALUES (
                v_id,
                false,
                (item->>'fromChangeId')::integer,
                item->>'parentId',
                pg_catalog.now(),
                pg_catalog.now()
            );
        END IF;

        synced_count := synced_count + 1;
    END LOOP;

    RETURN pg_catalog.jsonb_build_object(
        'synced', synced_count,
        'skipped', pg_catalog.to_jsonb(skipped_ids)
    );
END;
$$;

-- 授权：登记分支要求已登录（anon 的执行权由生产权限脚本收回）
GRANT EXECUTE ON FUNCTION public.rx_enable_sync_for_branch(jsonb) TO authenticated;
