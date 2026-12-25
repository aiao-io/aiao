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
 *   建好），就在变更日志上切一刀，前后两段分开推。本机走得到的中间状态，远端也走得到。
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
  /** 每张表在这一步要推的条目，已排好次序 */
  readonly entries: ReadonlyMap<T, readonly CompactedPushEntry[]>;
  /**
   * 只有删除步骤、且这一步要删的行里有别的行离开过时才有：条目 → 它离开的上级
   *
   * @remarks
   * 该离开的没有离开（被远端拒绝），它的上级就不能删。里层自己也要删的，同样算离开外层。
   * 离开的那一条可能在同一条分支更早的一段里就推过了，所以前几段的条目也在里面。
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

/** 一张表里的一组条目，按外键找被引用的是哪几条 */
class ReferencedEntries {
  readonly #byId: ReadonlyMap<string, CompactedPushEntry>;
  readonly #rows: ReadonlyArray<readonly [CompactedPushEntry, Row]>;

  constructor(entries: readonly CompactedPushEntry[], rowOf: (entry: CompactedPushEntry) => Row) {
    this.#byId = new Map(entries.map(entry => [entryIdOf(entry), entry]));
    this.#rows = entries.map(entry => [entry, rowOf(entry)]);
  }

  /** @param values - 引用方的外键值；只写了其中几列时，按写了的那几列找 */
  find({ fields, parentFields }: Reference, values: Row): CompactedPushEntry[] {
    const known = fields.flatMap((field, index) =>
      values[field] === undefined ? [] : [[parentFields[index], values[field]] as const]
    );
    if (known.length === 0 || known.some(([, value]) => value === null)) return [];
    const id = known.find(([field]) => field === 'id');
    if (id) {
      const entry = this.#byId.get(comparable(id[1]));
      return entry ? [entry] : [];
    }
    return this.#rows
      .filter(([, row]) => known.every(([field, value]) => comparable(row[field]) === comparable(value)))
      .map(([entry]) => entry);
  }
}

/** 这一行在远端是什么样：各个字段取最早那条变更之前的值 */
const remoteRowOf = (entry: CompactedPushEntry): Row =>
  Object.assign({}, ...entry.sourceChanges.toReversed().map(({ inversePatch }) => inversePatch));

/**
 * 这一行在远端可能还停在哪些旧值上
 *
 * @remarks
 * 逐条变更的旧值都算：中途拉取会改写本机的行，只看最早那条认不准远端停在哪一步。远端从没见过的新行没有旧值。
 */
const formerValuesOf = ({ actionKind, action, sourceChanges }: CompactedPushEntry): Row[] => {
  if (actionKind === 'inserts' && !action.inversePatch) return [];
  return sourceChanges.flatMap(({ inversePatch }) => (inversePatch ? [inversePatch as Row] : []));
};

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
  /** 唯一约束的字段；约束算不出一行占着什么值（表达式索引、区间排他）时为空 */
  readonly fields: readonly string[];
}

/** 大小写不分：有的唯一索引不区分大小写，宁可多认。转大写而不转小写，词尾的 `ς` 与 `σ` 才认得出是同一个 */
const folded = (value: unknown): string => comparable(value ?? '').toUpperCase();

/**
 * 找出哪些写入要用待删的行还占着的唯一值
 *
 * @param metadata - 这张表
 * @param holders - 还没从远端删掉的行
 * @param writes - 要推的新建与修改
 * @returns 宁可多认：条件唯一索引不看条件，没写到的字段当作可能相同
 */
export const uniqueClaimsOf = (
  metadata: EntityMetadata,
  holders: readonly CompactedPushEntry[],
  writes: readonly CompactedPushEntry[]
): UniqueClaim[] => {
  if (writesUpdatesBeforeInserts(metadata)) {
    return holders.flatMap(holder => writes.map(write => ({ write, holder, fields: [] })));
  }
  const rows = new Map(holders.map(holder => [holder, remoteRowOf(holder)]));
  return uniqueConstraintsOf(metadata).flatMap(({ fields, name }) => {
    const countsNull = metadata.indexMap.get(name)?.normalized === true;
    const isEmpty = (value: unknown): boolean => !countsNull && (value === null || value === undefined);
    const occupied = holders.filter(holder => !fields.some(field => isEmpty(rows.get(holder)![field])));
    const byValue = new Map(
      fields.map(field => [field, Map.groupBy(occupied, holder => folded(rows.get(holder)![field]))])
    );
    return writes.flatMap(write => {
      const patch = write.action.patch as Row;
      const written = fields.filter(field => patch[field] !== undefined);
      if (written.length === 0) return [];
      return (byValue.get(written[0])!.get(folded(patch[written[0]])) ?? [])
        .filter(holder => written.every(field => folded(patch[field]) === folded(rows.get(holder)![field])))
        .map(holder => ({ write, holder, fields }));
    });
  });
};

const touches = ({ type, patch }: AiaoRxChange, fields: readonly string[]): boolean =>
  type !== 'UPDATE' || fields.length === 0 || fields.some(field => (patch as Row)[field] !== undefined);

/** 在这两个变更号之间切：前一个让出唯一值，留在前一段；后一个可能就用上了它，归后一段 */
interface Handover {
  readonly released: number;
  readonly claimed: number;
}

const handoverOf = ({ write, holder, fields }: UniqueClaim): Handover[] => {
  const released = holder.sourceChanges.find(change => touches(change, fields))!.id;
  const claimed = write.sourceChanges.find(change => change.id > released && touches(change, fields))?.id;
  // 让出之后再没写过这几个字段：并不是真的要用它，是上面多认的
  return claimed === undefined ? [] : [{ released, claimed }];
};

/** `from` 起、`cut` 之前的变更，有没有引用 `cut` 及之后才新建的行：事务里外键到提交才检查，可以先引用、后新建 */
const refersAcross = <T extends PushTable>(changes: ChangesByTable<T>, from: number, cut: number): boolean => {
  const created = new Map(
    [...changes].map(([{ metadata }, rows]) => {
      const later = rows.filter(({ type, id }) => type === 'INSERT' && id >= cut);
      return [tableKeyOf(metadata), new Set(later.map(({ entityId }) => String(entityId)))];
    })
  );
  return [...changes].some(([{ metadata }, rows]) => {
    const references = referencesOf(metadata).filter(({ parent }) => (created.get(parent)?.size ?? 0) > 0);
    const earlier = rows.filter(({ id }) => id >= from && id < cut);
    return earlier.some(({ patch }) =>
      references.some(({ parent, fields, parentFields }) => {
        const values = patch as Row | null;
        const idField = fields[parentFields.indexOf('id')];
        // 引用的不是主键：认不出是哪一行，写了就当是
        if (idField === undefined) return fields.some(field => values?.[field] != null);
        return created.get(parent)!.has(String(values?.[idField]));
      })
    );
  });
};

/**
 * 有写入要用「最后才删」的行占着的唯一值：从哪个变更号切开
 *
 * @returns 这个变更号及之后的归后一段；不用切，或没有切得开的地方时为 `undefined`
 *
 * @remarks
 * 切在事务之间：一个事务里的几行可以互相引用，拆开推会引用到还没推的行。让出与用上在同一个事务里时，只能切在事务中间，
 * 前一段引用了后一段才新建的行就不切，由远端报唯一冲突，本机的修改留着。
 */
const cutOf = <T extends PushTable>(
  changes: ChangesByTable<T>,
  entries: EntriesByTable<T>,
  held: ReadonlySet<CompactedPushEntry>
): number | undefined => {
  if (held.size === 0) return undefined;
  const claims = [...entries].flatMap(([{ metadata }, tableEntries]) => {
    const holders = tableEntries.filter(entry => held.has(entry));
    if (holders.length === 0) return [];
    return uniqueClaimsOf(
      metadata,
      holders,
      tableEntries.filter(({ actionKind }) => actionKind !== 'deletes')
    );
  });
  if (claims.length === 0) return undefined;

  const all = [...changes.values()].flat();
  const transactionOf = new Map(all.map(({ id, transactionId }) => [id, transactionId]));
  const startOf = new Map<string, number>();
  for (const { id, transactionId } of all) {
    if (transactionId) startOf.set(transactionId, Math.min(id, startOf.get(transactionId) ?? id));
  }
  const handovers = claims.flatMap(handoverOf).sort((left, right) => left.claimed - right.claimed);
  for (const { released, claimed } of handovers) {
    const start = startOf.get(transactionOf.get(claimed) ?? '') ?? claimed;
    if (start > released) return start;
    if (!refersAcross(changes, start, claimed)) return claimed;
  }
  return undefined;
};

/** 日志上连着的一段：一起压缩、一起推 */
interface Part<T> {
  readonly entries: EntriesByTable<T>;
  /** 要等别的行离开、最后才删的 */
  readonly held: ReadonlySet<CompactedPushEntry>;
}

/**
 * 一段变更推送的几步：先删、写入、最后才删；没有要最后才删的就只有前两步
 *
 * @param leaves - 到这一段为止，谁离开了哪些要删的上级
 */
const stepsOf = <T extends PushTable>({ entries, held }: Part<T>, leaves: Leaves): PushStep<T>[] => {
  const left = new Set([...leaves.values()].flat());
  const removing = (isIncluded: (entry: CompactedPushEntry) => boolean): PushStep<T> => {
    const selected = select(entries, orderRemovals, entry => entry.actionKind === 'deletes' && isIncluded(entry));
    const isLeft = [...selected.values()].some(items => items.some(entry => left.has(entry)));
    return { action: 'DELETE', entries: selected, ...(isLeft && { leaves }) };
  };
  return [
    removing(entry => !held.has(entry)),
    { action: 'INSERT', entries: select(entries, orderWrites, ({ actionKind }) => actionKind !== 'deletes') },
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
const joinParts = <T extends PushTable>(parts: readonly Part<T>[]): EntriesByTable<T> =>
  new Map([...parts[0].entries.keys()].map(table => [table, parts.flatMap(({ entries }) => entries.get(table) ?? [])]));

const mapChanges = <T extends PushTable>(
  changes: ChangesByTable<T>,
  isIncluded: (change: AiaoRxChange) => boolean
): ChangesByTable<T> => new Map([...changes].map(([table, rows]) => [table, rows.filter(isIncluded)]));

/** 一条分支的变更切成几段；通常只有一段，见 {@link cutOf} */
const splitBranch = <T extends PushTable>(branchId: string, changes: ChangesByTable<T>): Part<T>[] => {
  const parts: Part<T>[] = [];
  const waiting = [changes];
  for (let part = waiting.pop(); part !== undefined; part = waiting.pop()) {
    const entries = new Map([...part].map(([table, rows]) => [table, compactPushEntries(branchId, rows)]));
    const held = new Set([...collectLeaves(entries).values()].flat());
    const cut = cutOf(part, entries, held);
    if (cut === undefined) {
      if ([...entries.values()].some(({ length }) => length > 0)) parts.push({ entries, held });
      continue;
    }
    waiting.push(
      mapChanges(part, ({ id }) => id >= cut),
      mapChanges(part, ({ id }) => id < cut)
    );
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
  const stray = tables
    .flatMap(({ localChanges }) => localChanges)
    .find(change => !branchIds.includes(change.branchId!));
  if (stray) throw new AiaoRxError(`Internal error: unpushed change ${stray.id} is on branch ${stray.branchId}`);
  return branchIds.toReversed().flatMap(branchId => {
    const changes = new Map(
      tables.map(table => [table, table.localChanges.filter(change => change.branchId === branchId)])
    );
    const parts = splitBranch(branchId, changes);
    return parts.flatMap((part, index) => stepsOf(part, collectLeaves(joinParts(parts.slice(0, index + 1)))));
  });
}
