import { expect, test, type Page, type Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { testPointsKey } from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import type { ChangeSet } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture } from '../fixtures.js';
import { openSearch } from '../support/collaboration.js';
import {
  accountContext,
  bilingual,
  checkUpdates,
  confirmUpdate,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  entityTab,
  expectList,
  expectUnpushed,
  firstOpenOnNewDevice,
  insertCategory,
  listRecords,
  login,
  mergedElsewhere,
  openBranch,
  openView,
  pullBranch,
  pushBranch,
  rest,
  rpc,
  scope,
  secondTab,
  syncGroup,
  t,
  updateBranch,
  whileOffline
} from '../support/index.js';

/** 本机数据、本机库的说法（中英文界面）：下线之后不该再出现。 */
const localDataText = /本机数据|本机库|设备共用|local data|local library/i;
/**
 * 工作台的搜索、概览与命令面板（ADMIN-US-247）：搜索与统计的范围是工作台当前分支此设备上的数据（含未推送的修改），不含另一条分支与
 * 本机库；站点根落到概览；离线照常只读本机；只读成员可用，被隐藏的实体不出现，非成员绕过界面读不到。按 D-30 只在 React 的中英文两个
 * 项目上验收；同一份文件也在 Angular 与 Vue 的项目里跑，作参考。本机工作台库已随 ADMIN-US-267 下线：AC#1、AC#4、AC#5、AC#10 里
 * 「本机库子树（下线之前）」的部分改为断言 `/local/…` 落到工作台的同名页面，旧库不被打开由 `local-decommission.spec.ts` 断言。
 */

/** 删除一条分类的单元（主干上的版本删掉它）。 */
const deleteCategory = (id: string, name: string): ChangeSet[] => [
  {
    namespace: 'assets',
    entity: 'AssetCategory',
    entityId: id,
    operation: 'delete',
    patch: null,
    inversePatch: { name }
  }
];

/** 经「我的修改」页放弃当前分支上全部未推送的修改。 */
async function discardChanges(page: Page) {
  await openView(page, '我的修改');
  const changes = page.getByTestId('my-changes');
  await expect(changes).toBeVisible();
  await expect(changes.locator('[data-loading]')).toHaveCount(0);
  await changes.getByTestId('my-changes-discard').click();
  const dialog = page.getByTestId('my-changes-discard-dialog');
  await dialog.getByTestId('my-changes-discard-confirm').click();
  await expect(dialog).toHaveCount(0);
}

/** 发往云端的请求（Supabase 的 REST、认证、实时与命令入口），同源的页面资源不算。 */
const cloudRequest = (item: Request) => {
  const url = new URL(item.url());
  return (
    url.pathname.startsWith('/collaboration-api') ||
    url.pathname.startsWith('/rest/') ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/realtime/') ||
    url.pathname.startsWith('/functions/')
  );
};

const searchInput = (page: Page) => page.getByTestId('search-input');
const results = (page: Page) => page.getByTestId('search-result');
const syncItem = (page: Page, item: string) => page.locator(`[data-testid="dashboard-sync-item"][data-item="${item}"]`);
const metricCard = (page: Page, entity: string) =>
  page.locator(`[data-testid="dashboard-metric-card"][data-entity="${entity}"]`);
/** 变更请求页的分组按钮（ADMIN-US-265）。 */
const changeGroup = (page: Page, key: string) =>
  page.locator(`[data-testid="change-request-group"][data-group="${key}"]`);

/** 变更请求页停在「待我审核」分组：该组按下、写 1 条，列表就是那 1 条送审的变更请求。 */
async function expectReviewGroup(page: Page): Promise<void> {
  await expect(changeGroup(page, 'review')).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
  await expect(changeGroup(page, 'review')).toHaveAttribute('data-count', '1', { timeout: 30_000 });
  await expect(changeGroup(page, 'all')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('ul[data-group="review"] > li')).toHaveCount(1);
}

/** 经侧栏打开工作台的搜索页并输入关键词。 */
async function search(page: Page, keyword: string) {
  await openSearch(page);
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByTestId('search-page')).toBeVisible();
  await searchInput(page).fill(keyword);
}

/** 搜索结果的摘要，排好序。 */
async function snippets(page: Page): Promise<string[]> {
  return (await results(page).locator('[data-user-content]').allTextContents()).sort();
}

/** 等搜索结果恰好是这些摘要（顺序无关）。 */
async function expectResults(page: Page, expected: string[]) {
  await expect.poll(() => snippets(page), { timeout: 30_000 }).toEqual([...expected].sort());
}

test(
  'AC#1、AC#10：站点根落到工作台的概览；搜索页的结果是当前分支的主干记录与未推送的新建，写明实体与命中字段，不含另一条分支；原本机库子树的地址落到工作台的同名页面',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '起点', insertCategory('检索词主干'));
    await merger.context.close();
    await login(page, fixture.accounts.editor);
    await page.goto('/');
    await expect(page).toHaveURL(/\/dashboard$/);
    await enterWorkbench(page);
    await expect(page.getByTestId('dashboard-page')).toBeVisible();
    await createTask(page, '检索甲');
    await createRecord(page, '资产分类', { 分类名: '检索词甲' });
    await createTask(page, '检索乙');
    await createRecord(page, '资产分类', { 分类名: '检索词乙' });
    await openBranch(page, '检索甲');
    await search(page, '检索词');
    await expectResults(page, ['检索词主干', '检索词甲']);
    for (const row of await results(page).all()) {
      await expect(row).toHaveAttribute('data-entity', 'assets/AssetCategory');
      await expect(row).toContainText(`${t('分类')} · ${t('名称')}`);
    }
    // 刷新后停在原页；/dashboard、/search 不再重定向到本机库子树
    // 刷新后停在原页，侧栏对应项高亮；侧栏「概览」「搜索」进入的是工作台的这两页
    for (const [address, menu, root] of [
      ['/dashboard', 'space-dashboard', 'dashboard-page'],
      ['/search', 'space-search', 'search-page']
    ] as const) {
      await page.goto(address);
      await enterWorkbench(page);
      await expect(page).toHaveURL(new RegExp(`${address}$`));
      await expect(page.getByTestId(root)).toBeVisible();
      // 搜索只在顶栏，侧栏没有它的菜单项；其余菜单项按当前地址高亮
      if (menu === 'space-search') await expect(page.getByTestId('space-search')).toHaveCount(0);
      else await expect(page.getByTestId(menu).first()).toHaveAttribute('aria-current', 'page');
    }
    await page.getByTestId('space-dashboard').first().click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId('dashboard-sync-status')).toBeVisible();
    // 本机工作台库已下线（ADMIN-US-267 AC#3）：原本机库子树的同名页面落到工作台的这两页，结果仍只有工作台当前分支的两条
    await page.goto('/local/search');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/search');
    await enterWorkbench(page);
    await searchInput(page).fill('检索词');
    await expectResults(page, ['检索词主干', '检索词甲']);
    await page.goto('/local/dashboard');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/dashboard');
    await enterWorkbench(page);
    await expect(page.getByTestId('dashboard-sync-status')).toBeVisible();
  }
);

test(
  'AC#2：不重新输入，保存后的修改出现在结果里、放弃后不再命中；拉取后分支未并入主干新版本、结果不变；更新分支后主干删掉的不再出现、新增的出现；切到另一条分支后不残留原分支的记录；同一浏览器的另一个标签页不刷新得到同样的结果',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    const mainId = randomUUID();
    await mergedElsewhere(
      merger.page,
      fixture,
      fixture.accounts.merger.id,
      '起点',
      insertCategory('跟随词主干', mainId)
    );
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '跟随甲');
    await createRecord(page, '资产分类', { 分类名: '跟随词一' });
    await pushBranch(page);
    await createTask(page, '跟随乙');
    await createRecord(page, '资产分类', { 分类名: '跟随词乙' });
    await openBranch(page, '跟随甲');
    await search(page, '跟随词');
    await expectResults(page, ['跟随词主干', '跟随词一']);
    const other = await secondTab(page, '/search');
    await enterWorkbench(other);
    await searchInput(other).fill('跟随词');
    await expectResults(other, ['跟随词主干', '跟随词一']);
    // 在实体页保存一条含关键词的修改，回到搜索页：关键词还在，结果按当前数据重查
    await createRecord(page, '资产分类', { 分类名: '跟随词二' });
    await openSearch(page);
    await expect(searchInput(page)).toHaveValue('跟随词');
    await expectResults(page, ['跟随词主干', '跟随词一', '跟随词二']);
    await expectResults(other, ['跟随词主干', '跟随词一', '跟随词二']);
    // 放弃这条修改：不再命中
    await discardChanges(page);
    await openSearch(page);
    await expect(searchInput(page)).toHaveValue('跟随词');
    await expectResults(page, ['跟随词主干', '跟随词一']);
    await expectResults(other, ['跟随词主干', '跟随词一']);
    // 拉取：主干新版本删掉了一条命中记录、新增了一条；分支还没并入主干新版本，结果与实体页一样不变
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '主干变化', [
      ...deleteCategory(mainId, '跟随词主干'),
      ...insertCategory('跟随词新增')
    ]);
    await merger.context.close();
    await pullBranch(page);
    await expectResults(page, ['跟随词主干', '跟随词一']);
    // 更新分支：已删除的不再出现、新增的出现
    await updateBranch(page);
    await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
    await expectResults(page, ['跟随词新增', '跟随词一']);
    await expectResults(other, ['跟随词新增', '跟随词一']);
    // 切到另一条分支：不残留原分支的记录
    await openBranch(page, '跟随乙');
    // 跟随乙在拉取之前从本机主干建出、没有更新：是旧主干的那条加上它自己的
    await expectResults(page, ['跟随词主干', '跟随词乙']);
    await other.close();
  }
);

test(
  'AC#3：统计卡是当前分支的记录数；分支状态写明分支名与未推送；点开各自的页面；页面不出现「最近活动」；待我审核等于审核中、不是我送审的变更请求数，点开进入变更请求页的「待我审核」分组',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'review');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '概览甲');
    await createRecord(page, '资产分类', { 分类名: '概览一' });
    await createRecord(page, '资产分类', { 分类名: '概览二' });
    await expectUnpushed(page, 2);
    await entityTab(page, '资产分类');
    const total = ((await listRecords(page, ['name'])) ?? []).length;
    await page.getByTestId('space-dashboard').first().click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByTestId('dashboard-metrics-scope')).toHaveCount(0);
    await expect(metricCard(page, 'assets/AssetCategory')).toHaveAttribute('data-count', String(total));
    await expect(syncItem(page, 'branch')).toContainText('概览甲');
    await expect(syncItem(page, 'pushable')).toHaveAttribute('data-value', '2');
    await expect(syncItem(page, 'pullable')).toBeVisible();
    // 「最近活动」已搬到状态栏的「推拉记录」对话框（2026-12-11），英文词条随之下线：中英文各写一遍原文，不走 t()
    await expect(page.getByTestId('dashboard-page')).not.toContainText(/最近活动|Recent activity/i);
    await syncItem(page, 'pushable').click();
    await expect(page).toHaveURL(/\/my-changes$/);
    await page.getByTestId('space-dashboard').first().click();
    await syncItem(page, 'pullable').click();
    await expect(page).toHaveURL(/\/my-changes\/history$/);
    await page.getByTestId('space-dashboard').first().click();
    await metricCard(page, 'assets/AssetCategory').click();
    await expect(page).toHaveURL(/\/entities\/assets\/AssetCategory$/);
    // 送审之后，审核者的概览里待我审核为 1（等于变更请求收件箱里待我审核的数字），点开进入变更请求页的「待我审核」分组
    await pushBranch(page);
    await createPr(page);
    const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer, '/dashboard');
    await enterWorkbench(reviewer.page);
    await expect(syncItem(reviewer.page, 'pending-review')).toHaveAttribute('data-value', '1', { timeout: 30_000 });
    await syncItem(reviewer.page, 'pending-review').click();
    await expect(reviewer.page).toHaveURL(/\/pulls\?group=review$/);
    await expectReviewGroup(reviewer.page);
    // 刷新后仍停在「待我审核」分组
    await reviewer.page.reload();
    await expectReviewGroup(reviewer.page);
    await reviewer.context.close();
  }
);

test(
  'AC#3：云端有 3 个待拉取的版本时，概览的待拉取是 3 个版本、等于同步按钮上的 ↓N，并附上次检查时间；点开进入「我的修改」页的历史页签',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    await login(page, fixture.accounts.editor, '/dashboard');
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '未推送一' });
    await createRecord(page, '资产分类', { 分类名: '未推送二' });
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    for (const name of ['待拉一', '待拉二', '待拉三'])
      await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, name, insertCategory(name));
    await merger.context.close();
    await checkUpdates(page);
    await page.getByTestId('space-dashboard').first().click();
    await expect(syncItem(page, 'pullable')).toHaveAttribute('data-value', '3', { timeout: 30_000 });
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('3');
    await expect(syncItem(page, 'pullable')).toContainText(t('上次检查：{v0}', { v0: '' }).trim());
    await expect(syncItem(page, 'pushable')).toHaveAttribute('data-value', '2');
    await syncItem(page, 'pullable').click();
    await expect(page).toHaveURL(/\/my-changes\/history$/);
  }
);

test(
  'AC#4：命令面板在工作台里：菜单分组只有工作台侧栏的条目（选中进入站点根下的页面），数据记录分组只给当前分支的记录，选中进入该实体在站点根下的页面；原本机库子树的地址落到工作台',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '面板甲');
    await createRecord(page, '资产分类', { 分类名: '面板检索词' });
    await page.getByTestId('space-dashboard').first().click();
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('面板检索词');
    const option = page.getByTestId('admin-palette-option').filter({ hasText: '面板检索词' });
    await expect(option).toHaveCount(1, { timeout: 30_000 });
    await option.click();
    await expect(page).toHaveURL(/^[^?#]*\/entities\/assets\/AssetCategory$/);
    // 菜单分组：读外壳当前的工作台侧栏，没有本机数据的条目；选中「搜索」进入站点根下的搜索页（侧栏同名项的地址）
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill(t('搜索'));
    const menuOption = page.getByTestId('admin-palette-option').filter({ hasText: new RegExp(`^${t('搜索')}`) });
    await expect(menuOption.first()).toBeVisible();
    await expect(page.getByTestId('admin-palette')).not.toContainText(localDataText);
    await menuOption.first().click();
    await expect(page).toHaveURL(/^[^?#]*\/search$/);
    // 原本机库子树（ADMIN-US-267 下线）：地址落到工作台的同名页面，命令面板仍是工作台的
    await page.goto('/local/search');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/search');
    await enterWorkbench(page);
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('面板检索词');
    await expect(page.getByTestId('admin-palette-option').filter({ hasText: '面板检索词' })).toHaveCount(1, {
      timeout: 30_000
    });
  }
);

test(
  'AC#7：离线时搜索与命令面板照常返回本机结果；统计卡与未推送照常；待拉取与待我审核标明离线',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '离线甲');
    await createRecord(page, '资产分类', { 分类名: '离线检索词' });
    await page.getByTestId('space-dashboard').first().click();
    await expect(syncItem(page, 'pushable')).toHaveAttribute('data-value', '1');
    // 全程不发云端请求：断网期间逐个记下页面发出的请求，云端的一个都不该有（断网时请求照样会发起，只是失败）
    const cloud: string[] = [];
    const record = (item: Request) => {
      if (cloudRequest(item)) cloud.push(item.url());
    };
    await whileOffline(page, async () => {
      page.on('request', record);
      await search(page, '离线检索词');
      await expectResults(page, ['离线检索词']);
      await page.getByTestId('space-dashboard').first().click();
      await expect(syncItem(page, 'pushable')).toHaveAttribute('data-value', '1');
      await expect(metricCard(page, 'assets/AssetCategory')).toHaveAttribute('data-count', /\d+/);
      await expect(syncItem(page, 'pullable').getByTestId('dashboard-offline')).toBeVisible();
      await expect(syncItem(page, 'pending-review').getByTestId('dashboard-offline')).toBeVisible();
      await page.getByTestId('admin-widget-search').click();
      await page.getByTestId('admin-palette-input').fill('离线检索词');
      const option = page.getByTestId('admin-palette-option').filter({ hasText: '离线检索词' });
      await expect(option).toHaveCount(1, { timeout: 30_000 });
      await option.click();
      await expect(page).toHaveURL(/\/entities\/assets\/AssetCategory$/);
      page.off('request', record);
    });
    expect(cloud).toEqual([]);
  }
);

test(
  'AC#8：只读成员可以搜索、看概览、经命令面板跳转，跳转后的实体页只读并写明原因；非成员绕过界面直接调用概览所读的待拉取与变更请求读取，读不到任何版本、数字或分支头',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 1, 'none');
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '起点', insertCategory('只读检索词'));
    await merger.context.close();
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await search(page, '只读检索词');
    await expectResults(page, ['只读检索词']);
    await page.getByTestId('space-dashboard').first().click();
    await expect(metricCard(page, 'assets/AssetCategory')).toHaveAttribute('data-count', '1');
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('只读检索词');
    const option = page.getByTestId('admin-palette-option').filter({ hasText: '只读检索词' });
    await expect(option).toHaveCount(1, { timeout: 30_000 });
    await option.click();
    await expect(page).toHaveURL(/\/entities\/assets\/AssetCategory$/);
    // 跳转后的实体页只读并写明原因（我的角色是只读成员）
    await expect(page.getByTestId('entity-write-blocked')).toContainText(t('只读成员'));
    const outsider = await accountContext(browser, baseURL, fixture.extra[0]!);
    const space = fixture.workbench;
    const args = { p_team_id: space.teamId, p_app_id: space.appId };
    expect(
      await rpc(outsider.page, fixture, 'rx_team_commit_page', {
        ...args,
        p_ref: 'shared',
        p_after: null,
        p_limit: 100
      })
    ).toEqual({ status: 200, body: null });
    const requests = await rest(outsider.page, fixture, `admin_prs?${scope(space)}&select=id,status`);
    expect(requests).toEqual({ status: 200, body: [] });
    const heads = await rest(outsider.page, fixture, `admin_workspaces?${scope(space)}&select=head`);
    expect(heads).toEqual({ status: 200, body: [] });
    await outsider.context.close();
  }
);

test(
  'AC#5：搜索页与命令面板里输入关键词、结果尚未返回时立即切到另一条分支：那条分支的搜索页与命令面板不出现原先那次查询的任何结果，页面不报错',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '中止甲');
    await createRecord(page, '资产分类', { 分类名: '中止词甲' });
    await createTask(page, '中止乙');
    await createRecord(page, '资产分类', { 分类名: '中止词乙' });
    await openBranch(page, '中止甲');
    // 搜索页：输入之后（防抖 300 毫秒之内，查询尚未返回）立即切到乙
    await openSearch(page);
    await expect(page.getByTestId('search-page')).toBeVisible();
    await searchInput(page).fill('中止词');
    await openBranch(page, '中止乙');
    await openSearch(page);
    await expect(searchInput(page)).toHaveValue('中止词');
    await expectResults(page, ['中止词乙']);
    // 命令面板：输入之后立即关上面板、切回甲；甲的面板只给甲的记录
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('中止词');
    await page.keyboard.press('Escape');
    await openBranch(page, '中止甲');
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('中止词');
    const options = page.getByTestId('admin-palette-option').filter({ hasText: '中止词' });
    await expect(options).toHaveCount(1, { timeout: 30_000 });
    await expect(options).toContainText('中止词甲');
    expect(errors).toEqual([]);
  }
);

/**
 * 页面加载之前挂上搜索安装的注入点：按 sessionStorage 里的一次性指令停住（直到用例经 {@link releaseSearchInstall} 放行）或抛错
 * （`src/client/test-points.ts` 的 `search-install`）。停住不按固定时长：建立索引期间页面的样子要等页面冷启动之后才看得到，固定停几秒时
 * 慢的运行里断言开始之前窗口已经过了。
 */
async function searchInstallHook(page: Page) {
  await page.addInitScript(key => {
    Reflect.set(globalThis, key, {
      'search-install': () => {
        const mode = sessionStorage.getItem('__searchInstall');
        sessionStorage.removeItem('__searchInstall');
        if (mode === 'fail') throw new Error('injected index failure');
        if (mode === 'stall')
          return new Promise<void>(resolve => Reflect.set(globalThis, '__releaseSearchInstall', resolve));
        return undefined;
      }
    });
  }, testPointsKey);
}

/** 放行被停住的搜索安装（没有停住的时候什么都不做）。 */
async function releaseSearchInstall(page: Page) {
  await page.evaluate(() => (Reflect.get(globalThis, '__releaseSearchInstall') as (() => void) | undefined)?.());
}

test(
  'AC#6：为搜索建立索引期间写明正在建立索引、不出现空白页，完成后可搜到既有记录；建立失败时实体页、概览、推送照常、2 条修改仍在，搜索页写明暂不可用的原因并给出重试，重试成功后可搜到',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    await searchInstallHook(page);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '索引词一' });
    await createRecord(page, '资产分类', { 分类名: '索引词二' });
    await expectUnpushed(page, 2);
    // 建立索引期间（带搜索插件的连接停住，直到放行）：概览已经画出来、写明正在为搜索建立索引，不是空白页
    await page.evaluate(() => sessionStorage.setItem('__searchInstall', 'stall'));
    await page.goto('/dashboard');
    await expect(page.getByTestId('dashboard-page')).toBeVisible(firstOpenOnNewDevice);
    await expect(page.getByTestId('search-indexing')).toBeVisible(firstOpenOnNewDevice);
    await expect(page.getByTestId('dashboard-opening')).toBeVisible();
    await releaseSearchInstall(page);
    await enterWorkbench(page);
    await search(page, '索引词');
    await expectResults(page, ['索引词一', '索引词二']);
    // 建立失败：不带搜索重开，实体页、概览与推送照常，2 条修改仍在
    await page.evaluate(() => sessionStorage.setItem('__searchInstall', 'fail'));
    await page.goto('/search');
    await enterWorkbench(page);
    const unavailable = page.getByTestId('search-unavailable');
    await expect(unavailable).toBeVisible();
    await expect(unavailable).toContainText('injected index failure');
    await expect(searchInput(page)).toBeDisabled();
    await expectUnpushed(page, 2);
    await page.getByTestId('space-dashboard').first().click();
    await expect(syncItem(page, 'pushable')).toHaveAttribute('data-value', '2');
    await expect(metricCard(page, 'assets/AssetCategory')).toHaveAttribute('data-count', '2');
    await expectList(page, '资产分类', 'name', ['索引词一', '索引词二']);
    await pushBranch(page);
    // 重试：重新载入页面、带搜索插件重开（注入点这次放行），可搜到既有记录
    await openSearch(page);
    // 同步结果提示浮在页面内容上方（保留到下一轮或被关闭）：先收起再点重试，否则提示会截住指针事件
    const notice = page.getByTestId('sync-result');
    if (await notice.count()) await notice.getByRole('button').click();
    await page.getByTestId('search-retry').click();
    await enterWorkbench(page);
    await expect(page.getByTestId('search-unavailable')).toHaveCount(0);
    await searchInput(page).fill('索引词');
    await expectResults(page, ['索引词一', '索引词二']);
  }
);

/** 夹具开关（`apps/react/src/e2e-fixture/`，用例构建才有）：为实体菜单「里程碑」声明 `requires: ["merge"]`。 */
const spaceAccessFixtureKey = 'admin-e2e.space-access-fixture';

test(
  'AC#8：实体菜单「里程碑」声明了只读成员没有的合并权：它的记录与统计卡不出现在只读成员的搜索结果、命令面板与概览里，其余实体照常',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    const projectId = randomUUID();
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '起点', [
      {
        namespace: 'planning',
        entity: 'Project',
        entityId: projectId,
        operation: 'insert',
        patch: { name: '可见项目检索词' },
        inversePatch: null
      },
      {
        namespace: 'planning',
        entity: 'Milestone',
        entityId: randomUUID(),
        operation: 'insert',
        patch: { name: '隐藏里程碑检索词', projectId },
        inversePatch: null
      }
    ]);
    await merger.context.close();
    await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [spaceAccessFixtureKey, 'declared']);
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    // 搜索：可见实体的记录照常命中，被隐藏实体的记录不出现
    await search(page, '可见项目检索词');
    await expectResults(page, ['可见项目检索词']);
    await searchInput(page).fill('隐藏里程碑检索词');
    // 命中只有被隐藏实体的记录：页面不列出（状态行不写「没有找到」，因为搜索本身有命中，只是不在可见范围里）
    await expect(results(page)).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId('search-state')).not.toContainText(t('正在搜索…'));
    await expect(results(page)).toHaveCount(0);
    // 概览：没有「里程碑」的统计卡，「项目」照常
    await page.getByTestId('space-dashboard').first().click();
    await expect(metricCard(page, 'planning/Project')).toHaveAttribute('data-count', '1');
    await expect(metricCard(page, 'planning/Milestone')).toHaveCount(0);
    // 命令面板：数据记录分组里没有被隐藏实体的记录
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('可见项目检索词');
    await expect(page.getByTestId('admin-palette-option').filter({ hasText: '可见项目检索词' })).toHaveCount(1, {
      timeout: 30_000
    });
    await page.getByTestId('admin-palette-input').fill('隐藏里程碑检索词');
    await expect(page.getByTestId('admin-palette')).toBeVisible();
    await expect(page.getByTestId('admin-palette-option').filter({ hasText: '隐藏里程碑检索词' })).toHaveCount(0);
  }
);
