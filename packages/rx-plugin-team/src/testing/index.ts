/**
 * `@aiao/rx-plugin-team/testing`：可信替身（US-322）。领域引擎与命令入口是真的，只有存储在内存里、令牌换成一句话，
 * 供应用与三端绑定的用例在不起 Supabase 的情况下跑通成员矩阵、数据 PR 与提交交换的服务端结果。前端产物不引入它。
 * 命令入口的扩展（US-334）在这里同样成立：应用的状态随事务提交与回滚，`lockLog` 给出钩子相对平台锁的位置。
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
  type TeamCommitReceipt,
  type TeamJsonObject,
  type TeamWithExtension
} from '../commit-protocol.js';
import type { TeamMergePolicy } from '../pull-protocol.js';
import type { TeamChangeUnit } from '../pull-records.js';
import { teamCommitHandlerOf } from '../server/commit-handler.js';
import type { TeamServerExtension } from '../server/extension.js';
import { MemoryTeamDatabase } from './memory-team-database.js';

export {
  MemoryTeamDatabase,
  type MemoryTeamDatabaseOptions,
  type MemoryTeamExtension,
  type MemoryTeamState,
  type TeamLockEvent
} from './memory-team-database.js';

/**
 * 内存里的命令入口。
 *
 * @public
 */
export interface MemoryTeamServer<X = void, S = undefined> {
  /** 它的存储 */
  readonly database: MemoryTeamDatabase<X, S>;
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
   * @param request - 引用、预期头、提交（{@link teamTestCommit} 造的或工作树导出的）与交给扩展的 `meta`（US-334）
   */
  upload(
    userId: string,
    partition: TeamCommitPartition,
    request: {
      readonly ref: string;
      readonly expectedHead: string | null;
      readonly commits: readonly CommitExchangeRecord[];
      readonly meta?: TeamJsonObject;
    }
  ): Promise<TeamWithExtension<TeamCommitReceipt>>;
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
 * {@link memoryTeamServer} 的选项：应用存储不是 `void` 时必须给装了扩展的内存库。
 *
 * @public
 */
export type MemoryTeamServerOptions<X = void, S = undefined> = ([X] extends [void] ?
  {
    /** 存储，默认新建一个 */
    readonly database?: MemoryTeamDatabase<X, S>;
  }
: {
    /** 装了应用存储的内存库（US-334） */
    readonly database: MemoryTeamDatabase<X, S>;
  }) & {
  /** 命令入口的扩展（US-334），与 Node、Edge 两个入口装的是同一种 */
  readonly extension?: TeamServerExtension<X>;
  /** 应用的默认合并规则 */
  readonly defaultPolicy?: TeamMergePolicy;
  /** 关掉成员会话登记 schema（US-340），与 Node、Edge 两个入口的同名选项相同；登记改经 `deployTeamSchema()` 直接对 `database` */
  readonly deployOnlySchema?: boolean;
  /** 审核中推送当场重算（US-339），与 Node、Edge 两个入口的同名选项相同 */
  readonly regenerateOnPush?: boolean;
  /** 只有此刻还能审核的人的要求修改阻塞合并（US-322），与 Node、Edge 两个入口的同名选项相同 */
  readonly onlyActiveReviewersBlock?: boolean;
  /** 当前时刻（毫秒） */
  readonly now?: () => number;
};

const prefix = 'memory:';

/** 没给存储时新建一个：只在应用存储是 `void` 时走到这里（选项的类型保证）。 */
const defaultDatabase = <X, S>(): MemoryTeamDatabase<X, S> =>
  new MemoryTeamDatabase() as unknown as MemoryTeamDatabase<X, S>;

/**
 * 起一个内存里的命令入口：真的领域引擎与 fetch 风格的处理函数，存储是 {@link MemoryTeamDatabase}，令牌是 `memory:<用户>`。
 * 给了扩展（US-334）就交给同一个 `teamCommitHandler`：钩子的位置、回执、通知与 HTTP 映射都与 Node、Edge 两个入口相同。
 *
 * @param args - 选项（见 {@link MemoryTeamServerOptions}）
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
export function memoryTeamServer<X = void, S = undefined>(
  ...args: [X] extends [void] ? [options?: MemoryTeamServerOptions<X, S>] : [options: MemoryTeamServerOptions<X, S>]
): MemoryTeamServer<X, S> {
  const [options] = args;
  const database = options?.database ?? defaultDatabase<X, S>();
  const handler = teamCommitHandlerOf({
    database,
    extension: options?.extension,
    origins: [],
    now: options?.now,
    defaultPolicy: options?.defaultPolicy,
    deployOnlySchema: options?.deployOnlySchema,
    regenerateOnPush: options?.regenerateOnPush,
    onlyActiveReviewersBlock: options?.onlyActiveReviewersBlock,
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
        commits: request.commits.map(serializeCommitExchangeRecord),
        ...(request.meta === undefined ? {} : { meta: request.meta })
      };
      const target = `${url}/teams/${encodeURIComponent(partition.teamId)}/apps/${encodeURIComponent(partition.appId)}/commits`;
      const response = await handler(
        new Request(target, {
          method: 'POST',
          headers: { authorization: `Bearer ${prefix}${userId}`, 'content-type': 'application/json' },
          body: JSON.stringify(body)
        })
      );
      if (response.ok) return (await response.json()) as TeamWithExtension<TeamCommitReceipt>;
      const failure = (await response.json()) as TeamCommitErrorBody;
      throw new TeamCommitError(failure.error, failure.message, failure.details);
    }
  };
}
