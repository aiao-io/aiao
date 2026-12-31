import { expect } from 'vitest';
import { hold, moveTo, pointIn } from '../pointer.js';
import { byId } from '../queries.js';
import { settle } from '../stage.js';
import type { CaseGroup } from './types.js';

const slot = (): HTMLElement => byId('admin-sidebar').closest<HTMLElement>('.admin-sidebar-slot')!;
const width = (): number => slot().getBoundingClientRect().width;
const mainLeft = (): number => byId('admin-header').getBoundingClientRect().left;

/** 侧栏宽度的拖动。 */
export const sidebarCases = {
  '拖动侧栏边缘：宽度紧跟指针，松手才写进偏好，限制在 160–320': async open => {
    const { preferences } = await open();
    const resizer = byId('admin-sidebar-resizer');
    const grip = () => pointIn(resizer, resizer.getBoundingClientRect().width / 2);
    expect([width(), mainLeft()]).toEqual([240, 240]);
    expect(getComputedStyle(slot()).transitionProperty).not.toBe('none');

    const from = grip();
    await hold(from, async () => {
      await moveTo({ ...from, x: from.x + 40 });
      // 过渡不关，宽度会被动画拖在指针后面
      expect(getComputedStyle(slot()).transitionProperty).toBe('none');
      expect([width(), mainLeft()]).toEqual([280, 280]);
      expect(preferences.value.sidebar.width).toBe(240);
      // 指针早已离开几像素宽的手柄，靠指针捕获继续跟随
      await moveTo({ ...from, x: from.x + 400 });
      expect(width()).toBe(320);
      expect(preferences.value.sidebar.width).toBe(240);
    });
    await expect.poll(() => preferences.value.sidebar.width).toBe(320);
    expect(getComputedStyle(slot()).transitionProperty).not.toBe('none');
    await settle();
    expect([width(), mainLeft()]).toEqual([320, 320]);

    const wide = grip();
    await hold(wide, () => moveTo({ ...wide, x: 5 }));
    await expect.poll(() => preferences.value.sidebar.width).toBe(160);
    await settle();
    expect([width(), mainLeft()]).toEqual([160, 160]);
  }
} satisfies CaseGroup;
