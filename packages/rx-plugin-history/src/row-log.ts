/**
 * @fileoverview 一行在变更日志里留下的全部变更，和照某一条分支看它是什么样。
 */
import { RESTATED_LOCAL_ID, type AiaoRxChange } from '@aiao/rx';
import type { ChangePosition } from './branch-reach.js';
import { undone_refusals } from './undone-refusals.js';

/** 照哪些变更看，见 `BranchReach` */
interface Sight {
  sees(change: ChangePosition): boolean;
}

/** 照一条分支的日志放完，这一行是什么样 */
export interface LoggedRow {
  readonly isPresent: boolean;
  /** 新建它的那一条；日志里没有的是拉取来的，字段也就不全 */
  readonly created?: AiaoRxChange;
  /** 日志里写过的字段；`created` 在的时候是整行 */
  readonly values: Readonly<Record<string, unknown>>;
  /** 看得到的最后一条 */
  readonly last?: AiaoRxChange;
}

const after = (row: LoggedRow, change: AiaoRxChange): LoggedRow => {
  if (change.type === 'DELETE') return { isPresent: false, values: {}, last: change };
  if (change.type === 'INSERT') {
    return { isPresent: true, created: change, values: { ...change.patch }, last: change };
  }
  // 改得到，说明有这一行：日志里删掉过的，是拉取又带了回来，拉取不进日志
  return { ...row, isPresent: true, values: { ...row.values, ...change.patch }, last: change };
};

/** 排在日志的哪里：照抄的排在原来那条的位置；一直都是这样的没有位置，照它写下的先后 */
const orderOf = ({ id, localId }: AiaoRxChange): number => localId || id;

/** 日志从这一条说起，这一行是不是早就有了：先前是拉取来的 */
const isPulledBefore = (first: AiaoRxChange | undefined): boolean =>
  first?.type !== 'INSERT' || first.localId === RESTATED_LOCAL_ID;

/**
 * 一行的日志
 *
 * @internal
 */
export class RowLog {
  readonly #changes: readonly AiaoRxChange[];
  readonly #seen = new Map<Sight, LoggedRow>();

  /** @param changes - 没撤销的，按变更号升序；哪条分支上的都有，被拒的也在内 */
  constructor(changes: readonly AiaoRxChange[]) {
    this.#changes = changes.toSorted((a, b) => orderOf(a) - orderOf(b) || a.id - b.id);
  }

  /** 一条分支看得到的，按日志里的先后 */
  changesOn(branch: Sight): readonly AiaoRxChange[] {
    return this.#changes.filter(change => branch.sees(change));
  }

  /**
   * 照一条分支看，这一行是什么样
   *
   * @param branch - 哪条分支
   *
   * @remarks
   * - 最早的一条不是新建，或者是拉取补记的新建，说明这一行是拉取来的：拉取不进日志，每条分支上一开始就有它。
   * - 没有生效的删除不算，与切换、合并同一份规则，见 `undone-refusals.ts`。
   */
  on(branch: Sight): LoggedRow {
    const known = this.#seen.get(branch);
    if (known) return known;
    const isPulled = isPulledBefore(this.#changes[0]);
    const changes = this.changesOn(branch);
    const undone = undone_refusals(changes);
    const row = changes.filter(change => !undone.has(change)).reduce(after, { isPresent: isPulled, values: {} });
    this.#seen.set(branch, row);
    return row;
  }
}
