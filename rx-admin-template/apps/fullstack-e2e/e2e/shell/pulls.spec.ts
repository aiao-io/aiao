import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { workbenchHome } from '../../../../../packages/rx-collaboration/src/client/space-directory.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  bilingual,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  expectUnpushed,
  insertCategory,
  login,
  mergedElsewhere,
  openPr,
  openPrTab,
  openView,
  pressAcross,
  prShown,
  pushBranch,
  pushedElsewhere,
  syncAction,
  t
} from '../support/index.js';

/**
 * 变更请求照 GitHub 的拉取请求（ADMIN-US-277，D-33）的浏览器用例：列表 `/pulls`（状态切换、分组、搜索、新建变更请求）、详情 `/pull/:id`
 * 的三个页签（对话、版本、改动，页签写在地址的查询里）、旧地址与窄屏。三个 Playwright 项目跑同一份文件，中文与英文各一遍（`@bilingual`）。
 *
 * testid：列表页 `pulls-page`（顶栏里是 `pulls-new`、`pulls-search`、`pulls-state`（`data-state`、`data-count`、`aria-pressed`）与分组
 * `change-request-group`），行 `pull-row`（`data-pr-id`、`data-status`）与标题链接 `pull-row-title`（可访问名称「标题 · 状态」）；选分支对话框
 * `new-request-dialog` 与其中的 `new-request-branch`；详情 `pr-detail`（`data-tab`）、页签 `pr-tab`（`data-tab`）、页头 `pr-header`、
 * 状态胶囊 `pr-state`、`pr-state-line`、说明 `pr-description`、右侧栏 `pr-sidebar`。外壳的页签栏是 `admin-tab`。
 */

const wide = { width: 1280, height: 900 };
/** 别人的命令经实时通道到达、列表读到服务端分页的一组：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
const rowsOf = (page: Page) => page.getByTestId('pull-row');
const stateOf = (page: Page, state: 'open' | 'closed') =>
  page.locator(`[data-testid="pulls-state"][data-state="${state}"]`);
/** 页面没有横向滚动（改视口之后的重排是异步的，轮询到不再溢出）。 */
const expectNoPageScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), { timeout: 10_000 })
    .toBe(true);

/** 合并者名下推送一条分支并送审（审核中），交回变更请求的标识。 */
async function reviewing(page: Page, fixture: RoleFixture, title: string): Promise<string> {
  const { taskId, source } = await pushedElsewhere(
    page,
    fixture,
    fixture.accounts.merger.id,
    title,
    insertCategory(`${title}的分类`)
  );
  const id = randomUUID();
  await act(page, fixture.workbench, {
    type: 'submit',
    id,
    taskId,
    title,
    description: `${title}的说明`,
    expectedSource: source
  });
  return id;
}

test(
  '列表照 GitHub 的 Pull requests：页头与「新建变更请求」、搜索框、打开与已关闭的切换、三组，每行是图标、标题链接与一行说明；已关闭写进地址、刷新停在原处；搜索按标题（ADMIN-US-277 AC#1）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(wide);
    const fixture = await roleFixture(page.request, 0, 'none');
    // 合并者一键合并一条（已合并），另推送一条送审（审核中）
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await mergedElsewhere(
      merger.page,
      fixture,
      fixture.accounts.merger.id,
      '合并过的调价',
      insertCategory('合并来的分类')
    );
    await reviewing(merger.page, fixture, '审核中的调价');
    await merger.context.close();

    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await openView(page, '变更请求');
    await expect(page).toHaveURL(/\/pulls$/);
    const list = page.getByTestId('pulls-page');
    await expect(list.getByRole('heading', { level: 2, name: t('变更请求'), exact: true })).toBeVisible();
    await expect(page.getByTestId('pulls-new')).toHaveText(t('新建变更请求'));
    await expect(page.getByTestId('pulls-search')).toBeVisible();
    await expect(page.getByTestId('change-request-group')).toHaveCount(3);
    // 缺省只列打开的（GitHub 的 is:open）：各写这一组的条数
    await expect(stateOf(page, 'open')).toHaveAttribute('data-count', '1', live);
    await expect(stateOf(page, 'closed')).toHaveAttribute('data-count', '1');
    await expect(stateOf(page, 'open')).toHaveAttribute('aria-pressed', 'true');
    await expect(rowsOf(page)).toHaveCount(1);
    const row = rowsOf(page).first();
    await expect(row).toHaveAttribute('data-status', 'review');
    await expect(row.getByTestId('pull-row-title')).toHaveAccessibleName(`审核中的调价 · ${t('待审核')}`);
    await expect(row).toContainText(t('{v0} 发起', { v0: fixture.accounts.merger.email }));
    // 已关闭：写进地址，只列已合并的那一条；刷新停在已关闭
    await stateOf(page, 'closed').click();
    await expect(page).toHaveURL(/\/pulls\?state=closed$/);
    await expect(rowsOf(page)).toHaveCount(1);
    await expect(rowsOf(page).first()).toHaveAttribute('data-status', 'merged');
    await page.reload();
    await expect(stateOf(page, 'closed')).toHaveAttribute('aria-pressed', 'true', live);
    await expect(rowsOf(page).first()).toHaveAttribute('data-status', 'merged', live);
    // 搜索按标题筛选
    await stateOf(page, 'open').click();
    await expect(page).toHaveURL(/\/pulls$/);
    const search = page.getByTestId('pulls-search');
    await search.fill('没有这一条');
    await expect(rowsOf(page)).toHaveCount(0);
    await expect(list).toContainText(t('没有匹配的变更请求'));
    await search.fill('审核中');
    await expect(rowsOf(page)).toHaveCount(1);
  }
);

test(
  '详情照 GitHub 的拉取请求页：侧栏仍高亮「变更请求」，页头写状态与谁请求把哪条分支合并进主干，三个页签写进地址；后退回到上一个页签，刷新停在同一个页签，外壳的页签栏不多出页签（ADMIN-US-277 AC#2、AC#3）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(wide);
    const fixture = await roleFixture(page.request);
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    const id = await reviewing(merger.page, fixture, '页签的调价');
    await merger.context.close();

    await login(page, fixture.accounts.reviewer);
    await openPr(page, `页签的调价 · ${t('待审核')}`);
    await expect(page).toHaveURL(new RegExp(`/pull/${id}$`));
    // 侧栏高亮、外壳页签与面包屑仍是「变更请求」（菜单别名）
    await expect(page.getByTestId('space-changes').first()).toHaveAttribute('aria-current', 'page');
    const shellTabs = page.getByTestId('admin-tab').filter({ has: page.locator(`a[href^="/pull/${id}"]`) });
    await expect(shellTabs).toHaveCount(1);
    await expect(shellTabs).toHaveAttribute('data-active', 'true');
    await expect(shellTabs).toContainText(t('变更请求'));
    // 页头：标题、状态胶囊与「谁请求把哪条分支合并进主干」
    const header = page.getByTestId('pr-header');
    await expect(header.getByRole('heading', { level: 2, name: '页签的调价', exact: true })).toBeVisible();
    await expect(header.getByTestId('pr-state')).toHaveAttribute('data-status', 'review');
    await expect(header.getByTestId('pr-state-line')).toContainText(fixture.accounts.merger.email);
    await expect(header.getByTestId('pr-state-line')).toContainText('页签的调价');
    // 三个页签，停在对话：说明、讨论、合并框与右侧栏
    const detail = page.getByTestId('pr-detail');
    await expect(detail.getByTestId('pr-tab')).toHaveCount(3);
    await expect(detail).toHaveAttribute('data-tab', 'conversation');
    for (const testid of ['pr-description', 'pr-discussions', 'merge-checklist', 'pr-sidebar'])
      await expect(detail.getByTestId(testid), testid).toBeVisible(live);
    await expect(detail.getByTestId('pr-description')).toContainText('页签的调价的说明');
    // 改动与版本：地址带页签
    await openPrTab(page, 'files');
    await expect(page).toHaveURL(new RegExp(`/pull/${id}\\?tab=files$`));
    await expect(detail.getByTestId('diff-table')).toBeVisible(live);
    await openPrTab(page, 'commits');
    await expect(page).toHaveURL(new RegExp(`/pull/${id}\\?tab=commits$`));
    await expect(detail.getByTestId('pr-history')).toBeVisible();
    // 后退回到上一个页签，刷新停在同一个页签；外壳的页签栏仍只有这一个页签
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/pull/${id}\\?tab=files$`));
    await expect(detail).toHaveAttribute('data-tab', 'files');
    await page.reload();
    await expect(page.getByTestId('pr-detail')).toHaveAttribute('data-tab', 'files', live);
    await expect(page.getByTestId('diff-table')).toBeVisible(live);
    await expect(shellTabs).toHaveCount(1);
  }
);

test(
  '本地修改未推送时从列表去推送，推送后从状态栏的分支右侧新建变更请求（ADMIN-US-277 AC#5）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(wide);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '状态栏发起');
    await createRecord(page, '资产分类', { 分类名: '状态栏发起的分类' });
    await expectUnpushed(page);
    await openView(page, '变更请求');
    await page.getByTestId('pulls-new').click();
    const picker = page.getByTestId('new-request-dialog');
    await expect(picker).toContainText(t('请先推送本地修改，再新建变更请求。'));
    await picker.getByRole('button', { name: t('去推送'), exact: true }).click();
    await expect(page).toHaveURL(/\/my-changes$/);
    await pushBranch(page);
    const bar = page.getByTestId('admin-status-bar-start');
    const entry = bar.getByRole('button', { name: t('新建变更请求'), exact: true });
    await expect(entry).toBeVisible();
    const chip = (await bar.getByTestId('branch-chip').boundingBox())!;
    expect((await entry.boundingBox())!.x).toBeGreaterThanOrEqual(chip.x + chip.width);
    await entry.click();
    await picker.getByTestId('new-request-branch').click();
    const dialog = page.getByTestId('submit-dialog');
    await expect(dialog.getByTestId('submit-dialog-title')).toHaveValue('状态栏发起');
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(page).toHaveURL(/\/pull\/[^/?]+$/, { timeout: 80_000 });
    await expect(prShown(page, '状态栏发起', t('待审核'))).toBeVisible();
  }
);

test(
  '列表页头的「新建变更请求」：先选我名下能新建的分支，再送审，进入新的变更请求；没有可选的分支时写明原因并能去分支页（ADMIN-US-277 AC#5）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(wide);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '列表发起');
    await createRecord(page, '资产分类', { 分类名: '列表发起的分类' });
    await pushBranch(page);
    await openView(page, '变更请求');
    await page.getByTestId('pulls-new').click();
    const picker = page.getByTestId('new-request-dialog');
    await expect(picker).toBeVisible();
    const choice = picker.getByTestId('new-request-branch');
    await expect(choice).toHaveCount(1);
    await expect(choice).toHaveAttribute('data-mode', 'submit');
    await expect(choice).toContainText('列表发起');
    await choice.click();
    const dialog = page.getByTestId('submit-dialog');
    await expect(dialog).toHaveAttribute('data-mode', 'submit');
    await expect(dialog.getByTestId('submit-dialog-title')).toHaveValue('列表发起');
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(page).toHaveURL(/\/pull\/[^/?]+$/, { timeout: 80_000 });
    await expect(prShown(page, '列表发起', t('待审核'))).toBeVisible();
    // 这条分支已在审核中：再点「新建变更请求」没有可选的分支，写明原因，「打开分支页」去分支页
    await openView(page, '变更请求');
    await page.getByTestId('pulls-new').click();
    await expect(picker.getByTestId('new-request-branch')).toHaveCount(0);
    await expect(picker).toContainText(t('当前分支已有审核中的变更请求。'));
    await picker.getByRole('button', { name: t('打开分支页'), exact: true }).click();
    await expect(page).toHaveURL(/\/branches$/);
    await expect(page.getByTestId('new-request-dialog')).toHaveCount(0);
  }
);

test(
  '旧地址与站内链接：/changes 不再是工作台页面、回到概览，/notifications 转到 /pulls；概览的待我审核进入 /pulls?group=review（ADMIN-US-277 AC#6）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(wide);
    const fixture = await roleFixture(page.request);
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await reviewing(merger.page, fixture, '待我审核的调价');
    await merger.context.close();
    await login(page, fixture.accounts.reviewer);
    await enterWorkbench(page);
    for (const old of ['/changes', `/changes/${randomUUID()}`]) {
      await page.goto(old);
      await expect(page).toHaveURL(new RegExp(`${workbenchHome}$`), live);
    }
    await page.goto('/notifications');
    await expect(page).toHaveURL(/\/pulls$/, live);
    await page.goto(workbenchHome);
    const pending = page.locator('[data-testid="dashboard-sync-item"][data-item="pending-review"]');
    await expect(pending).toHaveAttribute('data-value', '1', live);
    await pending.click();
    await expect(page).toHaveURL(/\/pulls\?group=review$/, live);
    await expect(page.locator('[data-testid="change-request-group"][data-group="review"]')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
  }
);

test(
  '窄屏（外壳的移动端判定）：列表行折行显示，详情的右侧栏排在对话之后，三个页签都可用；页面不出现横向滚动（ADMIN-US-277 AC#7）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    const id = await reviewing(merger.page, fixture, '窄屏里很长很长的变更请求标题，用来看折行的效果');
    await merger.context.close();
    await page.setViewportSize(wide);
    await login(page, fixture.accounts.reviewer);
    await enterWorkbench(page);
    for (const width of [390, 760]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/pulls');
      await expect(rowsOf(page)).toHaveCount(1, live);
      await expectNoPageScroll(page);
      await page.goto(`/pull/${id}`);
      const detail = page.getByTestId('pr-detail');
      await expect(detail.getByTestId('pr-sidebar')).toBeVisible(live);
      // 打开瞬间「打开即重算」会整块重建右侧栏，一次性 boundingBox 可能读到被换下的节点（null）；
      // 轮询到稳态再比纵向顺序
      const yOf = async (testid: string) =>
        (await detail.getByTestId(testid).boundingBox())?.y ?? Number.NEGATIVE_INFINITY;
      await expect
        .poll(async () => (await yOf('merge-checklist')) < (await yOf('pr-sidebar')), { timeout: 10_000 })
        .toBe(true);
      await expectNoPageScroll(page);
      for (const tab of ['files', 'commits'] as const) {
        await openPrTab(page, tab);
        await expectNoPageScroll(page);
      }
    }
  }
);

test('整页重绘落在按下与松开之间不吞掉点击：详情页上按住「改动」页签时断网，松开后切到改动；按住「撤回」时断网又联网，松开后撤回', async ({
  page,
  context
}) => {
  test.setTimeout(240_000);
  await page.setViewportSize(wide);
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '按住再松开');
  await createRecord(page, '资产分类', { 分类名: '按住再松开的分类' });
  await pushBranch(page);
  await createPr(page);
  await expect(prShown(page, '按住再松开', t('待审核'))).toBeVisible();
  // 页面推迟到松开才重绘：断网与联网看顶栏的同步按钮，它不归这一页画
  const offline = async () => {
    await context.setOffline(true);
    await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  };
  const online = async () => {
    await context.setOffline(false);
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  };
  await pressAcross(page, page.locator('[data-testid="pr-tab"][data-tab="files"]'), offline);
  await expect(page.getByTestId('pr-detail')).toHaveAttribute('data-tab', 'files');
  await expect(page).toHaveURL(/[?&]tab=files(&|$)/);
  await online();
  await openPrTab(page, 'conversation');
  await pressAcross(page, page.getByTestId('change-request-withdraw'), async () => {
    await offline();
    await online();
  });
  await expect(prShown(page, '按住再松开', t('已关闭'))).toBeVisible();
});
