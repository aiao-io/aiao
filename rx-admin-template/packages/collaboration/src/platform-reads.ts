/**
 * @fileoverview 浏览器读取经平台命令入口的 GET 与平台的下载函数（ADMIN-US-290 阶段 E2，D-49 第 2 项）：变更请求、候选、审核、收件箱、回执与
 * 提交下发的平台部分都从这里读，Admin 自己的附属数据（订阅者、审核标识、冲突选择与检查等）仍经 {@link ReadSource} 读 Admin 的只读投影，
 * 在 `reader.ts` 里按标识拼起来。候选在平台的列（基准、来源、目标、版本、批准归属、生成者与时间）读 `GET pulls/:id/candidates/:cid`，候选到变更请求
 * 的对应与 Admin 形状的冲突选择、检查与变更读 Admin 附表的投影 `admin_candidate_meta`（只读 Admin 的表，不读平台存储）。
 */
import {
  TeamCommitClient,
  TeamCommitError,
  TeamPullClient,
  teamApprovalStagesOf,
  type TeamCandidate,
  type TeamPull,
  type TeamReview,
  type TeamWorkbench
} from '@aiao/rx-plugin-team';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CollaborationError, demand, type Policy, type PreviewStamp, type PullRequest } from './model.js';
import { sessionExpiredMessage } from './read-source.js';
import { type CandidateMetaRow, type CandidateRow, type PrRow, type ReviewRow } from './rows.js';

/**
 * 读取要用的平台入口：命令入口的 GET（{@link TeamPullClient} 的读取方法）与提交下发（{@link TeamCommitClient.download}）。
 * 浏览器里是 {@link browserPlatformReads} 建的真实客户端，测试里是内存替身或经 `teamCommitHandler` 的进程内客户端。
 */
export interface PlatformReads {
  /** 数据 PR 的读取：分页列表、读一个 PR（带审核记录与当前候选）、收件箱、回执、按标识读候选，以及工作台（数据模式版本与审批策略）。 */
  readonly pulls: Pick<TeamPullClient, 'listPage' | 'read' | 'inbox' | 'receipt' | 'candidate' | 'workbench'>;
  /** 提交下发：某个已知提交之后的一页。 */
  readonly commits: Pick<TeamCommitClient, 'download'>;
}

/** {@link browserPlatformReads} 的选项。 */
export interface BrowserPlatformOptions {
  /** 以当前用户身份连接的 Supabase 客户端：提交下发经它调平台的 `rx_team_commit_page`。 */
  readonly supabase: SupabaseClient;
  /** 命令入口的地址：与 `CollaborationApi` 同一个前缀，平台的命令处理函数挂在它下面的 `teams/:teamId/apps/:appId/...`。 */
  readonly url: string;
  /** 取当前会话的访问令牌。 */
  readonly accessToken: () => Promise<string | null | undefined>;
  /** 发请求用的 fetch，默认全局 `fetch`（验收脚本用它统计响应字节）。 */
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * 浏览器的平台入口：平台的两个客户端，共用同一个地址与令牌。
 *
 * @param options - 见 {@link BrowserPlatformOptions}
 * @returns 读取用的平台入口
 */
export function browserPlatformReads(options: BrowserPlatformOptions): PlatformReads {
  return {
    pulls: new TeamPullClient({ url: options.url, accessToken: options.accessToken, fetch: options.fetch }),
    commits: new TeamCommitClient({
      supabase: options.supabase,
      url: options.url,
      accessToken: options.accessToken,
      fetch: options.fetch
    })
  };
}

/** 平台读取的失败换成协作错误：会话失效、无权访问、不存在与已知提交不在第一父链上原样保留错误码，其余（网关、服务端错误）按暂不可用。其它异常原样抛出。 */
export function platformFailure(error: unknown): unknown {
  if (!(error instanceof TeamCommitError)) return error;
  if (error.code === 'unauthenticated') return new CollaborationError('unauthenticated', sessionExpiredMessage);
  if (error.code === 'forbidden') return new CollaborationError('forbidden', '当前用户没有操作权限');
  if (error.code === 'not_found') return new CollaborationError('not_found', '读取的内容不存在', error.details);
  if (error.code === 'ancestry')
    return new CollaborationError('ancestry', '已知版本不在这条分支的第一父链上', error.details);
  return new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试');
}

/** 按来源引用 `tasks/<分支>` 取分支标识；引用不是任务分支即内部错误（Admin 的变更请求都来自任务分支）。 */
export function taskIdOf(sourceRef: string): string {
  demand(sourceRef.startsWith('tasks/'), 'unavailable', '变更请求的来源不是分支', { sourceRef });
  return sourceRef.slice('tasks/'.length);
}
/** 平台 PR 的 Admin 状态：打开着的草稿 draft、打开着的 review，其余 closed、merged。 */
export const statusOf = (pull: Pick<TeamPull, 'state' | 'draft'>): PullRequest['status'] =>
  pull.state === 'open' ?
    pull.draft ?
      'draft'
    : 'review'
  : pull.state;

/**
 * 平台工作台的审批策略换成 Admin 的策略：版本是平台的规则版本，阶段按平台的推出规则补全标识与前置（Admin 登记的规则都带），保留批准只在打开时写。
 *
 * @param workbench - 平台的工作台
 * @returns Admin 的审批策略
 */
export const policyOf = (workbench: TeamWorkbench): Policy => ({
  version: workbench.policyRevision,
  stages: teamApprovalStagesOf(workbench.policy).map(stage => ({
    id: stage.id,
    name: stage.name,
    minimum: stage.minimum,
    reviewers: [...stage.reviewers],
    after: [...stage.after]
  })),
  ...(workbench.policy.keepApprovals && { keepApprovals: true })
});

/** Admin 附表 `pull_meta` 经只读投影 `admin_pull_meta` 读出的行。 */
export interface PullMetaRow {
  id: string;
  candidate_id: string | null;
  subscribers: string[];
}
/** Admin 附表 `review_meta` 经只读投影 `admin_review_meta` 读出的行。 */
export interface ReviewMetaRow {
  pr_id: string;
  seq: string | number;
  id: string;
  source: string | null;
  revision: number;
  stage_id: string;
}

/**
 * 平台 PR 与 Admin 附表拼成变更请求的行：状态、来源分支、说明与自动合并按平台，订阅者按附表，修订号是平台的修订号（客户端发命令时作预期值）。
 *
 * @param pull - 平台的 PR
 * @param meta - Admin 附表的行
 * @returns 变更请求行
 */
export const pullRowOf = (pull: TeamPull, meta: Pick<PullMetaRow, 'subscribers'>): PrRow => ({
  id: pull.pullId,
  task_id: taskIdOf(pull.sourceRef),
  author_id: pull.authorId,
  title: pull.title,
  description: pull.description ?? '',
  target: 'shared',
  status: statusOf(pull),
  revision: pull.revision,
  candidate_id: pull.candidateId,
  subscribers: meta.subscribers,
  auto_merge_by: pull.autoMerge?.enabledBy ?? null,
  auto_merge_generation: pull.autoMerge?.generation ?? null,
  auto_merge_source: pull.autoMerge?.sourceHead ?? null
});

/**
 * 平台审核与 Admin 附表拼成审核行：结论、审核者、候选、代次、理由与时间按平台，标识、来源头、Admin 的审核修订号与阶段按附表。
 *
 * @param review - 平台的审核（带接受顺序 `seq`）
 * @param prId - 所属的变更请求
 * @param meta - Admin 附表里同一个接受顺序的行
 * @returns 审核行
 */
export const reviewRowOf = (review: TeamReview, prId: string, meta: ReviewMetaRow): ReviewRow => ({
  id: meta.id,
  pr_id: prId,
  reviewer_id: review.reviewerId,
  source: meta.source,
  candidate_id: review.candidateId,
  stage_id: meta.stage_id,
  decision: review.verdict,
  generation: review.generation,
  revision: meta.revision,
  reason: review.reason,
  at: Date.parse(review.createdAt),
  dismissed_reviewer_id: review.dismissedReviewerId
});

/**
 * 平台候选与 Admin 附表拼成候选行：基准、来源、目标、版本、批准归属、生成者与时间按平台（批准归属是自己时为空，生成时间取毫秒），冲突选择、
 * 冲突、检查与覆盖标注按附表（Admin 的形状）；变更按 `changes`（摘要读取没有变更，调用方传空数组）。
 *
 * @param candidate - 平台的候选
 * @param meta - Admin 附表的行
 * @param changes - Admin 存储的变更
 * @returns 候选行
 */
export const candidateRowOf = (
  candidate: TeamCandidate,
  meta: CandidateMetaRow,
  changes: CandidateRow['changes']
): CandidateRow => ({
  id: candidate.candidateId,
  pr_id: candidate.pullId,
  base: candidate.base,
  source: candidate.source,
  target: candidate.target,
  schema_version: candidate.schemaVersion,
  policy_version: candidate.policyRevision,
  approval_base_id: candidate.approvalBase === candidate.candidateId ? null : candidate.approvalBase,
  resolutions: meta.resolutions,
  conflicts: meta.conflicts,
  checks: meta.checks,
  actor_id: candidate.createdBy,
  at: Date.parse(candidate.createdAt),
  changes,
  overrides: meta.overrides
});

/**
 * 平台候选的预览摘要（ADMIN-US-262「预览待刷新」）：标识、分支版本、主干版本、策略修订与数据模式版本，判定是否仍是当前的只要这些（`preview.ts`）。
 *
 * @param candidate - 平台的候选
 * @returns 预览摘要
 */
export const stampOf = (candidate: TeamCandidate): PreviewStamp => ({
  id: candidate.candidateId,
  source: candidate.source,
  target: candidate.target,
  policyVersion: candidate.policyRevision,
  schemaVersion: candidate.schemaVersion
});
