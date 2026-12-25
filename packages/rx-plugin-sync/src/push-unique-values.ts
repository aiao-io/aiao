/**
 * @fileoverview 推送排次序时看的唯一值：每条变更之前、之后，一行在每条唯一约束里占着什么。
 *
 * @remarks
 * 压缩之后只剩每行最后的样子，看不出谁先让出、谁后接手，要回到变更日志里认。日志只记写过的字段：几列一起唯一、或带条件的
 * 约束，没写到的那几列从本机现在的行补（{@link rowsToRead}）。算不出一行占着什么值的约束（表达式索引、区间排他）不在这里。
 */
import {
  type AiaoRxChange,
  type AiaoRxEntityId,
  type CheckRule,
  type CheckRuleGroup,
  type EntityMetadata,
  type EntityUniqueConstraint,
  isEntityMatchWhere,
  PropertyType,
  type RuleGroup,
  uniqueConstraintsOf
} from '@aiao/rx';
import type { CompactedPushEntry } from './push-entries.js';

/** 一行里的几个字段 */
export type Row = Readonly<Record<string, unknown>>;

/** 一行在一条约束里占着的值；不占（有空值、不合条件、没有这一行）时为 `undefined` */
type OccupiedValue = string | undefined;

/** 一条唯一约束，给一行就算得出它占着什么 */
interface UniqueKey {
  readonly name: string;
  readonly columns: readonly string[];
  /** 算的时候要看的字段：约束的列，加上条件里用到的 */
  readonly reads: readonly string[];
  /** 空值也算重复 */
  readonly countsNull: boolean;
  readonly valueOf: (row: Row) => OccupiedValue;
}

const typeOf = (metadata: EntityMetadata, field: string): unknown => metadata.propertyMap.get(field)?.type;

const textOf = (type: unknown, value: unknown): OccupiedValue => {
  if (value === null || value === undefined) return undefined;
  if (type === PropertyType.date) return String(new Date(value as string).getTime());
  if (value instanceof Uint8Array) return value.join();
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

/** 同一个值只留一种写法：布尔在有的库里是 0 与 1，大整数在变更里可能是 number */
const plainValueOf = (type: unknown, value: unknown): unknown => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map(item => plainValueOf(type, item));
  if (type === PropertyType.boolean) return Boolean(value);
  return type === PropertyType.bigint ? BigInt(value as bigint) : value;
};

const conditionFieldsOf = (node: CheckRuleGroup | CheckRule): string[] => {
  if ('rules' in node) return node.rules.flatMap(conditionFieldsOf);
  return node.ref === undefined ? [node.field] : [node.field, node.ref];
};

/** 一行满不满足条件唯一索引的条件；和空的一列比，在 SQL 里恒不成立 */
const meets = (metadata: EntityMetadata, node: CheckRuleGroup | CheckRule, row: Row): boolean => {
  if ('rules' in node) {
    const isMet = (rule: CheckRuleGroup | CheckRule): boolean => meets(metadata, rule, row);
    return node.combinator === 'and' ? node.rules.every(isMet) : node.rules.some(isMet);
  }
  const { field, operator, ref } = node;
  const type = typeOf(metadata, field);
  const value = plainValueOf(type, ref === undefined ? node.value : row[ref]);
  if (ref !== undefined && value === null) return false;
  const rules = [{ field, operator, value }] as unknown as RuleGroup<Row>['rules'];
  return isEntityMatchWhere<Row>({ [field]: plainValueOf(type, row[field]) }, { combinator: 'and', rules });
};

const uniqueKeyOf = (metadata: EntityMetadata, { kind, name, fields }: EntityUniqueConstraint): UniqueKey => {
  const index = kind === 'index' || kind === 'conditional' ? metadata.indexMap.get(name) : undefined;
  const where = index?.where;
  const countsNull = index?.normalized === true;
  return {
    name,
    columns: fields,
    reads: [...new Set([...fields, ...(where ? conditionFieldsOf(where) : [])])],
    countsNull,
    valueOf: row => {
      if (where && !meets(metadata, where, row)) return undefined;
      const parts = fields.map(field => textOf(typeOf(metadata, field), row[field]));
      if (!countsNull && parts.includes(undefined)) return undefined;
      return JSON.stringify(parts.map(part => part ?? ''));
    }
  };
};

const uniqueKeysOf = (metadata: EntityMetadata): UniqueKey[] =>
  uniqueConstraintsOf(metadata).map(constraint => uniqueKeyOf(metadata, constraint));

/** 一行在一条唯一约束里占着的值 */
export interface UniqueClaim {
  /** 约束的名字 */
  readonly name: string;
  readonly columns: readonly string[];
  readonly value: string;
  /** 占着它的那一行 */
  readonly row: Row;
}

/**
 * 一行占着哪些唯一值；有空值、不合条件的约束不占，不在里面
 *
 * @param metadata - 这张表
 * @param row - 整行
 */
export const uniqueClaimsOf = (metadata: EntityMetadata, row: Row): UniqueClaim[] =>
  uniqueKeysOf(metadata).flatMap(({ name, columns, valueOf }) => {
    const value = valueOf(row);
    return value === undefined || columns.some(field => row[field] == null) ? [] : [{ name, columns, value, row }];
  });

/**
 * 删上级时把这一列外键改掉，这一行会不会占上别的唯一值
 *
 * @param isNull - 改成空；否则是改成默认值
 * @returns 改成空时，只有空值也算重复、或条件要看这一列的约束才会
 */
export const claimsWhenReleased = (metadata: EntityMetadata, field: string, isNull: boolean): boolean =>
  uniqueKeysOf(metadata).some(
    ({ columns, reads, countsNull }) => reads.includes(field) && (!isNull || countsNull || !columns.includes(field))
  );

/**
 * 这些变更之前的那一行：各个字段取最早那条变更之前的值
 *
 * @param changes - 同一行的变更，按变更号升序
 * @param later - 这些变更之后的行，补上变更没写到的字段
 */
export const rowBefore = (changes: readonly AiaoRxChange[], later?: Row): Row =>
  Object.assign({}, later, ...changes.toReversed().map(({ inversePatch }) => inversePatch));

const writtenFieldsOf = ({ patch, inversePatch }: AiaoRxChange): string[] => [
  ...Object.keys(patch ?? {}),
  ...Object.keys(inversePatch ?? {})
];

/**
 * 日志里看不全、要读本机现在的样子才知道占着什么唯一值的行
 *
 * @param metadata - 这张表
 * @param changes - 这一轮待推的变更
 * @returns 行 id；只有一行碰到某条约束时换不了手，不用读
 */
export const rowsToRead = (metadata: EntityMetadata, changes: readonly AiaoRxChange[]): AiaoRxEntityId[] => {
  const keys = uniqueKeysOf(metadata).filter(({ reads }) => reads.length > 1);
  if (keys.length === 0) return [];
  const rows = [...Map.groupBy(changes, ({ entityId }) => String(entityId)).values()].map(rowChanges => ({
    id: rowChanges[0].entityId as AiaoRxEntityId,
    // 新建与删除记下整行
    isWhole: rowChanges.some(({ type }) => type !== 'UPDATE'),
    written: new Set(rowChanges.flatMap(writtenFieldsOf))
  }));
  const partial = keys.flatMap(({ reads }) => {
    const touching = rows.filter(({ isWhole, written }) => isWhole || reads.some(field => written.has(field)));
    if (touching.length < 2) return [];
    return touching.filter(({ isWhole, written }) => !isWhole && !reads.every(field => written.has(field)));
  });
  return [...new Set(partial)].map(({ id }) => id);
};

/** 换手：段首占着一个唯一值的行让了出来，另一行在那之后用上了它 */
export interface UniqueHandover {
  readonly holder: CompactedPushEntry;
  readonly claimant: CompactedPushEntry;
  /** 最后一次让出是哪条变更 */
  readonly released: number;
  /** 最后一次用上是哪条变更 */
  readonly claimed: number;
}

/** 一条变更之前、之后，这一行在各条约束里占着的值 */
interface Occupancy {
  readonly before: readonly OccupiedValue[];
  readonly after: readonly OccupiedValue[];
}

/** 大小写不分：有的唯一索引不区分大小写，宁可多认。转大写而不转小写，词尾的 `ς` 与 `σ` 才认得出是同一个 */
const folded = (value: string): string => value.toUpperCase();

/** 一张表在一条分支上的变更，逐条记下前后占着的唯一值；切成几段之后不用重算 */
export class UniqueValues {
  readonly #keys: readonly UniqueKey[];
  readonly #reads: ReadonlySet<string>;
  readonly #none: readonly OccupiedValue[];
  readonly #occupancies = new Map<AiaoRxChange, Occupancy>();

  /**
   * @param metadata - 这张表
   * @param changes - 一条分支上的变更，按变更号升序
   * @param laterRowOf - 这些变更之后的行：日志没写到的字段从这里看
   */
  constructor(
    metadata: EntityMetadata,
    changes: readonly AiaoRxChange[],
    laterRowOf: (entityId: string) => Row | undefined
  ) {
    this.#keys = uniqueKeysOf(metadata);
    this.#reads = new Set(this.#keys.flatMap(({ reads }) => reads));
    this.#none = this.#keys.map(() => undefined);
    if (this.#keys.length === 0) return;
    for (const [entityId, rowChanges] of Map.groupBy(changes, change => String(change.entityId))) {
      this.#follow(rowChanges, laterRowOf(entityId));
    }
  }

  /**
   * 这些条目之间的换手
   *
   * @param entries - 一段日志压缩出来的条目
   * @returns 占着的那一行可能是要删的、改掉的，也可能是删掉之后用原来的 id 重建的
   */
  handovers(entries: readonly CompactedPushEntry[]): UniqueHandover[] {
    return this.#keys.flatMap((_, key) => {
      const holders = new Map<string, { holder: CompactedPushEntry; released: number }[]>();
      for (const holder of entries) {
        const release = this.#releasedBy(holder, key);
        if (!release) continue;
        const { value, released } = release;
        const sharing = holders.get(folded(value));
        if (sharing) sharing.push({ holder, released });
        else holders.set(folded(value), [{ holder, released }]);
      }
      if (holders.size === 0) return [];
      return entries.flatMap(claimant => {
        const claim = this.#claimedBy(claimant, key);
        const sharing = (claim && holders.get(folded(claim.value))) ?? [];
        // 让出之前就用上了：只差大小写，并不真的撞
        return sharing
          .filter(({ holder, released }) => holder !== claimant && released < claim!.claimed)
          .map(({ holder, released }) => ({ holder, claimant, released, claimed: claim!.claimed }));
      });
    });
  }

  /**
   * 哪一条写入要的唯一值，正被哪一行逐字占着
   *
   * @param holders - 还没从远端删掉的行
   * @param writes - 要推的新建与修改
   */
  claimOn(
    holders: readonly CompactedPushEntry[],
    writes: readonly CompactedPushEntry[]
  ): { write: CompactedPushEntry; holder: CompactedPushEntry; columns: readonly string[] } | undefined {
    for (const [key, { columns }] of this.#keys.entries()) {
      const occupied = new Map(holders.map(holder => [this.#before(holder)[key], holder]));
      for (const write of writes) {
        const value = this.#after(write)[key];
        const holder = value === undefined ? undefined : occupied.get(value);
        if (holder) return { write, holder, columns };
      }
    }
    return undefined;
  }

  #before = ({ sourceChanges }: CompactedPushEntry): readonly OccupiedValue[] =>
    this.#occupancies.get(sourceChanges[0])!.before;

  #after = ({ sourceChanges }: CompactedPushEntry): readonly OccupiedValue[] =>
    this.#occupancies.get(sourceChanges.at(-1)!)!.after;

  /**
   * 段首占着、段末不占了的值，与最后一次让出的变更号；没有让出时为 `undefined`
   *
   * @remarks
   * 从新建开始的行没有让出过什么：中途用过的值远端没见过。推过一次、回执丢了的看着也像没推过，远端其实占着那个值，
   * 认不出来；这时最坏是远端报唯一冲突，本机的改动都留着。
   */
  #releasedBy(entry: CompactedPushEntry, key: number): { value: string; released: number } | undefined {
    const value = this.#before(entry)[key];
    if (value === undefined || value === this.#after(entry)[key]) return undefined;
    const released = entry.sourceChanges.findLast(change => {
      const { before, after } = this.#occupancies.get(change)!;
      return before[key] === value && after[key] !== value;
    })!;
    return { value, released: released.id };
  }

  /** 段末占着、段首不占的值，与最后一次用上的变更号 */
  #claimedBy(entry: CompactedPushEntry, key: number): { value: string; claimed: number } | undefined {
    const value = this.#after(entry)[key];
    if (value === undefined || value === this.#before(entry)[key]) return undefined;
    const claimed = entry.sourceChanges.findLast(change => this.#occupancies.get(change)!.before[key] !== value)!;
    return { value, claimed: claimed.id };
  }

  #valuesOf(row: Row): readonly OccupiedValue[] {
    return this.#keys.map(({ valueOf }) => valueOf(row));
  }

  /** 沿着一行的变更走一遍 */
  #follow(changes: readonly AiaoRxChange[], later: Row | undefined): void {
    let row = rowBefore(changes, later);
    let values = changes[0].type === 'INSERT' ? this.#none : this.#valuesOf(row);
    for (const change of changes) {
      const before = values;
      if (change.type === 'DELETE') values = this.#none;
      else if (change.type === 'INSERT' || writtenFieldsOf(change).some(field => this.#reads.has(field))) {
        row = change.type === 'INSERT' ? (change.patch as Row) : { ...row, ...(change.patch as Row) };
        values = this.#valuesOf(row);
      }
      this.#occupancies.set(change, { before, after: values });
    }
  }
}
