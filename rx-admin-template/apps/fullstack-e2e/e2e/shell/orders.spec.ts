import { exclusive, roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  accountMenu,
  bilingual,
  checkUpdates,
  createRecord,
  createTask,
  enterWorkbench,
  entityTab,
  expectInviteState,
  expectUnpushed,
  expireIdentity,
  failGrants,
  freshOtp,
  issueInvitation,
  login,
  logout,
  openView,
  syncGroup,
  t
} from '../support/index.js';
import {
  accessToken,
  asRole,
  byCodePoint,
  cell,
  count,
  createOrder,
  customerOrders,
  detailItems,
  editOrder,
  historyButton,
  identityExpiry,
  newOrderButton,
  openDetail,
  openOrders,
  orderCommand,
  orderLimits,
  orderLog,
  ordersPage,
  pullOrders,
  pushOrders,
  refreshSessionInPage,
  rejectedItems,
  row,
  serverItems,
  serverOrders,
  serverSnapshot,
  setPermissions,
  swapTokenInFlight
} from './orders-support.js';

/**
 * 订单服务端优先（ADMIN-US-284）的三端用例：三个 Playwright 项目跑同一份文件，文案与 testid 相同；带 `@bilingual` 的在英文项目里再跑一遍
 * （AC#16）。订单页是登记进工作台的自定义页面（`/orders`，侧栏「协作」组的 `space-orders`），内容是协作包的 `mountOrderPage()`；订单库与
 * 工作台副本分开，订单只经服务端的订单命令 `admin_order_command()` 写入。管理端的订单管理（ADMIN-US-287）在 `orders-management.spec.ts`，
 * 订单页的无障碍检查在 `orders.a11y.spec.ts`。
 *
 * 用到本机隔离栈才有的夹具路由（`/__customer-orders`、`/__order-limits`）的用例带 `@local-fixture`。
 *
 * 覆盖 AC#1～AC#13、AC#17～AC#20、AC#23 的界面部分（AC#3、AC#5、AC#10 的绕过界面部分以真实账号直接请求）。
 */

const savedToast = (page: Page) =>
  page.locator('ui-toast-region[data-side="top"][data-align="end"] ui-toast').filter({
    hasText: t('订单修改已保存到本机，推送后生效')
  });
const stopped = (page: Page) => page.getByTestId('orders-summary').getAttribute('data-stopped');

/** 给这一页做个记号：页面重新载入之后记号就没了（核对「不刷新页面」）。 */
const markPage = (page: Page) => page.evaluate(() => void Object.assign(window, { __ordersPageMark: true }));
/** 这一页还带着 {@link markPage} 的记号（没有重新载入过）。 */
const pageMarked = (page: Page) =>
  page.evaluate(() => (window as unknown as { __ordersPageMark?: boolean }).__ordersPageMark === true);
/**
 * 从现在起盯住订单库有没有关过：锁定说明（`orders-locked`）或载入中（`orders-loading`）只要出现过一次就记下。订单库一直开着时两者都不会
 * 出现；关掉再重开（哪怕很快）必定先经过其中一个，事后只查一次最终状态看不出来。
 */
const watchBookClosing = (page: Page) =>
  page.evaluate(() => {
    const flag = window as unknown as { __ordersBookClosed?: boolean };
    const closing = '[data-testid="orders-locked"],[data-testid="orders-loading"]';
    flag.__ordersBookClosed = document.querySelector(closing) !== null;
    new MutationObserver(() => {
      if (document.querySelector(closing)) flag.__ordersBookClosed = true;
    }).observe(document.body, { childList: true, subtree: true });
  });
/** {@link watchBookClosing} 之后锁定说明或载入中出现过（订单库关过）。 */
const bookClosed = (page: Page) =>
  page.evaluate(() => (window as unknown as { __ordersBookClosed?: boolean }).__ordersBookClosed === true);

test(
  '新建带两条订单项的订单：推送之前标为未推送、只在此设备，顶栏的 ↑N 与 ↓N、「我的修改」页与分支芯片不计订单，推送入口旁写明直接生效；推送之后由建单命令写入、记在发起人名下（ADMIN-US-284 AC#1、AC#13）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.admin));
    await openOrders(page);
    const toolbar = page.getByTestId('orders-grid').locator('[data-entity-list-toolbar]');
    const statusBar = page.getByTestId('admin-status-bar-end');
    await expect(toolbar.getByTestId('orders-push')).toBeVisible();
    await expect(toolbar.getByTestId('orders-pull')).toBeVisible();
    await expect(statusBar.getByTestId('orders-pending-customers')).toBeVisible();
    await expect(statusBar.getByTestId('orders-unpushed')).toBeVisible();
    await expect(page.getByTestId('orders-page').locator('footer')).toHaveCount(0);
    await expect(page.getByTestId('orders-direct-hint')).toHaveText(t('直接生效，不经变更请求'));
    const number = `A-${randomUUID().slice(0, 8)}`;
    await createOrder(page, number, 30, [
      ['甲', 10, 1],
      ['乙', 10, 2]
    ]);
    await expect(savedToast(page)).toBeVisible();
    await expect(page.getByTestId('orders-unpushed-hint')).toHaveCount(0);
    await expect.poll(() => cell(page, number, 'marker')).toBe(t('未推送，只在此设备'));
    expect(await count(page, 'orders-unpushed')).toBe('1');
    // 订单不计入顶栏的 ↑N 与 ↓N、分支芯片（订单库与工作台副本是两个库）
    await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveCount(0);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
    await expectUnpushed(page, 0);
    // 「我的修改」页不列订单，侧栏入口上没有未推送数
    await openView(page, '我的修改');
    await expect(statusBar.getByTestId('orders-unpushed')).toHaveCount(0);
    await expect(page.getByTestId('my-changes')).toBeVisible();
    await expect(page.getByTestId('my-changes').locator('[data-loading]')).toHaveCount(0);
    await expect(page.getByTestId('my-changes').getByTestId('my-changes-row')).toHaveCount(0);
    await expect(page.getByTestId('space-my-changes').first().getByTestId('my-changes-nav-count')).toHaveCount(0);
    await expect(page.getByTestId('my-changes')).not.toContainText(number);
    await openOrders(page);
    expect(await count(page, 'orders-unpushed')).toBe('1');
    expect(await serverOrders(page, fixture, number)).toEqual([]);

    expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    await expect.poll(() => cell(page, number, 'marker')).toBe(t('已生效，待拉取'));
    expect(await count(page, 'orders-unpushed')).toBe('0');
    const [order] = await serverOrders(page, fixture, number);
    expect(order).toMatchObject({ amount: 30, status: 'pending', createdBy: fixture.accounts.admin.id });
    expect(await serverItems(page, fixture, order.id)).toHaveLength(2);
    // 建单命令写入：订单与两条订单项各一行新增日志
    expect(await orderLog(page, fixture, 'AdminOrder', order.id)).toEqual(['INSERT']);
    await pullOrders(page);
    await expect.poll(() => cell(page, number, 'marker')).toBe('');
  }
);

test(
  '编辑者拉取之前列表不变、页面写明有待拉取的订单变更而顶栏 ↓N 不计订单，拉取后看到订单；改金额、删一条订单项并推送，记在编辑者名下；管理员拉取后看到新金额。三条订单项一起落库，删除订单之后订单与订单项都消失，另一名成员拉取之后本机也没有（ADMIN-US-284 AC#2、AC#6、AC#13）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.admin));
    await openOrders(page);
    const number = `B-${randomUUID().slice(0, 8)}`;
    await createOrder(page, number, 60, [
      ['甲', 10, 1],
      ['乙', 20, 1],
      ['丙', 30, 1]
    ]);
    const editorSession = await asRole(browser, baseURL, request, fixture.accounts.editor);
    const editor = editorSession.page;
    try {
      await expect.poll(() => row(editor, number)).toBeUndefined();
      expect(await pushOrders(page)).toMatchObject({ applied: 1 });
      // 建单是一个操作：订单与三条订单项一起落库
      const [created] = await serverOrders(page, fixture, number);
      expect((await serverItems(page, fixture, created.id)).map(item => item.name)).toEqual(
        ['甲', '乙', '丙'].sort(byCodePoint)
      );
      // 拉取之前列表不自行变化，页面写明有待拉取的订单变更（实时通知）；顶栏的 ↓N 不计订单
      await expect(editor.getByTestId('orders-pullable')).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => row(editor, number)).toBeUndefined();
      await expect(await checkUpdates(editor)).toHaveAttribute('data-kind', 'success');
      await expect(syncGroup(editor).getByTestId('sync-pullable-count')).toHaveCount(0);
      await pullOrders(editor);
      await expect.poll(() => row(editor, number)).toBeDefined();
      await expect(editor.getByTestId('orders-pullable')).toHaveCount(0);
      // 改金额并删掉「乙」
      await editOrder(editor, number, { amount: 99, remove: ['乙'] });
      expect(await pushOrders(editor)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
      const [changed] = await serverOrders(editor, fixture, number);
      expect(changed).toMatchObject({ amount: 99, updatedBy: fixture.accounts.editor.id });
      expect((await serverItems(editor, fixture, changed.id)).map(item => item.name)).toEqual(
        ['甲', '丙'].sort(byCodePoint)
      );

      await pullOrders(page);
      await openDetail(page, number);
      await expect(page.getByTestId('orders-detail-facts')).toContainText('99.00');
      await expect(page.getByTestId('orders-detail-item')).toHaveCount(2);

      // 删除订单：订单与订单项一起从服务端消失，另一名成员拉取之后本机也没有（详情里一条订单项都不剩）
      await openDetail(editor, number);
      await page.getByTestId('orders-delete').click();
      await expect.poll(() => row(page, number)).toBeUndefined();
      expect(await pushOrders(page)).toMatchObject({ applied: 1 });
      expect(await serverOrders(page, fixture, number)).toEqual([]);
      expect(await serverItems(page, fixture, changed.id)).toEqual([]);
      await pullOrders(editor);
      await expect.poll(() => row(editor, number)).toBeUndefined();
      await expect(editor.getByTestId('orders-detail')).toContainText(t('该订单已移除'));
      await expect(editor.getByTestId('orders-detail-item')).toHaveCount(0);
    } finally {
      await editorSession.context.close();
    }
  }
);

test(
  '只读成员：读得到全部订单，没有新增、编辑、删除与状态动作的入口，推送停用并写明原因；直接调用订单命令被拒（没有编辑权），直接写订单表被拒（ADMIN-US-284 AC#3，ADMIN-US-287 AC#6）',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request, 1);
    const customer = fixture.extra[0];
    const id = randomUUID();
    await customerOrders(request, fixture.workbench, [
      {
        id,
        number: `V-${id.slice(0, 8)}`,
        amount: 12,
        status: 'pending',
        customerId: customer.id,
        customerEmail: 'c***@example.test',
        items: [{ id: randomUUID(), name: '甲', unitPrice: 12, quantity: 1 }]
      }
    ]);
    await login(page, await freshOtp(request, fixture.accounts.viewer));
    await openOrders(page);
    await pullOrders(page);
    await expect.poll(() => row(page, `V-${id.slice(0, 8)}`)).toBeDefined();
    await expect(newOrderButton(page)).toHaveCount(0);
    await expect(page.getByTestId('orders-readonly')).toBeVisible();
    await expect(page.getByTestId('orders-push')).toBeDisabled();
    await expect(page.getByTestId('orders-push-blocked')).toContainText(t('没有编辑权，不能推送订单操作'));
    await openDetail(page, `V-${id.slice(0, 8)}`);
    for (const entry of ['orders-confirm', 'orders-cancel', 'orders-note-input', 'orders-edit', 'orders-delete'])
      await expect(page.getByTestId(entry)).toHaveCount(0);

    // 绕过界面：直接调用订单命令（发起人是自己），服务端以没有编辑权拒绝；直接写订单表被拒
    const viewer = fixture.accounts.viewer;
    const denied = await orderCommand(page, fixture, viewer.id, { type: 'confirm', orderId: id });
    expect(denied.status, JSON.stringify(denied.body)).toBe(403);
    expect(denied.body).toMatchObject({ code: '42501', details: 'forbidden' });
    const insert = await page.evaluate(
      async ({ url, key, workbench }) => {
        const storage = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'))!;
        const session = JSON.parse(localStorage.getItem(storage)!) as { access_token: string };
        const response = await fetch(`${url}/rest/v1/admin_orders`, {
          method: 'POST',
          headers: { apikey: key, Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: crypto.randomUUID(),
            teamId: workbench.teamId,
            appId: workbench.appId,
            number: 'X'
          })
        });
        return response.status;
      },
      { url: fixture.supabaseUrl, key: fixture.supabaseKey, workbench: fixture.workbench }
    );
    expect([401, 403]).toContain(insert);
    const [unchanged] = await serverOrders(page, fixture, `V-${id.slice(0, 8)}`);
    expect(unchanged.status).toBe('pending');
  }
);

test(
  '登录的非成员打开订单页的地址停在「还不是成员」页，访客打开订单页的地址进入登录页；两者都看不到订单页（ADMIN-US-284 AC#4）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    const fixture = await roleFixture(request, 1);
    await login(page, await freshOtp(request, fixture.extra[0]));
    await page.goto('/orders');
    await expect(page.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'not-member', {
      timeout: 30_000
    });
    await expect(ordersPage(page)).toHaveCount(0);
    const visitor = await browser.newContext({ baseURL });
    try {
      const guest = await visitor.newPage();
      await guest.goto('/orders');
      await expect(guest).toHaveURL(/\/login\?redirect=(%2F|\/)orders(&|#|$)/, { timeout: 30_000 });
      await expect(guest.getByLabel(t('验证码'), { exact: true })).toBeVisible();
      await expect(ordersPage(guest)).toHaveCount(0);
    } finally {
      await visitor.close();
    }
  }
);

test(
  '同一浏览器换号：编辑者三个未推送的操作（新建、修改已生效的、删除带订单项的已生效订单）在管理员登录后看不到、推送也不带出，要删的订单与订单项在服务端仍在；管理员的会话提交发起人是编辑者的建单与删除都被拒；编辑者主动退出时三个操作随此设备的订单库一起清除，重新登录后拉取到的是服务端的订单（ADMIN-US-284 AC#5）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    const tag = randomUUID().slice(0, 6);
    const [kept, doomed, added] = [`K-${tag}`, `D-${tag}`, `N-${tag}`];
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    await createOrder(page, kept, 10, [['甲', 10, 1]]);
    await createOrder(page, doomed, 20, [
      ['乙', 10, 1],
      ['丙', 10, 1]
    ]);
    expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
    await pullOrders(page);
    // 三个未推送的操作
    await createOrder(page, added, 5, [['丁', 5, 1]]);
    await editOrder(page, kept, { amount: 99 });
    await openDetail(page, doomed);
    await page.getByTestId('orders-delete').click();
    await expect.poll(() => row(page, doomed)).toBeUndefined();
    expect(await count(page, 'orders-unpushed')).toBe('3');
    const [target] = await serverOrders(page, fixture, doomed);

    // 退出，管理员在同一浏览器登录：看不到编辑者未推送的操作，推送不带出其中任何一个
    await logout(page);
    await login(page, await freshOtp(request, admin));
    await openOrders(page);
    await pullOrders(page);
    expect(await count(page, 'orders-unpushed')).toBe('0');
    await expect.poll(() => row(page, added)).toBeUndefined();
    await expect.poll(() => cell(page, doomed, 'marker')).toBe('');
    await expect.poll(() => cell(page, kept, 'amount')).toBe('10.00');
    expect(await pushOrders(page)).toEqual({ applied: 0, rejected: 0, unconfirmed: 0 });
    expect(await serverOrders(page, fixture, added)).toEqual([]);
    expect((await serverOrders(page, fixture, kept))[0]).toMatchObject({ amount: 10 });
    expect(await serverOrders(page, fixture, doomed)).toHaveLength(1);
    expect(await serverItems(page, fixture, target.id)).toHaveLength(2);
    // 绕过界面：管理员的会话提交发起人是编辑者的建单与删除，都以发起人不是调用者被拒
    const forged = [
      { type: 'create', order: { id: randomUUID(), number: `X-${tag}`, amount: 1 }, items: [] },
      { type: 'delete', orderId: target.id, baseRevision: target.revision }
    ];
    for (const command of forged) {
      const response = await orderCommand(page, fixture, editor.id, command);
      expect(response.status, JSON.stringify(response.body)).toBe(403);
      expect(response.body).toMatchObject({ code: '42501', details: 'initiator' });
    }
    expect(await serverOrders(page, fixture, `X-${tag}`)).toEqual([]);
    expect(await serverItems(page, fixture, target.id)).toHaveLength(2);

    // 编辑者重新登录：他退出时清除了此设备上自己的订单库（ADMIN-US-234），三个未推送的操作不在了；拉取到的是服务端的订单
    await logout(page);
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    await pullOrders(page);
    expect(await count(page, 'orders-unpushed')).toBe('0');
    await expect.poll(() => row(page, added)).toBeUndefined();
    await expect.poll(() => cell(page, doomed, 'marker')).toBe('');
    await expect.poll(() => cell(page, kept, 'marker')).toBe('');
    await expect.poll(() => cell(page, kept, 'amount')).toBe('10.00');
  }
);

test(
  '新建一张、修改一张已生效的订单、删除一条订单项：未推送的操作可以逐步撤销与重做，条数随之变化；推送之后不能再撤销（ADMIN-US-284 AC#7）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await openOrders(page);
    const tag = randomUUID().slice(0, 6);
    const [base, added] = [`U-${tag}`, `U2-${tag}`];
    await createOrder(page, base, 30, [
      ['甲', 10, 1],
      ['乙', 20, 1]
    ]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    await expect.poll(() => cell(page, base, 'marker')).toBe('');
    // 三个未推送的操作：新建、改已生效订单的金额、删它的一条订单项
    await createOrder(page, added, 2, [['丙', 2, 1]]);
    await editOrder(page, base, { amount: 31 });
    await editOrder(page, base, { remove: ['乙'] });
    expect(await count(page, 'orders-unpushed')).toBe('3');
    await openDetail(page, base);
    await expect(page.getByTestId('orders-detail-item')).toHaveCount(1);
    const undo = historyButton(page, '撤销');
    const redo = historyButton(page, '重做');
    // 逐步撤销：先回来的是订单项，再是金额，最后新建的那张消失
    await undo.click();
    await expect(page.getByTestId('orders-detail-item')).toHaveCount(2);
    expect(await count(page, 'orders-unpushed')).toBe('2');
    await undo.click();
    await expect.poll(() => cell(page, base, 'amount')).toBe('30.00');
    expect(await count(page, 'orders-unpushed')).toBe('1');
    await undo.click();
    await expect.poll(() => row(page, added)).toBeUndefined();
    expect(await count(page, 'orders-unpushed')).toBe('0');
    await expect.poll(() => cell(page, base, 'marker')).toBe('');
    await expect(undo).toBeDisabled();
    // 逐步重做
    await redo.click();
    await expect.poll(() => cell(page, added, 'marker')).toBe(t('未推送，只在此设备'));
    expect(await count(page, 'orders-unpushed')).toBe('1');
    await redo.click();
    await expect.poll(() => cell(page, base, 'amount')).toBe('31.00');
    expect(await count(page, 'orders-unpushed')).toBe('2');
    await redo.click();
    await expect(page.getByTestId('orders-detail-item')).toHaveCount(1);
    expect(await count(page, 'orders-unpushed')).toBe('3');
    await expect(redo).toBeDisabled();
    expect(await pushOrders(page)).toEqual({ applied: 3, rejected: 0, unconfirmed: 0 });
    // 推送之后不能再撤销
    await expect(undo).toBeDisabled();
    const [order] = await serverOrders(page, fixture, base);
    expect(order).toMatchObject({ amount: 31 });
    expect((await serverItems(page, fixture, order.id)).map(item => item.name)).toEqual(['甲']);
    expect(await serverOrders(page, fixture, added)).toHaveLength(1);
  }
);

test(
  '离线时新增一张、修改一张已生效的订单：照常记下、按操作之后的样子显示、标为未推送，推送与拉取停用并写明需要联网；联网后不自动推送、只提示有未推送的订单操作；点推送后两个操作生效（ADMIN-US-284 AC#8）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await openOrders(page);
    const tag = randomUUID().slice(0, 6);
    const [base, added] = [`OB-${tag}`, `O-${tag}`];
    await createOrder(page, base, 8, [['甲', 8, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    await page.context().setOffline(true);
    try {
      await expect(page.getByTestId('orders-offline')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('orders-push')).toBeDisabled();
      await expect(page.getByTestId('orders-pull')).toBeDisabled();
      await expect(page.getByTestId('orders-push-blocked')).toContainText(t('需要联网才能推送订单'));
      await expect(page.getByTestId('orders-push-blocked')).toContainText(t('需要联网才能拉取订单'));
      await createOrder(page, added, 5, [['乙', 5, 1]]);
      await editOrder(page, base, { amount: 77 });
      await expect.poll(() => cell(page, base, 'amount')).toBe('77.00');
      expect(await count(page, 'orders-unpushed')).toBe('2');
    } finally {
      await page.context().setOffline(false);
    }
    await expect(page.getByTestId('orders-offline')).toHaveCount(0, { timeout: 30_000 });
    await expect(savedToast(page)).toBeVisible();
    // 联网后等待片刻：不自动推送
    await page.waitForTimeout(2000);
    expect(await count(page, 'orders-unpushed')).toBe('2');
    expect(await serverOrders(page, fixture, added)).toEqual([]);
    expect((await serverOrders(page, fixture, base))[0]).toMatchObject({ amount: 8 });
    expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
    expect(await serverOrders(page, fixture, added)).toHaveLength(1);
    expect((await serverOrders(page, fixture, base))[0]).toMatchObject({ amount: 77 });
  }
);

test(
  '两人基于同一个版本改金额：管理员先推送生效；编辑者后推送被拒（已被他人修改），本机撤掉这个操作、进被拒清单；拉取之后看到管理员的金额，对照被拒清单重新编辑并推送；服务端与两端没有第三个值（ADMIN-US-284 AC#9）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.admin));
    await openOrders(page);
    const number = `S-${randomUUID().slice(0, 8)}`;
    await createOrder(page, number, 10, [['甲', 10, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    const editorSession = await asRole(browser, baseURL, request, fixture.accounts.editor);
    const editor = editorSession.page;
    try {
      await pullOrders(editor);
      await expect.poll(() => cell(editor, number, 'amount')).toBe('10.00');
      // 两人在同一个版本上各自改了金额，都未推送；管理员先推送
      await editOrder(page, number, { amount: 11 });
      await editOrder(editor, number, { amount: 22 });
      expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
      // 编辑者后推送、中间不拉取：被拒，写明已被他人修改
      expect(await pushOrders(editor)).toEqual({ applied: 0, rejected: 1, unconfirmed: 0 });
      const rejected = rejectedItems(editor);
      await expect(rejected).toHaveCount(1);
      await expect(rejected).toHaveAttribute('data-reason', 'stale');
      await expect(rejected).toContainText(number);
      await expect(rejected).toContainText(t('已被他人修改'));
      // 本机撤掉这个操作：页面回到本机副本（还没拉取）的金额
      await expect.poll(() => cell(editor, number, 'marker')).toBe('');
      await expect.poll(() => cell(editor, number, 'amount')).toBe('10.00');
      expect(await count(editor, 'orders-unpushed')).toBe('0');
      expect((await serverOrders(editor, fixture, number))[0]).toMatchObject({ amount: 11 });
      // 拉取之后看到管理员的金额；被拒清单还在，可以对照着重新编辑并推送
      await pullOrders(editor);
      await expect.poll(() => cell(editor, number, 'amount')).toBe('11.00');
      await expect(rejectedItems(editor)).toHaveCount(1);
      await editOrder(editor, number, { amount: 33 });
      expect(await pushOrders(editor)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
      await rejectedItems(editor).getByTestId('orders-rejected-dismiss').click();
      await expect(editor.getByTestId('orders-rejected')).toHaveCount(0);
      expect((await serverOrders(editor, fixture, number))[0]).toMatchObject({
        amount: 33,
        updatedBy: fixture.accounts.editor.id
      });
      await pullOrders(editor);
      await pullOrders(page);
      await expect.poll(() => cell(editor, number, 'amount')).toBe('33.00');
      await expect.poll(() => cell(page, number, 'amount')).toBe('33.00');
    } finally {
      await editorSession.context.close();
    }
  }
);

test(
  '编辑者有 2 个未推送的订单操作时被降为只读成员：不刷新页面，写入口与推送停用并写明原因，两个操作仍标为未推送；绕过界面以他的会话直接调用同样的订单命令，服务端以没有编辑权拒绝，订单、订单项与日志不变；恢复编辑权之后不拉取即可推送（ADMIN-US-284 AC#10）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    const tag = randomUUID().slice(0, 6);
    const [base, added] = [`R-${tag}`, `R2-${tag}`];
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    await createOrder(page, base, 10, [['甲', 10, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    // 两个未推送的操作：新建一张、改已生效的那张的金额
    await createOrder(page, added, 5, [['乙', 5, 1]]);
    await editOrder(page, base, { amount: 42 });
    expect(await count(page, 'orders-unpushed')).toBe('2');
    const addedId = (await row(page, added))!.id;
    const [server] = await serverOrders(page, fixture, base);
    const before = await serverSnapshot(page, fixture, [base, added]);
    await markPage(page);
    const adminSession = await asRole(browser, baseURL, request, admin);
    try {
      await setPermissions(adminSession.page, fixture, editor.id, fixture.permissions.viewer);
      // 不刷新：订单页跟着工作台副本重读订单库的授权，写入口与推送停用并写明原因
      await expect(page.getByTestId('orders-readonly')).toContainText(t('当前账号没有编辑权，订单仅供查看'), {
        timeout: 30_000
      });
      await expect(newOrderButton(page)).toHaveCount(0);
      await expect(historyButton(page, '撤销')).toBeDisabled();
      await expect(historyButton(page, '重做')).toBeDisabled();
      await expect(page.getByTestId('orders-push')).toBeDisabled();
      await expect(page.getByTestId('orders-push-blocked')).toContainText(t('没有编辑权，不能推送订单操作'));
      await openDetail(page, base);
      for (const entry of ['orders-edit', 'orders-delete', 'orders-confirm', 'orders-cancel', 'orders-note-input'])
        await expect(page.getByTestId(entry)).toHaveCount(0);
      // 尚未推送的操作原样保留在本机、仍标为未推送
      expect(await count(page, 'orders-unpushed')).toBe('2');
      await expect.poll(() => cell(page, added, 'marker')).toBe(t('未推送，只在此设备'));
      await expect.poll(() => cell(page, base, 'marker')).toBe(t('未推送，只在此设备'));
      await expect.poll(() => cell(page, base, 'amount')).toBe('42.00');
      expect(await pageMarked(page)).toBe(true);

      // 绕过界面：以他的会话直接调用同样的订单命令（这张新订单的建单、改金额），服务端以没有编辑权拒绝
      const commands = [
        {
          type: 'create',
          order: { id: addedId, number: added, amount: 5 },
          items: [{ id: randomUUID(), name: '乙', unitPrice: 5, quantity: 1 }]
        },
        { type: 'update', orderId: server.id, baseRevision: server.revision, order: { amount: 42 } }
      ];
      for (const command of commands) {
        const response = await orderCommand(page, fixture, editor.id, command);
        expect(response.status, JSON.stringify(response.body)).toBe(403);
        expect(response.body).toMatchObject({ code: '42501', details: 'forbidden' });
      }
      expect(await serverSnapshot(page, fixture, [base, added])).toEqual(before);
      expect(await count(page, 'orders-unpushed')).toBe('2');

      // 恢复编辑权：写入口不刷新即回来，不拉取即可推送
      await setPermissions(adminSession.page, fixture, editor.id, fixture.permissions.editor);
      await expect(newOrderButton(page)).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('orders-readonly')).toHaveCount(0);
      expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
      expect(await pageMarked(page)).toBe(true);
      expect(await serverOrders(page, fixture, added)).toHaveLength(1);
      expect((await serverOrders(page, fixture, base))[0]).toMatchObject({ amount: 42, updatedBy: editor.id });
    } finally {
      await adminSession.context.close();
    }
  }
);

test(
  '编辑者有 2 个未推送的订单操作时被移出工作台：不刷新即到无权访问页，订单不展示；「此设备上的数据」里订单库那一行随工作台副本一起标为已锁定、列出 2 个未推送的订单操作，没有导出入口，可以随工作台副本移除；重新被邀请加入、联网验证之后订单页解锁，两个操作仍标为未推送，推送之后生效（ADMIN-US-284 AC#11）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    const tag = randomUUID().slice(0, 6);
    const [base, added] = [`M-${tag}`, `M2-${tag}`];
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    await createOrder(page, base, 10, [['甲', 10, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    // 两个未推送的操作：新建一张、改已生效的那张的金额
    await createOrder(page, added, 5, [['乙', 5, 1]]);
    await editOrder(page, base, { amount: 42 });
    expect(await count(page, 'orders-unpushed')).toBe('2');
    const adminSession = await asRole(browser, baseURL, request, admin);
    try {
      const before = await serverSnapshot(adminSession.page, fixture, [base, added]);
      // 管理员把他移出工作台（停用成员关系）
      await setPermissions(adminSession.page, fixture, editor.id, fixture.permissions.editor, false);
      // 不刷新即到无权访问页；订单页随工作台副本一起锁定（卸下，或写明已锁定），一张订单都不展示
      const unavailable = page.locator('[data-testid="space-unavailable"][data-reason="no-access"]');
      await expect(unavailable).toBeVisible({ timeout: 30_000 });
      const notice = page.getByTestId('space-left-notice');
      await expect(notice).toHaveAttribute('data-reason', 'removed');
      await expect(page.getByTestId('orders-grid')).toHaveCount(0);
      await expect(ordersPage(page).filter({ hasNot: page.getByTestId('orders-locked') })).toHaveCount(0);

      // 「此设备上的数据」：订单库那一行与工作台副本一起标为已锁定，仍列出未推送的条数
      await notice.getByTestId('space-left-device-data').click();
      const data = page.getByTestId('device-data');
      await expect(data).toBeVisible();
      const workbenchRow = data.locator('[data-testid="device-data-row"][data-row-kind="workbench"]');
      const ordersRow = data.locator('[data-testid="device-data-row"][data-row-kind="orders"]');
      await expect(workbenchRow).toHaveAttribute('data-state', 'locked');
      await expect(ordersRow).toHaveAttribute('data-state', 'locked');
      await expect(ordersRow).toHaveAttribute('data-unpushed', '2');
      await expect(ordersRow).toContainText(t('已锁定'));
      // 不能导出：订单库那一行没有任何入口（不单独导出、不单独移除）
      await expect(ordersRow.getByRole('button')).toHaveCount(0);
      // 可以移除：随工作台副本移除，确认框写明将丢失的订单操作条数；这里取消，留着它们等重新加入
      await workbenchRow.getByTestId('device-data-remove').click();
      const remove = page.getByTestId('device-data-remove-confirm');
      await expect(remove.getByTestId('device-data-remove-orders')).toHaveAttribute('data-unpushed', '2');
      await remove.getByTestId('device-data-cancel').click();
      await expect(remove).toBeHidden();
      await expect(ordersRow).toHaveAttribute('data-unpushed', '2');
      await data.getByTestId('device-data-close').click();
      // 移出期间这两个操作没有到服务端
      expect(await serverSnapshot(adminSession.page, fixture, [base, added])).toEqual(before);

      // 管理员重新邀请（编辑者角色）；从邀请链接加入、联网验证之后订单页解锁，两个操作仍在
      const invite = await issueInvitation(adminSession.page, fixture.workbench, editor.email);
      await page.goto(invite.link);
      await expectInviteState(page, 'joinable');
      await page.getByTestId('invite-join').click();
      await enterWorkbench(page);
      await openOrders(page);
      await expect(page.getByTestId('orders-locked')).toHaveCount(0);
      expect(await count(page, 'orders-unpushed')).toBe('2');
      await expect.poll(() => cell(page, added, 'marker')).toBe(t('未推送，只在此设备'));
      await expect.poll(() => cell(page, base, 'marker')).toBe(t('未推送，只在此设备'));
      await expect.poll(() => cell(page, base, 'amount')).toBe('42.00');
      expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
      expect(await serverOrders(page, fixture, added)).toHaveLength(1);
      expect((await serverOrders(page, fixture, base))[0]).toMatchObject({ amount: 42, updatedBy: editor.id });
    } finally {
      await adminSession.context.close();
    }
  }
);

test(
  '编辑者有 2 个未推送的订单操作、分支上另有 1 项未推送修改：退出确认在分支之外另列订单操作与条数；「此设备上的数据」列出订单库与它的未推送条数；移除工作台副本时确认框写明将丢失的订单操作条数，两个库一起移除（ADMIN-US-284 AC#12）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const tag = randomUUID().slice(0, 6);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await enterWorkbench(page);
    const branch = `订单外-${tag}`;
    await createTask(page, branch);
    await createRecord(page, '资产分类', { 分类名: `分支上的-${tag}` });
    await expectUnpushed(page, 1);
    await openOrders(page);
    await createOrder(page, `L-${tag}`, 1, [['甲', 1, 1]]);
    await createOrder(page, `L2-${tag}`, 2, [['乙', 2, 1]]);
    // 离开订单页（它开着时占着订单库），记下此设备上本账号的两个本机库
    await entityTab(page, '资产分类');
    const databases = () =>
      page.evaluate(async () =>
        (await indexedDB.databases())
          .map(database => database.name ?? '')
          .filter(name => /-[0-9a-f]{20}@0_1\.sqlite\.db$/.test(name))
      );
    const before = await databases();
    expect(before.length).toBeGreaterThanOrEqual(2);

    await accountMenu(page).click();
    await page
      .getByTestId('account-menu')
      .getByRole('button', { name: t('退出账号'), exact: true })
      .click();
    const confirm = page.getByTestId('sign-out-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm.getByTestId('sign-out-confirm-row')).toHaveAttribute('data-unpushed', '1');
    await expect(confirm.getByTestId('sign-out-confirm-row')).toContainText(branch);
    await expect(confirm.getByTestId('sign-out-confirm-orders')).toHaveAttribute('data-unpushed', '2');
    await expect(confirm.getByTestId('sign-out-confirm-orders')).toHaveText(
      t('订单：{v0} 个未推送的订单操作', { v0: 2 })
    );
    await expect(confirm).toContainText(
      t(
        '这些修改只保存在此设备，其他设备看不到；退出会清除此设备上的当前账号数据，未推送修改将永久丢失，已推送的内容可重新登录后从云端恢复。'
      )
    );
    await confirm.getByTestId('sign-out-device-data').click();
    const data = page.getByTestId('device-data');
    await expect(data).toBeVisible();
    const workbenchRow = data.locator('[data-testid="device-data-row"][data-row-kind="workbench"]');
    const ordersRow = data.locator('[data-testid="device-data-row"][data-row-kind="orders"]');
    await expect(workbenchRow).toHaveAttribute('data-unpushed', '1');
    await expect(ordersRow).toHaveAttribute('data-unpushed', '2');
    await expect(ordersRow).toHaveAttribute('data-state', 'normal');
    // 移除工作台的副本：订单库一起移除，确认框写明将丢失的订单操作条数
    await workbenchRow.getByTestId('device-data-remove').click();
    const remove = page.getByTestId('device-data-remove-confirm');
    await expect(remove.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '1');
    await expect(remove.getByTestId('device-data-remove-orders')).toHaveAttribute('data-unpushed', '2');
    await expect(remove.getByTestId('device-data-remove-orders')).toHaveText(
      t('订单库一起移除：将永久丢失 {v0} 个未推送的订单操作', { v0: 2 })
    );
    await remove.getByTestId('device-data-confirm').click();
    await expect(data.getByTestId('device-data-removed')).toBeVisible({ timeout: 20_000 });
    await expect(workbenchRow).toHaveCount(0);
    await expect(ordersRow).toHaveCount(0);
    await expect.poll(async () => (await databases()).filter(name => before.includes(name))).toEqual([]);
  }
);

test(
  '换号的两个时刻（推送的请求发出之前；请求因网络失败、等自动重试期间）：服务端按发起人不是调用者拒绝，删除也不例外，订单、订单项与日志不变；推送以身份不符结束、不再重试，三个操作仍标为未推送；编辑者经登录门禁重新确认身份（不经主动退出）后核对并继续推送，只刷新他自己的令牌时页面不变、推送照常完成（ADMIN-US-284 AC#17）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    const tag = randomUUID().slice(0, 6);
    const [kept, doomed, added] = [`K-${tag}`, `D-${tag}`, `N-${tag}`];
    const numbers = [kept, doomed, added];
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    await createOrder(page, kept, 10, [['甲', 10, 1]]);
    await createOrder(page, doomed, 20, [
      ['乙', 10, 1],
      ['丙', 10, 1]
    ]);
    expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
    await pullOrders(page);
    // 三个未推送的操作（同 AC#5）；删除带订单项的已生效订单记在最前，推送时第一个发出的就是删除
    const [target] = await serverOrders(page, fixture, doomed);
    await openDetail(page, doomed);
    await page.getByTestId('orders-delete').click();
    await expect.poll(() => row(page, doomed)).toBeUndefined();
    await createOrder(page, added, 5, [['丁', 5, 1]]);
    await editOrder(page, kept, { amount: 99 });
    expect(await count(page, 'orders-unpushed')).toBe('3');
    const before = await serverSnapshot(page, fixture, numbers);
    /** 推送以身份不符结束：没有一个生效、被拒或待确认，写明账号已切换；三个操作原样留在本机、仍标为未推送。 */
    const expectIdentityStop = async () => {
      expect(await stopped(page)).toBe('identity');
      await expect(page.getByTestId('orders-failure')).toContainText(
        t('账号已切换：没有推送的订单操作仍在此设备，用记下它们的账号重新登录后可以核对并继续推送')
      );
      expect(await count(page, 'orders-unpushed')).toBe('3');
      await expect(page.getByTestId('orders-unconfirmed')).toHaveCount(0);
      await expect(page.getByTestId('orders-rejected')).toHaveCount(0);
      await expect.poll(() => cell(page, added, 'marker')).toBe(t('未推送，只在此设备'));
      await expect.poll(() => cell(page, kept, 'marker')).toBe(t('未推送，只在此设备'));
      await expect.poll(() => row(page, doomed)).toBeUndefined();
      expect(await serverSnapshot(page, fixture, numbers)).toEqual(before);
    };
    // 夹具换号：另一个标签页退出并以管理员（同样持有 edit）登录之后，本页的订单命令带着的就是管理员的令牌
    const adminToken = await accessToken(request, fixture, admin);

    // 场景一：推送的请求发出之前换号——只发出第一个（删除），服务端按发起人不是调用者拒绝，推送停下
    const beforeSend = await swapTokenInFlight(page, adminToken);
    try {
      expect(await pushOrders(page)).toEqual({ applied: 0, rejected: 0, unconfirmed: 0 });
    } finally {
      await beforeSend.release();
    }
    expect(beforeSend.seen).toEqual([{ key: expect.any(String), type: 'delete', status: 403, details: 'initiator' }]);
    await expectIdentityStop();

    // 场景二：请求因网络失败没到服务端，等自动重试期间换号——重试以同一个幂等键发出，被服务端按发起人拒绝，之后不再重试
    const duringRetry = await swapTokenInFlight(page, adminToken, true);
    try {
      expect(await pushOrders(page)).toEqual({ applied: 0, rejected: 0, unconfirmed: 0 });
      // 第二次重试的间隔（3 秒）过后仍只有两次请求
      await page.waitForTimeout(4000);
    } finally {
      await duringRetry.release();
    }
    expect(duringRetry.seen).toHaveLength(2);
    const [failed, retried] = duringRetry.seen;
    expect(failed).toMatchObject({ type: 'delete', status: null, details: null });
    expect(retried).toEqual({ key: failed!.key, type: 'delete', status: 403, details: 'initiator' });
    await expectIdentityStop();

    // 编辑者重新登录后核对：换号只发生在请求上（夹具），不经账号菜单退出——主动退出会清除此设备上他的订单库（ADMIN-US-234）。
    // 本机记下的身份过期后重新载入，全站登录门禁联网确认仍是他（ADMIN-US-237）：三个操作仍在本机，可以核对
    await expireIdentity(page);
    await page.reload();
    await openOrders(page);
    expect(await count(page, 'orders-unpushed')).toBe('3');
    await expect.poll(() => cell(page, added, 'marker')).toBe(t('未推送，只在此设备'));
    await expect.poll(() => cell(page, kept, 'marker')).toBe(t('未推送，只在此设备'));
    await expect.poll(() => cell(page, kept, 'amount')).toBe('99.00');
    await expect.poll(() => row(page, doomed)).toBeUndefined();
    expect(await serverSnapshot(page, fixture, numbers)).toEqual(before);

    // 场景三：只刷新编辑者自己的令牌（同一个账号）：页面收到刷新、订单库不关、页面不重新载入，推送带着刷新后的令牌照常完成
    const authorizations: Promise<string | undefined>[] = [];
    page.on('request', sent => {
      if (new URL(sent.url()).pathname.endsWith('/rest/v1/rpc/admin_order_command'))
        authorizations.push(sent.allHeaders().then(headers => headers['authorization']));
    });
    await markPage(page);
    await watchBookClosing(page);
    const refreshed = await refreshSessionInPage(page, fixture);
    expect(refreshed.after).not.toBe(refreshed.before);
    await expect.poll(() => identityExpiry(page)).toBe(refreshed.expiresAt * 1000);
    await expect(page.getByTestId('orders-locked')).toHaveCount(0);
    expect(await count(page, 'orders-unpushed')).toBe('3');
    expect(await pushOrders(page)).toEqual({ applied: 3, rejected: 0, unconfirmed: 0 });
    expect(await pageMarked(page)).toBe(true);
    // 订单库从刷新之前到推送完成一直开着：期间没出现过锁定说明或载入中（关掉再重开过的会出现其中一个）
    expect(await bookClosed(page)).toBe(false);
    expect(await Promise.all(authorizations)).toEqual(Array(3).fill(`Bearer ${refreshed.after}`));
    expect(await serverOrders(page, fixture, added)).toHaveLength(1);
    expect((await serverOrders(page, fixture, kept))[0]).toMatchObject({ amount: 99, updatedBy: editor.id });
    expect(await serverOrders(page, fixture, doomed)).toEqual([]);
    expect(await serverItems(page, fixture, target.id)).toEqual([]);
  }
);

test(
  '三张已生效的订单：改甲的金额、改乙一条订单项的数量、改丙的金额，管理员在此期间删除了丙；推送按操作生效（已生效 2、被拒 1，写明云端已不存在），不显示为全部成功；再推送一次不重发被拒的操作；另一名成员拉取之后与服务端逐字段相同（ADMIN-US-284 AC#18）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const tag = randomUUID().slice(0, 6);
    const [a, b, c] = [`甲单-${tag}`, `乙单-${tag}`, `丙单-${tag}`];
    await login(page, await freshOtp(request, fixture.accounts.admin));
    await openOrders(page);
    await createOrder(page, a, 10, [['甲', 10, 1]]);
    await createOrder(page, b, 20, [
      ['乙', 10, 1],
      ['丙', 10, 1]
    ]);
    await createOrder(page, c, 30, [['丁', 30, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 3 });
    await pullOrders(page);
    const editorSession = await asRole(browser, baseURL, request, fixture.accounts.editor);
    const editor = editorSession.page;
    try {
      await pullOrders(editor);
      await editOrder(editor, a, { amount: 11 });
      await editOrder(editor, b, { quantities: { 乙: 3 } });
      await editOrder(editor, c, { amount: 33 });
      expect(await count(editor, 'orders-unpushed')).toBe('3');
      // 管理员在此期间删除了丙并推送
      await openDetail(page, c);
      await page.getByTestId('orders-delete').click();
      expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
      // 编辑者推送，中间不拉取：按操作生效
      expect(await pushOrders(editor)).toEqual({ applied: 2, rejected: 1, unconfirmed: 0 });
      const summary = editor.getByTestId('orders-summary');
      await expect(summary).toContainText(
        t('已生效 {v0} 个，被拒 {v1} 个，结果待确认 {v2} 个', { v0: 2, v1: 1, v2: 0 })
      );
      await expect(summary).toHaveClass(/border-warning/);
      expect(await stopped(editor)).toBe('');
      const rejected = rejectedItems(editor);
      await expect(rejected).toHaveCount(1);
      await expect(rejected).toHaveAttribute('data-reason', 'not_found');
      await expect(rejected).toContainText(c);
      await expect(rejected).toContainText(t('云端已不存在'));
      // 再推送一次：不重发被拒的操作
      expect(await pushOrders(editor)).toEqual({ applied: 0, rejected: 0, unconfirmed: 0 });
      await expect(rejectedItems(editor)).toHaveCount(1);
      // 另一名成员（管理员）拉取：与服务端逐字段相同
      await pullOrders(page);
      await expect.poll(() => row(page, c)).toBeUndefined();
      for (const number of [a, b]) {
        const [order] = await serverOrders(page, fixture, number);
        const items = await serverItems(page, fixture, order.id);
        await expect.poll(() => cell(page, number, 'amount')).toBe(order.amount.toFixed(2));
        await openDetail(page, number);
        expect(await detailItems(page)).toEqual(
          items.map(item => [
            item.name,
            item.unitPrice.toFixed(2),
            String(item.quantity),
            (item.unitPrice * item.quantity).toFixed(2)
          ])
        );
      }
      expect((await serverOrders(page, fixture, a))[0]).toMatchObject({ amount: 11 });
      const [second] = await serverOrders(page, fixture, b);
      expect((await serverItems(page, fixture, second.id)).map(item => `${item.name}×${item.quantity}`)).toEqual(
        ['乙×3', '丙×1'].sort(byCodePoint)
      );
      expect(await serverOrders(page, fixture, c)).toEqual([]);
    } finally {
      await editorSession.context.close();
    }
  }
);

test(
  '服务端提交之后响应丢失、随后的重试都连不上：操作标为结果待确认（不写成只在此设备、也不写成已生效）；另一名成员已拉得到；恢复连接后再推送先按幂等键核对，不重复生效：服务端只有一份、日志没有重复的行，标记变为已生效（ADMIN-US-284 AC#19）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await openOrders(page);
    const number = `W-${randomUUID().slice(0, 8)}`;
    await createOrder(page, number, 20, [
      ['甲', 10, 1],
      ['乙', 10, 1]
    ]);
    // 夹具：下一次订单命令照常交给服务端、等它提交，再丢掉响应；之后的请求一律连不上
    let delivered = 0;
    const command = '**/rest/v1/rpc/admin_order_command';
    await page.route(command, async route => {
      if (delivered === 0) {
        delivered += 1;
        await route.fetch();
      }
      await route.abort('internetdisconnected');
    });
    expect(await pushOrders(page)).toEqual({ applied: 0, rejected: 0, unconfirmed: 1 });
    expect(delivered).toBe(1);
    expect(await stopped(page)).toBe('network');
    await expect.poll(() => cell(page, number, 'marker')).toBe(t('结果待确认'));
    await expect.poll(() => cell(page, number, 'marker')).toBe(t('结果待确认'));
    expect(await count(page, 'orders-unconfirmed')).toBe('1');
    expect(await count(page, 'orders-unpushed')).toBe('0');
    // 服务端已经提交：另一名成员拉得到它
    const [order] = await serverOrders(page, fixture, number);
    const adminSession = await asRole(browser, baseURL, request, fixture.accounts.admin);
    try {
      await pullOrders(adminSession.page);
      await expect.poll(() => row(adminSession.page, number)).toBeDefined();
    } finally {
      await adminSession.context.close();
    }
    // 连不上时再推送一次：仍是结果待确认
    expect(await pushOrders(page)).toEqual({ applied: 0, rejected: 0, unconfirmed: 1 });
    await expect.poll(() => cell(page, number, 'marker')).toBe(t('结果待确认'));
    // 恢复连接后再推送：按幂等键核对，取回原回执
    await page.unroute(command);
    expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    await expect.poll(() => cell(page, number, 'marker')).toBe(t('已生效，待拉取'));
    await expect(page.getByTestId('orders-unconfirmed')).toHaveCount(0);
    expect(await serverOrders(page, fixture, number)).toHaveLength(1);
    const items = await serverItems(page, fixture, order.id);
    expect(items).toHaveLength(2);
    expect(await orderLog(page, fixture, 'AdminOrder', order.id)).toEqual(['INSERT']);
    for (const item of items) expect(await orderLog(page, fixture, 'AdminOrderItem', item.id)).toEqual(['INSERT']);
  }
);

test(
  '编辑者有 3 个未推送的订单操作时被降为只读成员，此设备的授权快照来不及刷新：推送之后三个操作都被服务端拒绝（没有编辑权），页面写明原因，进被拒清单、本机撤掉，写入口与推送停用；恢复编辑权之后可以对照被拒清单重新编辑并推送（ADMIN-US-284 AC#20）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    const tag = randomUUID().slice(0, 6);
    const numbers = [`G1-${tag}`, `G2-${tag}`, `G3-${tag}`];
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    for (const [index, number] of numbers.entries()) await createOrder(page, number, index + 1, [['甲', index + 1, 1]]);
    expect(await count(page, 'orders-unpushed')).toBe('3');
    const adminSession = await asRole(browser, baseURL, request, admin);
    // 夹具：此设备的授权读取一律失败，降权之后本机仍以为有编辑权
    const release = await failGrants(page);
    try {
      await setPermissions(adminSession.page, fixture, editor.id, fixture.permissions.viewer);
      await expect(page.getByTestId('orders-push')).toBeEnabled();
    } catch (error) {
      await release();
      throw error;
    }
    // 订单命令发出之后才放开：降权的实时通知随时会到，早放开页面就在点推送之前读到降权、推送停用；
    // 推送被服务端以没有编辑权拒绝之后，页面重读授权要读得到降权之后的结果
    const released = page.waitForRequest('**/rest/v1/rpc/admin_order_command').then(release);
    // 推送被服务端以没有编辑权拒绝之后页面重读授权、推送停用：等推送结束（拉取恢复可用），不等推送恢复可用
    expect(await pushOrders(page, { expectPushEnabledAfter: false })).toEqual({
      applied: 0,
      rejected: 3,
      unconfirmed: 0
    });
    await released;
    await expect(rejectedItems(page)).toHaveCount(3);
    for (const number of numbers) {
      const item = rejectedItems(page).filter({ hasText: number });
      await expect(item).toHaveAttribute('data-reason', 'forbidden');
      await expect(item).toContainText(t('没有编辑权'));
      await expect.poll(() => row(page, number)).toBeUndefined();
      expect(await serverOrders(page, fixture, number)).toEqual([]);
    }
    expect(await count(page, 'orders-unpushed')).toBe('0');
    await expect(newOrderButton(page)).toHaveCount(0);
    await expect(page.getByTestId('orders-push')).toBeDisabled();
    await expect(page.getByTestId('orders-push-blocked')).toContainText(t('没有编辑权，不能推送订单操作'));
    // 恢复编辑权：拉取时重读授权，写入口回来；对照被拒清单重新编辑并推送
    await setPermissions(adminSession.page, fixture, editor.id, fixture.permissions.editor);
    await adminSession.context.close();
    await pullOrders(page);
    await expect(newOrderButton(page)).toBeVisible({ timeout: 30_000 });
    await expect(rejectedItems(page)).toHaveCount(3);
    // 对照被拒清单重新编辑：第一张按被拒时的内容保存，记下新的建单操作、移出清单
    await rejectedItems(page).filter({ hasText: numbers[0] }).getByTestId('orders-rejected-revise').click();
    const form = page.getByTestId('orders-form');
    await expect(form.getByTestId('orders-form-number')).toHaveValue(numbers[0]);
    await form.getByTestId('orders-form-save').click();
    await expect(form).toHaveCount(0);
    await expect(rejectedItems(page)).toHaveCount(2);
    await expect.poll(() => cell(page, numbers[0], 'marker')).toBe(t('未推送，只在此设备'));
    expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    expect(await serverOrders(page, fixture, numbers[0])).toHaveLength(1);
  }
);

test(
  '服务端调低单行数量的上限：带三条订单项、其中一条超过上限的建单整个被拒，写明是哪一条订单项，服务端没有这张订单也没有任何一条订单项；改正那一条之后再推送，订单与三条订单项一起落库（ADMIN-US-284 AC#23）',
  { tag: [bilingual.tag, '@local-fixture', exclusive] },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await openOrders(page);
    const number = `Q-${randomUUID().slice(0, 8)}`;
    await orderLimits(request, { quantity: 5 });
    try {
      await createOrder(page, number, 11, [
        ['甲', 1, 1],
        ['乙', 1, 9],
        ['丙', 1, 1]
      ]);
      expect(await pushOrders(page)).toEqual({ applied: 0, rejected: 1, unconfirmed: 0 });
      const rejected = rejectedItems(page);
      await expect(rejected).toHaveCount(1);
      await expect(rejected).toHaveAttribute('data-reason', 'invalid');
      await expect(rejected).toContainText(number);
      // 写明是哪一条订单项：服务端的说明（第二段文字，第一段是操作与订单号）带着品名与上限
      const message = rejected.locator('span').nth(1);
      await expect(message).toContainText('乙');
      await expect(message).toContainText('5');
      const orderId = (await rejected.getAttribute('data-order-id'))!;
      await expect.poll(() => row(page, number)).toBeUndefined();
      expect(await serverOrders(page, fixture, number)).toEqual([]);
      expect(await serverItems(page, fixture, orderId)).toEqual([]);
      // 改正那一条之后再推送：从被拒清单重新编辑，表单里是被拒时的内容并写明原因；乙的数量改成 5，保存之后移出清单
      await rejected.getByTestId('orders-rejected-revise').click();
      const form = page.getByTestId('orders-form');
      await expect(form).toBeVisible();
      await expect(form.getByTestId('orders-form-rejected')).toContainText('乙');
      await expect(form.getByTestId('orders-form-number')).toHaveValue(number);
      expect(
        await form
          .getByTestId('orders-form-item-name')
          .evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value))
      ).toEqual(['甲', '乙', '丙']);
      await form.getByTestId('orders-form-item-quantity').nth(1).fill('5');
      await form.getByTestId('orders-form-amount').fill('7');
      await form.getByTestId('orders-form-save').click();
      await expect(form).toHaveCount(0);
      await expect(rejectedItems(page)).toHaveCount(0);
      await expect.poll(() => cell(page, number, 'marker')).toBe(t('未推送，只在此设备'));
      expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
      const [order] = await serverOrders(page, fixture, number);
      expect((await serverItems(page, fixture, order.id)).map(item => `${item.name}×${item.quantity}`)).toEqual(
        ['甲×1', '乙×5', '丙×1'].sort(byCodePoint)
      );
    } finally {
      await orderLimits(request);
    }
  }
);
