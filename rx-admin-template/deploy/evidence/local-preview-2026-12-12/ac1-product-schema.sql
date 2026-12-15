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
    -- 每个工作区热表里第 p_keep_latest + 1 新的事件的 seq：它与更早的事件都不在保留窗口之内（索引逆序扫描，不读整表）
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
-- Name: can_manage(text, text); Type: FUNCTION; Schema: admin_private; Owner: postgres
--

CREATE FUNCTION admin_private.can_manage(wanted_team text, wanted_app text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  SELECT EXISTS (SELECT 1 FROM admin_private.memberships m WHERE m.team_id = wanted_team
    AND m.app_id = wanted_app AND m.user_id = auth.uid()::text AND m.can_read AND 'manage' = ANY (m.permissions))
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
$$;


ALTER FUNCTION admin_private.can_read_topic(wanted_topic text) OWNER TO postgres;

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
-- Name: admin_invitation_preview(text, text, text, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.admin_invitation_preview(p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_invitation admin_private.invitations%ROWTYPE;
  v_member admin_private.memberships%ROWTYPE;
  v_inviter admin_private.memberships%ROWTYPE;
  v_workbench text;
  v_now bigint := (extract(epoch FROM now()) * 1000)::bigint;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NULL;
  END IF;
  -- 身份：令牌摘要相同，且调用者的邮箱已验证、与邀请邮箱相同（邀请里的邮箱存的是小写）
  SELECT i.* INTO v_invitation
  FROM admin_private.invitations i
  WHERE i.team_id = p_team_id AND i.app_id = p_app_id AND i.id = p_invitation_id AND i.token_hash = p_token_hash
    AND EXISTS (SELECT 1 FROM auth.users u
      WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL AND lower(btrim(u.email)) = i.email);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT w.name INTO v_workbench
  FROM admin_private.workspaces w WHERE w.team_id = p_team_id AND w.app_id = p_app_id;
  -- 调用者当前是有效成员：工作台名与他当前的权限本来就读得到
  SELECT m.* INTO v_member
  FROM admin_private.memberships m
  WHERE m.team_id = p_team_id AND m.app_id = p_app_id AND m.user_id = auth.uid()::text AND m.can_read;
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
  -- 邀请人当下仍是有效的成员管理者，且持有邀请里的每一项权限（与 accept() 的同一组判断）
  SELECT m.* INTO v_inviter
  FROM admin_private.memberships m
  WHERE m.team_id = p_team_id AND m.app_id = p_app_id AND m.user_id = v_invitation.inviter_id
    AND m.can_read AND 'manage' = ANY (m.permissions) AND v_invitation.permissions <@ m.permissions;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'voided');
  END IF;
  RETURN jsonb_build_object('status', 'joinable', 'workbench', v_workbench, 'inviter', v_inviter.email,
    'permissions', to_jsonb(v_invitation.permissions), 'expiresAt', v_invitation.expires_at);
END
$$;


ALTER FUNCTION public.admin_invitation_preview(p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text) OWNER TO postgres;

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
      ON m.team_id = p.team_id AND m.app_id = p.app_id AND m.user_id = auth.uid()::text AND m.active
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
-- Name: rxdb_caller_grants(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.rxdb_caller_grants() RETURNS TABLE(scope text, permissions text[])
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
    SELECT 'team:' || m.team_id || ':app:' || m.app_id, m.permissions
    FROM admin_private.memberships m
    WHERE m.user_id = auth.uid()::text
      AND m.can_read
      AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL)
    ORDER BY 1;
END
$$;


ALTER FUNCTION public.rxdb_caller_grants() OWNER TO postgres;

SET default_tablespace = '';

SET default_table_access_method = heap;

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
-- Name: invitations; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.invitations (
    team_id text NOT NULL,
    app_id text NOT NULL,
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


ALTER TABLE admin_private.invitations OWNER TO postgres;

--
-- Name: invitations_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.invitations ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.invitations_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: memberships; Type: TABLE; Schema: admin_private; Owner: postgres
--

CREATE TABLE admin_private.memberships (
    team_id text NOT NULL,
    app_id text NOT NULL,
    user_id text NOT NULL,
    email text DEFAULT ''::text NOT NULL,
    permissions text[] DEFAULT '{}'::text[] NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    active boolean DEFAULT false NOT NULL,
    seq bigint NOT NULL,
    can_read boolean GENERATED ALWAYS AS ((active AND ('read'::text = ANY (permissions)))) STORED,
    branch_versions bigint DEFAULT 0 NOT NULL,
    branch_bytes bigint DEFAULT 0 NOT NULL
);


ALTER TABLE admin_private.memberships OWNER TO postgres;

--
-- Name: memberships_seq_seq; Type: SEQUENCE; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.memberships ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME admin_private.memberships_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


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
-- Name: admin_invitations; Type: VIEW; Schema: public; Owner: postgres
--

CREATE VIEW public.admin_invitations WITH (security_barrier='true') AS
 SELECT team_id,
    app_id,
    id,
    email,
    permissions,
    inviter_id,
    version,
    expires_at,
    state,
    accepted_by,
    seq
   FROM admin_private.invitations i
  WHERE admin_private.can_manage(team_id, app_id);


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
  WHERE ((m.user_id = (auth.uid())::text) AND m.can_read);


ALTER VIEW public.admin_workspaces OWNER TO postgres;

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
-- Name: invitations invitations_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.invitations
    ADD CONSTRAINT invitations_pkey PRIMARY KEY (team_id, app_id, id);


--
-- Name: memberships memberships_pkey; Type: CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.memberships
    ADD CONSTRAINT memberships_pkey PRIMARY KEY (team_id, app_id, user_id);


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
-- Name: shared_records shared_records_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.shared_records
    ADD CONSTRAINT shared_records_pkey PRIMARY KEY (team_id, app_id, record_id);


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
-- Name: memberships_user; Type: INDEX; Schema: admin_private; Owner: postgres
--

CREATE INDEX memberships_user ON admin_private.memberships USING btree (user_id);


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
-- Name: invitations invitations_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.invitations
    ADD CONSTRAINT invitations_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


--
-- Name: memberships memberships_team_id_app_id_fkey; Type: FK CONSTRAINT; Schema: admin_private; Owner: postgres
--

ALTER TABLE ONLY admin_private.memberships
    ADD CONSTRAINT memberships_team_id_app_id_fkey FOREIGN KEY (team_id, app_id) REFERENCES admin_private.workspaces(team_id, app_id);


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
-- Name: invitations admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.invitations TO admin_collaboration USING (true) WITH CHECK (true);


--
-- Name: memberships admin_collaboration_service; Type: POLICY; Schema: admin_private; Owner: postgres
--

CREATE POLICY admin_collaboration_service ON admin_private.memberships TO admin_collaboration USING (true) WITH CHECK (true);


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
-- Name: invitations; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.invitations ENABLE ROW LEVEL SECURITY;

--
-- Name: memberships; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.memberships ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: operations; Type: ROW SECURITY; Schema: admin_private; Owner: postgres
--

ALTER TABLE admin_private.operations ENABLE ROW LEVEL SECURITY;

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
-- Name: shared_records; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.shared_records ENABLE ROW LEVEL SECURITY;

--
-- Name: shared_records shared_records_read; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY shared_records_read ON public.shared_records FOR SELECT TO authenticated USING (admin_private.can_read(team_id, app_id));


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
-- Name: FUNCTION guard_projection(p_view regclass); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.guard_projection(p_view regclass) FROM PUBLIC;


--
-- Name: FUNCTION number_mainline(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.number_mainline() FROM PUBLIC;


--
-- Name: FUNCTION reject_projection_write(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.reject_projection_write() FROM PUBLIC;


--
-- Name: FUNCTION task_state_on_insert(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.task_state_on_insert() FROM PUBLIC;


--
-- Name: FUNCTION task_state_past_owner(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.task_state_past_owner() FROM PUBLIC;


--
-- Name: FUNCTION unguarded_projections(); Type: ACL; Schema: admin_private; Owner: postgres
--

REVOKE ALL ON FUNCTION admin_private.unguarded_projections() FROM PUBLIC;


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
-- Name: FUNCTION admin_invitation_preview(p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_invitation_preview(p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_invitation_preview(p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text) TO authenticated;
GRANT ALL ON FUNCTION public.admin_invitation_preview(p_team_id text, p_app_id text, p_invitation_id text, p_token_hash text) TO service_role;


--
-- Name: FUNCTION admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer) TO service_role;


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
-- Name: FUNCTION rxdb_caller_grants(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.rxdb_caller_grants() FROM PUBLIC;
GRANT ALL ON FUNCTION public.rxdb_caller_grants() TO authenticated;
GRANT ALL ON FUNCTION public.rxdb_caller_grants() TO service_role;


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
-- Name: TABLE invitations; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.invitations TO admin_collaboration;


--
-- Name: TABLE memberships; Type: ACL; Schema: admin_private; Owner: postgres
--

GRANT SELECT,INSERT,UPDATE ON TABLE admin_private.memberships TO admin_collaboration;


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
-- Name: TABLE shared_records; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.shared_records TO service_role;
GRANT SELECT ON TABLE public.shared_records TO authenticated;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.shared_records TO admin_collaboration;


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


