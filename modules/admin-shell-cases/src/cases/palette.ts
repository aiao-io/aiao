import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { byId, openPreferences, pressMod } from '../queries.js';
import type { CaseGroup } from './types.js';

const palette = page.getByTestId('admin-palette');
const input = page.getByTestId('admin-palette-input');
const options = page.getByTestId('admin-palette-option');

/** 命令面板的键盘与焦点。 */
export const paletteCases = {
  'Mod+K 打开命令面板并聚焦输入框：按名字搜索，回车跳转并关闭': async open => {
    const { url } = await open();
    await pressMod('k');
    await expect.element(palette).toBeVisible();
    await expect.element(input).toHaveFocus();
    await expect.element(options.nth(0)).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(options.nth(1)).toHaveAttribute('aria-selected', 'true');

    await input.fill('会员');
    await expect.element(options.nth(0)).toHaveTextContent('会员');
    await userEvent.keyboard('{Enter}');
    await expect.element(palette).not.toBeInTheDocument();
    await expect.poll(() => url.value).toBe('/members');
  },

  '命令面板的 Esc 只关它自己：停靠的偏好面板还开着，焦点回到打开前的按钮': async open => {
    await open();
    await openPreferences();
    await page.getByTestId('admin-widget-search').click();
    await expect.element(palette).toBeVisible();
    await expect.element(input).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    await expect.element(palette).not.toBeInTheDocument();
    expect(byId('admin-preferences').checkVisibility()).toBe(true);
    await expect.element(page.getByTestId('admin-widget-search')).toHaveFocus();
  }
} satisfies CaseGroup;
