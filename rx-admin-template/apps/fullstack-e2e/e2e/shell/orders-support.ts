import { fixtures, requireSingleWorker, type Permission, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, type APIRequestContext, type Browser, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expectActionIcon } from '../app/app-support.js';
import {
  accountContext,
  act,
  branchChip,
  enterWorkbench,
  firstOpenOnNewDevice,
  freshOtp,
  rest,
  rows,
  rpc,
  scope,
  showMainMenu,
  t
} from '../support/index.js';

/**
 * 订单页（ADMIN-US-284、ADMIN-US-287）三端用例共用的步骤：`orders.spec.ts`、`orders-management.spec.ts` 与 `orders.a11y.spec.ts` 都从这里取。
 * 订单页使用三端 EntityList，订单操作由协作包提供；订单只经服务端的订单命令 `admin_order_command()` 写入，
 * 服务端的订单与日志以页面里的会话经 PostgREST 读（读按工作台分区）。
 */

/** 夹具写入的一张用户订单（ADMIN-US-287）。 */
export interface CustomerOrderFixture {
  id: string;
  number: string;
  amount: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  note?: string;
  /** 下单人：一个真实账号（角色夹具的 `extra`，不是工作台成员） */
  customerId: string;
  /** 下单人的脱敏邮箱 */
  customerEmail: string;
  items: { id: string; name: string; unitPrice: number; quantity: number }[];
}

/**
 * 以服务端身份写入用户下的订单（`/__customer-orders`，ADMIN-US-287 的夹具）：管理端的订单命令不接受来源与下单人，用户端的下单命令归
 * ADMIN-US-286，用例借它造出带下单人的订单。只有本机隔离栈提供。
 */
export async function customerOrders(
  request: APIRequestContext,
  workbench: RoleFixture['workbench'],
  orders: readonly CustomerOrderFixture[]
): Promise<void> {
  const query = new URLSearchParams({
    teamId: workbench.teamId,
    appId: workbench.appId,
    orders: JSON.stringify(orders)
  });
  const response = await request.get(`${fixtures}/__customer-orders?${query.toString()}`, { timeout: 60_000 });
  expect(response.ok(), `Customer orders: ${response.status()} ${await response.text()}`).toBe(true);
}

/** 订单命令的上限（ADMIN-US-284 AC#23）：一张订单至多几条订单项、单行数量的上限。 */
interface OrderLimits {
  items?: number;
  quantity?: number;
}

/**
 * 调整订单命令的上限（`/__order-limits`，ADMIN-US-284 AC#23 的夹具）：没给的一项取默认值，不给参数即恢复默认（一张订单至多 20 条订单项、
 * 单行数量至多 999）。整个栈共用一份，调低的用例带 `exclusive` 标签、在 `finally` 里恢复默认。只有本机隔离栈提供。
 */
export async function orderLimits(request: APIRequestContext, limits: OrderLimits = {}): Promise<void> {
  requireSingleWorker('Changing the order limits');
  const query = new URLSearchParams(
    Object.entries(limits).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]]))
  );
  const response = await request.get(`${fixtures}/__order-limits?${query.toString()}`, { timeout: 60_000 });
  expect(response.ok(), `Order limits: ${response.status()} ${await response.text()}`).toBe(true);
}

export const ordersPage = (page: Page) => page.getByTestId('orders-page');

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 标准列表操作取可访问名称，断言直接读取 VTable 展示的单元格。 */
export const newOrderButton = (page: Page) =>
  page.getByTestId('orders-grid').getByRole('button', { name: t('+ 新增'), exact: true });
export const historyButton = (page: Page, action: '撤销' | '重做') =>
  page.getByTestId('orders-grid').getByRole('button', { name: new RegExp(`^${t(action)} `) });

export async function orderGrid(page: Page) {
  return page
    .getByTestId('orders-grid')
    .locator('canvas')
    .first()
    .evaluate(element => {
      interface OrderTable {
        records: { id: string; number: string }[];
        colCount: number;
        getHeaderField(col: number, row: number): string;
        getCellValue(col: number, row: number): unknown;
      }
      const table = (element as unknown as { __vtable__: OrderTable }).__vtable__;
      const fields = Array.from({ length: table.colCount }, (_, i) => table.getHeaderField(i, 0));
      return table.records.map((record, index) => ({
        id: record.id,
        number: record.number,
        index: index + 1,
        cells: Object.fromEntries(
          fields.map((key, col) => [key, String(table.getCellValue(col, index + 1) ?? '')])
        ) as Record<string, string>
      }));
    });
}

export async function row(page: Page, number: string) {
  return (await orderGrid(page)).find(record => record.number === number);
}

export async function cell(page: Page, number: string, field: string) {
  return (await row(page, number))?.cells[field];
}

/** 计数元素上的 `data-count`。 */
export const count = (page: Page, testid: string) => page.getByTestId(testid).getAttribute('data-count');

/** 被拒清单里的一项。 */
export const rejectedItems = (page: Page) => page.getByTestId('orders-rejected-item');

/** 经侧栏「订单」进入订单页，等订单库打开。 */
export async function openOrders(page: Page) {
  await enterWorkbench(page);
  await showMainMenu(page);
  await page.getByTestId('space-orders').click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(ordersPage(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('orders-loading')).toHaveCount(0, { timeout: 30_000 });
}

/** 新建一张订单（表单）：订单号、金额与订单项（品名、单价、数量）。 */
export async function createOrder(
  page: Page,
  number: string,
  amount: number,
  items: readonly (readonly [string, number, number])[]
) {
  await newOrderButton(page).click();
  const form = page.getByTestId('orders-form');
  await expect(form).toBeVisible();
  await form.getByTestId('orders-form-number').fill(number);
  await form.getByTestId('orders-form-amount').fill(String(amount));
  for (const [index, [name, price, quantity]] of items.entries()) {
    await form.getByTestId('orders-form-item-add').click();
    await form.getByTestId('orders-form-item-name').nth(index).fill(name);
    await form.getByTestId('orders-form-item-price').nth(index).fill(String(price));
    await form.getByTestId('orders-form-item-quantity').nth(index).fill(String(quantity));
  }
  await form.getByTestId('orders-form-save').click();
  await expect(form).toHaveCount(0);
  await expect.poll(() => cell(page, number, 'marker')).toBe(t('未推送，只在此设备'));
}

/** 通过标准列表的查看图标打开订单详情。 */
export async function openDetail(page: Page, number: string) {
  await expect.poll(() => row(page, number)).toBeDefined();
  const target = (await row(page, number))!;
  const icon = await expectActionIcon(page, 'view-action', target.index);
  expect(icon.recordId).toBe(target.id);
  await page.mouse.click(icon.x, icon.y);
  await expect(page.getByTestId('orders-detail')).toContainText(number);
}

/** 改一张成员建的订单：金额、某几条订单项的数量、移除某几条订单项（按品名）。 */
export interface OrderEdit {
  amount?: number;
  quantities?: Record<string, number>;
  remove?: readonly string[];
}

/** 打开详情点「修改订单」，按 `edit` 改完保存：记下一个改单操作。 */
export async function editOrder(page: Page, number: string, edit: OrderEdit) {
  await openDetail(page, number);
  await page.getByTestId('orders-edit').click();
  const form = page.getByTestId('orders-form');
  await expect(form).toBeVisible();
  if (edit.amount !== undefined) await form.getByTestId('orders-form-amount').fill(String(edit.amount));
  const names = await form
    .getByTestId('orders-form-item-name')
    .evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
  for (const [name, quantity] of Object.entries(edit.quantities ?? {})) {
    expect(names).toContain(name);
    await form.getByTestId('orders-form-item-quantity').nth(names.indexOf(name)).fill(String(quantity));
  }
  // 从后往前移除：前面几行的位置不随之变化
  const removed = (edit.remove ?? []).map(name => names.indexOf(name)).sort((a, b) => b - a);
  expect(removed).not.toContain(-1);
  for (const index of removed) await form.getByTestId('orders-form-item-remove').nth(index).click();
  await form.getByTestId('orders-form-save').click();
  await expect(form).toHaveCount(0);
  await expect.poll(() => cell(page, number, 'marker')).toBe(t('未推送，只在此设备'));
}

/** 一次推送的汇总里的三个数。 */
export interface PushSummary {
  applied: number;
  rejected: number;
  unconfirmed: number;
}

/** {@link pushOrders} 的选项。 */
export interface PushOptions {
  /**
   * 推送之后「推送订单」恢复可用（默认 true）。推送途中被降为只读成员的场景（ADMIN-US-284 AC#20）推送之后页面重读授权、推送停用：
   * 传 false，改等「拉取订单」恢复可用（推送与拉取互斥，推送进行中两个入口都停用）判定这次推送结束，再核对推送停用。
   */
  readonly expectPushEnabledAfter?: boolean;
}

/** 点「推送订单」，等这次推送结束（入口恢复可用），交回汇总里的三个数。 */
export async function pushOrders(page: Page, options: PushOptions = {}): Promise<PushSummary> {
  await page.getByTestId('orders-push').click();
  const summary = page.getByTestId('orders-summary');
  await expect(summary).toBeVisible({ timeout: 30_000 });
  if (options.expectPushEnabledAfter === false) {
    await expect(page.getByTestId('orders-pull')).toBeEnabled({ timeout: 30_000 });
    await expect(page.getByTestId('orders-push')).toBeDisabled();
  } else await expect(page.getByTestId('orders-push')).toBeEnabled({ timeout: 30_000 });
  return {
    applied: Number(await summary.getAttribute('data-applied')),
    rejected: Number(await summary.getAttribute('data-rejected')),
    unconfirmed: Number(await summary.getAttribute('data-unconfirmed'))
  };
}

/** 点「拉取订单」，等拉取结束（入口恢复可用、没有失败说明）。 */
export async function pullOrders(page: Page) {
  await page.getByTestId('orders-pull').click();
  await expect(page.getByTestId('orders-pull')).toBeEnabled({ timeout: 30_000 });
  await expect(page.getByTestId('orders-failure')).toHaveCount(0);
}

/** 服务端的一张订单（以页面里的会话经 REST 读）。 */
export interface ServerOrder {
  id: string;
  number: string;
  amount: number;
  revision: number;
  status: string;
  note: string | null;
  source: string;
  createdBy: string;
  updatedBy: string;
  placedAt: string;
}

/** 服务端的订单（按订单号，读按工作台分区）。 */
export async function serverOrders(page: Page, fixture: RoleFixture, number: string): Promise<ServerOrder[]> {
  const response = await rest(
    page,
    fixture,
    `admin_orders?select=id,number,amount,revision,status,note,source,"createdBy","updatedBy","placedAt"&number=eq.${encodeURIComponent(number)}`
  );
  expect(response.status).toBe(200);
  return response.body as ServerOrder[];
}

/** 服务端的一条订单项。 */
export interface ServerItem {
  id: string;
  name: string;
  unitPrice: number;
  quantity: number;
}

/** 按码位比较两个字符串：与 `Array.prototype.sort()` 的默认顺序相同，不随运行环境的语言区域变化。 */
export const byCodePoint = (a: string, b: string): number => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

/** 服务端某张订单的订单项（按品名的码位排序，排序在这里做，不依赖库的排序规则）。 */
export async function serverItems(page: Page, fixture: RoleFixture, orderId: string): Promise<ServerItem[]> {
  const response = await rest(
    page,
    fixture,
    `admin_order_items?select=id,name,"unitPrice",quantity&"orderId"=eq.${orderId}`
  );
  expect(response.status).toBe(200);
  return (response.body as ServerItem[]).sort((a, b) => byCodePoint(a.name, b.name));
}

/**
 * 以页面里的会话绕过界面直接调用订单命令：补上幂等键、发起人与工作台。交回 PostgREST 的状态码与正文（回执或错误）。
 * @param initiator - 命令写的发起人（不一定是会话的账号：换号的负例写别人）
 */
export async function orderCommand(
  page: Page,
  fixture: RoleFixture,
  initiator: string,
  command: Record<string, unknown>
) {
  return rpc(page, fixture, 'admin_order_command', {
    p_command: {
      key: randomUUID(),
      initiator,
      teamId: fixture.workbench.teamId,
      appId: fixture.workbench.appId,
      ...command
    }
  });
}

/** 服务端日志（`rx_change`）里某条订单或订单项的行的类型，按写入顺序：经平台的分区拉取函数读，读按工作台分区。 */
export async function orderLog(
  page: Page,
  fixture: RoleFixture,
  entity: 'AdminOrder' | 'AdminOrderItem',
  entityId: string
): Promise<string[]> {
  const response = await rpc(page, fixture, 'rx_pull_bucket_changes', {
    p_since_id: 0,
    p_limit: 1000,
    p_namespace: 'public',
    p_entity: entity,
    p_bucket: `team:${fixture.workbench.teamId}:app:${fixture.workbench.appId}`
  });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return (response.body as { entityId: string; type: string }[])
    .filter(change => change.entityId === entityId)
    .map(change => change.type);
}

/** 订单列表此刻的样子（排好序，便于比对前后是否相同）：每行是订单号、状态、来源、本机标记与合计。 */
export async function orderRows(page: Page): Promise<string[]> {
  return (await orderGrid(page))
    .map(({ number, cells }) => [number, cells['status'], cells['source'], cells['marker'], cells['amount']].join(' '))
    .sort();
}

/** 详情里的订单项：每条是品名、单价、数量与小计的文字。 */
export async function detailItems(page: Page): Promise<string[][]> {
  const items = await page
    .getByTestId('orders-detail-item')
    .evaluateAll(nodes =>
      nodes.map(node => [...(node as HTMLTableRowElement).cells].map(item => item.textContent?.trim() ?? ''))
    );
  return items.sort((a, b) => byCodePoint(a[0]!, b[0]!));
}

/** 订单页按界面语言写出的下单时间（与页面同一个格式：日期中等长度、时间短格式）。 */
export async function placedText(page: Page, at: string): Promise<string> {
  return page.evaluate(
    value =>
      new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      }).format(new Date(value)),
    at
  );
}

/** 以一个角色另开一个浏览器上下文（取新的验证码登录）并进入订单页。 */
export async function asRole(
  browser: Browser,
  baseURL: string | undefined,
  request: APIRequestContext,
  account: RoleFixture['accounts']['admin']
) {
  const session = await accountContext(browser, baseURL, await freshOtp(request, account));
  await openOrders(session.page);
  return session;
}

/**
 * 以管理员页面里的会话调整一名成员的权限（`member` 命令，带当前的成员代次）；页面要在工作台里。
 * @param active - false 即把他移出工作台（停用成员关系，ADMIN-US-284 AC#11）
 */
export async function setPermissions(
  admin: Page,
  fixture: RoleFixture,
  userId: string,
  permissions: readonly (Permission | string)[],
  active = true
) {
  const [membership] = await rows<{ generation: number }>(
    admin,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${userId}&select=generation`
  );
  await act(admin, fixture.workbench, {
    type: 'member',
    userId,
    permissions,
    active,
    expectedGeneration: membership!.generation
  });
}

/** 服务端此刻的一张订单：订单本身、订单项，以及它们在日志里的行（按写入顺序的类型）。 */
export interface ServerOrderSnapshot {
  order: ServerOrder;
  items: ServerItem[];
  log: string[];
  itemLogs: string[][];
}

/**
 * 服务端此刻的这几张订单（按订单号，读按工作台分区）：订单、订单项与它们的日志。前后两次相等即服务端的订单、订单项都没变、日志没有新行。
 * 服务端没有的订单号对应空数组。
 */
export async function serverSnapshot(
  page: Page,
  fixture: RoleFixture,
  numbers: readonly string[]
): Promise<ServerOrderSnapshot[][]> {
  const snapshot: ServerOrderSnapshot[][] = [];
  for (const number of numbers) {
    const orders: ServerOrderSnapshot[] = [];
    for (const order of await serverOrders(page, fixture, number)) {
      const items = await serverItems(page, fixture, order.id);
      const itemLogs: string[][] = [];
      for (const item of items) itemLogs.push(await orderLog(page, fixture, 'AdminOrderItem', item.id));
      orders.push({ order, items, log: await orderLog(page, fixture, 'AdminOrder', order.id), itemLogs });
    }
    snapshot.push(orders);
  }
  return snapshot;
}

/**
 * 以验证码向 Auth 换一个账号的访问令牌（不经界面、不动任何页面的会话）：签出新的验证码再验证，得到这个账号一份新会话的访问令牌。
 * 换号夹具（{@link swapTokenInFlight}）用它拿到另一个账号的真实令牌。
 */
export async function accessToken(
  request: APIRequestContext,
  fixture: RoleFixture,
  account: RoleFixture['accounts']['admin']
): Promise<string> {
  const { otp } = await freshOtp(request, account);
  const response = await request.post(`${fixture.supabaseUrl}/auth/v1/verify`, {
    headers: { apikey: fixture.supabaseKey, 'content-type': 'application/json' },
    data: { type: 'email', email: account.email, token: otp }
  });
  expect(response.ok(), await response.text()).toBe(true);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** 订单命令的请求（拦截用）。 */
const orderCommandRoute = '**/rest/v1/rpc/admin_order_command';

/** 换号夹具经手的一次订单命令：幂等键与类型，交给服务端之后的状态码与错误详情（因网络失败没到服务端时都是 null）。 */
export interface SwappedCommand {
  key: string;
  type: string;
  status: number | null;
  details: string | null;
}

/**
 * 换号夹具（ADMIN-US-284 AC#17）：本页接下来发出的订单命令换上 `token`（另一个账号的真实访问令牌）再交给服务端，交回服务端的原样响应。
 * 另一个标签页退出并以别的账号登录之后，本页的请求带着的就是那个账号的令牌，服务端看到的与这里相同；不在同一个浏览器上下文里真的换号，
 * 是因为本页会随即被带到登录页、换号之后整页重新载入（三端根组件的换号跟随），推送的结局就看不到了。
 *
 * @param failFirst - 第一次请求先因网络失败没到服务端（`internetdisconnected`）：订单簿等一会儿以同一个幂等键自动重试，重试才带着新令牌
 *   到服务端，即「等自动重试期间换了号」
 * @returns 经手的请求（按发出顺序）与撤销拦截的函数
 */
export async function swapTokenInFlight(page: Page, token: string, failFirst = false) {
  const seen: SwappedCommand[] = [];
  const handler = async (route: Route) => {
    const request = route.request();
    const { p_command: command } = request.postDataJSON() as { p_command: { key: string; type: string } };
    if (failFirst && seen.length === 0) {
      seen.push({ key: command.key, type: command.type, status: null, details: null });
      await route.abort('internetdisconnected');
      return;
    }
    // 伪首部（HTTP/2 的 `:method` 等）不是可以重发的请求头
    const headers = Object.fromEntries(
      Object.entries(await request.allHeaders()).filter(([name]) => !name.startsWith(':'))
    );
    const response = await route.fetch({ headers: { ...headers, authorization: `Bearer ${token}` } });
    // 正文不是 JSON（网关的错误页）时照样原样交回，详情记为 null，由用例的断言报出
    const body = (await response.json().catch(() => ({}))) as { details?: string };
    seen.push({ key: command.key, type: command.type, status: response.status(), details: body.details ?? null });
    await route.fulfill({ response });
  };
  await page.route(orderCommandRoute, handler);
  return { seen, release: () => page.unroute(orderCommandRoute, handler) };
}

/** 本页会话刷新前后的访问令牌，与刷新后的到期时间（秒）。 */
export interface RefreshedSession {
  before: string;
  after: string;
  expiresAt: number;
}

/**
 * 只刷新本页账号的令牌（同一个账号，ADMIN-US-284 AC#17 的第三个场景）：照 supabase-js 在另一个标签页刷新令牌的做法——以共享存储里的
 * 刷新令牌向 Auth 换一份新会话，写回会话存储，再在与存储键同名的广播频道上通知 `TOKEN_REFRESHED`，本页随之确认这份新会话。
 */
export async function refreshSessionInPage(page: Page, fixture: RoleFixture): Promise<RefreshedSession> {
  return page.evaluate(
    async ({ url, key }) => {
      const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
      if (!storage) throw new Error('Missing authenticated test session');
      const current = JSON.parse(localStorage.getItem(storage)!) as { access_token: string; refresh_token: string };
      const response = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: current.refresh_token })
      });
      if (!response.ok) throw new Error(`Token refresh failed: ${response.status} ${await response.text()}`);
      const refreshed = (await response.json()) as { access_token: string; expires_in: number; expires_at?: number };
      const session = {
        ...refreshed,
        expires_at: refreshed.expires_at ?? Math.round(Date.now() / 1000) + refreshed.expires_in
      };
      localStorage.setItem(storage, JSON.stringify(session));
      const channel = new BroadcastChannel(storage);
      channel.postMessage({ event: 'TOKEN_REFRESHED', session });
      setTimeout(() => channel.close(), 1000);
      return { before: current.access_token, after: session.access_token, expiresAt: session.expires_at };
    },
    { url: fixture.supabaseUrl, key: fixture.supabaseKey }
  );
}

/** 平台会话层本机记下的身份的到期时间（毫秒）：本页确认了一份新会话之后随之更新。 */
export async function identityExpiry(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const key = Object.keys(localStorage).find(
      item => item.startsWith('admin-collaboration-session:') && item.endsWith(':identity')
    );
    const record = key ? localStorage.getItem(key) : null;
    return record ? (JSON.parse(record) as { expiresAt: number }).expiresAt : null;
  });
}

/** 芯片下拉里的「主干」那一项。 */
export const trunkItem = (page: Page) =>
  page
    .getByTestId('branch-menu')
    .getByTestId('branch-menu-item')
    .filter({ hasText: new RegExp(`^${escape(t('主干'))}$`) });

/** 经芯片下拉切回主干，等芯片显示主干。 */
export async function openTrunk(page: Page) {
  await branchChip(page).click();
  await trunkItem(page).click();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk', firstOpenOnNewDevice);
}

/** 切换分支被未保存的输入拦下时的说明。 */
export const unsavedNotice = (page: Page) =>
  page.getByText(t('先在编辑界面里保存或取消未保存的输入'), { exact: true }).first();
