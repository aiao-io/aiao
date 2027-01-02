import type { Account } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { bilingual } from '../support/i18n.js';
import {
  addToCart,
  autoSyncEvery,
  cartLine,
  catalogRow,
  changeProduct,
  expectAccessible,
  expectNoSyncControls,
  expectServerCart,
  filterCatalog,
  label,
  money,
  newEmail,
  notices,
  openShop,
  openStorefront,
  period,
  putProduct,
  readAs,
  serverCart,
  setEmailConfirmed,
  setLimits,
  setQuantity,
  shellCached,
  signIn,
  storefrontAccount,
  syncRoundSettled,
  tokenOf,
  type Shop
} from './support.js';

/**
 * ADMIN-US-285：用户端的登录与购物车（AC#1～AC#9、AC#11、AC#18 的界面部分，AC#16 中英文各一遍并做无障碍检查）。
 * 购物车直写在用户自己的个人分区，自动同步；两台设备用两个浏览器上下文。
 */

/** 打开用户端、以 `account` 登录，商品区筛到本组夹具。 */
async function signedIn(page: Page, shop: Shop, account: Account): Promise<void> {
  await openStorefront(page);
  await signIn(page, page.request, account);
  await filterCatalog(page, shop);
}

/** 第二台设备：另一个浏览器上下文，同一个账号登录。 */
async function secondDevice(browser: Browser, baseURL: string | undefined, shop: Shop, account: Account) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await signedIn(page, shop, account);
  return { context, page };
}

test(
  '访客点「加入购物车」：提示先登录；用一个还没有账号的邮箱收验证码登录之后这件商品在购物车里，数量 1（AC#1）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 30);
    const email = newEmail();
    expect(await storefrontAccount(request, email)).toEqual({ id: null });
    await openStorefront(page);
    await filterCatalog(page, shop);
    await expect(page.getByTestId('cart-signed-out')).toHaveText(label('cart.signedOut'));
    await catalogRow(page, lamp).getByTestId('add-to-cart').click();
    const dialog = page.getByTestId('login-dialog');
    await expect(dialog.getByTestId('login-for-cart')).toHaveText(label('catalog.signInToAdd'));
    await expectAccessible(page);
    // 发验证码（shouldCreateUser）：这个邮箱此前没有账号，由这一步建
    await dialog.getByTestId('login-email').fill(email);
    await dialog.getByTestId('login-send').click();
    await expect(dialog.getByText(label('login.codeSent'))).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByTestId('login-error')).toHaveCount(0);
    const account = await storefrontAccount(request, email);
    if (account.id === null) throw new Error('「发送验证码」没有为新邮箱建账号');
    await dialog.getByTestId('login-code').fill(account.otp);
    await dialog.getByTestId('login-verify').click();
    await expect(page.getByTestId('account-email')).toContainText(email, { timeout: 30_000 });
    await expect(cartLine(page, lamp).getByTestId('cart-quantity')).toHaveValue('1', period);
    await expectServerCart(request, account, { [lamp.id]: 1 });
    // 登录之后的购物车
    await expectAccessible(page);
  }
);

test(
  '改数量、加入、移除：每一步立即生效，片刻之后服务端与页面一致、在本人的个人分区、记在本人名下；没有推送拉取入口（AC#2）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await setQuantity(page, first, 3);
    await expect(cartLine(page, first).getByTestId('cart-line-subtotal')).toHaveText(money(30));
    await addToCart(page, second);
    await expect(page.getByTestId('cart-total')).toHaveText(money(50));
    await cartLine(page, second).getByTestId('cart-remove').click();
    await expect(cartLine(page, second)).toHaveCount(0);
    await expect(page.getByTestId('cart-total')).toHaveText(money(30));
    await expectServerCart(request, shopper, { [first.id]: 3 });
    const [row] = await serverCart(request, shopper);
    expect(row).toMatchObject({ updatedBy: shopper.id, bucket: `user:${shopper.id}` });
    await expectNoSyncControls(page);
  }
);

test(
  '同一个账号的第二台设备：第一台加入乙、把甲改成 5，第二台不做任何操作，片刻之后显示同样的内容（AC#3）',
  bilingual,
  async ({ page, request, browser, baseURL }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await expectServerCart(request, shopper, { [first.id]: 1 });
    const other = await secondDevice(browser, baseURL, shop, shopper);
    try {
      await expect(cartLine(other.page, first)).toBeVisible(period);
      await addToCart(page, second);
      await setQuantity(page, first, 5);
      await expect(cartLine(other.page, second)).toBeVisible(period);
      await expect(cartLine(other.page, first).getByTestId('cart-quantity')).toHaveValue('5', period);
    } finally {
      await other.context.close();
    }
  }
);

/** 第二台设备的定时周期（秒）：调成 10 分钟，用例里远等不到它。 */
const slowPeriodSeconds = 600;
/** 实时通知带来改动的上限：远小于 {@link slowPeriodSeconds}，又留出推送、通知、拉取与渲染的时间。 */
const realtime = { timeout: 30_000 };

test('实时通知：第二台设备的定时调成 10 分钟，第一台加入乙、把甲改成 5，第二台不做任何操作，远不到一个定时周期就显示同样的内容；对照：它当访客时公开商品改价，过了三个 5 秒的周期仍是旧价（AC#3）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  test.setTimeout(150_000);
  const shop = await openShop(request, 1);
  const [shopper] = shop.shoppers;
  const first = await putProduct(request, shop, '甲', 10);
  const second = await putProduct(request, shop, '乙', 20);
  await signedIn(page, shop, shopper);
  await addToCart(page, first);
  await expectServerCart(request, shopper, { [first.id]: 1 });
  const context = await browser.newContext({ baseURL });
  try {
    const other = await context.newPage();
    await autoSyncEvery(other, slowPeriodSeconds);
    // 对照（定时确实停了）：访客库没有实时通知，公开商品的改价只能靠定时拉到；开关没生效时是缺省的 5 秒一周期，15 秒里至少拉两轮、早该显示新价
    await openStorefront(other);
    await filterCatalog(other, shop);
    await expect(catalogRow(other, second).getByTestId('catalog-price')).toHaveText(money(20), period);
    await changeProduct(request, shop, second, { price: 25 });
    await other.waitForTimeout(15_000);
    await expect(catalogRow(other, second).getByTestId('catalog-price')).toHaveText(money(20));
    // 同一个账号登录（整页重新载入，开关照旧）：打开时的那一轮拉到购物车
    await signIn(other, request, shopper);
    await filterCatalog(other, shop);
    await expect(cartLine(other, first)).toBeVisible(period);
    // 等打开时的那一轮与订阅频道时可能补的一轮都结束：此后第二台设备只有实时通知会触发同步
    await other.waitForTimeout(5_000);
    const reads: string[][] = [];
    other.on('request', req => {
      if (req.method() !== 'POST' || !req.url().endsWith('/rpc/rx_sync_exchange')) return;
      const { p_requests } = req.postDataJSON() as { p_requests: { entity: string }[] };
      reads.push(p_requests.map(item => item.entity).sort());
    });
    await addToCart(page, second);
    await setQuantity(page, first, 5);
    await expect(cartLine(other, second)).toBeVisible(realtime);
    await expect(cartLine(other, first).getByTestId('cart-quantity')).toHaveValue('5', realtime);
    await syncRoundSettled(other);
    expect(reads.length).toBeGreaterThan(0);
    for (const read of reads) expect(read).toEqual(['CartItem', 'MyOrder']);
  } finally {
    await context.close();
  }
});

/**
 * AC#4 的两种联网次序：第一台设备先改（加入丙、改成 4，另把甲改成 2），第二台设备后改（加入丙、改成 7）。用户端每一轮先拉取购物车、
 * 再推送，平台按编辑时刻取舍本机还没推上去的改动（商城服务的集成用例 `src/server/storefront-cart.integration.spec.ts` 的 AC#4）：丙取后改的
 * 那一次，与联网的先后无关。
 */
const reconnectOrders = [
  {
    title:
      '两台设备都离线，各自加入丙、数量不同，一台另把甲改成 2；先后联网：丙只有一行、数量是后改的那一次，甲是 2，三处一致（AC#4）',
    laterFirst: false
  },
  {
    title:
      '两台设备都离线，各自加入丙、数量不同，一台另把甲改成 2；后改的一台先联网：丙只有一行、数量仍是后改的那一次，甲是 2，三处一致（AC#4）',
    laterFirst: true
  }
] as const;

for (const order of reconnectOrders) {
  test(order.title, bilingual, async ({ page, request, browser, baseURL }) => {
    test.setTimeout(150_000);
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const third = await putProduct(request, shop, '丙', 30);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await expectServerCart(request, shopper, { [first.id]: 1 });
    const other = await secondDevice(browser, baseURL, shop, shopper);
    try {
      await expect(cartLine(other.page, first)).toBeVisible(period);
      await page.context().setOffline(true);
      await other.context.setOffline(true);
      await addToCart(page, third);
      await setQuantity(page, third, 4);
      await setQuantity(page, first, 2);
      await addToCart(other.page, third);
      // 后改的那一次：第二台设备
      await setQuantity(other.page, third, 7);
      if (order.laterFirst) {
        await other.context.setOffline(false);
        await expectServerCart(request, shopper, { [first.id]: 1, [third.id]: 7 });
        await page.context().setOffline(false);
      } else {
        await page.context().setOffline(false);
        await expectServerCart(request, shopper, { [first.id]: 2, [third.id]: 4 });
        await other.context.setOffline(false);
      }
      await expectServerCart(request, shopper, { [first.id]: 2, [third.id]: 7 });
      expect((await serverCart(request, shopper)).filter(row => row.productId === third.id)).toHaveLength(1);
      for (const device of [page, other.page]) {
        await expect(device.getByTestId('cart-line')).toHaveCount(2, period);
        await expect(cartLine(device, third).getByTestId('cart-quantity')).toHaveValue('7', period);
        await expect(cartLine(device, first).getByTestId('cart-quantity')).toHaveValue('2', period);
      }
    } finally {
      await page.context().setOffline(false);
      await other.context.close();
    }
  });
}

test(
  '购物车里的甲被改价：单价与合计变成新价；随后被撤下：这一行标为已下架、不计入合计、可以移除（AC#5）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 5);
    await signedIn(page, shop, shop.shoppers[0]);
    await addToCart(page, first);
    await addToCart(page, second);
    await setQuantity(page, first, 2);
    await expect(page.getByTestId('cart-total')).toHaveText(money(25));
    await changeProduct(request, shop, first, { price: 12 });
    await expect(cartLine(page, first).getByTestId('cart-line-price')).toContainText(money(12), period);
    await expect(page.getByTestId('cart-total')).toHaveText(money(29), period);
    await changeProduct(request, shop, first, { visibility: 'internal' });
    const gone = cartLine(page, first);
    await expect(gone.getByTestId('cart-line-unpublished')).toHaveText(label('cart.unpublished'), period);
    await expect(gone.getByTestId('cart-line-name')).toHaveText(first.name);
    await expect(page.getByTestId('cart-total')).toHaveText(money(5));
    await expect(gone.getByTestId('cart-quantity')).toBeDisabled();
    await gone.getByTestId('cart-remove').click();
    await expect(cartLine(page, first)).toHaveCount(0);
    await expectServerCart(request, shop.shoppers[0], { [second.id]: 1 });
  }
);

test(
  '离线时照常改数量、加入商品，页面写明离线；重开之后改动还在；联网后自动同步到服务端（AC#6）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await expectServerCart(request, shopper, { [first.id]: 1 });
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await setQuantity(page, first, 3);
      await addToCart(page, second);
      await expect(page.getByTestId('status-offline')).toBeVisible(period);
      await page.reload();
      await filterCatalog(page, shop);
      await expect(cartLine(page, first).getByTestId('cart-quantity')).toHaveValue('3', period);
      await expect(cartLine(page, second)).toBeVisible();
      expect(
        Object.fromEntries((await serverCart(request, shopper)).map(row => [row.productId, row.quantity]))
      ).toEqual({
        [first.id]: 1
      });
    } finally {
      await page.context().setOffline(false);
    }
    await expectServerCart(request, shopper, { [first.id]: 3, [second.id]: 1 });
    await expect(page.getByTestId('status-offline')).toHaveCount(0);
  }
);

test(
  '购物车已到行数上限、数量改到上限之外：两处改动被拒，本机回到云端的状态并各给一句原因；其余内容不变，后面的改动照常同步（AC#7）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await expectServerCart(request, shopper, { [first.id]: 1 });
    await setLimits(request, { cartRows: 1, cartQuantity: 3 });
    try {
      await addToCart(page, second);
      await expect(notices(page).filter({ hasText: second.name })).toHaveText(
        label('notice.cart.rows', { limit: 1, name: second.name }),
        period
      );
      await expect(cartLine(page, second)).toHaveCount(0, period);
      await setQuantity(page, first, 4);
      await expect(notices(page).filter({ hasText: first.name })).toHaveText(
        label('notice.cart.quantity', { limit: 3, name: first.name }),
        period
      );
      await expect(cartLine(page, first).getByTestId('cart-quantity')).toHaveValue('1', period);
      // 两条写明原因的提示
      await expectAccessible(page);
      await setQuantity(page, first, 2);
      await expectServerCart(request, shopper, { [first.id]: 2 });
    } finally {
      await setLimits(request);
    }
  }
);

test(
  'A 退出、B 在同一个浏览器登录：B 的购物车是自己的，读不到 A 的行；A 重新登录后购物车照旧（AC#8）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 2);
    const [alice, bob] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, alice);
    await addToCart(page, first);
    await expectServerCart(request, alice, { [first.id]: 1 });
    await page.getByTestId('sign-out').click();
    await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
    await signIn(page, request, bob);
    await expect(page.getByTestId('cart-empty')).toHaveText(label('cart.empty'), period);
    const bobToken = await tokenOf(request, shop, bob);
    const read = await readAs(request, shop, bobToken, `storefront_cart_items?select=id&userId=eq.${alice.id}`);
    expect(read.body).toEqual([]);
    await page.getByTestId('sign-out').click();
    await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
    await signIn(page, request, alice);
    await filterCatalog(page, shop);
    await expect(cartLine(page, first).getByTestId('cart-quantity')).toHaveValue('1', period);
  }
);

test('同一个账号开着两个标签页，邮箱改成未验证（收回个人分区的读取授权）：两个标签页都不再显示购物车，服务端的购物车不动；恢复验证之后两边都从服务端重新显示', async ({
  page,
  request
}) => {
  const shop = await openShop(request, 1);
  const [shopper] = shop.shoppers;
  const first = await putProduct(request, shop, '甲', 10);
  await signedIn(page, shop, shopper);
  await addToCart(page, first);
  await expectServerCart(request, shopper, { [first.id]: 1 });
  await syncRoundSettled(page);
  // 第二个标签页：同一个浏览器上下文，同一份本机库与会话
  const other = await page.context().newPage();
  await openStorefront(other);
  await filterCatalog(other, shop);
  await expect(cartLine(other, first)).toBeVisible(period);

  await setEmailConfirmed(request, shopper, false);
  // 下一轮自动同步（5 秒一周期）读到个人分区被收回，清掉同步来的行；两个标签页读的是同一份本机库
  for (const tab of [page, other]) await expect(tab.getByTestId('cart-empty')).toHaveText(label('cart.empty'), period);
  await expectServerCart(request, shopper, { [first.id]: 1 });

  await setEmailConfirmed(request, shopper, true);
  // 游标没动也从快照重建：两个标签页都回到服务端的购物车
  for (const tab of [page, other]) {
    await expect(cartLine(tab, first).getByTestId('cart-quantity')).toHaveValue('1', period);
  }
});

test(
  '离线时有同步不上去的购物车修改，点退出：确认框写明有几项、退出将丢失；取消留在页面，确认之后退出并删除此设备上这个账号的库（AC#9）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await expectServerCart(request, shopper, { [first.id]: 1 });
    await shellCached(page);
    const userDatabases = () =>
      page.evaluate(async () =>
        (await indexedDB.databases()).map(item => item.name ?? '').filter(name => name.includes('storefront-user'))
      );
    expect(await userDatabases()).toHaveLength(1);
    await page.context().setOffline(true);
    try {
      await setQuantity(page, first, 2);
      await page.getByTestId('sign-out').click();
      const dialog = page.getByTestId('logout-dialog');
      await expect(dialog.getByTestId('logout-cart')).toHaveText(label('logout.cartChanges', { count: 1 }));
      await expect(dialog).toContainText(label('logout.lost'));
      await expectAccessible(page);
      await dialog.getByTestId('logout-cancel').click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId('account-email')).toContainText(shopper.email);
      await page.getByTestId('sign-out').click();
      await page.getByTestId('logout-confirm').click();
      await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('cart-signed-out')).toBeVisible();
      expect(await userDatabases()).toEqual([]);
    } finally {
      await page.context().setOffline(false);
    }
    // 没同步上去的那一次修改丢了：服务端仍是 1
    await expectServerCart(request, shopper, { [first.id]: 1 });
  }
);

/** 「得到空或被拒」：PostgREST 拒绝（4xx），或答复一个空数组。 */
const deniedOrEmpty = (result: { status: number; body: unknown }): boolean =>
  result.status >= 400 || (Array.isArray(result.body) && result.body.length === 0);

test('工作台的管理员与只读成员绕过界面读不到普通用户的购物车与个人分区的日志；成员登录用户端之后与普通用户相同，有自己的购物车（AC#11）', async ({
  page,
  request
}) => {
  test.setTimeout(150_000);
  const shop = await openShop(request, 1);
  const [shopper] = shop.shoppers;
  const { admin, viewer } = shop.fixture.accounts;
  const lamp = await putProduct(request, shop, '台灯', 10);
  await signedIn(page, shop, shopper);
  await addToCart(page, lamp);
  await expectServerCart(request, shopper, { [lamp.id]: 1 });
  const [row] = await serverCart(request, shopper);
  for (const member of [admin, viewer]) {
    const token = await tokenOf(request, shop, member);
    const byUser = await readAs(request, shop, token, `storefront_cart_items?select=id&userId=eq.${shopper.id}`);
    const byId = await readAs(request, shop, token, `storefront_cart_items?select=id&id=eq.${row.id}`);
    const log = await readAs(request, shop, token, `rx_change?select=id&bucket=eq.user:${shopper.id}`);
    for (const result of [byUser, byId, log]) expect(deniedOrEmpty(result), JSON.stringify(result)).toBe(true);
  }
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
  for (const member of [admin, viewer]) {
    await signIn(page, request, member);
    await expect(page.getByTestId('cart-empty')).toHaveText(label('cart.empty'), period);
    await filterCatalog(page, shop);
    await addToCart(page, lamp);
    await expectServerCart(request, member, { [lamp.id]: 1 });
    const [own] = await serverCart(request, member);
    expect(own).toMatchObject({ updatedBy: member.id, bucket: `user:${member.id}` });
    await page.getByTestId('sign-out').click();
    await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
  }
  await expectServerCart(request, shopper, { [lamp.id]: 1 });
});

/**
 * 购物车的写入次数按自然分钟计（迁移 202612130285 的 `cart_writes`）：离这一分钟结束不到 30 秒时等到下一分钟，
 * 后面几次写入不跨过分钟的边界、不被重新计数。
 */
async function earlyInMinute(page: Page): Promise<void> {
  const second = new Date().getSeconds();
  if (second > 30) await page.waitForTimeout((61 - second) * 1000);
}

test(
  '写入频率超过上限：超出的那次改动被服务端按记录拒绝，本机回到云端的状态并给一句原因，其余内容不变；时间窗过去之后的改动照常自动同步（AC#18）',
  bilingual,
  async ({ page, request }) => {
    test.setTimeout(150_000);
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await addToCart(page, first);
    await addToCart(page, second);
    await expectServerCart(request, shopper, { [first.id]: 1, [second.id]: 1 });
    try {
      await earlyInMinute(page);
      // 每分钟至多 2 次（夹具同时清掉已有的计数）；每次改动等它推上去再改下一次，去抖不会把几次合成一次
      await setLimits(request, { cartRate: 2 });
      await setQuantity(page, first, 2);
      await expectServerCart(request, shopper, { [first.id]: 2, [second.id]: 1 });
      await setQuantity(page, first, 3);
      await expectServerCart(request, shopper, { [first.id]: 3, [second.id]: 1 });
      await setQuantity(page, first, 4);
      await expect(notices(page).filter({ hasText: first.name })).toHaveText(
        label('notice.cart.rate', { limit: 2, name: first.name }),
        period
      );
      await expect(cartLine(page, first).getByTestId('cart-quantity')).toHaveValue('3', period);
      await expect(cartLine(page, second).getByTestId('cart-quantity')).toHaveValue('1');
      await expectServerCart(request, shopper, { [first.id]: 3, [second.id]: 1 });
      await expectAccessible(page);
      // 时间窗过去（夹具清掉这一分钟的计数）之后再改一次：照常自动同步
      await setLimits(request, { cartRate: 2 });
      await page.getByTestId('notice-dismiss').click();
      await setQuantity(page, second, 5);
      await expectServerCart(request, shopper, { [first.id]: 3, [second.id]: 5 });
      await expect(notices(page)).toHaveCount(0);
    } finally {
      await setLimits(request);
    }
  }
);
