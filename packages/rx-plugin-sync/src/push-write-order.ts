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
 * - **唯一值先让出后用上**：一次请求里让出的写入排在前面。
 * - **排不出次序时在变更日志上切一刀**，前后两段分开推。两种：要用的值得等最后才删的那一行让出来（新书架顶替旧书架的名字：
 *   新的等旧的删掉，旧的等书搬走，书等新的建好）；写入之间绕成一圈（两本书经临时名互换名字）。只切在本地事务之间：本机走得到
 *   的中间状态，远端也走得到，一个事务不会只到一半。让出与用上在同一个事务里的，整个事务归前一段或后一段；还不行，就由远端报
 *   唯一冲突，本机的改动都留着。
 * - **切开时，拉取时补记的行跟着用得着它的那一条走**：别人删掉、本机留着的文件夹重新建，编号在最后，放在里面的东西早就在前一段
 *   推了。先推放在里面的，远端拒绝它，本机跟着删掉。
 * - **两样冲突时外键优先**：外键次序错了，远端拒绝下级，本机跟着删掉；唯一值次序错了，只是停下。
 *
 * 有没有分区（`rx_bucket`）、按不按条件同步，次序都一样。
 */
import {
  type AiaoRxChange,
  AiaoRxError,
  type EntityMetadata,
  OnDeleteAction,
  writesUpdatesBeforeInserts
} from '@aiao/rx';
import { isRestated } from './pending-merge.js';
import { type CompactedPushEntry, compactPushEntries, entryIdOf } from './push-entries.js';
import { type Row, rowBefore, type UniqueHandover, UniqueValues } from './push-unique-values.js';
import type { SortActionKind } from './topological-sort.js';

/** 一张表这一轮待推的变更 */
export interface PushTable {
  readonly metadata: EntityMetadata;
  /** 按变更号升序，可以来自几条分支 */
  readonly localChanges: readonly AiaoRxChange[];
  /** 行 id → 本机现在的行；只有日志里看不全唯一值的那几行，见 `rowsToRead` */
  readonly currentRows?: ReadonlyMap<string, Row>;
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

type ChangesByTable<T> = ReadonlyMap<T, readonly AiaoRxChange[]>;
type EntriesByTable<T> = ReadonlyMap<T, readonly CompactedPushEntry[]>;

/** 本侧的一条外键 */
interface Reference {
  /** 被引用的表 */
  readonly parent: string;
  readonly fields: readonly string[];
  /** 被引用的字段，与 `fields` 按位置对应 */
  readonly parentFields: readonly string[];
  /** 删上级时只把这一列外键置空或改成默认值，别的都不动。几列的外键不算：共用的那一列（租户）会一起被改掉 */
  readonly releases: boolean;
  /** 删上级时连这一行一起删 */
  readonly cascades: boolean;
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
    releases:
      reference.fields.length === 1 &&
      (onDelete === OnDeleteAction.SET_NULL || onDelete === OnDeleteAction.SET_DEFAULT),
    cascades: onDelete === OnDeleteAction.CASCADE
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
const remoteRowOf = ({ sourceChanges }: CompactedPushEntry): Row => rowBefore(sourceChanges);

/**
 * 这一行在远端可能还停在哪些旧值上
 *
 * @remarks
 * 逐条变更的旧值都算：中途拉取会改写本机的行，只看最早那条认不准远端停在哪一步。新建的行也算：推过一次、回执丢了的，
 * 本机看着像没推过，远端却已经有了。
 */
const formerValuesOf = ({ sourceChanges }: CompactedPushEntry): Row[] =>
  sourceChanges.flatMap(({ inversePatch }) => (inversePatch ? [inversePatch as Row] : []));

/** 条目 → 要排在它前面的几条；不用等谁的不在里面 */
type Waits = ReadonlyMap<CompactedPushEntry, readonly CompactedPushEntry[]>;

const joinWaits = (...all: readonly Waits[]): Waits => {
  const joined = new Map<CompactedPushEntry, CompactedPushEntry[]>();
  for (const [entry, waits] of all.flatMap(each => [...each])) {
    const known = joined.get(entry);
    if (!known) joined.set(entry, [...waits]);
    else for (const next of waits) known.push(next);
  }
  return joined;
};

/** 按原来的次序排，要等别人先推的，把那几条提到自己前面；绕成一圈的，圈里不分先后 */
const orderAfter = (entries: readonly CompactedPushEntry[], waits: Waits): CompactedPushEntry[] => {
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
    for (const next of (waits.get(entry) ?? []).toReversed()) if (!opened.has(next)) stack.push(next);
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
  return orderAfter(removals, children);
};

/** 新建的行，本机没有它更早的样子：远端多半也没有 */
const isNewRow = ({ actionKind, sourceChanges }: CompactedPushEntry): boolean =>
  actionKind === 'inserts' && sourceChanges[0].type === 'INSERT';

/** 删掉之后用原来的 id 重建的行：同样整行写下，远端原来就有它 */
const isRebuiltRow = ({ actionKind, sourceChanges }: CompactedPushEntry): boolean =>
  actionKind === 'inserts' && sourceChanges[0].type !== 'INSERT';

/**
 * 每条写入 → 它引用的、这些表里整行写下的行
 *
 * @param isTarget - 只看引用了这些行的
 */
const collectReferences = (
  tables: readonly (readonly [EntityMetadata, readonly CompactedPushEntry[]])[],
  isTarget: (entry: CompactedPushEntry) => boolean = ({ actionKind }) => actionKind === 'inserts'
): Waits => {
  const waits = new Map<CompactedPushEntry, readonly CompactedPushEntry[]>();
  const patchOf = ({ action }: CompactedPushEntry): Row => action.patch as Row;
  const created = new Map<string, ReferencedEntries>();
  for (const [metadata, entries] of tables) {
    const targets = entries.filter(isTarget);
    if (targets.length > 0) created.set(tableKeyOf(metadata), new ReferencedEntries(targets, patchOf));
  }
  for (const [metadata, entries] of tables) {
    const references = referencesOf(metadata).filter(({ parent }) => created.has(parent));
    if (references.length === 0) continue;
    for (const entry of entries.filter(({ actionKind }) => actionKind !== 'deletes')) {
      const found = references.flatMap(reference => created.get(reference.parent)!.find(reference, patchOf(entry)));
      if (found.length > 0) waits.set(entry, found);
    }
  }
  return waits;
};

/**
 * 写入：修改在新建前面，要挪进新行下面的修改紧跟着那一行；唯一值先让出、后用上
 *
 * @param handed - 每条写入 → 占着它要的唯一值、这一段里会让出来的写入
 *
 * @remarks
 * 外键的先后是硬的：下级排到上级前面，远端就拒绝它，本机跟着删掉。唯一值的先后是软的，撞上了只是停下。两样绕成一圈、
 * 又没切开的，圈里只看外键。
 */
const orderWrites = (
  metadata: EntityMetadata,
  writes: readonly CompactedPushEntry[],
  handed: Waits
): CompactedPushEntry[] => {
  const { updates = [], inserts = [] } = Object.groupBy(writes, ({ actionKind }) => actionKind);
  const references = collectReferences([[metadata, writes]]);
  const { bound = [], free = [] } = Object.groupBy(updates, entry => (references.has(entry) ? 'bound' : 'free'));
  const waits = new Map(writes.flatMap(entry => (handed.has(entry) ? [[entry, handed.get(entry)!]] : [])));
  const circles = circlesOf(waits.size === 0 ? waits : joinWaits(references, waits));
  for (const [entry, holders] of waits) {
    waits.set(
      entry,
      holders.filter(holder => circles.get(holder) !== circles.get(entry))
    );
  }
  return orderAfter([...free, ...bound, ...inserts], joinWaits(references, waits));
};

/**
 * 每个条目 → 它离开的、这些条目里要删的上级；没有离开谁的不在里面
 *
 * @param isRewriteFree - 整行重写的那几行不用等它们离开，见 {@link heldOf}
 */
const collectLeaves = <T extends PushTable>(entries: EntriesByTable<T>, isRewriteFree = false): Leaves => {
  const leaves = new Map<CompactedPushEntry, readonly CompactedPushEntry[]>();
  const leavable = new Map<string, ReferencedEntries>();
  for (const [{ metadata }, tableEntries] of entries) {
    const left = tableEntries.filter(
      ({ actionKind }) => actionKind === 'deletes' || (isRewriteFree && actionKind === 'inserts')
    );
    if (left.length > 0) leavable.set(tableKeyOf(metadata), new ReferencedEntries(left, remoteRowOf));
  }
  if (leavable.size === 0) return leaves;

  const holding = new Map<CompactedPushEntry, readonly Reference[]>();
  for (const [{ metadata }, tableEntries] of entries) {
    const references = referencesOf(metadata).filter(({ parent, releases }) => !releases && leavable.has(parent));
    if (references.length > 0) for (const entry of tableEntries) holding.set(entry, references);
  }
  const isFree = ({ actionKind, sourceChanges }: CompactedPushEntry, { cascades }: Reference): boolean =>
    isRewriteFree && actionKind === 'inserts' && (cascades || sourceChanges[0].type === 'INSERT');
  const waiting = [...holding.keys()].filter(({ actionKind }) => actionKind !== 'deletes');
  const passed = new Set<CompactedPushEntry>();
  // 边走边加：别的行离开过的那一行自己也挂在别人下面，外层跟着等
  for (const entry of waiting) {
    const former = formerValuesOf(entry);
    const references = (holding.get(entry) ?? []).filter(reference => passed.has(entry) || !isFree(entry, reference));
    const parents = references.flatMap(reference =>
      former.flatMap(values => leavable.get(reference.parent)!.find(reference, values))
    );
    const left = [...new Set(parents)].filter(parent => parent !== entry);
    if (left.length > 0) leaves.set(entry, left);
    for (const parent of left) {
      if (passed.has(parent)) continue;
      passed.add(parent);
      waiting.push(parent);
    }
  }
  return leaves;
};

/** 有行离开、要最后才删的 */
const heldOf = <T extends PushTable>(
  entries: EntriesByTable<T>,
  isRewriteFree = false
): ReadonlySet<CompactedPushEntry> =>
  new Set(
    [...collectLeaves(entries, isRewriteFree).values()].flat().filter(({ actionKind }) => actionKind === 'deletes')
  );

/** 要在这两个变更号之间切：前一个让出唯一值，留在前一段；后一个用上了它，归后一段 */
type Interval = Pick<UniqueHandover, 'released' | 'claimed'>;

/**
 * 算不出一行占着什么值的约束：旧行动过之后写下的都可能要用，取第一条切得开的
 *
 * @param holders - 要最后才删的，和删掉之后用原来的 id 重建的
 * @param startOf - 变更所在的事务从哪个变更号开始
 */
const opaqueIntervalsOf = (
  holders: readonly CompactedPushEntry[],
  writes: readonly CompactedPushEntry[],
  startOf: (id: number) => number
): Interval[] => {
  const written = writes
    .flatMap(entry => entry.sourceChanges.map(({ id }) => ({ id, start: startOf(id), entry })))
    .sort((left, right) => left.id - right.id);
  const released = holders
    .map(holder => ({ holder, id: holder.sourceChanges[0].id }))
    .sort((left, right) => left.id - right.id);
  let next = 0;
  return released.flatMap(({ holder, id }) => {
    while (next < written.length && written[next].start <= id) next += 1;
    let claimed = next;
    while (written[claimed]?.entry === holder) claimed += 1;
    return claimed < written.length ? [{ released: id, claimed: written[claimed].id }] : [];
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
  /** 这一段里的唯一值换手 */
  readonly handovers: readonly UniqueHandover[];
}

/** 写入之间的换手：用上的那一条 → 让出的那几条 */
const waitsBetweenWrites = (handovers: readonly UniqueHandover[]): Waits => {
  const waits = new Map<CompactedPushEntry, CompactedPushEntry[]>();
  for (const { holder, claimant } of handovers) {
    if (holder.actionKind === 'deletes') continue;
    const known = waits.get(claimant);
    if (known) known.push(holder);
    else waits.set(claimant, [holder]);
  }
  return waits;
};

/**
 * 互相等着的写入分成几圈
 *
 * @returns 条目 → 它在哪一圈；同一圈的编号相同，不在圈里的各有各的编号
 *
 * @remarks
 * 两遍深度优先：先沿「等谁」走一遍，记下完成的次序；再从最后完成的开始反着走，走得到的就在同一圈。
 */
const circlesOf = (waits: Waits): ReadonlyMap<CompactedPushEntry, number> => {
  const awaited = new Map<CompactedPushEntry, CompactedPushEntry[]>();
  for (const [entry, holders] of waits) {
    for (const holder of holders) {
      const known = awaited.get(holder);
      if (known) known.push(entry);
      else awaited.set(holder, [entry]);
    }
  }
  const circles = new Map<CompactedPushEntry, number>();
  const finished = orderAfter([...new Set([...waits.keys(), ...awaited.keys()])], waits);
  for (const [circle, start] of finished.toReversed().entries()) {
    const reached = circles.has(start) ? [] : [start];
    for (const entry of reached) {
      if (circles.has(entry)) continue;
      circles.set(entry, circle);
      // 逐个加：一个上级下面可以有十几万行，展开成参数会撑破调用栈
      for (const next of awaited.get(entry) ?? []) reached.push(next);
    }
  }
  return circles;
};

/**
 * 按次序推不完、要在日志上切开的换手；一组切一刀就够
 *
 * @remarks
 * 两种：要用的值占在「最后才删」的行身上，每一处都要切；写入之间绕成一圈（新行要旧行的名字，旧行又要挪到新行下面），
 * 一圈一次切一处，切完再看。
 */
const deadlocksOf = <T extends PushTable>(
  { entries, held, handovers }: Part<T>,
  startOf: (id: number) => number,
  isTarget?: (entry: CompactedPushEntry) => boolean
): Interval[][] => {
  const waits = waitsBetweenWrites(handovers);
  const tables = [...entries].map(([{ metadata }, items]) => [metadata, items] as const);
  const circles = circlesOf(waits.size === 0 ? waits : joinWaits(waits, collectReferences(tables, isTarget)));
  const isCircular = ({ holder, claimant }: UniqueHandover): boolean =>
    holder.actionKind !== 'deletes' && circles.get(holder) === circles.get(claimant);
  const opaque = tables.flatMap(([metadata, items]) => {
    if (!writesUpdatesBeforeInserts(metadata)) return [];
    const holders = items.filter(entry => held.has(entry) || isRebuiltRow(entry));
    const writes = items.filter(({ actionKind }) => actionKind !== 'deletes');
    return opaqueIntervalsOf(holders, writes, startOf);
  });
  return [
    ...[...handovers.filter(({ holder }) => held.has(holder)), ...opaque].map(interval => [interval]),
    ...Map.groupBy(handovers.filter(isCircular), ({ holder }) => circles.get(holder)).values()
  ];
};

/** 切下的一刀落在这两个变更号之间：`released` 归前一段，`start` 起归后一段 */
interface Cut {
  readonly released: number;
  readonly start: number;
}

/** 一段日志里的全部变更，按变更号升序，和它们所在的事务；补记的算在哪里见 {@link placeRestated} */
interface Log {
  readonly all: readonly AiaoRxChange[];
  readonly startOf: (id: number) => number;
}

/**
 * 切在让出与用上之间
 *
 * @param target - 尽量靠近哪个变更号切
 *
 * @remarks
 * 通常切在用上之前。切下来的一段还要再切，多半是同一个值接连换手：压缩之后只看得见一头一尾，每次都切在尾巴上，剩下的
 * 就一遍遍从头压缩。这时尽量往正中间切，两头照样分得开。
 */
const cutBetween = ({ startOf }: Log, target: number, intervals: readonly Interval[]): Cut[] =>
  intervals
    .map(({ released, claimed }) => ({ released, start: startOf(claimed) }))
    .filter(({ released, start }) => start > released)
    .map(({ released, start }) => ({ released, start: target > released && target < start ? target : start }))
    .sort((left, right) => Math.abs(left.start - target) - Math.abs(right.start - target))
    .slice(0, 1);

/** 每个事务的开头 → 它之后第一个新开始的事务从哪个变更号开始；后面没有了的不在里面 */
const nextStartsOf = ({ all, startOf }: Log): ReadonlyMap<number, number> => {
  const starts = [...new Set(all.map(({ id }) => startOf(id)))].sort((left, right) => left - right);
  return new Map(starts.slice(1).map((next, index) => [starts[index], next]));
};

/** 让出与用上在同一个事务里：整个事务归后一段；它前面没有别的变更时归前一段，后面也没有就切不了 */
const cutBeside = (
  { all, startOf }: Log,
  nextStarts: ReadonlyMap<number, number>,
  [{ claimed }]: readonly Interval[]
): Cut[] => {
  const start = startOf(claimed);
  if (start > startOf(all[0].id)) return [{ released: start - 1, start }];
  const next = nextStarts.get(start);
  return next === undefined ? [] : [{ released: claimed, start: next }];
};

/**
 * 从哪几个变更号切开
 *
 * @param deadlocks - 要切开的几组换手
 * @param cutOne - 一组怎么切；切不了的交回空
 * @returns 递增的变更号，每个都是后一段的开头；没有切得开的地方时为空
 */
const cutsOf = (
  deadlocks: readonly Interval[][],
  cutOne: (intervals: readonly Interval[]) => readonly Cut[]
): number[] => {
  const cuts: number[] = [];
  for (const { released, start } of deadlocks.flatMap(cutOne).sort((left, right) => left.start - right.start)) {
    if ((cuts.at(-1) ?? 0) <= released) cuts.push(start);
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
  { entries, held, handovers }: Part<T>,
  part: number,
  leaves: Leaves,
  left: ReadonlySet<CompactedPushEntry>
): PushStep<T>[] => {
  const removing = (isIncluded: (entry: CompactedPushEntry) => boolean): PushStep<T> => {
    const selected = select(entries, orderRemovals, entry => entry.actionKind === 'deletes' && isIncluded(entry));
    const isLeft = [...selected.values()].some(items => items.some(entry => left.has(entry)));
    return { action: 'DELETE', part, entries: selected, ...(isLeft && { leaves }) };
  };
  const handed = waitsBetweenWrites(handovers);
  const writes = select(
    entries,
    (metadata, items) => orderWrites(metadata, items, handed),
    ({ actionKind }) => actionKind !== 'deletes'
  );
  return [
    removing(entry => !held.has(entry)),
    { action: 'INSERT', part, entries: writes },
    ...(held.size > 0 ? [removing(entry => held.has(entry))] : [])
  ];
};

const select = <T extends PushTable>(
  entries: EntriesByTable<T>,
  order: typeof orderRemovals,
  isIncluded: (entry: CompactedPushEntry) => boolean
): EntriesByTable<T> =>
  new Map([...entries].map(([table, items]) => [table, order(table.metadata, items.filter(isIncluded))]));

/** 几段的条目并在一起，逐表按先后接起来 */
const joinParts = <T extends PushTable>(tables: readonly T[], parts: readonly Part<T>[]): EntriesByTable<T> =>
  new Map(tables.map(table => [table, parts.flatMap(({ entries }) => entries.get(table) ?? [])]));

/** 从这几个变更号切开，按先后交回；一个事务不拆开 */
const cutChanges = <T extends PushTable>(
  changes: ChangesByTable<T>,
  cuts: readonly number[],
  startOf: Log['startOf']
): ChangesByTable<T>[] => {
  const pieces = Array.from({ length: cuts.length + 1 }, () => new Map<T, AiaoRxChange[]>());
  for (const [table, rows] of changes) {
    let piece = 0;
    for (const change of rows) {
      const start = startOf(change.id);
      // 补记的算在前面，不挨着上一条
      if (piece > 0 && start < cuts[piece - 1]) piece = 0;
      while (piece < cuts.length && start >= cuts[piece]) piece += 1;
      const piled = pieces[piece].get(table);
      if (piled) piled.push(change);
      else pieces[piece].set(table, [change]);
    }
  }
  return pieces;
};

/**
 * 推不完时，整行重写的行不等它们离开，先删它们原来的上级；这样也不见得推得完的，照旧等着
 *
 * @remarks
 * 在一个事务里删掉上级、用原来的 id 重建下级，又有别的行接手上级的名字，就是这样。先删上级，远端把下级一起删掉，随后
 * 整行写回来，一个字段不少；平时仍然等着，下级万一被拒，它和上级都还在。`RESTRICT` 的不行，下级在，上级就删不掉；
 * 从没推送过的例外，远端没有它。
 *
 * 要用的值占在重建的那一行身上时也这样：它跟着上级一起删掉，值就让出来了。
 */
const releaseHeld = <T extends PushTable>(part: Part<T>, startOf: Log['startOf']): Part<T> => {
  const blocked = deadlocksOf(part, startOf).length;
  if (blocked === 0) return part;
  const released = { ...part, held: heldOf(part.entries, true) };
  const isFreed = part.handovers.some(({ holder }) => isRebuiltRow(holder));
  return isFreed || deadlocksOf(released, startOf).length < blocked ? released : part;
};

/**
 * 一段推不推得完，推不完就切在哪里
 *
 * @param target - 尽量靠近哪个变更号切；不给就切在用上之前
 * @returns 收下这一段时怎么推，和要切开的几个变更号；`cuts` 为空就是收下
 *
 * @remarks
 * 只切在事务之间，一个事务不拆开。依次试：整行重写的不等它们离开（{@link releaseHeld}）；切在让出与用上之间；让出与用上在
 * 同一个事务里的，把整个事务放进后一段或前一段，谁离开、谁挪过去可能是另一个事务里的事。最后这一种只在真有新行夹在圈里时
 * 才切：引用的行远端原来就有，次序不对也写得进去，切开反而多出一次先删后建。都不行的由远端报唯一冲突，本机的改动留着。
 */
const settlePart = <T extends PushTable>(
  strict: Part<T>,
  log: Log,
  target: number
): { readonly part: Part<T>; readonly cuts: readonly number[] } => {
  const isOpaque = [...strict.entries.keys()].some(({ metadata }) => writesUpdatesBeforeInserts(metadata));
  if (strict.handovers.length === 0 && !isOpaque) return { part: strict, cuts: [] };
  const part = releaseHeld(strict, log.startOf);
  const between = cutsOf(deadlocksOf(part, log.startOf), intervals => cutBetween(log, target, intervals));
  if (between.length > 0) return { part, cuts: between };
  const nextStarts = nextStartsOf(log);
  const beside = cutsOf(deadlocksOf(part, log.startOf, isNewRow), intervals => cutBeside(log, nextStarts, intervals));
  return { part, cuts: beside };
};

/**
 * 一行里补记的、要一起走的那几条；没有就是空的
 *
 * @param history - 一行的变更，按变更号升序
 *
 * @remarks
 * - 重新建的：补记的新建，和紧跟着它照抄的改动（`pending-fit.ts` 的 `recreate`），编号挨着。之后动手改的不算，
 *   它们本来就在后面。
 * - 再删一次的：整行。
 */
const restatedIn = (history: readonly AiaoRxChange[]): readonly AiaoRxChange[] => {
  const last = history[history.length - 1];
  if (last.type === 'DELETE' && isRestated(last)) return history;
  const first = history.findIndex(change => change.type === 'INSERT' && isRestated(change));
  if (first < 0) return [];
  const rest = history.slice(first);
  const end = rest.findIndex(({ id, type }, index) => type === 'DELETE' || id !== rest[0].id + index);
  return end < 0 ? rest : rest.slice(0, end);
};

/** 切开之前的条目：补记的一行一条，别的每条变更各自一条。压缩之后看不到中途指过谁、占过什么，切开又会露出来 */
const uncutEntriesOf = (
  branchId: string,
  changes: readonly AiaoRxChange[]
): { readonly restated: readonly CompactedPushEntry[]; readonly others: readonly CompactedPushEntry[] } => {
  const histories = Map.groupBy(changes, ({ entityId }) => String(entityId));
  const together = new Set([...histories.values()].flatMap(restatedIn));
  return {
    restated: compactPushEntries(branchId, [...together]),
    others: changes.flatMap(change => (together.has(change) ? [] : compactPushEntries(branchId, [change])))
  };
};

const firstIdOf = ({ sourceChanges }: CompactedPushEntry): number => sourceChanges[0].id;

/**
 * 重新建的行各自算在哪里：第一条指着它的变更那里；没有谁更早指着它的，留在原处
 *
 * @param needed - 每条写入 → 它引用的、整行写下的行
 */
const placeRecreated = (
  recreated: readonly CompactedPushEntry[],
  needed: Waits,
  startOf: Log['startOf']
): Map<CompactedPushEntry, number> => {
  const places = new Map(recreated.map(entry => [entry, startOf(firstIdOf(entry))]));
  const needers = [...needed].map(([entry, parents]) => ({ parents, start: startOf(firstIdOf(entry)) }));
  for (const { parents, start } of needers.sort((left, right) => left.start - right.start)) {
    const waiting = [...parents];
    // 边走边加：它提前了，它自己的上级也要跟着提前
    for (const parent of waiting) {
      const place = places.get(parent);
      if (place === undefined || place <= start) continue;
      places.set(parent, start);
      waiting.push(...(needed.get(parent) ?? []));
    }
  }
  return places;
};

/**
 * 切开时，补记的行算在日志的哪里
 *
 * @param startOf - 每条变更所在的事务从哪个变更号开始
 * @returns 同 `startOf`，补记的换成它算在哪里；没有补记的就是 `startOf`
 *
 * @remarks
 * 补记的（`pending-parents.ts`、`pending-fit.ts`、`pull-returned-rows.ts`）编号都在最后，前面的却用得着它们。
 *
 * - **重新建的**算在第一条指着它的变更那里，连同照抄的改动：改动之前的样子远端不一定收，它原来的上级也可能没有了。
 * - 它自己又要等后面的（挪进了后来才新建的上级，用上了后来才让出来的唯一值）：从它那里到它等的那一条，都不切开。
 * - **再删一次的**本机一直当它不在，算在最前面，前面的才用得上它占着的唯一值；有行要从它下面离开的留在原处。
 */
const placeRestated = <T extends PushTable>(
  branchId: string,
  changes: ChangesByTable<T>,
  values: ReadonlyMap<T, UniqueValues>,
  startOf: Log['startOf']
): Log['startOf'] => {
  const all = [...changes.values()].flat();
  if (!all.some(isRestated)) return startOf;
  const uncut = new Map([...changes].map(([table, rows]) => [table, uncutEntriesOf(branchId, rows)]));
  const entries = new Map([...uncut].map(([table, { restated, others }]) => [table, [...restated, ...others]]));
  const { inserts: recreated = [], deletes: repeated = [] } = Object.groupBy(
    [...uncut.values()].flatMap(({ restated }) => restated),
    ({ actionKind }) => actionKind
  );
  const needed = collectReferences([...entries].map(([{ metadata }, items]) => [metadata, items] as const));
  const places = placeRecreated(recreated, needed, startOf);
  const held = heldOf(entries);
  const first = all.reduce((min, { id }) => Math.min(min, startOf(id)), Infinity);
  for (const entry of repeated) if (!held.has(entry)) places.set(entry, first);

  const handovers = [...uncut].flatMap(([table, { restated }]) =>
    values.get(table)!.handovers(entries.get(table)!, restated)
  );
  const awaited = [
    ...recreated.flatMap(entry =>
      (needed.get(entry) ?? []).map(parent => ({ entry, on: parent, id: firstIdOf(parent) }))
    ),
    ...handovers.map(({ holder, claimant, released }) => ({ entry: claimant, on: holder, id: released }))
  ];
  const whole = awaited
    .map(({ entry, on, id }) => ({ from: places.get(entry)!, until: places.get(on) ?? startOf(id) }))
    .filter(({ from, until }) => from < until)
    .sort((left, right) => right.from - left.from);
  const moved = new Map([...places].flatMap(([entry, place]) => entry.sourceChanges.map(({ id }) => [id, place])));
  return id =>
    whole.reduce(
      (start, { from, until }) => (from <= start && start <= until ? from : start),
      moved.get(id) ?? startOf(id)
    );
};

/** 一条分支的变更切成几段；通常只有一段 */
const splitBranch = <T extends PushTable>(
  branchId: string,
  changes: ChangesByTable<T>,
  values: ReadonlyMap<T, UniqueValues>
): Part<T>[] => {
  const startOf = placeRestated(branchId, changes, values, transactionStartsOf([...changes.values()].flat()));
  const parts: Part<T>[] = [];
  const waiting = [changes];
  for (let rest = waiting.pop(); rest !== undefined; rest = waiting.pop()) {
    const entries = new Map([...rest].map(([table, rows]) => [table, compactPushEntries(branchId, rows)]));
    const handovers = [...entries].flatMap(([table, items]) => values.get(table)!.handovers(items));
    const all = [...rest.values()].flat().sort((left, right) => left.id - right.id);
    const log = { all, startOf };
    const target = rest === changes ? 0 : log.startOf(all[Math.floor(all.length / 2)].id);
    const { part, cuts } = settlePart({ entries, held: heldOf(entries), handovers }, log, target);
    // 切开之后各段要重新看：压缩的范围小了，原来抵消掉的会露出来
    if (cuts.length > 0) {
      for (const piece of cutChanges(rest, cuts, startOf).reverse()) waiting.push(piece);
    } else if ([...entries.values()].some(({ length }) => length > 0)) parts.push(part);
  }
  return parts;
};

/**
 * 一张表在一条分支上的唯一值
 *
 * @param branchIds - 变更所在的全部分支，祖先在后；日志没写到的字段先看下级分支改动之前的值，再看本机现在的行
 */
export const uniqueValuesOf = (
  { metadata, localChanges, currentRows }: PushTable,
  branchIds: readonly string[],
  branchId: string
): UniqueValues => {
  const descendants = new Set(branchIds.slice(0, branchIds.indexOf(branchId)));
  const later = Map.groupBy(
    localChanges.filter(change => descendants.has(change.branchId!)),
    ({ entityId }) => String(entityId)
  );
  return new UniqueValues(
    metadata,
    localChanges.filter(change => change.branchId === branchId),
    entityId => rowBefore(later.get(entityId) ?? [], currentRows?.get(entityId))
  );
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
    const values = new Map(tables.map(table => [table, uniqueValuesOf(table, branchIds, branchId)]));
    const parts = splitBranch(branchId, changes, values);
    const leaves = collectLeaves(joinParts(tables, parts));
    const left = new Set([...leaves.values()].flat());
    return parts.flatMap(part => stepsOf(part, count++, leaves, left));
  });
}
