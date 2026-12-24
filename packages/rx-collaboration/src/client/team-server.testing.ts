import { TeamCommitError, type TeamCommitClient, type TeamSquashMerge } from '@aiao/rx-plugin-team';
import { locatedIssues } from '../derive.js';
import { CollaborationError, demand, type Command, type Identity } from '../model.js';
import type { CollaborationReader } from '../reader.js';
import type { AdminTestStack } from '../server/admin-stack.testing.js';
import { compositeHandler } from '../server/composite-handler.js';
import { commandHandler } from '../server/handler.js';
import { defaultQuota } from '../server/quota.js';
import type { WorkspaceReads } from '../server/workspace-reads.testing.js';
import { taskRef } from '../team-commands/request.js';
import { CommitDownloads } from './commit-download.js';
import type { ExchangeDownload } from './team-tasks.js';
import { exchangeRecordOf } from './team.testing.js';

/** 工作台主干的引用名（同 `server/repository.ts` 的 `adminTrunk`）。 */
const trunkRef = 'shared';

/**
 * 内存服务端上的平台下载替身（`TeamCommitClient.download()`），约定与只读函数 `rx_team_commit_page()` 相同：
 * 只收一个已知提交，它连同全部祖先不再下发，不在这条分支的第一父链上时拒绝（`ancestry`），没给时从根开始；提交父先于子，合并提交经
 * 第二父带进来的侧枝排在它前面；每页至多 `pageSize` 个，只在第一父链上的提交处断开，合并提交与它的侧枝不拆开；`head` 是分支此刻的头，
 * 分支不存在时为 null；主干的页带上页里的压缩合并。真实的 SQL 实现由集成测试覆盖。
 */
export function memoryCommits(space: WorkspaceReads, pageSize = 100): Pick<TeamCommitClient, 'download'> {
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
export function memoryDownload(space: WorkspaceReads, pageSize = 100): ExchangeDownload {
  const downloads = new CommitDownloads(() => memoryCommits(space, pageSize));
  const { teamId, appId } = space.state;
  return (branch, after) => downloads.page({ teamId, appId }, branch, after);
}

/** 浏览器发出的一次请求：方法、去掉 `base` 的路径与请求体的原文。 */
export interface SentRequest {
  readonly method: string;
  readonly path: string;
  readonly body: string | null;
}
/** 浏览器看到的服务端（{@link browserServer}）。 */
export interface BrowserServer {
  /** 交给浏览器的 `fetch` */
  readonly fetch: typeof globalThis.fetch;
  /** 收到的请求，按先后；自动重发的各算一次 */
  readonly sent: readonly SentRequest[];
  /**
   * 换掉接下来的回答；`deliver` 把这次请求照常交给服务端。不给时恢复照常。
   *
   * @param next - 怎么答
   */
  answer(next?: (deliver: () => Promise<Response>, request: SentRequest) => Promise<Response>): void;
}

/**
 * 浏览器经 HTTP 看到的整套内存服务端：与 Node、Edge 两个入口同一个组合入口，`/teams` 之下是挂着常设扩展的平台命令入口，其余是 Admin 的
 * 命令入口，两边在同一份内存状态上执行。令牌是 `stack.server.tokenOf(用户)`。
 *
 * @param stack - 内存里的整套服务端
 * @param base - 浏览器用的地址前缀（`CollaborationApi` 的 `base`）
 * @returns 见 {@link BrowserServer}
 *
 * @example
 * ```ts
 * const server = browserServer(stack, '/test');
 * vi.stubGlobal('fetch', server.fetch);
 * await controller.run({ type: 'policy', stages: [], expectedVersion: 1 });
 * server.sent.map(({ path }) => path); // ['/teams/team/apps/assets/receipts/pulls/…', '/teams/team/apps/assets/workbench/policy']
 * ```
 */
export function browserServer(stack: AdminTestStack, base: string): BrowserServer {
  const { url, tokenOf } = stack.server;
  const handler = compositeHandler({
    basePath: '',
    team: request => stack.fetch(request),
    admin: commandHandler({
      repository: {
        operation: (user, _teamId, _appId, command) =>
          stack.run(user, command, { now: Date.now(), id: () => crypto.randomUUID() })
      },
      identities: {
        verify: async token => {
          const found = Object.values(stack.state.members).find(({ id }) => tokenOf(id) === token);
          demand(found, 'unauthenticated', '请重新登录');
          return { id: found.id, email: found.email, verified: true };
        }
      },
      origins: [],
      publicConfig: { supabaseUrl: 'http://auth.test', supabaseKey: 'public-key', quota: defaultQuota }
    })
  });
  const sent: SentRequest[] = [];
  type Answer = NonNullable<Parameters<BrowserServer['answer']>[0]>;
  const usual: Answer = deliver => deliver();
  let answer = usual;
  return {
    sent,
    answer: (next = usual) => void (answer = next),
    fetch: async (input, init) => {
      const path = String(input).slice(base.length);
      const request = { method: init?.method ?? 'GET', path, body: (init?.body as string | undefined) ?? null };
      sent.push(request);
      return answer(() => handler(new Request(`${url}${path}`, init)), request);
    }
  };
}

/** 发命令时要读的几项（`CommandRoute` 的 `reads`），取自整套内存服务端此刻的状态；约定同 `reader.ts` 的同名方法。 */
export function stackReads(
  stack: AdminTestStack
): Pick<
  CollaborationReader,
  'receipt' | 'refHead' | 'pullRequest' | 'candidateSummary' | 'reviewBranch' | 'issueRecords'
> {
  const { state } = stack;
  /** 按标识取一行，没有的抛 `not_found`。 */
  const found = <T>(rows: Readonly<Record<string, T>>, id: string): T => {
    if (!Object.hasOwn(rows, id)) throw new CollaborationError('not_found', '内容不存在');
    return structuredClone(rows[id]);
  };
  const { tasks, prs, candidates, receipts } = state;
  return {
    receipt: async (_workspace, operationId) =>
      Object.hasOwn(receipts, operationId) ?
        { status: 'accepted', value: found(receipts, operationId).value }
      : { status: 'unknown' },
    refHead: async (_workspace, ref) => Object.values(tasks).find(({ id }) => taskRef(id) === ref)?.head ?? null,
    pullRequest: async (_workspace, prId) => (Object.hasOwn(prs, prId) ? found(prs, prId) : null),
    candidateSummary: async (_workspace, id) => found(candidates, id),
    reviewBranch: async (_workspace, taskId) => found(tasks, taskId),
    issueRecords: async (_workspace, source, ids, unique = []) => {
      const { schema, head, root } = state;
      return { schema, ...(await locatedIssues(stack.store, { head, root }, source, { schema, ids, unique })) };
    }
  };
}

/** 以某个身份在内存服务端执行一条命令（自带幂等键），返回命令结果。 */
export function memoryCommand(space: Pick<AdminTestStack, 'run'>, now = () => Date.now()) {
  let serial = 0;
  return (actor: Identity, command: Record<string, unknown>) =>
    space.run(actor, { operationId: `operation-${++serial}`, ...command } as Command, {
      now: now(),
      id: () => crypto.randomUUID()
    });
}
