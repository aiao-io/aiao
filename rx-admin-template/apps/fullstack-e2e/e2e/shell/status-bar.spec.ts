import { roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
  accountContext,
  bilingual,
  createRecord,
  createTask,
  enterWorkbench,
  insertCategory,
  login,
  mergedElsewhere,
  preferencesKey,
  presetPreferences,
  switchByKeyboard,
  t,
  tPattern,
  uiLanguage
} from '../support/index.js';

/**
 * 底部状态栏（根 US-545）在三个模板应用里的几何、布局与无障碍，以及分支芯片与状态标识改挂状态栏（ADMIN-US-249 AC#26 的
 * 浏览器部分）。三个 Playwright 项目跑同一份，中文与英文各一遍。
 */

const statusBar = (page: Page) => page.getByTestId('admin-status-bar');
/** 平台外壳的状态栏地标名（外壳自己的词条，不在协作与应用的目录里）。 */
const statusBarName = () => (uiLanguage() === 'zh' ? '状态栏' : 'Status bar');

/** 三种布局模式（平台偏好 `app.layout`）。 */
const layouts = ['sidebar-nav', 'header-sidebar-nav', 'header-nav'] as const;

/** 状态栏的几何：贴住窗口底边，左侧内容靠左、右侧内容靠右，页面没有横向滚动。 */
async function expectDocked(page: Page, label: string) {
  const bar = statusBar(page);
  await expect(bar, label).toBeVisible();
  const viewport = page.viewportSize()!;
  const box = (await bar.boundingBox())!;
  expect(Math.abs(box.y + box.height - viewport.height), `${label}：状态栏没有贴住底边`).toBeLessThanOrEqual(1);
  // 状态标识随同步状态（在线、同步中）重绘、节点会被替换；量到的瞬间节点恰好被换掉时 boundingBox 为 null，所以重试到量得出来
  const rightEdge = async (testid: string) => {
    const box = await bar.getByTestId(testid).boundingBox();
    return box ? box.x + box.width : Number.NaN;
  };
  const leftEdge = async (testid: string) => {
    const box = await bar.getByTestId(testid).boundingBox();
    return box ? box.x : Number.NaN;
  };
  await expect
    .poll(() => leftEdge('branch-chip'), { message: `${label}：分支芯片不在左侧` })
    .toBeLessThan(viewport.width / 2);
  await expect
    .poll(() => rightEdge('sync-status'), { message: `${label}：状态标识不在右侧` })
    .toBeGreaterThan(viewport.width / 2);
  // 数据库连接点在右侧扩展位里、紧挨在状态标识之前，左侧扩展位里没有（2026-12-10 拍板：与在线状态放在一起）
  await expect(
    bar.getByTestId('admin-status-bar-start').getByTestId('database-connection-status'),
    `${label}：连接点还在左侧`
  ).toHaveCount(0);
  await expect(
    bar.getByTestId('admin-status-bar-end').getByTestId('database-connection-status'),
    `${label}：连接点不在右侧`
  ).toHaveCount(1);
  await expect
    .poll(
      async () => {
        const gap = (await leftEdge('sync-status')) - (await rightEdge('database-connection-status'));
        return gap >= 0 && gap <= 16;
      },
      { message: `${label}：连接点没有紧挨在状态标识之前` }
    )
    .toBe(true);
  const scrollable = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(scrollable, `${label}：页面出现了横向滚动`).toBe(false);
}

/** 概览只剩分支状态撑不高（2026-12-11 拍板）：用搜索页的一批结果撑开内容，在内容区滚到底并确认最后一个结果可完整显示。 */
async function expectUncoveredContent(page: Page) {
  await enterWorkbench(page);
  await page.getByTestId('search-input').fill('状态栏');
  const rows = page.getByTestId('search-result');
  await expect(rows.first()).toBeVisible();
  const last = rows.last();
  await expect(last).not.toBeInViewport({ ratio: 1 });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 1 });
  const mainBox = (await page.getByRole('main').boundingBox())!;
  const barBox = (await statusBar(page).boundingBox())!;
  const lastBox = (await last.boundingBox())!;
  expect(mainBox.y + mainBox.height).toBeLessThanOrEqual(barBox.y + 1);
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(mainBox.y + mainBox.height + 1);
}

/** 同一页切换偏好后重载，仅写入一次当前偏好。 */
async function reloadWithLayout(page: Page, layout: (typeof layouts)[number]) {
  await page.evaluate(
    ({ key, layout }) => localStorage.setItem(key, JSON.stringify({ version: 1, values: { app: { layout } } })),
    { key: preferencesKey(), layout }
  );
  await page.reload();
  await enterWorkbench(page);
  await expect(page.getByTestId('admin-shell')).toHaveAttribute('data-layout', layout);
}

const footerPreferences = {
  footer: { enable: true, fixed: true },
  copyright: { enable: true, companyName: 'AiaoRx', companySiteLink: 'https://example.com', icp: 'ICP 0000' }
};

/**
 * 编辑者进入工作台、新建分支并保存一条记录，等分支芯片与状态标识出现在状态栏里。
 * 夹具不要主干保护：用例要绕过界面一键合并一批版本（`mergedElsewhere`），需要审核的主干会拒绝（409「主干保护需要审核，请先送审」）。
 *
 * @param before - 编辑者登录之前先做的事（拿到夹具）：往主干造数据要赶在这里——编辑者的分支建在那之后，搜索的范围（当前分支在此设备上的数据）
 * 才含这些记录；分支建好以后主干再前进，分支落后，拉取只前进本机主干，分支上看不到
 */
async function editorInWorkbench(page: Page, before?: (fixture: RoleFixture) => Promise<void>) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await before?.(fixture);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '状态栏');
  await createRecord(page, '资产分类', { 分类名: '状态栏的分类' });
  await expect(statusBar(page).getByTestId('branch-chip')).toBeVisible();
  await expect(statusBar(page).getByTestId('sync-status')).toBeVisible();
  return fixture;
}

test(
  '状态栏贴住窗口底边：左侧是分支芯片，右侧是数据库连接点与状态标识，上次检查时间悬停状态标识才显示；顶栏没有芯片与状态标识；三种布局与窄屏都显示，内容区不被遮住、没有横向滚动（根 US-545 AC#1、AC#2，ADMIN-US-249 AC#26）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    // 概览只剩分支状态撑不高：先在主干上造一批含「状态栏」的分类（编辑者进入时拉下来、分支建在它们之上），搜索页的结果撑开内容区
    // （条数够撑出滚动即可，多了拖慢用例）
    await editorInWorkbench(page, async fixture => {
      const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
      for (let index = 1; index <= 10; index++)
        await mergedElsewhere(
          merger.page,
          fixture,
          fixture.accounts.merger.id,
          `状态栏 ${index}`,
          insertCategory(`状态栏的分类 ${index}`)
        );
      await merger.context.close();
    });
    await expect(page.getByRole('region', { name: statusBarName() })).toBeVisible();
    await expect(page.getByRole('banner').getByTestId('branch-chip')).toHaveCount(0);
    await expect(page.getByRole('banner').getByTestId('sync-status')).toHaveCount(0);
    await expect(statusBar(page).getByTestId('sync-status')).toHaveText(t('在线'));
    await expectDocked(page, '默认布局');
    // 上次检查时间不常驻：悬停提示在状态标识的容器上，不占状态栏的位置；读屏文字与时间戳仍在
    const lastChecked = tPattern('上次检查：{v0}', { v0: '.+' });
    await expect(statusBar(page).getByTestId('sync-status-group')).toHaveAttribute('title', lastChecked);
    await expect(statusBar(page).getByTestId('sync-status')).not.toHaveAttribute('title');
    const checkedAt = statusBar(page).getByTestId('sync-checked-at');
    await expect(checkedAt).toHaveText(lastChecked);
    await expect(checkedAt).toHaveAttribute('data-checked-at', /T/);
    // 量到的瞬间节点恰好被换掉时 boundingBox 为 null，所以重试到量得出来
    await expect
      .poll(async () => (await checkedAt.boundingBox())?.width ?? Number.NaN, {
        message: '上次检查时间占了状态栏的位置'
      })
      .toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 360 });
    // 每个布局都在搜索页上重载（reload 停在原页），不再为撑开内容多花整页跳转
    await page.goto('/search');
    for (const layout of layouts) {
      await reloadWithLayout(page, layout);
      await expectDocked(page, layout);
      await expectUncoveredContent(page);
    }

    await page.setViewportSize({ width: 375, height: 500 });
    await reloadWithLayout(page, 'sidebar-nav');
    await expect(page.getByTestId('admin-shell')).toHaveAttribute('data-mobile', 'true');
    await expectDocked(page, '375 像素');
    await expectUncoveredContent(page);
  }
);

test(
  '内容最大化与页脚：最大化之后状态栏仍在；页脚开启时页脚在内容之后、状态栏在页脚之下贴住底边，两者不重叠（根 US-545 AC#2、AC#3）',
  bilingual,
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await presetPreferences(page, footerPreferences);
    await editorInWorkbench(page);
    const footer = page.getByTestId('admin-footer');
    await expect(footer.getByRole('link', { name: /AiaoRx/ })).toBeVisible();
    await expect(footer.getByRole('link', { name: 'ICP 0000' })).toBeVisible();
    const mainBox = (await page.getByRole('main').boundingBox())!;
    const footerBox = (await footer.boundingBox())!;
    const barBox = (await statusBar(page).boundingBox())!;
    expect(mainBox.y + mainBox.height).toBeLessThanOrEqual(footerBox.y + 1);
    expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(barBox.y + 1);
    await expectDocked(page, '页脚开启');

    // 页签的右键菜单里「内容最大化」：页脚随之隐藏，状态栏仍在
    await page
      .getByRole('navigation', { name: uiLanguage() === 'zh' ? '页签' : 'Tabs' })
      .getByRole('link')
      .first()
      .click({
        button: 'right'
      });
    await page.getByRole('menuitem', { name: uiLanguage() === 'zh' ? '内容最大化' : 'Maximize content' }).click();
    await expect(page.getByTestId('admin-shell')).toHaveAttribute('data-maximized', 'true');
    await expect(footer).toBeHidden();
    await expectDocked(page, '内容最大化');
  }
);

test(
  '键盘与读屏：Tab 从内容区经过页脚进入分支芯片；状态栏有可访问名称，axe 扫描零违规（根 US-545 AC#4）',
  bilingual,
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await presetPreferences(page, footerPreferences);
    await editorInWorkbench(page);
    await page.goto('/dashboard');
    await enterWorkbench(page);
    const region = page.getByRole('region', { name: statusBarName() });
    await expect(region).toBeVisible();
    const positive = await page.evaluate(
      () =>
        [...document.querySelectorAll<HTMLElement>('[data-testid="admin-status-bar"] [tabindex]')].filter(
          node => Number(node.getAttribute('tabindex')) > 0
        ).length
    );
    expect(positive).toBe(0);
    const lastAction = page.getByRole('main').getByTestId('dashboard-sync-item').last();
    const footer = page.getByTestId('admin-footer');
    await expect(lastAction).toBeVisible();
    await lastAction.focus();
    await expect(lastAction).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(footer.getByRole('link', { name: /AiaoRx/ })).toBeFocused();
    await page.keyboard.press('Tab');
    const icp = footer.getByRole('link', { name: 'ICP 0000' });
    await expect(icp).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(region.getByTestId('branch-chip')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(icp).toBeFocused();
    const results = await new AxeBuilder({ page }).include('[data-testid="admin-status-bar"]').analyze();
    expect(results.violations.map(violation => violation.id)).toEqual([]);
  }
);

test(
  '状态栏里的分支芯片（分支「调价」有 2 项未推送修改）：只用键盘在状态栏的下拉里切到「主干」再切回「调价」，焦点回到芯片、结果与在顶栏时相同；760 像素时芯片只显示名称，可访问名称是完整描述（ADMIN-US-249 AC#26 的芯片部分）',
  bilingual,
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '改一' });
    await createRecord(page, '资产分类', { 分类名: '改二' });
    const chip = statusBar(page).getByTestId('branch-chip');
    const local = [t('分支：{v0}', { v0: '调价' }), t('仅在此设备'), t('未推送 {v0}', { v0: 2 })].join(' · ');
    await expect(chip).toHaveText(local);
    await switchByKeyboard(page, null);
    await expect(chip).toHaveAttribute('data-branch-state', 'trunk');
    await expect(chip).toBeFocused();
    await switchByKeyboard(page, '调价');
    await expect(chip).toHaveText(local);
    await expect(chip).toBeFocused();
    // 窄屏：只显示名称，其余信息在可访问名称里
    await page.setViewportSize({ width: 760, height: 900 });
    await page.reload();
    await enterWorkbench(page);
    await expect(chip).toHaveText(t('分支：{v0}', { v0: '调价' }), { useInnerText: true });
    await expect(chip).toHaveAttribute(
      'aria-label',
      [t('分支：{v0}', { v0: '调价' }), t('仅在此设备'), t('未推送 {v0} 条记录', { v0: 2 })].join(' · ')
    );
  }
);
