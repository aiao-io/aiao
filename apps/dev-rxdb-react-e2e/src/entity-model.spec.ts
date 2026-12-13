import { expect, test, type Page } from '@playwright/test';
import { resetE2eState } from './e2e-utils.js';

/**
 * 经「+ 新增」对话框落一条 Todo，并等待对话框关闭。
 *
 * @remarks 表格由 VTable 渲染在 canvas 上，行本身不可被 DOM 定位；
 * 列表侧只能靠空态 / 计数徽标这类真实 DOM 反映数据变化。
 */
async function createTodo(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: '+ 新增' }).click();
  await page.getByRole('group', { name: 'title' }).getByRole('textbox').fill(title);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/**
 * 经「+ 新增」对话框落一条带「标题」字段的记录（US-027 演示实体 Invoice / Contract），并等待对话框关闭。
 */
async function createTitled(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: '+ 新增' }).click();
  await page.getByRole('group', { name: '标题' }).getByRole('textbox').fill(title);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 表格某行操作列图标在页面上的点击坐标，连同该行记录 id。 */
interface ActionIconHit {
  x: number;
  y: number;
  recordId: string;
}

/**
 * 定位表格第 `row` 行操作列里名为 `iconName` 的图标；该行不渲染此图标时返回 `null`。
 *
 * @remarks 表格由 VTable 画在 canvas 上，图标不是 DOM 节点。VTable 把实例挂在 canvas 的
 * `__vtable__` 上：先把操作列单元格滚进视口，再从场景树按图标 `name` 取包围盒，
 * 换算成页面坐标，后续按真实位置点击，走的仍是 VTable 自己的命中测试。
 */
async function findActionIcon(page: Page, iconName: string, row = 1): Promise<ActionIconHit | null> {
  const canvas = page.getByTestId('entity-shell').locator('canvas').first();
  return canvas.evaluate(
    (el, [name, targetRow]) => {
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
      const col = Array.from({ length: table.colCount }, (_, i) => i).find(
        c => table.getHeaderField(c, 0) === 'actions'
      );
      if (col === undefined) throw new Error('表格没有操作列');
      table.scrollToCell({ col, row: targetRow });
      let icon: SceneNode | undefined;
      const visit = (node: SceneNode): void => {
        if (!icon && node.name === name) icon = node;
        node.forEachChildren(visit);
      };
      visit(table.scenegraph.getCell(col, targetRow));
      if (!icon) return null;
      const box = icon.globalAABBBounds;
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left + (box.x1 + box.x2) / 2,
        y: rect.top + (box.y1 + box.y2) / 2,
        recordId: String(table.records[targetRow - 1]?.['id'])
      };
    },
    [iconName, row] as const
  );
}

test.describe('Entity Model Pages', () => {
  test.beforeEach(async ({ page }) => {
    await resetE2eState(page);
  });

  test.describe('Entity List (/entities)', () => {
    test('left catalog renders and auto-redirects to the first entity', async ({ page }) => {
      await page.goto('/entities');
      // 左侧实体目录 + 自动重定向到首个实体（ENTITIES 由客户端生成器按实体名字母序输出，首个是 public:Account）
      await expect(page.getByText('实体类型')).toBeVisible();
      await page.waitForURL('**/entities/public/Account');
      await expect(page.getByText('账户', { exact: true }).first()).toBeVisible();
    });

    test('should switch the right list by clicking the left catalog', async ({ page }) => {
      await page.goto('/entities/public/Article');

      // 限定在壳页目录内：全局侧边栏菜单也有 "Todo (findAll)" 链接
      await page.getByTestId('entity-shell').getByRole('link', { name: /^Todo/ }).click();
      await page.waitForURL('**/entities/public/Todo');

      await expect(page.getByText('Todo', { exact: true }).first()).toBeVisible();
      await expect(page.getByRole('button', { name: '撤销 (Ctrl+Z)' })).toBeVisible();
      await expect(page.getByRole('button', { name: '重做 (Ctrl+Shift+Z)' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^筛选/ })).toBeVisible();
      await expect(page.getByRole('button', { name: '+ 新增' })).toBeVisible();
      // 空库时表格渲染空态
      await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    });

    test('should create a todo through the detail dialog and refresh the list', async ({ page }) => {
      await page.goto('/entities/public/Todo');
      await page.getByRole('button', { name: '+ 新增' }).click();
      // 对话框内是 create 模式的实体详情（Tab + 表单）
      await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
      await expect(page.getByRole('group', { name: 'title' }).getByRole('textbox')).toBeVisible();
      await expect(page.getByRole('group', { name: 'completed' }).getByRole('switch')).toBeVisible();

      await page.getByRole('group', { name: 'title' }).getByRole('textbox').fill('e2e-connected-todo');
      await page.getByRole('button', { name: '保存', exact: true }).click();

      // 保存成功：对话框关闭，列表刷新后空态消失
      await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);
    });

    test('undo / redo 回滚并重放新增的记录', async ({ page }) => {
      await page.goto('/entities/public/Todo');
      await createTodo(page, 'e2e-undo-todo');

      const undo = page.getByRole('button', { name: '撤销 (Ctrl+Z)' });
      const redo = page.getByRole('button', { name: '重做 (Ctrl+Shift+Z)' });
      await expect(undo).toBeEnabled();
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);

      // 撤销：记录回滚 → 空态恢复，重做变可用
      await undo.click();
      await expect(page.getByTestId('entity-empty-state')).toBeVisible();
      await expect(redo).toBeEnabled();

      // 重做走键盘快捷键：焦点落在列表内的非输入控件上才会命中 keydown 监听
      await page.getByRole('button', { name: /^筛选/ }).press('Control+Shift+z');
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);
      await expect(undo).toBeEnabled();
    });

    test('筛选弹层按条件重查，清空后确定恢复全量', async ({ page }) => {
      await page.goto('/entities/public/Todo');
      await createTodo(page, 'e2e-filter-hit');

      await page.getByRole('button', { name: /^筛选/ }).click();
      // 弹层里的控件必须能按 role 定位：整片带上 aria-hidden 会让这一步连同读屏一起落空
      const apply = page.getByRole('button', { name: '确定' });
      await expect(apply).toBeVisible();
      // 只有一个清空入口：顶部「清空」，按钮栏不再有「重置」
      await expect(page.getByRole('button', { name: '重置' })).toHaveCount(0);

      // 组一条 title 包含 filter-hit 的规则（Todo 首字段是布尔 completed，需先切字段）
      await page.getByRole('button', { name: '添加第一个条件' }).click();
      const rule = page.locator('.rxdb-query-rule').first();
      await rule.locator('button[data-rxdb-query-picker]').first().click();
      await page.locator('[role="treeitem"][data-rxdb-field="title"]').click();
      await rule.locator('button[data-rxdb-query-picker]').nth(1).click();
      await page.locator('[role="option"][data-rxdb-option="contains"]').click();
      await rule.locator('input[placeholder="输入值"]').fill('filter-hit');
      await apply.click();
      await expect(page.getByText('1 条记录')).toBeVisible();

      // 换成匹配不到的值：计数归零并回到空态
      await page.getByRole('button', { name: /^筛选/ }).click();
      await rule.locator('input[placeholder="输入值"]').fill('no-such-todo');
      await apply.click();
      await expect(page.getByText('0 条记录')).toBeVisible();
      await expect(page.getByTestId('entity-empty-state')).toBeVisible();

      // 清空后确定：计数徽标随筛选条件一起消失，列表恢复全量
      await page.getByRole('button', { name: /^筛选/ }).click();
      await page.getByRole('button', { name: '清空所有查询条件' }).click();
      await apply.click();
      await expect(page.getByText('条记录')).toHaveCount(0);
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);
    });

    test('查询规则拖动时按原高度占位，松手后清理占位', async ({ page }) => {
      await page.goto('/entities/public/Todo');
      await page.getByRole('button', { name: /^筛选/ }).click();
      await page.getByRole('button', { name: '添加第一个条件' }).click();
      await page.getByRole('button', { name: '+ 条件', exact: true }).click();
      const rows = page.locator('.rxdb-drag-item');
      const source = rows.first();
      const target = rows.nth(1);
      const sourceBox = (await source.boundingBox())!;
      const targetBox = (await target.boundingBox())!;
      const transfer = await page.evaluateHandle(() => new DataTransfer());
      await source.locator('[draggable="true"]').dispatchEvent('dragstart', { dataTransfer: transfer });
      await target.dispatchEvent('dragover', { dataTransfer: transfer, clientY: targetBox.y + targetBox.height - 2 });
      const placeholder = target.locator('[data-rxdb-drop-placeholder="after"]');
      await expect(placeholder).toBeVisible();
      await expect.poll(async () => (await placeholder.boundingBox())?.height).toBe(sourceBox.height);
      await placeholder.dispatchEvent('dragover', { dataTransfer: transfer });
      await expect(placeholder).toBeVisible();
      await placeholder.dispatchEvent('drop', { dataTransfer: transfer });
      await expect(placeholder).toHaveCount(0);
    });

    test('系统表只读：无新增 / 删除入口，「查看」以 view 模式打开详情', async ({ page }) => {
      await page.goto('/entities/rxdb/RxDBBranch');
      await expect(page.getByRole('button', { name: /^筛选/ })).toBeVisible();
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '+ 新增' })).toHaveCount(0);

      // 只读行的操作列只留「查看」，不出「删除」
      await expect.poll(() => findActionIcon(page, 'view-action')).not.toBeNull();
      expect(await findActionIcon(page, 'delete-action')).toBeNull();

      const view = await findActionIcon(page, 'view-action');
      await page.mouse.click(view!.x, view!.y);

      // view 模式：表单按记录 id 加载，字段全部只读（纯文本），没有保存入口
      await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
      const form = page.locator('form');
      await expect(form).toHaveCount(1);
      await expect(form).toContainText(view!.recordId);
      await expect(form.locator('input, select, textarea')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);

      await page.getByRole('button', { name: '关闭' }).click();
      await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
    });

    test('US-027 create: system（AuditLog）：不提供「+ 新增」', async ({ page }) => {
      await page.goto('/entities/public/AuditLog');
      await expect(page.getByRole('button', { name: /^筛选/ })).toBeVisible();
      await expect(page.getByTestId('entity-empty-state')).toBeVisible();
      await expect(page.getByRole('button', { name: '+ 新增' })).toHaveCount(0);
    });

    test('US-027 update: system（Invoice）：可新增，行以 view 模式打开，「删除」仍可用', async ({ page }) => {
      await page.goto('/entities/public/Invoice');
      await createTitled(page, 'e2e-invoice');
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);

      // 行只读：「查看」打开的详情是 view 模式，没有可编辑控件与保存入口
      await expect.poll(() => findActionIcon(page, 'view-action')).not.toBeNull();
      const view = await findActionIcon(page, 'view-action');
      await page.mouse.click(view!.x, view!.y);
      const form = page.locator('form');
      await expect(form).toContainText('e2e-invoice');
      await expect(form.locator('input, select, textarea')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: '关闭' }).click();
      await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);

      // 只读不等于不可删：update: system 的行操作列仍有「删除」，点击后真实删除
      const remove = await findActionIcon(page, 'delete-action');
      expect(remove).not.toBeNull();
      await page.mouse.click(remove!.x, remove!.y);
      await expect(page.getByTestId('delete-confirm-submit')).toBeVisible();
      await page.getByTestId('delete-confirm-submit').click();
      await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    });

    test('US-027 delete: system（Contract）：行可编辑并保存，操作列不出「删除」', async ({ page }) => {
      await page.goto('/entities/public/Contract');
      await createTitled(page, 'e2e-contract');
      await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);

      await expect.poll(() => findActionIcon(page, 'view-action')).not.toBeNull();
      expect(await findActionIcon(page, 'delete-action')).toBeNull();

      // 可编辑：「查看」打开的是 edit 模式，改标题保存后再打开能看到新值
      const view = await findActionIcon(page, 'view-action');
      await page.mouse.click(view!.x, view!.y);
      const title = page.getByRole('group', { name: '标题' }).getByRole('textbox');
      await expect(title).toHaveValue('e2e-contract');
      await title.fill('e2e-contract-signed');
      await page.getByRole('button', { name: '保存', exact: true }).click();
      await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);

      // 保存后表格按 UPDATE 重绘，重绘途中单元格里还没有图标：与第一次打开一样，轮询到图标出现再点
      await expect.poll(() => findActionIcon(page, 'view-action')).not.toBeNull();
      const reopen = await findActionIcon(page, 'view-action');
      await page.mouse.click(reopen!.x, reopen!.y);
      await expect(page.getByRole('group', { name: '标题' }).getByRole('textbox')).toHaveValue('e2e-contract-signed');
    });
  });
});
