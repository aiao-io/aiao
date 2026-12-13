import type { Page } from '@playwright/test';
import { openSearch } from '../support/collaboration.js';
import { enterWorkbench, secondTab } from '../support/index.js';
import { chooseItemByName } from '../support/ui-sdk.js';
import {
  chooseLocale,
  createCategory,
  expect,
  expectStoredPreferences,
  gotoWorkbench,
  openApp,
  openAppInEnglish,
  openPreferences,
  test
} from './app-support.js';

/**
 * 工作台国际化的既有用例，由 `apps/react-e2e/src/i18n.spec.ts` 搬来（ADMIN-US-267 步骤一）：改跑全栈基座、以工作台为数据面，断言不变，
 * 只换地址与定位——`/local/…` 换成站点根下的工作台地址，`/local` 首页换成站点根落到的概览（ADMIN-US-247），侧栏换成工作台菜单
 * （`space-search`、`space-dashboard`），搜索页是协作包的原生 DOM 页（文案、实体与字段标签取协作界面的词条），第二个标签页直接共用
 * 同一浏览器上下文里的工作台副本。
 *
 * @remarks 按 ADMIN-US-267 AC#9 删去（不在工作台上改写）：首页入口的断言（`/local` 首页不再存在）与备份恢复的步骤（D-29 之后工作台没有
 * 从备份恢复）。「英文浏览器的语言偏好」自己把浏览器语言设为 en-US，登录页因此是英文的，经 {@link openAppInEnglish} 登录。
 */

async function setLocale(page: Page, locale: 'zh-Hans' | 'en'): Promise<void> {
  // 语言部件默认不在顶栏（D-26）：经偏好抽屉的语言选择切换
  await chooseLocale(page, locale);
  await expectStoredPreferences(page, { app: { locale } });
}

async function tableHeaders(page: Page): Promise<string[]> {
  return page
    .getByTestId('entity-shell')
    .locator('canvas')
    .first()
    .evaluate(element => {
      interface TableLike {
        columns: Array<{ title?: string }>;
      }
      return (element as unknown as { __vtable__: TableLike }).__vtable__.columns.map(column => column.title ?? '');
    });
}

async function categorySnapshot(page: Page, locale: string) {
  return page
    .getByTestId('entity-shell')
    .locator('canvas')
    .first()
    .evaluate((element, locale) => {
      interface TableLike {
        records: Array<Record<string, unknown>>;
        colCount: number;
        getHeaderField(col: number, row: number): unknown;
        getCellValue(col: number, row: number): unknown;
      }
      const table = (element as unknown as { __vtable__: TableLike }).__vtable__;
      const record = table.records[0];
      const column = Array.from({ length: table.colCount }, (_, index) => index).find(
        index => table.getHeaderField(index, 0) === 'createdAt'
      );
      if (!record || column === undefined) throw new Error('分类记录或创建时间列缺失');
      return {
        record: JSON.stringify(record),
        displayed: String(table.getCellValue(column, 1)),
        expected: new Intl.DateTimeFormat(locale, {
          year: 'numeric',
          month: 'numeric',
          day: 'numeric',
          hour: 'numeric',
          minute: 'numeric',
          second: 'numeric'
        }).format(new Date(record['createdAt'] as string))
      };
    }, locale);
}

test.describe('英文浏览器的语言偏好', () => {
  test.use({ locale: 'en-US' });

  test('首次访问跟随浏览器，保存中文后刷新，清除后恢复英文', async ({ page, workbench }) => {
    await openAppInEnglish(page, workbench, '/');
    const language = page.locator('html');
    const description = page.locator('meta[name="description"]');
    // 概览页不再自带 h1 标题（2026-12-08 用户拍板），英文首页证据改用页签栏链接
    const englishHeading = page.getByTestId('admin-tabbar').getByRole('link', { name: 'Overview', exact: true });
    const englishDescription =
      'A local-first, model-driven RxDB workbench for creating, editing, filtering, backing up and restoring data.';
    await expect(englishHeading).toBeVisible();
    await expect(language).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle('Overview · Workbench');
    await expect(description).toHaveAttribute('content', englishDescription);

    await setLocale(page, 'zh-Hans');
    await page.reload();
    await expect(page.getByTestId('admin-tabbar').getByRole('link', { name: '概览', exact: true })).toBeVisible();
    await expect(language).toHaveAttribute('lang', 'zh-Hans');
    await expect(page).toHaveTitle('概览 · 工作台');
    await expect(description).toHaveAttribute('content', /模型驱动本地数据工作台/);

    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-general').click();
    await chooseItemByName(drawer.getByTestId('pref-app.locale'), '跟随运行时');
    await expect(language).toHaveAttribute('lang', 'en');
    await expectStoredPreferences(page, null);
    await page.reload();
    await expect(englishHeading).toBeVisible();
    await expect(language).toHaveAttribute('lang', 'en');
    await expect(page).toHaveTitle('Overview · Workbench');
    await expect(description).toHaveAttribute('content', englishDescription);
  });
});

test.describe('工作台完整国际化', () => {
  test('同一语言切换更新首页、品牌、导航、模型字段和扩展偏好', async ({ page, workbench }) => {
    await openApp(page, workbench, '/');
    await expect(page.getByTestId('admin-tabbar').getByRole('link', { name: '概览', exact: true })).toBeVisible();
    const origin = await page.evaluate(() => performance.timeOrigin);
    await setLocale(page, 'en');
    await expect(page.getByTestId('admin-tabbar').getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
    await expect(page).toHaveTitle('Overview · Workbench');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'A local-first, model-driven RxDB workbench for creating, editing, filtering, backing up and restoring data.'
    );
    await expect(page.getByRole('link', { name: 'Workbench', exact: true })).toBeVisible();
    await expect(page.getByTestId('admin-menu').getByRole('link', { name: 'Asset categories' })).toBeVisible();
    await expect(page.getByTestId('space-dashboard').first()).toContainText('Overview');
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);

    const drawer = await openPreferences(page);
    await expect(drawer.getByRole('heading', { name: 'Preferences', exact: true })).toBeVisible();
    await drawer.getByTestId('pref-tab-extension').click();
    await expect(drawer.getByTestId('pref-extension.searchPageSize')).toHaveValue('20');
    await expect(drawer).toContainText('Results per page');
    await expect(drawer).not.toContainText('全文搜索每页条数');
    await page.keyboard.press('Escape');

    await page.getByTestId('admin-menu').getByRole('link', { name: 'Asset categories' }).click();
    await expect(page.getByTestId('entity-empty-state')).toContainText('Asset categories');
    await page.getByRole('button', { name: '+ New', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Basic information', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Category name is required', { exact: true })).toBeVisible();
    await page.getByRole('group', { name: 'Category name' }).getByRole('textbox').fill('办公设备');
    await expect(page.getByRole('group', { name: 'Description', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('tab', { name: 'Basic information', exact: true })).toHaveCount(0);
    await expect
      .poll(() => tableHeaders(page))
      .toEqual(expect.arrayContaining(['Category name', 'Description', 'Actions']));
    await expect(async () => {
      const snapshot = await categorySnapshot(page, 'en');
      expect(snapshot.displayed).toBe(snapshot.expected);
    }).toPass({ timeout: 5000 });
    const originalRecord = (await categorySnapshot(page, 'en')).record;
    await setLocale(page, 'zh-Hans');
    await expect(async () => {
      const snapshot = await categorySnapshot(page, 'zh-Hans');
      expect(snapshot.displayed).toBe(snapshot.expected);
      expect(snapshot.record).toBe(originalRecord);
    }).toPass({ timeout: 5000 });
    await setLocale(page, 'en');

    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByRole('button', { name: 'Add the first condition', exact: true }).click();
    await page.locator('.rxdb-query-rule').first().locator('button[data-rxdb-query-picker]').first().click();
    await expect(page.locator('[role="treeitem"][data-rxdb-field="name"]')).toContainText('Category name');
    await page.locator('[role="treeitem"][data-rxdb-field="name"]').click();
    // 第一次 Escape 关字段选择器，第二次关筛选弹层：弹层打开时整页是 inert，不关掉点不了导航
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Filter', exact: true })).toBeHidden();

    // 工作台的搜索结果与命令面板写的是协作界面的实体与字段标签（分类 · 名称，ADMIN-US-247）
    await openSearch(page);
    await page.getByTestId('search-input').fill('办公设备');
    await expect(page.getByTestId('search-result')).toHaveCount(1);
    await expect(page.getByTestId('search-result')).toContainText('Category · Name');
    await expect(page.getByTestId('search-result')).toContainText('办公设备');

    await page.keyboard.press('ControlOrMeta+k');
    await page.getByTestId('admin-palette-input').fill('办公设备');
    await expect(
      page.getByRole('group', { name: 'Records', exact: true }).getByTestId('admin-palette-option')
    ).toContainText('Category · Name');
    await page.keyboard.press('Escape');

    await page.getByTestId('admin-menu').getByRole('link', { name: 'Assets' }).click();
    await page.getByRole('button', { name: '+ New', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Name' })).toBeVisible();
    // 关联下拉是自绘列表框：触发器只显示已选项（新建时为空），候选项要展开后才在页面里
    const category = page.getByRole('group', { name: 'Category' }).getByRole('combobox');
    await category.click();
    await expect(page.getByRole('option', { name: '办公设备' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('group', { name: 'Status', exact: true }).getByRole('textbox')).toHaveValue('在用');
  });

  test('搜索与既有页签即时翻译，刷新后保留语言', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await expect(page.getByTestId('admin-tabbar')).toContainText('搜索');
    await page.getByTestId('space-dashboard').first().click();
    await expect(page.getByTestId('admin-tabbar')).toContainText('概览');
    await setLocale(page, 'en');
    await expect(page.getByTestId('admin-tabbar')).toContainText('Search');
    await expect(page.getByTestId('admin-tabbar')).toContainText('Overview');
    await expect(page.getByTestId('admin-tabbar')).not.toContainText('概览');
    // 概览页不再自带 h1 标题（2026-12-08 用户拍板）；上面的页签文本断言已覆盖「即时翻译」语义
    await expect(page.getByTestId('dashboard-page')).toBeVisible();

    await openSearch(page);
    await expect(page.getByTestId('search-input')).toHaveAttribute('placeholder', 'Type a keyword to search records');
    await page.getByTestId('search-input').fill('no-such-workbench-record');
    // 工作台搜索页的无结果说明在状态行（search-state），不在结果列表里
    await expect(page.getByTestId('search-state')).toContainText('No matching records');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByTestId('search-input')).toHaveAttribute('placeholder', 'Type a keyword to search records');
    await setLocale(page, 'zh-Hans');
    await expect(page.getByTestId('admin-tabbar')).toContainText('搜索');
    await expect(page.getByTestId('admin-tabbar')).toContainText('概览');
    await expect(page).toHaveTitle('搜索 · 工作台');
    await gotoWorkbench(page, '/entities/assets/Unknown');
    await setLocale(page, 'en');
    await expect(page.getByTestId('entity-load-failed')).toContainText('Loading failed');
    await expect(page.getByTestId('entity-load-failed')).toContainText('Entity assets/Unknown was not found.');
  });

  test('跨标签切换更新已打开的表单和标签，保留输入内容和关联选择', async ({ page, workbench }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    await createCategory(page, '跨标签分类');
    await setLocale(page, 'en');
    // 同一浏览器上下文的另一个标签页：工作台副本与当前分支按浏览器上下文共用，不用再带库名
    const second = await secondTab(page, '/entities/assets/Asset');
    await enterWorkbench(second);
    await expect(second.locator('html')).toHaveAttribute('lang', 'en');
    await second.getByRole('button', { name: '+ New', exact: true }).click();
    await second.getByRole('group', { name: 'Name' }).getByRole('textbox').fill('Untranslated user content');
    await second.getByRole('group', { name: 'Category' }).getByRole('combobox').click();
    await second.getByRole('option', { name: '跨标签分类', exact: true }).click();

    await setLocale(page, 'zh-Hans');
    await expect(second.locator('html')).toHaveAttribute('lang', 'zh-Hans');
    await expect(second.getByRole('button', { name: '保存', exact: true })).toBeVisible();
    await expect(second.getByRole('tab', { name: '基本信息', exact: true })).toBeVisible();
    await expect(second.getByRole('group', { name: '名称' }).getByRole('textbox')).toHaveValue(
      'Untranslated user content'
    );
    await expect(second.getByRole('group', { name: '分类' }).getByRole('combobox')).toHaveText('跨标签分类');
    await expect(second.getByRole('group', { name: '状态', exact: true }).getByRole('textbox')).toHaveValue('在用');
    await expect(second.getByTestId('admin-tabbar')).toContainText('资产');
    await second.close();
  });
});
