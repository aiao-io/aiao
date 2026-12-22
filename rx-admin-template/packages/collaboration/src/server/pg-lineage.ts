/**
 * @fileoverview 来源链的查询（ADMIN-US-262，RV-01a239c809df74599b501219fa5b274d）：一条语句读完一条分支连同它的来源链，往返次数与深度无关。
 * 只有查询文本与读回的行的形状；`pg-workspace.ts` 的加载器与 `team-app-store.ts` 的 Admin 存储共用。
 */
import type { TeamPull, TeamReview } from '@aiao/rx-plugin-team';
import type { Task } from '../model.js';

/**
 * 分支（`$3`）的来源链（`WITH RECURSIVE` 里的一项 `chain`），一条递归查询一次读出（RV-01a239c809df74599b501219fa5b274d）：沿另存所依据的分支
 * （`origin_task_id`）或被它接替的分支（`succeeded_from`，ADMIN-US-256，与 `approval.ts` 的 `originOf()` 同一口径）走，`depth` 是第几条来源
 * 分支（这条分支本身为 0），最多走到第 `$4` 条；`seen` 是走过的分支，成环时每条只走一次。每一步按主键找来源分支，读的行数只与上限有关。
 */
export const lineageChain = `chain AS (
    SELECT t.id, coalesce(t.origin_task_id, t.succeeded_from) AS origin, 0 AS depth, ARRAY[t.id] AS seen
    FROM admin_private.tasks t
    WHERE t.team_id = $1 AND t.app_id = $2 AND t.id = $3
    UNION ALL
    SELECT t.id, coalesce(t.origin_task_id, t.succeeded_from), chain.depth + 1, chain.seen || t.id FROM chain
    JOIN admin_private.tasks t ON t.team_id = $1 AND t.app_id = $2 AND t.id = chain.origin
    WHERE chain.depth < $4 AND t.id <> ALL (chain.seen)
  )`;

/** {@link lineageFactsSelect} 读回的一行。 */
export interface LineageRows {
  readonly tasks: readonly Pick<Task, 'id' | 'originTaskId' | 'succeededFrom'>[];
  readonly prs: readonly ({ readonly id: string; readonly taskId: string } & Pick<TeamPull, 'state' | 'draft'>)[];
  readonly reviews: readonly ({ readonly prId: string } & Pick<
    TeamReview,
    'reviewerId' | 'verdict' | 'dismissedReviewerId'
  >)[];
  readonly threads: readonly { readonly id: string; readonly prId: string }[];
}

/**
 * Admin 存储的 `lineage()` 的一条语句：来源链（{@link lineageChain}）、链上各条分支名下的变更请求、它们的审核记录与未解决的必须处理讨论，
 * 各聚成一个 JSON 数组。
 */
export const lineageFactsSelect = `WITH RECURSIVE ${lineageChain},
  prs AS (
    SELECT p.pull_id, p.state, p.draft, p.seq, chain.id AS task_id, chain.depth FROM chain
    JOIN rx_team.pulls p ON p.team_id = $1 AND p.app_id = $2 AND p.source_ref = 'tasks/' || chain.id
  )
  SELECT
    (SELECT coalesce(json_agg(json_build_object('id', t.id, 'originTaskId', t.origin_task_id,
        'succeededFrom', t.succeeded_from) ORDER BY chain.depth), '[]'::json)
      FROM chain JOIN admin_private.tasks t ON t.team_id = $1 AND t.app_id = $2 AND t.id = chain.id) AS tasks,
    (SELECT coalesce(json_agg(json_build_object('id', prs.pull_id, 'taskId', prs.task_id, 'state', prs.state,
        'draft', prs.draft) ORDER BY prs.depth, prs.seq), '[]'::json) FROM prs) AS prs,
    (SELECT coalesce(json_agg(json_build_object('prId', r.pull_id, 'reviewerId', r.reviewer_id, 'verdict', r.verdict,
        'dismissedReviewerId', r.dismissed_reviewer_id) ORDER BY r.seq), '[]'::json)
      FROM prs JOIN rx_team.reviews r ON r.team_id = $1 AND r.app_id = $2 AND r.pull_id = prs.pull_id) AS reviews,
    (SELECT coalesce(json_agg(json_build_object('id', th.id, 'prId', th.pr_id) ORDER BY th.seq), '[]'::json)
      FROM prs JOIN admin_private.threads th ON th.team_id = $1 AND th.app_id = $2 AND th.pr_id = prs.pull_id
      WHERE th.required AND NOT th.resolved) AS threads`;
