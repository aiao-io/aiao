import { expect, type Locator, type Page } from '@playwright/test';
import { entityName, t } from './i18n.js';

/**
 * 填值并确认当前输入框里确实是这个值。
 *
 * 协作面板在异步加载、刷新完成后会整块重绘（`replaceChildren`）。Playwright 拿到元素与真正填值之间若恰好重绘，
 * 值会落进已脱离文档的旧元素：`input` 事件冒泡不到宿主，表单草稿记不住，新输入框是空的，随后发出去的就是空内容。
 * 定位器每次重新解析，断言不成立就对新元素重填。真实用户只在可见的元素上输入，事件照常冒泡，不受此影响。
 */
export async function fillSettled(target: Locator, value: string) {
  await expect(async () => {
    await target.fill(value);
    await expect(target).toHaveValue(value, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
}
/** 空间里的实体页（ADMIN-US-238）：应用用模型驱动组件渲染空间库，标签来自实体元数据。 */
export const editor = (page: Page) => page.getByTestId('space-entities');
/** 按显示名开头匹配的正则：菜单项有未推送的修改时可访问名称后面跟着「未推送 N 条记录」（ADMIN-US-231）。 */
const leading = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`);
/** 三端模板的侧栏停在设置导航时（侧栏底部「设置」打开），点「返回主菜单」回到工作台的主菜单；其他情形不动。 */
export async function showMainMenu(page: Page): Promise<void> {
  const back = page.getByTestId('workbench-settings-back');
  if (await back.count()) await back.click();
}
/**
 * 经侧栏工作台菜单的实体组打开某个实体的实体页（菜单名是实体元数据的显示名，写中文原文、按项目语言经 entityName 取显示名，不能用 t：同一个中文词在别处另有英文单数写法），等列表出现。
 */
export async function entityTab(page: Page, label: string) {
  await showMainMenu(page);
  const link = page
    .getByTestId('space-entity-nav-link')
    .and(page.getByRole('link', { name: leading(entityName(label)) }));
  const target = await link.getAttribute('href');
  await link.click();
  if (target) await expect.poll(() => new URL(page.url()).pathname).toBe(target);
  await expect(editor(page).locator('canvas').first()).toBeVisible();
}
/** 模型驱动对话框里的一个字段（按字段的显示名定位分组，写中文原文、按项目语言取文案；必填字段的分组名带「 *」）。 */
export const field = (page: Page, label: string) =>
  page.getByRole('group', { name: new RegExp(`^${t(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\*)?$`) });
/**
 * 字段里可见的输入框。ui-sdk 的数字、日期等控件另带提交表单用的 hidden input（US-548），排除它，严格模式仍只匹配一个。
 */
export const fieldInput = (page: Page, label: string) => field(page, label).locator('input:not([type="hidden"])');

/** 对话框里的关联下拉：选项由活查询异步填充，先等选项出现再按文本选择。 */
export async function chooseRelation(page: Page, label: string, option: string) {
  const select = field(page, label).getByRole('combobox');
  await select.click();
  await page.getByRole('option', { name: option, exact: true }).click();
}
/**
 * 等页面上的有限动画结束（对话框与页签切换有入场动画，画布坐标要等它结束再换算）。
 * 先等 ui-sdk 弹层移除 `data-starting-style`：入场过渡从移除那一帧才开始，之前 `getAnimations()` 里还没有它。
 */
export async function settleAnimations(page: Page) {
  await expect(page.locator('[data-starting-style]')).toHaveCount(0);
  await page.evaluate(async () => {
    const finite = document
      .getAnimations()
      .filter(
        animation =>
          animation.timeline instanceof DocumentTimeline &&
          animation.effect?.getComputedTiming().iterations !== Infinity
      );
    await Promise.all(finite.map(animation => animation.finished.catch(() => undefined)));
  });
}
/**
 * 在模型驱动对话框里给一个字段填值并让它失焦：三端表单都在失焦（`change`）时提交取值，Vue 的表单只在 `change` 时提交，
 * 填完直接点保存时最后一个字段可能还没提交。真实用户点保存之前同样会离开输入框。
 */
export async function fillField(page: Page, label: string, value: string) {
  const input = fieldInput(page, label);
  await fillSettled(input, value);
  await input.blur();
}
/**
 * 经「+ 新增」对话框在当前任务里新建一条记录并保存（与本机工作台的录入方式相同）：`values` 按字段显示名填文本、数字或日期，
 * `relations` 按字段显示名选关联记录。保存即写进团队库，经捕获进入任务工作树。
 */
export async function createRecord(
  page: Page,
  entity: string,
  values: Record<string, string>,
  relations: Record<string, string> = {}
) {
  await entityTab(page, entity);
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toBeVisible();
  for (const [label, value] of Object.entries(values)) await fillField(page, label, value);
  for (const [label, option] of Object.entries(relations)) await chooseRelation(page, label, option);
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
}
export interface TableCanvas {
  __vtable__?: {
    records?: Record<string, unknown>[];
    colCount: number;
    getHeaderField(col: number, row: number): unknown;
    scrollToCell(cell: { col: number; row: number }): void;
    scenegraph: { getCell(col: number, row: number): SceneNode };
  };
}
export interface SceneNode {
  name?: string;
  globalAABBBounds: { x1: number; x2: number; y1: number; y2: number };
  forEachChildren(cb: (child: SceneNode) => void): void;
}
/** 实体页列表里当前实体的记录（VTable 画在画布上，记录从表格实例读）；只取给定字段，表格还没挂上时为 null。 */
export async function listRecords(page: Page, fields: readonly string[]): Promise<Record<string, unknown>[] | null> {
  return editor(page)
    .locator('canvas')
    .first()
    .evaluate(
      (canvas, keys) => {
        const records = (canvas as unknown as TableCanvas).__vtable__?.records;
        return records ? records.map(record => Object.fromEntries(keys.map(key => [key, record[key]]))) : null;
      },
      [...fields]
    )
    .catch(() => null);
}
/**
 * 断言某个实体的列表里某个字段的取值恰好是这些（顺序无关），等列表跟上最新数据。每次重试都重新选页签：
 * 打开另一个任务时编辑界面整体换掉，页签回到第一项。
 */
export async function expectList(page: Page, entity: string, name: string, expected: unknown[]) {
  await expect(async () => {
    await entityTab(page, entity);
    const values = ((await listRecords(page, [name])) ?? []).map(record => record[name]).sort();
    expect(values).toEqual([...expected].sort());
  }).toPass({ timeout: 15000 });
}
/** 列表第 `row` 行（从 1 起）操作列里名为 `icon` 的图标在页面上的坐标；图标不是 DOM 节点，按场景树换算。 */
export async function actionIcon(page: Page, icon: string, row: number) {
  const canvas = editor(page).locator('canvas').first();
  await editor(page).scrollIntoViewIfNeeded();
  await settleAnimations(page);
  let hit: { x: number; y: number } | null = null;
  await expect(async () => {
    hit = await canvas.evaluate(
      async (element, [name, target]) => {
        const table = (element as unknown as TableCanvas).__vtable__!;
        const col = Array.from({ length: table.colCount }, (_, i) => i).find(
          c => table.getHeaderField(c, 0) === 'actions'
        );
        if (col === undefined) return null;
        table.scrollToCell({ col, row: target });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        let found: SceneNode | undefined;
        const visit = (node: SceneNode): void => {
          if (!found && node.name === name) found = node;
          node.forEachChildren(visit);
        };
        visit(table.scenegraph.getCell(col, target));
        if (!found) return null;
        const box = found.globalAABBBounds;
        const rect = element.getBoundingClientRect();
        return { x: rect.left + (box.x1 + box.x2) / 2, y: rect.top + (box.y1 + box.y2) / 2 };
      },
      [icon, row] as const
    );
    expect(hit).not.toBeNull();
  }).toPass({ timeout: 15000 });
  return hit!;
}
/** 某个实体的列表里某个字段等于 `value` 的那一行（从 1 起）；每次重试都重新选页签（理由同 {@link expectList}）。 */
export async function rowOf(page: Page, entity: string, name: string, value: unknown): Promise<number> {
  let row = -1;
  await expect(async () => {
    await entityTab(page, entity);
    row = ((await listRecords(page, [name])) ?? []).findIndex(record => record[name] === value) + 1;
    expect(row).toBeGreaterThan(0);
  }).toPass({ timeout: 15000 });
  return row;
}
/** 详情对话框里各输入框当前的值。 */
const dialogValues = (page: Page) =>
  page
    .getByRole('dialog')
    .locator('input')
    .evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value));
/**
 * 打开列表里某条记录的详情，并确认打开的就是这条记录：刚保存过的列表会随活查询重排，算出行号与点下图标之间若恰好重排，
 * 点到的是别的行；对话框里没有这条记录的取值就关掉重开。
 */
export async function openRecord(page: Page, entity: string, find: [string, unknown]) {
  const details = page.getByRole('tab', { name: t('基本信息'), exact: true });
  await expect(async () => {
    if (await details.count()) await closeDialog(page);
    await entityTab(page, entity);
    const view = await actionIcon(page, 'view-action', await rowOf(page, entity, ...find));
    await page.mouse.click(view.x, view.y);
    await expect(details).toBeVisible();
    await expect.poll(() => dialogValues(page), { timeout: 3000 }).toContain(String(find[1]));
  }).toPass({ timeout: 30000 });
}
/** 只点详情对话框里的「关闭」（顶栏的结果提示也有一个），等对话框关上。 */
async function closeDialog(page: Page) {
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('关闭'), exact: true })
    .click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
}
/**
 * 打开列表里某条记录的详情（权限齐备时就是编辑模式），把字段从原值改成新值并保存。记录是异步灌进表单的：先等原值出现再改，
 * 否则填值会撞在灌值中间。`find` 是用来找到这条记录的字段与取值。
 */
export async function editRecord(
  page: Page,
  entity: string,
  find: [string, unknown],
  changes: Record<string, [string, string]>
) {
  await openRecord(page, entity, find);
  for (const [label, [from, to]] of Object.entries(changes)) {
    await expect(fieldInput(page, label)).toHaveValue(from);
    await fillField(page, label, to);
  }
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
}
/** 打开列表里某条记录的详情，读一个字段在表单里的值（只读核对用），再关闭对话框。 */
export async function recordValue(page: Page, entity: string, find: [string, unknown], label: string) {
  await entityTab(page, entity);
  const view = await actionIcon(page, 'view-action', await rowOf(page, entity, ...find));
  await page.mouse.click(view.x, view.y);
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toBeVisible();
  const input = fieldInput(page, label);
  await expect(input).not.toHaveValue('');
  const value = await input.inputValue();
  // 只点详情对话框里的「关闭」：顶栏的结果提示也有一个
  await page
    .getByRole('dialog')
    .getByRole('button', { name: t('关闭'), exact: true })
    .click();
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
  return value;
}
/** 删除列表里的一条记录（经删除确认）。 */
export async function deleteRecord(page: Page, entity: string, find: [string, unknown]) {
  await entityTab(page, entity);
  const remove = await actionIcon(page, 'delete-action', await rowOf(page, entity, ...find));
  await page.mouse.click(remove.x, remove.y);
  await page.getByTestId('delete-confirm-submit').click();
  await expect
    .poll(async () => ((await listRecords(page, [find[0]])) ?? []).some(record => record[find[0]] === find[1]))
    .toBe(false);
}
