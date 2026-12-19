import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { settleAnimations } from '../app/app-support.js';
import { roleFixture } from '../fixtures.js';
import {
  act,
  bilingual,
  createRecord,
  createTask,
  enterWorkbench,
  login,
  openPushBox,
  openView,
  t
} from '../support/index.js';
import { chooseItem, selectTrigger } from '../support/ui-sdk.js';

/**
 * 协作界面的控件换成 ui-sdk 之后的 axe 走查（ADMIN-US-278 AC#8）：展开的下拉、模态对话框、开关与复选框各在真实的协作页面上扫一遍，
 * 零违规。三个 Playwright 项目跑同一份文件，带 `@bilingual` 标签的在英文项目里再跑一遍。
 */

/** 扫描 `selector` 范围内的 axe 违规，读成「规则：元素」；先等弹层的入场动画结束，免得动画途中混灰的前景色报假的对比度违规。 */
async function violations(page: Page, selector: string): Promise<string[]> {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations.map(
    violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`
  );
}

/** 成员表里一名成员的那一行（选择器，axe 的扫描范围用）。 */
const memberRow = (id: string) => `[data-testid="member-row"][data-member-id="${id}"]`;

test(
  '成员与权限：展开的角色下拉、自定义成员的六项权限复选框、改角色的确认对话框 axe 零违规（ADMIN-US-278 AC#8）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    const { admin, editor, viewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 自定义成员（权限组合不等于任何角色）：展开折叠区后是六项权限的复选框
    await act(page, fixture.workbench, {
      type: 'member',
      userId: editor.id,
      permissions: ['read', 'comment', 'merge'],
      active: true,
      expectedGeneration: 1
    });
    await openView(page, '成员与权限');
    const row = page.locator(memberRow(viewer.id));
    await expect(row).toBeVisible();
    // 下拉展开：真实浏览器有顶层（top layer），选项列表留在 ui-select 里；焦点在列表里时与数据无关的重绘推迟
    const trigger = selectTrigger(row.getByTestId('member-role'));
    await trigger.click();
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('listbox')).toBeVisible();
    expect(await violations(page, '[role="listbox"]'), '展开的角色下拉').toEqual([]);
    expect(await violations(page, memberRow(viewer.id)), '下拉展开时它所在的一行').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toBeHidden();
    await expect(trigger).toBeFocused();
    // 自定义成员的六项权限复选框
    const custom = page.locator(memberRow(editor.id));
    await custom.getByTestId('member-custom').locator('summary').click();
    await expect(custom.getByRole('checkbox')).toHaveCount(6);
    expect(await violations(page, memberRow(editor.id)), '自定义权限的复选框').toEqual([]);
    // 改角色的确认对话框
    await chooseItem(trigger, 'editor');
    await row.getByTestId('member-save').click();
    const dialog = page.getByTestId('member-confirm');
    await expect(dialog.getByRole('dialog')).toBeVisible();
    expect(await violations(page, '[data-testid="member-confirm"]'), '改角色的确认对话框').toEqual([]);
  }
);

test(
  '主干保护：多级审批下的审核人复选框、「等待前面所有阶段」与保留已有批准两个开关 axe 零违规（ADMIN-US-278 AC#8）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await openView(page, '主干保护');
    await expect(page.getByTestId('protection-page')).toBeVisible();
    await page.getByRole('radio', { name: t('多级审批'), exact: true }).check();
    await page.getByTestId('stage-add').click();
    const second = page.getByTestId('stage-card').nth(1);
    await expect(second.getByTestId('stage-reviewer').first()).toHaveAttribute('role', 'checkbox');
    const waits = second.getByLabel(t('等待前面所有阶段'), { exact: true });
    await expect(waits).toHaveAttribute('role', 'switch');
    await waits.check();
    await expect(page.getByTestId('keep-approvals-toggle')).toHaveAttribute('role', 'switch');
    expect(await violations(page, '[data-testid="protection-page"]'), '主干保护页').toEqual([]);
  }
);

test(
  '推送弹窗：模态对话框 axe 零违规，打开后焦点在说明框上（ADMIN-US-278 AC#8）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '控件走查');
    await createRecord(page, '资产分类', { 分类名: '走查' });
    // 等同步按钮成为可用的「推送」再点；弹窗读出清单之后焦点在说明框上（openPushBox 里核对）
    await openPushBox(page);
    expect(await violations(page, '[data-testid="push-dialog"]'), '推送弹窗').toEqual([]);
  }
);
