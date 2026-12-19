import { expect, test } from '@playwright/test';
import { PREEXISTING_APP_BASE_URL } from './env';

/**
 * US-540 AC#7：非看板实体已建库并写入，重开后再装看板插件并装载种子——既有数据不受影响，看板新表正常创建。
 *
 * 跑在开发者专用的 `dev-rx-board:build-preexisting` 构建上：它首启时先建只有非看板实体 `DevNote` 的库并写三条，关库，
 * 再以看板实体与插件重开同一个库、装载演示数据，设为活动库；正式构建没有这一步，演示数据只装进新库（US-537）。
 */
test('AC#7：已有非看板数据的库装上看板与种子，既有数据原样、看板可用，重开照常', async ({ page }) => {
  const notes = () =>
    page.evaluate(() => (Reflect.get(globalThis, '__boardPreexistingNotes') as () => Promise<string[]>)());
  await page.goto(PREEXISTING_APP_BASE_URL);
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  expect(await page.evaluate(() => localStorage.getItem('rx-board-active-db'))).toBe('rx-board-preexisting');
  expect(await notes()).toEqual(['既有笔记一', '既有笔记三', '既有笔记二'].sort());

  await page.getByTestId('add-task').first().click();
  await page.getByTestId('add-task-input').fill('装看板之后的新任务');
  await page.getByTestId('add-task-input').press('Enter');
  await expect(page.getByTestId('task-card')).toHaveCount(13);

  await page.reload();
  await expect(page.getByTestId('task-card')).toHaveCount(13);
  expect(await notes()).toEqual(['既有笔记一', '既有笔记三', '既有笔记二'].sort());
});
