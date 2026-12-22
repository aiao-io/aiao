/**
 * 提交的下载（ADMIN-US-290 阶段 E2）：经平台的提交交换（`TeamCommitClient.download()`，只读函数 `rx_team_commit_page()`）读主干或一条
 * 任务分支在某个已知提交之后的一页，把平台的错误换成 Admin 的说法。
 *
 * @remarks
 * 平台只收一个已知提交，它必须在这条分支的第一父链上：主干给本机主干头，任务分支给云端已确认的头，本机还没有时给 null、从根开始。
 * 它不在链上说明本机副本与云端对不上（云端恢复过备份、主干是重建的），按需要重新载入报出（ADMIN-US-236），不改从头再下载一遍。
 */
import {
  TeamCommitError,
  type TeamCommitClient,
  type TeamCommitPartition,
  type TeamSquashMerge
} from '@aiao/rx-plugin-team';
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { CollaborationError, demand } from '../model.js';
import { sessionExpired, sessionExpiredMessage } from '../read-source.js';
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

/** 没有执行权限（SQLSTATE）：下载函数只授给登录用户，令牌没了之后 supabase-js 退回匿名密钥，PostgREST 以 401 回绝。 */
const anonymousRefused = '42501';

/** 平台下载的错误换成 Admin 的说法；协议不符（记录解析不了）与不是平台给出的失败原样交回。 */
function failureOf(error: unknown, after: string | null): unknown {
  if (!(error instanceof TeamCommitError)) return error;
  if (error.code === 'forbidden') return new CollaborationError('forbidden', '当前用户没有操作权限');
  if (error.code === 'ancestry')
    return localCopyError({ subkind: 'reload', cause: error.code, branchId: null, commitId: after, entryCount: null });
  const code = error.details['code'];
  if (typeof code !== 'string') return error;
  return code === anonymousRefused || sessionExpired(0, code) ?
      new CollaborationError('unauthenticated', sessionExpiredMessage)
    : new CollaborationError('unavailable', '读取工作台数据失败，请稍后重试');
}

/** 提交的下载：绑定平台客户端，一次读一条分支的一页。 */
export class CommitDownloads {
  /** @param client - 平台的提交客户端，每次下载时取（认证接入之前没有） */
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
