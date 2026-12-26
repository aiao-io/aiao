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
  canReplaceIndex,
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
    expect([undefined, unique, plain].map(existing => canReplaceIndex(field('code'), existing))).toEqual([
      true,
      false,
      true
    ]);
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
