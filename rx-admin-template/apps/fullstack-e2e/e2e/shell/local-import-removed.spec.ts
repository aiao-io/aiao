import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import { bilingual, editor, enterWorkbench, entityTab, expectList, login, logout, t } from '../support/index.js';

/**
 * 「从本机数据导入…」已移除（D-28，接替 ADMIN-US-239 AC#5～AC#8 与 ADMIN-US-240 AC#2 里的导入入口）：工作台的实体页、实体空态与预览都没有
 * 导入入口，空态只说明如何新增。三个 Playwright 项目跑同一份文件，中文与英文各一遍。移除之后不再有这几句文案的词条，所以按两种语言的原文直接核对。
 * 本机工作台库下线之后（ADMIN-US-267）界面上无法再往本机库存记录；「设备上留有旧本机库时工作台不导入、不上传、不出现它的记录」由
 * e2e/shell/local-decommission.spec.ts 直接在 IndexedDB 里放旧库来核对，这里只核对入口与文案不在。
 */

const importText = /从本机数据导入|Import from local data/;
const emptyState = (page: Page) => page.getByTestId('space-empty-state');

/** 页面上没有任何导入入口：按钮、空态里的入口、预览对话框与文案都不在。 */
async function expectNoImport(page: Page) {
  await expect(page.getByRole('button', { name: importText })).toHaveCount(0);
  await expect(page.getByTestId('space-empty-import')).toHaveCount(0);
  await expect(page.getByTestId('import-preview')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(importText);
}

test(
  '「从本机数据导入」已移除（D-28）：编辑者的实体页、代表页与实体空态都没有导入入口与导入文案，空态只说明用「+ 新增」录入；只读成员同样没有入口（ADMIN-US-239 AC#5、AC#7）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 编辑者：没有记录的实体在列表里给内置空态，只说明如何新增（三端一致）
    await entityTab(page, '资产分类');
    await expect(emptyState(page)).toHaveCount(0);
    await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    await expectNoImport(page);
    await expectList(page, '资产分类', 'name', []);
    // 代表页 /entities/assets/Asset 同样没有入口
    await page.goto('/entities/assets/Asset');
    await expect(editor(page).locator('canvas').first()).toBeVisible();
    await expectNoImport(page);
    // 只读成员：空态写明有编辑权的成员可以添加，没有动作，也没有导入入口
    await logout(page);
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await entityTab(page, '资产分类');
    await expect(emptyState(page)).toBeVisible();
    await expect(emptyState(page)).toHaveAttribute('role', 'status');
    await expect(emptyState(page)).toContainText(t('有编辑权的成员可以添加记录'));
    await expect(emptyState(page).getByRole('button')).toHaveCount(0);
    await expectNoImport(page);
  }
);
