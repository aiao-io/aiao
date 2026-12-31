import axe from 'axe-core';
import { expect } from 'vitest';
import { page } from 'vitest/browser';
import { byId, openPreferences, pressMod } from '../queries.js';
import { settle, type Stage } from '../stage.js';
import type { CaseGroup } from './types.js';

const THEMES = ['light', 'dark'];
const TABS = ['appearance', 'layout', 'shortcuts', 'general', 'extension'];

/** 扫描一个弹层，违规写成「规则: 选择器」方便定位；动画途中的半透明会报假的对比度违规，先等动画结束。 */
async function violations(id: string): Promise<string[]> {
  await settle();
  const results = await axe.run(byId(id));
  return results.violations.flatMap(({ id: rule, nodes }) => nodes.map(node => `${rule}: ${node.target.join(' ')}`));
}

async function scanTabs(theme: string): Promise<void> {
  for (const tab of TABS) {
    await page.getByTestId(`pref-tab-${tab}`).click();
    expect(await violations('admin-preferences'), `${theme} / ${tab}`).toEqual([]);
  }
}

async function eachTheme(stage: Stage, scan: (theme: string) => Promise<void>): Promise<void> {
  for (const theme of THEMES) {
    await stage.setTheme(theme);
    await scan(theme);
  }
}

/** 弹层的 axe 走查：对比度要有真实的样式与排版才算得出来。 */
export const a11yCases = {
  '偏好面板五个页签：浅色与深色主题下 axe 零违规': async open => {
    const stage = await open();
    await openPreferences();
    await eachTheme(stage, scanTabs);
  },

  '命令面板有结果时：浅色与深色主题下 axe 零违规': async open => {
    const stage = await open();
    await pressMod('k');
    await expect.element(page.getByTestId('admin-palette-option').first()).toBeVisible();
    await eachTheme(stage, async theme => expect(await violations('admin-palette'), theme).toEqual([]));
  }
} satisfies CaseGroup;
