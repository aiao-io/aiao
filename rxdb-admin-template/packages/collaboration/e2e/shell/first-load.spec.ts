import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture } from '../fixtures.js';
import {
  accountContext,
  bilingual,
  editor,
  enterWorkbench,
  expectList,
  firstOpenOnNewDevice,
  insertCategory,
  login,
  mergedElsewhere,
  offlineShellCached,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 首次载入的进度、续传与本机写不下（ADMIN-US-239 步骤一：AC#1、AC#2、AC#3、AC#11）的三端用例，中文与英文各一遍（AC#13）。
 *
 * 主干造得不多，靠改写下发请求的页大小（每页 1 个版本）让载入分成多页；每读到一页、导入之前经测试注入点 `first-load-page` 停住，
 * 由用例逐页放行，进度的每一步都可以断言。
 */

const loading = (page: Page) => page.getByTestId('space-loading');
const progressText = (page: Page) => loading(page).getByTestId('space-loading-progress');

/** 首次载入每页一个版本：改写下发请求（`admin_commit_exchange`）的页大小，主干的 n 个版本分 n 页载入。 */
async function onePerPage(context: BrowserContext) {
  await context.route('**/rest/v1/rpc/admin_commit_exchange', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue({ postData: JSON.stringify({ ...body, p_limit: 1 }) });
  });
}

/**
 * 在测试注入点 `first-load-page` 上停住每一页（`hold`），或在第 `failAt` 页抛出存储空间不足（注入本机写入失败）。页面上的
 * `data-first-load-page` 是走到注入点的页数；`__releasePage()` 放行停住的那一页，`__releaseAll()` 放行并不再停。
 */
async function firstLoadPages(context: BrowserContext, options: { hold: boolean; failAt?: number }) {
  await context.addInitScript(
    ({ key, hold, failAt }) => {
      let pages = 0;
      let free = !hold;
      const waiting: (() => void)[] = [];
      Object.assign(globalThis, {
        __releasePage: () => waiting.shift()?.(),
        __releaseAll: () => {
          free = true;
          waiting.splice(0).forEach(resolve => resolve());
        },
        [key]: {
          'first-load-page': () => {
            pages++;
            document.documentElement.dataset['firstLoadPage'] = String(pages);
            if (pages === failAt) throw new DOMException('quota', 'QuotaExceededError');
            if (free) return undefined;
            return new Promise<void>(resolve => waiting.push(resolve));
          }
        }
      });
    },
    { key: testPointsKey, hold: options.hold, failAt: options.failAt }
  );
}

/** 等载入停在第 `count` 页（已读到、尚未导入）。 */
const reachedPage = (page: Page, count: number) =>
  expect(page.locator('html')).toHaveAttribute('data-first-load-page', String(count), firstOpenOnNewDevice);
const releasePage = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __releasePage(): void }).__releasePage());
const releaseAll = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __releaseAll(): void }).__releaseAll());

/** 进度页此刻的已载入与总数（总数未知时为 null）。 */
async function expectProgress(page: Page, loaded: number, total: number | null) {
  await expect(loading(page)).toHaveAttribute('data-loaded', String(loaded));
  if (total === null) {
    await expect(loading(page)).not.toHaveAttribute('data-total', /.*/);
    await expect(progressText(page)).toHaveText(t('已载入 {v0} 个版本', { v0: loaded }));
    return;
  }
  await expect(loading(page)).toHaveAttribute('data-total', String(total));
  await expect(progressText(page)).toHaveText(t('已载入 {v0} / 共 {v1} 个版本', { v0: loaded, v1: total }));
}

/** 载入完成之前：不显示任何记录，没有实体页与写入口，顶栏不出现同步组。 */
async function expectNothingShown(page: Page) {
  await expect(editor(page)).toHaveCount(0);
  await expect(syncGroup(page)).toHaveCount(0);
  await expect(page.getByTestId('branch-chip')).toHaveCount(0);
}

/** 下发请求里的已知版本（`p_known`），按发出顺序。 */
function knownOf(requests: Request[]): unknown[] {
  return requests
    .filter(request => request.url().includes('/rpc/admin_commit_exchange'))
    .map(request => (request.postDataJSON() as { p_known: unknown }).p_known);
}

/** 无需审核的工作台：管理员绕过界面把三条分类各合并成一个主干版本，主干共 4 个版本（根与 3 个合并版本）。 */
async function mainWithThreeMerges(page: Page, browser: Parameters<typeof accountContext>[0], baseURL?: string) {
  const fixture = await roleFixture(page.request, 0, 'none');
  const adminSide = await accountContext(browser, baseURL, fixture.accounts.admin);
  await enterWorkbench(adminSide.page);
  for (const name of ['分类一', '分类二', '分类三'])
    await mergedElsewhere(adminSide.page, fixture, fixture.accounts.admin.id, name, insertCategory(name));
  return { fixture, adminSide };
}

test(
  '首次载入的进度（AC#1、AC#3）：逐页显示已载入 n / 共 m 个版本、n 只增不减；载入途中主干前进时总数随之增加；第二个标签页显示同一进度、不另起下载；完成之前没有记录与同步组，完成后同步组出现、↓N 为 0、记录与主干一致',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const { fixture, adminSide } = await mainWithThreeMerges(page, browser, baseURL);
    const context = page.context();
    await onePerPage(context);
    await firstLoadPages(context, { hold: true });
    await login(page, fixture.accounts.editor);
    await reachedPage(page, 1);
    await expect(loading(page)).toHaveAttribute('data-state', 'running');
    await expect(loading(page)).toContainText(t('正在载入工作台…'));
    // 第一页还没导入：还不知道总数
    await expectProgress(page, 0, null);
    await expectNothingShown(page);
    await releasePage(page);
    await reachedPage(page, 2);
    await expectProgress(page, 1, 4);
    await expectNothingShown(page);
    // 第二个标签页：排队等这一次载入，照本机记录显示同一进度，不另起下载
    const tab = await context.newPage();
    const tabRequests: Request[] = [];
    tab.on('request', request => tabRequests.push(request));
    await tab.goto(page.url());
    await expectProgress(tab, 1, 4);
    await expectNothingShown(tab);
    // 载入途中另一名成员的修改进入主干：之后读到的页给出的剩余数随之变大
    await mergedElsewhere(adminSide.page, fixture, fixture.accounts.admin.id, '分类四', insertCategory('分类四'));
    await releasePage(page);
    await reachedPage(page, 3);
    await expectProgress(page, 2, 4);
    await releasePage(page);
    await reachedPage(page, 4);
    await expectProgress(page, 3, 5);
    await expectProgress(tab, 3, 5);
    await releaseAll(page);
    await enterWorkbench(page);
    await expect(loading(page)).toHaveCount(0);
    expect(knownOf(tabRequests)).toEqual([]);
    await enterWorkbench(tab);
    for (const shown of [page, tab]) {
      await expect(syncGroup(shown).getByTestId('sync-pullable-count')).toHaveCount(0);
      await expectList(shown, '资产分类', 'name', ['分类一', '分类二', '分类三', '分类四']);
    }
    await adminSide.context.close();
  }
);

test(
  '载入中断（AC#2）：断网时原页面停在已暂停、写明原因，不显示半截数据；离线新开的标签页说明首次进入需要联网；恢复联网不自动续传，点「重试」从已载入的版本继续；关闭页面再打开同样接着载，已载入的版本不再下载',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const { fixture, adminSide } = await mainWithThreeMerges(page, browser, baseURL);
    await adminSide.context.close();
    const context = page.context();
    await onePerPage(context);
    await firstLoadPages(context, { hold: true });
    await login(page, fixture.accounts.editor);
    await reachedPage(page, 1);
    await releasePage(page);
    await reachedPage(page, 2);
    // 离线外壳缓存好本页之后断网：第二页已读到，导入之后读第三页时断网
    await offlineShellCached(page);
    await context.setOffline(true);
    await releasePage(page);
    await expect(loading(page)).toHaveAttribute('data-state', 'paused', { timeout: 15_000 });
    await expectProgress(page, 2, 4);
    await expect(loading(page)).toContainText(t('载入已暂停'));
    await expect(loading(page).getByTestId('space-loading-reason')).not.toBeEmpty();
    await expect(loading(page)).toContainText(t('恢复联网后点「重试」，从已载入的版本继续'));
    await expectNothingShown(page);
    // 离线新开的标签页：此设备还没有完成首次载入，说明需要联网
    const fresh = await context.newPage();
    await fresh.goto('/');
    await expect(fresh.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'offline-first-entry');
    await fresh.close();
    // 恢复联网本身不续传（C07）
    await context.setOffline(false);
    await page.waitForTimeout(2000);
    await expect(loading(page)).toHaveAttribute('data-state', 'paused');
    await expectProgress(page, 2, 4);
    const resumed: Request[] = [];
    page.on('request', request => resumed.push(request));
    await releaseAll(page);
    await loading(page).getByTestId('space-loading-retry').click();
    await enterWorkbench(page);
    // 从已载入的两个版本之后接着读
    expect((knownOf(resumed)[0] as unknown[]).length).toBe(1);
    await expectList(page, '资产分类', 'name', ['分类一', '分类二', '分类三']);
    // 关闭页面那次：同一个浏览器上下文里关掉载到一半的页面再打开
    const device = await browser.newContext({ baseURL });
    await onePerPage(device);
    await firstLoadPages(device, { hold: true });
    const first = await device.newPage();
    await login(first, fixture.accounts.viewer);
    await reachedPage(first, 1);
    await releasePage(first);
    await reachedPage(first, 2);
    await expectProgress(first, 1, 4);
    await first.close();
    const again = await device.newPage();
    const reopened: Request[] = [];
    again.on('request', request => reopened.push(request));
    await again.goto('/');
    await reachedPage(again, 1);
    await expectProgress(again, 1, null);
    // 已载入的根不再下载
    expect((knownOf(reopened)[0] as unknown[]).length).toBe(1);
    await releaseAll(again);
    await enterWorkbench(again);
    await expectList(again, '资产分类', 'name', ['分类一', '分类二', '分类三']);
    await device.close();
  }
);

test(
  '本机存储写不下（AC#11）：停在载入页写明存储空间不足与下一步，不显示任何记录、不自动重试；点「重试」从已载入的版本继续，完成后的记录与一次载完相同',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const { fixture, adminSide } = await mainWithThreeMerges(page, browser, baseURL);
    await adminSide.context.close();
    const context = page.context();
    await onePerPage(context);
    // 第二页导入之前本机写入报存储空间不足
    await firstLoadPages(context, { hold: false, failAt: 2 });
    await login(page, fixture.accounts.editor);
    await expect(loading(page)).toHaveAttribute('data-state', 'failed', firstOpenOnNewDevice);
    await expectProgress(page, 1, 4);
    await expect(loading(page).getByTestId('space-loading-reason')).toHaveText(
      t('此设备的存储空间不足，载入停在这里：释放此设备的存储空间后点「重试」，从已载入的版本继续')
    );
    await expectNothingShown(page);
    // 不自动重试
    await page.waitForTimeout(2000);
    await expect(loading(page)).toHaveAttribute('data-state', 'failed');
    await expect(page.locator('html')).toHaveAttribute('data-first-load-page', '2');
    const retried: Request[] = [];
    page.on('request', request => retried.push(request));
    await loading(page).getByTestId('space-loading-retry').click();
    await enterWorkbench(page);
    expect((knownOf(retried)[0] as unknown[]).length).toBe(1);
    await expectList(page, '资产分类', 'name', ['分类一', '分类二', '分类三']);
  }
);
