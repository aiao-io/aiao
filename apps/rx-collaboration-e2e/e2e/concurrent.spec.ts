import { commandRoutes, commandTypeOf, roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import {
  addCategory,
  branchChip,
  categories,
  createBranch,
  enter,
  enterAs,
  firstOpen,
  mainNames,
  mergeToMain,
  open,
  push,
  pushedNames,
  renameCategory,
  settled,
  startPush,
  submitForReview,
  syncGroup
} from './support.js';

/** 几个人、几个标签页同时改同一份数据：后来的不覆盖先来的，也没有谁的修改丢掉。 */

test('两名成员改了同一条分类：后合并的一方逐项选取值，双方其余的修改都进主干', async ({ page, browser, baseURL }) => {
  test.slow();
  const fixture = await roleFixture(page.request, 0, 'none');
  const merger = await enterAs(browser, baseURL, fixture.accounts.merger);
  await createBranch(merger, '共同起点');
  await addCategory(merger, '桌椅');
  await push(merger);
  await mergeToMain(merger);

  // 编辑者从这个起点改名并另加一条，推送；合并者改同一条的名字，也另加一条，先进主干
  await enter(page, fixture.accounts.editor);
  await createBranch(page, '编辑者的修改');
  await renameCategory(page, '桌椅', '办公桌椅');
  await addCategory(page, '编辑者新增');
  await push(page);
  await createBranch(merger, '合并者的修改');
  await renameCategory(merger, '桌椅', '会议桌椅');
  await addCategory(merger, '合并者新增');
  await push(merger);
  await mergeToMain(merger);

  await submitForReview(page, '调整分类');

  // 冲突只有同一条的名字这一处；选好之前合并不了
  await expect(page.locator('#merge-condition-conflicts')).toContainText('还有 1 处未解决的冲突', settled);
  await page.locator('[data-testid="pr-tab"][data-tab="files"]').click();
  await page.getByTestId('conflict-open').click();
  const conflicts = page.getByTestId('conflict-dialog');
  await expect(conflicts.getByTestId('conflict-item')).toHaveCount(1);
  await conflicts.getByTestId('conflict-use-source').check();
  await conflicts.getByTestId('conflict-confirm').click();
  await expect(conflicts).toHaveCount(0);
  await page.locator('[data-testid="pr-tab"][data-tab="conversation"]').click();
  await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible(settled);
  expect(await mainNames(page, fixture)).toEqual(['会议桌椅', '合并者新增']);

  await open(merger, '变更请求');
  await merger.getByRole('link', { name: /^调整分类/ }).click();
  await merger.getByTestId('pr-merge').click();
  await expect.poll(() => mainNames(page, fixture), settled).toEqual(['办公桌椅', '合并者新增', '编辑者新增']);
  await merger.context().close();
});

test('同一条分支开着两个标签页：一个推送期间另一个照常编辑，后来的修改不混进这次推送，也不丢', async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await enter(page, fixture.accounts.editor);
  await createBranch(page, '盘点');
  await addCategory(page, '推送之前');
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(branchChip(other)).toContainText('分支：盘点', firstOpen);

  // 停住第一页的上传，直到第二页改完
  const uploading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route(commandRoutes, async route => {
    if (commandTypeOf(route.request()) === 'upload') {
      uploading.resolve();
      await release.promise;
    }
    await route.fallback();
  });
  await startPush(page);
  await uploading.promise;
  await addCategory(other, '推送期间');
  await startPush(other);
  await expect(other.getByTestId('sync-result')).toContainText('另一个标签页正在推送', settled);

  release.resolve();
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success', settled);
  expect(await pushedNames(page, fixture, '盘点')).toEqual(['推送之前']);
  for (const tab of [page, other]) {
    await expect(categories(tab)).toHaveCount(2);
    await expect(syncGroup(tab).getByTestId('sync-pushable-count')).toHaveText('1', settled);
  }
  await push(other);
  expect(await pushedNames(page, fixture, '盘点')).toEqual(['推送之前', '推送期间']);
  await expect(page.getByTestId('branch-chip-unpushed')).toHaveCount(0, settled);
});
