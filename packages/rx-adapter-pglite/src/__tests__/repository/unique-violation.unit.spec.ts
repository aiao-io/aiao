import { AiaoRxUniqueViolationError, Entity, EntityBase, getEntityMetadata, PropertyType } from '@aiao/rx';
import { describe, expect, it } from 'vitest';
import { toUniqueViolationError } from '../../repository/unique-violation.js';

@Entity({
  name: 'UniqueUnitCategory',
  namespace: 'assets',
  tableName: 'asset_category',
  properties: [
    { name: 'label', columnName: 'name', type: PropertyType.string, unique: true },
    { name: 'code', type: PropertyType.string }
  ]
})
class UniqueUnitCategory extends EntityBase {}
const metadata = getEntityMetadata(UniqueUnitCategory);

const labelIndex = 'idx_assets_asset_category_label';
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
