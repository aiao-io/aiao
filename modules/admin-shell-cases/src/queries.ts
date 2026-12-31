import { expect } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { settle } from './stage.js';

/** 按测试标识取元素，找不到时抛错。 */
export const byId = (id: string): HTMLElement => page.getByTestId(id).element() as HTMLElement;

/** 按平台的主修饰键（macOS 是 ⌘，其余是 Ctrl）加一个键。 */
export const pressMod = (key: string): Promise<void> => {
  const modifier = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';
  return userEvent.keyboard(`{${modifier}>}${key}{/${modifier}}`);
};

/** 点顶栏的设置入口打开偏好面板，等入场动画结束。 */
export async function openPreferences(): Promise<HTMLElement> {
  await page.getByTestId('admin-widget-preferences').click();
  await expect.element(page.getByTestId('admin-preferences')).toBeVisible();
  await settle();
  return byId('admin-preferences');
}
