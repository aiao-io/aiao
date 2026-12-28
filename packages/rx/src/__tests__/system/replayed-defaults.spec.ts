import { describe, expect, it } from 'vitest';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType, RelationKind } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import {
  type ColumnDefaults,
  changesTableStructure,
  columnDefaultsKey,
  fillReplayedValues,
  lacksColumnValues,
  NO_COLUMN_DEFAULTS,
  replayedMissingValue
} from '../../system/replayed-defaults.js';

@Entity({
  name: 'ReplayedNote',
  namespace: 'replay',
  properties: [
    { name: 'title', columnName: 'note_title', type: PropertyType.string },
    { name: 'secret', type: PropertyType.string, encrypted: true, nullable: true },
    { name: 'valueOf', type: PropertyType.string, nullable: true }
  ]
})
class ReplayedNote extends EntityBase {}

const LINK = { kind: RelationKind.MANY_TO_ONE, mappedEntity: 'ReplayedNote', mappedProperty: 'id' } as const;

@Entity({
  name: 'ReplayedLink',
  namespace: 'replay',
  relations: [
    { ...LINK, name: 'from', columnName: 'from_id', nullable: true },
    { ...LINK, name: 'to' },
    { ...LINK, name: 'by', nullable: true, default: 'a' }
  ]
})
class ReplayedLink extends EntityBase {}

describe('重放旧的新增记录时缺的字段写什么（US-045 AC#12）', () => {
  const now = new Date('2026-12-26T00:00:00.000Z');
  /** 只有一列 `added` 的表：列上的默认值，或者另外说明 */
  const columnWith = (values: Record<string, unknown>, others: Partial<ColumnDefaults> = {}): ColumnDefaults => ({
    ...NO_COLUMN_DEFAULTS,
    values: new Map(Object.entries(values)),
    ...others
  });
  const ADDED = new Set(['added']);
  const replay = (declaration: Record<string, unknown>, columnDefaults: ColumnDefaults = NO_COLUMN_DEFAULTS) => {
    const row: Record<string, unknown> = {};
    const added = { name: 'added', columnName: 'added', type: PropertyType.string, ...declaration };
    const metadata = { propertyMap: new Map([[added.name, added]]), foreignKeyNames: [] } as never;
    return { row, ...fillReplayedValues(metadata, row, columnDefaults, now) };
  };
  const valueOf = (...given: Parameters<typeof replay>) => replay(...given).row['added'];

  it('列上有常量默认值：不管现在怎么声明都取它', () => {
    const column = columnWith({ added: '普通' });
    expect(valueOf({ default: '高' }, column)).toBe('普通');
    expect(valueOf({ default: '高', nullable: true }, column)).toBe('普通');
    expect(valueOf({ nullable: true }, column)).toBe('普通');
    expect(valueOf({ nullable: true }, columnWith({ added: null }))).toBeNull();
    expect(valueOf({ default: () => '算出来的' }, column)).toBe('普通');
    expect(valueOf({ default: 'CURRENT_TIMESTAMP' }, column)).toBe('普通');
  });

  it('列上没有默认值：可空的留空，必填的取现在声明的', () => {
    // 新建的检出位表带着现在声明的默认值，列上也可能留着用不上的，不写就会得到它们，所以写明是空
    expect(valueOf({ default: '高', nullable: true })).toBeNull();
    expect(valueOf({ type: PropertyType.date, default: 'CURRENT_TIMESTAMP', nullable: true })).toBeNull();
    expect(valueOf({ nullable: true })).toBeNull();
    expect(valueOf({ default: () => 'x', nullable: true })).toBeNull();
    expect(valueOf({ default: '高' })).toBe('高');
    expect(valueOf({ default: () => 'x' })).toBe('x');
    expect(valueOf({ type: PropertyType.date, default: 'CURRENT_TIMESTAMP' })).toBe(now);
    expect(valueOf({ default: 'CURRENT_TIMESTAMP' })).toBe(now.toISOString());
    expect(valueOf({})).toBeUndefined();
  });

  it('枚举后来不再有列上的那个值：当作列上没有默认值', () => {
    const kind = { type: PropertyType.enum, enum: ['low', 'high'] };
    expect(valueOf({ ...kind, default: 'low' }, columnWith({ added: 'high' }))).toBe('high');
    expect(valueOf({ ...kind, default: 'low' }, columnWith({ added: 'normal' }))).toBe('low');
    expect(valueOf({ ...kind, default: 'low', nullable: true }, columnWith({ added: 'normal' }))).toBeNull();
    expect(valueOf({ ...kind, nullable: true }, columnWith({ added: null }))).toBeNull();
  });

  it('字段后来改成可空，旧表上的列还是非空：写不了空，取现在声明的', () => {
    const notNull = columnWith({}, { notNull: ADDED });
    expect(valueOf({ nullable: true, default: '高' }, notNull)).toBe('高');
    expect(valueOf({ nullable: true, default: () => 'x' }, notNull)).toBe('x');
    expect(valueOf({ nullable: true }, notNull)).toBeUndefined();
    expect(valueOf({ nullable: true, default: '高' }, { ...notNull, values: new Map([['added', '普通']]) })).toBe(
      '普通'
    );
  });

  it('列上的默认值用不上：可空的写明是空，必填的取现在声明的', () => {
    const unusable = columnWith({}, { unusable: ADDED });
    expect(valueOf({ nullable: true }, unusable)).toBeNull();
    expect(valueOf({ default: '高' }, unusable)).toBe('高');
    expect(valueOf({ encrypted: true, nullable: true, default: '密文' }, unusable)).toBeNull();
    expect(valueOf({ encrypted: true, default: '密文' }, unusable)).toBe('密文');
  });

  it('列上的默认值用不上，又空不了、没有别的值：交给写入侧取这一行现在的值，新的行写不进去', () => {
    const unusable = columnWith({}, { unusable: ADDED });
    const kept = { row: {}, filled: new Set(['added']), kept: ['added'] };
    expect(replay({}, unusable)).toEqual(kept);
    expect(replay({ nullable: true }, { ...unusable, notNull: ADDED })).toEqual(kept);
    expect(replay({ encrypted: true }, unusable)).toEqual(kept);
    // 没有默认值的不用管：不写它，非空的列自己会拦下
    expect(replay({})).toEqual({ row: {}, filled: new Set(), kept: [] });
    expect(replay({ default: '高' }, unusable)).toEqual({ row: { added: '高' }, filled: ADDED, kept: [] });
  });

  it('列上留着的文本不是 UUID：对 UUID 字段算用不上；是的照用，大小写都认', () => {
    const uuid = { type: PropertyType.uuid };
    const id = '0198C0DE-0000-7000-8000-00000000000a';
    const text = columnWith({ added: '' });
    expect(valueOf({ ...uuid, nullable: true }, text)).toBeNull();
    expect(valueOf({ ...uuid, default: id }, text)).toBe(id);
    expect(replay(uuid, text)).toEqual({ row: {}, filled: ADDED, kept: ['added'] });
    expect(valueOf(uuid, columnWith({ added: id }))).toBe(id);
    expect(valueOf({ ...uuid, nullable: true }, columnWith({ added: null }))).toBeNull();
    expect(valueOf({ nullable: true }, text)).toBe('');
  });

  it('UUID 字段声明的默认值本来就不是 UUID，与列上的一样：照用；声明已经换掉的不用', () => {
    const uuid = { type: PropertyType.uuid, nullable: true };
    const system = columnWith({ added: 'system' });
    expect(valueOf({ ...uuid, default: 'system' }, system)).toBe('system');
    expect(valueOf({ ...uuid, default: 'other' }, system)).toBeNull();
    expect(valueOf(uuid, system)).toBeNull();
  });

  it('记录里没有外键：写明是空；声明了默认值的、旧表上空不了的，照旧不写', () => {
    const metadata = getEntityMetadata(ReplayedLink);
    const linksOf = (given: Record<string, unknown>, columnDefaults: ColumnDefaults = NO_COLUMN_DEFAULTS) => {
      const row = { ...given };
      const { filled } = fillReplayedValues(metadata, row, columnDefaults, now);
      const { fromId, toId, byId } = row;
      return [
        { fromId, toId, byId },
        [...filled].filter(column => /from|to|by/i.test(column) && !/d_?by/i.test(column))
      ];
    };
    expect(linksOf({})).toEqual([{ fromId: null, toId: null }, ['from_id', 'toId']]);
    expect(linksOf({ fromId: 'b', toId: 'c', byId: 'd' })).toEqual([{ fromId: 'b', toId: 'c', byId: 'd' }, []]);
    const notNull = { ...NO_COLUMN_DEFAULTS, notNull: new Set(['fromId', 'toId']) };
    expect(linksOf({}, notNull)).toEqual([{}, []]);
    const complete = Object.fromEntries([...metadata.propertyMap.keys()].map(name => [name, null]));
    expect(lacksColumnValues(metadata, complete), '要读表结构，才知道旧表上空不空得了').toBe(true);
    expect(lacksColumnValues(metadata, { ...complete, fromId: null, toId: null, byId: null })).toBe(false);
  });

  it('补上的 updatedAt：是这次写入的时刻，已有的行也要跟着变；是空或者固定的值，不能盖掉已有的', () => {
    const updatedAt = { name: 'updatedAt', columnName: 'updated_at', type: PropertyType.date };
    const filledOf = (...given: Parameters<typeof replay>) => [...replay(...given).filled];
    expect(filledOf({ ...updatedAt, default: 'CURRENT_TIMESTAMP' })).toEqual([]);
    expect(filledOf({ ...updatedAt, default: () => now })).toEqual([]);
    expect(filledOf({ ...updatedAt, nullable: true })).toEqual(['updated_at']);
    expect(filledOf({ ...updatedAt, nullable: true, default: () => now })).toEqual(['updated_at']);
    expect(filledOf({ ...updatedAt }, columnWith({ updatedAt: now }))).toEqual(['updated_at']);
  });

  it('交回补了哪些列；记录里给了的、没补的不算，补上的 updatedAt 也不算', () => {
    const metadata = getEntityMetadata(ReplayedNote);
    const row: Record<string, unknown> = { id: 'a', title: undefined, createdAt: null };
    const { filled, kept } = fillReplayedValues(metadata, row, columnWith({ title: '普通' }), now);
    expect([...filled].sort()).toEqual(['createdBy', 'note_title', 'secret', 'updatedBy', 'valueOf']);
    expect(kept).toEqual([]);
    expect(row).toEqual({
      id: 'a',
      title: '普通',
      createdAt: null,
      updatedAt: expect.any(Date),
      createdBy: null,
      updatedBy: null,
      secret: null,
      valueOf: null
    });
  });

  it('写入时才求值的必填字段，由调用方给值', () => {
    const added = { name: 'added', columnName: 'added', type: PropertyType.string, default: () => 'x' } as never;
    expect(replayedMissingValue(added, NO_COLUMN_DEFAULTS, () => '调用方给的')).toBe('调用方给的');
  });

  it('缺了主键之外的字段才要读表结构，加密的也算：列上可能是非空的', () => {
    const metadata = getEntityMetadata(ReplayedNote);
    const complete = Object.fromEntries([...metadata.propertyMap.keys()].map(name => [name, null]));
    expect(lacksColumnValues(metadata, complete)).toBe(false);
    expect(lacksColumnValues(metadata, { ...complete, secret: undefined })).toBe(true);
    expect(lacksColumnValues(metadata, { ...complete, id: undefined })).toBe(false);
    expect(lacksColumnValues(metadata, { ...complete, title: undefined })).toBe(true);
    const inherited = Object.fromEntries(Object.entries(complete).filter(([name]) => name !== 'valueOf'));
    expect(lacksColumnValues(metadata, inherited)).toBe(true);
    expect(columnDefaultsKey(metadata)).toBe('replay:ReplayedNote');
  });

  it('认得出改表结构的语句，重建触发器与索引不算', () => {
    expect(changesTableStructure('SELECT 1; alter  table "note" ADD COLUMN "x"')).toBe(true);
    expect(changesTableStructure('CREATE TABLE "note" ("id")')).toBe(true);
    expect(changesTableStructure('ROLLBACK TO SAVEPOINT "import"')).toBe(true);
    expect(changesTableStructure('DROP TRIGGER IF EXISTS "note_insert"; CREATE INDEX "a" ON "note" ("b")')).toBe(false);
  });
});
