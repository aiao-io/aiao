/**
 * @fileoverview 内存版的团队存储（US-321、US-322）：实现提交交换与数据 PR 的全部存储接口，事务在状态副本上执行，
 * 正常返回才换上副本、抛错就丢掉——与 PostgreSQL 的回滚同一个效果。供单测、三端绑定的用例与本地演示当可信替身：
 * 领域引擎与命令入口是真的，只有存储在内存里。
 */
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import type { TeamCommitPartition } from '../commit-protocol.js';
import type { TeamCandidate, TeamPull, TeamRecordKey, TeamReview } from '../pull-protocol.js';
import { canonicalJson, teamRecordKeyText, type TeamRecord } from '../pull-records.js';
import type { TeamMemberState } from '../pull-rules.js';
import type { TeamCommitRefState, TeamCommitStoredReceipt } from '../server/commit-store.js';
import type {
  TeamAuditEntry,
  TeamChainCommit,
  TeamPullDatabase,
  TeamPullStore,
  TeamPullStoredReceipt,
  TeamStoredWorkbench,
  TeamTaskChain
} from '../server/pull-store.js';

/**
 * 内存里的一份存储状态（键是 `团队|应用|…`）。
 *
 * @public
 */
export interface MemoryTeamState {
  commits: Record<string, { record: CommitExchangeRecord; uploadedBy: string }>;
  refs: Record<string, TeamCommitRefState & { updatedBy: string }>;
  receipts: Record<string, TeamCommitStoredReceipt & { at: number }>;
  workbenches: Record<string, TeamStoredWorkbench>;
  schemaVersions: Record<string, { version: number; by: string }[]>;
  records: Record<string, TeamRecord>;
  trunk: Record<string, { mainlineSeq: number | null }>;
  pulls: Record<string, TeamPull>;
  candidates: Record<string, TeamCandidate>;
  reviews: Record<string, TeamReview[]>;
  audit: Record<string, (TeamAuditEntry & { seq: number })[]>;
  pullReceipts: Record<string, TeamPullStoredReceipt & { at: number }>;
  teams: Record<string, { revision: number }>;
  members: Record<string, TeamMemberState & { active: boolean; verified: boolean }>;
  events: { teamId: string; revision: number; kinds: readonly string[]; ids: readonly string[] }[];
  sequence: number;
}

const emptyState = (): MemoryTeamState => ({
  commits: {},
  refs: {},
  receipts: {},
  workbenches: {},
  schemaVersions: {},
  records: {},
  trunk: {},
  pulls: {},
  candidates: {},
  reviews: {},
  audit: {},
  pullReceipts: {},
  teams: {},
  members: {},
  events: [],
  sequence: 0
});

const key = (partition: TeamCommitPartition, ...rest: string[]) =>
  [partition.teamId, partition.appId, ...rest].join('|');
const prefixOf = (partition: TeamCommitPartition) => key(partition, '');
const inPartition = (partition: TeamCommitPartition) => (stored: string) => stored.startsWith(prefixOf(partition));
const valuesIn = <T>(table: Record<string, T>, partition: TeamCommitPartition): T[] =>
  Object.entries(table)
    .filter(([stored]) => inPartition(partition)(stored))
    .map(([, value]) => value);

/** 存储接口的方法名。 */
type StoreMethod = keyof TeamPullStore;

/**
 * 内存版的 {@link TeamPullDatabase}（也是提交交换的 `TeamCommitDatabase`）。
 *
 * @example
 * ```ts
 * const database = new MemoryTeamDatabase()
 *   .member('acme', alice, ['read', 'edit', 'comment', 'review', 'merge', 'manage'])
 *   .member('acme', bob, ['read', 'edit']);
 * ```
 *
 * @public
 */
export class MemoryTeamDatabase implements TeamPullDatabase {
  #failOn: StoreMethod | null = null;
  /** 当前的状态（事务提交后才换） */
  state: MemoryTeamState = emptyState();
  /** 开过的事务数 */
  transactions = 0;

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

  async transaction<T>(work: (store: TeamPullStore) => Promise<T>): Promise<T> {
    this.transactions++;
    const draft = structuredClone(this.state);
    const store = this.#guarded(new MemoryStore(draft));
    const result = await work(store);
    this.state = draft;
    return structuredClone(result);
  }

  /** 装上一次性的失败注入。 */
  #guarded(store: MemoryStore): TeamPullStore {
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

/** 一个事务里的读写：直接改状态副本。 */
class MemoryStore implements TeamPullStore {
  readonly #state: MemoryTeamState;

  constructor(state: MemoryTeamState) {
    this.#state = state;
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
    const stored = this.#state.refs[key(partition, ref)];
    return stored ? { head: stored.head, revision: stored.revision } : null;
  }

  async readCommits(partition: TeamCommitPartition, commitIds: readonly string[]) {
    return commitIds.flatMap(commitId => this.#state.commits[key(partition, commitId)]?.record ?? []);
  }

  async lockRoot(partition: TeamCommitPartition): Promise<string | null> {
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
    this.#state.refs[key(partition, ref)] = { head, revision, updatedBy: userId };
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

  async lockTeam(teamId: string): Promise<boolean> {
    return this.#state.teams[teamId] !== undefined;
  }

  async members(teamId: string, userIds: readonly string[]): Promise<TeamMemberState[]> {
    return userIds.flatMap(userId => {
      const member = this.#state.members[`${teamId}|${userId}`];
      const valid = member?.active && member.verified && member.permissions.includes('read');
      return valid ? [{ userId, permissions: [...member.permissions], generation: member.generation }] : [];
    });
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
    values: readonly unknown[]
  ): Promise<TeamRecord[]> {
    const wanted = new Set(values.map(canonicalJson));
    return valuesIn(this.#state.records, partition).filter(
      record =>
        record.namespace === entity.namespace &&
        record.entity === entity.entity &&
        Object.hasOwn(record.fields, field) &&
        wanted.has(canonicalJson(record.fields[field]))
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

  async recordMerge(partition: TeamCommitPartition, mergeCommitId: string, sideCommitIds: readonly string[]) {
    const seqs = valuesIn(this.#state.trunk, partition).map(value => value.mainlineSeq ?? 0);
    this.#state.trunk[key(partition, mergeCommitId)] = { mainlineSeq: Math.max(0, ...seqs) + 1 };
    for (const commitId of sideCommitIds) this.#state.trunk[key(partition, commitId)] ??= { mainlineSeq: null };
  }

  async insertPull(partition: TeamCommitPartition, pull: TeamPull): Promise<void> {
    this.#state.pulls[key(partition, pull.pullId)] = structuredClone(pull);
  }

  async readPull(partition: TeamCommitPartition, pullId: string): Promise<TeamPull | null> {
    return this.#state.pulls[key(partition, pullId)] ?? null;
  }

  async openPullOf(partition: TeamCommitPartition, sourceRef: string): Promise<TeamPull | null> {
    return (
      valuesIn(this.#state.pulls, partition).find(pull => pull.sourceRef === sourceRef && pull.state === 'open') ?? null
    );
  }

  async listPulls(partition: TeamCommitPartition, limit: number): Promise<TeamPull[]> {
    return valuesIn(this.#state.pulls, partition).reverse().slice(0, limit);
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
