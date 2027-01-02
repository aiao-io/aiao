import type { Page } from '@playwright/test';
import { openSearch } from '../support/collaboration.js';
import { bilingual } from '../support/i18n.js';
import { createRecord, createTask, enterWorkbench, presetPreferences } from '../support/index.js';
import {
  expect,
  expectStoredPreferences,
  gotoWorkbench,
  openApp,
  openPreferences,
  preferencesStorageKey,
  settleAnimations,
  showAllHeaderWidgets,
  storedPreferenceValues,
  test
} from './app-support.js';

/**
 * 执行 `navigate`，交回一个读取函数：从那时起开始播放过的页面切换动画名（`admin-fade*`）。监听放在捕获阶段的 `animationstart` 上，
 * 比在固定时刻采样 `getAnimations()` 稳——动画只有 240ms。
 */
async function recordPageAnimations(page: Page, navigate: () => Promise<unknown>): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const holder = window as unknown as { __started?: string[] };
    const started = holder.__started ?? [];
    if (!holder.__started) {
      holder.__started = started;
      document.addEventListener('animationstart', event => started.push((event as AnimationEvent).animationName), true);
    }
    started.length = 0;
  });
  await navigate();
  return () =>
    page.evaluate(() =>
      ((window as unknown as { __started: string[] }).__started ?? []).filter(name => name.startsWith('admin-fade'))
    );
}

/**
 * 后台外壳（@aiao/rx-admin）在 rx-admin-template-react 里的验收：
 * 偏好抽屉（外观 / 布局 / 快捷键 / 通用 / 拓展）、页签栏、命令面板、锁屏、多语言。
 * 每个用例一个全新 context，偏好与页签都从默认值起步。
 *
 * @remarks
 * 由 `apps/react-e2e/src/admin-shell.spec.ts` 移来（ADMIN-US-267 步骤一）：不再经模拟认证服务登录、不再跑本机库子树 `/local/…`，
 * 改以角色夹具里的编辑者经全局登录页登录、在站点根下的工作台上跑（{@link openApp}）。断言不变，只换地址与定位：宿主页 `/local/search`
 * 换成工作台的 `/search`，侧栏是工作台菜单（实体组、顶层的「概览」；搜索只在顶栏），偏好种子与顶栏部件的
 * 初始化脚本都在登录之前登记。要录入记录的用例先经分支芯片新建一条只在本机的分支（有编辑权但停在主干上时实体页停用）。
 * 按 AC#9 删去的断言：品牌回到首页之后「首页没有页签、关闭快捷键之后仍停在首页」（首页下线，站点根落到概览，概览有自己的页签）。
 */
test.describe('后台外壳：偏好抽屉', () => {
  test('从顶栏打开偏好抽屉，显示五个页签并支持 Esc 关闭', async ({ page, workbench }) => {
    // 设置按钮只对持有 manage 的成员渲染（2026-12-10 评审修复）：要量设置按钮的位置并点开设置导航，用管理员跑
    await openApp(page, workbench, '/search', workbench.accounts.admin);
    const sidebar = page.getByTestId('admin-sidebar');
    const account = sidebar.getByTestId('account-menu');
    const settings = sidebar.getByTestId('workbench-settings');
    await expect(sidebar.getByTestId('space-search')).toHaveCount(0);
    await expect(account).toBeVisible();
    await expect(page.getByTestId('admin-widget-search')).toHaveCount(1);
    await expect
      .poll(
        async () => {
          const [user, action] = await Promise.all([account.locator('summary').boundingBox(), settings.boundingBox()]);
          if (!user || !action) return false;
          const userCenter = user.y + user.height / 2;
          const actionCenter = action.y + action.height / 2;
          return action.x >= user.x + user.width && Math.abs(actionCenter - userCenter) < 1;
        },
        { message: '设置与账号同一行，位于账号右侧' }
      )
      .toBe(true);
    const preferences = page.getByRole('banner').getByTestId('admin-widget-preferences');
    await preferences.click();
    const drawer = page.getByTestId('admin-preferences');
    await expect(drawer).toBeVisible();
    await expect(drawer.getByRole('tab')).toHaveText(['外观', '布局', '快捷键', '通用', '拓展']);
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await settings.click();
    await expect(sidebar.getByTestId('space-dashboard')).toHaveCount(0);
    await expect(sidebar.getByTestId('workbench-preferences')).toHaveCount(0);
    await expect(preferences).toBeVisible();
    await page.getByTestId('workbench-settings-back').click();
    await expect(page.getByTestId('space-dashboard')).toBeVisible();
  });

  test('快捷键 Mod+, 打开抽屉', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.keyboard.press('ControlOrMeta+,');
    await expect(page.getByTestId('admin-preferences')).toBeVisible();
  });

  test('主题：点击卡片立即生效、刷新保留，重置恢复默认', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const root = page.locator('html');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-theme-dracula').click();
    await expect(root).toHaveAttribute('data-theme', 'dracula');
    await expect(root).toHaveCSS('color-scheme', 'dark');
    await expectStoredPreferences(page, { theme: { name: 'dracula' } });

    await page.reload();
    await expect(root).toHaveAttribute('data-theme', 'dracula');

    const reopened = await openPreferences(page);
    await reopened.getByTestId('pref-reset').click();
    await expect(root).not.toHaveAttribute('data-theme', 'dracula');
    await expectStoredPreferences(page, null);
  });

  for (const { name, label, scheme, background } of [
    { name: 'material', label: 'Material', scheme: 'light', background: 'rgb(253, 254, 255)' },
    { name: 'material-dark', label: 'Material Dark', scheme: 'dark', background: 'rgb(20, 22, 24)' }
  ]) {
    test(`${label}：参考配色、大圆角、宽留白，刷新保留，切回浅色恢复布局`, async ({ page, workbench }) => {
      await openApp(page, workbench, '/search');
      const root = page.locator('html');
      const shell = page.getByTestId('admin-shell');
      const content = page.locator('.admin-content');
      const drawer = await openPreferences(page);
      const material = drawer.getByTestId(`pref-theme-${name}`);
      await expect(material).toHaveText(label);
      await expect(material).toHaveCSS('border-radius', '20px');
      await material.click();
      await expect(root).toHaveAttribute('data-theme', name);
      await expect(root).toHaveCSS('color-scheme', scheme);
      await expect(shell).toHaveCSS('background-color', background);
      await expect(shell).toHaveCSS('padding-top', '16px');
      await expect(shell).toHaveCSS('column-gap', '20px');
      await expect(content).toHaveCSS('border-radius', '20px');
      await expect(content).toHaveCSS('padding-top', '24px');
      await expectStoredPreferences(page, { theme: { name } });
      await page.reload();
      await expect(root).toHaveAttribute('data-theme', name);
      await expect(content).toHaveCSS('border-radius', '20px');
      await expect(shell).toHaveCSS('padding-top', '16px');
      const reopened = await openPreferences(page);
      await reopened.getByTestId('pref-theme-light').click();
      await expect(shell).toHaveCSS('padding-top', '0px');
      await expect(content).toHaveCSS('border-radius', '0px');
    });
  }

  test('Material：窄屏保留留白，侧栏可打开且内容不横向溢出', async ({ page, workbench }) => {
    // 先在桌面宽度下登录、进入工作台（等顶栏同步组与底部分支芯片），再切到窄屏
    await openApp(page, workbench, '/search');
    await page.setViewportSize({ width: 390, height: 844 });
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-theme-material').click();
    await page.keyboard.press('Escape');
    const shell = page.getByTestId('admin-shell');
    await expect(shell).toHaveAttribute('data-mobile', 'true');
    await expect(shell).toHaveCSS('padding-top', '8px');
    await expect(page.locator('.admin-content')).toHaveCSS('padding-top', '16px');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByTestId('admin-menu-toggle').click();
    await expect(page.locator('.admin-sidebar')).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('admin-widget-search')).toBeVisible();
  });

  test('顶栏主题按钮在 系统 / 亮 / 暗 / 各主题 间循环', async ({ page, workbench }) => {
    // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：这条用例专测顶栏上的部件，先在偏好里打开它们
    await showAllHeaderWidgets(page);
    await openApp(page, workbench, '/search');
    const root = page.locator('html');
    const toggle = page.getByTestId('admin-widget-theme');
    await toggle.click();
    const first = (await root.getAttribute('data-theme')) ?? '';
    await toggle.click();
    await expect(root).not.toHaveAttribute('data-theme', first);
    await expectStoredPreferences(page, { theme: { name: expect.any(String) } });
  });

  test('顶栏全屏按钮进入全屏，外部退出后状态同步回来', async ({ page, workbench }) => {
    // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：这条用例专测顶栏上的部件，先在偏好里打开它们
    await showAllHeaderWidgets(page);
    await openApp(page, workbench, '/search');
    const toggle = page.getByTestId('admin-widget-fullscreen');
    await expect(toggle).toHaveAttribute('aria-label', '全屏');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAttribute('aria-label', '退出全屏');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    // 模拟 Esc 之类的浏览器外部退出：按钮状态须经 fullscreenchange 同步回来
    await page.evaluate(() => document.exitFullscreen());
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveAttribute('aria-label', '全屏');
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  });

  test('布局：切到顶栏导航后侧栏消失、顶栏出现水平菜单，刷新保留', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-layout').click();
    await drawer.getByTestId('pref-app.layout-header-nav').click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('admin-sidebar')).toHaveCount(0);

    const headerMenu = page.getByTestId('admin-header-menu');
    await expect(headerMenu).toBeVisible();
    // 工作台菜单里实体在实体组（本机库菜单叫「实体」）
    await headerMenu.getByRole('button', { name: /资产/ }).hover();
    const link = headerMenu.getByRole('link', { name: '资产分类' });
    // 下拉要真的露在菜单条之外：命中测试落在链接上，而不是被 overflow 裁掉后点到下面的页签栏
    await expect
      .poll(() =>
        link.evaluate(element => {
          const { x, y, width, height } = element.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          return hit === element || element.contains(hit);
        })
      )
      .toBe(true);
    const box = await link.boundingBox();
    await page.mouse.click((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2);
    await page.waitForURL('**/entities/assets/AssetCategory');

    await page.reload();
    await expect(page.getByTestId('admin-sidebar')).toHaveCount(0);
    await expect(page.getByTestId('admin-header-menu')).toBeVisible();
  });

  test('布局：顶栏 + 侧栏模式下顶栏横跨整个宽度，侧栏与页签 / 内容区排在它下面', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-layout').click();
    await drawer.getByTestId('pref-app.layout-header-sidebar-nav').click();
    await page.keyboard.press('Escape');

    const header = page.getByTestId('admin-header');
    const slot = page.locator('.admin-sidebar-slot');
    const tabbar = page.getByTestId('admin-tabbar');
    await expect(header).toContainText('工作台');
    const viewport = page.viewportSize();
    const [headerBox, slotBox, tabbarBox] = await Promise.all([
      header.boundingBox(),
      slot.boundingBox(),
      tabbar.boundingBox()
    ]);
    expect(headerBox?.x).toBe(0);
    expect(headerBox?.width).toBe(viewport?.width);
    // 侧栏从顶栏下沿开始；页签栏在侧栏右侧、同样从顶栏下沿开始
    expect(slotBox?.y).toBe((headerBox?.y ?? 0) + (headerBox?.height ?? 0));
    expect(tabbarBox?.x).toBe((slotBox?.x ?? 0) + (slotBox?.width ?? 0));
    expect(tabbarBox?.y).toBe(slotBox?.y);
  });

  test('布局：布局模式只有三种，没有全屏内容；已保存的全屏内容回到默认布局', async ({ page, workbench }) => {
    // 全屏内容已下线：旧偏好里存着它的用户被清洗回默认的侧栏导航，不会卡在一个选不到的模式上
    await presetPreferences(page, { app: { layout: 'full-content' } });
    await openApp(page, workbench, '/search');
    await expect(page.getByTestId('admin-sidebar')).toBeVisible();
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-layout').click();
    await expect(drawer.locator('[data-testid^="pref-app.layout-"]')).toHaveCount(3);
    await expect(drawer.getByTestId('pref-app.layout-full-content')).toHaveCount(0);
    await expect(drawer.getByTestId('pref-app.layout-sidebar-nav')).toHaveAttribute('aria-pressed', 'true');
  });

  test('侧栏折叠为图标轨，悬停临时展开，刷新后保留', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const sidebar = page.getByTestId('admin-sidebar');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    const expanded = (await sidebar.boundingBox())?.width ?? 0;
    expect(expanded).toBeGreaterThan(200);

    // 侧栏底部是账号块（折叠开关移到顶栏）：折叠开关是顶栏的 admin-menu-toggle
    await page.getByTestId('admin-menu-toggle').click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect.poll(async () => (await sidebar.boundingBox())?.width ?? expanded).toBeLessThan(80);
    await settleAnimations(page);
    const main = page.locator('.admin-main');
    const railEdge = (await main.boundingBox())!.x;

    await sidebar.hover();
    await expect(sidebar).toHaveAttribute('data-hover-expanded', 'true');
    // 悬停展开是盖在内容上的浮层：侧栏变宽，占位仍是图标轨，内容区左缘不动
    await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThan(200);
    expect((await main.boundingBox())!.x).toBe(railEdge);
    await page.mouse.move(800, 400);
    await expect(sidebar).toHaveAttribute('data-hover-expanded', 'false');

    await page.reload();
    await expect(page.getByTestId('admin-sidebar')).toHaveAttribute('data-collapsed', 'true');
  });

  test('通用：开启水印后出现水印层，开启页脚后出现页脚', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await expect(page.getByTestId('admin-footer')).toHaveCount(0);
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-general').click();
    await drawer.getByTestId('pref-app.watermark').check();
    await drawer.getByTestId('pref-app.watermarkContent').fill('内部资料');
    await expect(page.getByTestId('admin-watermark')).toHaveCSS('background-image', /url\("data:image/);

    await drawer.getByTestId('pref-tab-layout').click();
    await drawer.getByTestId('pref-footer.enable').check();
    await expect(page.getByTestId('admin-footer')).toBeVisible();
    await expectStoredPreferences(page, {
      app: { watermark: true, watermarkContent: '内部资料' },
      footer: { enable: true }
    });
  });

  test('通用：切换动画六个选项排成整齐的网格（含无动画），选「无动画」后页面切换不再播放动画', async ({
    page,
    workbench
  }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-general').click();
    const names = ['none', 'fade', 'fade-slide', 'fade-up', 'fade-down', 'fade-scale'];
    const card = (name: string) => drawer.getByTestId(`pref-transition.name-${name}`);
    // 六张卡片每行张数相同（面板宽时两行三列，窄时三行两列），不会剩一张孤零零落在最后一行
    await expect
      .poll(async () => {
        const tops = await Promise.all(names.map(async name => Math.round((await card(name).boundingBox())!.y)));
        const rows = [...new Set(tops)].map(top => tops.filter(value => value === top).length);
        return rows.every(count => count === rows[0]) && rows.length * rows[0] === names.length;
      })
      .toBe(true);
    // 关闭动画就是选「无动画」，没有单独的启用开关
    await expect(drawer.getByTestId('pref-transition.enable')).toHaveCount(0);

    // 缩放：切页时播放缩放动画
    await card('fade-scale').click();
    await expect(page.locator('html')).toHaveAttribute('data-transition', 'fade-scale');
    await page.keyboard.press('Escape');
    const scaled = await recordPageAnimations(page, () => page.getByTestId('space-dashboard').first().click());
    await expect.poll(scaled).toContain('admin-fade-scale');

    // 无动画：偏好落盘，切页没有任何页面切换动画
    const again = await openPreferences(page);
    await again.getByTestId('pref-tab-general').click();
    await card('none').click();
    await expect(card('none')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('html')).toHaveAttribute('data-transition', 'none');
    await expectStoredPreferences(page, { transition: { name: 'none' } });
    await page.keyboard.press('Escape');
    const none = await recordPageAnimations(page, () => page.goBack());
    // 断言的是「一段时间内无事发生」，只能等一段固定的时间
    await page.waitForTimeout(500);
    expect(await none()).toEqual([]);
  });

  test('导入偏好：粘贴 JSON 应用；非法内容给出错误且不改动', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const root = page.locator('html');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-import').click();
    const text = drawer.getByTestId('pref-import-text');
    await text.fill('not json');
    await drawer.getByTestId('pref-import-apply').click();
    await expect(drawer.getByRole('alert')).toBeVisible();
    await text.fill('[1, 2]');
    await drawer.getByTestId('pref-import-apply').click();
    await expect(drawer.getByRole('alert')).toBeVisible();
    await expect(root).not.toHaveAttribute('data-theme', 'night');

    await text.fill(JSON.stringify({ theme: { name: 'night' } }));
    await drawer.getByTestId('pref-import-apply').click();
    await expect(root).toHaveAttribute('data-theme', 'night');
    await expect(drawer.getByTestId('pref-import-panel')).toHaveCount(0);
  });

  test('导入非法时区后后台保持可用，刷新后仍能打开偏好', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-import').click();
    await drawer
      .getByTestId('pref-import-text')
      .fill(JSON.stringify({ theme: { name: 'dark' }, app: { timezone: 'Mars/Base' } }));
    await drawer.getByTestId('pref-import-apply').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(drawer).toBeVisible();
    await drawer.getByTestId('pref-tab-general').click();
    // 非法时区被丢弃，下拉停在「跟随浏览器」（ui-sdk 下拉的触发按钮写着选中项的文字，不是原生输入框，没有 value）
    await expect(drawer.getByTestId('pref-app.timezone')).toHaveText(/跟随浏览器|Follow browser/);
    await expectStoredPreferences(page, { theme: { name: 'dark' } });
    await page.reload();
    await expect(page.getByTestId('admin-shell')).toBeVisible();
    const reopened = await openPreferences(page);
    await reopened.getByTestId('pref-tab-general').click();
    await expect(reopened.getByTestId('pref-app.timezone')).toHaveText(/跟随浏览器|Follow browser/);
  });

  test('拓展：搜索每页条数即时生效、按应用前缀持久化，刷新保留且可恢复默认', async ({ page, workbench }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    // 有编辑权但停在主干上时实体页停用：先新建一条只在本机的分支
    await createTask(page, '扩展分页');
    for (let i = 1; i <= 6; i++) {
      await createRecord(page, '资产分类', { 分类名: `扩展分页 ${i}` });
    }
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-extension').click();
    const size = drawer.getByTestId('pref-extension.searchPageSize');
    await expect(size).toHaveValue('20');
    await size.fill('5');
    await size.press('Enter');
    await expectStoredPreferences(page, { extension: { searchPageSize: 5 } });
    await page.keyboard.press('Escape');

    await openSearch(page);
    await page.getByTestId('search-input').fill('扩展分页');
    const results = page.getByTestId('search-result');
    await expect(results).toHaveCount(5);
    await page.getByRole('button', { name: '加载更多', exact: true }).click();
    await expect(results).toHaveCount(6);

    await page.reload();
    await enterWorkbench(page);
    await page.getByTestId('search-input').fill('扩展分页');
    await expect(results).toHaveCount(5);
    const reopened = await openPreferences(page);
    await reopened.getByTestId('pref-tab-extension').click();
    await expect(reopened.getByTestId('pref-extension.searchPageSize')).toHaveValue('5');
    const preferenceKeys = await page.evaluate(() =>
      Object.keys(localStorage).filter(key => key.endsWith('.preferences'))
    );
    expect(preferenceKeys).toEqual([preferencesStorageKey()]);
    await reopened.getByTestId('pref-reset').click();
    await expect(reopened.getByTestId('pref-extension.searchPageSize')).toHaveValue('20');
    await expectStoredPreferences(page, null);
    await page.keyboard.press('Escape');
    await expect(results).toHaveCount(6);
    await expect(page.getByRole('button', { name: '加载更多', exact: true })).toHaveCount(0);
    await page.reload();
    await enterWorkbench(page);
    await page.getByTestId('search-input').fill('扩展分页');
    await expect(results).toHaveCount(6);
  });

  test(
    '拓展：账号菜单、设置按钮与切换导航三个开关即时挂卸顶栏按钮，刷新保留（2026-12-10 拍板）',
    bilingual,
    async ({ page, workbench }) => {
      // 设置按钮只对持有 manage 的成员渲染（2026-12-10 评审修复）：用管理员跑
      await openApp(page, workbench, '/', workbench.accounts.admin);
      const sidebar = page.getByTestId('admin-sidebar');
      await expect(page.getByTestId('admin-menu-toggle')).toBeVisible();
      await expect(sidebar.getByTestId('account-menu')).toBeVisible();
      await expect(sidebar.getByTestId('workbench-settings')).toBeVisible();

      const drawer = await openPreferences(page);
      await drawer.getByTestId('pref-tab-extension').click();
      await drawer.getByTestId('pref-extension.showAccount').click();
      await expect(sidebar.getByTestId('account-menu')).toHaveCount(0);
      await drawer.getByTestId('pref-extension.showSettings').click();
      await expect(sidebar.getByTestId('workbench-settings')).toHaveCount(0);
      await drawer.getByTestId('pref-extension.showMenuToggle').click();
      await expect(page.getByTestId('admin-menu-toggle')).toHaveCount(0);
      await expectStoredPreferences(page, {
        extension: { showAccount: false, showSettings: false, showMenuToggle: false }
      });
      await page.keyboard.press('Escape');
      await expect(drawer).toBeHidden();

      await page.reload();
      await enterWorkbench(page);
      await expect(page.getByTestId('admin-menu-toggle')).toHaveCount(0);
      await expect(page.getByTestId('account-menu')).toHaveCount(0);
      await expect(page.getByTestId('workbench-settings')).toHaveCount(0);

      // 重置偏好：三个按钮随默认值一起恢复
      const reopened = await openPreferences(page);
      await reopened.getByTestId('pref-tab-extension').click();
      await reopened.getByTestId('pref-reset').click();
      await expect(page.getByTestId('admin-menu-toggle')).toBeVisible();
      await expect(page.getByTestId('account-menu')).toBeVisible();
      await expect(page.getByTestId('workbench-settings')).toBeVisible();
      await expectStoredPreferences(page, null);
    }
  );
});

test.describe('后台外壳：持久化与首屏', () => {
  test('首屏：应用入口脚本还没执行时，内联脚本已把保存的主题写到根节点（不闪烁）', async ({ page }) => {
    await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [
      preferencesStorageKey(),
      JSON.stringify({ version: 1, values: { theme: { name: 'dracula' } } })
    ] as const);
    // 拦掉三端应用入口脚本，页面上只剩 index.html 的内联脚本；应用不运行、登录不了，直接打开工作台地址看首屏
    await page.route(
      url => /\/(src\/main\.tsx?|assets\/index-[^/]+\.js|main-[^/]+\.js)$/.test(url.pathname),
      route => route.abort()
    );
    await page.goto('/search');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dracula');
    await expect(page.getByTestId('admin-shell')).toHaveCount(0);
  });

  test('跨标签同步：另一个标签页改了主题，当前页立即跟随', async ({ page, context, workbench }) => {
    await openApp(page, workbench, '/search');
    const other = await context.newPage();
    // 同一浏览器上下文共用登录会话：直接打开工作台地址
    await gotoWorkbench(other, '/search');
    const drawer = await openPreferences(other);
    await drawer.getByTestId('pref-theme-dracula').click();
    await expect(other.locator('html')).toHaveAttribute('data-theme', 'dracula');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dracula');
  });

  test('外观：字号、主色、圆角、灰色模式写入根节点，重置后全部清除', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const root = page.locator('html');
    const style = (name: string): Promise<string> =>
      root.evaluate((element, key) => element.style.getPropertyValue(key), name);
    const drawer = await openPreferences(page);

    const size = drawer.getByTestId('pref-theme.fontSize');
    await size.fill('18');
    await size.press('Enter');
    await expect(root).toHaveCSS('font-size', '18px');
    await drawer.getByTestId('pref-theme.radius-0.5').click();
    await expect.poll(() => style('--radius-box')).toBe('0.5rem');
    // 取色器的输入框（ui-sdk）按回车才提交，同字号输入框
    const color = drawer.getByTestId('pref-color-input');
    await color.fill('#ff0000');
    await color.press('Enter');
    await expect.poll(() => style('--color-primary')).toBe('#ff0000');
    await drawer.getByTestId('pref-app.colorGrayMode').check();
    await expect(root).toHaveAttribute('data-color-mode', 'gray');
    await expectStoredPreferences(page, {
      theme: { fontSize: 18, radius: '0.5', colorPrimary: '#ff0000' },
      app: { colorGrayMode: true }
    });

    await drawer.getByTestId('pref-reset').click();
    await expect(root).not.toHaveAttribute('data-color-mode', /.+/);
    await expect.poll(() => style('--color-primary')).toBe('');
    await expect.poll(() => style('--radius-box')).toBe('');
    await expect.poll(() => style('font-size')).toBe('');
  });

  test('旧存储键迁移：theme 与 workbench-sidebar-pinned 并入偏好，之后以新键为准', async ({ page, workbench }) => {
    await page.addInitScript(() => {
      // 只在这个文档第一次加载时种旧键：刷新后旧键不应再覆盖新键
      if (window.sessionStorage.getItem('__legacy_seeded__') === '1') return;
      window.sessionStorage.setItem('__legacy_seeded__', '1');
      window.localStorage.setItem('theme', 'dark');
      window.localStorage.setItem('workbench-sidebar-pinned', '0');
    });
    await openApp(page, workbench, '/search');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('admin-sidebar')).toHaveAttribute('data-collapsed', 'true');
    await expectStoredPreferences(page, { theme: { name: 'dark' }, sidebar: { collapsed: true } });

    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-theme-light').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expectStoredPreferences(page, { theme: { name: 'light' } });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  });
});

test.describe('后台外壳：侧栏宽度', () => {
  test('拖拽手柄与键盘调整宽度，限制在 160–320，刷新后保留', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const resizer = page.getByTestId('admin-sidebar-resizer');
    await expect(resizer).toHaveAttribute('aria-valuenow', '240');

    const box = await resizer.boundingBox();
    expect(box).not.toBeNull();
    const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const y = (box?.y ?? 0) + 200;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 150, y, { steps: 8 });
    await page.mouse.up();
    await expect(resizer).toHaveAttribute('aria-valuenow', '320');
    await expectStoredPreferences(page, { sidebar: { width: 320 } });

    await resizer.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await expect(resizer).toHaveAttribute('aria-valuenow', '288');
    await expect(page.locator('html')).toHaveCSS('--admin-sidebar-width', '288px');

    await page.reload();
    await expect(page.getByTestId('admin-sidebar-resizer')).toHaveAttribute('aria-valuenow', '288');
  });

  test('拖动中侧栏紧跟指针：宽度过渡关闭、偏好不写入，松手后才提交并恢复过渡', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const resizer = page.getByTestId('admin-sidebar-resizer');
    const slot = page.locator('.admin-sidebar-slot');
    await expect(resizer).toHaveAttribute('aria-valuenow', '240');
    await expect(slot).not.toHaveCSS('transition-property', 'none');

    const box = await resizer.boundingBox();
    expect(box).not.toBeNull();
    const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const y = (box?.y ?? 0) + 200;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 4 });

    // 过渡不关，宽度会被 240ms 的动画拖在指针后面；偏好每次移动都写，整个外壳会随之重渲染
    await expect(slot).toHaveCSS('transition-property', 'none');
    await expect(resizer).toHaveAttribute('aria-valuenow', '280');
    await expect.poll(async () => (await slot.boundingBox())?.width).toBe(280);
    // 超过偏好落盘的防抖（150ms）之后，拖动中仍然什么都没写
    // 断言的是「一段时间内无事发生」，只能等一段固定的时间
    await page.waitForTimeout(400);
    expect(await storedPreferenceValues(page)).toBeNull();

    await page.mouse.up();
    await expectStoredPreferences(page, { sidebar: { width: 280 } });
    await expect(slot).not.toHaveCSS('transition-property', 'none');
    await expect.poll(async () => (await slot.boundingBox())?.width).toBe(280);
    await expect(page.locator('html')).toHaveCSS('--admin-sidebar-width', '280px');
  });

  test('顶栏 + 侧栏（网格）布局下拖动同样实时：内容区左缘紧跟占位元素，松手后才提交', async ({ page, workbench }) => {
    await page.addInitScript(key => {
      const values = { app: { layout: 'header-sidebar-nav' } };
      window.localStorage.setItem(key, JSON.stringify({ version: 1, values }));
    }, preferencesStorageKey());
    await openApp(page, workbench, '/search');
    await expect(page.getByTestId('admin-shell')).toHaveAttribute('data-layout', 'header-sidebar-nav');
    const slot = page.locator('.admin-sidebar-slot');
    const content = page.locator('#layout-content');
    const resizer = page.getByTestId('admin-sidebar-resizer');
    await expect.poll(async () => (await content.boundingBox())?.x).toBe(240);

    const box = await resizer.boundingBox();
    expect(box).not.toBeNull();
    const x = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const y = (box?.y ?? 0) + 200;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 40, y, { steps: 4 });
    // 网格的第一列由占位元素的宽度撑开：预览写在占位元素上，内容区的左缘要跟着走
    await expect(slot).toHaveCSS('transition-property', 'none');
    await expect.poll(async () => (await slot.boundingBox())?.width).toBe(280);
    await expect.poll(async () => (await content.boundingBox())?.x).toBe(280);

    await page.mouse.up();
    await expectStoredPreferences(page, { sidebar: { width: 280 } });
    await expect.poll(async () => (await content.boundingBox())?.x).toBe(280);
  });

  test('菜单撑满侧栏：默认宽度与拖宽之后，菜单宽度都等于侧栏主体扣掉内边距后的可用宽度', async ({
    page,
    workbench
  }) => {
    await openApp(page, workbench, '/search');
    const menu = page.getByTestId('admin-menu');
    // daisyUI 的 .menu 默认 fit-content；admin.css 的 width: 100% 层序更靠前，会输给它，菜单就停在文字宽度、右侧留白
    const shortfall = (): Promise<number> =>
      menu.evaluate(element => {
        const body = element.closest('.admin-sidebar-body') as HTMLElement;
        const style = getComputedStyle(body);
        const available = body.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        return available - element.getBoundingClientRect().width;
      });
    await expect.poll(shortfall).toBeCloseTo(0, 0);

    const resizer = page.getByTestId('admin-sidebar-resizer');
    await resizer.focus();
    for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowRight');
    await expect(resizer).toHaveAttribute('aria-valuenow', '320');
    await expect.poll(shortfall).toBeCloseTo(0, 0);
    await expect.poll(async () => (await menu.boundingBox())?.width).toBeGreaterThan(280);
  });

  test('菜单文字左侧的留白收紧：没有图标的分组不留图标位，子项只缩进一层', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const menu = page.getByTestId('admin-menu');
    await expect(menu).toBeVisible();
    // 各层元素离侧栏左缘的距离；文字起点用 Range 量文本节点（盒子左缘不含内边距与图标位）
    const offsets = () =>
      menu.evaluate(element => {
        const left = (document.querySelector('.admin-sidebar') as Element).getBoundingClientRect().left;
        const textLeft = (target: Element | null): number => {
          const range = document.createRange();
          range.selectNodeContents(target as Element);
          return range.getBoundingClientRect().left - left;
        };
        const boxLeft = (target: Element | null): number => (target as Element).getBoundingClientRect().left - left;
        return {
          groupText: textLeft(element.querySelector('li > details > summary .admin-menu-label')),
          nestedPill: boxLeft(element.querySelector('li > details > ul > li > a')),
          nestedIcon: boxLeft(element.querySelector('li > details > ul .admin-menu-icon')),
          nestedText: textLeft(element.querySelector('li > details > ul .admin-menu-label'))
        };
      });
    // 旧值：分组标题 52（空图标位占 28）、子项高亮 36 / 图标 48 / 文字 76
    await expect.poll(async () => (await offsets()).groupText).toBeLessThanOrEqual(16);
    await expect.poll(async () => (await offsets()).nestedPill).toBeLessThanOrEqual(20);
    await expect.poll(async () => (await offsets()).nestedIcon).toBeLessThanOrEqual(28);
    await expect.poll(async () => (await offsets()).nestedText).toBeLessThanOrEqual(52);
  });

  test('plain 菜单样式：菜单项没有圆角', async ({ page, workbench }) => {
    await page.addInitScript(key => {
      window.localStorage.setItem(key, JSON.stringify({ version: 1, values: { navigation: { styleType: 'plain' } } }));
    }, preferencesStorageKey());
    await openApp(page, workbench, '/search');
    const menu = page.getByTestId('admin-menu');
    await expect(menu).toHaveAttribute('data-style', 'plain');
    await expect(menu.getByRole('link', { name: '概览' })).toHaveCSS('border-radius', '0px');
  });

  test('折叠为图标轨：每个图标在轨道里水平居中，菜单项不被侧栏裁掉', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const sidebar = page.getByTestId('admin-sidebar');
    // 侧栏底部是账号块（折叠开关移到顶栏）：折叠开关是顶栏的 admin-menu-toggle
    await page.getByTestId('admin-menu-toggle').click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.mouse.move(800, 400);
    await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 999).toBeLessThan(80);

    const geometry = () =>
      page.getByTestId('admin-menu').evaluate(menu => {
        const body = menu.closest('.admin-sidebar-body') as HTMLElement;
        const bodyBox = body.getBoundingClientRect();
        const center = bodyBox.left + body.clientWidth / 2;
        return {
          iconOffsets: [...menu.querySelectorAll('.admin-menu-icon')].map(icon => {
            const box = icon.getBoundingClientRect();
            return Math.abs(box.left + box.width / 2 - center);
          }),
          // 菜单项左右两侧离侧栏主体边缘的距离，负数表示伸出去被裁掉了
          margins: [...menu.querySelectorAll('li > a')].map(link => {
            const box = link.getBoundingClientRect();
            return Math.min(box.left - bodyBox.left, bodyBox.left + body.clientWidth - box.right);
          })
        };
      });
    // daisyUI 给菜单项 12px 的横向内边距、.menu 又是 fit-content，覆盖失效时图标整体偏右、选中项的高亮被裁掉
    await expect.poll(async () => Math.max(...(await geometry()).iconOffsets)).toBeLessThan(1);
    await expect.poll(async () => Math.min(...(await geometry()).margins)).toBeGreaterThanOrEqual(0);
  });

  test('折叠为图标轨并显示标题：图标在上、标题在下，都不伸出菜单项', async ({ page, workbench }) => {
    await page.addInitScript(key => {
      const values = { sidebar: { collapsed: true, collapsedShowTitle: true } };
      window.localStorage.setItem(key, JSON.stringify({ version: 1, values }));
    }, preferencesStorageKey());
    await openApp(page, workbench, '/search');
    await page.mouse.move(800, 400);
    await expect(page.getByTestId('admin-sidebar')).toHaveAttribute('data-show-title', 'true');

    // 菜单项是 grid（daisyUI），按 flex 写的 flex-direction: column 不生效，图标和标题会并排挤在一行里
    const rows = () =>
      page.getByTestId('admin-menu').evaluate(menu =>
        [...menu.querySelectorAll('li > a')].map(link => {
          const box = link.getBoundingClientRect();
          const icon = (link.querySelector('.admin-menu-icon') as Element).getBoundingClientRect();
          const label = (link.querySelector('.admin-menu-label') as Element).getBoundingClientRect();
          return {
            stacked: label.top >= icon.bottom - 0.5,
            contained: label.left >= box.left - 0.5 && label.right <= box.right + 0.5
          };
        })
      );
    await expect.poll(async () => (await rows()).length).toBeGreaterThan(0);
    await expect.poll(async () => (await rows()).every(row => row.stacked && row.contained)).toBe(true);
  });
});

test.describe('后台外壳：手形指针', () => {
  test('侧栏菜单分组标题显示手形指针', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const summary = page.getByTestId('admin-menu').locator('details > summary').first();
    await expect(summary).toBeVisible();
    await expect.poll(() => summary.evaluate(el => getComputedStyle(el).cursor)).toBe('pointer');
  });
});

test.describe('后台外壳：页签栏', () => {
  test('点击品牌返回首页后取消页签高亮，关闭快捷键不删除旧页签', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const tabs = page.getByTestId('admin-tab');
    await expect(tabs).toHaveText(['搜索']);
    const link = tabs.getByRole('link', { name: '搜索', exact: true });
    await expect(link).toHaveAttribute('aria-current', 'page');
    // 品牌指向站点根：ADMIN-US-247 之后站点根落到工作台的概览（首页下线）
    const workbenchHome = /\/dashboard$/;
    await page.getByRole('link', { name: '工作台', exact: true }).click();
    await expect(page).toHaveURL(workbenchHome);
    await expect(link).not.toHaveAttribute('aria-current');
    // 关闭快捷键关掉的是概览自己的页签，旧页签留着；「关闭之后仍停在首页」随首页下线删去（AC#9）
    await page.keyboard.press('Alt+KeyW');
    await expect(tabs).toHaveText(['搜索']);
  });

  test('访问页面生成页签；点击切换、关闭按钮、右键菜单关闭其他', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const tabs = page.getByTestId('admin-tab');
    await expect(tabs).toHaveText(['搜索']);

    const menu = page.getByTestId('admin-menu');
    await menu.getByRole('link', { name: '资产分类' }).click();
    await page.waitForURL('**/entities/assets/AssetCategory');
    await menu.getByRole('link', { name: '概览' }).click();
    await page.waitForURL('**/dashboard');
    await expect(tabs).toHaveText(['搜索', '资产分类', '概览']);
    await expect(tabs.nth(2).getByRole('link')).toHaveAttribute('aria-current', 'page');

    await tabs.first().getByRole('link').click();
    await page.waitForURL('**/search');
    await expect(tabs.first().getByRole('link')).toHaveAttribute('aria-current', 'page');

    await page.getByRole('button', { name: '移除页签：资产分类' }).click();
    await expect(tabs).toHaveText(['搜索', '概览']);

    await tabs.first().click({ button: 'right' });
    await page.getByTestId('admin-tab-menu-closeOthers').click();
    await expect(tabs).toHaveText(['搜索']);
  });

  test('再点当前这一页的菜单项、页签，在概览上点品牌：都不新增历史，后退一次就离开这一页', async ({
    page,
    workbench
  }) => {
    await openApp(page, workbench, '/search');
    const current = page.getByTestId('admin-menu').getByRole('link', { name: '概览' });
    await current.click();
    await page.waitForURL('**/dashboard');
    const tab = page.getByTestId('admin-tab').nth(1).getByRole('link');
    await expect(tab).toHaveAttribute('aria-current', 'page');
    const entries = await page.evaluate(() => history.length);
    for (const link of [current, tab, page.getByRole('link', { name: '工作台', exact: true })]) {
      await link.click();
      await expect(page).toHaveURL(/\/dashboard$/);
    }
    // 去别的页面：前面几次导航都已落定，历史只多这一条
    await page.getByTestId('admin-menu').getByRole('link', { name: '资产分类' }).click();
    await page.waitForURL('**/entities/assets/AssetCategory');
    expect(await page.evaluate(() => history.length)).toBe(entries + 1);
    await page.goBack();
    await page.waitForURL('**/dashboard');
    await page.goBack();
    await page.waitForURL('**/search');
  });

  test('同一会话刷新后页签保留', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.getByTestId('admin-menu').getByRole('link', { name: '概览' }).click();
    const tabs = page.getByTestId('admin-tab');
    await expect(tabs).toHaveText(['搜索', '概览']);
    await page.reload();
    await expect(tabs).toHaveText(['搜索', '概览']);
  });

  test('固定页签没有关闭按钮，且不被「关闭其他」带走', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.getByTestId('admin-menu').getByRole('link', { name: '概览' }).click();
    const tabs = page.getByTestId('admin-tab');
    await expect(tabs).toHaveCount(2);

    const search = tabs.filter({ hasText: '搜索' });
    await search.click({ button: 'right' });
    await page.getByTestId('admin-tab-menu-pin').click();
    await expect(search).toHaveAttribute('data-pinned', 'true');
    await expect(search.getByTestId('admin-tab-close')).toHaveCount(0);

    const overview = tabs.filter({ hasText: '概览' });
    await overview.click({ button: 'right' });
    await page.getByTestId('admin-tab-menu-closeAll').click();
    await expect(tabs).toHaveText(['搜索']);
  });

  test('右键菜单「刷新」重新挂载当前页内容', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const input = page.getByTestId('search-input');
    await input.fill('临时输入');
    await page.getByTestId('admin-tab').first().click({ button: 'right' });
    await page.getByTestId('admin-tab-menu-reload').click();
    await expect(input).toHaveValue('');
  });
});

test.describe('后台外壳：命令面板', () => {
  test('Mod+K 打开，按页面名搜索，回车跳转并关闭', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.keyboard.press('ControlOrMeta+K');
    const palette = page.getByTestId('admin-palette');
    await expect(palette).toBeVisible();
    await page.getByTestId('admin-palette-input').fill('概览');
    await expect(page.getByTestId('admin-palette-option').first()).toContainText('概览');
    await page.keyboard.press('Enter');
    await page.waitForURL('**/dashboard');
    await expect(palette).toBeHidden();
  });

  test('没有图标的命令条目与有图标的页面条目文字对齐', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette-option').first()).toBeVisible();
    const textLeft = (group: string): Promise<number> =>
      page
        .getByRole('group', { name: group })
        .getByTestId('admin-palette-option')
        .first()
        .evaluate(option => {
          const text = [...option.children].find(child => child.tagName === 'SPAN');
          if (!text) throw new Error('条目里没有文字节点');
          return text.getBoundingClientRect().x + Number.parseFloat(getComputedStyle(text).paddingInlineStart);
        });
    expect(await textLeft('命令')).toBe(await textLeft('页面'));
  });

  test('搜索按钮打开；方向键移动选中项；Esc 关闭', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await page.getByTestId('admin-widget-search').click();
    const options = page.getByTestId('admin-palette-option');
    await expect(options.first()).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
  });

  test('数据记录来源：全文命中的记录进入「数据记录」分组，回车跳到所属实体列表', async ({ page, workbench }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    // 有编辑权但停在主干上时实体页停用：先新建一条只在本机的分支；命令面板的记录来源只给当前分支的记录
    await createTask(page, '面板检索');
    await createRecord(page, '资产分类', { 分类名: '面板检索样本' });
    await page.getByTestId('space-dashboard').first().click();
    await page.waitForURL('**/dashboard');

    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('面板检索样本');
    const records = page.getByRole('group', { name: '数据记录' });
    await expect(records.getByTestId('admin-palette-option')).toContainText('面板检索样本');
    // 工作台的记录来源按协作界面的实体标签写明实体与命中字段（「分类 · 名称」，ADMIN-US-247）
    await expect(records.getByTestId('admin-palette-option')).toContainText('分类 · 名称');
    await records.getByTestId('admin-palette-option').click();
    await page.waitForURL('**/entities/assets/AssetCategory');
  });
});

test.describe('后台外壳：窄屏', () => {
  test('顶栏搜索按钮不显示键帽和文字（手机没有键盘），可访问名称仍含键帽', async ({ page, workbench }) => {
    // 先在桌面宽度下登录、进入工作台（等顶栏同步组与底部分支芯片），再切到窄屏
    await openApp(page, workbench, '/search');
    await page.setViewportSize({ width: 375, height: 812 });
    const search = page.getByTestId('admin-widget-search');
    await expect(search).toBeVisible();
    await expect(search.locator('.kbd').first()).toBeHidden();
    await expect(search.locator('.admin-search-label')).toBeHidden();
    await expect(search).toHaveAccessibleName(/^搜索 \S+ K$/);
  });
});

test.describe('后台外壳：快捷键', () => {
  test('关闭总开关后 Mod+K 失效，搜索按钮仍可打开面板', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-shortcuts').click();
    await drawer.getByTestId('pref-shortcuts.enable').uncheck();
    await page.keyboard.press('Escape');

    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
    await page.getByTestId('admin-widget-search').click();
    await expect(page.getByTestId('admin-palette')).toBeVisible();
    await expectStoredPreferences(page, { shortcuts: { enable: false } });

    // 停用状态刷新后保留：先用搜索按钮确认外壳已就绪，再按快捷键
    await page.reload();
    await enterWorkbench(page);
    await page.getByTestId('admin-widget-search').click();
    await expect(page.getByTestId('admin-palette')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
  });

  test('单独停用「打开命令面板」后只有它失效', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const drawer = await openPreferences(page);
    await drawer.getByTestId('pref-tab-shortcuts').click();
    await drawer.getByTestId('pref-shortcut-palette').uncheck();
    await page.keyboard.press('Escape');

    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
    await page.keyboard.press('ControlOrMeta+,');
    await expect(page.getByTestId('admin-preferences')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('admin-preferences')).toBeHidden();

    // 刷新后仍只有它失效
    await page.reload();
    await enterWorkbench(page);
    await page.keyboard.press('ControlOrMeta+,');
    await expect(page.getByTestId('admin-preferences')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('admin-preferences')).toBeHidden();
    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
  });

  test('Mod+B 折叠 / 展开侧栏', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    const sidebar = page.getByTestId('admin-sidebar');
    await page.keyboard.press('ControlOrMeta+B');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.keyboard.press('ControlOrMeta+B');
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  });
});

test.describe('后台外壳：锁屏', () => {
  test('首次要求设置密码；再次锁定后错误密码被拒、正确密码解锁；刷新与 Esc 都不能绕过', async ({ page, workbench }) => {
    // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：这条用例专测顶栏上的部件，先在偏好里打开它们
    await showAllHeaderWidgets(page);
    await openApp(page, workbench, '/search');
    const lock = page.getByTestId('admin-lock');
    const input = page.getByTestId('admin-lock-input');
    const submit = page.getByTestId('admin-lock-submit');

    await page.keyboard.press('Alt+L');
    await expect(lock).toBeVisible();
    await expect(lock).toContainText('首次使用，请先设置锁屏密码');
    await input.fill('s3cret-pass');
    await submit.click();
    await expect(lock).toBeHidden();

    await page.getByTestId('admin-widget-lock').click();
    await expect(lock).toBeVisible();
    await expect(lock).toContainText('输入密码解锁');
    await page.keyboard.press('Escape');
    await expect(lock).toBeVisible();
    await input.fill('wrong');
    await submit.click();
    await expect(page.getByTestId('admin-lock-error')).toHaveText('密码不正确');

    await page.reload();
    await expect(lock).toBeVisible();
    // 刷新之后工作台重新进入、外壳随之重绘：等进入完成再输入，免得输入落在重绘前的元素上
    await enterWorkbench(page);
    await input.fill('s3cret-pass');
    await submit.click();
    await expect(lock).toBeHidden();
  });

  test('忘记密码：确认重置后解锁，下次锁屏重新要求设置密码', async ({ page, workbench }) => {
    // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：这条用例专测顶栏上的部件，先在偏好里打开它们
    await showAllHeaderWidgets(page);
    await openApp(page, workbench, '/search');
    const lock = page.getByTestId('admin-lock');
    await page.getByTestId('admin-widget-lock').click();
    await page.getByTestId('admin-lock-input').fill('first-pass');
    await page.getByTestId('admin-lock-submit').click();
    await expect(lock).toBeHidden();

    await page.getByTestId('admin-widget-lock').click();
    await page.getByTestId('admin-lock-forgot').click();
    await page.getByTestId('admin-lock-reset-apply').click();
    await expect(lock).toBeHidden();

    await page.getByTestId('admin-widget-lock').click();
    await expect(lock).toContainText('首次使用，请先设置锁屏密码');
  });
});

test.describe('后台外壳：多语言', () => {
  test('切换到 English 后外壳文案随之切换，刷新保留', async ({ page, workbench }) => {
    // 平台部件默认不在顶栏（D-26，ADMIN-US-227）：这条用例专测顶栏上的部件，先在偏好里打开它们
    await showAllHeaderWidgets(page);
    await openApp(page, workbench, '/search');
    await page.getByTestId('admin-widget-language').click();
    await page.getByRole('menuitemradio', { name: 'English' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    const drawer = await openPreferences(page);
    await expect(drawer.getByRole('heading', { name: 'Preferences' })).toBeVisible();
    await expect(drawer.getByRole('tab')).toHaveText(['Appearance', 'Layout', 'Shortcuts', 'General', 'Extensions']);
    await page.keyboard.press('Escape');

    await page.reload();
    await openPreferences(page);
    await expect(page.getByTestId('admin-preferences').getByRole('heading', { name: 'Preferences' })).toBeVisible();
  });
});
