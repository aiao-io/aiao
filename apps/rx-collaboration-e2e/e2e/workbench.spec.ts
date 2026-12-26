import { mainRecords, roleFixture, spaceSnapshot } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import {
  addCategory,
  branchChip,
  categories,
  createBranch,
  enter,
  enterAs,
  firstOpen,
  open,
  push,
  settled,
  syncAction,
  syncGroup
} from './support.js';

/**
 * 协作包自己的全栈用例：不带框架的测试页，一次性 Supabase 栈，只跑中文。覆盖一条完整的协作流程与几条容易断的边界；三端应用的界面、
 * 英文、无障碍与全部分支场景由管理端模板的全栈用例验证。
 */

test('改动从分支经审核进入主干，另一名成员拉取后看到它', async ({ page, browser, baseURL }) => {
  const fixture = await roleFixture(page.request);
  const reader = await enterAs(browser, baseURL, fixture.accounts.viewer);
  await open(reader, '资产分类');
  await expect(categories(reader)).toHaveCount(0);

  await enter(page, fixture.accounts.editor);
  await createBranch(page, '补录分类');
  await addCategory(page, '办公家具');
  await expect(page.getByTestId('branch-chip-unpushed')).toBeVisible();
  // 推送之前云端主干没有这条记录
  expect(await mainRecords(page, fixture, fixture.workbench)).not.toContain('办公家具');
  await push(page);

  await branchChip(page).click();
  await page.getByTestId('branch-main-action').click();
  const dialog = page.getByTestId('submit-dialog');
  await dialog.getByTestId('submit-dialog-title').fill('补录办公家具');
  await dialog.getByTestId('submit-dialog-confirm').click();
  await expect(page).toHaveURL(/\/pull\/[^/]+$/, settled);

  // 审核与合并都在变更请求页上完成
  const reviewer = await enterAs(browser, baseURL, fixture.accounts.merger);
  await open(reviewer, '变更请求');
  await reviewer.getByRole('link', { name: /^补录办公家具/ }).click();
  await reviewer.getByTestId('pr-approve-merge').click();
  await expect(reviewer.getByTestId('merge-landing-result')).toBeVisible(settled);
  expect(await mainRecords(page, fixture, fixture.workbench)).toContain('办公家具');
  const { changeRequests } = await spaceSnapshot(page, fixture, fixture.workbench);
  expect(changeRequests.map(request => request.status)).toEqual(['merged']);

  // 只读成员不能写，但能拉取并看到合并的结果
  await expect(syncAction(reader)).toHaveAttribute('data-action', 'pull', settled);
  await syncAction(reader).click();
  await expect(categories(reader)).toHaveText([/办公家具/], settled);
  await expect(reader.getByTestId('space-entities')).toHaveAttribute('inert', '');
  await reviewer.context().close();
  await reader.context().close();
});

test('断网后重新打开页面仍能改，恢复联网再推送', async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await enter(page, fixture.accounts.editor);
  await createBranch(page, '离线补录');
  await addCategory(page, '联网时新增');
  await push(page);
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true', firstOpen);

  await page.context().setOffline(true);
  await page.reload();
  await expect(branchChip(page)).toContainText('分支：离线补录', firstOpen);
  await addCategory(page, '断网时新增');
  await expect(categories(page)).toHaveCount(2);
  await expect(page.getByTestId('branch-chip-unpushed')).toBeVisible();

  await page.context().setOffline(false);
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true', settled);
  await push(page);
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
});

test('有未推送的修改时退出账号先问，确认后本机副本一并移除', async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await enter(page, fixture.accounts.editor);
  await createBranch(page, '还没推送');
  await addCategory(page, '只在这台设备上');

  await page.getByTestId('account-menu').locator('summary').click();
  await page.getByRole('button', { name: '退出账号', exact: true }).click();
  const confirm = page.getByTestId('sign-out-confirm');
  await expect(confirm).toBeVisible();
  await confirm.getByTestId('sign-out-anyway').click();
  await expect(page).toHaveURL(/\/login\?redirect=/, settled);
  const copies = await page.evaluate(async () => (await indexedDB.databases()).map(database => database.name));
  expect(copies.filter(name => name?.includes('collaboration-e2e'))).toEqual([]);
});
