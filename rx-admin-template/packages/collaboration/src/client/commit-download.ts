/**
 * 提交的下载（ADMIN-US-290 阶段 E2）：经平台的提交交换（`TeamCommitClient.download()`，只读函数 `rx_team_commit_page()`）读主干或一条
 * 任务分支在某个已知提交之后的一页，把平台的错误换成 Admin 的说法。
 *
 * @remarks
 * 平台只收一个已知提交，它必须在这条分支的第一父链上：主干给本机主干头，任务分支给云端已确认的头，本机还没有时给 null、从根开始。
 * 它不在链上说明本机副本与云端对不上（云端恢复过备份、主干是重建的），按需要重新载入报出（ADMIN-US-236），不改从头再下载一遍。
 */
import {
  TeamCommitClient,
  TeamCommitError,
  type TeamCommitPartition,
  type TeamSquashMerge
} from '@aiao/rx-plugin-team';
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { SupabaseClient } from '@supabase/supabase-js';
import { CollaborationError, demand } from '../model.js';
import { readFailure } from '../read-source.js';
import { localCopyError } from './local-copy-repair.js';

/** 下载要读的分支：共享分支（主干），或某个任务分支。 */
export type ExchangeBranch = { readonly branch: 'shared' } | { readonly taskId: string };

/**
 * 下载的一页：`commits` 是已知提交之后、到 `head` 为止要导入的交换记录（父先于子，最后一个是这一页的头，合并提交带进来的侧枝排在它前面），
 * 可以原样交给 `importCommits()`；`more` 时以这一页的最后一个接着读。
 */
export interface ExchangePage {
  /** 读取时这条分支的头 */
  readonly head: string;
  readonly more: boolean;
  /** 从已知提交之后到分支头还要下发的版本数（含本页，ADMIN-US-239）：首次载入按它算总数。没给时总数未知 */
  readonly remaining?: number;
  readonly commits: readonly CommitExchangeRecord[];
  /** 这一页里主干上的合并版本与它们依据的合并预览（ADMIN-US-275）；没有时缺省 */
  readonly squashes?: readonly TeamSquashMerge[];
}

/** 下载函数拒绝已知提交时报的错误说明：平台客户端按它抛 `ancestry`。 */
const ancestryRefused = 'ancestry';

/** 平台下载的错误换成 Admin 的说法；协议不符（记录解析不了）与不是平台给出的失败原样交回。 */
function failureOf(error: unknown, after: string | null): unknown {
  if (!(error instanceof TeamCommitError)) return error;
  if (error.code === 'forbidden') return new CollaborationError('forbidden', '当前用户没有操作权限');
  if (error.code === 'ancestry')
    return localCopyError({ subkind: 'reload', cause: error.code, branchId: null, commitId: after, entryCount: null });
  return error;
}

/**
 * 当前会话的平台下载客户端，读取失败与其余读取同一口径（`readFailure()`）：平台客户端抛出的错误不带 HTTP 状态，网关的回答（HTML 页、
 * 它自己的 JSON）又没有错误码，只凭平台的错误分不出会话失效与暂不可用，所以在 `rpc()` 交回结果时就换成协作错误。
 *
 * @param auth - 当前会话的 supabase-js 客户端
 * @param url - 命令入口的地址（平台客户端的必填项，下载不用它）
 * @returns 只能下载的平台客户端
 */
export function downloadClient(auth: SupabaseClient, url: string): Pick<TeamCommitClient, 'download'> {
  const rpc = async (fn: string, args: Readonly<Record<string, unknown>>) => {
    const answer = await auth.rpc(fn, args);
    if (answer.error && answer.error.message !== ancestryRefused) throw readFailure(answer.status, answer.error.code);
    return answer;
  };
  // 下载只用到 supabase-js 的 rpc()
  return new TeamCommitClient({ supabase: { rpc } as unknown as SupabaseClient, url });
}

/** 提交的下载：绑定平台客户端，一次读一条分支的一页。 */
export class CommitDownloads {
  /** @param client - 平台的下载客户端（{@link downloadClient}），每次下载时取（认证接入之前没有） */
  constructor(private readonly client: () => Pick<TeamCommitClient, 'download'>) {}

  /**
   * 读一条分支在 `after` 之后的一页。
   *
   * @param partition - 工作台（团队与应用）
   * @param branch - 主干或某个任务分支
   * @param after - 本机已有的、这条分支第一父链上的最后一个提交；还没有时为 null，从根开始
   * @returns 这一页
   * @throws {@link CollaborationError} 不是可读成员（`forbidden`）、分支不存在（`not_found`）、会话失效（`unauthenticated`）、
   *   暂时读不到（`unavailable`）；已知提交不在这条分支上时是本机副本错误（{@link localCopyError}，需要重新载入）
   */
  async page(partition: TeamCommitPartition, branch: ExchangeBranch, after: string | null): Promise<ExchangePage> {
    const ref = 'taskId' in branch ? `tasks/${branch.taskId}` : branch.branch;
    const { teamId, appId } = partition;
    const { head, ...page } = await this.client()
      .download({ teamId, appId }, { ref, afterCommitId: after })
      .catch((error: unknown) => {
        throw failureOf(error, after);
      });
    demand(head !== null, 'not_found', '分支不存在');
    return { head, ...page };
  }
}
