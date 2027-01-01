import { expect, test } from '@playwright/test';
import { bilingual } from '../support/i18n.js';
import {
  autoSyncEvery,
  blockServer,
  catalogRow,
  changeProduct,
  deleteProduct,
  expectAccessible,
  expectNoSyncControls,
  filterCatalog,
  label,
  money,
  openShop,
  openStorefront,
  period,
  putProduct,
  shellCached
} from './support.js';

/**
 * ADMIN-US-283：用户端应用，不登录就能看公开商品，内容自动更新（AC#1～AC#7 的界面部分，AC#12 中英文各一遍）。
 * 商品经夹具写进部署的工作台主干（等同于一次合并的结果）；用户端的定时周期在用例构建里是 5 秒。
 */

test(
  '访客打开用户端：不要求登录，列出公开商品的名称、分类与售价，没有内部商品；页面与请求里没有成本价与工作台标识，没有推送、拉取、刷新入口（AC#1）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 129.5);
    const chair = await putProduct(request, shop, '椅子', 399);
    const secret = await putProduct(request, shop, '内部样品', 1, 'internal');
    // 发往 Supabase、公开配置与公开目录的请求（地址与请求体）和它们的响应体：读响应体是异步的，先记下取值的 Promise，断言之前一并等完
    const traffic: Promise<string>[] = [];
    const watched = (url: string) =>
      url.startsWith(shop.fixture.supabaseUrl) || /\/(collaboration|shop)-api\//.test(url);
    page.on('request', item => {
      if (watched(item.url())) traffic.push(Promise.resolve(`${item.url()}\n${item.postData() ?? ''}`));
    });
    page.on('response', response => {
      if (watched(response.url())) traffic.push(response.text().catch(() => ''));
    });
    await openStorefront(page);
    await expect(page.getByTestId('sign-in')).toBeVisible();
    await filterCatalog(page, shop);
    for (const product of [lamp, chair]) {
      const row = catalogRow(page, product);
      await expect(row.getByTestId('catalog-name')).toHaveText(product.name, period);
      await expect(row.getByTestId('catalog-category')).toHaveText(product.category);
      await expect(row.getByTestId('catalog-price')).toHaveText(money(product.price));
    }
    await expect(catalogRow(page, secret)).toHaveCount(0);
    await expectNoSyncControls(page);
    // 在线且正常时不显示任何同步状态
    await expect(page.getByTestId('status-offline')).toHaveCount(0);
    await expect(page.getByTestId('status-unreachable')).toHaveCount(0);
    const seen = (await Promise.all(traffic)).join('\n');
    expect(seen).toContain('/collaboration-api/config');
    expect(seen).toContain('/shop-api/catalog/manifest');
    expect(seen).not.toContain('"cost"');
    expect(seen).not.toContain(shop.fixture.workbench.teamId);
    expect(seen).not.toContain(secret.id);
    await expectAccessible(page);
  }
);

test('同步请求预算 · 访客首次打开与重载：首次取公开目录的共享快照，重载看版本清单，都不发批读（US-248）', async ({
  page,
  request
}) => {
  const shop = await openShop(request, 0);
  const lamp = await putProduct(request, shop, '预算', 6);
  // 定时同步调成 10 分钟：这一页只有打开时的那一轮
  await autoSyncEvery(page, 600);
  const calls: string[] = [];
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) calls.length = 0;
  });
  page.on('request', item => {
    // 公开目录的版本清单与共享快照经商城服务读（US-248）：记下来，与发给 Supabase 的 RPC 分开
    if (item.url().includes('/shop-api/catalog/'))
      calls.push(`catalog:${new URL(item.url()).pathname.split('/').at(-1)!}`);
    if (item.method() === 'POST' && item.url().includes('/rest/v1/rpc/')) calls.push(item.url().split('/').at(-1)!);
  });
  const settled = async () => {
    await expect.poll(() => page.evaluate(() => performance.getEntriesByName('storefront:end').length), period).toBe(1);
    await page.waitForLoadState('networkidle');
  };

  await openStorefront(page);
  await filterCatalog(page, shop);
  await expect(catalogRow(page, lamp)).toBeVisible(period);
  await settled();
  // 访客没有实时订阅，不做连接时的 RLS 自检；新建的访客库没有绑定的远端身份，读之前先问一次；
  // 首页按版本清单取共享快照，不发批读
  expect(calls.splice(0)).toEqual(['rx_server_protocol', 'rx_backend_id', 'catalog:manifest', 'catalog:snapshot']);

  await page.reload();
  await filterCatalog(page, shop);
  await expect(catalogRow(page, lamp)).toBeVisible(period);
  await settled();
  // 重载：访客库同步过、版本清单说本机已是最新，整页只有一次 RPC（协议探测）
  expect(calls).toEqual(['rx_server_protocol', 'catalog:manifest']);
});

test(
  '合并者改了一件公开商品的售价：访客不做任何操作，一个周期之内显示新售价（AC#2）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 100);
    await openStorefront(page);
    await filterCatalog(page, shop);
    await expect(catalogRow(page, lamp).getByTestId('catalog-price')).toHaveText(money(100), period);
    await changeProduct(request, shop, lamp, { price: 88.8 });
    await expect(catalogRow(page, lamp).getByTestId('catalog-price')).toHaveText(money(88.8), period);
  }
);

test(
  '一件公开商品改成内部、一件内部商品改成公开：一个周期之内前者消失、后者出现（AC#3）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const shown = await putProduct(request, shop, '台灯', 100);
    const hidden = await putProduct(request, shop, '椅子', 200, 'internal');
    await openStorefront(page);
    await filterCatalog(page, shop);
    await expect(catalogRow(page, shown)).toBeVisible(period);
    await expect(catalogRow(page, hidden)).toHaveCount(0);
    await changeProduct(request, shop, shown, { visibility: 'internal' });
    await changeProduct(request, shop, hidden, { visibility: 'public' });
    await expect(catalogRow(page, shown)).toHaveCount(0, period);
    await expect(catalogRow(page, hidden)).toBeVisible(period);
  }
);

test(
  '完成过一次同步之后断网重开：显示上次同步到的商品，写明离线与内容的时间，不显示出错（AC#4）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 66);
    await openStorefront(page);
    await filterCatalog(page, shop);
    await expect(catalogRow(page, lamp)).toBeVisible(period);
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await page.reload();
      await filterCatalog(page, shop);
      await expect(catalogRow(page, lamp).getByTestId('catalog-price')).toHaveText(money(66), period);
      const offline = page.getByTestId('status-offline');
      await expect(offline).toBeVisible();
      // 写明内容的时间：不是「离线」两个字本身
      await expect(offline).not.toHaveText(label('status.offlineNoContent'));
      await expect(page.getByTestId('catalog-error')).toHaveCount(0);
      await expect(page.getByTestId('status-unreachable')).toHaveCount(0);
      await expectAccessible(page);
    } finally {
      await page.context().setOffline(false);
    }
  }
);

test(
  '从没同步过的浏览器断网打开：显示首次打开需要联网的说明，不显示半截数据（AC#5）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 10);
    // 页面外壳能打开（离线外壳缓存好），但这台浏览器从没同步到过公开商品
    const restore = await blockServer(page, shop);
    await openStorefront(page);
    await shellCached(page);
    await page.context().setOffline(true);
    try {
      await page.reload();
      await expect(page.getByTestId('catalog-first-open')).toHaveText(label('catalog.firstOpenOffline'), period);
      await expect(page.getByTestId('catalog-row')).toHaveCount(0);
      await expect(catalogRow(page, lamp)).toHaveCount(0);
      await expectAccessible(page);
    } finally {
      await page.context().setOffline(false);
      await restore();
    }
  }
);

test(
  '离线期间甲改成内部、乙被删除：离线时仍列出两条并写明内容的时间；联网后两条都消失，再离线打开也不出现（AC#6）',
  bilingual,
  async ({ page, request }) => {
    const shop = await openShop(request, 0);
    const first = await putProduct(request, shop, '甲', 10);
    const second = await putProduct(request, shop, '乙', 20);
    await openStorefront(page);
    await filterCatalog(page, shop);
    await expect(catalogRow(page, first)).toBeVisible(period);
    await expect(catalogRow(page, second)).toBeVisible(period);
    await shellCached(page);
    const context = page.context();
    await context.setOffline(true);
    await changeProduct(request, shop, first, { visibility: 'internal' });
    await deleteProduct(request, shop, second);
    await page.reload();
    await filterCatalog(page, shop);
    await expect(catalogRow(page, first)).toBeVisible(period);
    await expect(catalogRow(page, second)).toBeVisible();
    await expect(page.getByTestId('status-offline')).toBeVisible();
    await context.setOffline(false);
    await expect(catalogRow(page, first)).toHaveCount(0, period);
    await expect(catalogRow(page, second)).toHaveCount(0, period);
    await expect(page.getByTestId('status-offline')).toHaveCount(0);
    await context.setOffline(true);
    try {
      await page.reload();
      await filterCatalog(page, shop);
      await expect(page.getByTestId('status-offline')).toBeVisible(period);
      await expect(catalogRow(page, first)).toHaveCount(0);
      await expect(catalogRow(page, second)).toHaveCount(0);
    } finally {
      await context.setOffline(false);
    }
  }
);

test(
  '服务端不可达：保留已有内容，写明暂时连不上、会自动重试，不弹阻断操作的错误；恢复之后提示消失、内容更新（AC#7）',
  bilingual,
  async ({ page, request }) => {
    test.setTimeout(120_000);
    const shop = await openShop(request, 0);
    const lamp = await putProduct(request, shop, '台灯', 50);
    await openStorefront(page);
    await filterCatalog(page, shop);
    await expect(catalogRow(page, lamp)).toBeVisible(period);
    const restore = await blockServer(page, shop);
    // 两个定时周期
    await page.waitForTimeout(11_000);
    await expect(page.getByTestId('status-unreachable')).toHaveText(label('status.unreachable'), period);
    await expect(catalogRow(page, lamp).getByTestId('catalog-price')).toHaveText(money(50));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expectAccessible(page);
    await changeProduct(request, shop, lamp, { price: 55 });
    await restore();
    await expect(page.getByTestId('status-unreachable')).toHaveCount(0, period);
    await expect(catalogRow(page, lamp).getByTestId('catalog-price')).toHaveText(money(55), period);
  }
);
