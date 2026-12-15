import type { Page } from '@playwright/test';
import {
  chooseLocale,
  createAsset,
  createCategory,
  expect,
  expectActionIcon,
  expectListHasRows,
  gotoWorkbench,
  openApp,
  openCreateDialog,
  settleAnimations,
  test
} from './app-support.js';

/**
 * 实体表格的布局：铺满内容区、表格内部滚动、横向滚动条、列宽拖动、操作列宽度与新增弹窗的高度。
 *
 * @remarks 由 `apps/react-e2e/src/entity-table-layout.spec.ts` 移来（ADMIN-US-267 步骤一）：改跑全栈基座，以夹具编辑者登录、在共享工作台的
 * `/entities/assets/…` 上跑，断言不变，只换地址与定位（表格上沿的参照由本机数据横幅换成实体页上方协作界面的上下文区）。
 */

async function expectTableFillsContent(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page
        .getByTestId('entity-shell')
        .locator('canvas')
        .first()
        .evaluate(canvas => {
          const content = document.querySelector<HTMLElement>('.admin-content')!;
          const shell = document.querySelector<HTMLElement>('[data-testid="entity-shell"]')!;
          // 工作台实体页上方是协作界面的上下文区（ADMIN-US-238，没有要说明的事时不占位）：表格从它的下沿开始铺
          const context = document.querySelector<HTMLElement>('[data-testid="space-page"] .collaboration');
          const top = context ? context.getBoundingClientRect().bottom : content.getBoundingClientRect().top;
          return Math.max(
            Math.abs(shell.getBoundingClientRect().top - top),
            Math.abs(canvas.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom),
            content.scrollHeight - content.clientHeight,
            document.documentElement.scrollHeight - window.innerHeight
          );
        })
    )
    .toBeLessThanOrEqual(1);
}

test.beforeEach(async ({ page, workbench }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await openApp(page, workbench, '/entities/assets/AssetCategory');
  await createCategory(page, '布局测试分类');
  await gotoWorkbench(page, '/entities/assets/Asset');
  await expect(page.getByTestId('entity-empty-state')).toBeVisible();
});

test('空表、单行和多行均铺满内容区，窗口缩放后保持表格内部滚动', async ({ page }) => {
  await settleAnimations(page);
  await expectTableFillsContent(page);

  await createAsset(page, '布局测试资产 1', '布局测试分类');
  await expectListHasRows(page, { name: '布局测试资产 1' });
  await expectTableFillsContent(page);

  for (let index = 2; index <= 20; index += 1) {
    await createAsset(page, `布局测试资产 ${index}`, '布局测试分类');
  }
  await expectListHasRows(page, { name: '布局测试资产 20' });
  await expectTableFillsContent(page);

  const canvas = page.getByTestId('entity-shell').locator('canvas').first();
  await canvas.hover();
  await page.mouse.wheel(0, 400);
  await expect
    .poll(() =>
      canvas.evaluate(element => (element as unknown as { __vtable__: { scrollTop: number } }).__vtable__.scrollTop)
    )
    .toBeGreaterThan(0);
  await expectTableFillsContent(page);

  await page.setViewportSize({ width: 1440, height: 500 });
  await expectTableFillsContent(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await expectTableFillsContent(page);
});

test('只有一行时横向滚动条贴住视口底边，并能横向滚动', async ({ page }) => {
  await createAsset(page, '单行布局测试资产', '布局测试分类');
  await expectListHasRows(page, { name: '单行布局测试资产' });
  await settleAnimations(page);

  const canvas = page.getByTestId('entity-shell').locator('canvas').first();
  await expect
    .poll(() =>
      canvas.evaluate(element => {
        interface Table {
          records: unknown[];
          scenegraph: {
            component: {
              hScrollBar: {
                attribute: { width: number };
                globalAABBBounds: { y2: number };
              };
            };
          };
        }
        const table = (element as unknown as { __vtable__: Table }).__vtable__;
        const bar = table.scenegraph.component.hScrollBar;
        return {
          records: table.records.length,
          hasHorizontalScrollbar: bar.attribute.width > 0,
          atBottom: Math.abs(element.getBoundingClientRect().height - bar.globalAABBBounds.y2) <= 1
        };
      })
    )
    .toEqual({ records: 1, hasHorizontalScrollbar: true, atBottom: true });

  await canvas.hover();
  await page.mouse.wheel(200, 0);
  await expect
    .poll(() =>
      canvas.evaluate(element => (element as unknown as { __vtable__: { scrollLeft: number } }).__vtable__.scrollLeft)
    )
    .toBeGreaterThan(0);
});

interface ResizableTable {
  colCount: number;
  rightFrozenColCount: number;
  columns: Array<{ field?: string; width?: number | string; minWidth?: number | string; maxWidth?: number | string }>;
  getHeaderField(col: number, row: number): unknown;
  getColWidth(col: number): number;
  scrollToCell(cell: { col: number; row: number }): void;
  updateColumns(columns: ResizableTable['columns']): void;
  scenegraph: {
    getCell(col: number, row: number): { globalAABBBounds: { x1: number; y1: number; y2: number } };
  };
}

async function columnWidths(page: Page) {
  return page
    .getByTestId('entity-shell')
    .locator('canvas')
    .first()
    .evaluate(element => {
      const table = (element as unknown as { __vtable__: ResizableTable }).__vtable__;
      const fields = Array.from({ length: table.colCount }, (_, col) => table.getHeaderField(col, 0));
      const actions = table.columns.find(column => column.field === 'actions')!;
      return {
        updatedAt: table.getColWidth(fields.indexOf('updatedAt')),
        actions: table.getColWidth(fields.indexOf('actions')),
        rightFrozenColCount: table.rightFrozenColCount,
        width: actions.width,
        minWidth: actions.minWidth,
        maxWidth: actions.maxWidth
      };
    });
}

async function columnResizeHandle(page: Page) {
  return page
    .getByTestId('entity-shell')
    .locator('canvas')
    .first()
    .evaluate(async element => {
      const table = (element as unknown as { __vtable__: ResizableTable }).__vtable__;
      const col = Array.from({ length: table.colCount }, (_, index) => index).find(
        index => table.getHeaderField(index, 0) === 'updatedAt'
      )!;
      table.scrollToCell({ col, row: 0 });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const bounds = table.scenegraph.getCell(col + 1, 0).globalAABBBounds;
      const rect = element.getBoundingClientRect();
      return { x: rect.left + bounds.x1 - 2, y: rect.top + (bounds.y1 + bounds.y2) / 2 };
    });
}

async function dragColumnBoundary(page: Page, delta: number): Promise<void> {
  const handle = await columnResizeHandle(page);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x + delta, handle.y, { steps: 12 });
  await page.mouse.up();
}

for (const viewportWidth of [1024, 2048]) {
  test(`滚动到最右端后，更新时间列能缩小和放大（${viewportWidth}px）`, async ({ page }) => {
    await page.setViewportSize({ width: viewportWidth, height: 720 });
    await createAsset(page, '列宽测试资产', '布局测试分类');
    await expectListHasRows(page, { name: '列宽测试资产' });
    await settleAnimations(page);
    const before = await columnWidths(page);

    // 工作台里保存之后列表随工作树变化重绘一次：拖动落在重绘前的画布上会落空，重绘之后重新拖
    await expect(async () => {
      await dragColumnBoundary(page, -60);
      await expect
        .poll(async () => (await columnWidths(page)).updatedAt, { timeout: 2000 })
        .toBeLessThan(before.updatedAt - 40);
    }).toPass({ timeout: 15000 });
    expect(await columnWidths(page)).toMatchObject({ actions: before.actions, rightFrozenColCount: 1 });
    const narrowed = await columnWidths(page);

    await expect(async () => {
      await dragColumnBoundary(page, 60);
      await expect
        .poll(async () => (await columnWidths(page)).updatedAt, { timeout: 2000 })
        .toBeGreaterThan(narrowed.updatedAt + 40);
    }).toPass({ timeout: 15000 });
    expect(await columnWidths(page)).toMatchObject({ actions: before.actions, rightFrozenColCount: 1 });
  });
}

test('操作列根据内容自动计算宽度，并遵守最大宽度设置', async ({ page }) => {
  await createAsset(page, '操作列测试资产', '布局测试分类');
  await expectListHasRows(page, { name: '操作列测试资产' });
  await settleAnimations(page);
  const before = await columnWidths(page);
  expect(before).toMatchObject({ width: 'auto', minWidth: undefined, maxWidth: undefined });

  await chooseLocale(page, 'en');
  await expect.poll(async () => (await columnWidths(page)).actions).toBeGreaterThan(before.actions);

  const canvas = page.getByTestId('entity-shell').locator('canvas').first();
  await canvas.evaluate(element => {
    const table = (element as unknown as { __vtable__: ResizableTable }).__vtable__;
    table.updateColumns(
      table.columns.map(column => (column.field === 'actions' ? { ...column, maxWidth: 80 } : column))
    );
  });
  await expect.poll(async () => (await columnWidths(page)).actions).toBe(80);
  expect(await columnWidths(page)).toMatchObject({
    width: 'auto',
    minWidth: undefined,
    maxWidth: 80,
    rightFrozenColCount: 1
  });
});

test('资产新增弹窗随内容定高，字段就地报错，小窗口只滚动表单', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await openCreateDialog(page);
  const dialog = page.locator('.entity-detail-dialog');
  const name = dialog.getByRole('group', { name: '名称' }).getByRole('textbox');
  const category = dialog.getByRole('group', { name: '分类' }).getByRole('combobox');
  const save = dialog.getByRole('button', { name: '保存', exact: true });
  await expect(name).toBeVisible();
  await expect(category).toBeVisible();
  const initialHeight = await dialog.evaluate(element => element.getBoundingClientRect().height);
  expect(initialHeight).toBeLessThan(880);

  await save.click();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAccessibleDescription(/必填/);
  await expect(category).toHaveAccessibleDescription(/必填/);
  await expect
    .poll(() => dialog.evaluate(element => element.getBoundingClientRect().height))
    .toBeGreaterThan(initialHeight);

  await name.fill('待保存资产');
  await name.press('Tab');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(category).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByTestId('entity-detail-errors')).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 450 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const scroller = dialog.getByRole('tabpanel').filter({ has: page.locator('form') });
  await expect
    .poll(() =>
      scroller.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return element.scrollTop;
      })
    )
    .toBeGreaterThan(0);
  await expect(save).toBeInViewport({ ratio: 1 });
});

test('资产查看弹窗随内容定高，小窗口内可滚动查看表单和操作', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await createAsset(page, '详情布局测试资产', '布局测试分类');
  const view = await expectActionIcon(page, 'view-action');
  await page.mouse.click(view.x, view.y);

  const dialog = page.locator('.entity-detail-dialog');
  const dialogHeight = () => dialog.evaluate(element => element.getBoundingClientRect().height);
  await expect(dialog.getByRole('group', { name: '名称' }).getByRole('textbox')).toHaveValue('详情布局测试资产');
  const initialHeight = await dialogHeight();
  expect(initialHeight).toBeLessThan(880);
  await page.setViewportSize({ width: 1280, height: 1400 });
  await expect.poll(async () => Math.abs((await dialogHeight()) - initialHeight)).toBeLessThanOrEqual(1);

  await dialog.getByRole('tab', { name: '维护记录' }).click();
  await expect(dialog.getByTestId('entity-empty-state')).toBeInViewport({ ratio: 1 });
  await dialog.getByRole('tab', { name: '基本信息' }).click();
  await expect.poll(async () => Math.abs((await dialogHeight()) - initialHeight)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 400 });
  await expect(dialog).toBeInViewport({ ratio: 1 });
  const close = dialog.getByRole('button', { name: '关闭' });
  await expect(close).toBeInViewport({ ratio: 1 });
  const formPanel = dialog.getByRole('tabpanel').filter({ has: page.locator('form') });
  await expect
    .poll(() =>
      formPanel.evaluate(element => {
        element.scrollTop = element.scrollHeight;
        return element.scrollTop;
      })
    )
    .toBeGreaterThan(0);
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });
});
