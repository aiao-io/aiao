import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Records, Value } from '../../../../../packages/rx-collaboration/src/model.js';
import { customerOrders, roleFixture, type CustomerOrderFixture, type RoleFixture } from '../fixtures.js';
import { serverOrders as customerCopies } from '../storefront/support.js';
import {
  accountContext,
  bilingual,
  branchChip,
  branchMenuItem,
  confirmUpdate,
  createPr,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  expectList,
  expectUnpushed,
  failGrants,
  freshOtp,
  insertCategory,
  login,
  mergedElsewhere,
  mergeToMain,
  openBranch,
  openVersionByAddress,
  openView,
  pullBranch,
  pushBranch,
  rows,
  rpc,
  scope,
  spaceSnapshot,
  state,
  syncGroup,
  t,
  updateBranch
} from '../support/index.js';
import {
  asRole,
  cell,
  count,
  createOrder,
  detailItems,
  openDetail,
  openOrders,
  openTrunk,
  orderCommand,
  orderGrid,
  orderRows,
  placedText,
  pullOrders,
  pushOrders,
  rejectedItems,
  row,
  serverItems,
  serverOrders,
  setPermissions,
  trunkItem,
  unsavedNotice
} from './orders-support.js';

/**
 * 管理端订单管理（ADMIN-US-287）的三端用例：三个 Playwright 项目跑同一份文件，文案与 testid 相同；带 `@bilingual` 的在英文项目里再跑一遍
 * （AC#13）。用户下的订单由夹具（`/__customer-orders`）以服务端身份写入、并像下单命令一样给下单人生成订单副本，这些用例带
 * `@local-fixture`：夹具路由只有本机隔离栈提供。订单的增删改与同步（ADMIN-US-284）在 `orders.spec.ts`，无障碍检查在 `orders.a11y.spec.ts`。
 *
 * 覆盖 AC#1～AC#4、AC#7～AC#11、AC#15 的界面部分（AC#6 在 `orders.spec.ts` 的只读成员用例里；AC#15 的绕过界面部分以真实账号直接请求，
 * 编辑者那一步借授权快照来不及刷新的时机让本机记下删除）。
 */

/** 夹具写入的一张用户订单：下单人是角色夹具的一个额外账号，明细默认是一条「甲」10 元 × 2。 */
function customerOrder(
  customer: { id: string },
  status: CustomerOrderFixture['status'],
  number: string,
  items: readonly { name: string; unitPrice: number; quantity: number }[] = [{ name: '甲', unitPrice: 10, quantity: 2 }]
): CustomerOrderFixture {
  return {
    id: randomUUID(),
    number,
    amount: items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
    status,
    customerId: customer.id,
    customerEmail: 'c***@example.test',
    items: items.map(item => ({ id: randomUUID(), ...item }))
  };
}

/** 顶栏的 ↑N：只计当前位置的修改，为 0 时不渲染。 */
async function expectPushable(page: Page, value: number) {
  const badge = syncGroup(page).getByTestId('sync-pushable-count');
  if (value) await expect(badge).toHaveText(String(value));
  else await expect(badge).toHaveCount(0);
}

/** 回到订单页，订单列表（订单号、状态、来源、本机标记与合计）与未推送条数都与 `snapshot` 相同。 */
async function expectOrdersUnchanged(page: Page, snapshot: readonly string[], unpushed: number) {
  await openOrders(page);
  await expect.poll(() => orderRows(page)).toEqual(snapshot);
  expect(await count(page, 'orders-unpushed')).toBe(String(unpushed));
}

test(
  '订单管理：列表每行有订单号、来源、下单人、状态、合计与下单时间（用户订单的下单人是脱敏邮箱，成员建的没有），按状态与来源筛选，写明待处理的用户订单有几张；详情有明细的品名、单价与数量；确认并写处理备注之后标为未推送、只在此设备，推送后再完成并推送，另一名成员拉取后相同；待处理与已确认的取消并写原因；已完成与已取消的没有状态动作，已取消的用户订单只有持有成员管理权的能删（ADMIN-US-287 AC#1～AC#4）',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(request, 1);
    const customer = fixture.extra[0];
    const tag = randomUUID().slice(0, 6);
    const statuses = ['pending', 'confirmed', 'completed', 'cancelled', 'pending'] as const;
    const [p1, p2, p3, p4, p5] = statuses.map((status, index) =>
      customerOrder(customer, status, `P${index + 1}-${tag}`)
    );
    await customerOrders(request, fixture.workbench, [p1, p2, p3, p4, p5]);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await openOrders(page);
    const member = `M-${tag}`;
    await createOrder(page, member, 3, [['乙', 3, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);

    // 列表：订单号、来源、下单人、状态、合计与下单时间；用户订单的下单人是脱敏邮箱，成员建的订单没有下单人
    await expect.poll(() => cell(page, p1.number, 'source')).toBe(t('用户'));
    await expect.poll(() => cell(page, p1.number, 'source')).toBe(t('用户'));
    await expect.poll(() => cell(page, p1.number, 'customerEmail')).toBe('c***@example.test');
    await expect.poll(() => cell(page, p1.number, 'status')).toBe(t('待处理'));
    await expect.poll(() => cell(page, p1.number, 'amount')).toBe('20.00');
    await expect.poll(() => cell(page, member, 'source')).toBe(t('成员'));
    await expect.poll(() => cell(page, member, 'source')).toBe(t('成员'));
    await expect.poll(() => cell(page, member, 'customerEmail')).toBe('—');
    for (const number of [p1.number, member]) {
      const [order] = await serverOrders(page, fixture, number);
      await expect.poll(() => cell(page, number, 'placedAt')).toBe(await placedText(page, order.placedAt));
    }
    expect(await count(page, 'orders-pending-customers')).toBe('2');
    await expect(page.getByTestId('orders-pending-customers')).toHaveText(t('待处理 {v0}', { v0: 2 }));
    // 按状态、再按来源筛选
    const filter = async (criteria: [string, string][]) => {
      const grid = page.getByTestId('orders-grid');
      if (await grid.getByTestId('clear-filter').isVisible()) await grid.getByTestId('clear-filter').click();
      if (!criteria.length) return;
      await grid.getByRole('button', { name: t('筛选'), exact: true }).click();
      for (const [index, [field, value]] of criteria.entries()) {
        await page.getByRole('button', { name: t(index ? '+ 条件' : '添加第一个条件'), exact: true }).click();
        const rule = page.locator('.rx-query-rule').nth(index);
        await rule.locator('button[data-rx-query-picker]').first().click();
        await page.locator(`[role="treeitem"][data-rx-field="${field}"]`).click();
        await rule.getByRole('button', { name: t('选择值') }).click();
        await page.getByRole('option', { name: t(value), exact: true }).click();
      }
      await page.getByRole('button', { name: t('确定'), exact: true }).click();
    };
    await filter([['status', '已取消']]);
    await expect.poll(() => orderGrid(page)).toHaveLength(1);
    await expect.poll(() => row(page, p4.number)).toBeDefined();
    await filter([['status', '待处理']]);
    await expect.poll(() => orderGrid(page)).toHaveLength(3);
    await filter([
      ['status', '待处理'],
      ['source', '用户']
    ]);
    await expect.poll(() => orderGrid(page)).toHaveLength(2);
    await expect.poll(() => row(page, member)).toBeUndefined();
    await filter([['source', '成员']]);
    await expect.poll(() => orderGrid(page)).toHaveLength(1);
    await expect.poll(() => row(page, member)).toBeDefined();
    await filter([]);
    await expect.poll(() => orderGrid(page)).toHaveLength(6);

    // 详情：明细的品名、单价与数量，合计，状态与处理备注；备注旁写明下单的用户看得到；明细与金额只读，没有删除入口
    await openDetail(page, p1.number);
    expect(await detailItems(page)).toEqual([['甲', '10.00', '2', '20.00']]);
    await expect(page.getByTestId('orders-detail-facts')).toContainText('20.00');
    await expect(page.getByTestId('orders-detail-facts')).toContainText(t('待处理'));
    await expect(page.getByTestId('orders-note-hint')).toHaveText(t('处理备注对下单用户可见'));
    await expect(page.getByTestId('orders-edit')).toHaveCount(0);
    await expect(page.getByTestId('orders-delete')).toHaveCount(0);
    // 确认并写一句处理备注：推送之前标为未推送、只在此设备
    await page.getByTestId('orders-note-input').fill('今天发货');
    await page.getByTestId('orders-confirm').click();
    await expect.poll(() => cell(page, p1.number, 'marker')).toBe(t('未推送，只在此设备'));
    await expect.poll(() => cell(page, p1.number, 'marker')).toBe(t('未推送，只在此设备'));
    await expect.poll(() => cell(page, p1.number, 'status')).toBe(t('已确认'));
    await expect(page.getByTestId('orders-detail-note')).toContainText('今天发货');
    expect((await serverOrders(page, fixture, p1.number))[0]).toMatchObject({ status: 'pending' });
    expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    expect((await serverOrders(page, fixture, p1.number))[0]).toMatchObject({
      status: 'confirmed',
      note: '今天发货',
      updatedBy: fixture.accounts.editor.id
    });
    await page.getByTestId('orders-complete').click();
    expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    expect((await serverOrders(page, fixture, p1.number))[0]).toMatchObject({
      status: 'completed',
      note: '今天发货',
      updatedBy: fixture.accounts.editor.id
    });

    // 一张已确认、一张待处理的用户订单：取消并写原因，推送
    for (const [order, reason] of [
      [p2, '缺货'],
      [p5, '重复下单']
    ] as const) {
      await openDetail(page, order.number);
      await page.getByTestId('orders-note-input').fill(reason);
      await page.getByTestId('orders-cancel').click();
      await expect.poll(() => cell(page, order.number, 'status')).toBe(t('已取消'));
    }
    expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
    expect((await serverOrders(page, fixture, p2.number))[0]).toMatchObject({ status: 'cancelled', note: '缺货' });
    expect((await serverOrders(page, fixture, p5.number))[0]).toMatchObject({ status: 'cancelled', note: '重复下单' });
    // 已完成与已取消的订单没有任何状态动作；已取消的用户订单对编辑者也没有删除入口
    for (const done of [p3, p4, p2]) {
      await openDetail(page, done.number);
      await expect(page.getByTestId('orders-no-actions')).toBeVisible();
      for (const entry of ['orders-confirm', 'orders-complete', 'orders-cancel', 'orders-note-input', 'orders-delete'])
        await expect(page.getByTestId(entry)).toHaveCount(0);
    }
    // 成员建的订单可以改、可以删
    await openDetail(page, member);
    await expect(page.getByTestId('orders-edit')).toBeVisible();
    await expect(page.getByTestId('orders-delete')).toBeVisible();

    // 另一名成员（管理员）拉取后看到同样的状态与备注；已取消的用户订单有删除入口，删除并推送
    const admin = await asRole(browser, baseURL, request, fixture.accounts.admin);
    try {
      await pullOrders(admin.page);
      await expect.poll(() => cell(admin.page, p1.number, 'status')).toBe(t('已完成'));
      await expect.poll(() => cell(admin.page, p1.number, 'customerEmail')).toBe(customer.email);
      await openDetail(admin.page, p1.number);
      await expect(admin.page.getByTestId('orders-detail-note')).toContainText('今天发货');
      await expect.poll(() => cell(admin.page, p5.number, 'status')).toBe(t('已取消'));
      await openDetail(admin.page, p4.number);
      await admin.page.getByTestId('orders-delete').click();
      expect(await pushOrders(admin.page)).toMatchObject({ applied: 1 });
      expect(await serverOrders(admin.page, fixture, p4.number)).toEqual([]);
    } finally {
      await admin.context.close();
    }
  }
);

test(
  '订单与分支无关：主干上有 2 条未推送的订单修改，依次切到有未推送修改的工作分支、新建一条分支、更新工作分支、回到主干，每一步订单页的列表、未推送标记与条数都不变；实体页的内容与顶栏的 ↑N 随分支变化，订单不计入任何分支的 ↑N（ADMIN-US-287 AC#7）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(request, 0, 'none');
    const tag = randomUUID().slice(0, 6);
    const [work, fresh] = [`工作-${tag}`, `新建-${tag}`];
    const [mine, trunkRecord] = [`分支上的-${tag}`, `主干上的-${tag}`];
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await enterWorkbench(page);
    await createTask(page, work);
    await createRecord(page, '资产分类', { 分类名: mine });
    await expectUnpushed(page, 1);
    await openTrunk(page);
    await openOrders(page);
    await createOrder(page, `R-${tag}`, 4, [['甲', 4, 1]]);
    await createOrder(page, `R2-${tag}`, 5, [['乙', 5, 1]]);
    const snapshot = await orderRows(page);
    expect(snapshot).toHaveLength(2);
    await expectPushable(page, 0);

    // 1. 切到工作分支：实体页是分支上的内容，↑1 只计分支上的修改
    await openBranch(page, work);
    await expectOrdersUnchanged(page, snapshot, 2);
    await expectUnpushed(page, 1);
    await expectPushable(page, 1);
    await expectList(page, '资产分类', 'name', [mine]);
    // 2. 新建一条分支（工作分支的修改留在原分支）
    await createTask(page, fresh);
    await expectOrdersUnchanged(page, snapshot, 2);
    await expectUnpushed(page, 0);
    await expectPushable(page, 0);
    await expectList(page, '资产分类', 'name', []);
    // 3. 主干前进一个版本；回到工作分支，拉取并更新分支
    const admin = await accountContext(browser, baseURL, await freshOtp(request, fixture.accounts.admin));
    try {
      await enterWorkbench(admin.page);
      await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, `主干-${tag}`, insertCategory(trunkRecord));
    } finally {
      await admin.context.close();
    }
    await openBranch(page, work);
    await pullBranch(page);
    await updateBranch(page);
    await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
    await expectOrdersUnchanged(page, snapshot, 2);
    await expectUnpushed(page, 1);
    await expectPushable(page, 1);
    await expectList(page, '资产分类', 'name', [mine, trunkRecord]);
    // 4. 回到主干
    await openTrunk(page);
    await expectOrdersUnchanged(page, snapshot, 2);
    await expectUnpushed(page, 0);
    await expectPushable(page, 0);
    await expectList(page, '资产分类', 'name', [trunkRecord]);
    // 订单照常推送：两条都生效
    await openOrders(page);
    expect(await pushOrders(page)).toEqual({ applied: 2, rejected: 0, unconfirmed: 0 });
  }
);

test(
  '停在工作分支上不回主干：打开订单页、拉取、处理一张用户订单并推送，与在主干上相同；分支的头、分支上的修改与变更请求都不变（ADMIN-US-287 AC#8）',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, request }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(request, 1);
    const tag = randomUUID().slice(0, 6);
    const pending = customerOrder(fixture.extra[0], 'pending', `B-${tag}`);
    await customerOrders(request, fixture.workbench, [pending]);
    const work = `处理-${tag}`;
    const [pushed, local] = [`已推送-${tag}`, `未推送-${tag}`];
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await enterWorkbench(page);
    await createTask(page, work);
    await createRecord(page, '资产分类', { 分类名: pushed });
    await pushBranch(page);
    await createPr(page);
    await createRecord(page, '资产分类', { 分类名: local });
    await expectUnpushed(page, 1);
    const before = await spaceSnapshot(page, fixture, fixture.workbench);
    expect(before.changeRequests).toHaveLength(1);

    await openOrders(page);
    await pullOrders(page);
    await expect.poll(() => cell(page, pending.number, 'status')).toBe(t('待处理'));
    expect(await count(page, 'orders-pending-customers')).toBe('1');
    await openDetail(page, pending.number);
    await page.getByTestId('orders-note-input').fill('分支上处理');
    await page.getByTestId('orders-confirm').click();
    await expect.poll(() => cell(page, pending.number, 'marker')).toBe(t('未推送，只在此设备'));
    expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
    expect((await serverOrders(page, fixture, pending.number))[0]).toMatchObject({
      status: 'confirmed',
      note: '分支上处理',
      updatedBy: fixture.accounts.editor.id
    });
    // 分支的头、分支上的修改与变更请求都不变
    expect(await spaceSnapshot(page, fixture, fixture.workbench)).toEqual(before);
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: work }));
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', [pushed, local]);
  }
);

test(
  '主干在云端有新版本：拉取主干的新版本、把主干恢复到一个历史版本并合并，每一步之后订单页的订单都在、内容不变；订单不出现在主干历史、版本对比与审计日志里（ADMIN-US-287 AC#9）',
  { tag: bilingual.tag },
  async ({ page, request, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(request, 0, 'none');
    const tag = randomUUID().slice(0, 6);
    const [pushed, local] = [`H-${tag}`, `H2-${tag}`];
    await login(page, await freshOtp(request, fixture.accounts.admin));
    await openOrders(page);
    await createOrder(page, pushed, 6, [['甲', 6, 1]]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    await createOrder(page, local, 7, [['乙', 7, 1]]);
    const snapshot = await orderRows(page);
    // 另一名成员让主干前进两个版本
    const titles = [`V1-${tag}`, `V2-${tag}`];
    const heads: string[] = [];
    const merger = await accountContext(browser, baseURL, await freshOtp(request, fixture.accounts.merger));
    try {
      await enterWorkbench(merger.page);
      for (const title of titles) {
        await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, title, insertCategory(title));
        heads.push((await state(merger.page, fixture, fixture.workbench)).head);
      }
    } finally {
      await merger.context.close();
    }
    // 拉取主干的新版本
    await pullBranch(page);
    await expectOrdersUnchanged(page, snapshot, 1);
    // 把主干恢复到第一个版本：新分支「恢复到 合并：V1」
    await openView(page, '历史');
    const version = await openVersionByAddress(page, heads[0]!);
    const restore = version.getByTestId('history-restore');
    await expect(restore).not.toHaveAttribute('aria-disabled', 'true');
    await restore.click();
    await page.getByTestId('history-restore-confirm').getByTestId('history-restore-accept').click();
    const restored = t('恢复到 {v0}', { v0: t('合并：{v0}', { v0: titles[0]! }) });
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: restored }), { timeout: 30_000 });
    await expectOrdersUnchanged(page, snapshot, 1);
    // 推送并合并
    await pushBranch(page);
    await mergeToMain(page);
    await expectOrdersUnchanged(page, snapshot, 1);

    // 订单不出现在主干历史、版本对比与审计日志里
    const [order] = await serverOrders(page, fixture, pushed);
    const mentions = [pushed, local, order.id, 'AdminOrder'];
    const commits = await rows<{ id: string }>(page, fixture, `admin_commits?${scope(fixture.workbench)}&select=id`);
    const changes = await rpc(page, fixture, 'admin_commit_changes', {
      p_team_id: fixture.workbench.teamId,
      p_app_id: fixture.workbench.appId,
      p_commit_ids: commits.map(commit => commit.id),
      p_record_ids: null
    });
    expect(changes.status, JSON.stringify(changes.body)).toBe(200);
    const after = await state(page, fixture, fixture.workbench);
    const recorded = JSON.stringify([changes.body, after]);
    for (const text of mentions) expect(recorded).not.toContain(text);
    // 界面上：合并之后的主干版本与审计页都不提订单
    await openView(page, '历史');
    const latest = await openVersionByAddress(page, after.head);
    await expect(latest.getByTestId('my-changes-row').first()).toBeVisible({ timeout: 20_000 });
    for (const text of [pushed, local]) await expect(latest).not.toContainText(text);
    await openView(page, '审计');
    await expect(page.getByTestId('audit-entry').first()).toBeVisible({ timeout: 20_000 });
    for (const text of [pushed, local]) await expect(page.locator('body')).not.toContainText(text);
  }
);

test(
  '明细是快照：商品甲在主干上被改名并改价、改成内部、删除，又在一条没有合并的分支上被改名，每一轮之后在主干与那条分支上看到的订单明细都是下单时的品名与单价，合计不变（ADMIN-US-287 AC#10）',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, request, browser, baseURL }) => {
    test.setTimeout(360_000);
    const fixture = await roleFixture(request, 1, 'none');
    const tag = randomUUID().slice(0, 6);
    const productId = randomUUID();
    const name = `甲-${tag}`;
    const product = (fields: Record<string, Value> | null): Records =>
      fields ? { [productId]: { entity: 'CatalogItem', fields } } : {};
    const original = { name, category: '家居', price: 10, cost: 4, visibility: 'public' };
    const order = customerOrder(fixture.extra[0], 'pending', `S-${tag}`, [{ name, unitPrice: 10, quantity: 2 }]);
    const admin = await accountContext(browser, baseURL, await freshOtp(request, fixture.accounts.admin));
    try {
      await enterWorkbench(admin.page);
      /** 管理端合并：把商品甲从 `before` 改成 `after`（主干前进一个版本）。 */
      const merge = (title: string, before: Records, after: Records) =>
        mergedElsewhere(
          admin.page,
          fixture,
          fixture.accounts.admin.id,
          `${title}-${tag}`,
          diffRecords(before, after, () => 'catalog')
        );
      await merge('上架', {}, product(original));
      // 用户在主干上买了甲：订单明细是下单时的品名与单价
      await customerOrders(request, fixture.workbench, [order]);
      await login(page, await freshOtp(request, fixture.accounts.editor));
      await enterWorkbench(page);
      await pullBranch(page);
      const branch = `改名-${tag}`;
      await createTask(page, branch);
      await openTrunk(page);
      await openOrders(page);
      await pullOrders(page);
      /** 订单页上这张订单的明细与合计还是下单时的样子。 */
      const asPlaced = async () => {
        await openOrders(page);
        await expect.poll(() => cell(page, order.number, 'amount')).toBe('20.00');
        await openDetail(page, order.number);
        expect(await detailItems(page)).toEqual([[name, '10.00', '2', '20.00']]);
        await expect(page.getByTestId('orders-detail-facts')).toContainText('20.00');
      };
      /** 在主干与那条分支上分别查看。 */
      const onTrunkAndBranch = async () => {
        await asPlaced();
        await openBranch(page, branch);
        await asPlaced();
        await openTrunk(page);
      };
      await onTrunkAndBranch();
      const renamed = { ...original, name: `甲改-${tag}`, price: 15 };
      const internal = { ...renamed, visibility: 'internal' };
      const rounds: [string, Records, Records][] = [
        ['改名改价', product(original), product(renamed)],
        ['改成内部', product(renamed), product(internal)],
        ['删除', product(internal), product(null)]
      ];
      for (const [title, before, after] of rounds) {
        await merge(title, before, after);
        await pullBranch(page);
        await onTrunkAndBranch();
      }
      // 第四轮：在一条没有合并的分支上把甲改名
      await openBranch(page, branch);
      await editRecord(page, '商品', ['name', name], { 名称: [name, `甲又改-${tag}`] });
      await expectUnpushed(page, 1);
      await asPlaced();
      await openTrunk(page);
      await asPlaced();
    } finally {
      await admin.context.close();
    }
  }
);

test(
  '订单的处理备注里有未保存的输入时切换分支被拦下（契约 C07），位置不变、输入原样；保存或放弃输入之后可以切换，已保存未推送的订单修改不受影响（ADMIN-US-287 AC#11）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const tag = randomUUID().slice(0, 6);
    const work = `备注-${tag}`;
    const [saved, noted] = [`T-${tag}`, `T2-${tag}`];
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await enterWorkbench(page);
    await createTask(page, work);
    await openOrders(page);
    await createOrder(page, saved, 1, [['甲', 1, 1]]);
    await createOrder(page, noted, 2, [['乙', 2, 1]]);
    await openDetail(page, noted);
    const note = page.getByTestId('orders-note-input');
    await note.fill('还没保存的备注');
    // 第一次切换被拦下：位置不变，输入原样
    await branchChip(page).click();
    await trunkItem(page).click();
    await expect(unsavedNotice(page)).toBeVisible();
    // 被拦下时回到那条输入（契约 C07）
    await expect(note).toBeFocused();
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: work }));
    await expect(note).toHaveValue('还没保存的备注');
    // 保存输入（只保存处理备注）之后切换成功
    await page.getByTestId('orders-note').click();
    await expect(page.getByTestId('orders-detail-note')).toContainText('还没保存的备注');
    expect(await count(page, 'orders-unpushed')).toBe('3');
    await openTrunk(page);
    await openOrders(page);
    expect(await count(page, 'orders-unpushed')).toBe('3');
    for (const number of [saved, noted])
      await expect.poll(() => cell(page, number, 'marker')).toBe(t('未推送，只在此设备'));
    // 放弃输入的一遍：再写一句不保存，切回工作分支被拦下；清空输入之后切换成功
    await openDetail(page, noted);
    await note.fill('又一句');
    await branchChip(page).click();
    await branchMenuItem(page, work).click();
    await expect(unsavedNotice(page)).toBeVisible();
    await expect(note).toBeFocused();
    // 切换要等一会儿才会发生：等过之后仍在主干
    await page.waitForTimeout(1500);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(note).toHaveValue('又一句');
    await note.fill('');
    await openBranch(page, work);
    await openOrders(page);
    expect(await count(page, 'orders-unpushed')).toBe('3');
    await openDetail(page, noted);
    await expect(page.getByTestId('orders-detail-note')).toContainText('还没保存的备注');
  }
);

test(
  '清理已取消的用户订单：管理员删除第一张已取消的，连同订单项从服务端消失、下单人的订单副本随之删除，另一名成员拉取之后本机也没有；绕过界面删除已完成的被拒；编辑者没有成员管理权，删除第二张已取消的被拒、本机回到云端的状态（ADMIN-US-287 AC#15）',
  { tag: [bilingual.tag, '@local-fixture'] },
  async ({ page, request, browser, baseURL }) => {
    test.slow();
    const fixture: RoleFixture = await roleFixture(request, 1);
    const customer = fixture.extra[0];
    const { admin, editor } = fixture.accounts;
    const tag = randomUUID().slice(0, 6);
    const first = customerOrder(customer, 'cancelled', `C1-${tag}`);
    const second = customerOrder(customer, 'cancelled', `C2-${tag}`);
    const done = customerOrder(customer, 'completed', `F-${tag}`);
    await customerOrders(request, fixture.workbench, [first, second, done]);
    const copies = async () => (await customerCopies(request, customer)).map(copy => copy.id).sort();
    // 夹具与下单命令一样给下单人生成了订单副本
    expect(await copies()).toEqual([first.id, second.id, done.id].sort());

    // 编辑者先持有成员管理权打开订单页（订单库的授权快照里有它）
    await login(page, await freshOtp(request, admin));
    await enterWorkbench(page);
    await setPermissions(page, fixture, editor.id, [...fixture.permissions.editor, 'manage']);
    const editorSession = await asRole(browser, baseURL, request, editor);
    const editorPage = editorSession.page;
    try {
      await pullOrders(editorPage);
      await expect.poll(() => row(editorPage, first.number)).toBeDefined();

      // 管理员在订单页删除第一张已取消的订单并推送：订单与订单项消失，下单人的订单副本随之删除
      await openOrders(page);
      await pullOrders(page);
      const [removed] = await serverOrders(page, fixture, first.number);
      await openDetail(page, first.number);
      await page.getByTestId('orders-delete').click();
      await expect.poll(() => row(page, first.number)).toBeUndefined();
      expect(await pushOrders(page)).toEqual({ applied: 1, rejected: 0, unconfirmed: 0 });
      expect(await serverOrders(page, fixture, first.number)).toEqual([]);
      expect(await serverItems(page, fixture, removed.id)).toEqual([]);
      await expect.poll(copies).toEqual([second.id, done.id].sort());
      // 绕过界面删除已完成的那张：被拒（状态不允许），服务端不变
      const [completed] = await serverOrders(page, fixture, done.number);
      const refused = await orderCommand(page, fixture, admin.id, {
        type: 'delete',
        orderId: completed.id,
        baseRevision: completed.revision
      });
      expect(refused.status, JSON.stringify(refused.body)).toBe(200);
      expect(refused.body).toMatchObject({ status: 'rejected', reason: 'state' });
      expect(await serverOrders(page, fixture, done.number)).toHaveLength(1);
      expect(await serverItems(page, fixture, completed.id)).toHaveLength(1);

      // 编辑者的成员管理权被收回，此设备的授权快照来不及刷新：本机照旧记下删除第二张已取消的订单，推送被服务端拒绝
      const release = await failGrants(editorPage);
      try {
        await setPermissions(page, fixture, editor.id, fixture.permissions.editor);
        await openDetail(editorPage, second.number);
        await editorPage.getByTestId('orders-delete').click();
        await expect.poll(() => row(editorPage, second.number)).toBeUndefined();
        expect(await pushOrders(editorPage)).toEqual({ applied: 0, rejected: 1, unconfirmed: 0 });
      } finally {
        await release();
      }
      const rejected = rejectedItems(editorPage);
      await expect(rejected).toHaveCount(1);
      await expect(rejected).toHaveAttribute('data-reason', 'forbidden');
      await expect(rejected).toContainText(second.number);
      // 本机回到云端的状态：订单还在、已取消、没有本机标记
      await expect.poll(() => cell(editorPage, second.number, 'marker')).toBe('');
      await expect.poll(() => cell(editorPage, second.number, 'status')).toBe(t('已取消'));
      expect(await serverOrders(page, fixture, second.number)).toHaveLength(1);
      // 另一名成员拉取：第一张没有了，另两张还在
      await pullOrders(editorPage);
      await expect.poll(() => row(editorPage, first.number)).toBeUndefined();
      await expect.poll(() => row(editorPage, second.number)).toBeDefined();
      await expect.poll(() => row(editorPage, done.number)).toBeDefined();
    } finally {
      await editorSession.context.close();
    }
    expect(await copies()).toEqual([second.id, done.id].sort());
  }
);

test('独立订单库复用资产列表的字段排序、分组、行内编辑和撤销（ADMIN-US-289、US-550）', async ({ page, request }) => {
  test.slow();
  const fixture = await roleFixture(request);
  await login(page, await freshOtp(request, fixture.accounts.editor));
  await openOrders(page);
  const number = `L-${randomUUID().slice(0, 6)}`;
  await createOrder(page, number, 20, [['台灯', 10, 2]]);
  await page.getByTestId('orders-close-detail').click();
  const grid = page.getByTestId('orders-grid');
  const canvas = grid.locator('canvas').first();
  await grid.getByRole('button', { name: '字段配置', exact: true }).click();
  await page.getByRole('switch', { name: '显示用户邮箱' }).uncheck();
  await expect.poll(() => orderGrid(page).then(rows => Object.keys(rows[0].cells))).not.toContain('customerEmail');
  const handle = page.getByRole('button', { name: '拖动来源排序' });
  await handle.press('ArrowUp');
  await expect.poll(() => orderGrid(page).then(rows => Object.keys(rows[0].cells)[1])).toBe('source');
  await page.keyboard.press('Escape');
  await grid.getByRole('button', { name: '分组', exact: true }).click();
  await page.getByRole('combobox', { name: '分组字段' }).click();
  await page.getByRole('option', { name: '来源', exact: true }).click();
  await page.keyboard.press('Escape');
  const rowCount = () =>
    canvas.evaluate(el => (el as unknown as { __vtable__: { rowCount: number } }).__vtable__.rowCount);
  await expect.poll(rowCount).toBe(3);
  // 收起第一个分组。表格随数据重新设置记录（setRecords）时分组回到展开，新建订单之后列表可能还在跟上数据：
  // 看分组的状态，没收起就再收一次（只在展开时切换，不会来回开合），直到只剩表头与分组行
  const collapseFirstGroup = () =>
    canvas.evaluate(el => {
      const table = (
        el as unknown as {
          __vtable__: {
            getHierarchyState(col: number, row: number): string;
            toggleHierarchyState(col: number, row: number): void;
          };
        }
      ).__vtable__;
      if (table.getHierarchyState(1, 1) === 'expand') table.toggleHierarchyState(1, 1);
    });
  await expect
    .poll(async () => {
      await collapseFirstGroup();
      return rowCount();
    })
    .toBe(2);
  await grid.getByRole('button', { name: /^分组/ }).click();
  await page.getByRole('combobox', { name: '分组字段' }).click();
  await page.getByRole('option', { name: '不分组', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect.poll(rowCount).toBe(2);
  await expect.poll(() => cell(page, number, 'amount')).toBe('20.00');
  const position = await canvas.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const table = (
      el as unknown as {
        __vtable__: {
          colCount: number;
          getHeaderField(col: number, row: number): string;
          scenegraph: {
            getCell(col: number, row: number): { globalAABBBounds: { x1: number; x2: number; y1: number; y2: number } };
          };
        };
      }
    ).__vtable__;
    const column = Array.from({ length: table.colCount }, (_, i) => i).find(
      i => table.getHeaderField(i, 0) === 'amount'
    )!;
    const { x1, x2, y1, y2 } = table.scenegraph.getCell(column, 1).globalAABBBounds;
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  });
  await canvas.click({ position });
  await canvas.dblclick({ position });
  const amount = page.locator('input[data-slot=number-input-control]:visible');
  await expect(amount).toBeFocused();
  await amount.fill('35');
  await expect(amount).toHaveValue('35');
  await amount.press('Enter');
  await expect.poll(() => cell(page, number, 'amount')).toBe('35.00');
  await grid.getByRole('button', { name: /^撤销/ }).click();
  await expect.poll(() => cell(page, number, 'amount')).toBe('20.00');
  await grid.getByRole('button', { name: /^重做/ }).click();
  await expect.poll(() => cell(page, number, 'amount')).toBe('35.00');
  await expectUnpushed(page, 0);
  expect(await count(page, 'orders-unpushed')).toBe('2');
});
