import type { Account } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { bilingual } from '../support/i18n.js';
import {
  addToCart,
  autoSyncEvery,
  cartLine,
  changeProduct,
  checkout,
  deleteOrder,
  deleteProduct,
  expectAccessible,
  expectNoSyncControls,
  expectServerCart,
  filterCatalog,
  label,
  money,
  notices,
  openShop,
  openStorefront,
  orders,
  pauseSync,
  period,
  processOrder,
  putProduct,
  readAs,
  rpcAs,
  serverOrders,
  setLimits,
  setQuantity,
  shellCached,
  signIn,
  syncRoundSettled,
  tokenOf,
  type Product,
  type Shop
} from './support.js';

/**
 * ADMIN-US-286：用户端下单与我的订单（AC#1、AC#3～AC#6、AC#9～AC#12、AC#14、AC#15、AC#20～AC#23 的界面部分，AC#19 中英文各一遍并做
 * 无障碍检查）。编辑者的处理与管理员的删除走管理端订单页的同一条命令（`admin_order_command`，以成员的令牌直接调用）；管理端订单页的界面
 * 在 ADMIN-US-287 的用例里。
 */

async function signedIn(page: Page, shop: Shop, account: Account): Promise<void> {
  await openStorefront(page);
  await signIn(page, page.request, account);
  await filterCatalog(page, shop);
}

/** 加入购物车，等它到了服务端、推送的那一轮也结束（之后的步骤从「购物车里有这些商品」开始，暂停同步或断网不会打断推送的收尾）。 */
async function cartWith(page: Page, shop: Shop, account: Account, products: Product[]): Promise<void> {
  for (const product of products) await addToCart(page, product);
  await expectServerCart(page.request, account, Object.fromEntries(products.map(product => [product.id, 1])));
  await syncRoundSettled(page);
}

/** 「我的订单」里的一张订单（按订单号）。 */
const order = (page: Page, number: string) =>
  orders(page).filter({ has: page.getByTestId('order-number').getByText(label('orders.number', { number })) });

/** 还没生成订单号的（待提交的）订单。 */
const queued = (page: Page) =>
  orders(page).filter({ has: page.getByTestId('order-number').getByText(label('orders.numberPending')) });

/**
 * 订阅之后的待拉校验最多等 2 秒，等那次会覆盖它的整库拉取（US-246）。打开之后多等一会儿再收这一段的请求：
 * 覆盖失效时迟到的统计也记在打开这一段里，不会混进下一段。
 */
const subscriptionCheckWindow = 2_500;

for (const [role, delay] of [
  ['shopper', 0],
  ['editor', 0],
  ['editor', 60]
] as const) {
  test(`同步请求预算 · ${role} 登录、加购、结算（每次 RPC 增加 ${delay} ms）`, async ({ page, request }, testInfo) => {
    const shop = await openShop(request, 1);
    const account = role === 'editor' ? shop.fixture.accounts.editor : shop.shoppers[0];
    const product = await putProduct(request, shop, '预算', 6);
    if (delay) {
      await page.route('**/rest/v1/rpc/*', async route => {
        await new Promise(resolve => setTimeout(resolve, delay));
        await route.continue();
      });
    }
    await autoSyncEvery(page, 600);
    await openStorefront(page);
    await filterCatalog(page, shop);
    const calls: string[] = [];
    const unexpected: string[] = [];
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) calls.length = 0;
    });
    page.on('request', req => {
      // 公开目录的版本清单与共享快照（US-248）也记下：它们经协作服务读，不是浏览器发给 Supabase 的 RPC
      if (req.url().includes('/collaboration-api/catalog/')) {
        calls.push(`catalog:${new URL(req.url()).pathname.split('/').at(-1)!}`);
        return;
      }
      if (req.method() !== 'POST' || !req.url().includes('/rest/v1/rpc/')) return;
      const name = new URL(req.url()).pathname.split('/').at(-1)!;
      calls.push(name);
      if (name !== 'rx_sync_exchange') return;
      const { p_requests } = req.postDataJSON() as { p_requests: { entity: string; bucket: string }[] };
      for (const { entity, bucket } of p_requests) {
        const expected = entity === 'PublishedCatalogItem' ? 'public' : `user:${account.id}`;
        if (bucket !== expected) unexpected.push(entity);
      }
    });
    const completed = () => page.evaluate(() => performance.getEntriesByName('storefront:end').length);
    await signIn(page, request, account);
    await filterCatalog(page, shop);
    await expect.poll(completed, period).toBe(1);
    await page.waitForTimeout(subscriptionCheckWindow);
    await page.waitForLoadState('networkidle');
    const opening = calls.splice(0);
    await cartWith(page, shop, account, [product]);
    await expect.poll(completed, period).toBe(2);
    const adding = calls.splice(0);
    await checkout(page);
    await expect(orders(page).getByTestId('order-status')).toHaveText(label('orders.status.pending'), period);
    await expect(page.getByTestId('cart-line')).toHaveCount(0, period);
    await expectServerCart(request, account, {});
    await expect.poll(completed, period).toBe(3);
    const marks = await page.evaluate(() =>
      performance
        .getEntriesByType('mark')
        .filter(mark => mark.name.startsWith('storefront:'))
        .map(mark => ({
          event: mark.name,
          ms: Math.round(mark.startTime),
          notification: (mark as PerformanceMark).detail
        }))
    );
    const starts = marks.map(mark => mark.event).filter(event => event.startsWith('storefront:start:'));
    const submitted = calls.splice(0);
    await page.reload();
    await expect(page.getByTestId('account-email')).toContainText(account.email, period);
    await expect.poll(completed, period).toBe(1);
    await page.waitForTimeout(subscriptionCheckWindow);
    await page.waitForLoadState('networkidle');
    await expect(orders(page).getByTestId('order-status')).toHaveText(label('orders.status.pending'), period);
    await testInfo.attach('rpc', {
      body: JSON.stringify({ opening, adding, checkout: submitted, marks, reopen: calls }),
      contentType: 'application/json'
    });
    expect(starts).toEqual([
      'storefront:start:open:full',
      'storefront:start:local:cart',
      'storefront:start:action:full'
    ]);
    // 访客库：协议探测；登录之前就同步过，公开目录的版本清单说本机已是最新，不发批读（US-248）。
    // 用户库：协议探测、订阅前查分区、取购物车密钥、新库先问一次远端身份、批读。两个库都不做连接时的 RLS 自检；
    // 批读等订阅有了结局再发，覆盖了订阅之前的变更，订阅之后不再统计待拉数（US-246）
    expect(opening).toEqual([
      'rx_server_protocol',
      'catalog:manifest',
      'rx_server_protocol',
      'rx_caller_buckets',
      'storefront_cart_key',
      'rx_backend_id',
      'rx_sync_exchange'
    ]);
    expect(unexpected).toEqual([]);
    // 加购一轮是一次条件写入（US-247）：推前拉取并进写入的条件，推后对账的读取在同一个事务里带回，紧接着的拉取不再请求。
    // 结算一轮：访客库看版本清单（公开目录没变，不发批读，US-248）、下单、用户库批读（远端身份在请求里核对，US-245）
    expect(adding).toEqual(['rx_mutations_reconcile']);
    expect(submitted).toEqual(['catalog:manifest', 'storefront_place_order', 'rx_sync_exchange']);
    expect(submitted).not.toContain('rx_mutations');
    expect(submitted).not.toContain('rx_mutations_reconcile');
    // 回访：两个库都已同步过、购物车密钥已在本机，进门不问远端身份、不取密钥，订阅之后也不统计（US-246）；
    // 访客库看版本清单就知道已是最新，不发批读（US-248）
    expect(calls).toEqual([
      'rx_server_protocol',
      'catalog:manifest',
      'rx_server_protocol',
      'rx_caller_buckets',
      'rx_sync_exchange'
    ]);
  });
}

test(
  '把甲改成 2 件随即结算：生成一张待处理的订单（服务端给的订单号、当时的品名与单价、合计相符），购物车清掉，没有被拒的提示（AC#1）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 12.5);
    const second = await putProduct(request, shop, '乙', 3);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [first, second]);
    await setQuantity(page, first, 2);
    await page.getByTestId('checkout').click();
    await expect(page.getByTestId('checkout-dialog').getByTestId('checkout-line')).toHaveCount(2);
    await expectAccessible(page);
    await page.getByTestId('checkout-confirm').click();
    await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
    const [placed] = await serverOrders(request, shopper);
    expect(placed).toMatchObject({ status: 'pending', amount: '28.00', bucket: `user:${shopper.id}` });
    expect(placed.items).toEqual(
      expect.arrayContaining([
        { name: first.name, unitPrice: 12.5, quantity: 2 },
        { name: second.name, unitPrice: 3, quantity: 1 }
      ])
    );
    const shown = order(page, placed.number);
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.pending'), period);
    await expect(shown.getByTestId('order-amount')).toHaveText(label('orders.amount', { amount: money(28) }));
    // 明细的顺序由服务端定（按品名），这里只核对两行都在
    await expect(shown.getByTestId('order-line')).toHaveCount(2);
    for (const line of [
      label('orders.line', { name: first.name, quantity: 2 }),
      label('orders.line', { name: second.name, quantity: 1 })
    ])
      await expect(shown.getByTestId('order-line').filter({ hasText: line })).toHaveCount(1);
    await expect(page.getByTestId('cart-line')).toHaveCount(0, period);
    await expectServerCart(request, shopper, {});
    await expect(notices(page)).toHaveCount(0);
    await expectNoSyncControls(page);
    // 「我的订单」
    await expectAccessible(page);
  }
);

test(
  '第二台设备开着用户端：第一台结算，第二台不做任何操作，片刻之后购物车清掉、「我的订单」出现这张订单（AC#4）',
  bilingual,
  async ({ page, request, browser, baseURL }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [first]);
    const context = await browser.newContext({ baseURL });
    try {
      const other = await context.newPage();
      await signedIn(other, shop, shopper);
      await expect(cartLine(other, first)).toBeVisible(period);
      await checkout(page);
      await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
      const [placed] = await serverOrders(request, shopper);
      await expect(order(other, placed.number)).toBeVisible(period);
      await expect(cartLine(other, first)).toHaveCount(0, period);
    } finally {
      await context.close();
    }
  }
);

test(
  '自动同步暂停时甲被改价：按页面上的旧价结算整张不生成、指出甲的价格已变、购物车不变；恢复之后显示新价，再结算按新价生成（AC#5）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [first]);
    const resume = await pauseSync(page, shop);
    await changeProduct(request, shop, first, { price: 11 });
    await checkout(page);
    await expect(notices(page)).toHaveText([label('notice.checkout.priceChanged', { name: first.name })], period);
    // 被拒的提示
    await expectAccessible(page);
    expect(await serverOrders(request, shopper)).toEqual([]);
    await expect(cartLine(page, first).getByTestId('cart-line-price')).toContainText(money(10));
    await expectServerCart(request, shopper, { [first.id]: 1 });
    await resume();
    await expect(cartLine(page, first).getByTestId('cart-line-price')).toContainText(money(11), period);
    await page.getByTestId('notice-dismiss').click();
    await checkout(page);
    await expect
      .poll(async () => (await serverOrders(request, shopper)).map(item => item.amount), period)
      .toEqual(['11.00']);
    await expect(notices(page)).toHaveCount(0);
  }
);

test(
  '自动同步暂停时甲被改成内部（另一轮：被删除）：结算整张不生成、指出甲已下架，两轮提示相同；移除甲之后乙单独结算成功（AC#6）',
  bilingual,
  async ({ page, request }) => {
    test.setTimeout(150_000);
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const texts: string[] = [];
    for (const round of ['internal', 'deleted'] as const) {
      const first = await putProduct(request, shop, `甲${round}`, 10);
      const second = await putProduct(request, shop, `乙${round}`, 5);
      if (round === 'internal') await signedIn(page, shop, shopper);
      await cartWith(page, shop, shopper, [first, second]);
      const resume = await pauseSync(page, shop);
      if (round === 'internal') await changeProduct(request, shop, first, { visibility: 'internal' });
      else await deleteProduct(request, shop, first);
      await checkout(page);
      const notice = notices(page);
      await expect(notice).toHaveText([label('notice.checkout.unavailable', { name: first.name })], period);
      texts.push((await notice.textContent())?.replace(first.name, '甲') ?? '');
      await page.getByTestId('notice-dismiss').click();
      await resume();
      await expect(cartLine(page, first).getByTestId('cart-line-unpublished')).toBeVisible(period);
      await cartLine(page, first).getByTestId('cart-remove').click();
      await checkout(page);
      await expect(cartLine(page, second)).toHaveCount(0, period);
      await expect(notices(page)).toHaveCount(0);
    }
    expect(texts[0]).toBe(texts[1]);
    expect(await serverOrders(request, shopper)).toHaveLength(2);
  }
);

test('取消待处理的订单并确认：「我的订单」里它变成已取消（AC#10）', bilingual, async ({ page, request }) => {
  const shop = await openShop(request, 1);
  const [shopper] = shop.shoppers;
  const first = await putProduct(request, shop, '甲', 10);
  await signedIn(page, shop, shopper);
  await cartWith(page, shop, shopper, [first]);
  await checkout(page);
  await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
  const [placed] = await serverOrders(request, shopper);
  const shown = order(page, placed.number);
  await shown.getByTestId('order-cancel').click();
  await expect(page.getByTestId('cancel-dialog')).toBeVisible();
  await expectAccessible(page);
  await page.getByTestId('cancel-confirm').click();
  await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.cancelled'), period);
  await expect(shown.getByTestId('order-cancel')).toHaveCount(0);
  await expect.poll(async () => (await serverOrders(request, shopper))[0]?.status, period).toBe('cancelled');
});

test(
  '待处理的订单数已到上限、最近 24 小时的下单次数已到上限：两轮结算都被拒并写明原因，购物车不变，没有生成订单（AC#14）',
  bilingual,
  async ({ page, request }) => {
    test.setTimeout(150_000);
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [first]);
    await checkout(page);
    await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
    try {
      await setLimits(request, { pending: 1 });
      await addToCart(page, second);
      await expectServerCart(request, shopper, { [second.id]: 1 });
      await checkout(page);
      await expect(notices(page)).toHaveText([label('notice.checkout.limitPending', { limit: 1 })], period);
      await expect(cartLine(page, second)).toBeVisible();
      expect(await serverOrders(request, shopper)).toHaveLength(1);
      await page.getByTestId('notice-dismiss').click();
      // 第二轮：之前的订单都已取消，最近 24 小时的下单次数到上限
      const [placed] = await serverOrders(request, shopper);
      await order(page, placed.number).getByTestId('order-cancel').click();
      await page.getByTestId('cancel-confirm').click();
      await expect.poll(async () => (await serverOrders(request, shopper))[0]?.status, period).toBe('cancelled');
      await setLimits(request, { daily: 1 });
      await checkout(page);
      await expect(notices(page)).toHaveText([label('notice.checkout.limitDaily', { limit: 1 })], period);
      await expect(cartLine(page, second)).toBeVisible();
      await expectServerCart(request, shopper, { [second.id]: 1 });
      expect(await serverOrders(request, shopper)).toHaveLength(1);
    } finally {
      await setLimits(request);
    }
  }
);

test(
  '离线结算并取消一张待处理的订单：订单标为待提交、商品标为在待提交的订单里、不计入合计、取消标为待提交；重开还在；联网后自动提交、标记消失（AC#15）',
  bilingual,
  async ({ page, request }) => {
    test.setTimeout(150_000);
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const earlier = await putProduct(request, shop, '丙', 7);
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [earlier]);
    await checkout(page);
    await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
    const [pending] = await serverOrders(request, shopper);
    await expect(order(page, pending.number)).toBeVisible(period);
    await cartWith(page, shop, shopper, [first, second]);
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await checkout(page);
      await expect(queued(page).getByTestId('order-status')).toHaveText(label('orders.status.queued'));
      for (const product of [first, second])
        await expect(cartLine(page, product).getByTestId('cart-line-pending')).toHaveText(label('cart.pendingOrder'));
      await expect(page.getByTestId('cart-total')).toHaveText(money(0));
      await order(page, pending.number).getByTestId('order-cancel').click();
      await page.getByTestId('cancel-confirm').click();
      await expect(order(page, pending.number).getByTestId('order-cancel-queued')).toHaveText(
        label('orders.cancelQueued')
      );
      await page.reload();
      await filterCatalog(page, shop);
      await expect(queued(page).getByTestId('order-status')).toHaveText(label('orders.status.queued'), period);
      await expect(order(page, pending.number).getByTestId('order-cancel-queued')).toBeVisible();
      await expect(cartLine(page, first).getByTestId('cart-line-pending')).toBeVisible();
      expect(await serverOrders(request, shopper)).toHaveLength(1);
    } finally {
      await page.context().setOffline(false);
    }
    await expect
      .poll(async () => (await serverOrders(request, shopper)).map(item => item.status).sort(), period)
      .toEqual(['cancelled', 'pending']);
    await expect(page.getByTestId('cart-line')).toHaveCount(0, period);
    await expect(queued(page)).toHaveCount(0, period);
    await expect(page.getByTestId('order-cancel-queued')).toHaveCount(0, period);
    await expect(order(page, pending.number).getByTestId('order-status')).toHaveText(label('orders.status.cancelled'));
    await expectServerCart(request, shopper, {});
  }
);

test(
  '离线结算期间甲被改价：联网后自动提交被拒、写明甲的价格已变，「我的订单」不留这张订单，甲恢复原样显示新价；再结算按新价生成（AC#21）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [first]);
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await changeProduct(request, shop, first, { price: 13 });
      await checkout(page);
      await expect(queued(page)).toHaveCount(1);
    } finally {
      await page.context().setOffline(false);
    }
    await expect(notices(page)).toHaveText([label('notice.checkout.priceChanged', { name: first.name })], period);
    await expect(queued(page)).toHaveCount(0);
    await expect(orders(page)).toHaveCount(0);
    await expect(cartLine(page, first).getByTestId('cart-line-price')).toContainText(money(13), period);
    await expect(cartLine(page, first).getByTestId('cart-line-pending')).toHaveCount(0);
    await page.getByTestId('notice-dismiss').click();
    await checkout(page);
    await expect
      .poll(async () => (await serverOrders(request, shopper)).map(item => item.amount), period)
      .toEqual(['13.00']);
  }
);

test(
  '离线取消一张订单期间编辑者已把它确认：联网后取消被拒、写明订单已在处理，「我的订单」里它显示已确认（AC#22）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    await cartWith(page, shop, shopper, [first]);
    await checkout(page);
    await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
    const [placed] = await serverOrders(request, shopper);
    // 等订单副本拉回来：回执刚到时订单显示为待提交（带着订单号，不能取消），断网之前要拿到可以取消的待处理订单
    await expect(order(page, placed.number).getByTestId('order-status')).toHaveText(
      label('orders.status.pending'),
      period
    );
    await expect(order(page, placed.number).getByTestId('order-cancel')).toBeVisible();
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await processOrder(request, shop, placed.id, 'confirm', '明天发货');
      await order(page, placed.number).getByTestId('order-cancel').click();
      await page.getByTestId('cancel-confirm').click();
      await expect(order(page, placed.number).getByTestId('order-cancel-queued')).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
    await expect(notices(page)).toHaveText([label('notice.cancel.state')], period);
    const shown = order(page, placed.number);
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.confirmed'), period);
    await expect(shown.getByTestId('order-note')).toHaveText(label('orders.note', { note: '明天发货' }));
    await expect(shown.getByTestId('order-cancel-queued')).toHaveCount(0);
  }
);

test(
  '离线时有一张待提交的订单，点退出：确认框写明有一张待提交的订单；取消留在页面，确认之后退出、订单没有生成；另一个账号看不到它，冒用前一个账号提交被拒（AC#23）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 2);
    const [alice, bob] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, alice);
    await cartWith(page, shop, alice, [first]);
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await checkout(page);
      await expect(queued(page)).toHaveCount(1);
      await page.getByTestId('sign-out').click();
      const dialog = page.getByTestId('logout-dialog');
      await expect(dialog.getByTestId('logout-checkouts')).toHaveText(label('logout.checkouts', { count: 1 }));
      await dialog.getByTestId('logout-cancel').click();
      await expect(queued(page)).toHaveCount(1);
      await page.getByTestId('sign-out').click();
      await page.getByTestId('logout-confirm').click();
      await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
    } finally {
      await page.context().setOffline(false);
    }
    await signIn(page, request, bob);
    await expect(page.getByTestId('orders-empty')).toHaveText(label('orders.empty'), period);
    expect(await serverOrders(request, alice)).toEqual([]);
    // 绕过界面：以 B 的会话提交发起人是 A 的下单
    const token = await tokenOf(request, shop, bob);
    const forged = await rpcAs(request, shop, token, 'storefront_place_order', {
      p_order: { id: randomUUID(), initiator: alice.id, items: [{ productId: first.id, quantity: 1, unitPrice: 10 }] }
    });
    expect(forged.status).toBeGreaterThanOrEqual(400);
    expect(forged.body).toMatchObject({ code: '42501', details: 'initiator' });
    expect(await serverOrders(request, alice)).toEqual([]);
  }
);

/** 下单并等它出现在「我的订单」里：交回服务端的订单副本。 */
async function placed(page: Page, shop: Shop, account: Account, products: Product[]) {
  await cartWith(page, shop, account, products);
  const before = (await serverOrders(page.request, account)).length;
  await checkout(page);
  await expect.poll(async () => (await serverOrders(page.request, account)).length, period).toBe(before + 1);
  const copy = (await serverOrders(page.request, account)).at(-1)!;
  await expect(order(page, copy.number).getByTestId('order-status')).toHaveText(label('orders.status.pending'), period);
  return copy;
}

test(
  '编辑者把订单改成已确认并写处理备注，随后改成已完成：用户不做任何操作，「我的订单」先后显示已确认与处理备注、已完成（AC#3）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    const copy = await placed(page, shop, shopper, [first]);
    const shown = order(page, copy.number);
    const note = `明天发货-${shop.tag}`;
    await processOrder(request, shop, copy.id, 'confirm', note);
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.confirmed'), period);
    await expect(shown.getByTestId('order-note')).toHaveText(label('orders.note', { note }));
    await expect(shown.getByTestId('order-cancel')).toHaveCount(0);
    await processOrder(request, shop, copy.id, 'complete');
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.completed'), period);
    await expect(shown.getByTestId('order-note')).toHaveText(label('orders.note', { note }));
    expect((await serverOrders(request, shopper)).map(item => item.status)).toEqual(['completed']);
    await expectNoSyncControls(page);
  }
);

test('结算的请求在服务端提交之后丢了响应：页面重试同一次结算，只生成一张订单、页面显示它；另一个账号用同一个订单标识下单被拒、读不到它（AC#9）', async ({
  page,
  request
}) => {
  const shop = await openShop(request, 2);
  const [shopper, other] = shop.shoppers;
  const first = await putProduct(request, shop, '甲', 10);
  await signedIn(page, shop, shopper);
  await cartWith(page, shop, shopper, [first]);
  // 第一次下单让请求到达服务端、等服务端提交，再丢掉响应；之后的重试照常放行。丢了响应之后、重试之前拉不到个人分区：
  // 订单副本回不来，页面只能按原订单标识重试这一次结算（副本先拉回来的话，页面按副本认定已生效、不再重试）
  let calls = 0;
  let committed = 0;
  const orderIds: string[] = [];
  await page.route('**/rest/v1/rpc/storefront_place_order', async route => {
    calls += 1;
    orderIds.push((route.request().postDataJSON() as { p_order: { id: string } }).p_order.id);
    if (calls > 1) {
      await route.continue();
      return;
    }
    committed = (await route.fetch()).status();
    await route.abort('connectionreset');
  });
  const holdPull = async (route: Route) => {
    if (calls === 1) await route.abort('connectionreset');
    else await route.continue();
  };
  for (const pull of [
    'rx_sync_exchange',
    'rx_pull_bucket_changes',
    'rx_pull_bucket_snapshot',
    'rx_bucket_snapshot_point'
  ])
    await page.route(`**/rest/v1/rpc/${pull}`, holdPull);
  await checkout(page);
  await expect.poll(async () => (await serverOrders(request, shopper)).length, period).toBe(1);
  const [copy] = await serverOrders(request, shopper);
  await expect(order(page, copy.number).getByTestId('order-status')).toHaveText(label('orders.status.pending'), period);
  await expect(queued(page)).toHaveCount(0, period);
  // 服务端提交了第一次（200），页面没拿到响应，又按同一个订单标识重试了这一次结算
  expect(committed).toBe(200);
  expect(calls).toBeGreaterThanOrEqual(2);
  expect(new Set(orderIds)).toEqual(new Set([copy.id]));
  expect(await serverOrders(request, shopper)).toHaveLength(1);
  await expect(page.getByTestId('cart-line')).toHaveCount(0, period);
  await expect(notices(page)).toHaveCount(0);
  // 另一个账号用同一个订单标识提交下单：被拒，读不到这张订单
  const token = await tokenOf(request, shop, other);
  const forged = await rpcAs(request, shop, token, 'storefront_place_order', {
    p_order: { id: copy.id, initiator: other.id, items: [{ productId: first.id, quantity: 1, unitPrice: 10 }] }
  });
  expect(forged.status).toBeGreaterThanOrEqual(400);
  expect(forged.body).toMatchObject({ code: 'ZA286' });
  expect((await readAs(request, shop, token, `storefront_my_orders?select=id&id=eq.${copy.id}`)).body).toEqual([]);
  expect((await readAs(request, shop, token, `admin_orders?select=id&id=eq.${copy.id}`)).body).toEqual([]);
  expect(await serverOrders(request, other)).toEqual([]);
  expect(await serverOrders(request, shopper)).toHaveLength(1);
});

test(
  '页面还显示待处理时编辑者已把订单确认，用户再点取消：取消被拒、页面写明订单已在处理；之后两边都显示已确认（AC#11）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    const copy = await placed(page, shop, shopper, [first]);
    const shown = order(page, copy.number);
    // 页面暂时拉不到新状态（自动同步的读被拦下，取消照常发出）：编辑者确认之后页面仍是待处理
    const resume = await pauseSync(page, shop);
    await processOrder(request, shop, copy.id, 'confirm');
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.pending'));
    await shown.getByTestId('order-cancel').click();
    await page.getByTestId('cancel-confirm').click();
    await expect(notices(page)).toHaveText([label('notice.cancel.state')], period);
    await expectAccessible(page);
    await resume();
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.confirmed'), period);
    await expect(shown.getByTestId('order-cancel')).toHaveCount(0);
    expect((await serverOrders(request, shopper)).map(item => item.status)).toEqual(['confirmed']);
    // 管理端读到的工作台订单也是已确认
    const editorToken = await tokenOf(request, shop, shop.fixture.accounts.editor);
    expect((await readAs(request, shop, editorToken, `admin_orders?select=status&id=eq.${copy.id}`)).body).toEqual([
      { status: 'confirmed' }
    ]);
  }
);

test('用户 A、B 各有订单：B 的「我的订单」只有自己的；B 绕过界面读不到 A 的订单副本与工作台订单，取消 A 的订单被拒（AC#12）', async ({
  page,
  request
}) => {
  test.setTimeout(150_000);
  const shop = await openShop(request, 2);
  const [alice, bob] = shop.shoppers;
  const first = await putProduct(request, shop, '甲', 10);
  const second = await putProduct(request, shop, '乙', 20);
  await signedIn(page, shop, alice);
  const aliceOrder = await placed(page, shop, alice, [first]);
  await page.getByTestId('sign-out').click();
  await expect(page.getByTestId('sign-in')).toBeVisible({ timeout: 30_000 });
  await signIn(page, request, bob);
  await filterCatalog(page, shop);
  const bobOrder = await placed(page, shop, bob, [second]);
  await expect(orders(page)).toHaveCount(1);
  await expect(order(page, bobOrder.number)).toBeVisible();
  await expect(order(page, aliceOrder.number)).toHaveCount(0);
  const token = await tokenOf(request, shop, bob);
  expect((await readAs(request, shop, token, `storefront_my_orders?select=id&userId=eq.${alice.id}`)).body).toEqual([]);
  expect((await readAs(request, shop, token, `admin_orders?select=id&id=eq.${aliceOrder.id}`)).body).toEqual([]);
  const cancel = await rpcAs(request, shop, token, 'storefront_cancel_order', {
    p_command: { key: randomUUID(), initiator: bob.id, orderId: aliceOrder.id }
  });
  expect(cancel.status).toBeGreaterThanOrEqual(400);
  expect(cancel.body).toMatchObject({ code: 'ZA286' });
  expect((await serverOrders(request, alice)).map(item => item.status)).toEqual(['pending']);
});

test(
  '用户取消了订单、管理员在订单页删除它：用户不做任何操作，它从「我的订单」消失；服务端的订单、订单项与订单副本都被删除（AC#20）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 1);
    const [shopper] = shop.shoppers;
    const first = await putProduct(request, shop, '甲', 10);
    await signedIn(page, shop, shopper);
    const copy = await placed(page, shop, shopper, [first]);
    const shown = order(page, copy.number);
    await shown.getByTestId('order-cancel').click();
    await page.getByTestId('cancel-confirm').click();
    await expect(shown.getByTestId('order-status')).toHaveText(label('orders.status.cancelled'), period);
    await expect.poll(async () => (await serverOrders(request, shopper))[0]?.status, period).toBe('cancelled');
    await deleteOrder(request, shop, copy.id);
    await expect(shown).toHaveCount(0, period);
    await expect(page.getByTestId('orders-empty')).toHaveText(label('orders.empty'));
    expect(await serverOrders(request, shopper)).toEqual([]);
    const adminToken = await tokenOf(request, shop, shop.fixture.accounts.admin);
    expect((await readAs(request, shop, adminToken, `admin_orders?select=id&id=eq.${copy.id}`)).body).toEqual([]);
    expect((await readAs(request, shop, adminToken, `admin_order_items?select=id&orderId=eq.${copy.id}`)).body).toEqual(
      []
    );
  }
);
