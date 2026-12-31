import { expect, vi } from 'vitest';
import { page } from 'vitest/browser';
import { hold, moveTo, pointIn } from '../pointer.js';
import { settle } from '../stage.js';
import type { CaseGroup } from './types.js';

const tabs = (): HTMLElement[] => page.getByTestId('admin-tab').elements() as HTMLElement[];
const titles = (): string[] => tabs().map(tab => tab.textContent!.trim());

/** 页签栏的拖放。 */
export const tabCases = {
  '拖动页签：拖影是完整的页签，原位留占位、邻近页签滑动让位，放下才改顺序': async open => {
    await open();
    for (const name of ['商品', '会员']) await page.getByTestId('admin-menu').getByRole('link', { name }).click();
    await expect.poll(titles).toEqual(['订单', '商品', '会员']);
    await settle();
    const [first, , source] = tabs();
    const link = source.querySelector('a')!;
    const { left } = first.getBoundingClientRect();
    // 拖影由浏览器在 dragstart 时截取：那一刻页签还不能变成占位，否则拖着走的是一个虚线框
    const intact: boolean[] = [];
    const setDragImage = vi.spyOn(DataTransfer.prototype, 'setDragImage').mockImplementation(image => {
      intact.push(image === source && !source.hasAttribute('data-reorder-placeholder'));
    });

    try {
      await hold(pointIn(link, link.getBoundingClientRect().width / 2), async () => {
        await moveTo(pointIn(first, first.getBoundingClientRect().width / 4));
        await expect.element(source).toHaveAttribute('data-reorder-placeholder');
        expect(intact).toEqual([true]);
        expect(getComputedStyle(link).opacity).toBe('0');
        expect(getComputedStyle(first).transitionProperty).toContain('translate');
        await settle();
        expect(source.getBoundingClientRect().left).toBeCloseTo(left, 0);
        expect(first.getBoundingClientRect().left).toBeGreaterThan(left + 20);
        expect(titles()).toEqual(['订单', '商品', '会员']);
      });
    } finally {
      setDragImage.mockRestore();
    }

    await expect.poll(titles).toEqual(['会员', '订单', '商品']);
    const [moved] = tabs();
    expect(moved.hasAttribute('data-reorder-placeholder')).toBe(false);
    expect(moved.querySelector('a')!.getAttribute('aria-current')).toBe('page');
  }
} satisfies CaseGroup;
