/**
 * @fileoverview 推送次序：哪些写入先到远端、哪些要等。
 *
 * @remarks
 * 远端一次请求里按「新建、修改、删除」执行，外键与唯一约束逐行当场检查；请求与请求之间、同一次请求里行与行之间的先后由
 * 客户端定。压缩之后只剩每行最后的样子，当初先挪后删、先建后用的次序要从变更里认回来：
 *
 * - **删除分两头**：通常先删，让出唯一值；有行刚从下面离开的上级放到最后，等那些行到了新位置再删。先删的话 `CASCADE`
 *   会把还没挪走的行一起删掉，`RESTRICT` 会报错。推迟会往上传：里层推迟了，外层也得等。外键是 `SET NULL`、`SET DEFAULT`
 *   的不用等，先删也不丢行。
 * - **新建的上级在前**：同一张表里，被引用的新行排在引用它的写入前面，修改排在它要挪进去的新行后面。跨表的先后由依赖图定。
 * - **先推完一条分支再推下一条**，祖先在前：子分支上的变更建立在祖先之上，远端日志里也要先见到祖先那一段。
 * - **唯一值要等最后才删的那一行让出来**时排不出次序（新书架顶替旧书架的名字：新的等旧的删掉，旧的等书搬走，书等新的
 *   建好），就在变更日志上切一刀，前后两段分开推。只切在本地事务之间：本机走得到的中间状态，远端也走得到，一个事务不会只到
 *   一半。让出与用上在同一个事务里的切不开，由远端报唯一冲突，本机的改动都留着。
 */
import {
  type AiaoRxChange,
  AiaoRxError,
  type EntityMetadata,
  OnDeleteAction,
  uniqueConstraintsOf,
  writesUpdatesBeforeInserts
} from '@aiao/rx';
import { type CompactedPushEntry, compactPushEntries, entryIdOf } from './push-entries.js';
import type { SortActionKind } from './topological-sort.js';

/** 一张表这一轮待推的变更 */
export interface PushTable {
  readonly metadata: EntityMetadata;
  /** 按变更号升序，可以来自几条分支 */
  readonly localChanges: readonly AiaoRxChange[];
}

/** 推送的一步：一步推完再推下一步；步内按依赖图逐表推 */
export interface PushStep<T extends PushTable> {
  /** 逐表的先后：`DELETE` 子在前，`INSERT` 父在前 */
  readonly action: SortActionKind;
  /** 属于第几段；同一行在不同的段里可以各有一条，不能并进一次请求 */
  readonly part: number;
  /** 每张表在这一步要推的条目，已排好次序 */
  readonly entries: ReadonlyMap<T, readonly CompactedPushEntry[]>;
  /**
   * 只有删除步骤、且这一步要删的行里有别的行离开过时才有：条目 → 它离开的上级
   *
   * @remarks
   * 该离开的没有离开（被远端拒绝），它的上级就不能删。里层自己也要删的，同样算离开外层。
   * 离开的那一条可能在同一条分支更早的一段里就推过了，所以这条分支各段的条目都在里面。
   */
  readonly leaves?: Leaves;
}

/** 条目 → 它离开的、也要删的上级 */
export type Leaves = ReadonlyMap<CompactedPushEntry, readonly CompactedPushEntry[]>;

type Row = Readonly<Record<string, unknown>>;
type ChangesByTable<T> = ReadonlyMap<T, readonly AiaoRxChange[]>;
type EntriesByTable<T> = ReadonlyMap<T, readonly CompactedPushEntry[]>;

/** 本侧的一条外键 */
interface Reference {
  /** 被引用的表 */
  readonly parent: string;
  readonly fields: readonly string[];
  /** 被引用的字段，与 `fields` 按位置对应 */
  readonly parentFields: readonly string[];
  /** 删上级时只把外键置空或改成默认值，这一行留着 */
  readonly releases: boolean;
}

const tableKeyOf = ({ namespace, name }: EntityMetadata): string => `${namespace}:${name}`;

const referencesOf = (metadata: EntityMetadata): Reference[] =>
  [
    ...metadata.foreignKeyRelations.map(relation => ({
      parent: `${relation.mappedNamespace ?? metadata.namespace}:${relation.mappedEntity}`,
      fields: [`${relation.name}Id`],
      parentFields: ['id'],
      onDelete: relation.onDelete
    })),
    ...metadata.foreignKeys.map(foreignKey => ({
      parent: `${foreignKey.mappedNamespace ?? metadata.namespace}:${foreignKey.mappedEntity}`,
      fields: foreignKey.properties,
      parentFields: foreignKey.mappedProperties,
      onDelete: foreignKey.onDelete
    }))
  ].map(({ onDelete, ...reference }) => ({
    ...reference,
    releases: onDelete === OnDeleteAction.SET_NULL || onDelete === OnDeleteAction.SET_DEFAULT
  }));

const comparable = (value: unknown): string => (typeof value === 'object' ? JSON.stringify(value) : String(value));

/** 按这几个字段的值分组；值相同的在一组 */
const groupByValues = <E>(
  entries: readonly E[],
  rowOf: (entry: E) => Row,
  fields: readonly string[],
  keyOf: (value: unknown) => string
): ReadonlyMap<string, readonly E[]> =>
  Map.groupBy(entries, entry => {
    const row = rowOf(entry);
    return JSON.stringify(fields.map(field => keyOf(row[field])));
  });

/** 按字段的组合查条目；用到哪个组合才建哪个的索引，查一次是一次查表，不逐行比 */
class ValueIndex<E> {
  readonly #entries: readonly E[];
  readonly #rowOf: (entry: E) => Row;
  readonly #keyOf: (value: unknown) => string;
  readonly #groups = new Map<string, ReadonlyMap<string, readonly E[]>>();

  constructor(entries: readonly E[], rowOf: (entry: E) => Row, keyOf: (value: unknown) => string) {
    this.#entries = entries;
    this.#rowOf = rowOf;
    this.#keyOf = keyOf;
  }

  /** 这几个字段的值与 `values` 逐一相同的条目 */
  find(fields: readonly string[], values: readonly unknown[]): readonly E[] {
    const name = JSON.stringify(fields);
    let groups = this.#groups.get(name);
    if (!groups) {
      groups = groupByValues(this.#entries, this.#rowOf, fields, this.#keyOf);
      this.#groups.set(name, groups);
    }
    return groups.get(JSON.stringify(values.map(this.#keyOf))) ?? [];
  }
}

/** 一张表里的一组条目，按外键找被引用的是哪几条；分段之后一行可以有几条 */
class ReferencedEntries {
  readonly #index: ValueIndex<CompactedPushEntry>;

  constructor(entries: readonly CompactedPushEntry[], rowOf: (entry: CompactedPushEntry) => Row) {
    this.#index = new ValueIndex(entries, entry => ({ ...rowOf(entry), id: entryIdOf(entry) }), comparable);
  }

  /** @param values - 引用方的外键值；只写了其中几列时，按写了的那几列找 */
  find({ fields, parentFields }: Reference, values: Row): readonly CompactedPushEntry[] {
    const known = fields.flatMap((field, index) =>
      values[field] === undefined ? [] : [[parentFields[index], values[field]] as const]
    );
    if (known.length === 0 || known.some(([, value]) => value === null)) return [];
    const byId = known.filter(([field]) => field === 'id');
    const used = byId.length > 0 ? byId : known;
    return this.#index.find(
      used.map(([field]) => field),
      used.map(([, value]) => value)
    );
  }
}

/** 这一行在远端是什么样：各个字段取最早那条变更之前的值 */
const remoteRowOf = (entry: CompactedPushEntry): Row =>
  Object.assign({}, ...entry.sourceChanges.toReversed().map(({ inversePatch }) => inversePatch));

/**
 * 这一行在远端可能还停在哪些旧值上
 *
 * @remarks
 * 逐条变更的旧值都算：中途拉取会改写本机的行，只看最早那条认不准远端停在哪一步。新建的行也算：推过一次、回执丢了的，
 * 本机看着像没推过，远端却已经有了。
 */
const formerValuesOf = ({ sourceChanges }: CompactedPushEntry): Row[] =>
  sourceChanges.flatMap(({ inversePatch }) => (inversePatch ? [inversePatch as Row] : []));

/** 按原来的次序排，要等别人先推的，把那几条提到自己前面；绕成一圈的，圈里不分先后 */
const orderAfter = (
  entries: readonly CompactedPushEntry[],
  waitsFor: (entry: CompactedPushEntry) => readonly CompactedPushEntry[]
): CompactedPushEntry[] => {
  const ordered = new Set<CompactedPushEntry>();
  const opened = new Set<CompactedPushEntry>();
  // 用显式的栈：一条引用链可以有整批那么长
  const stack = entries.toReversed();
  for (let entry = stack.at(-1); entry !== undefined; entry = stack.at(-1)) {
    if (opened.has(entry)) {
      ordered.add(entry);
      stack.pop();
      continue;
    }
    opened.add(entry);
    for (const next of waitsFor(entry).toReversed()) if (!opened.has(next)) stack.push(next);
  }
  return [...ordered];
};

/** 删除：下面的行先删。一批装不下时，先删上级会连带删掉或撞上还没轮到的下级 */
const orderRemovals = (metadata: EntityMetadata, removals: readonly CompactedPushEntry[]): CompactedPushEntry[] => {
  const own = referencesOf(metadata).filter(({ parent, releases }) => !releases && parent === tableKeyOf(metadata));
  if (removals.length < 2 || own.length === 0) return [...removals];
  const rows = new ReferencedEntries(removals, remoteRowOf);
  const children = new Map<CompactedPushEntry, CompactedPushEntry[]>();
  for (const child of removals) {
    for (const parent of own.flatMap(reference => rows.find(reference, remoteRowOf(child)))) {
      const siblings = children.get(parent);
      if (siblings) siblings.push(child);
      else children.set(parent, [child]);
    }
  }
  return orderAfter(removals, entry => children.get(entry) ?? []);
};

/** 写入：修改在新建前面，让出唯一值；要挪进新行下面的修改排到最后 */
const orderWrites = (metadata: EntityMetadata, writes: readonly CompactedPushEntry[]): CompactedPushEntry[] => {
  const { updates = [], inserts = [] } = Object.groupBy(writes, ({ actionKind }) => actionKind);
  const own = referencesOf(metadata).filter(({ parent }) => parent === tableKeyOf(metadata));
  if (inserts.length === 0 || own.length === 0) return [...updates, ...inserts];
  const rows = new ReferencedEntries(inserts, ({ action }) => action.patch as Row);
  const referencedBy = ({ action }: CompactedPushEntry): CompactedPushEntry[] =>
    own.flatMap(reference => rows.find(reference, action.patch as Row));
  const isBound = (entry: CompactedPushEntry): boolean => referencedBy(entry).length > 0;
  return [
    ...updates.filter(entry => !isBound(entry)),
    ...orderAfter(inserts, referencedBy),
    ...updates.filter(isBound)
  ];
};

/** 每个条目 → 它离开的、这些条目里要删的上级；没有离开谁的不在里面 */
const collectLeaves = <T extends PushTable>(entries: EntriesByTable<T>): Leaves => {
  const leaves = new Map<CompactedPushEntry, readonly CompactedPushEntry[]>();
  const removals = new Map<string, ReferencedEntries>();
  for (const [{ metadata }, tableEntries] of entries) {
    const removed = tableEntries.filter(({ actionKind }) => actionKind === 'deletes');
    if (removed.length > 0) removals.set(tableKeyOf(metadata), new ReferencedEntries(removed, remoteRowOf));
  }
  if (removals.size === 0) return leaves;

  const holding = new Map<CompactedPushEntry, readonly Reference[]>();
  for (const [{ metadata }, tableEntries] of entries) {
    const references = referencesOf(metadata).filter(({ parent, releases }) => !releases && removals.has(parent));
    if (references.length > 0) for (const entry of tableEntries) holding.set(entry, references);
  }
  const waiting = [...holding.keys()].filter(({ actionKind }) => actionKind !== 'deletes');
  const seen = new Set(waiting);
  // 边走边加：要最后才删的那一行自己也挂在别人下面，外层跟着等
  for (const entry of waiting) {
    const former = formerValuesOf(entry);
    const parents = (holding.get(entry) ?? []).flatMap(reference =>
      former.flatMap(values => removals.get(reference.parent)!.find(reference, values))
    );
    const left = [...new Set(parents)];
    if (left.length > 0) leaves.set(entry, left);
    for (const parent of left) {
      if (seen.has(parent)) continue;
      seen.add(parent);
      waiting.push(parent);
    }
  }
  return leaves;
};

/** 一条写入要用的唯一值，正被一行待删的占着 */
export interface UniqueClaim {
  readonly write: CompactedPushEntry;
  readonly holder: CompactedPushEntry;
  /** 唯一约束的字段 */
  readonly fields: readonly string[];
  /** 约束的每一列都逐字相同、约束又不带条件：远端必定会撞；否则只是可能 */
  readonly isCertain: boolean;
}

/** 大小写不分：有的唯一索引不区分大小写，宁可多认。转大写而不转小写，词尾的 `ς` 与 `σ` 才认得出是同一个 */
const folded = (value: unknown): string => comparable(value ?? '').toUpperCase();

/**
 * 找出哪些写入要用待删的行还占着的唯一值
 *
 * @param metadata - 这张表
 * @param holders - 还没从远端删掉的行
 * @param writes - 要推的新建与修改
 * @returns 宁可多认：条件唯一索引不看条件，没写到的字段当作可能相同；算不出一行占着什么值的约束（表达式索引、区间排他）不在里面
 */
export const uniqueClaimsOf = (
  metadata: EntityMetadata,
  holders: readonly CompactedPushEntry[],
  writes: readonly CompactedPushEntry[]
): UniqueClaim[] => {
  const rows = new Map(holders.map(holder => [holder, remoteRowOf(holder)]));
  return uniqueConstraintsOf(metadata).flatMap(({ fields, name }) => {
    const index = metadata.indexMap.get(name);
    const countsNull = index?.normalized === true;
    const isEmpty = (value: unknown): boolean => !countsNull && (value === null || value === undefined);
    const occupied = holders.filter(holder => !fields.some(field => isEmpty(rows.get(holder)![field])));
    const taken = new ValueIndex(occupied, holder => rows.get(holder)!, folded);
    return writes.flatMap(write => {
      const patch = write.action.patch as Row;
      const written = fields.filter(field => patch[field] !== undefined);
      if (written.length === 0) return [];
      const found = taken.find(
        written,
        written.map(field => patch[field])
      );
      const isSame = (holder: CompactedPushEntry): boolean =>
        fields.every(field => patch[field] === rows.get(holder)![field]);
      return found.map(holder => ({ write, holder, fields, isCertain: !index?.where && isSame(holder) }));
    });
  });
};

/** 要在这两个变更号之间切：前一个让出唯一值，留在前一段；后一个可能就用上了它，归后一段 */
interface Handover {
  readonly released: number;
  readonly claimed: number;
}

const touches = ({ type, patch }: AiaoRxChange, fields: readonly string[]): boolean =>
  type !== 'UPDATE' || fields.some(field => (patch as Row)[field] !== undefined);

const handoverOf = ({ write, holder, fields }: UniqueClaim): Handover[] => {
  const released = holder.sourceChanges.find(change => touches(change, fields))!.id;
  const claimed = write.sourceChanges.find(change => change.id > released && touches(change, fields))?.id;
  // 让出之后再没写过这几个字段：并不是真的要用它，是上面多认的
  return claimed === undefined ? [] : [{ released, claimed }];
};

/** 算不出一行占着什么值的约束：旧行动过之后，最早写下的那一条就可能要用 */
const opaqueHandoversOf = (
  holders: readonly CompactedPushEntry[],
  writes: readonly CompactedPushEntry[]
): Handover[] => {
  const written = writes
    .flatMap(({ sourceChanges }) => sourceChanges)
    .map(({ id }) => id)
    .sort((left, right) => left - right);
  const released = holders.map(({ sourceChanges }) => sourceChanges[0].id).sort((left, right) => left - right);
  let next = 0;
  return released.flatMap(id => {
    while (next < written.length && written[next] <= id) next += 1;
    return next < written.length ? [{ released: id, claimed: written[next] }] : [];
  });
};

/** 每条变更所在的本地事务从哪个变更号开始；不在事务里的自成一段 */
const transactionStartsOf = (changes: readonly AiaoRxChange[]): ((id: number) => number) => {
  const transactionOf = new Map(changes.map(({ id, transactionId }) => [id, transactionId]));
  const startOf = new Map<string, number>();
  for (const { id, transactionId } of changes) {
    if (transactionId) startOf.set(transactionId, Math.min(id, startOf.get(transactionId) ?? id));
  }
  return id => startOf.get(transactionOf.get(id) ?? '') ?? id;
};

/** 日志上连着的一段：一起压缩、一起推 */
interface Part<T> {
  readonly entries: EntriesByTable<T>;
  /** 要等别的行离开、最后才删的 */
  readonly held: ReadonlySet<CompactedPushEntry>;
}

/**
 * 有写入要用「最后才删」的行占着的唯一值：从哪几个变更号切开
 *
 * @param isPiece - 已经是切下来的一段
 * @returns 递增的变更号，每个都是后一段的开头；不用切，或没有切得开的地方时为空
 *
 * @remarks
 * 只切在事务之间。让出与用上在同一个事务里的切不开，由远端报唯一冲突，本机的改动留着。
 *
 * 通常切在用上之前。切下来的一段还要再切，多半是同一个值接连换手：压缩之后只看得见一头一尾，每次都切在尾巴上，剩下的
 * 就一遍遍从头压缩。这时切在正中间，两头照样分得开。
 */
const cutsOf = <T extends PushTable>(
  changes: ChangesByTable<T>,
  { entries, held }: Part<T>,
  isPiece: boolean
): number[] => {
  if (held.size === 0) return [];
  const handovers = [...entries].flatMap(([{ metadata }, tableEntries]) => {
    const holders = tableEntries.filter(entry => held.has(entry));
    if (holders.length === 0) return [];
    const writes = tableEntries.filter(({ actionKind }) => actionKind !== 'deletes');
    if (writesUpdatesBeforeInserts(metadata)) return opaqueHandoversOf(holders, writes);
    return uniqueClaimsOf(metadata, holders, writes).flatMap(handoverOf);
  });
  if (handovers.length === 0) return [];

  const all = [...changes.values()].flat().sort((left, right) => left.id - right.id);
  const startOf = transactionStartsOf(all);
  const middle = isPiece ? startOf(all[Math.floor(all.length / 2)].id) : 0;
  const cuts: number[] = [];
  for (const { released, claimed } of handovers.sort((left, right) => left.claimed - right.claimed)) {
    const isSeparated = (cuts.at(-1) ?? 0) > released;
    const start = startOf(claimed);
    if (!isSeparated && start > released) cuts.push(middle > released && middle < start ? middle : start);
  }
  return cuts;
};

/**
 * 一段变更推送的几步：先删、写入、最后才删；没有要最后才删的就只有前两步
 *
 * @param part - 第几段
 * @param leaves - 这条分支上谁离开了哪些要删的上级
 * @param left - `leaves` 里的那些上级
 */
const stepsOf = <T extends PushTable>(
  { entries, held }: Part<T>,
  part: number,
  leaves: Leaves,
  left: ReadonlySet<CompactedPushEntry>
): PushStep<T>[] => {
  const removing = (isIncluded: (entry: CompactedPushEntry) => boolean): PushStep<T> => {
    const selected = select(entries, orderRemovals, entry => entry.actionKind === 'deletes' && isIncluded(entry));
    const isLeft = [...selected.values()].some(items => items.some(entry => left.has(entry)));
    return { action: 'DELETE', part, entries: selected, ...(isLeft && { leaves }) };
  };
  const writes = select(entries, orderWrites, ({ actionKind }) => actionKind !== 'deletes');
  return [
    removing(entry => !held.has(entry)),
    { action: 'INSERT', part, entries: writes },
    ...(held.size > 0 ? [removing(entry => held.has(entry))] : [])
  ];
};

const select = <T extends PushTable>(
  entries: EntriesByTable<T>,
  order: typeof orderWrites,
  isIncluded: (entry: CompactedPushEntry) => boolean
): EntriesByTable<T> =>
  new Map([...entries].map(([table, items]) => [table, order(table.metadata, items.filter(isIncluded))]));

/** 几段的条目并在一起，逐表按先后接起来 */
const joinParts = <T extends PushTable>(tables: readonly T[], parts: readonly Part<T>[]): EntriesByTable<T> =>
  new Map(tables.map(table => [table, parts.flatMap(({ entries }) => entries.get(table) ?? [])]));

/** 从这几个变更号切开，按先后交回 */
const cutChanges = <T extends PushTable>(changes: ChangesByTable<T>, cuts: readonly number[]): ChangesByTable<T>[] => {
  const pieces = Array.from({ length: cuts.length + 1 }, () => new Map<T, AiaoRxChange[]>());
  for (const [table, rows] of changes) {
    let piece = 0;
    for (const change of rows) {
      while (piece < cuts.length && change.id >= cuts[piece]) piece += 1;
      const piled = pieces[piece].get(table);
      if (piled) piled.push(change);
      else pieces[piece].set(table, [change]);
    }
  }
  return pieces;
};

/** 一条分支的变更切成几段；通常只有一段，见 {@link cutsOf} */
const splitBranch = <T extends PushTable>(branchId: string, changes: ChangesByTable<T>): Part<T>[] => {
  const parts: Part<T>[] = [];
  const waiting = [changes];
  for (let rest = waiting.pop(); rest !== undefined; rest = waiting.pop()) {
    const entries = new Map([...rest].map(([table, rows]) => [table, compactPushEntries(branchId, rows)]));
    const part = { entries, held: new Set([...collectLeaves(entries).values()].flat()) };
    const cuts = cutsOf(rest, part, rest !== changes);
    // 切开之后各段要重新看：压缩的范围小了，原来抵消掉的会露出来
    if (cuts.length > 0) waiting.push(...cutChanges(rest, cuts).reverse());
    else if ([...entries.values()].some(({ length }) => length > 0)) parts.push(part);
  }
  return parts;
};

/**
 * 把几张表的待推变更排成依次推送的几步
 *
 * @param tables - 这一轮一起推的表；次序看的是它们之间的外键，没有一起推的表认不出来
 * @param branchIds - 变更所在的全部分支，祖先在后
 * @returns 依次推送的步骤；压缩之后什么都不剩时为空
 *
 * @remarks
 * 按变更**自己的**分支分开压缩、各推各的分支，不能并在一起：远端只在目标为 `main` 时写业务表，其余分支只写日志；而 `main` 的
 * 配对校验要求每条 `main` 变更都有对应的业务写入（RX002 `unpaired_change`）。以子分支为目标会丢掉 `main` 的业务写入，
 * 以 `main` 为目标又会把子分支的改动写进 `main`。同一行在两条分支上的变更因此各成一条。
 */
export function arrangePushSteps<T extends PushTable>(
  tables: readonly T[],
  branchIds: readonly string[]
): PushStep<T>[] {
  // 查询按分支过滤，别的分支的行进不来；走到这里说明查询与本函数的约定被打破
  const known = new Set(branchIds);
  const stray = tables.flatMap(({ localChanges }) => localChanges).find(change => !known.has(change.branchId!));
  if (stray) throw new AiaoRxError(`Internal error: unpushed change ${stray.id} is on branch ${stray.branchId}`);
  let count = 0;
  return branchIds.toReversed().flatMap(branchId => {
    const changes = new Map(
      tables.map(table => [table, table.localChanges.filter(change => change.branchId === branchId)])
    );
    const parts = splitBranch(branchId, changes);
    const leaves = collectLeaves(joinParts(tables, parts));
    const left = new Set([...leaves.values()].flat());
    return parts.flatMap(part => stepsOf(part, count++, leaves, left));
  });
}
