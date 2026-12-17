import type { Page } from '@playwright/test';
import { createCategory, expect, expectActionIcon, fillField, openApp, openCreateDialog, test } from './app-support.js';

/**
 * 实体列表的视图操作：新增对话框拖动、字段配置、排序、分组与弹层定位。
 *
 * @remarks 由 `apps/react-e2e/src/list-view.spec.ts` 移来（ADMIN-US-267 步骤一）：改跑全栈基座，以夹具编辑者登录、在共享工作台的
 * `/entities/assets/AssetCategory` 上跑，断言不变，只换地址与定位。
 */

async function snapshot(page: Page) {
  return page
    .getByTestId('entity-shell')
    .locator('canvas')
    .first()
    .evaluate(element => {
      interface Table {
        colCount: number;
        rowCount: number;
        records: Array<Record<string, unknown>>;
        getHeaderField(col: number, row: number): unknown;
        getRecordByCell(col: number, row: number): Record<string, unknown>;
      }
      const table = (element as unknown as { __vtable__: Table }).__vtable__;
      const groups = Array.from({ length: table.rowCount - 1 }, (_, index) =>
        table.getRecordByCell(1, index + 1)
      ).filter(record => record?.['vtableMerge'] === true);
      return {
        rowCount: table.rowCount,
        fields: Array.from({ length: table.colCount }, (_, col) => table.getHeaderField(col, 0)),
        names: table.records
          .flatMap(record =>
            record['vtableMerge'] === true ? (record['children'] as Array<Record<string, unknown>>) : [record]
          )
          .map(record => record['name']),
        groups: groups.map(record => ({
          value: record['vtableMergeName'],
          count: (record['children'] as unknown[]).length
        }))
      };
    });
}

async function expectSnapshot(
  page: Page,
  assertion: (value: Awaited<ReturnType<typeof snapshot>>) => void
): Promise<void> {
  await expect(async () => assertion(await snapshot(page))).toPass({ timeout: 10000 });
}

async function chooseViewOption(page: Page, label: string, name: string): Promise<void> {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name, exact: true }).click();
}

test('新增对话框拖到视口边缘后仍可取消', async ({ page, workbench }) => {
  await openApp(page, workbench, '/entities/assets/AssetCategory');
  await openCreateDialog(page);

  const dialog = page.getByRole('dialog');
  const titleBox = await dialog.locator('span.cursor-grab').boundingBox();
  const viewport = page.viewportSize();
  expect(titleBox).not.toBeNull();
  expect(viewport).not.toBeNull();

  await page.mouse.move(titleBox!.x + titleBox!.width / 2, titleBox!.y + titleBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(viewport!.width - 1, viewport!.height - 1, { steps: 10 });
  await page.mouse.up();

  await expect(dialog).toBeVisible();
  const movedBox = await dialog.boundingBox();
  expect(movedBox).not.toBeNull();
  expect(movedBox!.y).toBeGreaterThan(titleBox!.y);
  expect(movedBox!.x + movedBox!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(movedBox!.y + movedBox!.height).toBeLessThanOrEqual(viewport!.height + 1);

  const cancel = dialog.getByRole('button', { name: '取消', exact: true });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await cancel.click();
  await expect(dialog).toHaveCount(0);

  await openCreateDialog(page);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('字段配置、排序和空值分组在真实表格中可操作，分组后仍可编辑', async ({ page, workbench }) => {
  await openApp(page, workbench, '/entities/assets/AssetCategory');
  await createCategory(page, 'beta');
  await createCategory(page, 'alpha');

  await page.getByText('字段配置', { exact: true }).click();
  await page.getByLabel('显示说明', { exact: true }).uncheck();
  await expectSnapshot(page, value => expect(value.fields.includes('description')).toBe(false));
  await page.getByLabel('显示说明', { exact: true }).check();
  const source = await page.getByRole('button', { name: '拖动分类名排序', exact: true }).boundingBox();
  const target = await page.getByRole('button', { name: '拖动ID排序', exact: true }).boundingBox();
  expect(source).not.toBeNull();
  expect(target).not.toBeNull();
  await page.mouse.move(source!.x + source!.width / 2, source!.y + source!.height / 2);
  await page.mouse.down();
  await page.mouse.move(target!.x + target!.width / 2, target!.y + target!.height / 2, { steps: 8 });
  const placeholder = page.locator('[data-list-view-fields] > [data-rx-drop-placeholder]');
  await expect(placeholder).toBeVisible();
  await expect(placeholder).toHaveCSS('height', '40px');
  await expect(page.locator('[data-rx-drag-preview]')).toHaveText(/分类名/);
  await expect(page.locator('[data-list-view-field]').first()).toBeVisible();
  await expect(page.locator('[data-rx-drag-preview]')).toHaveText(/分类名/);
  await expect(page.locator('[data-list-view-field]').first()).toBeVisible();
  await page.mouse.up();
  await expect(placeholder).toHaveCount(0);
  await expect(page.locator('[data-rx-drag-preview]')).toHaveCount(0);
  await expect(page.locator('[data-rx-drag-preview]')).toHaveCount(0);
  await expectSnapshot(page, value => expect(value.fields[1]).toBe('name'));

  await page.getByText('排序', { exact: true }).click();
  await chooseViewOption(page, '添加排序字段', '分类名');
  await expectSnapshot(page, value => expect(value.names).toEqual(['alpha', 'beta']));
  await chooseViewOption(page, '分类名排序方向', '降序');
  await expectSnapshot(page, value => expect(value.names).toEqual(['beta', 'alpha']));

  await page.getByText('分组', { exact: true }).click();
  await chooseViewOption(page, '分组字段', '说明');
  await expectSnapshot(page, value => expect(value.groups).toEqual([{ value: null, count: 2 }]));
  await page.getByText('分组 1', { exact: true }).click();
  // 列表数据重新推送时表格整体 setRecords，分组回到默认的展开：只切一次再等结果，碰上这次重推就一直停在展开
  // （CI 上 React 端出现过）。所以每次重试先读当前状态、不是目标才切，切换与行数断言一起重试。
  const setGroupExpanded = (expanded: boolean, rowCount: number) =>
    expect(async () => {
      const count = await page
        .getByTestId('entity-shell')
        .locator('canvas')
        .first()
        .evaluate((element, wanted) => {
          interface GroupTable {
            rowCount: number;
            getHierarchyState(col: number, row: number): string;
            toggleHierarchyState(col: number, row: number): void;
          }
          const table = (element as unknown as { __vtable__: GroupTable }).__vtable__;
          if ((table.getHierarchyState(1, 1) === 'expand') !== wanted) table.toggleHierarchyState(1, 1);
          return table.rowCount;
        }, expanded);
      expect(count).toBe(rowCount);
    }).toPass({ timeout: 10000 });
  await setGroupExpanded(false, 2);
  await setGroupExpanded(true, 4);
  const view = await expectActionIcon(page, 'view-action', 2);
  await page.mouse.click(view.x, view.y);
  await expect(page.getByRole('group', { name: '分类名' }).getByRole('textbox')).toHaveValue('beta');
  await fillField(page, '分类名', 'beta-edited');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expectSnapshot(page, value => expect(value.names).toContain('beta-edited'));

  await page.getByText('分组 1', { exact: true }).click();
  await chooseViewOption(page, '分组字段', '不分组');
  await expectSnapshot(page, value => expect(value.groups).toEqual([]));
  await page.getByText('分组', { exact: true }).click();

  // 侧栏底部是账号块（折叠开关移到顶栏）：折叠开关是顶栏的 admin-menu-toggle
  await page.getByTestId('admin-menu-toggle').click();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByText('字段配置', { exact: true }).click();
  const checkbox = page.getByLabel('显示说明', { exact: true });
  await expect(checkbox).toBeInViewport();
  await checkbox.uncheck();
  await expectSnapshot(page, value => expect(value.fields.includes('description')).toBe(false));
});

test('字段开关和排序分组弹层在桌面及窄屏完整可见，支持 Escape 关闭', async ({ page, workbench }) => {
  await openApp(page, workbench, '/entities/assets/AssetCategory');
  await createCategory(page, '弹层定位');
  // 侧栏底部是账号块（折叠开关移到顶栏）：折叠开关是顶栏的 admin-menu-toggle
  await page.getByTestId('admin-menu-toggle').click();
  await page.getByRole('button', { name: '字段配置', exact: true }).click();
  await expect(page.getByRole('switch', { name: '显示分类名', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  for (const width of [1280, 768, 375]) {
    await page.setViewportSize({ width, height: 812 });
    for (const name of ['字段配置', '排序', '分组']) {
      await page.getByRole('button', { name, exact: true }).click();
      const panel = page.getByRole('dialog', { name: `${name}选项`, exact: true });
      await expect(panel).toBeVisible();
      await expect
        .poll(async () => {
          const box = await panel.boundingBox();
          return (
            box !== null && box.x >= 8 && box.x + box.width <= width - 8 && box.y >= 8 && box.y + box.height <= 804
          );
        })
        .toBe(true);
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
    }
  }
});
