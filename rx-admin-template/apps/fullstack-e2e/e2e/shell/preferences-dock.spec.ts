import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { bilingual, enterWorkbench, login, presetPreferences } from '../support/index.js';

/**
 * 偏好面板在桌面端停靠、顶栏按自己的宽度收紧部件（2026-12-10 用户拍板）：
 * 偏好面板不再是盖住右侧的抽屉，桌面端宽度下它占据右侧一列、界面随之变窄，调整顶栏部件时顶栏就在左边实时变化；
 * 移动端宽度下仍是覆盖在页面上的模态抽屉。顶栏被侧栏与停靠面板挤窄之后，按它自己的宽度（而不是视口）把部件收成图标，
 * 小屏幕下所有顶栏按钮都留在顶栏里，各弹层也不越出视口。用例按 testid 与几何定位，不依赖界面文案，中英文各跑一遍。
 */

const desktop = { width: 1440, height: 900 };
const phone = { width: 390, height: 844 };

async function enterAsEditor(page: Page) {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
}

/** 部件区没有越出顶栏右缘（顶栏有左右内边距，部件区右缘只会更靠左）。 */
const widgetsInsideHeader = (page: Page) =>
  page.evaluate(() => {
    const header = document.querySelector('[data-testid="admin-header"]')!.getBoundingClientRect();
    const widgets = document.querySelector('[data-testid="admin-widgets"]')!.getBoundingClientRect();
    return widgets.right <= header.right && widgets.left >= header.left;
  });

/** 元素的整个外框都在视口之内。 */
const insideViewport = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  const viewport = locator.page().viewportSize()!;
  return box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width && box.y + box.height <= viewport.height;
};

test(
  '桌面端：偏好面板停靠在右侧占据一列、界面随之变窄，页面保持可操作；在面板里调整顶栏部件，左侧的顶栏实时变化',
  bilingual,
  async ({ page }) => {
    await page.setViewportSize(desktop);
    await enterAsEditor(page);
    const header = page.getByRole('banner');
    const content = page.locator('.admin-content');
    const headerBefore = (await header.boundingBox())!;
    const contentBefore = (await content.boundingBox())!;

    await page.keyboard.press('ControlOrMeta+,');
    const drawer = page.getByTestId('admin-preferences');
    await expect(drawer).toBeVisible();
    // 停靠面板是非模态的 aside，不是 dialog；页面上没有打开着的模态层
    expect(await drawer.evaluate(node => node.tagName)).toBe('ASIDE');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    // 入场时外框的宽度从 0 展开（右缘一直贴着窗口，所以不能拿右缘判断停稳）：内容区固定为面板宽度，外框宽度等于它才算展开完。
    // 再核对几何——贴着窗口右缘、与窗口等高，顶栏恰好止于面板左缘，内容区变窄
    await expect
      .poll(async () => {
        const [outer, inner] = await Promise.all([
          drawer.boundingBox(),
          drawer.locator('.admin-prefs-inner').boundingBox()
        ]);
        return Math.round(outer!.width) === Math.round(inner!.width);
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const box = (await drawer.boundingBox())!;
        return [Math.round(box.x + box.width), Math.round(box.height)];
      })
      .toEqual([desktop.width, desktop.height]);
    const panel = (await drawer.boundingBox())!;
    // 顶栏随面板的宽度变窄，同样要等到它跟上
    await expect
      .poll(async () => {
        const box = (await header.boundingBox())!;
        return Math.round(box.x + box.width);
      })
      .toBe(Math.round(panel.x));
    const headerAfter = (await header.boundingBox())!;
    expect(Math.round(headerAfter.x + headerAfter.width)).toBe(Math.round(panel.x));
    expect(headerAfter.width).toBeLessThan(headerBefore.width);
    expect((await content.boundingBox())!.width).toBeLessThan(contentBefore.width);
    // 打开时焦点移进面板（标题），键盘用户不用再从顶栏 Tab 过来
    await expect(drawer.getByRole('heading', { level: 2 })).toBeFocused();

    // 页面保持可操作：面板开着时点顶栏的搜索照样打开命令面板，命令面板的 Esc 只关它自己
    await header.getByTestId('admin-widget-search').click();
    await expect(page.getByTestId('admin-palette')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('admin-palette')).toBeHidden();
    await expect(drawer).toBeVisible();

    // 在面板里隐藏「搜索」，面板左侧的顶栏立即少一个；再恢复
    await drawer.getByRole('tab').nth(1).click();
    await drawer.getByTestId('pref-widget-toggle-search').click();
    await expect(header.getByTestId('admin-widget-search')).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await drawer.getByTestId('pref-widget-toggle-search').click();
    await expect(header.getByTestId('admin-widget-search')).toHaveCount(1);

    // 焦点在面板里按 Esc 收起：界面恢复原来的宽度，焦点回到打开前聚焦的元素所在的页面上
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect.poll(async () => Math.round((await header.boundingBox())!.width)).toBe(Math.round(headerBefore.width));
  }
);

test('顶栏的偏好按钮是开关：点一次停靠、再点一次收起，aria-expanded 跟随', bilingual, async ({ page }) => {
  await page.setViewportSize(desktop);
  await enterAsEditor(page);
  const gear = page.getByRole('banner').getByTestId('admin-widget-preferences');
  const drawer = page.getByTestId('admin-preferences');
  await expect(gear).toHaveAttribute('aria-expanded', 'false');
  await gear.click();
  await expect(drawer).toBeVisible();
  await expect(gear).toHaveAttribute('aria-expanded', 'true');
  await gear.click();
  await expect(drawer).toBeHidden();
  await expect(gear).toHaveAttribute('aria-expanded', 'false');
  await expect(gear).toBeFocused();
});

test('移动端宽度：偏好面板仍是覆盖在页面上的模态抽屉，不并排占据空间，Esc 关闭', bilingual, async ({ page }) => {
  await page.setViewportSize(phone);
  await enterAsEditor(page);
  const contentBefore = (await page.locator('.admin-content').boundingBox())!;
  await page.getByRole('banner').getByTestId('admin-widget-preferences').click();
  const drawer = page.getByTestId('admin-preferences');
  await expect(drawer).toBeVisible();
  // ui-sdk 抽屉：模态对话框语义（role=dialog，页面其余部分惰化），不再是原生 <dialog>
  await expect(drawer).toHaveAttribute('role', 'dialog');
  await expect(page.locator('[role="dialog"]:visible')).toHaveCount(1);
  // 覆盖在页面上：页面内容的宽度没有被挤窄
  expect((await page.locator('.admin-content').boundingBox())!.width).toBe(contentBefore.width);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});

test(
  '顶栏按自己的宽度收紧部件：面板挤窄顶栏时同步组与在线成员收成图标 / 人数，部件都留在顶栏里不溢出',
  bilingual,
  async ({ page }) => {
    await page.setViewportSize(desktop);
    await enterAsEditor(page);
    const header = page.getByRole('banner');
    const presence = header.locator('details[data-disclosure-key="presence"]');
    await expect(header).toHaveAttribute('data-density', 'full');
    await expect(presence).not.toHaveAttribute('data-compact', 'true');
    expect(await widgetsInsideHeader(page)).toBe(true);

    // 1440 − 侧栏 240 − 面板 384 = 816：窄于 64rem，收成紧凑档（面板收起后恢复）
    await page.keyboard.press('ControlOrMeta+,');
    await expect(page.getByTestId('admin-preferences')).toBeVisible();
    await expect(header).toHaveAttribute('data-density', 'compact');
    await expect(presence).toHaveAttribute('data-compact', 'true');
    expect(await widgetsInsideHeader(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(header).toHaveAttribute('data-density', 'full');
    await expect(presence).not.toHaveAttribute('data-compact', 'true');

    // 各种窗口宽度（含侧栏占着的中等宽度与手机）下：顶栏没有溢出，必需的入口（搜索、设置、同步、在线成员、通知）都在
    for (const width of [1280, 1024, 820, phone.width]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => widgetsInsideHeader(page), { message: `${width}px 下部件在顶栏里` }).toBe(true);
      for (const testid of [
        'admin-widget-search',
        'admin-widget-preferences',
        'workbench-sync-group',
        'shell-notifications'
      ])
        await expect(header.getByTestId(testid), `${width}px 下的 ${testid}`).toBeVisible();
      await expect(presence).toBeVisible();
    }
    await expect(header).toHaveAttribute('data-density', 'minimal');
  }
);

test(
  '平台部件全部打开时顶栏收到极简档：主题、语言、时区、全屏、刷新、锁屏收起，设置入口仍在顶栏里且能打开偏好',
  bilingual,
  async ({ page }) => {
    await presetPreferences(page, { widget: { hidden: [] } });
    await page.setViewportSize(desktop);
    await enterAsEditor(page);
    const header = page.getByRole('banner');
    const secondary = ['theme', 'language', 'timezone', 'fullscreen', 'refresh', 'lock'];
    await expect(header).toHaveAttribute('data-density', 'full');
    for (const key of secondary)
      await expect(header.getByTestId(`admin-widget-${key}`), `完整档的 ${key}`).toBeVisible();

    await page.setViewportSize(phone);
    await expect(header).toHaveAttribute('data-density', 'minimal');
    for (const key of secondary)
      await expect(header.getByTestId(`admin-widget-${key}`), `极简档的 ${key}`).toBeHidden();
    await expect.poll(() => widgetsInsideHeader(page)).toBe(true);
    await header.getByTestId('admin-widget-preferences').click();
    await expect(page.getByTestId('admin-preferences')).toBeVisible();
  }
);

test('窄屏：弹层贴着视口，铃铛排在顶栏中间时通知面板也不越出视口左缘', bilingual, async ({ page }) => {
  // 铃铛排到部件区最前：向左展开的面板在从前的写法里会越出视口左缘
  await presetPreferences(page, { widget: { order: ['bell', 'sync', 'presence'] } });
  await page.setViewportSize(phone);
  await enterAsEditor(page);
  const header = page.getByRole('banner');
  expect(
    await header
      .locator('[data-testid="admin-widgets"] > [data-widget]')
      .evaluateAll(nodes => (nodes[0] as HTMLElement).dataset['widget'])
  ).toBe('bell');
  await header.getByTestId('shell-notifications').click();
  const panel = page.getByTestId('notification-panel');
  await expect(panel).toBeVisible();
  expect(await insideViewport(panel)).toBe(true);
  // 在线成员的名单同样
  await header.getByTestId('shell-notifications').click();
  await header.locator('details[data-disclosure-key="presence"] > summary').click();
  await expect(page.getByTestId('presence')).toBeVisible();
  expect(await insideViewport(page.getByTestId('presence'))).toBe(true);
});
