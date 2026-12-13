import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  bilingual,
  createRecord,
  editor,
  enterWorkbench,
  entityTab,
  expectList,
  fieldInput,
  insertCategory,
  listRecords,
  login,
  mergedElsewhere,
  openRecord,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 离线浏览（ADMIN-US-239 步骤二：AC#4、AC#12）的三端用例，中文与英文各一遍（AC#13）。
 *
 * 首次载入完成之后，工作台预取各懒加载路由并交给离线外壳缓存，就绪标记记下这一版应用；联网时只停在「我的修改」页、没打开过任何实体页，
 * 离线时实体页照样打得开。
 */

const workbench = (page: Page) => page.locator('.collaboration');
/** 联网进入「我的修改」页，等这一版应用预取完成。 */
async function readyOnMyChanges(page: Page, account: RoleFixture['accounts']['editor']) {
  await login(page, account, '/my-changes');
  await expect(syncGroup(page)).toBeVisible({ timeout: 20_000 });
  await expect(workbench(page)).toHaveAttribute('data-offline-ready', 'true', { timeout: 30_000 });
  await expect(page.getByTestId('offline-status')).toHaveCount(0);
  await expect(editor(page)).toHaveCount(0);
}

/** 断网、关掉全部标签页后重新打开 `path`；记下之后发往云端读取接口（PostgREST）与命令入口的请求。 */
async function reopenOffline(context: BrowserContext, path: string) {
  await context.setOffline(true);
  const cloud: string[] = [];
  context.on('request', request => {
    if (/\/rest\/v1\/|\/collaboration-api\//.test(request.url())) cloud.push(request.url());
  });
  for (const open of context.pages()) await open.close();
  const page = await context.newPage();
  await page.goto(path);
  return { page, cloud };
}

/** 无需审核的工作台：管理员绕过界面把一条分类合并进主干（关联选择有可选的记录）。 */
async function mainWithCategory(page: Page, browser: Parameters<typeof accountContext>[0], baseURL?: string) {
  const fixture = await roleFixture(page.request, 0, 'none');
  const adminSide = await accountContext(browser, baseURL, fixture.accounts.admin);
  await enterWorkbench(adminSide.page);
  await mergedElsewhere(adminSide.page, fixture, fixture.accounts.admin.id, '办公', insertCategory('办公'));
  await adminSide.context.close();
  return fixture;
}

test('重新打开工作台时先显示本机记录，云端目录挂起期间仍可操作', async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor, '/entities/assets/AssetCategory');
  await enterWorkbench(page);
  await createRecord(page, '资产分类', { 分类名: '本机记录' });

  const release = Promise.withResolvers<void>();
  const directory = /\/rest\/v1\/admin_workspaces(?:\?|$)/;
  await page.route(directory, async route => {
    await release.promise;
    await route.continue();
  });
  try {
    await Promise.all([page.waitForRequest(directory), page.reload()]);
    await expectList(page, '资产分类', 'name', ['本机记录']);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText('正在进入工作台', { exact: false })).toHaveCount(0);
    await createRecord(page, '资产分类', { 分类名: '等云端时保存' });
  } finally {
    release.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
  await expectList(page, '资产分类', 'name', ['本机记录', '等云端时保存']);
});

test(
  '离线浏览（AC#4）：编辑者联网时只停在「我的修改」页，断网关掉全部标签页后重开，没打开过的实体页、详情与关联选择都可用；新增保存一条 ↑N 加 1、刷新后仍在；变更请求、历史与审计、通知显示需要联网的说明；全程不发云端请求，恢复联网后不自动推送',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await mainWithCategory(page, browser, baseURL);
    await readyOnMyChanges(page, fixture.accounts.editor);
    const { page: offline, cloud } = await reopenOffline(page.context(), '/entities/assets/AssetCategory');
    await expect(editor(offline).locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    await expectList(offline, '资产分类', 'name', ['办公']);
    // 另一个实体页：新增一条资产并在关联选择里选分类
    await createRecord(offline, '资产', { 名称: '离线的资产' }, { 分类: '办公' });
    await expect(syncGroup(offline).getByTestId('sync-pushable-count')).toContainText('1');
    await offline.reload();
    await expectList(offline, '资产', 'name', ['离线的资产']);
    await expect(syncGroup(offline).getByTestId('sync-pushable-count')).toContainText('1');
    // 通知并进顶栏铃铛（ADMIN-US-265），旧地址 /notifications 只是转到变更请求页，不再单独核对
    await offline.goto('/pulls');
    await expect(offline.getByTestId('space-online-required')).toContainText(t('需要联网'));
    // 历史并进「我的修改」页的历史页签（2026-12-08）：旧地址落到那里，离线冷启动只列待拉取的一组并写明离线，不显示空列表
    await offline.goto('/history');
    await expect(offline).toHaveURL(/\/my-changes\/history$/);
    await expect(offline.getByTestId('my-changes-incoming')).toContainText(t('当前离线：显示的是离线前检查到的结果'));
    await expect(offline.getByTestId('history-row')).toHaveCount(0);
    // 审计页（ADMIN-US-259 AC#7）：离线冷启动由审计页自己写明查看审计需要联网，不显示空列表
    await offline.goto('/audit');
    await expect(offline.getByTestId('audit-offline')).toHaveAttribute('data-reason', 'never-loaded');
    await expect(offline.getByTestId('audit-offline')).toContainText(t('查看审计需要联网：恢复联网后即可查看'));
    await expect(offline.getByTestId('audit-entry')).toHaveCount(0);
    expect(cloud).toEqual([]);
    // 恢复联网后不自动推送
    const commands: string[] = [];
    offline.on('request', request => {
      if (request.method() === 'POST' && request.url().includes('/commands')) commands.push(request.url());
    });
    await offline.context().setOffline(false);
    await offline.goto('/entities/assets/Asset');
    await expect(syncGroup(offline).getByTestId('sync-pushable-count')).toContainText('1', { timeout: 20_000 });
    await offline.waitForTimeout(2000);
    expect(commands).toEqual([]);
  }
);

test(
  '离线浏览的实体页（AC#4）：断网关掉全部标签页后重开，逐一打开每个实体页，在分类页筛选、排序并以查看方式打开已有记录的详情，全程没有发往云端的请求',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await mainWithCategory(page, browser, baseURL);
    await readyOnMyChanges(page, fixture.accounts.editor);
    const { page: offline, cloud } = await reopenOffline(page.context(), '/entities/assets/AssetCategory');
    await expect(editor(offline).locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    // 联网时一个实体页都没打开过：五个实体页逐一打开，都能显示列表
    for (const entity of ['资产', '维护记录', '里程碑', '项目', '资产分类']) {
      await entityTab(offline, entity);
      await expect(editor(offline).locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    }
    // 再存一条分类，列表有两行，排序与筛选才看得出效果
    await createRecord(offline, '资产分类', { 分类名: '备用' });
    await expectList(offline, '资产分类', 'name', ['办公', '备用']);
    // 排序：按分类名升序。默认是 id 降序（新存的「备用」在前），升序按码点比较、「办公」在前，两种顺序不同，才证明排序生效
    const names = async () => ((await listRecords(offline, ['name'])) ?? []).map(record => record['name']);
    const before = await names();
    await editor(offline).getByText(t('排序'), { exact: true }).click();
    for (const [label, option] of [
      [t('添加排序字段'), t('分类名')],
      [t('{p0}排序方向').replace('{p0}', t('分类名')), t('升序')]
    ] as const) {
      await offline.getByRole('combobox', { name: label, exact: true }).click();
      await offline.getByRole('option', { name: option, exact: true }).click();
    }
    await expect.poll(names).toEqual([...before].sort());
    await offline.keyboard.press('Escape');
    // 筛选：分类名包含「备」，只剩一行
    await offline.getByRole('button', { name: t('筛选'), exact: true }).click();
    await offline.getByRole('button', { name: t('添加第一个条件'), exact: true }).click();
    const rule = offline.locator('.rxdb-query-rule').first();
    await rule.locator('button[data-rxdb-query-picker]').first().click();
    await offline.locator('[role="treeitem"][data-rxdb-field="name"]').click();
    await rule.locator('button[data-rxdb-query-picker]').nth(1).click();
    await offline.locator('[role="option"][data-rxdb-option="contains"]').click();
    await rule.locator(`input[placeholder="${t('输入值')}"]`).fill('备');
    await offline.getByRole('button', { name: t('确定'), exact: true }).click();
    await expect.poll(names).toEqual(['备用']);
    // 以查看方式打开联网时合并进主干的那条记录前先去掉筛选：重新选页签清掉地址里的筛选
    await offline.goto('/entities/assets/AssetCategory');
    await expectList(offline, '资产分类', 'name', ['办公', '备用']);
    await openRecord(offline, '资产分类', ['name', '办公']);
    await expect(fieldInput(offline, '分类名')).toHaveValue('办公');
    await offline.keyboard.press('Escape');
    expect(cloud).toEqual([]);
    await offline.context().setOffline(false);
  }
);

test(
  '离线浏览的只读成员（AC#4）：断网重开后实体页可浏览、没有写入口',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await mainWithCategory(page, browser, baseURL);
    await readyOnMyChanges(page, fixture.accounts.viewer);
    const { page: offline, cloud } = await reopenOffline(page.context(), '/entities/assets/AssetCategory');
    await expect(editor(offline).locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    await expectList(offline, '资产分类', 'name', ['办公']);
    await entityTab(offline, '资产');
    await expect(editor(offline).getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
    expect(cloud).toEqual([]);
    await offline.context().setOffline(false);
  }
);

test(
  '应用升级后在线进入工作台会重新预取并替换旧缓存，离线时可以打开没访问过的实体页（AC#12）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await mainWithCategory(page, browser, baseURL);
    await readyOnMyChanges(page, fixture.accounts.editor);
    // 模拟上一版应用：就绪标记记的是另一个版本，缓存里还有上一版的一代
    await page.evaluate(async () => {
      localStorage.setItem('aiao.collaboration.offline-ready', 'app-previous');
      const old = await caches.open('admin-collaboration-shell-v4:app-previous');
      await old.put(new URL('/previous-chunk.js', location.origin).href, new Response('previous'));
    });
    // 记下工作台布局上 data-offline-ready 的每一次取值
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(globalThis, { __offlineReadySeen: seen });
      new MutationObserver(() => {
        const value = document.querySelector<HTMLElement>('.collaboration')?.dataset['offlineReady'];
        if (value !== undefined && seen.at(-1) !== value) seen.push(value);
      }).observe(document, {
        subtree: true,
        attributes: true,
        attributeFilter: ['data-offline-ready'],
        childList: true
      });
    });
    await page.reload();
    await expect(workbench(page)).toHaveAttribute('data-offline-ready', 'true', { timeout: 30_000 });
    const seen = await page.evaluate(
      () => (globalThis as unknown as { __offlineReadySeen: string[] }).__offlineReadySeen
    );
    expect(seen[0]).toBe('false');
    expect(seen.at(-1)).toBe('true');
    const generations = await page.evaluate(async () =>
      (await caches.keys()).filter(name => name.startsWith('admin-collaboration-shell'))
    );
    expect(generations).toHaveLength(1);
    expect(generations[0]).toMatch(/^admin-collaboration-shell-v4:app-/);
    expect(generations[0]).not.toBe('admin-collaboration-shell-v4:app-previous');
    const { page: offline } = await reopenOffline(page.context(), '/entities/assets/AssetCategory');
    await expect(editor(offline).locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    await expectList(offline, '资产分类', 'name', ['办公']);
    await offline.context().setOffline(false);
  }
);
