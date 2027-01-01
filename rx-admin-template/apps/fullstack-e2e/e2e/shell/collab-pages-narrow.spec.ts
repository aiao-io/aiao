import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import {
  accountContext,
  bilingual,
  checkUpdates,
  createRecord,
  createTask,
  enterWorkbench,
  insertCategory,
  login,
  mergedElsewhere,
  openView,
  pushBranch,
  showMainMenu,
  t
} from '../support/index.js';

/**
 * 协作三页的窄屏（ADMIN-US-276 AC#8，D-32）：视口宽 390 与 760 像素（外壳的移动端判定）时——
 * 「我的修改」只有一栏，列表与详情上下切换、详情上有返回列表；分支页每行退成卡片（宽屏的列标题不显示）；
 * 审计的类别切换在表头里横向滚动；三页都不出现横向滚动。三个页面都是协作包里的一份原生 DOM，三端跑同一份文件。
 *
 * 窄屏下侧栏收进抽屉：每页先在宽屏经侧栏打开，再收窄视口。分支与审计两页大屏时左侧菜单吸顶（不随右侧内容滚动），收窄后回到单列。
 */

/** 宽屏：分支页除去左侧导航与页签之后放得下整张表（1280 时放不下，见 branches.spec.ts AC#7）。 */
const wide = { width: 1440, height: 900 };
/** 页面没有横向滚动。 */
const noPageScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** 宽屏下经侧栏打开分支页，等页面出现。 */
async function openBranches(page: Page) {
  await showMainMenu(page);
  await page.getByTestId('space-branches').first().click();
  await expect(page).toHaveURL(/\/branches$/);
  await expect(page.getByTestId('branches-page')).toBeVisible();
}

test(
  '窄屏（AC#8）：视口宽 390 与 760 像素时「我的修改」只有一栏、点一行进入详情并可返回列表，分支页每行退成卡片、列标题不显示，审计的类别切换可横向滚动；三页都没有横向滚动',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await page.setViewportSize(wide);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '窄屏三页');
    await createRecord(page, '资产分类', { 分类名: '甲' });
    await pushBranch(page, '第一版');
    await createRecord(page, '资产分类', { 分类名: '乙' });
    // 历史页签只列待拉取的版本（2026-12-11）：另一账号向主干合并 1 个版本、这边检查更新，列表里才有一行可点
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '待拉的版本', insertCategory('待拉的分类'));
    await merger.context.close();
    await checkUpdates(page);

    for (const width of [390, 760]) {
      // 「我的修改」：宽屏是两栏；收窄后只有列表一栏，点一行换成详情、详情上有返回列表
      await page.setViewportSize(wide);
      await openView(page, '我的修改');
      const mine = page.getByTestId('my-changes');
      await expect(mine.getByTestId('my-changes-row')).toHaveCount(1);
      await expect(mine.getByTestId('my-changes-detail')).toBeVisible();
      await page.setViewportSize({ width, height: 844 });
      await expect(mine.getByTestId('my-changes-detail')).toHaveCount(0);
      await expect(mine.getByTestId('my-changes-sidebar')).toBeVisible();
      await expect(mine.getByTestId('my-changes-resizer')).toHaveCount(0);
      await mine.getByTestId('my-changes-row').first().click();
      await expect(mine.getByTestId('my-changes-sidebar')).toHaveCount(0);
      await expect(mine.getByTestId('my-changes-detail')).toBeVisible();
      await expect(mine.getByTestId('my-changes-back')).toBeVisible();
      await expect.poll(() => noPageScroll(page), `「我的修改」在 ${width} 像素下横向滚动`).toBe(true);
      await mine.getByTestId('my-changes-back').click();
      await expect(mine.getByTestId('my-changes-sidebar')).toBeVisible();
      // 历史页签同样一栏：待拉取的版本列表，点一行进入版本详情
      await mine.locator('[data-testid="my-changes-tab"][data-tab="history"]').click();
      const version = mine.getByTestId('my-changes-incoming-row').first();
      await expect(version).toBeVisible({ timeout: 20_000 });
      await expect(mine.getByTestId('history-detail')).toHaveCount(0);
      await version.click();
      await expect(mine.getByTestId('history-detail')).toBeVisible();
      await expect(mine.getByTestId('my-changes-back')).toBeVisible();
      await expect.poll(() => noPageScroll(page), `历史页签在 ${width} 像素下横向滚动`).toBe(true);
      await mine.getByTestId('my-changes-back').click();
      await mine.locator('[data-testid="my-changes-tab"][data-tab="changes"]').click();

      // 分支页：宽屏的分区表头有列标题；收窄后列标题不显示，每行折成卡片
      await page.setViewportSize(wide);
      await openBranches(page);
      const section = page.getByTestId('branches-mine');
      const column = section.getByText(t('落后 | 领先'), { exact: true });
      await expect(column).toBeVisible();
      await expect(section.getByTestId('branch-row')).toHaveCount(1);
      await page.setViewportSize({ width, height: 844 });
      await expect(column).toBeHidden();
      await expect(section.getByText(t('更新'), { exact: true })).toBeHidden();
      await expect(section.getByTestId('branch-row')).toBeVisible();
      await expect.poll(() => noPageScroll(page), `分支页在 ${width} 像素下横向滚动`).toBe(true);

      // 审计：类别的快捷切换在表头里横向滚动，页面本身不横向滚动
      await page.setViewportSize(wide);
      await openView(page, '审计');
      const tabs = page.getByRole('navigation', { name: t('按类别查看'), exact: true });
      await expect(tabs.getByTestId('audit-category-tab')).toHaveCount(7);
      await page.setViewportSize({ width, height: 844 });
      await expect(tabs).toBeVisible();
      expect(await tabs.evaluate(node => getComputedStyle(node).overflowX)).toBe('auto');
      if (width === 390)
        await expect
          .poll(() => tabs.evaluate(node => node.scrollWidth > node.clientWidth), '390 像素下类别切换应可横向滚动')
          .toBe(true);
      await expect.poll(() => noPageScroll(page), `审计页在 ${width} 像素下横向滚动`).toBe(true);
    }
  }
);
