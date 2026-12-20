/**
 * @fileoverview 内存版的团队存储（US-321、US-322）：实现提交交换与数据 PR 的全部存储接口，事务在状态副本上执行，
 * 正常返回才换上副本、抛错就丢掉——与 PostgreSQL 的回滚同一个效果。供单测、三端绑定的用例与本地演示当可信替身：
 * 领域引擎与命令入口是真的，只有存储在内存里。
 *
 * 命令入口的扩展（US-334）在这里同样成立：应用的状态放在同一份副本里，与平台的状态一起提交、一起丢弃；检查与推导钩子拿到的是
 * 冻结的副本；`lockLog` 记下每个事务依次拿到的锁，`serialize` 让并发的事务排队（与 PostgreSQL 上同一把锁的排队同一个效果）。
 * 应用自己持有事务时（Admin ADMIN-US-290 阶段 C 的平台后续 P2），`boundTransaction` 交出绑在这个事务上的存储，每一步像一个保存点。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition } from '../commit-protocol.js';
import { teamUniqueValueOf } from '../pull-checks.js';
import type {
  TeamCandidate,
  TeamPull,
  TeamRecordKey,
  TeamReview,
  TeamSchemaField,
  TeamSchemaManifest
} from '../pull-protocol.js';
import { canonicalJson, teamRecordKeyText, type TeamRecord } from '../pull-records.js';
import type { TeamMemberState } from '../pull-rules.js';
import type { TeamAuditRecord } from '../read-protocol.js';
import type { TeamCommitRefState, TeamCommitStoredReceipt } from '../server/commit-store.js';
import { hookReadsOf, type TeamHookReads } from '../server/extension.js';
import type {
  TeamAppBinding,
  TeamAppMode,
  TeamAuditEntry,
  TeamAuditFilter,
  TeamChainCommit,
  TeamChainTo,
  TeamPullCursor,
  TeamPullDatabase,
  TeamPullFilter,
  TeamPullStore,
  TeamPullStoredReceipt,
  TeamSquashRecord,
  TeamStoredWorkbench,
  TeamTaskChain
} from '../server/pull-store.js';

/**
 * 内存库里应用自己的存储（US-334）：状态 `S` 是普通数据，与平台的状态放在同一份事务副本里。
 *
 * @public
 */
export interface MemoryTeamExtension<X, S> {
  /** 应用状态的初值（内存库取它的副本） */
  readonly state: S;
  /**
   * 给一个事务建出应用存储。
   *
   * @param draft - 应用状态：写模式下是这个事务的副本，读模式下是冻结的副本（写即抛 TypeError）
   * @param reads - 同一个事务里的平台读法
   * @param mode - 模式
   */
  attach(draft: S, reads: TeamHookReads, mode: TeamAppMode): X;
}

/**
 * 内存库记下的一次加锁（US-334）：团队行、成员行、PR 行、引用或分区的根。
 *
 * @public
 */
export interface TeamLockEvent {
  readonly lock: 'team' | 'member' | 'pull' | 'ref' | 'root';
  /** 团队标识、用户标识、PR 标识、引用名，或分区（`团队|应用`） */
  readonly key: string;
}

/**
 * {@link MemoryTeamDatabase} 的选项：应用存储不是 `void` 时必须给扩展。
 *
 * @public
 */
export type MemoryTeamDatabaseOptions<X, S> = ([X] extends [void] ? { readonly extension?: never }
: { readonly extension: MemoryTeamExtension<X, S> }) & {
  /** 让并发的事务排队：第二个事务等第一个提交或回滚之后才开始（默认不排队） */
  readonly serialize?: boolean;
};

/**
 * 内存里的一份存储状态（键是 `团队|应用|…`）。
 *
 * @public
 */
export interface MemoryTeamState<S = undefined> {
  commits: Record<string, { record: CommitExchangeRecord; uploadedBy: string }>;
  /** 引用：被压缩合并过的来源带合并它的 PR（`squashedBy`，US-336） */
  refs: Record<string, { head: string; revision: number; updatedBy: string; squashedBy?: string }>;
  receipts: Record<string, TeamCommitStoredReceipt & { at: number }>;
  workbenches: Record<string, TeamStoredWorkbench>;
  schemaVersions: Record<string, { version: number; by: string }[]>;
  /** 登记过的 schema 清单（US-342，读旧候选用），键是 `团队|应用|版本` */
  schemaManifests: Record<string, TeamSchemaManifest>;
  records: Record<string, TeamRecord>;
  /**
   * 主干上的提交：合并提交带主干序号（压缩合并的带候选引用，US-336）；侧枝的主干序号为 `null`，带把它带进来（或压缩进去）的
   * 合并的序号，被压缩进去的另标 `squashed`
   */
  trunk: Record<string, { mainlineSeq: number | null; mergeSeq?: number; squashed?: true; candidateId?: string }>;
  pulls: Record<string, TeamPull>;
  candidates: Record<string, TeamCandidate>;
  reviews: Record<string, TeamReview[]>;
  audit: Record<string, (TeamAuditEntry & { seq: number })[]>;
  /** 审计记下的时刻（US-342，审计页按它筛），键是审计的序号；与 PostgreSQL 的 `now()` 一样取记下时的时钟 */
  auditTimes: Record<string, string>;
  pullReceipts: Record<string, TeamPullStoredReceipt & { at: number }>;
  teams: Record<string, { revision: number }>;
  members: Record<string, TeamMemberState & { active: boolean; verified: boolean }>;
  /** 发到团队频道的 `changed`：上传之后的（US-343）不带团队修订号，为 `null` */
  events: { teamId: string; revision: number | null; kinds: readonly string[]; ids: readonly string[] }[];
  sequence: number;
  /** 应用自己的状态（US-334）；不装扩展为 `undefined` */
  extension: S;
}

const emptyState = <S>(extension: S): MemoryTeamState<S> => ({
  commits: {},
  refs: {},
  receipts: {},
  workbenches: {},
  schemaVersions: {},
  schemaManifests: {},
  records: {},
  trunk: {},
  pulls: {},
  candidates: {},
  reviews: {},
  audit: {},
  auditTimes: {},
  pullReceipts: {},
  teams: {},
  members: {},
  events: [],
  sequence: 0,
  extension
});

/** 冻结一个值的每一层：读模式的应用状态写即抛 TypeError。 */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) deepFreeze(item);
  return Object.freeze(value);
}

const key = (partition: TeamCommitPartition, ...rest: string[]) =>
  [partition.teamId, partition.appId, ...rest].join('|');
const prefixOf = (partition: TeamCommitPartition) => key(partition, '');
const inPartition = (partition: TeamCommitPartition) => (stored: string) => stored.startsWith(prefixOf(partition));
const valuesIn = <T>(table: Record<string, T>, partition: TeamCommitPartition): T[] =>
  Object.entries(table)
    .filter(([stored]) => inPartition(partition)(stored))
    .map(([, value]) => value);

/** 按字符编码单元比较（与 PostgreSQL 的 `COLLATE "C"` 同序）。 */
const codeOrder = (a: string, b: string) =>
  a < b ? -1
  : a > b ? 1
  : 0;

/** PR 列表的顺序（US-342）：更新时间新的在前（ISO 8601 文本同长，按文本比较即按时刻），同一时刻按标识倒序。 */
const pullListOrder = (a: Pick<TeamPull, 'updatedAt' | 'pullId'>, b: Pick<TeamPull, 'updatedAt' | 'pullId'>) =>
  codeOrder(b.updatedAt, a.updatedAt) || codeOrder(b.pullId, a.pullId);

/** PR 是否符合列表的筛选。 */
const pullMatches = (pull: TeamPull, filter: TeamPullFilter) =>
  (filter.state === undefined || pull.state === filter.state) &&
  (filter.authorId === undefined || pull.authorId === filter.authorId) &&
  (filter.sourceRef === undefined || pull.sourceRef === filter.sourceRef);

/** 审计是否符合筛选。 */
const auditMatches = (entry: TeamAuditRecord, filter: TeamAuditFilter) =>
  (filter.kinds === undefined || filter.kinds.includes(entry.kind)) &&
  (filter.pullId === undefined || entry.pullId === filter.pullId) &&
  (filter.from === undefined || Date.parse(entry.createdAt) >= Date.parse(filter.from)) &&
  (filter.to === undefined || Date.parse(entry.createdAt) < Date.parse(filter.to));

/** 存储接口的方法名。 */
type StoreMethod = keyof TeamPullStore;

/** 一个进行中的事务：状态副本，以及在它上面的平台存储与应用存储。 */
interface MemoryDraft<X, S> {
  readonly state: MemoryTeamState<S>;
  readonly store: TeamPullStore;
  readonly app: TeamAppBinding<X>;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 把应用状态按原对象还原成快照：对象删掉现有的键再换上快照的，数组清空再放回快照的元素；不是对象或数组时直接用快照。写模式拿到的
 * 应用存储握着的是原对象，还原之后照样写进这个事务。
 */
function restoredExtension<S>(current: S, snapshot: S): S {
  if (Array.isArray(current) && Array.isArray(snapshot)) {
    current.splice(0, current.length, ...(snapshot as unknown[]));
    return current;
  }
  if (!isPlainRecord(current) || !isPlainRecord(snapshot)) return snapshot;
  for (const key of Object.keys(current)) Reflect.deleteProperty(current, key);
  Object.assign(current, snapshot);
  return current;
}

/** 一步失败时把事务的状态还原成这一步开始时的快照：平台的表整张换回，应用状态按原对象还原。 */
function restoreState<S>(state: MemoryTeamState<S>, snapshot: MemoryTeamState<S>): void {
  const { extension, ...platform } = snapshot;
  Object.assign(state, platform);
  state.extension = restoredExtension(state.extension, extension);
}

/** 绑在一个内存事务上的存储：每一步开始时给状态拍快照，正常返回交出结果的副本，抛错即还原快照再抛回。 */
function boundDatabase<X, S>(
  state: MemoryTeamState<S>,
  store: TeamPullStore,
  app: TeamAppBinding<X>
): TeamPullDatabase<X> {
  return {
    transaction: async step => {
      const snapshot = structuredClone(state);
      try {
        return structuredClone(await step(store, app));
      } catch (error) {
        restoreState(state, snapshot);
        throw error;
      }
    }
  };
}

/**
 * 内存版的 {@link TeamPullDatabase}（也是提交交换的 `TeamCommitDatabase`）。
 *
 * @example
 * ```ts
 * const database = new MemoryTeamDatabase()
 *   .member('acme', alice, ['read', 'edit', 'comment', 'review', 'merge', 'manage'])
 *   .member('acme', bob, ['read', 'edit']);
 * // 装上应用自己的存储（US-334）
 * const withApp = new MemoryTeamDatabase<AppTx, AppState>({ extension: { state: { tasks: {} }, attach: (draft, reads, mode) => new AppTx(draft, reads, mode) } });
 * ```
 *
 * @public
 */
export class MemoryTeamDatabase<X = void, S = undefined> implements TeamPullDatabase<X> {
  #failOn: StoreMethod | null = null;
  readonly #extension: MemoryTeamExtension<X, S> | undefined;
  readonly #lockLog: TeamLockEvent[][] = [];
  /** 排队的链：上一个事务结束才开始下一个；不排队（默认）为 `null` */
  #queue: Promise<unknown> | null;
  /** 当前的状态（事务提交后才换） */
  state: MemoryTeamState<S>;
  /** 开过的事务数 */
  transactions = 0;

  /** 每个事务（提交或回滚的都算）依次拿到的锁，按事务开始的顺序；事务进行中也随时追加 */
  get lockLog(): readonly (readonly TeamLockEvent[])[] {
    return this.#lockLog;
  }

  /**
   * @param args - 选项（见 {@link MemoryTeamDatabaseOptions}）：应用存储不是 `void` 时必须给扩展
   */
  constructor(
    ...args: [X] extends [void] ? [options?: MemoryTeamDatabaseOptions<X, S>]
    : [options: MemoryTeamDatabaseOptions<X, S>]
  ) {
    const [options] = args;
    this.#extension = options?.extension;
    this.#queue = options?.serialize === true ? Promise.resolve() : null;
    this.state = emptyState(structuredClone(this.#extension?.state) as S);
  }

  /**
   * 让某个用户成为团队的有效成员（邮箱已验证），团队不存在时随之建出；再调一次即改权限、代次加一。
   *
   * @param teamId - 团队
   * @param userId - 用户
   * @param permissions - 权限；空数组即移出
   */
  member(teamId: string, userId: string, permissions: readonly string[]): this {
    this.state.teams[teamId] ??= { revision: 0 };
    const previous = this.state.members[`${teamId}|${userId}`];
    this.state.members[`${teamId}|${userId}`] = {
      userId,
      permissions: [...permissions],
      generation: (previous?.generation ?? 0) + 1,
      active: permissions.length > 0,
      verified: true
    };
    return this;
  }

  /**
   * 让某个用户能往某个团队上传（read 与 edit）。
   *
   * @param teamId - 团队
   * @param userId - 用户
   */
  allow(teamId: string, userId: string): this {
    return this.member(teamId, userId, ['read', 'edit']);
  }

  /**
   * 下一个事务里调用这个存储方法时抛错（只生效一次）：验证任一步失败整笔回滚。
   *
   * @param method - 存储方法名
   */
  failOn(method: StoreMethod): this {
    this.#failOn = method;
    return this;
  }

  /** 分区里的提交 ID，按写入顺序。 */
  commitIds(partition: TeamCommitPartition): string[] {
    return Object.keys(this.state.commits)
      .filter(inPartition(partition))
      .map(stored => stored.split('|')[2]);
  }

  /** 分区里的一个提交。 */
  commit(partition: TeamCommitPartition, commitId: string) {
    return this.state.commits[key(partition, commitId)];
  }

  /** 分区里的一条引用。 */
  ref(partition: TeamCommitPartition, ref: string) {
    return this.state.refs[key(partition, ref)];
  }

  /** 分区的主干内容，按记录排序。 */
  records(partition: TeamCommitPartition): TeamRecord[] {
    return valuesIn(this.state.records, partition).sort((a, b) =>
      teamRecordKeyText(a) < teamRecordKeyText(b) ? -1 : 1
    );
  }

  /** 分区的审计记录。 */
  audit(partition: TeamCommitPartition) {
    return this.state.audit[prefixOf(partition)] ?? [];
  }

  async transaction<T>(work: (store: TeamPullStore, app: TeamAppBinding<X>) => Promise<T>): Promise<T> {
    return this.#enqueue(draft => work(draft.store, draft.app));
  }

  /**
   * 应用自己持有的一个事务（Admin ADMIN-US-290 阶段 C 的平台后续 P2，与 PostgreSQL 上的 `pgTeamBoundDatabase()` 对应）：`work`
   * 拿到绑在这个事务上的 `database`，平台的命令拿它逐步执行，几步之间可以夹着应用自己经 `store` 与 `app` 的读写。
   *
   * 整个是一个事务（`transactions` 加一、`lockLog` 一条、与 {@link MemoryTeamDatabase.transaction} 同一条队列），`work` 正常返回才
   * 换上状态。`database.transaction()` 的每一步像一个保存点：开始时给状态拍一份快照，抛错即把状态（平台的与应用的）还原到快照再
   * 抛回，之前与之后的步骤照常。应用的状态按原对象还原：失败之前写模式拿到的应用存储照样写进这个事务。
   *
   * @param work - 事务体：绑定的存储、这个事务的平台存储与应用存储
   * @returns 事务体的结果
   */
  async boundTransaction<T>(
    work: (database: TeamPullDatabase<X>, store: TeamPullStore, app: TeamAppBinding<X>) => Promise<T>
  ): Promise<T> {
    return this.#enqueue(({ state, store, app }) => work(boundDatabase(state, store, app), store, app));
  }

  /** 排队（`serialize` 时）执行一个事务。 */
  #enqueue<T>(work: (draft: MemoryDraft<X, S>) => Promise<T>): Promise<T> {
    if (this.#queue === null) return this.#run(work);
    const turn = this.#queue.then(() => this.#run(work));
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #run<T>(work: (draft: MemoryDraft<X, S>) => Promise<T>): Promise<T> {
    this.transactions++;
    const locks: TeamLockEvent[] = [];
    this.#lockLog.push(locks);
    const state = structuredClone(this.state);
    const store = this.#guarded(new MemoryStore(state, locks));
    const result = await work({ state, store, app: this.#bound(state, store) });
    this.state = state;
    return structuredClone(result);
  }

  /** 这个事务里的应用存储：写模式直接改副本，读模式拿冻结的副本；不装扩展时两者都是 `undefined`（此时 `X` 为 `void`）。 */
  #bound(draft: MemoryTeamState<S>, store: TeamPullStore): TeamAppBinding<X> {
    const extension = this.#extension;
    if (extension === undefined) return { read: () => undefined as X, write: () => undefined as X };
    const reads = hookReadsOf(store);
    return {
      read: () => extension.attach(deepFreeze(structuredClone(draft.extension)), reads, 'read'),
      write: () => extension.attach(draft.extension, reads, 'write')
    };
  }

  /** 装上一次性的失败注入。 */
  #guarded(store: MemoryStore<S>): TeamPullStore {
    const failOn = this.#failOn;
    if (failOn === null) return store;
    return new Proxy(store, {
      get: (target, property, receiver) => {
        const value: unknown = Reflect.get(target, property, receiver);
        // 方法要绑回原对象：私有字段经代理读不到
        if (typeof value !== 'function') return value;
        if (property !== failOn) return (value as (...args: unknown[]) => unknown).bind(target);
        return () => {
          this.#failOn = null;
          return Promise.reject(new Error(`injected failure in ${String(property)}`));
        };
      }
    });
  }
}

/** 一个事务里的读写：直接改状态副本，记下拿到的锁。 */
class MemoryStore<S> implements TeamPullStore {
  readonly #state: MemoryTeamState<S>;
  readonly #locks: TeamLockEvent[];

  constructor(state: MemoryTeamState<S>, locks: TeamLockEvent[]) {
    this.#state = state;
    this.#locks = locks;
  }

  async canWrite(partition: TeamCommitPartition, userId: string): Promise<boolean> {
    const [member] = await this.members(partition.teamId, [userId]);
    return member?.permissions.includes('edit') ?? false;
  }

  async readReceipt(partition: TeamCommitPartition, operationId: string, notBefore: Date) {
    const stored = this.#state.receipts[key(partition, operationId)];
    return stored && stored.at >= notBefore.getTime() ? stored : null;
  }

  async readTrunk(partition: TeamCommitPartition): Promise<string | null> {
    return this.#state.workbenches[key(partition)]?.trunk ?? null;
  }

  async lockRef(partition: TeamCommitPartition, ref: string) {
    this.#locks.push({ lock: 'ref', key: ref });
    return this.readRefState(partition, ref);
  }

  async readRefState(partition: TeamCommitPartition, ref: string): Promise<TeamCommitRefState | null> {
    const stored = this.#state.refs[key(partition, ref)];
    if (!stored) return null;
    const { head, revision, squashedBy } = stored;
    return squashedBy === undefined ? { head, revision } : { head, revision, squashedBy };
  }

  async readCommits(partition: TeamCommitPartition, commitIds: readonly string[]) {
    return commitIds.flatMap(commitId => this.#state.commits[key(partition, commitId)]?.record ?? []);
  }

  async lockRoot(partition: TeamCommitPartition): Promise<string | null> {
    this.#locks.push({ lock: 'root', key: key(partition) });
    return (
      valuesIn(this.#state.commits, partition).find(value => value.record.parentIds.length === 0)?.record.commitId ??
      null
    );
  }

  async insertCommits(partition: TeamCommitPartition, commits: readonly CommitExchangeRecord[], uploadedBy: string) {
    for (const record of commits)
      this.#state.commits[key(partition, record.commitId)] = { record: structuredClone(record), uploadedBy };
  }

  async writeRef(
    partition: TeamCommitPartition,
    ref: string,
    head: string,
    previous: TeamCommitRefState | null,
    userId: string
  ): Promise<number> {
    const current = this.#state.refs[key(partition, ref)] ?? null;
    if (current?.revision !== previous?.revision) throw new Error('ref moved under the lock');
    const revision = (previous?.revision ?? 0) + 1;
    this.#state.refs[key(partition, ref)] = { ...current, head, revision, updatedBy: userId };
    return revision;
  }

  async writeReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    receipt: TeamCommitStoredReceipt,
    at: Date
  ): Promise<void> {
    this.#state.receipts[key(partition, operationId)] = { ...structuredClone(receipt), at: at.getTime() };
  }

  async sweepReceipts(partition: TeamCommitPartition, before: Date): Promise<void> {
    for (const [stored, receipt] of Object.entries(this.#state.receipts))
      if (inPartition(partition)(stored) && receipt.at < before.getTime()) delete this.#state.receipts[stored];
  }

  async announceRef(teamId: string, ref: string): Promise<void> {
    this.#state.events.push({ teamId, revision: null, kinds: ['refs'], ids: [ref] });
  }

  async lockTeam(teamId: string): Promise<boolean> {
    const exists = this.#state.teams[teamId] !== undefined;
    if (exists) this.#locks.push({ lock: 'team', key: teamId });
    return exists;
  }

  async members(teamId: string, userIds: readonly string[]): Promise<TeamMemberState[]> {
    const found = userIds.flatMap(userId => {
      const member = this.#state.members[`${teamId}|${userId}`];
      const valid = member?.active && member.verified && member.permissions.includes('read');
      return valid ? [{ userId, permissions: [...member.permissions], generation: member.generation }] : [];
    });
    for (const member of found) this.#locks.push({ lock: 'member', key: member.userId });
    return found;
  }

  async readWorkbench(partition: TeamCommitPartition) {
    return this.#state.workbenches[key(partition)] ?? null;
  }

  async writeWorkbench(
    partition: TeamCommitPartition,
    workbench: TeamStoredWorkbench,
    userId: string,
    schemaChanged: boolean
  ): Promise<void> {
    this.#state.workbenches[key(partition)] = structuredClone(workbench);
    if (!schemaChanged) return;
    const history = (this.#state.schemaVersions[key(partition)] ??= []);
    history.push({ version: workbench.schema.version, by: userId });
    this.#state.schemaManifests[key(partition, String(workbench.schema.version))] = structuredClone(workbench.schema);
  }

  async readHead(partition: TeamCommitPartition, ref: string): Promise<string | null> {
    return this.#state.refs[key(partition, ref)]?.head ?? null;
  }

  async readCommitRecords(partition: TeamCommitPartition, commitIds: readonly string[]) {
    return this.readCommits(partition, commitIds);
  }

  async readTaskChain(partition: TeamCommitPartition, head: string, limit: number): Promise<TeamTaskChain> {
    const commits: TeamChainCommit[] = [];
    let current = this.#state.commits[key(partition, head)]?.record;
    while (current && commits.length <= limit) {
      const onTrunk = this.#state.trunk[key(partition, current.commitId)];
      if (onTrunk?.mainlineSeq === null) return { kind: 'merged', commitId: current.commitId };
      const seq = onTrunk?.mainlineSeq ?? (current.parentIds.length === 0 ? 0 : undefined);
      if (seq !== undefined) return { kind: 'mainline', base: current.commitId, seq, commits: commits.reverse() };
      commits.push({
        commitId: current.commitId,
        parentIds: current.parentIds,
        authorId: current.authorId,
        units: current.units
      });
      current = this.#state.commits[key(partition, current.parentIds[0])]?.record;
    }
    return { kind: 'too_long' };
  }

  async readMainlineAfter(partition: TeamCommitPartition, seq: number) {
    return Object.entries(this.#state.trunk)
      .filter(
        ([stored, value]) => inPartition(partition)(stored) && value.mainlineSeq !== null && value.mainlineSeq > seq
      )
      .map(([stored, value]) => ({ commitId: stored.split('|')[2], seq: value.mainlineSeq as number }))
      .sort((a, b) => a.seq - b.seq)
      .map(merge => ({ ...merge, units: this.#state.commits[key(partition, merge.commitId)].record.units }));
  }

  async readRecords(partition: TeamCommitPartition, keys: readonly TeamRecordKey[]) {
    return keys.flatMap(item => this.#state.records[key(partition, teamRecordKeyText(item))] ?? []);
  }

  async findRecords(
    partition: TeamCommitPartition,
    entity: Pick<TeamRecordKey, 'namespace' | 'entity'>,
    field: string,
    values: readonly unknown[],
    type?: TeamSchemaField['type']
  ): Promise<TeamRecord[]> {
    // 给了取值类型（US-340）时按规范化之后的取值比较，与 PostgreSQL 存储同一规则
    const keyOf = (value: unknown) => canonicalJson(teamUniqueValueOf(type, value));
    const wanted = new Set(values.map(keyOf));
    return valuesIn(this.#state.records, partition).filter(
      record =>
        record.namespace === entity.namespace &&
        record.entity === entity.entity &&
        Object.hasOwn(record.fields, field) &&
        wanted.has(keyOf(record.fields[field]))
    );
  }

  async allRecords(partition: TeamCommitPartition): Promise<TeamRecord[]> {
    return valuesIn(this.#state.records, partition);
  }

  async writeRecords(
    partition: TeamCommitPartition,
    upserts: readonly TeamRecord[],
    deletes: readonly TeamRecordKey[]
  ): Promise<void> {
    for (const record of upserts)
      this.#state.records[key(partition, teamRecordKeyText(record))] = structuredClone(record);
    for (const item of deletes) delete this.#state.records[key(partition, teamRecordKeyText(item))];
  }

  async recordMerge(
    partition: TeamCommitPartition,
    mergeCommitId: string,
    sideCommitIds: readonly string[],
    squash?: TeamSquashRecord
  ) {
    const seqs = valuesIn(this.#state.trunk, partition).map(value => value.mainlineSeq ?? 0);
    const mainlineSeq = Math.max(0, ...seqs) + 1;
    const candidate = squash === undefined ? {} : { candidateId: squash.candidateId };
    this.#state.trunk[key(partition, mergeCommitId)] = { mainlineSeq, ...candidate };
    const side = squash === undefined ? {} : { squashed: true as const };
    for (const commitId of sideCommitIds)
      this.#state.trunk[key(partition, commitId)] ??= { mainlineSeq: null, mergeSeq: mainlineSeq, ...side };
    if (squash === undefined) return;
    const source = this.#state.refs[key(partition, squash.sourceRef)];
    source.squashedBy = squash.pullId;
  }

  async insertPull(partition: TeamCommitPartition, pull: TeamPull): Promise<void> {
    this.#state.pulls[key(partition, pull.pullId)] = structuredClone(pull);
  }

  async readPull(partition: TeamCommitPartition, pullId: string, lock: boolean): Promise<TeamPull | null> {
    const pull = this.#state.pulls[key(partition, pullId)] ?? null;
    if (lock && pull !== null) this.#locks.push({ lock: 'pull', key: pullId });
    return pull;
  }

  async openPullOf(partition: TeamCommitPartition, sourceRef: string): Promise<TeamPull | null> {
    return (
      valuesIn(this.#state.pulls, partition).find(pull => pull.sourceRef === sourceRef && pull.state === 'open') ?? null
    );
  }

  async listPulls(partition: TeamCommitPartition, limit: number): Promise<TeamPull[]> {
    return valuesIn(this.#state.pulls, partition).reverse().slice(0, limit);
  }

  async pagePulls(
    partition: TeamCommitPartition,
    filter: TeamPullFilter,
    after: TeamPullCursor | null,
    limit: number
  ): Promise<TeamPull[]> {
    return valuesIn(this.#state.pulls, partition)
      .filter(pull => pullMatches(pull, filter) && (after === null || pullListOrder(after, pull) < 0))
      .sort(pullListOrder)
      .slice(0, limit);
  }

  async updatePull(partition: TeamCommitPartition, pull: TeamPull): Promise<void> {
    this.#state.pulls[key(partition, pull.pullId)] = structuredClone(pull);
  }

  async insertCandidate(partition: TeamCommitPartition, candidate: TeamCandidate): Promise<void> {
    this.#state.candidates[key(partition, candidate.candidateId)] = structuredClone(candidate);
  }

  async readCandidates(partition: TeamCommitPartition, candidateIds: readonly string[]) {
    return candidateIds.flatMap(candidateId => this.#state.candidates[key(partition, candidateId)] ?? []);
  }

  async insertReview(partition: TeamCommitPartition, pullId: string, review: Omit<TeamReview, 'seq'>) {
    const seq = ++this.#state.sequence;
    (this.#state.reviews[key(partition, pullId)] ??= []).push({ ...structuredClone(review), seq });
    return seq;
  }

  async readReviews(partition: TeamCommitPartition, pullId: string): Promise<TeamReview[]> {
    return this.#state.reviews[key(partition, pullId)] ?? [];
  }

  async insertAudit(partition: TeamCommitPartition, entry: TeamAuditEntry): Promise<void> {
    const seq = ++this.#state.sequence;
    (this.#state.audit[prefixOf(partition)] ??= []).push({ ...structuredClone(entry), seq });
    this.#state.auditTimes[String(seq)] = new Date().toISOString();
  }

  async pageAudit(
    partition: TeamCommitPartition,
    filter: TeamAuditFilter,
    beforeSeq: number | null,
    limit: number
  ): Promise<TeamAuditRecord[]> {
    const entries = (this.#state.audit[prefixOf(partition)] ?? []).map((entry): TeamAuditRecord => ({
      ...entry,
      createdAt: this.#state.auditTimes[String(entry.seq)]
    }));
    return entries
      .filter(entry => auditMatches(entry, filter) && (beforeSeq === null || entry.seq < beforeSeq))
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limit);
  }

  async readChainTo(
    partition: TeamCommitPartition,
    head: string,
    base: string,
    limit: number
  ): Promise<TeamChainTo | null> {
    const commits: TeamChainCommit[] = [];
    let current: CommitExchangeRecord | undefined = this.#state.commits[key(partition, head)]?.record;
    while (current !== undefined && current.commitId !== base && commits.length < limit) {
      const record: CommitExchangeRecord = current;
      commits.push({
        commitId: record.commitId,
        parentIds: record.parentIds,
        authorId: record.authorId,
        units: record.units
      });
      const [parent] = record.parentIds;
      current = parent === undefined ? undefined : this.#state.commits[key(partition, parent)]?.record;
    }
    if (current?.commitId !== base) return null;
    const seq = current.parentIds.length === 0 ? 0 : this.#state.trunk[key(partition, base)]?.mainlineSeq;
    return typeof seq === 'number' ? { seq, commits: commits.reverse() } : null;
  }

  async readSchemaVersion(partition: TeamCommitPartition, version: number): Promise<TeamSchemaManifest | null> {
    return this.#state.schemaManifests[key(partition, String(version))] ?? null;
  }

  async readPullReceipt(partition: TeamCommitPartition, actorId: string, operationId: string, notBefore: Date) {
    const stored = this.#state.pullReceipts[key(partition, actorId, operationId)];
    return stored && stored.at >= notBefore.getTime() ? stored : null;
  }

  async writePullReceipt(
    partition: TeamCommitPartition,
    operationId: string,
    receipt: TeamPullStoredReceipt,
    at: Date,
    expired: Date
  ): Promise<void> {
    for (const [stored, value] of Object.entries(this.#state.pullReceipts))
      if (inPartition(partition)(stored) && value.at < expired.getTime()) delete this.#state.pullReceipts[stored];
    this.#state.pullReceipts[key(partition, receipt.actorId, operationId)] = {
      ...structuredClone(receipt),
      at: at.getTime()
    };
  }

  async announce(teamId: string, kinds: readonly string[], ids: readonly string[]): Promise<void> {
    const team = this.#state.teams[teamId];
    team.revision += 1;
    this.#state.events.push({ teamId, revision: team.revision, kinds: [...kinds], ids: [...ids] });
  }
}
