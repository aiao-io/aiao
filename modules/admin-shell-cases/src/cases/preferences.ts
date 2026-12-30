import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { byId, openPreferences } from '../queries.js';
import { settle } from '../stage.js';
import type { CaseGroup } from './types.js';

const box = (id: string): DOMRect => byId(id).getBoundingClientRect();
const contentWidth = (): number => byId('admin-page').getBoundingClientRect().width;

/** 偏好面板的两种呈现：桌面端停靠、窄屏模态。 */
export const preferencesCases = {
  '偏好面板在桌面端停靠成一列：界面变窄、焦点进标题，Esc 收起后宽度与焦点都还原': async open => {
    await open();
    const header = box('admin-header').width;
    const content = contentWidth();

    await openPreferences();
    const panel = box('admin-preferences');
    expect(panel.width).toBeGreaterThan(200);
    expect([panel.top, panel.right, panel.height]).toEqual([0, innerWidth, innerHeight]);
    expect(box('admin-header').right).toBe(panel.left);
    expect(contentWidth()).toBe(content - panel.width);
    await expect.element(page.getByTestId('admin-preferences').getByRole('heading', { level: 2 })).toHaveFocus();

    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByTestId('admin-preferences')).not.toBeInTheDocument();
    await settle();
    expect([box('admin-header').width, contentWidth()]).toEqual([header, content]);
    await expect.element(page.getByTestId('admin-widget-preferences')).toHaveFocus();
  },

  '偏好面板在窄屏盖在页面上：不挤窄内容、背后不能操作，Esc 关闭': async open => {
    await page.viewport(390, 844);
    await open();
    const content = contentWidth();
    const toggle = byId('admin-menu-toggle');

    const drawer = await openPreferences();
    expect(drawer.getAttribute('role')).toBe('dialog');
    expect(contentWidth()).toBe(content);
    expect(drawer.contains(document.elementFromPoint(innerWidth / 2, innerHeight / 2))).toBe(true);
    toggle.focus();
    expect(document.activeElement).not.toBe(toggle);

    await userEvent.keyboard('{Escape}');
    await expect.element(page.getByTestId('admin-preferences')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('admin-widget-preferences')).toHaveFocus();
  }
} satisfies CaseGroup;
