import { roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { test as base, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { enterWorkbench, freshOtp, login, preferencesKey, showPreferences } from '../support/index.js';
import { chooseItemByName } from '../support/ui-sdk.js';

/**
 * 三端应用的既有用例（原 `apps/react-e2e/src/`，ADMIN-US-267 步骤一）改跑全栈基座的共享助手：每个 worker 向夹具服务要一组角色夹具
 * （无需审核的主干保护），用例以其中的编辑者经全局登录页登录、进入工作台，再打开要测的工作台地址。用例只在此设备上编辑、不推送，
 * 工作台副本按浏览器上下文分开，同一 worker 里的用例互不干扰。
 *
 * @remarks VTable 表格画在 canvas 上，行不可 DOM 定位，操作列图标按场景树换算坐标后点击（{@link expectActionIcon}）。
 */
export const test = base.extend<object, { workbench: RoleFixture }>({
  workbench: [
    async ({ playwright }, use) => {
      const request = await playwright.request.newContext();
      try {
        await use(await roleFixture(request, 0, 'none'));
      } finally {
        await request.dispose();
      }
    },
    { scope: 'worker' }
  ]
});
export { expect };

/** 用例用的账号：编辑者（可写，侧栏没有只给管理员的「设置」组）。 */
export type AppAccount = RoleFixture['accounts']['editor'];

/**
 * 以夹具里的编辑者（或给定账号）登录、等进入工作台，再打开 `path`（默认停在站点根落到的概览）。同一账号每次登录签出新的验证码。
 * @param page - 页面
 * @param workbench - worker 的角色夹具
 * @param path - 登录之后打开的工作台地址
 * @param account - 登录的账号，默认编辑者
 */
export async function openApp(page: Page, workbench: RoleFixture, path = '/', account?: AppAccount): Promise<void> {
  const request = page.context().request;
  await login(page, await freshOtp(request, account ?? workbench.accounts.editor), path);
  await enterWorkbench(page);
}

/** 另一个浏览器上下文（另一个浏览器 profile）以同一账号登录并进入工作台，停在 `path`。用完由调用方关闭。 */
export async function freshContextPage(
  browser: Browser,
  baseURL: string | undefined,
  workbench: RoleFixture,
  path = '/',
  account?: AppAccount
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  await openApp(page, workbench, path, account);
  return { context, page };
}

/** 外壳偏好的存储键：当前 Playwright 项目对应应用的 `<storagePrefix>.preferences`。 */
export const preferencesStorageKey = preferencesKey;

/** 表格某行操作列图标在页面上的点击坐标，连同该行记录 id。 */
interface ActionIconHit {
  x: number;
  y: number;
  recordId: string;
}

/**
 * 定位表格第 `row` 行操作列里名为 `iconName` 的图标；该行不渲染此图标时返回 `null`。
 *
 * @remarks 图标不是 DOM 节点：VTable 把实例挂在 canvas 的 `__vtable__` 上，从场景树按图标 `name` 取包围盒换算成页面坐标，按真实位置点击。
 */
async function findActionIcon(page: Page, iconName: string, row = 1): Promise<ActionIconHit | null> {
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
  const canvas = page.locator('[data-testid=entity-shell], [data-testid=orders-grid]').locator('canvas').first();
  await canvas.evaluate(async (el, targetRow) => {
    const table = (el as unknown as { __vtable__: VTableLike }).__vtable__;
    const col = Array.from({ length: table.colCount }, (_, i) => i).find(c => table.getHeaderField(c, 0) === 'actions');
    if (col === undefined) throw new Error('表格没有操作列');
    table.scrollToCell({ col, row: targetRow });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, row);
  // 滚动后重新定位画布，避免路由切换时读取已销毁的表格实例
  return canvas.evaluate(
    (el, [name, targetRow]) => {
      const table = (el as unknown as { __vtable__: VTableLike }).__vtable__;
      const col = Array.from({ length: table.colCount }, (_, i) => i).find(
        c => table.getHeaderField(c, 0) === 'actions'
      );
      if (col === undefined) throw new Error('表格没有操作列');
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

/** 等第 `row` 行的操作列图标出现并返回其坐标；图标不存在时抛错。 */
export async function expectActionIcon(page: Page, iconName: string, row = 1): Promise<ActionIconHit> {
  await settleAnimations(page);
  // expect.poll 的取值函数抛错不重试：画布重建的瞬间读不到表格实例或操作列，把错误当作取值继续轮询，超时时报出最后的原因
  await expect
    .poll(() => findActionIcon(page, iconName, row).catch((error: unknown) => String(error)), { timeout: 15000 })
    .toEqual(expect.objectContaining({ recordId: expect.any(String) }));
  // 页面切换有进入动画（位移），画布坐标要等动画结束后再换算，否则点击会落空
  await settleAnimations(page);
  const hit = await findActionIcon(page, iconName, row);
  if (hit === null) throw new Error(`操作列没有 ${iconName} 图标`);
  return hit;
}

/** 打开「+ 新增」对话框并等待出现。 */
export async function openCreateDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: '+ 新增' }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toBeVisible();
}

/** 在打开的对话框中填一个文本字段（不保存）。 */
export async function fillField(page: Page, fieldName: string, value: string): Promise<Locator> {
  const field = page.getByRole('group', { name: fieldName }).getByRole('textbox');
  await field.fill(value);
  return field;
}

/** 经「+ 新增」对话框落一条资产分类。 */
export async function createCategory(page: Page, name: string): Promise<void> {
  await openCreateDialog(page);
  await fillField(page, '分类名', name);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 经「+ 新增」对话框落一条资产（分类为必填的关联选择）。 */
export async function createAsset(page: Page, name: string, category: string): Promise<void> {
  await openCreateDialog(page);
  await fillField(page, '名称', name);
  await selectRelationOption(page, '分类', category);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息' })).toHaveCount(0);
}

/** 空列表：空态容器可见（内含「暂无数据」与录入引导）。 */
export async function expectListEmpty(page: Page): Promise<void> {
  await expect(page.getByTestId('entity-empty-state')).toBeVisible();
}

/** 从实体列表画布上的 VTable 实例读当前记录，只取给定字段；表格还没挂上时为 `null`。 */
async function readListRecords(page: Page, fields: readonly string[]): Promise<Array<Record<string, unknown>> | null> {
  return page.evaluate(
    keys => {
      type TableCanvas = HTMLCanvasElement & { __vtable__?: { records?: Array<Record<string, unknown>> } };
      const canvas = document.querySelector<TableCanvas>('[data-testid="entity-shell"] canvas');
      const records = canvas?.__vtable__?.records;
      return records ? records.map(record => Object.fromEntries(keys.map(key => [key, record[key]]))) : null;
    },
    [...fields]
  );
}

/**
 * 列表有数据：从画布上的真实表格实例读到记录。空态不在 DOM 不是正向证据——实体页还没挂载、列表在加载或加载失败时它同样不在。
 * @param page - 页面。
 * @param expected - 给出时要求某一行的这些字段与之相等。
 */
export async function expectListHasRows(page: Page, expected: Record<string, unknown> = {}): Promise<void> {
  await expect(page.getByTestId('entity-empty-state')).toHaveCount(0);
  await expect
    .poll(() => readListRecords(page, Object.keys(expected)), { timeout: 15000 })
    .toEqual(expect.arrayContaining([expect.objectContaining(expected)]));
}

/** 列表里这个字段的取值恰好是这些（不计行序）；用来确认没有多写、漏写或改错行。 */
export async function expectListValues(page: Page, field: string, values: readonly string[]): Promise<void> {
  await expect
    .poll(async () => (await readListRecords(page, [field]))?.map(record => record[field]).sort(), { timeout: 15000 })
    .toEqual([...values].sort());
}

/** 从操作列打开 `field` 等于 `value` 的那条记录，等它的值进了表单再交还。 */
export async function openRecord(page: Page, field: string, fieldName: string, value: string): Promise<void> {
  await expectListHasRows(page, { [field]: value });
  const rows = (await readListRecords(page, [field]))!;
  const icon = await expectActionIcon(page, 'view-action', rows.findIndex(record => record[field] === value) + 1);
  await page.mouse.click(icon.x, icon.y);
  await expect(page.getByRole('group', { name: fieldName }).getByRole('textbox')).toHaveValue(value);
}

/** 打开关系字段并等待目标候选到达，再按名称选择。 */
export async function selectRelationOption(page: Page, groupName: string, label: string): Promise<void> {
  await page.getByRole('group', { name: groupName }).getByRole('combobox').click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

/** 应用筛选后的计数徽标文案（如「1 条记录」）。 */
export async function expectFilteredCount(page: Page, count: number): Promise<void> {
  // 只看实体页里的计数：工作台侧栏的未推送徽标也写作「N 条记录」
  await expect(page.getByTestId('entity-shell').getByText(`${count} 条记录`)).toBeVisible();
}

/** 读取已持久化的偏好差异（只含与默认值不同的部分）；没有写过时为 `null`。 */
export async function storedPreferenceValues(page: Page): Promise<unknown> {
  const raw = await page.evaluate(key => window.localStorage.getItem(key), preferencesStorageKey());
  return raw === null ? null : (JSON.parse(raw) as { values: unknown }).values;
}

/** 等偏好差异落盘（写入是防抖的）并断言内容；传 `null` 表示等存储键被清除。 */
export async function expectStoredPreferences(page: Page, expected: Record<string, unknown> | null): Promise<void> {
  if (expected === null) await expect.poll(() => storedPreferenceValues(page)).toBeNull();
  else await expect.poll(() => storedPreferenceValues(page)).toMatchObject(expected);
}

/**
 * 把顶栏默认收起的平台部件（语言、时区、主题、全屏、刷新、锁屏；D-26，ADMIN-US-227）在这个浏览器上下文里全部打开：
 * 首次文档加载之前写入偏好差异 `widget.hidden: []`。只在还没存过偏好时写，不覆盖用例自己存的偏好。
 */
export async function showAllHeaderWidgets(page: Page): Promise<void> {
  await page.addInitScript(key => {
    if (window.localStorage.getItem(key) === null)
      window.localStorage.setItem(key, JSON.stringify({ version: 1, values: { widget: { hidden: [] } } }));
  }, preferencesStorageKey());
}

/** 经偏好快捷键打开偏好抽屉并等它出现（三端一致；偏好部件默认不在顶栏，D-26 第 1 项）。 */
export async function openPreferences(page: Page): Promise<Locator> {
  await showPreferences(page);
  const drawer = page.getByTestId('admin-preferences');
  await expect(drawer).toBeVisible();
  return drawer;
}

/**
 * 经偏好抽屉「通用」页签的语言选择切换界面语言，等 `<html lang>` 跟上、抽屉关上。页签按位置取（第四个是「通用」）。
 */
export async function chooseLocale(page: Page, locale: 'zh-Hans' | 'en'): Promise<void> {
  const drawer = await openPreferences(page);
  await drawer.getByRole('tab').nth(3).click();
  await chooseItemByName(drawer.getByTestId('pref-app.locale'), locale === 'en' ? 'English' : '简体中文');
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
}

/**
 * 等页面上所有有限动画结束再继续（axe 扫描弹层前必须：入场动画途中前景色会混成灰，报假的对比度违规）。
 * 滚动驱动动画永不 finished，只等 DocumentTimeline 上的有限动画。
 *
 * @remarks
 * ui-sdk 弹层先带着 `data-starting-style` 挂进页面，过一帧再移除它，入场过渡这时才开始：属性还在时 `getAnimations()`
 * 里没有这段过渡，只看「此刻在跑的动画」会立刻放行，axe 扫到透明度近 0 的弹层（React 端打开命令面板后偶发）。
 * 所以先等属性移除；`getAnimations()` 会先刷新样式，属性一移除，过渡就在列表里。
 * 页面切换的淡入（`data-entering`）也比内容晚：Angular 端先画出新页面，导航结束后的下一次变更检测才开始淡入，夹在中间看一次
 * 同样会放行（设置里的「用量与配额」页偶发）。所以连续两帧都没有动画才算结束。
 */
export async function settleAnimations(page: Page): Promise<void> {
  await expect(page.locator('[data-starting-style]')).toHaveCount(0);
  await page.evaluate(async () => {
    const running = () =>
      document
        .getAnimations()
        .filter(
          animation =>
            animation.playState === 'running' &&
            animation.timeline instanceof DocumentTimeline &&
            animation.effect?.getComputedTiming().iterations !== Infinity
        );
    let expired = false;
    const settled = async () => {
      for (let quiet = 0; quiet < 2 && !expired;) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        const finite = running();
        quiet = finite.length ? 0 : quiet + 1;
        await Promise.all(finite.map(animation => animation.finished.catch(() => undefined)));
      }
    };
    await Promise.race([settled(), new Promise(resolve => setTimeout(resolve, 750))]);
    expired = true;
  });
}

/**
 * 整页打开工作台里的另一个地址（取代旧用例的 `page.goto('/local/…')`）：等进入工作台完成再交还——进入期间的重绘会清空已经开始填的表单。
 * @param page - 已登录、进过工作台的页面
 * @param path - 工作台地址，如 `/entities/assets/Asset`
 */
export async function gotoWorkbench(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await enterWorkbench(page);
}

/**
 * 浏览器语言是英文、Playwright 项目是中文时的 {@link openApp}（用例自己 `test.use({ locale: 'en-US' })`）：登录页跟随浏览器语言显示
 * 英文，按英文标签填写邮箱与验证码；按项目语言取文案的 `t()` 在这里取到的是中文，用不上。
 * @param page - 页面
 * @param workbench - worker 的角色夹具
 * @param path - 登录之后打开的工作台地址
 * @param account - 登录的账号，默认编辑者
 */
export async function openAppInEnglish(
  page: Page,
  workbench: RoleFixture,
  path = '/',
  account?: AppAccount
): Promise<void> {
  const { email, otp } = await freshOtp(page.context().request, account ?? workbench.accounts.editor);
  await page.goto(`/login?redirect=${encodeURIComponent(path)}`);
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Verification code', { exact: true }).fill(otp);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByTestId('account-menu').locator('summary')).toContainText(email, { timeout: 15_000 });
  await enterWorkbench(page);
}

/**
 * 概览各统计卡的记录数之和（工作台副本当前分支的记录总数，含未推送的修改）；卡片还没出现、或还有卡片没读到计数时为 `null`。
 * @param page - 停在工作台概览上的页面
 */
export async function dashboardRecordTotal(page: Page): Promise<number | null> {
  // 刷新或重新进入工作台时页面在导航，读到一半的执行上下文被销毁：当作还没读到，交给轮询再读
  const counts = await page
    .getByTestId('dashboard-metric-card')
    .evaluateAll(cards => cards.map(card => (card as HTMLElement).dataset['count']))
    .catch(() => [undefined]);
  if (counts.length === 0 || counts.some(count => count === undefined)) return null;
  return counts.reduce((sum, count) => sum + Number(count), 0);
}
