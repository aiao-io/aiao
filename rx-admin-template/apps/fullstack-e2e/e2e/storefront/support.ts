import type { Account } from '@aiao/rx-collaboration/testing/e2e';
import { fixtures, roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import AxeBuilder from '@axe-core/playwright';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { uiLanguage } from '../support/i18n.js';

/**
 * 用户端（ADMIN-US-283、285、286）用例的共用步骤。
 *
 * - 每个用例一组夹具：角色夹具的工作台设为栈上「部署的那一个」（商品只发布它的、用户下的订单落进它），另建几个不属于任何工作台的
 *   普通账号当用户；商品经夹具直接写进这个工作台的主干（等同于一次合并的结果），品名带本组夹具的后缀，与别的用例的商品分开。
 * - 用户端的自动同步在用例构建里是 5 秒一周期，「一个周期之内」按 {@link period} 等。
 * - 界面文案取用户端自己的中英文目录（{@link label}），按当前项目的语言。
 */

/** 等「一个定时周期之内」的上限：用例构建的周期是 5 秒，另留出拉取与渲染的时间。 */
export const period = { timeout: 20_000 };

/** 一组用户端夹具：部署的工作台、它的成员（编辑者处理订单）与几个普通用户。 */
export interface Shop {
  readonly fixture: RoleFixture;
  /** 不属于任何工作台的普通用户。 */
  readonly shoppers: Account[];
  /** 本组夹具的后缀：品名带上它，与别的用例的商品分开。 */
  readonly tag: string;
}

/** 一件商品（夹具写进主干的那一条）。 */
export interface Product {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly price: number;
}

/**
 * 开一组用户端夹具。
 *
 * @param request - 请求上下文
 * @param shoppers - 普通用户的个数
 */
export async function openShop(request: APIRequestContext, shoppers = 2): Promise<Shop> {
  const fixture = await roleFixture(request, shoppers, 'none', 'current', true);
  return { fixture, shoppers: fixture.extra, tag: fixture.workbench.name.slice(-8) };
}

async function fixtureGet(request: APIRequestContext, path: string, query: Record<string, string>): Promise<unknown> {
  const response = await request.get(`${fixtures}${path}?${new URLSearchParams(query).toString()}`, {
    timeout: 30_000
  });
  if (!response.ok()) throw new Error(`Fixture ${path} failed: ${response.status()}`);
  return response.json();
}

/**
 * 把一个账号的邮箱改成未验证或已验证（夹具 `/__email-confirmed`，只改本轮建的账号）：会话仍然有效，个人分区的读取授权随之收回或恢复
 * （授权函数只给邮箱已验证的账号读写个人分区）。
 *
 * @param request - 请求上下文
 * @param account - 账号
 * @param confirmed - 改成已验证
 */
export async function setEmailConfirmed(
  request: APIRequestContext,
  account: Account,
  confirmed: boolean
): Promise<void> {
  await fixtureGet(request, '/__email-confirmed', { userId: account.id, confirmed: confirmed ? '1' : '0' });
}

/**
 * 在部署的工作台主干上放一件商品（缺省公开）。
 *
 * @param request - 请求上下文
 * @param shop - 夹具
 * @param name - 品名（会带上本组夹具的后缀）
 * @param price - 售价
 * @param visibility - 可见范围
 */
export async function putProduct(
  request: APIRequestContext,
  shop: Shop,
  name: string,
  price: number,
  visibility: 'public' | 'internal' = 'public'
): Promise<Product> {
  const product = { id: randomUUID(), name: `${name}-${shop.tag}`, category: `分类-${shop.tag}`, price };
  await changeProduct(request, shop, product, { visibility });
  return product;
}

/**
 * 改一件商品：售价、可见范围（等同于一次合并的结果）。
 *
 * @returns 改过之后的商品
 */
export async function changeProduct(
  request: APIRequestContext,
  shop: Shop,
  product: Product,
  changes: { price?: number; visibility?: 'public' | 'internal' }
): Promise<Product> {
  const next = { ...product, price: changes.price ?? product.price };
  await fixtureGet(request, '/__storefront-product', {
    teamId: shop.fixture.workbench.teamId,
    appId: shop.fixture.workbench.appId,
    id: next.id,
    name: next.name,
    category: next.category,
    price: String(next.price),
    cost: '1',
    visibility: changes.visibility ?? 'public'
  });
  return next;
}

/** 从主干上删掉一件商品（等同于一次合并删除它）。 */
export async function deleteProduct(request: APIRequestContext, shop: Shop, product: Product): Promise<void> {
  await fixtureGet(request, '/__storefront-product', {
    teamId: shop.fixture.workbench.teamId,
    appId: shop.fixture.workbench.appId,
    id: product.id,
    remove: '1'
  });
}

/** 购物车与下单的上限（整个栈共用一份）。 */
export interface StorefrontLimits {
  readonly cartRows?: number;
  readonly cartQuantity?: number;
  readonly cartRate?: number;
  readonly pending?: number;
  readonly daily?: number;
}

/** 调整上限：没给的取默认值；不给参数即恢复默认。用例结束时一律恢复。 */
export async function setLimits(request: APIRequestContext, limits: StorefrontLimits = {}): Promise<void> {
  await fixtureGet(
    request,
    '/__storefront-limits',
    Object.fromEntries(Object.entries(limits).map(([name, value]) => [name, String(value)]))
  );
}

/** 服务端的一行购物车。 */
export interface ServerCartRow {
  readonly id: string;
  readonly productId: string;
  readonly quantity: number;
  readonly updatedBy: string;
  readonly bucket: string;
}

/** 某个账号在服务端的购物车行（按商品排序）。 */
export async function serverCart(request: APIRequestContext, account: Account): Promise<ServerCartRow[]> {
  return (await fixtureGet(request, '/__storefront-cart', { userId: account.id })) as ServerCartRow[];
}

/** 服务端的一张订单副本。 */
export interface ServerOrder {
  readonly id: string;
  readonly number: string;
  readonly amount: string;
  readonly status: string;
  readonly note: string | null;
  readonly items: { name: string; unitPrice: number; quantity: number }[];
  readonly bucket: string;
}

/** 某个账号在服务端的订单副本（按下单时间）。 */
export async function serverOrders(request: APIRequestContext, account: Account): Promise<ServerOrder[]> {
  return (await fixtureGet(request, '/__storefront-orders', { userId: account.id })) as ServerOrder[];
}

/**
 * 用户端自己注册的账号（ADMIN-US-285 AC#1）：这个邮箱还没有账号时 `id` 为 null；用户端的「发送验证码」建了账号之后，夹具把它登记进本轮
 * 清理、交回账号与一个新的验证码。
 *
 * @param request - 请求上下文
 * @param email - 一个 `new-` 开头的测试邮箱（{@link newEmail}）
 */
export async function storefrontAccount(
  request: APIRequestContext,
  email: string
): Promise<{ id: null } | (Account & { id: string })> {
  return (await fixtureGet(request, '/__storefront-account', { email })) as { id: null } | (Account & { id: string });
}

/** 一个还没有账号的邮箱（夹具只认 `new-` 开头的）。 */
export const newEmail = (): string => `new-${randomUUID()}@example.test`;

/** 同一个账号再登录一次要新的验证码。 */
export async function freshCode(request: APIRequestContext, account: Account): Promise<string> {
  const { otp } = (await fixtureGet(request, '/__otp', { email: account.email })) as { otp: string };
  return otp;
}

/** 以验证码向 Auth 换一个账号的访问令牌（绕过界面的请求用）。 */
export async function tokenOf(request: APIRequestContext, shop: Shop, account: Account): Promise<string> {
  const response = await request.post(`${shop.fixture.supabaseUrl}/auth/v1/verify`, {
    headers: { apikey: shop.fixture.supabaseKey, 'content-type': 'application/json' },
    data: { type: 'email', email: account.email, token: await freshCode(request, account) }
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** 以某个令牌（或只用公开密钥）调用一个数据库函数。 */
export async function rpcAs(
  request: APIRequestContext,
  shop: Shop,
  token: string | null,
  fn: string,
  args: Record<string, unknown>
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const response = await request.post(`${shop.fixture.supabaseUrl}/rest/v1/rpc/${fn}`, {
    headers: {
      apikey: shop.fixture.supabaseKey,
      authorization: `Bearer ${token ?? shop.fixture.supabaseKey}`,
      'content-type': 'application/json'
    },
    data: args
  });
  return { status: response.status(), body: (await response.json().catch(() => null)) as Record<string, unknown> };
}

/** 以某个令牌直接读一张表（PostgREST）。 */
export async function readAs(
  request: APIRequestContext,
  shop: Shop,
  token: string | null,
  path: string
): Promise<{ status: number; body: unknown }> {
  const response = await request.get(`${shop.fixture.supabaseUrl}/rest/v1/${path}`, {
    headers: { apikey: shop.fixture.supabaseKey, authorization: `Bearer ${token ?? shop.fixture.supabaseKey}` }
  });
  return { status: response.status(), body: await response.json().catch(() => null) };
}

/** 编辑者处理一张用户订单（管理端订单页的同一条命令）：确认、完成，可带处理备注。 */
export async function processOrder(
  request: APIRequestContext,
  shop: Shop,
  orderId: string,
  type: 'confirm' | 'complete',
  note?: string
): Promise<void> {
  const editor = shop.fixture.accounts.editor;
  const token = await tokenOf(request, shop, editor);
  const { status, body } = await rpcAs(request, shop, token, 'admin_order_command', {
    p_command: {
      key: randomUUID(),
      initiator: editor.id,
      teamId: shop.fixture.workbench.teamId,
      appId: shop.fixture.workbench.appId,
      type,
      orderId,
      ...(note === undefined ? {} : { note })
    }
  });
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body).toMatchObject({ status: 'applied' });
}

/**
 * 持有 manage 的管理员删除一张已取消的用户订单（管理端订单页的同一条命令，ADMIN-US-287 AC#15）：先以管理员的会话读这张订单的修订号。
 *
 * @param request - 请求上下文
 * @param shop - 夹具
 * @param orderId - 订单
 */
export async function deleteOrder(request: APIRequestContext, shop: Shop, orderId: string): Promise<void> {
  const admin = shop.fixture.accounts.admin;
  const token = await tokenOf(request, shop, admin);
  const read = await readAs(request, shop, token, `admin_orders?select=revision&id=eq.${orderId}`);
  expect(read.status).toBe(200);
  const [order] = read.body as { revision: number }[];
  expect(order, 'the admin reads the cancelled order').toBeDefined();
  const { status, body } = await rpcAs(request, shop, token, 'admin_order_command', {
    p_command: {
      key: randomUUID(),
      initiator: admin.id,
      teamId: shop.fixture.workbench.teamId,
      appId: shop.fixture.workbench.appId,
      type: 'delete',
      orderId,
      baseRevision: order.revision
    }
  });
  expect(status, JSON.stringify(body)).toBe(200);
  expect(body).toMatchObject({ status: 'applied' });
}

// ---------------------------------------------------------------- 文案

/** 用户端的中英文目录：运行时读源文件解析（用例目录归属协作包，静态导入用户端的源码会让协作包在项目图里依赖用户端）。 */
const catalogs = (() => {
  const source = readFileSync(
    fileURLToPath(new URL('../../../storefront/src/app/i18n/messages.ts', import.meta.url)),
    'utf8'
  );
  const parse = (name: string) => {
    const start = source.indexOf(`export const ${name}`);
    const open = source.indexOf('{', source.indexOf('=', start));
    const close = open + source.slice(open).search(/\n\}/);
    return new Map(
      [...source.slice(open + 1, close).matchAll(/'([\w.]+)':\s*'((?:[^'\\]|\\.)*)'/g)].map(
        ([, key, value]) => [key, value] as const
      )
    );
  };
  return { zh: parse('storefrontZhMessages'), en: parse('storefrontEnMessages') };
})();

/**
 * 用户端的一句文案，按当前项目的语言填好参数（ICU 的 `{n}` 与 `{count, plural, one {…} other {…}}`）。
 *
 * @param key - 词条键
 * @param params - 参数
 */
export function label(key: string, params: Record<string, string | number> = {}): string {
  const template = catalogs[uiLanguage()].get(key);
  if (template === undefined) throw new Error(`用户端没有词条：${key}`);
  return template
    .replace(/\{(\w+), plural, one \{([^}]*)\} other \{([^}]*)\}\}/g, (_, name: string, one: string, other: string) =>
      (Number(params[name]) === 1 ? one : other).replaceAll('#', String(params[name]))
    )
    .replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** 售价在页面上的写法：两位小数（中英文相同）。 */
export const money = (value: number): string => value.toFixed(2);

// ---------------------------------------------------------------- 页面

/** 商品区里某件商品的一行。 */
export const catalogRow = (page: Page, product: Product): Locator =>
  page.locator(`[data-testid="catalog-row"][data-product-id="${product.id}"]`);

/** 购物车里某件商品的一行。 */
export const cartLine = (page: Page, product: Product): Locator =>
  page.locator(`[data-testid="cart-line"][data-product-id="${product.id}"]`);

/** 「我的订单」里的订单。 */
export const orders = (page: Page): Locator => page.getByTestId('order');

/** 页面上的提示。 */
export const notices = (page: Page): Locator => page.getByTestId('notice-text');

/** 按名称筛选商品区（缩小到本组夹具的商品）。 */
export async function filterCatalog(page: Page, shop: Shop): Promise<void> {
  await page.getByTestId('catalog-filter').fill(shop.tag);
}

/**
 * 打开用户端，等页面出来（商品区不再是载入中）。
 *
 * @param page - 页面
 * @param url - 用户端的地址：缺省是当前项目的用户端端口；同源部署时是 `<源>/shop/`
 */
export async function openStorefront(page: Page, url = '/'): Promise<void> {
  await page.goto(url);
  await expect(page.getByTestId('brand')).toBeVisible();
  await expect(page.getByTestId('catalog-loading')).toHaveCount(0, period);
}

/**
 * 在用户端用邮箱验证码登录（登录框已经打开时直接填）：登录之后整页重新载入，顶栏出现这个账号的邮箱。
 *
 * @param page - 页面
 * @param request - 请求上下文（向夹具要新的验证码）
 * @param account - 账号
 */
export async function signIn(page: Page, request: APIRequestContext, account: Account): Promise<void> {
  const dialog = page.getByTestId('login-dialog');
  if (!(await dialog.isVisible())) await page.getByTestId('sign-in').click();
  await dialog.getByTestId('login-email').fill(account.email);
  await dialog.getByTestId('login-code').fill(await freshCode(request, account));
  await dialog.getByTestId('login-verify').click();
  await expect(page.getByTestId('account-email')).toContainText(account.email, { timeout: 30_000 });
}

/** 加入购物车（商品区里点这件商品的「加入购物车」），等购物车里出现它。 */
export async function addToCart(page: Page, product: Product): Promise<void> {
  await catalogRow(page, product).getByTestId('add-to-cart').click();
  await expect(cartLine(page, product)).toBeVisible();
}

/** 把购物车一行的数量改成 `quantity`（填数量框、失焦）。 */
export async function setQuantity(page: Page, product: Product, quantity: number): Promise<void> {
  const input = cartLine(page, product).getByTestId('cart-quantity');
  await input.fill(String(quantity));
  await input.blur();
  await expect(input).toHaveValue(String(quantity));
}

/** 结算并确认。 */
export async function checkout(page: Page): Promise<void> {
  await page.getByTestId('checkout').click();
  await page.getByTestId('checkout-confirm').click();
}

/**
 * 等这一页正在进行的一轮自动同步结束：一轮进行时结算入口停用（用户端的 `store.sync().running`），所以要求购物车里有可结算的商品。
 *
 * @remarks
 * 服务端有了购物车的改动时，推送的那一轮可能还在收尾：写回本机的推送状态还要再请求服务端。这时暂停自动同步（{@link pauseSync}）
 * 或断网会打断收尾，本机留下没推上去的记录，随后的结算按「购物车还有没推上去的改动」不提交、留在待提交队列。暂停之前先等这一轮结束。
 *
 * @param page - 页面
 */
export async function syncRoundSettled(page: Page): Promise<void> {
  await expect(page.getByTestId('checkout')).toBeEnabled(period);
}

/** 等服务端的购物车与期望一致（商品 → 数量）。 */
export async function expectServerCart(
  request: APIRequestContext,
  account: Account,
  expected: Record<string, number>
): Promise<void> {
  await expect
    .poll(
      async () => Object.fromEntries((await serverCart(request, account)).map(row => [row.productId, row.quantity])),
      period
    )
    .toEqual(expected);
}

/** 等离线外壳缓存好本页（外壳文档在用户端自己的缓存里）。 */
export async function shellCached(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async () => {
          const names = (await caches.keys()).filter(name => name.startsWith('storefront-shell-v1:'));
          if (!names.length) return false;
          const cache = await caches.open(names.at(-1)!);
          return (await cache.match(new URL('./', document.baseURI).href)) !== undefined;
        }),
      { timeout: 30_000 }
    )
    .toBe(true);
}

/**
 * 暂停这一页的自动同步：拦下发往 Supabase 的 REST 请求（日志同步的拉取、推送与快照），下单、取消与取购物车密钥照常放行。
 *
 * @returns 恢复自动同步
 */
export async function pauseSync(page: Page, shop: Shop): Promise<() => Promise<void>> {
  const commands = /\/rest\/v1\/rpc\/storefront_(place_order|cancel_order|cart_key)$/;
  const handler = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    if (commands.test(new URL(route.request().url()).pathname)) await route.continue();
    else await route.abort('internetdisconnected');
  };
  const pattern = `${shop.fixture.supabaseUrl}/rest/v1/**`;
  await page.route(pattern, handler);
  return () => page.unroute(pattern, handler);
}

/**
 * 把这一页的定时自动同步换成 `seconds` 秒一周期（用例构建的开关：用户端 `src/e2e-fixture/app-config.ts` 的
 * `E2E_SYNC_INTERVAL_KEY`，页面载入时读一次）。在这一页每次载入之前写进 localStorage，登录之后整页重新载入也照旧；要在打开用户端之前调用。
 *
 * @param page - 还没打开用户端的页面
 * @param seconds - 周期（秒，正整数）
 */
export async function autoSyncEvery(page: Page, seconds: number): Promise<void> {
  await page.addInitScript(
    value => localStorage.setItem('storefront-e2e.sync-interval-seconds', value),
    String(seconds)
  );
}

/**
 * 让服务端对这一页不可达：Supabase 的全部请求失败，协作服务上公开目录的版本清单与共享快照（US-248）也失败。
 *
 * @remarks
 * 访客库同步过之后先看版本清单，清单说本机已是最新就不碰 Supabase；只挡 Supabase 时访客那一轮照样成功，模拟不出服务端不可达。
 *
 * @returns 恢复
 */
export async function blockServer(page: Page, shop: Shop): Promise<() => Promise<void>> {
  const patterns = [`${shop.fixture.supabaseUrl}/**`, '**/collaboration-api/catalog/**'];
  const handler = (route: Parameters<Parameters<Page['route']>[1]>[0]) => route.abort('connectionrefused');
  for (const pattern of patterns) await page.route(pattern, handler);
  return async () => {
    for (const pattern of patterns) await page.unroute(pattern, handler);
  };
}

/**
 * 无障碍检查（ADMIN-US-283 AC#12、ADMIN-US-285 AC#16、ADMIN-US-286 AC#19）：整页没有 axe 报出的问题，中英文两个项目各查一遍。
 *
 * @param page - 停在要查的那个状态上的页面（打开的对话框、提示、离线的状态行等）
 */
export async function expectAccessible(page: Page): Promise<void> {
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
}

/** 页面上没有推送、拉取、刷新这类入口（契约 C14「用户端」）。 */
export async function expectNoSyncControls(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: /推送|拉取|刷新|同步|\bpush\b|\bpull\b|refresh|sync/i })).toHaveCount(
    0
  );
}
