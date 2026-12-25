/**
 * @fileoverview 被远端拒绝的变更不参与重放：切换、对比、合并预览、按提交找位置共用这一份规则。
 *
 * @remarks
 * 推送被拒的变更还留在变更日志里，只多了 `rejectedAt`；推送一侧另外把本机的业务行对齐成远端的样子，对齐不进日志。
 * 照日志重放它，远端拒绝过的值就又落回本机：待推数是零，再推再拉都改不回来；它若是挂在别人已经删掉的上级下面的新建，
 * 重放撞上外键，这条分支就再也切不进去。所以正向、逆向都跳过它：对齐后的行、之后又拉到的别人的值，切走切回都不动。
 *
 * 跳过它还不够：
 *
 * - **后来的改动记着被拒的值。** 被拒之前又改过同一个字段，那条变更的反向补丁里就是被拒的值，逆向退一步正好写回去。
 *   这里把它换成被拒的那条自己记下的旧值；删除记下的整行同样处理。
 * - **本机不一定对齐过。** 别的分支上还有同一行没推的改动时，推送一侧只标记、不动本机的行（{@link isLeftBehind}），
 *   被拒的值还在业务表里。切走时要照旧把它撤掉，否则会带到另一条分支上。
 */
import { type AiaoRxChange, getAiaoRxChangeEntityIdQueryValues, getAiaoRxChangeKey } from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import type { BranchChangeReader } from './switch-branch-actions.js';

type Row = Readonly<Record<string, unknown>>;

/**
 * 谱系上的一段：一条分支，与从这一段继承的最大变更 id（含）。
 *
 * @internal
 */
export interface LineageSegment {
  /** 分支 id */
  readonly branchId: string;
  /** 这一段到哪条变更为止 */
  readonly upTo: number;
}

/**
 * 这条变更是不是被远端拒绝了。
 *
 * @param change - 变更行
 * @returns 被拒时为 `true`
 *
 * @internal
 */
export const is_rejected_change = (change: Pick<AiaoRxChange, 'rejectedAt'>): boolean => change.rejectedAt != null;

/** 一次查多少行的历史：`in` 的参数个数有上限 */
const ROWS_PER_QUERY = 500;

/** 被拒的那条写进一个字段的值，与它盖掉的值 */
interface RejectedValue {
  readonly by: AiaoRxChange;
  readonly value: unknown;
  readonly original: unknown;
}

/**
 * 那一刻它是不是还没有定论：已经写下，没撤销，也还没被拒
 *
 * @param change - 别的分支上的变更
 * @param at - 推送一侧标记被拒的时刻
 */
const wasOpenAt = ({ createdAt, revertChangeId, revertChangedAt, rejectedAt }: AiaoRxChange, at: Date): boolean => {
  const isReverted = revertChangeId != null && revertChangedAt != null && revertChangedAt <= at;
  return createdAt <= at && !isReverted && (rejectedAt == null || rejectedAt > at);
};

/**
 * 只标记了被拒、本机的行没有对齐：那时别的分支上还有同一行后来的改动。
 *
 * @param rejected - 被拒的那条
 * @param history - 这一行在全部分支上的变更
 *
 * @remarks
 * 与 `rx-plugin-sync` 推送一侧「不对齐」的条件一致。日志里没有记对没对齐，只能照当时的情形推回来。
 */
const isLeftBehind = (rejected: AiaoRxChange, history: readonly AiaoRxChange[]): boolean =>
  history.some(
    other =>
      other.branchId !== rejected.branchId && other.id > rejected.id && wasOpenAt(other, rejected.rejectedAt as Date)
  );

const withInverse = (
  { id, branchId, namespace, entity, entityId, patch }: AiaoRxChange,
  type: AiaoRxChange['type'],
  inversePatch: Row
): AiaoRxChange => ({ id, branchId, namespace, entity, entityId, patch, type, inversePatch }) as AiaoRxChange;

/**
 * 沿一行的历史从旧到新走一遍，算出每条变更退回去时该写什么。
 *
 * @remarks
 * 走的过程中记着被拒的那些留下的痕迹：哪些字段现在是被拒的值，这一行是不是只被「被拒的删除」删过、只被「被拒的新建」建过。
 */
class RowRewind {
  readonly #history: readonly AiaoRxChange[];
  readonly #fields = new Map<string, RejectedValue>();
  #removed: { readonly by: AiaoRxChange; readonly row: Row } | undefined;
  #created: AiaoRxChange | undefined;
  /** 变更 id → 退它时用的变更；`null` 是什么都不用写 */
  readonly undoing = new Map<number, AiaoRxChange | null>();
  /** 被拒、而本机没有对齐的 */
  readonly leftBehind: ReadonlySet<number>;

  /**
   * @param history - 这一行在全部分支上的变更，按 id 升序
   * @param visible - 其中在这条谱系上、没撤销的
   */
  constructor(history: readonly AiaoRxChange[], visible: readonly AiaoRxChange[]) {
    this.#history = history;
    this.leftBehind = new Set(
      visible.filter(change => is_rejected_change(change) && isLeftBehind(change, history)).map(({ id }) => id)
    );
    for (const change of visible) {
      const undo = this.#undoOf(change);
      this.undoing.set(change.id, undo);
      if (is_rejected_change(change)) this.#leaveTrace(change, undo);
      else this.#clearTrace(change);
    }
  }

  /** 写下 `change` 的时候，业务表里还是被拒的那条留下的样子 */
  #reaches(by: AiaoRxChange, change: AiaoRxChange): boolean {
    return change.createdAt <= (by.rejectedAt as Date) || isLeftBehind(by, this.#history);
  }

  #undoOf(change: AiaoRxChange): AiaoRxChange | null {
    if (change.type === 'INSERT') return this.#undoOfInsert(change);
    if (change.type === 'DELETE' && this.#created && this.#reaches(this.#created, change)) return null;
    const inverse = change.inversePatch ?? {};
    const stale = Object.keys(inverse).flatMap(field => {
      const rejected = this.#fields.get(field);
      const isStale = rejected && this.#reaches(rejected.by, change) && isEqual(inverse[field], rejected.value);
      return isStale ? [[field, rejected.original] as const] : [];
    });
    return stale.length === 0 ? change : withInverse(change, change.type, { ...inverse, ...Object.fromEntries(stale) });
  }

  /** 删除被拒之后用原来的 id 重建：那一行其实一直都在，退回去是写回原来的内容，不是删掉 */
  #undoOfInsert(change: AiaoRxChange): AiaoRxChange {
    const removed = this.#removed;
    if (!removed || !this.#reaches(removed.by, change)) return change;
    this.undoing.set(removed.by.id, null);
    return withInverse(change, 'UPDATE', removed.row);
  }

  #leaveTrace(change: AiaoRxChange, undo: AiaoRxChange | null): void {
    if (change.type === 'DELETE') {
      if (undo) this.#removed = { by: change, row: undo.inversePatch ?? {} };
      this.#fields.clear();
      return;
    }
    if (undo?.type === 'INSERT') {
      this.#created = change;
      this.#fields.clear();
      return;
    }
    this.#removed = undefined;
    for (const [field, value] of Object.entries(change.patch ?? {})) {
      this.#fields.set(field, { by: change, value, original: undo?.inversePatch?.[field] ?? null });
    }
  }

  #clearTrace(change: AiaoRxChange): void {
    if (change.type === 'UPDATE') {
      for (const field of Object.keys(change.patch ?? {})) this.#fields.delete(field);
      return;
    }
    this.#fields.clear();
    this.#removed = undefined;
    this.#created = undefined;
  }
}

/**
 * 一条谱系上被拒的变更，以及它们怎样影响别的变更的退法。
 *
 * @internal
 */
export interface RejectedLineage {
  /**
   * 去掉被拒的，留下的换成退得对的反向补丁
   *
   * @param changes - 这条谱系上的变更，不含已撤销的
   * @param withLeftovers - 另外带上本机没有对齐的那些被拒的变更：切走时要把它们从业务表里撤掉
   * @returns 逆向重放要用的那些
   */
  undoing(changes: readonly AiaoRxChange[], withLeftovers?: boolean): AiaoRxChange[];
}

const isWithin = (segments: readonly LineageSegment[], change: AiaoRxChange): boolean =>
  segments.some(({ branchId, upTo }) => change.branchId === branchId && change.id <= upTo);

/** 谱系上被拒的变更碰过哪些行 */
const rejectedRowsOf = async (
  changeRepository: BranchChangeReader,
  segments: readonly LineageSegment[]
): Promise<Map<string, AiaoRxChange['entityId']>> => {
  const rejected = await changeRepository.find({
    where: {
      combinator: 'and',
      rules: [
        { field: 'branchId', operator: 'in', value: segments.map(({ branchId }) => branchId) },
        { field: 'rejectedAt', operator: '!=', value: null }
      ]
    }
  });
  const visible = rejected.filter(change => isWithin(segments, change));
  return new Map(visible.map(change => [getAiaoRxChangeKey(change), change.entityId]));
};

/** 这几行在全部分支上的变更，按行分组，按 id 升序 */
const historyOfRows = async (
  changeRepository: BranchChangeReader,
  rows: ReadonlyMap<string, AiaoRxChange['entityId']>
): Promise<Map<string, AiaoRxChange[]>> => {
  const values = getAiaoRxChangeEntityIdQueryValues([...rows.values()]);
  const changes: AiaoRxChange[] = [];
  for (let start = 0; start < values.length; start += ROWS_PER_QUERY) {
    const found = await changeRepository.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'entityId', operator: 'in', value: values.slice(start, start + ROWS_PER_QUERY) }]
      }
    });
    changes.push(...found);
  }
  const history = Map.groupBy(
    changes.sort((left, right) => left.id - right.id),
    change => getAiaoRxChangeKey(change)
  );
  return new Map([...history].filter(([key]) => rows.has(key)));
};

/**
 * 读一条谱系上被拒的变更，算出它们怎样影响别的变更的退法。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param segments - 谱系的每一段
 * @param keys - 只关心这几行（`getAiaoRxChangeKey` 的键）；缺省为谱系上全部被拒过的行
 * @returns 见 {@link RejectedLineage}
 *
 * @remarks
 * 一行都没被拒过时只多这一次查询；被拒过的才另读那几行的全部历史。
 *
 * @internal
 */
export const read_rejected_lineage = async (
  changeRepository: BranchChangeReader,
  segments: readonly LineageSegment[],
  keys?: ReadonlySet<string>
): Promise<RejectedLineage> => {
  const rejectedRows = segments.length === 0 ? new Map() : await rejectedRowsOf(changeRepository, segments);
  const rows = new Map([...rejectedRows].filter(([key]) => keys?.has(key) ?? true));
  const history = rows.size === 0 ? new Map<string, AiaoRxChange[]>() : await historyOfRows(changeRepository, rows);
  const rewinds = new Map(
    [...history].map(([key, changes]) => {
      const visible = changes.filter(change => change.revertChangeId == null && isWithin(segments, change));
      return [key, new RowRewind(changes, visible)] as const;
    })
  );
  const undo = (change: AiaoRxChange, withLeftovers: boolean): AiaoRxChange[] => {
    const rewind = rewinds.get(getAiaoRxChangeKey(change));
    if (is_rejected_change(change) && !(withLeftovers && rewind?.leftBehind.has(change.id))) return [];
    const undoing = rewind?.undoing.get(change.id);
    return undoing === null ? [] : [undoing ?? change];
  };
  return { undoing: (changes, withLeftovers = false) => changes.flatMap(change => undo(change, withLeftovers)) };
};
