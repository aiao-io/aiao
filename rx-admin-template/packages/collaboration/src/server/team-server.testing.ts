/**
 * @fileoverview 平台内存命令入口的测试驾驶（ADMIN-US-290 阶段 C，构建计划 S2）：经 `@aiao/rx-plugin-team/testing` 的
 * `memoryTeamServer()` 发真的 HTTP 请求（与 Node、Edge 两个入口同一个处理函数），Admin 的纯模块（事件归一、扩展、规则）在它上面
 * 拿到平台真正交出的事件与状态。主干名是 Admin 的 `shared`，根是没有父、没有作者、没有单元的 `baseline`。
 */
import type { TeamMergePolicy, TeamSchemaManifest } from '@aiao/rx-plugin-team';
import {
  deployTeamSchema,
  TeamCommitError,
  type TeamCommitErrorBody,
  type TeamCommitPartition,
  type TeamServerExtension
} from '@aiao/rx-plugin-team/server';
import {
  MemoryTeamDatabase,
  memoryTeamServer,
  teamTestCommit,
  type MemoryTeamServer
} from '@aiao/rx-plugin-team/testing';
import { serializeCommitExchangeRecord, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';

/** 平台的变更单元。 */
export type TeamUnit = CommitExchangeRecord['units'][number];

/** 主干名：Admin 的共享分支。 */
export const trunkRef = 'shared';
/** 分区：一个团队下的一个应用。 */
export const deskPartition: TeamCommitPartition = { teamId: 'acme', appId: 'admin' };
/** 驾驶里的成员与权限。 */
export const deskMembers = {
  owner: 'u-owner',
  colleague: 'u-colleague',
  reviewer: 'u-reviewer',
  second: 'u-second',
  merger: 'u-merger',
  admin: 'u-admin'
} as const;
const deskPermissions: Readonly<Record<string, readonly string[]>> = {
  [deskMembers.owner]: ['read', 'edit', 'comment'],
  [deskMembers.colleague]: ['read', 'edit', 'comment'],
  [deskMembers.reviewer]: ['read', 'comment', 'review'],
  [deskMembers.second]: ['read', 'comment', 'review'],
  [deskMembers.merger]: ['read', 'edit', 'comment', 'review', 'merge'],
  [deskMembers.admin]: ['read', 'edit', 'comment', 'review', 'merge', 'manage']
};

/** 驾驶的清单：一个实体 `Price`（命名空间 `public`），名称必填、唯一，金额是数字。 */
export const deskSchema: TeamSchemaManifest = {
  version: 1,
  entities: [
    {
      namespace: 'public',
      entity: 'Price',
      fields: [
        { name: 'name', required: true, unique: true, type: 'string' },
        { name: 'amount', type: 'number' }
      ]
    }
  ]
};

/** 一个 `Price` 的变更单元。 */
export function priceUnit(
  operation: TeamUnit['operation'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): TeamUnit {
  return {
    unitId: `${entityId}-${operation}-${JSON.stringify(patch)}`,
    transactionId: null,
    namespace: 'public',
    entity: 'Price',
    entityId,
    operation,
    patch,
    inversePatch,
    origin: 'local'
  };
}

/** {@link TeamDesk} 的选项。 */
export interface TeamDeskOptions<X, S> {
  /** 装了应用存储的内存库；不给时新建一个不带应用存储的 */
  readonly database?: MemoryTeamDatabase<X, S>;
  readonly extension?: TeamServerExtension<X>;
  /** 审核中推送当场重算（US-339） */
  readonly regenerateOnPush?: boolean;
  /** 只有此刻还能审核的人的要求修改阻塞合并（US-322）；挂着 Admin 扩展的都打开，同部署 */
  readonly onlyActiveReviewersBlock?: boolean;
  /** 部署的清单；不给时是 {@link deskSchema} */
  readonly schema?: TeamSchemaManifest;
  /** 命令入口的当前时刻（毫秒）；不给时是机器的时钟 */
  readonly now?: () => number;
}

/**
 * 内存命令入口上的一个工作台：成员按 {@link deskMembers} 建好，{@link TeamDesk.open} 部署清单、设合并规则并上传主干的根。
 * 每条命令经 HTTP 发给命令入口；被拒时抛出带平台错误码与细节的 `TeamCommitError`。
 */
export class TeamDesk<X = void, S = undefined> {
  #operations = 0;
  #commits = 0;
  readonly #schema: TeamSchemaManifest;
  readonly server: MemoryTeamServer<X, S>;
  readonly partition = deskPartition;

  /** 内存库。 */
  get database(): MemoryTeamDatabase<X, S> {
    return this.server.database;
  }

  constructor(options: TeamDeskOptions<X, S> = {}) {
    const database = options.database ?? (new MemoryTeamDatabase() as unknown as MemoryTeamDatabase<X, S>);
    this.#schema = options.schema ?? deskSchema;
    for (const [userId, permissions] of Object.entries(deskPermissions))
      database.member(deskPartition.teamId, userId, permissions);
    // 选项的类型按 X 是否为 void 分成两种，泛型的 X 解不开，这里按「必给存储」的那一种传
    const start = memoryTeamServer as (options: object) => MemoryTeamServer<X, S>;
    this.server = start({
      database,
      extension: options.extension,
      regenerateOnPush: options.regenerateOnPush,
      onlyActiveReviewersBlock: options.onlyActiveReviewersBlock,
      deployOnlySchema: true,
      now: options.now
    });
  }

  /** 新的操作 ID。 */
  operation(): string {
    return `op-${++this.#operations}`;
  }

  /**
   * 部署清单（部署身份）、按需设合并规则，再以所有者上传主干的根。
   *
   * @param policy - 合并规则；不给时是平台默认（一个阶段一人批准）
   * @returns 主干的根
   */
  async open(policy?: TeamMergePolicy): Promise<string> {
    await deployTeamSchema({
      database: this.database,
      partition: this.partition,
      deployId: 'deploy:test',
      schema: this.#schema,
      trunk: trunkRef,
      ...(policy === undefined ? {} : { defaultPolicy: policy })
    });
    const root = teamTestCommit({ commitId: 'root', parentId: null, authorId: null });
    await this.push(deskMembers.admin, trunkRef, null, [root]);
    return root.commitId;
  }

  /**
   * 以某个用户发一条命令。
   *
   * @param userId - 调用者
   * @param path - 分区之下的路径（如 `pulls/submit`）
   * @param body - 请求体；`operationId` 不给时自动补上
   * @returns 响应体
   */
  async post<T>(userId: string, path: string, body: Record<string, unknown>): Promise<T> {
    const payload = { operationId: this.operation(), ...body };
    return this.#send<T>(userId, 'POST', path, payload);
  }

  /** 以某个用户读（`GET`）。 */
  async get<T>(userId: string, path: string): Promise<T> {
    return this.#send<T>(userId, 'GET', path, undefined);
  }

  /** 以某个用户上传一批提交（可带交给扩展的 `meta`）。 */
  async push(
    userId: string,
    ref: string,
    expectedHead: string | null,
    commits: readonly CommitExchangeRecord[],
    meta?: Record<string, unknown>
  ) {
    return this.post<{ head: string }>(userId, 'commits', {
      ref,
      expectedHead,
      commits: commits.map(serializeCommitExchangeRecord),
      ...(meta === undefined ? {} : { meta })
    });
  }

  /**
   * 造一条普通提交（不上传）：作者是 `userId`，标识按序号生成。
   *
   * @returns 提交
   */
  draft(userId: string, branch: string, parentId: string, units: readonly TeamUnit[]): CommitExchangeRecord {
    return teamTestCommit({ commitId: `${branch}-c${++this.#commits}`, parentId, authorId: userId, units });
  }

  /** 引用此刻的头；不存在为 `null`。 */
  head(ref: string): string | null {
    return this.database.ref(this.partition, ref)?.head ?? null;
  }

  /**
   * 在分支上接着提交：每组单元一个普通提交，作者是 `userId`；分支还不存在时从主干头开出。
   *
   * @returns 新的分支头
   */
  async commit(userId: string, branch: string, ...units: TeamUnit[][]): Promise<string> {
    const ref = `tasks/${branch}`;
    const previous = this.head(ref);
    let parent = previous ?? this.head(trunkRef) ?? '';
    const records = units.map(group => {
      const record = teamTestCommit({
        commitId: `${branch}-c${++this.#commits}`,
        parentId: parent,
        authorId: userId,
        units: group
      });
      parent = record.commitId;
      return record;
    });
    await this.push(userId, ref, previous, records);
    return parent;
  }

  async #send<T>(userId: string, method: string, path: string, body: unknown): Promise<T> {
    const { teamId, appId } = this.partition;
    const url = `${this.server.url}/teams/${teamId}/apps/${appId}/${path}`;
    const response = await this.server.fetch(url, {
      method,
      headers: { authorization: `Bearer ${this.server.tokenOf(userId)}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    if (response.ok) return (await response.json()) as T;
    const failure = (await response.json()) as TeamCommitErrorBody;
    throw new TeamCommitError(failure.error, failure.message, failure.details);
  }
}

/**
 * 断言一个承诺以 `TeamCommitError` 拒绝并交出它。
 *
 * @param work - 承诺
 * @returns 平台错误
 */
export async function teamRejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const outcome: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  if (!(outcome instanceof TeamCommitError)) throw new Error(`expected a TeamCommitError, got ${String(outcome)}`);
  return outcome;
}
