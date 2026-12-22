/**
 * @fileoverview 一条命令要读的状态，一条语句读完（ADMIN-US-290 阶段 E2，判据 C24）：平台的钩子里守卫与收尾各要读工作台、分支、变更请求、
 * 审核记录、讨论与预览，逐行去读一条命令就是二三十次往返，都在持有团队行锁的事务里。{@link SnapshotLoader} 按命令写明的范围
 * （{@link SnapshotScope}）用一条不加锁的语句读好，加载器的各个读法从里面取；范围之外的照旧逐条去读，读到的与逐条读的相同。
 *
 * 只给不取锁的读：平台在调用钩子之前已取好锁，语句的快照在取锁之后才开始，等锁期间别人提交的都看得到。取锁的读法原样交给里面的加载器。
 */
import type { TeamReview } from '@aiao/rx-plugin-team';
import type { TeamCommitPartition, TeamSqlExecutor, TeamStoredWorkbench } from '@aiao/rx-plugin-team/server';
import { lineageLimit } from '../approval.js';
import type { Comment, Member, SchemaManifest, Workspace } from '../model.js';
import { taskOf, threadOf, type SucceededTaskRow, type ThreadRow } from '../rows.js';
import { parseSchemaManifest } from '../schema.js';
import { taskRef } from '../team-commands/request.js';
import { lineageChain } from './pg-lineage.js';
import type { HookWorkspaceLoader } from './pg-workspace.js';
import type { RefLock } from './store.js';
import {
  policyOf,
  pullRequestOf,
  reviewOf,
  storedCandidateOf,
  type CandidateFacts,
  type CandidateMeta,
  type PullFacts,
  type PullMeta,
  type ReviewMeta
} from './team-rules.js';

/** 一条命令要读的范围；工作台与全部成员总在其中。 */
export interface SnapshotScope {
  /** 命令写明的分支，或它写明的变更请求的来源分支：读它的登记、状态与头，连同名下的全部变更请求 */
  readonly taskId?: string;
  /** 连来源链上的各条分支一起读，至多到来源链的深度上限 */
  readonly lineage?: boolean;
  /** 另按标识读的变更请求；不存在的也算读过 */
  readonly prIds?: readonly string[];
  /** 读到的各条变更请求的审核记录；`with-bases` 另有 `prIds` 里各条批准所审的预览沿用的基准 */
  readonly reviews?: boolean | 'with-bases';
  /** 讨论：`prIds` 与这条分支打开着的变更请求的全部，连已解决的必须处理讨论锚定的预览；`open-and-required` 另加读到的各条的必须处理讨论 */
  readonly threads?: 'open' | 'open-and-required';
  /** 另按标识读的讨论 */
  readonly threadIds?: readonly string[];
  /** 另按标识读的预览；不存在的也算读过 */
  readonly candidateIds?: readonly string[];
  /** 连这条分支还没合并的各条变更请求当前的预览一起读 */
  readonly previews?: boolean;
  /** 已经读过的清单：版本没变就不再读（同一个版本的清单不会变） */
  readonly schema?: SchemaManifest;
}

/** 收参数：交回它在语句里的写法。 */
class Params {
  readonly values: unknown[];
  constructor(...first: readonly unknown[]) {
    this.values = [...first];
  }
  add(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}

/** 平台的 PR 与它的附表。 */
interface PullEntry {
  readonly pull: PullFacts;
  readonly meta: PullMeta | null;
}
/** 平台的审核与它的附表。 */
interface ReviewEntry {
  readonly prId: string;
  readonly review: TeamReview;
  readonly meta: ReviewMeta | null;
}
/** 平台的预览与它的附表。 */
interface CandidateEntry {
  readonly candidate: CandidateFacts;
  readonly meta: CandidateMeta | null;
}
type TaskEntry = Omit<SucceededTaskRow, 'head'> & { readonly head: string | null };
type ThreadEntry = ThreadRow & { readonly comments: Comment[] };

/** 语句读回的一行：每一列是一个 JSON 值，范围里没有要读的那几列不在。 */
interface SnapshotRow {
  readonly workspace: {
    readonly name: string;
    readonly initialAdminId: string;
    readonly quota: Workspace['quota'];
  } | null;
  readonly usage: Workspace['usage'] | null;
  readonly root: string | null;
  readonly workbench: {
    readonly version: number;
    readonly policy: TeamStoredWorkbench['policy'];
    readonly policyRevision: number;
    readonly head: string | null;
  } | null;
  readonly manifest: unknown;
  readonly members: readonly Member[];
  readonly shares: readonly { readonly id: string; readonly versions: number; readonly bytes: number }[];
  readonly tasks?: readonly TaskEntry[];
  readonly task_head?: string | null;
  readonly pulls?: readonly PullEntry[];
  readonly reviews?: readonly ReviewEntry[];
  readonly bases?: readonly { readonly id: string; readonly prId: string; readonly approvalBase: string }[];
  readonly threads?: readonly ThreadEntry[];
  readonly named_threads?: readonly ThreadEntry[];
  readonly candidates?: readonly CandidateEntry[];
}

/** 一个子查询的各行聚成一个 JSON 数组，没有行时是空数组。 */
const rowsOf = (select: string) => `(SELECT coalesce(json_agg(x), '[]'::json) FROM (${select}) x)`;

/** 工作台：行、配额与用量、主干的根与头、策略、当前版本的清单、全部成员与各成员的分支用量。 */
const workbenchColumns = (known: string | null) => ({
  workspace: `(SELECT json_build_object('name', w.name, 'initialAdminId', w.initial_admin_id,
      'quota', json_build_object('versions', w.quota_versions, 'storage', w.quota_storage))
    FROM admin_private.workspaces w WHERE w.team_id = $1 AND w.app_id = $2)`,
  usage: `(SELECT json_build_object('versions', v.mainline_versions, 'storage', v.storage_bytes)
    FROM public.admin_workspace_versions v WHERE v.team_id = $1 AND v.app_id = $2)`,
  root: `(SELECT c.commit_id FROM rx_team.commits c
    WHERE c.team_id = $1 AND c.app_id = $2 AND cardinality(c.parent_ids) = 0)`,
  workbench: `(SELECT json_build_object('version', (b.schema ->> 'version')::integer, 'policy', b.policy,
      'policyRevision', b.policy_revision, 'head', (SELECT r.head FROM rx_team.refs r
        WHERE r.team_id = b.team_id AND r.app_id = b.app_id AND r.ref = b.trunk))
    FROM rx_team.workbenches b WHERE b.team_id = $1 AND b.app_id = $2)`,
  manifest: `(SELECT m.manifest FROM rx_team.workbenches b
    JOIN admin_private.schema_meta m ON m.team_id = b.team_id AND m.app_id = b.app_id
      AND m.version = (b.schema ->> 'version')::integer
    WHERE b.team_id = $1 AND b.app_id = $2${known === null ? '' : ` AND m.version <> ${known}`})`,
  members: rowsOf(`SELECT user_id AS id, email, permissions, generation, active FROM admin_private.memberships
    WHERE team_id = $1 AND app_id = $2 ORDER BY seq`),
  shares: rowsOf(`SELECT user_id AS id, branch_versions AS versions, branch_bytes AS bytes
    FROM admin_private.member_usage
    WHERE team_id = $1 AND app_id = $2 AND (branch_versions > 0 OR branch_bytes > 0)`)
});

/** 来源链上各条分支的登记与状态、被谁接替与分支头，由近到远。 */
const taskColumn =
  rowsOf(`SELECT t.id, s.name, s.owner_id, t.base, t.origin_task_id, t.succeeded_from, t.origin_base, r.head,
      s.archived_at, s.deleted_at, s.revision AS state_revision, s.changed_at AS state_changed_at,
      s.changed_by AS state_changed_by, s.past_owners, s.version_authors, s.transfer_to, s.transfer_by, s.transfer_at,
      (SELECT n.id FROM admin_private.tasks n
        WHERE n.team_id = t.team_id AND n.app_id = t.app_id AND n.succeeded_from = t.id) AS succeeded_by
    FROM chain
    JOIN admin_private.tasks t ON t.team_id = $1 AND t.app_id = $2 AND t.id = chain.id
    JOIN admin_private.task_states s ON s.team_id = t.team_id AND s.app_id = t.app_id AND s.task_id = t.id
    LEFT JOIN rx_team.refs r ON r.team_id = t.team_id AND r.app_id = t.app_id AND r.ref = 'tasks/' || t.id
    ORDER BY chain.depth`);

/** 读到的变更请求（公共表达式 `prs`）：来源链上各条分支名下的，加上另按标识读的；`open` 是要读全部讨论的那几条。 */
function pullTable(branch: boolean, ids: string): string {
  const named = `SELECT unnest(${ids}::text[])`;
  const listed = `SELECT p.pull_id FROM chain
      JOIN rx_team.pulls p ON p.team_id = $1 AND p.app_id = $2 AND p.source_ref = 'tasks/' || chain.id`;
  return `prs AS (
    SELECT p.*, p.pull_id = ANY (${ids}::text[])${branch ? " OR (p.state = 'open' AND p.source_ref = 'tasks/' || $3)" : ''} AS open
    FROM (${branch ? `${listed} UNION ${named}` : named}) AS listed(pull_id)
    JOIN rx_team.pulls p ON p.team_id = $1 AND p.app_id = $2 AND p.pull_id = listed.pull_id
  )`;
}

const pullColumn = rowsOf(`SELECT
      json_build_object('pullId', prs.pull_id, 'sourceRef', prs.source_ref, 'authorId', prs.author_id, 'title', prs.title,
        'description', prs.description, 'state', prs.state, 'draft', prs.draft,
        'autoMerge', CASE WHEN prs.auto_merge_by IS NOT NULL THEN json_build_object('enabledBy', prs.auto_merge_by,
          'generation', prs.auto_merge_generation, 'sourceHead', prs.auto_merge_source) END) AS pull,
      CASE WHEN m.pull_id IS NOT NULL THEN json_build_object('revision', m.revision, 'candidateId', m.candidate_id,
        'subscribers', m.subscribers) END AS meta
    FROM prs
    LEFT JOIN admin_private.pull_meta m ON m.team_id = $1 AND m.app_id = $2 AND m.pull_id = prs.pull_id
    ORDER BY prs.seq`);

const reviewColumn = rowsOf(`SELECT r.pull_id AS "prId",
      json_build_object('seq', r.seq, 'reviewerId', r.reviewer_id, 'verdict', r.verdict, 'candidateId', r.candidate_id,
        'generation', r.generation, 'dismissedReviewerId', r.dismissed_reviewer_id, 'reason', r.reason,
        'createdAt', r.created_at) AS review,
      CASE WHEN m.pull_id IS NOT NULL THEN json_build_object('id', m.id, 'source', m.source, 'revision', m.revision,
        'stageId', m.stage_id) END AS meta
    FROM prs
    JOIN rx_team.reviews r ON r.team_id = $1 AND r.app_id = $2 AND r.pull_id = prs.pull_id
    LEFT JOIN admin_private.review_meta m ON m.team_id = $1 AND m.app_id = $2 AND m.pull_id = r.pull_id AND m.seq = r.seq
    ORDER BY r.seq`);

/** 这些变更请求各条批准所审的预览沿用的基准。 */
const baseColumn = (prIds: string) =>
  rowsOf(`SELECT c.candidate_id AS id, c.pull_id AS "prId", c.approval_base AS "approvalBase" FROM rx_team.candidates c
    WHERE c.team_id = $1 AND c.app_id = $2 AND c.candidate_id IN (
      SELECT r.candidate_id FROM rx_team.reviews r
      WHERE r.team_id = $1 AND r.app_id = $2 AND r.pull_id = ANY (${prIds}::text[]) AND r.verdict = 'approve')`);

const threadColumn = (from: string) =>
  rowsOf(`SELECT th.id, th.pr_id, th.candidate_id, th.record_id, th.field, th.required, th.resolved,
      th.resolved_candidate_id, th.revision,
      coalesce((SELECT json_agg(json_build_object('id', c.id, 'authorId', c.author_id, 'body', c.body, 'deleted', c.deleted,
          'revision', c.revision, 'at', c.at) ORDER BY c.seq)
        FROM admin_private.comments c WHERE c.team_id = th.team_id AND c.app_id = th.app_id AND c.thread_id = th.id),
        '[]'::json) AS comments
    ${from} ORDER BY th.seq`);
const openThreads = `FROM prs JOIN admin_private.threads th ON th.team_id = $1 AND th.app_id = $2 AND th.pr_id = prs.pull_id
    WHERE prs.open`;

/** 已解决的必须处理讨论锚定的预览（重新打开时比较，同 `team-guards.ts` 的 `discussion()`）。 */
const anchoredIds = `SELECT coalesce(th.resolved_candidate_id, th.candidate_id) ${openThreads}
      AND th.required AND th.resolved AND th.candidate_id IS NOT NULL AND th.record_id IS NOT NULL`;
/** 这条分支还没合并的各条变更请求当前的预览。 */
const previewIds = `SELECT m.candidate_id FROM prs
      JOIN admin_private.pull_meta m ON m.team_id = $1 AND m.app_id = $2 AND m.pull_id = prs.pull_id
      WHERE prs.source_ref = 'tasks/' || $3 AND prs.state <> 'merged' AND m.candidate_id IS NOT NULL`;
const candidateColumn = (ids: readonly string[]) =>
  rowsOf(`SELECT
      json_build_object('candidateId', c.candidate_id, 'pullId', c.pull_id, 'base', c.base, 'source', c.source,
        'target', c.target, 'schemaVersion', c.schema_version, 'policyRevision', c.policy_revision,
        'approvalBase', c.approval_base, 'createdBy', c.created_by, 'createdAt', c.created_at) AS candidate,
      CASE WHEN m.candidate_id IS NOT NULL THEN json_build_object('resolutions', m.resolutions, 'conflicts', m.conflicts,
        'checks', m.checks, 'changes', m.changes, 'overrides', m.overrides) END AS meta
    FROM (${ids.join(' UNION ')}) AS wanted(candidate_id)
    JOIN rx_team.candidates c ON c.team_id = $1 AND c.app_id = $2 AND c.candidate_id = wanted.candidate_id
    LEFT JOIN admin_private.candidate_meta m ON m.team_id = $1 AND m.app_id = $2 AND m.candidate_id = c.candidate_id`);

/** 一个范围的语句与参数：只拼范围里要读的几项，语句短、数据库定计划的时间也短。 */
function snapshotQuery({ teamId, appId }: TeamCommitPartition, scope: SnapshotScope) {
  const { taskId, threads } = scope;
  const params = new Params(teamId, appId);
  const tables: string[] = [];
  if (taskId !== undefined) {
    // 来源链的写法固定用 $3、$4
    params.add(taskId);
    params.add(scope.lineage === true ? lineageLimit : 0);
    tables.push(lineageChain);
  }
  const known = scope.schema === undefined ? null : params.add(scope.schema.schemaVersion);
  const columns: Record<string, string> = { ...workbenchColumns(known) };
  if (taskId !== undefined) {
    columns['tasks'] = taskColumn;
    columns['task_head'] = `(SELECT r.head FROM rx_team.refs r
      WHERE r.team_id = $1 AND r.app_id = $2 AND r.ref = 'tasks/' || $3)`;
  }
  const listed = taskId !== undefined || scope.prIds !== undefined;
  if (listed) {
    const prIds = params.add([...(scope.prIds ?? [])]);
    tables.push(pullTable(taskId !== undefined, prIds));
    columns['pulls'] = pullColumn;
    if ((scope.reviews ?? false) !== false) columns['reviews'] = reviewColumn;
    if (scope.reviews === 'with-bases') columns['bases'] = baseColumn(prIds);
    if (threads !== undefined)
      columns['threads'] = threadColumn(threads === 'open' ? openThreads : `${openThreads} OR th.required`);
  }
  if (scope.threadIds !== undefined)
    columns['named_threads'] = threadColumn(`FROM admin_private.threads th
    WHERE th.team_id = $1 AND th.app_id = $2 AND th.id = ANY (${params.add([...scope.threadIds])}::text[])`);
  const previews = [
    ...(scope.candidateIds === undefined ? [] : [`SELECT unnest(${params.add([...scope.candidateIds])}::text[])`]),
    ...(listed && threads !== undefined ? [anchoredIds] : []),
    ...(taskId !== undefined && scope.previews === true ? [previewIds] : [])
  ];
  if (previews.length > 0) columns['candidates'] = candidateColumn(previews);
  const selected = Object.entries(columns).map(([name, column]) => `${column} AS ${name}`);
  const using = tables.length === 0 ? '' : `WITH RECURSIVE ${tables.join(',\n  ')}\n`;
  return { sql: `${using}SELECT ${selected.join(',\n  ')}`, params: params.values };
}

/** 按标识排好的一份行。 */
const keyed = <T>(rows: readonly T[] | undefined, idOf: (row: T) => string) =>
  new Map((rows ?? []).map(row => [idOf(row), row]));

/** 读好的一份状态，与范围对照着用：哪些行读过了，由这里回答。 */
class Snapshot {
  readonly tasks: ReadonlyMap<string, TaskEntry>;
  readonly pulls: ReadonlyMap<string, PullEntry>;
  readonly threads: readonly ThreadEntry[];
  readonly candidates: ReadonlyMap<string, CandidateEntry>;
  readonly bases: ReadonlyMap<string, { readonly prId: string; readonly approvalBase: string }>;
  readonly #named: ReadonlySet<string>;
  readonly #namedCandidates: ReadonlySet<string>;
  readonly #namedThreads: ReadonlySet<string>;

  constructor(
    readonly scope: SnapshotScope,
    readonly row: SnapshotRow
  ) {
    this.tasks = keyed(row.tasks, task => task.id);
    this.pulls = keyed(row.pulls, ({ pull }) => pull.pullId);
    this.threads = [...(row.threads ?? []), ...(row.named_threads ?? [])];
    this.candidates = keyed(row.candidates, ({ candidate }) => candidate.candidateId);
    this.bases = keyed(row.bases, base => base.id);
    this.#named = new Set(scope.prIds);
    this.#namedCandidates = new Set(scope.candidateIds);
    this.#namedThreads = new Set(scope.threadIds);
  }

  /** 这条分支连同名下的变更请求读过了：命令写明的那条，或它来源链上的。 */
  hasBranch(taskId: string): boolean {
    return taskId === this.scope.taskId || this.tasks.has(taskId);
  }
  /** 这条变更请求读过了（可能不存在）。 */
  hasPull(prId: string): boolean {
    return this.pulls.has(prId) || this.#named.has(prId);
  }
  /** 这条变更请求的审核记录读过了。 */
  hasReviews(prId: string): boolean {
    return (this.scope.reviews ?? false) !== false && this.hasPull(prId);
  }
  /** 这条变更请求的全部讨论读过了：命令写明的，或命令写明的分支上打开着的那条。 */
  hasThreadsOf(prId: string): boolean {
    if (this.scope.threads === undefined) return false;
    if (this.#named.has(prId)) return true;
    const pull = this.pulls.get(prId)?.pull;
    return pull !== undefined && pull.state === 'open' && this.pullsOf(this.scope.taskId ?? '').includes(prId);
  }
  hasThread(id: string): boolean {
    return this.#namedThreads.has(id);
  }
  hasCandidate(id: string): boolean {
    return this.candidates.has(id) || this.#namedCandidates.has(id);
  }
  /** 一条分支名下各条变更请求的标识，升序。 */
  pullsOf(taskId: string): string[] {
    const ref = taskRef(taskId);
    return [...this.pulls].flatMap(([id, { pull }]) => (pull.sourceRef === ref ? [id] : [])).sort();
  }
}

/** 取一行附表；缺了是内部错误，说法同逐条读时（`pg-workspace.ts` 的 `sideRow()`）。 */
function side<T>(meta: T | null, what: string, id: string | number): T {
  if (meta === null) throw new Error(`${what} ${id} has no Admin side row`);
  return meta;
}

/** 分开读过的与没读过的标识。 */
function split(ids: readonly string[], known: (id: string) => boolean): [known: string[], rest: string[]] {
  const unique = [...new Set(ids)];
  return [unique.filter(known), unique.filter(id => !known(id))];
}

/**
 * 按范围一次读好的加载器（见文件说明）：`workbench()` 发出那一条语句，之后各个不取锁的读法从里面取，读过的行不再发语句。对外与里面的加载器
 * 相同，局部状态也是同一份。
 *
 * @example
 * ```ts
 * const loader = new SnapshotLoader(sql, partition, { taskId: 'a', prIds: ['pr'] }, new PgWorkspaceLoader(sql, teamId, appId));
 * await loader.workbench(); // 一次往返
 * await loader.task('a', 'none'); // 不再发语句
 * ```
 */
export class SnapshotLoader implements HookWorkspaceLoader {
  readonly #sql: TeamSqlExecutor;
  readonly #partition: TeamCommitPartition;
  readonly #scope: SnapshotScope;
  readonly #inner: HookWorkspaceLoader;
  #found: Snapshot | null = null;

  /**
   * @param sql - 这个事务的执行器（只读的即可）
   * @param partition - 分区
   * @param scope - 要读的范围
   * @param inner - 范围之外的行与取锁的读法用的加载器
   */
  constructor(sql: TeamSqlExecutor, partition: TeamCommitPartition, scope: SnapshotScope, inner: HookWorkspaceLoader) {
    this.#sql = sql;
    this.#partition = partition;
    this.#scope = scope;
    this.#inner = inner;
  }

  get state(): Workspace {
    return this.#inner.state;
  }

  async workbench(): Promise<boolean> {
    const { sql, params } = snapshotQuery(this.#partition, this.#scope);
    const { rows } = await this.#sql.query(sql, params);
    const row = rows[0] as unknown as SnapshotRow;
    if (row.workspace === null) return false;
    // 下面几样都随初始化写入，缺了说明数据已损坏，说法同逐条读时
    const where = `${this.#partition.teamId}/${this.#partition.appId}`;
    if (row.workbench === null) throw new Error(`The platform workbench of ${where} is missing`);
    const { version, policy, policyRevision, head } = row.workbench;
    const schema = this.#schemaOf(version, row.manifest);
    if (schema === null) throw new Error(`The schema ${version} of ${where} is missing`);
    if (head === null) throw new Error(`The shared branch of ${where} has no head`);
    if (row.usage === null) throw new Error(`The workspace version of ${where} is missing`);
    if (row.root === null) throw new Error(`workbench ${where} has no trunk root`);
    this.#found = new Snapshot(this.#scope, row);
    Object.assign(this.state, {
      name: row.workspace.name,
      initialAdminId: row.workspace.initialAdminId,
      schemaVersion: schema.schemaVersion,
      schema,
      policy: policyOf({ policy, policyRevision }),
      head,
      root: row.root,
      members: Object.fromEntries(row.members.map(member => [member.id, member])),
      quota: row.workspace.quota,
      usage: row.usage,
      memberUsage: Object.fromEntries(row.shares.map(({ id, versions, bytes }) => [id, { versions, bytes }]))
    });
    return true;
  }

  /** 当前版本的清单：版本没变就是已经读过的那一份。 */
  #schemaOf(version: number, manifest: unknown): SchemaManifest | null {
    const known = this.#scope.schema;
    if (known?.schemaVersion === version) return known;
    return manifest === null ? null : parseSchemaManifest(manifest);
  }

  lockTeam(): Promise<void> {
    return this.#inner.lockTeam();
  }
  lockMembers(userIds: readonly string[]): Promise<void> {
    return this.#inner.lockMembers(userIds);
  }
  receipt(operationId: string, now: number): Promise<boolean> {
    return this.#inner.receipt(operationId, now);
  }
  lockPrs(ids: readonly string[]): Promise<void> {
    return this.#inner.lockPrs(ids);
  }
  lockTaskPrs(taskId: string): Promise<string[]> {
    return this.#inner.lockTaskPrs(taskId);
  }
  lockPullMeta(prId: string): Promise<void> {
    return this.#inner.lockPullMeta(prId);
  }
  notification(id: string, userId: string): Promise<void> {
    return this.#inner.notification(id, userId);
  }
  threadPr(threadId: string): Promise<string | undefined> {
    return this.#inner.threadPr(threadId);
  }

  async taskPrIds(taskId: string): Promise<string[]> {
    return this.#found?.hasBranch(taskId) === true ? this.#found.pullsOf(taskId) : this.#inner.taskPrIds(taskId);
  }
  async prs(ids: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null) return this.#inner.prs(ids);
    const [known, rest] = split(ids, id => found.hasPull(id));
    this.#putPulls(found, known);
    if (rest.length > 0) await this.#inner.prs(rest);
  }
  async taskPrs(taskIds: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null) return this.#inner.taskPrs(taskIds);
    const [known, rest] = split(taskIds, id => found.hasBranch(id));
    this.#putPulls(found, known.flatMap(taskId => found.pullsOf(taskId)).sort());
    if (rest.length > 0) await this.#inner.taskPrs(rest);
  }
  async prTask(prId: string): Promise<string | undefined> {
    if (this.#found?.hasPull(prId) !== true) return this.#inner.prTask(prId);
    return this.#found.pulls.get(prId)?.pull.sourceRef.slice(taskRef('').length);
  }
  async sharedRef(lock: RefLock): Promise<void> {
    // 主干的头随工作台一起读过了
    if (this.#found === null || lock !== 'none') await this.#inner.sharedRef(lock);
  }
  async task(id: string, lock: RefLock): Promise<void> {
    const found = this.#found;
    if (found === null || lock !== 'none' || !found.hasBranch(id)) return this.#inner.task(id, lock);
    const row = found.tasks.get(id);
    const head = row === undefined ? (found.row.task_head ?? null) : row.head;
    if (row === undefined && head === null) return;
    if (row === undefined || head === null)
      throw new Error(
        `Task ${id} in ${this.#partition.teamId}/${this.#partition.appId} lacks its registration or its ref`
      );
    this.state.tasks[id] = taskOf({ ...row, head });
  }
  async taskLineage(taskId: string): Promise<string[]> {
    const found = this.#found;
    if (found === null || this.#scope.lineage !== true || this.#scope.taskId !== taskId)
      return this.#inner.taskLineage(taskId);
    // 缺了引用的分支不在来源链上，同逐条读时；被谁接替由 `task()` 读
    const chain = [...found.tasks.values()].flatMap(({ succeeded_by: _by, head, ...row }) =>
      head === null ? [] : [{ ...row, head }]
    );
    for (const row of chain) this.state.tasks[row.id] = taskOf(row);
    return chain.map(row => row.id);
  }
  async threads(ids: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null) return this.#inner.threads(ids);
    const [known, rest] = split(ids, id => found.hasThread(id));
    this.#putThreads(found, thread => known.includes(thread.id));
    if (rest.length > 0) await this.#inner.threads(rest);
  }
  async prThreads(prId: string): Promise<void> {
    const found = this.#found;
    if (found?.hasThreadsOf(prId) !== true) return this.#inner.prThreads(prId);
    this.#putThreads(found, thread => thread.pr_id === prId);
  }
  async requiredThreads(taskIds: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null || this.#scope.threads !== 'open-and-required' || !taskIds.every(id => found.hasBranch(id)))
      return this.#inner.requiredThreads(taskIds);
    const prIds = new Set(taskIds.flatMap(taskId => found.pullsOf(taskId)));
    this.#putThreads(found, thread => thread.required && prIds.has(thread.pr_id));
  }
  prReviews(prId: string): Promise<void> {
    return this.#reviews([prId], () => this.#inner.prReviews(prId));
  }
  reviewsFor(prIds: readonly string[]): Promise<void> {
    return this.#reviews(prIds, () => this.#inner.reviewsFor(prIds));
  }
  async taskReviews(taskIds: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null || !taskIds.every(id => found.hasBranch(id))) return this.#inner.taskReviews(taskIds);
    const prIds = taskIds.flatMap(taskId => found.pullsOf(taskId));
    await this.#reviews(prIds, () => this.#inner.taskReviews(taskIds));
  }
  async candidates(ids: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null) return this.#inner.candidates(ids);
    const [known, rest] = split(ids, id => found.hasCandidate(id));
    for (const id of known) {
      const entry = found.candidates.get(id);
      if (entry !== undefined)
        this.state.candidates[id] = storedCandidateOf(entry.candidate, side(entry.meta, 'candidate', id));
    }
    if (rest.length > 0) await this.#inner.candidates(rest);
  }
  async approvalBases(prId: string, ids: readonly string[]): Promise<void> {
    const bases = this.#found?.bases;
    if (bases === undefined || !ids.every(id => bases.has(id))) return this.#inner.approvalBases(prId, ids);
    if (ids.length === 0) return;
    this.state.approvalBases = Object.fromEntries(
      ids.flatMap(id => {
        const { prId: of, approvalBase } = bases.get(id)!;
        if (of !== prId) return [];
        return [[id, approvalBase === id ? {} : { approvalBaseId: approvalBase }]];
      })
    );
  }

  #putPulls(found: Snapshot, ids: readonly string[]): void {
    for (const id of ids) {
      const entry = found.pulls.get(id);
      if (entry !== undefined) this.state.prs[id] = pullRequestOf(entry.pull, side(entry.meta, 'pull', id));
    }
  }
  #putThreads(found: Snapshot, wanted: (thread: ThreadEntry) => boolean): void {
    for (const thread of found.threads.filter(wanted))
      this.state.threads[thread.id] = threadOf(thread, structuredClone(thread.comments));
  }
  /** 这些变更请求的审核记录都读过了就从里面取，按写入的先后；否则照 `read` 去读。 */
  async #reviews(prIds: readonly string[], read: () => Promise<void>): Promise<void> {
    const found = this.#found;
    if (found === null || !prIds.every(id => found.hasReviews(id))) return read();
    this.state.reviews = (found.row.reviews ?? [])
      .filter(({ prId }) => prIds.includes(prId))
      .map(({ prId, review, meta }) => reviewOf(prId, review, side(meta, 'review', review.seq)));
  }
}
