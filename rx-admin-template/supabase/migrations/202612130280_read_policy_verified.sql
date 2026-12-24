-- ============================================
-- 读策略与授权函数同口径（ADMIN-US-280）
-- ============================================
-- 授权函数 rx_caller_grants() 与引擎的 authorize() 都要求成员启用、带 read、邮箱已验证；读取一侧原来只看成员行，邮箱未验证的
-- 成员调用授权函数得到空，经 REST 却读得到主干记录。读取判定因此并进同一个口径，判定只有一个答案：
-- - admin_private.can_read()（主干记录、各只读投影与读取函数的判定）、can_manage()（邀请记录；阶段 E1 之前另有私有频道的
--   can_read_topic()，实时改用平台的团队频道之后删掉），
--   都追加 admin_private.caller_verified()；视图与行级策略用整表写法 caller_can_read() / caller_can_manage() 加 caller_verified()，每条语句只判一次；
-- - 直接读成员行来放行读取的 public.admin_workspaces 视图（三处定义）与审核收件箱 public.admin_review_inbox() 同样追加；
-- - public.admin_members 等经 can_read() 判定，随之收紧；邀请预览 admin_invitation_preview() 与授权函数本来就核对邮箱验证。
--
-- 迁移按文件逐个提交，每次发布都全量重跑：加固后的定义直接写在定义它们的旧迁移里（202611160001、202611170004、202611180002、
-- 202612070248、202612080265、202612090264），重跑到任何一个文件、或在任何一个文件之后中止，判定都是加固后的版本。
-- 本迁移只做核对：admin_private.unverified_read_paths() 列出读成员行却没有核对邮箱验证的函数与视图，迁移在有遗漏时失败，
-- 迁移核对也读它。新增直接读成员行来放行读取的函数或视图，要么经 can_read() / can_manage() 判定（视图与策略用整表写法），要么调用 caller_verified()。
-- caller_can_read() / caller_can_manage() 只看成员资格：用了它们而没有 caller_verified() 的函数、视图与行级策略同样列出。
-- 触发器函数不算读取路径：客户端调不到它们（只能由触发器调用），例如挂在平台成员表与邀请表上写审计与通知的触发器（ADMIN-US-290）。
-- 阶段 M 起成员与邀请在平台的 rx_team.members / rx_team.invitations，阶段 C 起共享数据、提交、引用、变更请求、预览、审核与工作台也在
-- rx_team（ADMIN-US-290，构建计划 §9）：Admin 建的、客户端（anon 或 authenticated）能执行或能读的函数与视图直接读 rx_team 的任何对象时
-- 同样要核对邮箱验证；经授权快照的 rx_caller_scopes() 判定也算（团队的两种作用域只交给邮箱已验证的调用者）。读 rx_team 的读取路径大多建在本文件
-- 之后（202612200290_team_storage.sql），那个文件末尾再跑一次同样的核对。
-- 平台自己的 public.rx_team_* 函数不在核对之内（由平台的参考 SQL 负责；202612020245 加上准入重写的 rx_team_invitation_preview() 列在名单里，
-- 但同样不核对，它自己核对邮箱，定义由安装集核对比对），只给专用角色或迁移所有者的（成员的兼容视图、遮掩邮箱、
-- 名下进行中的工作等内部函数）客户端调不到，同样不算。
-- 宿主模式（ADMIN-US-291）只核对协作包自己的对象，按 admin_private.own_read_paths() 与 own_projections() 两份名单认：宿主自己的函数、视图与
-- 策略怎么读平台的表由宿主负责，它们也可能放在 admin_private 里，模式不能说明是谁的。认的是名字、不看参数：宿主不要用协作包的函数名建重载。
-- 宿主换掉的 host_admits_caller() 是协作包建的，单独核对（admin_private.admission_asks_back()），也另给一条说明。它的规则与别的函数相反：
-- 调用 can_read()、caller_verified() 这些判定，或读 public.admin_* 视图，它们又会回头问它，结果谁都不放行；直接读 rx_team.members 才对，
-- 它只答准不准入，不交出数据。
-- 可重复执行。
BEGIN;

-- 协作包自己的函数、admin_* 投影之外的视图，与客户端的行级策略，按名字排：恰好是宿主模式装的迁移（不含示例业务）建出的那些
-- （tests/host-objects-migrations.spec.ts 核对）。admin_collaboration_service 只对命令服务的专用角色生效，不是客户端的读取路径，不列。
-- 最后一项分成两段写：上一版的核对按函数正文里有没有成员视图的全名认读取路径，又不认得这个函数，写成一段会让装过这一版的库再也装不回上一版
CREATE OR REPLACE FUNCTION admin_private.own_read_paths()
RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT ARRAY[
    'function admin_private.add_member', 'function admin_private.admission_asks_back',
    'function admin_private.admission_code', 'function admin_private.admission_references',
    'function admin_private.admission_schemas', 'function admin_private.admitted_by_host',
    'function admin_private.archive_audit', 'function admin_private.ask_host', 'function admin_private.broadcast',
    'function admin_private.caller_can_manage', 'function admin_private.caller_can_read',
    'function admin_private.caller_verified', 'function admin_private.can_manage', 'function admin_private.can_read',
    'function admin_private.guard_projection', 'function admin_private.host_admits_caller',
    'function admin_private.host_owned_team', 'function admin_private.installed_in_host_mode',
    'function admin_private.invitation_decline_usable', 'function admin_private.invitation_events',
    'function admin_private.invitation_order', 'function admin_private.invitation_preview_admitted',
    'function admin_private.mask_email', 'function admin_private.member_email',
    'function admin_private.member_events', 'function admin_private.member_leave_verified',
    'function admin_private.own_projections', 'function admin_private.own_read_paths', 'function admin_private.owned_work',
    'function admin_private.publish_team_event', 'function admin_private.reject_projection_write',
    'function admin_private.require_admitted', 'function admin_private.role_of',
    'function admin_private.task_state_on_insert', 'function admin_private.task_state_past_owner',
    'function admin_private.team_cleanup', 'function admin_private.team_managers', 'function admin_private.team_operation',
    'function admin_private.team_workspaces', 'function admin_private.unguarded_projections',
    'function admin_private.unverified_read_paths', 'function public.admin_audit_page',
    'function public.admin_branch_overview', 'function public.admin_commit_change_counts',
    'function public.admin_commit_changes', 'function public.admin_commit_history', 'function public.admin_commit_lineage',
    'function public.admin_commit_path_page', 'function public.admin_invitation_preview',
    'function public.admin_notice_page', 'function public.admin_pr_page', 'function public.admin_review_inbox',
    'function public.admin_shared_records', 'function public.admin_task_page', 'function public.rx_caller_grants',
    'function public.rx_team_invitation_preview',
    'policy public.admin_audit.admin_audit_read', 'policy public.admin_changes.admin_changes_read',
    'policy public.admin_workspace_versions.admin_workspace_versions_read', 'view admin_private.' || 'memberships'
  ]
$$;
REVOKE ALL ON FUNCTION admin_private.own_read_paths() FROM PUBLIC, anon, authenticated;

-- 准入函数的核对：从 host_admits_caller() 的定义出发，逐层看它提到的函数与视图各自的定义，走得回它自己就是会回头问。照库里现有的定义走，
-- 不写名单：新加的投影与读取函数自动算上，经宿主自己的函数或视图转一道也算；宿主换掉的平台函数（例如给固定答案的 rx_caller_buckets()）
-- 与宿主自己模式里的同名函数，不问就不算。下面四个函数各做一步，都只给迁移所有者；正文里同样不能出现上一版核对要找的文字。
-- 认不准的都不拦：漏掉的装得上，运行时 admitted_by_host() 发现它绕回来就不放行，数据库日志写明原因（宿主自己把那个错误接住，或把经过的函数标成
-- IMMUTABLE 的除外，见 202611160001）；误拦的却装不上。因此这些不在核对之内，例如：
-- - 拼出来执行的动态 SQL（EXECUTE）、U&"…" 写法的名字、SQL 与 plpgsql 之外的语言写的函数。
-- - 有几个同名重载的函数，分在 search_path 的几个模式里也算：不看参数就不知道调用的是哪一个。
-- - 函数体里自己改 search_path 之后用的、没写模式的名字；经运算符、聚合函数或参数的默认值调用的函数。
-- - WITH 里起的名字与它所读的视图相同；物化视图（读它不会再问）；表上的行级策略（多半以表的所有者执行，不经过策略）。
-- 只看提没提到，不看走不走得到那一句。自己的别名、列、变量或标签与协作包的视图同名（后面跟着括号的别名是与函数同名）、写时省掉模式、而 search_path 里又有那个模式时也算，用视图
-- 声明类型（%ROWTYPE）同样算，换个名字或写法即可。

-- 一段定义里真正的代码：注释与字符串换成空格，双引号里的名字原样留下。先按记号切开，再从头到尾走一遍，进了注释或字符串就一直走到它自己的
-- 结尾：注释里的引号、字符串里的注释记号都不会当真。认得 -- 注释、可以嵌套的块注释、普通字符串、E 字符串（有反斜杠转义，接到下一行的也算）
-- 与 $标记$ 字符串；没有结尾的走到最后为止。
-- 名字与 $标记$ 可以用中文等 ASCII 之外的字，\w 认不认它们看库的区域设置，所以把范围写明
CREATE OR REPLACE FUNCTION admin_private.admission_code(p_source text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = '' SET standard_conforming_strings = on AS $code$
DECLARE
  v_tokens constant text[] := ARRAY(
    SELECT m.found[1] FROM pg_catalog.regexp_matches(p_source, '--|''''|\\[\\'']|[^-/*$''"\\\r\n]+|.', 'g') AS m(found));
  v_code text[] := '{}';
  v_inside text := ''; -- 正在哪一种注释或字符串里，记的是它开头的记号；'' 是在代码里
  v_opened integer := 0; -- 它从第几个记号开始
  v_depth integer := 0; -- 在几层块注释里
  v_word text := ''; -- 前面最近的一段代码，空白不算：以 E 结尾时，后面的引号开始的是 E 字符串
  v_skip integer := 0; -- 到第几个记号为止已经并进前一个
  v_token text;
  v_pair text;
BEGIN
  FOR v_at IN 1 .. pg_catalog.cardinality(v_tokens) LOOP
    CONTINUE WHEN v_at <= v_skip;
    v_token := v_tokens[v_at];
    -- 块注释的开头与结尾各是两个记号。结尾只在块注释里认：代码里的 */* 是一个乘号，后面跟着注释的开头
    v_pair := v_token || v_tokens[v_at + 1];
    IF v_pair = '/*' AND v_inside IN ('', '/*') OR v_pair = '*/' AND v_inside = '/*' THEN
      v_token := v_pair;
      v_skip := v_at + 1;
      v_depth := v_depth + CASE v_pair WHEN '/*' THEN 1 ELSE -1 END;
    END IF;
    IF v_inside = '' THEN
      v_opened := v_at;
      v_inside := CASE
        WHEN v_token IN ('--', '/*', '"') THEN v_token
        WHEN v_token = '''' AND v_word ~ '(?:^|[^\w$\u0080-\U0010ffff])[eE]$' THEN 'E'
        WHEN v_token = '''' THEN v_token
        WHEN v_token <> '$' OR v_tokens[v_at - 1] ~ '[\w$\u0080-\U0010ffff]$' THEN ''
        WHEN v_tokens[v_at + 1] = '$' THEN '$$'
        WHEN v_tokens[v_at + 1] ~ '^[A-Za-z_\u0080-\U0010ffff][\w\u0080-\U0010ffff]*$' AND v_tokens[v_at + 2] = '$'
          THEN '$' || v_tokens[v_at + 1] || '$'
        ELSE ''
      END;
      v_code[v_at] := CASE WHEN v_inside IN ('', '"') AND v_token <> '''''' THEN v_token ELSE ' ' END;
      v_word := CASE WHEN v_inside = '' AND v_code[v_at] ~ '\S' THEN v_token ELSE v_word END;
    ELSE
      v_code[v_at] := CASE WHEN v_inside = '"' THEN v_token ELSE '' END;
      v_inside := CASE WHEN CASE v_inside
          WHEN '--' THEN v_token IN (pg_catalog.chr(10), pg_catalog.chr(13))
          WHEN '/*' THEN v_depth = 0
          WHEN '"' THEN v_token = '"'
          WHEN '''' THEN v_token IN ('''', '\''')
          WHEN 'E' THEN v_token = ''''
          -- 结尾的 $标记$ 占两三个记号，不能与开头的重叠
          ELSE v_token = '$' AND v_at - v_opened >= CASE v_inside WHEN '$$' THEN 3 ELSE 5 END
            AND pg_catalog.right(pg_catalog.concat(v_tokens[v_at - 2], v_tokens[v_at - 1], v_token), pg_catalog.length(v_inside)) = v_inside
        END THEN '' ELSE v_inside END;
    END IF;
  END LOOP;
  RETURN pg_catalog.array_to_string(v_code, '');
END
$code$;
REVOKE ALL ON FUNCTION admin_private.admission_code(text) FROM PUBLIC, anon, authenticated;

-- search_path 的设置里依次有哪几个模式，pg_catalog 总在最前面。引号里的名字原样，可以有空格与逗号；没加引号的转成小写；"$user" 是当前账号
CREATE OR REPLACE FUNCTION admin_private.admission_schemas(p_path text)
RETURNS text[]
LANGUAGE sql STABLE SET search_path = '' SET standard_conforming_strings = on AS $$
  SELECT 'pg_catalog'::text || ARRAY(
    SELECT CASE WHEN m.found[1] = '$user' THEN current_user::text
      ELSE coalesce(pg_catalog.replace(m.found[1], '""', '"'), pg_catalog.lower(m.found[2]))::pg_catalog.name::text END
    FROM pg_catalog.regexp_matches(p_path, '"((?:[^"]|"")*)"|([^,\s"]+)', 'g') AS m(found))
$$;
REVOKE ALL ON FUNCTION admin_private.admission_schemas(text) FROM PUBLIC, anon, authenticated;

-- 一个函数（p_callable）或视图的定义里提到的函数与表、视图。大小写与双引号由 parse_ident() 照 PostgreSQL 的规则认；没写模式的名字按运行时的
-- search_path 找，p_path 是调用它的人交下来的：函数自己设了就用自己的，没有设就沿用，交回的 path 是再往下交的
CREATE OR REPLACE FUNCTION admin_private.admission_references(p_object oid, p_callable boolean, p_path text)
RETURNS TABLE (object oid, callable boolean, path text)
LANGUAGE sql STABLE SET search_path = '' SET standard_conforming_strings = on AS $$
  WITH definition AS MATERIALIZED (
    -- 标准写法的函数体（BEGIN ATOMIC、RETURN）与视图一样，印出来时名字都带模式，没带的是数据库补上的别名：不按 search_path 找
    SELECT coalesce(b.body, p.prosrc) AS source,
      CASE WHEN b.body IS NULL THEN admin_private.admission_schemas(coalesce(o.option_value, p_path)) ELSE '{pg_catalog}' END AS schemas,
      coalesce(o.option_value, p_path) AS path
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_language l ON l.oid = p.prolang
    CROSS JOIN LATERAL (SELECT pg_catalog.pg_get_function_sqlbody(p.oid) AS body) b
    LEFT JOIN LATERAL pg_catalog.pg_options_to_table(p.proconfig) o ON o.option_name = 'search_path'
    WHERE p_callable AND p.oid = p_object AND l.lanname IN ('sql', 'plpgsql')
    UNION ALL
    -- 视图的定义印出来时名字都带模式
    SELECT pg_catalog.pg_get_viewdef(c.oid), '{pg_catalog}', p_path
    FROM pg_catalog.pg_class c WHERE NOT p_callable AND c.oid = p_object AND c.relkind = 'v'
  ), mentions AS (
    -- names：用点号连起来的一串名字，最后一个是对象，前一个是模式。后面跟着括号的是函数，跟着 AS ( 的是 WITH 里起的名字，
    -- 中间可以有列名（加了引号的列名里可以有括号）。
    -- 前面是点号的（取字段）与数字、$1 跳过；1..n 的两个点不是取字段
    SELECT pg_catalog.parse_ident(m.found[1]) AS names, m.found[2] IS NOT NULL AS callable, m.found[3] IS NOT NULL AS declared,
      d.schemas, d.path
    FROM definition d
    CROSS JOIN (SELECT '(?:"(?:[^"]|"")+"|[A-Za-z_\u0080-\U0010ffff][\w$\u0080-\U0010ffff]*)' AS name) word
    CROSS JOIN LATERAL pg_catalog.regexp_matches(pg_catalog.replace(admin_private.admission_code(d.source), '..', ' '),
      '\.\s*(?:' || word.name || ')?|[$\d][\w$\u0080-\U0010ffff]*|(' || word.name || '(?:\s*\.\s*' || word.name || ')*)'
        || '(?:(\s*\()|((?:\s*\((?:[^()"]|"(?:[^"]|"")*")*\)\s*|\s+)[aA][sS]\s*(?:(?:[nN][oO][tT]\s+)?[mM][aA][tT][eE][rR][iI][aA][lL][iI][zZ][eE][dD]\s*)?\())?',
      'g') AS m(found)
    WHERE m.found[1] IS NOT NULL
  ), lookups AS (
    -- 转成 name：超过 63 字节的名字，PostgreSQL 建的时候就截短了
    SELECT DISTINCT m.names[pg_catalog.cardinality(m.names)]::pg_catalog.name::text AS name, m.callable, m.path,
      pg_catalog.bool_or(m.declared) OVER (PARTITION BY m.names) AS declared,
      CASE WHEN pg_catalog.cardinality(m.names) > 1
        THEN ARRAY[m.names[pg_catalog.cardinality(m.names) - 1]::pg_catalog.name::text]
        ELSE m.schemas END AS schemas
    FROM mentions m
  ), found AS (
    -- 取 search_path 里第一个有它的模式。函数要各个模式里同名的参数都相同才算：参数不同时，调用的可能是后面模式里的那一个
    SELECT (SELECT CASE WHEN pg_catalog.count(DISTINCT p.proargtypes) = 1
            THEN (pg_catalog.array_agg(p.oid ORDER BY pg_catalog.array_position(l.schemas, n.nspname::text)))[1] END
        FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
        WHERE p.proname = l.name AND n.nspname = ANY (l.schemas)) AS object, true AS callable, l.path
    FROM lookups l WHERE l.callable
    UNION
    SELECT (SELECT c.oid FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relname = l.name AND n.nspname = ANY (l.schemas)
        ORDER BY pg_catalog.array_position(l.schemas, n.nspname::text) LIMIT 1), false, l.path
    FROM lookups l WHERE NOT l.callable AND NOT l.declared
  )
  SELECT f.object, f.callable, f.path FROM found f WHERE f.object IS NOT NULL
$$;
REVOKE ALL ON FUNCTION admin_private.admission_references(oid, boolean, text) FROM PUBLIC, anon, authenticated;

-- 准入函数直接提到的函数与视图里，会回头问到它自己的那几个；没有就是空的。成员视图与两个整表写法自己不问它，照旧也不许直接用：准入要看成员就读
-- 平台的成员表，上一版的核对同样不收（名字分成两段写，免得它把这个函数也算进去）。从 admitted_by_host() 开始走：它调用准入函数，search_path 是空的
CREATE OR REPLACE FUNCTION admin_private.admission_asks_back()
RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH RECURSIVE asked AS (
    SELECT r.object AS mentioned, r.callable AS mentioned_callable, r.object, r.callable, r.path
    FROM admin_private.admission_references(pg_catalog.to_regprocedure('admin_private.host_admits_caller()'), true, '') r
    UNION
    SELECT a.mentioned, a.mentioned_callable, r.object, r.callable, r.path
    FROM asked a CROSS JOIN LATERAL admin_private.admission_references(a.object, a.callable, a.path) r
  )
  SELECT DISTINCT CASE WHEN a.mentioned_callable THEN a.mentioned::pg_catalog.regprocedure::text
    ELSE a.mentioned::pg_catalog.regclass::text END
  FROM asked a
  WHERE a.callable AND a.object IN (pg_catalog.to_regprocedure('admin_private.host_admits_caller()'),
      pg_catalog.to_regprocedure('admin_private.admitted_by_host()'))
    OR a.mentioned_callable AND a.mentioned IN (pg_catalog.to_regprocedure('admin_private.caller_can_read' || '()'),
      pg_catalog.to_regprocedure('admin_private.caller_can_manage' || '()'))
    OR NOT a.mentioned_callable AND a.mentioned = pg_catalog.to_regclass('admin_private.' || 'memberships')
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION admin_private.admission_asks_back() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION admin_private.unverified_read_paths()
RETURNS SETOF text
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH definitions AS (
    SELECT 'function ' || n.nspname || '.' || p.proname AS name, pg_catalog.pg_get_functiondef(p.oid) AS body,
      pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
        OR pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE') AS reachable
    FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'admin_private') AND p.prokind = 'f'
      AND p.prorettype <> 'pg_catalog.trigger'::pg_catalog.regtype
      AND p.proname NOT IN ('caller_verified', 'unverified_read_paths', 'own_read_paths')
    UNION ALL
    SELECT 'view ' || n.nspname || '.' || c.relname, pg_catalog.pg_get_viewdef(c.oid),
      pg_catalog.has_table_privilege('anon', c.oid, 'SELECT') OR pg_catalog.has_table_privilege('authenticated', c.oid, 'SELECT')
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname IN ('public', 'admin_private')
    UNION ALL
    -- 行级策略只核对整表写法是否成对
    SELECT 'policy ' || p.schemaname || '.' || p.tablename || '.' || p.policyname, pg_catalog.concat_ws(' ', p.qual, p.with_check), false
    FROM pg_catalog.pg_policies p WHERE p.schemaname IN ('public', 'admin_private')
  )
  SELECT d.name FROM definitions d
  WHERE (NOT admin_private.installed_in_host_mode() OR d.name = ANY (admin_private.own_read_paths())
      OR d.name IN (SELECT 'view public.' || v FROM pg_catalog.unnest(admin_private.own_projections()) AS v))
    AND CASE WHEN d.name = 'function admin_private.host_admits_caller' THEN
      -- 准入函数：只看它会不会回头问到自己
      EXISTS (SELECT 1 FROM admin_private.admission_asks_back())
    ELSE (
      -- 判定函数自己必须调用 caller_verified()
      d.name IN ('function admin_private.can_read', 'function admin_private.can_manage')
      AND d.body NOT LIKE '%caller_verified()%'
    ) OR (
      -- 整表写法必须成对：只看成员资格的一半不能单独放行
      d.name NOT IN ('function admin_private.caller_can_read', 'function admin_private.caller_can_manage')
      AND (d.body LIKE '%caller_can_read()%' OR d.body LIKE '%caller_can_manage()%')
      AND d.body NOT LIKE '%caller_verified()%'
    ) OR (
      -- 其余直接读成员行的函数与视图：经判定函数、调用 caller_verified() 或自己核对邮箱验证
      d.name NOT IN ('function admin_private.can_read', 'function admin_private.can_manage',
        'function admin_private.caller_can_read', 'function admin_private.caller_can_manage')
      AND d.body LIKE '%admin_private.memberships%'
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
    ) OR (
      -- 客户端调得到、直接读 rx_team 的 Admin 函数与视图（ADMIN-US-290 阶段 M 的成员表与邀请表，阶段 C 起的全部平台存储）：同样要核对
      -- 邮箱验证，或经授权快照判定
      d.reachable AND pg_catalog.left(d.name, 24) <> 'function public.rx_team_'
      AND d.body LIKE '%rx_team.%'
      AND d.body NOT LIKE '%caller_verified()%'
      AND d.body NOT LIKE '%can_read(%'
      AND d.body NOT LIKE '%can_manage(%'
      AND d.body NOT LIKE '%email_confirmed_at%'
      AND d.body NOT LIKE '%rx_caller_scopes(%'
    ) END
  ORDER BY 1
$$;
REVOKE ALL ON FUNCTION admin_private.unverified_read_paths() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_admission constant text := 'function admin_private.host_admits_caller';
  v_paths text;
BEGIN
  SELECT pg_catalog.string_agg(path, ', ') FROM admin_private.unverified_read_paths() AS path
    WHERE path <> v_admission INTO v_paths;
  IF v_paths IS NOT NULL THEN
    RAISE EXCEPTION 'read checks without email verification: %', v_paths
      USING ERRCODE = '55000', HINT = '函数经 admin_private.can_read() 判定，视图与策略经 admin_private.caller_can_read() 加 caller_verified()，或在条件里调用 admin_private.caller_verified()（ADMIN-US-280）';
  END IF;
  IF v_admission IN (SELECT admin_private.unverified_read_paths()) THEN
    RAISE EXCEPTION 'the admission function admin_private.host_admits_caller must not read admin_private.memberships or the membership checks built on it: %',
      (SELECT pg_catalog.string_agg(name, ', ') FROM admin_private.admission_asks_back() AS name)
      USING ERRCODE = '55000', HINT = '准入函数要看成员就读 rx_team.members。不要调用 caller_verified()、can_read()、can_manage() 或 rx_caller_grants()，不要读 public.admin_* 视图，经自己的函数或视图转到它们也不行：它们会回头问准入函数，结果谁都不放行（ADMIN-US-291）';
  END IF;
END $$;

COMMIT;
