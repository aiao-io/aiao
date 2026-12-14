import type { Page } from '@playwright/test';
import { openSearch } from '../support/collaboration.js';
import { enterWorkbench } from '../support/index.js';
import {
  expect,
  expectActionIcon,
  expectFilteredCount,
  expectListHasRows,
  fillField,
  gotoWorkbench,
  openApp,
  openCreateDialog,
  selectRelationOption,
  test
} from './app-support.js';

/**
 * ADMIN-US-101（D-13）：资产样例之外的第二组业务——planning 夹具（项目 → 里程碑，命名空间 `planning`）——按同一条路径接入后，
 * 导航、列表、表单、关联筛选、搜索与命令面板、Dashboard、刷新重开与备份恢复都贯通；默认资产的回归由其余用例覆盖。
 *
 * @remarks 由 `apps/react-e2e/src/planning-domain.spec.ts` 移来（ADMIN-US-267 步骤一）：改跑全栈基座，以夹具编辑者登录、在共享工作台的
 * 站点根地址上跑，断言不变，只换地址与定位（搜索、概览是工作台的页面，侧栏是工作台菜单）。按 AC#9 删去两类断言：概览的「最近活动」一条，
 * 与 AC#3 末段的备份恢复步骤（D-29：工作台没有备份恢复，导出与云端重建由 ADMIN-US-268 另行验收）。
 */

/** 经「+ 新增」对话框落一个项目。 */
async function createProject(page: Page, title: string): Promise<void> {
  await openCreateDialog(page);
  await fillField(page, '项目名', title);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 经「+ 新增」对话框落一个里程碑（所属项目是必填的关联选择）。 */
async function createMilestone(page: Page, label: string, project: string): Promise<void> {
  await openCreateDialog(page);
  await fillField(page, '名称', label);
  await selectRelationOption(page, '项目', project);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 两个项目、各一个里程碑。 */
async function seedPlanning(page: Page): Promise<void> {
  await gotoWorkbench(page, '/entities/planning/Project');
  await createProject(page, '星河改版');
  await createProject(page, '极光迁移');
  await gotoWorkbench(page, '/entities/planning/Milestone');
  await createMilestone(page, '灰度上线', '星河改版');
  await createMilestone(page, '数据割接', '极光迁移');
}

test.describe('第二组业务：planning 夹具（ADMIN-US-101）', () => {
  test('AC#1 导航给出非 assets 命名空间的实体、不暴露系统实体；列表、表单与关联筛选可用', async ({
    page,
    workbench
  }) => {
    await openApp(page, workbench, '/entities/planning/Project');
    const catalog = page.getByTestId('admin-menu');
    // 工作台菜单实体组的链接；有未推送的修改时可访问名称后面跟着条数，按子串匹配；导航里只有业务实体，没有 rxdb 命名空间的系统实体
    // 资产三个、planning 两个与商品一个（ADMIN-US-282）
    await expect(catalog.getByTestId('space-entity-nav-link')).toHaveCount(6);
    await expect(catalog.getByTestId('space-entity-nav-link')).toContainText([
      '资产',
      '资产分类',
      '维护记录',
      '里程碑',
      '项目',
      '商品'
    ]);
    await seedPlanning(page);
    await expectListHasRows(page, { name: '灰度上线' });

    // 详情显示关联字段的值：里程碑的所属项目
    const view = await expectActionIcon(page, 'view-action');
    await page.mouse.click(view.x, view.y);
    await expect(page.getByRole('group', { name: '名称' }).getByRole('textbox')).toHaveValue(/灰度上线|数据割接/);
    await expect(page.getByRole('group', { name: '项目' }).getByRole('combobox')).toHaveText(/星河改版|极光迁移/);
    await page.getByRole('button', { name: '关闭' }).click();

    // 关联筛选：按所属项目的项目名定位里程碑
    await page.getByRole('button', { name: '筛选' }).click();
    await page.getByRole('button', { name: '添加第一个条件' }).click();
    const rule = page.locator('.rxdb-query-rule').first();
    await rule.locator('button[data-rxdb-query-picker]').first().click();
    await page.locator('[role="treeitem"][data-rxdb-field="project"]').click();
    await page.locator('[role="treeitem"][data-rxdb-field="project.name"]').click();
    await rule.locator('button[data-rxdb-query-picker]').nth(1).click();
    await page.locator('[role="option"][data-rxdb-option="contains"]').click();
    await rule.locator('input[placeholder="输入值"]').fill('极光');
    await page.getByRole('button', { name: '确定' }).click();
    await expectFilteredCount(page, 1);
    const filtered = await expectActionIcon(page, 'view-action');
    await page.mouse.click(filtered.x, filtered.y);
    await expect(page.getByRole('group', { name: '名称' }).getByRole('textbox')).toHaveValue('数据割接');
    await expect(page.getByRole('group', { name: '项目' }).getByRole('combobox')).toHaveText('极光迁移');
  });

  test('AC#2 搜索页与命令面板用新实体的元数据，命中后跳到正确的实体页', async ({ page, workbench }) => {
    await openApp(page, workbench, '/entities/planning/Project');
    await seedPlanning(page);

    await openSearch(page);
    const results = page.getByTestId('search-result');
    await page.getByTestId('search-input').fill('星河改版');
    await expect(results).toHaveCount(1);
    await expect(results).toContainText('项目 · 项目名');
    await expect(results).toContainText('星河改版');

    await page.keyboard.press('ControlOrMeta+k');
    await page.getByTestId('admin-palette-input').fill('灰度上线');
    const option = page.getByTestId('admin-palette-option').filter({ hasText: '里程碑 · 名称' });
    await expect(option).toContainText('灰度上线');
    await option.click();
    await expect(page).toHaveURL(/\/entities\/planning\/Milestone$/);
    await expect(page.getByTestId('admin-palette')).toBeHidden();
    await expectListHasRows(page, { name: '灰度上线' });
  });

  test('AC#3 编辑、筛选、Dashboard、刷新重开与备份恢复：新业务的数据闭环', async ({ page, workbench }) => {
    await openApp(page, workbench, '/entities/planning/Project');
    await seedPlanning(page);

    // 编辑：查看即编辑模式，改名保存
    const edit = await expectActionIcon(page, 'view-action');
    await page.mouse.click(edit.x, edit.y);
    const label = page.getByRole('group', { name: '名称' }).getByRole('textbox');
    await expect(label).toHaveValue(/灰度上线|数据割接/);
    const original = await label.inputValue();
    await fillField(page, '名称', `${original}（已调整）`);
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
    await expectListHasRows(page, { name: `${original}（已调整）` });

    // Dashboard：planning 的两张统计卡（工作台的概览，统计卡按 `命名空间/实体名` 定位）
    await page.getByTestId('space-dashboard').first().click();
    await expect(page.getByTestId('database-connection-status')).toHaveAttribute('title', '数据库已连接');
    await expect(page.locator('[data-testid="dashboard-metric-card"][data-entity="planning/Project"]')).toContainText(
      '2'
    );
    await expect(page.locator('[data-testid="dashboard-metric-card"][data-entity="planning/Milestone"]')).toContainText(
      '2'
    );
    await expect(page.getByTestId('dashboard-total')).toContainText('记录总数：4');
    await page.locator('[data-testid="dashboard-metric-card"][data-entity="planning/Milestone"]').click();
    await expect(page).toHaveURL(/\/entities\/planning\/Milestone$/);

    // 刷新重开之后数据仍在
    await page.reload();
    await enterWorkbench(page);
    await expectListHasRows(page, { name: `${original}（已调整）` });
  });
});
