/**
 * @fileoverview 被远端拒绝的变更不参与重放：切换、对比、合并预览、按提交找位置共用这一份规则。
 *
 * @remarks
 * 推送被拒的变更还留在变更日志里，只多了 `rejectedAt`；推送一侧另外把本机的业务行对齐成远端的样子，对齐不进日志。
 * 照日志重放它，远端拒绝过的值就又落回本机：待推数是零，再推再拉都改不回来；它若是挂在别人已经删掉的上级下面的新建，
 * 重放撞上外键，这条分支就再也切不进去。所以正向、逆向都跳过它：对齐后的行、之后又拉到的别人的值，切走切回都不动。
 *
 * 跳过它还不够，被拒之前写下的改动里还记着它：
 *
 * - 被拒之前又改过同一个字段，那条变更的反向补丁里就是被拒的值，逆向退一步正好写回去。这里把它换成被拒的那条自己记下的旧值，
 *   推送一侧标记被拒时已经把它改成远端的值；删除记下的整行同样处理。
 * - 新建被拒、别的分支上却改过那一行：离开那条分支时整行撤掉，回去时按新建放回来，不能只当成一次修改。
 *
 * 被拒的一律当作本机已经对齐。推送一侧退不回去、留在原处的行（见 `@aiao/rx-plugin-sync` 的 `rejected-alignment-blocked.ts`），
 * 与旧版本没有对齐过的行，切换时都不动。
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

const withInverse = (
  { id, branchId, namespace, entity, entityId, patch }: AiaoRxChange,
  type: AiaoRxChange['type'],
  inversePatch: Row
): AiaoRxChange => ({ id, branchId, namespace, entity, entityId, patch, type, inversePatch }) as AiaoRxChange;

/**
 * 沿一行的历史从旧到新走一遍，算出每条变更退回去、再放回来时该写什么。
 *
 * @remarks
 * 走的过程中记着被拒的那些留下的痕迹：哪些字段现在是被拒的值，这一行是不是只被「被拒的删除」删过、只被「被拒的新建」建过。
 */
class RowRewind {
  readonly #fields = new Map<string, RejectedValue>();
  #removed: { readonly by: AiaoRxChange; readonly row: Row } | undefined;
  #created: AiaoRxChange | undefined;
  /** 变更 id → 退它时用的变更；`null` 是什么都不用写 */
  readonly undoing = new Map<number, AiaoRxChange | null>();
  /** 变更 id → 放它时用的变更；不在里面的照原样放 */
  readonly doing = new Map<number, AiaoRxChange>();

  /**
   * @param visible - 这一行在这条谱系上、没撤销的变更，按 id 升序
   */
  constructor(visible: readonly AiaoRxChange[]) {
    for (const change of visible) {
      const undo = this.#undoOf(change);
      if (is_rejected_change(change)) {
        this.undoing.set(change.id, null);
        this.#leaveTrace(change, undo);
        continue;
      }
      this.undoing.set(change.id, undo);
      // 退它是删掉整行，放它就是建出整行
      if (change.type === 'UPDATE' && undo?.type === 'INSERT') this.doing.set(change.id, this.#asInsert(change));
      this.#clearTrace(change);
    }
  }

  /** 写下 `change` 的时候，被拒的那条还没有定论：业务表里是它写下的样子 */
  #reaches(by: AiaoRxChange, change: AiaoRxChange): boolean {
    return change.createdAt <= by.updatedAt;
  }

  /** 新建被拒之后的第一条修改：那一行从它开始才算数，内容是被拒的新建加上它 */
  #asInsert(change: AiaoRxChange): AiaoRxChange {
    return { ...change, type: 'INSERT', patch: { ...this.#created!.patch, ...change.patch }, inversePatch: null };
  }

  #undoOf(change: AiaoRxChange): AiaoRxChange | null {
    if (change.type === 'INSERT') return this.#undoOfInsert(change);
    const inverse = change.inversePatch ?? {};
    if (this.#created && this.#reaches(this.#created, change)) {
      return change.type === 'DELETE' ? null : withInverse(change, 'INSERT', inverse);
    }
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
    return withInverse(change, 'UPDATE', removed.row);
  }

  #leaveTrace(change: AiaoRxChange, undo: AiaoRxChange | null): void {
    if (change.type === 'DELETE') {
      if (undo) this.#removed = { by: change, row: undo.inversePatch ?? {} };
      this.#fields.clear();
      return;
    }
    // 旧值里有整行，是远端本来就有同一个 id 的行：那一行一直都在，按修改算
    if (undo?.type === 'INSERT' && !undo.inversePatch) {
      this.#created = change;
      this.#fields.clear();
      return;
    }
    this.#removed = undefined;
    const original = undo?.inversePatch ?? {};
    // 没记下旧值的（加密字段），退回去时照原样
    for (const [field, value] of Object.entries(change.patch ?? {})) {
      if (Object.hasOwn(original, field)) this.#fields.set(field, { by: change, value, original: original[field] });
    }
  }

  #clearTrace(change: AiaoRxChange): void {
    this.#created = undefined;
    if (change.type === 'UPDATE') {
      for (const field of Object.keys(change.patch ?? {})) this.#fields.delete(field);
      return;
    }
    this.#fields.clear();
    this.#removed = undefined;
  }
}

/**
 * 一条谱系上被拒的变更，以及它们怎样影响别的变更的退法与放法。
 *
 * @internal
 */
export interface RejectedLineage {
  /**
   * 去掉被拒的，留下的换成退得对的反向补丁
   *
   * @param changes - 这条谱系上的变更，不含已撤销的
   * @returns 逆向重放要用的那些
   */
  undoing(changes: readonly AiaoRxChange[]): AiaoRxChange[];

  /**
   * 去掉被拒的，留下的换成放得对的正向补丁
   *
   * @param changes - 这条谱系上的变更，不含已撤销的
   * @returns 正向重放要用的那些
   */
  doing(changes: readonly AiaoRxChange[]): AiaoRxChange[];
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
 * 读一条谱系上被拒的变更，算出它们怎样影响别的变更的退法与放法。
 *
 * @param changeRepository - 见 {@link BranchChangeReader}
 * @param segments - 谱系的每一段，从分支往根排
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
  const isVisible = (change: AiaoRxChange): boolean => change.revertChangeId == null && isWithin(segments, change);
  const rewinds = new Map(
    [...history].map(([key, changes]) => [key, new RowRewind(changes.filter(isVisible))] as const)
  );
  const rewindOf = (change: AiaoRxChange): RowRewind | undefined => rewinds.get(getAiaoRxChangeKey(change));
  const undo = (change: AiaoRxChange): AiaoRxChange[] => {
    const undoing = rewindOf(change)?.undoing.get(change.id);
    return undoing === null ? [] : [undoing ?? change];
  };
  const standing = (changes: readonly AiaoRxChange[]): AiaoRxChange[] =>
    changes.filter(change => !is_rejected_change(change));
  return {
    undoing: changes => standing(changes).flatMap(undo),
    doing: changes => standing(changes).map(change => rewindOf(change)?.doing.get(change.id) ?? change)
  };
};
