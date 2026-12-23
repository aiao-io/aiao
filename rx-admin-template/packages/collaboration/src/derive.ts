import { applyChanges, diffRecords, revertChanges } from './changes.js';
import { duplicatePlaces, holdersOf, type FieldPlace } from './checks.js';
import {
  CollaborationError,
  demand,
  historyPageSize,
  type CandidateSummary,
  type ChangeSet,
  type ChangeUnit,
  type CommitContent,
  type CommitKind,
  type CommitPage,
  type CommitSummary,
  type DataRow,
  type Records,
  type SchemaManifest,
  type StoredCandidate
} from './model.js';
import { maxChanges, mergeRecords, rowAt, sortRecords } from './records.js';
import { schemaModel, systemFieldOf } from './schema.js';

/**
 * 提交图里的一个节点：走图只需要的信息。`parent` 是第一父（根为 null）：每个提交的单元是相对第一父的增量，
 * 推导内容只沿第一父链走，升级前双父合并版本的第二父（被合并的任务头）不在走图路径上。
 * `candidateId` 是合并版本依据的合并预览（其余为 null），与种类一起判定它是不是主干上的版本（见 {@link onTrunk}）。
 */
export interface Link {
  id: string;
  parent: string | null;
  kind: CommitKind;
  candidateId: string | null;
}
/**
 * 主干上的版本（ADMIN-US-275，契约 C12「压缩合并」）：种类不是 `normal`（升级前的双父合并版本 `merge` 与共享分支根
 * `baseline`），或带合并预览标识（压缩合并写下的单父 `normal` 版本）。分支上的版本是不带合并预览标识的 `normal`，
 * 分支血缘走到第一个主干版本为止。迁移里的 `admin_commit_lineage()` 与 PostgreSQL 存储的血缘查询按同一判定截断。
 *
 * @param commit - 版本的种类与合并预览标识（走图的节点或提交摘要）
 * @returns 是不是主干上的版本
 */
export const onTrunk = (commit: { readonly kind: CommitKind; readonly candidateId?: string | null }): boolean =>
  commit.kind !== 'normal' || typeof commit.candidateId === 'string';
/** 沿第一父走出的一段路径：`links` 从新到旧，`reached` 表示走到了目标（目标是 null 时指走到了根）。 */
export interface Path {
  links: Link[];
  reached: boolean;
}
/** 一个任务提交的血缘：任务提交从新到旧，直到最近的主干版本（合并版本或根，不含），`anchor` 就是它。 */
export interface Lineage {
  links: Link[];
  anchor: Link;
}
/**
 * 走图查询返回的一行（PostgreSQL 的递归查询与公开读取函数同一形状）：`parent_id` 是第一父，`candidate_id` 是合并版本
 * 依据的合并预览（其余为 null）。
 */
export interface LinkRow {
  id: string;
  parent_id: string | null;
  kind: CommitKind;
  candidate_id: string | null;
}
/** 提交元数据的一行（提交表与公开投影 `admin_commits` 同名列）；`created_at` 是 `toISOString()` 写法的文本。 */
export interface CommitRow {
  id: string;
  parent_ids: string[];
  kind: CommitKind;
  author_id: string | null;
  message: string;
  created_at: string;
  candidate_id: string | null;
}
/** 单元的一行（变更表与公开读取函数同名列）：交换格式单元的九列加上所属提交与序号。 */
export interface ChangeRow {
  commit_id: string;
  sequence: number;
  unit_id: string;
  transaction_id: string | null;
  namespace: string;
  entity: string;
  entity_id: string;
  operation: ChangeSet['operation'];
  patch: ChangeSet['patch'];
  inverse_patch: ChangeSet['inversePatch'];
  origin: ChangeUnit['origin'];
}
/**
 * 共享分支：头与根。根是初始化写下的 `baseline` 提交，内容恒为空记录；推导时走到根就是空记录，
 * 不必沿共享分支一路回退，成本因此与「从根起步」时的读取一样只取决于所问的内容。
 */
export interface SharedBranch {
  head: string;
  root: string;
}

/**
 * 推导提交与候选内容所需的只读存储。服务端的 PostgreSQL 存储、浏览器经 Supabase 公开投影的读取与测试用的内存存储都实现它，
 * 推导因此只有一份代码。读取成本只取决于所问的内容，不取决于工作区里一共有多少提交。
 */
export interface ContentSource {
  /** 按标识读取已存在提交的元数据；不存在的标识不出现在结果里。 */
  commits(ids: readonly string[]): Promise<Map<string, CommitSummary>>;
  /**
   * 从 `from` 沿第一父向前走（含 `from`），到 `until`（不含）为止；`until` 为 null 表示一直走到根。
   * `from` 与 `until` 相同时路径为空且已到达。
   */
  path(from: string, until: string | null): Promise<Path>;
  /**
   * 提交历史的一段：从 `from` 沿第一父向前（含 `from`），到 `until`（不含）或根为止，最多 `limit` 个，从新到旧。
   * 只读元数据，按 `limit` 截断，成本与工作区的提交总数无关。
   */
  history(from: string, until: string | null, limit: number): Promise<CommitSummary[]>;
  /** 从任务提交 `id` 沿第一父向前走到最近的共享分支提交（不含）；`id` 不存在时抛出 `not_found`。 */
  lineage(id: string): Promise<Lineage>;
  /** 读取提交的单元，按提交内的顺序；`records` 给出时只取这些记录的单元。没有单元的提交可以不出现在结果里。 */
  changes(ids: readonly string[], records?: readonly string[]): Promise<Map<string, ChangeUnit[]>>;
  /** 共享分支当前的记录；`records` 给出时只取这些记录。 */
  shared(records?: readonly string[]): Promise<Records>;
}

/** 提交元数据行转成提交摘要：合并提交另带它依据的候选。 */
export function commitSummaryOf(row: CommitRow): CommitSummary {
  const summary: CommitSummary = {
    id: row.id,
    parentIds: [...row.parent_ids],
    kind: row.kind,
    authorId: row.author_id,
    message: row.message,
    createdAt: row.created_at
  };
  if (row.candidate_id !== null) summary.candidateId = row.candidate_id;
  return summary;
}
/** 单元行按提交分组，保持每个提交内的顺序（行已按提交与序号排好）；九列原样还原，不改写取值。 */
export function changesOf(rows: readonly ChangeRow[]): Map<string, ChangeUnit[]> {
  const found = new Map<string, ChangeUnit[]>();
  for (const row of rows) {
    const list = found.get(row.commit_id) ?? [];
    list.push({
      unitId: row.unit_id,
      transactionId: row.transaction_id,
      namespace: row.namespace,
      entity: row.entity,
      entityId: row.entity_id,
      operation: row.operation,
      patch: row.patch,
      inversePatch: row.inverse_patch,
      origin: row.origin
    });
    found.set(row.commit_id, list);
  }
  return found;
}
/** 走图的一行还原成节点。 */
const linkOf = (row: LinkRow): Link => ({
  id: row.id,
  parent: row.parent_id,
  kind: row.kind,
  candidateId: row.candidate_id
});
/** 由走图查询的行还原从 `from` 到 `until` 的路径：从 `from` 起逐个按第一父找，缺行即未到达，遇环即拒绝。 */
export function pathOf(rows: readonly LinkRow[], from: string, until: string | null): Path {
  const byId = new Map(rows.map(row => [row.id, row]));
  const links: Link[] = [];
  let cursor: string | null = from;
  while (cursor !== null && cursor !== until) {
    const row = byId.get(cursor);
    if (!row) return { links, reached: false };
    demand(links.length <= byId.size, 'ancestry', '版本图不能包含环');
    links.push(linkOf(row));
    cursor = row.parent_id;
  }
  return { links, reached: cursor === until };
}
/**
 * 由血缘查询的行还原任务提交 `id` 的血缘：一直走到第一个主干版本（它是锚点，不计入，见 {@link onTrunk}）；
 * 走到头也没有、或中途缺了父提交的行，都是链没有接到主干上（找不到可信共同起点），遇环即拒绝。
 */
export function lineageOf(rows: readonly LinkRow[], id: string): Lineage {
  const byId = new Map(rows.map(row => [row.id, row]));
  demand(byId.has(id), 'not_found', '版本不存在');
  const links: Link[] = [];
  let cursor: string | null = id;
  while (cursor !== null) {
    const row = byId.get(cursor);
    demand(row, 'ancestry', '找不到可信共同起点');
    demand(links.length <= byId.size, 'ancestry', '版本图不能包含环');
    const link = linkOf(row);
    if (onTrunk(link)) return { links, anchor: link };
    links.push(link);
    cursor = row.parent_id;
  }
  // 任务提交的第一父链没有接到共享分支上：提交图不可信
  throw new CollaborationError('ancestry', '找不到可信共同起点');
}

/**
 * 共享分支在提交 `until` 时的记录：从 `head` 时的记录 `rows` 出发，由新到旧反向应用其间各合并提交的 `inversePatch`。
 * `rows` 被就地修改；`ids` 给出时 `rows` 与单元都只含这些记录。`until` 不在共享分支上（找不到可信共同起点）时返回 null。
 */
async function revertShared(
  source: ContentSource,
  rows: Records,
  head: string,
  until: string,
  ids?: readonly string[]
): Promise<Records | null> {
  const path = await source.path(head, until);
  if (!path.reached) return null;
  const changes = await source.changes(
    path.links.map(link => link.id),
    ids
  );
  for (const link of path.links) revertChanges(rows, changes.get(link.id) ?? []);
  return rows;
}
/** 把任务分支上的提交由旧到新应用到 `rows` 上（就地修改）。 */
function forward(rows: Records, links: readonly Link[], changes: ReadonlyMap<string, ChangeSet[]>): Records {
  for (const link of [...links].reverse()) applyChanges(rows, changes.get(link.id) ?? []);
  return rows;
}
/** 在 `rows`（共同起点时的记录）上应用 `from` 到 `base`（不含）之间的任务提交；`from` 不经过 `base` 时返回 null。 */
async function forwardTask(
  source: ContentSource,
  rows: Records,
  from: string,
  base: string,
  ids?: readonly string[]
): Promise<Records | null> {
  const path = await source.path(from, base);
  if (!path.reached) return null;
  const changes = await source.changes(
    path.links.map(link => link.id),
    ids
  );
  return forward(rows, path.links, changes);
}

/**
 * 共享分支在共享提交 `commit` 时的记录（可只取 `ids`）：当前共享记录加上其后各合并提交的反向变更；`commit` 是根时是空记录。
 * 找不到时返回 null。
 */
export async function sharedRecordsAt(
  source: ContentSource,
  shared: SharedBranch,
  commit: string,
  ids?: readonly string[]
): Promise<Records | null> {
  if (commit === shared.root) return {};
  return revertShared(source, await source.shared(ids), shared.head, commit, ids);
}
/**
 * 任务分支在提交 `commit` 时的记录（可只取 `ids`）：共同起点 `base` 时的共享记录，加上任务在 `base` 之后的各提交单元。
 * 找不到可信共同起点时返回 null。
 */
export async function taskRecordsAt(
  source: ContentSource,
  shared: SharedBranch,
  base: string,
  commit: string,
  ids?: readonly string[]
): Promise<Records | null> {
  const start = await sharedRecordsAt(source, shared, base, ids);
  return start && forwardTask(source, start, commit, base, ids);
}
/**
 * 要对比的两个版本（ADMIN-US-258）：同一条第一父链上的较早与较晚两个版本。主干上的版本不给 `base`；分支上的版本给出分支的起点
 * （主干上的版本），两个版本都在起点之后。
 */
export interface VersionPair {
  /** 较早的版本 */
  readonly older: string;
  /** 较晚的版本，沿第一父链能走到较早的版本 */
  readonly newer: string;
  /** 分支的起点；主干上的版本时不给 */
  readonly base?: string;
}
/** 两个版本之间的净差异：其间改到的记录在较早与较晚两个时刻的内容（一边没有即那时不存在），以及内容不同的记录数。 */
export interface VersionDiff {
  readonly before: Records;
  readonly after: Records;
  readonly changed: number;
}
/** 两份记录里内容不同的记录（新增、删除与字段有变化的）。 */
const changedRecords = (before: Records, after: Records): Set<string> =>
  new Set(diffRecords(before, after, () => '').map(change => change.entityId));
const pickRecords = (rows: Records, ids: ReadonlySet<string>): Records =>
  Object.fromEntries(Object.entries(rows).filter(([id]) => ids.has(id)));
/**
 * 两个版本之间的净差异（ADMIN-US-258 AC#3）：沿第一父链取较晚版本回到较早版本（不含）之间的版本，读它们改到的记录标识，再只取这些记录
 * 在两个时刻的内容——主干上的版本取共享分支在那一刻的记录（{@link sharedRecordsAt}），分支上的版本取起点时的共享记录加上其后的分支单元
 * （{@link taskRecordsAt}）。中间改了又改回的字段因此不算差异，只交回内容确实不同的记录。不产生任何写入。
 *
 * @param source - 只读存储
 * @param shared - 当前共享头与根
 * @param pair - 较早与较晚的版本（分支上的给出起点）
 * @param limit - 内容不同的记录数上限，默认是单个版本的上限 {@link maxChanges}；超过时按 `limit` 拒绝，不交回部分结果
 * @returns 净差异
 */
export async function versionDiff(
  source: ContentSource,
  shared: SharedBranch,
  pair: VersionPair,
  limit: number = maxChanges
): Promise<VersionDiff> {
  const path = await source.path(pair.newer, pair.older);
  demand(path.reached, 'invalid', '两个版本不在同一条历史上');
  const units = await source.changes(path.links.map(link => link.id));
  const ids = [...new Set([...units.values()].flat().map(unit => unit.entityId))].sort();
  if (!ids.length) return { before: {}, after: {}, changed: 0 };
  const at = (commit: string) =>
    pair.base === undefined ?
      sharedRecordsAt(source, shared, commit, ids)
    : taskRecordsAt(source, shared, pair.base, commit, ids);
  const before = await at(pair.older);
  const after = await at(pair.newer);
  demand(before && after, 'ancestry', '找不到可信共同起点');
  const changed = changedRecords(before, after);
  demand(changed.size <= limit, 'limit', '两个版本之间的差异超过上限：请选更近的两个版本', {
    limit,
    changed: changed.size
  });
  return { before: pickRecords(before, changed), after: pickRecords(after, changed), changed: changed.size };
}
/**
 * 一个提交的完整记录：根是空记录；主干上的合并版本（{@link onTrunk}）取共享分支在它那一刻的记录；
 * 任务提交取它最近的主干版本祖先的记录加上其间的任务单元。
 */
export async function commitRecords(
  source: ContentSource,
  shared: SharedBranch,
  meta: Pick<CommitSummary, 'id' | 'kind' | 'candidateId'>
): Promise<Records> {
  if (onTrunk(meta)) {
    const records = await sharedRecordsAt(source, shared, meta.id);
    demand(records, 'ancestry', '找不到可信共同起点');
    return records;
  }
  const lineage = await source.lineage(meta.id);
  const start = await sharedRecordsAt(source, shared, lineage.anchor.id);
  demand(start, 'ancestry', '找不到可信共同起点');
  const changes = await source.changes(lineage.links.map(link => link.id));
  return forward(start, lineage.links, changes);
}
/** 几条记录在三处的内容：分支上、主干头、两者的共同起点；一处没有即那里没有这条记录。 */
interface RecordSides {
  readonly branch: Records;
  readonly trunk: Records;
  readonly start: Records;
}
/** 几条记录在分支版本 `commit` 与主干头各是什么。共同起点是分支血缘接到的主干版本；共享记录只读一次，起点从同一份反推。 */
async function sidesAt(
  source: ContentSource,
  shared: SharedBranch,
  commit: string,
  ids: readonly string[]
): Promise<RecordSides> {
  const [{ links, anchor }, trunk] = await Promise.all([source.lineage(commit), source.shared(ids)]);
  const start =
    anchor.id === shared.root ? {} : await revertShared(source, structuredClone(trunk), shared.head, anchor.id, ids);
  demand(start, 'ancestry', '找不到可信共同起点');
  const changes = await source.changes(
    links.map(link => link.id),
    ids
  );
  return { branch: forward(structuredClone(start), links, changes), trunk, start };
}
/** 每条记录的整行，依次取分支、主干头、共同起点里第一处有它的：哪一边删掉了它，都还认得出它是哪一条；三处都没有的为 null。 */
const locatedRecords = ({ branch, trunk, start }: RecordSides, ids: readonly string[]) =>
  Object.fromEntries(
    ids.map(id => [id, [branch, trunk, start].map(rows => rowAt(rows, id)).find(row => row !== undefined) ?? null])
  );
/** 三处的内容合并的结果，没有冲突选择。 */
const mergedRecords = ({ branch, trunk, start }: RecordSides, manifest: SchemaManifest): Records =>
  mergeRecords(start, branch, trunk, [], systemFieldOf(manifest)).records;
/**
 * `merged` 里取值重复的，主干上还有哪条记录也是这个取值（主干自己没有重复，一个取值至多一条）。主干不能按取值查，要读全部记录，所以只在
 * 真有重复时读。
 */
async function trunkHolders(source: ContentSource, manifest: SchemaManifest, merged: Records): Promise<string[]> {
  const model = schemaModel(manifest);
  const repeated = [...holdersOf(model, merged)].filter(([, { ids }]) => ids.length > 1);
  if (repeated.length === 0) return [];
  const trunk = holdersOf(model, await source.shared());
  return repeated.flatMap(([key]) => trunk.get(key)?.ids ?? []).filter(id => !Object.hasOwn(merged, id));
}

/** 要写明在哪的冲突与检查（{@link locatedIssues}）。 */
export interface IssueQuery {
  /** 工作台此刻的数据模式清单 */
  readonly schema: SchemaManifest;
  /** 冲突与检查落在的记录 */
  readonly ids: readonly string[];
  /** 平台报了唯一、Admin 报不报要看合并结果的几处；没有为空 */
  readonly unique: readonly FieldPlace[];
}
/** 冲突与检查落在的记录，与 Admin 报唯一的几处。 */
export interface LocatedIssues {
  /**
   * 点到的与 `duplicates` 里的每条记录的整行，依次取分支、主干头、两者的共同起点里第一处有它的（同服务端写明冲突与检查在哪时的先后），
   * 三处都没有的为 null
   */
  readonly records: Readonly<Record<string, DataRow | null>>;
  /** Admin 报唯一的几处（{@link duplicatePlaces}）；没有点到唯一时不给 */
  readonly duplicates?: readonly FieldPlace[];
}
/**
 * 把分支并进主干头的冲突与检查落在哪几条记录上。只按标识读；点到的几处唯一里真有取值重复的，再读一次全部主干记录，找没有点到的持有者
 * （按合并之后的取值比，分支把它改走或删掉了就不算）。
 *
 * @param source - 只读存储
 * @param shared - 当前共享头与根
 * @param commit - 分支上的版本
 * @param query - 清单与点到的记录
 * @returns 每条记录的整行，与 Admin 报唯一的几处
 */
export async function locatedIssues(
  source: ContentSource,
  shared: SharedBranch,
  commit: string,
  { schema, ids, unique }: IssueQuery
): Promise<LocatedIssues> {
  const wanted = [...new Set([...ids, ...unique.map(({ entityId }) => entityId)])];
  const near = await sidesAt(source, shared, commit, wanted);
  const records = locatedRecords(near, wanted);
  if (unique.length === 0) return { records };
  const merged = mergedRecords(near, schema);
  const others = await trunkHolders(source, schema, merged);
  if (others.length > 0) {
    const far = await sidesAt(source, shared, commit, others);
    Object.assign(records, locatedRecords(far, others));
    Object.assign(merged, mergedRecords(far, schema));
  }
  return { records, duplicates: duplicatePlaces(schema, merged, unique) };
}
/** 候选最终结果的记录（可只取 `ids`）：它生成时的目标版本 T 的记录加上它存储的变更。 */
export async function candidateRecords(
  source: ContentSource,
  shared: SharedBranch,
  candidate: StoredCandidate,
  ids?: readonly string[]
): Promise<Records> {
  const target = await sharedRecordsAt(source, shared, candidate.target, ids);
  demand(target, 'ancestry', '找不到可信共同起点');
  const wanted = ids && new Set(ids);
  return applyChanges(
    target,
    wanted ? candidate.changes.filter(change => wanted.has(change.entityId)) : candidate.changes
  );
}

/** 候选的元数据：去掉存储的字段级变更；最终记录经按需读取获得。 */
export function candidateSummary(candidate: StoredCandidate): CandidateSummary {
  const summary: Partial<StoredCandidate> = { ...candidate };
  delete summary.changes;
  return summary as CandidateSummary;
}
/** 提交的摘要：只挑摘要的字段（存储可能交回带内容指纹的元数据，读取结果里不带它）。 */
export function commitSummary(meta: CommitSummary): CommitSummary {
  const summary: CommitSummary = {
    id: meta.id,
    parentIds: [...meta.parentIds],
    kind: meta.kind,
    authorId: meta.authorId,
    message: meta.message,
    createdAt: meta.createdAt
  };
  if (meta.candidateId !== undefined) summary.candidateId = meta.candidateId;
  return summary;
}
/** 一个提交的完整内容：元数据、它自身的单元与推导出的整份记录；未知 ID 返回 `not_found`。 */
export async function commitContent(source: ContentSource, shared: SharedBranch, id: string): Promise<CommitContent> {
  const meta = (await source.commits([id])).get(id);
  demand(meta, 'not_found', '版本不存在');
  const records = await commitRecords(source, shared, meta);
  const changes = (await source.changes([id])).get(id) ?? [];
  return { ...commitSummary(meta), changes, records: sortRecords(records) };
}
/** 一个合并候选的完整内容：摘要加上推导出的最终记录。 */
export async function candidateContent(source: ContentSource, shared: SharedBranch, candidate: StoredCandidate) {
  return { ...candidateSummary(candidate), records: sortRecords(await candidateRecords(source, shared, candidate)) };
}
/** 分页条数：省略时取默认值，否则必须是 1～上限的整数，审计与提交历史共用。 */
export function pageLimit(limit: number | undefined, size: { default: number; maximum: number }): number {
  const value = limit ?? size.default;
  demand(Number.isInteger(value) && value >= 1 && value <= size.maximum, 'invalid', '请求字段不合法');
  return value;
}
/** 提交历史要读的一段分支：从 `head` 走到 `until`（不含）；共享分支走到根，任务分支走到它的共同起点。 */
export interface HistoryBranchRange {
  head: string;
  until: string;
}
/**
 * 提交历史的一页（从新到旧，只含元数据）。`before` 是上一页的 `nextBefore`，从它的第一父接着读；未知的 `before`
 * 返回 `not_found`。只沿第一父读本页的提交（多读一个判断是否还有更早的），成本只与页大小有关。
 * `before` 不在这条分支上（例如别的分支的游标）同样返回 `not_found`，不把别处的提交当作本分支的历史，见 {@link onBranch}。
 */
export async function historyPage(
  source: ContentSource,
  branch: HistoryBranchRange,
  query: { before?: string; limit?: number }
): Promise<CommitPage> {
  const limit = pageLimit(query.limit, historyPageSize);
  if (query.before === undefined) return pageOf(await readHistory(source, branch, branch.head, limit), limit);
  const found = await source.commits([query.before, branch.head]);
  const cursor = found.get(query.before);
  const head = found.get(branch.head);
  demand(cursor, 'not_found', '版本不存在');
  if (!head) throw new Error(`The head ${branch.head} of the history branch is missing`);
  const from = cursor.parentIds[0] ?? null;
  const commits = await readHistory(source, branch, from, limit);
  demand(onBranch(branch, head, cursor, from, commits, limit), 'not_found', '版本不存在');
  return pageOf(commits, limit);
}
/** 从 `from` 沿第一父读到分支终点之前，多读一个用来判断是否还有更早的。 */
function readHistory(source: ContentSource, branch: HistoryBranchRange, from: string | null, limit: number) {
  return from === null || from === branch.until ? Promise.resolve([]) : source.history(from, branch.until, limit + 1);
}
/** 读到的提交切成一页：多读到的那一个说明还有更早的，`nextBefore` 是本页最旧的提交。 */
function pageOf(commits: readonly CommitSummary[], limit: number): CommitPage {
  const page = commits.slice(0, limit);
  return { commits: page, nextBefore: commits.length > limit ? page[page.length - 1].id : null };
}
/**
 * 游标接着读出的这一段是否属于这条分支，只用已读到的元数据判断，不额外走图：分支的第一父链上同属一边——
 * 共享分支从头到根之前都是主干上的合并版本（{@link onTrunk}），任务分支从头到共同起点之前都是任务提交——所以游标与读到的提交
 * 都要与分支头同属一边；读到了末页，最后一个提交的第一父还必须正是分支的终点 `until`。分支为空（头就是终点）时没有任何游标属于它。
 * 同一共同起点上另一个任务的提交在形状上无法与本任务区分，这一种不在判断范围内。
 */
function onBranch(
  branch: HistoryBranchRange,
  head: CommitSummary,
  cursor: CommitSummary,
  from: string | null,
  commits: readonly CommitSummary[],
  limit: number
): boolean {
  const trunk = onTrunk(head);
  const end = commits.length > limit || (commits.at(-1)?.parentIds[0] ?? from) === branch.until;
  return branch.head !== branch.until && end && [cursor, ...commits].every(commit => onTrunk(commit) === trunk);
}
