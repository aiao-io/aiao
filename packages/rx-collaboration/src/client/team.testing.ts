import { getEntityMetadata, type AiaoRx } from '@aiao/rx';
import type {
  CommitBranchImportOptions,
  CommitImportOptions,
  CommitImportResult,
  CommitOptions,
  CommitResult,
  WorkingTreeBranchFromCommitOptions,
  WorkingTreeDiscardOptions,
  WorkingTreeDiscardResult,
  WorkingTreeRestoreOptions,
  WorkingTreeRestoreResult,
  WorkingTreeRestoreTarget
} from '@aiao/rx-plugin-working-tree';
import {
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  type CommitChangeUnitContent,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import { firstValueFrom } from 'rxjs';
import { uuidv7 } from '../commit.js';
import { CollaborationError, type Commit, type Permission, type Records, type Value } from '../model.js';
import type { AccountChannel, AccountMessage } from './account-channel.js';
import type {
  LocalWrite,
  RecordChange,
  TeamDatabase,
  TeamScope,
  TeamSearchStatus,
  TeamWorkingTree,
  TreeStatus,
  UniqueRule,
  WriteExpectation
} from './team-database.js';
import type { ExchangeDownload, RemoteTask } from './team-tasks.js';

/** 内存里的键值存储（`localStorage` 的替身），另交出全部键供断言。 */
/**
 * 内存里的同名 BroadcastChannel（ADMIN-US-234 的账号通道）：一条消息异步送到除发送者之外的每个实例。
 *
 * @returns 打开一个实例
 */
export function accountHub() {
  type Listener = (event: { data: AccountMessage }) => void;
  const members = new Set<Set<Listener>>();
  const open = (): AccountChannel => {
    const listeners = new Set<Listener>();
    members.add(listeners);
    return {
      postMessage(message) {
        for (const member of members)
          if (member !== listeners) for (const listener of member) queueMicrotask(() => listener({ data: message }));
      },
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
      close: () => void members.delete(listeners)
    };
  };
  return { open };
}

export function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index: number) => [...map.keys()][index] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    keys: () => map.keys()
  };
}

/** 线上 JSON 形态的提交还原成平台的交换记录（`createdAt` 是 `Date`）。 */
export const exchangeRecordOf = (commit: Commit): CommitExchangeRecord =>
  parseCommitExchangeRecord(JSON.parse(JSON.stringify(commit)));

/** 平台拒绝导入的结果（`importCommits()` 的 `ok: false` 分支）。 */
type ImportRejection = Exclude<CommitImportResult, { ok: true }>;

/**
 * 平台的版本图损坏异常（ADMIN-US-236）：同 `@aiao/rx-plugin-working-tree` 的 `CommitGraphCorruptedError`（类不在平台公开导出里），
 * 消息是平台的英文原文，`code` 为 `commit_graph_corrupted`，带命中损坏的分支与版本标识。
 * @param branchId 命中损坏的分支
 * @param commitId 命中处的版本；空分支为 null
 * @returns 异常
 */
export function commitGraphCorrupted(
  branchId: string,
  commitId: string | null
): Error & { readonly code: 'commit_graph_corrupted'; readonly branchId: string; readonly commitId: string | null } {
  const error = new Error(
    `Commit graph of branch '${branchId}' is corrupted at commit '${commitId ?? '<none>'}' (missing_commit).`
  );
  error.name = 'CommitGraphCorruptedError';
  return Object.assign(error, { code: 'commit_graph_corrupted' as const, branchId, commitId });
}

/** 桩里一条分支：头、未提交条目、恢复会话的目标与三个捕获位。 */
interface StubBranch {
  head: string;
  entries: CommitChangeUnitContent[];
  restoring: string | null;
  activation: number;
  headRevision: number;
  workingTreeRevision: number;
}
type Credentials = WorkingTreeDiscardOptions;
const conflictOf = (branchId: string, expected: number, actual: number) => ({
  kind: 'working_tree_revision' as const,
  expected,
  actual,
  branchId
});

/**
 * 内存里的团队库桩（只用于控制器的状态机用例）：按平台文档的语义模拟分支、工作树与提交图——
 * 提交的父是当前头、导入只接受快进或空分支、导入到非激活分支（US-332）拒绝被检出与工作树不干净的目标、导出是 `after..HEAD`、
 * 从提交建分支要求目标在当前分支（或给定的源分支）的历史里、恢复只沿第一父链、三个捕获位对不上即冲突。业务数据不建模，`edit()` 在当前分支上记一条未提交单元，`changes` 记下按变更写入的批次。
 * 真实平台的行为由 `team-tasks.spec.ts`（PGlite）与集成测试覆盖。
 */
export class MemoryTeamDatabase implements TeamDatabase {
  private readonly listeners = new Set<(write?: LocalWrite) => void>();
  /** 依次交回的导入拒绝（{@link MemoryTeamDatabase.rejectNextImport}）。 */
  private readonly importRejections: ImportRejection[] = [];
  /** 版本图损坏的分支（{@link MemoryTeamDatabase.corrupt}）。 */
  private readonly corrupted = new Set<string>();
  /** 只交给编辑界面，控制器不读它。 */
  readonly rx = { name: 'team-database-stub' } as unknown as AiaoRx;
  /** 全文搜索（ADMIN-US-247）：测试改它模拟搜索的安装失败后不带搜索重开。 */
  search: TeamSearchStatus = { state: 'ready' };
  readonly commits = new Map<string, CommitExchangeRecord>();
  readonly branches = new Map<string, StubBranch>();
  /** 按变更写入的批次（带到新分支）。 */
  readonly changes: { changes: readonly RecordChange[]; order: readonly string[] }[] = [];
  /** 依次发生的分支与提交动作，供断言顺序。 */
  readonly log: string[] = [];
  active = 'main';
  closed = false;
  /** `resetSessionState()` 被调用的次数（推送成功后清撤销栈）。 */
  sessionResets = 0;
  /** 授权来源那边调用者的权限：测试改它模拟服务端调整成员权限，`refreshGrants()` 把它读进快照。 */
  remoteGrants: Permission[] = ['read', 'edit'];
  /** 授权快照里调用者的权限；`null` 是授权未知（从没在线取到过）。 */
  grants: Permission[] | null = ['read', 'edit'];
  /** 依次交给接下来几次 `refreshGrants()` 的失败：快照不动，照样记一笔（`grants:failed`）。 */
  readonly grantsFailures: Error[] = [];
  readonly tree: TeamWorkingTree = {
    status: async () => this.status(),
    diff: async () => ({ branchId: this.active, entries: this.branch().entries }),
    commit: async (message, options) => this.guarded(() => this.commit(message, options)),
    discard: async options => this.guarded(() => this.discard(options)),
    restore: async (target, options) => this.guarded(() => this.restore(target, options)),
    importCommits: async (commits, options) => this.guarded(() => this.importCommits(commits, options)),
    importCommitsToBranch: async (branchId, commits, options) => this.importCommitsToBranch(branchId, commits, options),
    exportCommits: async options => this.guarded(() => this.exportCommits(options.afterCommitId)),
    createBranchFromCommit: async (branchId, commitId, options) =>
      this.createBranchFromCommit(branchId, commitId, options),
    listCommits: async () => ({
      headCommitId: this.branch().head,
      entries: this.firstParents(this.branch().head).map(id => this.commits.get(id)!)
    }),
    branchSummary: async baseBranchId => this.branchSummary(baseBranchId)
  };
  constructor(readonly scope: TeamScope) {
    const root = sealed({
      commitId: `local-root-${uuidv7()}`,
      parentIds: [],
      kind: 'baseline',
      message: '本机基线',
      authorId: null,
      createdAt: new Date(),
      units: []
    });
    this.commits.set(root.commitId, root);
    this.branches.set('main', {
      head: root.commitId,
      entries: [],
      restoring: null,
      activation: 1,
      headRevision: 1,
      workingTreeRevision: 1
    });
  }
  /** 当前分支。 */
  branch(): StubBranch {
    return this.branches.get(this.active)!;
  }
  /**
   * 测试：在当前分支上模拟一次保存（记一条未提交的插入），并像真实库一样通知本地写入。
   * @param origin `cross-tab` 模拟另一个标签页的写入经跨标签页广播到达本页。
   */
  edit(entityId = uuidv7(), origin: 'own' | 'cross-tab' = 'own'): void {
    const branch = this.branch();
    branch.entries.push({
      unitId: uuidv7(),
      transactionId: null,
      namespace: 'test',
      entity: 'Item',
      entityId,
      operation: 'insert',
      patch: { name: entityId },
      inversePatch: null,
      origin: 'local'
    });
    branch.workingTreeRevision++;
    this.listeners.forEach(listener => listener({ own: origin === 'own', entity: 'Item', id: entityId }));
  }
  /**
   * 测试：下一次导入（`importCommits()` 或 `importCommitsToBranch()`）交回给定的拒绝（零写入），之后照常（ADMIN-US-236）。多次调用按
   * 先后排队。桩自己只模拟捕获位冲突、目标被检出、工作树有修改、不能快进与同标识不同内容；前像不符（`precondition_mismatch`）、缺父、
   * 指纹不符等平台成因经这里注入。
   * @param rejection 平台的拒绝结果
   */
  rejectNextImport(rejection: ImportRejection): void {
    this.importRejections.push(rejection);
  }
  /**
   * 测试：把一条分支的版本图标为损坏（ADMIN-US-236，平台 US-305 的损坏分支只读）。之后在它上面存版本、放弃、恢复、导入、导出、从它的
   * 历史建分支，以及从别的分支切入它，都抛平台的版本图损坏异常（{@link commitGraphCorrupted}，带分支与它此刻的头）；读状态、差异与
   * 提交列表、写入工作树与切离照常。
   * @param branchId 平台分支标识
   */
  corrupt(branchId: string): void {
    if (!this.branches.has(branchId)) throw new Error(`Branch '${branchId}' not found`);
    this.corrupted.add(branchId);
  }
  async currentBranch() {
    return this.active;
  }
  async switchBranch(branchId: string) {
    if (!this.branches.has(branchId)) throw new Error(`Branch '${branchId}' not found`);
    if (branchId !== this.active && this.corrupted.has(branchId))
      throw commitGraphCorrupted(branchId, this.branches.get(branchId)!.head);
    this.log.push(`switch:${branchId}`);
    if (branchId !== this.active) this.branches.get(branchId)!.activation++;
    this.active = branchId;
  }
  /** 像真实库一样拒绝删除 `main` 与当前分支。 */
  resetSessionState() {
    this.sessionResets++;
  }
  async branchIds() {
    return [...this.branches.keys()];
  }
  async removeBranch(branchId: string) {
    if (branchId === 'main' || branchId === this.active) throw new Error(`Cannot remove branch '${branchId}'`);
    if (!this.branches.delete(branchId)) throw new Error(`Branch '${branchId}' not found`);
    this.log.push(`remove:${branchId}`);
  }
  /** 当前分支上这些记录此刻的取值：桩不建模业务表，记录由根到头的提交单元与工作树条目依次推出。 */
  /** 业务数据不建模，也就没有唯一约束。 */
  uniqueRules(): readonly UniqueRule[] {
    return [];
  }
  async readRecords(entity: string, ids: readonly string[], fields: readonly string[]): Promise<Records> {
    const rows = this.rows();
    const found: Records = {};
    for (const id of ids) {
      const row = rows.get(id);
      if (row?.entity === entity)
        found[id] = {
          entity,
          fields: Object.fromEntries(fields.map(field => [field, (row.fields[field] ?? null) as Value]))
        };
    }
    return found;
  }
  /** 像真实库一样整批写进工作树（新增、按字段修改、删除各记一条未提交单元）并通知本地写入；实体或记录对不上时一条都不写。 */
  async writeChanges(changes: readonly RecordChange[], order: readonly string[], expected?: WriteExpectation) {
    if (!changes.every(change => order.includes(change.entity)))
      throw new CollaborationError('invalid', '实体不受支持');
    // 像平台一样在落库时核对预期分支（根 US-333）：分支或激活次数对不上整笔拒绝
    if (expected && (expected.branchId !== this.active || expected.activationRevision !== this.branch().activation))
      throw Object.assign(new Error('stale active branch'), { name: 'StaleActiveBranchError' });
    const rows = this.rows();
    if (changes.some(change => change.operation !== 'insert' && !rows.has(change.id)))
      throw new CollaborationError('missing', '记录不存在');
    if (!changes.length) return;
    this.changes.push({ changes: structuredClone(changes), order: [...order] });
    const branch = this.branch();
    for (const change of changes) branch.entries.push(unitOf(change, rows.get(change.id)?.fields));
    branch.workingTreeRevision++;
    const [first] = changes;
    this.listeners.forEach(listener => listener({ own: true, entity: first!.entity, id: first!.id }));
  }
  onWrite(listener: (write?: LocalWrite) => void) {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }
  permits(permission: Permission): boolean {
    return this.grants?.includes(permission) === true;
  }
  grantsStatus(): 'unknown' | 'known' {
    return this.grants === null ? 'unknown' : 'known';
  }
  /** 像真实库一样把授权来源那边的权限读进快照，并记一笔供断言顺序。 */
  async refreshGrants() {
    const failure = this.grantsFailures.shift();
    if (failure) {
      this.log.push('grants:failed');
      throw failure;
    }
    this.log.push(`grants:${this.remoteGrants.join(',')}`);
    this.grants = [...this.remoteGrants];
  }
  async close() {
    this.closed = true;
  }
  private status(): TreeStatus {
    const branch = this.branch();
    return {
      branchId: this.active,
      entryCount: branch.entries.length,
      restoring: branch.restoring !== null,
      conflicted: false,
      activationRevision: branch.activation,
      headRevision: branch.headRevision,
      workingTreeRevision: branch.workingTreeRevision
    };
  }
  /** 平台的损坏守卫：当前分支的版本图损坏时抛版本图损坏异常，否则执行。 */
  private guarded<T>(work: () => T): T {
    if (this.corrupted.has(this.active)) throw commitGraphCorrupted(this.active, this.branch().head);
    return work();
  }
  /** 三个捕获位对得上时返回 undefined，否则返回冲突。 */
  private stale(options: Credentials) {
    const branch = this.branch();
    if (
      options.expectedBranch.branchId !== this.active ||
      options.expectedBranch.activationRevision !== branch.activation
    )
      return conflictOf(this.active, options.expectedBranch.activationRevision, branch.activation);
    if (options.expectedHeadRevision !== branch.headRevision)
      return conflictOf(this.active, options.expectedHeadRevision, branch.headRevision);
    if (options.expectedWorkingTreeRevision !== branch.workingTreeRevision)
      return conflictOf(this.active, options.expectedWorkingTreeRevision, branch.workingTreeRevision);
    return undefined;
  }
  private commit(message: string, options: CommitOptions): CommitResult {
    const conflict = this.stale(options);
    if (conflict) return { ok: false, conflict };
    const branch = this.branch();
    if (!branch.entries.length) throw new Error('empty_commit');
    const record = sealed({
      commitId: uuidv7(),
      parentIds: [branch.head],
      kind: 'normal',
      message,
      authorId: options.authorId,
      createdAt: new Date(),
      units: branch.entries
    });
    this.commits.set(record.commitId, record);
    branch.head = record.commitId;
    branch.entries = [];
    branch.restoring = null;
    branch.headRevision++;
    branch.workingTreeRevision++;
    this.log.push(`commit:${record.commitId}`);
    return {
      ok: true,
      commitId: record.commitId,
      changeSetCount: record.units.length,
      headRevision: branch.headRevision
    };
  }
  private discard(options: WorkingTreeDiscardOptions): WorkingTreeDiscardResult {
    const conflict = this.stale(options);
    if (conflict) return { ok: false, conflict };
    const branch = this.branch();
    const discardedCount = branch.entries.length;
    branch.entries = [];
    branch.restoring = null;
    if (discardedCount) branch.workingTreeRevision++;
    this.log.push('discard');
    return { ok: true, discardedCount, workingTreeRevision: branch.workingTreeRevision };
  }
  private restore(target: WorkingTreeRestoreTarget, options: WorkingTreeRestoreOptions): WorkingTreeRestoreResult {
    const conflict = this.stale(options);
    if (conflict) return { ok: false, reason: 'conflict', conflict };
    const branch = this.branch();
    if (branch.entries.length || branch.restoring) return { ok: false, reason: 'dirty_working_tree' };
    if (target.commitId === branch.head)
      return { ok: true, restoredCount: 0, sessionId: null, workingTreeRevision: branch.workingTreeRevision };
    if (!this.firstParents(branch.head).includes(target.commitId))
      return this.reachable(branch.head).has(target.commitId) ?
          { ok: false, reason: 'side_branch_target' }
        : { ok: false, reason: 'unreachable_target' };
    this.edit(`restored-${target.commitId}`);
    branch.restoring = target.commitId;
    this.log.push(`restore:${target.commitId}`);
    return { ok: true, restoredCount: 1, sessionId: uuidv7(), workingTreeRevision: branch.workingTreeRevision };
  }
  private importCommits(commits: readonly CommitExchangeRecord[], options: CommitImportOptions): CommitImportResult {
    const rejected = this.importRejections.shift();
    if (rejected) return rejected;
    const conflict = this.stale(options);
    if (conflict) return { ok: false, reason: 'conflict', conflict };
    const branch = this.branch();
    if (branch.entries.length || branch.restoring) return { ok: false, reason: 'dirty_working_tree' };
    return this.fastForward(branch, commits);
  }
  /**
   * 像平台一样导入到一条非激活分支（US-332）：激活分支与它的工作树都不动。目标被检出时 `branch_checked_out`，HEAD 修订号对不上时
   * `conflict`，目标的工作树有修改时 `dirty_working_tree`；目标分支不存在或版本图损坏时抛出。
   */
  private importCommitsToBranch(
    branchId: string,
    commits: readonly CommitExchangeRecord[],
    options: CommitBranchImportOptions
  ): CommitImportResult {
    const rejected = this.importRejections.shift();
    if (rejected) return rejected;
    const branch = this.branches.get(branchId);
    if (!branch) throw new Error(`分支 ${branchId} 不存在`);
    if (branchId === this.active) return { ok: false, reason: 'branch_checked_out' };
    if (this.corrupted.has(branchId)) throw commitGraphCorrupted(branchId, branch.head);
    if (options.expectedHeadRevision !== branch.headRevision) {
      const conflict = {
        kind: 'head_revision' as const,
        expected: options.expectedHeadRevision,
        actual: branch.headRevision,
        branchId
      };
      return { ok: false, reason: 'conflict', conflict };
    }
    if (branch.entries.length || branch.restoring) return { ok: false, reason: 'dirty_working_tree' };
    return this.fastForward(branch, commits);
  }
  /** 把一批提交快进到一条分支上（导入的两种共用）：空分支直接接上，不是快进时拒绝，已在历史里时原样不动。 */
  private fastForward(branch: StubBranch, commits: readonly CommitExchangeRecord[]): CommitImportResult {
    const known = new Map([...this.commits, ...commits.map(record => [record.commitId, record] as const)]);
    const head = commits[commits.length - 1].commitId;
    const chain = firstParentsIn(known, head);
    const empty = this.commits.get(branch.head)?.kind === 'baseline' && !this.reachable(branch.head).size;
    if (!chain.includes(branch.head) && !empty) {
      if (this.reachable(branch.head).has(head))
        return {
          ok: true,
          headCommitId: branch.head,
          headRevision: branch.headRevision,
          importedCount: 0,
          appliedCount: 0
        };
      return { ok: false, reason: 'not_fast_forward', headCommitId: branch.head };
    }
    for (const record of commits) {
      const existing = this.commits.get(record.commitId);
      if (existing && existing.contentFingerprint !== record.contentFingerprint)
        return { ok: false, reason: 'commit_id_conflict', commitId: record.commitId };
    }
    const fresh = commits.filter(record => !this.commits.has(record.commitId));
    fresh.forEach(record => this.commits.set(record.commitId, record));
    if (head === branch.head)
      return { ok: true, headCommitId: head, headRevision: branch.headRevision, importedCount: 0, appliedCount: 0 };
    branch.head = head;
    branch.headRevision++;
    this.log.push(`import:${head}`);
    return {
      ok: true,
      headCommitId: head,
      headRevision: branch.headRevision,
      importedCount: fresh.length,
      appliedCount: 1
    };
  }
  private exportCommits(after: string | undefined) {
    if (after === undefined || !this.commits.has(after)) throw new Error(`Commit ${String(after)} not found`);
    const chain = this.firstParents(this.branch().head);
    const index = chain.indexOf(after);
    const ids = (index < 0 ? chain : chain.slice(0, index)).reverse();
    return { branchId: this.active, headCommitId: this.branch().head, commits: ids.map(id => this.commits.get(id)!) };
  }
  /** 像平台一样一次读出全部分支的头、头的修订号与未提交条目数（US-330），不切换；基准分支不存在时抛出。 */
  private branchSummary(baseBranchId: string) {
    if (!this.branches.has(baseBranchId)) throw new Error(`基准分支 ${baseBranchId} 不存在`);
    const branches = [...this.branches].map(([branchId, branch]) => ({
      branchId,
      headCommitId: branch.head,
      headRevision: branch.headRevision,
      entryCount: branch.entries.length
    }));
    return { branches };
  }
  /** 从源分支（缺省为当前分支）历史里的一个提交建分支；源分支版本图损坏时抛出，同平台的损坏守卫。 */
  private createBranchFromCommit(branchId: string, commitId: string, options?: WorkingTreeBranchFromCommitOptions) {
    const sourceId = options?.sourceBranchId ?? this.active;
    const source = this.branches.get(sourceId);
    if (!source) throw new Error(`Commit branch ref for branch '${sourceId}' is missing.`);
    if (this.corrupted.has(sourceId)) throw commitGraphCorrupted(sourceId, source.head);
    if (this.branches.has(branchId)) throw new Error(`Branch id (${branchId}) already exists`);
    const head = source.head;
    if (head !== commitId && !this.reachable(head).has(commitId))
      return { ok: false as const, reason: 'unreachable_target' as const };
    this.branches.set(branchId, {
      head: commitId,
      entries: [],
      restoring: null,
      activation: 0,
      headRevision: 1,
      workingTreeRevision: 1
    });
    this.log.push(`branch:${branchId}@${commitId}`);
    return { ok: true as const };
  }
  /** 当前分支上的全部记录：沿第一父链从根到头套用提交里的单元，再套用工作树条目。 */
  private rows(): Map<string, StubRow> {
    const rows = new Map<string, StubRow>();
    const chain = this.firstParents(this.branch().head).reverse();
    for (const unit of [...chain.flatMap(id => this.commits.get(id)!.units), ...this.branch().entries])
      applyUnit(rows, unit);
    return rows;
  }
  /** 从 `head` 沿第一父链到根的提交 ID（含 `head`）。 */
  private firstParents(head: string): string[] {
    return firstParentsIn(this.commits, head);
  }
  /** `head` 沿全部父链可达的祖先（不含 `head`）。 */
  private reachable(head: string): Set<string> {
    const found = new Set<string>();
    const pending = [...(this.commits.get(head)?.parentIds ?? [])];
    while (pending.length) {
      const id = pending.pop()!;
      if (found.has(id)) continue;
      found.add(id);
      pending.push(...(this.commits.get(id)?.parentIds ?? []));
    }
    return found;
  }
}

/** 桩里推出的一条记录：实体与字段（单元里的取值原样）。 */
interface StubRow {
  entity: string;
  fields: Record<string, unknown>;
}
/** 把一个单元套到记录上：新增整行、修改合并字段、删除去掉这条。 */
function applyUnit(rows: Map<string, StubRow>, unit: CommitChangeUnitContent): void {
  const before = rows.get(unit.entityId);
  if (unit.operation === 'delete') rows.delete(unit.entityId);
  else rows.set(unit.entityId, { entity: unit.entity, fields: { ...before?.fields, ...unit.patch } });
}
/** 按变更写入的一项记成未提交单元：修改与删除的逆向补丁取这条记录写入之前的取值。 */
function unitOf(change: RecordChange, before: Record<string, unknown> | undefined): CommitChangeUnitContent {
  const fields = change.operation === 'delete' ? null : { ...change.fields };
  const inverse =
    change.operation === 'insert' ? null
    : change.operation === 'delete' ? { ...before }
    : Object.fromEntries(Object.keys(change.fields).map(field => [field, before?.[field] ?? null]));
  return {
    unitId: uuidv7(),
    transactionId: null,
    namespace: 'test',
    entity: change.entity,
    entityId: change.id,
    operation: change.operation,
    patch: fields,
    inversePatch: inverse,
    origin: 'local'
  };
}
/** 记录补上平台算的内容指纹。 */
function sealed(record: Omit<CommitExchangeRecord, 'contentFingerprint'>): CommitExchangeRecord {
  return { ...record, contentFingerprint: computeCommitExchangeRecordFingerprint(record) };
}
/** 在一份提交表里从 `head` 沿第一父链走到根（含 `head`）。 */
function firstParentsIn(commits: ReadonlyMap<string, CommitExchangeRecord>, head: string): string[] {
  const chain: string[] = [];
  for (let id: string | undefined = head; id !== undefined && commits.has(id); id = commits.get(id)?.parentIds[0])
    chain.push(id);
  return chain;
}

/**
 * 为缺失本机记录的恢复用例直接构建团队库里的分支（ADMIN-US-249）。先把主干镜像
 * 跟到云端主干头，再在任务的共同起点建 `task/<云端标识>/<随机后缀>`、切过去，导入任务在云端已有的版本（提交标识、父链与作者
 * 与云端一致）。结束时停在这条分支上，之后写入的记录进它的工作树。真实库与内存桩都能用。
 * @param database - 团队库
 * @param task - 云端的任务行：标识、共同起点与头
 * @param download - 下发接口
 * @returns 平台分支标识
 */
export async function seedTaskBranch(
  database: TeamDatabase,
  task: Pick<RemoteTask, 'id' | 'base'>,
  download: ExchangeDownload
): Promise<string> {
  await database.switchBranch('main');
  await importAll(database, download, { branch: 'shared' });
  const branchId = `task/${task.id}/${crypto.randomUUID().slice(0, 8)}`;
  const created = await database.tree.createBranchFromCommit(branchId, task.base);
  if (!created.ok) throw new Error(`Cannot branch ${branchId} at ${task.base}: ${created.reason}`);
  await database.switchBranch(branchId);
  await importAll(database, download, { taskId: task.id });
  return branchId;
}

/**
 * 用例在当前分支上新增一批记录（记录标识保留）：每条记成一项新增，经 {@link TeamDatabase.writeChanges} 在同一个事务里写完，
 * 因此进入工作树。团队库不交出按记录批量写入（D-28 撤下从本机数据导入之后没有产品流程用它），造数据的用例用这个。
 * 真实库与内存桩都能用。
 *
 * @param database - 团队库
 * @param records - 要新增的记录（记录形态：日期是 ISO 时刻文本）
 * @param order - 实体的写入顺序（被引用的实体在前），同 {@link TeamDatabase.writeChanges}
 * @returns 写完时兑现；拒绝时原样抛出（实体不在写入顺序里、只读实例、没有权限）
 */
export function insertRecords(database: TeamDatabase, records: Records, order: readonly string[]): Promise<void> {
  const inserts = Object.entries(records).map(([id, row]): RecordChange => ({
    operation: 'insert',
    entity: row.entity,
    id,
    fields: row.fields
  }));
  return database.writeChanges(inserts, order);
}

/**
 * 用例读当前分支上一个实体的全部记录：经仓库查出全部记录标识，再按标识读（{@link TeamDatabase.readRecords}），只取给定的
 * 记录字段，取值形态与按标识读相同。团队库不交出整表读取（D-28 之后没有产品流程用它）。只用于真实团队库：内存桩的 `rx` 是假的。
 *
 * @param database - 真实团队库
 * @param entity - 实体名
 * @param fields - 要取的记录字段
 * @returns 这个实体在当前分支上的全部记录
 */
export async function allRecords(database: TeamDatabase, entity: string, fields: readonly string[]): Promise<Records> {
  const { rx } = database;
  const type = rx.config.entities.find(item => getEntityMetadata(item).name === entity);
  if (!type) throw new Error(`团队库里没有实体 ${entity}`);
  const everything = { where: { combinator: 'and' as const, rules: [] } };
  const rows = await firstValueFrom(rx.entityManager.getRepository(type).findAll(everything));
  const ids = rows.map(row => String((row as unknown as { readonly id: unknown }).id));
  return database.readRecords(entity, ids, fields);
}

/** 把一条云端分支在本机当前分支头之后的版本逐页导入当前分支。 */
async function importAll(
  database: TeamDatabase,
  download: ExchangeDownload,
  branch: Parameters<ExchangeDownload>[0]
): Promise<void> {
  const [head] = (await database.tree.listCommits({ limit: 1 })).entries;
  // 还停在自己写下的根上（云端没有它）的主干镜像从头载入，任务分支从它的起点接着读
  let after = 'branch' in branch && !head.parentIds.length ? null : head.commitId;
  for (let more = true; more;) {
    const page = await download(branch, after);
    more = page.more;
    if (!page.commits.length) continue;
    const status = await database.tree.status();
    const imported = await database.tree.importCommits(page.commits, {
      expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
      expectedHeadRevision: status.headRevision,
      expectedWorkingTreeRevision: status.workingTreeRevision
    });
    if (!imported.ok) throw new Error(`Cannot import ${JSON.stringify(branch)}: ${imported.reason}`);
    after = page.commits[page.commits.length - 1].commitId;
  }
}
