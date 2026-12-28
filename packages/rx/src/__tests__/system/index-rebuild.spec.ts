/**
 * @fileoverview 给旧表建索引时名字还被旧的占着（US-045）：哪些一起重建、哪些换不了、报错怎么写。
 *
 * 真实库上的用例在 `rx-adapter-electron` 的 `entity-reused-names.spec.ts`。
 */
import { describe, expect, it } from 'vitest';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { getEntityMetadata } from '../../rx-utils.js';
import {
  assertUniqueValues,
  canRebuildIndex,
  hasUniqueValues,
  planIndexRebuild,
  type RebuildableIndex,
  type StoredIndex
} from '../../system/index-rebuild.js';

@Entity({ name: 'RebuildNote', namespace: 'rebuild', properties: [] })
class RebuildNote extends EntityBase {}

const metadata = getEntityMetadata(RebuildNote);

/** 字段自己的唯一索引 */
const field = (name: string, options: Partial<RebuildableIndex> = {}): RebuildableIndex => ({
  name,
  columns: [name],
  unique: true,
  normalized: false,
  ofColumn: true,
  drop: `DROP ${name};`,
  create: `CREATE ${name};`,
  ...options
});
/** 实体的索引 */
const index = (name: string, columns: readonly string[], options: Partial<RebuildableIndex> = {}): RebuildableIndex =>
  field(name, { columns, unique: false, ofColumn: false, ...options });
/** 库里的唯一索引：叫这个名字，管这几列 */
const stored = (name: string, columns: StoredIndex['columns'], options: Partial<StoredIndex> = {}): StoredIndex => ({
  name,
  columns,
  unique: true,
  partial: false,
  ...options
});

const statementsOf = (
  wanted: readonly RebuildableIndex[],
  others: readonly RebuildableIndex[],
  existing: readonly StoredIndex[]
) => planIndexRebuild(metadata, wanted, [...wanted, ...others], existing).statements;

describe('planIndexRebuild', () => {
  it('名字空着：只建', () => {
    expect(statementsOf([field('code')], [field('slug')], [stored('slug', ['slug'])])).toEqual(['CREATE code;']);
  });

  it('占着名字的是普通索引，或者管的列已经没有唯一声明：删掉再建', () => {
    const expected = ['DROP code;', 'CREATE code;'];

    expect(statementsOf([field('code')], [], [stored('code', ['title'], { unique: false })])).toEqual(expected);
    expect(statementsOf([field('code')], [], [stored('code', ['title'])])).toEqual(expected);
  });

  it('占着名字的还管着别的唯一字段：那个字段自己的索引一起建上，全部删完再建', () => {
    const existing = [stored('slug', ['handle'])];
    const { indexes, replaced, statements } = planIndexRebuild(
      metadata,
      [field('slug')],
      [field('slug'), field('handle')],
      existing
    );

    expect(statements).toEqual(['DROP slug;', 'CREATE slug;', 'CREATE handle;']);
    expect(indexes.map(({ name }) => name)).toEqual(['slug', 'handle']);
    expect(replaced.map(({ name }) => name)).toEqual(['slug']);
  });

  it('那个字段已经有自己的索引：不用再建', () => {
    const existing = [stored('slug', ['handle']), stored('handle', ['handle'])];

    expect(statementsOf([field('slug')], [field('handle')], existing)).toEqual(['DROP slug;', 'CREATE slug;']);
  });

  it('一连改过几次名：一路让下去', () => {
    const existing = [stored('a', ['b']), stored('b', ['c']), stored('c', ['title'], { unique: false })];

    expect(statementsOf([field('a')], [field('b'), field('c')], existing)).toEqual([
      'DROP a;',
      'DROP b;',
      'DROP c;',
      'CREATE a;',
      'CREATE b;',
      'CREATE c;'
    ]);
  });

  it('管的是同样几列就算，先后不论；现在由归一化的索引管的也算，已经有它就不用再建', () => {
    const existing = [stored('code', ['b', 'a'])];
    const pair = index('pair', ['a', 'b'], { unique: true });
    const normalized = { ...pair, normalized: true };

    expect(statementsOf([field('code')], [pair], existing)).toContain('CREATE pair;');
    expect(statementsOf([field('code')], [normalized], existing)).toContain('CREATE pair;');
    const built = [...existing, stored('pair', [undefined, undefined])];
    expect(statementsOf([field('code')], [normalized], built)).not.toContain('CREATE pair;');
  });

  it('名字已经是另一张表的唯一索引：报错点名那张表；是普通索引就删掉再建', () => {
    const unique = stored('code', ['b'], { otherTable: 'note_a' });
    const plain = { ...unique, unique: false };

    expect(() => statementsOf([field('code')], [], [unique])).toThrow(
      /建不了 rebuild\/RebuildNote 的索引 code：这个名字已经是 note_a 的唯一索引.*在迁移里执行 DROP code。/
    );
    expect(statementsOf([field('code')], [], [plain])).toEqual(['DROP code;', 'CREATE code;']);
    expect([[], [unique], [plain]].map(existing => canRebuildIndex(field('code'), [field('code')], existing))).toEqual([
      true,
      false,
      true
    ]);
  });

  it('要一起重建的那个，名字让不开：也算建不了', () => {
    const declared = [field('a'), field('b')];
    const existing = [stored('a', ['b']), stored('b', [undefined])];

    expect(canRebuildIndex(field('a'), declared, existing)).toBe(false);
    expect(canRebuildIndex(field('a'), declared, [stored('a', ['b'])])).toBe(true);
  });

  describe('不区分大小写的唯一索引', () => {
    const plainPair = index('pair', ['a'], { unique: true });
    const normalizedPair = index('pair_ci', ['a'], { unique: true, normalized: true });
    const normalizedCode = stored('code', ['a'], { normalized: true });
    const builtBy = (others: readonly RebuildableIndex[], existing: readonly StoredIndex[]) =>
      planIndexRebuild(metadata, [field('code')], [field('code'), ...others], existing)
        .indexes.map(({ name }) => name)
        .slice(1);

    it('占着名字的是归一化的：先换成同样归一化的，没有才换成不归一化的', () => {
      expect(builtBy([plainPair, normalizedPair], [normalizedCode])).toEqual(['pair_ci']);
      expect(builtBy([plainPair], [normalizedCode])).toEqual(['pair']);
      expect(builtBy([], [normalizedCode])).toEqual([]);
    });

    it('同样的列已经有一个建好的：什么都不搬；不归一化的顶不了归一化的', () => {
      const plain = stored('pair', ['a']);
      const normalized = stored('pair_ci', ['a'], { normalized: true });

      expect(builtBy([plainPair, normalizedPair], [stored('code', ['a']), plain])).toEqual([]);
      expect(builtBy([plainPair, normalizedPair], [stored('code', ['a']), normalized])).toEqual([]);
      expect(builtBy([plainPair, normalizedPair], [normalizedCode, normalized])).toEqual([]);
      expect(builtBy([plainPair, normalizedPair], [normalizedCode, plain])).toEqual(['pair_ci']);
      expect(builtBy([plainPair], [normalizedCode, plain])).toEqual([]);
    });

    it('占着名字的不归一化，同名的那个声明成了归一化的、库里还是旧的样子：同样几列照样有人管，不搬', () => {
      const outdated = stored('pair_ci', ['a']);

      expect(builtBy([normalizedPair], [stored('code', ['a']), outdated])).toEqual([]);
      expect(builtBy([plainPair, normalizedPair], [stored('code', ['a']), outdated])).toEqual([]);
      expect(builtBy([normalizedPair], [normalizedCode, outdated])).toEqual(['pair_ci']);
      expect(builtBy([normalizedPair], [stored('code', ['a']), { ...outdated, unique: false }])).toEqual(['pair_ci']);
    });

    it('占着名字的不归一化：先换成不归一化的，旧数据一定满足；只剩归一化的才换它', () => {
      expect(builtBy([normalizedPair, plainPair], [stored('code', ['a'])])).toEqual(['pair']);
      expect(builtBy([normalizedPair], [stored('code', ['a'])])).toEqual(['pair_ci']);
    });

    it('库里同名的那个管的是别的列，或者归一化与否不一样：不算建好', () => {
      expect(builtBy([normalizedPair], [normalizedCode, stored('pair_ci', ['b'], { normalized: true })])).toEqual([
        'pair_ci'
      ]);
      expect(builtBy([normalizedPair], [normalizedCode, stored('pair_ci', ['a'])])).toEqual(['pair_ci']);
    });
  });

  describe('不管末尾空格的唯一索引', () => {
    const trimmed = { ignoresTrailingSpaces: true };
    const occupant = stored('code', ['a'], trimmed);
    const [handle, plain] = [field('handle', { columns: ['a'], ...trimmed }), index('plain', ['a'], { unique: true })];
    const builtBy = (others: readonly RebuildableIndex[], ...existing: readonly StoredIndex[]) =>
      planIndexRebuild(metadata, [field('code')], [field('code'), ...others], existing)
        .indexes.map(({ name }) => name)
        .slice(1);

    it('占着名字的是它：由同样不管空格的接，原样比的顶不了', () => {
      expect(builtBy([plain, handle], occupant)).toEqual(['handle']);
      expect(builtBy([plain, handle], occupant, stored('plain', ['a']))).toEqual(['handle']);
      expect(builtBy([plain, handle], occupant, stored('handle', ['a'], trimmed))).toEqual([]);
      expect(builtBy([plain], occupant)).toEqual(['plain']);
    });

    it('占着名字的是原样比的：先换成原样比的，只剩不管空格的才换它', () => {
      expect(builtBy([handle, plain], stored('code', ['a']))).toEqual(['plain']);
      expect(builtBy([handle], stored('code', ['a']))).toEqual(['handle']);
    });
  });

  it('同样几列上还有一个不再声明的唯一索引：照样管着，不硬建更严的；别的表上的、不唯一的、管一部分行的不算', () => {
    const normalized = index('title_ci', ['title'], { unique: true, normalized: true });
    const builtWith = (other: StoredIndex) =>
      planIndexRebuild(metadata, [field('code')], [field('code'), normalized], [stored('code', ['title']), other])
        .indexes.map(({ name }) => name)
        .slice(1);

    expect(builtWith(stored('retired', ['title']))).toEqual([]);
    for (const options of [{ otherTable: 'note_a' }, { unique: false }, { partial: true }]) {
      expect(builtWith(stored('retired', ['title'], options))).toEqual(['title_ci']);
    }
  });

  it.each([
    ['按表达式建的', stored('code', [undefined])],
    ['只管一部分行的', stored('code', ['title'], { partial: true })]
  ])('占着名字的唯一索引看不出在管什么，%s：报错给出删掉它的语句', (_how, existing) => {
    expect(() => statementsOf([field('code')], [], [existing])).toThrow(/在迁移里执行 DROP code。/);
  });

  it('看不出在管什么，但用的就是这一列，或者要建的是实体自己的同名索引：照样换掉', () => {
    const expected = ['DROP code;', 'CREATE code;'];

    expect(statementsOf([field('code')], [], [stored('code', ['code'], { partial: true })])).toEqual(expected);
    expect(statementsOf([index('code', ['a'])], [], [stored('code', [undefined])])).toEqual(expected);
  });
});

describe('旧数据满不满足要建的唯一索引', () => {
  const pair = index('pair_ci', ['a', 'b'], { unique: true, normalized: true });
  const rebuilt = (indexes: readonly RebuildableIndex[], successors: readonly (readonly [string, string])[] = []) => ({
    indexes,
    successors: new Map(successors)
  });
  const groups = (counts: Record<string, number>) => async (counted: RebuildableIndex) => counts[counted.name] ?? 0;

  it('没有重复的值就放行；普通索引不查', async () => {
    const plain = index('plain', ['a']);

    await assertUniqueValues(metadata, rebuilt([field('code'), plain]), groups({ plain: 3 }));
    expect(await hasUniqueValues(rebuilt([field('code'), plain]), groups({ plain: 3 }))).toBe(true);
    expect(await hasUniqueValues(rebuilt([field('code'), plain]), groups({ code: 1 }))).toBe(false);
  });

  it('有重复：写明实体、索引、列、几组与办法', async () => {
    await expect(assertUniqueValues(metadata, rebuilt([field('code')]), groups({ code: 2 }))).rejects.toThrow(
      '建不了 rebuild/RebuildNote 的唯一索引 code：code 里有 2 组重复的值，库停在升级之前。' +
        '在迁移里先把重复的值改成不同的，或者删掉多余的行。再重新连接。'
    );
  });

  it('这个索引不管末尾的空格：说明一声，不然看不出哪几个值重复', async () => {
    const padded = field('code', { ignoresTrailingSpaces: true });

    await expect(assertUniqueValues(metadata, rebuilt([padded]), groups({ code: 1 }))).rejects.toThrow(
      'code 里有 1 组重复的值（末尾的空格不算），库停在升级之前。'
    );
  });

  it('是为了让出名字才建的：说明名字要给谁用，也可以换名字', async () => {
    const check = assertUniqueValues(
      metadata,
      rebuilt([field('code'), pair], [['pair_ci', 'code']]),
      groups({ pair_ci: 1 })
    );

    await expect(check).rejects.toThrow('a、b 里有 1 组重复的值（它不分大小写，空值也算相同）');
    await expect(check).rejects.toThrow('这几列原来由 code 管着，这个名字现在要给新的索引用。');
    await expect(check).rejects.toThrow('也可以给新的字段、关系或索引换一个名字');
  });
});
