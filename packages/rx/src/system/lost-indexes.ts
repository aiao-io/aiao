/**
 * @fileoverview 迁移跑完之后不见了、实体却还声明着的索引（US-045），两种后端共用。
 *
 * 删掉一列，用到它的索引也没了；实体可能还用同一个名字声明着它，只是换了列。不建回来的话唯一约束从此没了，也不报错；
 * 等升级提交之后再建，旧数据里有重复的值时，列已经删掉，新旧两个版本都打不开。所以要在升级的事务里建回来。
 */
import type { ReferencedIndexDeclaration } from './referenced-index.js';

/** 某一刻库里有哪些表、哪些索引。 */
export interface StoredNames {
  /** 表名 → 表改名之后也不变的标识 */
  readonly tables: ReadonlyMap<string, number>;
  /** 有没有叫这个名字的索引；怎么算同名由方言定 */
  readonly hasIndex: (name: string) => boolean;
}

const formerNameOf = (table: string, before: StoredNames, after: StoredNames): string | undefined => {
  if (before.tables.has(table)) return table;
  const id = after.tables.get(table);
  return id === undefined ? undefined : [...before.tables].find(([, former]) => former === id)?.[0];
};

/**
 * 迁移之前就有、现在没有了的索引，按现在的声明列出来。
 *
 * @param table - 表现在的名字，写法与 {@link StoredNames.tables} 相同
 * @param indexesOn - 表叫这个名字时，实体声明的索引；不管叫什么，先后都一样
 * @param before - 迁移之前
 * @param after - 迁移之后
 *
 * @remarks
 * 索引名里带着表名。表这次改了名的，照旧表名拼出来的那个有没有过，才知道是不是丢了；旧名字的还在就不算丢。
 *
 * 从来没有过的不算：后来才声明的索引，旧数据可能早就不满足了。
 *
 * @internal
 */
export const lostIndexes = <Index extends ReferencedIndexDeclaration>(
  table: string,
  indexesOn: (table: string) => readonly Index[],
  before: StoredNames,
  after: StoredNames
): Index[] => {
  const formerName = formerNameOf(table, before, after);
  if (formerName === undefined) return [];
  const former = indexesOn(formerName).map(({ name }) => name);
  return indexesOn(table).filter(
    ({ name }, position) =>
      !after.hasIndex(name) && before.hasIndex(former[position]) && !after.hasIndex(former[position])
  );
};
