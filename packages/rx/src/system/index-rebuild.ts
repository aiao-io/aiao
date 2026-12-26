/**
 * @fileoverview 给旧表建索引时，要用的名字还被旧的索引占着（US-045），两种后端共用。
 *
 * 索引名由表名加字段名、索引名拼成。数据库给列改名时不改索引的名字，去掉声明也不删索引；新的字段再用回旧名字，就会撞上。
 * 旧的那个不能不看就删：改了名的唯一字段可能正靠着它，删掉之后那个字段从此可以重复，也不报错。
 * 怎么读目录是方言，由适配器给出；哪些要重建、哪些换不了只有这一份，两种后端的结论与报错才一样。
 */
import { AiaoRxError } from '../AiaoRxError.js';
import type { EntityMetadata } from '../entity/metadata.interface.js';
import { type ReferencedIndexDeclaration, sameColumns } from './referenced-index.js';

/** 实体声明的索引，以及怎么换掉库里同名的那个。 */
export interface RebuildableIndex extends ReferencedIndexDeclaration {
  /** 单列唯一索引：字段、关系自己的 `unique`，或一对一关系 */
  readonly ofColumn: boolean;
  /** 删掉同名的索引，带分号 */
  readonly drop: string;
  /** 带分号 */
  readonly create: string;
}

/** 库里的一个索引；名字与列名都写成声明里的样子。 */
export interface StoredIndex {
  readonly name: string;
  /** 不在要升级的这张表上时，是它所在的表 */
  readonly otherTable?: string;
  readonly unique: boolean;
  /** 只管一部分行：带谓词的 */
  readonly partial: boolean;
  /** 按索引里的先后；是表达式的那一列没有列名 */
  readonly columns: readonly (string | undefined)[];
}

/** 要重建的索引，与照顺序执行的语句。 */
export interface RebuiltIndexes<Index extends RebuildableIndex> {
  readonly indexes: readonly Index[];
  /** 其中库里已经有同名的、要先删掉的 */
  readonly replaced: readonly Index[];
  /** 先删完再建，每条带分号 */
  readonly statements: readonly string[];
}

/** 管的是整张表的哪几列；带谓词、按表达式建的说不出来。 */
const plainColumns = ({ partial, columns }: StoredIndex): string[] | undefined => {
  const named = columns.filter(column => column !== undefined);
  return partial || named.length < columns.length ? undefined : named;
};

/**
 * 占着名字的索引为什么不能替应用删；能删的没有。
 *
 * 普通索引只影响快慢，不管在哪张表上都能删；唯一索引删了可能丢掉约束，要看得出它在管什么。
 */
const keptReason = (index: RebuildableIndex, stored: StoredIndex): string | undefined => {
  const { otherTable, unique, columns } = stored;
  if (!unique) return undefined;
  if (otherTable !== undefined) return `这个名字已经是 ${otherTable} 的唯一索引`;
  if (plainColumns(stored) || !index.ofColumn || columns.every(column => index.columns.includes(String(column)))) {
    return undefined;
  }
  return '库里叫这个名字的是另一个唯一索引，带着条件或者按表达式建，平台看不出它在管什么';
};

/**
 * 占着名字的索引能不能删掉重建。
 *
 * @param index - 要建的索引
 * @param stored - 库里叫这个名字的索引，不管在哪张表上；没有就是空着
 *
 * @internal
 */
export const canReplaceIndex = (index: RebuildableIndex, stored: StoredIndex | undefined): boolean =>
  stored === undefined || keptReason(index, stored) === undefined;

const assertReplaceable = ({ namespace, name }: EntityMetadata, index: RebuildableIndex, stored: StoredIndex): void => {
  const reason = keptReason(index, stored);
  if (reason === undefined) return;
  throw new AiaoRxError(
    `建不了 ${namespace}/${name} 的索引 ${index.name}：${reason}，不替应用删，库停在升级之前。` +
      `给新的字段、关系或索引换一个名字；不再需要旧的那个，也可以在迁移里执行 ${index.drop.replace(/;$/, '')}。` +
      `再重新连接。`
  );
};

/**
 * 按声明重建几个索引：名字被旧的占着就先删掉旧的，旧的还管着别的唯一字段的，把那个字段自己的索引一起建上。
 *
 * @param metadata - 索引所在的实体
 * @param indexes - 要建的索引
 * @param declared - 实体声明的全部索引，高级索引不在内
 * @param stored - 库里叫这些名字的索引，不管在哪张表上
 * @throws AiaoRxError 名字被另一张表的唯一索引占着，或者看不出占着名字的唯一索引在管哪几列
 *
 * @remarks
 * 一起建上的那个，名字也可能被占着（一连改了几次名），所以一路看到没有新加进来的为止。全部删完再建，
 * 两个字段互换过名字也不会撞。
 *
 * 那个字段现在由归一化的索引管的，也一起建：归一化的相同包含原值相同，建上它就没有丢掉什么。
 *
 * @internal
 */
export const planIndexRebuild = <Index extends RebuildableIndex>(
  metadata: EntityMetadata,
  indexes: readonly Index[],
  declared: readonly Index[],
  stored: readonly StoredIndex[]
): RebuiltIndexes<Index> => {
  const storedAs = new Map(stored.map(index => [index.name, index]));
  const isBuilt = ({ name, columns, normalized }: Index): boolean => {
    const existing = storedAs.get(name);
    if (!existing?.unique || existing.otherTable !== undefined) return false;
    const known = plainColumns(existing);
    // 归一化的索引里是表达式，目录里没有列名；同名的就当成它
    return known ? !normalized && sameColumns(known, columns) : normalized;
  };
  const rebuilt = new Map(indexes.map(index => [index.name, index]));
  // Map 遍历时能走到新加进来的项
  for (const index of rebuilt.values()) {
    const occupant = storedAs.get(index.name);
    if (!occupant) continue;
    assertReplaceable(metadata, index, occupant);
    const known = occupant.unique ? plainColumns(occupant) : undefined;
    if (!known) continue;
    const relocated = declared.find(
      candidate =>
        candidate.name !== index.name &&
        candidate.unique &&
        sameColumns(candidate.columns, known) &&
        !isBuilt(candidate)
    );
    if (relocated && !rebuilt.has(relocated.name)) rebuilt.set(relocated.name, relocated);
  }
  const all = [...rebuilt.values()];
  const replaced = all.filter(({ name }) => storedAs.has(name));
  return {
    indexes: all,
    replaced,
    statements: [...replaced.map(({ drop }) => drop), ...all.map(({ create }) => create)]
  };
};
