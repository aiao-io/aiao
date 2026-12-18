/**
 * `@aiao/rx-plugin-team/testing`：可信替身（US-322）。领域引擎与命令入口是真的，只有存储在内存里、令牌换成一句话，
 * 供应用与三端绑定的用例在不起 Supabase 的情况下跑通成员矩阵、数据 PR 与提交交换的服务端结果。前端产物不引入它。
 *
 * @packageDocumentation
 */
import {
  computeCommitExchangeRecordFingerprint,
  serializeCommitExchangeRecord,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import { SupabaseJwtError } from '@aiao/supabase-jwt';
import {
  TeamCommitError,
  type TeamCommitErrorBody,
  type TeamCommitPartition,
  type TeamCommitReceipt
} from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import type { TeamChangeUnit } from '../pull-records.js';
import { teamCommitHandler } from '../server/commit-handler.js';
import { MemoryTeamDatabase } from './memory-team-database.js';

export { MemoryTeamDatabase, type MemoryTeamState } from './memory-team-database.js';

/**
 * 内存里的命令入口。
 *
 * @public
 */
export interface MemoryTeamServer {
  /** 它的存储 */
  readonly database: MemoryTeamDatabase;
  /** 命令入口的地址（交给 `TeamPullClient` / `TeamCommitClient` 的 `url`） */
  readonly url: string;
  /** 把请求交给命令入口的 fetch（交给客户端的 `fetch`） */
  readonly fetch: typeof globalThis.fetch;
  /**
   * 某个用户的访问令牌：只有这个替身认，形如 `memory:<用户标识>`。
   *
   * @param userId - 用户
   */
  tokenOf(userId: string): string;
  /**
   * 以某个用户上传一批提交（经命令入口，与 `TeamCommitClient.upload` 同一个接口），成功交回回执，被拒抛 `TeamCommitError`。
   *
   * @param userId - 上传者
   * @param partition - 分区
   * @param request - 引用、预期头与提交（{@link teamTestCommit} 造的或工作树导出的）
   */
  upload(
    userId: string,
    partition: TeamCommitPartition,
    request: {
      readonly ref: string;
      readonly expectedHead: string | null;
      readonly commits: readonly CommitExchangeRecord[];
    }
  ): Promise<TeamCommitReceipt>;
}

/**
 * 造一个交换记录形态的提交（不经工作树）：没有父即分区的根（基线、没有作者），否则是普通提交；内容指纹按平台的函数算。
 *
 * @param draft - 提交 ID、父、作者与单元
 * @returns 交换记录
 *
 * @public
 */
export function teamTestCommit(draft: {
  readonly commitId: string;
  readonly parentId: string | null;
  readonly authorId: string | null;
  readonly units?: readonly TeamChangeUnit[];
  readonly message?: string;
}): CommitExchangeRecord {
  const record = {
    commitId: draft.commitId,
    parentIds: draft.parentId === null ? [] : [draft.parentId],
    kind: draft.parentId === null ? ('baseline' as const) : ('normal' as const),
    message: draft.message ?? draft.commitId,
    authorId: draft.parentId === null ? null : draft.authorId,
    createdAt: new Date('2026-12-18T00:00:00.000Z'),
    units: [...(draft.units ?? [])]
  };
  return { ...record, contentFingerprint: computeCommitExchangeRecordFingerprint(record) };
}

/**
 * {@link memoryTeamServer} 的选项。
 *
 * @public
 */
export interface MemoryTeamServerOptions {
  /** 存储，默认新建一个 */
  readonly database?: MemoryTeamDatabase;
  /** 应用的默认合并规则 */
  readonly defaultPolicy?: TeamMergePolicy;
  /** 当前时刻（毫秒） */
  readonly now?: () => number;
}

const prefix = 'memory:';

/**
 * 起一个内存里的命令入口：真的领域引擎与 fetch 风格的处理函数，存储是 {@link MemoryTeamDatabase}，令牌是 `memory:<用户>`。
 *
 * @param options - 见 {@link MemoryTeamServerOptions}
 * @returns 见 {@link MemoryTeamServer}
 *
 * @example
 * ```ts
 * const server = memoryTeamServer();
 * server.database.member('acme', alice, ['read', 'edit']);
 * const pulls = new TeamPullClient({ url: server.url, fetch: server.fetch, accessToken: async () => server.tokenOf(alice) });
 * ```
 *
 * @public
 */
export function memoryTeamServer(options: MemoryTeamServerOptions = {}): MemoryTeamServer {
  const database = options.database ?? new MemoryTeamDatabase();
  const handler = teamCommitHandler({
    database,
    origins: [],
    now: options.now,
    defaultPolicy: options.defaultPolicy,
    verifier: {
      verify: async token => {
        if (!token.startsWith(prefix)) throw new SupabaseJwtError('invalid');
        return { sub: token.slice(prefix.length) };
      }
    }
  });
  const url = 'https://memory.team.test';
  return {
    database,
    url,
    fetch: (input, init) => handler(new Request(input, init)),
    tokenOf: userId => `${prefix}${userId}`,
    upload: async (userId, partition, request) => {
      const body = {
        operationId: crypto.randomUUID(),
        ref: request.ref,
        expectedHead: request.expectedHead,
        commits: request.commits.map(serializeCommitExchangeRecord)
      };
      const target = `${url}/teams/${encodeURIComponent(partition.teamId)}/apps/${encodeURIComponent(partition.appId)}/commits`;
      const response = await handler(
        new Request(target, {
          method: 'POST',
          headers: { authorization: `Bearer ${prefix}${userId}`, 'content-type': 'application/json' },
          body: JSON.stringify(body)
        })
      );
      if (response.ok) return (await response.json()) as TeamCommitReceipt;
      const failure = (await response.json()) as TeamCommitErrorBody;
      throw new TeamCommitError(failure.error, failure.message, failure.details);
    }
  };
}
