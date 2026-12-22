import { TeamCommitError, type TeamCommitClient, type TeamSquashMerge } from '@aiao/rx-plugin-team';
import type { Command, Identity } from '../model.js';
import type { MemoryWorkspace } from '../server/memory.testing.js';
import { CommitDownloads } from './commit-download.js';
import type { ExchangeDownload } from './team-tasks.js';
import { exchangeRecordOf } from './team.testing.js';

/** 工作台主干的引用名（同 `server/repository.ts` 的 `adminTrunk`）。 */
const trunkRef = 'shared';

/**
 * 内存服务端（`MemoryWorkspace`）上的平台下载替身（`TeamCommitClient.download()`），约定与只读函数 `rx_team_commit_page()` 相同：
 * 只收一个已知提交，它连同全部祖先不再下发，不在这条分支的第一父链上时拒绝（`ancestry`），没给时从根开始；提交父先于子，合并提交经
 * 第二父带进来的侧枝排在它前面；每页至多 `pageSize` 个，只在第一父链上的提交处断开，合并提交与它的侧枝不拆开；`head` 是分支此刻的头，
 * 分支不存在时为 null；主干的页带上页里的压缩合并。真实的 SQL 实现由集成测试覆盖。
 */
export function memoryCommits(space: MemoryWorkspace, pageSize = 100): Pick<TeamCommitClient, 'download'> {
  const parents = (id: string) => space.store.record(id)?.parentIds ?? [];
  const headOf = (ref: string): string | null => {
    if (ref === trunkRef) return space.state.head;
    const id = ref.slice('tasks/'.length);
    return Object.hasOwn(space.state.tasks, id) ? space.state.tasks[id].head : null;
  };
  /** 一页主干版本里的压缩合并，各带它的合并预览。 */
  const squashesOf = async (ids: readonly string[]): Promise<TeamSquashMerge[]> => {
    const found = await space.store.commits(ids);
    return ids.flatMap(id => {
      const meta = found.get(id);
      if (meta?.kind !== 'normal' || meta.candidateId === undefined) return [];
      const { prId, source } = space.state.candidates[meta.candidateId];
      const sourceRef = `tasks/${space.state.prs[prId].taskId}`;
      return [{ commitId: id, pullId: prId, candidateId: meta.candidateId, sourceRef, sourceHead: source }];
    });
  };
  return {
    async download(_partition, { ref, afterCommitId, limit = pageSize }) {
      const head = headOf(ref);
      if (head === null) return { head, more: false, remaining: 0, commits: [] };
      const chain: string[] = [];
      let cursor: string | undefined = head;
      for (; cursor !== undefined && cursor !== afterCommitId; cursor = parents(cursor)[0]) chain.unshift(cursor);
      if (afterCommitId !== null && cursor === undefined)
        throw new TeamCommitError('ancestry', '已知提交不在这条分支的第一父链上', { ref });
      const skip = new Set<string>();
      const mark = (id: string) => {
        if (skip.has(id)) return;
        skip.add(id);
        parents(id).forEach(mark);
      };
      if (afterCommitId !== null) mark(afterCommitId);
      const emitted = new Set<string>();
      const groups = chain.map(id => {
        const group: string[] = [];
        const visit = (node: string) => {
          if (skip.has(node) || emitted.has(node)) return;
          emitted.add(node);
          parents(node).forEach(visit);
          group.push(node);
        };
        parents(id).slice(1).forEach(visit);
        emitted.add(id);
        group.push(id);
        return group;
      });
      const page: string[] = [];
      for (const group of groups) {
        if (page.length && page.length + group.length > limit) break;
        page.push(...group);
      }
      const squashes = ref === trunkRef ? await squashesOf(page) : [];
      return {
        head,
        more: page.length < groups.flat().length,
        remaining: groups.flat().length,
        commits: page.map(id => exchangeRecordOf(space.store.record(id)!)),
        ...(squashes.length && { squashes })
      };
    }
  };
}

/** 内存服务端上的下载：平台下载替身（{@link memoryCommits}）经与控制器同一个适配（{@link CommitDownloads}）。 */
export function memoryDownload(space: MemoryWorkspace, pageSize = 100): ExchangeDownload {
  const downloads = new CommitDownloads(() => memoryCommits(space, pageSize));
  const { teamId, appId } = space.state;
  return (branch, after) => downloads.page({ teamId, appId }, branch, after);
}

/** 以某个身份在内存服务端执行一条命令（自带幂等键），返回命令结果。 */
export function memoryCommand(space: MemoryWorkspace, now = () => Date.now()) {
  let serial = 0;
  return (actor: Identity, command: Record<string, unknown>) =>
    space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, {
      now: now(),
      id: () => crypto.randomUUID()
    });
}
