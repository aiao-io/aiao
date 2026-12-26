import { describe, expect, it } from 'vitest';
import { EntityBase } from '../../entity/entity-base.js';
import { Entity } from '../../entity/entity.decorator.js';
import { PropertyType } from '../../entity/metadata-options.interface.js';
import { getEntityMetadata } from '../../rx-utils.js';
import {
  changesTableStructure,
  columnDefaultsKey,
  fillReplayedValues,
  lacksColumnValues,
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

describe('重放旧的新增记录时缺的字段写什么（US-045 AC#12）', () => {
  const now = new Date('2026-12-26T00:00:00.000Z');
  const valueOf = (declaration: Record<string, unknown>, columnDefaults: Record<string, unknown> = {}) => {
    const row: Record<string, unknown> = {};
    const added = { name: 'added', columnName: 'added', type: PropertyType.string, ...declaration };
    fillReplayedValues(
      { propertyMap: new Map([['added', added]]) } as never,
      row,
      new Map(Object.entries(columnDefaults)),
      now
    );
    return row['added'];
  };

  it('列上有常量默认值：不管现在怎么声明都取它', () => {
    const column = { added: '普通' };
    expect(valueOf({ default: '高' }, column)).toBe('普通');
    expect(valueOf({ default: '高', nullable: true }, column)).toBe('普通');
    expect(valueOf({ nullable: true }, column)).toBe('普通');
    expect(valueOf({ nullable: true }, { added: null })).toBeNull();
    expect(valueOf({ default: () => '算出来的' }, column)).toBe('普通');
    expect(valueOf({ default: 'CURRENT_TIMESTAMP' }, column)).toBe('普通');
  });

  it('列上没有默认值：可空的留空，必填的取现在声明的', () => {
    // 新建的检出位表带着现在声明的默认值，不写就会得到它，所以写明是空
    expect(valueOf({ default: '高', nullable: true })).toBeNull();
    expect(valueOf({ type: PropertyType.date, default: 'CURRENT_TIMESTAMP', nullable: true })).toBeNull();
    expect(valueOf({ nullable: true })).toBeUndefined();
    expect(valueOf({ default: () => 'x', nullable: true })).toBeUndefined();
    expect(valueOf({ default: '高' })).toBe('高');
    expect(valueOf({ default: () => 'x' })).toBe('x');
    expect(valueOf({ type: PropertyType.date, default: 'CURRENT_TIMESTAMP' })).toBe(now);
    expect(valueOf({ default: 'CURRENT_TIMESTAMP' })).toBe(now.toISOString());
    expect(valueOf({})).toBeUndefined();
  });

  it('枚举后来不再有列上的那个值：当作列上没有默认值', () => {
    const kind = { type: PropertyType.enum, enum: ['low', 'high'] };
    expect(valueOf({ ...kind, default: 'low' }, { added: 'high' })).toBe('high');
    expect(valueOf({ ...kind, default: 'low' }, { added: 'normal' })).toBe('low');
    expect(valueOf({ ...kind, default: 'low', nullable: true }, { added: 'normal' })).toBeNull();
    expect(valueOf({ ...kind, nullable: true }, { added: null })).toBeNull();
  });

  it('加密字段不看列上的默认值：可空的不写这一列，必填的取现在声明的', () => {
    expect(valueOf({ encrypted: true, nullable: true, default: '密文' }, { added: '明文' })).toBeUndefined();
    expect(valueOf({ encrypted: true, default: '密文' }, { added: '明文' })).toBe('密文');
  });

  it('交回补了哪些列；记录里给了的、没补的不算，补上的 updatedAt 也不算', () => {
    const metadata = getEntityMetadata(ReplayedNote);
    const row: Record<string, unknown> = { id: 'a', title: undefined, createdAt: null };
    const filled = fillReplayedValues(metadata, row, new Map([['title', '普通']]), now);
    expect([...filled]).toEqual(['note_title']);
    expect(row).toEqual({ id: 'a', title: '普通', createdAt: null, updatedAt: expect.any(Date) });
  });

  it('写入时才求值的必填字段，由调用方给值', () => {
    const added = { name: 'added', columnName: 'added', type: PropertyType.string, default: () => 'x' } as never;
    expect(replayedMissingValue(added, new Map(), () => '调用方给的')).toBe('调用方给的');
  });

  it('只有缺了非加密字段的记录才要读表结构', () => {
    const metadata = getEntityMetadata(ReplayedNote);
    const complete = Object.fromEntries([...metadata.propertyMap.keys()].map(name => [name, null]));
    expect(lacksColumnValues(metadata, complete)).toBe(false);
    expect(lacksColumnValues(metadata, { ...complete, secret: undefined })).toBe(false);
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
