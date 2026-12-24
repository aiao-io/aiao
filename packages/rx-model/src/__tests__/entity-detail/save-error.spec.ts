import { AiaoRxUniqueViolationError, Entity, EntityBase, getEntityMetadata, PropertyType } from '@aiao/rx';
import { I18n } from '@aiao/rx-i18n';
import { expect, it } from 'vitest';
import { formatEntitySaveError } from '../../entity-detail/save-error.js';
import type { FormFieldConfig } from '../../entity-form/interfaces.js';
import { modelEnMessages, modelMessages } from '../../messages.js';

@Entity({
  name: 'AssetCategory',
  namespace: 'assets',
  properties: [
    { name: 'name', type: PropertyType.string, unique: true },
    { name: 'code', type: PropertyType.string }
  ]
})
class AssetCategory extends EntityBase {}

const metadata = getEntityMetadata(AssetCategory);
const nameField: FormFieldConfig = { field: 'name', displayName: '分类名', type: 'string' };
const cause = new Error('UNIQUE constraint failed: assets$asset_category.name');
const conflict = new AiaoRxUniqueViolationError(metadata.namespace, metadata.name, nameField.field, cause);

const NOT_EDITABLE = '有一项不能在此修改的内容与已有数据冲突，请检查关联记录或联系管理员。';
const UNKNOWN = '保存失败，请重试；若仍失败，请联系管理员。已填写内容已保留。';

it('用当前表单字段的显示名提示重名', () => {
  expect(formatEntitySaveError(conflict, metadata, [nameField])).toBe('分类名已存在，请使用其他分类名。');
});

it('用当前语言的字段名和提示解释冲突', () => {
  const runtime = new I18n({
    locale: 'en',
    catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
  });
  expect(formatEntitySaveError(conflict, metadata, [{ ...nameField, displayName: 'Category name' }], runtime)).toBe(
    'Category name is already in use. Use a different Category name.'
  );
  runtime.destroy();
});

it('来自其它实体、不可编辑字段或未归一化的写入错误用受控文案，不露数据库原文', () => {
  const other = new AiaoRxUniqueViolationError('other', metadata.name, nameField.field, cause);
  expect(formatEntitySaveError(other, metadata, [nameField])).toBe(NOT_EDITABLE);
  expect(formatEntitySaveError(conflict, undefined, [nameField])).toBe(NOT_EDITABLE);
  expect(formatEntitySaveError(conflict, metadata, [{ ...nameField, readonly: true }])).toBe(NOT_EDITABLE);
  expect(formatEntitySaveError(conflict, metadata, [{ ...nameField, hidden: true }])).toBe(NOT_EDITABLE);
  expect(formatEntitySaveError(cause, metadata, [nameField])).toBe(UNKNOWN);
  expect(formatEntitySaveError('写入被拒', metadata, [nameField])).toBe(UNKNOWN);
});

it('联合唯一冲突不归到第一个字段：说的是组合已存在，不说「分类名已存在」', () => {
  const combined = new AiaoRxUniqueViolationError(metadata.namespace, metadata.name, nameField.field, cause, [
    nameField.field,
    'code'
  ]);
  const codeField: FormFieldConfig = { field: 'code', displayName: '编码', type: 'string' };
  expect(formatEntitySaveError(combined, metadata, [nameField, codeField])).toBe(
    '分类名和编码的组合已存在，请调整其中一项。'
  );
});
