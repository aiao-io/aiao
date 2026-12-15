BEGIN;
-- 待我审核（ADMIN-US-265 交付阶段 2，契约 C07「需要处理与通知」、C05 修订第 ① 项）：
--   1. 只读读取函数 public.admin_review_inbox(p_team_id, p_app_id)：返回调用者在这个工作区（即工作台）里待审核的变更请求标识（jsonb 字符串
--      数组，按写入顺序），供变更请求页的「待我审核」分组、铃铛的「待我审核」筛选与概览的待我审核数共用一份口径。条件：变更请求在待审核
--      （status = 'review'），并且满足其一——
--      其一，主干保护有审批阶段（需要审核、多级审批）：调用者是持有 review 的有效成员；不在排除名单上（变更请求作者；来源分支的当前与
--            历任所有者；来源分支上任一版本的作者；当前合并预览带手动填写取值 custom 时它的生成者，只对这份预览）；至少在一个阶段合格
--            （阶段不指定审核人，或名单里有他）；他在这条变更请求上最近一次结论（批准或退回修改，撤销别人的阻塞意见不算）不再针对当前
--            内容——没有结论，或批准针对的不是当前合并预览，或退回修改针对的不是来源分支的当前头。
--      其二，主干保护为无需审核（零个审批阶段）：调用者是持有 merge 的有效成员且不是作者（没有合并权的成员请求合并、等人合并的那些）。
--      前置阶段是否完成、预览是否有冲突或待刷新、阶段是否已满都不影响是否列出：能不能批准仍由引擎在批准时裁决（`src/approval.ts`）。
--      这是呈现用的读模型，不是授权；与 approval.ts 的口径靠 `server/read-projections.integration.spec.ts` 的夹具矩阵保证一致。
--      写法同 admin_branch_overview()：STABLE、SECURITY DEFINER、search_path 为空、只对可读成员返回（不可读返回 NULL）、只授权给
--      authenticated；非成员、被撤权与只读成员都读不到任何变更请求。
--   2. 变更请求表加「工作区 + 状态」的索引（规模预算见 ADMIN-US-248）：读取函数按状态取待审核的几条，不扫全部历史。
-- 全部语句幂等（CREATE OR REPLACE、IF NOT EXISTS），可整套重跑。

CREATE INDEX IF NOT EXISTS prs_status ON admin_private.prs (team_id, app_id, status);

CREATE OR REPLACE FUNCTION public.admin_review_inbox(p_team_id text, p_app_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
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

REVOKE ALL ON FUNCTION public.admin_review_inbox(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_inbox(text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
