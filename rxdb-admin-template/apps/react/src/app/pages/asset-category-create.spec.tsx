import type { EntityCreateDialogProps } from '@aiao/rxdb-model-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetCategoryCreate } from './asset-category-create';

vi.mock('@aiao/rxdb-i18n-react', () => ({ useI18n: () => ({ t: () => '新建分类' }) }));
vi.mock('@aiao/rxdb-model-react', () => ({
  EntityCreateDialog: ({ metadata, onClose, onFormCreated }: EntityCreateDialogProps) => (
    <div>
      <span>{metadata?.name}</span>
      <button onClick={() => onClose()} type='button'>
        取消
      </button>
      <button
        onClick={() => {
          onFormCreated?.('category-1');
          onClose('saved');
        }}
        type='button'
      >
        保存
      </button>
    </div>
  )
}));

afterEach(cleanup);

it('另开资产分类标准弹窗，取消不选中，保存后回填新记录 ID', () => {
  const select = vi.fn();
  render(<AssetCategoryCreate select={select} />);
  const button = screen.getByRole('button', { name: '新建分类' });
  expect(button.textContent?.trim()).toBe('');
  expect(button.querySelector('svg')).not.toBeNull();
  expect(button.getAttribute('type')).toBe('button');
  fireEvent.click(button);
  expect(screen.getByText('AssetCategory')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(select).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '新建分类' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(select).toHaveBeenCalledExactlyOnceWith('category-1');
  expect(screen.queryByText('AssetCategory')).toBeNull();
});
