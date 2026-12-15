import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount } from './test-utils.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const input = () => screen.getByTestId('admin-palette-input') as HTMLInputElement;
const options = () => screen.queryAllByTestId('admin-palette-option');

/** 打开面板并等 ui-sdk 对话框渲染出内容。 */
async function openPalette(shell: { palette: { open(): void } }): Promise<void> {
  await act(async () => shell.palette.open());
  await screen.findByTestId('admin-palette');
}
const typeQuery = (value: string) => fireEvent.input(input(), { target: { value } });
const selected = () => options().filter(option => option.getAttribute('data-highlighted') !== null);

describe('CommandPalette', () => {
  it('Ctrl+K 打开（ui-sdk 模态对话框），输入框是 combobox，空查询显示菜单建议', async () => {
    const { fakeWindow, shell } = mount();
    expect(screen.queryByTestId('admin-palette')).toBeNull();
    await act(async () => void fakeWindow.press({ key: 'k', ctrlKey: true }));
    expect(shell.palette.value.open).toBe(true);
    expect(await screen.findByTestId('admin-palette')).toBeTruthy();
    expect(input().getAttribute('role')).toBe('combobox');
    expect(options().map(option => option.textContent)).toContain('资产实体');
  });

  it('输入查询过滤并高亮；方向键移动高亮项；回车导航并关闭', async () => {
    const { shell, navigated } = mount();
    await openPalette(shell);
    await act(async () => void typeQuery('分类'));
    expect(options()).toHaveLength(1);
    expect(options()[0].querySelector('mark')?.textContent).toBe('分类');
    await waitFor(() => expect(selected()).toEqual([options()[0]]));
    await act(async () => void typeQuery('资产'));
    expect(options().length).toBeGreaterThan(1);
    await waitFor(() => expect(selected()).toEqual([options()[0]]));
    await act(async () => void fireEvent.keyDown(input(), { key: 'ArrowDown' }));
    expect(selected()).toEqual([options()[1]]);
    await act(async () => void fireEvent.keyDown(input(), { key: 'ArrowUp' }));
    await act(async () => void fireEvent.keyDown(input(), { key: 'ArrowUp' }));
    expect(selected()).toEqual([options().at(-1)]);
    await act(async () => void fireEvent.keyDown(input(), { key: 'Enter' }));
    expect(navigated).toHaveLength(1);
    expect(shell.palette.value.open).toBe(false);
  });

  it('输入法组合中的回车交给输入法：不执行；组合结束后回车照常执行', async () => {
    const { shell, navigated } = mount();
    await openPalette(shell);
    await act(async () => void typeQuery('资产'));
    expect(options().length).toBeGreaterThan(1);
    await act(async () => void fireEvent.keyDown(input(), { key: 'Enter', isComposing: true }));
    expect(navigated).toEqual([]);
    expect(shell.palette.value.open).toBe(true);
    await act(async () => void fireEvent.keyDown(input(), { key: 'Enter' }));
    expect(navigated).toHaveLength(1);
    expect(shell.palette.value.open).toBe(false);
  });

  it('点击条目执行命令', async () => {
    const { shell } = mount();
    await openPalette(shell);
    await act(async () => void typeQuery('锁屏'));
    await act(async () => void fireEvent.click(options()[0]));
    expect(shell.lock.locked.value).toBe(true);
  });

  it('没有结果显示空态；清空查询回到建议', async () => {
    const { shell } = mount();
    await openPalette(shell);
    await act(async () => void typeQuery('zzzzzz'));
    expect(screen.getByText('没有匹配结果')).toBeTruthy();
    await act(async () => void typeQuery(''));
    expect(screen.queryByText('没有匹配结果')).toBeNull();
    expect(options().length).toBeGreaterThan(0);
  });

  it('Esc 直接关闭（有查询文字时也不是先清空）；点击背景关闭', async () => {
    const { shell } = mount();
    await openPalette(shell);
    await act(async () => void typeQuery('资产'));
    await act(async () => void fireEvent.keyDown(input(), { key: 'Escape' }));
    expect(shell.palette.value.open).toBe(false);
    await waitFor(() => expect(screen.queryByTestId('admin-palette')).toBeNull());
    await openPalette(shell);
    const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
    await act(async () => {
      fireEvent.pointerDown(backdrop);
      fireEvent.pointerUp(backdrop);
      fireEvent.click(backdrop);
    });
    expect(shell.palette.value.open).toBe(false);
  });

  it('Esc 之后同一轮立刻按 Mod+K：面板重新打开', async () => {
    const { shell, fakeWindow } = mount();
    await openPalette(shell);
    await act(async () => {
      fireEvent.keyDown(input(), { key: 'Escape' });
      fakeWindow.press({ key: 'k', ctrlKey: true });
    });
    expect(shell.palette.value.open).toBe(true);
    expect(await screen.findByTestId('admin-palette')).toBeTruthy();
  });

  it('异步来源：加载中提示、结果合并为独立分组、失败提示', async () => {
    vi.useFakeTimers();
    const { shell } = mount();
    let reject = false;
    await act(async () => {
      shell.palette.registerSource({
        id: 'records',
        groupLabelKey: 'palette.group.records',
        search: async query => {
          if (reject) throw new Error('fts down');
          return [{ id: 'r1', label: `${query} A-001`, run: vi.fn() }];
        }
      });
      shell.palette.open();
    });
    await act(async () => void typeQuery('笔记本'));
    expect(screen.getByText('搜索中…')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.queryByText('搜索中…')).toBeNull();
    expect(screen.getByRole('group', { name: '数据记录' })).toBeTruthy();
    expect(options().map(option => option.textContent)).toContain('笔记本 A-001');
    reject = true;
    await act(async () => void typeQuery('工作站'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(screen.getByText('部分结果加载失败')).toBeTruthy();
  });

  it('空查询时有最近使用则优先显示', async () => {
    const { shell } = mount();
    await openPalette(shell);
    await act(async () => void typeQuery('搜索'));
    await act(async () => void fireEvent.keyDown(input(), { key: 'Enter' }));
    await waitFor(() => expect(shell.palette.value.open).toBe(false));
    await openPalette(shell);
    expect(screen.getByRole('group', { name: '最近使用' })).toBeTruthy();
  });
});

describe('LockScreen', () => {
  it('锁定后弹出模态；Esc 与点击背景都不能关闭；解锁后收起', async () => {
    const { shell } = mount();
    expect(screen.queryByTestId('admin-lock')).toBeNull();
    await act(async () => shell.lock.lock());
    const dialog = await screen.findByTestId('admin-lock');
    expect(dialog.getAttribute('aria-label')).toBe('界面已锁定');
    expect(screen.getByText('首次使用，请先设置锁屏密码')).toBeTruthy();
    await act(async () => void fireEvent.keyDown(document.activeElement ?? dialog, { key: 'Escape' }));
    await act(async () => void fireEvent.pointerDown(document.body));
    expect(screen.getByTestId('admin-lock')).toBeTruthy();
    expect(shell.lock.locked.value).toBe(true);
    act(() => shell.lock.unlock());
    await waitFor(() => expect(screen.queryByTestId('admin-lock')).toBeNull());
  });

  it('密码框是 ui-sdk 的密码输入：默认遮住，显示按钮名称固定、按下后明文，再按遮回', async () => {
    const { shell } = mount();
    await act(async () => shell.lock.lock());
    const field = (await screen.findByTestId('admin-lock-input')) as HTMLInputElement;
    expect(field.type).toBe('password');
    expect(field.getAttribute('autocomplete')).toBe('new-password');
    const toggle = screen.getByRole('button', { name: '显示密码' });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    await act(async () => void fireEvent.click(toggle));
    expect(field.type).toBe('text');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.getAttribute('aria-label')).toBe('显示密码');
    await act(async () => void fireEvent.click(toggle));
    expect(field.type).toBe('password');
  });

  it('首次设置密码后解锁；再次锁定要求输入密码，错误提示、正确解锁', async () => {
    const { shell } = mount();
    await act(async () => shell.lock.lock());
    fireEvent.input(screen.getByTestId('admin-lock-input'), { target: { value: 'hunter2' } });
    fireEvent.click(screen.getByTestId('admin-lock-submit'));
    await waitFor(() => expect(shell.lock.locked.value).toBe(false));
    expect(shell.lock.hasPassword()).toBe(true);
    await act(async () => shell.lock.lock());
    expect(screen.getByText('输入密码解锁')).toBeTruthy();
    fireEvent.input(screen.getByTestId('admin-lock-input'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByTestId('admin-lock-submit'));
    await waitFor(() => expect(screen.getByTestId('admin-lock-error').textContent).toBe('密码不正确'));
    fireEvent.input(screen.getByTestId('admin-lock-input'), { target: { value: 'hunter2' } });
    expect(screen.queryByTestId('admin-lock-error')).toBeNull();
    fireEvent.click(screen.getByTestId('admin-lock-submit'));
    await waitFor(() => expect(shell.lock.locked.value).toBe(false));
  });

  it('空密码不提交；环境不支持密码哈希时提示', async () => {
    const { shell } = mount({
      lockHasher: {
        hash: async () => {
          throw new Error('Web Crypto is unavailable');
        }
      }
    });
    await act(async () => shell.lock.lock());
    fireEvent.click(screen.getByTestId('admin-lock-submit'));
    expect(shell.lock.locked.value).toBe(true);
    fireEvent.input(screen.getByTestId('admin-lock-input'), { target: { value: 'x' } });
    fireEvent.click(screen.getByTestId('admin-lock-submit'));
    await waitFor(() =>
      expect(screen.getByTestId('admin-lock-error').textContent).toContain('需要 HTTPS 或 localhost')
    );
  });

  it('忘记密码：二次确认后清除密码并解锁', async () => {
    const { shell } = mount();
    await act(async () => shell.lock.setPassword('hunter2'));
    await act(async () => shell.lock.lock());
    fireEvent.click(screen.getByTestId('admin-lock-forgot'));
    expect(screen.getByText(/数据不受影响/)).toBeTruthy();
    expect(shell.lock.locked.value).toBe(true);
    fireEvent.click(screen.getByTestId('admin-lock-reset-apply'));
    expect(shell.lock.locked.value).toBe(false);
    expect(shell.lock.hasPassword()).toBe(false);
  });

  it('锁屏上显示按所选时区格式化的时钟', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-15T00:00:00Z'));
    const { shell } = mount({ defaults: { app: { timezone: 'Asia/Tokyo' } } });
    await act(async () => shell.lock.lock());
    const card = screen.getByTestId('admin-lock');
    expect(within(card).getByText(/9:00/)).toBeTruthy();
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(within(card).getByText(/9:01/)).toBeTruthy();
  });
});
