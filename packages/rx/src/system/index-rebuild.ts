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
  /** 比的时候不管末尾的空格 */
  readonly ignoresTrailingSpaces?: boolean;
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
  /** 按索引里的先后；是表达式的那一列没有列名，看得出是归一化的除外 */
  readonly columns: readonly (string | undefined)[];
  /** 看得出是归一化的 */
  readonly normalized?: boolean;
  /** 比的时候不管末尾的空格 */
  readonly ignoresTrailingSpaces?: boolean;
}

/** 要重建的索引，与照顺序执行的语句。 */
export interface RebuiltIndexes<Index extends RebuildableIndex> {
  readonly indexes: readonly Index[];
  /** 其中库里已经有同名的、要先删掉的 */
  readonly replaced: readonly Index[];
  /** 其中接替旧索引的：索引名 → 旧索引的名字，这个名字要让给别的索引用 */
  readonly successors: ReadonlyMap<string, string>;
  /** 先删完再建，每条带分号 */
  readonly statements: readonly string[];
}

/** 管的是整张表的哪几列；带谓词的、按别的表达式建的说不出来。 */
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
  return '库里叫这个名字的是另一个唯一索引，带着条件或者按别的表达式建，平台看不出它在管什么';
};

const assertReplaceable = (
  { namespace, name }: EntityMetadata,
  index: RebuildableIndex,
  stored: StoredIndex | undefined
): void => {
  const reason = stored && keptReason(index, stored);
  if (reason === undefined) return;
  throw new AiaoRxError(
    `建不了 ${namespace}/${name} 的索引 ${index.name}：${reason}，不替应用删，库停在升级之前。` +
      `给新的字段、关系或索引换一个名字；不再需要旧的那个，也可以在迁移里执行 ${index.drop.replace(/;$/, '')}。` +
      `再重新连接。`
  );
};

/** 唯一索引怎么算相同，从松到严：原样比，不管末尾的空格，归一化。后两种谁也不包含谁。 */
const EQUALITIES = ['exact', 'trimmed', 'normalized'] as const;
type Equality = (typeof EQUALITIES)[number];

const equalityOf = ({
  normalized,
  ignoresTrailingSpaces
}: Pick<StoredIndex, 'normalized' | 'ignoresTrailingSpaces'>): Equality => {
  if (normalized) return 'normalized';
  return ignoresTrailingSpaces ? 'trimmed' : 'exact';
};

/**
 * 换掉一个唯一索引之后，它管的那几列由哪个声明接着管；别的索引接得住的，或者没有声明管这几列的，是 `undefined`。
 *
 * 旧的比原样比严，又有同样严的声明，就要由同样严的接：换成松的，原来不许的值从此写得进去。
 *
 * 其余的，同样几列上有哪种都接得住，还声不声明、与声明的是不是同一种都不要紧：索引后来才声明成归一化的，库里还是旧的
 * 样子，硬要换成更严的，旧数据可能不满足。一个都没有时先找最松的，旧数据多半满足它。
 *
 * @param held - 同样几列上别的唯一索引，换完之后仍在的与这次要建的
 */
const successorOf = <Index extends RebuildableIndex>(
  occupant: StoredIndex,
  known: readonly string[],
  declared: readonly Index[],
  held: ReadonlySet<Equality>
): Index | undefined => {
  const candidates = declared.filter(
    ({ name, unique, columns }) => name !== occupant.name && unique && sameColumns(columns, known)
  );
  const equality = equalityOf(occupant);
  const equal = candidates.find(candidate => equalityOf(candidate) === equality);
  if (equality !== 'exact' && equal) return held.has(equality) ? undefined : equal;
  if (held.size > 0) return undefined;
  return EQUALITIES.flatMap(kind => candidates.filter(candidate => equalityOf(candidate) === kind))[0];
};

/** 按表达式建的索引，与声明的归一化索引同名的，就当成它：平台认不出别的写法，也不该因此重建一遍。 */
const asDeclared = (stored: StoredIndex, declared: readonly RebuildableIndex[]): StoredIndex => {
  if (stored.partial || plainColumns(stored)) return stored;
  const same = declared.find(({ name, normalized }) => normalized && name === stored.name);
  return same ? { ...stored, columns: same.columns, normalized: true } : stored;
};

/** 要重建的一个索引，与眼下占着它名字的那个。 */
interface Rebuild<Index extends RebuildableIndex> {
  readonly index: Index;
  readonly occupant: StoredIndex | undefined;
  /** 接替的旧索引叫什么；不是为了接替才建的没有 */
  readonly former?: string;
}

/**
 * 要建的索引，加上让出名字之后要一起建的。
 *
 * 一起建上的那个，名字也可能被占着（一连改了几次名），所以一路看到没有新加进来的为止。
 */
const withSuccessors = <Index extends RebuildableIndex>(
  indexes: readonly Index[],
  declared: readonly Index[],
  stored: readonly StoredIndex[]
): Rebuild<Index>[] => {
  const storedAs = new Map(stored.map(index => [index.name, index]));
  const rebuilds = new Map<string, Rebuild<Index>>(
    indexes.map(index => [index.name, { index, occupant: storedAs.get(index.name) }])
  );
  const heldOn = (known: readonly string[]): ReadonlySet<Equality> => {
    const kept = stored
      .filter(({ name, unique, otherTable }) => unique && otherTable === undefined && !rebuilds.has(name))
      .map(index => asDeclared(index, declared));
    const building = Array.from(rebuilds.values(), ({ index }) => index).filter(({ unique }) => unique);
    return new Set([
      ...kept.filter(index => sameColumns(plainColumns(index) ?? [], known)).map(equalityOf),
      ...building.filter(({ columns }) => sameColumns(columns, known)).map(equalityOf)
    ]);
  };
  // Map 遍历时能走到新加进来的项
  for (const { index, occupant } of rebuilds.values()) {
    const known = occupant?.unique ? plainColumns(occupant) : undefined;
    const successor = occupant && known && successorOf(occupant, known, declared, heldOn(known));
    if (!successor || rebuilds.has(successor.name)) continue;
    rebuilds.set(successor.name, { index: successor, occupant: storedAs.get(successor.name), former: index.name });
  }
  return [...rebuilds.values()];
};

/**
 * 一个索引现在能不能按声明重建：占着名字的删得掉，要一起重建的那些也是。
 *
 * @param index - 要建的索引
 * @param declared - 实体声明的全部索引，高级索引不在内
 * @param stored - 库里的索引，同 {@link planIndexRebuild}
 *
 * @internal
 */
export const canRebuildIndex = <Index extends RebuildableIndex>(
  index: Index,
  declared: readonly Index[],
  stored: readonly StoredIndex[]
): boolean =>
  withSuccessors([index], declared, stored).every(
    rebuild => rebuild.occupant === undefined || keptReason(rebuild.index, rebuild.occupant) === undefined
  );

/**
 * 按声明重建几个索引：名字被旧的占着就先删掉旧的，旧的还管着别的列的，把那几列自己的索引一起建上。
 *
 * @param metadata - 索引所在的实体
 * @param indexes - 要建的索引
 * @param declared - 实体声明的全部索引，高级索引不在内
 * @param stored - 库里叫这些名字的索引，不管在哪张表上；还有这张表上别的唯一索引，不再声明的也算
 * @throws AiaoRxError 名字被另一张表的唯一索引占着，或者看不出占着名字的唯一索引在管哪几列
 *
 * @remarks
 * 全部删完再建，两个字段互换过名字也不会撞。
 *
 * 只剩更严的声明接得住旧索引时，也建它：归一化的、不管末尾空格的，相同都包含原值相同，建上它没有丢掉什么。
 * 旧数据可能不满足它，建之前用 {@link assertUniqueValues} 查。
 *
 * @internal
 */
export const planIndexRebuild = <Index extends RebuildableIndex>(
  metadata: EntityMetadata,
  indexes: readonly Index[],
  declared: readonly Index[],
  stored: readonly StoredIndex[]
): RebuiltIndexes<Index> => {
  const rebuilds = withSuccessors(indexes, declared, stored);
  for (const { index, occupant } of rebuilds) assertReplaceable(metadata, index, occupant);
  const all = rebuilds.map(({ index }) => index);
  const replaced = rebuilds.flatMap(({ index, occupant }) => (occupant ? [index] : []));
  return {
    indexes: all,
    replaced,
    successors: new Map(rebuilds.flatMap(({ index, former }) => (former === undefined ? [] : [[index.name, former]]))),
    statements: [...replaced.map(({ drop }) => drop), ...all.map(({ create }) => create)]
  };
};

/** 数一个唯一索引眼里有几组重复的值，由适配器给出；不归一化的，带空值的行不算。 */
export type CountDuplicates<Index extends RebuildableIndex> = (index: Index) => Promise<number>;

/** 这个索引眼里哪些值也算相同；与原样比没有差别的是空串。 */
const looseEquality = ({ normalized, ignoresTrailingSpaces }: RebuildableIndex): string => {
  if (normalized) return '（它不分大小写，空值也算相同）';
  return ignoresTrailingSpaces ? '（末尾的空格不算）' : '';
};

const uniqueIndexes = <Index extends RebuildableIndex>({ indexes }: Pick<RebuiltIndexes<Index>, 'indexes'>): Index[] =>
  indexes.filter(({ unique }) => unique);

/**
 * 旧数据满不满足要建的这些唯一索引。
 *
 * @param rebuilt - 要建的索引
 * @param countDuplicates - 数重复的值
 *
 * @internal
 */
export const hasUniqueValues = async <Index extends RebuildableIndex>(
  rebuilt: Pick<RebuiltIndexes<Index>, 'indexes'>,
  countDuplicates: CountDuplicates<Index>
): Promise<boolean> => {
  for (const index of uniqueIndexes(rebuilt)) if ((await countDuplicates(index)) > 0) return false;
  return true;
};

/**
 * 确认旧数据满足马上要建的唯一索引：不先查的话，数据库只说撞了哪个索引，看不出是哪个实体、为什么现在要建、怎么改。
 *
 * @param metadata - 索引所在的实体
 * @param rebuilt - 马上要建的索引
 * @param countDuplicates - 数重复的值
 * @throws AiaoRxError 有重复的值
 *
 * @internal
 */
export const assertUniqueValues = async <Index extends RebuildableIndex>(
  { namespace, name }: EntityMetadata,
  rebuilt: Pick<RebuiltIndexes<Index>, 'indexes' | 'successors'>,
  countDuplicates: CountDuplicates<Index>
): Promise<void> => {
  for (const index of uniqueIndexes(rebuilt)) {
    const groups = await countDuplicates(index);
    if (groups === 0) continue;
    const former = rebuilt.successors.get(index.name);
    throw new AiaoRxError(
      `建不了 ${namespace}/${name} 的唯一索引 ${index.name}：${index.columns.join('、')} 里有 ${groups} 组重复的值${looseEquality(index)}，` +
        `库停在升级之前。${former === undefined ? '' : `这几列原来由 ${former} 管着，这个名字现在要给新的索引用。`}` +
        `在迁移里先把重复的值改成不同的，或者删掉多余的行` +
        `${former === undefined ? '' : '；也可以给新的字段、关系或索引换一个名字'}。再重新连接。`
    );
  }
};
