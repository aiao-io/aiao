import type { Locator, Page } from '@playwright/test';
import { resetE2eState } from './e2e-utils.js';
import { expect, test } from './fixtures.js';

/**
 * US-403 AC#14 默认组件的弹窗外壳与选择模式（三端同内容副本，见 `scripts/audit/e2e-spec-copies.mjs`）。
 *
 * 默认详情弹窗（EntityDialog 外壳）：拖标题栏移动、拉边与拉角缩放、全屏后还原到全屏前的位置与尺寸、Esc 关闭；
 * 默认列表的选择模式（`?mode=select`）：换筛选条件不清空已勾选的项，确认输出勾选的实体。
 * 表格画在 canvas 上，勾选框不是 DOM 节点：VTable 把实例挂在 canvas 的 `__vtable__` 上，
 * 这里从场景树按节点名取勾选框的包围盒，再按真实位置点击，走的仍是 VTable 自己的命中测试。
 */

/** 页面坐标系里的包围盒。 */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 弹窗缩放的最小高度（与三端 EntityDialog 的缩放下限一致）。 */
const MIN_HEIGHT = 300;

/** 元素的包围盒；元素不可见时直接抛错。 */
async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('元素不可见，取不到包围盒');
  return box;
}

/** 包围盒逐项比较，容差 1px（居中定位可能落在半像素上）。 */
function expectBoxNear(actual: Box, expected: Box): void {
  for (const key of ['x', 'y', 'width', 'height'] as const) {
    expect(
      Math.abs(actual[key] - expected[key]),
      `${key}：实际 ${actual[key]}，期望 ${expected[key]}`
    ).toBeLessThanOrEqual(1);
  }
}

/** 在 `handle` 内的 `position` 处按下鼠标（先确认该点落在 `handle` 上），移动 (dx, dy) 后松开。 */
async function dragBy(
  page: Page,
  handle: Locator,
  position: { x: number; y: number },
  dx: number,
  dy: number
): Promise<void> {
  await handle.hover({ position });
  const box = await boxOf(handle);
  const start = { x: box.x + position.x, y: box.y + position.y };
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 8 });
  await page.mouse.up();
}

/** 弹窗的标题栏（弹窗经 `aria-labelledby` 关联的元素）；没有关联标题时直接抛错。 */
async function dialogTitle(page: Page, dialog: Locator): Promise<Locator> {
  const titleId = await dialog.getAttribute('aria-labelledby');
  if (titleId === null) throw new Error('弹窗没有关联标题');
  return page.locator(`[id="${titleId}"]`);
}

/** 视口铺满时的包围盒；取不到视口尺寸时直接抛错。 */
function viewportBox(page: Page): Box {
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('取不到视口尺寸');
  return { x: 0, y: 0, width: viewport.width, height: viewport.height };
}

/** 经「+ 新增」对话框落一条 Todo，并等待对话框关闭。 */
async function createTodo(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: '+ 新增' }).click();
  await page.getByRole('group', { name: 'title' }).getByRole('textbox').fill(title);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 列表表格的 canvas（VTable 实例挂在它的 `__vtable__` 上）。 */
const tableCanvas = (page: Page): Locator => page.getByTestId('entity-shell').locator('canvas').first();

/** 选择模式表格的勾选状态：按行序给出标题与该行勾选框是否勾着。 */
async function readSelection(page: Page): Promise<Array<{ title: unknown; checked: unknown }>> {
  return tableCanvas(page).evaluate(el => {
    interface VTableLike {
      colCount: number;
      records: Array<Record<string, unknown>>;
      getHeaderField(col: number, row: number): unknown;
      getCellCheckboxState(col: number, row: number): unknown;
    }
    const table = (el as unknown as { __vtable__: VTableLike }).__vtable__;
    const col = Array.from({ length: table.colCount }, (_, c) => c).find(
      c => table.getHeaderField(c, 0) === '__selected'
    );
    if (col === undefined) throw new Error('表格没有勾选列（列表不在选择模式）');
    return table.records.map((record, index) => ({
      title: record['title'],
      checked: table.getCellCheckboxState(col, index + 1)
    }));
  });
}

/** 点击选择模式表格里标题为 `title` 那一行的勾选框（按场景树里勾选框的包围盒中心点击）。 */
async function clickCheckbox(page: Page, title: string): Promise<void> {
  const point = await tableCanvas(page).evaluate((el, targetTitle) => {
    interface SceneNode {
      name?: string;
      globalAABBBounds: { x1: number; x2: number; y1: number; y2: number };
      forEachChildren(cb: (child: SceneNode) => void): void;
    }
    interface VTableLike {
      colCount: number;
      records: Array<Record<string, unknown>>;
      getHeaderField(col: number, row: number): unknown;
      scrollToCell(cell: { col: number; row: number }): void;
      scenegraph: { getCell(col: number, row: number): SceneNode };
    }
    const table = (el as unknown as { __vtable__: VTableLike }).__vtable__;
    const col = Array.from({ length: table.colCount }, (_, c) => c).find(
      c => table.getHeaderField(c, 0) === '__selected'
    );
    if (col === undefined) throw new Error('表格没有勾选列（列表不在选择模式）');
    const row = table.records.findIndex(record => record['title'] === targetTitle) + 1;
    if (row === 0) throw new Error(`表格里没有标题为 ${targetTitle} 的行`);
    table.scrollToCell({ col, row });
    let checkbox: SceneNode | undefined;
    const visit = (node: SceneNode): void => {
      if (!checkbox && node.name === 'checkbox') checkbox = node;
      node.forEachChildren(visit);
    };
    visit(table.scenegraph.getCell(col, row));
    if (!checkbox) throw new Error(`${targetTitle} 那一行没有勾选框`);
    const box = checkbox.globalAABBBounds;
    const rect = el.getBoundingClientRect();
    return { x: rect.left + (box.x1 + box.x2) / 2, y: rect.top + (box.y1 + box.y2) / 2 };
  }, title);
  await page.mouse.click(point.x, point.y);
}

/** 打开筛选弹层，组一条「title 包含 value」的规则并确定（`first` 为真时先添加规则并选字段与操作符）。 */
async function filterTitleContains(page: Page, value: string, first: boolean): Promise<void> {
  await page.getByRole('button', { name: /^筛选/ }).click();
  const rule = page.locator('.rx-query-rule').first();
  if (first) {
    await page.getByRole('button', { name: '添加第一个条件' }).click();
    await rule.locator('button[data-rx-query-picker]').first().click();
    await page.locator('[role="treeitem"][data-rx-field="title"]').click();
    await rule.locator('button[data-rx-query-picker]').nth(1).click();
    await page.locator('[role="option"][data-rx-option="contains"]').click();
  }
  await rule.locator('input[placeholder="输入值"]').fill(value);
  await page.getByRole('button', { name: '确定' }).click();
}

test.describe('默认组件的弹窗外壳与选择模式（US-403 AC#14）', () => {
  test.beforeEach(async ({ page }) => {
    await resetE2eState(page);
  });

  test('默认详情弹窗：拖标题栏移动、拉边与拉角缩放，全屏后还原到全屏前的位置与尺寸，Esc 关闭', async ({ page }) => {
    await page.goto('/entities/public/Todo');
    await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    await page.getByRole('button', { name: '+ 新增' }).click();
    const dialog = page.getByRole('dialog');
    await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
    const title = await dialogTitle(page, dialog);
    const opened = await boxOf(dialog);

    // 下边缘往上拉 150：只变高度（不低于缩放下限），位置与宽度不动
    const south = dialog.locator('.resize-s');
    await dragBy(page, south, { x: (await boxOf(south)).width / 2, y: 2 }, 0, -150);
    const shortened = { ...opened, height: Math.max(MIN_HEIGHT, opened.height - 150) };
    expectBoxNear(await boxOf(dialog), shortened);

    // 按住标题栏拖动 (-100, +60)：整个弹窗跟着移动，尺寸不变
    const titleBox = await boxOf(title);
    await dragBy(page, title, { x: titleBox.width / 2, y: titleBox.height / 2 }, -100, 60);
    const moved = { ...shortened, x: shortened.x - 100, y: shortened.y + 60 };
    expectBoxNear(await boxOf(dialog), moved);

    // 左上角往左上拉 (-50, -30)：左边与上边外扩，右下角不动
    await dragBy(page, dialog.locator('.resize-nw'), { x: 10, y: 10 }, -50, -30);
    const resized = { x: moved.x - 50, y: moved.y - 30, width: moved.width + 50, height: moved.height + 30 };
    expectBoxNear(await boxOf(dialog), resized);

    // 全屏铺满视口，退出全屏回到全屏前的位置与尺寸
    await dialog.getByRole('button', { name: '全屏', exact: true }).click();
    await expect(dialog.getByRole('button', { name: '退出全屏' })).toBeVisible();
    expectBoxNear(await boxOf(dialog), viewportBox(page));
    await dialog.getByRole('button', { name: '退出全屏' }).click();
    await expect(dialog.getByRole('button', { name: '全屏', exact: true })).toBeVisible();
    expectBoxNear(await boxOf(dialog), resized);

    // 键盘关闭：Esc 关掉弹窗
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  test('默认列表选择模式：换筛选条件不清空已勾选的项，确认输出勾选的实体', async ({ page }) => {
    await page.goto('/entities/public/Todo');
    await createTodo(page, 'pick-alpha');
    await createTodo(page, 'pick-beta');

    await page.goto('/entities/public/Todo?mode=select');
    await expect.poll(async () => (await readSelection(page)).length, { timeout: 15000 }).toBe(2);
    await expect(page.getByRole('button', { name: '确认添加' })).toBeDisabled();
    await clickCheckbox(page, 'pick-alpha');
    await expect(page.getByText('已选 1 项')).toBeVisible();

    // 筛到只剩 pick-beta：已勾选的 pick-alpha 不在列表里，但仍算已选
    await filterTitleContains(page, 'beta', true);
    await expect.poll(() => readSelection(page)).toEqual([{ title: 'pick-beta', checked: false }]);
    await expect(page.getByText('已选 1 项')).toBeVisible();

    // 换回能命中两条的条件：pick-alpha 仍勾着
    await filterTitleContains(page, 'pick', false);
    await expect
      .poll(async () => (await readSelection(page)).find(row => row.title === 'pick-alpha')?.checked)
      .toBe(true);
    expect((await readSelection(page)).find(row => row.title === 'pick-beta')?.checked).toBe(false);
    await expect(page.getByText('已选 1 项')).toBeVisible();

    // 确认：输出的是勾选的那一条
    const alphaId = await tableCanvas(page).evaluate(el => {
      const table = (el as unknown as { __vtable__: { records: Array<Record<string, unknown>> } }).__vtable__;
      return String(table.records.find(record => record['title'] === 'pick-alpha')?.['id']);
    });
    await page.getByRole('button', { name: '确认添加' }).click();
    await expect(page.getByTestId('entity-selection-result')).toHaveText(alphaId);
  });
});
