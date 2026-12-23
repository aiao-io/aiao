--
-- PostgreSQL database dump
--

\restrict admintemplatemigrationcheck

-- Dumped from database version 17.6
-- Dumped by pg_dump version 17.6

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: admin_private; Type: SCHEMA; Schema: -; Owner: postgres
--

CREATE SCHEMA admin_private;


ALTER SCHEMA admin_private OWNER TO postgres;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: pg_database_owner
--

CREATE SCHEMA public;


ALTER SCHEMA public OWNER TO pg_database_owner;

--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: pg_database_owner
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: rx_team; Type: SCHEMA; Schema: -; Owner: postgres
--

CREATE SCHEMA rx_team;


ALTER SCHEMA rx_team OWNER TO postgres;

--
-- Name: archive_audit(interval, integer, integer); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.archive_audit(p_older_than interval DEFAULT NULL::interval, p_keep_latest integer DEFAULT NULL::integer, p_batch integer DEFAULT 5000) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  moved integer;
BEGIN
  IF p_older_than IS NULL AND p_keep_latest IS NULL THEN
    RAISE EXCEPTION 'admin_private.archive_audit needs p_older_than, p_keep_latest or both' USING ERRCODE = '22023';
  END IF;
  IF p_older_than <= interval '0' OR p_keep_latest < 0 OR p_batch IS NULL OR p_batch < 1 THEN
    RAISE EXCEPTION 'admin_private.archive_audit needs a positive age, a non-negative count and a positive batch'
      USING ERRCODE = '22023';
  END IF;
  WITH boundaries AS (
    -- 每个分区热表里第 p_keep_latest + 1 新的事件的 seq：它与更早的事件都不在保留窗口之内（索引逆序扫描，不读整表）
    SELECT w.team_id, w.app_id,
      (SELECT h.seq FROM public.admin_audit h WHERE h.team_id = w.team_id AND h.app_id = w.app_id
        ORDER BY h.seq DESC OFFSET p_keep_latest LIMIT 1) AS seq
    FROM admin_private.workspaces w
    WHERE p_keep_latest IS NOT NULL
  ), picked AS (
    SELECT a.team_id, a.app_id, a.id
    FROM public.admin_audit a
    LEFT JOIN boundaries b ON b.team_id = a.team_id AND b.app_id = a.app_id
    WHERE (p_older_than IS NOT NULL AND a.created_at < now() - p_older_than)
      OR (b.seq IS NOT NULL AND a.seq <= b.seq)
    ORDER BY a.seq
    LIMIT p_batch
    FOR UPDATE OF a SKIP LOCKED
  ), removed AS (
    DELETE FROM public.admin_audit a USING picked p
    WHERE a.team_id = p.team_id AND a.app_id = p.app_id AND a.id = p.id
    RETURNING a.team_id, a.app_id, a.id, a.actor_id, a.action, a.details, a.created_at, a.seq, a.pr_id, a.thread_id
  )
  INSERT INTO admin_private.audit_archive(team_id, app_id, id, actor_id, action, details, created_at, seq, pr_id, thread_id)
  SELECT r.team_id, r.app_id, r.id, r.actor_id, r.action, r.details, r.created_at, r.seq, r.pr_id, r.thread_id
  FROM removed r;
  GET DIAGNOSTICS moved = ROW_COUNT;
  RETURN moved;
END $$;


ALTER FUNCTION admin_private.archive_audit(p_older_than interval, p_keep_latest integer, p_batch integer) OWNER TO postgres;

--
-- Name: backfill_mainline(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.backfill_mainline(p_team_id text, p_app_id text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  merge_commit record;
BEGIN
  WITH RECURSIVE chain AS (
    SELECT c.id, c.first_parent, 0 AS depth FROM admin_private.refs r
    JOIN admin_private.commits c ON c.team_id = r.team_id AND c.app_id = r.app_id AND c.id = r.head
    WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = 'shared'
    UNION ALL
    SELECT c.id, c.first_parent, chain.depth + 1 FROM chain
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.first_parent
  ), numbered AS (
    SELECT id, max(depth) OVER () - depth AS seq FROM chain
  )
  UPDATE admin_private.commits c SET mainline_seq = numbered.seq FROM numbered
  WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = numbered.id AND c.mainline_seq IS NULL;
  FOR merge_commit IN
    SELECT c.mainline_seq, c.merge_parent FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.merge_parent IS NOT NULL AND c.mainline_seq IS NOT NULL
    ORDER BY c.mainline_seq
  LOOP
    WITH RECURSIVE side AS (
      SELECT c.id, c.parent_ids, 1 AS step FROM admin_private.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = merge_commit.merge_parent
        AND c.mainline_seq IS NULL AND c.merged_seq IS NULL
      UNION
      SELECT c.id, c.parent_ids, side.step + 1 FROM side
      CROSS JOIN LATERAL unnest(side.parent_ids) AS parent(id)
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
      WHERE c.mainline_seq IS NULL AND c.merged_seq IS NULL
    ), ranked AS (
      SELECT id, max(step) AS side_rank FROM side GROUP BY id
    )
    UPDATE admin_private.commits c SET merged_seq = merge_commit.mainline_seq, side_rank = ranked.side_rank FROM ranked
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = ranked.id;
  END LOOP;
END $$;


ALTER FUNCTION admin_private.backfill_mainline(p_team_id text, p_app_id text) OWNER TO postgres;

--
-- Name: broadcast(jsonb, text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.broadcast(payload jsonb, event text, topic text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
BEGIN
  IF topic IS NULL OR topic !~ '^collab:[^:]+:[^:]+$' OR event IS NULL OR event NOT IN ('changed', 'revoked') THEN
    RAISE EXCEPTION 'admin_private.broadcast only sends collaboration invalidations' USING ERRCODE = '42501';
  END IF;
  PERFORM realtime.send(payload, event, topic, true);
END $_$;


ALTER FUNCTION admin_private.broadcast(payload jsonb, event text, topic text) OWNER TO postgres;

--
-- Name: caller_verified(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.caller_verified() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
END
$$;


ALTER FUNCTION admin_private.caller_verified() OWNER TO postgres;

--
-- Name: can_manage(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.can_manage(wanted_team text, wanted_app text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team
    AND m.app_id = wanted_app AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions))
    AND admin_private.caller_verified()
$$;


ALTER FUNCTION admin_private.can_manage(wanted_team text, wanted_app text) OWNER TO postgres;

--
-- Name: can_read(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.can_read(wanted_team text, wanted_app text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team
    AND m.app_id = wanted_app AND m.user_id = auth.uid()::text AND m.can_read)
    AND admin_private.caller_verified()
$$;


ALTER FUNCTION admin_private.can_read(wanted_team text, wanted_app text) OWNER TO postgres;

--
-- Name: can_read_topic(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.can_read_topic(wanted_topic text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.user_id = auth.uid()::text AND m.can_read
    AND 'collab:' || m.team_id || ':' || m.app_id = wanted_topic)
    AND admin_private.caller_verified()
$$;


ALTER FUNCTION admin_private.can_read_topic(wanted_topic text) OWNER TO postgres;

--
-- Name: canonical_uuid(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.canonical_uuid(p_value text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $_$
  SELECT p_value ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$_$;


ALTER FUNCTION admin_private.canonical_uuid(p_value text) OWNER TO postgres;

--
-- Name: check_cart_quantity(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.check_cart_quantity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_max integer;
BEGIN
  IF NEW."userId" IS DISTINCT FROM auth.uid() THEN
    RETURN NEW;
  END IF;
  SELECT l.max_quantity INTO v_max FROM admin_private.cart_limits l WHERE l.singleton;
  IF NEW.quantity < 1 OR NEW.quantity > v_max THEN
    RAISE EXCEPTION 'cart quantity must be between 1 and %', v_max USING ERRCODE = '42501', DETAIL = 'cart-quantity';
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.check_cart_quantity() OWNER TO postgres;

--
-- Name: check_catalog_item(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.check_catalog_item() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NEW.entity = 'CatalogItem' THEN
    IF NOT admin_private.canonical_uuid(NEW.record_id) THEN
      RAISE EXCEPTION 'catalog item record id is not a canonical lowercase UUID: %', NEW.record_id
        USING ERRCODE = 'ZA282', DETAIL = 'invalid-id';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.shared_records s
      WHERE s.entity = 'CatalogItem' AND s.record_id = NEW.record_id
        AND (s.team_id <> NEW.team_id OR s.app_id <> NEW.app_id)
    ) THEN
      RAISE EXCEPTION 'catalog item record id is already used by another workspace: %', NEW.record_id
        USING ERRCODE = 'ZA282', DETAIL = 'id-taken';
    END IF;
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.check_catalog_item() OWNER TO postgres;

--
-- Name: checkout_prior(uuid, uuid); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.checkout_prior(p_id uuid, p_user uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_existing public.admin_orders%ROWTYPE;
  v_placed_by uuid;
BEGIN
  SELECT * INTO v_existing FROM public.admin_orders o WHERE o.id = p_id;
  IF FOUND AND v_existing.source = 'customer' AND v_existing."customerId" = p_user THEN
    RETURN pg_catalog.jsonb_build_object('status', 'applied', 'orderId', v_existing.id, 'number', v_existing.number,
      'amount', v_existing.amount);
  END IF;
  IF FOUND THEN
    PERFORM admin_private.checkout_reject('invalid', '订单的标识不对');
  END IF;
  SELECT p.user_id INTO v_placed_by FROM admin_private.checkout_placements p WHERE p.order_id = p_id;
  IF FOUND AND v_placed_by = p_user THEN
    PERFORM admin_private.checkout_reject('exists', '这张订单已经下过，之后已被删除');
  END IF;
  IF FOUND THEN
    PERFORM admin_private.checkout_reject('invalid', '订单的标识不对');
  END IF;
  RETURN NULL;
END
$$;


ALTER FUNCTION admin_private.checkout_prior(p_id uuid, p_user uuid) OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: published_catalog_items; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.published_catalog_items (
    id uuid NOT NULL,
    name character varying NOT NULL,
    category character varying NOT NULL,
    price numeric(12,2) NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "createdBy" character varying,
    "updatedBy" character varying,
    rx_bucket text GENERATED ALWAYS AS ('public'::text) STORED,
    CONSTRAINT published_catalog_items_sync_scope CHECK (((rx_bucket IS NOT NULL) AND (rx_bucket = 'public'::text)))
);


ALTER TABLE public.published_catalog_items OWNER TO postgres;

--
-- Name: checkout_product(jsonb); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.checkout_product(p_item jsonb) RETURNS public.published_catalog_items
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_product public.published_catalog_items%ROWTYPE;
BEGIN
  SELECT * INTO v_product FROM public.published_catalog_items p WHERE p.id = (p_item ->> 'productId')::uuid;
  IF NOT FOUND THEN
    PERFORM admin_private.checkout_reject('unavailable', '商品已下架', p_item ->> 'productId');
  END IF;
  IF v_product.price <> (p_item ->> 'unitPrice')::numeric THEN
    PERFORM admin_private.checkout_reject(
      'price_changed', pg_catalog.format('%s 的价格已变', v_product.name), p_item ->> 'productId'
    );
  END IF;
  RETURN v_product;
END
$$;


ALTER FUNCTION admin_private.checkout_product(p_item jsonb) OWNER TO postgres;

--
-- Name: checkout_reject(text, text, text, integer); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.checkout_reject(p_reason text, p_message text, p_product text DEFAULT NULL::text, p_limit integer DEFAULT NULL::integer) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  -- 经 PostgREST 交回 message、details 与 hint：details 是原因，message 带上是哪一件商品（到上限时另带上限值
  -- `limit=<n>`），hint 是给人看的说明
  RAISE EXCEPTION '%', pg_catalog.format(
    'storefront operation rejected: %s product=%s%s', p_reason, COALESCE(p_product, ''),
    CASE WHEN p_limit IS NULL THEN '' ELSE ' limit=' || p_limit::text END
  ) USING ERRCODE = 'ZA286', DETAIL = p_reason, HINT = p_message;
END
$$;


ALTER FUNCTION admin_private.checkout_reject(p_reason text, p_message text, p_product text, p_limit integer) OWNER TO postgres;

--
-- Name: count_cart_delete(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.count_cart_delete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_limit integer;
BEGIN
  IF OLD."userId" IS DISTINCT FROM auth.uid()
    OR COALESCE(pg_catalog.current_setting('rx.sync_enabled', true), '') NOT IN ('true', 'false') THEN
    RETURN NULL;
  END IF;
  SELECT l.max_writes_per_minute INTO v_limit FROM admin_private.cart_limits l WHERE l.singleton;
  IF admin_private.tally_cart_write(OLD."userId") > v_limit THEN
    RAISE EXCEPTION 'cart writes are limited to % per minute', v_limit USING ERRCODE = '42501', DETAIL = 'cart-rate';
  END IF;
  PERFORM pg_catalog.set_config(
    'admin.cart_counted_deletes',
    COALESCE(NULLIF(pg_catalog.current_setting('admin.cart_counted_deletes', true), ''), ',') || OLD.id::text || ',',
    true
  );
  RETURN NULL;
END
$$;


ALTER FUNCTION admin_private.count_cart_delete() OWNER TO postgres;

--
-- Name: count_cart_write(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.count_cart_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_limits admin_private.cart_limits%ROWTYPE;
  v_writes integer;
BEGIN
  IF NEW."userId" IS DISTINCT FROM auth.uid() THEN
    RETURN NULL;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-cart:' || NEW."userId"::text, 0));
  SELECT * INTO v_limits FROM admin_private.cart_limits WHERE singleton;
  IF TG_OP = 'INSERT' AND (
    SELECT pg_catalog.count(*) FROM public.storefront_cart_items c WHERE c."userId" = NEW."userId"
  ) > v_limits.max_rows THEN
    RAISE EXCEPTION 'cart can hold at most % items', v_limits.max_rows USING ERRCODE = '42501', DETAIL = 'cart-rows';
  END IF;
  v_writes := admin_private.tally_cart_write(NEW."userId");
  IF v_writes > v_limits.max_writes_per_minute THEN
    RAISE EXCEPTION 'cart writes are limited to % per minute', v_limits.max_writes_per_minute
      USING ERRCODE = '42501', DETAIL = 'cart-rate';
  END IF;
  RETURN NULL;
END
$$;


ALTER FUNCTION admin_private.count_cart_write() OWNER TO postgres;

--
-- Name: deployed_workspace(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.deployed_workspace(OUT team_id text, OUT app_id text) RETURNS record
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT w.team_id, w.app_id FROM admin_private.workspaces w
  ORDER BY w.team_id COLLATE "C", w.app_id COLLATE "C" LIMIT 1
$$;


ALTER FUNCTION admin_private.deployed_workspace(OUT team_id text, OUT app_id text) OWNER TO postgres;

--
-- Name: ensure_index(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.ensure_index(p_index text, p_definition text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF pg_catalog.to_regclass(p_index) IS NULL THEN
    EXECUTE p_definition;
  END IF;
END
$$;


ALTER FUNCTION admin_private.ensure_index(p_index text, p_definition text) OWNER TO postgres;

--
-- Name: ensure_read_policy(regclass, text, text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.ensure_read_policy(p_table regclass, p_policy text, p_using text, p_deparsed text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_policy record;
  v_exists boolean;
  v_current text;
BEGIN
  PERFORM admin_private.ensure_row_security(p_table);
  SELECT p.polcmd, p.polpermissive, p.polroles, p.polwithcheck, pg_catalog.pg_get_expr(p.polqual, p.polrelid) AS qual
  INTO v_policy FROM pg_catalog.pg_policy p WHERE p.polrelid = p_table AND p.polname = p_policy;
  v_exists := FOUND;
  -- 不是只读的宽松策略（命令、宽松与否、WITH CHECK 改不了）：删掉重建
  IF v_exists AND (v_policy.polcmd <> 'r' OR NOT v_policy.polpermissive OR v_policy.polwithcheck IS NOT NULL) THEN
    EXECUTE pg_catalog.format('DROP POLICY %I ON %s', p_policy, p_table);
    v_exists := false;
  END IF;
  IF NOT v_exists THEN
    EXECUTE pg_catalog.format('CREATE POLICY %I ON %s FOR SELECT TO authenticated USING (%s)', p_policy, p_table, p_using);
  ELSIF v_policy.polroles <> ARRAY['authenticated'::regrole]::oid[] OR v_policy.qual IS DISTINCT FROM p_deparsed THEN
    EXECUTE pg_catalog.format('ALTER POLICY %I ON %s TO authenticated USING (%s)', p_policy, p_table, p_using);
  ELSE
    RETURN;
  END IF;
  SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid) INTO v_current
  FROM pg_catalog.pg_policy p WHERE p.polrelid = p_table AND p.polname = p_policy;
  IF v_current IS DISTINCT FROM p_deparsed THEN
    RAISE EXCEPTION 'read policy % on % reads back as %, not %', p_policy, p_table, v_current, p_deparsed
      USING ERRCODE = '55000', HINT = 'Set p_deparsed in the migration to the read-back form';
  END IF;
END
$$;


ALTER FUNCTION admin_private.ensure_read_policy(p_table regclass, p_policy text, p_using text, p_deparsed text) OWNER TO postgres;

--
-- Name: ensure_row_security(regclass); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.ensure_row_security(p_table regclass) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = p_table) THEN
    EXECUTE pg_catalog.format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', p_table);
  END IF;
END
$$;


ALTER FUNCTION admin_private.ensure_row_security(p_table regclass) OWNER TO postgres;

--
-- Name: ensure_sync_registration(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.ensure_sync_registration(p_table text, p_entity text) RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_relation regclass := pg_catalog.to_regclass(pg_catalog.format('public.%I', p_table));
  v_table text;
  v_bucket text;
  v_expected_bucket text;
  v_has_updated_at boolean;
  v_args bytea;
  v_problems text[] := ARRAY[]::text[];
BEGIN
  IF v_relation IS NULL THEN
    RAISE EXCEPTION 'sync registration: table public.% does not exist', p_table USING ERRCODE = '42P01';
  END IF;
  SELECT 'rx_bucket' FROM pg_catalog.pg_attribute
    WHERE attrelid = v_relation AND attname = 'rx_bucket' AND attnum > 0 AND NOT attisdropped
    INTO v_expected_bucket;
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = v_relation AND attname = 'updatedAt' AND attnum > 0 AND NOT attisdropped
  ) INTO v_has_updated_at;
  SELECT e."tableName", e."bucketColumn" FROM public.rx_sync_entity e
    WHERE e.namespace = 'public' AND e.entity = p_entity
    INTO v_table, v_bucket;
  IF NOT FOUND THEN
    PERFORM public.rx_enable_sync_for_table(p_table, 'public', p_entity);
    RETURN 'registered';
  END IF;
  IF v_table IS DISTINCT FROM p_table THEN
    v_problems := v_problems || pg_catalog.format('映射：实体 %s 登记的表是 %s，预期 %s', p_entity, v_table, p_table);
  END IF;
  IF v_bucket IS DISTINCT FROM v_expected_bucket THEN
    v_problems := v_problems || pg_catalog.format(
      '分区列：登记为 %s，表上%s', COALESCE(v_bucket, '无'),
      CASE WHEN v_expected_bucket IS NULL THEN '没有 rx_bucket' ELSE '有 rx_bucket' END
    );
  END IF;
  -- 日志触发器：AFTER INSERT OR UPDATE OR DELETE，逐行，参数是（命名空间，实体名）
  v_args := pg_catalog.convert_to('public', 'UTF8') || '\x00'::bytea || pg_catalog.convert_to(p_entity, 'UTF8') || '\x00'::bytea;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = v_relation AND t.tgname = 'rx_sync_trigger' AND NOT t.tgisinternal
      AND t.tgfoid = 'public.rx_log_change_trigger()'::regprocedure AND t.tgenabled <> 'D'
      AND t.tgtype = 29 AND t.tgargs = v_args
  ) THEN
    v_problems := v_problems || pg_catalog.format('触发器：public.%s 上没有生效的 rx_sync_trigger（或参数不是 public、%s）', p_table, p_entity);
  END IF;
  -- 时间戳触发器：表有 updatedAt 时 BEFORE UPDATE 逐行
  IF v_has_updated_at AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = v_relation AND t.tgname = 'rx_timestamp_trigger' AND NOT t.tgisinternal
      AND t.tgfoid = 'public.rx_update_timestamp_trigger()'::regprocedure AND t.tgenabled <> 'D' AND t.tgtype = 19
  ) THEN
    v_problems := v_problems || pg_catalog.format('触发器：public.%s 上没有生效的 rx_timestamp_trigger', p_table);
  END IF;
  IF pg_catalog.cardinality(v_problems) > 0 THEN
    RAISE EXCEPTION 'sync registration of % deviates: %', p_entity, pg_catalog.array_to_string(v_problems, '; ')
      USING ERRCODE = '55000',
        HINT = pg_catalog.format('确认偏差之后执行 SELECT admin_private.repair_sync_registration(%L, %L)', p_table, p_entity);
  END IF;
  RETURN 'unchanged';
END
$$;


ALTER FUNCTION admin_private.ensure_sync_registration(p_table text, p_entity text) OWNER TO postgres;

--
-- Name: guard_projection(regclass); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.guard_projection(p_view regclass) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    WHERE c.oid = p_view AND c.relkind = 'v' AND c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'admin\_%'
  ) THEN
    RAISE EXCEPTION '% is not a public admin_* view', p_view USING ERRCODE = '42809';
  END IF;
  EXECUTE pg_catalog.format(
    'CREATE OR REPLACE TRIGGER reject_write INSTEAD OF INSERT OR UPDATE OR DELETE ON %s '
    'FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write()',
    p_view
  );
END $$;


ALTER FUNCTION admin_private.guard_projection(p_view regclass) OWNER TO postgres;

--
-- Name: guard_pushed_log(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.guard_pushed_log() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_limit integer;
  v_writes integer;
BEGIN
  IF pg_catalog.current_setting('rx.sync_enabled', true) IS NULL
    OR pg_catalog.current_setting('rx.sync_enabled', true) NOT IN ('true', 'false') THEN
    RETURN NEW;
  END IF;
  IF auth.uid() IS NULL OR NEW.namespace IS DISTINCT FROM 'public' OR NEW.entity IS DISTINCT FROM 'CartItem'
    OR NEW.bucket IS DISTINCT FROM 'user:' || auth.uid()::text THEN
    RAISE EXCEPTION 'pushed changes may only touch the caller''s own cart' USING ERRCODE = '42501';
  END IF;
  IF NEW.type = 'DELETE' AND pg_catalog.to_regprocedure('admin_private.tally_cart_write(uuid)') IS NOT NULL
    AND pg_catalog.strpos(
      COALESCE(pg_catalog.current_setting('admin.cart_counted_deletes', true), ''), ',' || NEW."entityId" || ','
    ) = 0 THEN
    EXECUTE 'SELECT max_writes_per_minute + max_rows FROM admin_private.cart_limits WHERE singleton' INTO v_limit;
    v_writes := admin_private.tally_cart_write(auth.uid());
    IF v_writes > v_limit THEN
      RAISE EXCEPTION 'cart deletes of missing rows are limited to % per minute', v_limit
        USING ERRCODE = '42501', DETAIL = 'cart-rate';
    END IF;
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.guard_pushed_log() OWNER TO postgres;

--
-- Name: invitation_decline_usable(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.invitation_decline_usable() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = NEW.team_id AND m.user_id = NEW.inviter_id
        AND m.can_read AND 'manage' = ANY (m.permissions) AND NEW.permissions <@ m.permissions) THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.invitation_decline_usable() OWNER TO postgres;

--
-- Name: invitation_events(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.invitation_events() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor text := auth.uid()::text;
  v_action text;
  v_details jsonb;
  v_notices jsonb := '[]'::jsonb;
  v_actor_email text;
  v_app text;
BEGIN
  IF v_actor IS NULL THEN
    RETURN NULL;
  END IF;
  -- 创建（INSERT，预期的版本号为 0）与重发（仍待接受、版本号变了）；OLD 只在 UPDATE 的分支里读
  IF TG_OP = 'INSERT' THEN
    v_action := 'invite';
    v_details := pg_catalog.jsonb_build_object('expectedVersion', 0);
  ELSIF NEW.state = 'pending' AND NEW.version <> OLD.version THEN
    v_action := 'invite';
    v_details := pg_catalog.jsonb_build_object('expectedVersion', OLD.version);
  -- 撤销：由待接受或已拒绝改成已撤销；已撤销的再撤销一次平台照样放行（版本加一），与阶段 M 之前的引擎一样记一条撤销邀请
  ELSIF NEW.state = 'revoked' AND (OLD.state <> 'revoked' OR NEW.version <> OLD.version) THEN
    v_action := 'revoke_invite';
    v_details := pg_catalog.jsonb_build_object('id', NEW.id, 'expectedVersion', OLD.version,
      'result', pg_catalog.jsonb_build_object('invitationId', NEW.id));
  ELSIF NEW.state = 'accepted' AND OLD.state <> 'accepted' THEN
    v_action := 'accept_invite';
    v_details := pg_catalog.jsonb_build_object('id', NEW.id,
      'result', pg_catalog.jsonb_build_object('userId', v_actor, 'teamId', NEW.team_id));
  ELSIF NEW.state = 'declined' AND OLD.state <> 'declined' THEN
    v_action := 'decline_invite';
    v_details := pg_catalog.jsonb_build_object('id', NEW.id,
      'result', pg_catalog.jsonb_build_object('invitationId', NEW.id));
    SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', manager, 'kind', 'invite-declined',
        'details', pg_catalog.jsonb_build_object('invitationId', NEW.id)) ORDER BY position), '[]'::jsonb)
      INTO v_notices
    FROM pg_catalog.unnest(admin_private.team_managers(NEW.team_id)) WITH ORDINALITY AS m(manager, position);
  ELSE
    RAISE EXCEPTION 'unrecognized change of invitation % in team %', NEW.id, NEW.team_id USING ERRCODE = 'P0001';
  END IF;
  IF v_action = 'invite' THEN
    v_details := v_details || pg_catalog.jsonb_build_object('id', NEW.id, 'permissions', pg_catalog.to_jsonb(NEW.permissions),
      'expiresAt', NEW.expires_at, 'result', pg_catalog.jsonb_build_object('invitationId', NEW.id, 'version', NEW.version));
  END IF;
  -- 拒绝邀请的人还不是成员：快照里的操作者取邀请的邮箱（拒绝之前已核对与登录邮箱相同）
  v_actor_email := CASE WHEN v_action = 'decline_invite' THEN NEW.email ELSE admin_private.member_email(NEW.team_id, v_actor) END;
  v_details := v_details || pg_catalog.jsonb_build_object('snapshot', pg_catalog.jsonb_build_object(
    'actor', admin_private.mask_email(v_actor_email), 'invitee', admin_private.mask_email(NEW.email),
    'role', admin_private.role_of(NEW.permissions)));
  FOR v_app IN SELECT admin_private.team_workspaces(NEW.team_id) LOOP
    PERFORM admin_private.publish_team_event(NEW.team_id, v_app, v_actor, v_action, v_details, v_notices, NULL);
  END LOOP;
  RETURN NULL;
END
$$;


ALTER FUNCTION admin_private.invitation_events() OWNER TO postgres;

--
-- Name: invitation_order(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.invitation_order() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
BEGIN
  IF NOT (NEW.permissions <@ v_vocabulary) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'unknown permission';
  END IF;
  NEW.permissions := ARRAY(SELECT v.p FROM pg_catalog.unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (NEW.permissions) ORDER BY v.i);
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.invitation_order() OWNER TO postgres;

--
-- Name: lock_members(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.lock_members(p_team_id text) RETURNS TABLE(user_id text, email text, permissions text[], generation integer, active boolean, seq bigint)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT m.user_id, m.email, m.permissions, m.generation, m.active, m.seq
  FROM rx_team.members m
  WHERE m.team_id = p_team_id
  ORDER BY m.user_id
  FOR SHARE OF m
$$;


ALTER FUNCTION admin_private.lock_members(p_team_id text) OWNER TO postgres;

--
-- Name: mask_email(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.mask_email(p_email text) RETURNS text
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $$
DECLARE
  v_at integer := pg_catalog.length(p_email) - pg_catalog.strpos(pg_catalog.reverse(p_email), '@') + 1;
BEGIN
  IF p_email IS NULL OR pg_catalog.strpos(p_email, '@') = 0 OR v_at < 2 OR v_at = pg_catalog.length(p_email) THEN
    RAISE EXCEPTION 'mask_email expects a validated email address' USING ERRCODE = '22023';
  END IF;
  RETURN pg_catalog.lower(pg_catalog.left(p_email, 1) || '***@' || pg_catalog.substr(p_email, v_at + 1));
END
$$;


ALTER FUNCTION admin_private.mask_email(p_email text) OWNER TO postgres;

--
-- Name: member_email(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.member_email(p_team_id text, p_user_id text) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_email text;
BEGIN
  SELECT m.email INTO v_email FROM rx_team.members m WHERE m.team_id = p_team_id AND m.user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the actor % has no member row in team %', p_user_id, p_team_id USING ERRCODE = 'P0001';
  END IF;
  RETURN v_email;
END
$$;


ALTER FUNCTION admin_private.member_email(p_team_id text, p_user_id text) OWNER TO postgres;

--
-- Name: member_events(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.member_events() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_actor text := auth.uid()::text;
  v_leave boolean;
  v_app text;
  v_owned record;
  v_details jsonb;
  v_notices jsonb;
  v_leftover jsonb;
  v_snapshot jsonb;
BEGIN
  -- 迁移所有者的改动不记；接受邀请让停用的成员重新启用由邀请的触发器记
  IF v_actor IS NULL OR (v_actor = NEW.user_id AND NOT OLD.active AND NEW.active) THEN
    RETURN NULL;
  END IF;
  v_leave := v_actor = NEW.user_id AND OLD.active AND NOT NEW.active;
  v_snapshot := CASE WHEN v_leave THEN pg_catalog.jsonb_build_object('actor', admin_private.mask_email(NEW.email))
    ELSE pg_catalog.jsonb_build_object('actor', admin_private.mask_email(admin_private.member_email(NEW.team_id, v_actor)),
      'member', admin_private.mask_email(NEW.email)) END;
  FOR v_app IN SELECT admin_private.team_workspaces(NEW.team_id) LOOP
    SELECT o.branches, o.requests INTO v_owned FROM admin_private.owned_work(NEW.team_id, v_app, NEW.user_id) AS o;
    v_notices := '[]'::jsonb;
    -- 角色变更：调整前后都有效、不是调整自己、权限集合变了
    IF NOT v_leave AND OLD.active AND NEW.active AND v_actor <> NEW.user_id
      AND NOT (OLD.permissions @> NEW.permissions AND OLD.permissions <@ NEW.permissions) THEN
      v_notices := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('userId', NEW.user_id, 'kind', 'role-changed',
        'details', pg_catalog.jsonb_build_object('actorId', v_actor, 'from', admin_private.role_of(OLD.permissions),
          'to', admin_private.role_of(NEW.permissions), 'permissions', pg_catalog.to_jsonb(NEW.permissions))));
    END IF;
    -- 成员离开后的遗留：失去 read、名下还有进行中的分支或变更请求时给此刻全部有效的成员管理者
    IF OLD.can_read AND NOT NEW.can_read AND v_owned.branches + v_owned.requests > 0 THEN
      v_leftover := pg_catalog.jsonb_build_object('userId', NEW.user_id, 'email', NEW.email,
        'branches', v_owned.branches, 'requests', v_owned.requests)
        || CASE WHEN v_leave THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object('removedBy', v_actor) END;
      SELECT v_notices || coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('userId', manager,
          'kind', 'member-left', 'details', v_leftover) ORDER BY position), '[]'::jsonb)
        INTO v_notices
      FROM pg_catalog.unnest(admin_private.team_managers(NEW.team_id)) WITH ORDINALITY AS m(manager, position);
    END IF;
    v_details := CASE WHEN v_leave THEN pg_catalog.jsonb_build_object(
        'result', pg_catalog.jsonb_build_object('userId', NEW.user_id, 'generation', NEW.generation,
          'previousPermissions', pg_catalog.to_jsonb(OLD.permissions), 'branches', v_owned.branches,
          'requests', v_owned.requests))
      ELSE pg_catalog.jsonb_build_object('userId', NEW.user_id, 'permissions', pg_catalog.to_jsonb(NEW.permissions),
        'active', NEW.active, 'expectedGeneration', OLD.generation,
        'result', pg_catalog.jsonb_build_object('userId', NEW.user_id, 'generation', NEW.generation,
          'previousPermissions', pg_catalog.to_jsonb(OLD.permissions), 'previousActive', OLD.active)) END;
    PERFORM admin_private.publish_team_event(NEW.team_id, v_app, v_actor, CASE WHEN v_leave THEN 'leave' ELSE 'member' END,
      v_details || pg_catalog.jsonb_build_object('snapshot', v_snapshot), v_notices,
      CASE WHEN NEW.can_read THEN NULL ELSE NEW.user_id END);
  END LOOP;
  RETURN NULL;
END
$$;


ALTER FUNCTION admin_private.member_events() OWNER TO postgres;

--
-- Name: member_leave_verified(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.member_leave_verified() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NEW.user_id = auth.uid()::text
    AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a member with a verified email can leave';
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.member_leave_verified() OWNER TO postgres;

--
-- Name: my_order_in_sync(uuid); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.my_order_in_sync(p_order_id uuid) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT CASE
    WHEN o.id IS NULL THEN NOT EXISTS (SELECT 1 FROM public.storefront_my_orders m WHERE m.id = k.id)
    ELSE EXISTS (
      SELECT 1 FROM public.storefront_my_orders m
      WHERE m.id = o.id
        AND (m."userId", m.number, m.amount, m.status, m.note, m.items, m."placedAt", m."createdBy", m."updatedBy")
          IS NOT DISTINCT FROM (o."customerId", o.number, o.amount, o.status, o.note, admin_private.my_order_items(o.id),
            o."placedAt", o."customerId"::text, o."customerId"::text)
    )
  END
  FROM (SELECT p_order_id AS id) k
  LEFT JOIN public.admin_orders o ON o.id = k.id AND o.source = 'customer'
$$;


ALTER FUNCTION admin_private.my_order_in_sync(p_order_id uuid) OWNER TO postgres;

--
-- Name: my_order_items(uuid); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.my_order_items(p_order_id uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('name', i.name, 'unitPrice', i."unitPrice", 'quantity', i.quantity)
    ORDER BY i.name COLLATE "C", i.id), '[]'::jsonb)
  FROM public.admin_order_items i WHERE i."orderId" = p_order_id
$$;


ALTER FUNCTION admin_private.my_order_items(p_order_id uuid) OWNER TO postgres;

--
-- Name: number_mainline(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.number_mainline() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  previous bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE admin_private.commits SET mainline_seq = 0
    WHERE team_id = NEW.team_id AND app_id = NEW.app_id AND id = NEW.head AND mainline_seq IS NULL;
    RETURN NULL;
  END IF;
  IF NEW.head IS NOT DISTINCT FROM OLD.head THEN
    RETURN NULL;
  END IF;
  SELECT c.mainline_seq INTO previous FROM admin_private.commits c
  WHERE c.team_id = NEW.team_id AND c.app_id = NEW.app_id AND c.id = OLD.head;
  IF previous IS NULL THEN
    RAISE EXCEPTION 'The shared head % of %/% has no mainline position', OLD.head, NEW.team_id, NEW.app_id;
  END IF;
  UPDATE admin_private.commits SET mainline_seq = previous + 1
  WHERE team_id = NEW.team_id AND app_id = NEW.app_id AND id = NEW.head AND first_parent = OLD.head
    AND mainline_seq IS NULL;
  -- 新头已经带序号且在旧头之后：批量写入的规模种子（基准与集成用例经迁移所有者连接一次写下整段主干并编好序号）
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM admin_private.commits c
    WHERE c.team_id = NEW.team_id AND c.app_id = NEW.app_id AND c.id = NEW.head AND c.mainline_seq > previous
  ) THEN
    RAISE EXCEPTION 'The new shared head % of %/% does not extend the main line from %', NEW.head, NEW.team_id,
      NEW.app_id, OLD.head;
  END IF;
  RETURN NULL;
END $$;


ALTER FUNCTION admin_private.number_mainline() OWNER TO postgres;

--
-- Name: order_apply(jsonb, text, text[]); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.order_apply(p_command jsonb, p_user text, p_permissions text[]) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
  v_type text := p_command ->> 'type';
  v_team text := p_command ->> 'teamId';
  v_app text := p_command ->> 'appId';
  v_order public.admin_orders%ROWTYPE;
  v_fields jsonb;
  v_items jsonb;
  v_id uuid;
  v_amount numeric;
  v_note text := p_command ->> 'note';
  v_next text;
BEGIN
  IF v_note IS NOT NULL AND pg_catalog.char_length(v_note) > 500 THEN
    PERFORM admin_private.order_reject('invalid', '处理备注至多 500 个字');
  END IF;
  IF v_type = 'create' THEN
    v_fields := COALESCE(p_command -> 'order', '{}'::jsonb);
    IF v_fields ->> 'id' IS NULL OR v_fields ->> 'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM admin_private.order_reject('invalid', '订单的标识不对');
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_fields) AS k WHERE k NOT IN ('id', 'number', 'amount')) THEN
      PERFORM admin_private.order_reject('invalid', '建单只接受订单号与金额');
    END IF;
    IF COALESCE(pg_catalog.btrim(v_fields ->> 'number'), '') = '' THEN
      PERFORM admin_private.order_reject('invalid', '订单号不能为空');
    END IF;
    PERFORM admin_private.order_check_amount(v_fields);
    v_amount := COALESCE((v_fields ->> 'amount')::numeric, 0);
    v_id := (v_fields ->> 'id')::uuid;
    IF EXISTS (SELECT 1 FROM public.admin_orders o WHERE o.id = v_id) THEN
      PERFORM admin_private.order_reject('exists', '这张订单已经存在');
    END IF;
    v_items := COALESCE(p_command -> 'items', '[]'::jsonb);
    PERFORM admin_private.order_check_items(v_items);
    INSERT INTO public.admin_orders (id, "teamId", "appId", number, amount, "createdBy", "updatedBy")
    VALUES (v_id, v_team, v_app, v_fields ->> 'number', v_amount, p_user, p_user)
    RETURNING * INTO v_order;
    INSERT INTO public.admin_order_items (id, "teamId", "appId", "orderId", name, "unitPrice", quantity, "createdBy", "updatedBy")
    SELECT (i ->> 'id')::uuid, v_team, v_app, v_id, i ->> 'name', (i ->> 'unitPrice')::numeric, (i ->> 'quantity')::integer, p_user, p_user
    FROM pg_catalog.jsonb_array_elements(v_items) AS i;
    PERFORM admin_private.order_changed(v_id);
    RETURN pg_catalog.jsonb_build_object('orderId', v_id, 'revision', v_order.revision);
  END IF;

  IF v_type NOT IN ('update', 'delete', 'confirm', 'complete', 'cancel', 'note') THEN
    PERFORM admin_private.order_reject('invalid', '不认识的订单操作');
  END IF;
  SELECT * INTO v_order FROM public.admin_orders o
  WHERE o.id = (p_command ->> 'orderId')::uuid AND o."teamId" = v_team AND o."appId" = v_app
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM admin_private.order_reject('not_found', '云端已不存在这张订单');
  END IF;

  -- 状态与处理备注（ADMIN-US-287）：不带修订号，两种来源都按状态机裁决，这是它们唯一的并发裁决；两人同时处理时先到的生效，
  -- 后到的按状态规则被拒（契约 C14）。成员建的订单要不按状态机改状态，只经带修订号的改单（见下）
  IF v_type IN ('confirm', 'complete', 'cancel', 'note') THEN
    v_next := CASE v_type
      WHEN 'confirm' THEN CASE WHEN v_order.status = 'pending' THEN 'confirmed' END
      WHEN 'complete' THEN CASE WHEN v_order.status = 'confirmed' THEN 'completed' END
      WHEN 'cancel' THEN CASE WHEN v_order.status IN ('pending', 'confirmed') THEN 'cancelled' END
      ELSE CASE WHEN v_order.status IN ('pending', 'confirmed') THEN v_order.status END
    END;
    IF v_next IS NULL THEN
      PERFORM admin_private.order_reject('state', CASE v_type
        WHEN 'confirm' THEN '只有待处理的订单能确认'
        WHEN 'complete' THEN '只有已确认的订单能完成'
        WHEN 'cancel' THEN '只有待处理与已确认的订单能取消'
        ELSE '已完成与已取消的订单不能再改' END);
    END IF;
    UPDATE public.admin_orders o SET
      status = v_next,
      note = CASE WHEN p_command ? 'note' THEN NULLIF(pg_catalog.btrim(v_note), '') ELSE o.note END,
      revision = o.revision + 1,
      "updatedBy" = p_user
    WHERE o.id = v_order.id
    RETURNING * INTO v_order;
    PERFORM admin_private.order_changed(v_order.id);
    RETURN pg_catalog.jsonb_build_object('orderId', v_order.id, 'revision', v_order.revision, 'orderStatus', v_order.status);
  END IF;

  IF v_order.revision IS DISTINCT FROM (p_command ->> 'baseRevision')::integer THEN
    PERFORM admin_private.order_reject('stale', '这张订单已被他人修改');
  END IF;

  IF v_type = 'delete' THEN
    -- 用户下的订单：只有已取消的才能删除，且要 manage（垃圾订单的清理出路，ADMIN-US-287 AC#15）
    IF v_order.source = 'customer' AND v_order.status <> 'cancelled' THEN
      PERFORM admin_private.order_reject('state', '用户下的订单只有已取消的才能删除');
    END IF;
    IF v_order.source = 'customer' AND NOT ('manage' = ANY (p_permissions)) THEN
      PERFORM admin_private.order_reject('forbidden', '删除用户下的订单要有成员管理权限');
    END IF;
    DELETE FROM public.admin_orders o WHERE o.id = v_order.id;
    PERFORM admin_private.order_changed(v_order.id);
    RETURN pg_catalog.jsonb_build_object('orderId', v_order.id);
  END IF;

  -- 用户下的订单：明细与金额不可改，订单号、来源、下单人与下单时间也不可改，状态只经状态动作改变（ADMIN-US-287 AC#5、AC#14）
  IF v_order.source = 'customer' THEN
    PERFORM admin_private.order_reject('invalid', '用户下的订单明细与金额不可改');
  END IF;

  -- 改单（到这里的都是成员建的订单，修订号已核对）：订单的字段与订单项（新增或修改、删除）；状态不受状态机约束，四种中的任何一种都行
  v_fields := COALESCE(p_command -> 'order', '{}'::jsonb);
  IF EXISTS (SELECT 1 FROM pg_catalog.jsonb_object_keys(v_fields) AS k WHERE k NOT IN ('number', 'amount', 'status')) THEN
    PERFORM admin_private.order_reject('invalid', '改单只能改订单号、金额与状态；工作台归属不能修改');
  END IF;
  IF v_fields ? 'number' AND COALESCE(pg_catalog.btrim(v_fields ->> 'number'), '') = '' THEN
    PERFORM admin_private.order_reject('invalid', '订单号不能为空');
  END IF;
  IF v_fields ? 'status' AND (
    pg_catalog.jsonb_typeof(v_fields -> 'status') <> 'string'
    OR v_fields ->> 'status' NOT IN ('pending', 'confirmed', 'completed', 'cancelled')
  ) THEN
    PERFORM admin_private.order_reject('invalid', '订单状态只能是待处理、已确认、已完成或已取消');
  END IF;
  PERFORM admin_private.order_check_amount(v_fields);
  v_items := COALESCE(p_command -> 'items', '{}'::jsonb);
  PERFORM admin_private.order_check_items(COALESCE(v_items -> 'upsert', '[]'::jsonb));
  -- 改到的订单项要么是新的，要么就属于这张订单
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(COALESCE(v_items -> 'upsert', '[]'::jsonb)) AS i
    JOIN public.admin_order_items x ON x.id = (i ->> 'id')::uuid
    WHERE x."orderId" <> v_order.id OR x."teamId" <> v_team OR x."appId" <> v_app
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(COALESCE(v_items -> 'upsert', '[]'::jsonb)) AS i
    WHERE i ? 'orderId' AND i ->> 'orderId' IS DISTINCT FROM v_order.id::text
  ) THEN
    PERFORM admin_private.order_reject('invalid', '订单项只能挂在它所属的订单上');
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_items -> 'delete', '[]'::jsonb)) AS d(id)
    WHERE NOT EXISTS (SELECT 1 FROM public.admin_order_items x WHERE x.id = d.id::uuid AND x."orderId" = v_order.id)
  ) THEN
    PERFORM admin_private.order_reject('not_found', '要删除的订单项云端已不存在');
  END IF;
  UPDATE public.admin_orders o SET
    number = COALESCE(v_fields ->> 'number', o.number),
    amount = COALESCE((v_fields ->> 'amount')::numeric, o.amount),
    status = COALESCE(v_fields ->> 'status', o.status),
    revision = o.revision + 1,
    "updatedBy" = p_user
  WHERE o.id = v_order.id
  RETURNING * INTO v_order;
  DELETE FROM public.admin_order_items x
  WHERE x."orderId" = v_order.id AND x.id IN (
    SELECT d.id::uuid FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_items -> 'delete', '[]'::jsonb)) AS d(id)
  );
  INSERT INTO public.admin_order_items AS x (id, "teamId", "appId", "orderId", name, "unitPrice", quantity, "createdBy", "updatedBy")
  SELECT (i ->> 'id')::uuid, v_team, v_app, v_order.id, i ->> 'name', (i ->> 'unitPrice')::numeric, (i ->> 'quantity')::integer, p_user, p_user
  FROM pg_catalog.jsonb_array_elements(COALESCE(v_items -> 'upsert', '[]'::jsonb)) AS i
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, "unitPrice" = EXCLUDED."unitPrice", quantity = EXCLUDED.quantity,
    "updatedBy" = EXCLUDED."updatedBy"
  WHERE (x.name, x."unitPrice", x.quantity) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED."unitPrice", EXCLUDED.quantity);
  -- 订单项的数量受上限约束：改完之后整张再数一次
  IF (SELECT pg_catalog.count(*) FROM public.admin_order_items x WHERE x."orderId" = v_order.id)
     > (SELECT l.max_items FROM admin_private.order_limits l WHERE l.singleton) THEN
    PERFORM admin_private.order_reject('invalid', pg_catalog.format('一张订单至多 %s 条订单项', (SELECT l.max_items FROM admin_private.order_limits l WHERE l.singleton)));
  END IF;
  PERFORM admin_private.order_changed(v_order.id);
  RETURN pg_catalog.jsonb_build_object('orderId', v_order.id, 'revision', v_order.revision);
END
$_$;


ALTER FUNCTION admin_private.order_apply(p_command jsonb, p_user text, p_permissions text[]) OWNER TO postgres;

--
-- Name: order_changed(uuid); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.order_changed(p_order_id uuid) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_order public.admin_orders%ROWTYPE;
BEGIN
  IF admin_private.my_order_in_sync(p_order_id) THEN
    RETURN;
  END IF;
  SELECT * INTO v_order FROM public.admin_orders o WHERE o.id = p_order_id AND o.source = 'customer';
  IF NOT FOUND THEN
    DELETE FROM public.storefront_my_orders m WHERE m.id = p_order_id;
    RETURN;
  END IF;
  -- 副本落在别人的个人分区里（下单人一栏被改过）：先删掉，平台在那个分区记一次删除，那个账号拉取之后本机也不再有它；
  -- 再在下单人的分区重新建
  DELETE FROM public.storefront_my_orders m WHERE m.id = v_order.id AND m."userId" <> v_order."customerId";
  INSERT INTO public.storefront_my_orders AS m (id, "userId", number, amount, status, note, items, "placedAt", "createdBy", "updatedBy")
  VALUES (v_order.id, v_order."customerId", v_order.number, v_order.amount, v_order.status, v_order.note,
    admin_private.my_order_items(v_order.id), v_order."placedAt", v_order."customerId"::text, v_order."customerId"::text)
  ON CONFLICT (id) DO UPDATE SET number = EXCLUDED.number, amount = EXCLUDED.amount, status = EXCLUDED.status,
    note = EXCLUDED.note, items = EXCLUDED.items, "placedAt" = EXCLUDED."placedAt", "createdBy" = EXCLUDED."createdBy",
    "updatedBy" = EXCLUDED."updatedBy";
END
$$;


ALTER FUNCTION admin_private.order_changed(p_order_id uuid) OWNER TO postgres;

--
-- Name: order_check_amount(jsonb); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.order_check_amount(p_fields jsonb) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT (p_fields ? 'amount') THEN
    RETURN;
  END IF;
  IF pg_catalog.jsonb_typeof(p_fields -> 'amount') <> 'number' THEN
    PERFORM admin_private.order_reject('invalid', '金额要是数字');
  END IF;
  IF (p_fields ->> 'amount')::numeric < 0 THEN
    PERFORM admin_private.order_reject('invalid', '金额不能为负');
  END IF;
  IF pg_catalog.round((p_fields ->> 'amount')::numeric, 2) >= 10000000000 THEN
    PERFORM admin_private.order_reject('invalid', '金额超出上限');
  END IF;
END
$$;


ALTER FUNCTION admin_private.order_check_amount(p_fields jsonb) OWNER TO postgres;

--
-- Name: order_check_items(jsonb); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.order_check_items(p_items jsonb) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $_$
DECLARE
  v_limits admin_private.order_limits%ROWTYPE;
  v_item jsonb;
  v_index integer := 0;
  v_quantity numeric;
  v_price numeric;
BEGIN
  SELECT * INTO v_limits FROM admin_private.order_limits WHERE singleton;
  IF pg_catalog.jsonb_typeof(p_items) <> 'array' THEN
    PERFORM admin_private.order_reject('invalid', '订单项格式不对');
  END IF;
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(p_items) LOOP
    v_index := v_index + 1;
    IF v_item ->> 'id' IS NULL OR v_item ->> 'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM admin_private.order_reject('invalid', pg_catalog.format('第 %s 条订单项的标识不对', v_index));
    END IF;
    IF COALESCE(pg_catalog.btrim(v_item ->> 'name'), '') = '' THEN
      PERFORM admin_private.order_reject('invalid', pg_catalog.format('第 %s 条订单项缺少品名', v_index));
    END IF;
    v_price := CASE WHEN pg_catalog.jsonb_typeof(v_item -> 'unitPrice') = 'number' THEN (v_item ->> 'unitPrice')::numeric END;
    IF v_price IS NULL OR v_price < 0 OR pg_catalog.round(v_price, 2) >= 10000000000 THEN
      PERFORM admin_private.order_reject('invalid', pg_catalog.format('第 %s 条订单项（%s）的单价不对', v_index, v_item ->> 'name'));
    END IF;
    v_quantity := CASE WHEN pg_catalog.jsonb_typeof(v_item -> 'quantity') = 'number' THEN (v_item ->> 'quantity')::numeric END;
    IF v_quantity IS NULL OR v_quantity <> pg_catalog.trunc(v_quantity) OR v_quantity < 1 OR v_quantity > v_limits.max_quantity THEN
      PERFORM admin_private.order_reject(
        'invalid',
        pg_catalog.format('第 %s 条订单项（%s）的数量要在 1～%s 之间', v_index, v_item ->> 'name', v_limits.max_quantity)
      );
    END IF;
  END LOOP;
  IF v_index > v_limits.max_items THEN
    PERFORM admin_private.order_reject('invalid', pg_catalog.format('一张订单至多 %s 条订单项', v_limits.max_items));
  END IF;
END
$_$;


ALTER FUNCTION admin_private.order_check_items(p_items jsonb) OWNER TO postgres;

--
-- Name: order_reject(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.order_reject(p_reason text, p_message text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  RAISE EXCEPTION 'order operation rejected: %', p_reason USING ERRCODE = 'ZA284', DETAIL = p_reason, HINT = p_message;
END
$$;


ALTER FUNCTION admin_private.order_reject(p_reason text, p_message text) OWNER TO postgres;

--
-- Name: order_workspace_immutable(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.order_workspace_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF NEW."teamId" IS DISTINCT FROM OLD."teamId" OR NEW."appId" IS DISTINCT FROM OLD."appId" THEN
    RAISE EXCEPTION 'order workspace cannot change' USING ERRCODE = 'ZA284', DETAIL = 'invalid';
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.order_workspace_immutable() OWNER TO postgres;

--
-- Name: owned_work(text, text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.owned_work(p_team_id text, p_app_id text, p_user_id text) RETURNS TABLE(branches bigint, requests bigint)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT
    (SELECT pg_catalog.count(*) FROM admin_private.task_states s
     WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.owner_id = p_user_id
       AND s.archived_at IS NULL AND s.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM admin_private.prs p
         WHERE p.team_id = s.team_id AND p.app_id = s.app_id AND p.task_id = s.task_id AND p.status = 'merged')
       AND NOT EXISTS (SELECT 1 FROM admin_private.tasks n
         WHERE n.team_id = s.team_id AND n.app_id = s.app_id AND n.succeeded_from = s.task_id)),
    (SELECT pg_catalog.count(*) FROM admin_private.prs p
     JOIN admin_private.task_states s ON s.team_id = p.team_id AND s.app_id = p.app_id AND s.task_id = p.task_id
     WHERE p.team_id = p_team_id AND p.app_id = p_app_id AND s.owner_id = p_user_id AND p.status IN ('draft', 'review'))
$$;


ALTER FUNCTION admin_private.owned_work(p_team_id text, p_app_id text, p_user_id text) OWNER TO postgres;

--
-- Name: publish_catalog_item(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.publish_catalog_item() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_deployed record;
  v_old_in_scope boolean := false;
  v_new_public boolean := false;
BEGIN
  SELECT * INTO v_deployed FROM admin_private.deployed_workspace();
  IF TG_OP <> 'DELETE' AND NEW.entity = 'CatalogItem' THEN
    v_new_public := NEW.team_id = v_deployed.team_id AND NEW.app_id = v_deployed.app_id
      AND COALESCE(NEW.fields ->> 'visibility', '') = 'public';
  END IF;
  -- 旧行是部署的工作台的商品：新行不再公开（删除、改为内部、换成别的实体）时从投影移除
  IF TG_OP <> 'INSERT' AND OLD.entity = 'CatalogItem' AND admin_private.canonical_uuid(OLD.record_id) THEN
    v_old_in_scope := OLD.team_id = v_deployed.team_id AND OLD.app_id = v_deployed.app_id;
  END IF;
  IF v_new_public AND pg_catalog.abs(pg_catalog.round((NEW.fields ->> 'price')::numeric, 2)) >= 10000000000 THEN
    RAISE EXCEPTION 'catalog item price does not fit the public catalog: %', NEW.record_id
      USING ERRCODE = 'ZA282', DETAIL = 'price-range';
  END IF;
  IF v_new_public THEN
    -- 只在公开字段变化时写：名称、分类、售价都没变就不动投影，不写公开日志、不广播
    INSERT INTO public.published_catalog_items AS p (id, name, category, price)
    VALUES (NEW.record_id::uuid, NEW.fields ->> 'name', NEW.fields ->> 'category', (NEW.fields ->> 'price')::numeric(12, 2))
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
      WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price);
  ELSIF v_old_in_scope THEN
    DELETE FROM public.published_catalog_items WHERE id = OLD.record_id::uuid;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END
$$;


ALTER FUNCTION admin_private.publish_catalog_item() OWNER TO postgres;

--
-- Name: publish_team_event(text, text, text, text, jsonb, jsonb, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.publish_team_event(p_team_id text, p_app_id text, p_actor text, p_action text, p_details jsonb, p_notices jsonb, p_revoked text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_at bigint := (extract(epoch FROM pg_catalog.now()) * 1000)::bigint;
  v_id text := pg_catalog.gen_random_uuid()::text;
  v_operation text := admin_private.team_operation();
  v_revision bigint;
  v_topic text := 'collab:' || p_team_id || ':' || p_app_id;
  v_recipients jsonb;
BEGIN
  INSERT INTO public.admin_audit (team_id, app_id, id, actor_id, action, details, created_at, pr_id, thread_id)
  VALUES (p_team_id, p_app_id, v_id, p_actor, p_action,
    pg_catalog.jsonb_build_object('id', v_id, 'actorId', p_actor, 'action', p_action, 'operationId', v_operation, 'at', v_at,
      'details', p_details || pg_catalog.jsonb_build_object('type', p_action, 'operationId', v_operation)),
    pg_catalog.to_timestamp(v_at / 1000.0), NULL, NULL);
  INSERT INTO admin_private.notifications (team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at, kind, details)
  SELECT p_team_id, p_app_id, pg_catalog.gen_random_uuid()::text, n.value ->> 'userId', NULL, NULL, NULL, false, v_at,
    n.value ->> 'kind', n.value -> 'details'
  FROM pg_catalog.jsonb_array_elements(p_notices) WITH ORDINALITY AS n(value, position)
  ORDER BY n.position;
  UPDATE public.admin_workspace_versions v SET revision = v.revision + 1, audit_count = v.audit_count + 1
  WHERE v.team_id = p_team_id AND v.app_id = p_app_id
  RETURNING v.revision INTO v_revision;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'the workspace version of %/% is missing', p_team_id, p_app_id USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(pg_catalog.jsonb_agg(DISTINCT r.id ORDER BY r.id), '[]'::jsonb) INTO v_recipients
  FROM (SELECT n.value ->> 'userId' COLLATE "C" AS id FROM pg_catalog.jsonb_array_elements(p_notices) AS n(value)) AS r;
  PERFORM admin_private.broadcast(pg_catalog.jsonb_build_object('revision', v_revision,
    'kinds', CASE WHEN pg_catalog.jsonb_array_length(p_notices) > 0 THEN '["members", "notices", "audit"]'::jsonb
      ELSE '["members", "audit"]'::jsonb END,
    'prIds', '[]'::jsonb, 'noticeUserIds', v_recipients), 'changed', v_topic);
  IF p_revoked IS NOT NULL THEN
    PERFORM admin_private.broadcast(
      pg_catalog.jsonb_build_object('revision', v_revision, 'userIds', pg_catalog.jsonb_build_array(p_revoked)), 'revoked', v_topic);
  END IF;
END
$$;


ALTER FUNCTION admin_private.publish_team_event(p_team_id text, p_app_id text, p_actor text, p_action text, p_details jsonb, p_notices jsonb, p_revoked text) OWNER TO postgres;

--
-- Name: reject_branch_log(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.reject_branch_log() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  RAISE EXCEPTION 'log branches other than main are not used by this deployment' USING ERRCODE = '42501';
END
$$;


ALTER FUNCTION admin_private.reject_branch_log() OWNER TO postgres;

--
-- Name: reject_projection_write(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.reject_projection_write() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  RAISE EXCEPTION 'admin projections are read-only'
    USING ERRCODE = '42501',
      DETAIL = pg_catalog.format('%s on %I.%I is rejected', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME),
      HINT = 'Change shared data through the collaboration command endpoint';
END $$;


ALTER FUNCTION admin_private.reject_projection_write() OWNER TO postgres;

--
-- Name: repair_sync_registration(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.repair_sync_registration(p_table text, p_entity text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM public.rx_enable_sync_for_table(p_table, 'public', p_entity);
END
$$;


ALTER FUNCTION admin_private.repair_sync_registration(p_table text, p_entity text) OWNER TO postgres;

--
-- Name: role_of(text[]); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.role_of(p_permissions text[]) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT CASE
    WHEN p_permissions @> ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[] AND p_permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[] THEN 'admin'
    WHEN p_permissions @> ARRAY['read', 'edit', 'comment', 'review', 'merge']::text[] AND p_permissions <@ ARRAY['read', 'edit', 'comment', 'review', 'merge']::text[] THEN 'merger'
    WHEN p_permissions @> ARRAY['read', 'edit', 'comment']::text[] AND p_permissions <@ ARRAY['read', 'edit', 'comment']::text[] THEN 'editor'
    WHEN p_permissions @> ARRAY['read', 'comment', 'review']::text[] AND p_permissions <@ ARRAY['read', 'comment', 'review']::text[] THEN 'reviewer'
    WHEN p_permissions @> ARRAY['read']::text[] AND p_permissions <@ ARRAY['read']::text[] THEN 'viewer'
    ELSE 'custom'
  END
$$;


ALTER FUNCTION admin_private.role_of(p_permissions text[]) OWNER TO postgres;

--
-- Name: storefront_caller(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.storefront_caller(p_initiator text) RETURNS uuid
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'storefront operations need a signed-in, verified account' USING ERRCODE = '42501', DETAIL = 'unauthenticated';
  END IF;
  IF p_initiator IS DISTINCT FROM auth.uid()::text THEN
    RAISE EXCEPTION 'storefront operation initiator is not the caller' USING ERRCODE = '42501', DETAIL = 'initiator';
  END IF;
  RETURN auth.uid();
END
$$;


ALTER FUNCTION admin_private.storefront_caller(p_initiator text) OWNER TO postgres;

--
-- Name: tally_cart_write(uuid); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.tally_cart_write(p_user uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_writes integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-cart:' || p_user::text, 0));
  INSERT INTO admin_private.cart_writes AS w (user_id, window_start, writes)
  VALUES (p_user, pg_catalog.date_trunc('minute', pg_catalog.now()), 1)
  ON CONFLICT (user_id) DO UPDATE SET
    writes = CASE WHEN w.window_start >= EXCLUDED.window_start THEN w.writes + 1 ELSE 1 END,
    window_start = GREATEST(w.window_start, EXCLUDED.window_start)
  RETURNING w.writes INTO v_writes;
  RETURN v_writes;
END
$$;


ALTER FUNCTION admin_private.tally_cart_write(p_user uuid) OWNER TO postgres;

--
-- Name: task_state_on_insert(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.task_state_on_insert() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  INSERT INTO admin_private.task_states (team_id, app_id, task_id, name, owner_id)
    VALUES (NEW.team_id, NEW.app_id, NEW.id, NEW.name, NEW.owner_id)
    ON CONFLICT (team_id, app_id, task_id) DO NOTHING;
  RETURN NULL;
END $$;


ALTER FUNCTION admin_private.task_state_on_insert() OWNER TO postgres;

--
-- Name: task_state_past_owner(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.task_state_past_owner() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  IF cardinality(NEW.past_owners) = 0 THEN
    NEW.past_owners := ARRAY[NEW.owner_id];
  END IF;
  RETURN NEW;
END $$;


ALTER FUNCTION admin_private.task_state_past_owner() OWNER TO postgres;

--
-- Name: team_cleanup(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.team_cleanup() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM admin_private.workspaces w WHERE w.team_id = OLD.team_id) THEN
    RETURN NULL;
  END IF;
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = OLD.team_id FOR UPDATE;
  DELETE FROM rx_team.invitations i WHERE i.team_id = OLD.team_id;
  DELETE FROM rx_team.members m WHERE m.team_id = OLD.team_id;
  DELETE FROM rx_team.teams t WHERE t.team_id = OLD.team_id;
  RETURN NULL;
END
$$;


ALTER FUNCTION admin_private.team_cleanup() OWNER TO postgres;

--
-- Name: team_managers(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.team_managers(p_team_id text) RETURNS text[]
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT pg_catalog.array_agg(m.user_id ORDER BY m.seq)
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.can_read AND 'manage' = ANY (m.permissions)
$$;


ALTER FUNCTION admin_private.team_managers(p_team_id text) OWNER TO postgres;

--
-- Name: team_operation(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.team_operation() RETURNS text
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_operation text := pg_catalog.current_setting('admin.team_operation', true);
BEGIN
  IF v_operation IS NULL OR v_operation = '' THEN
    v_operation := pg_catalog.set_config('admin.team_operation', pg_catalog.gen_random_uuid()::text, true);
  END IF;
  RETURN v_operation;
END
$$;


ALTER FUNCTION admin_private.team_operation() OWNER TO postgres;

--
-- Name: team_workspaces(text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.team_workspaces(p_team_id text) RETURNS SETOF text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  RETURN QUERY SELECT w.app_id FROM admin_private.workspaces w WHERE w.team_id = p_team_id ORDER BY w.app_id COLLATE "C";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'team % has no Admin workspace to record the member change in', p_team_id USING ERRCODE = 'P0001';
  END IF;
END
$$;


ALTER FUNCTION admin_private.team_workspaces(p_team_id text) OWNER TO postgres;

--
-- Name: unguarded_projections(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.unguarded_projections() RETURNS SETOF text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT c.relname::text FROM pg_catalog.pg_class c
  WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' AND c.relname LIKE 'admin\_%'
    AND (
      SELECT count(*) FROM pg_catalog.pg_trigger t
      WHERE t.tgrelid = c.oid AND NOT t.tgisinternal AND t.tgenabled <> 'D' AND t.tgtype = 93
        AND t.tgfoid = 'admin_private.reject_projection_write()'::pg_catalog.regprocedure
    ) <> 1
  ORDER BY 1
$$;


ALTER FUNCTION admin_private.unguarded_projections() OWNER TO postgres;

--
-- Name: unverified_read_paths(); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.unverified_read_paths() RETURNS SETOF text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  WITH definitions AS (
    SELECT 'function ' || n.nspname || '.' || p.proname AS name, pg_catalog.pg_get_functiondef(p.oid) AS body,
      pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
        OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS reachable
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'admin_private') AND p.prokind = 'f'
      AND p.prorettype <> 'pg_catalog.trigger'::pg_catalog.regtype
      AND p.proname NOT IN ('caller_verified', 'unverified_read_paths')
    UNION ALL
    SELECT 'view ' || n.nspname || '.' || c.relname, pg_catalog.pg_get_viewdef(c.oid),
      pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') OR pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT')
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname IN ('public', 'admin_private')
  )
  SELECT d.name FROM definitions d
  WHERE (
      -- 三个判定函数自己必须调用 caller_verified()
      d.name IN ('function admin_private.can_read', 'function admin_private.can_manage', 'function admin_private.can_read_topic')
      AND d.body NOT LIKE '%caller_verified()%'
    ) OR (
      -- 其余直接读成员行的函数与视图：经判定函数、调用 caller_verified() 或自己核对邮箱验证
      d.name NOT IN ('function admin_private.can_read', 'function admin_private.can_manage', 'function admin_private.can_read_topic')
      AND d.body LIKE '%admin_private.memberships%'
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
    ) OR (
      -- 客户端调得到、直接读平台成员表或邀请表的 Admin 函数与视图（ADMIN-US-290 阶段 M）：同样要核对邮箱验证，或经授权快照判定
      d.reachable AND pg_catalog.left(d.name, 24) <> 'function public.rx_team_'
      AND (d.body LIKE '%rx_team.members%' OR d.body LIKE '%rx_team.invitations%')
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
      AND d.body NOT LIKE '%rx_caller_scopes(%'
    )
  ORDER BY 1
$$;


ALTER FUNCTION admin_private.unverified_read_paths() OWNER TO postgres;

--
-- Name: admin_audit_page(text, text, bigint, integer, text, text, text[], text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_audit_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text DEFAULT NULL::text, p_thread_id text DEFAULT NULL::text, p_actions text[] DEFAULT NULL::text[], p_actor_id text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_before bigint := coalesce(p_before, 9223372036854775807);
  v_page jsonb;
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 101 THEN
    RAISE EXCEPTION 'admin_audit_page reads 1 to 101 events per page' USING ERRCODE = '22023';
  END IF;
  -- 动作名数组：一维、1～32 个、不含空值（多维数组 unnest 后同样逐个检查，不依赖求值顺序）
  IF p_actions IS NOT NULL AND (cardinality(p_actions) NOT BETWEEN 1 AND 32 OR array_ndims(p_actions) <> 1
      OR EXISTS (SELECT 1 FROM unnest(p_actions) AS x(action) WHERE x.action IS NULL)) THEN
    RAISE EXCEPTION 'admin_audit_page filters by 1 to 32 non-null actions' USING ERRCODE = '22023';
  END IF;
  IF (p_pr_id IS NOT NULL OR p_thread_id IS NOT NULL) AND (p_actions IS NOT NULL OR p_actor_id IS NOT NULL) THEN
    RAISE EXCEPTION 'admin_audit_page filters by change request or thread, or by actions and actor, not both'
      USING ERRCODE = '22023';
  END IF;
  IF p_pr_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.pr_id = p_pr_id AND a.seq < v_before
            AND (p_thread_id IS NULL OR a.thread_id = p_thread_id) AND a.action NOT IN ('subscribe', 'read_notice')
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.pr_id = p_pr_id AND r.seq < v_before
            AND (p_thread_id IS NULL OR r.thread_id = p_thread_id) AND r.action NOT IN ('subscribe', 'read_notice')
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_thread_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.thread_id = p_thread_id AND a.seq < v_before
            AND a.action NOT IN ('subscribe', 'read_notice')
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.thread_id = p_thread_id AND r.seq < v_before
            AND r.action NOT IN ('subscribe', 'read_notice')
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_actions IS NOT NULL AND p_actor_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details
      FROM (SELECT DISTINCT x.action FROM unnest(p_actions) AS x(action) WHERE x.action NOT IN ('subscribe', 'read_notice')) s
      CROSS JOIN LATERAL (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.actor_id = p_actor_id AND a.action = s.action
            AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.actor_id = p_actor_id AND r.action = s.action
            AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u
      ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_actions IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details
      FROM (SELECT DISTINCT x.action FROM unnest(p_actions) AS x(action) WHERE x.action NOT IN ('subscribe', 'read_notice')) s
      CROSS JOIN LATERAL (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.action = s.action AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.action = s.action AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u
      ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSIF p_actor_id IS NOT NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.actor_id = p_actor_id
            AND a.action NOT IN ('subscribe', 'read_notice') AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.actor_id = p_actor_id
            AND r.action NOT IN ('subscribe', 'read_notice') AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'seq', e.seq, 'details', e.details) ORDER BY e.seq DESC), '[]')
    INTO v_page
    FROM (
      SELECT u.id, u.seq, u.details FROM (
        (SELECT a.id, a.seq, a.details FROM public.admin_audit a
          WHERE a.team_id = p_team_id AND a.app_id = p_app_id AND a.action NOT IN ('subscribe', 'read_notice')
            AND a.seq < v_before
          ORDER BY a.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT r.id, r.seq, r.details FROM admin_private.audit_archive r
          WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.action NOT IN ('subscribe', 'read_notice')
            AND r.seq < v_before
          ORDER BY r.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) e;
  END IF;
  RETURN v_page;
END $$;


ALTER FUNCTION public.admin_audit_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text, p_thread_id text, p_actions text[], p_actor_id text) OWNER TO postgres;

--
-- Name: admin_branch_overview(text, text, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_branch_overview(p_team_id text, p_app_id text, p_task_ids text[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT (
    SELECT coalesce(jsonb_object_agg(t.id, jsonb_build_object(
      'ahead', (
        WITH RECURSIVE walk AS (
          SELECT c.id, c.first_parent, 1 AS depth FROM admin_private.commits c
          WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = r.head AND c.id IS DISTINCT FROM t.base
          UNION ALL
          SELECT c.id, c.first_parent, walk.depth + 1 FROM walk
          JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = walk.first_parent
          WHERE walk.depth < 101 AND c.id IS DISTINCT FROM t.base
        )
        SELECT count(*) FROM walk
      ),
      'behind', (
        SELECT least(head.mainline_seq - base.mainline_seq, 101) FROM admin_private.commits head, admin_private.commits base
        WHERE head.team_id = p_team_id AND head.app_id = p_app_id AND head.id = shared.head
          AND base.team_id = p_team_id AND base.app_id = p_app_id AND base.id = t.base
      ),
      'pushedAt', (
        SELECT to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') FROM admin_private.commits c
        WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = r.head AND r.head IS DISTINCT FROM t.base
      ),
      'request', (
        SELECT jsonb_build_object('id', p.id, 'title', p.title, 'status', p.status) FROM admin_private.prs p
        WHERE p.team_id = p_team_id AND p.app_id = p_app_id AND p.task_id = t.id
        ORDER BY p.seq DESC LIMIT 1
      )
    )), '{}'::jsonb)
    FROM admin_private.tasks t
    JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
    CROSS JOIN (
      SELECT s.head FROM admin_private.refs s WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.ref = 'shared'
    ) shared
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id
      AND t.id = ANY (coalesce(p_task_ids[1:50], '{}'::text[]))
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_branch_overview(p_team_id text, p_app_id text, p_task_ids text[]) OWNER TO postgres;

--
-- Name: admin_commit_change_counts(text, text, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT (
    SELECT coalesce(jsonb_object_agg(counted.commit_id, counted.records), '{}'::jsonb)
    FROM (
      SELECT x.commit_id, count(DISTINCT x.entity_id) AS records
      FROM admin_private.commit_changes x
      WHERE x.team_id = p_team_id AND x.app_id = p_app_id
        AND x.commit_id = ANY (coalesce(p_commit_ids[1:100], '{}'::text[]))
      GROUP BY x.commit_id
    ) counted
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[]) OWNER TO postgres;

--
-- Name: admin_commit_changes(text, text, text[], text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_commit_changes(p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[] DEFAULT NULL::text[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT (
    SELECT coalesce(jsonb_agg(jsonb_build_object('commit_id', x.commit_id, 'sequence', x.sequence,
        'unit_id', x.unit_id, 'transaction_id', x.transaction_id, 'namespace', x.namespace, 'entity', x.entity,
        'entity_id', x.entity_id, 'operation', x.operation, 'patch', x.patch, 'inverse_patch', x.inverse_patch,
        'origin', x.origin) ORDER BY x.commit_id, x.sequence), '[]'::jsonb)
    FROM admin_private.commit_changes x
    WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = ANY (p_commit_ids)
      AND (p_record_ids IS NULL OR x.entity_id = ANY (p_record_ids))
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_commit_changes(p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[]) OWNER TO postgres;

--
-- Name: admin_commit_exchange(text, text, text, text[], integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_commit_exchange(p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  WITH RECURSIVE
  branch AS (
    SELECT r.head FROM admin_private.refs r
    WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = p_ref
  ),
  -- 已知集合只沿没有序号的版本（分支上的版本）往回展开，遇到带序号的版本即停：它以下的主干由已知的最大序号代表
  known AS (
    SELECT c.id, c.parent_ids, c.mainline_seq FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = ANY (coalesce(p_known, '{}'::text[]))
    UNION
    SELECT c.id, c.parent_ids, c.mainline_seq FROM known k
    CROSS JOIN LATERAL unnest(k.parent_ids) AS parent(id)
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = parent.id
    WHERE k.mainline_seq IS NULL
  ),
  frontier AS (
    SELECT coalesce(max(mainline_seq), -1) AS seq FROM known
  ),
  -- 分支部分：从分支头沿第一父链走到带序号的版本、已知版本或已随已知主干下发过的侧枝版本为止（读主干时分支头本身带序号，这部分为空）
  walk AS (
    SELECT c.id, c.first_parent, c.mainline_seq, c.merged_seq, 0 AS depth FROM admin_private.commits c
    JOIN branch ON c.id = branch.head
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id
    UNION ALL
    SELECT c.id, c.first_parent, c.mainline_seq, c.merged_seq, w.depth + 1 FROM walk w
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = w.first_parent
    CROSS JOIN frontier
    WHERE w.mainline_seq IS NULL AND (w.merged_seq IS NULL OR w.merged_seq > frontier.seq)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = w.id)
  ),
  tip AS (
    SELECT w.id, w.depth FROM walk w CROSS JOIN frontier
    WHERE w.mainline_seq IS NULL AND (w.merged_seq IS NULL OR w.merged_seq > frontier.seq)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = w.id)
  ),
  -- 主干部分的上界：读主干时是分支头的序号，读分支时是分支起点的序号；分支部分停在已知版本上时没有主干部分
  top AS (
    SELECT coalesce(max(mainline_seq), -1) AS seq FROM walk
  ),
  page_size AS (
    SELECT greatest(1, least(p_limit, 100)) AS n
  ),
  -- 两个边界写成标量子查询：作为索引条件按序号区间扫描 commits_mainline_seq，只读这一页
  main_page AS (
    SELECT c.id, c.mainline_seq AS grp FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id
      AND c.mainline_seq > (SELECT seq FROM frontier) AND c.mainline_seq <= (SELECT seq FROM top)
    ORDER BY c.mainline_seq
    LIMIT (SELECT n FROM page_size)
  ),
  -- 一页的候选：主干版本各成一组（侧枝版本由远到近排在它的合并版本前面），分支部分排在全部主干版本之后、由旧到新
  grouped AS (
    SELECT c.id, c.merged_seq AS grp, c.side_rank AS rank, c.seq AS tie FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.merged_seq IN (SELECT grp FROM main_page)
      AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id)
    UNION ALL
    SELECT id, grp, 0, 0 FROM main_page
    UNION ALL
    SELECT tip.id, top.seq + 1 + (SELECT max(depth) FROM tip) - tip.depth, 0, 0 FROM tip, top
  ),
  numbered AS (
    SELECT id, row_number() OVER (ORDER BY grp, rank DESC, tie) AS position,
      count(*) OVER (ORDER BY grp) AS through_group
    FROM grouped
  ),
  page AS (
    SELECT id, position FROM numbered
    WHERE through_group <= greatest((SELECT n FROM page_size), (SELECT min(through_group) FROM numbered))
  ),
  -- 从已知版本之后到分支头还要下发的版本数（含本页）：主干部分的序号差、随它们下发的侧枝版本与分支部分（ADMIN-US-239 的 remaining）
  pending AS (
    SELECT greatest(top.seq - frontier.seq, 0)
      + (SELECT count(*) FROM admin_private.commits c
         WHERE c.team_id = p_team_id AND c.app_id = p_app_id
           AND c.merged_seq > (SELECT seq FROM frontier) AND c.merged_seq <= (SELECT seq FROM top)
           AND NOT EXISTS (SELECT 1 FROM known WHERE known.id = c.id))
      + (SELECT count(*) FROM tip) AS total
    FROM frontier, top
  )
  SELECT jsonb_build_object(
    'head', (SELECT head FROM branch),
    'more', (SELECT total FROM pending) > (SELECT count(*) FROM page),
    'remaining', (SELECT total FROM pending),
    'commits', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
          'commitId', c.id, 'parentIds', to_jsonb(c.parent_ids), 'kind', c.kind, 'message', c.message,
          'authorId', c.author_id,
          'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
          'contentFingerprint', c.content_fingerprint,
          'units', coalesce((
            SELECT jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'transactionId', x.transaction_id,
                'namespace', x.namespace, 'entity', x.entity, 'entityId', x.entity_id, 'operation', x.operation,
                'patch', x.patch, 'inversePatch', x.inverse_patch, 'origin', x.origin) ORDER BY x.sequence)
            FROM admin_private.commit_changes x
            WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = c.id), '[]'::jsonb))
        ORDER BY page.position)
      FROM page
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = page.id), '[]'::jsonb))
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_commit_exchange(p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer) OWNER TO postgres;

--
-- Name: admin_commit_history(text, text, text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_commit_history(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT (
    WITH RECURSIVE chain AS (
      SELECT c.id, c.first_parent, 1 AS depth FROM admin_private.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = p_from AND p_limit >= 1
        AND c.id IS DISTINCT FROM p_until
      UNION ALL
      SELECT c.id, c.first_parent, chain.depth + 1 FROM chain
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.first_parent
      WHERE chain.depth < least(p_limit, 101) AND c.id IS DISTINCT FROM p_until
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'parent_ids', to_jsonb(c.parent_ids), 'kind', c.kind,
        'author_id', c.author_id, 'message', c.message, 'candidate_id', c.candidate_id,
        'created_at', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY chain.depth),
      '[]'::jsonb)
    FROM chain
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.id
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_commit_history(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) OWNER TO postgres;

--
-- Name: admin_commit_lineage(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT (
    WITH RECURSIVE chain AS (
      SELECT c.id, c.first_parent AS parent_id, c.kind, c.candidate_id FROM admin_private.commits c
      WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = p_id
      UNION
      SELECT c.id, c.first_parent, c.kind, c.candidate_id FROM chain
      JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.parent_id
      WHERE chain.kind = 'normal' AND chain.candidate_id IS NULL
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'parent_id', parent_id, 'kind', kind,
        'candidate_id', candidate_id)), '[]'::jsonb)
    FROM chain
  )
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text) OWNER TO postgres;

--
-- Name: admin_commit_path_page(text, text, text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_commit_path_page(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_page jsonb;
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'admin_commit_path_page reads 1 to 100 versions per page' USING ERRCODE = '22023';
  END IF;
  WITH RECURSIVE chain AS (
    SELECT c.id, c.first_parent AS parent_id, c.kind, c.candidate_id, 1 AS depth FROM admin_private.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = p_from AND c.id IS DISTINCT FROM p_until
    UNION ALL
    SELECT c.id, c.first_parent, c.kind, c.candidate_id, chain.depth + 1 FROM chain
    JOIN admin_private.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.id = chain.parent_id
    WHERE chain.depth < p_limit AND c.id IS DISTINCT FROM p_until
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', chain.id, 'parent_id', chain.parent_id, 'kind', chain.kind,
      'candidate_id', chain.candidate_id) ORDER BY chain.depth), '[]'::jsonb)
  INTO v_page
  FROM chain;
  RETURN v_page;
END;
$$;


ALTER FUNCTION public.admin_commit_path_page(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) OWNER TO postgres;

--
-- Name: admin_invitation_preview(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_invitation_preview(p_team_id text, p_invitation_id text, p_token_hash text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_invitation rx_team.invitations%ROWTYPE;
  v_member rx_team.members%ROWTYPE;
  v_inviter rx_team.members%ROWTYPE;
  v_workbench text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;
  -- 身份：令牌摘要相同，且调用者的邮箱已验证、与邀请邮箱相同（邀请里的邮箱存的是小写）
  SELECT i.* INTO v_invitation
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id AND i.token_hash = p_token_hash
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT w.name INTO v_workbench
  FROM rx_team.teams w WHERE w.team_id = p_team_id;
  -- 调用者当前是有效成员：名称与他当前的权限本来就读得到
  SELECT m.* INTO v_member
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'member', 'workbench', v_workbench,
      'currentPermissions', to_jsonb(v_member.permissions), 'permissions', to_jsonb(v_invitation.permissions));
  END IF;
  -- 以下调用者都还不是成员：只有可加入的邀请带内容，其余只有状态码
  IF v_invitation.state = 'declined' THEN
    RETURN jsonb_build_object('status', 'declined');
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  -- 邀请人当下仍是有效的成员管理者，且持有邀请里的每一项权限
  SELECT m.* INTO v_inviter
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  RETURN jsonb_build_object('status', 'joinable', 'workbench', v_workbench, 'inviter', v_inviter.email,
    'permissions', to_jsonb(v_invitation.permissions), 'expiresAt', v_invitation.expires_at);
END
$$;


ALTER FUNCTION public.admin_invitation_preview(p_team_id text, p_invitation_id text, p_token_hash text) OWNER TO postgres;

--
-- Name: admin_notice_page(text, text, bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'admin_notice_page reads 1 to 500 notifications per page' USING ERRCODE = '22023';
  END IF;
  RETURN (
    -- 详情原样带上：只去掉顶层为空的列，详情里的空值不动
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', n.id, 'pr_id', n.pr_id, 'thread_id', n.thread_id, 'candidate_id', n.candidate_id, 'read', n.read,
      'at', n.at, 'kind', n.kind, 'seq', n.seq
    )) || jsonb_build_object('details', n.details) ORDER BY n.seq DESC), '[]'::jsonb)
    FROM (
      SELECT * FROM admin_private.notifications x
      WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.user_id = auth.uid()::text
        AND x.seq < coalesce(p_before, 9223372036854775807)
      ORDER BY x.seq DESC LIMIT p_limit
    ) n
  );
END $$;


ALTER FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) OWNER TO postgres;

--
-- Name: admin_order_command(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_order_command(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_user text := auth.uid()::text;
  v_key uuid;
  v_team text := p_command ->> 'teamId';
  v_app text := p_command ->> 'appId';
  v_prior admin_private.order_receipts%ROWTYPE;
  v_result jsonb;
  v_receipt jsonb;
  v_reason text;
  v_message text;
  v_permissions text[];
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'order operations need a signed-in caller' USING ERRCODE = '42501', DETAIL = 'unauthenticated';
  END IF;
  IF p_command ->> 'key' IS NULL OR p_command ->> 'key' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'order operation needs an idempotency key' USING ERRCODE = '22023', DETAIL = 'invalid';
  END IF;
  v_key := (p_command ->> 'key')::uuid;
  -- 发起人就是调用者才接受（AC#5、AC#17）：换号之后旧账号记下的操作，删除也一样，一律拒绝，不记回执
  IF p_command ->> 'initiator' IS DISTINCT FROM v_user THEN
    RAISE EXCEPTION 'order operation initiator is not the caller' USING ERRCODE = '42501', DETAIL = 'initiator';
  END IF;
  -- 同一个幂等键的请求排队（AC#19）：第一次还没提交时重发的那次等它提交，再按回执返回，不撞回执或订单的主键
  -- （用户端取消用同一张回执表，取同一把锁）
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-order-key:' || v_key::text, 0));
  SELECT * INTO v_prior FROM admin_private.order_receipts r WHERE r.key = v_key;
  IF FOUND THEN
    IF v_prior.user_id <> v_user THEN
      RAISE EXCEPTION 'order operation initiator is not the caller' USING ERRCODE = '42501', DETAIL = 'initiator';
    END IF;
    RETURN v_prior.receipt;
  END IF;
  SELECT g.permissions INTO v_permissions FROM public.rx_caller_grants() g WHERE g.scope = 'team:' || v_team || ':app:' || v_app;
  IF v_team IS NULL OR v_app IS NULL OR v_permissions IS NULL OR NOT ('edit' = ANY (v_permissions)) THEN
    RAISE EXCEPTION 'order operations need edit permission in this workspace' USING ERRCODE = '42501', DETAIL = 'forbidden';
  END IF;
  BEGIN
    v_result := admin_private.order_apply(p_command, v_user, v_permissions);
    v_receipt := pg_catalog.jsonb_build_object('key', v_key, 'type', p_command ->> 'type', 'status', 'applied') || v_result;
  EXCEPTION WHEN SQLSTATE 'ZA284' THEN
    GET STACKED DIAGNOSTICS v_reason = PG_EXCEPTION_DETAIL, v_message = PG_EXCEPTION_HINT;
    v_receipt := pg_catalog.jsonb_build_object(
      'key', v_key, 'type', p_command ->> 'type', 'status', 'rejected', 'reason', v_reason, 'message', v_message,
      'orderId', COALESCE(p_command ->> 'orderId', p_command -> 'order' ->> 'id')
    );
  END;
  INSERT INTO admin_private.order_receipts (key, team_id, app_id, user_id, receipt) VALUES (v_key, v_team, v_app, v_user, v_receipt);
  RETURN v_receipt;
END
$_$;


ALTER FUNCTION public.admin_order_command(p_command jsonb) OWNER TO postgres;

--
-- Name: admin_order_emails(text, text, uuid[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[]) RETURNS TABLE(order_id uuid, email text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT o.id, u.email::text
    FROM public.admin_orders o
    JOIN auth.users u ON u.id = o."customerId"
   WHERE o."teamId" = p_team AND o."appId" = p_app
     AND o.id = ANY(p_orders) AND o.source = 'customer' AND u.email IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM public.rx_caller_grants() g
        WHERE g.scope = o.rx_bucket AND 'read' = ANY(g.permissions) AND 'manage' = ANY(g.permissions)
     );
$$;


ALTER FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[]) OWNER TO postgres;

--
-- Name: admin_pr_page(text, text, bigint, integer, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_pr_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'admin_pr_page reads 1 to 500 change requests per page' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', p.id, 'task_id', p.task_id, 'author_id', p.author_id, 'title', p.title,
      'description', nullif(p.description, ''), 'status', p.status, 'revision', p.revision,
      'candidate_id', p.candidate_id,
      'subscribers', CASE WHEN p.subscribers = ARRAY[p.author_id] THEN NULL ELSE to_jsonb(p.subscribers) END,
      'auto_merge_by', p.auto_merge_by, 'auto_merge_generation', p.auto_merge_generation,
      'auto_merge_source', p.auto_merge_source, 'seq', p.seq
    )) ORDER BY p.seq DESC), '[]'::jsonb)
    FROM (
      (SELECT * FROM admin_private.prs x
        WHERE p_author_id IS NULL AND x.team_id = p_team_id AND x.app_id = p_app_id
          AND x.seq < coalesce(p_before, 9223372036854775807)
        ORDER BY x.seq DESC LIMIT p_limit)
      UNION ALL
      (SELECT * FROM admin_private.prs x
        WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.author_id = p_author_id
          AND x.seq < coalesce(p_before, 9223372036854775807)
        ORDER BY x.seq DESC LIMIT p_limit)
    ) p
  );
END $$;


ALTER FUNCTION public.admin_pr_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text) OWNER TO postgres;

--
-- Name: admin_review_inbox(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT coalesce((
    SELECT jsonb_agg(p.id ORDER BY p.seq)
    FROM admin_private.prs p
    JOIN admin_private.memberships m
      ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.user_id = auth.uid()::text AND m.can_read
        AND admin_private.caller_verified()
    JOIN admin_private.workspaces w ON w.team_id = p.team_id AND w.app_id = p.app_id
    JOIN admin_private.policies pol
      ON pol.team_id = w.team_id AND pol.app_id = w.app_id AND pol.version = w.policy_version
    JOIN admin_private.task_states s ON s.team_id = p.team_id AND s.app_id = p.app_id AND s.task_id = p.task_id
    LEFT JOIN admin_private.refs r ON r.team_id = p.team_id AND r.app_id = p.app_id AND r.ref = 'tasks/' || p.task_id
    LEFT JOIN admin_private.candidates c ON c.team_id = p.team_id AND c.app_id = p.app_id AND c.id = p.candidate_id
    LEFT JOIN LATERAL (
      SELECT v.decision, v.candidate_id, v.source FROM admin_private.reviews v
      WHERE v.team_id = p.team_id AND v.app_id = p.app_id AND v.pr_id = p.id
        AND v.reviewer_id = m.user_id AND v.decision <> 'dismiss'
      ORDER BY v.seq DESC LIMIT 1
    ) latest ON true
    WHERE p.team_id = p_team_id AND p.app_id = p_app_id AND p.status = 'review' AND p.author_id <> m.user_id
      AND (
        (
          jsonb_array_length(pol.stages) = 0 AND 'merge' = ANY (m.permissions)
        ) OR (
          jsonb_array_length(pol.stages) > 0 AND 'review' = ANY (m.permissions)
          AND s.owner_id <> m.user_id
          AND NOT (m.user_id = ANY (s.past_owners))
          AND NOT (m.user_id = ANY (s.version_authors))
          AND NOT (c.actor_id IS NOT DISTINCT FROM m.user_id AND c.resolutions @> '[{"choice": "custom"}]'::jsonb)
          AND EXISTS (
            SELECT 1 FROM jsonb_array_elements(pol.stages) stage
            WHERE jsonb_array_length(stage -> 'reviewers') = 0 OR (stage -> 'reviewers') ? m.user_id
          )
          AND (
            latest.decision IS NULL
            OR (latest.decision = 'approve' AND latest.candidate_id IS DISTINCT FROM p.candidate_id)
            OR (latest.decision = 'request_changes' AND latest.source IS DISTINCT FROM r.head)
          )
        )
      )
  ), '[]'::jsonb)
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text) OWNER TO postgres;

--
-- Name: admin_shared_records(text, text, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[] DEFAULT NULL::text[]) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT jsonb_build_object(
    'head', (SELECT r.head FROM admin_private.refs r
      WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = 'shared'),
    'records', (SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', s.record_id, 'entity', s.entity,
        'fields', s.fields) ORDER BY s.record_id), '[]'::jsonb)
      FROM public.shared_records s
      WHERE s.team_id = p_team_id AND s.app_id = p_app_id
        AND (p_record_ids IS NULL OR s.record_id = ANY (p_record_ids))))
  WHERE admin_private.can_read(p_team_id, p_app_id)
$$;


ALTER FUNCTION public.admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[]) OWNER TO postgres;

--
-- Name: admin_task_page(text, text, text, bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_task_page(p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_before bigint := coalesce(p_before, 9223372036854775807);
BEGIN
  IF NOT admin_private.can_read(p_team_id, p_app_id) THEN
    RETURN NULL;
  END IF;
  IF p_owner_id IS NULL OR p_limit IS NULL OR p_limit < 1 OR p_limit > 500 THEN
    RAISE EXCEPTION 'admin_task_page reads 1 to 500 branches of one owner per page' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', t.id, 'name', st.name, 'base', t.base, 'origin_task_id', t.origin_task_id, 'head', r.head, 'seq', t.seq,
      'succeeded_from', t.succeeded_from, 'origin_base', t.origin_base, 'succeeded_by', n.id,
      'archived_at', st.archived_at, 'deleted_at', st.deleted_at, 'state_revision', st.revision,
      'state_changed_at', st.changed_at, 'state_changed_by', st.changed_by,
      'past_owners', CASE WHEN st.past_owners = ARRAY[st.owner_id] THEN NULL ELSE to_jsonb(st.past_owners) END,
      'version_authors', CASE WHEN st.version_authors = ARRAY[st.owner_id] THEN NULL ELSE to_jsonb(st.version_authors) END,
      'transfer_to', st.transfer_to, 'transfer_by', st.transfer_by, 'transfer_at', st.transfer_at
    )) ORDER BY t.seq DESC), '[]'::jsonb)
    FROM (
      SELECT u.id FROM (
        (SELECT x.id, x.seq FROM admin_private.tasks x
          JOIN admin_private.task_states s ON s.team_id = x.team_id AND s.app_id = x.app_id AND s.task_id = x.id
          WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.owner_id = p_owner_id AND s.owner_id = p_owner_id
            AND x.seq < v_before
          ORDER BY x.seq DESC LIMIT p_limit)
        UNION ALL
        (SELECT x.id, x.seq FROM admin_private.task_states s
          JOIN admin_private.tasks x ON x.team_id = s.team_id AND x.app_id = s.app_id AND x.id = s.task_id
          WHERE s.team_id = p_team_id AND s.app_id = p_app_id AND s.owner_id = p_owner_id
            AND cardinality(s.past_owners) > 1 AND x.owner_id <> p_owner_id AND x.seq < v_before
          ORDER BY x.seq DESC LIMIT p_limit)
      ) u ORDER BY u.seq DESC LIMIT p_limit
    ) w
    JOIN admin_private.tasks t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.id = w.id
    JOIN admin_private.task_states st ON st.team_id = t.team_id AND st.app_id = t.app_id AND st.task_id = t.id
    JOIN admin_private.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
    LEFT JOIN admin_private.tasks n ON n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id
  );
END $$;


ALTER FUNCTION public.admin_task_page(p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer) OWNER TO postgres;

--
-- Name: rx_assert_push_integrity(jsonb, jsonb, jsonb, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_assert_push_integrity(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb) RETURNS void
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_violation record;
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
  logs AS (
    SELECT c.ord, c.value->>'type' AS op,
      COALESCE(c.value->>'schema', 'public') AS schema_name, c.value->>'table' AS table_name, c.value->>'entityId' AS entity_id
    FROM pg_catalog.jsonb_array_elements(p_changes) WITH ORDINALITY AS c(value, ord)
    WHERE COALESCE(c.value->>'branchId', 'main') = 'main'
  ),
  last_logs AS (
    SELECT DISTINCT ON (schema_name, table_name, entity_id) *
    FROM logs
    ORDER BY schema_name, table_name, entity_id, ord DESC
  ),
  violations AS (
    SELECT 1 AS rule, l.ord, 'explicit_log_in_trigger_mode' AS reason, l.op, l.schema_name, l.table_name, l.entity_id
    FROM logs AS l
    WHERE NOT p_skip_sync
    UNION ALL
    SELECT 2, d.ord, 'duplicate_write', d.op, d.schema_name, d.table_name, d.entity_id
    FROM (
      SELECT w.*, pg_catalog.row_number() OVER (PARTITION BY w.schema_name, w.table_name, w.entity_id ORDER BY w.ord) AS seen
      FROM writes AS w
    ) AS d
    WHERE d.seen = 2
    UNION ALL
    SELECT 3, l.ord, 'unpaired_change', l.op, l.schema_name, l.table_name, l.entity_id
    FROM logs AS l
    WHERE NOT EXISTS (
      SELECT 1 FROM writes AS w
      WHERE (w.schema_name, w.table_name, w.entity_id) = (l.schema_name, l.table_name, l.entity_id)
    )
    UNION ALL
    SELECT 4, w.ord, 'unpaired_write', w.op, w.schema_name, w.table_name, w.entity_id
    FROM writes AS w
    WHERE p_skip_sync AND NOT EXISTS (
      SELECT 1 FROM logs AS l
      WHERE (l.schema_name, l.table_name, l.entity_id) = (w.schema_name, w.table_name, w.entity_id)
    )
    UNION ALL
    SELECT 5, l.ord, 'op_mismatch', l.op, l.schema_name, l.table_name, l.entity_id
    FROM last_logs AS l
    WHERE (l.op = 'DELETE') <> EXISTS (
      SELECT 1 FROM writes AS w
      WHERE w.op = 'DELETE'
        AND (w.schema_name, w.table_name, w.entity_id) = (l.schema_name, l.table_name, l.entity_id)
    )
  )
  SELECT * INTO v_violation
  FROM violations
  ORDER BY rule, ord
  LIMIT 1;

  IF v_violation.rule IS NULL THEN
    RETURN;
  END IF;

  RAISE EXCEPTION USING
    ERRCODE = 'RX002',
    MESSAGE = pg_catalog.format(
      'rx: push integrity violation (%s): %I.%I id=%s',
      v_violation.reason, v_violation.schema_name, v_violation.table_name, v_violation.entity_id
    ),
    DETAIL = pg_catalog.jsonb_build_object(
      'op', v_violation.op, 'schema', v_violation.schema_name, 'table', v_violation.table_name,
      'entityId', v_violation.entity_id, 'reason', v_violation.reason
    )::text;
END;
$$;


ALTER FUNCTION public.rx_assert_push_integrity(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb) OWNER TO postgres;

--
-- Name: rx_assert_snapshot_filter_columns(jsonb, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]) RETURNS void
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]) OWNER TO postgres;

--
-- Name: rx_backend_id(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_backend_id() RETURNS uuid
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
    SELECT id FROM public.rx_backend WHERE singleton
$$;


ALTER FUNCTION public.rx_backend_id() OWNER TO postgres;

--
-- Name: rx_batch_delete(text, text, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_batch_delete(p_table text, p_schema text DEFAULT 'public'::text, p_ids text[] DEFAULT '{}'::text[]) RETURNS integer
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
$_$;


ALTER FUNCTION public.rx_batch_delete(p_table text, p_schema text, p_ids text[]) OWNER TO postgres;

--
-- Name: rx_batch_update(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_batch_update(p_table text, p_schema text DEFAULT 'public'::text, p_data jsonb DEFAULT '[]'::jsonb) RETURNS integer
    LANGUAGE sql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT (public.rx_execute_batch_update(p_table, p_schema, p_data, false)->>'updated')::int;
$$;


ALTER FUNCTION public.rx_batch_update(p_table text, p_schema text, p_data jsonb) OWNER TO postgres;

--
-- Name: rx_batch_update_rows(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_batch_update_rows(p_table text, p_schema text DEFAULT 'public'::text, p_data jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE sql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT public.rx_execute_batch_update(p_table, p_schema, p_data, true)->'rows';
$$;


ALTER FUNCTION public.rx_batch_update_rows(p_table text, p_schema text, p_data jsonb) OWNER TO postgres;

--
-- Name: rx_batch_upsert(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_batch_upsert(p_table text, p_schema text DEFAULT 'public'::text, p_data jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  result jsonb := '[]'::jsonb;
  item jsonb;
  row_result jsonb;
  writable_columns text;
  writable_names text[];
BEGIN
  -- 验证表名（防止 SQL 注入）
  IF p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid table name: %', p_table;
  END IF;

  -- 生成列（例如分区实体的 rx_bucket）由数据库自己算，写入里出现它就是错（428C9）：插入与冲突更新都只写可写列
  SELECT
    pg_catalog.string_agg(pg_catalog.format('%I', attribute.attname), ', ' ORDER BY attribute.attnum),
    pg_catalog.array_agg(attribute.attname::text)
  INTO writable_columns, writable_names
  FROM pg_catalog.pg_attribute AS attribute
  WHERE attribute.attrelid = pg_catalog.format('%I.%I', p_schema, p_table)::regclass
    AND attribute.attnum > 0
    AND NOT attribute.attisdropped
    AND attribute.attgenerated = '';

  FOR item IN SELECT * FROM pg_catalog.jsonb_array_elements(p_data)
  LOOP
    EXECUTE pg_catalog.format(
      'INSERT INTO %I.%I (%s) SELECT %s FROM pg_catalog.jsonb_populate_record(null::%I.%I, $1)
       ON CONFLICT (id) DO UPDATE SET %s
       RETURNING pg_catalog.to_jsonb(%I.*)',
      p_schema, p_table, writable_columns, writable_columns, p_schema, p_table,
      (SELECT pg_catalog.string_agg(pg_catalog.format('%I = EXCLUDED.%I', key, key), ', ')
       FROM pg_catalog.jsonb_object_keys(item) AS keys(key) WHERE key != 'id' AND key = ANY(writable_names)),
      p_table
    ) INTO row_result USING item;
    result := result || row_result;
  END LOOP;

  RETURN result;
END;
$_$;


ALTER FUNCTION public.rx_batch_upsert(p_table text, p_schema text, p_data jsonb) OWNER TO postgres;

--
-- Name: rx_bucket_snapshot_point(text, text, text, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[] DEFAULT NULL::text[]) RETURNS integer
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[]) OWNER TO postgres;

--
-- Name: rx_caller_buckets(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_caller_buckets() RETURNS text[]
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN ARRAY['public']::text[];
  END IF;
  RETURN ARRAY['public', 'user:' || auth.uid()::text]::text[] || ARRAY(
    SELECT g.scope FROM public.rx_caller_grants() AS g
    WHERE g.scope LIKE 'team:%:app:%' AND 'read' = ANY(g.permissions) ORDER BY 1
  );
END
$$;


ALTER FUNCTION public.rx_caller_buckets() OWNER TO postgres;

--
-- Name: rx_caller_can_edit(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT CASE
    WHEN p_namespace = 'public' AND p_entity = 'MyOrder' THEN false
    ELSE public.rx_caller_can_edit_default(p_namespace, p_entity, p_row)
  END
$$;


ALTER FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb) OWNER TO postgres;

--
-- Name: rx_caller_can_edit_default(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_caller_can_edit_default(p_namespace text, p_entity text, p_row jsonb) RETURNS boolean
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_caller_can_edit_default(p_namespace text, p_entity text, p_row jsonb) OWNER TO postgres;

--
-- Name: rx_caller_grants(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_caller_grants() RETURNS TABLE(scope text, permissions text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
#variable_conflict use_column
BEGIN
  -- 邮箱未验证的账号什么都不交出（未登录时 auth.uid() 为空，同样什么都不交出）
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT s.scope, s.permissions FROM (
      SELECT 'team:' || t.team_id AS scope, t.permissions
      FROM rx_team.members t
      WHERE t.user_id = auth.uid()::text AND t.can_read
      UNION ALL
      SELECT 'team:' || m.team_id || ':app:' || m.app_id, m.permissions
      FROM admin_private.memberships m
      WHERE m.user_id = auth.uid()::text AND m.can_read
      UNION ALL
      -- 调用者自己的个人分区
      SELECT 'user:' || auth.uid()::text, ARRAY['read', 'edit']::text[]
    ) s
    ORDER BY 1;
END
$$;


ALTER FUNCTION public.rx_caller_grants() OWNER TO postgres;

--
-- Name: rx_caller_scopes(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_caller_scopes(p_permission text) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT COALESCE(pg_catalog.array_agg(caller.scope ORDER BY caller.scope), ARRAY[]::text[])
  FROM public.rx_caller_grants() AS caller
  WHERE p_permission = ANY(caller.permissions)
$$;


ALTER FUNCTION public.rx_caller_scopes(p_permission text) OWNER TO postgres;

--
-- Name: rx_change_broadcast(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_change_broadcast() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_change_broadcast() OWNER TO postgres;

--
-- Name: rx_change_serialize_append(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_change_serialize_append() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx'), pg_catalog.hashtext('rx_change:append'));
    RETURN NULL;
END;
$$;


ALTER FUNCTION public.rx_change_serialize_append() OWNER TO postgres;

--
-- Name: rx_check_rls(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_check_rls(p_tables jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
$_$;


ALTER FUNCTION public.rx_check_rls(p_tables jsonb) OWNER TO postgres;

--
-- Name: rx_claim_branch(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_claim_branch(p_branch_id text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_claim_branch(p_branch_id text) OWNER TO postgres;

--
-- Name: rx_enable_sync_for_branch(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_enable_sync_for_branch(p_branches jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_enable_sync_for_branch(p_branches jsonb) OWNER TO postgres;

--
-- Name: rx_enable_sync_for_table(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_enable_sync_for_table(p_table_name text, p_namespace text DEFAULT 'public'::text, p_entity_name text DEFAULT NULL::text) RETURNS void
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_entity_name text;
    v_has_updated_at boolean;
    v_bucket_columns text[];
    v_bucket_column text;
    v_has_bucket_column boolean;
    v_was_bucketed boolean;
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
        "updatedAt" = EXCLUDED."updatedAt";

    IF v_has_bucket_column THEN
        IF NOT v_was_bucketed THEN
            DELETE FROM public.rx_change
            WHERE namespace = p_namespace AND entity = v_entity_name;
        ELSE
            DELETE FROM public.rx_change
            WHERE namespace = p_namespace AND entity = v_entity_name AND bucket IS NULL;
            UPDATE public.rx_change
            SET patch = NULL,
                "inversePatch" = NULL,
                "beforeData" = NULL,
                "afterData" = NULL,
                "snapshotComplete" = false
            WHERE namespace = p_namespace AND entity = v_entity_name;
        END IF;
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


ALTER FUNCTION public.rx_enable_sync_for_table(p_table_name text, p_namespace text, p_entity_name text) OWNER TO postgres;

--
-- Name: rx_entity_history(text, text, text, bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_entity_history(p_namespace text, p_entity text, p_entity_id text, p_after_id bigint DEFAULT 0, p_limit integer DEFAULT 100) RETURNS TABLE(id bigint, "changeId" integer, namespace text, entity text, "entityId" text, bucket text, type text, patch jsonb, "inversePatch" jsonb, "beforeData" jsonb, "afterData" jsonb, actor uuid, role text, source text, "clientId" text, "localId" integer, "branchId" text, "createdAt" timestamp with time zone)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_entity_history(p_namespace text, p_entity text, p_entity_id text, p_after_id bigint, p_limit integer) OWNER TO postgres;

--
-- Name: rx_entity_sync_info(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_entity_sync_info(p_namespace text, p_entity text) RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_entity_sync_info(p_namespace text, p_entity text) OWNER TO postgres;

--
-- Name: rx_entity_sync_infos(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_entity_sync_infos(p_entities jsonb) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_entity_sync_infos(p_entities jsonb) OWNER TO postgres;

--
-- Name: rx_execute_batch_update(text, text, jsonb, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_execute_batch_update(p_table text, p_schema text, p_data jsonb, p_return_rows boolean) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  item jsonb;
  set_clause text;
  v_id text;
  v_reason text;
  rc int;
  updated_row jsonb;
  updated_rows jsonb := '[]'::jsonb;
  updated_count int := 0;
  update_sql text;
BEGIN
  IF p_table !~ '^[a-zA-Z_][a-zA-Z0-9_]*$' THEN
    RAISE EXCEPTION 'Invalid table name: %', p_table;
  END IF;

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
    WHERE key != 'id';

    update_sql := pg_catalog.format(
      'UPDATE %I.%I AS t SET %s WHERE t.id = (pg_catalog.jsonb_populate_record(null::%I.%I, $1)).id',
      p_schema, p_table, set_clause, p_schema, p_table
    );
    IF p_return_rows THEN
      EXECUTE update_sql || ' RETURNING pg_catalog.to_jsonb(t)' INTO updated_row USING item;
    ELSE
      EXECUTE update_sql USING item;
    END IF;

    GET DIAGNOSTICS rc = ROW_COUNT;
    IF rc > 0 THEN
      updated_count := updated_count + rc;
      IF p_return_rows THEN
        updated_rows := updated_rows || pg_catalog.jsonb_build_array(updated_row);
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
$_$;


ALTER FUNCTION public.rx_execute_batch_update(p_table text, p_schema text, p_data jsonb, p_return_rows boolean) OWNER TO postgres;

--
-- Name: rx_existing_ids(text, text, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_existing_ids(p_table text, p_schema text, p_ids text[]) RETURNS text[]
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    SET row_security TO 'off'
    AS $_$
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
$_$;


ALTER FUNCTION public.rx_existing_ids(p_table text, p_schema text, p_ids text[]) OWNER TO postgres;

--
-- Name: rx_id_array_type(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_id_array_type(p_table text, p_schema text) RETURNS regtype
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_id_array_type(p_table text, p_schema text) OWNER TO postgres;

--
-- Name: rx_insert_changes(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_insert_changes(p_changes jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  changes_count int := 0;
  max_change_id bigint := NULL;
  mapped_max_change_id bigint := NULL;
  change_id_mapping jsonb := '[]'::jsonb;
  normalized_changes jsonb := '[]'::jsonb;
  v_change jsonb;
  v_table_name text;
  v_bucket_column text;
  v_bucket text;
  v_row_bucket text;
  v_old_bucket text;
  v_move_key text;
  v_moved jsonb := '{}'::jsonb;
  v_id_type text;
  v_is_main boolean;
  v_entity_id text;
  v_branch_id text;
  v_inserted jsonb;
BEGIN
  IF pg_catalog.current_setting('rx.insert_changes', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION USING
      ERRCODE = 'insufficient_privilege',
      MESSAGE = 'rx: rx_insert_changes may only be called by rx_mutations';
  END IF;
  -- 消费守卫：一次授权只够一次调用
  PERFORM pg_catalog.set_config('rx.insert_changes', '', true);

  -- 非 main 日志只能写进调用者拥有的分支，第一次写入即认领（US-225）。非 main 推送不做业务写，
  -- 不经过任何业务表的 RLS，这里是它唯一的授权点。按分支 id 排序认领，并发推送多个分支时加锁顺序一致
  FOR v_branch_id IN
    SELECT DISTINCT c->>'branchId'
    FROM pg_catalog.jsonb_array_elements(p_changes) AS changes(c)
    WHERE COALESCE(c->>'branchId', 'main') <> 'main'
    ORDER BY 1
  LOOP
    PERFORM public.rx_claim_branch(v_branch_id);
  END LOOP;

  -- 分区日志的 bucket 只认服务端状态，载荷里的 bucket 字段一律不认，未分区实体的日志也不带 bucket。
  -- main 的业务写已经在调用方事务中完成，SECURITY DEFINER 读得到最终行；行已不在时用 rx_mutations
  -- 固化的前后快照（前快照是业务写之前读的行，显式删除的换成了触发器捕获的实际 OLD）。
  -- 非 main 推送不做业务写、不经过业务表的 RLS：不以 definer 回读业务行（否则调用者看不见的行在不在、
  -- 在谁的区，会从报错里漏出来），只用 rx_mutations 以调用者身份读到的前快照或客户端补的 inversePatch，
  -- bucket 还必须是调用者自己可读的分区，否则谁都能往别人的分区频道发通知、抬别人的水位。
  -- entityId 必须能转成业务表 id 列的类型：按区拉取按这个类型找当前行。main 的业务写已经按它转过，
  -- 这里统一校验一次，转不了就整批拒绝（22P02）。
  -- 业务表按 namespace 定位：登记时 namespace 就是 schema（rx_enable_sync_for_table），载荷的 schema 字段已被 rx_mutations 去掉。
  -- 换区与触发器同口径：main 的业务写把行从 A 区挪到 B 区时，A 区先记一条不带内容的移除、本条记成 B 区的写入，
  -- 否则只能读 A 区的客户端永远不知道这一行已经离开。换区前的区取前快照；同一实体同批多次写入只补一条移除。
  -- 变更历史（US-229）：main 上落库的每条源日志记一条完整快照的历史，来源取 rxHistorySource（rx_mutations
  -- 给被级联删除的子行标 cascade，其余为 push）；换区补的那条移除不记。rxHistory / rxHistoryType 是本函数
  -- 自己打的标，入口一律先摘掉，载荷带进来的不认
  FOR v_change IN SELECT value FROM pg_catalog.jsonb_array_elements(p_changes)
  LOOP
    SELECT "tableName", "bucketColumn"
    INTO v_table_name, v_bucket_column
    FROM public.rx_sync_entity
    WHERE namespace = v_change->>'namespace'
      AND entity = v_change->>'entity';

    v_change := v_change - 'bucket' - 'rxHistory' - 'rxHistoryType';
    IF COALESCE(v_change->>'branchId', 'main') = 'main' THEN
      v_change := v_change || pg_catalog.jsonb_build_object(
        'rxHistory', COALESCE(v_change->>'rxHistorySource', 'push')
      );
    END IF;
    IF v_bucket_column IS NOT NULL THEN
      v_entity_id := v_change->>'entityId';
      v_row_bucket := NULL;
      v_is_main := COALESCE(v_change->>'branchId', 'main') = 'main';
      SELECT pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)
      INTO v_id_type
      FROM pg_catalog.pg_attribute AS attribute
      WHERE attribute.attrelid = pg_catalog.format('%I.%I', v_change->>'namespace', v_table_name)::regclass
        AND attribute.attname = 'id'
        AND NOT attribute.attisdropped;

      IF v_is_main AND v_change->>'type' <> 'DELETE' THEN
        EXECUTE pg_catalog.format(
          'SELECT NULLIF(%I::text, '''') FROM %I.%I WHERE id = $1::%s LIMIT 1',
          v_bucket_column,
          v_change->>'namespace',
          v_table_name,
          v_id_type
        ) INTO v_row_bucket USING v_entity_id;
      ELSE
        EXECUTE pg_catalog.format('SELECT CAST($1 AS %s)', v_id_type) USING v_entity_id;
      END IF;

      v_bucket := COALESCE(
        v_row_bucket,
        NULLIF(v_change->'afterData'->>v_bucket_column, ''),
        NULLIF(v_change->'beforeData'->>v_bucket_column, '')
      );
      IF v_bucket IS NULL THEN
        RAISE EXCEPTION 'rx: bucketed change %.%/% has no bucket',
          v_change->>'namespace', v_change->>'entity', v_entity_id
          USING ERRCODE = 'not_null_violation';
      END IF;
      IF NOT v_is_main AND NOT (v_bucket = ANY(public.rx_caller_buckets())) THEN
        RAISE EXCEPTION USING
          ERRCODE = 'insufficient_privilege',
          MESSAGE = 'rx: bucket is not authorized for the current caller';
      END IF;
      v_change := pg_catalog.jsonb_set(v_change, ARRAY['bucket'], pg_catalog.to_jsonb(v_bucket), true);

      v_old_bucket := NULLIF(v_change->'beforeData'->>v_bucket_column, '');
      v_move_key := pg_catalog.jsonb_build_array(
        v_change->>'namespace', v_change->>'entity', v_entity_id, v_old_bucket
      )::text;
      IF v_is_main AND v_row_bucket IS NOT NULL AND v_old_bucket IS NOT NULL AND v_old_bucket <> v_row_bucket THEN
        normalized_changes := normalized_changes || CASE
          WHEN v_moved ? v_move_key THEN '[]'::jsonb
          ELSE pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'namespace', v_change->>'namespace', 'entity', v_change->>'entity', 'entityId', v_entity_id,
            'type', 'DELETE', 'branchId', 'main', 'bucket', v_old_bucket, 'transactionId', v_change->'transactionId',
            'createdAt', v_change->'createdAt', 'updatedAt', v_change->'updatedAt'
          ))
        END;
        v_moved := v_moved || pg_catalog.jsonb_build_object(v_move_key, true);
        v_change := pg_catalog.jsonb_set(
          v_change || pg_catalog.jsonb_build_object('rxHistoryType', v_change->'type'), ARRAY['type'], '"INSERT"'::jsonb
        );
      END IF;
    END IF;

    normalized_changes := normalized_changes || pg_catalog.jsonb_build_array(v_change);
  END LOOP;

  -- 整批一条 INSERT：日志按原顺序拿 id，实时通知按语句分批（rx_change_broadcast 是语句级触发器）。
  -- transactionId 是客户端事务（US-226），待拉数按它把同一事务的日志算成一条；不是 uuid 整批拒绝（22P02）
  WITH inserted AS (
    INSERT INTO public.rx_change (
      namespace, entity, bucket, "entityId", type, patch, "inversePatch",
      "branchId", "clientId", "localId", "transactionId", "createdAt", "updatedAt",
      "beforeData", "afterData", "snapshotComplete"
    )
    SELECT
      c->>'namespace',
      c->>'entity',
      c->>'bucket',
      c->>'entityId',
      c->>'type',
      CASE WHEN metadata.bucketed THEN NULL ELSE c->'patch' END,
      CASE WHEN metadata.bucketed THEN NULL ELSE c->'inversePatch' END,
      COALESCE(c->>'branchId', 'main'),
      c->>'clientId',
      (c->>'localId')::integer,
      (c->>'transactionId')::uuid,
      COALESCE((c->>'createdAt')::timestamptz, pg_catalog.now()),
      COALESCE((c->>'updatedAt')::timestamptz, pg_catalog.now()),
      CASE WHEN metadata.bucketed THEN NULL ELSE c->'beforeData' END,
      CASE WHEN metadata.bucketed THEN NULL ELSE c->'afterData' END,
      CASE WHEN metadata.bucketed THEN false ELSE COALESCE((c->>'snapshotComplete')::boolean, false) END
    FROM pg_catalog.jsonb_array_elements(normalized_changes) WITH ORDINALITY AS changes(c, ordinality)
    CROSS JOIN LATERAL (
      SELECT EXISTS (
        SELECT 1
        FROM public.rx_sync_entity AS entity
        WHERE entity.namespace = c->>'namespace'
          AND entity.entity = c->>'entity'
          AND entity."bucketColumn" IS NOT NULL
      ) AS bucketed
    ) AS metadata
    ORDER BY ordinality
    ON CONFLICT ("clientId", "localId")
      WHERE "clientId" IS NOT NULL AND "localId" IS NOT NULL
      DO NOTHING
    RETURNING id, "clientId", "localId", namespace, entity, "entityId", type
  )
  SELECT
    pg_catalog.count(*),
    pg_catalog.max(id),
    COALESCE(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(inserted)), '[]'::jsonb)
  INTO changes_count, max_change_id, v_inserted
  FROM inserted;

  -- 历史对上它自己那条日志：客户端的源变更按 ("clientId", "localId")，服务端补的（级联删除）按实体与操作，
  -- 同键多条按出现顺序配。重放被 ON CONFLICT 跳过的源变更没有日志，也就不记历史
  INSERT INTO public.rx_change_history (
    "changeId", namespace, entity, "entityId", bucket, type, patch, "inversePatch",
    "beforeData", "afterData", actor, role, source, "clientId", "localId", "branchId"
  )
  SELECT
    logged.id,
    source.c->>'namespace',
    source.c->>'entity',
    source.c->>'entityId',
    source.c->>'bucket',
    COALESCE(source.c->>'rxHistoryType', source.c->>'type'),
    -- 规范化后的变更用 JSON null 表示「没有」（新增没有前快照、删除没有后快照），历史里存成 SQL NULL
    NULLIF(source.c->'patch', 'null'::jsonb),
    NULLIF(source.c->'inversePatch', 'null'::jsonb),
    NULLIF(source.c->'beforeData', 'null'::jsonb),
    NULLIF(source.c->'afterData', 'null'::jsonb),
    auth.uid(),
    auth.role(),
    source.c->>'rxHistory',
    source.c->>'clientId',
    (source.c->>'localId')::integer,
    'main'
  FROM (
    SELECT
      keyed.c,
      keyed.ordinality,
      keyed.match_key,
      pg_catalog.row_number() OVER (PARTITION BY keyed.match_key ORDER BY keyed.ordinality) AS match_rank
    FROM (
      SELECT
        c,
        ordinality,
        CASE
          WHEN c->>'clientId' IS NOT NULL AND c->>'localId' IS NOT NULL
            THEN pg_catalog.jsonb_build_array(c->>'clientId', (c->>'localId')::integer)::text
          ELSE pg_catalog.jsonb_build_array(c->>'namespace', c->>'entity', c->>'entityId', c->>'type')::text
        END AS match_key
      FROM pg_catalog.jsonb_array_elements(normalized_changes) WITH ORDINALITY AS changes(c, ordinality)
    ) AS keyed
  ) AS source
  JOIN (
    SELECT
      keyed.id,
      keyed.match_key,
      pg_catalog.row_number() OVER (PARTITION BY keyed.match_key ORDER BY keyed.id) AS match_rank
    FROM (
      SELECT
        (row->>'id')::integer AS id,
        CASE
          WHEN row->>'clientId' IS NOT NULL AND row->>'localId' IS NOT NULL
            THEN pg_catalog.jsonb_build_array(row->>'clientId', (row->>'localId')::integer)::text
          ELSE pg_catalog.jsonb_build_array(row->>'namespace', row->>'entity', row->>'entityId', row->>'type')::text
        END AS match_key
      FROM pg_catalog.jsonb_array_elements(v_inserted) AS rows(row)
    ) AS keyed
  ) AS logged
    ON logged.match_key = source.match_key AND logged.match_rank = source.match_rank
  WHERE source.c ? 'rxHistory'
  ORDER BY source.ordinality;

  WITH requested AS (
    SELECT
      c->>'clientId' AS client_id,
      (c->>'localId')::integer AS local_id,
      pg_catalog.min(ordinality) AS ordinality
    FROM pg_catalog.jsonb_array_elements(normalized_changes) WITH ORDINALITY AS changes(c, ordinality)
    WHERE c->>'clientId' IS NOT NULL AND c->>'localId' IS NOT NULL
    GROUP BY c->>'clientId', (c->>'localId')::integer
  )
  SELECT
    COALESCE(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('localId', requested.local_id, 'remoteId', remote.id)
        ORDER BY requested.ordinality
      ),
      '[]'::jsonb
    ),
    pg_catalog.max(remote.id)
  INTO change_id_mapping, mapped_max_change_id
  FROM requested
  JOIN public.rx_change AS remote
    ON remote."clientId" = requested.client_id
    AND remote."localId" = requested.local_id;

  max_change_id := CASE
    WHEN max_change_id IS NULL THEN mapped_max_change_id
    WHEN mapped_max_change_id IS NULL THEN max_change_id
    WHEN max_change_id > mapped_max_change_id THEN max_change_id
    ELSE mapped_max_change_id
  END;

  RETURN pg_catalog.jsonb_build_object(
    'changes', changes_count,
    'max_change_id', max_change_id,
    'change_id_mapping', change_id_mapping
  );
END;
$_$;


ALTER FUNCTION public.rx_insert_changes(p_changes jsonb) OWNER TO postgres;

--
-- Name: rx_jsonb_matches_filter(jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb) OWNER TO postgres;

--
-- Name: rx_jsonb_matches_rule(jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb) OWNER TO postgres;

--
-- Name: rx_jsonb_pick(jsonb, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_jsonb_pick(p_value jsonb, p_keys text[]) RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_jsonb_pick(p_value jsonb, p_keys text[]) OWNER TO postgres;

--
-- Name: rx_log_change_trigger(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_log_change_trigger() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
    v_namespace text := TG_ARGV[0];
    v_entity text := TG_ARGV[1];
    v_patch jsonb;
    v_inverse_patch jsonb;
    v_entity_id text;
    v_key text;
    v_val_new jsonb;
    v_val_old jsonb;
    v_branch_id text := 'main'; -- 默认为 main 分支
    v_old_bucket text;
    v_new_bucket text;
    v_bucket_columns text[];
    v_bucket_column text;
    v_is_bucketed boolean;
    v_captured_deletes jsonb;
    v_capture_key text;
    v_change_id integer;
BEGIN
    -- 分区列：新登记的表叫 rx_bucket；0.0.30 改名之前建的分区表上叫 rxdb_bucket。后者是用户表上的生成列，
    -- 被 RLS、视图与日志快照引用，改名升级不动它，两个名字永久都认。同一张表两列并存时拒绝写入，不择一
    SELECT pg_catalog.array_agg(attname::text)
    INTO v_bucket_columns
    FROM pg_catalog.pg_attribute
    WHERE attrelid = TG_RELID
      AND attname IN ('rx_bucket', 'rxdb_bucket')
      AND attnum > 0
      AND NOT attisdropped;

    IF pg_catalog.cardinality(v_bucket_columns) > 1 THEN
        RAISE EXCEPTION 'rx: %.% has both rx_bucket and rxdb_bucket, keep a single bucket column', v_namespace, v_entity
            USING ERRCODE = 'invalid_table_definition';
    END IF;
    v_bucket_column := v_bucket_columns[1];
    v_is_bucketed := v_bucket_column IS NOT NULL;

    v_old_bucket := CASE WHEN TG_OP <> 'INSERT' THEN NULLIF((pg_catalog.to_jsonb(OLD)->>v_bucket_column), '') END;
    v_new_bucket := CASE WHEN TG_OP <> 'DELETE' THEN NULLIF((pg_catalog.to_jsonb(NEW)->>v_bucket_column), '') END;

    IF v_is_bucketed AND (TG_OP <> 'INSERT' AND v_old_bucket IS NULL OR TG_OP <> 'DELETE' AND v_new_bucket IS NULL) THEN
        RAISE EXCEPTION 'rx: bucketed entity %.% requires a non-null %', v_namespace, v_entity, v_bucket_column
            USING ERRCODE = 'not_null_violation';
    END IF;

    IF pg_catalog.current_setting('rx.sync_enabled', true) = 'false' THEN
        IF TG_OP != 'DELETE' THEN
            RETURN NULL;
        END IF;

        v_captured_deletes := NULLIF(pg_catalog.current_setting('rx.captured_deletes', true), '')::jsonb;
        IF v_captured_deletes IS NULL THEN
            RETURN NULL;
        END IF;

        -- 推送事务内只捕获实际 DELETE，不写日志；哪些是客户端显式删的，由 rx_mutations 在业务写之后
        -- 按 id 列类型的等值关系配对。键取分区根：叶分区触发时 TG_RELID 是叶，请求里的可能是根表
        v_capture_key := pg_catalog.jsonb_build_array(
            COALESCE(pg_catalog.pg_partition_root(TG_RELID::regclass)::oid, TG_RELID)::text, OLD.id::text
        )::text;
        PERFORM pg_catalog.set_config(
            'rx.captured_deletes',
            pg_catalog.jsonb_set(v_captured_deletes, ARRAY[v_capture_key], pg_catalog.jsonb_build_object(
                'namespace', v_namespace, 'entity', v_entity, 'beforeData', pg_catalog.to_jsonb(OLD)
            ))::text,
            true
        );
        RETURN OLD;
    END IF;

    -- 尝试从配置或会话变量获取 branchId (可选)
    -- v_branch_id := current_setting('rx.branch_id', true);
    -- IF v_branch_id IS NULL THEN v_branch_id := 'main'; END IF;

    -- 历史（US-229）与日志同一事务、同一处写入；历史始终带完整正文，不受分区日志剥正文的影响
    IF (TG_OP = 'INSERT') THEN
        v_entity_id := NEW.id::text;
        v_patch := pg_catalog.to_jsonb(NEW);

        INSERT INTO public.rx_change (
            namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId",
            "beforeData", "afterData", "snapshotComplete"
        ) VALUES (
            v_namespace, v_entity, v_new_bucket, v_entity_id, 'INSERT',
            CASE WHEN v_is_bucketed THEN NULL ELSE v_patch END,
            NULL,
            v_branch_id,
            NULL,
            CASE WHEN v_is_bucketed THEN NULL ELSE pg_catalog.to_jsonb(NEW) END,
            NOT v_is_bucketed
        ) RETURNING id INTO v_change_id;
        PERFORM public.rx_record_change_history(
            v_change_id, v_namespace, v_entity, v_entity_id, v_new_bucket, 'INSERT',
            v_patch, NULL, NULL, pg_catalog.to_jsonb(NEW), 'trigger'
        );
        RETURN NEW;

    ELSIF (TG_OP = 'UPDATE') THEN
        v_entity_id := NEW.id::text;

        -- 计算差异
        v_patch := '{}'::jsonb;
        v_inverse_patch := '{}'::jsonb;

        -- 遍历 NEW 的键
        FOR v_key IN SELECT pg_catalog.jsonb_object_keys(pg_catalog.to_jsonb(NEW)) LOOP
            v_val_new := pg_catalog.to_jsonb(NEW) -> v_key;
            v_val_old := pg_catalog.to_jsonb(OLD) -> v_key;

            -- 如果值不同，则记录
            IF v_val_new IS DISTINCT FROM v_val_old THEN
                v_patch := pg_catalog.jsonb_set(v_patch, ARRAY[v_key], v_val_new);
                v_inverse_patch := pg_catalog.jsonb_set(v_inverse_patch, ARRAY[v_key], v_val_old);
            END IF;
        END LOOP;

        IF v_old_bucket IS DISTINCT FROM v_new_bucket THEN
            INSERT INTO public.rx_change (
                namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId",
                "beforeData", "afterData", "snapshotComplete"
            ) VALUES (
                v_namespace, v_entity, v_old_bucket, v_entity_id, 'DELETE', NULL, NULL, v_branch_id,
                NULL, NULL, true
            );
            INSERT INTO public.rx_change (
                namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId",
                "beforeData", "afterData", "snapshotComplete"
            ) VALUES (
                v_namespace, v_entity, v_new_bucket, v_entity_id, 'INSERT', NULL, NULL, v_branch_id,
                NULL, NULL, false
            ) RETURNING id INTO v_change_id;
            -- 换区在日志里是旧区的移除加新区的写入，在历史里仍是一次修改，记在新区
            PERFORM public.rx_record_change_history(
                v_change_id, v_namespace, v_entity, v_entity_id, v_new_bucket, 'UPDATE',
                v_patch, v_inverse_patch, pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), 'trigger'
            );
            RETURN NEW;
        END IF;

        -- 如果有变更才插入
        IF v_patch != '{}'::jsonb THEN
            INSERT INTO public.rx_change (
                namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId",
                "beforeData", "afterData", "snapshotComplete"
            ) VALUES (
                v_namespace, v_entity, v_new_bucket, v_entity_id, 'UPDATE',
                CASE WHEN v_is_bucketed THEN NULL ELSE v_patch END,
                CASE WHEN v_is_bucketed THEN NULL ELSE v_inverse_patch END,
                v_branch_id,
                CASE WHEN v_is_bucketed THEN NULL ELSE pg_catalog.to_jsonb(OLD) END,
                CASE WHEN v_is_bucketed THEN NULL ELSE pg_catalog.to_jsonb(NEW) END,
                NOT v_is_bucketed
            ) RETURNING id INTO v_change_id;
            PERFORM public.rx_record_change_history(
                v_change_id, v_namespace, v_entity, v_entity_id, v_new_bucket, 'UPDATE',
                v_patch, v_inverse_patch, pg_catalog.to_jsonb(OLD), pg_catalog.to_jsonb(NEW), 'trigger'
            );
        END IF;
        RETURN NEW;

    ELSIF (TG_OP = 'DELETE') THEN
        v_entity_id := OLD.id::text;
        v_patch := pg_catalog.to_jsonb(OLD);

        INSERT INTO public.rx_change (
            namespace, entity, bucket, "entityId", type, patch, "inversePatch", "branchId",
            "beforeData", "afterData", "snapshotComplete"
        ) VALUES (
            v_namespace, v_entity, v_old_bucket, v_entity_id, 'DELETE',
            CASE WHEN v_is_bucketed THEN NULL ELSE v_patch END,
            NULL,
            v_branch_id,
            CASE WHEN v_is_bucketed THEN NULL ELSE pg_catalog.to_jsonb(OLD) END,
            NULL,
            NOT v_is_bucketed
        ) RETURNING id INTO v_change_id;
        PERFORM public.rx_record_change_history(
            v_change_id, v_namespace, v_entity, v_entity_id, v_old_bucket, 'DELETE',
            v_patch, NULL, pg_catalog.to_jsonb(OLD), NULL, 'trigger'
        );
        RETURN OLD;
    END IF;

    RETURN NULL;
END;
$$;


ALTER FUNCTION public.rx_log_change_trigger() OWNER TO postgres;

--
-- Name: rx_mutations(jsonb, jsonb, jsonb, boolean, jsonb, boolean, jsonb, uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations(p_upserts jsonb DEFAULT '[]'::jsonb, p_deletes jsonb DEFAULT '[]'::jsonb, p_changes jsonb DEFAULT '[]'::jsonb, p_skip_sync boolean DEFAULT false, p_updates jsonb DEFAULT '[]'::jsonb, p_receipts boolean DEFAULT false, p_deferred_columns jsonb DEFAULT '[]'::jsonb, p_backend_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
  op jsonb;
  upsert_results jsonb := '[]'::jsonb;
  update_count int := 0;
  delete_count int := 0;
  changes_count int := 0;
  max_change_id bigint := NULL;
  change_id_mapping jsonb := '[]'::jsonb;
  normalized_changes jsonb := '[]'::jsonb;
  entity_states jsonb := '{}'::jsonb;
  state_key text;
  state_entry jsonb;
  schema_name text;
  table_name text;
  entity_id text;
  change_type text;
  current_data jsonb;
  before_data jsonb;
  after_data jsonb;
  snapshot_complete boolean;
  v_groups jsonb;
  v_entities jsonb;
  v_entity_order text[];
  v_entity_main_info jsonb;
  v_rec record;
  v_pairs jsonb;
  v_all_exist boolean;
  v_client_id text;
  v_changes_to_log jsonb;
  v_log_result jsonb;
  v_entity_results jsonb;
  v_previous_sync text := COALESCE(pg_catalog.current_setting('rx.sync_enabled', true), '');
  v_previous_deletes text := COALESCE(pg_catalog.current_setting('rx.captured_deletes', true), '');
  v_explicit_deletes jsonb := '{}'::jsonb;
  v_delete_context jsonb;
  v_root_captures jsonb;
  v_backend_id uuid;
  v_group_matches jsonb;
  v_group_keys text[];
  v_matched_keys text[] := '{}'::text[];
  v_relation regclass;
  v_root_oid oid;
  v_deferred jsonb;
  v_round jsonb;
  v_deletes jsonb;
  v_round_entities jsonb;
  v_excluded jsonb := '{}'::jsonb;
  v_retry_outcome jsonb;
BEGIN
  -- 预期的远端身份先比一次（US-245）：远端已换身份时一行业务都不写、不碰日志锁就拒绝，停在身份不匹配的客户端反复推送
  -- 也不会在服务端留下死元组、序列空洞或业务触发器的非事务副作用。写完日志之后的第 5 步还会再比一次
  IF p_backend_id IS NOT NULL THEN
    v_backend_id := public.rx_backend_id();
    IF v_backend_id IS DISTINCT FROM p_backend_id THEN
      RAISE EXCEPTION USING
        ERRCODE = 'RX005',
        MESSAGE = 'rx: the remote backend is not the expected one',
        DETAIL = COALESCE(v_backend_id::text, '');
    END IF;
  END IF;

  -- 0. 只读载荷校验配对与延迟外键列，失败时快照、日志与业务表都还没动
  PERFORM public.rx_assert_push_integrity(p_upserts, p_deletes, p_changes, p_skip_sync, p_updates);
  v_deferred := public.rx_mutations_deferred_columns(p_deferred_columns);

  PERFORM pg_catalog.set_config('rx.sync_enabled', CASE WHEN p_skip_sync THEN 'false' ELSE 'true' END, true);
  -- 推送路径打开删除捕获：同步触发器把实际 DELETE 的 OLD 收进事务上下文，业务写之后再与显式删除配对
  PERFORM pg_catalog.set_config('rx.captured_deletes', CASE WHEN p_skip_sync THEN '{}' ELSE '' END, true);

  -- 1. 在实体操作前固化每条 change 的前后完整快照
  FOR op IN SELECT value FROM pg_catalog.jsonb_array_elements(p_changes)
  LOOP
    schema_name := COALESCE(op->>'schema', 'public');
    table_name := op->>'table';
    entity_id := op->>'entityId';
    change_type := op->>'type';
    state_key := pg_catalog.jsonb_build_array(op->>'namespace', op->>'entity', entity_id)::text;
    current_data := NULL;

    IF entity_states ? state_key THEN
      state_entry := entity_states->state_key;
      IF (state_entry->>'exists')::boolean THEN
        current_data := state_entry->'value';
      END IF;
    ELSIF table_name IS NOT NULL THEN
      EXECUTE pg_catalog.format(
        'SELECT pg_catalog.to_jsonb(source) FROM %I.%I AS source WHERE source.id::text = $1 LIMIT 1',
        schema_name,
        table_name
      )
      INTO current_data
      USING entity_id;
    END IF;

    snapshot_complete := COALESCE(op->>'branchId', 'main') = 'main';
    CASE change_type
      WHEN 'INSERT' THEN
        before_data := current_data;
        after_data := COALESCE(NULLIF(op->'patch', 'null'::jsonb), '{}'::jsonb);
        snapshot_complete := snapshot_complete AND NULLIF(op->'patch', 'null'::jsonb) IS NOT NULL;
      WHEN 'UPDATE' THEN
        before_data := COALESCE(current_data, NULLIF(op->'inversePatch', 'null'::jsonb));
        after_data := COALESCE(before_data, '{}'::jsonb) || COALESCE(NULLIF(op->'patch', 'null'::jsonb), '{}'::jsonb);
        snapshot_complete := snapshot_complete AND current_data IS NOT NULL;
      WHEN 'DELETE' THEN
        before_data := COALESCE(current_data, NULLIF(op->'inversePatch', 'null'::jsonb));
        after_data := NULL;
        snapshot_complete := snapshot_complete AND before_data IS NOT NULL;
      ELSE
        RAISE EXCEPTION 'Unsupported rx change type: %', change_type;
    END CASE;

    -- rxHistorySource 只由本函数给级联删除的子行打（见第 4 步），载荷里带的不认
    normalized_changes := normalized_changes || pg_catalog.jsonb_build_array(
      (op - 'schema' - 'table' - 'rxHistorySource') || pg_catalog.jsonb_build_object(
        'beforeData', before_data,
        'afterData', after_data,
        'snapshotComplete', snapshot_complete,
        'rxEntityKey', pg_catalog.jsonb_build_array(schema_name, table_name, entity_id)::text
      )
    );
    entity_states := pg_catalog.jsonb_set(
      entity_states,
      ARRAY[state_key],
      pg_catalog.jsonb_build_object('exists', after_data IS NOT NULL, 'value', after_data),
      true
    );
  END LOOP;

  -- 1.5 按载荷顺序把 p_upserts/p_updates/p_deletes 的每个元素固化成「组」，
  --     再按 (schema, table, entityId) 枚举出每个实体（首次出现的 op 为准），初始状态 pending
  -- 注：下面几个子查询的列别名特意不用 schema_name/table_name/entity_id/op ——
  -- 这几个名字已经是本函数的 plpgsql 变量，在查询里原样引用会被判定为
  -- variable/column 歧义（42702），哪怕只是普通的 SELECT 列
  SELECT pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object('schema', g_schema, 'table', g_table, 'op', g_op, 'items', g_items)
    ORDER BY phase, grp_ord
  )
  INTO v_groups
  FROM (
    SELECT 1 AS phase, g.ord AS grp_ord, COALESCE(g.val->>'schema', 'public') AS g_schema,
           g.val->>'table' AS g_table, 'INSERT' AS g_op, g.val->'data' AS g_items
    FROM pg_catalog.jsonb_array_elements(p_upserts) WITH ORDINALITY AS g(val, ord)
    UNION ALL
    SELECT 2, g.ord, COALESCE(g.val->>'schema', 'public'), g.val->>'table', 'UPDATE', g.val->'data'
    FROM pg_catalog.jsonb_array_elements(p_updates) WITH ORDINALITY AS g(val, ord)
    UNION ALL
    SELECT 3, g.ord, COALESCE(g.val->>'schema', 'public'), g.val->>'table', 'DELETE', g.val->'ids'
    FROM pg_catalog.jsonb_array_elements(p_deletes) WITH ORDINALITY AS g(val, ord)
  ) AS all_groups;
  v_groups := COALESCE(v_groups, '[]'::jsonb);

  WITH items AS (
    SELECT
      grp.ord AS grp_ord,
      grp.val->>'schema' AS g_schema,
      grp.val->>'table' AS g_table,
      grp.val->>'op' AS g_op,
      it.ord AS item_ord,
      CASE WHEN grp.val->>'op' = 'DELETE' THEN it.val #>> '{}' ELSE it.val->>'id' END AS g_entity_id
    FROM pg_catalog.jsonb_array_elements(v_groups) WITH ORDINALITY AS grp(val, ord)
    CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(grp.val->'items') WITH ORDINALITY AS it(val, ord)
  ),
  entities AS (
    SELECT DISTINCT ON (g_schema, g_table, g_entity_id)
      g_schema, g_table, g_entity_id, g_op, grp_ord, item_ord
    FROM items
    ORDER BY g_schema, g_table, g_entity_id, grp_ord, item_ord
  )
  SELECT
    pg_catalog.array_agg(key ORDER BY grp_ord, item_ord),
    pg_catalog.jsonb_object_agg(key, value)
  INTO v_entity_order, v_entities
  FROM (
    SELECT
      pg_catalog.jsonb_build_array(g_schema, g_table, g_entity_id)::text AS key,
      pg_catalog.jsonb_build_object(
        'schema', g_schema, 'table', g_table, 'entityId', g_entity_id, 'op', g_op,
        'status', 'pending', 'localIds', '[]'::jsonb
      ) AS value,
      grp_ord, item_ord
    FROM entities
  ) AS keyed;
  v_entity_order := COALESCE(v_entity_order, '{}'::text[]);
  v_entities := COALESCE(v_entities, '{}'::jsonb);

  -- 2. 按 clientId 排序加咨询锁，避免同一客户端的并发批次交错写日志
  FOR v_client_id IN
    SELECT DISTINCT c->>'clientId'
    FROM pg_catalog.jsonb_array_elements(normalized_changes) AS t(c)
    WHERE c->>'clientId' IS NOT NULL
    ORDER BY 1
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx_mutations:' || v_client_id));
  END LOOP;

  -- 本批每个实体的 main 源变更 localId 列表与 (clientId, localId) 对；全部已落库则跳过业务写、直接记 applied
  -- 分两层聚合：per_entity 先把 localIds/pairs 聚合成普通列，外层再聚合成一个 jsonb 对象——
  -- jsonb_object_agg 的参数里不能直接嵌 jsonb_agg（Postgres 不允许聚合调用嵌套聚合调用）
  WITH main_logs AS (
    SELECT
      c->>'rxEntityKey' AS entity_key,
      c->>'clientId' AS client_id,
      (c->>'localId')::integer AS local_id,
      ordinality
    FROM pg_catalog.jsonb_array_elements(normalized_changes) WITH ORDINALITY AS t(c, ordinality)
    WHERE COALESCE(c->>'branchId', 'main') = 'main'
      AND c->>'clientId' IS NOT NULL AND c->>'localId' IS NOT NULL
  ),
  per_entity AS (
    SELECT
      entity_key,
      pg_catalog.jsonb_agg(local_id ORDER BY ordinality) AS local_ids,
      pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('clientId', client_id, 'localId', local_id) ORDER BY ordinality) AS pairs
    FROM main_logs
    GROUP BY entity_key
  )
  SELECT pg_catalog.jsonb_object_agg(
    entity_key,
    pg_catalog.jsonb_build_object('localIds', local_ids, 'pairs', pairs)
  )
  INTO v_entity_main_info
  FROM per_entity;
  v_entity_main_info := COALESCE(v_entity_main_info, '{}'::jsonb);

  FOR v_rec IN SELECT * FROM pg_catalog.jsonb_each(v_entity_main_info)
  LOOP
    CONTINUE WHEN NOT (v_entities ? v_rec.key);

    v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_rec.key, 'localIds'], v_rec.value->'localIds', true);

    v_pairs := v_rec.value->'pairs';
    IF pg_catalog.jsonb_array_length(v_pairs) > 0 THEN
      SELECT pg_catalog.bool_and(
        EXISTS (
          SELECT 1 FROM public.rx_change AS rc
          WHERE rc."clientId" = p.value->>'clientId' AND rc."localId" = (p.value->>'localId')::integer
        )
      )
      INTO v_all_exist
      FROM pg_catalog.jsonb_array_elements(v_pairs) AS p(value);

      IF v_all_exist THEN
        v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_rec.key, 'status'], '"applied"'::jsonb, true);
      END IF;
    END IF;
  END LOOP;

  -- 3. 按载荷顺序分组执行业务写；跳过已判定为 applied 的实体（幂等重放）。
  --    外键成环（US-038）时客户端带 p_deferred_columns：分三遍执行——写 INSERT / UPDATE 时这些列先拿掉（新建即为空、
  --    修改即不改），在执行 DELETE 之前补写，最后执行 DELETE。补写失败时整轮回滚，把该实体按补写的错误标为被拒后重来；
  --    排除集只增不减，循环必然收敛。不带延迟列时只走一遍，与从前逐字相同
  IF v_deferred = '{}'::jsonb THEN
    v_round := public.rx_mutations_apply_groups(
      v_groups, v_entities, ARRAY['INSERT', 'UPDATE', 'DELETE'], p_skip_sync, p_receipts, '{}'::jsonb
    );
  ELSE
    v_round_entities := v_entities;
    LOOP
      v_entities := v_round_entities;
      FOR v_rec IN SELECT key, value FROM pg_catalog.jsonb_each(v_excluded)
      LOOP
        v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_rec.key], (v_entities->v_rec.key) || v_rec.value);
      END LOOP;
      v_retry_outcome := NULL;
      BEGIN
        v_round := public.rx_mutations_apply_groups(
          v_groups, v_entities, ARRAY['INSERT', 'UPDATE'], p_skip_sync, p_receipts, v_deferred
        );
        v_entities := v_round->'entities';
        -- 补写失败的实体与原因放在变量里带出去：整轮回滚会连同事务设置一起撤销，变量不会
        v_retry_outcome := public.rx_mutations_fill_deferred(v_round->'deferred', v_entities, p_receipts);
        IF v_retry_outcome IS NOT NULL THEN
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
        EXIT;
      EXCEPTION
        WHEN SQLSTATE 'RX004' THEN
          -- 补写失败的实体：整轮已回滚（含本轮的业务写与删除捕获），下一轮不再写它
          IF v_excluded ? (v_retry_outcome->>'key') THEN
            RAISE EXCEPTION 'rx: deferred foreign key retry did not converge for %', v_retry_outcome->>'key';
          END IF;
          v_excluded := v_excluded || pg_catalog.jsonb_build_object(v_retry_outcome->>'key', v_retry_outcome->'outcome');
      END;
    END LOOP;
  END IF;
  v_entities := v_round->'entities';
  upsert_results := v_round->'upserted';
  update_count := (v_round->>'updated')::int;
  delete_count := (v_round->>'deleted')::int;

  -- 显式删除与捕获的实际删除按 id 列类型的等值配对，与 rx_batch_delete 的 id = ANY($1::类型[]) 同一判据：
  -- uuid 大小写、numeric 的精度与小数位（"1" 与存储的 1.00）这类拼写差异都认成同一行，不比文本。
  -- 只拿同一分区根的捕获来配——别的表的 id 文本未必能转成本表的类型。同一行以两种拼写同批列出时
  -- 两条源日志都配到这一行；客户端按规范 id 推送不会出现，不为此把 duplicate_write 的文本比较改成按类型比较
  v_delete_context := COALESCE(NULLIF(pg_catalog.current_setting('rx.captured_deletes', true), '')::jsonb, '{}'::jsonb);
  FOR op IN SELECT value FROM pg_catalog.jsonb_array_elements(p_deletes) WHERE v_delete_context != '{}'::jsonb
  LOOP
    schema_name := COALESCE(op->>'schema', 'public');
    table_name := op->>'table';
    v_relation := pg_catalog.to_regclass(pg_catalog.format('%I.%I', schema_name, table_name));
    v_root_oid := COALESCE(pg_catalog.pg_partition_root(v_relation), v_relation)::oid;
    SELECT COALESCE(pg_catalog.jsonb_object_agg(key, value), '{}'::jsonb)
    INTO v_root_captures
    FROM pg_catalog.jsonb_each(v_delete_context)
    WHERE (key::jsonb)->>0 = v_root_oid::text;
    CONTINUE WHEN v_root_captures = '{}'::jsonb;

    EXECUTE pg_catalog.format(
      'SELECT COALESCE(pg_catalog.jsonb_object_agg(
          pg_catalog.jsonb_build_array($2, $3, ids.value)::text, captured.value->''beforeData''), ''{}''::jsonb),
        COALESCE(pg_catalog.array_agg(captured.key), ''{}''::text[])
      FROM pg_catalog.jsonb_array_elements_text($1) AS ids(value)
      JOIN pg_catalog.jsonb_each($4) AS captured(key, value)
        ON (ARRAY[(captured.key::jsonb)->>1]::%1$s)[1] = (ARRAY[ids.value]::%1$s)[1]',
      public.rx_id_array_type(table_name, schema_name)
    ) INTO v_group_matches, v_group_keys USING op->'ids', schema_name, table_name, v_root_captures;
    v_explicit_deletes := v_explicit_deletes || v_group_matches;
    v_matched_keys := v_matched_keys || v_group_keys;
  END LOOP;

  -- 显式删除可能先被拒绝，随后被同批允许的父行级联删除；以触发器捕获的真实结果为准。
  FOR v_rec IN
    SELECT key, value FROM pg_catalog.jsonb_each(v_explicit_deletes)
    WHERE pg_catalog.jsonb_typeof(value) = 'object'
  LOOP
    v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_rec.key, 'status'], '"applied"'::jsonb, true);
    v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_rec.key],
      (v_entities->v_rec.key) - 'code' - 'reason' - 'message' - 'dependsOn');
  END LOOP;

  -- 4. 保留源日志的映射；最终显式 DELETE 一律以触发器捕获的实际 OLD 为快照。
  --    不能只补 snapshotComplete = false 的：客户端 DELETE 的 inversePatch 按协议不含 id，规范化阶段
  --    仅凭它非空就判了完整，调用方读不到的行（RLS 隐藏）只剩这份缺 id 的快照，按 id 过滤的拉取会漏删
  SELECT COALESCE(pg_catalog.jsonb_agg(
    CASE WHEN COALESCE(c->>'branchId', 'main') = 'main' AND c->>'type' = 'DELETE'
      AND pg_catalog.jsonb_typeof(v_explicit_deletes->(c->>'rxEntityKey')) = 'object'
      AND ord = (SELECT pg_catalog.max(last_ord)
        FROM pg_catalog.jsonb_array_elements(normalized_changes) WITH ORDINALITY AS last_change(value, last_ord)
        WHERE value->>'rxEntityKey' = c->>'rxEntityKey' AND COALESCE(value->>'branchId', 'main') = 'main')
    THEN c || pg_catalog.jsonb_build_object(
      'beforeData', v_explicit_deletes->(c->>'rxEntityKey'), 'afterData', NULL, 'snapshotComplete', true
    ) ELSE c END ORDER BY ord
  ), '[]'::jsonb)
  INTO v_changes_to_log
  FROM pg_catalog.jsonb_array_elements(normalized_changes) WITH ORDINALITY AS t(c, ord)
  WHERE COALESCE(c->>'branchId', 'main') != 'main'
     OR (v_entities->(c->>'rxEntityKey')->>'status') = 'applied';

  -- 隐式删除必须排在源 INSERT / UPDATE 之后，避免拉取端把同批已删子行重新插回。
  -- 变更历史按 rxHistorySource 把它们记成服务端级联（US-229）。
  -- 整批源日志同属一个客户端事务时，级联删除也记进这个事务，待拉数里仍是一条记录（US-226）
  SELECT v_changes_to_log || COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'namespace', value->>'namespace', 'entity', value->>'entity', 'entityId', value->'beforeData'->>'id',
    'type', 'DELETE', 'patch', value->'beforeData', 'branchId', 'main',
    'clientId', NULL, 'localId', NULL, 'beforeData', value->'beforeData', 'snapshotComplete', true,
    'rxHistorySource', 'cascade', 'transactionId', batch.transaction_id
  ) ORDER BY key), '[]'::jsonb)
  INTO v_changes_to_log
  FROM pg_catalog.jsonb_each(v_delete_context)
  CROSS JOIN (
    SELECT CASE
      WHEN pg_catalog.count(*) = pg_catalog.count(source.c->>'transactionId')
        AND pg_catalog.count(DISTINCT source.c->>'transactionId') = 1
      THEN pg_catalog.min(source.c->>'transactionId')
    END AS transaction_id
    FROM pg_catalog.jsonb_array_elements(v_changes_to_log) AS source(c)
  ) AS batch
  WHERE NOT (key = ANY(v_matched_keys));

  -- 落库交给 rx_insert_changes（SECURITY DEFINER）：生产权限下调用方没有 rx_change 写权限（US-218 阶段 C）
  IF pg_catalog.jsonb_array_length(v_changes_to_log) > 0 THEN
    PERFORM pg_catalog.set_config('rx.insert_changes', 'on', true);
    v_log_result := public.rx_insert_changes(v_changes_to_log);
    PERFORM pg_catalog.set_config('rx.insert_changes', '', true);
    changes_count := (v_log_result->>'changes')::int;
    max_change_id := (v_log_result->>'max_change_id')::bigint;
    change_id_mapping := v_log_result->'change_id_mapping';
  END IF;

  -- 5. 预期的远端身份（US-245）：写完日志才比，这时本事务持有 rx_change 上的锁，换身份的唯一途径
  --    TRUNCATE rx_change 要等本事务结束；在此之前提交的轮换，这条语句读得到。对不上整个事务回滚：
  --    业务行、日志、变更历史与实时通知一条不留，客户端按 DETAIL 里的当前身份报远端已重建。
  --    两个前提：一是 READ COMMITTED（PostgREST 的默认），每条语句取新快照，读得到入口比过之后才提交的轮换；
  --    二是这批写了日志。全部被拒时没有写日志、也没有业务写入，这次比较不与 TRUNCATE 互斥，
  --    由客户端兜底：有被拒的行时它要读远端当前行，回执落库之前照旧单独核对远端身份
  IF p_backend_id IS NOT NULL THEN
    v_backend_id := public.rx_backend_id();
    IF v_backend_id IS DISTINCT FROM p_backend_id THEN
      RAISE EXCEPTION USING
        ERRCODE = 'RX005',
        MESSAGE = 'rx: the remote backend is not the expected one',
        DETAIL = COALESCE(v_backend_id::text, '');
    END IF;
  END IF;

  -- 6. 返回；entity_results 只在 p_receipts = true 时出现，按载荷顺序排列
  IF p_receipts THEN
    SELECT COALESCE(pg_catalog.jsonb_agg(v_entities->key ORDER BY ord), '[]'::jsonb)
    INTO v_entity_results
    FROM pg_catalog.unnest(v_entity_order) WITH ORDINALITY AS t(key, ord);
  END IF;

  PERFORM pg_catalog.set_config('rx.sync_enabled', v_previous_sync, true);
  PERFORM pg_catalog.set_config('rx.captured_deletes', v_previous_deletes, true);

  RETURN pg_catalog.jsonb_build_object(
    'upserted', upsert_results,
    'updated', update_count,
    'deleted', delete_count,
    'changes', changes_count,
    'max_change_id', max_change_id,
    'change_id_mapping', change_id_mapping
  ) || CASE WHEN p_receipts THEN pg_catalog.jsonb_build_object('entity_results', v_entity_results) ELSE '{}'::jsonb END
    || CASE WHEN p_backend_id IS NULL THEN '{}'::jsonb ELSE pg_catalog.jsonb_build_object('backend_id', v_backend_id) END;
END;
$_$;


ALTER FUNCTION public.rx_mutations(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb, p_receipts boolean, p_deferred_columns jsonb, p_backend_id uuid) OWNER TO postgres;

--
-- Name: rx_mutations_apply_group(text, text, text, jsonb, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_apply_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_mutations_apply_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) OWNER TO postgres;

--
-- Name: rx_mutations_apply_groups(jsonb, jsonb, text[], boolean, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_apply_groups(p_groups jsonb, p_entities jsonb, p_ops text[], p_skip_sync boolean, p_receipts boolean, p_deferred jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
DECLARE
  v_entities jsonb := p_entities;
  v_phase_group record;
  v_item jsonb;
  v_filtered_items jsonb;
  entity_id text;
  v_entity_key text;
  v_group_ok boolean;
  v_group_result jsonb;
  v_columns text[];
  v_column text;
  v_values jsonb;
  v_deferred_values jsonb := '{}'::jsonb;
  v_upserted jsonb := '[]'::jsonb;
  v_updated int := 0;
  v_deleted int := 0;
BEGIN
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
    v_filtered_items := '[]'::jsonb;
    FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_phase_group.items) AS t(value)
    LOOP
      entity_id := CASE WHEN v_phase_group.op = 'DELETE' THEN v_item #>> '{}' ELSE v_item->>'id' END;
      v_entity_key := pg_catalog.jsonb_build_array(v_phase_group.schema_name, v_phase_group.table_name, entity_id)::text;
      CONTINUE WHEN v_entities->v_entity_key->>'status' IS DISTINCT FROM 'pending';
      -- 延迟列：拿掉非空的值（新建即为空、修改即不改），记下来留给补写
      IF v_phase_group.op != 'DELETE' AND pg_catalog.cardinality(v_columns) > 0 THEN
        v_values := '{}'::jsonb;
        FOREACH v_column IN ARRAY v_columns
        LOOP
          IF v_item ? v_column AND pg_catalog.jsonb_typeof(v_item->v_column) != 'null' THEN
            v_values := v_values || pg_catalog.jsonb_build_object(v_column, v_item->v_column);
            v_item := v_item - v_column;
          END IF;
        END LOOP;
        IF v_values != '{}'::jsonb THEN
          v_deferred_values := v_deferred_values || pg_catalog.jsonb_build_object(v_entity_key, pg_catalog.jsonb_build_object(
            'schema', v_phase_group.schema_name, 'table', v_phase_group.table_name, 'entityId', entity_id,
            'values', COALESCE(v_deferred_values->v_entity_key->'values', '{}'::jsonb) || v_values
          ));
        END IF;
        -- 修改只改了延迟列：拿掉之后只剩 id，这一遍没有可写的，直接留给补写（被拒、已不存在都在补写时判）
        IF v_phase_group.op = 'UPDATE' AND v_item = pg_catalog.jsonb_build_object('id', v_item->'id') THEN
          v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_entity_key, 'status'], '"applied"'::jsonb, true);
          CONTINUE;
        END IF;
      END IF;
      v_filtered_items := v_filtered_items || pg_catalog.jsonb_build_array(v_item);
    END LOOP;

    CONTINUE WHEN pg_catalog.jsonb_array_length(v_filtered_items) = 0;

    v_group_ok := true;
    IF p_receipts THEN
      BEGIN
        v_group_result := public.rx_mutations_apply_group(
          v_phase_group.op, v_phase_group.schema_name, v_phase_group.table_name, v_filtered_items, p_skip_sync
        );
      EXCEPTION
        WHEN insufficient_privilege OR SQLSTATE 'RX001' OR foreign_key_violation THEN
          v_group_ok := false;
      END;
    ELSE
      -- p_receipts = false：不开子事务，第一个错误原样上抛（全有或全无，等于阶段 A）
      v_group_result := public.rx_mutations_apply_group(
        v_phase_group.op, v_phase_group.schema_name, v_phase_group.table_name, v_filtered_items, p_skip_sync
      );
    END IF;

    IF v_group_ok THEN
      FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_filtered_items) AS t(value)
      LOOP
        entity_id := CASE WHEN v_phase_group.op = 'DELETE' THEN v_item #>> '{}' ELSE v_item->>'id' END;
        v_entity_key := pg_catalog.jsonb_build_array(v_phase_group.schema_name, v_phase_group.table_name, entity_id)::text;
        v_entities := pg_catalog.jsonb_set(v_entities, ARRAY[v_entity_key, 'status'], '"applied"'::jsonb, true);
      END LOOP;
    ELSE
      -- 组失败（只有 p_receipts = true 才会走到这）：整组已回滚，逐实体各自子事务重放，
      -- 每个实体的 applied / rejected 结果合并回 v_entities（保留已有的 localIds 等字段）
      v_group_result := public.rx_mutations_replay_group(
        v_phase_group.op, v_phase_group.schema_name, v_phase_group.table_name, v_filtered_items, p_skip_sync
      );
      SELECT v_entities || pg_catalog.jsonb_object_agg(r.key, (v_entities->r.key) || r.value)
      INTO v_entities
      FROM pg_catalog.jsonb_each(v_group_result->'entities') AS r(key, value);
    END IF;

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


ALTER FUNCTION public.rx_mutations_apply_groups(p_groups jsonb, p_entities jsonb, p_ops text[], p_skip_sync boolean, p_receipts boolean, p_deferred jsonb) OWNER TO postgres;

--
-- Name: rx_mutations_deferred_columns(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_deferred_columns(p_deferred_columns jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
$_$;


ALTER FUNCTION public.rx_mutations_deferred_columns(p_deferred_columns jsonb) OWNER TO postgres;

--
-- Name: rx_mutations_depends_on(text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_depends_on(p_schema text, p_table text, p_constraint text, p_item jsonb) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_mutations_depends_on(p_schema text, p_table text, p_constraint text, p_item jsonb) OWNER TO postgres;

--
-- Name: rx_mutations_fill_deferred(jsonb, jsonb, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean) OWNER TO postgres;

--
-- Name: rx_mutations_reconcile(uuid, jsonb, integer, boolean, jsonb, jsonb, jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_reconcile(p_backend_id uuid, p_requests jsonb, p_limit integer, p_conditional boolean DEFAULT false, p_upserts jsonb DEFAULT '[]'::jsonb, p_deletes jsonb DEFAULT '[]'::jsonb, p_changes jsonb DEFAULT '[]'::jsonb, p_updates jsonb DEFAULT '[]'::jsonb, p_deferred_columns jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
$_$;


ALTER FUNCTION public.rx_mutations_reconcile(p_backend_id uuid, p_requests jsonb, p_limit integer, p_conditional boolean, p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_updates jsonb, p_deferred_columns jsonb) OWNER TO postgres;

--
-- Name: rx_mutations_replay_group(text, text, text, jsonb, boolean); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_mutations_replay_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) RETURNS jsonb
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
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
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', '42501', 'reason', 'denied', 'message', v_message
        );
      WHEN SQLSTATE 'RX001' THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', 'RX001', 'reason', 'gone', 'message', v_message
        );
      WHEN foreign_key_violation THEN
        GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_constraint = CONSTRAINT_NAME;
        v_outcome := pg_catalog.jsonb_build_object(
          'status', 'rejected', 'code', '23503', 'reason', 'dependency', 'message', v_message,
          'dependsOn', public.rx_mutations_depends_on(p_schema, p_table, v_constraint, v_item)
        );
    END;

    v_entities := v_entities || pg_catalog.jsonb_build_object(
      pg_catalog.jsonb_build_array(p_schema, p_table, v_entity_id)::text, v_outcome
    );
  END LOOP;

  RETURN pg_catalog.jsonb_build_object(
    'upserted', v_upserted, 'updated', v_updated, 'deleted', v_deleted, 'entities', v_entities
  );
END;
$$;


ALTER FUNCTION public.rx_mutations_replay_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) OWNER TO postgres;

--
-- Name: rx_pending_change_counts(jsonb, text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_pending_change_counts(p_probes jsonb, p_branch_ids text[] DEFAULT NULL::text[]) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_pending_change_counts(p_probes jsonb, p_branch_ids text[]) OWNER TO postgres;

--
-- Name: rx_change; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.rx_change (
    id integer NOT NULL,
    namespace character varying DEFAULT 'public'::character varying NOT NULL,
    entity character varying NOT NULL,
    bucket character varying,
    "entityId" character varying NOT NULL,
    "branchId" character varying DEFAULT 'main'::character varying,
    type character varying NOT NULL,
    patch jsonb,
    "inversePatch" jsonb,
    "beforeData" jsonb,
    "afterData" jsonb,
    "snapshotComplete" boolean DEFAULT false NOT NULL,
    "transactionId" uuid,
    "localId" integer,
    "clientId" character varying,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rx_change_type_check CHECK (((type)::text = ANY ((ARRAY['INSERT'::character varying, 'UPDATE'::character varying, 'DELETE'::character varying])::text[])))
);


ALTER TABLE public.rx_change OWNER TO postgres;

--
-- Name: rx_pull_bucket_changes(integer, integer, text, text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text DEFAULT NULL::text, p_filter jsonb DEFAULT NULL::jsonb) RETURNS SETOF public.rx_change
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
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
    v_row_expression := public.rx_selectable_row_expression(v_columns);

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
$_$;


ALTER FUNCTION public.rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text, p_filter jsonb) OWNER TO postgres;

--
-- Name: rx_pull_bucket_snapshot(text, text, text, jsonb, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb DEFAULT NULL::jsonb, p_after_id text DEFAULT NULL::text, p_limit integer DEFAULT 1000) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $_$
DECLARE
    v_table_name text;
    v_bucket_column text;
    v_columns text[];
    v_row_expression text;
    v_id_type text;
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
    v_row_expression := public.rx_selectable_row_expression(v_columns);

    -- 游标按 id 列自己的类型比较，与 ORDER BY 同一个序（整数 id 按文本比较时 '10' < '9'）
    SELECT pg_catalog.format_type(attribute.atttypid, attribute.atttypmod)
    INTO v_id_type
    FROM pg_catalog.pg_attribute AS attribute
    WHERE attribute.attrelid = pg_catalog.format('%I.%I', p_namespace, v_table_name)::regclass
      AND attribute.attname = 'id'
      AND NOT attribute.attisdropped;

    EXECUTE pg_catalog.format(
        'SELECT COALESCE(pg_catalog.jsonb_agg(row_data.row_json ORDER BY row_data.row_id), ''[]''::jsonb)
         FROM (
             SELECT table_data.id AS row_id, %1$s AS row_json
             FROM %2$I.%3$I AS table_data
             WHERE table_data.%4$I::text = $1
               AND ($3 IS NULL OR table_data.id > $3::%5$s)
               AND ($2 IS NULL OR public.rx_jsonb_matches_filter(%1$s, $2))
             ORDER BY table_data.id
             LIMIT GREATEST($4, 0)
         ) AS row_data',
        v_row_expression, p_namespace, v_table_name, v_bucket_column, v_id_type
    ) INTO v_rows USING p_bucket, p_filter, p_after_id, p_limit;

    RETURN v_rows;
END;
$_$;


ALTER FUNCTION public.rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb, p_after_id text, p_limit integer) OWNER TO postgres;

--
-- Name: rx_pull_changes(integer, integer, text, text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_pull_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_branch_id text DEFAULT NULL::text, p_filter jsonb DEFAULT NULL::jsonb) RETURNS SETOF public.rx_change
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
    SELECT change.*
    FROM public.rx_change AS change
    WHERE change.id > p_since_id
      AND change.namespace = p_namespace
      AND change.entity = p_entity
      AND change.bucket IS NULL
      AND (p_branch_id IS NULL OR change."branchId" = p_branch_id)
      AND (
        p_filter IS NULL
        OR NOT change."snapshotComplete"
        OR public.rx_jsonb_matches_filter(change."beforeData", p_filter)
        OR public.rx_jsonb_matches_filter(change."afterData", p_filter)
      )
    ORDER BY change.id ASC
    LIMIT GREATEST(p_limit, 0)
$$;


ALTER FUNCTION public.rx_pull_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_branch_id text, p_filter jsonb) OWNER TO postgres;

--
-- Name: rx_record_change_history(integer, text, text, text, text, text, jsonb, jsonb, jsonb, jsonb, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_record_change_history(p_change_id integer, p_namespace text, p_entity text, p_entity_id text, p_bucket text, p_type text, p_patch jsonb, p_inverse_patch jsonb, p_before jsonb, p_after jsonb, p_source text) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
    INSERT INTO public.rx_change_history (
        "changeId", namespace, entity, "entityId", bucket, type, patch, "inversePatch",
        "beforeData", "afterData", actor, role, source, "branchId"
    ) VALUES (
        p_change_id, p_namespace, p_entity, p_entity_id, p_bucket, p_type, p_patch, p_inverse_patch,
        p_before, p_after, auth.uid(), auth.role(), p_source, 'main'
    )
$$;


ALTER FUNCTION public.rx_record_change_history(p_change_id integer, p_namespace text, p_entity text, p_entity_id text, p_bucket text, p_type text, p_patch jsonb, p_inverse_patch jsonb, p_before jsonb, p_after jsonb, p_source text) OWNER TO postgres;

--
-- Name: rx_rotate_backend_id(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_rotate_backend_id() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
    UPDATE public.rx_backend
    SET id = pg_catalog.gen_random_uuid(), "createdAt" = pg_catalog.now()
    WHERE singleton;
    RETURN NULL;
END;
$$;


ALTER FUNCTION public.rx_rotate_backend_id() OWNER TO postgres;

--
-- Name: rx_selectable_columns(text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_selectable_columns(p_namespace text, p_table text) RETURNS text[]
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_selectable_columns(p_namespace text, p_table text) OWNER TO postgres;

--
-- Name: rx_selectable_row_expression(text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_selectable_row_expression(p_columns text[]) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_selectable_row_expression(p_columns text[]) OWNER TO postgres;

--
-- Name: rx_server_protocol(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_server_protocol() RETURNS jsonb
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT pg_catalog.jsonb_build_object(
    'protocol', 1, 'release', '0.0.30', 'bucketExchange', 1, 'pushBackendCheck', 1, 'mutationsReconcile', 1,
    'pullRecordCount', 1
  )
$$;


ALTER FUNCTION public.rx_server_protocol() OWNER TO postgres;

--
-- Name: rx_server_version(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_server_version() RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
  SELECT pg_catalog.version();
$$;


ALTER FUNCTION public.rx_server_version() OWNER TO postgres;

--
-- Name: rx_strip_bucket_change_payload(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_strip_bucket_change_payload() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_strip_bucket_change_payload() OWNER TO postgres;

--
-- Name: rx_sync_exchange(uuid, jsonb, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'pg_temp'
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


ALTER FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer) OWNER TO postgres;

--
-- Name: rx_team_broadcast(text, text, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_key text;
BEGIN
  IF p_event IS NULL OR p_event NOT IN ('changed', 'revoked') OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_payload -> 'revision') IS DISTINCT FROM 'number' OR (p_payload ->> 'revision')::numeric < 1
    OR NOT EXISTS (SELECT 1 FROM rx_team.teams t WHERE t.team_id = p_team_id) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'only changed / revoked events with a revision on a known team';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_payload) LOOP
    IF v_key = 'revision' THEN
      CONTINUE;
    END IF;
    IF v_key NOT IN ('kinds', 'ids', 'userIds') OR jsonb_typeof(p_payload -> v_key) <> 'array'
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_payload -> v_key) e WHERE jsonb_typeof(e) <> 'string') THEN
      RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'payloads only carry revision, kinds, ids and userIds';
    END IF;
  END LOOP;
  PERFORM rx_team.send(p_team_id, p_event, p_payload);
END
$$;


ALTER FUNCTION public.rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb) OWNER TO postgres;

--
-- Name: rx_team_commit_page(text, text, text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text DEFAULT NULL::text, p_limit integer DEFAULT 100) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_head text;
  v_page jsonb;
BEGIN
  IF NOT (('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))) THEN
    RETURN NULL;
  END IF;
  SELECT r.head INTO v_head FROM rx_team.refs r
  WHERE r.team_id = p_team_id AND r.app_id = p_app_id AND r.ref = p_ref;
  IF v_head IS NULL THEN
    RETURN jsonb_build_object('head', NULL, 'more', false, 'remaining', 0, 'commits', '[]'::jsonb);
  END IF;
  IF EXISTS (SELECT 1 FROM rx_team.workbenches w
      WHERE w.team_id = p_team_id AND w.app_id = p_app_id AND w.trunk = p_ref) THEN
    RETURN rx_team.trunk_page(p_team_id, p_app_id, v_head, p_after, p_limit);
  END IF;
  WITH RECURSIVE
  mainline AS (
    SELECT c.commit_id, c.parent_ids, 0 AS depth FROM rx_team.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = v_head AND c.commit_id IS DISTINCT FROM p_after
    UNION ALL
    SELECT c.commit_id, c.parent_ids, m.depth + 1 FROM mainline m
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = m.parent_ids[1]
    WHERE c.commit_id IS DISTINCT FROM p_after
  ),
  known AS (
    SELECT c.commit_id, c.parent_ids FROM rx_team.commits c
    WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = p_after
    UNION
    SELECT c.commit_id, c.parent_ids FROM known k
    CROSS JOIN LATERAL unnest(k.parent_ids) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
  ),
  side AS (
    SELECT m.depth AS owner, c.commit_id, c.parent_ids, 1 AS step FROM mainline m
    CROSS JOIN LATERAL unnest(m.parent_ids[2:]) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.commit_id = c.commit_id)
      AND NOT EXISTS (SELECT 1 FROM mainline x WHERE x.commit_id = c.commit_id)
    UNION
    SELECT s.owner, c.commit_id, c.parent_ids, s.step + 1 FROM side s
    CROSS JOIN LATERAL unnest(s.parent_ids) AS parent(id)
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = parent.id
    WHERE NOT EXISTS (SELECT 1 FROM known WHERE known.commit_id = c.commit_id)
      AND NOT EXISTS (SELECT 1 FROM mainline x WHERE x.commit_id = c.commit_id)
  ),
  side_group AS (
    SELECT s.commit_id, max(s.owner) AS owner FROM side s GROUP BY s.commit_id
  ),
  ordered AS (
    SELECT s.commit_id, g.owner AS grp, max(s.step) AS rank FROM side s
    JOIN side_group g ON g.commit_id = s.commit_id AND g.owner = s.owner
    GROUP BY s.commit_id, g.owner
    UNION ALL
    SELECT m.commit_id, m.depth, 0 FROM mainline m
  ),
  numbered AS (
    SELECT o.commit_id, c.seq,
      row_number() OVER (ORDER BY o.grp DESC, o.rank DESC, c.seq) AS position,
      count(*) OVER (ORDER BY o.grp DESC) AS through_group
    FROM ordered o
    JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = o.commit_id
  ),
  page AS (
    SELECT n.commit_id, n.position FROM numbered n
    WHERE n.through_group <= greatest(greatest(1, least(p_limit, 100)), (SELECT min(x.through_group) FROM numbered x))
  )
  SELECT jsonb_build_object(
    'head', v_head,
    'found', p_after IS NULL OR v_head = p_after OR EXISTS (SELECT 1 FROM mainline m WHERE m.parent_ids[1] = p_after),
    'more', (SELECT count(*) FROM numbered) > (SELECT count(*) FROM page),
    'remaining', (SELECT count(*) FROM numbered),
    'commits', rx_team.commit_records(p_team_id, p_app_id,
      ARRAY(SELECT page.commit_id FROM page ORDER BY page.position)))
  INTO v_page;
  IF NOT (v_page ->> 'found')::boolean THEN
    RAISE EXCEPTION 'ancestry' USING ERRCODE = 'P0001', DETAIL = 'p_after is not on the first-parent chain of this branch';
  END IF;
  RETURN v_page - 'found';
END
$$;


ALTER FUNCTION public.rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer) OWNER TO postgres;

--
-- Name: rx_team_invitation_accept(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_invitation rx_team.invitations%ROWTYPE;
  v_member rx_team.members%ROWTYPE;
  v_email text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
  v_result jsonb := jsonb_build_object('teamId', p_team_id, 'userId', auth.uid()::text);
BEGIN
  SELECT lower(btrim(u.email)) INTO v_email
  FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL;
  PERFORM 1 FROM rx_team.teams w WHERE w.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT i.* INTO v_invitation
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id AND i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') AND i.email = v_email
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501',
      DETAIL = 'the invitation is invalid or the signed-in email does not match';
  END IF;
  SELECT m.* INTO v_member
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text
  FOR UPDATE;
  IF v_invitation.state = 'accepted' AND v_invitation.accepted_by = auth.uid()::text AND v_member.active THEN
    RETURN v_result;
  END IF;
  IF v_invitation.state = 'declined' THEN
    RAISE EXCEPTION 'declined' USING ERRCODE = 'P0001', DETAIL = 'the invitation was declined';
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RAISE EXCEPTION 'expired' USING ERRCODE = 'P0001', DETAIL = 'the invitation has expired';
  END IF;
  PERFORM 1
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  IF v_member.active IS NOT TRUE THEN
    INSERT INTO rx_team.members AS m (team_id, user_id, email, permissions, generation, active)
    VALUES (p_team_id, auth.uid()::text, v_email, v_invitation.permissions, 1, true)
    ON CONFLICT (team_id, user_id) DO UPDATE SET email = EXCLUDED.email,
      permissions = EXCLUDED.permissions, generation = m.generation + 1, active = true;
  END IF;
  UPDATE rx_team.invitations i SET state = 'accepted', accepted_by = auth.uid()::text
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id;
  RETURN v_result;
END
$$;


ALTER FUNCTION public.rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text) OWNER TO postgres;

--
-- Name: rx_team_invitation_decline(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_invitation rx_team.invitations%ROWTYPE;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  PERFORM 1 FROM rx_team.teams w WHERE w.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT i.* INTO v_invitation
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id AND i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501',
      DETAIL = 'the invitation is invalid or the signed-in email does not match';
  END IF;
  IF v_invitation.state = 'declined' THEN
    RETURN jsonb_build_object('invitationId', p_invitation_id);
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RAISE EXCEPTION 'voided' USING ERRCODE = 'P0001', DETAIL = 'the invitation is no longer valid';
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RAISE EXCEPTION 'expired' USING ERRCODE = 'P0001', DETAIL = 'the invitation has expired';
  END IF;
  UPDATE rx_team.invitations i SET state = 'declined'
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id;
  RETURN jsonb_build_object('invitationId', p_invitation_id);
END
$$;


ALTER FUNCTION public.rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text) OWNER TO postgres;

--
-- Name: rx_team_invitation_preview(text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_invitation rx_team.invitations%ROWTYPE;
  v_member rx_team.members%ROWTYPE;
  v_inviter rx_team.members%ROWTYPE;
  v_team text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;
  -- 身份：令牌摘要相同，且调用者的邮箱已验证、与邀请邮箱相同（邀请里的邮箱存的是小写）
  SELECT i.* INTO v_invitation
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id AND i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT w.name INTO v_team
  FROM rx_team.teams w WHERE w.team_id = p_team_id;
  -- 调用者当前是有效成员：名称与他当前的权限本来就读得到
  SELECT m.* INTO v_member
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read;
  IF FOUND THEN
    RETURN jsonb_build_object('status', 'member', 'team', v_team,
      'currentPermissions', to_jsonb(v_member.permissions), 'permissions', to_jsonb(v_invitation.permissions));
  END IF;
  -- 以下调用者都还不是成员：只有可加入的邀请带内容，其余只有状态码
  IF v_invitation.state = 'declined' THEN
    RETURN jsonb_build_object('status', 'declined');
  END IF;
  IF v_invitation.state <> 'pending' THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  IF v_invitation.expires_at <= v_now THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;
  -- 邀请人当下仍是有效的成员管理者，且持有邀请里的每一项权限
  SELECT m.* INTO v_inviter
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  RETURN jsonb_build_object('status', 'joinable', 'team', v_team, 'inviter', v_inviter.email,
    'permissions', to_jsonb(v_invitation.permissions), 'expiresAt', v_invitation.expires_at);
END
$$;


ALTER FUNCTION public.rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) OWNER TO postgres;

--
-- Name: rx_team_invitation_revoke(text, text, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_invitation rx_team.invitations%ROWTYPE;
BEGIN
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_expected_version must not be null';
  END IF;
  PERFORM 1 FROM rx_team.teams w WHERE w.team_id = p_team_id FOR NO KEY UPDATE;
  PERFORM 1
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a verified member with manage can revoke';
  END IF;
  SELECT i.* INTO v_invitation
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such invitation';
  END IF;
  IF v_invitation.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the invitation changed since it was read';
  END IF;
  IF v_invitation.state = 'accepted' THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'remove the member instead of revoking an accepted invitation';
  END IF;
  UPDATE rx_team.invitations i SET state = 'revoked', version = i.version + 1
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id;
  RETURN jsonb_build_object('invitationId', p_invitation_id, 'version', v_invitation.version + 1);
END
$$;


ALTER FUNCTION public.rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer) OWNER TO postgres;

--
-- Name: rx_team_invitations(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_invitations(p_team_id text) RETURNS TABLE(invitation_id text, email text, permissions text[], state text, inviter_id text, expires_at bigint, version integer, accepted_by text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT i.id, i.email, i.permissions,
    CASE WHEN i.state = 'pending' AND i.expires_at <= (extract(epoch FROM now()) * 1000)::bigint THEN 'expired'
      ELSE i.state END,
    i.inviter_id, i.expires_at, i.version, i.accepted_by
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id
    AND ('team:' || p_team_id) = ANY (public.rx_caller_scopes('manage'))
  ORDER BY i.seq
$$;


ALTER FUNCTION public.rx_team_invitations(p_team_id text) OWNER TO postgres;

--
-- Name: rx_team_invite(text, text, text, text[], bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_actor rx_team.members%ROWTYPE;
  v_previous rx_team.invitations%ROWTYPE;
  v_email text := lower(btrim(p_email));
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_version integer;
BEGIN
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_expected_version must not be null';
  END IF;
  PERFORM 1 FROM rx_team.teams w WHERE w.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_actor
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a verified member with manage can invite';
  END IF;
  IF p_permissions IS NULL OR NOT ('read' = ANY (p_permissions)) OR NOT (p_permissions <@ v_actor.permissions) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'the invitation grants more than the inviter holds';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= v_now OR p_expires_at > v_now + 604800000 THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the invitation must expire within the allowed lifetime';
  END IF;
  IF v_email IS NULL OR v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the email address is malformed';
  END IF;
  IF EXISTS (SELECT 1 FROM rx_team.members m WHERE m.team_id = p_team_id AND m.active AND lower(btrim(m.email)) = v_email) THEN
    RAISE EXCEPTION 'exists' USING ERRCODE = '23505', DETAIL = 'the invitee is already a member';
  END IF;
  SELECT i.* INTO v_previous
  FROM rx_team.invitations i
  WHERE i.team_id = p_team_id AND i.id = p_invitation_id
  FOR UPDATE;
  IF coalesce(v_previous.version, 0) IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the invitation changed since it was read';
  END IF;
  IF v_previous.state = 'accepted' THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023', DETAIL = 'an accepted invitation cannot be resent';
  END IF;
  v_version := coalesce(v_previous.version, 0) + 1;
  INSERT INTO rx_team.invitations AS i (team_id, id, email, permissions, inviter_id, token_hash, version,
    expires_at, state, accepted_by)
  VALUES (p_team_id, p_invitation_id, v_email, p_permissions, auth.uid()::text,
    encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), v_version, p_expires_at, 'pending', NULL)
  ON CONFLICT (team_id, id) DO UPDATE SET email = EXCLUDED.email, permissions = EXCLUDED.permissions,
    inviter_id = EXCLUDED.inviter_id, token_hash = EXCLUDED.token_hash, version = EXCLUDED.version,
    expires_at = EXCLUDED.expires_at, state = 'pending', accepted_by = NULL;
  RETURN jsonb_build_object('invitationId', p_invitation_id, 'version', v_version, 'token', v_token);
END
$_$;


ALTER FUNCTION public.rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer) OWNER TO postgres;

--
-- Name: rx_team_leave(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_leave(p_team_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_member rx_team.members%ROWTYPE;
  v_kept text[];
BEGIN
  SELECT t.last_admin_permissions INTO v_kept FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_member
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'not a member of this team';
  END IF;
  IF v_kept <@ v_member.permissions
    AND NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = p_team_id AND m.user_id <> v_member.user_id AND m.can_read AND v_kept <@ m.permissions) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'the last member holding ' || array_to_string(v_kept, ', ') || ' cannot leave';
  END IF;
  UPDATE rx_team.members m SET permissions = '{}', active = false, generation = m.generation + 1
  WHERE m.team_id = p_team_id AND m.user_id = v_member.user_id;
  RETURN jsonb_build_object('teamId', p_team_id, 'userId', v_member.user_id, 'generation', v_member.generation + 1);
END
$$;


ALTER FUNCTION public.rx_team_leave(p_team_id text) OWNER TO postgres;

--
-- Name: rx_team_members(text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_members(p_team_id text) RETURNS TABLE(user_id text, email text, permissions text[], generation integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT m.user_id, m.email, m.permissions, m.generation
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.active
    AND ('team:' || p_team_id) = ANY (public.rx_caller_scopes('read'))
  ORDER BY m.seq
$$;


ALTER FUNCTION public.rx_team_members(p_team_id text) OWNER TO postgres;

--
-- Name: rx_team_set_permissions(text, text, text[], integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_actor rx_team.members%ROWTYPE;
  v_target rx_team.members%ROWTYPE;
  v_permissions text[];
  v_kept text[];
BEGIN
  IF p_permissions IS NULL OR NOT (p_permissions <@ v_vocabulary) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'unknown permission';
  END IF;
  IF p_expected_generation IS NULL THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'p_expected_generation must not be null';
  END IF;
  -- 按词表顺序去重，存下来的权限与授权快照里的一样有序
  v_permissions := ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (p_permissions) ORDER BY v.i);
  SELECT t.last_admin_permissions INTO v_kept FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  SELECT m.* INTO v_actor
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'only a verified member with manage can change permissions';
  END IF;
  SELECT m.* INTO v_target
  FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such member';
  END IF;
  IF v_target.generation IS DISTINCT FROM p_expected_generation THEN
    RAISE EXCEPTION 'conflict' USING ERRCODE = 'P0001', DETAIL = 'the member changed since it was read';
  END IF;
  -- 最后一名管理员：目标此刻持有整个集合、改完不再持有，且没有别的有效成员持有它
  IF v_target.can_read AND v_kept <@ v_target.permissions AND NOT (v_kept <@ v_permissions)
    AND NOT EXISTS (SELECT 1 FROM rx_team.members m
      WHERE m.team_id = p_team_id AND m.user_id <> p_user_id AND m.can_read AND v_kept <@ m.permissions) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'the team needs at least one member holding ' || array_to_string(v_kept, ', ');
  END IF;
  IF v_target.active AND NOT (v_target.permissions <@ v_actor.permissions) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'cannot adjust a member who holds more than you';
  END IF;
  IF NOT (v_permissions <@ v_actor.permissions) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501', DETAIL = 'cannot grant a permission you do not hold';
  END IF;
  IF cardinality(v_permissions) > 0 AND NOT ('read' = ANY (v_permissions)) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'an active member needs read';
  END IF;
  UPDATE rx_team.members m
  SET permissions = v_permissions, active = cardinality(v_permissions) > 0, generation = m.generation + 1
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id;
  RETURN jsonb_build_object('teamId', p_team_id, 'userId', p_user_id, 'generation', v_target.generation + 1,
    'previousPermissions', to_jsonb(v_target.permissions));
END
$$;


ALTER FUNCTION public.rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer) OWNER TO postgres;

--
-- Name: rx_update_timestamp_trigger(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rx_update_timestamp_trigger() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
    NEW."updatedAt" = pg_catalog.now();
    RETURN NEW;
END;
$$;


ALTER FUNCTION public.rx_update_timestamp_trigger() OWNER TO postgres;

--
-- Name: storefront_cancel_order(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.storefront_cancel_order(p_command jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_user uuid := admin_private.storefront_caller(p_command ->> 'initiator');
  v_key uuid;
  v_prior admin_private.order_receipts%ROWTYPE;
  v_order public.admin_orders%ROWTYPE;
  v_receipt jsonb;
BEGIN
  IF p_command ->> 'key' IS NULL OR p_command ->> 'key' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    OR p_command ->> 'orderId' IS NULL OR p_command ->> 'orderId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM admin_private.checkout_reject('invalid', '取消的请求不对');
  END IF;
  v_key := (p_command ->> 'key')::uuid;
  -- 同一个键的请求排队：第一次还没提交时重发的那次等它提交，再按回执返回（与成员的订单命令共用回执表与这把锁）
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-order-key:' || v_key::text, 0));
  SELECT * INTO v_prior FROM admin_private.order_receipts r WHERE r.key = v_key;
  IF FOUND THEN
    IF v_prior.user_id <> v_user::text THEN
      RAISE EXCEPTION 'storefront operation initiator is not the caller' USING ERRCODE = '42501', DETAIL = 'initiator';
    END IF;
    RETURN v_prior.receipt;
  END IF;
  SELECT * INTO v_order FROM public.admin_orders o
  WHERE o.id = (p_command ->> 'orderId')::uuid AND o.source = 'customer' AND o."customerId" = v_user
  FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM admin_private.checkout_reject('not_found', '没有这张订单');
  END IF;
  IF v_order.status <> 'pending' THEN
    PERFORM admin_private.checkout_reject('state', '订单已在处理，不能取消');
  END IF;
  UPDATE public.admin_orders o SET status = 'cancelled', revision = o.revision + 1, "updatedBy" = v_user::text
  WHERE o.id = v_order.id;
  PERFORM admin_private.order_changed(v_order.id);
  v_receipt := pg_catalog.jsonb_build_object('status', 'applied', 'orderId', v_order.id, 'key', v_key);
  INSERT INTO admin_private.order_receipts (key, team_id, app_id, user_id, receipt)
  VALUES (v_key, v_order."teamId", v_order."appId", v_user::text, v_receipt);
  RETURN v_receipt;
END
$_$;


ALTER FUNCTION public.storefront_cancel_order(p_command jsonb) OWNER TO postgres;

--
-- Name: storefront_cart_key(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.storefront_cart_key() RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_key uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'cart key needs a signed-in, verified account' USING ERRCODE = '42501';
  END IF;
  INSERT INTO admin_private.cart_keys (user_id) VALUES (auth.uid()) ON CONFLICT (user_id) DO NOTHING;
  SELECT k.key INTO v_key FROM admin_private.cart_keys k WHERE k.user_id = auth.uid();
  RETURN v_key;
END
$$;


ALTER FUNCTION public.storefront_cart_key() OWNER TO postgres;

--
-- Name: storefront_place_order(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.storefront_place_order(p_order jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_user uuid := admin_private.storefront_caller(p_order ->> 'initiator');
  v_email text;
  v_id uuid;
  v_prior jsonb;
  v_items jsonb := p_order -> 'items';
  v_item jsonb;
  v_index integer := 0;
  v_max_items integer;
  v_max_quantity integer;
  v_limits admin_private.checkout_limits%ROWTYPE;
  v_deployed record;
  v_sequence bigint;
  v_number text;
  v_amount numeric := 0;
  v_product public.published_catalog_items%ROWTYPE;
BEGIN
  IF p_order ->> 'id' IS NULL OR p_order ->> 'id' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    PERFORM admin_private.checkout_reject('invalid', '订单的标识不对');
  END IF;
  v_id := (p_order ->> 'id')::uuid;
  -- 同一个订单标识的提交排队：第一次还没提交时重发的那次（客户端等合并时超时重试）等它提交，再按下面的核对返回原回执，
  -- 不撞主键、不算进上限
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-checkout-order:' || v_id::text, 0));
  -- 同一张订单重复提交（响应丢了之后的重试）：只生成一张，返回原回执；别的账号用同一个标识被拒，读不到它
  v_prior := admin_private.checkout_prior(v_id, v_user);
  IF v_prior IS NOT NULL THEN
    RETURN v_prior;
  END IF;
  SELECT l.max_items, l.max_quantity INTO v_max_items, v_max_quantity FROM admin_private.order_limits l WHERE l.singleton;
  IF pg_catalog.jsonb_typeof(v_items) IS DISTINCT FROM 'array' OR pg_catalog.jsonb_array_length(v_items) = 0 THEN
    PERFORM admin_private.checkout_reject('invalid', '订单里没有商品');
  END IF;
  IF pg_catalog.jsonb_array_length(v_items) > v_max_items THEN
    PERFORM admin_private.checkout_reject('invalid', pg_catalog.format('一张订单至多 %s 件商品', v_max_items));
  END IF;
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
    v_index := v_index + 1;
    IF v_item ->> 'productId' IS NULL OR v_item ->> 'productId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      PERFORM admin_private.checkout_reject('unavailable', '商品已下架', v_item ->> 'productId');
    END IF;
    IF pg_catalog.jsonb_typeof(v_item -> 'quantity') IS DISTINCT FROM 'number'
      OR (v_item ->> 'quantity')::numeric <> pg_catalog.trunc((v_item ->> 'quantity')::numeric)
      OR (v_item ->> 'quantity')::numeric < 1 OR (v_item ->> 'quantity')::numeric > v_max_quantity THEN
      PERFORM admin_private.checkout_reject('invalid', pg_catalog.format('每件商品的数量要在 1～%s 之间', v_max_quantity), v_item ->> 'productId');
    END IF;
    -- 单价与合计的上限：金额列是 numeric(12, 2)，按两位小数舍入之后不能到 1e10，否则写入时报数据库的溢出错误
    IF pg_catalog.jsonb_typeof(v_item -> 'unitPrice') IS DISTINCT FROM 'number' OR (v_item ->> 'unitPrice')::numeric < 0
      OR pg_catalog.round((v_item ->> 'unitPrice')::numeric, 2) >= 10000000000 THEN
      PERFORM admin_private.checkout_reject('invalid', '单价不对', v_item ->> 'productId');
    END IF;
    -- 合计按提交的单价算：下面在锁内逐件核对单价等于当前的公开售价，不等就整体回滚
    v_amount := v_amount + (v_item ->> 'unitPrice')::numeric * (v_item ->> 'quantity')::integer;
  END LOOP;
  IF (SELECT pg_catalog.count(DISTINCT i ->> 'productId') FROM pg_catalog.jsonb_array_elements(v_items) AS i) <> v_index THEN
    PERFORM admin_private.checkout_reject('invalid', '同一件商品在订单里只能有一行');
  END IF;
  IF pg_catalog.round(v_amount, 2) >= 10000000000 THEN
    PERFORM admin_private.checkout_reject('invalid', '订单合计超出上限');
  END IF;
  -- 先在锁外核对每件商品（不公开、不存在、价格已变）：这样被拒的结算不拿平台的日志锁、不占订单号。锁内照样再核对一遍（AC#16）
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
    PERFORM admin_private.checkout_product(v_item);
  END LOOP;
  -- 同一个账号的结算排队：并发的两次结算不能一起越过上限（安全评审）
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin-checkout:' || v_user::text, 0));
  -- 本人分区的写锁，与平台的条件写入（rx_mutations_reconcile 的 p_conditional，US-247）同一把：条件写入核对
  -- 「游标之后没有别人的改动」到写完之间，结算清空购物车插不进来，不会把刚清掉的行又写回去。
  -- 锁序与条件写入相同：分区锁在下面写订单拿平台日志锁之前
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('rx_bucket'), pg_catalog.hashtext('user:' || v_user::text));
  SELECT * INTO v_limits FROM admin_private.checkout_limits WHERE singleton;
  IF (SELECT pg_catalog.count(*) FROM public.admin_orders o
      WHERE o.source = 'customer' AND o."customerId" = v_user AND o.status = 'pending') >= v_limits.max_pending THEN
    PERFORM admin_private.checkout_reject(
      'limit-pending', pg_catalog.format('待处理的订单至多 %s 张，请等之前的订单处理之后再下单', v_limits.max_pending),
      NULL, v_limits.max_pending
    );
  END IF;
  IF (SELECT pg_catalog.count(*) FROM admin_private.checkout_placements p
      WHERE p.user_id = v_user AND p.at > pg_catalog.now() - interval '24 hours') >= v_limits.max_daily THEN
    PERFORM admin_private.checkout_reject(
      'limit-daily', pg_catalog.format('最近 24 小时至多下单 %s 次', v_limits.max_daily), NULL, v_limits.max_daily
    );
  END IF;
  SELECT * INTO v_deployed FROM admin_private.deployed_workspace();
  IF v_deployed.team_id IS NULL THEN
    PERFORM admin_private.checkout_reject('unavailable', '商品已下架');
  END IF;
  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_user;
  -- 序号不足六位时补零，超过六位时照写（lpad 会把长的截断，不同订单就会同号）
  v_sequence := pg_catalog.nextval('admin_private.customer_order_number');
  v_number := 'S' || pg_catalog.to_char(pg_catalog.now(), 'YYYYMMDD') || '-'
    || pg_catalog.lpad(v_sequence::text, GREATEST(6, pg_catalog.length(v_sequence::text)), '0');
  -- 先写订单：同步触发器写日志、拿到平台的日志锁；之后的校验在锁内看到与日志顺序一致的公开投影
  INSERT INTO public.admin_orders (id, "teamId", "appId", number, amount, source, "customerId", "customerEmail", "createdBy", "updatedBy")
  VALUES (v_id, v_deployed.team_id, v_deployed.app_id, v_number, v_amount, 'customer', v_user, admin_private.mask_email(v_email),
    v_user::text, v_user::text);
  FOR v_item IN SELECT value FROM pg_catalog.jsonb_array_elements(v_items) LOOP
    SELECT * INTO v_product FROM admin_private.checkout_product(v_item);
    INSERT INTO public.admin_order_items (id, "teamId", "appId", "orderId", name, "unitPrice", quantity, "createdBy", "updatedBy")
    VALUES (gen_random_uuid(), v_deployed.team_id, v_deployed.app_id, v_id, v_product.name, v_product.price,
      (v_item ->> 'quantity')::integer, v_user::text, v_user::text);
  END LOOP;
  PERFORM admin_private.order_changed(v_id);
  DELETE FROM public.storefront_cart_items c
  WHERE c."userId" = v_user AND c."productId" IN (
    SELECT (i ->> 'productId')::uuid FROM pg_catalog.jsonb_array_elements(v_items) AS i
  );
  INSERT INTO admin_private.checkout_placements (order_id, user_id) VALUES (v_id, v_user);
  RETURN pg_catalog.jsonb_build_object('status', 'applied', 'orderId', v_id, 'number', v_number, 'amount', v_amount);
END
$_$;


ALTER FUNCTION public.storefront_place_order(p_order jsonb) OWNER TO postgres;

--
-- Name: update_updated_at_column(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" = now();
  RETURN NEW;
END;
$$;


ALTER FUNCTION public.update_updated_at_column() OWNER TO postgres;

--
-- Name: commit_event(text, text); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.commit_event(p_team_id text, p_ref text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM rx_team.send(p_team_id, 'changed',
    jsonb_build_object('kinds', jsonb_build_array('refs'), 'ids', jsonb_build_array(p_ref)));
END
$$;


ALTER FUNCTION rx_team.commit_event(p_team_id text, p_ref text) OWNER TO postgres;

--
-- Name: commit_records(text, text, text[]); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.commit_records(p_team_id text, p_app_id text, p_ids text[]) RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'commitId', c.commit_id, 'parentIds', to_jsonb(c.parent_ids), 'kind', c.kind, 'message', c.message,
      'authorId', c.author_id,
      'createdAt', to_char(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'contentFingerprint', c.content_fingerprint,
      'units', coalesce((
        SELECT jsonb_agg(jsonb_build_object('unitId', x.unit_id, 'transactionId', x.transaction_id,
            'namespace', x.namespace, 'entity', x.entity, 'entityId', x.entity_id, 'operation', x.operation,
            'patch', x.patch, 'inversePatch', x.inverse_patch, 'origin', x.origin) ORDER BY x.sequence)
        FROM rx_team.commit_changes x
        WHERE x.team_id = p_team_id AND x.app_id = p_app_id AND x.commit_id = c.commit_id), '[]'::jsonb))
    ORDER BY i.position), '[]'::jsonb)
  FROM unnest(p_ids) WITH ORDINALITY AS i(commit_id, position)
  JOIN rx_team.commits c ON c.team_id = p_team_id AND c.app_id = p_app_id AND c.commit_id = i.commit_id
$$;


ALTER FUNCTION rx_team.commit_records(p_team_id text, p_app_id text, p_ids text[]) OWNER TO postgres;

--
-- Name: commit_writer(text, text); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.commit_writer(p_team_id text, p_user_id text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
BEGIN
  IF p_user_id IS NULL OR p_user_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN false;
  END IF;
  PERFORM 1 FROM rx_team.members m
  WHERE m.team_id = p_team_id AND m.user_id = p_user_id AND m.can_read AND 'edit' = ANY (m.permissions)
    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id::uuid AND u.email_confirmed_at IS NOT NULL)
  FOR SHARE OF m;
  RETURN FOUND;
END
$_$;


ALTER FUNCTION rx_team.commit_writer(p_team_id text, p_user_id text) OWNER TO postgres;

--
-- Name: ensure_team(text, text, text, text); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text) RETURNS void
    LANGUAGE sql
    SET search_path TO ''
    AS $$
  INSERT INTO rx_team.teams (team_id, name) VALUES (p_team_id, p_name) ON CONFLICT (team_id) DO NOTHING;
  INSERT INTO rx_team.members (team_id, user_id, email, permissions, generation, active)
  VALUES (p_team_id, p_admin_user_id, lower(btrim(p_admin_email)),
    ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage']::text[], 1, true)
  ON CONFLICT (team_id, user_id) DO NOTHING;
$$;


ALTER FUNCTION rx_team.ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text) OWNER TO postgres;

--
-- Name: invitation_permissions_allowed(); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.invitation_permissions_allowed() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_sets jsonb;
BEGIN
  SELECT t.invitation_permission_sets INTO v_sets FROM rx_team.teams t WHERE t.team_id = NEW.team_id;
  IF v_sets IS NULL OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_sets) AS s(value)
      WHERE s.value @> to_jsonb(NEW.permissions) AND s.value <@ to_jsonb(NEW.permissions)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
    DETAIL = 'the invitation must grant one of the allowed permission sets: ' || v_sets::text;
END
$$;


ALTER FUNCTION rx_team.invitation_permissions_allowed() OWNER TO postgres;

--
-- Name: members_changed(); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.members_changed() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_row rx_team.members%ROWTYPE;
  v_revoked boolean := false;
  v_revision bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_row := OLD;
    v_revoked := OLD.can_read;
  ELSIF TG_OP = 'UPDATE' THEN
    v_row := NEW;
    v_revoked := OLD.can_read AND (NOT NEW.can_read OR NOT (OLD.permissions <@ NEW.permissions));
  ELSE
    v_row := NEW;
  END IF;
  UPDATE rx_team.teams t SET revision = t.revision + 1 WHERE t.team_id = v_row.team_id
  RETURNING t.revision INTO v_revision;
  IF v_revoked THEN
    PERFORM rx_team.send(v_row.team_id, 'revoked',
      jsonb_build_object('revision', v_revision, 'userIds', jsonb_build_array(v_row.user_id),
        'keepsRead', CASE WHEN TG_OP = 'UPDATE' AND v_row.can_read THEN jsonb_build_array(v_row.user_id)
          ELSE '[]'::jsonb END));
  END IF;
  PERFORM rx_team.send(v_row.team_id, 'changed',
    jsonb_build_object('revision', v_revision, 'kinds', jsonb_build_array('members'), 'ids', jsonb_build_array(v_row.user_id)));
  RETURN NULL;
END
$$;


ALTER FUNCTION rx_team.members_changed() OWNER TO postgres;

--
-- Name: pull_event(text, text[], text[]); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.pull_event(p_team_id text, p_kinds text[], p_ids text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_revision bigint;
BEGIN
  UPDATE rx_team.teams t SET revision = t.revision + 1 WHERE t.team_id = p_team_id RETURNING t.revision INTO v_revision;
  IF v_revision IS NULL THEN
    RAISE EXCEPTION 'unknown team' USING ERRCODE = '22023';
  END IF;
  PERFORM rx_team.send(p_team_id, 'changed',
    jsonb_build_object('revision', v_revision, 'kinds', to_jsonb(p_kinds), 'ids', to_jsonb(p_ids)));
END
$$;


ALTER FUNCTION rx_team.pull_event(p_team_id text, p_kinds text[], p_ids text[]) OWNER TO postgres;

--
-- Name: pull_lock(text); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.pull_lock(p_team_id text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  RETURN FOUND;
END
$$;


ALTER FUNCTION rx_team.pull_lock(p_team_id text) OWNER TO postgres;

--
-- Name: pull_members(text, text[]); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.pull_members(p_team_id text, p_user_ids text[]) RETURNS TABLE(user_id text, permissions text[], generation integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
    SELECT m.user_id, m.permissions, m.generation
    FROM rx_team.members m
    WHERE m.team_id = p_team_id AND m.user_id = ANY (p_user_ids) AND m.can_read
      AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id::text = m.user_id AND u.email_confirmed_at IS NOT NULL)
    ORDER BY m.user_id
    FOR SHARE OF m;
END
$$;


ALTER FUNCTION rx_team.pull_members(p_team_id text, p_user_ids text[]) OWNER TO postgres;

--
-- Name: send(text, text, jsonb); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.send(p_team_id text, p_event text, p_payload jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
BEGIN
  IF pg_catalog.to_regprocedure('realtime.send(jsonb, text, text, boolean)') IS NULL THEN
    RETURN;
  END IF;
  EXECUTE 'SELECT realtime.send($1, $2, $3, true)' USING p_payload, p_event, 'rx:team:' || p_team_id;
END
$_$;


ALTER FUNCTION rx_team.send(p_team_id text, p_event text, p_payload jsonb) OWNER TO postgres;

--
-- Name: set_member_rules(text, text[], jsonb); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.set_member_rules(p_team_id text, p_last_admin_permissions text[], p_invitation_permission_sets jsonb) RETURNS boolean
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  v_vocabulary constant text[] := ARRAY['read', 'edit', 'comment', 'review', 'merge', 'manage'];
  v_kept text[];
  v_sets jsonb;
BEGIN
  IF p_last_admin_permissions IS NULL OR NOT (p_last_admin_permissions <@ v_vocabulary)
    OR NOT ('manage' = ANY (p_last_admin_permissions)) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
      DETAIL = 'the last-admin permission set takes known permissions and must include manage';
  END IF;
  -- 先确认是数组，再看长度与每一项（jsonb_array_length / jsonb_array_elements 遇到非数组会报错，分两步判）
  IF jsonb_typeof(p_invitation_permission_sets) <> 'array' THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023', DETAIL = 'the invitation permission sets must be an array';
  END IF;
  IF p_invitation_permission_sets IS NOT NULL AND (jsonb_array_length(p_invitation_permission_sets) = 0
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_invitation_permission_sets) AS s(value)
      WHERE jsonb_typeof(s.value) <> 'array' OR NOT (s.value ? 'read')
        OR EXISTS (SELECT 1 FROM jsonb_array_elements(s.value) AS e(permission)
          WHERE jsonb_typeof(e.permission) <> 'string' OR NOT ((e.permission #>> '{}') = ANY (v_vocabulary))))) THEN
    RAISE EXCEPTION 'invalid' USING ERRCODE = '22023',
      DETAIL = 'the invitation permission sets must be non-empty, each a set of known permissions that includes read';
  END IF;
  v_kept := ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
    WHERE v.p = ANY (p_last_admin_permissions) ORDER BY v.i);
  SELECT jsonb_agg(c.permissions ORDER BY c.first) INTO v_sets
  FROM (
    SELECT e.permissions, min(e.n) AS first
    FROM (
      SELECT s.n, to_jsonb(ARRAY(SELECT v.p FROM unnest(v_vocabulary) WITH ORDINALITY AS v(p, i)
        WHERE s.value ? v.p ORDER BY v.i)) AS permissions
      FROM jsonb_array_elements(p_invitation_permission_sets) WITH ORDINALITY AS s(value, n)
    ) e
    GROUP BY e.permissions
  ) c;
  PERFORM 1 FROM rx_team.teams t WHERE t.team_id = p_team_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_found' USING ERRCODE = 'P0002', DETAIL = 'no such team';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM rx_team.members m WHERE m.team_id = p_team_id AND m.can_read AND v_kept <@ m.permissions) THEN
    RAISE EXCEPTION 'state' USING ERRCODE = '22023',
      DETAIL = 'no active member holds ' || array_to_string(v_kept, ', ');
  END IF;
  UPDATE rx_team.teams t SET last_admin_permissions = v_kept, invitation_permission_sets = v_sets
  WHERE t.team_id = p_team_id
    AND (t.last_admin_permissions IS DISTINCT FROM v_kept OR t.invitation_permission_sets IS DISTINCT FROM v_sets);
  RETURN FOUND;
END
$$;


ALTER FUNCTION rx_team.set_member_rules(p_team_id text, p_last_admin_permissions text[], p_invitation_permission_sets jsonb) OWNER TO postgres;

--
-- Name: trunk_page(text, text, text, text, integer); Type: FUNCTION; Schema: rx_team; Owner: postgres
--

CREATE FUNCTION rx_team.trunk_page(p_team_id text, p_app_id text, p_head text, p_after text, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
DECLARE
  v_root text;
  v_head_seq bigint;
  v_after_seq bigint;
  v_page jsonb;
  v_squashes jsonb;
BEGIN
  SELECT c.commit_id INTO v_root FROM rx_team.commits c
  WHERE c.team_id = p_team_id AND c.app_id = p_app_id AND cardinality(c.parent_ids) = 0;
  SELECT CASE WHEN p_head = v_root THEN 0 ELSE t.mainline_seq END INTO v_head_seq
  FROM (SELECT 1) AS one
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.commit_id = p_head;
  IF v_head_seq IS NULL THEN
    RAISE EXCEPTION 'trunk_inconsistent' USING ERRCODE = 'P0001', DETAIL = 'the trunk head has no mainline sequence';
  END IF;
  SELECT CASE WHEN p_after IS NULL THEN -1 WHEN p_after = v_root THEN 0 ELSE t.mainline_seq END INTO v_after_seq
  FROM (SELECT 1) AS one
  LEFT JOIN rx_team.trunk_commits t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.commit_id = p_after;
  IF v_after_seq IS NULL OR v_after_seq > v_head_seq THEN
    RAISE EXCEPTION 'ancestry' USING ERRCODE = 'P0001', DETAIL = 'p_after is not on the first-parent chain of this branch';
  END IF;
  WITH
  listed AS (
    SELECT v_root AS commit_id, 0::bigint AS grp, 1 AS ord, 0::bigint AS seq WHERE v_after_seq < 0
    UNION ALL
    SELECT t.commit_id, t.mainline_seq, 1, 0 FROM rx_team.trunk_commits t
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id
      AND t.mainline_seq > v_after_seq AND t.mainline_seq <= v_head_seq
    UNION ALL
    SELECT t.commit_id, t.merge_seq, 0, c.seq FROM rx_team.trunk_commits t
    JOIN rx_team.commits c ON c.team_id = t.team_id AND c.app_id = t.app_id AND c.commit_id = t.commit_id
    WHERE t.team_id = p_team_id AND t.app_id = p_app_id AND t.mainline_seq IS NULL AND NOT t.squashed
      AND t.merge_seq > v_after_seq AND t.merge_seq <= v_head_seq
  ),
  numbered AS (
    SELECT l.commit_id, row_number() OVER (ORDER BY l.grp, l.ord, l.seq) AS position,
      count(*) OVER (ORDER BY l.grp) AS through_group
    FROM listed l
  ),
  page AS (
    SELECT n.commit_id, n.position FROM numbered n
    WHERE n.through_group <= greatest(greatest(1, least(p_limit, 100)), (SELECT min(x.through_group) FROM numbered x))
  )
  SELECT jsonb_build_object(
      'head', p_head,
      'more', (SELECT count(*) FROM numbered) > (SELECT count(*) FROM page),
      'remaining', (SELECT count(*) FROM numbered),
      'commits', rx_team.commit_records(p_team_id, p_app_id,
        ARRAY(SELECT page.commit_id FROM page ORDER BY page.position))),
    (SELECT jsonb_agg(jsonb_build_object('commitId', t.commit_id, 'pullId', d.pull_id, 'candidateId', d.candidate_id,
        'sourceRef', p.source_ref, 'sourceHead', d.source) ORDER BY page.position)
      FROM page
      JOIN rx_team.trunk_commits t ON t.team_id = p_team_id AND t.app_id = p_app_id AND t.commit_id = page.commit_id
      JOIN rx_team.candidates d ON d.team_id = t.team_id AND d.app_id = t.app_id AND d.candidate_id = t.candidate_id
      JOIN rx_team.pulls p ON p.team_id = d.team_id AND p.app_id = d.app_id AND p.pull_id = d.pull_id)
  INTO v_page, v_squashes;
  IF v_squashes IS NULL THEN
    RETURN v_page;
  END IF;
  RETURN v_page || jsonb_build_object('squashes', v_squashes);
END
$$;


ALTER FUNCTION rx_team.trunk_page(p_team_id text, p_app_id text, p_head text, p_after text, p_limit integer) OWNER TO postgres;

--
-- Name: audit_archive; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.audit_archive (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    actor_id text NOT NULL,
    action text NOT NULL,
    details jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    seq bigint NOT NULL,
    pr_id text,
    thread_id text,
    archived_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE admin_private.audit_archive OWNER TO postgres;

--
-- Name: candidates; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.candidates (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    pr_id text NOT NULL,
    base text,
    source text NOT NULL,
    target text,
    schema_version integer NOT NULL,
    policy_version integer NOT NULL,
    resolutions jsonb NOT NULL,
    conflicts jsonb NOT NULL,
    checks jsonb NOT NULL,
    actor_id text NOT NULL,
    at bigint NOT NULL,
    changes jsonb NOT NULL,
    seq bigint NOT NULL,
    overrides jsonb DEFAULT '[]'::jsonb NOT NULL,
    approval_base_id text
);


ALTER TABLE admin_private.candidates OWNER TO postgres;

--
-- Name: candidates_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.candidates ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.candidates_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: cart_keys; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.cart_keys (
    user_id uuid NOT NULL,
    key uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE admin_private.cart_keys OWNER TO postgres;

--
-- Name: cart_limits; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.cart_limits (
    singleton boolean DEFAULT true NOT NULL,
    max_rows integer DEFAULT 50 NOT NULL,
    max_quantity integer DEFAULT 999 NOT NULL,
    max_writes_per_minute integer DEFAULT 60 NOT NULL,
    CONSTRAINT cart_limits_max_quantity_check CHECK ((max_quantity > 0)),
    CONSTRAINT cart_limits_max_rows_check CHECK ((max_rows > 0)),
    CONSTRAINT cart_limits_max_writes_per_minute_check CHECK ((max_writes_per_minute > 0)),
    CONSTRAINT cart_limits_singleton_check CHECK (singleton)
);


ALTER TABLE admin_private.cart_limits OWNER TO postgres;

--
-- Name: cart_writes; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.cart_writes (
    user_id uuid NOT NULL,
    window_start timestamp with time zone NOT NULL,
    writes integer NOT NULL
);


ALTER TABLE admin_private.cart_writes OWNER TO postgres;

--
-- Name: checkout_limits; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.checkout_limits (
    singleton boolean DEFAULT true NOT NULL,
    max_pending integer DEFAULT 5 NOT NULL,
    max_daily integer DEFAULT 20 NOT NULL,
    CONSTRAINT checkout_limits_max_daily_check CHECK ((max_daily > 0)),
    CONSTRAINT checkout_limits_max_pending_check CHECK ((max_pending > 0)),
    CONSTRAINT checkout_limits_singleton_check CHECK (singleton)
);


ALTER TABLE admin_private.checkout_limits OWNER TO postgres;

--
-- Name: checkout_placements; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.checkout_placements (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE admin_private.checkout_placements OWNER TO postgres;

--
-- Name: comments; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.comments (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    thread_id text NOT NULL,
    author_id text NOT NULL,
    body text NOT NULL,
    deleted boolean NOT NULL,
    revision integer NOT NULL,
    at bigint NOT NULL,
    seq bigint NOT NULL
);


ALTER TABLE admin_private.comments OWNER TO postgres;

--
-- Name: comments_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.comments ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.comments_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: commit_changes; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.commit_changes (
    team_id text NOT NULL,
    app_id text NOT NULL,
    commit_id text NOT NULL,
    sequence integer NOT NULL,
    namespace text NOT NULL,
    entity text NOT NULL,
    entity_id text NOT NULL,
    operation text NOT NULL,
    patch jsonb,
    inverse_patch jsonb,
    unit_id text NOT NULL,
    transaction_id text,
    origin text NOT NULL,
    CONSTRAINT commit_changes_check CHECK ((((operation = 'insert'::text) AND (patch IS NOT NULL) AND (inverse_patch IS NULL)) OR ((operation = 'update'::text) AND (patch IS NOT NULL) AND (inverse_patch IS NOT NULL)) OR ((operation = 'delete'::text) AND (patch IS NULL) AND (inverse_patch IS NOT NULL)))),
    CONSTRAINT commit_changes_origin CHECK ((origin = ANY (ARRAY['local'::text, 'remote_sync'::text])))
);


ALTER TABLE admin_private.commit_changes OWNER TO postgres;

--
-- Name: commits; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.commits (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    author_id text,
    message text NOT NULL,
    candidate_id text,
    content_fingerprint text NOT NULL,
    seq bigint NOT NULL,
    created_at timestamp with time zone NOT NULL,
    parent_ids text[] NOT NULL,
    kind text NOT NULL,
    first_parent text GENERATED ALWAYS AS (parent_ids[1]) STORED,
    merge_parent text GENERATED ALWAYS AS (parent_ids[2]) STORED,
    mainline_seq bigint,
    merged_seq bigint,
    side_rank integer,
    CONSTRAINT commits_exchange_shape CHECK ((((kind = 'normal'::text) AND (cardinality(parent_ids) = 1) AND (author_id IS NOT NULL)) OR ((kind = 'merge'::text) AND (cardinality(parent_ids) = 2) AND (parent_ids[1] <> parent_ids[2]) AND (author_id IS NOT NULL) AND (candidate_id IS NOT NULL)) OR ((kind = 'baseline'::text) AND (cardinality(parent_ids) = 0) AND (author_id IS NULL) AND (candidate_id IS NULL)))),
    CONSTRAINT commits_fingerprint_check CHECK ((content_fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT commits_message_present CHECK ((btrim(message) <> ''::text))
);


ALTER TABLE admin_private.commits OWNER TO postgres;

--
-- Name: commits_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.commits ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.commits_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: customer_order_number; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

CREATE SEQUENCE admin_private.customer_order_number
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE admin_private.customer_order_number OWNER TO postgres;

--
-- Name: member_usage; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.member_usage (
    team_id text NOT NULL,
    app_id text NOT NULL,
    user_id text NOT NULL,
    branch_versions bigint DEFAULT 0 NOT NULL,
    branch_bytes bigint DEFAULT 0 NOT NULL
);


ALTER TABLE admin_private.member_usage OWNER TO postgres;

--
-- Name: workspaces; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.workspaces (
    team_id text NOT NULL,
    app_id text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    bootstrap_key text DEFAULT ''::text NOT NULL,
    initial_admin_id text DEFAULT ''::text NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    policy_version integer DEFAULT 1 NOT NULL,
    quota_versions bigint,
    quota_storage bigint,
    CONSTRAINT workspaces_quota_positive CHECK ((((quota_versions IS NULL) OR (quota_versions > 0)) AND ((quota_storage IS NULL) OR (quota_storage > 0)))),
    CONSTRAINT workspaces_topic_safe CHECK (((strpos(team_id, ':'::text) = 0) AND (strpos(app_id, ':'::text) = 0)))
);


ALTER TABLE admin_private.workspaces OWNER TO postgres;

--
-- Name: members; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.members (
    team_id text NOT NULL,
    user_id text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    permissions text[] DEFAULT '{}'::text[] NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT false NOT NULL,
    can_read boolean GENERATED ALWAYS AS ((active AND ('read'::text = ANY (permissions)))) STORED,
    seq bigint NOT NULL,
    CONSTRAINT members_permissions_known CHECK ((permissions <@ ARRAY['read'::text, 'edit'::text, 'comment'::text, 'review'::text, 'merge'::text, 'manage'::text]))
);


ALTER TABLE rx_team.members OWNER TO postgres;

--
-- Name: memberships; Type: VIEW; Schema: admin_private; Owner: postgres
--

CREATE VIEW admin_private.memberships WITH (security_barrier='true') AS
 SELECT w.team_id,
    w.app_id,
    m.user_id,
    m.email,
    m.permissions,
    m.generation,
    m.active,
    m.can_read,
    m.seq
   FROM (rx_team.members m
     JOIN admin_private.workspaces w ON ((w.team_id = m.team_id)));


ALTER VIEW admin_private.memberships OWNER TO postgres;

--
-- Name: notifications; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.notifications (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    user_id text NOT NULL,
    pr_id text,
    thread_id text,
    candidate_id text,
    read boolean NOT NULL,
    at bigint NOT NULL,
    seq bigint NOT NULL,
    kind text DEFAULT 'change-request'::text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT notifications_change_request_check CHECK (((kind <> 'change-request'::text) OR (pr_id IS NOT NULL)))
);


ALTER TABLE admin_private.notifications OWNER TO postgres;

--
-- Name: notifications_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.notifications ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.notifications_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: operations; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.operations (
    team_id text NOT NULL,
    app_id text NOT NULL,
    operation_id text NOT NULL,
    actor_id text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    at bigint NOT NULL
);


ALTER TABLE admin_private.operations OWNER TO postgres;

--
-- Name: order_limits; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.order_limits (
    singleton boolean DEFAULT true NOT NULL,
    max_items integer DEFAULT 20 NOT NULL,
    max_quantity integer DEFAULT 999 NOT NULL,
    CONSTRAINT order_limits_max_items_check CHECK ((max_items > 0)),
    CONSTRAINT order_limits_max_quantity_check CHECK ((max_quantity > 0)),
    CONSTRAINT order_limits_singleton_check CHECK (singleton)
);


ALTER TABLE admin_private.order_limits OWNER TO postgres;

--
-- Name: order_receipts; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.order_receipts (
    key uuid NOT NULL,
    team_id text NOT NULL,
    app_id text NOT NULL,
    user_id text NOT NULL,
    receipt jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE admin_private.order_receipts OWNER TO postgres;

--
-- Name: policies; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.policies (
    team_id text NOT NULL,
    app_id text NOT NULL,
    version integer NOT NULL,
    stages jsonb NOT NULL,
    keep_approvals boolean DEFAULT false NOT NULL,
    CONSTRAINT policies_stages_check CHECK ((jsonb_typeof(stages) = 'array'::text))
);


ALTER TABLE admin_private.policies OWNER TO postgres;

--
-- Name: prs; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.prs (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    task_id text NOT NULL,
    author_id text NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    target text NOT NULL,
    status text NOT NULL,
    revision integer NOT NULL,
    candidate_id text,
    subscribers text[] DEFAULT '{}'::text[] NOT NULL,
    seq bigint NOT NULL,
    auto_merge_by text,
    auto_merge_generation integer,
    auto_merge_source text,
    CONSTRAINT prs_auto_merge_complete CHECK ((((auto_merge_by IS NULL) = (auto_merge_generation IS NULL)) AND ((auto_merge_by IS NULL) = (auto_merge_source IS NULL)))),
    CONSTRAINT prs_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'review'::text, 'closed'::text, 'merged'::text]))),
    CONSTRAINT prs_target_check CHECK ((target = 'shared'::text))
);


ALTER TABLE admin_private.prs OWNER TO postgres;

--
-- Name: prs_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.prs ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.prs_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: record_keys; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.record_keys (
    team_id text NOT NULL,
    app_id text NOT NULL,
    record_id text NOT NULL,
    kind text NOT NULL,
    entity text NOT NULL,
    field text NOT NULL,
    value text NOT NULL,
    CONSTRAINT record_keys_kind_check CHECK ((kind = ANY (ARRAY['unique'::text, 'reference'::text])))
);


ALTER TABLE admin_private.record_keys OWNER TO postgres;

--
-- Name: refs; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.refs (
    team_id text NOT NULL,
    app_id text NOT NULL,
    ref text NOT NULL,
    head text,
    revision bigint DEFAULT 0 NOT NULL,
    CONSTRAINT refs_ref_check CHECK (((ref = 'shared'::text) OR (ref ~~ 'tasks/%'::text)))
);


ALTER TABLE admin_private.refs OWNER TO postgres;

--
-- Name: reviews; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.reviews (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    pr_id text NOT NULL,
    reviewer_id text NOT NULL,
    source text,
    candidate_id text,
    stage_id text NOT NULL,
    decision text NOT NULL,
    generation integer NOT NULL,
    revision integer NOT NULL,
    reason text NOT NULL,
    at bigint NOT NULL,
    dismissed_reviewer_id text,
    seq bigint NOT NULL,
    CONSTRAINT reviews_decision_check CHECK ((decision = ANY (ARRAY['approve'::text, 'request_changes'::text, 'dismiss'::text])))
);


ALTER TABLE admin_private.reviews OWNER TO postgres;

--
-- Name: reviews_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.reviews ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.reviews_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: schemas; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.schemas (
    team_id text NOT NULL,
    app_id text NOT NULL,
    version integer NOT NULL,
    manifest jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT schemas_manifest_check CHECK ((jsonb_typeof(manifest) = 'object'::text)),
    CONSTRAINT schemas_version_check CHECK ((version > 0))
);


ALTER TABLE admin_private.schemas OWNER TO postgres;

--
-- Name: task_comparisons; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.task_comparisons (
    team_id text NOT NULL,
    app_id text NOT NULL,
    task_id text NOT NULL,
    from_id text NOT NULL,
    pr_id text,
    previous_base text NOT NULL,
    base text NOT NULL,
    overrides integer NOT NULL,
    counts jsonb NOT NULL,
    marks jsonb NOT NULL,
    actor_id text NOT NULL,
    at bigint NOT NULL,
    seq bigint NOT NULL,
    CONSTRAINT task_comparisons_overrides_check CHECK ((overrides >= 0))
);


ALTER TABLE admin_private.task_comparisons OWNER TO postgres;

--
-- Name: task_comparisons_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.task_comparisons ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.task_comparisons_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: task_states; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.task_states (
    team_id text NOT NULL,
    app_id text NOT NULL,
    task_id text NOT NULL,
    name text NOT NULL,
    owner_id text NOT NULL,
    archived_at bigint,
    deleted_at bigint,
    revision integer DEFAULT 0 NOT NULL,
    changed_at bigint,
    changed_by text,
    past_owners text[] DEFAULT '{}'::text[] NOT NULL,
    version_authors text[] DEFAULT '{}'::text[] NOT NULL,
    transfer_to text,
    transfer_by text,
    transfer_at bigint,
    CONSTRAINT task_states_changed CHECK (((changed_at IS NULL) = (changed_by IS NULL))),
    CONSTRAINT task_states_revision CHECK ((revision >= 0)),
    CONSTRAINT task_states_transfer CHECK ((((transfer_to IS NULL) = (transfer_by IS NULL)) AND ((transfer_to IS NULL) = (transfer_at IS NULL))))
);


ALTER TABLE admin_private.task_states OWNER TO postgres;

--
-- Name: tasks; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.tasks (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    name text NOT NULL,
    owner_id text NOT NULL,
    base text,
    origin_task_id text,
    seq bigint NOT NULL,
    succeeded_from text,
    origin_base text,
    CONSTRAINT tasks_succession_check CHECK (((succeeded_from IS NULL) OR ((origin_task_id IS NULL) AND (succeeded_from <> id))))
);


ALTER TABLE admin_private.tasks OWNER TO postgres;

--
-- Name: tasks_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.tasks ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.tasks_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: threads; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.threads (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    pr_id text NOT NULL,
    candidate_id text,
    record_id text,
    field text,
    required boolean NOT NULL,
    resolved boolean NOT NULL,
    resolved_candidate_id text,
    revision integer NOT NULL,
    seq bigint NOT NULL
);


ALTER TABLE admin_private.threads OWNER TO postgres;

--
-- Name: threads_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.threads ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.threads_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: admin_audit; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.admin_audit (
    team_id text NOT NULL,
    app_id text NOT NULL,
    id text NOT NULL,
    actor_id text NOT NULL,
    action text NOT NULL,
    details jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    seq bigint NOT NULL,
    pr_id text,
    thread_id text
);


ALTER TABLE public.admin_audit OWNER TO postgres;

--
-- Name: admin_audit_events; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_audit_events WITH (security_barrier='true') AS
 SELECT a.team_id,
    a.app_id,
    a.id,
    a.actor_id,
    a.action,
    a.details,
    a.created_at,
    a.seq,
    a.pr_id,
    a.thread_id
   FROM public.admin_audit a
  WHERE (admin_private.can_read(a.team_id, a.app_id) AND (a.action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text])))
UNION ALL
 SELECT r.team_id,
    r.app_id,
    r.id,
    r.actor_id,
    r.action,
    r.details,
    r.created_at,
    r.seq,
    r.pr_id,
    r.thread_id
   FROM admin_private.audit_archive r
  WHERE (admin_private.can_read(r.team_id, r.app_id) AND (r.action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text])));


ALTER VIEW public.admin_audit_events OWNER TO postgres;

--
-- Name: admin_audit_seq_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_audit ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.admin_audit_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: admin_candidates; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_candidates WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    pr_id,
    base,
    source,
    target,
    schema_version,
    policy_version,
    resolutions,
    conflicts,
    checks,
    actor_id,
    at,
    changes,
    seq,
    overrides,
    approval_base_id
   FROM admin_private.candidates c
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_candidates OWNER TO postgres;

--
-- Name: admin_changes; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.admin_changes (
    team_id text NOT NULL,
    app_id text NOT NULL,
    merge_id text NOT NULL,
    record_id text NOT NULL,
    before_data jsonb,
    after_data jsonb
);


ALTER TABLE public.admin_changes OWNER TO postgres;

--
-- Name: admin_comments; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_comments WITH (security_barrier='true') AS
 SELECT c.team_id,
    c.app_id,
    c.id,
    c.thread_id,
    t.pr_id,
    c.author_id,
    c.body,
    c.deleted,
    c.revision,
    c.at,
    c.seq
   FROM (admin_private.comments c
     JOIN admin_private.threads t ON (((t.team_id = c.team_id) AND (t.app_id = c.app_id) AND (t.id = c.thread_id))))
  WHERE admin_private.can_read(c.team_id, c.app_id);


ALTER VIEW public.admin_comments OWNER TO postgres;

--
-- Name: admin_commits; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_commits WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    parent_ids,
    kind,
    author_id,
    message,
    candidate_id,
    to_char((created_at AT TIME ZONE 'UTC'::text), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'::text) AS created_at,
    seq
   FROM admin_private.commits c
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_commits OWNER TO postgres;

--
-- Name: invitations; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.invitations (
    team_id text NOT NULL,
    id text NOT NULL,
    email text NOT NULL,
    permissions text[] NOT NULL,
    inviter_id text NOT NULL,
    token_hash text NOT NULL,
    version integer NOT NULL,
    expires_at bigint NOT NULL,
    state text NOT NULL,
    accepted_by text,
    seq bigint NOT NULL,
    CONSTRAINT invitations_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'revoked'::text, 'accepted'::text, 'declined'::text])))
);


ALTER TABLE rx_team.invitations OWNER TO postgres;

--
-- Name: admin_invitations; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_invitations WITH (security_barrier='true') AS
 SELECT w.team_id,
    w.app_id,
    i.id,
    i.email,
    i.permissions,
    i.inviter_id,
    i.version,
    i.expires_at,
    i.state,
    i.accepted_by,
    i.seq
   FROM (rx_team.invitations i
     JOIN admin_private.workspaces w ON ((w.team_id = i.team_id)))
  WHERE admin_private.can_manage(w.team_id, w.app_id);


ALTER VIEW public.admin_invitations OWNER TO postgres;

--
-- Name: admin_members; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_members WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    user_id,
    email,
    permissions,
    generation,
    seq
   FROM admin_private.memberships m
  WHERE (active AND admin_private.can_read(team_id, app_id));


ALTER VIEW public.admin_members OWNER TO postgres;

--
-- Name: admin_notifications; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_notifications WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    user_id,
    pr_id,
    thread_id,
    candidate_id,
    read,
    at,
    seq,
    kind,
    details
   FROM admin_private.notifications n
  WHERE ((user_id = (auth.uid())::text) AND admin_private.can_read(team_id, app_id));


ALTER VIEW public.admin_notifications OWNER TO postgres;

--
-- Name: admin_order_items; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.admin_order_items (
    id uuid NOT NULL,
    "teamId" text NOT NULL,
    "appId" text NOT NULL,
    "orderId" uuid NOT NULL,
    name character varying NOT NULL,
    "unitPrice" numeric(12,2) NOT NULL,
    quantity integer NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "createdBy" character varying,
    "updatedBy" character varying,
    rx_bucket text GENERATED ALWAYS AS (((('team:'::text || "teamId") || ':app:'::text) || "appId")) STORED,
    CONSTRAINT admin_order_items_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT "admin_order_items_unitPrice_check" CHECK (("unitPrice" >= (0)::numeric))
);


ALTER TABLE public.admin_order_items OWNER TO postgres;

--
-- Name: admin_orders; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.admin_orders (
    id uuid NOT NULL,
    "teamId" text NOT NULL,
    "appId" text NOT NULL,
    number character varying NOT NULL,
    amount numeric(12,2) DEFAULT 0 NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    status character varying DEFAULT 'pending'::character varying NOT NULL,
    note text,
    source character varying DEFAULT 'member'::character varying NOT NULL,
    "customerId" uuid,
    "customerEmail" character varying,
    "placedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "createdBy" character varying,
    "updatedBy" character varying,
    rx_bucket text GENERATED ALWAYS AS (((('team:'::text || "teamId") || ':app:'::text) || "appId")) STORED,
    CONSTRAINT admin_orders_amount_check CHECK ((amount >= (0)::numeric)),
    CONSTRAINT admin_orders_customer CHECK ((((source)::text = 'customer'::text) = ("customerId" IS NOT NULL))),
    CONSTRAINT admin_orders_note_check CHECK (((note IS NULL) OR (char_length(note) <= 500))),
    CONSTRAINT admin_orders_source_check CHECK (((source)::text = ANY ((ARRAY['member'::character varying, 'customer'::character varying])::text[]))),
    CONSTRAINT admin_orders_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'confirmed'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.admin_orders OWNER TO postgres;

--
-- Name: admin_prs; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_prs WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    task_id,
    author_id,
    title,
    description,
    target,
    status,
    revision,
    candidate_id,
    subscribers,
    seq,
    auto_merge_by,
    auto_merge_generation,
    auto_merge_source
   FROM admin_private.prs p
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_prs OWNER TO postgres;

--
-- Name: admin_receipts; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_receipts WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    operation_id,
    result
   FROM admin_private.operations o
  WHERE ((actor_id = (auth.uid())::text) AND (at > (((EXTRACT(epoch FROM now()) * (1000)::numeric))::bigint - '2592000000'::bigint)) AND admin_private.can_read(team_id, app_id));


ALTER VIEW public.admin_receipts OWNER TO postgres;

--
-- Name: admin_reviews; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_reviews WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    pr_id,
    reviewer_id,
    source,
    candidate_id,
    stage_id,
    decision,
    generation,
    revision,
    reason,
    at,
    dismissed_reviewer_id,
    seq
   FROM admin_private.reviews r
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_reviews OWNER TO postgres;

--
-- Name: admin_schemas; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_schemas WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    version,
    manifest,
    created_at
   FROM admin_private.schemas s
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_schemas OWNER TO postgres;

--
-- Name: admin_shared; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.admin_shared (
    team_id text NOT NULL,
    app_id text NOT NULL,
    head text
);


ALTER TABLE public.admin_shared OWNER TO postgres;

--
-- Name: admin_task_comparisons; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_task_comparisons WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    task_id,
    from_id,
    pr_id,
    previous_base,
    base,
    overrides,
    counts,
    marks,
    actor_id,
    at,
    seq
   FROM admin_private.task_comparisons c
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_task_comparisons OWNER TO postgres;

--
-- Name: admin_tasks; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_tasks WITH (security_barrier='true') AS
 SELECT t.team_id,
    t.app_id,
    t.id,
    st.name,
    st.owner_id,
    t.base,
    t.origin_task_id,
    r.head,
    t.seq,
    t.succeeded_from,
    t.origin_base,
    n.id AS succeeded_by,
    st.archived_at,
    st.deleted_at,
    st.revision AS state_revision,
    st.changed_at AS state_changed_at,
    st.changed_by AS state_changed_by,
    (st.deleted_at IS NOT NULL) AS deleted,
    ((st.archived_at IS NOT NULL) OR (n.id IS NOT NULL) OR (EXISTS ( SELECT 1
           FROM admin_private.prs p
          WHERE ((p.team_id = t.team_id) AND (p.app_id = t.app_id) AND (p.task_id = t.id) AND (p.status = 'merged'::text))))) AS in_archive,
    st.past_owners,
    st.version_authors,
    st.transfer_to,
    st.transfer_by,
    st.transfer_at
   FROM (((admin_private.tasks t
     JOIN admin_private.task_states st ON (((st.team_id = t.team_id) AND (st.app_id = t.app_id) AND (st.task_id = t.id))))
     JOIN admin_private.refs r ON (((r.team_id = t.team_id) AND (r.app_id = t.app_id) AND (r.ref = ('tasks/'::text || t.id)))))
     LEFT JOIN admin_private.tasks n ON (((n.team_id = t.team_id) AND (n.app_id = t.app_id) AND (n.succeeded_from = t.id))))
  WHERE admin_private.can_read(t.team_id, t.app_id);


ALTER VIEW public.admin_tasks OWNER TO postgres;

--
-- Name: admin_threads; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_threads WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    pr_id,
    candidate_id,
    record_id,
    field,
    required,
    resolved,
    resolved_candidate_id,
    revision,
    seq
   FROM admin_private.threads t
  WHERE admin_private.can_read(team_id, app_id);


ALTER VIEW public.admin_threads OWNER TO postgres;

--
-- Name: admin_workspace_versions; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.admin_workspace_versions (
    team_id text NOT NULL,
    app_id text NOT NULL,
    revision bigint NOT NULL,
    audit_count bigint DEFAULT 0 NOT NULL,
    mainline_versions bigint DEFAULT 0 NOT NULL,
    storage_bytes bigint DEFAULT 0 NOT NULL
);


ALTER TABLE public.admin_workspace_versions OWNER TO postgres;

--
-- Name: admin_workspaces; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_workspaces WITH (security_barrier='true') AS
 SELECT w.team_id,
    w.app_id,
    w.name,
    w.schema_version,
    w.policy_version,
    p.stages AS policy_stages,
    r.head,
    v.revision,
    v.audit_count,
    ( SELECT c.id
           FROM admin_private.commits c
          WHERE ((c.team_id = w.team_id) AND (c.app_id = w.app_id) AND (c.kind = 'baseline'::text))) AS root,
    v.mainline_versions,
    v.storage_bytes,
    w.quota_versions,
    w.quota_storage,
    p.keep_approvals AS policy_keep_approvals
   FROM ((((admin_private.memberships m
     JOIN admin_private.workspaces w ON (((w.team_id = m.team_id) AND (w.app_id = m.app_id))))
     JOIN admin_private.policies p ON (((p.team_id = w.team_id) AND (p.app_id = w.app_id) AND (p.version = w.policy_version))))
     JOIN admin_private.refs r ON (((r.team_id = w.team_id) AND (r.app_id = w.app_id) AND (r.ref = 'shared'::text))))
     JOIN public.admin_workspace_versions v ON (((v.team_id = w.team_id) AND (v.app_id = w.app_id))))
  WHERE ((m.user_id = (auth.uid())::text) AND m.can_read AND admin_private.caller_verified());


ALTER VIEW public.admin_workspaces OWNER TO postgres;

--
-- Name: rx_backend; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.rx_backend (
    singleton boolean DEFAULT true NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rx_backend_singleton_check CHECK (singleton)
);


ALTER TABLE public.rx_backend OWNER TO postgres;

--
-- Name: rx_branch; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.rx_branch (
    id character varying NOT NULL,
    activated boolean DEFAULT false,
    "fromChangeId" integer,
    "lastPushedChangeId" integer,
    "lastPushedAt" timestamp(3) with time zone,
    "lastPulledAt" timestamp(3) with time zone,
    "parentId" character varying,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.rx_branch OWNER TO postgres;

--
-- Name: rx_branch_owner; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.rx_branch_owner (
    "branchId" character varying NOT NULL,
    "ownerId" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.rx_branch_owner OWNER TO postgres;

--
-- Name: rx_change_history; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.rx_change_history (
    id bigint NOT NULL,
    "changeId" integer,
    namespace character varying NOT NULL,
    entity character varying NOT NULL,
    "entityId" character varying NOT NULL,
    bucket character varying,
    type character varying NOT NULL,
    patch jsonb,
    "inversePatch" jsonb,
    "beforeData" jsonb,
    "afterData" jsonb,
    actor uuid,
    role character varying,
    source character varying NOT NULL,
    "clientId" character varying,
    "localId" integer,
    "branchId" character varying DEFAULT 'main'::character varying NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rx_change_history_source_check CHECK (((source)::text = ANY ((ARRAY['trigger'::character varying, 'push'::character varying, 'cascade'::character varying])::text[]))),
    CONSTRAINT rx_change_history_type_check CHECK (((type)::text = ANY ((ARRAY['INSERT'::character varying, 'UPDATE'::character varying, 'DELETE'::character varying])::text[])))
);

ALTER TABLE ONLY public.rx_change_history FORCE ROW LEVEL SECURITY;


ALTER TABLE public.rx_change_history OWNER TO postgres;

--
-- Name: rx_change_history_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.rx_change_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.rx_change_history_id_seq OWNER TO postgres;

--
-- Name: rx_change_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.rx_change_history_id_seq OWNED BY public.rx_change_history.id;


--
-- Name: rx_change_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

CREATE SEQUENCE public.rx_change_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.rx_change_id_seq OWNER TO postgres;

--
-- Name: rx_change_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: postgres
--

ALTER SEQUENCE public.rx_change_id_seq OWNED BY public.rx_change.id;


--
-- Name: rx_sync_entity; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.rx_sync_entity (
    namespace character varying NOT NULL,
    entity character varying NOT NULL,
    "tableName" character varying NOT NULL,
    "bucketColumn" character varying,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "bucketScope" text,
    CONSTRAINT "rx_sync_entity_bucketScope_check" CHECK (("bucketScope" = ANY (ARRAY['public'::text, 'user'::text])))
);


ALTER TABLE public.rx_sync_entity OWNER TO postgres;

--
-- Name: refs; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.refs (
    team_id text NOT NULL,
    app_id text NOT NULL,
    ref text NOT NULL,
    head text NOT NULL,
    revision bigint NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    squashed_by text,
    CONSTRAINT refs_name_safe CHECK ((ref ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$'::text)),
    CONSTRAINT refs_revision_positive CHECK ((revision >= 1))
);


ALTER TABLE rx_team.refs OWNER TO postgres;

--
-- Name: rx_team_refs; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.rx_team_refs WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    ref,
    head,
    revision,
    updated_by,
    updated_at
   FROM rx_team.refs r
  WHERE (('team:'::text || team_id) = ANY (( SELECT public.rx_caller_scopes('read'::text) AS rx_caller_scopes)::text[]));


ALTER VIEW public.rx_team_refs OWNER TO postgres;

--
-- Name: shared_records; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.shared_records (
    team_id text NOT NULL,
    app_id text NOT NULL,
    record_id text NOT NULL,
    entity text NOT NULL,
    fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT shared_records_fields_check CHECK ((jsonb_typeof(fields) = 'object'::text))
);


ALTER TABLE public.shared_records OWNER TO postgres;

--
-- Name: storefront_cart_items; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.storefront_cart_items (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "productId" uuid NOT NULL,
    quantity integer NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "createdBy" character varying,
    "updatedBy" character varying,
    rx_bucket text GENERATED ALWAYS AS (('user:'::text || ("userId")::text)) STORED,
    CONSTRAINT storefront_cart_items_quantity CHECK (((quantity >= 1) AND (quantity <= 999))),
    CONSTRAINT storefront_cart_items_sync_scope CHECK (((rx_bucket IS NOT NULL) AND (rx_bucket = ('user:'::text || ("userId")::text))))
);


ALTER TABLE public.storefront_cart_items OWNER TO postgres;

--
-- Name: storefront_my_orders; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.storefront_my_orders (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    number character varying NOT NULL,
    amount numeric(12,2) NOT NULL,
    status character varying NOT NULL,
    note text,
    items jsonb DEFAULT '[]'::jsonb NOT NULL,
    "placedAt" timestamp(3) with time zone NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "createdBy" character varying,
    "updatedBy" character varying,
    rx_bucket text GENERATED ALWAYS AS (('user:'::text || ("userId")::text)) STORED,
    CONSTRAINT storefront_my_orders_sync_scope CHECK (((rx_bucket IS NOT NULL) AND (rx_bucket = ('user:'::text || ("userId")::text))))
);


ALTER TABLE public.storefront_my_orders OWNER TO postgres;

--
-- Name: audit; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.audit (
    team_id text NOT NULL,
    app_id text NOT NULL,
    seq bigint NOT NULL,
    kind text NOT NULL,
    pull_id text,
    candidate_id text,
    commit_id text,
    actor_id text NOT NULL,
    details jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_kind CHECK ((kind = ANY (ARRAY['merge'::text, 'policy'::text, 'schema'::text, 'dismiss'::text, 'retarget'::text])))
);


ALTER TABLE rx_team.audit OWNER TO postgres;

--
-- Name: audit_seq_seq; Type: SEQUENCE; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.audit ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME rx_team.audit_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: candidates; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.candidates (
    team_id text NOT NULL,
    app_id text NOT NULL,
    candidate_id text NOT NULL,
    pull_id text NOT NULL,
    base text NOT NULL,
    source text NOT NULL,
    target text NOT NULL,
    resolutions jsonb NOT NULL,
    conflicts jsonb NOT NULL,
    summary jsonb NOT NULL,
    digest text NOT NULL,
    findings jsonb NOT NULL,
    schema_version integer NOT NULL,
    policy_revision integer NOT NULL,
    approval_base text NOT NULL,
    source_authors text[] NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT candidates_digest CHECK ((digest ~ '^[0-9a-f]{64}$'::text))
);


ALTER TABLE rx_team.candidates OWNER TO postgres;

--
-- Name: commit_changes; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.commit_changes (
    team_id text NOT NULL,
    app_id text NOT NULL,
    commit_id text NOT NULL,
    sequence integer NOT NULL,
    unit_id text NOT NULL,
    transaction_id text,
    namespace text NOT NULL,
    entity text NOT NULL,
    entity_id text NOT NULL,
    operation text NOT NULL,
    patch jsonb,
    inverse_patch jsonb,
    origin text NOT NULL,
    CONSTRAINT commit_changes_origin CHECK ((origin = ANY (ARRAY['local'::text, 'remote_sync'::text]))),
    CONSTRAINT commit_changes_patches CHECK ((((operation = 'insert'::text) AND (patch IS NOT NULL) AND (inverse_patch IS NULL)) OR ((operation = 'update'::text) AND (patch IS NOT NULL) AND (inverse_patch IS NOT NULL)) OR ((operation = 'delete'::text) AND (patch IS NULL) AND (inverse_patch IS NOT NULL))))
);


ALTER TABLE rx_team.commit_changes OWNER TO postgres;

--
-- Name: commit_operations; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.commit_operations (
    team_id text NOT NULL,
    app_id text NOT NULL,
    operation_id text NOT NULL,
    actor_id text NOT NULL,
    request_fingerprint text NOT NULL,
    receipt jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL
);


ALTER TABLE rx_team.commit_operations OWNER TO postgres;

--
-- Name: commits; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.commits (
    team_id text NOT NULL,
    app_id text NOT NULL,
    commit_id text NOT NULL,
    parent_ids text[] NOT NULL,
    first_parent text GENERATED ALWAYS AS (parent_ids[1]) STORED,
    kind text NOT NULL,
    message text NOT NULL,
    author_id text,
    created_at timestamp with time zone NOT NULL,
    content_fingerprint text NOT NULL,
    uploaded_by text NOT NULL,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    seq bigint NOT NULL,
    CONSTRAINT commits_app_safe CHECK ((app_id ~ '^[A-Za-z0-9_-]{1,64}$'::text)),
    CONSTRAINT commits_fingerprint CHECK ((content_fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT commits_id_present CHECK (((length(commit_id) >= 1) AND (length(commit_id) <= 128))),
    CONSTRAINT commits_message_present CHECK ((btrim(message) <> ''::text)),
    CONSTRAINT commits_shape CHECK ((((kind = 'normal'::text) AND (cardinality(parent_ids) <= 1) AND (author_id IS NOT NULL)) OR ((kind = 'merge'::text) AND (cardinality(parent_ids) >= 2) AND (author_id IS NOT NULL)) OR ((kind = ANY (ARRAY['baseline'::text, 'branch_baseline'::text])) AND (cardinality(parent_ids) = 0) AND (author_id IS NULL))))
);


ALTER TABLE rx_team.commits OWNER TO postgres;

--
-- Name: commits_seq_seq; Type: SEQUENCE; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.commits ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME rx_team.commits_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: invitations_seq_seq; Type: SEQUENCE; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.invitations ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME rx_team.invitations_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: members_seq_seq; Type: SEQUENCE; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.members ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME rx_team.members_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: pull_operations; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.pull_operations (
    team_id text NOT NULL,
    app_id text NOT NULL,
    operation_id text NOT NULL,
    actor_id text NOT NULL,
    request_fingerprint text NOT NULL,
    receipt jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL
);


ALTER TABLE rx_team.pull_operations OWNER TO postgres;

--
-- Name: pulls; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.pulls (
    team_id text NOT NULL,
    app_id text NOT NULL,
    pull_id text NOT NULL,
    source_ref text NOT NULL,
    title text NOT NULL,
    author_id text NOT NULL,
    state text NOT NULL,
    revision bigint NOT NULL,
    candidate_id text,
    merge_commit_id text,
    merged_by text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    seq bigint NOT NULL,
    auto_merge_by text,
    auto_merge_generation integer,
    auto_merge_source text,
    auto_merge_at timestamp with time zone,
    description text DEFAULT ''::text NOT NULL,
    draft boolean DEFAULT false NOT NULL,
    CONSTRAINT pulls_auto_merge CHECK ((((auto_merge_by IS NULL) = (auto_merge_generation IS NULL)) AND ((auto_merge_by IS NULL) = (auto_merge_source IS NULL)) AND ((auto_merge_by IS NULL) = (auto_merge_at IS NULL)) AND ((auto_merge_by IS NULL) OR (state = 'open'::text)))),
    CONSTRAINT pulls_draft CHECK (((NOT draft) OR (state <> 'merged'::text))),
    CONSTRAINT pulls_merged CHECK (((state = 'merged'::text) = ((merge_commit_id IS NOT NULL) AND (merged_by IS NOT NULL)))),
    CONSTRAINT pulls_revision_positive CHECK ((revision >= 1)),
    CONSTRAINT pulls_state CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text, 'merged'::text])))
);


ALTER TABLE rx_team.pulls OWNER TO postgres;

--
-- Name: pulls_seq_seq; Type: SEQUENCE; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.pulls ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME rx_team.pulls_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: records; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.records (
    team_id text NOT NULL,
    app_id text NOT NULL,
    namespace text NOT NULL,
    entity text NOT NULL,
    entity_id text NOT NULL,
    fields jsonb NOT NULL,
    CONSTRAINT records_fields_object CHECK ((jsonb_typeof(fields) = 'object'::text))
);


ALTER TABLE rx_team.records OWNER TO postgres;

--
-- Name: reviews; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.reviews (
    team_id text NOT NULL,
    app_id text NOT NULL,
    pull_id text NOT NULL,
    seq bigint NOT NULL,
    reviewer_id text NOT NULL,
    verdict text NOT NULL,
    candidate_id text,
    generation integer NOT NULL,
    dismissed_reviewer_id text,
    reason text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT reviews_shape CHECK ((((verdict = 'approve'::text) AND (candidate_id IS NOT NULL) AND (dismissed_reviewer_id IS NULL)) OR ((verdict = 'request_changes'::text) AND (dismissed_reviewer_id IS NULL)) OR ((verdict = 'dismiss'::text) AND (candidate_id IS NULL) AND (dismissed_reviewer_id IS NOT NULL) AND (btrim(reason) <> ''::text)))),
    CONSTRAINT reviews_verdict CHECK ((verdict = ANY (ARRAY['approve'::text, 'request_changes'::text, 'dismiss'::text])))
);


ALTER TABLE rx_team.reviews OWNER TO postgres;

--
-- Name: reviews_seq_seq; Type: SEQUENCE; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.reviews ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME rx_team.reviews_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: schema_versions; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.schema_versions (
    team_id text NOT NULL,
    app_id text NOT NULL,
    version integer NOT NULL,
    schema jsonb NOT NULL,
    registered_by text NOT NULL,
    registered_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE rx_team.schema_versions OWNER TO postgres;

--
-- Name: teams; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.teams (
    team_id text NOT NULL,
    name text NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_admin_permissions text[] DEFAULT ARRAY['manage'::text] NOT NULL,
    invitation_permission_sets jsonb,
    CONSTRAINT teams_invitation_permission_sets CHECK ((jsonb_typeof(invitation_permission_sets) = 'array'::text)),
    CONSTRAINT teams_last_admin_permissions CHECK ((('manage'::text = ANY (last_admin_permissions)) AND (last_admin_permissions <@ ARRAY['read'::text, 'edit'::text, 'comment'::text, 'review'::text, 'merge'::text, 'manage'::text]))),
    CONSTRAINT teams_topic_safe CHECK ((team_id ~ '^[A-Za-z0-9_-]{1,64}$'::text))
);


ALTER TABLE rx_team.teams OWNER TO postgres;

--
-- Name: trunk_commits; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.trunk_commits (
    team_id text NOT NULL,
    app_id text NOT NULL,
    commit_id text NOT NULL,
    mainline_seq bigint,
    merge_seq bigint,
    squashed boolean DEFAULT false NOT NULL,
    candidate_id text,
    CONSTRAINT trunk_commits_seq_positive CHECK (((mainline_seq IS NULL) OR (mainline_seq >= 1))),
    CONSTRAINT trunk_commits_shape CHECK ((((mainline_seq IS NOT NULL) AND (merge_seq IS NULL) AND (NOT squashed)) OR ((mainline_seq IS NULL) AND (candidate_id IS NULL) AND ((merge_seq IS NOT NULL) OR (NOT squashed)))))
);


ALTER TABLE rx_team.trunk_commits OWNER TO postgres;

--
-- Name: workbenches; Type: TABLE; Schema: rx_team; Owner: postgres
--

CREATE TABLE rx_team.workbenches (
    team_id text NOT NULL,
    app_id text NOT NULL,
    trunk text NOT NULL,
    schema jsonb NOT NULL,
    schema_version integer GENERATED ALWAYS AS (((schema ->> 'version'::text))::integer) STORED,
    policy jsonb NOT NULL,
    policy_revision integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT workbenches_app_safe CHECK ((app_id ~ '^[A-Za-z0-9_-]{1,64}$'::text)),
    CONSTRAINT workbenches_policy_revision CHECK ((policy_revision >= 1)),
    CONSTRAINT workbenches_trunk_safe CHECK ((trunk ~ '^[A-Za-z0-9][A-Za-z0-9_./-]{0,127}$'::text))
);


ALTER TABLE rx_team.workbenches OWNER TO postgres;

--
-- Name: rx_change id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_change ALTER COLUMN id SET DEFAULT nextval('public.rx_change_id_seq'::regclass);


--
-- Name: rx_change_history id; Type: DEFAULT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_change_history ALTER COLUMN id SET DEFAULT nextval('public.rx_change_history_id_seq'::regclass);


--
-- Name: audit_archive audit_archive_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.audit_archive
    ADD CONSTRAINT audit_archive_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: candidates candidates_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.candidates
    ADD CONSTRAINT candidates_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: cart_keys cart_keys_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.cart_keys
    ADD CONSTRAINT cart_keys_pkey PRIMARY KEY (user_id);


--
-- Name: cart_limits cart_limits_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.cart_limits
    ADD CONSTRAINT cart_limits_pkey PRIMARY KEY (singleton);


--
-- Name: cart_writes cart_writes_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.cart_writes
    ADD CONSTRAINT cart_writes_pkey PRIMARY KEY (user_id);


--
-- Name: checkout_limits checkout_limits_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.checkout_limits
    ADD CONSTRAINT checkout_limits_pkey PRIMARY KEY (singleton);


--
-- Name: checkout_placements checkout_placements_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.checkout_placements
    ADD CONSTRAINT checkout_placements_pkey PRIMARY KEY (order_id);


--
-- Name: comments comments_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.comments
    ADD CONSTRAINT comments_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: commit_changes commit_changes_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.commit_changes
    ADD CONSTRAINT commit_changes_pkey PRIMARY KEY (team_id, app_id, commit_id, sequence);


--
-- Name: commits commits_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.commits
    ADD CONSTRAINT commits_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: member_usage member_usage_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.member_usage
    ADD CONSTRAINT member_usage_pkey PRIMARY KEY (team_id, app_id, user_id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: operations operations_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.operations
    ADD CONSTRAINT operations_pkey PRIMARY KEY (team_id, app_id, operation_id);


--
-- Name: order_limits order_limits_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.order_limits
    ADD CONSTRAINT order_limits_pkey PRIMARY KEY (singleton);


--
-- Name: order_receipts order_receipts_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.order_receipts
    ADD CONSTRAINT order_receipts_pkey PRIMARY KEY (key);


--
-- Name: policies policies_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.policies
    ADD CONSTRAINT policies_pkey PRIMARY KEY (team_id, app_id, version);


--
-- Name: prs prs_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.prs
    ADD CONSTRAINT prs_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: record_keys record_keys_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.record_keys
    ADD CONSTRAINT record_keys_pkey PRIMARY KEY (team_id, app_id, record_id, kind, field);


--
-- Name: refs refs_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.refs
    ADD CONSTRAINT refs_pkey PRIMARY KEY (team_id, app_id, ref);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: schemas schemas_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.schemas
    ADD CONSTRAINT schemas_pkey PRIMARY KEY (team_id, app_id, version);


--
-- Name: task_comparisons task_comparisons_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.task_comparisons
    ADD CONSTRAINT task_comparisons_pkey PRIMARY KEY (team_id, app_id, task_id);


--
-- Name: task_states task_states_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.task_states
    ADD CONSTRAINT task_states_pkey PRIMARY KEY (team_id, app_id, task_id);


--
-- Name: tasks tasks_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.tasks
    ADD CONSTRAINT tasks_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: threads threads_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.threads
    ADD CONSTRAINT threads_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: workspaces workspaces_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (team_id, app_id);


--
-- Name: admin_audit admin_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_audit
    ADD CONSTRAINT admin_audit_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: admin_changes admin_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_changes
    ADD CONSTRAINT admin_changes_pkey PRIMARY KEY (team_id, app_id, merge_id, record_id);


--
-- Name: admin_order_items admin_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_order_items
    ADD CONSTRAINT admin_order_items_pkey PRIMARY KEY (id);


--
-- Name: admin_orders admin_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_orders
    ADD CONSTRAINT admin_orders_pkey PRIMARY KEY (id);


--
-- Name: admin_orders admin_orders_workspace_id; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_orders
    ADD CONSTRAINT admin_orders_workspace_id UNIQUE ("teamId", "appId", id);


--
-- Name: admin_shared admin_shared_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_shared
    ADD CONSTRAINT admin_shared_pkey PRIMARY KEY (team_id, app_id);


--
-- Name: admin_workspace_versions admin_workspace_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_workspace_versions
    ADD CONSTRAINT admin_workspace_versions_pkey PRIMARY KEY (team_id, app_id);


--
-- Name: published_catalog_items published_catalog_items_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.published_catalog_items
    ADD CONSTRAINT published_catalog_items_pkey PRIMARY KEY (id);


--
-- Name: rx_backend rx_backend_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_backend
    ADD CONSTRAINT rx_backend_pkey PRIMARY KEY (singleton);


--
-- Name: rx_branch_owner rx_branch_owner_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_branch_owner
    ADD CONSTRAINT rx_branch_owner_pkey PRIMARY KEY ("branchId");


--
-- Name: rx_branch rx_branch_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_branch
    ADD CONSTRAINT rx_branch_pkey PRIMARY KEY (id);


--
-- Name: rx_change_history rx_change_history_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_change_history
    ADD CONSTRAINT rx_change_history_pkey PRIMARY KEY (id);


--
-- Name: rx_change rx_change_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_change
    ADD CONSTRAINT rx_change_pkey PRIMARY KEY (id);


--
-- Name: rx_sync_entity rx_sync_entity_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.rx_sync_entity
    ADD CONSTRAINT rx_sync_entity_pkey PRIMARY KEY (namespace, entity);


--
-- Name: shared_records shared_records_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shared_records
    ADD CONSTRAINT shared_records_pkey PRIMARY KEY (team_id, app_id, record_id);


--
-- Name: storefront_cart_items storefront_cart_items_one_row; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.storefront_cart_items
    ADD CONSTRAINT storefront_cart_items_one_row UNIQUE ("userId", "productId");


--
-- Name: storefront_cart_items storefront_cart_items_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.storefront_cart_items
    ADD CONSTRAINT storefront_cart_items_pkey PRIMARY KEY (id);


--
-- Name: storefront_my_orders storefront_my_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.storefront_my_orders
    ADD CONSTRAINT storefront_my_orders_pkey PRIMARY KEY (id);


--
-- Name: audit audit_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.audit
    ADD CONSTRAINT audit_pkey PRIMARY KEY (team_id, app_id, seq);


--
-- Name: candidates candidates_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.candidates
    ADD CONSTRAINT candidates_pkey PRIMARY KEY (team_id, app_id, candidate_id);


--
-- Name: commit_changes commit_changes_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.commit_changes
    ADD CONSTRAINT commit_changes_pkey PRIMARY KEY (team_id, app_id, commit_id, sequence);


--
-- Name: commit_operations commit_operations_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.commit_operations
    ADD CONSTRAINT commit_operations_pkey PRIMARY KEY (team_id, app_id, operation_id);


--
-- Name: commits commits_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.commits
    ADD CONSTRAINT commits_pkey PRIMARY KEY (team_id, app_id, commit_id);


--
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (team_id, id);


--
-- Name: members members_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.members
    ADD CONSTRAINT members_pkey PRIMARY KEY (team_id, user_id);


--
-- Name: pull_operations pull_operations_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.pull_operations
    ADD CONSTRAINT pull_operations_pkey PRIMARY KEY (team_id, app_id, actor_id, operation_id);


--
-- Name: pulls pulls_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.pulls
    ADD CONSTRAINT pulls_pkey PRIMARY KEY (team_id, app_id, pull_id);


--
-- Name: records records_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.records
    ADD CONSTRAINT records_pkey PRIMARY KEY (team_id, app_id, namespace, entity, entity_id);


--
-- Name: refs refs_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.refs
    ADD CONSTRAINT refs_pkey PRIMARY KEY (team_id, app_id, ref);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (team_id, app_id, pull_id, seq);


--
-- Name: schema_versions schema_versions_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.schema_versions
    ADD CONSTRAINT schema_versions_pkey PRIMARY KEY (team_id, app_id, version);


--
-- Name: teams teams_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.teams
    ADD CONSTRAINT teams_pkey PRIMARY KEY (team_id);


--
-- Name: trunk_commits trunk_commits_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.trunk_commits
    ADD CONSTRAINT trunk_commits_pkey PRIMARY KEY (team_id, app_id, commit_id);


--
-- Name: workbenches workbenches_pkey; Type: CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.workbenches
    ADD CONSTRAINT workbenches_pkey PRIMARY KEY (team_id, app_id);


--
-- Name: audit_archive_action; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_action ON admin_private.audit_archive USING btree (team_id, app_id, action, seq);


--
-- Name: audit_archive_actor; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_actor ON admin_private.audit_archive USING btree (team_id, app_id, actor_id, seq) WHERE (action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text]));


--
-- Name: audit_archive_actor_action; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_actor_action ON admin_private.audit_archive USING btree (team_id, app_id, actor_id, action, seq);


--
-- Name: audit_archive_order; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_order ON admin_private.audit_archive USING btree (team_id, app_id, seq);


--
-- Name: audit_archive_pr; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_pr ON admin_private.audit_archive USING btree (team_id, app_id, pr_id, seq) WHERE (pr_id IS NOT NULL);


--
-- Name: audit_archive_thread; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_thread ON admin_private.audit_archive USING btree (team_id, app_id, thread_id, seq) WHERE (thread_id IS NOT NULL);


--
-- Name: audit_archive_visible; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX audit_archive_visible ON admin_private.audit_archive USING btree (team_id, app_id, seq) WHERE (action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text]));


--
-- Name: candidates_pr; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX candidates_pr ON admin_private.candidates USING btree (team_id, app_id, pr_id);


--
-- Name: checkout_placements_user; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX checkout_placements_user ON admin_private.checkout_placements USING btree (user_id, at);


--
-- Name: comments_thread; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX comments_thread ON admin_private.comments USING btree (team_id, app_id, thread_id, seq);


--
-- Name: commits_mainline_seq; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE UNIQUE INDEX commits_mainline_seq ON admin_private.commits USING btree (team_id, app_id, mainline_seq) WHERE (mainline_seq IS NOT NULL);


--
-- Name: commits_merged_seq; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX commits_merged_seq ON admin_private.commits USING btree (team_id, app_id, merged_seq, side_rank) WHERE (merged_seq IS NOT NULL);


--
-- Name: commits_root; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE UNIQUE INDEX commits_root ON admin_private.commits USING btree (team_id, app_id) WHERE (kind = 'baseline'::text);


--
-- Name: notifications_user; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX notifications_user ON admin_private.notifications USING btree (team_id, app_id, user_id, seq);


--
-- Name: operations_age; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX operations_age ON admin_private.operations USING btree (team_id, app_id, at);


--
-- Name: prs_author; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX prs_author ON admin_private.prs USING btree (team_id, app_id, author_id, seq);


--
-- Name: prs_order; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX prs_order ON admin_private.prs USING btree (team_id, app_id, seq);


--
-- Name: prs_status; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX prs_status ON admin_private.prs USING btree (team_id, app_id, status);


--
-- Name: prs_task; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX prs_task ON admin_private.prs USING btree (team_id, app_id, task_id);


--
-- Name: record_keys_value; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX record_keys_value ON admin_private.record_keys USING btree (team_id, app_id, kind, value);


--
-- Name: reviews_pr; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX reviews_pr ON admin_private.reviews USING btree (team_id, app_id, pr_id, seq);


--
-- Name: task_comparisons_pr; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX task_comparisons_pr ON admin_private.task_comparisons USING btree (team_id, app_id, pr_id) WHERE (pr_id IS NOT NULL);


--
-- Name: task_states_moved; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX task_states_moved ON admin_private.task_states USING btree (team_id, app_id, owner_id) WHERE (cardinality(past_owners) > 1);


--
-- Name: task_states_owner; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX task_states_owner ON admin_private.task_states USING btree (team_id, app_id, owner_id);


--
-- Name: tasks_owner; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX tasks_owner ON admin_private.tasks USING btree (team_id, app_id, owner_id, seq);


--
-- Name: tasks_succeeded_once; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE UNIQUE INDEX tasks_succeeded_once ON admin_private.tasks USING btree (team_id, app_id, succeeded_from) WHERE (succeeded_from IS NOT NULL);


--
-- Name: threads_pr; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX threads_pr ON admin_private.threads USING btree (team_id, app_id, pr_id, seq);


--
-- Name: admin_audit_action; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_action ON public.admin_audit USING btree (team_id, app_id, action, seq);


--
-- Name: admin_audit_actor; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_actor ON public.admin_audit USING btree (team_id, app_id, actor_id, seq) WHERE (action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text]));


--
-- Name: admin_audit_actor_action; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_actor_action ON public.admin_audit USING btree (team_id, app_id, actor_id, action, seq);


--
-- Name: admin_audit_age; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_age ON public.admin_audit USING btree (created_at);


--
-- Name: admin_audit_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_order ON public.admin_audit USING btree (team_id, app_id, seq);


--
-- Name: admin_audit_pr; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_pr ON public.admin_audit USING btree (team_id, app_id, pr_id, seq) WHERE (pr_id IS NOT NULL);


--
-- Name: admin_audit_thread; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_thread ON public.admin_audit USING btree (team_id, app_id, thread_id, seq) WHERE (thread_id IS NOT NULL);


--
-- Name: admin_audit_visible; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_audit_visible ON public.admin_audit USING btree (team_id, app_id, seq) WHERE (action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text]));


--
-- Name: admin_order_items_bucket; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_order_items_bucket ON public.admin_order_items USING btree (rx_bucket);


--
-- Name: admin_order_items_order; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_order_items_order ON public.admin_order_items USING btree ("orderId");


--
-- Name: admin_orders_bucket; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX admin_orders_bucket ON public.admin_orders USING btree (rx_bucket);


--
-- Name: idx_rx_change_branch_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_branch_id ON public.rx_change USING btree ("branchId");


--
-- Name: idx_rx_change_bucket_cursor; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_bucket_cursor ON public.rx_change USING btree (namespace, entity, bucket, id);


--
-- Name: idx_rx_change_created_at; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_created_at ON public.rx_change USING btree ("createdAt");


--
-- Name: idx_rx_change_entity; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_entity ON public.rx_change USING btree (entity);


--
-- Name: idx_rx_change_entity_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_entity_id ON public.rx_change USING btree ("entityId");


--
-- Name: idx_rx_change_history_entity; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_history_entity ON public.rx_change_history USING btree (namespace, entity, "entityId", id);


--
-- Name: idx_rx_change_local_id_client_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX idx_rx_change_local_id_client_id ON public.rx_change USING btree ("clientId", "localId") WHERE (("clientId" IS NOT NULL) AND ("localId" IS NOT NULL));


--
-- Name: idx_rx_change_scope_cursor; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_scope_cursor ON public.rx_change USING btree (namespace, entity, "branchId", id);


--
-- Name: idx_rx_change_type; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_change_type ON public.rx_change USING btree (type);


--
-- Name: idx_rx_sync_entity_bucket; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX idx_rx_sync_entity_bucket ON public.rx_sync_entity USING btree (namespace, entity, "bucketColumn");


--
-- Name: shared_records_catalog_item_id; Type: INDEX; Schema: public; Owner: postgres
--

CREATE UNIQUE INDEX shared_records_catalog_item_id ON public.shared_records USING btree (record_id) WHERE (entity = 'CatalogItem'::text);


--
-- Name: storefront_cart_items_bucket; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX storefront_cart_items_bucket ON public.storefront_cart_items USING btree (rx_bucket);


--
-- Name: storefront_my_orders_bucket; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX storefront_my_orders_bucket ON public.storefront_my_orders USING btree (rx_bucket);


--
-- Name: audit_kind_seq; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX audit_kind_seq ON rx_team.audit USING btree (team_id, app_id, kind, seq DESC);


--
-- Name: audit_time; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX audit_time ON rx_team.audit USING btree (team_id, app_id, created_at);


--
-- Name: commit_operations_age; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX commit_operations_age ON rx_team.commit_operations USING btree (team_id, app_id, created_at);


--
-- Name: commits_root; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE UNIQUE INDEX commits_root ON rx_team.commits USING btree (team_id, app_id) WHERE (cardinality(parent_ids) = 0);


--
-- Name: members_user; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX members_user ON rx_team.members USING btree (user_id);


--
-- Name: pull_operations_age; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX pull_operations_age ON rx_team.pull_operations USING btree (team_id, app_id, created_at);


--
-- Name: pulls_open_source; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE UNIQUE INDEX pulls_open_source ON rx_team.pulls USING btree (team_id, app_id, source_ref) WHERE (state = 'open'::text);


--
-- Name: pulls_state_updated; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX pulls_state_updated ON rx_team.pulls USING btree (team_id, app_id, state, updated_at DESC, pull_id COLLATE "C" DESC);


--
-- Name: pulls_updated; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX pulls_updated ON rx_team.pulls USING btree (team_id, app_id, updated_at DESC, pull_id COLLATE "C" DESC);


--
-- Name: records_fields; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX records_fields ON rx_team.records USING gin (fields jsonb_path_ops);


--
-- Name: trunk_commits_mainline; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE UNIQUE INDEX trunk_commits_mainline ON rx_team.trunk_commits USING btree (team_id, app_id, mainline_seq) WHERE (mainline_seq IS NOT NULL);


--
-- Name: trunk_commits_side; Type: INDEX; Schema: rx_team; Owner: postgres
--

CREATE INDEX trunk_commits_side ON rx_team.trunk_commits USING btree (team_id, app_id, merge_seq) WHERE ((mainline_seq IS NULL) AND (NOT squashed));


--
-- Name: refs refs_number_mainline; Type: TRIGGER; Schema: admin_private; Owner: postgres
--

CREATE TRIGGER refs_number_mainline AFTER INSERT OR UPDATE OF head ON admin_private.refs FOR EACH ROW WHEN ((new.ref = 'shared'::text)) EXECUTE FUNCTION admin_private.number_mainline();


--
-- Name: tasks task_state_on_insert; Type: TRIGGER; Schema: admin_private; Owner: postgres
--

CREATE TRIGGER task_state_on_insert AFTER INSERT ON admin_private.tasks FOR EACH ROW EXECUTE FUNCTION admin_private.task_state_on_insert();


--
-- Name: task_states task_state_past_owner; Type: TRIGGER; Schema: admin_private; Owner: postgres
--

CREATE TRIGGER task_state_past_owner BEFORE INSERT ON admin_private.task_states FOR EACH ROW EXECUTE FUNCTION admin_private.task_state_past_owner();


--
-- Name: workspaces workspaces_team_cleanup; Type: TRIGGER; Schema: admin_private; Owner: postgres
--

CREATE TRIGGER workspaces_team_cleanup AFTER DELETE ON admin_private.workspaces FOR EACH ROW EXECUTE FUNCTION admin_private.team_cleanup();


--
-- Name: rx_change admin_guard_pushed_log; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER admin_guard_pushed_log BEFORE INSERT ON public.rx_change FOR EACH ROW EXECUTE FUNCTION admin_private.guard_pushed_log();


--
-- Name: admin_order_items admin_order_items_workspace_immutable; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER admin_order_items_workspace_immutable BEFORE UPDATE ON public.admin_order_items FOR EACH ROW EXECUTE FUNCTION admin_private.order_workspace_immutable();


--
-- Name: admin_orders admin_orders_workspace_immutable; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER admin_orders_workspace_immutable BEFORE UPDATE ON public.admin_orders FOR EACH ROW EXECUTE FUNCTION admin_private.order_workspace_immutable();


--
-- Name: rx_change admin_reject_branch_log; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER admin_reject_branch_log BEFORE INSERT OR UPDATE ON public.rx_change FOR EACH ROW WHEN (((new."branchId")::text IS DISTINCT FROM 'main'::text)) EXECUTE FUNCTION admin_private.reject_branch_log();


--
-- Name: storefront_cart_items check_cart_quantity; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER check_cart_quantity BEFORE INSERT OR UPDATE ON public.storefront_cart_items FOR EACH ROW EXECUTE FUNCTION admin_private.check_cart_quantity();


--
-- Name: shared_records check_catalog_item; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER check_catalog_item BEFORE INSERT OR UPDATE ON public.shared_records FOR EACH ROW EXECUTE FUNCTION admin_private.check_catalog_item();


--
-- Name: storefront_cart_items count_cart_delete; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER count_cart_delete AFTER DELETE ON public.storefront_cart_items FOR EACH ROW EXECUTE FUNCTION admin_private.count_cart_delete();


--
-- Name: storefront_cart_items count_cart_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER count_cart_write AFTER INSERT OR UPDATE ON public.storefront_cart_items FOR EACH ROW EXECUTE FUNCTION admin_private.count_cart_write();


--
-- Name: shared_records publish_catalog_item; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER publish_catalog_item AFTER INSERT OR DELETE OR UPDATE ON public.shared_records FOR EACH ROW EXECUTE FUNCTION admin_private.publish_catalog_item();


--
-- Name: admin_audit_events reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_audit_events FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_candidates reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_candidates FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_comments reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_comments FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_commits reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_commits FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_invitations reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_invitations FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_members reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_members FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_notifications reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_notifications FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_prs reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_prs FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_receipts reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_receipts FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_reviews reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_reviews FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_schemas reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_schemas FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_task_comparisons reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_task_comparisons FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_tasks reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_tasks FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_threads reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_threads FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: admin_workspaces reject_write; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER reject_write INSTEAD OF INSERT OR DELETE OR UPDATE ON public.admin_workspaces FOR EACH ROW EXECUTE FUNCTION admin_private.reject_projection_write();


--
-- Name: rx_change rx_change_broadcast; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_change_broadcast AFTER INSERT ON public.rx_change REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT EXECUTE FUNCTION public.rx_change_broadcast();


--
-- Name: rx_change rx_change_rotate_backend_id; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_change_rotate_backend_id AFTER TRUNCATE ON public.rx_change FOR EACH STATEMENT EXECUTE FUNCTION public.rx_rotate_backend_id();


--
-- Name: rx_change rx_change_serialize_append; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_change_serialize_append BEFORE INSERT ON public.rx_change FOR EACH STATEMENT EXECUTE FUNCTION public.rx_change_serialize_append();


--
-- Name: rx_change rx_change_strip_bucket_payload; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_change_strip_bucket_payload BEFORE INSERT OR UPDATE ON public.rx_change FOR EACH ROW EXECUTE FUNCTION public.rx_strip_bucket_change_payload();


--
-- Name: admin_order_items rx_sync_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_sync_trigger AFTER INSERT OR DELETE OR UPDATE ON public.admin_order_items FOR EACH ROW EXECUTE FUNCTION public.rx_log_change_trigger('public', 'AdminOrderItem');


--
-- Name: admin_orders rx_sync_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_sync_trigger AFTER INSERT OR DELETE OR UPDATE ON public.admin_orders FOR EACH ROW EXECUTE FUNCTION public.rx_log_change_trigger('public', 'AdminOrder');


--
-- Name: published_catalog_items rx_sync_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_sync_trigger AFTER INSERT OR DELETE OR UPDATE ON public.published_catalog_items FOR EACH ROW EXECUTE FUNCTION public.rx_log_change_trigger('public', 'PublishedCatalogItem');


--
-- Name: storefront_cart_items rx_sync_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_sync_trigger AFTER INSERT OR DELETE OR UPDATE ON public.storefront_cart_items FOR EACH ROW EXECUTE FUNCTION public.rx_log_change_trigger('public', 'CartItem');


--
-- Name: storefront_my_orders rx_sync_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_sync_trigger AFTER INSERT OR DELETE OR UPDATE ON public.storefront_my_orders FOR EACH ROW EXECUTE FUNCTION public.rx_log_change_trigger('public', 'MyOrder');


--
-- Name: admin_order_items rx_timestamp_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_timestamp_trigger BEFORE UPDATE ON public.admin_order_items FOR EACH ROW EXECUTE FUNCTION public.rx_update_timestamp_trigger();


--
-- Name: admin_orders rx_timestamp_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_timestamp_trigger BEFORE UPDATE ON public.admin_orders FOR EACH ROW EXECUTE FUNCTION public.rx_update_timestamp_trigger();


--
-- Name: published_catalog_items rx_timestamp_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_timestamp_trigger BEFORE UPDATE ON public.published_catalog_items FOR EACH ROW EXECUTE FUNCTION public.rx_update_timestamp_trigger();


--
-- Name: storefront_cart_items rx_timestamp_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_timestamp_trigger BEFORE UPDATE ON public.storefront_cart_items FOR EACH ROW EXECUTE FUNCTION public.rx_update_timestamp_trigger();


--
-- Name: storefront_my_orders rx_timestamp_trigger; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER rx_timestamp_trigger BEFORE UPDATE ON public.storefront_my_orders FOR EACH ROW EXECUTE FUNCTION public.rx_update_timestamp_trigger();


--
-- Name: rx_branch update_rx_branch_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER update_rx_branch_updated_at BEFORE UPDATE ON public.rx_branch FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: rx_change update_rx_change_updated_at; Type: TRIGGER; Schema: public; Owner: postgres
--

CREATE TRIGGER update_rx_change_updated_at BEFORE UPDATE ON public.rx_change FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


--
-- Name: invitations admin_invitations_decline_usable; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER admin_invitations_decline_usable BEFORE UPDATE OF state ON rx_team.invitations FOR EACH ROW WHEN (((old.state = 'pending'::text) AND (new.state = 'declined'::text))) EXECUTE FUNCTION admin_private.invitation_decline_usable();


--
-- Name: invitations admin_invitations_events; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER admin_invitations_events AFTER INSERT OR UPDATE ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION admin_private.invitation_events();


--
-- Name: invitations admin_invitations_order; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER admin_invitations_order BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION admin_private.invitation_order();


--
-- Name: members admin_members_events; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER admin_members_events AFTER UPDATE ON rx_team.members FOR EACH ROW WHEN ((old.generation IS DISTINCT FROM new.generation)) EXECUTE FUNCTION admin_private.member_events();


--
-- Name: members admin_members_leave_verified; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER admin_members_leave_verified BEFORE UPDATE OF active ON rx_team.members FOR EACH ROW WHEN ((old.active AND (NOT new.active))) EXECUTE FUNCTION admin_private.member_leave_verified();


--
-- Name: invitations invitations_permission_sets; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER invitations_permission_sets BEFORE INSERT OR UPDATE OF permissions ON rx_team.invitations FOR EACH ROW EXECUTE FUNCTION rx_team.invitation_permissions_allowed();


--
-- Name: members members_broadcast; Type: TRIGGER; Schema: rx_team; Owner: postgres
--

CREATE TRIGGER members_broadcast AFTER INSERT OR DELETE OR UPDATE OF permissions, active ON rx_team.members FOR EACH ROW EXECUTE FUNCTION rx_team.members_changed();


--
-- Name: audit_archive audit_archive_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.audit_archive
    ADD CONSTRAINT audit_archive_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: candidates candidates_team_id_app_id_pr_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.candidates
    ADD CONSTRAINT candidates_team_id_app_id_pr_id_fkey FOREIGN KEY (team_id, app_id, pr_id) REFERENCES admin_private.prs(team_id, app_id, id);


--
-- Name: comments comments_team_id_app_id_thread_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.comments
    ADD CONSTRAINT comments_team_id_app_id_thread_id_fkey FOREIGN KEY (team_id, app_id, thread_id) REFERENCES admin_private.threads(team_id, app_id, id);


--
-- Name: commit_changes commit_changes_team_id_app_id_commit_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.commit_changes
    ADD CONSTRAINT commit_changes_team_id_app_id_commit_id_fkey FOREIGN KEY (team_id, app_id, commit_id) REFERENCES admin_private.commits(team_id, app_id, id);


--
-- Name: commits commits_first_parent_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.commits
    ADD CONSTRAINT commits_first_parent_fkey FOREIGN KEY (team_id, app_id, first_parent) REFERENCES admin_private.commits(team_id, app_id, id);


--
-- Name: commits commits_merge_parent_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.commits
    ADD CONSTRAINT commits_merge_parent_fkey FOREIGN KEY (team_id, app_id, merge_parent) REFERENCES admin_private.commits(team_id, app_id, id);


--
-- Name: commits commits_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.commits
    ADD CONSTRAINT commits_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: member_usage member_usage_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.member_usage
    ADD CONSTRAINT member_usage_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: notifications notifications_team_id_app_id_pr_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.notifications
    ADD CONSTRAINT notifications_team_id_app_id_pr_id_fkey FOREIGN KEY (team_id, app_id, pr_id) REFERENCES admin_private.prs(team_id, app_id, id);


--
-- Name: operations operations_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.operations
    ADD CONSTRAINT operations_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: policies policies_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.policies
    ADD CONSTRAINT policies_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: prs prs_team_id_app_id_task_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.prs
    ADD CONSTRAINT prs_team_id_app_id_task_id_fkey FOREIGN KEY (team_id, app_id, task_id) REFERENCES admin_private.tasks(team_id, app_id, id);


--
-- Name: record_keys record_keys_team_id_app_id_record_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.record_keys
    ADD CONSTRAINT record_keys_team_id_app_id_record_id_fkey FOREIGN KEY (team_id, app_id, record_id) REFERENCES public.shared_records(team_id, app_id, record_id) ON DELETE CASCADE;


--
-- Name: refs refs_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.refs
    ADD CONSTRAINT refs_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: refs refs_team_id_app_id_head_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.refs
    ADD CONSTRAINT refs_team_id_app_id_head_fkey FOREIGN KEY (team_id, app_id, head) REFERENCES admin_private.commits(team_id, app_id, id);


--
-- Name: reviews reviews_team_id_app_id_pr_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.reviews
    ADD CONSTRAINT reviews_team_id_app_id_pr_id_fkey FOREIGN KEY (team_id, app_id, pr_id) REFERENCES admin_private.prs(team_id, app_id, id);


--
-- Name: schemas schemas_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.schemas
    ADD CONSTRAINT schemas_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: task_comparisons task_comparisons_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.task_comparisons
    ADD CONSTRAINT task_comparisons_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: task_states task_states_team_id_app_id_task_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.task_states
    ADD CONSTRAINT task_states_team_id_app_id_task_id_fkey FOREIGN KEY (team_id, app_id, task_id) REFERENCES admin_private.tasks(team_id, app_id, id) ON DELETE CASCADE;


--
-- Name: tasks tasks_origin_base_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.tasks
    ADD CONSTRAINT tasks_origin_base_fkey FOREIGN KEY (team_id, app_id, origin_base) REFERENCES admin_private.commits(team_id, app_id, id);


--
-- Name: tasks tasks_succeeded_from_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.tasks
    ADD CONSTRAINT tasks_succeeded_from_fkey FOREIGN KEY (team_id, app_id, succeeded_from) REFERENCES admin_private.tasks(team_id, app_id, id);


--
-- Name: tasks tasks_team_id_app_id_base_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.tasks
    ADD CONSTRAINT tasks_team_id_app_id_base_fkey FOREIGN KEY (team_id, app_id, base) REFERENCES admin_private.commits(team_id, app_id, id);


--
-- Name: tasks tasks_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.tasks
    ADD CONSTRAINT tasks_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: tasks tasks_team_id_app_id_origin_task_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.tasks
    ADD CONSTRAINT tasks_team_id_app_id_origin_task_id_fkey FOREIGN KEY (team_id, app_id, origin_task_id) REFERENCES admin_private.tasks(team_id, app_id, id);


--
-- Name: threads threads_team_id_app_id_pr_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.threads
    ADD CONSTRAINT threads_team_id_app_id_pr_id_fkey FOREIGN KEY (team_id, app_id, pr_id) REFERENCES admin_private.prs(team_id, app_id, id);


--
-- Name: workspaces workspaces_team_fk; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.workspaces
    ADD CONSTRAINT workspaces_team_fk FOREIGN KEY (team_id) REFERENCES rx_team.teams(team_id);


--
-- Name: admin_audit admin_audit_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_audit
    ADD CONSTRAINT admin_audit_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: admin_changes admin_changes_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_changes
    ADD CONSTRAINT admin_changes_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: admin_order_items admin_order_items_order_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_order_items
    ADD CONSTRAINT admin_order_items_order_fkey FOREIGN KEY ("teamId", "appId", "orderId") REFERENCES public.admin_orders("teamId", "appId", id) ON DELETE CASCADE;


--
-- Name: admin_orders admin_orders_workspace_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_orders
    ADD CONSTRAINT admin_orders_workspace_fkey FOREIGN KEY ("teamId", "appId") REFERENCES admin_private.workspaces(team_id, app_id) ON DELETE CASCADE;


--
-- Name: admin_shared admin_shared_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_shared
    ADD CONSTRAINT admin_shared_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: admin_workspace_versions admin_workspace_versions_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.admin_workspace_versions
    ADD CONSTRAINT admin_workspace_versions_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: shared_records shared_records_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shared_records
    ADD CONSTRAINT shared_records_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: candidates candidates_team_id_app_id_pull_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.candidates
    ADD CONSTRAINT candidates_team_id_app_id_pull_id_fkey FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls(team_id, app_id, pull_id);


--
-- Name: commit_changes commit_changes_team_id_app_id_commit_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.commit_changes
    ADD CONSTRAINT commit_changes_team_id_app_id_commit_id_fkey FOREIGN KEY (team_id, app_id, commit_id) REFERENCES rx_team.commits(team_id, app_id, commit_id);


--
-- Name: commits commits_team_id_app_id_first_parent_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.commits
    ADD CONSTRAINT commits_team_id_app_id_first_parent_fkey FOREIGN KEY (team_id, app_id, first_parent) REFERENCES rx_team.commits(team_id, app_id, commit_id);


--
-- Name: commits commits_team_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.commits
    ADD CONSTRAINT commits_team_id_fkey FOREIGN KEY (team_id) REFERENCES rx_team.teams(team_id);


--
-- Name: invitations invitations_team_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.invitations
    ADD CONSTRAINT invitations_team_id_fkey FOREIGN KEY (team_id) REFERENCES rx_team.teams(team_id);


--
-- Name: pulls pulls_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.pulls
    ADD CONSTRAINT pulls_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches(team_id, app_id);


--
-- Name: records records_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.records
    ADD CONSTRAINT records_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches(team_id, app_id);


--
-- Name: refs refs_team_id_app_id_head_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.refs
    ADD CONSTRAINT refs_team_id_app_id_head_fkey FOREIGN KEY (team_id, app_id, head) REFERENCES rx_team.commits(team_id, app_id, commit_id);


--
-- Name: reviews reviews_team_id_app_id_pull_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.reviews
    ADD CONSTRAINT reviews_team_id_app_id_pull_id_fkey FOREIGN KEY (team_id, app_id, pull_id) REFERENCES rx_team.pulls(team_id, app_id, pull_id);


--
-- Name: schema_versions schema_versions_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.schema_versions
    ADD CONSTRAINT schema_versions_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES rx_team.workbenches(team_id, app_id);


--
-- Name: trunk_commits trunk_commits_team_id_app_id_commit_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.trunk_commits
    ADD CONSTRAINT trunk_commits_team_id_app_id_commit_id_fkey FOREIGN KEY (team_id, app_id, commit_id) REFERENCES rx_team.commits(team_id, app_id, commit_id);


--
-- Name: workbenches workbenches_team_id_fkey; Type: FK CONSTRAINT; Schema: rx_team; Owner: postgres
--

ALTER TABLE ONLY rx_team.workbenches
    ADD CONSTRAINT workbenches_team_id_fkey FOREIGN KEY (team_id) REFERENCES rx_team.teams(team_id);


--
-- Name: candidates admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.candidates TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: comments admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.comments TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: commit_changes admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.commit_changes TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: commits admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.commits TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: member_usage admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.member_usage TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: notifications admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.notifications TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: operations admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.operations TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: policies admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.policies TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: prs admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.prs TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: record_keys admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.record_keys TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: refs admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.refs TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: reviews admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.reviews TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: schemas admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.schemas TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: task_comparisons admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.task_comparisons TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: task_states admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.task_states TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: tasks admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.tasks TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: threads admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.threads TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: workspaces admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.workspaces TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: audit_archive; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.audit_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: candidates; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.candidates ENABLE ROW LEVEL SECURITY;

--
-- Name: cart_keys; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.cart_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: cart_limits; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.cart_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: cart_writes; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.cart_writes ENABLE ROW LEVEL SECURITY;

--
-- Name: checkout_limits; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.checkout_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: checkout_placements; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.checkout_placements ENABLE ROW LEVEL SECURITY;

--
-- Name: comments; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.comments ENABLE ROW LEVEL SECURITY;

--
-- Name: commit_changes; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.commit_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: commits; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.commits ENABLE ROW LEVEL SECURITY;

--
-- Name: member_usage; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.member_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: operations; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.operations ENABLE ROW LEVEL SECURITY;

--
-- Name: order_limits; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.order_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: order_receipts; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.order_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: policies; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.policies ENABLE ROW LEVEL SECURITY;

--
-- Name: prs; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.prs ENABLE ROW LEVEL SECURITY;

--
-- Name: record_keys; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.record_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: refs; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.refs ENABLE ROW LEVEL SECURITY;

--
-- Name: reviews; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: schemas; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.schemas ENABLE ROW LEVEL SECURITY;

--
-- Name: task_comparisons; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.task_comparisons ENABLE ROW LEVEL SECURITY;

--
-- Name: task_states; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.task_states ENABLE ROW LEVEL SECURITY;

--
-- Name: tasks; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.tasks ENABLE ROW LEVEL SECURITY;

--
-- Name: threads; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.threads ENABLE ROW LEVEL SECURITY;

--
-- Name: workspaces; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.workspaces ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_audit; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_audit ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_audit admin_audit_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_audit_read ON public.admin_audit FOR SELECT TO authenticated USING ((admin_private.can_read(team_id, app_id) AND (action <> ALL (ARRAY['subscribe'::text, 'read_notice'::text]))));


--
-- Name: admin_changes; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_changes admin_changes_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_changes_read ON public.admin_changes FOR SELECT TO authenticated USING (admin_private.can_read(team_id, app_id));


--
-- Name: admin_audit admin_collaboration_service; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON public.admin_audit TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: admin_changes admin_collaboration_service; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON public.admin_changes TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: admin_shared admin_collaboration_service; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON public.admin_shared TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: admin_workspace_versions admin_collaboration_service; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON public.admin_workspace_versions TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: shared_records admin_collaboration_service; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON public.shared_records TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: admin_order_items; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_order_items ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_order_items admin_order_items_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_order_items_read ON public.admin_order_items FOR SELECT TO authenticated USING ((rx_bucket = ANY (( SELECT public.rx_caller_buckets() AS rx_caller_buckets)::text[])));


--
-- Name: admin_orders; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_orders admin_orders_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_orders_read ON public.admin_orders FOR SELECT TO authenticated USING ((rx_bucket = ANY (( SELECT public.rx_caller_buckets() AS rx_caller_buckets)::text[])));


--
-- Name: admin_shared; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_shared ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_shared admin_shared_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_shared_read ON public.admin_shared FOR SELECT TO authenticated USING (admin_private.can_read(team_id, app_id));


--
-- Name: admin_workspace_versions; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.admin_workspace_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_workspace_versions admin_workspace_versions_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY admin_workspace_versions_read ON public.admin_workspace_versions FOR SELECT TO authenticated USING (admin_private.can_read(team_id, app_id));


--
-- Name: published_catalog_items; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.published_catalog_items ENABLE ROW LEVEL SECURITY;

--
-- Name: published_catalog_items published_catalog_items_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY published_catalog_items_read ON public.published_catalog_items FOR SELECT TO authenticated, anon USING (true);


--
-- Name: rx_backend; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.rx_backend ENABLE ROW LEVEL SECURITY;

--
-- Name: rx_backend rx_backend_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY rx_backend_read ON public.rx_backend FOR SELECT TO authenticated, anon USING (true);


--
-- Name: rx_branch; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.rx_branch ENABLE ROW LEVEL SECURITY;

--
-- Name: rx_branch_owner; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.rx_branch_owner ENABLE ROW LEVEL SECURITY;

--
-- Name: rx_branch rx_branch_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY rx_branch_read ON public.rx_branch FOR SELECT TO authenticated USING (true);


--
-- Name: rx_change; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.rx_change ENABLE ROW LEVEL SECURITY;

--
-- Name: rx_change_history; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.rx_change_history ENABLE ROW LEVEL SECURITY;

--
-- Name: rx_change rx_change_read_by_bucket; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY rx_change_read_by_bucket ON public.rx_change FOR SELECT TO authenticated, anon USING ((((auth.role() = 'authenticated'::text) AND (bucket IS NULL)) OR ((bucket IS NOT NULL) AND ((bucket)::text = ANY (public.rx_caller_buckets())))));


--
-- Name: shared_records; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.shared_records ENABLE ROW LEVEL SECURITY;

--
-- Name: shared_records shared_records_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY shared_records_read ON public.shared_records FOR SELECT TO authenticated USING (admin_private.can_read(team_id, app_id));


--
-- Name: storefront_cart_items; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.storefront_cart_items ENABLE ROW LEVEL SECURITY;

--
-- Name: storefront_cart_items storefront_cart_items_delete; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY storefront_cart_items_delete ON public.storefront_cart_items FOR DELETE TO authenticated USING ((rx_bucket = ANY (( SELECT public.rx_caller_scopes('edit'::text) AS rx_caller_scopes)::text[])));


--
-- Name: storefront_cart_items storefront_cart_items_insert; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY storefront_cart_items_insert ON public.storefront_cart_items FOR INSERT TO authenticated WITH CHECK (((rx_bucket = ANY (( SELECT public.rx_caller_scopes('edit'::text) AS rx_caller_scopes)::text[])) AND ("userId" = ( SELECT auth.uid() AS uid)) AND (("updatedBy")::text = (( SELECT auth.uid() AS uid))::text)));


--
-- Name: storefront_cart_items storefront_cart_items_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY storefront_cart_items_read ON public.storefront_cart_items FOR SELECT TO authenticated USING ((rx_bucket = ANY (( SELECT public.rx_caller_scopes('read'::text) AS rx_caller_scopes)::text[])));


--
-- Name: storefront_cart_items storefront_cart_items_update; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY storefront_cart_items_update ON public.storefront_cart_items FOR UPDATE TO authenticated USING ((rx_bucket = ANY (( SELECT public.rx_caller_scopes('edit'::text) AS rx_caller_scopes)::text[]))) WITH CHECK (((rx_bucket = ANY (( SELECT public.rx_caller_scopes('edit'::text) AS rx_caller_scopes)::text[])) AND ("userId" = ( SELECT auth.uid() AS uid)) AND (("updatedBy")::text = (( SELECT auth.uid() AS uid))::text)));


--
-- Name: storefront_my_orders; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.storefront_my_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: storefront_my_orders storefront_my_orders_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY storefront_my_orders_read ON public.storefront_my_orders FOR SELECT TO authenticated USING ((rx_bucket = ANY (( SELECT public.rx_caller_scopes('read'::text) AS rx_caller_scopes)::text[])));


--
-- Name: audit; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.audit ENABLE ROW LEVEL SECURITY;

--
-- Name: audit audit_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY audit_commands ON rx_team.audit TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: candidates; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.candidates ENABLE ROW LEVEL SECURITY;

--
-- Name: candidates candidates_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY candidates_commands ON rx_team.candidates TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: commit_changes; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.commit_changes ENABLE ROW LEVEL SECURITY;

--
-- Name: commit_changes commit_changes_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY commit_changes_commands ON rx_team.commit_changes TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: commit_operations; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.commit_operations ENABLE ROW LEVEL SECURITY;

--
-- Name: commit_operations commit_operations_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY commit_operations_commands ON rx_team.commit_operations TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: commits; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.commits ENABLE ROW LEVEL SECURITY;

--
-- Name: commits commits_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY commits_commands ON rx_team.commits TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: invitations; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.invitations ENABLE ROW LEVEL SECURITY;

--
-- Name: members; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.members ENABLE ROW LEVEL SECURITY;

--
-- Name: pull_operations; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.pull_operations ENABLE ROW LEVEL SECURITY;

--
-- Name: pull_operations pull_operations_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY pull_operations_commands ON rx_team.pull_operations TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: pulls; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.pulls ENABLE ROW LEVEL SECURITY;

--
-- Name: pulls pulls_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY pulls_commands ON rx_team.pulls TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: records; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.records ENABLE ROW LEVEL SECURITY;

--
-- Name: records records_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY records_commands ON rx_team.records TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: refs; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.refs ENABLE ROW LEVEL SECURITY;

--
-- Name: refs refs_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY refs_commands ON rx_team.refs TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: reviews; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: reviews reviews_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY reviews_commands ON rx_team.reviews TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: schema_versions; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.schema_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: schema_versions schema_versions_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY schema_versions_commands ON rx_team.schema_versions TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: teams; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.teams ENABLE ROW LEVEL SECURITY;

--
-- Name: trunk_commits; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.trunk_commits ENABLE ROW LEVEL SECURITY;

--
-- Name: trunk_commits trunk_commits_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY trunk_commits_commands ON rx_team.trunk_commits TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: workbenches; Type: ROW SECURITY; Schema: rx_team; Owner: postgres
--

ALTER TABLE rx_team.workbenches ENABLE ROW LEVEL SECURITY;

--
-- Name: workbenches workbenches_commands; Type: POLICY; Schema: rx_team; Owner: postgres
--

CREATE POLICY workbenches_commands ON rx_team.workbenches TO rx_team_commands USING (true) WITH CHECK (true);


--
-- Name: SCHEMA admin_private; Type: ACL; Schema: -; Owner: postgres
--

GRANT USAGE ON SCHEMA admin_private TO authenticated;
GRANT USAGE ON SCHEMA admin_private TO admin_collaboration;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: pg_database_owner
--

GRANT USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: SCHEMA rx_team; Type: ACL; Schema: -; Owner: postgres
--

GRANT USAGE ON SCHEMA rx_team TO rx_team_commands;


--
-- Name: FUNCTION archive_audit(p_older_than interval, p_keep_latest integer, p_batch integer); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.archive_audit(p_older_than interval, p_keep_latest integer, p_batch integer) FROM PUBLIC;


--
-- Name: FUNCTION backfill_mainline(p_team_id text, p_app_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.backfill_mainline(p_team_id text, p_app_id text) FROM PUBLIC;


--
-- Name: FUNCTION broadcast(payload jsonb, event text, topic text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.broadcast(payload jsonb, event text, topic text) FROM PUBLIC;
GRANT ALL ON FUNCTION admin_private.broadcast(payload jsonb, event text, topic text) TO admin_collaboration;


--
-- Name: FUNCTION caller_verified(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.caller_verified() FROM PUBLIC;
GRANT ALL ON FUNCTION admin_private.caller_verified() TO authenticated;


--
-- Name: FUNCTION can_manage(wanted_team text, wanted_app text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.can_manage(wanted_team text, wanted_app text) FROM PUBLIC;
GRANT ALL ON FUNCTION admin_private.can_manage(wanted_team text, wanted_app text) TO authenticated;


--
-- Name: FUNCTION can_read(wanted_team text, wanted_app text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.can_read(wanted_team text, wanted_app text) FROM PUBLIC;
GRANT ALL ON FUNCTION admin_private.can_read(wanted_team text, wanted_app text) TO authenticated;


--
-- Name: FUNCTION can_read_topic(wanted_topic text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.can_read_topic(wanted_topic text) FROM PUBLIC;
GRANT ALL ON FUNCTION admin_private.can_read_topic(wanted_topic text) TO authenticated;


--
-- Name: FUNCTION canonical_uuid(p_value text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.canonical_uuid(p_value text) FROM PUBLIC;


--
-- Name: FUNCTION check_cart_quantity(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.check_cart_quantity() FROM PUBLIC;


--
-- Name: FUNCTION check_catalog_item(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.check_catalog_item() FROM PUBLIC;


--
-- Name: FUNCTION checkout_prior(p_id uuid, p_user uuid); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.checkout_prior(p_id uuid, p_user uuid) FROM PUBLIC;


--
-- Name: TABLE published_catalog_items; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.published_catalog_items TO service_role;
GRANT SELECT ON TABLE public.published_catalog_items TO anon;
GRANT SELECT ON TABLE public.published_catalog_items TO authenticated;


--
-- Name: FUNCTION checkout_product(p_item jsonb); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.checkout_product(p_item jsonb) FROM PUBLIC;


--
-- Name: FUNCTION checkout_reject(p_reason text, p_message text, p_product text, p_limit integer); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.checkout_reject(p_reason text, p_message text, p_product text, p_limit integer) FROM PUBLIC;


--
-- Name: FUNCTION count_cart_delete(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.count_cart_delete() FROM PUBLIC;


--
-- Name: FUNCTION count_cart_write(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.count_cart_write() FROM PUBLIC;


--
-- Name: FUNCTION deployed_workspace(OUT team_id text, OUT app_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.deployed_workspace(OUT team_id text, OUT app_id text) FROM PUBLIC;


--
-- Name: FUNCTION ensure_index(p_index text, p_definition text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.ensure_index(p_index text, p_definition text) FROM PUBLIC;


--
-- Name: FUNCTION ensure_read_policy(p_table regclass, p_policy text, p_using text, p_deparsed text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.ensure_read_policy(p_table regclass, p_policy text, p_using text, p_deparsed text) FROM PUBLIC;


--
-- Name: FUNCTION ensure_row_security(p_table regclass); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.ensure_row_security(p_table regclass) FROM PUBLIC;


--
-- Name: FUNCTION ensure_sync_registration(p_table text, p_entity text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.ensure_sync_registration(p_table text, p_entity text) FROM PUBLIC;


--
-- Name: FUNCTION guard_projection(p_view regclass); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.guard_projection(p_view regclass) FROM PUBLIC;


--
-- Name: FUNCTION guard_pushed_log(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.guard_pushed_log() FROM PUBLIC;


--
-- Name: FUNCTION invitation_decline_usable(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.invitation_decline_usable() FROM PUBLIC;


--
-- Name: FUNCTION invitation_events(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.invitation_events() FROM PUBLIC;


--
-- Name: FUNCTION invitation_order(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.invitation_order() FROM PUBLIC;


--
-- Name: FUNCTION lock_members(p_team_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.lock_members(p_team_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION admin_private.lock_members(p_team_id text) TO admin_collaboration;


--
-- Name: FUNCTION mask_email(p_email text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.mask_email(p_email text) FROM PUBLIC;


--
-- Name: FUNCTION member_email(p_team_id text, p_user_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.member_email(p_team_id text, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION member_events(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.member_events() FROM PUBLIC;


--
-- Name: FUNCTION member_leave_verified(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.member_leave_verified() FROM PUBLIC;


--
-- Name: FUNCTION my_order_in_sync(p_order_id uuid); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.my_order_in_sync(p_order_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION my_order_items(p_order_id uuid); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.my_order_items(p_order_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION number_mainline(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.number_mainline() FROM PUBLIC;


--
-- Name: FUNCTION order_apply(p_command jsonb, p_user text, p_permissions text[]); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.order_apply(p_command jsonb, p_user text, p_permissions text[]) FROM PUBLIC;


--
-- Name: FUNCTION order_changed(p_order_id uuid); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.order_changed(p_order_id uuid) FROM PUBLIC;


--
-- Name: FUNCTION order_check_amount(p_fields jsonb); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.order_check_amount(p_fields jsonb) FROM PUBLIC;


--
-- Name: FUNCTION order_check_items(p_items jsonb); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.order_check_items(p_items jsonb) FROM PUBLIC;


--
-- Name: FUNCTION order_reject(p_reason text, p_message text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.order_reject(p_reason text, p_message text) FROM PUBLIC;


--
-- Name: FUNCTION order_workspace_immutable(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.order_workspace_immutable() FROM PUBLIC;


--
-- Name: FUNCTION owned_work(p_team_id text, p_app_id text, p_user_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.owned_work(p_team_id text, p_app_id text, p_user_id text) FROM PUBLIC;


--
-- Name: FUNCTION publish_catalog_item(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.publish_catalog_item() FROM PUBLIC;


--
-- Name: FUNCTION publish_team_event(p_team_id text, p_app_id text, p_actor text, p_action text, p_details jsonb, p_notices jsonb, p_revoked text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.publish_team_event(p_team_id text, p_app_id text, p_actor text, p_action text, p_details jsonb, p_notices jsonb, p_revoked text) FROM PUBLIC;


--
-- Name: FUNCTION reject_branch_log(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.reject_branch_log() FROM PUBLIC;


--
-- Name: FUNCTION reject_projection_write(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.reject_projection_write() FROM PUBLIC;


--
-- Name: FUNCTION repair_sync_registration(p_table text, p_entity text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.repair_sync_registration(p_table text, p_entity text) FROM PUBLIC;


--
-- Name: FUNCTION role_of(p_permissions text[]); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.role_of(p_permissions text[]) FROM PUBLIC;


--
-- Name: FUNCTION storefront_caller(p_initiator text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.storefront_caller(p_initiator text) FROM PUBLIC;


--
-- Name: FUNCTION tally_cart_write(p_user uuid); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.tally_cart_write(p_user uuid) FROM PUBLIC;


--
-- Name: FUNCTION task_state_on_insert(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.task_state_on_insert() FROM PUBLIC;


--
-- Name: FUNCTION task_state_past_owner(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.task_state_past_owner() FROM PUBLIC;


--
-- Name: FUNCTION team_cleanup(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.team_cleanup() FROM PUBLIC;


--
-- Name: FUNCTION team_managers(p_team_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.team_managers(p_team_id text) FROM PUBLIC;


--
-- Name: FUNCTION team_operation(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.team_operation() FROM PUBLIC;


--
-- Name: FUNCTION team_workspaces(p_team_id text); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.team_workspaces(p_team_id text) FROM PUBLIC;


--
-- Name: FUNCTION unguarded_projections(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.unguarded_projections() FROM PUBLIC;


--
-- Name: FUNCTION unverified_read_paths(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.unverified_read_paths() FROM PUBLIC;


--
-- Name: FUNCTION admin_audit_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text, p_thread_id text, p_actions text[], p_actor_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_audit_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text, p_thread_id text, p_actions text[], p_actor_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_audit_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text, p_thread_id text, p_actions text[], p_actor_id text) TO service_role;
GRANT ALL ON FUNCTION public.admin_audit_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_pr_id text, p_thread_id text, p_actions text[], p_actor_id text) TO authenticated;


--
-- Name: FUNCTION admin_branch_overview(p_team_id text, p_app_id text, p_task_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_branch_overview(p_team_id text, p_app_id text, p_task_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_branch_overview(p_team_id text, p_app_id text, p_task_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.admin_branch_overview(p_team_id text, p_app_id text, p_task_ids text[]) TO service_role;


--
-- Name: FUNCTION admin_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.admin_commit_change_counts(p_team_id text, p_app_id text, p_commit_ids text[]) TO service_role;


--
-- Name: FUNCTION admin_commit_changes(p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_commit_changes(p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_commit_changes(p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.admin_commit_changes(p_team_id text, p_app_id text, p_commit_ids text[], p_record_ids text[]) TO service_role;


--
-- Name: FUNCTION admin_commit_exchange(p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_commit_exchange(p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_commit_exchange(p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_commit_exchange(p_team_id text, p_app_id text, p_ref text, p_known text[], p_limit integer) TO service_role;


--
-- Name: FUNCTION admin_commit_history(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_commit_history(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_commit_history(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_commit_history(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) TO service_role;


--
-- Name: FUNCTION admin_commit_lineage(p_team_id text, p_app_id text, p_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_commit_lineage(p_team_id text, p_app_id text, p_id text) TO service_role;


--
-- Name: FUNCTION admin_commit_path_page(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_commit_path_page(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_commit_path_page(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_commit_path_page(p_team_id text, p_app_id text, p_from text, p_until text, p_limit integer) TO service_role;


--
-- Name: FUNCTION admin_invitation_preview(p_team_id text, p_invitation_id text, p_token_hash text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_invitation_preview(p_team_id text, p_invitation_id text, p_token_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_invitation_preview(p_team_id text, p_invitation_id text, p_token_hash text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_invitation_preview(p_team_id text, p_invitation_id text, p_token_hash text) TO service_role;


--
-- Name: FUNCTION admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) TO service_role;


--
-- Name: FUNCTION admin_order_command(p_command jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_order_command(p_command jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_order_command(p_command jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.admin_order_command(p_command jsonb) TO service_role;


--
-- Name: FUNCTION admin_order_emails(p_team text, p_app text, p_orders uuid[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[]) TO authenticated;
GRANT ALL ON FUNCTION public.admin_order_emails(p_team text, p_app text, p_orders uuid[]) TO service_role;


--
-- Name: FUNCTION admin_pr_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_pr_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_pr_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_pr_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text) TO service_role;


--
-- Name: FUNCTION admin_review_inbox(p_team_id text, p_app_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text) TO service_role;


--
-- Name: FUNCTION admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.admin_shared_records(p_team_id text, p_app_id text, p_record_ids text[]) TO service_role;


--
-- Name: FUNCTION admin_task_page(p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_task_page(p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_task_page(p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_task_page(p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer) TO service_role;


--
-- Name: FUNCTION rx_assert_push_integrity(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_assert_push_integrity(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_assert_push_integrity(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_assert_push_integrity(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb) TO service_role;


--
-- Name: FUNCTION rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]) TO authenticated;
GRANT ALL ON FUNCTION public.rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]) TO service_role;
GRANT ALL ON FUNCTION public.rx_assert_snapshot_filter_columns(p_filter jsonb, p_columns text[]) TO anon;


--
-- Name: FUNCTION rx_backend_id(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_backend_id() TO anon;
GRANT ALL ON FUNCTION public.rx_backend_id() TO authenticated;
GRANT ALL ON FUNCTION public.rx_backend_id() TO service_role;


--
-- Name: FUNCTION rx_batch_delete(p_table text, p_schema text, p_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_batch_delete(p_table text, p_schema text, p_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_batch_delete(p_table text, p_schema text, p_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.rx_batch_delete(p_table text, p_schema text, p_ids text[]) TO service_role;


--
-- Name: FUNCTION rx_batch_update(p_table text, p_schema text, p_data jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_batch_update(p_table text, p_schema text, p_data jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_batch_update(p_table text, p_schema text, p_data jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_batch_update(p_table text, p_schema text, p_data jsonb) TO service_role;


--
-- Name: FUNCTION rx_batch_update_rows(p_table text, p_schema text, p_data jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_batch_update_rows(p_table text, p_schema text, p_data jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_batch_update_rows(p_table text, p_schema text, p_data jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_batch_update_rows(p_table text, p_schema text, p_data jsonb) TO service_role;


--
-- Name: FUNCTION rx_batch_upsert(p_table text, p_schema text, p_data jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_batch_upsert(p_table text, p_schema text, p_data jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_batch_upsert(p_table text, p_schema text, p_data jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_batch_upsert(p_table text, p_schema text, p_data jsonb) TO service_role;


--
-- Name: FUNCTION rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[]) TO service_role;
GRANT ALL ON FUNCTION public.rx_bucket_snapshot_point(p_namespace text, p_entity text, p_bucket text, p_branch_ids text[]) TO anon;


--
-- Name: FUNCTION rx_caller_buckets(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_caller_buckets() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_caller_buckets() TO authenticated;
GRANT ALL ON FUNCTION public.rx_caller_buckets() TO service_role;
GRANT ALL ON FUNCTION public.rx_caller_buckets() TO anon;


--
-- Name: FUNCTION rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_caller_can_edit(p_namespace text, p_entity text, p_row jsonb) TO service_role;


--
-- Name: FUNCTION rx_caller_can_edit_default(p_namespace text, p_entity text, p_row jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_caller_can_edit_default(p_namespace text, p_entity text, p_row jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_caller_can_edit_default(p_namespace text, p_entity text, p_row jsonb) TO service_role;


--
-- Name: FUNCTION rx_caller_grants(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_caller_grants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_caller_grants() TO authenticated;
GRANT ALL ON FUNCTION public.rx_caller_grants() TO service_role;


--
-- Name: FUNCTION rx_caller_scopes(p_permission text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_caller_scopes(p_permission text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_caller_scopes(p_permission text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_caller_scopes(p_permission text) TO service_role;
GRANT ALL ON FUNCTION public.rx_caller_scopes(p_permission text) TO anon;


--
-- Name: FUNCTION rx_change_broadcast(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_change_broadcast() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_change_broadcast() TO service_role;


--
-- Name: FUNCTION rx_change_serialize_append(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_change_serialize_append() TO anon;
GRANT ALL ON FUNCTION public.rx_change_serialize_append() TO authenticated;
GRANT ALL ON FUNCTION public.rx_change_serialize_append() TO service_role;


--
-- Name: FUNCTION rx_check_rls(p_tables jsonb); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_check_rls(p_tables jsonb) TO anon;
GRANT ALL ON FUNCTION public.rx_check_rls(p_tables jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_check_rls(p_tables jsonb) TO service_role;


--
-- Name: FUNCTION rx_claim_branch(p_branch_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_claim_branch(p_branch_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_claim_branch(p_branch_id text) TO service_role;


--
-- Name: FUNCTION rx_enable_sync_for_branch(p_branches jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_enable_sync_for_branch(p_branches jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_enable_sync_for_branch(p_branches jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_enable_sync_for_branch(p_branches jsonb) TO service_role;


--
-- Name: FUNCTION rx_enable_sync_for_table(p_table_name text, p_namespace text, p_entity_name text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_enable_sync_for_table(p_table_name text, p_namespace text, p_entity_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_enable_sync_for_table(p_table_name text, p_namespace text, p_entity_name text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_enable_sync_for_table(p_table_name text, p_namespace text, p_entity_name text) TO service_role;


--
-- Name: FUNCTION rx_entity_history(p_namespace text, p_entity text, p_entity_id text, p_after_id bigint, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_entity_history(p_namespace text, p_entity text, p_entity_id text, p_after_id bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_entity_history(p_namespace text, p_entity text, p_entity_id text, p_after_id bigint, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_entity_history(p_namespace text, p_entity text, p_entity_id text, p_after_id bigint, p_limit integer) TO service_role;


--
-- Name: FUNCTION rx_entity_sync_info(p_namespace text, p_entity text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_entity_sync_info(p_namespace text, p_entity text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_entity_sync_info(p_namespace text, p_entity text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_entity_sync_info(p_namespace text, p_entity text) TO service_role;
GRANT ALL ON FUNCTION public.rx_entity_sync_info(p_namespace text, p_entity text) TO anon;


--
-- Name: FUNCTION rx_entity_sync_infos(p_entities jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_entity_sync_infos(p_entities jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_entity_sync_infos(p_entities jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_entity_sync_infos(p_entities jsonb) TO service_role;
GRANT ALL ON FUNCTION public.rx_entity_sync_infos(p_entities jsonb) TO anon;


--
-- Name: FUNCTION rx_execute_batch_update(p_table text, p_schema text, p_data jsonb, p_return_rows boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_execute_batch_update(p_table text, p_schema text, p_data jsonb, p_return_rows boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_execute_batch_update(p_table text, p_schema text, p_data jsonb, p_return_rows boolean) TO authenticated;
GRANT ALL ON FUNCTION public.rx_execute_batch_update(p_table text, p_schema text, p_data jsonb, p_return_rows boolean) TO service_role;


--
-- Name: FUNCTION rx_existing_ids(p_table text, p_schema text, p_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_existing_ids(p_table text, p_schema text, p_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_existing_ids(p_table text, p_schema text, p_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.rx_existing_ids(p_table text, p_schema text, p_ids text[]) TO service_role;


--
-- Name: FUNCTION rx_id_array_type(p_table text, p_schema text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_id_array_type(p_table text, p_schema text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_id_array_type(p_table text, p_schema text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_id_array_type(p_table text, p_schema text) TO service_role;


--
-- Name: FUNCTION rx_insert_changes(p_changes jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_insert_changes(p_changes jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_insert_changes(p_changes jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_insert_changes(p_changes jsonb) TO service_role;


--
-- Name: FUNCTION rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb) TO service_role;
GRANT ALL ON FUNCTION public.rx_jsonb_matches_filter(p_document jsonb, p_filter jsonb) TO anon;


--
-- Name: FUNCTION rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb) TO service_role;
GRANT ALL ON FUNCTION public.rx_jsonb_matches_rule(p_document jsonb, p_rule jsonb) TO anon;


--
-- Name: FUNCTION rx_jsonb_pick(p_value jsonb, p_keys text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_jsonb_pick(p_value jsonb, p_keys text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_jsonb_pick(p_value jsonb, p_keys text[]) TO service_role;


--
-- Name: FUNCTION rx_log_change_trigger(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_log_change_trigger() TO anon;
GRANT ALL ON FUNCTION public.rx_log_change_trigger() TO authenticated;
GRANT ALL ON FUNCTION public.rx_log_change_trigger() TO service_role;


--
-- Name: FUNCTION rx_mutations(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb, p_receipts boolean, p_deferred_columns jsonb, p_backend_id uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb, p_receipts boolean, p_deferred_columns jsonb, p_backend_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb, p_receipts boolean, p_deferred_columns jsonb, p_backend_id uuid) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations(p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_skip_sync boolean, p_updates jsonb, p_receipts boolean, p_deferred_columns jsonb, p_backend_id uuid) TO service_role;


--
-- Name: FUNCTION rx_mutations_apply_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_apply_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_apply_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_apply_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) TO service_role;


--
-- Name: FUNCTION rx_mutations_apply_groups(p_groups jsonb, p_entities jsonb, p_ops text[], p_skip_sync boolean, p_receipts boolean, p_deferred jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_apply_groups(p_groups jsonb, p_entities jsonb, p_ops text[], p_skip_sync boolean, p_receipts boolean, p_deferred jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_apply_groups(p_groups jsonb, p_entities jsonb, p_ops text[], p_skip_sync boolean, p_receipts boolean, p_deferred jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_apply_groups(p_groups jsonb, p_entities jsonb, p_ops text[], p_skip_sync boolean, p_receipts boolean, p_deferred jsonb) TO service_role;


--
-- Name: FUNCTION rx_mutations_deferred_columns(p_deferred_columns jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_deferred_columns(p_deferred_columns jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_deferred_columns(p_deferred_columns jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_deferred_columns(p_deferred_columns jsonb) TO service_role;


--
-- Name: FUNCTION rx_mutations_depends_on(p_schema text, p_table text, p_constraint text, p_item jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_depends_on(p_schema text, p_table text, p_constraint text, p_item jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_depends_on(p_schema text, p_table text, p_constraint text, p_item jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_depends_on(p_schema text, p_table text, p_constraint text, p_item jsonb) TO service_role;


--
-- Name: FUNCTION rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_fill_deferred(p_deferred jsonb, p_entities jsonb, p_receipts boolean) TO service_role;


--
-- Name: FUNCTION rx_mutations_reconcile(p_backend_id uuid, p_requests jsonb, p_limit integer, p_conditional boolean, p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_updates jsonb, p_deferred_columns jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_reconcile(p_backend_id uuid, p_requests jsonb, p_limit integer, p_conditional boolean, p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_updates jsonb, p_deferred_columns jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_reconcile(p_backend_id uuid, p_requests jsonb, p_limit integer, p_conditional boolean, p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_updates jsonb, p_deferred_columns jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_reconcile(p_backend_id uuid, p_requests jsonb, p_limit integer, p_conditional boolean, p_upserts jsonb, p_deletes jsonb, p_changes jsonb, p_updates jsonb, p_deferred_columns jsonb) TO service_role;


--
-- Name: FUNCTION rx_mutations_replay_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_mutations_replay_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_mutations_replay_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) TO authenticated;
GRANT ALL ON FUNCTION public.rx_mutations_replay_group(p_op text, p_schema text, p_table text, p_items jsonb, p_skip_sync boolean) TO service_role;


--
-- Name: FUNCTION rx_pending_change_counts(p_probes jsonb, p_branch_ids text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_pending_change_counts(p_probes jsonb, p_branch_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_pending_change_counts(p_probes jsonb, p_branch_ids text[]) TO authenticated;
GRANT ALL ON FUNCTION public.rx_pending_change_counts(p_probes jsonb, p_branch_ids text[]) TO service_role;
GRANT ALL ON FUNCTION public.rx_pending_change_counts(p_probes jsonb, p_branch_ids text[]) TO anon;


--
-- Name: TABLE rx_change; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,MAINTAIN ON TABLE public.rx_change TO authenticated;
GRANT ALL ON TABLE public.rx_change TO service_role;
GRANT SELECT ON TABLE public.rx_change TO anon;


--
-- Name: FUNCTION rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text, p_filter jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text, p_filter jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text, p_filter jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text, p_filter jsonb) TO service_role;
GRANT ALL ON FUNCTION public.rx_pull_bucket_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_bucket text, p_branch_id text, p_filter jsonb) TO anon;


--
-- Name: FUNCTION rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb, p_after_id text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb, p_after_id text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb, p_after_id text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb, p_after_id text, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.rx_pull_bucket_snapshot(p_namespace text, p_entity text, p_bucket text, p_filter jsonb, p_after_id text, p_limit integer) TO anon;


--
-- Name: FUNCTION rx_pull_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_branch_id text, p_filter jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_pull_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_branch_id text, p_filter jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_pull_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_branch_id text, p_filter jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.rx_pull_changes(p_since_id integer, p_limit integer, p_namespace text, p_entity text, p_branch_id text, p_filter jsonb) TO service_role;


--
-- Name: FUNCTION rx_record_change_history(p_change_id integer, p_namespace text, p_entity text, p_entity_id text, p_bucket text, p_type text, p_patch jsonb, p_inverse_patch jsonb, p_before jsonb, p_after jsonb, p_source text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_record_change_history(p_change_id integer, p_namespace text, p_entity text, p_entity_id text, p_bucket text, p_type text, p_patch jsonb, p_inverse_patch jsonb, p_before jsonb, p_after jsonb, p_source text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_record_change_history(p_change_id integer, p_namespace text, p_entity text, p_entity_id text, p_bucket text, p_type text, p_patch jsonb, p_inverse_patch jsonb, p_before jsonb, p_after jsonb, p_source text) TO service_role;


--
-- Name: FUNCTION rx_rotate_backend_id(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_rotate_backend_id() TO anon;
GRANT ALL ON FUNCTION public.rx_rotate_backend_id() TO authenticated;
GRANT ALL ON FUNCTION public.rx_rotate_backend_id() TO service_role;


--
-- Name: FUNCTION rx_selectable_columns(p_namespace text, p_table text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_selectable_columns(p_namespace text, p_table text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_selectable_columns(p_namespace text, p_table text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_selectable_columns(p_namespace text, p_table text) TO service_role;
GRANT ALL ON FUNCTION public.rx_selectable_columns(p_namespace text, p_table text) TO anon;


--
-- Name: FUNCTION rx_selectable_row_expression(p_columns text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_selectable_row_expression(p_columns text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_selectable_row_expression(p_columns text[]) TO authenticated;
GRANT ALL ON FUNCTION public.rx_selectable_row_expression(p_columns text[]) TO service_role;
GRANT ALL ON FUNCTION public.rx_selectable_row_expression(p_columns text[]) TO anon;


--
-- Name: FUNCTION rx_server_protocol(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_server_protocol() TO anon;
GRANT ALL ON FUNCTION public.rx_server_protocol() TO authenticated;
GRANT ALL ON FUNCTION public.rx_server_protocol() TO service_role;


--
-- Name: FUNCTION rx_server_version(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_server_version() TO anon;
GRANT ALL ON FUNCTION public.rx_server_version() TO authenticated;
GRANT ALL ON FUNCTION public.rx_server_version() TO service_role;


--
-- Name: FUNCTION rx_strip_bucket_change_payload(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_strip_bucket_change_payload() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_strip_bucket_change_payload() TO service_role;


--
-- Name: FUNCTION rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.rx_sync_exchange(p_backend_id uuid, p_requests jsonb, p_limit integer) TO anon;


--
-- Name: FUNCTION rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb) TO service_role;
GRANT ALL ON FUNCTION public.rx_team_broadcast(p_team_id text, p_event text, p_payload jsonb) TO rx_team_commands;


--
-- Name: FUNCTION rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_commit_page(p_team_id text, p_app_id text, p_ref text, p_after text, p_limit integer) TO service_role;


--
-- Name: FUNCTION rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_invitation_accept(p_team_id text, p_invitation_id text, p_token text) TO service_role;


--
-- Name: FUNCTION rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_invitation_decline(p_team_id text, p_invitation_id text, p_token text) TO service_role;


--
-- Name: FUNCTION rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_invitation_preview(p_team_id text, p_invitation_id text, p_token text) TO service_role;


--
-- Name: FUNCTION rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_invitation_revoke(p_team_id text, p_invitation_id text, p_expected_version integer) TO service_role;


--
-- Name: FUNCTION rx_team_invitations(p_team_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_invitations(p_team_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_invitations(p_team_id text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_invitations(p_team_id text) TO service_role;


--
-- Name: FUNCTION rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_invite(p_team_id text, p_invitation_id text, p_email text, p_permissions text[], p_expires_at bigint, p_expected_version integer) TO service_role;


--
-- Name: FUNCTION rx_team_leave(p_team_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_leave(p_team_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_leave(p_team_id text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_leave(p_team_id text) TO service_role;


--
-- Name: FUNCTION rx_team_members(p_team_id text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_members(p_team_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_members(p_team_id text) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_members(p_team_id text) TO service_role;


--
-- Name: FUNCTION rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer) TO authenticated;
GRANT ALL ON FUNCTION public.rx_team_set_permissions(p_team_id text, p_user_id text, p_permissions text[], p_expected_generation integer) TO service_role;


--
-- Name: FUNCTION rx_update_timestamp_trigger(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.rx_update_timestamp_trigger() TO anon;
GRANT ALL ON FUNCTION public.rx_update_timestamp_trigger() TO authenticated;
GRANT ALL ON FUNCTION public.rx_update_timestamp_trigger() TO service_role;


--
-- Name: FUNCTION storefront_cancel_order(p_command jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.storefront_cancel_order(p_command jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.storefront_cancel_order(p_command jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.storefront_cancel_order(p_command jsonb) TO service_role;


--
-- Name: FUNCTION storefront_cart_key(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.storefront_cart_key() FROM PUBLIC;
GRANT ALL ON FUNCTION public.storefront_cart_key() TO authenticated;
GRANT ALL ON FUNCTION public.storefront_cart_key() TO service_role;


--
-- Name: FUNCTION storefront_place_order(p_order jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.storefront_place_order(p_order jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.storefront_place_order(p_order jsonb) TO authenticated;
GRANT ALL ON FUNCTION public.storefront_place_order(p_order jsonb) TO service_role;


--
-- Name: FUNCTION update_updated_at_column(); Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON FUNCTION public.update_updated_at_column() TO anon;
GRANT ALL ON FUNCTION public.update_updated_at_column() TO authenticated;
GRANT ALL ON FUNCTION public.update_updated_at_column() TO service_role;


--
-- Name: FUNCTION commit_event(p_team_id text, p_ref text); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.commit_event(p_team_id text, p_ref text) FROM PUBLIC;
GRANT ALL ON FUNCTION rx_team.commit_event(p_team_id text, p_ref text) TO rx_team_commands;


--
-- Name: FUNCTION commit_records(p_team_id text, p_app_id text, p_ids text[]); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.commit_records(p_team_id text, p_app_id text, p_ids text[]) FROM PUBLIC;


--
-- Name: FUNCTION commit_writer(p_team_id text, p_user_id text); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.commit_writer(p_team_id text, p_user_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION rx_team.commit_writer(p_team_id text, p_user_id text) TO rx_team_commands;


--
-- Name: FUNCTION ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.ensure_team(p_team_id text, p_name text, p_admin_user_id text, p_admin_email text) FROM PUBLIC;


--
-- Name: FUNCTION invitation_permissions_allowed(); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.invitation_permissions_allowed() FROM PUBLIC;


--
-- Name: FUNCTION members_changed(); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.members_changed() FROM PUBLIC;


--
-- Name: FUNCTION pull_event(p_team_id text, p_kinds text[], p_ids text[]); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.pull_event(p_team_id text, p_kinds text[], p_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION rx_team.pull_event(p_team_id text, p_kinds text[], p_ids text[]) TO rx_team_commands;


--
-- Name: FUNCTION pull_lock(p_team_id text); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.pull_lock(p_team_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION rx_team.pull_lock(p_team_id text) TO rx_team_commands;


--
-- Name: FUNCTION pull_members(p_team_id text, p_user_ids text[]); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.pull_members(p_team_id text, p_user_ids text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION rx_team.pull_members(p_team_id text, p_user_ids text[]) TO rx_team_commands;


--
-- Name: FUNCTION send(p_team_id text, p_event text, p_payload jsonb); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.send(p_team_id text, p_event text, p_payload jsonb) FROM PUBLIC;


--
-- Name: FUNCTION set_member_rules(p_team_id text, p_last_admin_permissions text[], p_invitation_permission_sets jsonb); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.set_member_rules(p_team_id text, p_last_admin_permissions text[], p_invitation_permission_sets jsonb) FROM PUBLIC;


--
-- Name: FUNCTION trunk_page(p_team_id text, p_app_id text, p_head text, p_after text, p_limit integer); Type: ACL; Schema: rx_team; Owner: postgres
--

REVOKE ALL ON FUNCTION rx_team.trunk_page(p_team_id text, p_app_id text, p_head text, p_after text, p_limit integer) FROM PUBLIC;


--
-- Name: TABLE candidates; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.candidates TO admin_collaboration;


--
-- Name: TABLE comments; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.comments TO admin_collaboration;


--
-- Name: TABLE commit_changes; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.commit_changes TO admin_collaboration;


--
-- Name: TABLE commits; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.commits TO admin_collaboration;


--
-- Name: TABLE member_usage; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.member_usage TO admin_collaboration;


--
-- Name: COLUMN workspaces.team_id; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(team_id) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.app_id; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(app_id) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.name; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(name) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.initial_admin_id; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(initial_admin_id) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.schema_version; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(schema_version),UPDATE(schema_version) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.policy_version; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(policy_version),UPDATE(policy_version) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.quota_versions; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(quota_versions) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: COLUMN workspaces.quota_storage; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT(quota_storage) ON TABLE admin_private.workspaces TO admin_collaboration;


--
-- Name: TABLE memberships; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT ON TABLE admin_private.memberships TO admin_collaboration;


--
-- Name: TABLE notifications; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.notifications TO admin_collaboration;


--
-- Name: TABLE operations; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,DELETE ON TABLE admin_private.operations TO admin_collaboration;


--
-- Name: COLUMN operations.at; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(at) ON TABLE admin_private.operations TO admin_collaboration;


--
-- Name: TABLE policies; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.policies TO admin_collaboration;


--
-- Name: TABLE prs; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.prs TO admin_collaboration;


--
-- Name: TABLE record_keys; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,DELETE ON TABLE admin_private.record_keys TO admin_collaboration;


--
-- Name: TABLE refs; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.refs TO admin_collaboration;


--
-- Name: TABLE reviews; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.reviews TO admin_collaboration;


--
-- Name: TABLE schemas; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.schemas TO admin_collaboration;


--
-- Name: TABLE task_comparisons; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.task_comparisons TO admin_collaboration;


--
-- Name: TABLE task_states; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.name; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(name) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.owner_id; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(owner_id) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.archived_at; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(archived_at) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.deleted_at; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(deleted_at) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.revision; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(revision) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.changed_at; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(changed_at) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.changed_by; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(changed_by) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.past_owners; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(past_owners) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.version_authors; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(version_authors) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.transfer_to; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(transfer_to) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.transfer_by; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(transfer_by) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: COLUMN task_states.transfer_at; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT UPDATE(transfer_at) ON TABLE admin_private.task_states TO admin_collaboration;


--
-- Name: TABLE tasks; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE admin_private.tasks TO admin_collaboration;


--
-- Name: TABLE threads; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.threads TO admin_collaboration;


--
-- Name: TABLE admin_audit; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_audit TO service_role;
GRANT SELECT ON TABLE public.admin_audit TO authenticated;
GRANT INSERT ON TABLE public.admin_audit TO admin_collaboration;


--
-- Name: TABLE admin_audit_events; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_audit_events TO service_role;
GRANT SELECT ON TABLE public.admin_audit_events TO authenticated;


--
-- Name: SEQUENCE admin_audit_seq_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE public.admin_audit_seq_seq TO anon;
GRANT ALL ON SEQUENCE public.admin_audit_seq_seq TO authenticated;
GRANT ALL ON SEQUENCE public.admin_audit_seq_seq TO service_role;


--
-- Name: TABLE admin_candidates; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_candidates TO service_role;
GRANT SELECT ON TABLE public.admin_candidates TO authenticated;


--
-- Name: TABLE admin_changes; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_changes TO service_role;
GRANT SELECT ON TABLE public.admin_changes TO authenticated;
GRANT INSERT ON TABLE public.admin_changes TO admin_collaboration;


--
-- Name: TABLE admin_comments; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_comments TO service_role;
GRANT SELECT ON TABLE public.admin_comments TO authenticated;


--
-- Name: TABLE admin_commits; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_commits TO service_role;
GRANT SELECT ON TABLE public.admin_commits TO authenticated;


--
-- Name: TABLE admin_invitations; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_invitations TO service_role;
GRANT SELECT ON TABLE public.admin_invitations TO authenticated;


--
-- Name: TABLE admin_members; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_members TO service_role;
GRANT SELECT ON TABLE public.admin_members TO authenticated;


--
-- Name: TABLE admin_notifications; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_notifications TO service_role;
GRANT SELECT ON TABLE public.admin_notifications TO authenticated;


--
-- Name: TABLE admin_order_items; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_order_items TO service_role;
GRANT SELECT ON TABLE public.admin_order_items TO authenticated;


--
-- Name: TABLE admin_orders; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_orders TO service_role;
GRANT SELECT ON TABLE public.admin_orders TO authenticated;


--
-- Name: TABLE admin_prs; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_prs TO service_role;
GRANT SELECT ON TABLE public.admin_prs TO authenticated;


--
-- Name: TABLE admin_receipts; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_receipts TO service_role;
GRANT SELECT ON TABLE public.admin_receipts TO authenticated;


--
-- Name: TABLE admin_reviews; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_reviews TO service_role;
GRANT SELECT ON TABLE public.admin_reviews TO authenticated;


--
-- Name: TABLE admin_schemas; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_schemas TO service_role;
GRANT SELECT ON TABLE public.admin_schemas TO authenticated;


--
-- Name: TABLE admin_shared; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_shared TO service_role;
GRANT SELECT ON TABLE public.admin_shared TO authenticated;
GRANT SELECT ON TABLE public.admin_shared TO admin_collaboration;


--
-- Name: COLUMN admin_shared.head; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(head) ON TABLE public.admin_shared TO admin_collaboration;


--
-- Name: TABLE admin_task_comparisons; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_task_comparisons TO service_role;
GRANT SELECT ON TABLE public.admin_task_comparisons TO authenticated;


--
-- Name: TABLE admin_tasks; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_tasks TO service_role;
GRANT SELECT ON TABLE public.admin_tasks TO authenticated;


--
-- Name: TABLE admin_threads; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_threads TO service_role;
GRANT SELECT ON TABLE public.admin_threads TO authenticated;


--
-- Name: TABLE admin_workspace_versions; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_workspace_versions TO service_role;
GRANT SELECT ON TABLE public.admin_workspace_versions TO authenticated;
GRANT SELECT ON TABLE public.admin_workspace_versions TO admin_collaboration;


--
-- Name: COLUMN admin_workspace_versions.revision; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(revision) ON TABLE public.admin_workspace_versions TO admin_collaboration;


--
-- Name: COLUMN admin_workspace_versions.audit_count; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(audit_count) ON TABLE public.admin_workspace_versions TO admin_collaboration;


--
-- Name: COLUMN admin_workspace_versions.mainline_versions; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(mainline_versions) ON TABLE public.admin_workspace_versions TO admin_collaboration;


--
-- Name: COLUMN admin_workspace_versions.storage_bytes; Type: ACL; Schema: public; Owner: postgres
--

GRANT UPDATE(storage_bytes) ON TABLE public.admin_workspace_versions TO admin_collaboration;


--
-- Name: TABLE admin_workspaces; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.admin_workspaces TO service_role;
GRANT SELECT ON TABLE public.admin_workspaces TO authenticated;


--
-- Name: TABLE rx_backend; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.rx_backend TO anon;
GRANT SELECT,REFERENCES,TRIGGER,MAINTAIN ON TABLE public.rx_backend TO authenticated;
GRANT ALL ON TABLE public.rx_backend TO service_role;


--
-- Name: TABLE rx_branch; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT,MAINTAIN ON TABLE public.rx_branch TO authenticated;
GRANT ALL ON TABLE public.rx_branch TO service_role;


--
-- Name: TABLE rx_branch_owner; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.rx_branch_owner TO service_role;


--
-- Name: TABLE rx_change_history; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.rx_change_history TO service_role;


--
-- Name: SEQUENCE rx_change_history_id_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE public.rx_change_history_id_seq TO service_role;


--
-- Name: SEQUENCE rx_change_id_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT SELECT ON SEQUENCE public.rx_change_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.rx_change_id_seq TO service_role;


--
-- Name: TABLE rx_sync_entity; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.rx_sync_entity TO service_role;


--
-- Name: TABLE refs; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE rx_team.refs TO rx_team_commands;


--
-- Name: TABLE rx_team_refs; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.rx_team_refs TO service_role;
GRANT SELECT ON TABLE public.rx_team_refs TO authenticated;


--
-- Name: TABLE shared_records; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.shared_records TO service_role;
GRANT SELECT ON TABLE public.shared_records TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.shared_records TO admin_collaboration;


--
-- Name: TABLE storefront_cart_items; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.storefront_cart_items TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.storefront_cart_items TO authenticated;


--
-- Name: TABLE storefront_my_orders; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.storefront_my_orders TO service_role;
GRANT SELECT ON TABLE public.storefront_my_orders TO authenticated;


--
-- Name: TABLE audit; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.audit TO rx_team_commands;


--
-- Name: TABLE candidates; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.candidates TO rx_team_commands;


--
-- Name: TABLE commit_changes; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.commit_changes TO rx_team_commands;


--
-- Name: TABLE commit_operations; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE rx_team.commit_operations TO rx_team_commands;


--
-- Name: TABLE commits; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.commits TO rx_team_commands;


--
-- Name: TABLE pull_operations; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE rx_team.pull_operations TO rx_team_commands;


--
-- Name: TABLE pulls; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE rx_team.pulls TO rx_team_commands;


--
-- Name: TABLE records; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE rx_team.records TO rx_team_commands;


--
-- Name: TABLE reviews; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.reviews TO rx_team_commands;


--
-- Name: TABLE schema_versions; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.schema_versions TO rx_team_commands;


--
-- Name: TABLE trunk_commits; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT ON TABLE rx_team.trunk_commits TO rx_team_commands;


--
-- Name: TABLE workbenches; Type: ACL; Schema: rx_team; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE rx_team.workbenches TO rx_team_commands;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: supabase_admin
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: supabase_admin
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: supabase_admin
--

ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--

\unrestrict admintemplatemigrationcheck


-- realtime.messages 上的策略
--

CREATE POLICY admin_collaboration_presence ON realtime.messages FOR INSERT TO authenticated WITH CHECK (((extension = 'presence'::text) AND admin_private.can_read_topic(topic)));


--

CREATE POLICY admin_collaboration_read ON realtime.messages FOR SELECT TO authenticated USING (((extension = ANY (ARRAY['broadcast'::text, 'presence'::text])) AND admin_private.can_read_topic(topic)));


--

CREATE POLICY rx_changes_receive ON realtime.messages FOR SELECT TO authenticated USING (((extension = 'broadcast'::text) AND ((topic = 'rx:changes'::text) OR ((topic ~~ 'rx:changes:bucket:%'::text) AND (substr(topic, (char_length('rx:changes:bucket:'::text) + 1)) = ANY (public.rx_caller_buckets()))))));


--

CREATE POLICY rx_team_presence ON realtime.messages FOR INSERT TO authenticated WITH CHECK (((extension = 'presence'::text) AND (topic ~~ 'rx:team:%'::text) AND (substr(topic, 4) = ANY (( SELECT public.rx_caller_scopes('read'::text) AS rx_caller_scopes)::text[]))));


--

CREATE POLICY rx_team_receive ON realtime.messages FOR SELECT TO authenticated USING (((extension = ANY (ARRAY['broadcast'::text, 'presence'::text])) AND (topic ~~ 'rx:team:%'::text) AND (substr(topic, 4) = ANY (( SELECT public.rx_caller_scopes('read'::text) AS rx_caller_scopes)::text[]))));


