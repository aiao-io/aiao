import AxeBuilder from '@axe-core/playwright';
import { type Locator, type Page } from '@playwright/test';
import { resetE2eState } from './e2e-utils.js';
import { expect, test } from './fixtures.js';

/**
 * US-105 表单错误提示的键盘走查与 axe（三端同内容副本，见 `scripts/audit/e2e-spec-copies.mjs`）。
 *
 * 在 `Article` 新建一条记录：四个必填字段都空着就保存，从错误摘要跳到字段、逐项修正，直到保存成功，全程不用鼠标。
 * 重名与保存失败的归因由协作包的工作台用例在真实 SQLite WASM 上覆盖。
 */

/** 摘要与四个出错字段；axe 只扫它们，不把对话框里其他字段的问题算进来。 */
const ERROR_AREAS = [
  '[data-testid="entity-detail-errors"]',
  '[data-field="title"]',
  '[data-field="body"]',
  '[data-field="category"]',
  '[data-field="authorId"]'
].join(', ');

/** 只按 Tab（或 Shift+Tab），直到目标控件获得焦点；走不到时抛错。 */
async function tabTo(page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> {
  for (let presses = 1; presses <= 40; presses++) {
    await page.keyboard.press(key);
    if (await target.evaluate(element => element === document.activeElement)) return;
  }
  throw new Error(`按 40 次 ${key} 也没有走到目标控件`);
}

test.describe('表单错误提示（US-105）', () => {
  test.beforeEach(async ({ page }) => {
    await resetE2eState(page);
  });

  test('只用键盘：保存不通过进入摘要，跳到字段逐项修正后保存；摘要与出错字段 axe 零违规', async ({ page }) => {
    await page.goto('/entities/public/Article');
    await page.getByRole('button', { name: '+ 新增' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();

    const title = page.locator('[data-field="title"]').getByRole('textbox');
    const body = page.locator('[data-field="body"]').getByRole('textbox');
    const category = page.locator('[data-field="category"]').getByRole('combobox');
    const authorId = page.locator('[data-field="authorId"]').getByRole('textbox');
    const save = page.getByRole('button', { name: '保存', exact: true });
    const summary = page.getByTestId('entity-detail-errors');
    const issue = (field: string): Locator => summary.getByRole('button', { name: `${field} 是必填项`, exact: true });

    // 一路 Tab 到「保存」：离开过的必填字段就地提示，摘要要等提交才出现
    await tabTo(page, title);
    await tabTo(page, save);
    await expect(title).toHaveAccessibleDescription('title 是必填项');
    await expect(summary).toHaveCount(0);

    // 提交不通过：焦点进入摘要，读屏随焦点读出标题与清单
    await page.keyboard.press('Enter');
    await expect(summary).toBeFocused();
    await expect(summary).toHaveAccessibleName('有 4 项需要修改');
    for (const field of ['title', 'body', 'category', 'authorId']) await expect(issue(field)).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).include(ERROR_AREAS).analyze();
    expect(violations).toEqual([]);

    // 从摘要跳到字段；修正时提示与摘要跟着更新，焦点留在正在填的控件上
    await tabTo(page, issue('title'));
    await page.keyboard.press('Enter');
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.type('键盘走查');
    await expect(summary).toHaveAccessibleName('有 3 项需要修改');
    await expect(title).not.toHaveAttribute('aria-invalid', 'true');
    await expect(title).toBeFocused();

    await tabTo(page, issue('body'), 'Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(body).toBeFocused();
    await page.keyboard.type('正文');
    await expect(summary).toHaveAccessibleName('有 2 项需要修改');

    // 只剩一个字段出错：它的提示就在控件旁，摘要收起，焦点不动
    await tabTo(page, issue('authorId'), 'Shift+Tab');
    await page.keyboard.press('Enter');
    await expect(authorId).toBeFocused();
    await page.keyboard.type('author-1');
    await expect(summary).toHaveCount(0);
    await expect(authorId).toBeFocused();
    await expect(category).toHaveAccessibleDescription('category 是必填项');

    // 只剩一项时再保存，直接回到那个控件
    await tabTo(page, save);
    await page.keyboard.press('Enter');
    await expect(category).toBeFocused();
    await expect(summary).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('option', { name: 'tech', exact: true })).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(category).toHaveAttribute('data-rx-value', /^(tech|life|travel)$/);
    await expect(category).not.toHaveAttribute('aria-invalid', 'true');

    await tabTo(page, save);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
    await expect(page.getByTestId('entity-row')).toHaveAttribute('aria-label', /键盘走查/);
  });
});
