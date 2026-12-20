import { lineageLimit, originOf } from '../approval.js';
import { candidateContent, commitContent, historyPage, onTrunk, type SharedBranch } from '../derive.js';
import {
  CollaborationError,
  demand,
  receiptRetentionMs,
  type Candidate,
  type ChangeUnit,
  type Command,
  type Comment,
  type Commit,
  type CommitContent,
  type CommitMeta,
  type CommitPage,
  type CommitSummary,
  type Environment,
  type HistoryQuery,
  type Identity,
  type Member,
  type Permission,
  type Records,
  type SchemaManifest,
  type SharedRecords,
  type Workspace
} from '../model.js';
import { sortRecords } from '../records.js';
import { recordKeyText, type RecordKey } from '../schema.js';
import { authorize, prFor, taskFor } from './access.js';
import { bootstrap, type EngineOptions } from './engine.js';
import type { Effects, MergeLog, NewCommit } from './plan.js';
import { referenceSummary, type ReferenceSummary } from './reference.testing.js';
import { runCommand } from './service.js';
import type { ThreadComment, WorkspaceChanges } from './state-changes.js';
import type {
  CommandStore,
  CommitStore,
  IndexedKey,
  Lineage,
  Link,
  Path,
  RefLock,
  SharedChange,
  WorkspaceLoader
} from './store.js';

/**
 * 成员加入工作台（引擎单元测试的夹具，ADMIN-US-290 阶段 M）：成员与邀请动作改由平台的 `rx_team_*` RPC 执行，引擎不再有邀请与接受的命令，
 * 内存工作区里直接写成员行，写法同平台接受邀请：新成员的权限代次是 1，停用之后再加入的在原代次上加一并重新启用。规则（只能授予预设、最后
 * 一名六项俱全的成员）由平台裁决，在集成用例里核对（`team-members.integration.spec.ts`），这里不重复。
 *
 * @param state - 内存工作区的完整状态
 * @param user - 加入的人
 * @param permissions - 加入之后的权限
 * @returns 加入之后的成员行
 */
export function seedMember(state: Workspace, user: Identity, permissions: readonly Permission[]): Member {
  const previous = Object.hasOwn(state.members, user.id) ? state.members[user.id] : undefined;
  const member: Member = {
    id: user.id,
    email: user.email,
    permissions: [...permissions],
    generation: (previous?.generation ?? 0) + 1,
    active: true
  };
  state.members[user.id] = member;
  return member;
}

/**
 * 调整一名成员的权限（引擎单元测试的夹具，ADMIN-US-290 阶段 M），写法同平台的 `rx_team_set_permissions`：权限代次加一（已有的批准随之
 * 失效），给空数组即移出（停用、权限清空）。
 *
 * @param state - 内存工作区的完整状态
 * @param userId - 成员
 * @param permissions - 新的权限；空数组即移出
 * @returns 调整之后的成员行
 * @throws Error 不是成员
 */
export function setMember(state: Workspace, userId: string, permissions: readonly Permission[]): Member {
  if (!Object.hasOwn(state.members, userId)) throw new Error(`${userId} is not a member`);
  const member = state.members[userId];
  member.permissions = [...permissions];
  member.active = permissions.length > 0;
  member.generation++;
  return member;
}

/** 写回线程时去掉评论上附带的线程与 PR 标识（它们只是写回与广播用的定位）。 */
const bare = ({ id, authorId, body, deleted, revision, at }: ThreadComment): Comment => ({
  id,
  authorId,
  body,
  deleted,
  revision,
  at
});

/** 每个写事务最多清理的过期回执条数，与 PostgreSQL 实现一致。 */
export const memoryReceiptSweep = 20;

/**
 * 纯内存的提交存储：与 PostgreSQL 实现遵守同一份 {@link CommitStore} 约定，用来在不起数据库的情况下测试引擎与内容推导。
 * 共享记录的键索引与 PostgreSQL 的 `record_keys` 一样随合并维护，唯一与关联查询只按键命中。
 * `stats` 记录读取方法的调用、读到的提交数与读到的共享记录（含键索引命中）数，用来断言读取成本不随提交总数、共享记录总数增长。
 */
export class MemoryCommitStore implements CommitStore {
  private rows = new Map<string, NewCommit>();
  private records: Records = {};
  /** 键索引：每条共享记录的键。 */
  private keys = new Map<string, IndexedKey[]>();
  /** 读取方法的调用名（按调用顺序）、读到的提交行数与读到的共享记录及键索引行数。 */
  readonly stats = { calls: [] as string[], rows: 0, records: 0 };

  commits(ids: readonly string[]): Promise<Map<string, CommitMeta>> {
    this.stats.calls.push('commits');
    const found = new Map<string, CommitMeta>();
    for (const id of ids) {
      const row = this.rows.get(id);
      if (!row) continue;
      this.stats.rows++;
      found.set(id, this.meta(row));
    }
    return Promise.resolve(found);
  }
  path(from: string, until: string | null): Promise<Path> {
    this.stats.calls.push('path');
    const links: Link[] = [];
    let cursor: string | null = from;
    while (cursor !== null && cursor !== until) {
      const row = this.rows.get(cursor);
      if (!row) return Promise.resolve({ links, reached: false });
      this.stats.rows++;
      links.push(this.link(row));
      cursor = row.record.parentIds[0] ?? null;
    }
    return Promise.resolve({ links, reached: cursor === until });
  }
  history(from: string, until: string | null, limit: number): Promise<CommitSummary[]> {
    this.stats.calls.push('history');
    const found: CommitSummary[] = [];
    let cursor: string | null = from;
    while (cursor !== null && cursor !== until && found.length < limit) {
      const row = this.rows.get(cursor);
      if (!row) break;
      this.stats.rows++;
      found.push(this.summary(row));
      cursor = row.record.parentIds[0] ?? null;
    }
    return Promise.resolve(found);
  }
  lineage(id: string): Promise<Lineage> {
    this.stats.calls.push('lineage');
    const links: Link[] = [];
    let cursor: string | null = id;
    while (cursor !== null) {
      const row = this.rows.get(cursor);
      demand(row, 'not_found', '版本不存在');
      this.stats.rows++;
      const link = this.link(row);
      if (onTrunk(link)) return Promise.resolve({ links, anchor: link });
      links.push(link);
      cursor = link.parent;
    }
    throw new CollaborationError('ancestry', '找不到可信共同起点');
  }
  changes(ids: readonly string[], records?: readonly string[]): Promise<Map<string, ChangeUnit[]>> {
    this.stats.calls.push('changes');
    const wanted = records && new Set(records);
    const found = new Map<string, ChangeUnit[]>();
    for (const id of ids) {
      const row = this.rows.get(id);
      if (!row) continue;
      this.stats.rows++;
      const units = row.record.units;
      found.set(id, structuredClone(wanted ? units.filter(unit => wanted.has(unit.entityId)) : [...units]));
    }
    return Promise.resolve(found);
  }
  shared(records?: readonly string[]): Promise<Records> {
    this.stats.calls.push('shared');
    if (!records) {
      this.stats.records += Object.keys(this.records).length;
      return Promise.resolve(structuredClone(this.records));
    }
    const rows: Records = {};
    for (const id of records) if (Object.hasOwn(this.records, id)) rows[id] = structuredClone(this.records[id]);
    this.stats.records += Object.keys(rows).length;
    return Promise.resolve(rows);
  }
  holders(keys: readonly RecordKey[]): Promise<Map<string, string[]>> {
    this.stats.calls.push('holders');
    const wanted = new Set(keys.filter(key => key.kind === 'unique').map(recordKeyText));
    const found = new Map([...wanted].map(text => [text, [] as string[]]));
    for (const [recordId, list] of this.keys)
      for (const key of list)
        if (key.kind === 'unique' && wanted.has(recordKeyText(key))) found.get(recordKeyText(key))!.push(recordId);
    for (const list of found.values()) list.sort();
    this.stats.records += [...found.values()].reduce((count, list) => count + list.length, 0);
    return Promise.resolve(found);
  }
  referencing(ids: readonly string[]): Promise<Records> {
    this.stats.calls.push('referencing');
    const wanted = new Set(ids);
    const rows: Records = {};
    for (const [recordId, list] of this.keys)
      if (list.some(key => key.kind === 'reference' && wanted.has(key.value)))
        rows[recordId] = structuredClone(this.records[recordId]);
    this.stats.records += Object.keys(rows).length;
    return Promise.resolve(rows);
  }
  append(commits: readonly NewCommit[]): Promise<void> {
    for (const commit of commits) this.add(commit);
    return Promise.resolve();
  }
  /** 追加一个提交（同步）：同 ID 已存在、或有父不在存储里都拒绝，与提交表的主键与父外键一致。 */
  add(commit: NewCommit): void {
    const { record } = commit;
    demand(!this.rows.has(record.commitId), 'exists', '提交已存在');
    demand(
      record.parentIds.every(parent => this.rows.has(parent)),
      'ancestry',
      '版本的父链不连续'
    );
    this.rows.set(record.commitId, structuredClone(commit));
  }
  /** 存储里的交换记录（测试核对「原样存下、原样下发」用）；不存在时为 undefined。 */
  record(id: string): Commit | undefined {
    const row = this.rows.get(id);
    return row && structuredClone(row.record);
  }
  apply(change: SharedChange): Promise<void> {
    for (const id of [...change.remove, ...Object.keys(change.upsert)]) this.keys.delete(id);
    for (const id of change.remove) delete this.records[id];
    Object.assign(this.records, structuredClone(change.upsert));
    this.index(change.keys);
    return Promise.resolve();
  }
  reindex(keys: readonly IndexedKey[]): Promise<void> {
    this.keys.clear();
    this.index(keys);
    return Promise.resolve();
  }
  /** 键索引的全部行（测试核对索引与共享记录一致用），按记录标识排序。 */
  indexRows(): IndexedKey[] {
    return [...this.keys.keys()].sort().flatMap(id => structuredClone(this.keys.get(id)!));
  }
  /**
   * 记下此刻的提交、共享记录与键索引，返回的函数把它们恢复成这一刻的样子，相当于数据库事务的回滚。
   * 提交只追加、共享记录与键索引都是整条替换（从不原地修改已存的行），所以浅拷贝就足够。
   */
  checkpoint(): () => void {
    const rows = new Map(this.rows);
    const records = { ...this.records };
    const keys = new Map(this.keys);
    return () => {
      this.rows = rows;
      this.records = records;
      this.keys = keys;
    };
  }
  /** 清零读取统计，用来只统计接下来这一条命令的读取。 */
  resetStats(): void {
    this.stats.calls.length = 0;
    this.stats.rows = 0;
    this.stats.records = 0;
  }
  private index(keys: readonly IndexedKey[]): void {
    for (const key of keys) this.keys.set(key.recordId, [...(this.keys.get(key.recordId) ?? []), structuredClone(key)]);
  }
  private summary({ record, candidateId }: NewCommit): CommitSummary {
    const summary: CommitSummary = {
      id: record.commitId,
      parentIds: [...record.parentIds],
      kind: record.kind,
      authorId: record.authorId,
      message: record.message,
      createdAt: record.createdAt
    };
    if (candidateId !== null) summary.candidateId = candidateId;
    return summary;
  }
  private meta(row: NewCommit): CommitMeta {
    return { ...this.summary(row), contentFingerprint: row.record.contentFingerprint };
  }
  private link({ record, candidateId }: NewCommit): Link {
    return { id: record.commitId, parent: record.parentIds[0] ?? null, kind: record.kind, candidateId };
  }
}

/** 只含工作台字段、全部成员与共享头的空局部状态；其余集合由加载器按需填入。 */
function workbenchState(full: Workspace): Workspace {
  return structuredClone({
    ...full,
    tasks: {},
    prs: {},
    candidates: {},
    comparisons: {},
    reviews: [],
    threads: {},
    notifications: [],
    receipts: {},
    audit: []
  });
}
const copy = <T>(source: Readonly<Record<string, T>>, target: Record<string, T>, ids: readonly string[]) => {
  for (const id of ids) if (Object.hasOwn(source, id)) target[id] = structuredClone(source[id]);
};
/**
 * 记下命令对加载器的每次调用（方法名，按调用顺序），加载器内部的互相调用不记：PostgreSQL 上每次调用是一两次往返，用例据此断言加载的往返
 * 次数与先后（例如来源链在取锁之前一次读完、往返次数不随来源链深度增长，RV-01a239c809df74599b501219fa5b274d）。
 */
function recording(loader: MemoryLoader, calls: string[]): WorkspaceLoader {
  return new Proxy(loader, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown => {
        calls.push(String(key));
        return Reflect.apply(value, target, args);
      };
    }
  });
}

/**
 * 内存加载器：从完整状态里截取命令涉及的行，与 PostgreSQL 加载器返回同样形状的局部状态；没有锁，
 * 但截取范围与 PostgreSQL 一致，引擎在局部状态上缺了哪一行，单元测试就会像集成测试一样失败。
 */
class MemoryLoader implements WorkspaceLoader {
  state = {} as Workspace;
  /**
   * 这条命令在 PostgreSQL 上会加行锁（FOR UPDATE）的 PR，按加锁顺序：内存里没有锁，记下来供用例断言两条命令锁到同一行、彼此串行
   * （例如撤销阻塞意见与同一分支另一条上的审核，RV-01a2395349f87ff396e9b055e80350a7）。不存在的 PR 不记。
   */
  readonly locked: string[] = [];
  /**
   * 这条命令在 PostgreSQL 上会取的锁，按取锁顺序（ADMIN-US-290 阶段 C，构建计划 §6）：`team`（团队行）、`members:<按标识排好、逗号分隔>`、
   * `pr:<标识>`、`pull_meta:<标识>`、`ref:<引用名>`（共享锁另带 `/share`）。不存在的变更请求不记。用例据此核对每条命令的锁与全局顺序。
   */
  readonly locks: string[] = [];
  constructor(private readonly full: Workspace) {}
  workbench(): Promise<boolean> {
    this.state = workbenchState(this.full);
    return Promise.resolve(true);
  }
  lockTeam(): Promise<void> {
    this.locks.push('team');
    return Promise.resolve();
  }
  lockMembers(userIds: readonly string[]): Promise<void> {
    if (userIds.length) this.locks.push(`members:${[...userIds].sort().join(',')}`);
    return Promise.resolve();
  }
  lockPullMeta(prId: string): Promise<void> {
    if (Object.hasOwn(this.full.prs, prId)) this.locks.push(`pull_meta:${prId}`);
    return this.prs([prId]);
  }
  receipt(operationId: string, now: number): Promise<boolean> {
    const receipt = Object.hasOwn(this.full.receipts, operationId) ? this.full.receipts[operationId] : undefined;
    const valid = !!receipt && receipt.at >= now - receiptRetentionMs;
    if (valid) this.state.receipts[operationId] = structuredClone(receipt);
    return Promise.resolve(valid);
  }
  lockPrs(ids: readonly string[]): Promise<void> {
    const existing = [...new Set(ids)].filter(id => Object.hasOwn(this.full.prs, id)).sort();
    this.locked.push(...existing);
    this.locks.push(...existing.map(id => `pr:${id}`));
    return this.prs(ids);
  }
  async lockTaskPrs(taskId: string): Promise<string[]> {
    const ids = await this.taskPrIds(taskId);
    this.locked.push(...ids);
    this.locks.push(...ids.map(id => `pr:${id}`));
    await this.prs(ids);
    return ids;
  }
  taskPrIds(taskId: string): Promise<string[]> {
    return Promise.resolve(
      Object.values(this.full.prs)
        .filter(pr => pr.taskId === taskId)
        .map(pr => pr.id)
        .sort()
    );
  }
  prs(ids: readonly string[]): Promise<void> {
    copy(this.full.prs, this.state.prs, ids);
    return Promise.resolve();
  }
  taskPrs(taskIds: readonly string[]): Promise<void> {
    return this.prs([...this.prsOf(taskIds)]);
  }
  sharedRef(lock: RefLock): Promise<void> {
    this.lockRef('shared', lock);
    this.state.head = this.full.head;
    return Promise.resolve();
  }
  task(id: string, lock: RefLock): Promise<void> {
    this.lockRef(`tasks/${id}`, lock);
    copy(this.full.tasks, this.state.tasks, [id]);
    // 同 PostgreSQL：读分支时另读「被谁接替」（ADMIN-US-256），由完整状态里接替自指向它的那一行现算
    if (Object.hasOwn(this.state.tasks, id))
      this.state.tasks[id].succeededBy =
        Object.values(this.full.tasks).find(task => task.succeededFrom === id)?.id ?? null;
    return Promise.resolve();
  }
  taskLineage(taskId: string): Promise<string[]> {
    const tasks = this.full.tasks;
    const chain: string[] = [];
    let id: string | null = taskId;
    // 同 PostgreSQL 的递归查询：这条分支与最多 lineageLimit 条来源分支，每条只走一次；来源是另存所依据的分支或被它接替的分支
    // （ADMIN-US-256，接替分支继承退回修改与必须处理的讨论）。不读「被谁接替」，同 PostgreSQL 的一条查询
    while (id !== null && Object.hasOwn(tasks, id) && !chain.includes(id) && chain.length <= lineageLimit) {
      chain.push(id);
      id = originOf(tasks[id]);
    }
    copy(tasks, this.state.tasks, chain);
    return Promise.resolve(chain);
  }
  threads(ids: readonly string[]): Promise<void> {
    copy(this.full.threads, this.state.threads, ids);
    return Promise.resolve();
  }
  prThreads(prId: string): Promise<void> {
    return this.threads(
      Object.values(this.full.threads)
        .filter(thread => thread.prId === prId)
        .map(thread => thread.id)
    );
  }
  prReviews(prId: string): Promise<void> {
    this.state.reviews = structuredClone(this.full.reviews.filter(review => review.prId === prId));
    return Promise.resolve();
  }
  taskReviews(taskIds: readonly string[]): Promise<void> {
    const prs = this.prsOf(taskIds);
    this.state.reviews = structuredClone(this.full.reviews.filter(review => prs.has(review.prId)));
    return Promise.resolve();
  }
  requiredThreads(taskIds: readonly string[]): Promise<void> {
    const prs = this.prsOf(taskIds);
    return this.threads(
      Object.values(this.full.threads)
        .filter(thread => prs.has(thread.prId) && thread.required)
        .map(thread => thread.id)
    );
  }
  candidates(ids: readonly string[]): Promise<void> {
    copy(this.full.candidates, this.state.candidates, ids);
    return Promise.resolve();
  }
  approvalBases(prId: string, ids: readonly string[]): Promise<void> {
    this.state.approvalBases = Object.fromEntries(
      ids.flatMap(id => {
        const candidate = this.full.candidates[id];
        return candidate?.prId === prId ? [[id, { approvalBaseId: candidate.approvalBaseId }]] : [];
      })
    );
    return Promise.resolve();
  }
  notification(id: string, userId: string): Promise<void> {
    const notice = this.full.notifications.find(item => item.id === id && item.userId === userId);
    if (notice) this.state.notifications.push(structuredClone(notice));
    return Promise.resolve();
  }
  threadPr(threadId: string): Promise<string | undefined> {
    return Promise.resolve(Object.hasOwn(this.full.threads, threadId) ? this.full.threads[threadId].prId : undefined);
  }
  prTask(prId: string): Promise<string | undefined> {
    return Promise.resolve(Object.hasOwn(this.full.prs, prId) ? this.full.prs[prId].taskId : undefined);
  }
  /** 记下引用的锁：排他记引用名，共享另带 `/share`，不加锁不记。 */
  private lockRef(ref: string, lock: RefLock): void {
    if (lock !== 'none') this.locks.push(lock === 'share' ? `ref:${ref}/share` : `ref:${ref}`);
  }
  /** 这些任务名下全部 PR 的标识。 */
  private prsOf(taskIds: readonly string[]): Set<string> {
    return new Set(
      Object.values(this.full.prs)
        .filter(pr => taskIds.includes(pr.taskId))
        .map(pr => pr.id)
    );
  }
}

/**
 * 内存里的一个工作区：完整状态加上 {@link MemoryCommitStore}，走与仓储相同的加载、`runCommand` 与写回，
 * 区别只在不经过数据库事务；供引擎、HTTP 路由与随机历史测试使用。`state` 是完整的逻辑状态，测试可以直接读改。
 */
export class MemoryWorkspace {
  readonly store = new MemoryCommitStore();
  /** 每次合并写进变更日志的内容，按合并顺序。 */
  readonly changeLog: MergeLog[] = [];
  /** 登记过的全部数据模式版本（只追加）。 */
  readonly schemas = new Map<number, SchemaManifest>();
  /** 最近一条命令加载的局部状态（引擎执行之后的样子），用来断言命令只读了它涉及的行。 */
  lastLoaded: Workspace | undefined;
  /** 最近一条命令在 PostgreSQL 上会加行锁的 PR，按加锁顺序（见 {@link MemoryLoader.locked}）。 */
  lastLocked: readonly string[] | undefined;
  /** 最近一条命令对加载器的调用（方法名，按调用顺序；见 {@link recording}）。 */
  lastCalls: readonly string[] | undefined;
  /** 最近一条命令在 PostgreSQL 上会取的锁，按取锁顺序（见 {@link MemoryLoader.locks}）。 */
  lastLockLog: readonly string[] | undefined;
  constructor(
    readonly state: Workspace,
    private readonly options: EngineOptions = {}
  ) {
    this.schemas.set(state.schemaVersion, structuredClone(state.schema));
  }
  /** 用初始管理员与第一个数据模式版本建一个空工作区；`options` 是注入引擎的扩展（特殊业务检查），默认没有。 */
  static create(
    input: Parameters<typeof bootstrap>[0],
    env: Environment,
    options: EngineOptions = {}
  ): MemoryWorkspace {
    const { state, root } = bootstrap(input, env);
    const workspace = new MemoryWorkspace(state, options);
    workspace.store.add({ record: root, candidateId: null });
    return workspace;
  }
  /**
   * 执行一条命令，与 PostgreSQL 的命令事务一样要么全部生效、要么全部不生效：引擎在副本上裁决，
   * 写回先做完全部比较交换再动状态；任一步失败（含写回时的比较交换）都把之前写进存储的提交与共享记录一并撤销。
   */
  async run(user: Identity, command: Command, env: Environment): Promise<Record<string, unknown>> {
    const loader = new MemoryLoader(this.state);
    const calls: string[] = [];
    const store: CommandStore = {
      commits: this.store,
      loader: recording(loader, calls),
      save: (changes, effects, now) => {
        this.save(changes, effects, now);
        return Promise.resolve();
      }
    };
    const rollback = this.store.checkpoint();
    try {
      return await runCommand(store, user, command, env, this.options);
    } catch (error) {
      rollback();
      throw error;
    } finally {
      this.lastLoaded = loader.state;
      this.lastLocked = loader.locked;
      this.lastLockLog = loader.locks;
      this.lastCalls = calls;
    }
  }
  /** 参照模型下的整页读取（见 `reference.testing.ts`）；授权失败以被拒绝的 Promise 报告，与读取路径一致。 */
  async summary(user: Identity): Promise<ReferenceSummary> {
    return referenceSummary(this.state, user);
  }
  /** 共享分支当前的全部记录与头提交；需要 read 权限。 */
  async records(user: Identity): Promise<SharedRecords> {
    authorize(this.state, user, 'read');
    return { head: this.state.head, records: sortRecords(await this.store.shared()) };
  }
  /** 一个提交的完整内容，推导与浏览器读取同一份 `derive.ts`；需要 read 权限。 */
  async commit(user: Identity, id: string): Promise<CommitContent> {
    authorize(this.state, user, 'read');
    return commitContent(this.store, this.branch(), id);
  }
  /** 一个合并候选的完整内容；需要 read 权限，未知 ID 返回 `not_found`。 */
  async candidate(user: Identity, id: string): Promise<Candidate> {
    authorize(this.state, user, 'read');
    demand(Object.hasOwn(this.state.candidates, id), 'not_found', '合并预览不存在');
    return structuredClone(await candidateContent(this.store, this.branch(), this.state.candidates[id]));
  }
  /** 提交历史的一页：共享分支、任务分支或 PR 的来源任务三者恰好取一；需要 read 权限。 */
  async history(user: Identity, query: HistoryQuery): Promise<CommitPage> {
    authorize(this.state, user, 'read');
    const selectors = [query.branch, query.taskId, query.prId].filter(value => value !== undefined);
    demand(selectors.length === 1, 'invalid', '请求字段不合法');
    if (query.branch !== undefined) {
      demand(query.branch === 'shared', 'invalid', '请求字段不合法');
      return historyPage(this.store, { head: this.state.head, until: this.state.root }, query);
    }
    const task = taskFor(this.state, query.taskId ?? prFor(this.state, query.prId!).taskId);
    return historyPage(this.store, { head: task.head, until: task.base }, query);
  }
  /** 按版本读取登记过的数据模式清单；需要 read 权限，未登记的版本返回 `not_found`。 */
  async schema(user: Identity, version: number): Promise<SchemaManifest> {
    authorize(this.state, user, 'read');
    const schema = this.schemas.get(version);
    demand(schema, 'not_found', '数据模式不存在');
    return structuredClone(schema);
  }
  /** 共享分支的头与根：推导内容用。 */
  private branch(): SharedBranch {
    return { head: this.state.head, root: this.state.root };
  }
  /**
   * 写回之前的全部比较交换：数据模式版本不能已存在、任务头与共享头都还是期望的旧头（任务不存在时远端头为 null）、分支状态行还是期望的旧
   * 修订号（ADMIN-US-253），与 PostgreSQL 写回的错误一致。全部通过之后才开始改动状态，失败时状态一行都没动。
   */
  private assertSavable(changes: WorkspaceChanges): void {
    const state = this.state;
    if (changes.schema) demand(!this.schemas.has(changes.schema.schemaVersion), 'exists', '数据模式版本必须递增');
    for (const [taskId, move] of Object.entries(changes.heads)) {
      const remoteHead = Object.hasOwn(state.tasks, taskId) ? state.tasks[taskId].head : null;
      demand(remoteHead === move.from, 'diverged', '此分支已分叉，请另存为新分支', { remoteHead });
    }
    for (const [taskId, move] of Object.entries(changes.states))
      demand(state.tasks[taskId].stateRevision === move.from, 'stale', '版本已变化，请刷新后重试');
    if (changes.shared)
      demand(state.head === changes.shared.from, 'stale', '版本已变化，请刷新后重试', { current: state.head });
  }
  /** 把局部状态的差异写回完整状态：只动差异列出的行，引用按期望头比较交换（见 {@link assertSavable}），与 PostgreSQL 写回的语义一致。 */
  private save(changes: WorkspaceChanges, effects: Effects, now: number): void {
    this.assertSavable(changes);
    const state = this.state;
    if (changes.policy) state.policy = structuredClone(changes.policy);
    if (changes.schema) {
      this.schemas.set(changes.schema.schemaVersion, structuredClone(changes.schema));
      state.schema = structuredClone(changes.schema);
      state.schemaVersion = changes.schema.schemaVersion;
    }
    for (const task of changes.tasks) state.tasks[task.id] = structuredClone(task);
    for (const [taskId, move] of Object.entries(changes.heads)) state.tasks[taskId].head = move.to;
    for (const [taskId, move] of Object.entries(changes.states))
      Object.assign(state.tasks[taskId], structuredClone(move.to));
    // 两份审核资格名单取并集（ADMIN-US-254），同 PostgreSQL 的写回
    for (const [taskId, lists] of Object.entries(changes.lists)) {
      const task = state.tasks[taskId];
      task.pastOwners = [...new Set([...task.pastOwners, ...lists.pastOwners])];
      task.versionAuthors = [...new Set([...task.versionAuthors, ...lists.versionAuthors])];
    }
    if (changes.shared) state.head = changes.shared.to;
    for (const pr of [...changes.prs.created, ...changes.prs.updated]) state.prs[pr.id] = structuredClone(pr);
    for (const candidate of changes.candidates) state.candidates[candidate.id] = structuredClone(candidate);
    for (const comparison of changes.comparisons)
      state.comparisons = { ...state.comparisons, [comparison.taskId]: structuredClone(comparison) };
    state.reviews.push(...structuredClone(changes.reviews));
    this.saveThreads(changes);
    state.notifications.push(...structuredClone(changes.notifications.created));
    for (const notice of changes.notifications.read)
      state.notifications.find(item => item.id === notice.id)!.read = true;
    if (effects.log) this.changeLog.push(structuredClone(effects.log));
    state.audit.push(...structuredClone(changes.audit.map(entry => entry.event)));
    for (const receipt of changes.receipts) state.receipts[receipt.operationId] = structuredClone(receipt);
    state.usage = {
      versions: state.usage.versions + changes.usage.versions,
      storage: state.usage.storage + changes.usage.storage
    };
    for (const [id, delta] of Object.entries(changes.memberUsage)) {
      const usage = state.memberUsage[id] ?? { versions: 0, bytes: 0 };
      state.memberUsage[id] = { versions: usage.versions + delta.versions, bytes: usage.bytes + delta.bytes };
    }
    if (!changes.revised) return;
    this.sweepReceipts(now);
    state.revision++;
  }
  private saveThreads(changes: WorkspaceChanges): void {
    const threads = this.state.threads;
    for (const thread of changes.threads.created) threads[thread.id] = { ...structuredClone(thread), comments: [] };
    for (const thread of changes.threads.updated) Object.assign(threads[thread.id], structuredClone(thread));
    for (const comment of changes.comments.created) threads[comment.threadId].comments.push(bare(comment));
    for (const comment of changes.comments.updated) {
      const index = threads[comment.threadId].comments.findIndex(item => item.id === comment.id);
      threads[comment.threadId].comments[index] = bare(comment);
    }
  }
  /** 有界清理：每个写事务最多删除 {@link memoryReceiptSweep} 条过期回执，最旧的先删。 */
  private sweepReceipts(now: number): void {
    const expired = Object.values(this.state.receipts)
      .filter(receipt => receipt.at < now - receiptRetentionMs)
      .sort((a, b) => a.at - b.at)
      .slice(0, memoryReceiptSweep);
    for (const receipt of expired) delete this.state.receipts[receipt.operationId];
  }
}
