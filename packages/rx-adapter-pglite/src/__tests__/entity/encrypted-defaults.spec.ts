/**
 * 缺省加密列的默认值补全（纯函数）：补的范围与建表 DDL 原先会写的那类默认值同口径。
 */
import { PropertyType, transitionMetadata, type EntityMetadataOptions } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { fillEncryptedDefaults, fillInsertDefaults } from '../../entity/encrypted-defaults.js';

const metadata = transitionMetadata({
  name: 'EncDefaultsUnit',
  properties: [
    { name: 'id', type: PropertyType.uuid, primary: true },
    { name: 'secret', type: PropertyType.string, encrypted: true, default: 'secret-default' },
    { name: 'stampedAt', type: PropertyType.date, encrypted: true, default: 'CURRENT_TIMESTAMP' },
    { name: 'nowAt', type: PropertyType.date, encrypted: true, default: 'now()' },
    { name: 'renamed', columnName: 'renamed_col', type: PropertyType.integer, encrypted: true, default: 7 },
    { name: 'fromFunction', type: PropertyType.string, encrypted: true, default: () => 'from-function' },
    { name: 'blob', type: PropertyType.binary, encrypted: true, nullable: true, default: new Uint8Array([1]) },
    { name: 'noDefault', type: PropertyType.string, encrypted: true, nullable: true },
    { name: 'label', type: PropertyType.string, default: 'plain-default' }
  ]
} as unknown as EntityMetadataOptions);

describe('fillEncryptedDefaults', () => {
  it('按物理列名补上缺省加密列的字面量默认值，当前时刻写法取本次写入的时刻', () => {
    const now = new Date('2026-01-02T03:04:05.000Z');
    const columns: Record<string, unknown> = { id: 'row-1' };

    fillEncryptedDefaults(metadata, columns, now);

    expect(columns).toEqual({
      id: 'row-1',
      secret: 'secret-default',
      stampedAt: now,
      nowAt: now,
      renamed_col: 7
    });
    expect(columns['stampedAt']).toBe(now);
  });

  it('不补函数默认值、binary 列、没有默认值的加密列，也不碰普通列', () => {
    const columns: Record<string, unknown> = {};

    fillEncryptedDefaults(metadata, columns, new Date());

    expect(Object.keys(columns)).not.toContain('fromFunction');
    expect(Object.keys(columns)).not.toContain('blob');
    expect(Object.keys(columns)).not.toContain('noDefault');
    expect(Object.keys(columns)).not.toContain('label');
  });

  it('显式给了值（含 null）的列不动，显式写成 undefined 的按缺省处理', () => {
    const columns: Record<string, unknown> = { secret: null, renamed_col: 0, stampedAt: undefined };

    fillEncryptedDefaults(metadata, columns, new Date('2026-01-02T03:04:05.000Z'));

    expect(columns['secret']).toBeNull();
    expect(columns['renamed_col']).toBe(0);
    expect(columns['stampedAt']).toEqual(new Date('2026-01-02T03:04:05.000Z'));
  });
});

describe('fillInsertDefaults', () => {
  const withTimestamps = transitionMetadata({
    name: 'InsertDefaultsUnit',
    properties: [
      { name: 'id', type: PropertyType.uuid, primary: true },
      { name: 'secret', type: PropertyType.string, encrypted: true, default: 'secret-default' },
      { name: 'seenAt', columnName: 'seen_at', type: PropertyType.date, default: 'CURRENT_TIMESTAMP' },
      { name: 'dueAt', type: PropertyType.date, nullable: true, default: new Date(0) },
      { name: 'label', type: PropertyType.string, default: 'plain-default' }
    ]
  } as unknown as EntityMetadataOptions);

  it('在加密列之外补上默认值是当前时刻的列，其余默认值不碰', () => {
    const now = new Date('2026-01-02T03:04:05.000Z');
    const columns: Record<string, unknown> = { id: 'row-1' };
    fillInsertDefaults(withTimestamps, columns, now);
    expect(columns).toEqual({ id: 'row-1', secret: 'secret-default', seen_at: now });
  });

  it('文本字段默认当前时刻：存 ISO 时间，和 SQLite 系列一样', () => {
    const now = new Date('2026-01-02T03:04:05.000Z');
    const metadata = transitionMetadata({
      name: 'TextTimeUnit',
      properties: [
        { name: 'id', type: PropertyType.uuid, primary: true },
        { name: 'stamp', type: PropertyType.string, default: 'CURRENT_TIMESTAMP' },
        { name: 'secretStamp', type: PropertyType.string, encrypted: true, default: 'CURRENT_TIMESTAMP' }
      ]
    } as unknown as EntityMetadataOptions);
    const columns: Record<string, unknown> = {};
    fillInsertDefaults(metadata, columns, now);
    expect(columns).toEqual({ stamp: now.toISOString(), secretStamp: now.toISOString() });
  });

  it('写明是空的、给了值的不动', () => {
    const given = new Date('2020-01-01T00:00:00.000Z');
    for (const value of [null, given]) {
      const columns: Record<string, unknown> = { secret: 'x', seen_at: value };
      fillInsertDefaults(withTimestamps, columns, new Date());
      expect(columns).toEqual({ secret: 'x', seen_at: value });
    }
  });
});
