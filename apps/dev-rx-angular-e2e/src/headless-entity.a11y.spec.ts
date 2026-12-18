import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { resetE2eState } from './e2e-utils.js';
import { expect, test } from './fixtures.js';

/**
 * Headless 示例页的可访问性接线（US-403 AC#19），三端同内容副本（见 `scripts/audit/e2e-spec-copies.mjs`）。
 *
 * 库只给状态与动作：字段快照里的错误、只读、必填与可见性，弹窗的开关与结果。标签、错误关联、禁用状态、
 * 键盘与焦点由页面自己接线。这里验证按文档接好之后：表单、筛选、列表与打开的详情弹窗 axe 零违规；
 * 提交失败时焦点落到第一个出错的控件，错误经 `aria-describedby` 关联并标 `aria-invalid`；
 * 弹窗打开后焦点在弹窗里，Esc 关闭后焦点回到打开它的按钮。
 */

/** 只扫 `/headless` 页自己的内容，不把演示应用外壳的问题算进来。 */
async function axeViolations(page: Page, selector: string): Promise<unknown[]> {
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations;
}

test.describe('Headless 实体：可访问性接线（US-403 AC#19）', () => {
  test.beforeEach(async ({ page }) => {
    await resetE2eState(page);
    await page.goto('/headless');
    await expect(page.getByRole('heading', { level: 1, name: 'Headless 实体' })).toBeVisible({ timeout: 20000 });
    await expect(page.getByTestId('list-page-info')).not.toContainText('加载中', { timeout: 20000 });
  });

  test('表单、筛选与列表 axe 零违规；提交失败时焦点落到出错的控件，错误关联到控件', async ({ page }) => {
    expect(await axeViolations(page, '[data-testid="headless-page"]')).toEqual([]);

    const form = page.getByTestId('headless-form');
    await form.getByRole('button', { name: '提交' }).click();
    const title = form.getByLabel('title', { exact: true });
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute('aria-invalid', 'true');
    await expect(title).toHaveAttribute('aria-required', 'true');
    await expect(title).toHaveAccessibleDescription(await form.getByTestId('error-title').innerText());
    expect(await axeViolations(page, '[data-testid="headless-form"]')).toEqual([]);

    await title.fill('hl-a11y');
    await expect(title).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('详情弹窗：焦点在弹窗里，axe 零违规；Esc 关闭后焦点回到打开按钮', async ({ page }) => {
    const opener = page.getByRole('button', { name: '新建文章' });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: '新建文章' });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate(node => node.contains(document.activeElement))).toBe(true);
    expect(await axeViolations(page, '[data-testid="detail-dialog"]')).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  });
});
