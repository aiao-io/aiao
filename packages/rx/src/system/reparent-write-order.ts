/**
 * @fileoverview 同一批里改挂与删除的先后：子行先离开，父行再删。
 *
 * 折叠后的净变更看不出当初先挪后删。先删父行，外键动作就落在还没挪走的子行上：`CASCADE` 把它一起删掉、后面的更新落空
 * 而且不报错；`RESTRICT` 在 PG 上当场报错。`SET NULL` 与不带动作的外键不用排：先删也不丢行，更新照样写得下去。
 *
 * 要等的不只是直接的父行：最外层一删，中间各层跟着级联，挪走的子行同样保不住，所以每一层在这一批里要删的上级都等它。
 * 没有离开的子行不在此列，照旧跟着父行走。
 *
 * 这里只找出先后要求，和唯一值换手放进同一张图里排（见 `unique-write-order.ts`）。
 */

import type { AiaoRxEntityId } from '../entity/entity.interface.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { comparable, groupByEntity, readRowsById, type CurrentRowsReader, type RowValues } from './current-rows.js';

/** 一条会连累子行的外键 */
interface ParentReference {
  readonly parent: string;
  /** 子行里的外键字段 */
  readonly fields: readonly string[];
  /** 父行里被引用的字段 */
  readonly parentFields: readonly string[];
  /** 还有子行时不让删父行 */
  readonly restricts: boolean;
}

/** 库里的一行 */
interface RowRef {
  readonly metadata: EntityMetadata;
  readonly id: AiaoRxEntityId;
}

/** 一条写入：写的是哪一行、写下去的字段 */
interface WrittenRow extends RowRef {
  readonly values: RowValues;
}

/** 一行挂在哪一行下面 */
interface ParentRow {
  readonly key: string;
  readonly row: RowRef;
  readonly restricts: boolean;
}

/** {@link collectDepartures} 找出的先后要求；数字是各自清单里的下标。 */
export interface Departures {
  /** 这条写入把子行挪走之后，这一行才能删 */
  readonly leaves: ReadonlyArray<readonly [write: number, removed: number]>;
  /** 都要删，而子行不删、父行就不让删 */
  readonly blocks: ReadonlyArray<readonly [child: number, parent: number]>;
}

const NOTHING: Departures = { leaves: [], blocks: [] };

const entityKeyOf = ({ namespace, name }: EntityMetadata): string => `${namespace}:${name}`;

const rowKeyOf = ({ metadata, id }: RowRef): string => `${entityKeyOf(metadata)}#${String(id)}`;

const parentReferencesOf = (metadata: EntityMetadata): ParentReference[] => {
  const relations = (metadata.foreignKeyRelations ?? []).map(relation => ({
    parent: `${relation.mappedNamespace ?? metadata.namespace}:${relation.mappedEntity}`,
    fields: [`${relation.name}Id`],
    parentFields: ['id'],
    onDelete: relation.onDelete
  }));
  const foreignKeys = (metadata.foreignKeys ?? []).map(foreignKey => ({
    parent: `${foreignKey.mappedNamespace}:${foreignKey.mappedEntity}`,
    fields: foreignKey.properties,
    parentFields: foreignKey.mappedProperties,
    onDelete: foreignKey.onDelete
  }));
  return [...relations, ...foreignKeys]
    .filter(({ onDelete }) => onDelete === 'CASCADE' || onDelete === 'RESTRICT')
    .map(({ onDelete, ...reference }) => ({ ...reference, restricts: onDelete === 'RESTRICT' }));
};

const fieldsOf = (references: readonly ParentReference[]): string[] => [
  ...new Set(references.flatMap(reference => reference.fields))
];

/**
 * 判断一行离没离开父行要看的字段：删父行会连累子行的外键的全部列。
 *
 * @param metadata - 实体元数据
 * @returns 字段名，外键是 `${关系名}Id`
 */
export const parentFieldsOf = (metadata: EntityMetadata): string[] => fieldsOf(parentReferencesOf(metadata));

/**
 * 几个实体都有行要删时，`RESTRICT` 引用着别人的先删。
 *
 * @param removals - 按原次序排列的删除，每一项只含一个实体的行
 * @returns 只在有 `RESTRICT` 引用时换先后；互相引用、排不出先后的保持原样
 *
 * @remarks
 * PG 上 `RESTRICT` 当场检查、不等提交：先删父行，子行就算这一批里也要删，照样报错。只看元数据，不读库。
 */
export const restrictingChildrenFirst = <R extends { readonly metadata: EntityMetadata }>(
  removals: readonly R[]
): R[] => {
  const restricting = removals.map(removal => ({
    removal,
    parents: new Set(
      parentReferencesOf(removal.metadata).flatMap(({ parent, restricts }) => (restricts ? [parent] : []))
    )
  }));
  const ordered = new Set<R>();
  const visited = new Set<R>();
  const visit = (removal: R): void => {
    if (visited.has(removal)) return;
    visited.add(removal);
    const key = entityKeyOf(removal.metadata);
    for (const child of restricting) if (child.parents.has(key)) visit(child.removal);
    ordered.add(removal);
  };
  removals.forEach(visit);
  return [...ordered];
};

/** 外键引用着谁；含 NULL 就是没有引用 */
const targetOf = (fields: readonly string[], row: RowValues): string | undefined => {
  const values = fields.map(field => row[field]);
  if (values.some(value => value === null || value === undefined)) return undefined;
  return JSON.stringify(values.map(comparable));
};

/** 每个实体里，沿着能走到「有行要删的实体」的外键 */
const referencesToward = (
  schema: readonly EntityMetadata[],
  removed: Iterable<EntityMetadata>
): Map<string, ParentReference[]> => {
  const references = schema.map(metadata => [entityKeyOf(metadata), parentReferencesOf(metadata)] as const);
  const leading = new Set(Array.from(removed, entityKeyOf));
  let known: number;
  do {
    known = leading.size;
    for (const [entity, parents] of references) {
      if (parents.some(({ parent }) => leading.has(parent))) leading.add(entity);
    }
  } while (leading.size > known);
  return new Map(references.map(([entity, parents]) => [entity, parents.filter(({ parent }) => leading.has(parent))]));
};

/** 沿外键往上找父行 */
class ParentLookup {
  readonly #read: CurrentRowsReader;
  readonly #entities: ReadonlyMap<string, EntityMetadata>;
  readonly #references: ReadonlyMap<string, ParentReference[]>;
  readonly #removed: ReadonlyMap<EntityMetadata, readonly RowRef[]>;
  /** 按主键以外的字段引用的父行，只在要删的行里认：读库只能按主键读 */
  readonly #byFields = new Map<string, ReadonlyMap<string, RowRef>>();

  constructor(removed: readonly RowRef[], read: CurrentRowsReader, schema: readonly EntityMetadata[]) {
    this.#read = read;
    this.#entities = new Map(schema.map(metadata => [entityKeyOf(metadata), metadata]));
    this.#removed = groupByEntity(removed);
    this.#references = referencesToward(schema, this.#removed.keys());
  }

  referencesOf(metadata: EntityMetadata): readonly ParentReference[] {
    return this.#references.get(entityKeyOf(metadata)) ?? [];
  }

  /** 这一行经这条外键挂在哪一行下面 */
  async parentOf(reference: ParentReference, child: RowValues): Promise<ParentRow | undefined> {
    const target = targetOf(reference.fields, child);
    const metadata = this.#entities.get(reference.parent);
    if (target === undefined || !metadata) return undefined;
    const row =
      reference.parentFields.length === 1 && reference.parentFields[0] === 'id' ?
        { metadata, id: child[reference.fields[0]] as AiaoRxEntityId }
      : (await this.#removedBy(metadata, reference.parentFields)).get(target);
    return row && { key: rowKeyOf(row), row, restricts: reference.restricts };
  }

  /** 同一实体的几行各自挂在哪些行下面 */
  async parentsOf(metadata: EntityMetadata, rows: readonly ParentRow[]): Promise<Array<[string, ParentRow[]]>> {
    const references = this.referencesOf(metadata);
    if (references.length === 0) return rows.map(({ key }) => [key, []]);
    const ids = rows.map(({ row }) => row.id);
    const current = await readRowsById(this.#read, metadata, ids, fieldsOf(references));
    const parents: Array<[string, ParentRow[]]> = [];
    for (const { key, row } of rows) {
      const values = current.get(String(row.id)) ?? {};
      const found = await Promise.all(references.map(reference => this.parentOf(reference, values)));
      parents.push([key, found.filter(parent => parent !== undefined)]);
    }
    return parents;
  }

  async #removedBy(metadata: EntityMetadata, fields: readonly string[]): Promise<ReadonlyMap<string, RowRef>> {
    const key = JSON.stringify([entityKeyOf(metadata), fields]);
    const known = this.#byFields.get(key);
    if (known) return known;
    const rows = [...this.#removed].find(([removed]) => entityKeyOf(removed) === entityKeyOf(metadata))?.[1] ?? [];
    const ids = rows.map(row => row.id);
    const current = ids.length > 0 ? await readRowsById(this.#read, metadata, ids, fields) : new Map();
    const byTarget = new Map<string, RowRef>();
    for (const row of rows) {
      const target = targetOf(fields, current.get(String(row.id)) ?? {});
      if (target !== undefined) byTarget.set(target, row);
    }
    this.#byFields.set(key, byTarget);
    return byTarget;
  }
}

/** 一条写入离开的那一行 */
interface Departure {
  readonly write: number;
  readonly from: ParentRow;
}

/** 哪些写入把行从原来的父行下面挪走了 */
const findDepartures = async (
  writes: ReadonlyArray<WrittenRow | undefined>,
  lookup: ParentLookup,
  read: CurrentRowsReader
): Promise<Departure[]> => {
  const candidates = writes.flatMap((written, write) => {
    if (!written) return [];
    const { metadata, values } = written;
    const references = lookup
      .referencesOf(metadata)
      .filter(({ fields }) => fields.some(field => values[field] !== undefined));
    return references.length === 0 ? [] : [{ metadata, written, write, references }];
  });
  const departures: Departure[] = [];
  for (const [metadata, group] of groupByEntity(candidates)) {
    const ids = group.map(({ written }) => written.id);
    const current = await readRowsById(read, metadata, ids, fieldsOf(group.flatMap(({ references }) => references)));
    for (const { written, write, references } of group) {
      const before = current.get(String(written.id));
      if (!before) continue;
      const after = { ...before, ...written.values };
      const left = references.filter(({ fields }) => targetOf(fields, before) !== targetOf(fields, after));
      const from = await Promise.all(left.map(reference => lookup.parentOf(reference, before)));
      departures.push(...from.filter(parent => parent !== undefined).map(parent => ({ write, from: parent })));
    }
  }
  return departures;
};

/** 从几行出发一层层往上，读出每一行挂在哪些行下面；每一行只读一次 */
const climb = async (start: readonly ParentRow[], lookup: ParentLookup): Promise<Map<string, ParentRow[]>> => {
  const parents = new Map<string, ParentRow[]>();
  let level = start;
  while (level.length > 0) {
    const rows = [...new Map(level.map(parent => [parent.key, parent])).values()];
    const found: Array<[string, ParentRow[]]> = [];
    for (const [metadata, group] of groupByEntity(rows.map(parent => ({ metadata: parent.row.metadata, parent })))) {
      found.push(
        ...(await lookup.parentsOf(
          metadata,
          group.map(({ parent }) => parent)
        ))
      );
    }
    for (const [key, above] of found) parents.set(key, above);
    level = found.flatMap(([, above]) => above).filter(({ key }) => !parents.has(key));
  }
  return parents;
};

/** 一行自己与它的全部上级里，这一批要删的那几行 */
const removedAbove = (
  start: string,
  parents: ReadonlyMap<string, ParentRow[]>,
  removed: ReadonlyMap<string, number>
): number[] => {
  const seen = new Set([start]);
  // Set 一边遍历一边追加，走到没有新的上级为止
  for (const key of seen) for (const parent of parents.get(key) ?? []) seen.add(parent.key);
  return [...seen].flatMap(key => removed.get(key) ?? []);
};

/**
 * 找出改挂与删除之间的先后要求。
 *
 * @param removed - 这一批要删的行
 * @param writes - 这一批的插入与更新；不写行的步骤给 `undefined`
 * @param read - 读库里现在的值，此时这一批还一行没动
 * @param schema - 全部实体的元数据，只在既有删除、又有写入时才取
 * @returns 先后要求；没有子行离开要删的父行时都为空
 */
export const collectDepartures = async (
  removed: readonly RowRef[],
  writes: ReadonlyArray<WrittenRow | undefined>,
  read: CurrentRowsReader,
  schema: () => readonly EntityMetadata[]
): Promise<Departures> => {
  if (removed.length === 0 || writes.every(write => write === undefined)) return NOTHING;
  const lookup = new ParentLookup(removed, read, schema());
  const departures = await findDepartures(writes, lookup, read);
  if (departures.length === 0) return NOTHING;

  const parents = await climb(
    departures.map(({ from }) => from),
    lookup
  );
  const removedIndex = new Map(removed.map((row, index) => [rowKeyOf(row), index]));
  const above = new Map<string, number[]>();
  for (const { from } of departures) {
    if (!above.has(from.key)) above.set(from.key, removedAbove(from.key, parents, removedIndex));
  }
  const blocks = [...parents].flatMap(([key, rows]) => {
    const child = removedIndex.get(key);
    if (child === undefined) return [];
    return rows
      .filter(({ restricts }) => restricts)
      .flatMap(parent => removedIndex.get(parent.key) ?? [])
      .filter(parent => parent !== child)
      .map(parent => [child, parent] as const);
  });
  return {
    leaves: departures.flatMap(({ write, from }) => above.get(from.key)!.map(index => [write, index] as const)),
    blocks
  };
};
