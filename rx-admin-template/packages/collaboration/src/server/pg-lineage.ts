/**
 * @fileoverview 来源链的查询（ADMIN-US-262，RV-01a239c809df74599b501219fa5b274d）：一条语句读完一条分支连同它的来源链，往返次数与深度无关。
 * 只有查询文本与读回的行的形状；`pg-workspace.ts` 的加载器与 `team-app-store.ts` 的 Admin 存储共用。
 */
import type { TeamPull, TeamReview } from '@aiao/rx-plugin-team';
import type { Task } from '../model.js';

/**
 * 按主键（团队 `$1`、应用 `$2` 与标识）取一行的子查询，来源链的每一步与最后的读取都经它从链上的分支出发。条件是主键三列整体的范围比较，两端
 * 是同一个键（即相等），再按主键排序、只取一行。不写成三列各自相等：还没有统计信息，或团队是统计信息收集之后才来的，规划器估「团队与应用都
 * 相等」的只有一行，就会走团队与应用打头的别的索引（`tasks_owner`、`task_states_owner`），读遍工作台的全部分支再筛标识。现成的主键顺序只有
 * 主键索引给得出；团队与应用写成标量子查询，规划器估行数时不看它们的值，有没有统计信息都是同一个计划。例外是规划器按统计信息估出整张表很小，
 * 这时每次查找可能直接读完整张表：统计信息与现状相符时只在几十行、几页以内（实测至多 40 行、5 页）；表里只有几行时收集、之后还没有更新的，
 * 到几百行也会（实测至多 600 行）。
 *
 * @param table - 表名，主键（或给了 `partial` 时的那条唯一索引）是团队、应用与 `key` 三列
 * @param key - 第三列
 * @param value - 标识的 SQL 表达式；引用链上的行时，调用处写 `LATERAL`
 * @param partial - 唯一索引带条件时（`WHERE`）写它的条件，列名前缀 `x.`；主键不写
 * @returns 带括号的子查询，至多一行
 */
export const rowByKey = (table: string, key: string, value: string, partial?: string) => `(
    SELECT x.* FROM ${table} x
    WHERE (x.team_id, x.app_id, x.${key})
      BETWEEN ((SELECT $1), (SELECT $2), ${value}) AND ((SELECT $1), (SELECT $2), ${value})${partial === undefined ? '' : ` AND ${partial}`}
    ORDER BY x.team_id, x.app_id, x.${key} LIMIT 1
  )`;

/**
 * 分支（`$3`）的来源链（`WITH RECURSIVE` 里的一项 `chain`），一条递归查询一次读出（RV-01a239c809df74599b501219fa5b274d）：沿另存所依据的分支
 * （`origin_task_id`）或被它接替的分支（`succeeded_from`，ADMIN-US-256，与 `approval.ts` 的 `originOf()` 同一口径）走，`depth` 是第几条来源
 * 分支（这条分支本身为 0），最多走到第 `$4` 条；`seen` 是走过的分支，成环时每条只走一次。每一步按主键找一条来源分支，读的行数只随来源链的
 * 长度走，与工作台里有多少条分支无关（怎么保证与仅有的例外见 {@link rowByKey}）。
 */
export const lineageChain = `chain AS (
    SELECT t.id, coalesce(t.origin_task_id, t.succeeded_from) AS origin, 0 AS depth, ARRAY[t.id] AS seen
    FROM ${rowByKey('admin_private.tasks', 'id', '$3')} t
    UNION ALL
    SELECT t.id, coalesce(t.origin_task_id, t.succeeded_from), chain.depth + 1, chain.seen || t.id FROM chain
    CROSS JOIN LATERAL ${rowByKey('admin_private.tasks', 'id', 'chain.origin')} t
    WHERE chain.depth < $4 AND chain.origin <> ALL (chain.seen)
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
 * 各聚成一个 JSON 数组。分支登记从链上的分支出发按主键找；变更请求、审核记录与讨论怎么连由规划器定，读的行数仍可能随工作台里变更请求的条数
 * 增长。
 */
export const lineageFactsSelect = `WITH RECURSIVE ${lineageChain},
  prs AS (
    SELECT p.pull_id, p.state, p.draft, p.seq, chain.id AS task_id, chain.depth FROM chain
    JOIN rx_team.pulls p ON p.team_id = $1 AND p.app_id = $2 AND p.source_ref = 'tasks/' || chain.id
  )
  SELECT
    (SELECT coalesce(json_agg(json_build_object('id', t.id, 'originTaskId', t.origin_task_id,
        'succeededFrom', t.succeeded_from) ORDER BY chain.depth), '[]'::json)
      FROM chain CROSS JOIN LATERAL ${rowByKey('admin_private.tasks', 'id', 'chain.id')} t) AS tasks,
    (SELECT coalesce(json_agg(json_build_object('id', prs.pull_id, 'taskId', prs.task_id, 'state', prs.state,
        'draft', prs.draft) ORDER BY prs.depth, prs.seq), '[]'::json) FROM prs) AS prs,
    (SELECT coalesce(json_agg(json_build_object('prId', r.pull_id, 'reviewerId', r.reviewer_id, 'verdict', r.verdict,
        'dismissedReviewerId', r.dismissed_reviewer_id) ORDER BY r.seq), '[]'::json)
      FROM prs JOIN rx_team.reviews r ON r.team_id = $1 AND r.app_id = $2 AND r.pull_id = prs.pull_id) AS reviews,
    (SELECT coalesce(json_agg(json_build_object('id', th.id, 'prId', th.pr_id) ORDER BY th.seq), '[]'::json)
      FROM prs JOIN admin_private.threads th ON th.team_id = $1 AND th.app_id = $2 AND th.pr_id = prs.pull_id
      WHERE th.required AND NOT th.resolved) AS threads`;
