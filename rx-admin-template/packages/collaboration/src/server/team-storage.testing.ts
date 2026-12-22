/**
 * @fileoverview 存储切到 `rx_team` 之后的集成用例驾驶（ADMIN-US-290 阶段 C，构建计划 S3 的 T13～T15）：在一次性库上经平台的引擎函数
 * （`uploadTeamCommits()`、`submitTeamPull()`、`reviewTeamPull()`、`mergeTeamPull()`）写平台存储，Admin 的常设扩展（`team-extension.ts`）
 * 与 PostgreSQL Admin 存储（`pgAdminAppStore()`）挂在同一个绑定在事务上的库（`pgTeamBoundDatabase()`）上：钩子按 Admin 的规则把关，
 * `afterCommand` 写附表与 Admin 的行。不经现行的命令入口（阶段 C 的 S5 才把它接到平台上），也不往平台的表里写裸 SQL。
 */
import type { TeamMergeReceipt, TeamReviewResult, TeamSubmitResult } from '@aiao/rx-plugin-team';
import {
  mergeTeamPull,
  parseTeamCommitUpload,
  parseTeamMergeCommand,
  parseTeamReviewCommand,
  parseTeamSubmitCommand,
  pgTeamBoundDatabase,
  reviewTeamPull,
  submitTeamPull,
  uploadTeamCommits,
  type TeamCommitPartition,
  type TeamPullDatabase
} from '@aiao/rx-plugin-team/server';
import { teamTestCommit } from '@aiao/rx-plugin-team/testing';
import { serializeCommitExchangeRecord, type CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { defaultQuota } from './quota.js';
import { adminTrunk } from './repository.js';
import { pgAdminAppStore, type AdminAppStore } from './team-app-store.js';
import { adminTeamExtension } from './team-extension.js';

/** 平台的变更单元。 */
export type BenchUnit = CommitExchangeRecord['units'][number];

/**
 * 在连接池借出的一条连接上开一个事务，把绑在这个事务上的平台存储（带 PostgreSQL Admin 存储）交给 `work`，成功即提交、失败即回滚。
 *
 * @param pool - 连接池（迁移所有者或协作专用角色）
 * @param work - 在事务里执行的平台命令
 * @returns `work` 的结果
 */
export async function onPlatform<T>(
  pool: pg.Pool,
  work: (database: TeamPullDatabase<AdminAppStore>) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  let failed = true;
  try {
    await client.query('BEGIN');
    const result = await work(pgTeamBoundDatabase(client, sql => pgAdminAppStore(sql)));
    await client.query('COMMIT');
    failed = false;
    return result;
  } finally {
    if (failed) await client.query('ROLLBACK').catch(() => undefined);
    client.release();
  }
}

/** 一个已初始化的工作台上的平台驾驶：每条命令一个事务。 */
export class TeamBench {
  readonly #pool: pg.Pool;
  #commits = 0;
  readonly partition: TeamCommitPartition;
  readonly extension = adminTeamExtension({ quota: defaultQuota }).sideData;

  constructor(pool: pg.Pool, partition: TeamCommitPartition) {
    this.#pool = pool;
    this.partition = partition;
  }

  /** 引用此刻的头；不存在为 `null`（迁移所有者读平台的引用表）。 */
  async head(ref: string): Promise<string | null> {
    const { rows } = await this.#pool.query<{ head: string }>(
      'SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = $3',
      [this.partition.teamId, this.partition.appId, ref]
    );
    return rows.at(0)?.head ?? null;
  }

  /** 造一条普通提交（不上传），作者是 `userId`，标识是新的 UUID。 */
  draft(userId: string, parentId: string, units: readonly BenchUnit[]): CommitExchangeRecord {
    return teamTestCommit({
      commitId: randomUUID(),
      parentId,
      authorId: userId,
      units,
      message: `c${++this.#commits}`
    });
  }

  /**
   * 首次推送：登记分支（起点是此刻的主干头），每组单元一个提交。
   *
   * @returns 新的分支头
   */
  async register(userId: string, branch: string, ...groups: readonly BenchUnit[][]): Promise<string> {
    const base = await this.head(adminTrunk);
    if (base === null) throw new Error('the trunk has no head');
    const commits = this.#chain(userId, base, groups);
    await this.#upload(userId, `tasks/${branch}`, null, commits, {
      register: { name: branch, base, originBase: null }
    });
    return commits.at(-1)?.commitId ?? base;
  }

  /**
   * 在已登记的分支上接着推送。
   *
   * @returns 新的分支头
   */
  async push(userId: string, branch: string, ...groups: readonly BenchUnit[][]): Promise<string> {
    const head = await this.head(`tasks/${branch}`);
    if (head === null) throw new Error(`branch ${branch} has no head`);
    const commits = this.#chain(userId, head, groups);
    await this.#upload(userId, `tasks/${branch}`, head, commits);
    return commits.at(-1)?.commitId ?? head;
  }

  /** 一步送审：PR 标识由客户端定，标题就是分支名。 */
  async submit(userId: string, branch: string, pullId: string): Promise<TeamSubmitResult> {
    const expectedSourceHead = await this.head(`tasks/${branch}`);
    const command = parseTeamSubmitCommand({
      operationId: randomUUID(),
      pullId,
      sourceRef: `tasks/${branch}`,
      title: branch,
      expectedSourceHead
    });
    return onPlatform(this.#pool, database => submitTeamPull(this.#context(database, userId), command));
  }

  /** 批准一个候选（`expectedRevision` 是审核者在这个 PR 上的审核修订号）。 */
  async approve(userId: string, pullId: string, candidateId: string, expectedRevision = 0): Promise<TeamReviewResult> {
    const command = parseTeamReviewCommand({
      operationId: randomUUID(),
      verdict: 'approve',
      candidateId,
      expectedRevision
    });
    return onPlatform(this.#pool, database => reviewTeamPull(this.#context(database, userId), pullId, command));
  }

  /** 按候选合并（预期的来源头与主干头取候选的）。 */
  async merge(
    userId: string,
    pullId: string,
    candidate: { readonly candidateId: string; readonly source: string; readonly target: string }
  ): Promise<TeamMergeReceipt> {
    const command = parseTeamMergeCommand({
      operationId: randomUUID(),
      candidateId: candidate.candidateId,
      expectedSourceHead: candidate.source,
      expectedTargetHead: candidate.target
    });
    return onPlatform(this.#pool, database => mergeTeamPull(this.#context(database, userId), pullId, command));
  }

  #context(database: TeamPullDatabase<AdminAppStore>, userId: string) {
    return {
      database,
      extension: this.extension,
      userId,
      partition: this.partition,
      onlyActiveReviewersBlock: true
    };
  }

  #chain(userId: string, parent: string, groups: readonly (readonly BenchUnit[])[]): CommitExchangeRecord[] {
    let previous = parent;
    return groups.map(units => {
      const commit = this.draft(userId, previous, units);
      previous = commit.commitId;
      return commit;
    });
  }

  async #upload(
    userId: string,
    ref: string,
    expectedHead: string | null,
    commits: readonly CommitExchangeRecord[],
    meta?: Record<string, unknown>
  ) {
    const command = parseTeamCommitUpload(this.partition, {
      operationId: randomUUID(),
      ref,
      expectedHead,
      commits: commits.map(serializeCommitExchangeRecord),
      ...(meta === undefined ? {} : { meta })
    });
    return onPlatform(this.#pool, database =>
      uploadTeamCommits(database, userId, command, { extension: this.extension, regenerateOnPush: true })
    );
  }
}
