import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { resetE2eState } from './e2e-utils.js';
import { expect, test } from './fixtures.js';

/**
 * US-548 表单的日期 / 时间 / 数字 / 颜色控件（三端同内容副本，见 `scripts/audit/e2e-spec-copies.mjs`）。
 *
 * 在 `TypeDemo` 新建一条记录：「日期（仅日期）」从日历里选一天，「时间（仅时间）」按段输入，「货币」输入小数；
 * 日历打开时对这几个字段与日历跑 axe，保存后重新打开读回。纯日期存 UTC 零点，任何时区读回都是同一天。
 */

/** 这次换成 ui-sdk 的字段与打开的日历；axe 只扫它们，不把对话框里其他字段的问题算进来。 */
const CONTROLS = [
  '[data-field="dateOnly"]',
  '[data-field="timeOnly"]',
  '[data-field="currency"]',
  '[data-field="rating"]',
  '[data-field="color"]',
  '[data-slot="date-picker-content"]'
].join(', ');

async function axeViolations(page: Page, selector: string): Promise<unknown[]> {
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations;
}

test.describe('表单的日期 / 时间 / 数字 / 颜色控件（US-548）', () => {
  test.beforeEach(async ({ page }) => {
    await resetE2eState(page);
  });

  test('日历选日期、分段输入时间、数字保留小数，保存后读回一致；控件与日历 axe 零违规', async ({ page }) => {
    await page.goto('/entities/public/TypeDemo');
    await page.getByRole('button', { name: '+ 新增' }).click();
    await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();

    const dateField = page.locator('[data-field="dateOnly"]');
    await dateField.getByRole('button', { name: '打开日历' }).click();
    const calendar = page.locator('[data-slot="date-picker-content"]');
    await expect(calendar).toBeVisible();
    expect(await axeViolations(page, CONTROLS)).toEqual([]);

    const day = calendar.locator('[data-slot="calendar-day"]:not([data-outside])').filter({ hasText: /^15/ });
    const picked = await day.getAttribute('data-value');
    expect(picked).toMatch(/^\d{4}-\d{2}-15$/);
    await day.click();
    await expect(calendar).toBeHidden();
    await expect(dateField.locator('[data-slot="date-picker-input"]')).toHaveValue(picked!.replaceAll('-', '/'));

    const timeField = page.locator('[data-field="timeOnly"]');
    await timeField.locator('[data-slot="time-input-segment"][data-type="hour"]').click();
    await page.keyboard.type('1430');
    await expect(timeField.locator('[data-slot="time-input-segment"][data-type="minute"]')).toHaveValue('30');

    const currency = page.locator('[data-field="currency"] [data-slot="number-input-control"]');
    await currency.fill('9.99');
    await currency.press('Enter');
    await expect(currency).toHaveValue('9.99');

    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);

    // 空列表也有隐藏的行入口，等保存的记录显示出来再按回车。
    const row = page.getByTestId('entity-row');
    await expect(row).toBeVisible();
    await row.press('Enter');
    await expect(page.getByRole('tablist', { name: 'TypeDemo', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
    await expect(page.locator('[data-field="dateOnly"] [data-slot="date-picker-input"]')).toHaveValue(
      picked!.replaceAll('-', '/')
    );
    await expect(page.locator('[data-field="timeOnly"] [data-type="hour"]')).toHaveValue('14');
    await expect(page.locator('[data-field="timeOnly"] [data-type="minute"]')).toHaveValue('30');
    await expect(page.locator('[data-field="currency"] [data-slot="number-input-control"]')).toHaveValue('9.99');
  });
});
