import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import { bilingual, enterWorkbench, login, presetPreferences } from '../support/index.js';

/**
 * 顶栏右侧的检查更新（同步组）、在线成员与通知铃铛是外壳登记的顶栏部件（D-26 修订，2026-12-10）：
 * 在偏好「布局」页签的「顶栏部件」列表里与平台部件一起排序，都不可隐藏；拖动与页签栏是同一个效果（原位留虚线占位、相邻项滑动让位）。
 * D-26 修订（2026-12-11）：设置入口默认排最后；不再有「拖动或用上下方向键调整顺序」的提示文字；
 * 顶栏部件可以拖到「已隐藏」列表上隐藏、隐藏的行拖回可见列表显示。
 * 用例按部件键与 testid 定位，不依赖界面文案，中英文各跑一遍。
 */

/** 顶栏部件区里各部件的键，按页面上的顺序。 */
const headerOrder = (page: Page) =>
  page
    .getByRole('banner')
    .locator('[data-testid="admin-widgets"] > [data-widget]')
    .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['widget']));

/** 偏好里「顶栏部件」列表（可见部分）的各行，按列表顺序。 */
const listOrder = (page: Page) =>
  page
    .getByTestId('pref-widgets')
    .locator('ul')
    .first()
    .locator('> li')
    .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['testid']?.replace('pref-widget-', '')));

async function openWidgetList(page: Page) {
  await page.keyboard.press('ControlOrMeta+,');
  const drawer = page.getByTestId('admin-preferences');
  await expect(drawer).toBeVisible();
  await drawer.getByRole('tab').nth(1).click();
  await drawer.getByTestId('pref-widgets').scrollIntoViewIfNeeded();
  return drawer;
}

async function enterAsEditor(page: Page) {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
}

test(
  '顶栏右侧的检查更新、在线成员与通知登记为外壳部件：默认排在搜索之后、设置入口最后，在偏好的顶栏部件列表里都不可隐藏',
  bilingual,
  async ({ page }) => {
    await enterAsEditor(page);
    const header = page.getByRole('banner');
    expect(await headerOrder(page)).toEqual(['search', 'sync', 'presence', 'bell', 'preferences']);
    await expect(header.getByTestId('workbench-sync-group')).toBeVisible();
    // `presence` 这个 testid 在展开的名单面板上（收起时不可见）：顶栏上的在线成员入口是 details 本身
    await expect(header.locator('details[data-disclosure-key="presence"]')).toBeVisible();
    await expect(header.getByTestId('shell-notifications')).toBeVisible();

    const drawer = await openWidgetList(page);
    expect(await listOrder(page)).toEqual(['search', 'sync', 'presence', 'bell', 'preferences']);
    // 列表上方不再有「拖动或用上下方向键调整顺序」的提示文字
    await expect(drawer.getByTestId('pref-widgets').locator('p.admin-row-hint')).toHaveCount(1);
    for (const key of ['sync', 'presence', 'bell', 'preferences']) {
      const toggle = drawer.getByTestId(`pref-widget-toggle-${key}`);
      await expect(toggle, `${key} 的隐藏按钮`).toBeDisabled();
      await expect(toggle).toHaveAttribute('title', /\S/);
    }
    await expect(drawer.getByTestId('pref-widget-toggle-search')).toBeEnabled();
    // 旧版本的显隐开关（显示在线成员、显示同步按钮、显示通知铃铛）不再出现在「拓展」页签
    await drawer.getByRole('tab').nth(4).click();
    for (const key of ['showPresence', 'showSync', 'showBell'])
      await expect(drawer.getByTestId(`pref-extension.${key}`)).toHaveCount(0);
    for (const key of ['showAccount', 'showSettings', 'showMenuToggle'])
      await expect(drawer.getByTestId(`pref-extension.${key}`)).toHaveCount(1);
  }
);

test('用上下方向键调整顶栏部件的顺序，顶栏立即跟随，刷新后保留', bilingual, async ({ page }) => {
  await enterAsEditor(page);
  const drawer = await openWidgetList(page);
  const bell = drawer.getByTestId('pref-widget-bell');
  await bell.focus();
  // 焦点跟着被移动的行，可以连续移动：每次按键都等焦点回到那一行
  await page.keyboard.press('ArrowUp');
  await expect(bell).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(bell).toBeFocused();
  expect(await listOrder(page)).toEqual(['search', 'bell', 'sync', 'presence', 'preferences']);
  await expect.poll(() => headerOrder(page)).toEqual(['search', 'bell', 'sync', 'presence', 'preferences']);
  await page.keyboard.press('ArrowUp');
  await expect(bell).toBeFocused();
  await expect.poll(() => headerOrder(page)).toEqual(['bell', 'search', 'sync', 'presence', 'preferences']);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();

  await page.reload();
  await enterWorkbench(page);
  expect(await headerOrder(page)).toEqual(['bell', 'search', 'sync', 'presence', 'preferences']);
});

test(
  '拖动顶栏部件列表里的一行：与页签栏一样原位留虚线占位、相邻行滑动让位，放下才改顺序',
  bilingual,
  async ({ page }) => {
    await enterAsEditor(page);
    const drawer = await openWidgetList(page);
    const list = drawer.getByTestId('pref-widgets').locator('ul').first();
    const source = drawer.getByTestId('pref-widget-presence');
    const target = drawer.getByTestId('pref-widget-search');
    const from = (await source.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + from.height / 2 - 12, { steps: 4 });
    // 停在第一行上半、中线之上 4px（落点仍是最前）：不贴着行的顶边，英文页签折成两行时那里离抽屉顶边太近，会触发拖动自动滚动
    await page.mouse.move(to.x + 40, to.y + to.height / 2 - 4, { steps: 12 });
    // 拖动中：列表进入排序预览，被拖行成了占位，夹在起止之间的行带着让位偏移并有位移过渡
    await expect(list).toHaveAttribute('data-reordering', 'y');
    await expect(source).toHaveAttribute('data-reorder-placeholder', '');
    const neighbour = drawer.getByTestId('pref-widget-sync');
    await expect(neighbour).not.toHaveCSS('translate', 'none');
    expect(await neighbour.evaluate(node => getComputedStyle(node).transitionProperty)).toContain('translate');
    expect(await listOrder(page), '预览期间不改偏好').toEqual(['search', 'sync', 'presence', 'bell', 'preferences']);
    expect(await headerOrder(page), '预览期间顶栏不变').toEqual(['search', 'sync', 'presence', 'bell', 'preferences']);
    await page.mouse.up();
    await expect(list).not.toHaveAttribute('data-reordering', /.*/);
    // 放下时先收起预览、再把新顺序交给偏好存储，列表随存储重新渲染：等它跟上，不在收起预览的那一刻读
    await expect.poll(() => listOrder(page)).toEqual(['presence', 'search', 'sync', 'bell', 'preferences']);
    await expect.poll(() => headerOrder(page)).toEqual(['presence', 'search', 'sync', 'bell', 'preferences']);

    // 拖到最后一行下面、指针落在列表之外（「已隐藏」的说明文字上）再放手，照样提交
    const first = (await drawer.getByTestId('pref-widget-sync').boundingBox())!;
    const last = (await drawer.getByTestId('pref-widget-preferences').boundingBox())!;
    await page.mouse.move(first.x + 40, first.y + first.height / 2);
    await page.mouse.down();
    await page.mouse.move(first.x + 40, first.y + first.height / 2 + 12, { steps: 4 });
    await page.mouse.move(last.x + 40, last.y + last.height + 18, { steps: 14 });
    await expect(list).toHaveAttribute('data-reordering', 'y');
    await page.mouse.up();
    await expect.poll(() => listOrder(page)).toEqual(['presence', 'search', 'bell', 'preferences', 'sync']);
    await expect.poll(() => headerOrder(page)).toEqual(['presence', 'search', 'bell', 'preferences', 'sync']);
  }
);

test(
  '拖到「已隐藏」列表上放下即隐藏，隐藏的行拖回可见列表放下即显示；不可隐藏的部件拖过去只按排序处理',
  bilingual,
  async ({ page }) => {
    // 先清空隐藏记录：隐藏列表处于空态，只有「拖到这里隐藏」的占位行
    await presetPreferences(page, { widget: { hidden: [] } });
    await enterAsEditor(page);
    const drawer = await openWidgetList(page);
    const lists = drawer.getByTestId('pref-widgets').locator('ul');
    const visible = lists.nth(0);
    const hidden = lists.nth(1);
    await expect(hidden.locator('.admin-widget-empty')).toHaveCount(1);

    // 把搜索拖到「已隐藏」列表上：目标列表高亮、排序预览收起，放下后搜索进隐藏
    const search = drawer.getByTestId('pref-widget-search');
    const from = (await search.boundingBox())!;
    const to = (await hidden.boundingBox())!;
    await page.mouse.move(from.x + 40, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y + from.height / 2 - 12, { steps: 4 });
    await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 12 });
    await expect(hidden).toHaveAttribute('data-reorder-sink', '');
    await expect(visible).not.toHaveAttribute('data-reordering', /.*/);
    await page.mouse.up();
    await expect(hidden).not.toHaveAttribute('data-reorder-sink', /.*/);
    await expect
      .poll(() => listOrder(page))
      .toEqual([
        'language',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'lock',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
    await expect
      .poll(() => headerOrder(page))
      .toEqual([
        'language',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'lock',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
    await expect(hidden.locator('.admin-widget-empty')).toHaveCount(0);
    await expect(drawer.getByTestId('pref-widget-search')).toBeVisible();

    // 把搜索拖回可见列表：落在第一行之上即显示到最前
    const searchBack = (await drawer.getByTestId('pref-widget-search').boundingBox())!;
    const backTo = (await visible.boundingBox())!;
    await page.mouse.move(searchBack.x + 40, searchBack.y + searchBack.height / 2);
    await page.mouse.down();
    await page.mouse.move(searchBack.x + 40, searchBack.y + searchBack.height / 2 - 12, { steps: 4 });
    await page.mouse.move(backTo.x + 40, backTo.y + 4, { steps: 12 });
    await expect(visible).toHaveAttribute('data-reorder-sink', '');
    await page.mouse.up();
    await expect
      .poll(() => headerOrder(page))
      .toEqual([
        'search',
        'language',
        'timezone',
        'theme',
        'fullscreen',
        'refresh',
        'lock',
        'sync',
        'presence',
        'bell',
        'preferences'
      ]);
    await expect(hidden.locator('.admin-widget-empty')).toHaveCount(1);

    // 不可隐藏的设置入口拖到「已隐藏」上不高亮，放下只按排序处理（已经最后，顺序不变）
    const gear = drawer.getByTestId('pref-widget-preferences');
    const gearFrom = (await gear.boundingBox())!;
    const hiddenNow = (await hidden.boundingBox())!;
    await page.mouse.move(gearFrom.x + 40, gearFrom.y + gearFrom.height / 2);
    await page.mouse.down();
    await page.mouse.move(gearFrom.x + 40, gearFrom.y + gearFrom.height / 2 - 12, { steps: 4 });
    await page.mouse.move(hiddenNow.x + 40, hiddenNow.y + hiddenNow.height / 2, { steps: 12 });
    await expect(hidden).not.toHaveAttribute('data-reorder-sink', /.*/);
    await page.mouse.up();
    expect(await listOrder(page)).toEqual([
      'search',
      'language',
      'timezone',
      'theme',
      'fullscreen',
      'refresh',
      'lock',
      'sync',
      'presence',
      'bell',
      'preferences'
    ]);
  }
);
