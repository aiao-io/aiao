/**
 * @fileoverview 重放次序的随机对照用的模型：在内存里的 SQLite 上随机改几张互相引用的小表，折成净变更，再重放一遍。
 *
 * 每一批都有一份标准答案：改完之后「原设备」的样子。同一批交给旧排法与现在的排法，看各自写成什么样、或拒绝之后有没有留下东西。
 *
 * - 外键写明 `DEFERRABLE INITIALLY DEFERRED`，与两个适配器建的表相同。SQLite 适配器开着 `defer_foreign_keys`，`RESTRICT`
 *   也推迟；PGlite 上它当场就拦。这里两种都跑：不开那个开关，SQLite 的 `RESTRICT` 就是当场拦的。
 * - 变更有两种来历：本机的日志连级联改动也记；从服务端拉来的只有直接写的那几列，级联改动没有记（删除除外）。
 */
import {
  type AiaoRxEntityId,
  type CurrentRowsReader,
  type EntityMetadata,
  uniqueWriteFieldsOf,
  type UniqueWriteRowPatch
} from '@aiao/rx';
import { DatabaseSync, type StatementSync } from 'node:sqlite';

export type Value = string | number | null;
export type Row = Record<string, Value>;

/** 可以重来的伪随机数（mulberry32） */
export class Random {
  #state: number;

  constructor(seed: number) {
    this.#state = seed >>> 0;
  }

  next(): number {
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let mixed = this.#state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  }

  below(count: number): number {
    return Math.floor(this.next() * count);
  }

  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)];
  }

  shuffle<T>(items: readonly T[]): T[] {
    return items
      .map(item => ({ item, rank: this.next() }))
      .sort((left, right) => left.rank - right.rank)
      .map(({ item }) => item);
  }
}

/** 一张表：列能取哪些值；外键、索引与约束都从实体元数据来 */
export interface ModelTable {
  readonly metadata: EntityMetadata;
  /** 列 → 可取的值；取值少，才常常换手 */
  readonly values: Readonly<Record<string, readonly Value[]>>;
  /** 起始有几行 */
  readonly rows: number;
  /** 与元数据里的 CHECK 对应的 SQL */
  readonly check?: string;
}

/** 一条写入：`row` 是给排次序看的，`fields` 是真正写下去的 */
export interface ModelStep {
  readonly metadata: EntityMetadata;
  /** 与两个适配器一样，`values` 只有排次序要看的列 */
  readonly row: { readonly id: AiaoRxEntityId; readonly values: Row; readonly inserted: boolean };
  /** 写下去的全部列 */
  readonly written: Row;
}

export interface ModelRemoval {
  readonly metadata: EntityMetadata;
  readonly ids: ReadonlySet<AiaoRxEntityId>;
}

/** 折好的一批净变更 */
export interface ModelBatch {
  readonly removals: readonly ModelRemoval[];
  readonly steps: readonly ModelStep[];
  /** 级联改动是不是也都记在里面 */
  readonly includesCascades: boolean;
}

/** 全部行，写成文本好比较 */
export type State = string;

type Snapshot = Map<EntityMetadata, Map<string, Row>>;

const quote = (name: string): string => `"${name}"`;
const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

/** 一套表的两个库：一个当原设备，一个用来重放 */
export class ModelWorld {
  readonly #source: DatabaseSync;
  readonly #target: DatabaseSync;
  /** 预编译的语句，按库分；同样的几句要跑上万遍 */
  readonly #statements = new Map<DatabaseSync, Map<string, StatementSync>>();
  readonly tables: readonly ModelTable[];

  constructor(tables: readonly ModelTable[]) {
    this.tables = tables;
    this.#source = new DatabaseSync(':memory:');
    this.#target = new DatabaseSync(':memory:');
    for (const database of [this.#source, this.#target]) {
      database.exec('PRAGMA foreign_keys = ON;');
      for (const table of tables) database.exec(this.#createSql(table));
      for (const { metadata } of tables) for (const { sql } of this.#indexesOf(metadata)) database.exec(sql);
    }
  }

  schema(): EntityMetadata[] {
    return this.tables.map(({ metadata }) => metadata);
  }

  /** 随机铺好起始的行，再随机改几步；交回折好的一批，与原设备最后的样子 */
  play(random: Random, options: { readonly logsCascades: boolean; readonly edits: number; readonly removes: boolean }) {
    this.#reset(this.#source);
    let ids = 0;
    for (const table of this.tables) {
      for (let row = 0; row < table.rows; row++) {
        const values = this.#randomRow(random, table, this.#read(this.#source));
        this.#attempt(this.#source, () =>
          this.#insert(this.#source, table.metadata, { id: `${table.metadata.name}${ids++}`, ...values })
        );
      }
    }
    const initial = this.#read(this.#source);
    const touched = new Map<EntityMetadata, Map<string, Row>>();
    let before = initial;

    /** 改一步，并照日志记下动过哪几列、最后写成什么 */
    const apply = (metadata: EntityMetadata, id: string, work: () => void): boolean => {
      if (!this.#attempt(this.#source, work)) return false;
      const after = this.#read(this.#source);
      for (const [table, rows] of after) {
        for (const [key, row] of rows) {
          const old = before.get(table)!.get(key);
          const changed = Object.keys(row).filter(field => field !== 'id' && (!old || old[field] !== row[field]));
          if (changed.length === 0) continue;
          if (!options.logsCascades && !(table === metadata && key === id)) continue;
          const group = touched.get(table) ?? touched.set(table, new Map()).get(table)!;
          group.set(key, { ...group.get(key), ...Object.fromEntries(changed.map(field => [field, row[field]])) });
        }
      }
      before = after;
      return true;
    };
    const update = (metadata: EntityMetadata, id: string, values: Row): boolean =>
      apply(metadata, id, () => this.#update(this.#source, metadata, id, values));

    for (let edit = 0; edit < options.edits; edit++) {
      const table = random.pick(this.tables);
      const { metadata } = table;
      const rows = [...before.get(metadata)!];
      const dice = random.next();
      if (rows.length === 0 || dice < 0.1) {
        const id = `${metadata.name}${ids++}`;
        const row = { id, ...this.#randomRow(random, table, before) };
        apply(metadata, id, () => this.#insert(this.#source, metadata, row));
        continue;
      }
      const [id, row] = random.pick(rows);
      if (options.removes && dice < 0.2) {
        apply(metadata, id, () => {
          this.#prepare(this.#source, `DELETE FROM ${quote(metadata.name)} WHERE id = ?`).run(id);
        });
        continue;
      }
      const held = this.#restrictingRows(metadata, row, before);
      if (held.length > 0 && dice < 0.6) {
        // 挂着就不让改号的先摘下，上级改完再挂回去
        for (const child of held) update(child.metadata, child.id, child.cleared);
        update(metadata, id, this.#randomRow(random, table, before));
        const moved = before.get(metadata)!.get(id)!;
        for (const child of held) update(child.metadata, child.id, child.attachTo(moved));
        continue;
      }
      const indexes = [...metadata.indexMap.values()].filter(({ unique, name }) => unique === true && name !== 'id');
      if (rows.length > 1 && indexes.length > 0 && dice < 0.5) {
        // 经临时值互换
        const { name, properties = [name] } = random.pick(indexes);
        const [other, theirs] = random.pick(rows.filter(([key]) => key !== id));
        const field = random.pick(properties);
        const spare = random.pick(table.values[field].filter(value => value !== null));
        const keyOf = (of: Row): Row => Object.fromEntries(properties.map(property => [property, of[property]]));
        if (!update(metadata, id, { [field]: spare })) continue;
        update(metadata, other, keyOf(row));
        update(metadata, id, keyOf(theirs));
        continue;
      }
      const next = this.#randomRow(random, table, before);
      const fields = Object.keys(next).filter(() => random.next() < 0.5);
      update(metadata, id, Object.fromEntries(fields.map(field => [field, next[field]])));
    }

    const inserts: ModelStep[] = [];
    const updates: ModelStep[] = [];
    for (const [metadata, rows] of touched) {
      for (const [id, values] of rows) {
        if (!before.get(metadata)!.has(id)) continue;
        const inserted = !initial.get(metadata)!.has(id);
        const ordered = uniqueWriteFieldsOf(metadata).filter(field => values[field] !== undefined);
        const row = { id, values: Object.fromEntries(ordered.map(field => [field, values[field]])), inserted };
        (inserted ? inserts : updates).push({ metadata, row, written: values });
      }
    }
    const removals = this.tables.flatMap(({ metadata }): ModelRemoval[] => {
      const gone = [...initial.get(metadata)!.keys()].filter(id => !before.get(metadata)!.has(id));
      return gone.length === 0 ? [] : [{ metadata, ids: new Set<AiaoRxEntityId>(gone) }];
    });
    return {
      initial,
      // 各条写入路径交来的先后不一样，写成什么样不该看它
      batch: {
        removals,
        steps: [...random.shuffle(inserts), ...random.shuffle(updates)],
        includesCascades: options.logsCascades
      } satisfies ModelBatch,
      wanted: this.describe(options.logsCascades ? before : this.#knowable(initial, before, touched))
    };
  }

  /** 全部行写成文本；起始的样子也这样写 */
  describe(rows: Snapshot): State {
    return [...rows]
      .flatMap(([{ name }, group]) =>
        Array.from(group.values(), ({ id, ...values }) => {
          const list = Object.entries(values).map(([field, value]) => `${field}=${value ?? '-'}`);
          return `${name} ${id}: ${list.join(' ')}`;
        })
      )
      .join('\n');
  }

  /** 一批写成文本：删除、插入、更新，按交来的次序 */
  describeBatch({ removals, steps }: ModelBatch): string {
    const removed = removals.map(({ metadata, ids }) => `- ${metadata.name} ${[...ids].join(', ')}`);
    const written = steps.map(
      ({ metadata, row, written }) =>
        `${row.inserted ? '+' : '~'} ${metadata.name} ${row.id} ${JSON.stringify(written)}`
    );
    return [...removed, ...written].join('\n');
  }

  /**
   * 从起始的样子重放一批。
   *
   * @param initial - 起始的行
   * @param defersRestrict - `RESTRICT` 是不是也推迟到提交才查（SQLite 适配器推迟，PGlite 当场拦）
   * @param write - 用 {@link ModelTarget} 写这一批
   * @returns 写成的样子；被拒绝时是错误，这时库里必须还是起始的样子
   */
  async replay(
    initial: Snapshot,
    defersRestrict: boolean,
    write: (target: ModelTarget) => Promise<void>
  ): Promise<{ readonly state: State; readonly failure?: Error }> {
    const database = this.#target;
    this.#reset(database, initial);
    database.exec('BEGIN;');
    if (defersRestrict) database.exec('PRAGMA defer_foreign_keys = ON;');
    let failure: Error | undefined;
    try {
      await write(this.#targetOf(database));
      database.exec('COMMIT;');
    } catch (error) {
      failure = error as Error;
      if (database.isTransaction) database.exec('ROLLBACK;');
    }
    return { state: this.describe(this.#read(database)), failure };
  }

  #createSql({ metadata, values, check }: ModelTable): string {
    const relations = metadata.foreignKeyRelations.map(relation => ({
      fields: [`${relation.name}Id`],
      parent: relation.mappedEntity,
      parentFields: ['id'],
      onUpdate: relation.onUpdate,
      onDelete: relation.onDelete
    }));
    const foreignKeys = metadata.foreignKeys.map(key => ({
      fields: key.properties,
      parent: key.mappedEntity,
      parentFields: key.mappedProperties,
      onUpdate: key.onUpdate,
      onDelete: key.onDelete
    }));
    const constraints = [...relations, ...foreignKeys].map(
      ({ fields, parent, parentFields, onUpdate, onDelete }) =>
        `FOREIGN KEY (${fields.map(quote).join(', ')}) REFERENCES ${quote(parent)} (${parentFields.map(quote).join(', ')})` +
        ` ON UPDATE ${onUpdate ?? 'NO ACTION'} ON DELETE ${onDelete ?? 'NO ACTION'} DEFERRABLE INITIALLY DEFERRED`
    );
    const columns = Object.keys(values).map(
      field => `${quote(field)}${values[field].includes(null) ? '' : ' NOT NULL'}`
    );
    const checks = check === undefined ? [] : [`CHECK (${check})`];
    return `CREATE TABLE ${quote(metadata.name)} (${['"id" TEXT PRIMARY KEY', ...columns, ...constraints, ...checks].join(', ')});`;
  }

  #indexesOf(metadata: EntityMetadata): Array<{ name: string; sql: string }> {
    return [...metadata.indexMap.values()]
      .filter(({ unique, name }) => unique === true && name !== 'id')
      .map(({ name, properties = [name] }) => ({
        name,
        sql: `CREATE UNIQUE INDEX ${quote(`${metadata.name}_${name}`)} ON ${quote(metadata.name)} (${properties.map(quote).join(', ')});`
      }));
  }

  #prepare(database: DatabaseSync, sql: string): StatementSync {
    const statements = this.#statements.get(database) ?? new Map<string, StatementSync>();
    this.#statements.set(database, statements);
    const statement = statements.get(sql) ?? database.prepare(sql);
    statements.set(sql, statement);
    return statement;
  }

  #readTable(database: DatabaseSync, { name }: EntityMetadata): Map<string, Row> {
    const rows = this.#prepare(database, `SELECT * FROM ${quote(name)} ORDER BY id`).all() as Row[];
    return new Map(rows.map(row => [String(row['id']), { ...row }]));
  }

  #read(database: DatabaseSync): Snapshot {
    return new Map(this.tables.map(({ metadata }) => [metadata, this.#readTable(database, metadata)]));
  }

  #insert(database: DatabaseSync, metadata: EntityMetadata, row: Row): void {
    const names = Object.keys(row);
    const columns = names.map(quote).join(', ');
    this.#prepare(
      database,
      `INSERT INTO ${quote(metadata.name)} (${columns}) VALUES (${placeholders(names.length)})`
    ).run(...Object.values(row));
  }

  #update(database: DatabaseSync, metadata: EntityMetadata, id: AiaoRxEntityId, values: Row): void {
    const names = Object.keys(values);
    if (names.length === 0) return;
    const assignments = names.map(name => `${quote(name)} = ?`).join(', ');
    this.#prepare(database, `UPDATE ${quote(metadata.name)} SET ${assignments} WHERE id = ?`).run(
      ...Object.values(values),
      String(id)
    );
  }

  #reset(database: DatabaseSync, rows?: Snapshot): void {
    database.exec('BEGIN; PRAGMA defer_foreign_keys = ON;');
    for (const { metadata } of this.tables) database.exec(`DELETE FROM ${quote(metadata.name)};`);
    if (rows)
      for (const [metadata, group] of rows) for (const row of group.values()) this.#insert(database, metadata, row);
    database.exec('COMMIT;');
  }

  /** 引用着这一行、又不让它改号的几行，连同怎么摘下、怎么挂回去 */
  #restrictingRows(parent: EntityMetadata, row: Row, current: Snapshot) {
    return [...current].flatMap(([metadata, rows]) =>
      metadata.foreignKeys
        .filter(({ mappedEntity, onUpdate }) => mappedEntity === parent.name && onUpdate === 'RESTRICT')
        .flatMap(({ properties, mappedProperties }) => {
          const attachTo = (to: Row): Row =>
            Object.fromEntries(properties.map((field, index) => [field, to[mappedProperties[index]]]));
          const cleared: Row = Object.fromEntries(properties.map(field => [field, null]));
          const key = Object.entries(attachTo(row));
          return [...rows]
            .filter(([, child]) => key.every(([field, value]) => child[field] === value))
            .map(([id]) => ({ metadata, id, cleared, attachTo }));
        })
    );
  }

  /** 一行的随机取值：外键有一半机会真的引用一行 */
  #randomRow(random: Random, table: ModelTable, current: Snapshot): Row {
    const row: Row = {};
    for (const [field, values] of Object.entries(table.values)) row[field] = random.pick(values);
    const { metadata } = table;
    const references = [
      ...metadata.foreignKeys.map(({ properties, mappedEntity, mappedProperties }) => ({
        fields: properties,
        parent: mappedEntity,
        parentFields: mappedProperties
      })),
      ...metadata.foreignKeyRelations.map(({ name, mappedEntity }) => ({
        fields: [`${name}Id`],
        parent: mappedEntity,
        parentFields: ['id']
      }))
    ];
    for (const { fields, parent, parentFields } of references) {
      const parents = [...current].find(([{ name }]) => name === parent)?.[1];
      const isNullable = fields.every(field => table.values[field].includes(null));
      if (!parents || parents.size === 0 || (isNullable && random.next() < 0.25)) {
        if (isNullable) for (const field of fields) row[field] = null;
        continue;
      }
      const target = random.pick([...parents.values()]);
      fields.forEach((field, index) => (row[field] = target[parentFields[index]]));
    }
    return row;
  }

  #attempt(database: DatabaseSync, work: () => void): boolean {
    try {
      work();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 级联改动没有记时，照这一批能知道的样子。
   *
   * - 外键一列也没写的行，跟着它原来的那条上级。上级一步步改过来，下级在原设备上可能半路就断开了；这一批里没有那几步。
   * - 写下的号正是原来那条上级的新号，当作跟着上级改的：本机的互换记下来就是这个样子，和「先改挂到对方、对方再改号」
   *   一字不差。
   * - 照写下的号与原来的号都找不到动过的上级，当作写下之后没有再变：上级半路经过这个号又离开，这一批里没有痕迹。
   */
  #knowable(
    initial: Snapshot,
    final: Snapshot,
    touched: ReadonlyMap<EntityMetadata, ReadonlyMap<string, Row>>
  ): Snapshot {
    const known: Snapshot = new Map([...final].map(([metadata, rows]) => [metadata, new Map(rows)]));
    for (const [metadata, rows] of known) {
      for (const [id, row] of rows) {
        const old = initial.get(metadata)!.get(id);
        const written = touched.get(metadata)?.get(id) ?? {};
        const untraced = this.#untracedForeignKeys(metadata, { old, written }, initial, touched);
        const followed = old && this.#followParents(metadata, { old, written }, initial, known);
        rows.set(id, { ...row, ...untraced, ...followed });
      }
    }
    return known;
  }

  /** 写过、又看不出后来变没变的外键，照写下的 */
  #untracedForeignKeys(
    metadata: EntityMetadata,
    { old = {}, written }: { readonly old?: Row; readonly written: Row },
    initial: Snapshot,
    touched: ReadonlyMap<EntityMetadata, ReadonlyMap<string, Row>>
  ): Row {
    const untraced: Row = {};
    for (const { properties } of metadata.foreignKeys) {
      if (!properties.some(field => field in written)) continue;
      const last: Row = { ...old, ...written };
      // 原来的上级只影响没写的列；它动的全是下级自己写了的，等于没有痕迹
      const unwritten = properties.filter(field => !(field in written));
      const isTraced =
        this.#hasTouchedParent(metadata, properties, last, initial, touched) ||
        this.#hasTouchedParent(metadata, unwritten, old, initial, touched);
      if (!isTraced) for (const field of properties) untraced[field] = last[field];
    }
    return untraced;
  }

  /** 照 `row` 挂着的上级，或再上一层，动过 `fields` 引用的列没有；空着的列不知道原来是什么，随便对 */
  #hasTouchedParent(
    metadata: EntityMetadata,
    fields: readonly string[],
    row: Row,
    initial: Snapshot,
    touched: ReadonlyMap<EntityMetadata, ReadonlyMap<string, Row>>
  ): boolean {
    return metadata.foreignKeys
      .filter(({ properties }) => properties.some(field => fields.includes(field) && (row[field] ?? null) !== null))
      .some(({ properties, mappedEntity, mappedProperties }) => {
        const [parents, group] = [...initial].find(([{ name }]) => name === mappedEntity)!;
        const isHeldBy = (parent: Row): boolean =>
          mappedProperties.every(
            (field, index) => (row[properties[index]] ?? null) === null || parent[field] === row[properties[index]]
          );
        return [...group].some(([id, parent]) => {
          if (!isHeldBy(parent)) return false;
          const writes = touched.get(parents)?.get(id) ?? {};
          const referenced = mappedProperties.filter((_, index) => fields.includes(properties[index]));
          if (referenced.some(field => field in writes)) return true;
          return this.#hasTouchedParent(parents, referenced, parent, initial, touched);
        });
      });
  }

  /** 一行没写过的外键，跟着原来的上级变成什么 */
  #followParents(
    metadata: EntityMetadata,
    { old, written }: { readonly old: Row; readonly written: Row },
    initial: Snapshot,
    known: Snapshot
  ): Row {
    const followed: Row = {};
    for (const { properties, mappedEntity, mappedProperties, onUpdate } of metadata.foreignKeys) {
      const isWritten = properties.some(field => field in written);
      if (!isWritten) Object.assign(followed, Object.fromEntries(properties.map(field => [field, old[field]])));
      const [parents] = [...initial].filter(([{ name }]) => name === mappedEntity).map(([parent]) => parent);
      const isParent = (row: Row): boolean =>
        mappedProperties.every((field, index) => row[field] === old[properties[index]]);
      const held = properties.every(field => old[field] !== null);
      const parent = held ? [...initial.get(parents)!.values()].find(isParent) : undefined;
      const moved = parent && known.get(parents)!.get(String(parent['id']));
      if (!moved || isParent(moved)) continue;
      const isCleared = onUpdate === 'SET NULL';
      const next = Object.fromEntries(
        properties.map((field, index) => [field, isCleared ? null : moved[mappedProperties[index]]])
      );
      if (!isWritten || properties.every(field => next[field] === { ...old, ...written }[field]))
        Object.assign(followed, next);
    }
    return followed;
  }

  #targetOf(database: DatabaseSync): ModelTarget {
    return {
      rowsOf: metadata => this.#readTable(database, metadata),
      read: async (metadata, ids, fields) => {
        const rows = this.#readTable(database, metadata);
        return ids.flatMap(id => {
          const row = rows.get(String(id));
          return row ? [[id, Object.fromEntries(fields.map(field => [field, row[field]]))] as const] : [];
        });
      },
      write: ({ metadata, row, written }) => {
        if (row.inserted) this.#insert(database, metadata, { id: String(row.id), ...written });
        else this.#update(database, metadata, row.id, written);
      },
      patch: ({ metadata, id, values }) => this.#update(database, metadata, id, values as Row),
      remove: (metadata, ids) =>
        void database
          .prepare(`DELETE FROM ${quote(metadata.name)} WHERE id IN (${placeholders(ids.length)})`)
          .run(...ids.map(String)),
      lift: (metadata, names) => {
        const indexes = this.#indexesOf(metadata).filter(({ name }) => names.includes(name));
        for (const { name } of indexes) database.exec(`DROP INDEX ${quote(`${metadata.name}_${name}`)};`);
        return () => {
          for (const { sql } of indexes) database.exec(sql);
        };
      },
      savepoint: async work => {
        database.exec('SAVEPOINT replay;');
        try {
          await work();
        } catch (error) {
          database.exec('ROLLBACK TO replay; RELEASE replay;');
          throw error;
        }
        database.exec('RELEASE replay;');
      }
    };
  }
}

/** 重放时怎么读写库 */
export interface ModelTarget {
  readonly read: CurrentRowsReader;
  /** 一张表现在的全部行，按主键 */
  rowsOf(metadata: EntityMetadata): ReadonlyMap<string, Row>;
  write(step: ModelStep): void;
  patch(patch: UniqueWriteRowPatch): void;
  remove(metadata: EntityMetadata, ids: readonly AiaoRxEntityId[]): void;
  /** 拆掉几条唯一索引，交回重建它们的办法 */
  lift(metadata: EntityMetadata, names: readonly string[]): () => void;
  /** 失败时退回开始之前 */
  savepoint(work: () => Promise<void>): Promise<void>;
}
