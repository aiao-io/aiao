BEGIN;
-- 团队页三个窗口的读取函数（ADMIN-US-248 AC#1 目标规模复测的两项处置，见 requirements/plans/workbench-scale-verification.md）：
--   团队页的变更请求、本人的分支与本人的通知三个窗口原来经只读投影 admin_prs、admin_tasks、admin_notifications 按 seq 倒序取前若干条。
--   投影是 security_barrier 视图，排序与上限推不进去：规划器顺序扫描整张表、逐行求 can_read() 再排序，团队页读取耗时随已合并的分支与
--   变更请求数线性增长（5 万条时 p95 650 ms）。三个窗口都装满时团队页约 58 KB，超过 50 KB 的预算，多半是列名、空值与重复的成员标识。
--   1. 三个只读读取函数，写法同 admin_audit_page()：STABLE、SECURITY DEFINER、search_path 为空，先判定一次成员资格（不可读返回 NULL，
--      入参不合法也一样），再在函数里按 seq 倒序、带上限地走索引；p_before 是游标（不含，NULL 为从最新的取），p_limit 为 1～500
--      （与读取层每页的行数 readPageSize 相同），不合法时报 22023。返回按 seq 倒序的 jsonb 数组，每行是一个对象：
--      - public.admin_pr_page(p_team_id, p_app_id, p_before, p_limit, p_author_id)：工作区的变更请求，走 prs_order（工作区 + seq）。
--        可选的 p_author_id（缺省 NULL 不筛）只列这名作者发起的，走 prs_author（工作区 + 作者 + seq）：变更请求页「我发起的」
--        「全部」两组（ADMIN-US-265）经它按写入顺序分页，团队页的窗口不带这个参数。两路各是一支 UNION ALL，按参数是否为空只有一支取行。
--      - public.admin_task_page(p_team_id, p_app_id, p_owner_id, p_before, p_limit)：当前所有者（状态行的 owner_id，与投影的
--        owner_id 同一列）是 p_owner_id 的分支。两路各自带上限地取再合并：登记所有者也是他的，走 tasks_owner（工作区 + 登记所有者 +
--        seq）；移交来的（当前所有者不是登记所有者），走下面新建的部分索引 task_states_moved。后一路成立的依据：登记时历任所有者名单
--        含登记所有者（插入触发器与接替命令都这样写），名单只增不减，接收移交时并入接收方，所以当前所有者不是登记所有者的分支，
--        名单里至少有这两个人。
--      - public.admin_notice_page(p_team_id, p_app_id, p_before, p_limit)：调用者本人的通知（与投影同一个条件 user_id = auth.uid()），
--        走 notifications_user（工作区 + 收件人 + seq）。
--      可见范围与对应的投影相同：变更请求与分支对全体可读成员可见，通知只有本人。
--   2. 行的紧凑写法（团队页体积，读取层 src/rows.ts 的 prRowOf()、taskRowOf()、noticeRowOf() 按同一份约定还原成投影的行，模型不变）：
--      列名与投影相同；值为空的列不写（jsonb_strip_nulls；通知的详情原样带上，详情里的空值不动）；能由行里其余的列或调用参数推出的列
--      不写——变更请求的目标恒为 shared
--      （表上的检查约束），说明为空串时不写，订阅名单正好只有作者时不写；分支的所有者就是入参 p_owner_id，历任所有者与版本作者名单
--      正好只有当前所有者时不写；通知的收件人就是调用者。
--   3. 状态行上移交来的分支的部分索引 task_states_moved（工作区 + 当前所有者，只含历任所有者多于一人的行）：只有移交或接替过的分支
--      在里面，行数与移交、接替的次数有关，与分支总数无关。
-- 浏览器读团队页时只调这三个函数取窗口；投影照旧保留（按标识补读窗口之外的行、计数与其余读取都还经投影）。
-- 全部语句幂等（CREATE OR REPLACE、IF NOT EXISTS），可整套重跑。

CREATE INDEX IF NOT EXISTS task_states_moved ON admin_private.task_states (team_id, app_id, owner_id)
  WHERE cardinality(past_owners) > 1;
-- 按作者分页（ADMIN-US-265「我发起的」）
CREATE INDEX IF NOT EXISTS prs_author ON admin_private.prs (team_id, app_id, author_id, seq);

-- admin_pr_page 只有一个签名（带缺省值的 p_author_id）：先删掉不带作者的旧签名，两个重载并存时 PostgREST 按参数名调用无法裁决（PGRST203）。
-- 团队页按参数名只传前四个，照常解析到这个签名。
DROP FUNCTION IF EXISTS public.admin_pr_page(text, text, bigint, integer);
CREATE OR REPLACE FUNCTION public.admin_pr_page(
  p_team_id text, p_app_id text, p_before bigint, p_limit integer, p_author_id text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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

CREATE OR REPLACE FUNCTION public.admin_task_page(
  p_team_id text, p_app_id text, p_owner_id text, p_before bigint, p_limit integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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

CREATE OR REPLACE FUNCTION public.admin_notice_page(p_team_id text, p_app_id text, p_before bigint, p_limit integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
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

-- 授权同其余读取函数：只给登录用户执行；匿名与 PUBLIC 不能调用
REVOKE ALL ON FUNCTION public.admin_pr_page(text, text, bigint, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_pr_page(text, text, bigint, integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_task_page(text, text, text, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_task_page(text, text, text, bigint, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_notice_page(text, text, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_notice_page(text, text, bigint, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
