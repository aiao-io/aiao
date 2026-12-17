import AxeBuilder from '@axe-core/playwright';
import { createCategory, expect, openApp, settleAnimations, test } from './app-support.js';

/**
 * 工作台 a11y 走查（axe）：扫描范围锁在应用壳内（admin-sidebar + layout-container），
 * 页面级扫描各做一次；发现的违规就地修组件，这份 spec 是回归门禁。
 * 外壳自身的弹层（偏好抽屉、命令面板、锁屏）与主题 / 布局变体见 admin-shell.a11y.spec.ts。
 *
 * @remarks 由 `apps/react-e2e/src/workbench.a11y.spec.ts` 移来（ADMIN-US-267 步骤一）：改跑全栈基座，以夹具编辑者登录、扫描共享工作台的
 * 站点根下的工作台页面。按 AC#9 删去两条：「首页 axe 零违规」（首页下线）与
 * 「Dashboard 最近活动有数据时 axe 零违规」（工作台概览不提供最近活动）。
 */
test.describe('工作台 a11y 走查', () => {
  test('Dashboard 页 axe 零违规', async ({ page, workbench }) => {
    await openApp(page, workbench, '/dashboard');
    // 工作台概览没有整页空态：等统计卡与分支状态画出来再扫
    await expect(page.getByTestId('dashboard-metric-card').first()).toBeVisible();
    await expect(page.getByTestId('dashboard-sync-status')).toBeVisible();
    await settleAnimations(page);
    const results = await new AxeBuilder({ page }).include('#layout-container').analyze();
    expect(results.violations).toEqual([]);
  });

  test('实体列表页 axe 零违规', async ({ page, workbench }) => {
    await openApp(page, workbench, '/entities/assets/AssetCategory');
    await createCategory(page, '办公设备');
    await expect(page.getByTestId('entity-shell')).toBeVisible();
    await settleAnimations(page);
    const results = await new AxeBuilder({ page })
      .include('[data-testid="admin-sidebar"], #layout-container')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('搜索页 axe 零违规', async ({ page, workbench }) => {
    await openApp(page, workbench, '/search');
    await expect(page.getByTestId('search-input')).toBeVisible();
    await settleAnimations(page);
    const results = await new AxeBuilder({ page }).include('#layout-container').analyze();
    expect(results.violations).toEqual([]);
  });
});
