import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PopoverSelect } from '../../../query-builder/popover-select/popover-select';

const options = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma' }
];

describe('PopoverSelect（真实组件）', () => {
  it('显示当前选项、自定义占位和最小宽度', () => {
    const { rerender } = render(<PopoverSelect options={options} selected='beta' minWidth='12rem' />);
    expect(screen.getByRole('button', { name: 'Beta' }).style.minWidth).toBe('12rem');
    rerender(<PopoverSelect options={options} selected='missing' placeholder='请选择操作符' />);
    expect(screen.getByRole('button', { name: '请选择操作符' })).toBeTruthy();
  });

  it('搜索忽略大小写与前后空格，选择后关闭且恢复焦点', async () => {
    const onSelectChange = vi.fn();
    render(<PopoverSelect options={options} onSelectChange={onSelectChange} />);
    const trigger = screen.getByRole('button', { name: '请选择' });
    trigger.focus();
    fireEvent.click(trigger);
    const search = await screen.findByRole('combobox');
    fireEvent.input(search, { target: { value: '  bEtA ' } });
    expect(
      within(screen.getByRole('listbox'))
        .getAllByRole('option')
        .map(option => option.textContent)
    ).toEqual(['Beta']);
    fireEvent.click(screen.getByRole('option', { name: 'Beta' }));
    expect(onSelectChange).toHaveBeenCalledExactlyOnceWith('beta');
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('空结果不会提交，Escape 关闭；重新打开恢复全部选项', async () => {
    const onSelectChange = vi.fn();
    render(<PopoverSelect options={options} onSelectChange={onSelectChange} />);
    const trigger = screen.getByRole('button', { name: '请选择' });
    fireEvent.click(trigger);
    const search = await screen.findByRole('combobox');
    fireEvent.input(search, { target: { value: 'no match' } });
    expect(screen.getByText('无匹配项')).toBeTruthy();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onSelectChange).not.toHaveBeenCalled();
    search.focus();
    fireEvent.keyDown(search, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('combobox')).toBeNull());
    fireEvent.click(trigger);
    expect(await screen.findAllByRole('option')).toHaveLength(3);
  });
});
