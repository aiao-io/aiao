import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { resetE2eState } from './e2e-utils.js';
import { expect, test } from './fixtures.js';

/**
 * US-546 EntityList 行级键盘入口（三端同内容副本，见 `scripts/audit/e2e-spec-copies.mjs`）。
 *
 * 表格画在 canvas 上，行级键盘入口是叠在画布上的一层无障碍 DOM：
 * `[data-testid="entity-row"]`（`role="row"`，漫游 tabindex）与行内操作按钮
 * `entity-row-view` / `entity-row-delete`。这里只用键盘走一遍，并在四种状态下跑 axe。
 */

/** 经「+ 新增」对话框落一条 Todo，并等待对话框关闭。 */
async function createTodo(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: '+ 新增' }).click();
  await page.getByRole('group', { name: 'title' }).getByRole('textbox').fill(title);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 列表组件的根（React / Vue 是 `.rxdb-entity-list`，Angular 是 `<rxdb-entity-list>` 宿主）；axe 只扫列表本身。 */
const LIST_ROOT = '.rxdb-entity-list, rxdb-entity-list';

/** 从列表工具栏的「筛选」按钮出发只按 Tab，直到焦点落到当前行；返回按了几次（找不到时抛错）。 */
async function tabToRow(page: Page): Promise<number> {
  await page.getByRole('button', { name: /^筛选/ }).focus();
  for (let presses = 1; presses <= 20; presses++) {
    await page.keyboard.press('Tab');
    const onRow = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'entity-row');
    if (onRow) return presses;
  }
  throw new Error('从「筛选」按钮按 20 次 Tab 也没有走到列表的当前行');
}

/** 当前焦点元素的 data-testid。 */
const focusedTestId = (page: Page): Promise<string | null> =>
  page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);

/** axe 扫描指定区域，返回违规列表。 */
async function axeViolations(page: Page, selector: string): Promise<unknown[]> {
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations;
}

test.describe('EntityList 行级键盘入口（US-546）', () => {
  test.beforeEach(async ({ page }) => {
    await resetE2eState(page);
  });

  test('只用键盘定位记录、打开详情、删除，焦点回到原来那一行；四种状态 axe 零违规', async ({ page }) => {
    await page.goto('/entities/public/Todo');
    await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    // 状态一：列表为空
    expect(await axeViolations(page, LIST_ROOT)).toEqual([]);

    await createTodo(page, 'kb-alpha');
    await createTodo(page, 'kb-beta');
    await createTodo(page, 'kb-gamma');
    const row = page.getByTestId('entity-row');
    await expect(row).toHaveAttribute('aria-label', /^第 1 行，共 3 行：/);

    // Tab 进入列表，上下方向键逐行移动；当前行叠在画布对应行上，有可见的焦点指示
    await tabToRow(page);
    await page.keyboard.press('ArrowDown');
    await expect(row).toHaveAttribute('aria-rowindex', '2');
    await expect(row).toHaveAttribute('data-focused', 'true');
    const canvasBox = (await page.getByTestId('entity-shell').locator('canvas').first().boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    expect(rowBox.height).toBeGreaterThan(0);
    expect(rowBox.y).toBeGreaterThanOrEqual(canvasBox.y);
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(canvasBox.y + canvasBox.height);
    expect(await row.evaluate(el => getComputedStyle(el).boxShadow)).not.toBe('none');
    const targetId = await row.getAttribute('data-record-id');
    // 状态二：列表有行（焦点在当前行，行内操作展开）
    expect(await axeViolations(page, LIST_ROOT)).toEqual([]);

    // Enter 打开详情，焦点进入对话框；Esc 关闭后焦点回到同一条记录所在的行
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
    // 状态三：同时检查列表与打开的详情对话框。
    expect(await axeViolations(page, `${LIST_ROOT}, [role="dialog"]`)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => focusedTestId(page)).toBe('entity-row');
    await expect(row).toHaveAttribute('data-record-id', targetId!);

    // 右方向键走到「删除」按钮，Enter 打开同一个确认弹层；Enter 取消（初始焦点在取消上）后回到原行
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedTestId(page)).toBe('entity-row-view');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedTestId(page)).toBe('entity-row-delete');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('delete-confirm-submit')).toBeVisible();
    // 状态四：删除确认弹层打开
    expect(await axeViolations(page, '.entity-delete-confirm-dialog')).toEqual([]);
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('delete-confirm-submit')).toHaveCount(0);
    await expect.poll(() => focusedTestId(page)).toBe('entity-row');
    await expect(row).toHaveAttribute('data-record-id', targetId!);

    // 再来一次并确认：记录被删，焦点落到相邻行，读屏收到删除成功的提示
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('delete-confirm-submit')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect.poll(() => focusedTestId(page)).toBe('delete-confirm-submit');
    await page.keyboard.press('Enter');
    await expect(row).toHaveAttribute('aria-label', /^第 2 行，共 2 行：/);
    await expect.poll(() => focusedTestId(page)).toBe('entity-row');
    await expect(row).not.toHaveAttribute('data-record-id', targetId!);
    await expect(page.getByTestId('entity-row-announcement')).toHaveText('已删除一条记录');

    // Tab 能离开列表：焦点不被困在这一层
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="entity-row-nav"]'))).toBe(false);
  });

  test('只读行（系统表）：键盘走不到删除入口，Enter 以查看方式打开详情，关闭后焦点回到该行', async ({ page }) => {
    await page.goto('/entities/rxdb/RxDBBranch');
    const row = page.getByTestId('entity-row');
    await expect(row).toHaveAttribute('aria-label', /^第 1 行/);
    await tabToRow(page);

    await expect(page.getByTestId('entity-row-delete')).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedTestId(page)).toBe('entity-row-view');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => focusedTestId(page)).toBe('entity-row-view');
    await page.keyboard.press('Escape');
    await expect.poll(() => focusedTestId(page)).toBe('entity-row');

    await page.keyboard.press('Enter');
    const form = page.locator('form');
    await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
    await expect(form.locator('input, select, textarea')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '关闭' }).press('Enter');
    await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
    await expect.poll(() => focusedTestId(page)).toBe('entity-row');
  });
});
