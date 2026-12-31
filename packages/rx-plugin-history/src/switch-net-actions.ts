/**
 * @fileoverview 切换分支只写净变化。
 *
 * @remarks
 * 折叠变更日志得到的增删改里，有的字段起点和终点本来就一样：改了又改回去，或者两条分支各自改成了同一个值。
 * 照写一遍，对日志没有区别，对库里的行有：拉取带进来的值不进变更日志，正好落在这种字段上就被日志里的旧值盖回去，
 * 切走再切回来，本机和远端就不一样了。删掉又恢复的行同理，而且先删再建会连带删掉挂在它下面、日志里没有的子行。
 *
 * 所以折叠之后再去掉没变的部分：
 *
 * - 字段在起点和终点的值一样，不写；一个字段都不剩的修改去掉；
 * - 起点和终点都没有的行，不删；
 * - 删掉又恢复的行不删也不重建，只改不一样的字段。
 *
 * 例外是会被上级牵连的外键列，没变也照写，见 `switch-net-references.ts`。
 *
 * 删掉之后用同一个 id 另建的行仍是先删再建：创建时间这类只读字段也得换，原地改换不了。父行真删一次，挂在它下面的行
 * 会被级联带走，所以路径上只要有一行是另建的，恢复回来的行也照旧先删再建，不当成没变。
 *
 * 起点上的值按日志算，表里不一定是那个的行，沿路折叠出来什么就写什么：推送被拒、业务表退回了远端，日志里却没有
 * 退回的那一步，0.0.31 留下的库就是这样。
 *
 * 分支对比与合并预览不经这里：它们只比较、不写库，要的是两端完整的值。
 */
import {
  getAiaoRxChangeKey,
  LOCAL_ONLY_REMOTE_ID,
  type AiaoRxChange,
  type SwitchVersionActions,
  type SwitchVersionChange
} from '@aiao/rx';
import { isEqual } from '@aiao/utils';
import { keep_disturbed_references, type FindSwitchMetadata, type TouchedRow } from './switch-net-references.js';

type Row = Readonly<Record<string, unknown>>;

/** 切换路径上的一段：同一条分支上的一串变更，与走的方向 */
export interface SwitchSegment {
  /** 这一段的变更，次序不限 */
  readonly changes: AiaoRxChange[];
  /** `true` 从旧到新照做，`false` 从新到旧撤回 */
  readonly forward: boolean;
}

/** 一行在起点上的样子 */
interface StartRow extends TouchedRow {
  /** 走到这里它已经不是起点上那一行了：之后的旧值属于另建的行 */
  readonly gone: boolean;
}

/** 顺着走的方向看，这条变更让行出现 */
const appears = ({ type }: AiaoRxChange, forward: boolean): boolean => type === (forward ? 'INSERT' : 'DELETE');

/** 顺着走的方向看，这条变更让行消失 */
const disappears = ({ type }: AiaoRxChange, forward: boolean): boolean => type === (forward ? 'DELETE' : 'INSERT');

const startAfter = (known: StartRow | undefined, change: AiaoRxChange, forward: boolean): StartRow => {
  if (!known && appears(change, forward)) return { change, present: false, values: {}, gone: true };
  if (known?.gone) return known;
  const before = (forward ? change.inversePatch : change.patch) as Row | null;
  // 先碰到的离起点最近，后碰到的只补它没有的字段
  return { change, present: true, values: { ...before, ...known?.values }, gone: disappears(change, forward) };
};

/** 路径上碰过的每一行，在起点上各是什么样 */
const startRowsOf = (segments: readonly SwitchSegment[]): ReadonlyMap<string, StartRow> => {
  const rows = new Map<string, StartRow>();
  for (const { changes, forward } of segments) {
    const ordered = [...changes].sort((a, b) => (forward ? a.id - b.id : b.id - a.id));
    for (const change of ordered) {
      const key = getAiaoRxChangeKey(change);
      rows.set(key, startAfter(rows.get(key), change, forward));
    }
  }
  return rows;
};

/**
 * 起点上有被拒的变更、之后又没有退回那一步的行。
 *
 * 只看往回撤的那几段：起点上的样子由它们决定。往前做的是要去的分支，它上面被拒的与现在表里的值无关。
 */
const unrecordedRowsOf = (segments: readonly SwitchSegment[]): ReadonlySet<string> => {
  const rows = new Set<string>();
  const undone = segments.filter(({ forward }) => !forward).flatMap(({ changes }) => changes);
  for (const change of undone.sort((a, b) => a.id - b.id)) {
    if (change.rejectedAt) rows.add(getAiaoRxChangeKey(change));
    if (change.remoteId === LOCAL_ONLY_REMOTE_ID) rows.delete(getAiaoRxChangeKey(change));
  }
  return rows;
};

/** 日志里的时刻：同一个时刻两种库写法不同，按时间比 */
const timeOf = (value: unknown): number | undefined =>
  typeof value === 'string' || value instanceof Date ? new Date(value).getTime() : undefined;

/** 删掉之后又有的那一行，是不是原来那一行恢复回来的：另建的行创建时间不同，没有创建时间的认不出 */
const isRestored = (before: Row, after: Row): boolean => {
  const createdAt = timeOf(before['createdAt']);
  return createdAt !== undefined && createdAt === timeOf(after['createdAt']);
};

/** 这一行的增删改原样搬过去 */
const copyRow = (key: string, from: SwitchVersionActions, to: SwitchVersionActions): void => {
  for (const kind of ['deletes', 'updates', 'inserts'] as const) {
    const change = from[kind].get(key);
    if (change) to[kind].set(key, change);
  }
};

/** 与起点不同的字段，连同它们在起点上的值；没有不同的给 `null` */
const netUpdate = (before: Row, patch: Row): SwitchVersionChange | null => {
  const fields = Object.keys(patch).filter(
    field => !Object.hasOwn(before, field) || !isEqual(patch[field], before[field])
  );
  if (fields.length === 0) return null;
  return {
    patch: Object.fromEntries(fields.map(field => [field, patch[field]])),
    inversePatch: Object.fromEntries(
      fields.filter(field => Object.hasOwn(before, field)).map(field => [field, before[field]])
    )
  };
};

/**
 * 照路径上碰到的先后排好。
 *
 * 放回来的外键列接在末尾，会让下级写在上级后面。级联改动没记齐时，下级写着的可能是旧号，要先写它，再由上级带走；
 * 倒过来，旧号就盖掉了数据库刚带过去的新号。
 */
const inPathOrder = (
  updates: SwitchVersionActions['updates'],
  start: ReadonlyMap<string, StartRow>
): SwitchVersionActions['updates'] =>
  new Map(
    [...start.keys()].flatMap(key => {
      const update = updates.get(key);
      return update ? [[key, update] as const] : [];
    })
  );

/**
 * 从切换的增删改里去掉起点和终点一样的部分。
 *
 * @param actions - 沿切换路径折叠出来的增删改
 * @param segments - 同一条路径，按走的次序
 * @param findMetadata - 取实体元数据：认外键
 * @returns 只含净变化的增删改；修改的 `inversePatch` 是起点上的值
 *
 * @internal
 */
export const net_switch_actions = (
  actions: SwitchVersionActions,
  segments: readonly SwitchSegment[],
  findMetadata: FindSwitchMetadata
): SwitchVersionActions => {
  const { inserts, updates, deletes } = actions;
  const net: SwitchVersionActions = {
    deletes: new Map(),
    updates: new Map(),
    inserts: new Map()
  };
  const start = startRowsOf(segments);
  const unrecorded = unrecordedRowsOf(segments);
  const rebuilding = [...inserts].some(([key, { patch }]) => {
    const before = start.get(key)!;
    return before.present && (unrecorded.has(key) || !isRestored(before.values, patch as Row));
  });
  for (const [key, { present, values }] of start) {
    if (unrecorded.has(key)) {
      copyRow(key, actions, net);
      continue;
    }
    const inserted = inserts.get(key);
    const removed = deletes.get(key);
    const written = inserted && (rebuilding || !present);
    const patch = (inserted ?? updates.get(key))?.patch;
    if (present && removed && (written || !patch)) net.deletes.set(key, removed);
    if (written) {
      net.inserts.set(key, inserted);
    } else if (patch) {
      const update = netUpdate(values, patch as Row);
      if (update) net.updates.set(key, update);
    }
  }
  keep_disturbed_references(actions, net, start, findMetadata);
  return { ...net, updates: inPathOrder(net.updates, start) };
};
