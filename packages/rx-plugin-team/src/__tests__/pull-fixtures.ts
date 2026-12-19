/**
 * 数据 PR 用例的夹具：一个价目表工作台、六名成员（权限矩阵）、按任务分支造提交，以及经领域引擎走完一个 PR 的几步。
 * 只用 WebCrypto 与标准库：`pull-handler.spec.ts` 也在 Edge Runtime 里跑。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition } from '../commit-protocol.js';
import type { TeamMergePolicy, TeamResolution, TeamSchemaManifest } from '../pull-protocol.js';
import type { TeamChangeUnit } from '../pull-records.js';
import { teamReviewRevision } from '../pull-rules.js';
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import type { TeamServerExtension } from '../server/extension.js';
import {
  createTeamPull,
  generateTeamCandidate,
  mergeTeamPull,
  readTeamPull,
  registerTeamSchema,
  reviewTeamPull,
  setTeamMergePolicy,
  setTeamPullState,
  type TeamPullContext
} from '../server/pull-engine.js';
import {
  parseTeamCandidateCommand,
  parseTeamMergeCommand,
  parseTeamPolicyCommand,
  parseTeamPullCreateCommand,
  parseTeamPullStateCommand,
  parseTeamReviewCommand,
  parseTeamSchemaCommand
} from '../server/pull-parse.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { rootCommit, sealed, uploadBody } from './commit-fixtures.js';

/** 权限矩阵：管理员、作者、审核者、合并者、第二阶段的审核者与只读成员。 */
export const admin = 'aaaaaaaa-0000-4000-8000-000000000001';
export const author = 'aaaaaaaa-0000-4000-8000-000000000002';
export const reviewer = 'aaaaaaaa-0000-4000-8000-000000000003';
export const merger = 'aaaaaaaa-0000-4000-8000-000000000004';
export const finance = 'aaaaaaaa-0000-4000-8000-000000000005';
export const reader = 'aaaaaaaa-0000-4000-8000-000000000006';
export const outsider = 'aaaaaaaa-0000-4000-8000-000000000007';

export const matrix: Readonly<Record<string, readonly string[]>> = {
  [admin]: ['read', 'edit', 'comment', 'review', 'merge', 'manage'],
  [author]: ['read', 'edit'],
  [reviewer]: ['read', 'review'],
  [merger]: ['read', 'edit', 'review', 'merge'],
  [finance]: ['read', 'review'],
  [reader]: ['read']
};

/** 价目表工作台的分区。 */
export const prices: TeamCommitPartition = { teamId: 'acme', appId: 'prices' };

/** 价目表的清单：价格（SKU 必填唯一、金额必填、币种取值、分类引用）与分类。 */
export const priceSchema: TeamSchemaManifest = {
  version: 1,
  entities: [
    {
      namespace: 'public',
      entity: 'Price',
      fields: [
        { name: 'sku', required: true, unique: true },
        { name: 'amount', required: true },
        { name: 'currency', values: ['CNY', 'USD'] },
        { name: 'categoryId', references: { namespace: 'public', entity: 'Category' } }
      ]
    },
    { namespace: 'public', entity: 'Category', fields: [{ name: 'name', required: true }] }
  ]
};

/** 两个阶段：业务（审核者或管理员）与财务（只有 finance），打开保留已有批准。 */
export const twoStages: TeamMergePolicy = {
  stages: [
    { name: 'business', minimum: 1, reviewers: [reviewer, admin] },
    { name: 'finance', minimum: 1, reviewers: [finance] }
  ],
  keepApprovals: true
};

const createdAt = new Date('2026-12-18T10:00:00.000Z');
let unitCount = 0;

/** 一个价格的变更单元。 */
export function priceUnit(
  operation: TeamChangeUnit['operation'],
  entityId: string,
  patch: Record<string, unknown> | null,
  inversePatch: Record<string, unknown> | null = null
): TeamChangeUnit {
  return {
    unitId: `unit-${++unitCount}`,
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

/** 一个普通提交。 */
export const taskCommit = (
  commitId: string,
  parentId: string,
  authorId: string,
  units: readonly TeamChangeUnit[]
): CommitExchangeRecord =>
  sealed({
    commitId,
    parentIds: [parentId],
    kind: 'normal',
    message: `改价 ${commitId}`,
    authorId,
    createdAt,
    units: [...units]
  });

/** 当前时刻：每个场景从同一个时刻开始。 */
export const now = Date.parse('2026-12-18T12:00:00.000Z');

let operationCount = 0;
const operation = () => `op-${++operationCount}`;

/**
 * 一个价目表工作台：管理员登记清单、作者建出主干（空的根），之后各步都经领域引擎（与命令入口同一组函数）。
 * 给了扩展（US-334）时每条命令都带上它，存储要是装了应用存储的内存库。
 */
export class PriceDesk<X = void, S = undefined> {
  readonly database: MemoryTeamDatabase<X, S>;
  readonly partition: TeamCommitPartition;
  readonly extension: TeamServerExtension<X> | undefined;

  constructor(
    partition: TeamCommitPartition = prices,
    database?: MemoryTeamDatabase<X, S>,
    extension?: TeamServerExtension<X>
  ) {
    this.partition = partition;
    // 不给存储时应用存储是 void：内存库按 void 建
    this.database = database ?? (new MemoryTeamDatabase() as unknown as MemoryTeamDatabase<X, S>);
    this.extension = extension;
    for (const [userId, permissions] of Object.entries(matrix))
      this.database.member(partition.teamId, userId, permissions);
  }

  /** 以某个用户发命令的上下文。 */
  as(userId: string): TeamPullContext<X> {
    return { database: this.database, userId, partition: this.partition, now, extension: this.extension };
  }

  /** 登记清单并建主干。 */
  async open(policy?: TeamMergePolicy): Promise<this> {
    await this.register(admin, priceSchema);
    if (policy) await this.policy(admin, policy);
    await this.upload(author, 'main', null, [rootCommit('root')]);
    return this;
  }

  register(userId: string, schema: unknown, trunk?: string) {
    const body = { operationId: operation(), schema, ...(trunk === undefined ? {} : { trunk }) };
    return registerTeamSchema(this.as(userId), parseTeamSchemaCommand(body));
  }

  async policy(userId: string, policy: TeamMergePolicy) {
    const workbench = await this.database.transaction(async store => store.readWorkbench(this.partition));
    const body = { operationId: operation(), expectedRevision: workbench?.policyRevision ?? 0, policy };
    return setTeamMergePolicy(this.as(userId), parseTeamPolicyCommand(body));
  }

  upload(userId: string, ref: string, expectedHead: string | null, commits: readonly CommitExchangeRecord[]) {
    return this.uploadBody(userId, uploadBody(ref, expectedHead, commits, operation()));
  }

  /** 以某个用户上传一个请求体（可带 `meta`、指定操作 ID）。 */
  uploadBody(userId: string, body: object) {
    const command = parseTeamCommitUpload(this.partition, body);
    const extension = this.extension;
    if (extension === undefined) return uploadTeamCommits(this.database, userId, command, { now });
    return uploadTeamCommits(this.database, userId, command, { now, extension });
  }

  /** 主干此刻的头。 */
  trunk(): string {
    return this.database.ref(this.partition, 'main')?.head ?? '';
  }

  /** 从主干头开一条任务分支并上传：每组单元一个提交。 */
  async task(userId: string, name: string, ...commits: TeamChangeUnit[][]): Promise<string> {
    let parent = this.trunk();
    const records = commits.map((units, index) => {
      const record = taskCommit(`${name}-${index + 1}`, parent, userId, units);
      parent = record.commitId;
      return record;
    });
    await this.upload(userId, `tasks/${name}`, null, records);
    return parent;
  }

  async create(
    userId: string,
    sourceRef: string,
    options: { operationId?: string; title?: string; meta?: Record<string, unknown> } = {}
  ) {
    return createTeamPull(
      this.as(userId),
      parseTeamPullCreateCommand({
        operationId: options.operationId ?? operation(),
        sourceRef,
        title: options.title ?? sourceRef,
        ...(options.meta === undefined ? {} : { meta: options.meta })
      })
    );
  }

  view(userId: string, pullId: string) {
    return readTeamPull(this.as(userId), pullId);
  }

  async candidate(userId: string, pullId: string, resolutions: TeamResolution[] = []) {
    const { pull } = await this.view(admin, pullId);
    const body = { operationId: operation(), expectedRevision: pull.revision, resolutions };
    return generateTeamCandidate(this.as(userId), pullId, parseTeamCandidateCommand(body));
  }

  async approve(userId: string, pullId: string, candidateId?: string) {
    const view = await this.view(admin, pullId);
    const body = {
      operationId: operation(),
      verdict: 'approve',
      candidateId: candidateId ?? view.pull.candidateId,
      expectedRevision: teamReviewRevision(view.reviews, userId)
    };
    return reviewTeamPull(this.as(userId), pullId, parseTeamReviewCommand(body));
  }

  async requestChanges(userId: string, pullId: string) {
    const view = await this.view(admin, pullId);
    const body = {
      operationId: operation(),
      verdict: 'request_changes',
      reason: '金额不对',
      expectedRevision: teamReviewRevision(view.reviews, userId)
    };
    return reviewTeamPull(this.as(userId), pullId, parseTeamReviewCommand(body));
  }

  async dismiss(userId: string, pullId: string, target: string) {
    const view = await this.view(admin, pullId);
    const body = {
      operationId: operation(),
      verdict: 'dismiss',
      reviewerId: target,
      reason: '审核者已离开',
      expectedRevision: teamReviewRevision(view.reviews, target)
    };
    return reviewTeamPull(this.as(userId), pullId, parseTeamReviewCommand(body));
  }

  async merge(userId: string, pullId: string, options: { operationId?: string; candidateId?: string } = {}) {
    const { candidate } = await this.view(admin, pullId);
    const body = {
      operationId: options.operationId ?? operation(),
      candidateId: options.candidateId ?? candidate?.candidateId ?? 'none',
      expectedSourceHead: candidate?.source ?? 'none',
      expectedTargetHead: candidate?.target ?? 'none'
    };
    return mergeTeamPull(this.as(userId), pullId, parseTeamMergeCommand(body));
  }

  async setState(userId: string, pullId: string, state: 'open' | 'closed') {
    const { pull } = await this.view(admin, pullId);
    const body = { operationId: operation(), expectedRevision: pull.revision };
    return setTeamPullState(this.as(userId), pullId, state, parseTeamPullStateCommand(body));
  }

  /** 一条任务分支从上传到合并：作者建 PR 并生成候选，审核者与财务先后批准，合并者合并。 */
  async land(userId: string, name: string, ...commits: TeamChangeUnit[][]) {
    await this.task(userId, name, ...commits);
    const pull = await this.create(userId, `tasks/${name}`);
    await this.candidate(userId, pull.pullId);
    await this.approve(reviewer, pull.pullId);
    await this.approve(finance, pull.pullId);
    return this.merge(merger, pull.pullId);
  }
}
