import { parseAiaoRxChangeKey } from '@aiao/rx';
import { compute_switch_branch_actions } from '../../switch-branch-actions.js';
import { MemoryBranchHistory, type MemoryChange, type MemoryRow } from './memory-branch-history.js';

/** 压缩后发给远端的一条：一条分支上同一行这一轮的全部变更 */
interface PushEntry {
  readonly branchId: string;
  readonly entityId: string;
  readonly changes: readonly Readonly<MemoryChange>[];
}

const lastOf = <T>(items: readonly T[]): T => items[items.length - 1];

/**
 * 一台设备：业务表、变更日志，与推送被拒之后的对齐。
 *
 * @remarks
 * 对齐照 `rx-plugin-sync` 的 `collectRejectionAlignment` 写，只是没有请求失败、也没有往返期间的改动：
 * 历史插件只看得见日志，这里则知道业务表里真正剩下什么。改动的旧值取自业务表，与触发器相同。
 */
export class MemoryDevice {
  readonly #parents = new Map<string, string | null>([['main', null]]);
  readonly history = new MemoryBranchHistory();
  /** 业务表 */
  readonly rows = new Map<string, MemoryRow>();
  branchId = 'main';

  insert(entityId: string, row: MemoryRow): number {
    this.rows.set(entityId, { ...row });
    return this.history.record(this.branchId, 'INSERT', entityId, row, null);
  }

  update(entityId: string, patch: MemoryRow): number {
    const row = this.#row(entityId);
    const old = Object.fromEntries(Object.keys(patch).map(field => [field, row[field]]));
    Object.assign(row, patch);
    return this.history.record(this.branchId, 'UPDATE', entityId, patch, old);
  }

  delete(entityId: string): number {
    const row = this.#row(entityId);
    this.rows.delete(entityId);
    return this.history.record(this.branchId, 'DELETE', entityId, null, row);
  }

  /** 拉到别人改的值：不进变更日志 */
  pull(entityId: string, patch: MemoryRow): void {
    Object.assign(this.#row(entityId), patch);
  }

  /** 从当前分支分出一条，停在原来的分支上 */
  branch(id: string): void {
    this.history.branch(id, this.branchId);
    this.#parents.set(id, this.branchId);
  }

  /** 从当前分支分出一条，切过去 */
  async fork(id: string): Promise<void> {
    this.branch(id);
    await this.switchTo(id);
  }

  async switchTo(id: string): Promise<void> {
    const actions = await compute_switch_branch_actions(this.history.readers(), id, this.branchId);
    const idOf = (key: string): string => String(parseAiaoRxChangeKey(key)[2]);
    for (const key of actions.deletes.keys()) this.rows.delete(idOf(key));
    for (const [key, { patch }] of actions.inserts) this.rows.set(idOf(key), { ...patch });
    for (const [key, { patch }] of actions.updates) {
      const row = this.rows.get(idOf(key));
      if (row) Object.assign(row, patch);
    }
    this.branchId = id;
  }

  /**
   * 推送当前分支与它的祖先
   *
   * @param remote - 远端此刻的行
   * @param isRefused - 这一条被不被拒
   */
  push(remote: ReadonlyMap<string, MemoryRow>, isRefused: (entry: PushEntry) => boolean): void {
    const line = this.lineOf(this.branchId);
    const pending = this.history.pending();
    const read = pending.filter(({ branchId }) => line.includes(branchId));
    if (read.length === 0) return;
    const entries = line.toReversed().flatMap(branchId => this.#entriesOf(read, branchId));
    const refused = new Set(entries.filter(isRefused));
    const idsOf = (group: readonly PushEntry[]): number[] =>
      group.flatMap(({ changes }) => changes.map(({ id }) => id));
    const isGone = ({ entityId, changes }: PushEntry): boolean => changes[0].type !== 'INSERT' && !remote.has(entityId);
    this.history.settle({
      accepted: idsOf(entries.filter(entry => !refused.has(entry))),
      rejected: idsOf([...refused]),
      gone: idsOf([...refused].filter(isGone))
    });
    const byRow = Map.groupBy([...refused], ({ entityId }) => entityId);
    for (const [entityId, group] of byRow) {
      const changes = group.flatMap(({ changes }) => changes);
      const row = remote.get(entityId);
      this.#align(entityId, new Set(changes.map(({ id }) => id)), row);
      if (row) this.history.rebase(idsOf(group), row);
    }
  }

  /** 一条分支与它的祖先，往根排 */
  lineOf(branchId: string): string[] {
    const parentId = this.#parents.get(branchId) ?? null;
    return parentId === null ? [branchId] : [branchId, ...this.lineOf(parentId)];
  }

  /** 新建又删掉的互相抵消，不发 */
  #entriesOf(changes: readonly Readonly<MemoryChange>[], branchId: string): PushEntry[] {
    const own = changes.filter(change => change.branchId === branchId);
    return [...Map.groupBy(own, ({ entityId }) => entityId)]
      .filter(([, group]) => group[0].type !== 'INSERT' || lastOf(group).type !== 'DELETE')
      .map(([entityId, group]) => ({ branchId, entityId, changes: group }));
  }

  #align(entityId: string, refused: ReadonlySet<number>, remote?: MemoryRow): void {
    const seen = this.history.seenBy(this.branchId).filter(change => change.entityId === entityId);
    const rejected = seen.filter(({ id }) => refused.has(id));
    if (rejected.length === 0) return;
    const counted = seen.filter(({ rejectedAt }) => rejectedAt === null);
    const local = this.rows.get(entityId);
    const later = counted.filter(({ id }) => id > lastOf(rejected).id);
    if (later.length === 0) {
      if (remote) this.rows.set(entityId, { ...remote });
      else this.rows.delete(entityId);
      return;
    }
    if (!local || later.some(({ type }) => type !== 'UPDATE')) return;
    // 远端没有的一行，只退到最后一次新建为止
    const created = remote ? -1 : rejected.findLastIndex(({ type }) => type === 'INSERT');
    for (const { id, patch, inversePatch } of rejected.slice(created + 1).toReversed()) {
      const rewritten = new Set(
        counted.filter(change => change.id > id).flatMap(change => Object.keys(change.patch ?? {}))
      );
      const values = remote ?? inversePatch ?? {};
      for (const field of Object.keys(patch ?? {})) {
        if (!rewritten.has(field) && field in values) local[field] = values[field];
      }
    }
  }

  #row(entityId: string): MemoryRow {
    const row = this.rows.get(entityId);
    if (!row) throw new Error(`夹具：业务表里没有 ${entityId}`);
    return row;
  }
}
