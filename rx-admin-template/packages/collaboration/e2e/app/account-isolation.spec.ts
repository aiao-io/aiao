import type { Page } from '@playwright/test';
import type { RoleFixture } from '../fixtures.js';
import { logout } from '../support/index.js';
import {
  createCategory,
  dashboardRecordTotal,
  expect,
  expectListEmpty,
  gotoWorkbench,
  openApp,
  test,
  type AppAccount
} from './app-support.js';

/**
 * ADMIN-US-222：数据按账号隔离，由 `apps/react-e2e/src/account-isolation.spec.ts` 搬来（ADMIN-US-267 步骤一）。原用例测本机工作台库
 * 按账号隔离；本机库下线之后数据面是工作台副本（团队库），改测它：每个账号打开自己的工作台副本（库名由「用户 × 团队 × 应用」散列
 * 派生），换了账号就是另一个副本，看不到上一个账号还没推送的修改。账号菜单退出会先清除这个账号在此设备的副本与本机记录
 * （ADMIN-US-234 退出清理修订），换回来时未推送的修改不恢复，副本按同一个库名重新载入。
 *
 * 两个账号取 worker 角色夹具里的编辑者与审核者（同一个工作台的成员），在同一个浏览器上下文里经全局登录页换号，每次登录签出新的验证码；
 * 退出时此设备有未推送的修改，退出确认里选「清理并退出」（{@link logout}）。记录总数取概览各统计卡之和（{@link dashboardRecordTotal}）。
 *
 * @remarks 按 ADMIN-US-267 AC#9 删去 AC#7（备份按账号恢复）整条：D-29 之后工作台没有从备份恢复。
 */

/**
 * 全局会话在本机记下的身份（最近一次联网确认的），由平台会话层（US-237）保存：键是
 * `admin-collaboration-session:<命令入口>:identity`，命令入口随部署不同，按前后缀找。
 */
const identityKeyPrefix = 'admin-collaboration-session:';
const identityKeySuffix = ':identity';
/** 工作台副本在 IndexedDB 里的库名：`<应用库名前缀>-<20 位散列>@0_1.sqlite.db`（sqlite-wasm 的 IndexedDB 存储）。 */
const teamDatabaseFile = /-[0-9a-f]{20}@0_1\.sqlite\.db$/;

/** 以另一个账号登录（新验证码），等进入工作台；登录成功后整页载入，按新账号的身份打开它自己的工作台副本。 */
async function signIn(page: Page, workbench: RoleFixture, account: AppAccount): Promise<void> {
  await openApp(page, workbench, '/dashboard', account);
}

/** 概览上当前账号工作台副本的记录总数。 */
async function expectTotal(page: Page, count: number): Promise<void> {
  await gotoWorkbench(page, '/dashboard');
  await expect(page.getByTestId('dashboard-page')).toBeVisible();
  await expect.poll(() => dashboardRecordTotal(page), { timeout: 15_000 }).toBe(count);
}

/** 搜索页里按名字搜当前账号工作台副本的记录：命中 `count` 条，0 条时写明没有找到匹配的记录。 */
async function expectSearchHits(page: Page, term: string, count: number): Promise<void> {
  await gotoWorkbench(page, '/search');
  await page.getByTestId('search-input').fill(term);
  if (count === 0) await expect(page.getByTestId('search-state')).toContainText('没有找到匹配的记录');
  await expect(page.getByTestId('search-result')).toHaveCount(count);
}

/** 本页所在浏览器上下文里的 IndexedDB 库名。 */
async function indexedDatabaseNames(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await indexedDB.databases()).map(database => database.name ?? ''));
}

test.describe('本机工作台库按账号隔离（ADMIN-US-222）', () => {
  test('AC#1/#2/#6 换了账号看不到上一个账号的数据；退出清除上一个账号的副本，换回来未推送的数据不恢复；库名按身份派生，不再打开设备共用的旧库', async ({
    page,
    workbench
  }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    await createCategory(page, '甲的分类');
    await expectTotal(page, 1);
    await expectSearchHits(page, '甲的分类', 1);
    /** 当前上下文里的工作台副本：库名带一段「用户 × 团队 × 应用」散列 */
    const teamCopies = async () => (await indexedDatabaseNames(page)).filter(name => teamDatabaseFile.test(name));
    const editorCopies = await teamCopies();
    expect(editorCopies).toHaveLength(1);

    // 另一个账号：工作台列表、搜索与概览都是它自己的副本，没有上一个账号未推送的修改
    await logout(page);
    await signIn(page, workbench, workbench.accounts.reviewer);
    await expectTotal(page, 0);
    await expectSearchHits(page, '甲的分类', 0);
    await gotoWorkbench(page, '/entities/assets/AssetCategory');
    await expectListEmpty(page);
    // 上一个账号的副本已随它的退出清除，此刻只有这个账号自己的那一个，库名不同
    const reviewerCopies = await teamCopies();
    expect(reviewerCopies).toHaveLength(1);
    expect(reviewerCopies).not.toEqual(editorCopies);

    // 换回来：未推送的数据不恢复，副本按同一个库名重新载入
    await logout(page);
    await signIn(page, workbench, workbench.accounts.editor);
    await expectTotal(page, 0);
    await expectSearchHits(page, '甲的分类', 0);
    await gotoWorkbench(page, '/entities/assets/AssetCategory');
    await expectListEmpty(page);
    expect(await teamCopies()).toEqual(editorCopies);
  });

  test('AC#4 另一个标签页退出并换了账号：本页不会把写入落进新账号的库，打开的也是新账号自己的库', async ({
    page,
    context,
    workbench
  }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    await createCategory(page, '甲的分类');
    const second = await context.newPage();
    await expectTotal(second, 1);

    // 一个标签页退出：另一个随之回到登录页（D-10）
    await logout(page);
    await expect(second).toHaveURL(/\/login\?redirect=/);

    await signIn(page, workbench, workbench.accounts.reviewer);
    await expectTotal(page, 0);
    // 另一个标签页再打开工作台：用的是新账号自己的副本，看不到原账号的数据
    await expectTotal(second, 0);

    // 换回原账号：它退出时副本已清除，未推送的那一条不恢复
    await logout(page);
    await signIn(page, workbench, workbench.accounts.editor);
    await expectTotal(page, 0);
  });

  test('首屏不知道是谁（本机记下的身份没了、本机会话仍有效）：门禁确认出账号之后换到它自己的库，数据都在', async ({
    page,
    workbench
  }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    await createCategory(page, '甲的分类');
    await expectTotal(page, 1);
    // 没有缓存授权：首屏不知道是谁；门禁联网确认出同一个账号，本页随之打开这个账号的副本。原地刷新、不再导航
    await page.evaluate(
      ([prefix, suffix]) => {
        const key = Object.keys(localStorage).find(item => item.startsWith(prefix) && item.endsWith(suffix));
        if (!key) throw new Error('本机没有记下的身份');
        localStorage.removeItem(key);
      },
      [identityKeyPrefix, identityKeySuffix] as const
    );
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect.poll(() => dashboardRecordTotal(page), { timeout: 15_000 }).toBe(1);
  });
});
