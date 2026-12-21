import { TeamCommitError, type TeamPull } from '@aiao/rx-plugin-team';
import { serializeCommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { pullRowOf, reviewRowOf, type PullMetaRow, type ReviewMetaRow } from '../../src/platform-reads.js';
import type { PlatformClientSet } from './platform.js';

/**
 * 上移的读取视图与读取函数的读取（ADMIN-US-290 阶段 E2，D-49 第 3 项）：`admin_prs`、`admin_reviews`、`admin_candidates`、`admin_commits`、
 * `shared_records`，以及 `admin_commit_exchange`、`admin_commit_history`、`admin_commit_changes`、`admin_commit_change_counts`、`admin_shared_records`、
 * `admin_review_inbox`，阶段 E2 之后不再是 Admin 的读取契约：浏览器读平台命令入口的 GET、平台的版本历史读取函数与 Admin 附表的只读投影。
 * 全栈用例照旧以这些名字调用 `rows()` / `rest()` / `rpc()`，这里按浏览器同一条读取路径取数，写成原来的行形状（列名、平台的修订号、`order=seq` 的
 * 先后）；读不到（不是可读成员）时与原来一样：视图是空数组、函数是 `null`。
 */

/** 一个工作台：团队与应用。 */
type Partition = { teamId: string; appId: string };
/** 一行：列名到值。 */
type Row = Record<string, unknown>;
/** 读取的结果：状态码与解析后的正文。 */
export interface Reply {
  status: number;
  body: unknown;
}
/**
 * 读上移视图与函数要用的来源：平台的客户端（命令入口的 GET 与版本历史的读取函数），与 Admin 附表的只读投影的直接读取（经 PostgREST，不经本文件的转换）。
 */
export interface LiftedSource {
  /** 平台的客户端 */
  readonly clients: PlatformClientSet;
  /** 读一个只读投影或读取函数，路径是 `视图?查询` */
  readonly raw: (path: string) => Promise<Reply>;
}

/** 本支持层读得了的上移视图：名字到它读出的行的来源。 */
const liftedViews = ['admin_prs', 'admin_reviews', 'admin_candidates', 'admin_commits', 'shared_records'] as const;
type LiftedView = (typeof liftedViews)[number];
/** 本支持层读得了的上移读取函数。 */
const liftedFunctions = [
  'admin_commit_exchange',
  'admin_commit_history',
  'admin_commit_changes',
  'admin_commit_change_counts',
  'admin_shared_records',
  'admin_review_inbox'
] as const;
type LiftedFunction = (typeof liftedFunctions)[number];

/** 一个查询参数的筛选：等于或属于一组值。 */
type Condition = { readonly eq: string } | { readonly in: readonly string[] };
/** 解析之后的视图查询。 */
interface Query {
  readonly where: Readonly<Record<string, Condition>>;
  readonly select: readonly string[] | undefined;
  readonly order: { readonly column: string; readonly descending: boolean } | undefined;
}

/** 解析 PostgREST 查询串里这套用例用到的写法：`列=eq.值`、`列=in.(甲,乙)`、`select=`、`order=列[.desc]`。 */
function queryOf(view: string, search: string): Query {
  const where: Record<string, Condition> = {};
  let select: string[] | undefined;
  let order: Query['order'];
  for (const part of search.split('&').filter(item => item !== '')) {
    const at = part.indexOf('=');
    const name = part.slice(0, at);
    const value = decodeURIComponent(part.slice(at + 1));
    if (name === 'select') select = value === '*' ? undefined : value.split(',');
    else if (name === 'order') {
      const [column, direction] = value.split('.');
      order = { column: column!, descending: direction === 'desc' };
    } else if (value.startsWith('eq.')) where[name] = { eq: value.slice(3) };
    else if (value.startsWith('in.(') && value.endsWith(')'))
      where[name] = { in: value.slice(4, -1) === '' ? [] : value.slice(4, -1).split(',') };
    else throw new Error(`${view}：支持层读不了查询条件 ${part}`);
  }
  return { where, select, order };
}

/** 一个值是否满足筛选（按文本比较，与 PostgREST 把列转成文本比较一致）。 */
function satisfies(value: unknown, condition: Condition): boolean {
  return 'eq' in condition ? String(value) === condition.eq : condition.in.includes(String(value));
}

/** 按查询筛选、排序、取列。 */
function shaped(rows: readonly Row[], query: Query, skipped: readonly string[]): Row[] {
  const kept = rows.filter(row =>
    Object.entries(query.where).every(
      ([column, condition]) => skipped.includes(column) || satisfies(row[column], condition)
    )
  );
  if (query.order) {
    const { column, descending } = query.order;
    kept.sort((a, b) => (Number(a[column]) - Number(b[column])) * (descending ? -1 : 1));
  }
  const { select } = query;
  return select === undefined ? kept : kept.map(row => Object.fromEntries(select.map(column => [column, row[column]])));
}

/** 平台的拒绝换成「读不到」：没有读权限或不存在时为 undefined，其余错误照常抛出。 */
async function unlessRefused<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof TeamCommitError && (error.code === 'forbidden' || error.code === 'not_found'))
      return undefined;
    throw error;
  }
}

/** 创建先后的键：平台的创建时间与标识（与浏览器读取层同一口径）。 */
const createdBefore = (a: Pick<TeamPull, 'createdAt' | 'pullId'>, b: Pick<TeamPull, 'createdAt' | 'pullId'>) =>
  a.createdAt < b.createdAt ? -1
  : a.createdAt > b.createdAt ? 1
  : a.pullId < b.pullId ? -1
  : a.pullId > b.pullId ? 1
  : 0;

/** 平台里本工作台的全部变更请求，按创建先后；不是可读成员时为空。 */
async function allPulls(clients: PlatformClientSet, partition: Partition): Promise<TeamPull[]> {
  const found: TeamPull[] = [];
  for (let cursor: string | undefined; ;) {
    const page = await unlessRefused(() =>
      clients.pulls.listPage(partition, { limit: 100, ...(cursor === undefined ? {} : { cursor }) })
    );
    if (page === undefined) return [];
    found.push(...page.items.map(item => item.pull));
    if (page.nextCursor === null) return found.sort(createdBefore);
    cursor = page.nextCursor;
  }
}

/** Admin 附表的行（经只读投影）：按工作台读全部，没有读权限时为空。 */
async function metaRows<T>(
  source: LiftedSource,
  view: string,
  partition: Partition,
  extra: string,
  columns: string
): Promise<T[]> {
  const response = await source.raw(
    `${view}?team_id=eq.${partition.teamId}&app_id=eq.${partition.appId}${extra}&select=${columns}`
  );
  if (response.status !== 200) throw new Error(`GET ${view} 返回 ${response.status}：${JSON.stringify(response.body)}`);
  return response.body as T[];
}

/** 变更请求行（`admin_prs` 的形状，修订号是平台的修订号），`seq` 是创建先后的序号。 */
async function pullViewRows(source: LiftedSource, query: Query, partition: Partition): Promise<Row[]> {
  const { clients } = source;
  const one = query.where['id'];
  const pulls =
    one && 'eq' in one ?
      ((await unlessRefused(() => clients.pulls.read(partition, one.eq)))?.pull ?? undefined)
    : undefined;
  const found =
    one && 'eq' in one ?
      pulls ? [pulls]
      : []
    : await allPulls(clients, partition);
  if (found.length === 0) return [];
  const metas = new Map(
    (await metaRows<PullMetaRow>(source, 'admin_pull_meta', partition, '', 'id,candidate_id,subscribers')).map(
      meta => [meta.id, meta] as const
    )
  );
  // 单条按标识读时序号要按全部变更请求的创建先后算
  const order = one && 'eq' in one ? await allPulls(clients, partition) : found;
  const sequence = new Map(order.map((pull, index) => [pull.pullId, index + 1]));
  const rows = found.map(pull => {
    const meta = metas.get(pull.pullId);
    if (!meta) throw new Error(`变更请求 ${pull.pullId} 缺少 Admin 的附表行`);
    const seq = sequence.get(pull.pullId);
    if (seq === undefined) throw new Error(`变更请求 ${pull.pullId} 不在全部变更请求里`);
    return { ...pullRowOf(pull, meta), seq } as unknown as Row;
  });
  return shaped(rows, query, ['team_id', 'app_id']);
}

/**
 * 审核行（`admin_reviews` 的形状）：平台的审核记录配上 Admin 附表里同一个接受顺序的行，`seq` 按创建先后与接受顺序排。只读附表里有审核行的变更请求
 * （没有审核的变更请求不用逐个读），给了 `pr_id` 只读这一条。
 */
async function reviewViewRows(source: LiftedSource, query: Query, partition: Partition): Promise<Row[]> {
  const { clients } = source;
  const one = query.where['pr_id'];
  const metas = await metaRows<ReviewMetaRow>(
    source,
    'admin_review_meta',
    partition,
    one && 'eq' in one ? `&pr_id=eq.${one.eq}` : '',
    'pr_id,seq,id,source,revision,stage_id'
  );
  const reviewed = [...new Set(metas.map(meta => meta.pr_id))];
  const views = (
    await Promise.all(
      reviewed.map(async id => ({ id, view: await unlessRefused(() => clients.pulls.read(partition, id)) }))
    )
  ).flatMap(({ id, view }) => (view === undefined ? [] : [{ id, view }]));
  const rows = views
    .flatMap(({ id, view }) =>
      view.reviews.map(review => {
        const meta = metas.find(item => item.pr_id === id && Number(item.seq) === review.seq);
        if (!meta) throw new Error(`审核 ${id}#${review.seq} 缺少 Admin 的附表行`);
        return { review, row: reviewRowOf(review, id, meta) };
      })
    )
    .sort((a, b) =>
      a.review.createdAt < b.review.createdAt ? -1
      : a.review.createdAt > b.review.createdAt ? 1
      : 0
    )
    .map(({ row }, index) => ({ ...row, seq: index + 1 }) as unknown as Row);
  return shaped(rows, query, ['team_id', 'app_id']);
}

/** 一个提交的元数据换成 `admin_commits` 的行。 */
const commitRow = (commit: {
  commitId: string;
  parentIds: readonly string[];
  kind: string;
  message: string;
  authorId: string;
  createdAt: string;
  candidateId: string | null;
}): Row => ({
  id: commit.commitId,
  parent_ids: commit.parentIds,
  kind: commit.kind,
  author_id: commit.authorId,
  message: commit.message,
  candidate_id: commit.candidateId,
  created_at: commit.createdAt
});

/** 版本行（`admin_commits` 的形状）：按标识读元数据；不带标识时是所有分支头沿第一父链走到根的全部版本，按创建先后。 */
async function commitViewRows(source: LiftedSource, query: Query, partition: Partition): Promise<Row[]> {
  const { clients } = source;
  const ids = query.where['id'];
  if (ids) {
    const wanted = 'eq' in ids ? [ids.eq] : [...ids.in];
    const metas = (await unlessRefused(() => clients.commits.commits(partition, wanted))) ?? [];
    return shaped(metas.map(commitRow), query, ['team_id', 'app_id', 'id']);
  }
  const heads = [
    ...(await metaRows<{ head: string }>(source, 'admin_workspaces', partition, '', 'head')),
    ...(await metaRows<{ head: string }>(source, 'admin_tasks', partition, '', 'head'))
  ].map(row => row.head);
  const found = new Map<string, Row>();
  for (const head of new Set(heads))
    for (let from: string | null = head; from !== null && !found.has(from);) {
      const history: Awaited<ReturnType<typeof clients.commits.history>> | undefined = await unlessRefused(() =>
        clients.commits.history(partition, { from: from!, limit: 100 })
      );
      if (history === undefined || history.commits.length === 0) break;
      for (const commit of history.commits) found.set(commit.commitId, commitRow(commit));
      const last: { parentIds: readonly string[] } = history.commits.at(-1)!;
      from = history.more ? (last.parentIds[0] ?? null) : null;
    }
  const ordered = [...found.values()]
    .map((row, index) => ({ row, index }))
    .sort((a, b) => String(a.row['created_at']).localeCompare(String(b.row['created_at'])) || b.index - a.index)
    .map(({ row }, index) => ({ ...row, seq: index + 1 }));
  return shaped(ordered, query, ['team_id', 'app_id']);
}

/** 主干记录行（`shared_records` 的形状）：平台读主干记录，给了记录标识只读这些。 */
async function recordViewRows(source: LiftedSource, query: Query, partition: Partition): Promise<Row[]> {
  const { clients } = source;
  const ids = query.where['record_id'];
  const records = [];
  if (ids) {
    const wanted = 'eq' in ids ? [ids.eq] : [...ids.in];
    records.push(
      ...((await unlessRefused(() => clients.commits.records(partition, { entityIds: wanted })))?.records ?? [])
    );
  } else
    for (let after: { namespace: string; entity: string; entityId: string } | undefined; ;) {
      const batch = await unlessRefused(() =>
        clients.commits.records(partition, { ...(after && { after }), limit: 1000 })
      );
      if (!batch) break;
      records.push(...batch.records);
      const last = batch.records.at(-1);
      if (!batch.more || !last) break;
      after = { namespace: last.namespace, entity: last.entity, entityId: last.entityId };
    }
  const rows = records.map(record => ({
    team_id: partition.teamId,
    app_id: partition.appId,
    record_id: record.entityId,
    entity: record.entity,
    fields: record.fields
  }));
  return shaped(rows, query, ['team_id', 'app_id', 'record_id']);
}

/** 这个路径读的是不是上移的视图（`视图?查询`）；是则交回视图名。 */
function liftedViewOf(path: string): LiftedView | undefined {
  const name = path.split('?')[0];
  return liftedViews.find(view => view === name);
}

/** 这个路径读的是不是上移的视图（`视图?查询`）。 */
export const isLiftedPath = (path: string): boolean => liftedViewOf(path) !== undefined;
/** 这个读取函数是不是上移的读取函数。 */
export const isLiftedFunction = (fn: string): boolean => liftedFunctions.some(name => name === fn);

/**
 * 读上移的视图：路径是 `视图?查询`。
 *
 * @returns 读到的行；路径读的不是上移的视图时为 undefined（调用方照常经 PostgREST 读）
 */
export async function liftedRest(source: LiftedSource, path: string): Promise<Reply | undefined> {
  const view = liftedViewOf(path);
  if (view === undefined) return undefined;
  const query = queryOf(view, path.slice(path.indexOf('?') + 1));
  if (view === 'admin_candidates') {
    // 候选读 Admin 附表的投影（连同平台候选表里的几列），列名与原来的视图相同
    return source.raw(path.replace(/^admin_candidates/, 'admin_candidate_meta'));
  }
  const read =
    view === 'admin_prs' ? pullViewRows
    : view === 'admin_reviews' ? reviewViewRows
    : view === 'admin_commits' ? commitViewRows
    : recordViewRows;
  const rows: Row[] = [];
  for (const partition of await partitionsOf(source, query)) rows.push(...(await read(source, query, partition)));
  return { status: 200, body: rows };
}

/** 视图查询的工作台：筛选里带了团队与应用就是它；没带时是调用者读得到的全部工作台（原来的视图按成员资格过滤）。 */
async function partitionsOf(source: LiftedSource, query: Query): Promise<Partition[]> {
  const team = query.where['team_id'];
  const app = query.where['app_id'];
  if (team && app && 'eq' in team && 'eq' in app) return [{ teamId: team.eq, appId: app.eq }];
  const response = await source.raw('admin_workspaces?select=team_id,app_id');
  if (response.status !== 200)
    throw new Error(`GET admin_workspaces 返回 ${response.status}：${JSON.stringify(response.body)}`);
  return (response.body as { team_id: string; app_id: string }[]).map(row => ({
    teamId: row.team_id,
    appId: row.app_id
  }));
}

/** 读取函数的参数里的工作台。 */
function partitionOfArgs(args: Readonly<Record<string, unknown>>): { teamId: string; appId: string } {
  return { teamId: String(args['p_team_id']), appId: String(args['p_app_id']) };
}

/** 交换记录的一页换成 `admin_commit_exchange` 的正文：头、是否还有、剩余数与序列化的提交。 */
async function exchangeBody(clients: PlatformClientSet, args: Readonly<Record<string, unknown>>) {
  const partition = partitionOfArgs(args);
  const known = [...((args['p_known'] as readonly string[] | null) ?? [])].reverse();
  const request = { ref: String(args['p_ref']), limit: Number(args['p_limit']) };
  // 已知提交最近的在前逐个试作起点，平台说不在第一父链上（ancestry）就换下一个，都不在就从根开始（与浏览器的下发同一口径）
  for (const afterCommitId of [...known, null]) {
    try {
      const page = await clients.commits.download(partition, { ...request, afterCommitId });
      return { ...page, commits: page.commits.map(serializeCommitExchangeRecord) };
    } catch (error) {
      if (!(error instanceof TeamCommitError && error.code === 'ancestry')) throw error;
    }
  }
  throw new Error('exchange: unreachable');
}

/**
 * 读上移的读取函数：参数是原来函数的参数（`p_team_id`、`p_app_id` 等）。
 *
 * @returns 读到的正文，不可读的工作台与原来一样是 `null`；函数不是上移的读取函数时为 undefined
 */
export async function liftedRpc(
  source: LiftedSource,
  fn: string,
  args: Readonly<Record<string, unknown>>
): Promise<Reply | undefined> {
  if (!liftedFunctions.some(name => name === fn)) return undefined;
  const { clients } = source;
  const partition = partitionOfArgs(args);
  const read = async (work: () => Promise<unknown>): Promise<Reply> => {
    try {
      return { status: 200, body: await work() };
    } catch (error) {
      if (error instanceof TeamCommitError && error.code === 'forbidden') return { status: 200, body: null };
      throw error;
    }
  };
  switch (fn as LiftedFunction) {
    case 'admin_commit_exchange':
      return read(() => exchangeBody(clients, args));
    case 'admin_commit_history':
      return read(() =>
        clients.commits.history(partition, {
          from: String(args['p_from']),
          until: (args['p_until'] as string | null) ?? null,
          limit: Number(args['p_limit'])
        })
      );
    case 'admin_commit_changes':
      return read(() =>
        clients.commits.changes(partition, {
          commitIds: args['p_commit_ids'] as string[],
          ...(args['p_record_ids'] ? { entityIds: args['p_record_ids'] as string[] } : {})
        })
      );
    case 'admin_commit_change_counts':
      return read(async () =>
        Object.fromEntries(await clients.commits.changeCounts(partition, args['p_commit_ids'] as string[]))
      );
    case 'admin_shared_records':
      return read(async () => {
        const ids = args['p_record_ids'] as string[] | null;
        const page = await clients.commits.records(partition, ids ? { entityIds: ids } : {});
        return {
          head: page.head,
          records: page.records.map(record => ({
            record_id: record.entityId,
            entity: record.entity,
            fields: record.fields
          }))
        };
      });
    case 'admin_review_inbox':
      return read(async () => (await clients.pulls.inbox(partition)).map(item => item.pull.pullId));
  }
}
