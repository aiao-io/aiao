import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  accountMenu,
  branchChip,
  createRecord,
  enterWorkbench,
  expectUnpushed,
  firstOpenOnNewDevice,
  freshOtp,
  login,
  offlineShellCached,
  openView,
  type Account
} from '../support/index.js';
import {
  addToCart,
  cartLine,
  catalogRow,
  expectServerCart,
  filterCatalog,
  money,
  openShop,
  openStorefront,
  period,
  putProduct,
  setQuantity,
  shellCached,
  signIn,
  type Shop
} from './support.js';

/**
 * 管理端与用户端在同一个浏览器里（ADMIN-US-283 AC#10、AC#13，ADMIN-US-285 AC#12）。两种部署各跑一遍：
 * - 跨源：管理端是 Angular 的端口，用户端是用户端自己的端口（当前项目的 baseURL）；
 * - 同源：同源部署的端口，管理端在站点根、用户端在 `/shop/`（`browser-server.mjs` 的 sameOrigin，用户端按 `--base-href /shop/` 构建），
 *   本机存储、IndexedDB、Cache Storage 与 Service Worker 的注册都在同一个源下。
 * 同一个浏览器 = 同一个浏览器上下文：两个应用各开一个标签页。
 */

/** 一种部署：管理端的源（登录页、工作台都在它下面）与用户端的地址。 */
interface Topology {
  readonly admin: string;
  readonly storefront: string;
}

function environment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set: run the specs through playwright.config.ts`);
  return value;
}

/** 同源部署：管理端在站点根，用户端在 `/shop/`。 */
const sameOrigin = (): Topology => {
  const origin = environment('ADMIN_E2E_SAME_ORIGIN');
  return { admin: origin, storefront: `${origin}/shop/` };
};

/** 跨源部署：管理端是 Angular 的端口，用户端是当前项目的端口。 */
const crossOrigin = (): Topology => {
  const storefront = test.info().project.use.baseURL;
  if (!storefront) throw new Error('The storefront project has no baseURL');
  return { admin: environment('ADMIN_E2E_ADMIN_ORIGIN'), storefront: `${storefront}/` };
};

/** 两种部署（用例标题里的名字与地址；地址在用例运行时才取得到）。 */
const topologies: readonly { readonly name: string; readonly resolve: () => Topology }[] = [
  { name: '跨源', resolve: crossOrigin },
  { name: '同源', resolve: sameOrigin }
];

/** 这个源下管理端的本机库（IndexedDB 的库名，不含用户端的 `storefront-*`）。 */
const adminDatabases = (page: Page): Promise<string[]> =>
  page.evaluate(async () =>
    (await indexedDB.databases())
      .map(item => item.name ?? '')
      .filter(name => !name.startsWith('storefront-'))
      .sort()
  );

/** 管理端那一页：登录的账号、离开时的本机库。 */
interface AdminPage {
  readonly page: Page;
  readonly account: Account;
  readonly databases: string[];
}

/** 经侧栏「订单」进入订单页，等订单库打开（与 e2e/shell/orders.spec.ts 的进入方式相同）。 */
async function openOrders(page: Page): Promise<void> {
  await page.getByTestId('space-orders').click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByTestId('orders-page')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('orders-loading')).toHaveCount(0, { timeout: 30_000 });
}

/**
 * 管理员在管理端登录、进入工作台，打开订单页（订单库随之打开），再在本机改一条（↑1，只在此设备）；记下这个源下管理端的本机库。
 * 停在实体页上。
 */
async function adminAtWork(context: BrowserContext, request: APIRequestContext, shop: Shop): Promise<AdminPage> {
  const account = await freshOtp(request, shop.fixture.accounts.admin);
  const page = await context.newPage();
  await login(page, account);
  await enterWorkbench(page);
  await openOrders(page);
  await createRecord(page, '资产分类', { 分类名: `两个应用-${shop.tag}` });
  await expectUnpushed(page, 1);
  return { page, account, databases: await adminDatabases(page) };
}

/** 回到管理端、刷新：账号与 ↑1 都在，订单页照常打开，之前的本机库一个不少。 */
async function expectAdminUnchanged(admin: AdminPage): Promise<void> {
  await admin.page.bringToFront();
  await admin.page.reload();
  await enterWorkbench(admin.page);
  await expect(accountMenu(admin.page)).toContainText(admin.account.email);
  await expectUnpushed(admin.page, 1);
  await openOrders(admin.page);
  expect(await adminDatabases(admin.page)).toEqual(expect.arrayContaining(admin.databases));
}

/** 一个浏览器上下文（管理端的源作 baseURL），用完关掉。 */
async function inOneBrowser(browser: Browser, topology: Topology, run: (context: BrowserContext) => Promise<void>) {
  const context = await browser.newContext({ baseURL: topology.admin });
  try {
    await run(context);
  } finally {
    await context.close();
  }
}

for (const { name, resolve } of topologies) {
  test(`管理员已登录管理端，同一个浏览器打开用户端：显示公开商品与「登录」，不带出管理端的身份；回到管理端会话、身份与本机库都没有变化（ADMIN-US-283 AC#10，${name}）`, async ({
    browser,
    request
  }) => {
    test.setTimeout(180_000);
    const topology = resolve();
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 25);
    await inOneBrowser(browser, topology, async context => {
      const admin = await adminAtWork(context, request, shop);
      const storefront = await context.newPage();
      await openStorefront(storefront, topology.storefront);
      await filterCatalog(storefront, shop);
      await expect(catalogRow(storefront, lamp).getByTestId('catalog-price')).toHaveText(money(25), period);
      await expect(storefront.getByTestId('sign-in')).toBeVisible();
      await expect(storefront.getByTestId('account-email')).toHaveCount(0);
      await expect(storefront.getByTestId('cart-signed-out')).toBeVisible();
      await expect(storefront.locator('body')).not.toContainText(admin.account.email);
      await expectAdminUnchanged(admin);
    });
  });

  test(`同一个浏览器里管理端登录管理员、用户端登录普通用户，各自操作再各自刷新：两个会话互不顶替，管理端的身份、工作台副本与订单库不变，用户端的身份与购物车不变（ADMIN-US-285 AC#12，${name}）`, async ({
    browser,
    request
  }) => {
    test.setTimeout(180_000);
    const topology = resolve();
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const lamp = await putProduct(request, shop, '台灯', 25);
    await inOneBrowser(browser, topology, async context => {
      const admin = await adminAtWork(context, request, shop);
      const storefront = await context.newPage();
      await openStorefront(storefront, topology.storefront);
      await signIn(storefront, request, shopper);
      await filterCatalog(storefront, shop);
      await addToCart(storefront, lamp);
      await setQuantity(storefront, lamp, 2);
      await expectServerCart(request, shopper, { [lamp.id]: 2 });
      await storefront.reload();
      await expect(storefront.getByTestId('account-email')).toContainText(shopper.email, { timeout: 30_000 });
      await expect(cartLine(storefront, lamp).getByTestId('cart-quantity')).toHaveValue('2', period);
      await expectAdminUnchanged(admin);
      // 管理端刷新之后，用户端的身份与购物车照旧
      await storefront.bringToFront();
      await storefront.reload();
      await expect(storefront.getByTestId('account-email')).toContainText(shopper.email, { timeout: 30_000 });
      await expect(storefront.getByTestId('account-email')).not.toContainText(admin.account.email);
      await expect(cartLine(storefront, lamp).getByTestId('cart-quantity')).toHaveValue('2', period);
      await expectServerCart(request, shopper, { [lamp.id]: 2 });
    });
  });
}

/** 这一页的控制者（接管它的 Service Worker 脚本）；没有时为 null。 */
const controller = (page: Page): Promise<string | null> =>
  page.evaluate(() => navigator.serviceWorker.controller?.scriptURL ?? null);

/** 这个源下的 Service Worker 注册（scope 的路径）。 */
const registrations = (page: Page): Promise<string[]> =>
  page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations()).map(item => new URL(item.scope).pathname).sort()
  );

/** 两个外壳各自缓存的地址（按缓存前缀分开）。 */
const shellContents = (page: Page): Promise<{ admin: string[]; storefront: string[] }> =>
  page.evaluate(async () => {
    const contents = async (prefix: string) => {
      const urls: string[] = [];
      for (const name of (await caches.keys()).filter(key => key.startsWith(prefix)))
        urls.push(...(await (await caches.open(name)).keys()).map(request => request.url));
      return urls;
    };
    return { admin: await contents('admin-collaboration-shell'), storefront: await contents('storefront-shell') };
  });

test('同源部署：两边各打开一次并完成同步之后断网重开：用户端显示上次同步到的公开商品，管理端照常离线冷启动；两边的离线外壳互不顶替（ADMIN-US-283 AC#13）', async ({
  browser,
  request
}) => {
  test.setTimeout(240_000);
  const topology = sameOrigin();
  const shop = await openShop(request, 0);
  const lamp = await putProduct(request, shop, '台灯', 42);
  await inOneBrowser(browser, topology, async context => {
    // 管理端：登录、进入工作台，等这一版应用预取完、可离线使用
    const admin = await context.newPage();
    await login(admin, await freshOtp(request, shop.fixture.accounts.admin));
    await enterWorkbench(admin);
    await openView(admin, '我的修改');
    await expect(admin.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true', { timeout: 30_000 });
    await offlineShellCached(admin);
    // 用户端：完成一次同步，外壳缓存好
    const storefront = await context.newPage();
    await openStorefront(storefront, topology.storefront);
    await filterCatalog(storefront, shop);
    await expect(catalogRow(storefront, lamp)).toBeVisible(period);
    await shellCached(storefront);
    // 两个外壳各注册在自己的 scope，缓存里没有对方的地址
    expect(await registrations(storefront)).toEqual(['/', '/shop/']);
    const contents = await shellContents(storefront);
    expect(contents.admin.length).toBeGreaterThan(0);
    expect(contents.admin.filter(url => new URL(url).pathname.startsWith('/shop/'))).toEqual([]);
    expect(contents.storefront.length).toBeGreaterThan(0);
    expect(contents.storefront.filter(url => !new URL(url).pathname.startsWith('/shop/'))).toEqual([]);
    // 断网，关掉全部标签页之后分别重开两边
    await context.setOffline(true);
    try {
      for (const open of context.pages()) await open.close();
      const offlineShop = await context.newPage();
      await openStorefront(offlineShop, topology.storefront);
      await filterCatalog(offlineShop, shop);
      await expect(catalogRow(offlineShop, lamp).getByTestId('catalog-price')).toHaveText(money(42), period);
      await expect(offlineShop.getByTestId('status-offline')).toBeVisible();
      expect(await controller(offlineShop)).toBe(`${topology.storefront}storefront-sw.js`);
      await expect(offlineShop.getByTestId('branch-chip')).toHaveCount(0);
      const offlineAdmin = await context.newPage();
      await offlineAdmin.goto('/entities/assets/AssetCategory');
      await expect(branchChip(offlineAdmin)).toBeVisible(firstOpenOnNewDevice);
      expect(await controller(offlineAdmin)).toBe(`${topology.admin}/collaboration-sw.js?pages=orders`);
      await expect(offlineAdmin.getByTestId('catalog')).toHaveCount(0);
    } finally {
      await context.setOffline(false);
    }
    // 联网之后再各打开一次：用户端同步上、不再写离线，管理端照常
    for (const open of context.pages()) await open.close();
    const onlineShop = await context.newPage();
    await openStorefront(onlineShop, topology.storefront);
    await filterCatalog(onlineShop, shop);
    await expect(catalogRow(onlineShop, lamp)).toBeVisible(period);
    await expect(onlineShop.getByTestId('status-offline')).toHaveCount(0, period);
    await expect(onlineShop.getByTestId('branch-chip')).toHaveCount(0);
    const onlineAdmin = await context.newPage();
    await onlineAdmin.goto('/entities/assets/AssetCategory');
    await enterWorkbench(onlineAdmin);
    await expect(onlineAdmin.getByTestId('catalog')).toHaveCount(0);
  });
});
