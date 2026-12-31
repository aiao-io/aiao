import { expect } from 'vitest';
import { page } from 'vitest/browser';
import { hold, moveTo, pointIn } from '../pointer.js';
import { byId, openPreferences } from '../queries.js';
import { settle } from '../stage.js';
import type { CaseGroup } from './types.js';

const DEFAULT_ORDER = ['search', 'language', 'timezone', 'theme', 'fullscreen', 'refresh', 'lock', 'preferences'];

const lists = (): HTMLElement[] => [...byId('pref-widgets').querySelectorAll<HTMLElement>(':scope > ul')];
const keysIn = (list: HTMLElement): string[] =>
  [...list.querySelectorAll<HTMLElement>(':scope > li[data-testid]')].map(row =>
    row.dataset['testid']!.replace('pref-widget-', '')
  );
const listed = (): string[] => keysIn(lists()[0]);
const inHeader = (): string[] =>
  [...byId('admin-widgets').querySelectorAll<HTMLElement>(':scope > [data-widget]')].map(
    node => node.dataset['widget']!
  );
const row = (key: string): HTMLElement => byId(`pref-widget-${key}`);

/** 打开「布局」页签，把部件列表滚到抽屉中间：离上下边缘都远，拖动不会带出自动滚动。 */
async function openWidgetList(): Promise<void> {
  await openPreferences();
  await page.getByTestId('pref-tab-layout').click();
  await expect.element(page.getByTestId('pref-widgets')).toBeVisible();
  byId('pref-widgets').scrollIntoView({ block: 'center' });
  await settle();
}

/** 顶栏部件列表的拖放：偏好抽屉里的真实拖动、排版与自动滚动。 */
export const widgetCases = {
  '拖动顶栏部件：原位留占位、相邻行滑动让位，放下才改顺序': async open => {
    const { preferences } = await open();
    await openWidgetList();
    expect(listed()).toEqual(DEFAULT_ORDER);
    const [visible] = lists();
    const top = row('search').getBoundingClientRect().top;

    await hold(pointIn(row('lock'), 40), async () => {
      const target = pointIn(row('search'), 40);
      await moveTo({ ...target, y: target.y - 4 });
      await expect.element(visible).toHaveAttribute('data-reordering', 'y');
      expect(row('lock').hasAttribute('data-reorder-placeholder')).toBe(true);
      expect(getComputedStyle(row('language')).transitionProperty).toContain('translate');
      await settle();
      expect(row('lock').getBoundingClientRect().top).toBeCloseTo(top, 0);
      expect(row('search').getBoundingClientRect().top).toBeGreaterThan(top + 20);
      expect(preferences.value.widget.order).toEqual(DEFAULT_ORDER);
      expect(inHeader()).toEqual(DEFAULT_ORDER);
    });

    const reordered = ['lock', ...DEFAULT_ORDER.filter(key => key !== 'lock')];
    await expect.poll(listed).toEqual(reordered);
    await expect.poll(inHeader).toEqual(reordered);
    expect(visible.hasAttribute('data-reordering')).toBe(false);
  },

  // 出过错（https://github.com/aiao-io/aiao/pull/14）：抽屉自动滚动后，列表从静止的指针下移走，放手时指针已在部件区之外
  '拖动顶栏部件停在抽屉顶边：抽屉自动滚动，放手照样排到最前': async open => {
    await open();
    await openWidgetList();
    const body = byId('pref-widgets').closest<HTMLElement>('.admin-drawer-body')!;
    const edge = body.getBoundingClientRect().top;
    body.scrollTop += row('search').getBoundingClientRect().top - edge;
    const scrolled = body.scrollTop;

    const from = pointIn(row('lock'), 40);
    const rest = { x: from.x, y: edge + 8 };
    await hold(from, async () => {
      await moveTo(rest);
      await expect.element(lists()[0]).toHaveAttribute('data-reordering', 'y');
      await expect
        .poll(() => byId('pref-widgets').contains(document.elementFromPoint(rest.x, rest.y)), {
          message: '自动滚动把部件区从指针下移走'
        })
        .toBe(false);
      expect(body.scrollTop).toBeLessThan(scrolled);
    });

    const reordered = ['lock', ...DEFAULT_ORDER.filter(key => key !== 'lock')];
    await expect.poll(listed).toEqual(reordered);
    await expect.poll(inHeader).toEqual(reordered);
  },

  '顶栏部件拖进「已隐藏」即隐藏，拖回来即显示': async open => {
    await open();
    await openWidgetList();
    const [visible, hidden] = lists();

    await hold(pointIn(row('search'), 40), async () => {
      await moveTo(pointIn(hidden, 40));
      await expect.element(hidden).toHaveAttribute('data-reorder-sink');
      expect(visible.hasAttribute('data-reordering')).toBe(false);
    });
    const rest = DEFAULT_ORDER.filter(key => key !== 'search');
    await expect.poll(() => lists().map(keysIn)).toEqual([rest, ['search']]);
    await expect.poll(inHeader).toEqual(rest);

    await hold(pointIn(row('search'), 40), async () => {
      const first = pointIn(row(rest[0]), 40);
      await moveTo({ ...first, y: first.y - 4 });
      await expect.element(visible).toHaveAttribute('data-reorder-sink');
    });
    await expect.poll(() => lists().map(keysIn)).toEqual([DEFAULT_ORDER, []]);
    await expect.poll(inHeader).toEqual(DEFAULT_ORDER);
  }
} satisfies CaseGroup;
