import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import {
  expect,
  openApp,
  openPreferences,
  preferencesStorageKey,
  settleAnimations,
  showAllHeaderWidgets,
  test
} from './app-support.js';

/**
 * 后台外壳 a11y 走查（axe）：弹层（偏好抽屉各页签、命令面板、锁屏、打开的菜单）与主题 / 布局 / 移动端变体。
 * 页面内容的走查见 workbench.a11y.spec.ts；这里只管外壳自己的 DOM，发现的违规就地修组件。
 *
 * @remarks
 * 由 `apps/react-e2e/src/admin-shell.a11y.spec.ts` 移来（ADMIN-US-267 步骤一）：不再经模拟认证服务登录、不再跑本机库子树 `/local/…`，
 * 改以角色夹具里的编辑者经全局登录页登录、在站点根下的工作台上走查（{@link openApp}）。断言不变，只换地址与定位：宿主页换成工作台的
 * `/search`，第二个页签经工作台菜单的「概览」打开；偏好种子与顶栏部件的初始化脚本都在登录之前登记。没有按 AC#9 删去的断言。
 */

/** 在首次文档加载前写入偏好，直接以指定偏好启动（不经抽屉）。 */
async function seedPreferences(page: Page, values: Record<string, unknown>): Promise<void> {
  await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
    preferencesStorageKey(),
    JSON.stringify({ version: 1, values })
  ] as const);
}

/** 扫描 `selector` 范围内的 axe 违规；先等外壳出现、动画结束，避免入场动画途中的假对比度违规。 */
async function scan(page: Page, selector: string): Promise<unknown[]> {
  await expect(page.getByTestId('admin-shell')).toBeVisible();
  await settleAnimations(page);
  const results = await new AxeBuilder({ page }).include(selector).analyze();
  return results.violations;
}

test.describe('后台外壳 a11y 走查', () => {
  test('偏好抽屉：五个页签 axe 零违规', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    for (const tab of ['appearance', 'layout', 'shortcuts', 'general', 'extension']) {
      await drawer.getByTestId(`pref-tab-${tab}`).click();
      expect(await scan(page, '[data-testid="admin-preferences"]'), `偏好抽屉 / ${tab}`).toEqual([]);
    }
  });

  test('命令面板：打开并有结果时 axe 零违规', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette-option').first()).toBeVisible();
    expect(await scan(page, '[data-testid="admin-palette"]'), '命令面板').toEqual([]);
  });

  test('锁屏：设置密码界面与解锁界面 axe 零违规', async ({ page, workbench }) => {
    // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：这条用例专测顶栏上的部件，先在偏好里打开它们
    await showAllHeaderWidgets(page);
    await openApp(page, workbench, '/search');
    await page.getByTestId('admin-widget-lock').click();
    await expect(page.getByTestId('admin-lock')).toBeVisible();
    expect(await scan(page, '[data-testid="admin-lock"]'), '锁屏 / 设置密码').toEqual([]);

    await page.getByTestId('admin-lock-input').fill('s3cret-pass');
    await page.getByTestId('admin-lock-submit').click();
    await page.getByTestId('admin-widget-lock').click();
    await expect(page.getByTestId('admin-lock-forgot')).toBeVisible();
    expect(await scan(page, '[data-testid="admin-lock"]'), '锁屏 / 解锁').toEqual([]);
  });

  for (const widget of ['language', 'timezone']) {
    test(`顶栏 ${widget} 菜单：打开时 axe 零违规`, async ({ page, workbench }) => {
      // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：语言与时区菜单挂在顶栏部件上，先在偏好里打开它们
      await showAllHeaderWidgets(page);
      await openApp(page, workbench, '/search');
      await page.getByTestId(`admin-widget-${widget}`).click();
      await expect(page.getByRole('menu')).toBeVisible();
      expect(await scan(page, '[role="menu"]'), `菜单 / ${widget}`).toEqual([]);
    });
  }

  test('页签右键菜单：打开时 axe 零违规', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.getByTestId('admin-tab').first().click({ button: 'right' });
    await expect(page.getByTestId('admin-tab-menu')).toBeVisible();
    expect(await scan(page, '[data-testid="admin-tab-menu"]'), '菜单 / 页签右键').toEqual([]);
  });

  // 三个工作台启用的主题（workbench-shell.ts 的 pickThemes）逐个走查：外壳与打开的偏好面板
  for (const theme of [
    'light',
    'dark',
    'material',
    'material-dark',
    'cupcake',
    'emerald',
    'corporate',
    'retro',
    'nord',
    'dracula',
    'night',
    'business'
  ]) {
    test(`主题 ${theme}：外壳与偏好面板 axe 零违规`, async ({ page, workbench }) => {
      await seedPreferences(page, { theme: { name: theme } });
      await openApp(page, workbench, '/search');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await scan(page, '#layout-main'), `主题 ${theme}`).toEqual([]);
      await openPreferences(page);
      expect(await scan(page, '[data-testid="admin-preferences"]'), `主题 ${theme} / 偏好面板`).toEqual([]);
    });
  }

  for (const layout of ['sidebar-nav', 'header-sidebar-nav', 'header-nav']) {
    test(`布局 ${layout}：外壳 axe 零违规`, async ({ page, workbench }) => {
      await seedPreferences(page, { app: { layout } });
      await openApp(page, workbench, '/entities/assets/AssetCategory');
      await expect(page.getByTestId('entity-shell')).toBeVisible();
      expect(await scan(page, '#layout-main'), `布局 ${layout}`).toEqual([]);
    });
  }

  test('侧栏折叠为图标轨：axe 零违规', async ({ page, workbench }) => {
    await seedPreferences(page, { sidebar: { collapsed: true } });
    await openApp(page, workbench, '/search');
    await expect(page.getByTestId('admin-sidebar')).toHaveAttribute('data-collapsed', 'true');
    expect(await scan(page, '#layout-main'), '图标轨').toEqual([]);
  });

  test('开启水印、页脚、全部顶栏部件与多页签：axe 零违规', async ({ page, workbench }) => {
    await seedPreferences(page, {
      app: { watermark: true, watermarkContent: '内部资料' },
      footer: { enable: true },
      widget: { hidden: [] }
    });
    await openApp(page, workbench, '/search');
    await page.getByTestId('space-dashboard').first().click();
    await expect(page.getByTestId('admin-tab')).toHaveCount(2);
    for (const key of ['language', 'timezone', 'theme', 'fullscreen', 'refresh', 'lock'])
      await expect(page.getByTestId(`admin-widget-${key}`), `顶栏的 ${key}`).toBeVisible();
    expect(await scan(page, '#layout-main'), '水印 / 页脚 / 顶栏部件 / 页签').toEqual([]);
  });

  test('移动端：抽屉关闭与打开两种状态 axe 零违规', async ({ page, workbench }) => {
    // 先在桌面宽度下登录、进入工作台（等顶栏同步组与底部分支芯片），再切到窄屏
    await openApp(page, workbench, '/search');
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await scan(page, '#layout-main'), '移动端 / 抽屉关闭').toEqual([]);
    await page.getByTestId('admin-menu-toggle').click();
    await expect(page.getByTestId('admin-menu-toggle')).toHaveAttribute('aria-expanded', 'true');
    expect(await scan(page, '#layout-main'), '移动端 / 抽屉打开').toEqual([]);
  });
});
