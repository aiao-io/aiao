/**
 * @fileoverview 一条命令要读的状态，一条语句读完（ADMIN-US-290 阶段 E2，判据 C24）：平台的钩子里守卫与收尾各要读工作台、分支、变更请求、
 * 审核记录、讨论与预览，逐行去读一条命令就是二三十次往返，都在持有团队行锁的事务里。{@link SnapshotLoader} 按命令写明的范围
 * （{@link SnapshotScope}）用一条不加锁的语句读好，加载器的各个读法从里面取；范围之外的照旧逐条去读，读到的与逐条读的相同。
 *
 * 只给不取锁的读：平台在调用钩子之前已取好锁，语句的快照在取锁之后才开始，等锁期间别人提交的都看得到。取锁的读法原样交给里面的加载器。
 */
import type { TeamReview } from '@aiao/rx-plugin-team';
import type {
  TeamCommitPartition,
  TeamRecord,
  TeamSqlExecutor,
  TeamStoredWorkbench
} from '@aiao/rx-plugin-team/server';
import { lineageLimit } from '../approval.js';
import type {
  Comment,
  CommitMeta,
  Member,
  PullRequest,
  Review,
  SchemaManifest,
  StoredCandidate,
  Task,
  Thread,
  Workspace
} from '../model.js';
import { taskOf, threadOf, type TaskRow, type ThreadRow } from '../rows.js';
import { parseSchemaManifest } from '../schema.js';
import { taskRef } from '../team-commands/request.js';
import { lineageChain, rowByKey } from './pg-lineage.js';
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
  /** 另一种读法，不与 `taskId` 同时给：只读这条分支的登记、状态与头，名下的变更请求只读标识；要推送的版本链见 {@link PushedFacts} */
  readonly branch?: { readonly taskId: string } & PushedChain;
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
  /** 同一次尝试里已经读过、不会变的几项：不再读 */
  readonly known?: KnownFacts;
}

/** 已经读过、不再读的几项：主干的根与清单写下之后不变（清单的版本变了照旧去读）；成员只有持有团队行的命令可以照搬。 */
export type KnownFacts = Pick<Workspace, 'root' | 'schema'> & Partial<Pick<Workspace, 'members'>>;

/** 要推送的版本链：预期的分支头（首次推送是声明的起点）、命令里各版本的标识与它们改到的记录的标识。 */
export interface PushedChain {
  readonly start: string;
  readonly commitIds: readonly string[];
  readonly entityIds: readonly string[];
}

/** 核对要推送的版本链要的、已经存下的几样。 */
export interface PushedFacts {
  /** 命令里已经存在的版本 */
  readonly stored: readonly CommitMeta[];
  /** 起点在主干第一父链上的序号（分区的根为 0）；不在上面为 `null` */
  readonly startSeq: number | null;
  /**
   * 改到的记录在主干头上的内容，不论在哪种实体里，与状态里的主干头出自同一个快照：分支的起点就是主干头时，它就是起点时的内容。没有一起读
   * （起点不是主干头，或内存的存储）为 `null`
   */
  readonly trunkRecords: readonly TeamRecord[] | null;
}

type TaskEntry = Omit<TaskRow, 'head' | StateColumn>;
type StateColumn = Exclude<keyof TaskRow, 'id' | 'base' | 'origin_task_id' | 'succeeded_from' | 'origin_base' | 'head'>;
type StateEntry = Pick<TaskRow, StateColumn> & { readonly id: string };
type PullEntry = PullFacts & { readonly seq: number };
type PullMetaEntry = PullMeta & { readonly pullId: string };
type ReviewEntry = TeamReview & { readonly prId: string };
type ReviewMetaEntry = ReviewMeta & { readonly prId: string; readonly seq: number };
type ThreadEntry = ThreadRow & { readonly seq: number };
type CommentEntry = Comment & { readonly threadId: string; readonly seq: number };
type CandidateMetaEntry = CandidateMeta & { readonly candidateId: string };
interface BaseEntry {
  readonly id: string;
  readonly prId: string;
  readonly approvalBase: string;
}

/** 语句读回的一行：每一列是一个 JSON 值，范围里没有要读的那几列不在。行都没有排序，用到先后的在这边按写入的序号排。 */
interface SnapshotRow {
  readonly workspace: {
    readonly name: string;
    readonly initialAdminId: string;
    readonly quota: Workspace['quota'];
  } | null;
  readonly usage: Workspace['usage'] | null;
  readonly root?: string | null;
  readonly workbench: {
    readonly version: number;
    readonly policy: TeamStoredWorkbench['policy'];
    readonly policyRevision: number;
    readonly head: string | null;
  } | null;
  readonly manifest?: unknown;
  readonly members?: readonly (Member & { readonly seq: number })[];
  readonly shares: readonly { readonly id: string; readonly versions: number; readonly bytes: number }[];
  readonly chain?: readonly string[];
  readonly tasks?: readonly TaskEntry[];
  readonly states?: readonly StateEntry[];
  readonly successors?: readonly { readonly id: string; readonly of: string }[];
  readonly heads?: readonly { readonly ref: string; readonly head: string }[];
  readonly pull_ids?: readonly string[];
  readonly stored?: readonly CommitMeta[];
  /** `bigint` 列，驱动交回字符串 */
  readonly start_seq?: string | null;
  readonly trunk_records?: readonly TeamRecord[] | null;
  readonly pulls?: readonly PullEntry[];
  readonly pull_meta?: readonly PullMetaEntry[];
  readonly reviews?: readonly ReviewEntry[];
  readonly review_meta?: readonly ReviewMetaEntry[];
  readonly bases?: readonly BaseEntry[];
  readonly threads?: readonly ThreadEntry[];
  readonly comments?: readonly CommentEntry[];
  readonly candidates?: readonly CandidateFacts[];
  readonly candidate_meta?: readonly CandidateMetaEntry[];
}

/** 这个分区里一张表的各行聚成一个 JSON 数组，没有行时是空数组；`fields` 是 `json_build_object()` 的参数。 */
const rowsOf = (table: string, fields: string, where: string) =>
  `(SELECT coalesce(json_agg(json_build_object(${fields})), '[]'::json) FROM ${table} x
    WHERE x.team_id = $1 AND x.app_id = $2 AND ${where})`;
/** 公共表达式 `name` 的一列取成数组：只求值一次，用它找行的那一处因此是按标识去索引里找，不随工作台里的行数增长。 */
const listOf = (name: string, column: string, where = '') =>
  `ARRAY(SELECT ${column} FROM ${name}${where === '' ? '' : ` WHERE ${where}`})`;
const anyOf = (column: string, list: string) => `${column} = ANY (${list})`;
/**
 * 同 {@link rowsOf}，只读 `list` 里的标识各自那一行，按主键一行一行去找（{@link rowByKey}）：写成 `= ANY` 时，还没有统计信息的规划器会走团队与
 * 应用打头的别的索引，读遍工作台的全部分支。
 */
const rowsByKey = (table: string, key: string, fields: string, list: string, partial?: string) =>
  `(SELECT coalesce(json_agg(json_build_object(${fields})), '[]'::json)
    FROM (SELECT DISTINCT unnest(${list}) AS key) wanted
    CROSS JOIN LATERAL ${rowByKey(table, key, 'wanted.key', partial)} x)`;
/** 字段与列同名时 `json_build_object()` 的参数。 */
const same = (...columns: readonly string[]) => columns.map(column => `'${column}', x.${column}`).join(', ');

/** 工作台：行、配额与用量、策略与主干头、各成员的分支用量，没有读过的再加主干的根、当前版本的清单与全部成员。 */
const workbenchColumns = (known: KnownFacts | undefined): Record<string, string> => ({
  workspace: `(SELECT json_build_object('name', w.name, 'initialAdminId', w.initial_admin_id,
      'quota', json_build_object('versions', w.quota_versions, 'storage', w.quota_storage))
    FROM admin_private.workspaces w WHERE w.team_id = $1 AND w.app_id = $2)`,
  usage: `(SELECT json_build_object('versions', v.mainline_versions, 'storage', v.storage_bytes)
    FROM public.admin_workspace_versions v WHERE v.team_id = $1 AND v.app_id = $2)`,
  workbench: `(SELECT json_build_object('version', (b.schema ->> 'version')::integer, 'policy', b.policy,
      'policyRevision', b.policy_revision, 'head', (SELECT r.head FROM rx_team.refs r
        WHERE r.team_id = $1 AND r.app_id = $2 AND r.ref = b.trunk))
    FROM rx_team.workbenches b WHERE b.team_id = $1 AND b.app_id = $2)`,
  shares: rowsOf(
    'admin_private.member_usage',
    `'id', x.user_id, 'versions', x.branch_versions, 'bytes', x.branch_bytes`,
    '(x.branch_versions > 0 OR x.branch_bytes > 0)'
  ),
  ...(known === undefined ?
    {
      root: `(SELECT c.commit_id FROM rx_team.commits c
    WHERE c.team_id = $1 AND c.app_id = $2 AND cardinality(c.parent_ids) = 0)`,
      manifest: `(SELECT m.manifest FROM admin_private.schema_meta m
    WHERE m.team_id = $1 AND m.app_id = $2 AND m.version = (SELECT (b.schema ->> 'version')::integer
      FROM rx_team.workbenches b WHERE b.team_id = $1 AND b.app_id = $2))`
    }
  : {}),
  ...(known?.members === undefined ?
    {
      members: rowsOf(
        'admin_private.memberships',
        `'id', x.user_id, ${same('email', 'permissions', 'generation', 'active', 'seq')}`,
        'true'
      )
    }
  : {})
});

/** 分支的登记与状态、被谁接替与分支头。 */
const taskColumns = (ids: string, refs: string): Record<string, string> => ({
  tasks: rowsByKey(
    'admin_private.tasks',
    'id',
    same('id', 'base', 'origin_task_id', 'succeeded_from', 'origin_base'),
    ids
  ),
  states: rowsByKey(
    'admin_private.task_states',
    'task_id',
    `'id', x.task_id, 'state_revision', x.revision, 'state_changed_at', x.changed_at, 'state_changed_by', x.changed_by,
      ${same('name', 'owner_id', 'archived_at', 'deleted_at', 'past_owners', 'version_authors')},
      ${same('transfer_to', 'transfer_by', 'transfer_at')}`,
    ids
  ),
  // 每条分支至多被接替一次（唯一索引 `tasks_succeeded_once`）
  successors: rowsByKey(
    'admin_private.tasks',
    'succeeded_from',
    `'id', x.id, 'of', x.succeeded_from`,
    ids,
    'x.succeeded_from IS NOT NULL'
  ),
  heads: rowsByKey('rx_team.refs', 'ref', same('ref', 'head'), refs)
});

/** 从公共表达式 `prs` 与 `meta` 聚出的变更请求与它们的附表。 */
const pullColumns: Record<string, string> = {
  pulls: `(SELECT coalesce(json_agg(json_build_object('seq', x.seq, 'pullId', x.pull_id, 'sourceRef', x.source_ref,
      'authorId', x.author_id, 'title', x.title, 'description', x.description, 'state', x.state, 'draft', x.draft,
      'autoMerge', CASE WHEN x.auto_merge_by IS NOT NULL THEN json_build_object('enabledBy', x.auto_merge_by,
        'generation', x.auto_merge_generation, 'sourceHead', x.auto_merge_source) END)), '[]'::json) FROM prs x)`,
  pull_meta: `(SELECT coalesce(json_agg(json_build_object('pullId', x.pull_id, 'revision', x.revision,
      'candidateId', x.candidate_id, 'subscribers', x.subscribers)), '[]'::json) FROM meta x)`
};

/** 变更请求的审核记录与附表；`bases` 时另有 `ids` 里各条批准所审的预览沿用的基准。 */
const reviewColumns = (ids: string, bases: boolean): Record<string, string> => ({
  reviews: rowsOf(
    'rx_team.reviews',
    `'prId', x.pull_id, 'seq', x.seq, 'reviewerId', x.reviewer_id, 'verdict', x.verdict, 'candidateId', x.candidate_id,
      'generation', x.generation, 'dismissedReviewerId', x.dismissed_reviewer_id, 'reason', x.reason,
      'createdAt', x.created_at`,
    anyOf('x.pull_id', listOf('prs', 'pull_id'))
  ),
  review_meta: rowsOf(
    'admin_private.review_meta',
    `'prId', x.pull_id, 'seq', x.seq, 'id', x.id, 'source', x.source, 'revision', x.revision, 'stageId', x.stage_id`,
    anyOf('x.pull_id', listOf('prs', 'pull_id'))
  ),
  ...(bases ?
    {
      bases: rowsOf(
        'rx_team.candidates',
        `'id', x.candidate_id, 'prId', x.pull_id, 'approvalBase', x.approval_base`,
        anyOf(
          'x.candidate_id',
          `ARRAY(SELECT r.candidate_id FROM rx_team.reviews r
      WHERE r.team_id = $1 AND r.app_id = $2 AND ${anyOf('r.pull_id', ids)} AND r.verdict = 'approve')`
        )
      )
    }
  : {})
});

/** 从公共表达式 `asked` 聚出的讨论与它们的评论。 */
const threadColumns: Record<string, string> = {
  threads: `(SELECT coalesce(json_agg(asked), '[]'::json) FROM asked)`,
  comments: rowsOf(
    'admin_private.comments',
    `'threadId', x.thread_id, 'authorId', x.author_id, ${same('id', 'body', 'deleted', 'revision', 'at', 'seq')}`,
    anyOf('x.thread_id', listOf('asked', 'id'))
  )
};

/** 预览与它们的附表。 */
const candidateColumns = (ids: string): Record<string, string> => ({
  candidates: rowsOf(
    'rx_team.candidates',
    `'candidateId', x.candidate_id, 'pullId', x.pull_id, 'base', x.base, 'source', x.source, 'target', x.target,
      'schemaVersion', x.schema_version, 'policyRevision', x.policy_revision, 'approvalBase', x.approval_base,
      'createdBy', x.created_by, 'createdAt', x.created_at`,
    anyOf('x.candidate_id', ids)
  ),
  candidate_meta: rowsOf(
    'admin_private.candidate_meta',
    `'candidateId', x.candidate_id, ${same('resolutions', 'conflicts', 'checks', 'changes', 'overrides')}`,
    anyOf('x.candidate_id', ids)
  )
});

/** 命令写明的，或命令写明的分支上打开着的变更请求：它们的讨论全部要读。 */
const openPulls = (ids: string, branch: boolean) =>
  listOf(
    'prs',
    'pull_id',
    `${anyOf('pull_id', ids)}${branch ? " OR (state = 'open' AND source_ref = 'tasks/' || $3)" : ''}`
  );

/** 拼语句的各块：公共表达式、要读的列与参数（`$1`、`$2` 是分区）。 */
class SnapshotQuery {
  readonly #params: unknown[];
  readonly #tables: string[] = [];
  readonly #columns: Record<string, string>;

  constructor({ teamId, appId }: TeamCommitPartition, scope: SnapshotScope) {
    this.#params = [teamId, appId];
    this.#columns = workbenchColumns(scope.known);
    const { taskId, branch } = scope;
    if (branch !== undefined) this.#branchOnly(branch);
    // 来源链的写法固定用 $3、$4：分支最先
    const refs = taskId === undefined ? null : this.#branches(taskId, scope.lineage === true);
    const pulls = this.#pulls(refs, scope);
    const threads = this.#threads(pulls, scope);
    this.#candidates(pulls, threads, scope);
  }

  /** 语句与参数；只有沿来源链走的那一种写成递归查询。 */
  build(): { readonly sql: string; readonly params: readonly unknown[] } {
    const listed = Object.entries(this.#columns).map(([name, column]) => `${column} AS ${name}`);
    const keyword = Object.hasOwn(this.#columns, 'chain') ? 'WITH RECURSIVE' : 'WITH';
    const using = this.#tables.length === 0 ? '' : `${keyword} ${this.#tables.join(',\n  ')}\n`;
    return { sql: `${using}SELECT ${listed.join(',\n  ')}`, params: this.#params };
  }

  #add(value: unknown): string {
    this.#params.push(value);
    return `$${this.#params.length}`;
  }
  #list(ids: readonly string[]): string {
    return `${this.#add([...ids])}::text[]`;
  }

  /** 只有这条分支，与名下变更请求的标识。 */
  #branchOnly({ taskId, start, commitIds, entityIds }: { readonly taskId: string } & PushedChain): void {
    const [id, from] = [this.#add(taskId), this.#add(start)];
    Object.assign(this.#columns, taskColumns(`ARRAY[${id}::text]`, `ARRAY['tasks/' || ${id}::text]`), {
      pull_ids: `(SELECT coalesce(json_agg(p.pull_id), '[]'::json) FROM rx_team.pulls p
    WHERE p.team_id = $1 AND p.app_id = $2 AND p.source_ref = 'tasks/' || ${id}::text)`,
      stored: rowsOf(
        'rx_team.commits',
        `'id', x.commit_id, 'parentIds', x.parent_ids, 'authorId', x.author_id, 'createdAt', x.created_at,
      'contentFingerprint', x.content_fingerprint, ${same('kind', 'message')}`,
        anyOf('x.commit_id', this.#list(commitIds))
      ),
      // 根不在 trunk_commits 里，序号是 0；随分支压缩进主干的版本没有自己的序号
      start_seq: `(SELECT CASE WHEN cardinality(c.parent_ids) = 0 THEN 0 ELSE t.mainline_seq END
    FROM rx_team.commits c
    LEFT JOIN rx_team.trunk_commits t ON t.team_id = c.team_id AND t.app_id = c.app_id AND t.commit_id = c.commit_id
    WHERE c.team_id = $1 AND c.app_id = $2 AND c.commit_id = ${from})`,
      // 接着推送的分支看它登记的起点。按标识找走索引 admin_records_id，不随主干的记录数增长
      trunk_records: `(SELECT CASE WHEN r.head IN (${from}, (SELECT n.base FROM admin_private.tasks n
      WHERE n.team_id = $1 AND n.app_id = $2 AND n.id = ${id})) THEN ${rowsOf(
        'rx_team.records',
        `'entityId', x.entity_id, ${same('namespace', 'entity', 'fields')}`,
        anyOf('x.entity_id', this.#list(entityIds))
      )} END
    FROM rx_team.workbenches b JOIN rx_team.refs r ON r.team_id = b.team_id AND r.app_id = b.app_id AND r.ref = b.trunk
    WHERE b.team_id = $1 AND b.app_id = $2)`
    });
  }

  /** 这条分支，或连同来源链上的各条；交回它们的引用。 */
  #branches(taskId: string, lineage: boolean): string {
    const id = this.#add(taskId);
    if (!lineage) {
      const ref = `ARRAY['tasks/' || ${id}::text]`;
      Object.assign(this.#columns, taskColumns(`ARRAY[${id}::text]`, ref));
      return ref;
    }
    this.#add(lineageLimit);
    this.#tables.push(lineageChain);
    // 分支自己的引用另写：没有登记的分支不在来源链里，留下引用就说明数据已损坏
    const refs = `${listOf('chain', "'tasks/' || id")} || ('tasks/' || ${id}::text)`;
    this.#columns['chain'] = `(SELECT coalesce(json_agg(id ORDER BY depth), '[]'::json) FROM chain)`;
    Object.assign(this.#columns, taskColumns(listOf('chain', 'id'), refs));
    return refs;
  }

  /** 分支名下的与按标识读的变更请求；交回「讨论全部要读」的那几条，一条都不读时为 `null`。 */
  #pulls(refs: string | null, { prIds = [], reviews = false }: SnapshotScope): string | null {
    if (refs === null && prIds.length === 0) return null;
    const ids = this.#list(prIds);
    const wanted = [...(refs === null ? [] : [anyOf('p.source_ref', refs)]), anyOf('p.pull_id', ids)];
    this.#tables.push(
      `prs AS MATERIALIZED (
    SELECT p.* FROM rx_team.pulls p WHERE p.team_id = $1 AND p.app_id = $2 AND (${wanted.join(' OR ')})
  )`,
      `meta AS MATERIALIZED (
    SELECT m.* FROM admin_private.pull_meta m
    WHERE m.team_id = $1 AND m.app_id = $2 AND ${anyOf('m.pull_id', listOf('prs', 'pull_id'))}
  )`
    );
    Object.assign(this.#columns, pullColumns);
    if (reviews !== false) Object.assign(this.#columns, reviewColumns(ids, reviews === 'with-bases'));
    return openPulls(ids, refs !== null);
  }

  /** 讨论：变更请求上的与按标识读的；交回要不要看它们锚定的预览。 */
  #threads(open: string | null, { threads, threadIds = [] }: SnapshotScope): boolean {
    const anchored = open !== null && threads !== undefined;
    const wanted: string[] = [];
    if (anchored)
      wanted.push(
        threads === 'open' ?
          anyOf('t.pr_id', open)
        : `(${anyOf('t.pr_id', listOf('prs', 'pull_id'))} AND (t.required OR ${anyOf('t.pr_id', open)}))`
      );
    if (threadIds.length > 0) wanted.push(anyOf('t.id', this.#list(threadIds)));
    if (wanted.length === 0) return false;
    this.#tables.push(`asked AS MATERIALIZED (
    SELECT t.seq, t.id, t.pr_id, t.candidate_id, t.record_id, t.field, t.required, t.resolved, t.resolved_candidate_id,
      t.revision
    FROM admin_private.threads t WHERE t.team_id = $1 AND t.app_id = $2 AND (${wanted.join(' OR ')})
  )`);
    Object.assign(this.#columns, threadColumns);
    return anchored;
  }

  /** 预览：按标识读的、已解决的必须处理讨论锚定的（重新打开时比较）、这条分支还没合并的各条变更请求当前的。 */
  #candidates(open: string | null, anchored: boolean, { taskId, candidateIds = [], previews }: SnapshotScope): void {
    const lists = candidateIds.length > 0 ? [this.#list(candidateIds)] : [];
    if (anchored)
      lists.push(
        listOf(
          'asked',
          'coalesce(resolved_candidate_id, candidate_id)',
          `required AND resolved AND candidate_id IS NOT NULL AND record_id IS NOT NULL AND ${anyOf('pr_id', open!)}`
        )
      );
    const unmerged = listOf('prs', 'pull_id', "state <> 'merged' AND source_ref = 'tasks/' || $3");
    if (previews === true && taskId !== undefined)
      lists.push(listOf('meta', 'candidate_id', `candidate_id IS NOT NULL AND ${anyOf('pull_id', unmerged)}`));
    if (lists.length > 0) Object.assign(this.#columns, candidateColumns(lists.map(list => `(${list})`).join(' || ')));
  }
}

/** 按标识排好的一份行。 */
const keyed = <T>(rows: readonly T[] | undefined, idOf: (row: T) => string) =>
  new Map((rows ?? []).map(row => [idOf(row), row]));
/** 按写入的先后排好。 */
const inOrder = <T extends { readonly seq: number }>(rows: readonly T[] | undefined): T[] =>
  [...(rows ?? [])].sort((a, b) => a.seq - b.seq);

/** 取一行附表；缺了是内部错误，说法同逐条读时（`pg-workspace.ts` 的 `sideRow()`）。 */
function side<T>(rows: ReadonlyMap<string, T>, id: string, what: string): T {
  const row = rows.get(id);
  if (row === undefined) throw new Error(`${what} ${id} has no Admin side row`);
  return row;
}

/** 读好的一份状态，与范围对照着用：哪些行读过了，由这里回答。 */
class Snapshot {
  readonly #scope: SnapshotScope;
  readonly #row: SnapshotRow;
  readonly #tasks: ReadonlyMap<string, TaskEntry>;
  readonly #states: ReadonlyMap<string, StateEntry>;
  readonly #successors: ReadonlyMap<string, string>;
  readonly #heads: ReadonlyMap<string, string>;
  readonly #pulls: ReadonlyMap<string, PullEntry>;
  readonly #pullMeta: ReadonlyMap<string, PullMetaEntry>;
  readonly #threads: readonly ThreadEntry[];
  readonly #comments: ReadonlyMap<string, readonly CommentEntry[]>;
  readonly #candidates: ReadonlyMap<string, CandidateFacts>;
  readonly #candidateMeta: ReadonlyMap<string, CandidateMetaEntry>;
  readonly bases: ReadonlyMap<string, BaseEntry>;

  constructor(scope: SnapshotScope, row: SnapshotRow) {
    this.#scope = scope;
    this.#row = row;
    this.#tasks = keyed(row.tasks, task => task.id);
    this.#states = keyed(row.states, state => state.id);
    this.#successors = new Map((row.successors ?? []).map(next => [next.of, next.id]));
    this.#heads = new Map((row.heads ?? []).map(({ ref, head }) => [ref, head]));
    this.#pulls = keyed(row.pulls, pull => pull.pullId);
    this.#pullMeta = keyed(row.pull_meta, meta => meta.pullId);
    this.#threads = inOrder(row.threads);
    this.#comments = Map.groupBy(inOrder(row.comments), comment => comment.threadId);
    this.#candidates = keyed(row.candidates, candidate => candidate.candidateId);
    this.#candidateMeta = keyed(row.candidate_meta, meta => meta.candidateId);
    this.bases = keyed(row.bases, base => base.id);
  }

  /** 来源链上的分支，从近到远；没有按来源链读过为 `null`。 */
  chainOf(taskId: string): readonly string[] | null {
    return taskId === this.#scope.taskId ? (this.#row.chain ?? null) : null;
  }
  /** 这条分支连同名下的变更请求读过了：命令写明的那条，或它来源链上的。 */
  hasBranch(taskId: string): boolean {
    return taskId === this.#scope.taskId || (this.#scope.branch === undefined && this.#tasks.has(taskId));
  }
  /** 这条分支的登记、状态与头读过了。 */
  hasTask(taskId: string): boolean {
    return taskId === this.#scope.branch?.taskId || this.hasBranch(taskId);
  }
  /** 分支的一行，不带被谁接替；没有引用（或没有登记）为 `null`。 */
  taskRow(taskId: string): TaskRow | null {
    const [task, state, head] = [this.#tasks.get(taskId), this.#states.get(taskId), this.headOf(taskId)];
    return task === undefined || state === undefined || head === null ? null : { ...task, ...state, head };
  }
  /** 分支连同被谁接替；引用与登记都没有时为 `null`，只有其中一样时抛错。 */
  task(taskId: string): Task | null {
    const row = this.taskRow(taskId);
    if (row !== null) return taskOf({ ...row, succeeded_by: this.#successors.get(taskId) ?? null });
    if (!this.#tasks.has(taskId) && this.headOf(taskId) === null) return null;
    throw new Error(`Task ${taskId} lacks its registration or its ref`);
  }
  headOf(taskId: string): string | null {
    return this.#heads.get(taskRef(taskId)) ?? null;
  }

  /** 这条变更请求读过了（可能不存在）。 */
  hasPull(prId: string): boolean {
    return this.#pulls.has(prId) || this.#scope.prIds?.includes(prId) === true;
  }
  /** 变更请求的来源分支；不存在时没有。 */
  taskOfPull(prId: string): string | undefined {
    return this.#pulls.get(prId)?.sourceRef.slice(taskRef('').length);
  }
  /** 变更请求；不存在时没有。 */
  pull(prId: string): PullRequest | undefined {
    const pull = this.#pulls.get(prId);
    return pull && pullRequestOf(pull, side(this.#pullMeta, prId, 'pull'));
  }
  /** 只读标识的那条分支名下各条变更请求的标识，升序；没有这样读过为 `null`。 */
  pullIdsOf(taskId: string): string[] | null {
    return taskId === this.#scope.branch?.taskId ? [...(this.#row.pull_ids ?? [])].sort() : null;
  }
  /** 要推送的版本链要的几样；时刻按 ISO 写法。 */
  pushed(): PushedFacts {
    const { stored = [], start_seq: seq = null, trunk_records: trunkRecords = null } = this.#row;
    return {
      stored: stored.map(commit => ({ ...commit, createdAt: new Date(commit.createdAt).toISOString() })),
      startSeq: seq === null ? null : Number(seq),
      trunkRecords
    };
  }
  /** 几条分支名下各条变更请求的标识，升序。 */
  pullsOf(taskIds: readonly string[]): string[] {
    const refs = new Set(taskIds.map(taskRef));
    return [...this.#pulls.values()].flatMap(pull => (refs.has(pull.sourceRef) ? [pull.pullId] : [])).sort();
  }

  /** 这些变更请求的审核记录都读过了。 */
  hasReviews(prIds: readonly string[]): boolean {
    return this.#row.reviews !== undefined && prIds.every(id => this.hasPull(id));
  }
  /** 这些变更请求的审核记录，按写入的先后。 */
  reviews(prIds: readonly string[]): Review[] {
    const metas = keyed(this.#row.review_meta, meta => `${meta.prId}|${meta.seq}`);
    return inOrder(this.#row.reviews?.filter(({ prId }) => prIds.includes(prId))).map(({ prId, ...review }) =>
      reviewOf(prId, review, side(metas, `${prId}|${review.seq}`, 'review'))
    );
  }

  /** 这条变更请求的全部讨论读过了：命令写明的，或命令写明的分支上打开着的那条。 */
  hasThreadsOf(prId: string): boolean {
    const { threads, prIds, taskId } = this.#scope;
    if (threads === undefined) return false;
    const pull = this.#pulls.get(prId);
    const open = pull?.state === 'open' && taskId !== undefined && pull.sourceRef === taskRef(taskId);
    return open || prIds?.includes(prId) === true;
  }
  /** 这些分支名下各条变更请求的必须处理讨论都读过了。 */
  hasRequiredThreads(taskIds: readonly string[]): boolean {
    return this.#scope.threads === 'open-and-required' && taskIds.every(id => this.hasBranch(id));
  }
  hasThread(id: string): boolean {
    return this.#scope.threadIds?.includes(id) === true;
  }
  /** 读过的讨论里要的那些，按创建的先后。 */
  threads(wanted: (thread: ThreadRow) => boolean): Thread[] {
    return this.#threads.filter(wanted).map(thread => {
      const comments = this.#comments.get(thread.id) ?? [];
      return threadOf(
        thread,
        comments.map(({ id, authorId, body, deleted, revision, at }) => ({ id, authorId, body, deleted, revision, at }))
      );
    });
  }

  /** 这份预览读过了（可能不存在）。 */
  hasCandidate(id: string): boolean {
    return this.#candidates.has(id) || this.#scope.candidateIds?.includes(id) === true;
  }
  /** 预览；不存在时没有。 */
  candidate(id: string): StoredCandidate | undefined {
    const candidate = this.#candidates.get(id);
    return candidate && storedCandidateOf(candidate, side(this.#candidateMeta, id, 'candidate'));
  }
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
 * const inner = new PgWorkspaceLoader(sql, teamId, appId);
 * const manifest = (version: number) => app.schema(partition, version);
 * const loader = new SnapshotLoader(sql, partition, { taskId: 'a', prIds: ['pr'] }, inner, manifest);
 * await loader.workbench(); // 一次往返
 * await loader.task('a', 'none'); // 不再发语句
 * ```
 */
export class SnapshotLoader implements HookWorkspaceLoader {
  readonly #sql: TeamSqlExecutor;
  readonly #partition: TeamCommitPartition;
  readonly #scope: SnapshotScope;
  readonly #inner: HookWorkspaceLoader;
  readonly #manifest: (version: number) => Promise<SchemaManifest | null>;
  #found: Snapshot | null = null;

  get state(): Workspace {
    return this.#inner.state;
  }

  /**
   * @param sql - 这个事务的执行器（只读的即可）
   * @param partition - 分区
   * @param scope - 要读的范围
   * @param inner - 范围之外的行与取锁的读法用的加载器
   * @param manifest - 按版本读清单：读过的那一版不是当前的时才用
   */
  constructor(
    sql: TeamSqlExecutor,
    partition: TeamCommitPartition,
    scope: SnapshotScope,
    inner: HookWorkspaceLoader,
    manifest: (version: number) => Promise<SchemaManifest | null>
  ) {
    this.#manifest = manifest;
    this.#sql = sql;
    this.#partition = partition;
    this.#scope = scope;
    this.#inner = inner;
  }

  async workbench(): Promise<boolean> {
    const { sql, params } = new SnapshotQuery(this.#partition, this.#scope).build();
    const { rows } = await this.#sql.query(sql, params);
    const row = rows[0] as unknown as SnapshotRow;
    if (row.workspace === null) return false;
    // 下面几样都随初始化写入，缺了说明数据已损坏，说法同逐条读时
    const where = `${this.#partition.teamId}/${this.#partition.appId}`;
    if (row.workbench === null) throw new Error(`The platform workbench of ${where} is missing`);
    const { version, policy, policyRevision, head } = row.workbench;
    const schema = await this.#schemaOf(version, row.manifest);
    if (schema === null) throw new Error(`The schema ${version} of ${where} is missing`);
    if (head === null) throw new Error(`The shared branch of ${where} has no head`);
    if (row.usage === null) throw new Error(`The workspace version of ${where} is missing`);
    const root = this.#scope.known?.root ?? row.root;
    if (root === null || root === undefined) throw new Error(`workbench ${where} has no trunk root`);
    this.#found = new Snapshot(this.#scope, row);
    Object.assign(this.state, {
      name: row.workspace.name,
      initialAdminId: row.workspace.initialAdminId,
      schemaVersion: schema.schemaVersion,
      schema,
      policy: policyOf({ policy, policyRevision }),
      head,
      root,
      members: this.#membersOf(row),
      quota: row.workspace.quota,
      usage: row.usage,
      memberUsage: Object.fromEntries(row.shares.map(({ id, versions, bytes }) => [id, { versions, bytes }]))
    });
    return true;
  }

  /**
   * 要推送的版本链要的几样；只在范围写了 `branch`、`workbench()` 读过之后有。
   *
   * @returns 见 {@link PushedFacts}
   */
  pushed(): PushedFacts {
    if (this.#found === null || this.#scope.branch === undefined) throw new Error('the pushed chain was not read');
    return this.#found.pushed();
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
    const listed = this.#found?.pullIdsOf(taskId) ?? null;
    if (listed !== null) return listed;
    return this.#found?.hasBranch(taskId) === true ? this.#found.pullsOf([taskId]) : this.#inner.taskPrIds(taskId);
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
    this.#putPulls(found, found.pullsOf(known));
    if (rest.length > 0) await this.#inner.taskPrs(rest);
  }
  async prTask(prId: string): Promise<string | undefined> {
    return this.#found?.hasPull(prId) === true ? this.#found.taskOfPull(prId) : this.#inner.prTask(prId);
  }
  async sharedRef(lock: RefLock): Promise<void> {
    // 主干的头随工作台一起读过了
    if (this.#found === null || lock !== 'none') await this.#inner.sharedRef(lock);
  }
  async task(id: string, lock: RefLock): Promise<void> {
    const found = this.#found;
    if (found === null || lock !== 'none' || !found.hasTask(id)) return this.#inner.task(id, lock);
    const task = found.task(id);
    if (task !== null) this.state.tasks[id] = task;
  }
  async taskLineage(taskId: string): Promise<string[]> {
    const chain = this.#found?.chainOf(taskId) ?? null;
    if (this.#found === null || chain === null) return this.#inner.taskLineage(taskId);
    // 缺了引用的分支不在来源链上，被谁接替由 `task()` 读，都同逐条读时
    const rows = chain.map(id => this.#found!.taskRow(id)).filter(row => row !== null);
    for (const row of rows) this.state.tasks[row.id] = taskOf(row);
    return rows.map(row => row.id);
  }
  async threads(ids: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null) return this.#inner.threads(ids);
    const [known, rest] = split(ids, id => found.hasThread(id));
    this.#putThreads(found.threads(thread => known.includes(thread.id)));
    if (rest.length > 0) await this.#inner.threads(rest);
  }
  async prThreads(prId: string): Promise<void> {
    if (this.#found?.hasThreadsOf(prId) !== true) return this.#inner.prThreads(prId);
    this.#putThreads(this.#found.threads(thread => thread.pr_id === prId));
  }
  async requiredThreads(taskIds: readonly string[]): Promise<void> {
    if (this.#found?.hasRequiredThreads(taskIds) !== true) return this.#inner.requiredThreads(taskIds);
    const prIds = new Set(this.#found.pullsOf(taskIds));
    this.#putThreads(this.#found.threads(thread => thread.required && prIds.has(thread.pr_id)));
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
    await this.#reviews(found.pullsOf(taskIds), () => this.#inner.taskReviews(taskIds));
  }
  async candidates(ids: readonly string[]): Promise<void> {
    const found = this.#found;
    if (found === null) return this.#inner.candidates(ids);
    const [known, rest] = split(ids, id => found.hasCandidate(id));
    for (const id of known) {
      const candidate = found.candidate(id);
      if (candidate !== undefined) this.state.candidates[id] = candidate;
    }
    if (rest.length > 0) await this.#inner.candidates(rest);
  }
  async approvalBases(prId: string, ids: readonly string[]): Promise<void> {
    const bases = this.#found?.bases;
    if (bases === undefined || !ids.every(id => bases.has(id))) return this.#inner.approvalBases(prId, ids);
    if (ids.length === 0) return;
    const own = ids.map(id => bases.get(id)!).filter(base => base.prId === prId);
    this.state.approvalBases = Object.fromEntries(
      own.map(({ id, approvalBase }) => [id, approvalBase === id ? {} : { approvalBaseId: approvalBase }])
    );
  }

  /** 当前版本的清单：版本没变就是已经读过的那一份，变了另去读。 */
  async #schemaOf(version: number, manifest: unknown): Promise<SchemaManifest | null> {
    const known = this.#scope.known?.schema;
    if (known === undefined) return manifest === null ? null : parseSchemaManifest(manifest);
    return known.schemaVersion === version ? known : this.#manifest(version);
  }
  /** 全部成员，按加入的先后。 */
  #membersOf({ members }: SnapshotRow): Workspace['members'] {
    const known = this.#scope.known?.members;
    if (known !== undefined) return structuredClone(known);
    return Object.fromEntries(
      inOrder(members).map(({ id, email, permissions, generation, active }) => [
        id,
        { id, email, permissions, generation, active }
      ])
    );
  }

  #putPulls(found: Snapshot, ids: readonly string[]): void {
    for (const id of ids) {
      const pull = found.pull(id);
      if (pull !== undefined) this.state.prs[id] = pull;
    }
  }
  #putThreads(threads: readonly Thread[]): void {
    for (const thread of threads) this.state.threads[thread.id] = thread;
  }
  /** 这些变更请求的审核记录都读过了就从里面取，否则照 `read` 去读。 */
  async #reviews(prIds: readonly string[], read: () => Promise<void>): Promise<void> {
    if (prIds.length === 0) this.state.reviews = [];
    else if (this.#found?.hasReviews(prIds) === true) this.state.reviews = this.#found.reviews(prIds);
    else await read();
  }
}
