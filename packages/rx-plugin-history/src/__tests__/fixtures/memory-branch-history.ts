import { getAiaoRxEntityIdentityKey, type AiaoRxBranch, type AiaoRxChange, type RemoteChangeRejection } from '@aiao/rx';
import type { SwitchBranchActionReaders } from '../../switch-branch-actions.js';

/** 夹具里的实体都挂在这一个命名空间与实体名下。 */
export const MEMORY_NAMESPACE = 'public';
export const MEMORY_ENTITY = 'Todo';

/** 一行实体：键是字段名。 */
export type MemoryRow = Record<string, unknown>;

/** 夹具里一条变更行用到的字段。 */
export interface MemoryChange {
  readonly id: number;
  readonly branchId: string;
  readonly type: 'INSERT' | 'UPDATE' | 'DELETE';
  readonly namespace: string;
  readonly entity: string;
  readonly entityId: string;
  readonly patch: MemoryRow | null;
  /** 被拒时改成远端的值（{@link MemoryBranchHistory.rebase}） */
  inversePatch: MemoryRow | null;
  readonly createdAt: Date;
  /** 撤销只改这一列（{@link MemoryBranchHistory.revert}），所以它不是只读的 */
  revertChangeId: number | null;
  /** 回执只改下面四列（{@link MemoryBranchHistory.settle}） */
  remoteId: number | null;
  rejectedAt: Date | null;
  rejection: Pick<RemoteChangeRejection, 'reason'> | null;
  updatedAt: Date;
}

/** 夹具里一条分支行用到的字段。 */
interface MemoryBranch {
  readonly id: string;
  readonly parentId: string | null;
  readonly fromChangeId: number | null;
  activated: boolean;
}

interface QueryRule {
  readonly field: string;
  readonly operator: string;
  readonly value: unknown;
}

interface QueryRuleGroup {
  readonly combinator: 'and' | 'or';
  readonly rules: readonly (QueryRule | QueryRuleGroup)[];
}

interface QueryOptions {
  readonly where: QueryRuleGroup;
  readonly orderBy?: readonly { readonly field: string; readonly sort: 'asc' | 'desc' }[];
  readonly limit?: number;
}

/** 一轮推送落库的变更 */
export interface MemoryReceipts {
  /** 被远端接受的 */
  readonly accepted?: readonly number[];
  /** 被远端拒绝的 */
  readonly rejected?: readonly number[];
  /** 其中因为远端没有这一行而被拒的 */
  readonly gone?: readonly number[];
}

/** 第几条变更写下的时刻：变更号越大越晚 */
const timeAt = (changeId: number): Date => new Date(changeId * 1000);

const isSame = (left: unknown, right: unknown): boolean =>
  left instanceof Date && right instanceof Date ? left.getTime() === right.getTime() : left === right;

/** 只认本插件查询里出现过的几种运算符；`= null` 即「为空」。 */
const matches = (row: Record<string, unknown>, rule: QueryRule): boolean => {
  const value = row[rule.field] ?? null;
  switch (rule.operator) {
    case '=':
      return isSame(value, rule.value);
    case '!=':
      return !isSame(value, rule.value);
    case 'in':
      return (rule.value as readonly unknown[]).includes(value);
    case '>':
      return (value as number) > (rule.value as number);
    case '>=':
      return (value as number) >= (rule.value as number);
    case '<':
      return (value as number) < (rule.value as number);
    case '<=':
      return (value as number) <= (rule.value as number);
    default:
      throw new Error(`夹具不认识运算符 ${rule.operator}`);
  }
};

const matchesGroup = (row: Record<string, unknown>, { combinator, rules }: QueryRuleGroup): boolean => {
  const isMatch = (rule: QueryRule | QueryRuleGroup): boolean =>
    'rules' in rule ? matchesGroup(row, rule) : matches(row, rule);
  return combinator === 'or' ? rules.some(isMatch) : rules.every(isMatch);
};

/** 按查询选项从内存行里取：过滤、排序、截断。 */
const query = <T extends object>(rows: readonly T[], options: QueryOptions): T[] => {
  const hit = rows.filter(row => matchesGroup(row as Record<string, unknown>, options.where));
  const order = options.orderBy?.[0];
  if (order) {
    const sign = order.sort === 'desc' ? -1 : 1;
    hit.sort(
      (a, b) =>
        sign *
        (((a as Record<string, unknown>)[order.field] as number) -
          ((b as Record<string, unknown>)[order.field] as number))
    );
  }
  return options.limit === undefined ? hit : hit.slice(0, options.limit);
};

/**
 * 手写一段分支历史，并按 `rx_change` / `rx_branch` 的查询规则求值的只读仓库。
 *
 * @remarks
 * 变更行的补丁按「分支当时的真实状态」生成：UPDATE 的反向补丁取改之前的值，DELETE 的反向补丁是整行。
 * {@link stateOf} 重放出任意分支在任意变更点的真实数据，是对比与预览用例的判定基准——
 * 断言写成「结果等于两侧真实状态之差」，而不是再手抄一遍期望。
 */
export class MemoryBranchHistory {
  readonly #branches: MemoryBranch[] = [];
  readonly #changes: MemoryChange[] = [];
  #nextChangeId = 1;

  constructor(rootBranchId = 'main') {
    this.#branches.push({ id: rootBranchId, parentId: null, fromChangeId: null, activated: true });
  }

  /**
   * 从父分支的某个变更点建一条分支。
   *
   * @param id - 分支 id
   * @param parentId - 父分支
   * @param fromChangeId - 分叉点；缺省为父分支当前的 tip（父分支一条自有变更都没有时为它自己的分叉点）
   */
  branch(id: string, parentId: string, fromChangeId?: number | null): void {
    this.#branches.push({ id, parentId, fromChangeId: fromChangeId ?? this.#tipOf(parentId), activated: false });
  }

  /**
   * 再建一棵树的根：`parentId` 为空的分支。
   *
   * @param id - 分支 id
   *
   * @remarks
   * 本地建库只有一个根（`main`），但 `syncBranches` 会原样落下远端 `parentId` 为空的分支，库里于是不止一棵树。
   */
  root(id: string): void {
    this.#branches.push({ id, parentId: null, fromChangeId: null, activated: false });
  }

  /** 把 active 标记挪到这条分支（只改标记；数据视图由测试自己的判定基准负责）。 */
  activate(id: string): void {
    for (const branch of this.#branches) branch.activated = branch.id === id;
  }

  insert(branchId: string, entityId: string, row: MemoryRow): number {
    return this.#push(branchId, 'INSERT', entityId, { ...row }, null);
  }

  /** @param seen - 改之前业务表里的值与重放出来的不同时给：拉下来的不进变更日志 */
  update(branchId: string, entityId: string, patch: MemoryRow, seen: MemoryRow = {}): number {
    const replayed = this.stateOf(branchId).get(entityId);
    if (!replayed) throw new Error(`夹具：分支 ${branchId} 上没有 ${entityId}，不能 UPDATE`);
    const current = { ...replayed, ...seen };
    const inversePatch = Object.fromEntries(Object.keys(patch).map(field => [field, current[field]]));
    return this.#push(branchId, 'UPDATE', entityId, { ...patch }, inversePatch);
  }

  delete(branchId: string, entityId: string): number {
    const current = this.stateOf(branchId).get(entityId);
    if (!current) throw new Error(`夹具：分支 ${branchId} 上没有 ${entityId}，不能 DELETE`);
    return this.#push(branchId, 'DELETE', entityId, null, { ...current });
  }

  /**
   * 撤销一条变更：只给原行打上 `revertChangeId` 标记，不产生新的变更行。
   *
   * @param changeId - 要撤销的变更
   *
   * @remarks
   * 与 `undo-redo-apply.ts` 同一个语义：标记值取下一个序号（真实撤销同样推进变更序列），
   * 此后所有按 `revertChangeId = null` 过滤的查询都看不见这一行。
   */
  revert(changeId: number): void {
    this.#change(changeId).revertChangeId = this.#nextChangeId++;
  }

  /**
   * 照业务表里的样子记一条变更：旧值由调用方给，不从日志重放。
   *
   * @param branchId - 分支
   * @param type - 新建、修改还是删除
   * @param entityId - 哪一行
   * @param patch - 新值；删除为 `null`
   * @param inversePatch - 旧值；新建为 `null`
   * @returns 变更 id
   */
  record(
    branchId: string,
    type: MemoryChange['type'],
    entityId: string,
    patch: MemoryRow | null,
    inversePatch: MemoryRow | null
  ): number {
    return this.#push(branchId, type, entityId, patch && { ...patch }, inversePatch && { ...inversePatch });
  }

  /** 这一行上还有没有算数的变更：没撤销、没被拒的，推没推、哪条分支上的都算 */
  isTouched(entityId: string): boolean {
    return this.#changes.some(
      change => change.entityId === entityId && change.revertChangeId === null && change.rejectedAt === null
    );
  }

  /** 还没有回执、也没撤销的变更，按 id 升序 */
  pending(): readonly Readonly<MemoryChange>[] {
    return this.#changes.filter(
      ({ remoteId, rejectedAt, revertChangeId }) => remoteId === null && rejectedAt === null && revertChangeId === null
    );
  }

  /**
   * 推送被远端拒绝，这一轮没有别的回执；见 {@link settle}。
   *
   * @param changeIds - 被拒的变更
   */
  reject(...changeIds: number[]): void {
    this.settle({ rejected: changeIds });
  }

  /**
   * 一轮推送的回执落库：只改原行的回执与 `updatedAt`，不产生新的变更行。
   *
   * @param receipts - 见 {@link MemoryReceipts}
   *
   * @remarks
   * 与推送一侧同一个语义：先写被接受的、后标记被拒的，`updatedAt` 随之前进；此前写下的变更都早于这一刻。
   * 本机的业务行对没对齐不在这里管，由用例自己的那张表表示。
   */
  settle({ accepted = [], rejected = [], gone = [] }: MemoryReceipts): void {
    // 每一轮占一个变更号，两轮之间不写变更时也分得出先后
    const settledAt = timeAt(this.#nextChangeId++).getTime();
    for (const change of accepted.map(id => this.#change(id))) {
      change.remoteId = change.id;
      change.updatedAt = new Date(settledAt + 1);
    }
    for (const change of rejected.map(id => this.#change(id))) {
      change.rejectedAt = new Date(settledAt);
      change.rejection = { reason: gone.includes(change.id) ? 'gone' : 'denied' };
      change.updatedAt = new Date(settledAt + 2);
    }
  }

  /**
   * 推送一侧把被拒的那几条的旧值改成远端的值
   *
   * @param changeIds - 被拒的变更
   * @param remote - 这一行在远端的样子
   */
  rebase(changeIds: readonly number[], remote: MemoryRow): void {
    for (const change of changeIds.map(id => this.#change(id))) {
      const fields = change.type === 'UPDATE' ? Object.keys(change.inversePatch!) : Object.keys(remote);
      change.inversePatch = Object.fromEntries(fields.map(field => [field, remote[field]]));
    }
  }

  /**
   * 一条分支看得到的变更：自己的，加上分叉点之前祖先的；被拒的也在内。
   *
   * @param branchId - 分支
   * @param uptoChangeId - 只算到这条变更（含）；缺省为全部
   */
  seenBy(branchId: string, uptoChangeId = Number.POSITIVE_INFINITY): readonly Readonly<MemoryChange>[] {
    const { parentId, fromChangeId } = this.#branch(branchId);
    const own = this.#changes.filter(change => change.branchId === branchId && change.id <= uptoChangeId);
    return parentId === null ? own : [...this.seenBy(parentId, fromChangeId ?? 0), ...own];
  }

  /**
   * 重放出一条分支在某个变更点的真实数据；撤销了的、被拒的都不算。
   *
   * @param branchId - 分支
   * @param uptoChangeId - 只算到这条变更（含）；缺省为全部
   * @returns 实体 id → 整行
   */
  stateOf(branchId: string, uptoChangeId = Number.POSITIVE_INFINITY): Map<string, MemoryRow> {
    const branch = this.#branch(branchId);
    const state =
      branch.parentId === null ? new Map<string, MemoryRow>() : this.stateOf(branch.parentId, branch.fromChangeId ?? 0);
    const own = this.#changes.filter(
      change =>
        change.branchId === branchId &&
        change.id > (branch.fromChangeId ?? 0) &&
        change.id <= uptoChangeId &&
        change.revertChangeId === null &&
        change.rejectedAt === null
    );
    for (const change of own) {
      if (change.type === 'INSERT') state.set(change.entityId, { ...change.patch });
      if (change.type === 'UPDATE') state.set(change.entityId, { ...state.get(change.entityId), ...change.patch });
      if (change.type === 'DELETE') state.delete(change.entityId);
    }
    return state;
  }

  /** 交给被测函数的只读仓库。 */
  readers(): SwitchBranchActionReaders {
    return {
      branchRepository: {
        find: async options =>
          query(this.#branches, { ...options, limit: options.limit ?? 100 } as unknown as QueryOptions).map(row => ({
            ...row
          })) as unknown as AiaoRxBranch[]
      },
      changeRepository: {
        find: async options =>
          query(this.#changes, options as unknown as QueryOptions).map(row => ({
            ...row,
            patch: row.patch && { ...row.patch },
            inversePatch: row.inversePatch && { ...row.inversePatch }
          })) as unknown as AiaoRxChange[]
      }
    };
  }

  /** 夹具实体在折叠结果里的键（与 `getAiaoRxChangeKey` 同形）。 */
  static keyOf(entityId: string): string {
    return `${MEMORY_NAMESPACE}:${MEMORY_ENTITY}:${getAiaoRxEntityIdentityKey(entityId)}`;
  }

  #push(
    branchId: string,
    type: MemoryChange['type'],
    entityId: string,
    patch: MemoryRow | null,
    inversePatch: MemoryRow | null
  ): number {
    this.#branch(branchId);
    const id = this.#nextChangeId++;
    this.#changes.push({
      id,
      branchId,
      type,
      namespace: MEMORY_NAMESPACE,
      entity: MEMORY_ENTITY,
      entityId,
      patch,
      inversePatch,
      createdAt: timeAt(id),
      revertChangeId: null,
      remoteId: null,
      rejectedAt: null,
      rejection: null,
      updatedAt: timeAt(id)
    });
    return id;
  }

  #change(id: number): MemoryChange {
    const change = this.#changes.find(candidate => candidate.id === id);
    if (!change) throw new Error(`夹具：没有变更 ${id}`);
    return change;
  }

  #branch(id: string): MemoryBranch {
    const branch = this.#branches.find(candidate => candidate.id === id);
    if (!branch) throw new Error(`夹具：没有分支 ${id}`);
    return branch;
  }

  /** 一条分支当前的 tip：算数的自有变更里最大的 id，没有就是它的分叉点。 */
  #tipOf(id: string): number | null {
    const own = this.#changes.filter(
      change => change.branchId === id && change.revertChangeId === null && change.rejectedAt === null
    );
    return own.length > 0 ? Math.max(...own.map(change => change.id)) : this.#branch(id).fromChangeId;
  }
}
