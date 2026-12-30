import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { bilingual, freshOtp, login, settleAnimations } from '../support/index.js';
import {
  createOrder,
  editOrder,
  newOrderButton,
  openDetail,
  openOrders,
  orderCommand,
  pullOrders,
  pushOrders,
  rejectedItems,
  serverOrders
} from './orders-support.js';

/**
 * 订单页（ADMIN-US-284 AC#16、ADMIN-US-287 AC#13）纳入既有的无障碍检查：空列表、带本机标记的列表与订单详情（含处理备注的输入框）、
 * 新建订单的对话框、被拒清单各扫一遍，axe 零违规。三个 Playwright 项目跑同一份文件，带 `@bilingual` 在英文项目里再跑一遍。
 */

/** 扫描 `selector` 范围内的 axe 违规，读成「规则：元素」；先等入场动画结束，免得动画途中混灰的前景色报假的对比度违规。 */
async function violations(page: Page, selector: string): Promise<string[]> {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations.map(
    violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`
  );
}

const pageScope = '[data-testid="orders-page"]';

test(
  '订单页：空列表、带本机标记的列表与订单详情、新建订单的对话框、被拒清单 axe 零违规（ADMIN-US-284 AC#16、ADMIN-US-287 AC#13）',
  { tag: bilingual.tag },
  async ({ page, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const editor = fixture.accounts.editor;
    await login(page, await freshOtp(request, editor));
    await openOrders(page);
    await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    expect(await violations(page, pageScope), '空列表').toEqual([]);

    // 列表：一张已生效、一张未推送；打开已生效的那张的详情（明细、处理备注与输入框、动作）
    const tag = randomUUID().slice(0, 6);
    const [applied, local] = [`Y-${tag}`, `Y2-${tag}`];
    await createOrder(page, applied, 30, [
      ['甲', 10, 1],
      ['乙', 20, 1]
    ]);
    expect(await pushOrders(page)).toMatchObject({ applied: 1 });
    await pullOrders(page);
    await createOrder(page, local, 5, [['丙', 5, 1]]);
    await openDetail(page, applied);
    await expect(page.getByTestId('orders-note-input')).toBeVisible();
    expect(await violations(page, pageScope), '列表与订单详情').toEqual([]);

    // 新建订单的对话框（带一行订单项）
    await newOrderButton(page).click();
    const form = page.getByTestId('orders-form');
    await expect(form).toBeVisible();
    await form.getByTestId('orders-form-item-add').click();
    expect(await violations(page, '[data-testid="orders-form"]'), '新建订单的对话框').toEqual([]);
    await form.getByTestId('orders-form-cancel').click();
    await expect(form).toHaveCount(0);

    // 被拒清单：云端已删掉这张订单（绕过界面以自己的会话删除），本机照旧改金额再推送，被拒（云端已不存在）
    const [order] = await serverOrders(page, fixture, applied);
    const removed = await orderCommand(page, fixture, editor.id, {
      type: 'delete',
      orderId: order.id,
      baseRevision: order.revision
    });
    expect(removed.body).toMatchObject({ status: 'applied' });
    await editOrder(page, applied, { amount: 31 });
    expect(await pushOrders(page)).toMatchObject({ rejected: 1 });
    await expect(rejectedItems(page)).toHaveCount(1);
    expect(await violations(page, pageScope), '被拒清单与推送汇总').toEqual([]);
  }
);
