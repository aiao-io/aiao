import {
  AiaoRxCheckViolationError,
  AiaoRxUniqueViolationError,
  compileCheckConstraint,
  compileConditionalUniqueIndex,
  Entity,
  EntityBase,
  getEntityMetadata,
  PropertyType
} from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { toUniqueViolationError, toWriteViolationError } from '../../repository/unique-violation.js';

@Entity({
  name: 'UniqueUnitCategory',
  namespace: 'assets',
  tableName: 'asset_category',
  properties: [
    { name: 'label', columnName: 'name', type: PropertyType.string, unique: true },
    { name: 'code', type: PropertyType.string },
    { name: 'state', type: PropertyType.string },
    { name: 'qty', type: PropertyType.integer }
  ],
  indexes: [
    { name: 'code_state', properties: ['code', 'state'], unique: true },
    {
      name: 'a_rather_long_index_name_that_goes_past_the_limit',
      properties: ['state', 'label'],
      unique: true,
      normalized: true
    },
    {
      name: 'active_code',
      properties: ['code'],
      unique: true,
      where: { combinator: 'and', rules: [{ field: 'state', operator: '=', value: 'active' }] }
    },
    { name: 'state_btree', properties: ['state'], unique: true, method: 'btree' }
  ],
  checks: [{ name: 'qty_positive', rule: { combinator: 'and', rules: [{ field: 'qty', operator: '>', value: 0 }] } }]
})
class UniqueUnitCategory extends EntityBase {}
const metadata = getEntityMetadata(UniqueUnitCategory);

const labelIndex = 'idx_assets_asset_category_label';
const activeCodeIndex = compileConditionalUniqueIndex(metadata, metadata.indexMap.get('active_code')!).name;
const longIndex = 'idx_asset_category_a_rather_long_index_name_that_goes_past_the_limit';
const pgError = (fields: Record<string, unknown>) =>
  Object.assign(new Error(`duplicate key value violates unique constraint "${labelIndex}"`), fields);

describe('toUniqueViolationError', () => {
  it('带 SQLSTATE 与约束名字段：按唯一属性的索引名归到属性', () => {
    const cause = pgError({ code: '23505', constraint: labelIndex });
    const error = toUniqueViolationError(cause, metadata);
    expect(error).toBeInstanceOf(AiaoRxUniqueViolationError);
    expect(error).toMatchObject({ namespace: 'assets', entity: 'UniqueUnitCategory', field: 'label', cause });
  });

  it.each([
    ['worker 模式只剩消息文本', {}],
    ['再包装后 code 换成了转发方自己的错误码', { code: 'statement_failed' }]
  ])('%s：从消息里取约束名', (_case, fields) => {
    const cause = pgError(fields);
    expect(toUniqueViolationError(cause, metadata)).toMatchObject({ field: 'label', cause });
  });

  it.each([
    ['联合唯一索引', 'idx_asset_category_code_state', ['code', 'state']],
    ['名字超过 63 字节的唯一索引，PG 报截断后的名字', longIndex.slice(0, 63), ['state', 'label']],
    ['条件唯一索引', activeCodeIndex, ['code']]
  ])('%s：归到它的全部字段', (_case, constraint, fields) => {
    const cause = pgError({ code: '23505', constraint });
    expect(toUniqueViolationError(cause, metadata)).toMatchObject({
      name: 'AiaoRxUniqueViolationError',
      field: fields[0],
      fields,
      cause
    });
  });

  it.each([
    ['主键', { code: '23505', constraint: 'asset_category_pkey' }],
    ['高级索引', { code: '23505', constraint: 'sx_asset_category_state_btree_00000000' }],
    ['不是本实体唯一属性的索引', { code: '23505', constraint: 'uq_assets_asset_category_label_active' }],
    ['非唯一属性的同形索引名', { code: '23505', constraint: 'idx_assets_asset_category_code' }]
  ])('%s：原样返回', (_case, fields) => {
    const cause = pgError(fields);
    expect(toUniqueViolationError(cause, metadata)).toBe(cause);
  });

  it('不是唯一冲突（CHECK 违约）：原样返回', () => {
    const cause = Object.assign(
      new Error('new row for relation "asset_category" violates check constraint "ck_asset_category_label"'),
      { code: '23514', constraint: 'ck_asset_category_label' }
    );
    expect(toUniqueViolationError(cause, metadata)).toBe(cause);
  });

  it('不是 Error：原样返回', () => {
    expect(toUniqueViolationError('boom', metadata)).toBe('boom');
  });
});

describe('toWriteViolationError', () => {
  it('唯一冲突与 CHECK 违约各归各的错误类，其余原样返回', () => {
    const rows = [{ qty: 0 }];
    const checkName = compileCheckConstraint(metadata, metadata.checkMap.get('qty_positive')!).name;
    const checkViolation = Object.assign(new Error(`violates check constraint "${checkName}"`), {
      code: '23514',
      constraint: checkName
    });
    const other = new Error('connection closed');

    expect(toWriteViolationError(pgError({ code: '23505', constraint: labelIndex }), metadata, rows)).toBeInstanceOf(
      AiaoRxUniqueViolationError
    );
    expect(toWriteViolationError(checkViolation, metadata, rows)).toBeInstanceOf(AiaoRxCheckViolationError);
    expect(toWriteViolationError(other, metadata, rows)).toBe(other);
  });
});
