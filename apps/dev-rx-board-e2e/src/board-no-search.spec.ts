import { expect, test } from '@playwright/test';
import { NO_SEARCH_APP_BASE_URL } from './env';

test('AC#12：未装搜索插件的构建里搜索入口禁用并说明原因，不静默降级', async ({ page }) => {
  await page.goto(NO_SEARCH_APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  await page.getByTestId('search-open').click();
  await expect(page.getByTestId('board-search')).toBeVisible();
  await expect(page.getByTestId('board-search-input')).toBeDisabled();
  await expect(page.getByTestId('board-search-input')).toHaveAttribute('placeholder', '搜索插件未安装');
  await expect(page.getByTestId('board-search-unavailable')).toHaveText('搜索插件未安装');
  await expect(page.getByTestId('board-search-results')).toHaveCount(0);
});
