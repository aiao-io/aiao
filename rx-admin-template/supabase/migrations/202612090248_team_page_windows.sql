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
-- 自 ADMIN-US-290 阶段 C 起变更请求与分支头在平台的 rx_team.pulls / rx_team.refs：admin_pr_page() 与 admin_task_page() 改读它们与 Admin
-- 的附表，只在 202612200290_team_storage.sql 里定义一次；阶段 E2 起变更请求的窗口读平台命令入口的 GET pull-page，admin_pr_page() 与它的两个
-- 分页索引在那个文件里删掉（只剩 admin_task_page()）；这里只剩读 Admin 自己的表的 admin_notice_page() 与状态行的部分索引。
-- 全部语句幂等（CREATE OR REPLACE、IF NOT EXISTS），可整套重跑。

CREATE INDEX IF NOT EXISTS task_states_moved ON admin_private.task_states (team_id, app_id, owner_id)
  WHERE cardinality(past_owners) > 1;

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
REVOKE ALL ON FUNCTION public.admin_notice_page(text, text, bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_notice_page(text, text, bigint, integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
