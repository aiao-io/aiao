import { RxDBUniqueViolationError } from '@aiao/rxdb';
import { I18n } from '@aiao/rxdb-i18n';
import { expect, it } from 'vitest';
import { formatEntitySaveError } from '../../entity-detail/save-error.js';
import type { FormFieldConfig } from '../../entity-form/interfaces.js';
import { modelEnMessages, modelMessages } from '../../messages.js';

const metadata = { namespace: 'assets', name: 'AssetCategory' } as const;
const nameField: FormFieldConfig = { field: 'name', displayName: '分类名', type: 'string' };
const cause = new Error('UNIQUE constraint failed: assets$asset_category.name');
const conflict = new RxDBUniqueViolationError(metadata.namespace, metadata.name, nameField.field, cause);

it('用当前表单字段的显示名提示重名', () => {
  expect(formatEntitySaveError(conflict, metadata, [nameField])).toBe('保存失败：分类名已存在，请修改后重试。');
});

it('用当前语言的字段名和提示解释冲突', () => {
  const runtime = new I18n({
    locale: 'en',
    catalogs: [...modelMessages, { locale: 'en', namespace: 'rxdb-model', messages: modelEnMessages }]
  });
  expect(formatEntitySaveError(conflict, metadata, [{ ...nameField, displayName: 'Category name' }], runtime)).toBe(
    'Save failed: Category name is already in use. Change it and try again.'
  );
  runtime.destroy();
});

it('保留来自其它实体、不可编辑字段或未归一化的写入错误', () => {
  const original = `保存失败：${cause.message}`;
  expect(formatEntitySaveError(conflict, { ...metadata, namespace: 'other' }, [nameField])).toBe(original);
  expect(formatEntitySaveError(conflict, metadata, [{ ...nameField, readonly: true }])).toBe(original);
  expect(formatEntitySaveError(conflict, metadata, [{ ...nameField, hidden: true }])).toBe(original);
  expect(formatEntitySaveError(cause, metadata, [nameField])).toBe(original);
  expect(formatEntitySaveError('写入被拒', metadata, [nameField])).toBe('保存失败：写入被拒');
});
