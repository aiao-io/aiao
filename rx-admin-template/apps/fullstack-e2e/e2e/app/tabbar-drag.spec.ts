import { expect, openApp, test } from './app-support.js';

test('页签拖拽显示完整页签和占位，邻近页签动画让位', async ({ page, workbench }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openApp(page, workbench, '/search');
  const menu = page.getByTestId('admin-menu');
  await menu.getByRole('link', { name: '资产', exact: true }).click();
  await expect(page).toHaveURL(/\/entities\/assets\/Asset$/);
  await menu.getByRole('link', { name: '资产分类', exact: true }).click();
  await expect(page).toHaveURL(/\/entities\/assets\/AssetCategory$/);

  const tabs = page.getByTestId('admin-tab');
  await expect(tabs).toHaveText(['搜索', '资产', '资产分类']);
  const source = tabs.filter({ hasText: '资产分类' });
  const link = source.getByRole('link');
  const target = tabs.filter({ hasText: '搜索' });
  await source.evaluate(tab => {
    const setDragImage = DataTransfer.prototype.setDragImage;
    DataTransfer.prototype.setDragImage = function (image, x, y) {
      if (image === tab && !tab.hasAttribute('data-reorder-placeholder')) tab.setAttribute('data-drag-image', 'true');
      setDragImage.call(this, image, x, y);
    };
  });

  await target.evaluate(tab => {
    tab.addEventListener('transitionrun', event => {
      if ((event as TransitionEvent).propertyName === 'translate') tab.setAttribute('data-drag-animated', 'true');
    });
  });

  const [from, to] = await Promise.all([link.boundingBox(), target.boundingBox()]);
  if (!from || !to) throw new Error('拖拽页签必须可见');
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  try {
    const x = to.x + to.width / 4;
    await page.mouse.move(x, y, { steps: 12 });
    await page.mouse.move(x, y);
    await expect(source).toHaveAttribute('data-drag-image', 'true');
    await expect(source).toHaveAttribute('data-reorder-placeholder', '');
    await expect(link).toHaveCSS('opacity', '0');
    await expect(target).toHaveAttribute('data-drag-animated', 'true');
    await expect
      .poll(() => source.evaluate((tab, left) => Math.abs(tab.getBoundingClientRect().left - left), to.x))
      .toBeLessThan(1);
    await expect.poll(() => target.evaluate(tab => tab.getBoundingClientRect().left)).toBeGreaterThan(to.x);
    await expect(tabs).toHaveText(['搜索', '资产', '资产分类']);
  } finally {
    await page.mouse.up();
  }

  await expect(tabs).toHaveText(['资产分类', '搜索', '资产']);
  await expect(source).not.toHaveAttribute('data-reorder-placeholder');
  await expect(link).toHaveAttribute('aria-current', 'page');
});
