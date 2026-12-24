import {
  AiaoRxCheckViolationError,
  AiaoRxUniqueViolationError,
  compileCheckConstraint,
  compileConditionalUniqueIndex,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType,
  WorktreeTableSet
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { toUniqueViolationError, toWriteViolationError } from '../../repository/unique-violation.js';
import { AiaoRxAdapterSqliteError } from '../../sqlite-core.utils.js';
import { get_storage_object_name } from '../../table-name-resolver.js';

@Entity({
  name: 'UniqueUnitAsset',
  namespace: 'assets',
  tableName: 'asset',
  properties: [
    { name: 'label', columnName: 'name', type: PropertyType.string, unique: true },
    { name: 'category', type: PropertyType.string },
    { name: 'code', columnName: 'asset_code', type: PropertyType.string },
    { name: 'state', type: PropertyType.string },
    { name: 'qty', type: PropertyType.integer }
  ],
  indexes: [
    { name: 'category_code', properties: ['category', 'code'], unique: true },
    { name: 'path', properties: ['category', 'label'], unique: true, normalized: true },
    {
      name: 'active_code',
      properties: ['code'],
      unique: true,
      normalized: true,
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'active' }] }
    },
    { name: 'state_btree', properties: ['state'], unique: true, method: 'btree' }
  ],
  checks: [{ name: 'qty_positive', rule: { combinator: 'and', rules: [{ field: 'qty', operator: '>', value: 0 }] } }]
})
class UniqueUnitAsset extends EntityBase {}

const metadata = getEntityMetadata(UniqueUnitAsset);
const { MAIN } = WorktreeTableSet;
const shadow = WorktreeTableSet.of('wt_unit', [UniqueUnitAsset]);
const activeCodeIndex = compileConditionalUniqueIndex(metadata, metadata.indexMap.get('active_code')!).name;

const conflictOn = (target: string, prefix = ''): AiaoRxAdapterSqliteError =>
  new AiaoRxAdapterSqliteError(`${prefix}UNIQUE constraint failed: ${target}`);

describe('toUniqueViolationError', () => {
  it.each([
    ['唯一属性（物理列名不同）', 'assets$asset.name', ['label']],
    ['联合唯一索引', 'assets$asset.category, assets$asset.asset_code', ['category', 'code']],
    ['normalized 唯一索引报索引名', `index 'idx_assets$asset_path'`, ['category', 'label']],
    ['normalized 的条件唯一索引报索引名', `index '${activeCodeIndex}'`, ['code']]
  ])('%s：归到字段', (_case, target, fields) => {
    const cause = conflictOn(target);
    const error = toUniqueViolationError(cause, metadata, MAIN);
    expect(error).toBeInstanceOf(AiaoRxUniqueViolationError);
    expect(error).toMatchObject({
      namespace: 'assets',
      entity: 'UniqueUnitAsset',
      field: fields[0],
      fields,
      cause
    });
  });

  it.each([
    ['唯一属性', 'assets$asset$wt_unit.name', ['label']],
    ['条件唯一索引', `index '${get_storage_object_name(activeCodeIndex, metadata, shadow)}'`, ['code']]
  ])('影子表的%s：按影子表集的物理名比对，主表集的名字对不上', (_case, target, fields) => {
    const cause = conflictOn(target);
    expect(toUniqueViolationError(cause, metadata, shadow)).toMatchObject({ fields });
    expect(toUniqueViolationError(cause, metadata, MAIN)).toBe(cause);
  });

  it.each([
    ['回显整条 SQL', `sqlite-wasm step failed for SQL "INSERT INTO t": `],
    [
      'oo1 引擎带错误码',
      `sqliteai exec failed for SQL "INSERT INTO t": SQLITE_CONSTRAINT_UNIQUE: sqlite3 result code 2067: `
    ],
    [
      '回显的 SQL 里有同样的文字',
      `exec failed for SQL "VALUES ('UNIQUE constraint failed: assets$asset.asset_code')": `
    ]
  ])('消息前缀（%s）不影响识别', (_case, prefix) => {
    expect(toUniqueViolationError(conflictOn('assets$asset.name', prefix), metadata, MAIN)).toMatchObject({
      fields: ['label']
    });
  });

  it.each([
    ['主键', conflictOn('assets$asset.id')],
    ['高级索引', conflictOn('assets$asset.state')],
    ['其他表的同名列', conflictOn('other$asset.name')],
    ['没有声明的联合约束', conflictOn('assets$asset.name, assets$asset.asset_code')],
    ['列顺序不同', conflictOn('assets$asset.asset_code, assets$asset.category')],
    ['没有声明的索引名', conflictOn(`index 'idx_assets$asset_other'`)],
    [
      '唯一冲突的文字只出现在回显的 SQL 里',
      new AiaoRxAdapterSqliteError(
        `exec failed for SQL "VALUES ('UNIQUE constraint failed: assets$asset.name')": database is locked`
      )
    ],
    ['不是 Error', 'UNIQUE constraint failed: assets$asset.name']
  ])('%s：原样返回', (_case, cause) => {
    expect(toUniqueViolationError(cause, metadata, MAIN)).toBe(cause);
  });
});

describe('toWriteViolationError', () => {
  it('唯一冲突与 CHECK 违约各归各的错误类，其余原样返回', () => {
    const rows = [{ qty: 0 }];
    const checkName = compileCheckConstraint(metadata, metadata.checkMap.get('qty_positive')!).name;
    const locked = new AiaoRxAdapterSqliteError('database is locked');

    expect(toWriteViolationError(conflictOn('assets$asset.name'), metadata, MAIN, rows)).toBeInstanceOf(
      AiaoRxUniqueViolationError
    );
    expect(
      toWriteViolationError(new AiaoRxAdapterSqliteError(`CHECK constraint failed: ${checkName}`), metadata, MAIN, rows)
    ).toBeInstanceOf(AiaoRxCheckViolationError);
    expect(toWriteViolationError(locked, metadata, MAIN, rows)).toBe(locked);
  });
});
