/**
 * @fileoverview 推送次序的随机用例：几组有外键又有唯一值的表、一串随机的改动，和一个只在内存里的远端。
 *
 * @remarks
 * 远端照参考 SQL 的 `rx_mutations` 写：一次请求里先新建、再修改、后删除；撞上唯一值的往后放，等同一次请求里别的写完再试；
 * 一轮下来一条都没写进去、还有真撞上的，整次请求作废。真库上的结果由 `rx-adapter-pglite` 的 `push-order-convergence.spec.ts` 检验，
 * 这里不开库，一秒能跑几千串，专门找「先推什么后推什么」排错的情形。
 *
 * 另一组（{@link createRestatedCase}）里，别的设备也删过几行：本机拉取之后，在日志最后补记留下来的行和再删一次的行。
 */
import {
  AiaoRxChange,
  Entity,
  EntityBase,
  type EntityMetadata,
  type EntityType,
  getEntityMetadata,
  OnDeleteAction,
  PropertyType,
  RelationKind
} from '@aiao/rx';
import { restatedAt } from '../../pending-merge.js';
import { type CompactedActionKind, entryIdOf } from '../../push-entries.js';
import { rowsToRead } from '../../push-unique-values.js';
import { arrangePushSteps, type PushStep, type PushTable } from '../../push-write-order.js';

type Value = string | boolean | null;
type ModelRow = Readonly<Record<string, Value>>;

interface UniqueRule {
  readonly fields: readonly string[];
  /** 只有这一列为真的行才算数 */
  readonly onlyIf?: string;
}

interface Reference {
  readonly field: string;
  readonly parent: string;
  readonly onDelete: OnDeleteAction;
}

interface ModelTable {
  readonly name: string;
  readonly metadata: EntityMetadata;
  /** 不是外键的列 */
  readonly columns: readonly string[];
  readonly uniques: readonly UniqueRule[];
  readonly references: readonly Reference[];
}

interface TableDefinition {
  /** 列名 → 全表唯一没有 */
  readonly columns: Readonly<Record<string, boolean>>;
  readonly indexes?: readonly UniqueRule[];
  /** 关系名 → 指着哪张表、删上级时怎么办、是不是一对一 */
  readonly parents?: Readonly<Record<string, readonly [string, OnDeleteAction, isOneToOne?: boolean]>>;
}

/** 这一列是真假值，别的都是名字 */
const FLAG = 'active';

const entityOf = (name: string, tag: string, definition: TableDefinition): EntityType => {
  const EntityClass = class extends EntityBase {};
  const options = {
    name,
    properties: Object.entries(definition.columns).map(([column, unique]) => ({
      name: column,
      type: column === FLAG ? PropertyType.boolean : PropertyType.string,
      nullable: true,
      unique
    })),
    indexes: (definition.indexes ?? []).map(({ fields, onlyIf }, index) => ({
      name: `${name.toLowerCase()}_unique_${index}`,
      properties: fields,
      unique: true,
      ...(onlyIf && { where: { combinator: 'and', rules: [{ field: onlyIf, operator: '=', value: true }] } })
    })),
    relations: Object.entries(definition.parents ?? {}).map(([relation, [parent, onDelete, isOneToOne]]) => ({
      name: relation,
      kind: isOneToOne ? RelationKind.ONE_TO_ONE : RelationKind.MANY_TO_ONE,
      mappedEntity: `${tag}${parent}`,
      mappedProperty: 'unused',
      nullable: true,
      onDelete
    }))
  };
  Entity(options as unknown as Parameters<typeof Entity>[0])(EntityClass);
  return EntityClass;
};

const schemaOf = (tag: string, definitions: Readonly<Record<string, TableDefinition>>): readonly ModelTable[] =>
  Object.entries(definitions).map(([name, definition]) => {
    const parents = Object.entries(definition.parents ?? {});
    const columns = Object.keys(definition.columns);
    return {
      name,
      metadata: getEntityMetadata(entityOf(`${tag}${name}`, tag, definition)),
      columns,
      uniques: [
        ...columns.filter(column => definition.columns[column]).map(column => ({ fields: [column] })),
        ...parents.filter(([, [, , isOneToOne]]) => isOneToOne).map(([relation]) => ({ fields: [`${relation}Id`] })),
        ...(definition.indexes ?? [])
      ],
      references: parents.map(([relation, [parent, onDelete]]) => ({ field: `${relation}Id`, parent, onDelete }))
    };
  });

const { CASCADE, RESTRICT, SET_NULL } = OnDeleteAction;

/** 几组表，上级写在前面 */
export const MODEL_SCHEMAS = {
  名字全表唯一的书架与书: schemaOf('Sa', {
    Shelf: { columns: { title: true }, parents: { parent: ['Shelf', CASCADE] } },
    Book: { columns: { title: false }, parents: { shelf: ['Shelf', CASCADE] } }
  }),
  同一个上级下面不能重名的目录: schemaOf('Tr', {
    Tree: {
      columns: { title: false },
      indexes: [{ fields: ['parentId', 'title'] }],
      parents: { parent: ['Tree', CASCADE] }
    }
  }),
  已发布的才不能重名的方案: schemaOf('Pl', {
    Plan: {
      columns: { title: false, active: false },
      indexes: [{ fields: ['title'], onlyIf: FLAG }],
      parents: { parent: ['Plan', CASCADE] }
    },
    Item: { columns: { title: true }, parents: { plan: ['Plan', CASCADE] } }
  }),
  两端成对唯一的关联: schemaOf('Jn', {
    User: { columns: { title: true } },
    Tag: { columns: { title: true } },
    Link: {
      columns: { note: false },
      indexes: [{ fields: ['userId', 'tagId'] }],
      parents: { user: ['User', CASCADE], tag: ['Tag', CASCADE] }
    }
  }),
  还有下级就不许删: schemaOf('Rs', {
    Dir: { columns: { title: true }, parents: { parent: ['Dir', RESTRICT] } },
    Doc: { columns: { title: true }, parents: { dir: ['Dir', RESTRICT] } }
  }),
  删上级时置空: schemaOf('Sn', {
    Grp: { columns: { title: true } },
    Mem: {
      columns: { title: true, rank: false },
      indexes: [{ fields: ['grpId', 'rank'] }],
      parents: { grp: ['Grp', SET_NULL], boss: ['Mem', CASCADE] }
    }
  }),
  两列各自唯一与两个上级: schemaOf('Tw', {
    Node: { columns: { title: true, code: true }, parents: { parent: ['Node', CASCADE] } },
    Edge: { columns: { title: true }, parents: { from: ['Node', CASCADE], to: ['Node', CASCADE] } }
  }),
  一对一: schemaOf('Oo', {
    Person: { columns: { title: true }, parents: { parent: ['Person', CASCADE] } },
    Pass: { columns: { title: true }, parents: { owner: ['Person', CASCADE, true] } }
  })
} as const;

/** 远端答的错误码 */
class ModelConflict extends Error {
  constructor(
    readonly code: '23505' | '23503' | 'RX001',
    message: string
  ) {
    super(message);
  }
}

interface LoggedWrite {
  readonly table: string;
  readonly type: 'INSERT' | 'UPDATE' | 'DELETE';
  readonly id: string;
  readonly patch: ModelRow | null;
  readonly inverse: ModelRow | null;
}

/** 记进日志的一条；补记的不属于哪个事务 */
interface LoggedChange extends LoggedWrite {
  readonly transactionId: string | null;
  readonly restated?: boolean;
}

type WriteLog = (write: LoggedWrite) => void;

/** 几张表，写的时候核对唯一值与外键 */
class ModelDb {
  readonly #tables: ReadonlyMap<string, ModelTable>;
  #rows: ReadonlyMap<string, Map<string, ModelRow>>;

  constructor(tables: readonly ModelTable[]) {
    this.#tables = new Map(tables.map(table => [table.name, table]));
    this.#rows = new Map(tables.map(({ name }) => [name, new Map()]));
  }

  rowsOf(table: string): ReadonlyMap<string, ModelRow> {
    return this.#rows.get(table)!;
  }

  /** @param key - `表#编号` */
  has(key: string): boolean {
    const [table, id] = key.split('#');
    return this.rowsOf(table).has(id);
  }

  clone(): ModelDb {
    const copy = new ModelDb([...this.#tables.values()]);
    copy.#rows = this.#snapshot();
    return copy;
  }

  /** 写不进去就退回原样，把错交回来 */
  attempt(write: () => void): ModelConflict | null {
    const before = this.#snapshot();
    try {
      write();
      return null;
    } catch (error) {
      if (!(error instanceof ModelConflict)) throw error;
      this.#rows = before;
      return error;
    }
  }

  insert(table: string, id: string, patch: ModelRow): void {
    this.#put(table, id, { ...this.rowsOf(table).get(id), ...patch }, patch);
  }

  update(table: string, id: string, patch: ModelRow): void {
    const old = this.rowsOf(table).get(id);
    if (!old) throw new ModelConflict('RX001', `${table}#${id} 已经不在`);
    this.#put(table, id, { ...old, ...patch }, patch);
  }

  /** 一条语句删几行，照外键带走、置空或拦下下级；下级先记 */
  remove(table: string, ids: readonly string[], log?: WriteLog): void {
    const gone = ids.flatMap(id => {
      const row = this.rowsOf(table).get(id);
      return row ? [[id, row] as const] : [];
    });
    for (const [id] of gone) this.#rows.get(table)!.delete(id);
    for (const [id, inverse] of gone) {
      for (const [child, reference] of this.#referencesTo(table)) this.#release(child, reference, id, log);
      log?.({ table, type: 'DELETE', id, patch: null, inverse });
    }
  }

  outline(): string[] {
    const outlineOf = (row: ModelRow): string =>
      Object.entries(row)
        .filter(([, value]) => value !== null)
        .map(([field, value]) => `${field}=${value}`)
        .sort()
        .join(' ');
    return [...this.#rows]
      .flatMap(([table, rows]) => [...rows].map(([id, row]) => `${table}#${id} ${outlineOf(row)}`))
      .sort();
  }

  #snapshot(): Map<string, Map<string, ModelRow>> {
    return new Map([...this.#rows].map(([table, rows]) => [table, new Map(rows)]));
  }

  #put(table: string, id: string, row: ModelRow, patch: ModelRow): void {
    for (const rule of this.#tables.get(table)!.uniques) this.#checkUnique(table, id, row, rule);
    this.#rows.get(table)!.set(id, row);
    const missing = this.#tables
      .get(table)!
      .references.filter(({ field }) => field in patch)
      .find(({ field, parent }) => typeof row[field] === 'string' && !this.rowsOf(parent).has(row[field]));
    if (missing) throw new ModelConflict('23503', `${table}#${id} 的 ${missing.field} 不存在`);
  }

  #checkUnique(table: string, id: string, row: ModelRow, { fields, onlyIf }: UniqueRule): void {
    const counts = (candidate: ModelRow): boolean => onlyIf === undefined || candidate[onlyIf] === true;
    if (!counts(row) || fields.some(field => (row[field] ?? null) === null)) return;
    const holder = [...this.rowsOf(table)].find(
      ([other, candidate]) =>
        other !== id && counts(candidate) && fields.every(field => candidate[field] === row[field])
    );
    if (holder) throw new ModelConflict('23505', `${table}#${id} 要的 ${fields.join('、')} 被 ${holder[0]} 占着`);
  }

  #referencesTo(parent: string): (readonly [string, Reference])[] {
    return [...this.#tables.values()].flatMap(({ name, references }) =>
      references.filter(reference => reference.parent === parent).map(reference => [name, reference] as const)
    );
  }

  #release(table: string, { field, onDelete }: Reference, parentId: string, log?: WriteLog): void {
    const children = [...this.rowsOf(table)].filter(([, row]) => row[field] === parentId);
    if (children.length === 0) return;
    if (onDelete === RESTRICT) throw new ModelConflict('23503', `${table}#${children[0][0]} 还引用着 ${parentId}`);
    if (onDelete === CASCADE) {
      this.remove(
        table,
        children.map(([id]) => id),
        log
      );
      return;
    }
    for (const [id] of children) {
      this.update(table, id, { [field]: null });
      log?.({ table, type: 'UPDATE', id, patch: { [field]: null }, inverse: { [field]: parentId } });
    }
  }
}

interface MergeItem {
  readonly table: string;
  readonly id: string;
  readonly kind: CompactedActionKind;
  readonly patch: ModelRow;
}

interface Waiting {
  readonly conflict: ModelConflict;
  /** 自己没撞上，是引用着的那一行在等 */
  readonly isChained: boolean;
}

const KIND_ORDER: readonly CompactedActionKind[] = ['inserts', 'updates', 'deletes'];

/** 一次推送请求 */
class MergeRequest {
  readonly #db: ModelDb;
  readonly #groups: readonly (readonly MergeItem[])[];
  readonly #settled = new Set<MergeItem>();
  readonly #waiting = new Map<MergeItem, Waiting>();
  /** 随上级一起删掉的行 */
  readonly #taken = new Set<string>();
  readonly #refused: string[] = [];
  /** 这一轮之前或这一轮里撞上的唯一值 */
  #blocked: ModelConflict | undefined;

  constructor(db: ModelDb, items: readonly MergeItem[]) {
    this.#db = db;
    const groups = Map.groupBy(items, ({ kind, table }) => `${kind} ${table}`);
    this.#groups = [...groups.values()].sort(
      ([one], [other]) => KIND_ORDER.indexOf(one.kind) - KIND_ORDER.indexOf(other.kind)
    );
  }

  /** 写到没有要等的为止，交回被拒的；一轮下来没有进展、还有真撞上唯一值的，整次作废 */
  run(): readonly string[] {
    let left = this.#groups.flat().length;
    for (;;) {
      this.#blocked = this.#firstBlocked();
      for (const group of this.#groups) this.#write(group.filter(item => !this.#settled.has(item)));
      if (this.#waiting.size === 0) return this.#refused;
      const blocked = this.#waiting.size === left ? this.#firstBlocked() : undefined;
      if (blocked) throw blocked;
      left = this.#waiting.size;
    }
  }

  /** 第一条自己撞上唯一值的 */
  #firstBlocked(): ModelConflict | undefined {
    return [...this.#waiting.values()].find(({ isChained }) => !isChained)?.conflict;
  }

  /** 先一起写，写不进去再逐条写 */
  #write(items: readonly MergeItem[]): void {
    if (items.length === 0) return;
    const together = this.#apply(items);
    for (const item of items) this.#settle(item, together && this.#apply([item]));
  }

  #apply(items: readonly MergeItem[]): ModelConflict | null {
    const [{ kind, table }] = items;
    const taken: string[] = [];
    const conflict = this.#db.attempt(() => {
      if (kind === 'inserts') for (const { id, patch } of items) this.#db.insert(table, id, patch);
      else if (kind === 'updates') for (const { id, patch } of items) this.#db.update(table, id, patch);
      else {
        const ids = items.map(({ id }) => id);
        this.#db.remove(table, ids, write => write.type === 'DELETE' && taken.push(`${write.table}#${write.id}`));
      }
    });
    if (!conflict) for (const key of taken) this.#taken.add(key);
    return conflict;
  }

  #settle(item: MergeItem, conflict: ModelConflict | null): void {
    if (conflict?.code === '23505') {
      this.#blocked ??= conflict;
      this.#waiting.set(item, { conflict, isChained: false });
      return;
    }
    if (conflict?.code === '23503' && this.#blocked) {
      this.#waiting.set(item, { conflict: this.#blocked, isChained: true });
      return;
    }
    const waited = this.#waiting.get(item);
    const isLost = conflict?.code === 'RX001' || this.#taken.has(`${item.table}#${item.id}`);
    if (waited && item.kind !== 'deletes' && isLost) throw waited.conflict;
    this.#waiting.delete(item);
    this.#settled.add(item);
    if (conflict) this.#refused.push(conflict.message);
  }
}

/** 固定种子的随机数（xorshift） */
class ModelDice {
  #state: number;

  constructor(seed: number) {
    this.#state = (seed * 2654435761) >>> 0 || 1;
  }

  next(): number {
    this.#state = (this.#state ^ (this.#state << 13)) >>> 0;
    this.#state = (this.#state ^ (this.#state >>> 17)) >>> 0;
    this.#state = (this.#state ^ (this.#state << 5)) >>> 0;
    return this.#state / 4294967296;
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }
}

const TITLES = ['A', 'B', 'C', 'D'];

/** 一台设备：随便改几步，记下变更日志 */
class ModelDevice {
  readonly #tables: readonly ModelTable[];
  readonly #dice: ModelDice;
  readonly #removed = new Map<string, string[]>();
  #created = 0;
  readonly db: ModelDb;

  constructor(tables: readonly ModelTable[], dice: ModelDice) {
    this.#tables = tables;
    this.#dice = dice;
    this.db = new ModelDb(tables);
  }

  /** 走一步，交回它写下的变更；本机不许的、等于没改的不算 */
  step(): readonly LoggedWrite[] {
    const table = this.#dice.pick(this.#tables);
    const writes: LoggedWrite[] = [];
    if (this.db.attempt(() => this.#act(table, write => writes.push(write)))) return [];
    for (const { type, table: name, id } of writes) {
      if (type === 'DELETE') this.#removed.set(name, [...(this.#removed.get(name) ?? []), id]);
    }
    return writes;
  }

  /** 随便少掉一两行，不记日志，编号也不再用：早就删了、推上去了，别的设备又建了回来 */
  lose(): readonly LoggedWrite[] {
    const lost = removeSome(this.db, this.#tables, this.#dice);
    for (const { table, id } of lost) {
      this.#removed.set(
        table,
        (this.#removed.get(table) ?? []).filter(each => each !== id)
      );
    }
    return lost;
  }

  #act(table: ModelTable, log: WriteLog): void {
    const ids = [...this.db.rowsOf(table.name).keys()];
    const chance = this.#dice.next();
    if (chance < 0.28 || ids.length === 0) this.#insert(table, log);
    else if (chance < 0.78) this.#update(table, this.#dice.pick(ids), log);
    else this.db.remove(table.name, [this.#dice.pick(ids)], log);
  }

  /** 新建一行；有时用删掉过的 id */
  #insert(table: ModelTable, log: WriteLog): void {
    const { name, columns, references } = table;
    const reusable = (this.#removed.get(name) ?? []).filter(id => !this.db.rowsOf(name).has(id));
    const isReused = reusable.length > 0 && this.#dice.next() < 0.35;
    const id = isReused ? this.#dice.pick(reusable) : `${name[0].toLowerCase()}${++this.#created}`;
    const patch: ModelRow = Object.fromEntries([
      ...columns.map(column => [column, this.#dice.next() < 0.08 ? null : this.#valueOf(column)]),
      ...references.map(reference => [reference.field, this.#parentFor(reference)])
    ]);
    if (Object.values(patch).includes(id)) return;
    this.db.insert(name, id, patch);
    log({ table: name, type: 'INSERT', id, patch, inverse: null });
  }

  /** 改一两列；挪到自己下面的不算 */
  #update(table: ModelTable, id: string, log: WriteLog): void {
    const { name, columns, references } = table;
    const row = this.db.rowsOf(name).get(id)!;
    const fields = [...columns, ...references.map(({ field }) => field)];
    const patch: Record<string, Value> = {};
    for (let left = this.#dice.next() < 0.8 ? 1 : 2; left > 0; left -= 1) {
      const field = this.#dice.pick(fields);
      const reference = references.find(candidate => candidate.field === field);
      const value = reference ? this.#parentFor(reference) : this.#valueOf(field);
      if ((row[field] ?? null) !== value) patch[field] = value;
    }
    if (Object.keys(patch).length === 0 || this.#isUnderItself(table, id, patch)) return;
    this.db.update(name, id, patch);
    const inverse = Object.fromEntries(Object.keys(patch).map(field => [field, row[field] ?? null]));
    log({ table: name, type: 'UPDATE', id, patch, inverse });
  }

  #valueOf(column: string): Value {
    return column === FLAG ? this.#dice.pick([true, false]) : this.#dice.pick(TITLES);
  }

  #parentFor({ parent }: Reference): string | null {
    const ids = [...this.db.rowsOf(parent).keys()];
    return ids.length > 0 && this.#dice.next() < 0.75 ? this.#dice.pick(ids) : null;
  }

  #isUnderItself({ name, references }: ModelTable, id: string, patch: ModelRow): boolean {
    const own = references.filter(({ parent, field }) => parent === name && typeof patch[field] === 'string');
    return own.some(({ field }) => {
      let ancestor = patch[field];
      while (typeof ancestor === 'string' && ancestor !== id)
        ancestor = this.db.rowsOf(name).get(ancestor)?.[field] ?? null;
      return ancestor === id;
    });
  }
}

/** 一串随机的改动 */
export interface ModelCase {
  /** 改之前的远端 */
  readonly server: ModelDb;
  /** 改完的本机 */
  readonly local: ModelDb;
  readonly tables: readonly (PushTable & { readonly name: string })[];
}

const keyOf = ({ table, id }: Pick<LoggedWrite, 'table' | 'id'>): string => `${table}#${id}`;

/** 几个事务，一个里一步；有 `togetherChance` 的机会是 2～4 步 */
const transactionsOf = (
  device: ModelDevice,
  dice: ModelDice,
  count: number,
  togetherChance: number,
  from = 1
): LoggedChange[] =>
  Array.from({ length: count }, (_, index) => {
    const steps = dice.next() < togetherChance ? 2 + Math.floor(dice.next() * 3) : 1;
    const writes = Array.from({ length: steps }, () => device.step()).flat();
    return writes.map(write => ({ ...write, transactionId: `t${from + index}` }));
  }).flat();

const caseOf = (
  schema: readonly ModelTable[],
  server: ModelDb,
  local: ModelDb,
  writes: readonly LoggedChange[]
): ModelCase => {
  const tables = schema.map(({ name, metadata }) => {
    const localChanges = writes.flatMap((write, index) =>
      write.table === name ? [changeOf(metadata, write, index + 1)] : []
    );
    const rows = local.rowsOf(name);
    const read = rowsToRead(metadata, localChanges).map(String);
    const currentRows = new Map(read.flatMap(id => (rows.has(id) ? [[id, { id, ...rows.get(id) }]] : [])));
    return { name, metadata, localChanges, currentRows };
  });
  return { server, local, tables: tables.filter(({ localChanges }) => localChanges.length > 0) };
};

/**
 * 按种子生成一串改动
 *
 * @param togetherChance - 有多大机会把 2～4 步写在一个事务里
 */
export function createModelCase(schema: readonly ModelTable[], seed: number, togetherChance: number): ModelCase {
  const dice = new ModelDice(seed);
  const device = new ModelDevice(schema, dice);
  for (let step = 0; step < 6; step += 1) device.step();
  const server = device.db.clone();
  return caseOf(schema, server, device.db, transactionsOf(device, dice, 10, togetherChance));
}

/** 随便删一两行，照外键带走下级；交回一起没有了的，下级在前 */
const removeSome = (db: ModelDb, schema: readonly ModelTable[], dice: ModelDice): LoggedWrite[] => {
  const removed: LoggedWrite[] = [];
  for (let left = dice.pick([1, 1, 2]); left > 0; left -= 1) {
    const { name } = dice.pick(schema);
    const ids = [...db.rowsOf(name).keys()];
    if (ids.length === 0) continue;
    const writes: LoggedWrite[] = [];
    if (db.attempt(() => db.remove(name, [dice.pick(ids)], write => writes.push(write)))) continue;
    removed.push(...writes.filter(({ type }) => type === 'DELETE'));
  }
  return removed;
};

/** 一次拉取：别的设备删了几行 */
interface Removals {
  readonly schema: readonly ModelTable[];
  readonly local: ModelDb;
  /** 每一行没推的改动，按 `表#编号` */
  readonly histories: ReadonlyMap<string, readonly LoggedChange[]>;
  /** 别的设备删掉的行，按 `表#编号`，下级在前 */
  readonly gone: ReadonlyMap<string, LoggedWrite>;
}

/** 本机有的每一行里，不为空的外键 */
const pointersIn = ({ schema, local }: Removals) =>
  schema.flatMap(({ name: table, references }) =>
    references.flatMap(({ field, parent, onDelete }) =>
      [...local.rowsOf(table)]
        .filter(([, row]) => typeof row[field] === 'string')
        .map(([id, row]) => ({
          ...{ table, id, field, onDelete, key: keyOf({ table, id }) },
          target: keyOf({ table: parent, id: String(row[field]) })
        }))
    )
  );

/** 别人删掉的行里留下来的：本机改过的，和本机放了新东西在里面的，一层层往上 */
const keptRows = (removals: Removals): ReadonlySet<string> => {
  const { histories, gone } = removals;
  const kept = new Set([...gone.keys()].filter(key => histories.get(key)?.every(({ type }) => type === 'UPDATE')));
  const placed = pointersIn(removals).filter(({ target }) => gone.has(target) && !histories.has(target));
  for (let known = -1; known < kept.size;) {
    known = kept.size;
    for (const pointer of placed) if (isPlacedHere(removals, kept, pointer)) kept.add(pointer.target);
  }
  return kept;
};

/** 本机放进去的：新建的、改过这条外键的，和本机留下来的 */
const isPlacedHere = (
  { histories }: Removals,
  kept: ReadonlySet<string>,
  { key, field }: { readonly key: string; readonly field: string }
): boolean =>
  kept.has(key) || (histories.get(key) ?? []).some(({ type, patch }) => type === 'INSERT' || field in (patch ?? {}));

/** 补记的几组，一组是连着写下的 */
const restatementsOf = (removals: Removals, kept: ReadonlySet<string>): LoggedChange[][] => {
  const { local, histories, gone } = removals;
  const restated = (write: LoggedWrite): LoggedChange => ({ ...write, transactionId: null, restated: true });
  const recreated = [...gone].flatMap(([key, { table, id }]) => {
    if (!kept.has(key)) return [];
    // 新建的是改动之前的样子，改动照抄在后面
    const edits = histories.get(key) ?? [];
    const row = local.rowsOf(table).get(id)!;
    const patch = edits.reduceRight<ModelRow>((values, { inverse }) => ({ ...values, ...inverse }), row);
    return [[restated({ table, type: 'INSERT', id, patch, inverse: null }), ...edits]];
  });
  // 远端删它的时候置空了下级的外键，放回去
  const putBack = pointersIn(removals)
    .filter(pointer => pointer.onDelete === SET_NULL && kept.has(pointer.target))
    .filter(pointer => !isPlacedHere(removals, kept, pointer))
    .map(({ table, id, field }) => {
      const patch = { [field]: local.rowsOf(table).get(id)![field] };
      return [restated({ table, type: 'UPDATE', id, patch, inverse: { [field]: null } })];
    });
  return [...recreated, ...putBack];
};

/** 有没有哪一条指着远端这时没有的行 */
const pointsAtLost = (
  schema: readonly ModelTable[],
  changes: readonly LoggedChange[],
  lost: ReadonlySet<string>
): boolean => {
  const absent = new Set(lost);
  return changes.some(change => {
    const { references } = schema.find(({ name }) => name === change.table)!;
    if (change.type === 'INSERT') absent.delete(keyOf(change));
    return references.some(({ field, parent }) =>
      absent.has(keyOf({ table: parent, id: String(change.patch?.[field]) }))
    );
  });
};

/**
 * 同 {@link createModelCase}，另有别的设备也删过几行、把本机早就没有的几行又建了回来
 *
 * @returns 本机的改动中途指过一行、那一行跟着别人删掉了的不算，为 `undefined`：推不推得上去与补记的无关
 *
 * @remarks
 * 拉取照 `pending-fit.ts` 与 `pending-parents.ts`：别人删掉的，本机改过的、放了新东西在里面的留下，重新建到远端，
 * 别的跟着删；本机早就没有的再删一次。这些都补记在日志最后，之后本机又改几步。
 */
export function createRestatedCase(
  schema: readonly ModelTable[],
  seed: number,
  togetherChance: number
): ModelCase | undefined {
  const dice = new ModelDice(seed);
  const device = new ModelDevice(schema, dice);
  for (let step = 0; step < 8; step += 1) device.step();
  const server = device.db.clone();
  const returned = dice.next() < 0.4 ? device.lose() : [];
  const own = transactionsOf(device, dice, 10, togetherChance);
  const removals: Removals = {
    ...{ schema, local: device.db, histories: Map.groupBy(own, keyOf) },
    gone: new Map(removeSome(server, schema, dice).map(write => [keyOf(write), write]))
  };
  const { histories, gone } = removals;
  const kept = keptRows(removals);
  const groups = [
    ...restatementsOf(removals, kept),
    ...returned.map(write => [{ ...write, transactionId: null, restated: true }])
  ];
  for (const [key, { table, id }] of gone) if (!kept.has(key) && !histories.has(key)) device.db.remove(table, [id]);
  // 两边都删了的，删之前改过什么不用再推；留下来的，改动已经照抄在后面
  const left = own.filter(change => {
    const key = keyOf(change);
    const history = histories.get(key)!;
    if (!gone.has(key)) return true;
    return !kept.has(key) && history.indexOf(change) >= history.findLastIndex(({ type }) => type === 'DELETE');
  });
  if (pointsAtLost(schema, left, new Set([...gone.keys()].filter(key => !kept.has(key))))) return undefined;
  const restated = groups.map(group => ({ group, at: dice.next() })).sort((one, other) => one.at - other.at);
  const later = transactionsOf(device, dice, dice.pick([0, 0, 1, 3]), togetherChance, 11);
  return caseOf(schema, server, device.db, [...left, ...restated.flatMap(({ group }) => group), ...later]);
}

const changeOf = (
  { namespace, name: entity }: EntityMetadata,
  { id: entityId, type, patch, inverse, transactionId, restated }: LoggedChange,
  id: number
): AiaoRxChange => {
  // 补记的才记最早的时间，动手改的都有自己的时间
  const at = restated ? restatedAt() : new Date(id);
  return Object.assign(Object.create(AiaoRxChange.prototype) as AiaoRxChange, {
    ...{ id, namespace, entity, entityId, type, patch, inversePatch: inverse, branchId: 'main', transactionId },
    ...{ createdAt: at, updatedAt: at }
  });
};

/** 推完的结果 */
export interface ModelOutcome {
  readonly refused: readonly string[];
  /** 停下时远端报的唯一冲突 */
  readonly stopped?: string;
  readonly server: ModelDb;
}

/** 排好次序，一批一批推给远端 */
export function pushModelCase({ server: before, tables }: ModelCase, batchSize: number): ModelOutcome {
  const server = before.clone();
  const refused: string[] = [];
  const requests = arrangePushSteps(tables, ['main']).flatMap(step => requestsOf(step, tables, batchSize));
  for (const items of requests) {
    const stopped = server.attempt(() => refused.push(...new MergeRequest(server, items).run()));
    if (stopped) return { refused, stopped: stopped.message, server };
  }
  return { refused, server };
}

const requestsOf = (
  { action, entries }: PushStep<ModelCase['tables'][number]>,
  tables: ModelCase['tables'],
  batchSize: number
): MergeItem[][] =>
  (action === 'DELETE' ? tables.toReversed() : tables).flatMap(table => {
    const items = (entries.get(table) ?? []).map(entry => ({
      ...{ table: table.name, id: entryIdOf(entry), kind: entry.actionKind },
      patch: (entry.action.patch ?? {}) as ModelRow
    }));
    const count = Math.ceil(items.length / batchSize);
    return Array.from({ length: count }, (_, index) => items.slice(index * batchSize, (index + 1) * batchSize));
  });
