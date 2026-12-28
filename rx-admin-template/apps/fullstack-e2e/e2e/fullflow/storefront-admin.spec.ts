import type { Account } from '@aiao/rx-collaboration/testing/e2e';
import { exclusive, roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { cell, newOrderButton, openDetail, row as orderRow } from '../shell/orders-support.js';
import {
  addToCart,
  cartLine,
  catalogRow,
  checkout,
  expectNoSyncControls,
  expectServerCart,
  filterCatalog,
  label,
  money,
  notices,
  openStorefront,
  pauseSync,
  period,
  readAs,
  serverCart,
  serverOrders,
  setQuantity,
  signIn,
  syncRoundSettled,
  tokenOf,
  type Product,
  type ServerOrder,
  type Shop
} from '../storefront/support.js';
import { maskedEmail } from '../support/audit.js';
import { createTask, enterWorkbench, freshOtp, login, mergeToMain, pushBranch, rows, t } from '../support/index.js';
import {
  addPublicProduct,
  cardLines,
  changePrice,
  detailItems,
  listedProduct,
  makeInternal,
  mergeChange,
  openCatalog,
  openOrders,
  orderActions,
  orderCard,
  pullOrders,
  pushOrders,
  Sessions,
  test,
  type DetailItem,
  type ProductDraft
} from './support.js';

const title = 'ADMIN-US-286 AC#18：管理端配用户端的全流程——上架、加购、结算、处理、改价、撤下、取消、删除、隔离';

/**
 * ADMIN-US-286 AC#18：管理端三端各配同一个用户端，跑同一份全流程（步骤见故事的技术笔记与实施计划「串联用例」）。三个 Playwright 项目
 * `fullflow-react`、`fullflow-angular`、`fullflow-vue` 各跑一遍：管理员、编辑者、只读成员各用一个管理端的浏览器上下文，用户的两台设备与
 * 第二个用户各用一个用户端的浏览器上下文。每一步是一条用例、按顺序串行（后一步接着前一步的数据），任何一步不通，之后的步骤记为跳过；
 * 三端逐步的结果由 `rx-admin-template/scripts/framework-parity.mjs` 的全流程一组比对，任一端跑不通或某一步结果不同即失败。
 *
 * 商品只经管理端的分支、推送与合并进主干（不用夹具直写主干）；订单只经用户端的结算与取消、管理端订单页的处理与删除（不用夹具写订单）。
 * 夹具只提供账号、部署的那一个工作台（`roleFixture(…, true)`：商品只发布它的，用户下的订单落进它）与服务端状态的只读核对。
 */
test.describe(title, { tag: exclusive }, () => {
  test.describe.configure({ mode: 'serial', timeout: 300_000 });

  const sessions = new Sessions();
  let api: APIRequestContext;
  let fixture: RoleFixture;
  let shop: Shop;
  let alice: Account;
  let bob: Account;
  let lampDraft: ProductDraft;
  let penDraft: ProductDraft;
  // 跨步骤的页面：管理员、编辑者、用户的第一台与第二台设备
  let admin: Page;
  let editorPage: Page;
  let shopper: Page;
  let device: Page;
  // 用户端看到的两件商品（甲、乙）与三张订单：结算的、按新价结算的（之后取消、删除）、撤下之后只有乙的
  let lamp: Product;
  let pen: Product;
  let placed: ServerOrder;
  let repriced: ServerOrder;
  let remaining: ServerOrder;

  test.beforeAll(async ({ playwright }) => {
    api = await playwright.request.newContext();
    // 管理员、编辑者、只读成员与两个普通用户；主干保护无需审核（管理员一键合并）；这个工作台是栈上部署的那一个
    fixture = await roleFixture(api, 2, 'none', 'current', true);
    shop = { fixture, shoppers: fixture.extra, tag: fixture.workbench.name.slice(-8) };
    [alice, bob] = shop.shoppers;
    lampDraft = { name: `甲-${shop.tag}`, category: `家居-${shop.tag}`, price: 12, cost: 5 };
    penDraft = { name: `乙-${shop.tag}`, category: `文具-${shop.tag}`, price: 3, cost: 1 };
  });

  test.afterAll(async () => {
    await sessions.closeAll();
    await api.dispose();
  });

  /** 服务端（用户的订单副本）里的一张订单。 */
  const copyOf = async (request: APIRequestContext, id: string) =>
    (await serverOrders(request, alice)).find(order => order.id === id);

  /** 结算之后服务端多出的那一张订单（等一个定时周期之内）。 */
  async function newOrder(request: APIRequestContext, known: readonly ServerOrder[]): Promise<ServerOrder> {
    const ids = new Set(known.map(order => order.id));
    await expect
      .poll(async () => (await serverOrders(request, alice)).filter(order => !ids.has(order.id)).length, period)
      .toBe(1);
    return (await serverOrders(request, alice)).find(order => !ids.has(order.id))!;
  }

  /** 管理端订单详情里的明细写成用户端「我的订单」的样子（「品名 × 数量」）。 */
  const asCardLines = (items: readonly DetailItem[]) =>
    items.map(item => label('orders.line', { name: item.name, quantity: Number(item.quantity) })).sort();

  test('上架：管理员在分支上新增公开商品甲、乙，推送之后公开投影还没有它们，合并之后用户端（访客）不做任何操作就出现两条，只有名称、分类与售价（ADMIN-US-282 AC#1，ADMIN-US-283 AC#1、AC#2）', async ({
    browser,
    baseURL,
    storefrontURL,
    request
  }) => {
    shopper = await sessions.open(browser, storefrontURL);
    await openStorefront(shopper);
    await filterCatalog(shopper, shop);
    await expect(shopper.getByTestId('catalog-row')).toHaveCount(0);

    admin = await sessions.open(browser, baseURL);
    await login(admin, await freshOtp(request, fixture.accounts.admin));
    await enterWorkbench(admin);
    await createTask(admin, '上架');
    await openCatalog(admin);
    await addPublicProduct(admin, lampDraft);
    await addPublicProduct(admin, penDraft);
    await pushBranch(admin);
    // 推送到分支不发布：公开投影（访客经网关读到的）还没有这两条
    const published = () =>
      readAs(request, shop, null, `published_catalog_items?select=name&name=in.(${lampDraft.name},${penDraft.name})`);
    expect(await published()).toEqual({ status: 200, body: [] });
    await mergeToMain(admin);
    expect((await published()).body).toHaveLength(2);

    lamp = await listedProduct(shopper, lampDraft);
    pen = await listedProduct(shopper, penDraft);
    await expectNoSyncControls(shopper);
  });

  test('加购：用户在用户端点甲的「加入购物车」，按提示登录之后甲在购物车里；再加入乙、把甲改成 2 件，服务端的购物车落在本人的个人分区；同一个账号的第二台设备不做任何操作就显示同样的购物车（ADMIN-US-285 AC#1～AC#3）', async ({
    browser,
    storefrontURL,
    request
  }) => {
    await catalogRow(shopper, lamp).getByTestId('add-to-cart').click();
    await expect(shopper.getByTestId('login-for-cart')).toHaveText(label('catalog.signInToAdd'));
    await signIn(shopper, request, alice);
    await filterCatalog(shopper, shop);
    await expect(cartLine(shopper, lamp).getByTestId('cart-quantity')).toHaveValue('1', period);
    await expectServerCart(request, alice, { [lamp.id]: 1 });

    device = await sessions.open(browser, storefrontURL);
    await openStorefront(device);
    await signIn(device, request, alice);
    await filterCatalog(device, shop);
    await expect(cartLine(device, lamp)).toBeVisible(period);

    await addToCart(shopper, pen);
    await setQuantity(shopper, lamp, 2);
    await expect(shopper.getByTestId('cart-total')).toHaveText(money(27));
    await expectServerCart(request, alice, { [lamp.id]: 2, [pen.id]: 1 });
    for (const row of await serverCart(request, alice))
      expect(row).toMatchObject({ updatedBy: alice.id, bucket: `user:${alice.id}` });
    await expect(cartLine(device, pen)).toBeVisible(period);
    await expect(cartLine(device, lamp).getByTestId('cart-quantity')).toHaveValue('2', period);
    await expectNoSyncControls(shopper);
  });

  test('结算：用户结算，生成一张待处理的订单（服务端给的订单号、当时的品名与单价、合计相符），购物车清空、「我的订单」出现它；第二台设备不做任何操作，片刻之后购物车清掉、「我的订单」出现这张订单（ADMIN-US-286 AC#1、AC#4）', async ({
    request
  }) => {
    await checkout(shopper);
    placed = await newOrder(request, []);
    expect(placed.number).toMatch(/^S\d{8}-\d{6}$/);
    expect(placed).toMatchObject({ status: 'pending', amount: '27.00', note: null, bucket: `user:${alice.id}` });
    expect(placed.items).toEqual(
      expect.arrayContaining([
        { name: lamp.name, unitPrice: 12, quantity: 2 },
        { name: pen.name, unitPrice: 3, quantity: 1 }
      ])
    );
    expect(placed.items).toHaveLength(2);
    const card = orderCard(shopper, placed.number);
    await expect(card.getByTestId('order-status')).toHaveText(label('orders.status.pending'), period);
    await expect(card.getByTestId('order-amount')).toHaveText(label('orders.amount', { amount: money(27) }));
    expect(await cardLines(card)).toEqual(
      [
        label('orders.line', { name: lamp.name, quantity: 2 }),
        label('orders.line', { name: pen.name, quantity: 1 })
      ].sort()
    );
    await expect(shopper.getByTestId('cart-line')).toHaveCount(0, period);
    await expectServerCart(request, alice, {});
    await expect(notices(shopper)).toHaveCount(0);

    await expect(orderCard(device, placed.number)).toBeVisible(period);
    await expect(device.getByTestId('cart-line')).toHaveCount(0, period);
    await sessions.close(device);
  });

  test('处理：编辑者在订单页拉取，看到这张订单，标明来自用户下单与下单人的脱敏邮箱，明细与合计和用户端一致、落在商品所属的工作台；确认并写处理备注、推送，用户端不做任何操作显示已确认与备注；再完成、推送，用户端显示已完成（ADMIN-US-286 AC#2、AC#3，ADMIN-US-287 AC#1、AC#2）', async ({
    browser,
    baseURL,
    request
  }) => {
    editorPage = await sessions.open(browser, baseURL);
    await login(editorPage, await freshOtp(request, fixture.accounts.editor));
    await openOrders(editorPage);
    await pullOrders(editorPage);
    const current = (field: string) => cell(editorPage, placed.number, field);
    await expect.poll(() => orderRow(editorPage, placed.number), { timeout: 30000 }).toBeDefined();
    await expect.poll(() => current('source'), { timeout: 30000 }).toBe(t('用户'));
    await expect.poll(() => current('status'), { timeout: 30000 }).toBe(t('待处理'));
    await expect.poll(() => current('source')).toBe(t('用户'));
    await expect.poll(() => current('customerEmail')).toBe(maskedEmail(alice.email));
    await expect.poll(() => current('amount')).toBe(money(27));

    // 明细与合计和用户端一致：品名与数量同「我的订单」，单价是下单时用户端的售价
    await openDetail(editorPage, placed.number);
    await expect(editorPage.getByTestId('orders-detail')).toHaveAttribute('data-order-id', placed.id);
    const items = await detailItems(editorPage);
    expect(asCardLines(items)).toEqual(await cardLines(orderCard(shopper, placed.number)));
    expect(items.map(item => [item.name, item.unitPrice, item.subtotal])).toEqual(
      [
        [lamp.name, money(12), money(24)],
        [pen.name, money(3), money(3)]
      ].sort(([a], [b]) => a.localeCompare(b))
    );
    await expect(editorPage.getByTestId('orders-detail-facts')).toContainText(money(27));
    await expect(editorPage.getByTestId('orders-note-hint')).toHaveText(t('处理备注对下单用户可见'));

    // 服务端的这张订单在商品所属（部署的）工作台的分区里，带来源与下单人
    const [server] = await rows<Record<string, unknown>>(
      editorPage,
      fixture,
      `admin_orders?select="teamId","appId",source,"customerId","customerEmail",amount,status&id=eq.${placed.id}`
    );
    expect(server).toEqual({
      teamId: fixture.workbench.teamId,
      appId: fixture.workbench.appId,
      source: 'customer',
      customerId: alice.id,
      customerEmail: maskedEmail(alice.email),
      amount: 27,
      status: 'pending'
    });

    // 确认并写处理备注：推送之前只在此设备，用户端仍是待处理；推送之后用户端不做任何操作显示已确认与备注
    await editorPage.getByTestId('orders-note-input').fill('明天发货');
    await editorPage.getByTestId('orders-confirm').click();
    await expect.poll(() => current('marker'), { timeout: 30000 }).toBe(t('未推送，只在此设备'));
    await expect.poll(() => current('status'), { timeout: 30000 }).toBe(t('已确认'));
    expect((await copyOf(request, placed.id))?.status).toBe('pending');
    expect(await pushOrders(editorPage)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    const card = orderCard(shopper, placed.number);
    await expect(card.getByTestId('order-status')).toHaveText(label('orders.status.confirmed'), period);
    await expect(card.getByTestId('order-note')).toHaveText(label('orders.note', { note: '明天发货' }));
    await expect(card.getByTestId('order-cancel')).toHaveCount(0);

    await editorPage.getByTestId('orders-complete').click();
    expect(await pushOrders(editorPage)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    await expect(card.getByTestId('order-status')).toHaveText(label('orders.status.completed'), period);
    await expect(card.getByTestId('order-note')).toHaveText(label('orders.note', { note: '明天发货' }));
    expect(await copyOf(request, placed.id)).toMatchObject({ status: 'completed', note: '明天发货' });
  });

  test('改价：管理员合并一次改价；抢在用户端更新之前按旧价结算被拒、指出甲的价格已变、购物车不变、没有生成订单；用户端不做任何操作，商品与购物车随后显示新价，按新价结算生成订单（ADMIN-US-283 AC#2，ADMIN-US-285 AC#5，ADMIN-US-286 AC#5）', async ({
    request
  }) => {
    await addToCart(shopper, lamp);
    await expectServerCart(request, alice, { [lamp.id]: 1 });
    await syncRoundSettled(shopper);
    const resume = await pauseSync(shopper, shop);
    await mergeChange(admin, '改价', () => changePrice(admin, lamp.name, 15));
    await checkout(shopper);
    await expect(notices(shopper)).toHaveText([label('notice.checkout.priceChanged', { name: lamp.name })], period);
    expect((await serverOrders(request, alice)).map(order => order.id)).toEqual([placed.id]);
    await expect(cartLine(shopper, lamp).getByTestId('cart-line-price')).toContainText(money(12));
    await expectServerCart(request, alice, { [lamp.id]: 1 });

    await resume();
    await expect(catalogRow(shopper, lamp).getByTestId('catalog-price')).toHaveText(money(15), period);
    await expect(cartLine(shopper, lamp).getByTestId('cart-line-price')).toContainText(money(15), period);
    await shopper.getByTestId('notice-dismiss').click();
    await checkout(shopper);
    repriced = await newOrder(request, [placed]);
    expect(repriced).toMatchObject({ status: 'pending', amount: '15.00' });
    expect(repriced.items).toEqual([{ name: lamp.name, unitPrice: 15, quantity: 1 }]);
    await expect(orderCard(shopper, repriced.number).getByTestId('order-status')).toHaveText(
      label('orders.status.pending'),
      period
    );
    await expect(notices(shopper)).toHaveCount(0);
    // 已生成的订单是下单时的快照
    expect(await copyOf(request, placed.id)).toMatchObject({ amount: '27.00', items: placed.items });
  });

  test('撤下：管理员合并把甲改成内部；抢在用户端更新之前结算被拒、指出甲已下架、没有生成订单；用户端不做任何操作，甲从商品里消失、购物车里标为已下架；已生成的订单在两端都不受影响；移除甲之后乙单独结算成功（ADMIN-US-283 AC#3，ADMIN-US-285 AC#5，ADMIN-US-286 AC#6）', async ({
    request
  }) => {
    await addToCart(shopper, lamp);
    await addToCart(shopper, pen);
    await expectServerCart(request, alice, { [lamp.id]: 1, [pen.id]: 1 });
    await syncRoundSettled(shopper);
    const resume = await pauseSync(shopper, shop);
    await mergeChange(admin, '撤下', () => makeInternal(admin, lamp.name));
    await checkout(shopper);
    await expect(notices(shopper)).toHaveText([label('notice.checkout.unavailable', { name: lamp.name })], period);
    expect((await serverOrders(request, alice)).map(order => order.id).sort()).toEqual([placed.id, repriced.id].sort());
    await expectServerCart(request, alice, { [lamp.id]: 1, [pen.id]: 1 });
    await shopper.getByTestId('notice-dismiss').click();

    await resume();
    await expect(catalogRow(shopper, lamp)).toHaveCount(0, period);
    await expect(catalogRow(shopper, pen)).toBeVisible();
    await expect(cartLine(shopper, lamp).getByTestId('cart-line-unpublished')).toHaveText(
      label('cart.unpublished'),
      period
    );

    // 已生成的订单不受影响：用户端的「我的订单」与服务端的副本，管理端拉取之后的明细
    for (const [order, total] of [
      [placed, 27],
      [repriced, 15]
    ] as const) {
      const card = orderCard(shopper, order.number);
      await expect(card.getByTestId('order-amount')).toHaveText(label('orders.amount', { amount: money(total) }));
      expect(await copyOf(request, order.id)).toMatchObject({ amount: order.amount, items: order.items });
    }
    await pullOrders(editorPage);
    await openDetail(editorPage, placed.number);
    await expect(editorPage.getByTestId('orders-detail')).toHaveAttribute('data-order-id', placed.id);
    expect((await detailItems(editorPage)).find(item => item.name === lamp.name)).toMatchObject({
      unitPrice: money(12),
      quantity: '2'
    });

    await cartLine(shopper, lamp).getByTestId('cart-remove').click();
    await expect(cartLine(shopper, lamp)).toHaveCount(0);
    await checkout(shopper);
    remaining = await newOrder(request, [placed, repriced]);
    expect(remaining).toMatchObject({ status: 'pending', amount: '3.00' });
    expect(remaining.items).toEqual([{ name: pen.name, unitPrice: 3, quantity: 1 }]);
    await expect(shopper.getByTestId('cart-line')).toHaveCount(0, period);
    await expect(notices(shopper)).toHaveCount(0);
    // 再放一件乙进购物车：隔离一步核对另一个用户看不到它
    await addToCart(shopper, pen);
    await expectServerCart(request, alice, { [pen.id]: 1 });
  });

  test('取消：用户取消一张待处理的订单并确认，「我的订单」里它变成已取消；编辑者在订单页拉取之后看到已取消，不能再改它的状态（ADMIN-US-286 AC#10）', async ({
    request
  }) => {
    const card = orderCard(shopper, repriced.number);
    await card.getByTestId('order-cancel').click();
    await shopper.getByTestId('cancel-confirm').click();
    await expect(card.getByTestId('order-status')).toHaveText(label('orders.status.cancelled'), period);
    await expect(card.getByTestId('order-cancel')).toHaveCount(0);
    await expect.poll(async () => (await copyOf(request, repriced.id))?.status, period).toBe('cancelled');

    await pullOrders(editorPage);
    const current = (field: string) => cell(editorPage, repriced.number, field);
    await expect.poll(() => current('status'), { timeout: 30000 }).toBe(t('已取消'));
    await openDetail(editorPage, repriced.number);
    await expect(editorPage.getByTestId('orders-detail')).toHaveAttribute('data-order-id', repriced.id);
    await expect(editorPage.getByTestId('orders-no-actions')).toBeVisible();
    for (const entry of orderActions) await expect(editorPage.getByTestId(entry)).toHaveCount(0);
    await sessions.close(editorPage);
  });

  test('删除：管理员在订单页删除这张已取消的用户订单并推送；用户端不做任何操作，片刻之后「我的订单」里它消失，别的订单还在；服务端的订单、订单项与订单副本都被删除（ADMIN-US-286 AC#20，ADMIN-US-287 AC#15）', async ({
    request
  }) => {
    await openOrders(admin);
    await pullOrders(admin);
    const current = (field: string) => cell(admin, repriced.number, field);
    await expect.poll(() => current('status'), { timeout: 30000 }).toBe(t('已取消'));
    await openDetail(admin, repriced.number);
    await expect(admin.getByTestId('orders-detail')).toHaveAttribute('data-order-id', repriced.id);
    await admin.getByTestId('orders-delete').click();
    await expect.poll(() => orderRow(admin, repriced.number)).toBeUndefined();
    expect(await pushOrders(admin)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });

    await expect(orderCard(shopper, repriced.number)).toHaveCount(0, period);
    await expect(orderCard(shopper, placed.number)).toBeVisible();
    await expect(orderCard(shopper, remaining.number)).toBeVisible();
    await expect
      .poll(async () => (await serverOrders(request, alice)).map(order => order.id).sort(), period)
      .toEqual([placed.id, remaining.id].sort());
    expect(await rows(admin, fixture, `admin_orders?select=id&id=eq.${repriced.id}`)).toEqual([]);
    expect(await rows(admin, fixture, `admin_order_items?select=id&"orderId"=eq.${repriced.id}`)).toEqual([]);
  });

  test('隔离：第二个用户在用户端登录，看不到第一个人的购物车与订单，绕过界面也读不到；只读成员在订单页看得到用户订单与脱敏邮箱，没有处理入口、推送停用（ADMIN-US-286 AC#12，ADMIN-US-287 AC#6）', async ({
    browser,
    baseURL,
    storefrontURL,
    request
  }) => {
    const other = await sessions.open(browser, storefrontURL);
    await openStorefront(other);
    await signIn(other, request, bob);
    await filterCatalog(other, shop);
    await expect(other.getByTestId('cart-empty')).toHaveText(label('cart.empty'), period);
    await expect(other.getByTestId('orders-empty')).toHaveText(label('orders.empty'), period);
    await expect(cartLine(shopper, pen)).toBeVisible();
    expect(await serverCart(request, bob)).toEqual([]);
    expect(await serverOrders(request, bob)).toEqual([]);
    // 绕过界面：B 的令牌读 A 的订单副本、全部订单副本、工作台的订单与订单项、购物车，读到的都是空或被拒
    const token = await tokenOf(request, shop, bob);
    for (const path of [
      `storefront_my_orders?select=id&id=eq.${placed.id}`,
      'storefront_my_orders?select=id',
      'admin_orders?select=id',
      'admin_order_items?select=id',
      'storefront_cart_items?select=id'
    ]) {
      const read = await readAs(request, shop, token, path);
      expect(read.status === 200 ? read.body : [], path).toEqual([]);
    }

    const viewer = await sessions.open(browser, baseURL);
    await login(viewer, await freshOtp(request, fixture.accounts.viewer));
    await openOrders(viewer);
    await pullOrders(viewer);
    await expect(viewer.getByTestId('orders-readonly')).toHaveText(t('当前账号没有编辑权，订单仅供查看'), {
      timeout: 30_000
    });
    await expect(viewer.getByTestId('orders-push')).toBeDisabled();
    await expect(newOrderButton(viewer)).toHaveCount(0);
    for (const [order, status] of [
      [placed, 'completed'],
      [remaining, 'pending']
    ] as const) {
      const current = (field: string) => cell(viewer, order.number, field);
      await expect
        .poll(() => current('status'), { timeout: 30000 })
        .toBe(t(status === 'completed' ? '已完成' : '待处理'));
      await expect.poll(() => current('source'), { timeout: 30000 }).toBe(t('用户'));
      await expect.poll(() => current('customerEmail')).toBe(maskedEmail(alice.email));
      await openDetail(viewer, order.number);
      await expect(viewer.getByTestId('orders-detail')).toHaveAttribute('data-order-id', order.id);
      for (const entry of orderActions) await expect(viewer.getByTestId(entry)).toHaveCount(0);
    }
    // 管理员删掉的那一张，只读成员拉取之后也没有
    await expect.poll(() => orderRow(viewer, repriced.number)).toBeUndefined();
  });
});
