/**
 * @fileoverview 复合外键引用着旧表的几列时，那几列上要有唯一索引（US-045），两种后端共用。
 *
 * 索引可能是后来的版本才声明的，旧表上还没有。没有它，PostgreSQL 不让建引用它的表；SQLite 照样建，之后外键两头的表
 * 都写不了。怎么读目录是方言，由适配器给出；哪些要建、哪些建不了只有这一份，两种后端的结论与报错才一样。
 */
import { AiaoRxError } from '../AiaoRxError.js';
import { advancedIndexesOf, compileAdvancedIndex } from '../entity/advanced-index.js';
import { getEntityColumnName } from '../entity/entity-field.utils.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import type { StorageDialect } from '../entity/storage-expression.js';
import { declaredColumnNames, type EntityTableColumns } from './column-drift.js';

/** 旧表上被外键引用的几列。 */
export interface ReferencedKey {
  /** 被引用的实体 */
  readonly target: EntityMetadata;
  /** 被引用的物理列名，按外键里的先后 */
  readonly columns: readonly string[];
}

/** 实体声明的一条复合外键，与它在旧表上引用的几列。 */
export interface ReferencedColumns extends ReferencedKey {
  /** 外键所在的实体 */
  readonly metadata: EntityMetadata;
  /** 外键的名字 */
  readonly foreignKey: string;
}

/**
 * 被引用的几列上为什么建不了唯一索引。
 *
 * - `duplicated`：旧数据里有几组重复的值
 * - `undeclared`：实体没有声明外键用得上的唯一索引
 * - `advanced`：声明成了高级索引；它是存储约束，平台不给已有的表补建
 * - `occupied`：声明的索引在库里有个同名、列不同的，正被别的外键用着，换不掉
 */
export type UnindexedReason =
  | { readonly kind: 'duplicated'; readonly groups: number }
  | { readonly kind: 'undeclared' }
  | { readonly kind: 'advanced'; readonly name: string }
  | { readonly kind: 'occupied'; readonly name: string };

/** 被引用的几列上建不了唯一索引。 */
export type UnindexedReference<Reference extends ReferencedKey = ReferencedColumns> = Reference & {
  readonly reason: UnindexedReason;
};

/** 判断要用到的索引声明，两种后端各自的声明都带着这几项。 */
export interface ReferencedIndexDeclaration {
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
  readonly normalized: boolean;
}

/** 读旧表的现状，由适配器给出。 */
export interface ReferencedIndexReader<Index extends ReferencedIndexDeclaration> {
  readonly dialect: StorageDialect;
  /** 库里有没有恰好由这几列组成、外键引用得了的唯一索引；叫什么名字都行，`except` 里的不算 */
  readonly isIndexed: (key: ReferencedKey, except: readonly string[]) => Promise<boolean>;
  /** 库里叫这个名字的索引，是不是有外键正靠着它 */
  readonly isOccupied: (target: EntityMetadata, name: string) => Promise<boolean>;
  /** 实体声明的索引，高级索引不在内 */
  readonly declared: (target: EntityMetadata) => readonly Index[];
  /** 这几列有几组重复的值；带空值的行不算，唯一索引也不管它们 */
  readonly countDuplicates: (key: ReferencedKey) => Promise<number>;
}

/** 要给旧表补建的索引。 */
export interface ReferencedIndexBuild<Index extends ReferencedIndexDeclaration> {
  readonly target: EntityMetadata;
  readonly index: Index;
}

/** 缺的索引里，哪些现在就能建，哪些建不了。 */
export interface ReferencedIndexPlan<
  Index extends ReferencedIndexDeclaration,
  Reference extends ReferencedKey = ReferencedColumns
> {
  readonly build: readonly ReferencedIndexBuild<Index>[];
  readonly blocked: readonly UnindexedReference<Reference>[];
}

const isPrimaryKey = (metadata: EntityMetadata, columns: readonly string[]): boolean =>
  columns.length === 1 &&
  Array.from(metadata.propertyMap.values()).some(
    property => property.columnName === columns[0] && 'primary' in property && property.primary === true
  );

/**
 * 是不是同样的几列，先后不论。
 *
 * @param left - 物理列名
 * @param right - 物理列名
 *
 * @internal
 */
export const sameColumns = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every(column => right.includes(column));

/**
 * 外键在旧表上引用的几列。
 *
 * @param table - 被引用的旧表
 * @param columns - 物理列名；说不出是哪一列的是 `undefined`
 * @returns 引用主键的、有的列还没补上的，都是 `undefined`：前者用不着另外的索引，后者还建不了
 *
 * @internal
 */
export const referencedKeyOf = (
  { metadata: target, missing }: EntityTableColumns,
  columns: readonly (string | undefined)[]
): ReferencedKey | undefined => {
  const present = columns.filter(column => column !== undefined && !missing.includes(column)) as string[];
  return present.length < columns.length || isPrimaryKey(target, present) ? undefined : { target, columns: present };
};

/**
 * 这些实体声明的复合外键，在旧表上引用了哪些列。
 *
 * @param referencing - 外键所在的实体
 * @param tables - 旧表。引用的表不在里面的不列
 * @returns 每条外键最多一项，见 {@link referencedKeyOf}
 *
 * @internal
 */
export const referencedColumnsOf = (
  referencing: readonly EntityMetadata[],
  tables: readonly EntityTableColumns[]
): ReferencedColumns[] =>
  referencing.flatMap(metadata =>
    (metadata.foreignKeys ?? []).flatMap(({ name, mappedNamespace, mappedEntity, mappedProperties }) => {
      const table = tables.find(
        ({ metadata: target }) => target.namespace === mappedNamespace && target.name === mappedEntity
      );
      const key =
        table &&
        referencedKeyOf(
          table,
          mappedProperties.map(field => getEntityColumnName(table.metadata, field))
        );
      return key ? [{ ...key, metadata, foreignKey: name }] : [];
    })
  );

/**
 * 要换掉的索引里，有外键正靠着的就报错：换掉之后，外键两头的表都写不了。
 *
 * @param metadata - 索引所在的实体
 * @param occupied - 正被外键靠着、声明却已经换了列的索引；列是外键在库里引用的
 * @throws AiaoRxError 有这样的索引
 *
 * @internal
 */
export const assertIndexesReplaceable = (
  metadata: EntityMetadata,
  occupied: readonly Pick<ReferencedIndexDeclaration, 'name' | 'columns'>[]
): void => {
  if (occupied.length === 0) return;
  const declared = declaredColumnNames(metadata);
  const renamed = new Set(occupied.flatMap(({ columns }) => columns).filter(column => !declared.includes(column)));
  const advice =
    renamed.size === 0 ?
      '给新的换一个名字；引用它的实体还在用的，原来的索引也要照旧声明。'
    : `外键引用着 ${[...renamed].join('、')}，实体已经没有声明。是迁移把它改名让开、再补一个同名的，外键跟着旧列走了，` +
      '以后新写的行引用不上：不要改名，直接在原来的列上改值。是不再用了的，给新的索引换一个名字。';
  throw new AiaoRxError(
    `换不了 ${metadata.namespace}/${metadata.name} 的索引 ${occupied.map(({ name }) => name).join('、')}：` +
      `声明的列和库里的不一样，库里的那个又有外键正靠着它，删不掉。${advice}再重新连接。`
  );
};

/** 实体把这几列上的唯一索引声明成了高级索引的话，是它的约束名。 */
const advancedIndexName = ({ target, columns }: ReferencedKey, dialect: StorageDialect): string | undefined =>
  advancedIndexesOf(target)
    .map(index => compileAdvancedIndex(target, index, dialect))
    .find(index => index?.unique && sameColumns(index.columns, columns))?.name;

/** 这几列上缺的唯一索引照哪个声明建；建不了就是原因。 */
const missingIndexOf = async <Index extends ReferencedIndexDeclaration>(
  key: ReferencedKey,
  reader: ReferencedIndexReader<Index>
): Promise<{ readonly index: Index } | { readonly reason: UnindexedReason }> => {
  const { target, columns } = key;
  const index = reader
    .declared(target)
    .find(({ unique, normalized, columns: indexed }) => unique && !normalized && sameColumns(indexed, columns));
  if (!index) {
    const name = advancedIndexName(key, reader.dialect);
    return { reason: name === undefined ? { kind: 'undeclared' } : { kind: 'advanced', name } };
  }
  if (await reader.isOccupied(target, index.name)) return { reason: { kind: 'occupied', name: index.name } };
  const groups = await reader.countDuplicates(key);
  return groups === 0 ? { index } : { reason: { kind: 'duplicated', groups } };
};

/**
 * 看被引用的列上缺不缺唯一索引，缺的能不能照声明建。
 *
 * @param references - 被引用的列
 * @param reader - 读旧表的现状
 * @returns 要建的索引不重复；一条都不执行，由调用方决定建不建、报不报错
 *
 * @remarks
 * 建索引要先删掉同名的旧索引，前面算作已有的可能正是它。所以要建的多了一个，就从头再看一遍。
 *
 * @internal
 */
export const planReferencedIndexes = async <Index extends ReferencedIndexDeclaration, Reference extends ReferencedKey>(
  references: readonly Reference[],
  reader: ReferencedIndexReader<Index>
): Promise<ReferencedIndexPlan<Index, Reference>> => {
  const build: ReferencedIndexBuild<Index>[] = [];
  const replacedOf = (target: EntityMetadata): string[] =>
    build.filter(planned => planned.target === target).map(({ index }) => index.name);
  for (;;) {
    const blocked: UnindexedReference<Reference>[] = [];
    const planned = build.length;
    for (const reference of references) {
      const replaced = replacedOf(reference.target);
      if (await reader.isIndexed(reference, replaced)) continue;
      const missing = await missingIndexOf(reference, reader);
      if ('reason' in missing) blocked.push({ ...reference, reason: missing.reason });
      else if (!replaced.includes(missing.index.name)) build.push({ target: reference.target, index: missing.index });
    }
    if (build.length === planned) return { build, blocked };
  }
};
