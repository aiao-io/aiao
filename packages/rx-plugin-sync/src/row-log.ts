/**
 * @fileoverview 一行在变更日志里留下的全部变更，和照某一条分支看它是什么样。
 */
import type { AiaoRxChange } from '@aiao/rx';
import type { BranchReach } from './branch-reach.js';
import type { Row } from './push-unique-values.js';

/** 照一条分支的日志放完，这一行是什么样 */
export interface LoggedRow {
  readonly isPresent: boolean;
  /** 新建它的那一条；日志里没有的是拉取来的，字段也就不全 */
  readonly created?: AiaoRxChange;
  /** 日志里写过的字段；`created` 在的时候是整行 */
  readonly values: Row;
}

const ABSENT: LoggedRow = { isPresent: false, values: {} };

const after = (row: LoggedRow, change: AiaoRxChange): LoggedRow => {
  if (change.type === 'DELETE') return ABSENT;
  if (change.type === 'INSERT') return { isPresent: true, created: change, values: { ...change.patch } };
  return { ...row, values: { ...row.values, ...change.patch } };
};

/** 一行的日志 */
export class RowLog {
  readonly #changes: readonly AiaoRxChange[];
  readonly #seen = new Map<BranchReach, LoggedRow>();

  /** @param changes - 没撤销的，按变更号升序；哪条分支上的都有，被拒的也在内 */
  constructor(changes: readonly AiaoRxChange[]) {
    this.#changes = changes;
  }

  /**
   * 照一条分支看，这一行是什么样
   *
   * @remarks
   * 最早的一条不是新建，说明这一行是拉取来的：拉取不进日志，每条分支上一开始就有它。
   */
  on(branch: BranchReach): LoggedRow {
    const known = this.#seen.get(branch);
    if (known) return known;
    const isPulled = this.#changes[0]?.type !== 'INSERT';
    const row = this.#changes.filter(change => branch.sees(change)).reduce(after, { isPresent: isPulled, values: {} });
    this.#seen.set(branch, row);
    return row;
  }
}
