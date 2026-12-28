/**
 * @packageDocumentation
 * 拉取的事务里读业务行：库里现在的样子，和这一批落库之后的样子。
 *
 * @remarks
 * 合并没推的改动、留住或补回父行之前，要知道写下去会不会与别的行撞上、外键指着的行还在不在。
 * 业务表在整批一次写入之前一行都没动，所以库里的行一个事务里只读一次，落库之后的样子由它加上定下要写的算出来。
 */
import {
  breaksExclusion,
  compileExclusionConstraint,
  getEntityColumnName,
  getEntityMetadata,
  getEntityStatus,
  matchCheckRuleGroup,
  parseAiaoRxChangeKey,
  parseEntityFieldValue,
  PropertyType,
  quoteSqlIdentifier,
  repositoryKey,
  sqlStringLiteral,
  uniqueConstraintsOf,
  uniqueKeyOf,
  uniqueWriteFieldsOf,
  type AiaoRxEntityId,
  type EntityExclusionMetadata,
  type EntityMetadata,
  type EntityType,
  type EntityUniqueConstraint,
  type RuleGroup,
  type SwitchVersionActions,
  type TransactionExecutor
} from '@aiao/rx';
import { chunk } from '@aiao/utils';
import { REFERENCE_QUERY_CHUNK, referencingWhere } from './bucket-cleanup-references.js';
import { localIdCandidates } from './entity-id-candidates.js';
import type { Row } from './pending-merge.js';
import type { ActionType } from './pull-conflict-utils.js';
import { repositoryOf } from './pull-deleted-parents.js';

/** 整行里的编号 */
export const idOf = (row: Row): AiaoRxEntityId => row['id'] as AiaoRxEntityId;

/** 整行去掉编号：变更里编号另有一处 */
export const withoutId = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([field]) => field !== 'id'));

/**
 * 日志里的一行，换成库里读出来的样子：日期在日志里是字符串，读出来是 `Date`，不换就比不出相等
 *
 * @param EntityClass - 这一行的实体
 * @param row - 整行，或者其中几个字段
 */
export const asStored = (EntityClass: EntityType, row: Row): Row => {
  const { propertyMap } = getEntityMetadata(EntityClass);
  const isDate = (field: string): boolean => propertyMap.get(field)?.type === PropertyType.date;
  return Object.fromEntries(
    Object.entries(row).map(([field, value]) => [field, isDate(field) ? parseEntityFieldValue('date', value) : value])
  );
};

/** 按什么值找行：外键指着的那几列、唯一约束的列、区间排他的相等列 */
export interface RowLookup {
  /** 同一个实体里不重复的名字 */
  readonly name: string;
  /** 写了哪些字段，这个值就可能变 */
  readonly fields: readonly string[];
  /** 一行占的值；不占时为 `undefined` */
  readonly keyOf: (row: Row) => string | undefined;
  /** 在库里找时比的列 */
  readonly compared: readonly string[];
  /** 索引比的是不分大小写、空值当空串的文本 */
  readonly normalized?: boolean;
}

/**
 * 按这几列的值找行；有一列是空的，就没有指着谁
 *
 * @param fields - 外键的 `mappedProperties`
 */
export const valuesLookup = (fields: readonly string[]): RowLookup => ({
  name: `values ${fields.join()}`,
  fields,
  keyOf: row => {
    const values = fields.map(field => row[field]);
    if (values.some(value => value == null)) return undefined;
    return JSON.stringify(values.map(value => (value instanceof Date ? value.toISOString() : String(value))));
  },
  compared: fields
});

/** 不能由两行一起占着的值 */
interface Rivalry extends RowLookup {
  /** 占着同一个值的两行是不是真的撞上 */
  readonly excludes: (row: Row, other: Row) => boolean;
}

const uniqueRivalry = (metadata: EntityMetadata, constraint: EntityUniqueConstraint): Rivalry => ({
  name: `${constraint.kind} ${constraint.name}`,
  fields: uniqueWriteFieldsOf(metadata),
  keyOf: row => uniqueKeyOf(metadata, constraint, row),
  compared: constraint.fields,
  normalized:
    (constraint.kind === 'index' || constraint.kind === 'conditional') &&
    metadata.indexMap.get(constraint.name)?.normalized === true,
  excludes: () => true
});

const exclusionRivalry = (metadata: EntityMetadata, exclusion: EntityExclusionMetadata): Rivalry => {
  const compiled = compileExclusionConstraint(metadata, exclusion);
  const lookup = valuesLookup(exclusion.equal);
  return {
    ...lookup,
    name: `exclusion ${exclusion.name}`,
    fields: [...exclusion.equal, ...exclusion.ranges.flatMap(({ from, to }) => [from, to])],
    excludes: (row, other) => breaksExclusion(compiled, row, other)
  };
};

const RIVALRIES = new WeakMap<EntityType, readonly Rivalry[]>();

const rivalriesOf = (EntityClass: EntityType): readonly Rivalry[] => {
  const known = RIVALRIES.get(EntityClass);
  if (known) return known;
  const metadata = getEntityMetadata(EntityClass);
  const rivalries = [
    ...uniqueConstraintsOf(metadata).map(constraint => uniqueRivalry(metadata, constraint)),
    ...[...metadata.exclusionMap.values()].map(exclusion => exclusionRivalry(metadata, exclusion))
  ];
  RIVALRIES.set(EntityClass, rivalries);
  return rivalries;
};

/** 写了哪些字段，一行就可能与别的行撞上：唯一约束与区间排他的列；都没有声明时为空 */
export const rivalFieldsOf = (EntityClass: EntityType): ReadonlySet<string> =>
  new Set(rivalriesOf(EntityClass).flatMap(({ fields }) => fields));

/**
 * 一行过不过得了实体的检查规则；判不出来的当作过得了，由数据库去判
 *
 * @param row - 整行
 */
export const passesChecks = (EntityClass: EntityType, row: Row): boolean => {
  const metadata = getEntityMetadata(EntityClass);
  return metadata.checks.every(({ rule }) => matchCheckRuleGroup(metadata, rule, row) !== false);
};

/** 是不是按编号找 */
export const isById = ({ fields }: RowLookup): boolean => fields.length === 1 && fields[0] === 'id';

/** 库里的业务行，见模块说明 */
export class StoredRows {
  readonly #executor: TransactionExecutor;
  /** 实体 → 行编号 → 行；查过、没有的是 `undefined` */
  readonly #rows = new Map<EntityType, Map<string, Row | undefined>>();
  /** 实体 → 找法 → 值 → 占着它的行 */
  readonly #holders = new Map<EntityType, Map<string, Map<string, Row[]>>>();

  /** @param executor - 拉取所在的事务 */
  constructor(executor: TransactionExecutor) {
    this.#executor = executor;
  }

  /**
   * 按条件读
   *
   * @returns 库里的值。用户在内存里改了、还没保存的不在里面：那些不能写进变更日志，更不能推上去
   */
  async find(EntityClass: EntityType, where: RuleGroup<object>): Promise<Row[]> {
    const known = this.#rowsOf(EntityClass);
    const entities = (await this.#executor.getRepository(EntityClass).find({ where } as never)) as object[];
    return entities.map(entity => {
      const row = getEntityStatus(entity as InstanceType<EntityType>).origin as Row;
      known.set(String(idOf(row)), row);
      return row;
    });
  }

  /** 把这些行一次读进来，之后逐行取就不再查库 */
  async load(EntityClass: EntityType, ids: readonly AiaoRxEntityId[]): Promise<void> {
    const known = this.#rowsOf(EntityClass);
    const missing = new Map(ids.filter(id => !known.has(String(id))).map(id => [String(id), id]));
    for (const some of chunk([...missing], REFERENCE_QUERY_CHUNK)) {
      const value = some.flatMap(([, id]) => localIdCandidates(id));
      for (const [id] of some) known.set(id, undefined);
      await this.find(EntityClass, { combinator: 'and', rules: [{ field: 'id', operator: 'in', value }] } as never);
    }
  }

  /** 这一行；没有时为 `undefined` */
  async byId(EntityClass: EntityType, id: AiaoRxEntityId): Promise<Row | undefined> {
    await this.load(EntityClass, [id]);
    return this.#rowsOf(EntityClass).get(String(id));
  }

  /** 占着这些值的行一次读进来，之后逐行取就不再查库 */
  async loadHolders(EntityClass: EntityType, lookup: RowLookup, rows: readonly Row[]): Promise<void> {
    if (isById(lookup)) {
      const ids = rows.map(idOf).filter(id => id != null);
      await this.load(EntityClass, ids);
      return;
    }
    const holders = this.#holdersOf(EntityClass, lookup);
    const missing = new Map<string, Row>();
    for (const row of rows) {
      const key = lookup.keyOf(row);
      if (key !== undefined && !holders.has(key)) missing.set(key, row);
    }
    for (const some of chunk([...missing], REFERENCE_QUERY_CHUNK)) {
      for (const [key] of some) holders.set(key, []);
      const found = await this.#findHolders(
        EntityClass,
        lookup,
        some.map(([, row]) => row)
      );
      // 条件唯一索引只管 `where` 命中的行，查出来的还得再算一遍占的是什么值
      for (const held of found) holders.get(lookup.keyOf(held) ?? '')?.push(held);
    }
  }

  /** 占着同一个值的行 */
  async holding(EntityClass: EntityType, lookup: RowLookup, row: Row): Promise<readonly Row[]> {
    await this.loadHolders(EntityClass, lookup, [row]);
    if (!isById(lookup)) return this.#holdersOf(EntityClass, lookup).get(lookup.keyOf(row) ?? '') ?? [];
    const held = this.#rowsOf(EntityClass).get(String(idOf(row)));
    return held ? [held] : [];
  }

  #rowsOf(EntityClass: EntityType): Map<string, Row | undefined> {
    const known = this.#rows.get(EntityClass) ?? new Map<string, Row | undefined>();
    this.#rows.set(EntityClass, known);
    return known;
  }

  #holdersOf(EntityClass: EntityType, { name }: RowLookup): Map<string, Row[]> {
    const lookups = this.#holders.get(EntityClass) ?? new Map<string, Map<string, Row[]>>();
    const holders = lookups.get(name) ?? new Map<string, Row[]>();
    this.#holders.set(EntityClass, lookups.set(name, holders));
    return holders;
  }

  #findHolders(
    EntityClass: EntityType,
    { compared, normalized }: RowLookup,
    rows: readonly Row[]
  ): Promise<readonly Row[]> {
    if (normalized) return this.#findByText(EntityClass, compared, rows);
    return this.find(EntityClass, referencingWhere({ properties: compared, mappedProperties: compared }, rows));
  }

  /** `normalized` 的索引比的是 `lower(COALESCE(CAST(列 AS TEXT), ''))`，仓库的查询条件写不出来 */
  async #findByText(EntityClass: EntityType, fields: readonly string[], rows: readonly Row[]): Promise<readonly Row[]> {
    const metadata = getEntityMetadata(EntityClass);
    const columnOf = (field: string): string => quoteSqlIdentifier(getEntityColumnName(metadata, field)!);
    const isHeldBy =
      (row: Row) =>
      (field: string): string => {
        const text = sqlStringLiteral(String(row[field] ?? ''));
        return `lower(COALESCE(CAST(${columnOf(field)} AS TEXT), '')) = lower(${text})`;
      };
    const conditions = rows.map(row => `(${fields.map(isHeldBy(row)).join(' AND ')})`);
    const found = await this.#executor.query(
      `SELECT ${columnOf('id')} FROM ${this.#executor.tableRef(EntityClass)} WHERE ${conditions.join(' OR ')}`
    );
    const ids = found.rows.map(([id]) => id as AiaoRxEntityId);
    await this.load(EntityClass, ids);
    const known = this.#rowsOf(EntityClass);
    return ids.map(id => known.get(String(id))).filter(held => held !== undefined);
  }
}

/** 定下要写的一行 */
export interface PlannedRow {
  /** 在 `SwitchVersionActions` 里的键 */
  readonly key: string;
  readonly id: AiaoRxEntityId;
  readonly type: ActionType;
  readonly patch: Row;
}

/** 写了它，占的值可能就变了 */
const touches = (planned: PlannedRow | undefined, { fields }: RowLookup): boolean =>
  planned !== undefined && (planned.type !== 'UPDATE' || fields.some(field => Object.hasOwn(planned.patch, field)));

/** 这一批要写的都落库之后的业务行。要写的变了，就换一个新的 */
export class PulledRows {
  readonly #stored: StoredRows;
  /** 仓库 → 行编号 → 要写什么 */
  readonly #planned = new Map<string, Map<string, PlannedRow>>();
  /** 仓库与找法 → 值 → 这一批写出来、占着它的行 */
  readonly #written = new Map<string, Promise<ReadonlyMap<string, readonly Row[]>>>();

  /**
   * @param stored - 库里的行
   * @param batches - 定下要写的，合起来算
   */
  constructor(stored: StoredRows, batches: readonly SwitchVersionActions[]) {
    this.#stored = stored;
    for (const { deletes, updates, inserts } of batches) {
      this.#plan('DELETE', deletes);
      this.#plan('UPDATE', updates);
      this.#plan('INSERT', inserts);
    }
  }

  /** 一个实体要写的，按行编号 */
  plannedFor(EntityClass: EntityType): ReadonlyMap<string, PlannedRow> {
    return this.#planned.get(repositoryKey(repositoryOf(EntityClass))) ?? new Map<string, PlannedRow>();
  }

  /** 落库之后的这一行；那时没有它了，或者从来没有，为 `undefined` */
  async byId(EntityClass: EntityType, id: AiaoRxEntityId): Promise<Row | undefined> {
    const planned = this.plannedFor(EntityClass).get(String(id));
    if (planned?.type === 'DELETE') return undefined;
    const stored = await this.#stored.byId(EntityClass, id);
    if (!planned || (planned.type === 'UPDATE' && !stored)) return stored;
    return { id, ...stored, ...asStored(EntityClass, planned.patch) };
  }

  /**
   * 占着同一个值的行
   *
   * @param row - 值从它身上取
   * @returns 落库之后还在的，和这一批要删的
   */
  async holding(
    EntityClass: EntityType,
    lookup: RowLookup,
    row: Row
  ): Promise<{ readonly staying: readonly Row[]; readonly leaving: readonly Row[] }> {
    const key = lookup.keyOf(row);
    if (key === undefined) return { staying: [], leaving: [] };
    if (isById(lookup)) return this.#holdingId(EntityClass, idOf(row));
    const planned = this.plannedFor(EntityClass);
    const plannedOf = (held: Row): PlannedRow | undefined => planned.get(String(idOf(held)));
    const stored = await this.#stored.holding(EntityClass, lookup, row);
    const written = (await this.#writtenBy(EntityClass, lookup)).get(key) ?? [];
    return {
      staying: [...stored.filter(held => !touches(plannedOf(held), lookup)), ...written],
      leaving: stored.filter(held => plannedOf(held)?.type === 'DELETE')
    };
  }

  /** 可能与这些行撞上的一次读进来，之后逐行问 {@link clashes} 就不再查库 */
  async loadRivals(EntityClass: EntityType, rows: readonly Row[]): Promise<void> {
    for (const rivalry of rivalriesOf(EntityClass)) await this.#stored.loadHolders(EntityClass, rivalry, rows);
  }

  /**
   * 这一行落库之后，会不会与别的行撞上唯一约束或区间排他
   *
   * @param row - 整行，带编号
   */
  async clashes(EntityClass: EntityType, row: Row): Promise<boolean> {
    for (const rivalry of rivalriesOf(EntityClass))
      if ((await this.#rivalsBy(EntityClass, rivalry, row)).length > 0) return true;
    return false;
  }

  /** {@link clashes} 撞上的是哪些行 */
  async rivalsOf(EntityClass: EntityType, row: Row): Promise<Row[]> {
    const rivals: Row[] = [];
    for (const rivalry of rivalriesOf(EntityClass)) rivals.push(...(await this.#rivalsBy(EntityClass, rivalry, row)));
    return rivals;
  }

  async #rivalsBy(EntityClass: EntityType, rivalry: Rivalry, row: Row): Promise<Row[]> {
    const { staying } = await this.holding(EntityClass, rivalry, row);
    return staying.filter(other => String(idOf(other)) !== String(idOf(row)) && rivalry.excludes(row, other));
  }

  #plan(type: ActionType, changes: SwitchVersionActions['inserts']): void {
    for (const [key, { patch }] of changes) {
      const [namespace, entity, id] = parseAiaoRxChangeKey(key);
      const name = repositoryKey({ namespace, entity });
      const rows = this.#planned.get(name) ?? new Map<string, PlannedRow>();
      this.#planned.set(name, rows.set(String(id), { key, id, type, patch: (patch ?? {}) as Row }));
    }
  }

  async #holdingId(
    EntityClass: EntityType,
    id: AiaoRxEntityId
  ): Promise<{ readonly staying: readonly Row[]; readonly leaving: readonly Row[] }> {
    const after = await this.byId(EntityClass, id);
    if (after) return { staying: [after], leaving: [] };
    const stored = await this.#stored.byId(EntityClass, id);
    return { staying: [], leaving: stored ? [stored] : [] };
  }

  #writtenBy(EntityClass: EntityType, lookup: RowLookup): Promise<ReadonlyMap<string, readonly Row[]>> {
    const name = `${repositoryKey(repositoryOf(EntityClass))} ${lookup.name}`;
    const known = this.#written.get(name) ?? this.#indexWritten(EntityClass, lookup);
    this.#written.set(name, known);
    return known;
  }

  async #indexWritten(EntityClass: EntityType, lookup: RowLookup): Promise<ReadonlyMap<string, readonly Row[]>> {
    const planned = [...this.plannedFor(EntityClass).values()];
    const ids = planned.filter(row => row.type !== 'DELETE' && touches(row, lookup)).map(({ id }) => id);
    await this.#stored.load(EntityClass, ids);
    const index = new Map<string, Row[]>();
    for (const id of ids) {
      const row = await this.byId(EntityClass, id);
      const key = row && lookup.keyOf(row);
      if (key !== undefined) index.set(key, [...(index.get(key) ?? []), row!]);
    }
    return index;
  }
}
