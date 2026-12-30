import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import {
  bilingual,
  branchChip,
  closeBranchMenu,
  createPr,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  expectList,
  expectUnpushed,
  fillField,
  login,
  openBranch,
  openBranchMenu,
  openPr,
  prShown,
  pushBranch,
  t,
  unsavedInput
} from '../support/index.js';

/**
 * 工作分支（ADMIN-US-249）切换与新建前的拦截：三个 Playwright 项目跑同一份文件（AC#25）。
 */

const unsavedNotice = (page: Page) =>
  page.getByText(t('先在编辑界面里保存或取消未保存的输入'), { exact: true }).first();
const formInput = (page: Page) =>
  page.getByRole('group', { name: new RegExp(`^${t('分类名')}( \\*)?$`) }).locator('input');
/** 芯片下拉里的「主干」那一项。 */
const trunkItem = (page: Page) =>
  page
    .getByTestId('branch-menu')
    .getByTestId('branch-menu-item')
    .filter({ hasText: new RegExp(`^${t('主干')}$`) });

test(
  '实体表单里有未保存的输入：在芯片下拉里切换分支与「新建分支…」都被拦下，位置不变，焦点回到表单、输入原样；取消后可以切换（AC#19）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await entityTab(page, '资产分类');
    await editor(page)
      .getByRole('button', { name: t('+ 新增'), exact: true })
      .click();
    await fillField(page, '分类名', '没保存的分类');
    await expect(unsavedInput(page)).toHaveCount(0);
    // 对话框是模态的：鼠标点不到顶栏，这里直接派发点击
    await branchChip(page).dispatchEvent('click');
    await trunkItem(page).dispatchEvent('click');
    await expect(unsavedNotice(page)).toBeVisible();
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await expect(formInput(page)).toBeFocused();
    await expect(formInput(page)).toHaveValue('没保存的分类');
    await branchChip(page).dispatchEvent('click');
    await page.getByTestId('branch-new').dispatchEvent('click');
    await expect(page.getByTestId('branch-dialog')).toHaveCount(0);
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await expect(formInput(page)).toBeFocused();
    await expect(formInput(page)).toHaveValue('没保存的分类');
    // 取消输入之后切换成功
    await page.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(unsavedInput(page)).toHaveCount(0);
    await branchChip(page).click();
    await trunkItem(page).click();
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  }
);

test(
  '分支的变更请求被别人合并：不刷新即起遮罩写明未推送的修改在拉取时搬走，选「继续编辑」后芯片标「已合并」；切到主干再切回，未推送的修改还在（AC#17，合并后的落地随 ADMIN-US-235 AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '乙');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    await expect(prShown(page, '乙', t('待审核'))).toBeVisible();
    await createRecord(page, '资产分类', { 分类名: '未推送的' });
    await expectUnpushed(page, 1);
    // 合并者在另一个上下文里合并它
    const context = await browser.newContext({ baseURL });
    const merger = await context.newPage();
    await login(merger, fixture.accounts.merger);
    await enterWorkbench(merger);
    await openPr(merger, `乙 · ${t('待审核')}`);
    // 送审时服务端已生成合并预览（ADMIN-US-262），打开即可合并
    await expect(merger.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
    await expect(merger.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
    await merger.getByTestId('pr-merge').click();
    // 合并是一条服务端命令，完成后还要重读变更请求列表：机器忙时两者合计会超过默认的 5 秒
    await expect(prShown(merger, '乙', t('已合并'))).toBeVisible({ timeout: 30_000 });
    await context.close();
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await expect(gate).toContainText(t('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支'));
    await gate.getByTestId('merged-gate-continue').click();
    await expect(gate).toHaveCount(0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged');
    await expect(branchChip(page)).toContainText(t('已合并'));
    // 分支菜单是纯列表（D-35）：不写说明，乙仍列在可切换的分支里、只写名称，还留着「另存为新分支…」（同步按钮此刻是「拉取」）
    const menu = await openBranchMenu(page);
    await expect(menu.getByTestId('branch-context')).toHaveCount(0);
    const yi = menu.getByTestId('branch-menu-item').filter({ hasText: new RegExp(`^乙$`) });
    await expect(yi).toHaveAttribute('data-branch-state', 'merged');
    await expect(yi).not.toHaveAttribute('aria-disabled', 'true');
    await expect(menu.getByTestId('branch-fork')).toBeVisible();
    await closeBranchMenu(page);
    await branchChip(page).click();
    await trunkItem(page).click();
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await openBranch(page, '乙');
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['已推送的', '未推送的']);
  }
);
