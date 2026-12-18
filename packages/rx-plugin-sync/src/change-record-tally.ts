/**
 * @fileoverview 待拉数按记录计（US-226）：同一事务的变更算一条，不在事务里的各算一条。
 */

/** 带事务标识的一条变更：`transactionId` 为空即不在事务里 */
export interface AiaoRxChangeRecordKey {
  readonly transactionId?: string | null;
}

/**
 * 边拿边数变更里的记录：同一事务的变更算一条，不在事务里的各算一条（US-226）
 *
 * @remarks
 * 一个事务可能分在几页、几条广播里，跨批次累计才不会重复计。
 *
 * @example
 * ```ts
 * const tally = new AiaoRxChangeRecordTally();
 * tally.add([{ transactionId: 't1' }, {}]);
 * tally.add([{ transactionId: 't1' }]);
 * tally.count; // 2
 * ```
 */
export class AiaoRxChangeRecordTally {
  readonly #transactions = new Set<string>();
  #standalone = 0;

  /** 已数到的记录条数 */
  get count(): number {
    return this.#standalone + this.#transactions.size;
  }

  /**
   * 数进一批变更
   *
   * @param changes - 这一批变更
   * @returns 这一批新增的记录条数（已数过的事务不再计）
   */
  add(changes: readonly AiaoRxChangeRecordKey[]): number {
    const before = this.count;
    for (const { transactionId } of changes) {
      if (transactionId) this.#transactions.add(transactionId);
      else this.#standalone++;
    }
    return this.count - before;
  }

  /**
   * 数进几条各自成一条记录的（快照行之类没有事务的）
   *
   * @param count - 条数
   */
  addStandalone(count: number): void {
    this.#standalone += count;
  }
}

/**
 * 数一批已拿到手的变更里的记录：同一事务的变更算一条，不在事务里的各算一条（US-226）
 *
 * @param changes - 变更（远端拉下来的日志行、远端事件的实体）
 * @returns 记录条数
 */
export function countChangeRecordsOf(changes: readonly AiaoRxChangeRecordKey[]): number {
  const tally = new AiaoRxChangeRecordTally();
  tally.add(changes);
  return tally.count;
}
