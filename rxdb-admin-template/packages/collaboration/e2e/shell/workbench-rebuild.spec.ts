import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { testPointsKey } from '../../src/client/test-points.js';
import { chooseLocale } from '../app/app-support.js';
import { roleFixture, type Protection, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  act,
  bilingual,
  blocked,
  branchMenuNames,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  expectList,
  field,
  firstOpenOnNewDevice,
  freshOtp,
  gate,
  insertCategory,
  listRecords,
  login,
  mergedElsewhere,
  offlineShellCached,
  openBranch,
  openView,
  pushBranch,
  rest,
  rows,
  rpc,
  scope,
  state,
  syncGroup,
  t,
  uiLanguage,
  unsavedForm
} from '../support/index.js';

/** 工作台的导出与云端重建（ADMIN-US-268）通过「此设备上的数据」操作。 */
const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
/**
 * 「从备份恢复」在当前界面语言里的写法：D-29 之后没有这个入口，词条表里也已删去这句，英文界面按旧词条的英文写法断言它不出现。
 */
const restoreText = () => (uiLanguage() === 'en' ? 'Restore from backup' : '从备份恢复');
const deviceData = (page: Page) => page.getByTestId('device-data');
const workbenchRow = (page: Page) =>
  deviceData(page).locator('[data-testid="device-data-row"][data-row-kind="workbench"]');

/** 编辑者：分支「已推」推送过、另有 1 项未推送的修改；分支「本机」仅在此设备、有 2 项修改。`protection` 缺省为需要审核（AC#1）。 */
async function twoBranches(page: Page, protection: Protection = 'review', extra = 0) {
  const fixture = await roleFixture(page.request, extra, protection);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '已推');
  await createRecord(page, '资产分类', { 分类名: '已推送的' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '已推上的修改' });
  // ↑N 重算之后才把每条分支的未推送数记进本机记录，「此设备上的数据」只读它：等徽标跟上再离开或打开
  await expect(pushableBadge(page)).toHaveText('1');
  await createTask(page, '本机');
  await createRecord(page, '资产分类', { 分类名: '本机一' });
  await createRecord(page, '资产分类', { 分类名: '本机二' });
  await expect(pushableBadge(page)).toHaveText('2');
  return fixture;
}

test('从移除确认框导出 UTF-8 CSV，清单覆盖两个分支的 3 条记录，离线也可下载（AC#1）', bilingual, async ({ page }) => {
  await twoBranches(page);
  const lines = await exportChanges(page);
  expect(lines[0]).toBe([t('分支'), t('实体'), t('记录'), t('操作'), t('字段'), t('改前'), t('改后')].join(','));
  const records = new Set(lines.slice(1).map(line => line.split(',').slice(0, 3).join(',')));
  expect(records.size).toBe(3);
  for (const name of ['已推上的修改', '本机一', '本机二']) expect(lines.join('\n')).toContain(name);
  expect(lines.some(line => line.startsWith('已推,'))).toBe(true);
  expect(lines.some(line => line.startsWith('本机,'))).toBe(true);
  await expect(pushableBadge(page)).toHaveText('2');
  await page.context().setOffline(true);
  expect(await exportChanges(page)).toEqual(lines);
  await page.context().setOffline(false);
});

test('移除工作台副本：确认框写明将丢失 3 项、云端重建只取回已推送的内容、未推送的修改只能凭清单人工补回；移除后在说明页重新载入，↑N 为 0，仅在此设备的分支不在了，已推送的分支还能打开（AC#3）', async ({
  page
}) => {
  await twoBranches(page);
  const confirm = await openRemoveConfirmation(page);
  await expect(confirm.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '3');
  await expect(confirm.getByTestId('device-data-remove-rebuild')).toHaveText(
    t('从云端重建只取回已推送的内容；未推送的修改只能凭导出的清单人工补回')
  );
  await expect(confirm.getByTestId('unpushed-export')).toBeVisible();
  await confirm.getByTestId('device-data-confirm').click();
  await expect(deviceData(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 30_000 });
  await deviceData(page).getByTestId('device-data-close').click();
  await expect(page.locator('[data-testid="space-unavailable"][data-reason="removed"]')).toBeVisible();
  await page.getByTestId('space-unavailable-reload').click();
  await enterWorkbench(page);
  await expect(pushableBadge(page)).toHaveCount(0);
  await openBranch(page, '已推');
  await expect(pushableBadge(page)).toHaveCount(0);
});

/** 发往命令入口的写请求（POST …/commands）。 */
function commandRequests(context: BrowserContext): Request[] {
  const sent: Request[] = [];
  context.on('request', request => {
    if (request.method() === 'POST' && /\/collaboration-api\/workspaces\/[^/]+\/[^/]+\/commands$/.test(request.url()))
      sent.push(request);
  });
  return sent;
}

/** 页面发出的全部云端请求（命令入口、只读投影与函数）。 */
function cloudRequests(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/collaboration-api/') || url.includes('/rest/v1/') || url.includes('/functions/v1/'))
      sent.push(url);
  });
  return sent;
}

/**
 * 在页面加载之前挂上 `switch-branch`：这一页的 `__holdSwitch` 为 true 时，切到此设备已有的分支之前停住（导出逐条切分支读清单，停在
 * 独占段里），`__releaseSwitch()` 放行并不再停。
 */
async function holdableSwitch(context: BrowserContext) {
  await context.addInitScript(key => {
    const waiting: (() => void)[] = [];
    Object.assign(globalThis, {
      __holdSwitch: false,
      __releaseSwitch: () => {
        Object.assign(globalThis, { __holdSwitch: false });
        waiting.splice(0).forEach(resolve => resolve());
      },
      [key]: {
        'switch-branch': () => {
          if (!Reflect.get(globalThis, '__holdSwitch')) return undefined;
          document.documentElement.dataset['testPoint'] = 'switch-branch';
          return new Promise<void>(resolve => waiting.push(resolve));
        }
      }
    });
  }, testPointsKey);
}

async function openRemoveConfirmation(page: Page) {
  await accountMenu(page).click();
  await page.getByTestId('account-device-data').click();
  await workbenchRow(page).getByTestId('device-data-remove').click();
  return page.getByTestId('device-data-remove-confirm');
}

/** 在「此设备上的数据」移除工作台副本并确认，停在说明页（不自动重新载入）。 */
async function removeCopy(page: Page, unpushed: number) {
  const confirm = await openRemoveConfirmation(page);
  const loss = confirm.getByTestId('device-data-remove-loss');
  if (unpushed) await expect(loss).toHaveAttribute('data-unpushed', String(unpushed));
  else await expect(loss).toHaveCount(0);
  await confirm.getByTestId('device-data-confirm').click();
  await expect(deviceData(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 30_000 });
  await deviceData(page).getByTestId('device-data-close').click();
  await expect(page.locator('[data-testid="space-unavailable"][data-reason="removed"]')).toBeVisible();
}

/** 从移除确认框导出，下载后关闭对话框并按行读取清单。 */
async function exportChanges(page: Page): Promise<string[]> {
  const confirm = await openRemoveConfirmation(page);
  const downloading = page.waitForEvent('download');
  await confirm.getByTestId('unpushed-export').click();
  const file = await readFile((await (await downloading).path())!, 'utf8');
  await confirm.getByTestId('device-data-cancel').click();
  await deviceData(page).getByTestId('device-data-close').click();
  return file
    .replace(new RegExp(String.raw`^\uFEFF`), '')
    .trim()
    .split('\r\n');
}

test(
  '导出期间另一个标签页显示进行中、不能保存，导出结束后不刷新即恢复、未保存的输入不丢；导出处理中不能再点导出；导出不发出云端命令（AC#1、AC#6 另一个标签页、AC#8 处理中互斥）',
  bilingual,
  async ({ page }) => {
    await holdableSwitch(page.context());
    await twoBranches(page);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await enterWorkbench(other);
    // 先开移除确认框再造未保存输入：有未保存输入时「移除」被拦（US-268 AC#6），确认框根本不开
    const confirm = await openRemoveConfirmation(page);
    await unsavedForm(other, '乙标签页的输入');
    const commands = commandRequests(page.context());
    await page.evaluate(() => Object.assign(globalThis, { __holdSwitch: true }));
    const downloading = page.waitForEvent('download');
    await confirm.getByTestId('unpushed-export').click();
    await expect(page.locator('html')).toHaveAttribute('data-test-point', 'switch-branch', { timeout: 20_000 });
    // 导出处理中：不能再点导出；另一个标签页显示进行中、保存被挡住
    await expect(confirm.getByTestId('unpushed-export')).toBeDisabled();
    await expect(gate(other)).toHaveAttribute('data-reason', 'busy', { timeout: 20_000 });
    await blocked(other.getByRole('button', { name: t('保存'), exact: true }));
    await page.evaluate(() => (Reflect.get(globalThis, '__releaseSwitch') as () => void)());
    expect((await downloading).suggestedFilename()).toMatch(/\.csv$/);
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(field(other, '分类名').locator('input')).toHaveValue('乙标签页的输入');
    await expect(pushableBadge(page)).toHaveText('2');
    expect(commands).toHaveLength(0);
  }
);

test(
  '没有从备份文件恢复的入口：移除副本后的说明页只有「重新载入」，侧栏与命令面板里也没有「从备份恢复」（AC#2）',
  bilingual,
  async ({ page }) => {
    await twoBranches(page);
    await expect(page.getByTestId('admin-menu')).not.toContainText(restoreText());
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill(restoreText());
    await page.waitForTimeout(600);
    await expect(page.getByTestId('admin-palette-option').filter({ hasText: restoreText() })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await removeCopy(page, 3);
    const removed = page.locator('[data-testid="space-unavailable"][data-reason="removed"]');
    await expect(removed.getByTestId('space-unavailable-reload')).toBeVisible();
    for (const testid of ['device-data-restore', 'restore-input', 'restore-result', 'restore-cleanup'])
      await expect(page.getByTestId(testid)).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await expect(removed).not.toContainText(restoreText());
    // 说明页上打开「此设备上的数据」：同样没有恢复入口
    await accountMenu(page).click();
    await page.getByTestId('account-device-data').click();
    await expect(deviceData(page)).toBeVisible();
    for (const testid of ['device-data-restore', 'restore-input'])
      await expect(deviceData(page).getByTestId(testid)).toHaveCount(0);
    await expect(deviceData(page)).not.toContainText(restoreText());
  }
);

/** 经只读投影读出的工作台：主干头与各分支（名称与头），断言移除与重新载入没有改动云端。 */
async function cloud(page: Page, fixture: RoleFixture) {
  const read = await state(page, fixture, fixture.workbench);
  return { head: read.head, tasks: read.tasks.map(task => ({ id: task.id, name: task.name, head: task.head })) };
}

test(
  '云端重建：导出之后主干前进 2 个版本、已推送的分支在另一台设备改了名；移除并重新载入后主干与云端一致、↑N 与 ↓N 为 0，仅在此设备的分支只在清单里，已推送的分支显示云端的名称；全程没有写命令、云端没有多出版本。之后凭清单人工补回 3 项：与平时的修改没有区别，推送成功，没有来自备份的提示与停用原因；非成员读不到主干（AC#3、AC#4、AC#7）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await twoBranches(page, 'none', 1);
    const commands = commandRequests(page.context());
    const lines = await exportChanges(page);
    const records = new Set(lines.slice(1).map(line => line.split(',').slice(0, 3).join(',')));
    expect(records.size).toBe(3);
    expect(commands).toHaveLength(0);
    // 导出之后：另一名成员向主干合并 2 个版本；我在另一台设备把「已推」改名
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    for (const name of ['云端新增一', '云端新增二'])
      await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, name, insertCategory(name));
    await admin.context.close();
    const elsewhere = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.editor));
    const [pushed] = await rows<{ id: string; state_revision: number | string }>(
      elsewhere.page,
      fixture,
      `admin_tasks?${scope(fixture.workbench)}&name=eq.${encodeURIComponent('已推')}&select=id,state_revision`
    );
    await act(elsewhere.page, fixture.workbench, {
      type: 'rename_task',
      taskId: pushed!.id,
      name: '已推（改名）',
      expectedRevision: Number(pushed!.state_revision)
    });
    const before = await cloud(elsewhere.page, fixture);
    const sent = commands.length;
    // 移除确认写明丢失 3 项与云端重建的范围，确认后在说明页重新载入
    await removeCopy(page, 3);
    await page.getByTestId('space-unavailable-reload').click();
    await enterWorkbench(page);
    expect(commands).toHaveLength(sent);
    expect(await cloud(elsewhere.page, fixture)).toEqual(before);
    await expect(pushableBadge(page)).toHaveCount(0);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
    await expectList(page, '资产分类', 'name', ['云端新增一', '云端新增二']);
    const names = await branchMenuNames(page);
    expect(names).toContain('已推（改名）');
    expect(names).not.toContain('本机');
    expect(names).not.toContain('已推');
    await page.keyboard.press('Escape');
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes').getByTestId('unpushed-device-only')).toHaveCount(0);
    await openBranch(page, '已推（改名）');
    await expect(pushableBadge(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', ['已推送的']);
    // 凭清单人工补回：在一条新分支上把 3 项重新录入（仅在此设备，推送之前云端没有它）
    await createTask(page, '补回');
    for (const name of ['已推上的修改', '本机一', '本机二']) await createRecord(page, '资产分类', { 分类名: name });
    await expect(pushableBadge(page)).toHaveText('3');
    await openView(page, '我的修改');
    // 3 项都在清单里（这一页不再写「未推送 n 项，只存在于此设备」，2026-12-10 用户拍板，数清单里的行）
    await expect(page.getByTestId('my-changes').getByTestId('my-changes-row')).toHaveCount(3);
    // 与平时的修改没有区别：没有「来自备份」的提示与需要处理条目，推送可用
    await expect(page.locator('body')).not.toContainText('来自备份');
    await expect(page.getByTestId('my-changes').getByTestId('attention-item')).toHaveCount(0);
    await expect(syncGroup(page).getByTestId('sync-action')).not.toHaveAttribute('aria-disabled', 'true');
    const beforePush = await cloud(elsewhere.page, fixture);
    await pushBranch(page);
    const afterPush = await cloud(elsewhere.page, fixture);
    // 云端多出的只有这次推送：主干头与原有分支不变，多出一条分支
    expect(afterPush.head).toBe(beforePush.head);
    expect(afterPush.tasks.filter(task => !beforePush.tasks.some(item => item.id === task.id))).toHaveLength(1);
    expect(afterPush.tasks.filter(task => beforePush.tasks.some(item => item.id === task.id))).toEqual(
      beforePush.tasks
    );
    // 非成员的有效会话绕过界面读主干：拿不到任何版本、主干头与剩余版本数
    const outsider = await accountContext(browser, baseURL, fixture.extra[0]!);
    const space = fixture.workbench;
    expect(
      await rpc(outsider.page, fixture, 'admin_commit_exchange', {
        p_team_id: space.teamId,
        p_app_id: space.appId,
        p_ref: 'shared',
        p_known: [],
        p_limit: 100
      })
    ).toEqual({ status: 200, body: null });
    expect(await rest(outsider.page, fixture, `admin_workspaces?${scope(space)}&select=head`)).toEqual({
      status: 200,
      body: []
    });
    await outsider.context.close();
    await elsewhere.context.close();
  }
);

/**
 * 重新载入每页一个版本（改写下发请求的页大小）；这个标签页的 sessionStorage 里有 `e2e-hold-pages` 时，读到一页、导入之前经
 * `first-load-page` 停住（说明页上的「重新载入」会整页刷新，开关放在 sessionStorage 里才留得住；新开的标签页没有它，照常载入）。
 * 页面上的 `data-first-load-page` 是这次页面加载走到注入点的页数，`__releasePage()` 放行停住的那一页。
 */
async function pagedReload(context: BrowserContext) {
  await context.route('**/rest/v1/rpc/admin_commit_exchange', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue({ postData: JSON.stringify({ ...body, p_limit: 1 }) });
  });
  await context.addInitScript(key => {
    let pages = 0;
    const waiting: (() => void)[] = [];
    Object.assign(globalThis, {
      __releasePage: () => waiting.shift()?.(),
      __releaseAll: () => {
        sessionStorage.removeItem('e2e-hold-pages');
        waiting.splice(0).forEach(resolve => resolve());
      },
      [key]: {
        'first-load-page': () => {
          pages++;
          document.documentElement.dataset['firstLoadPage'] = String(pages);
          if (sessionStorage.getItem('e2e-hold-pages') !== '1') return undefined;
          return new Promise<void>(resolve => waiting.push(resolve));
        }
      }
    });
  }, testPointsKey);
}

const holdPages = (page: Page) => page.evaluate(() => sessionStorage.setItem('e2e-hold-pages', '1'));
const releasePage = (page: Page) => page.evaluate(() => (Reflect.get(globalThis, '__releasePage') as () => void)());
const reachedPage = (page: Page, count: number) =>
  expect(page.locator('html')).toHaveAttribute('data-first-load-page', String(count), firstOpenOnNewDevice);
/** 下发请求里第一次带的已知版本（`p_known`）。 */
const firstKnown = (requests: Request[]) =>
  requests
    .filter(request => request.url().includes('/rpc/admin_commit_exchange'))
    .map(request => (request.postDataJSON() as { p_known: unknown[] }).p_known)[0];

test('重新载入被中断：断网时原页面停在已暂停、写明原因、不放行到实体页，点「重试」从已载入的版本继续；关闭页面再打开同样接着载；完成后 ↑N 为 0，没有恢复清理入口（AC#5）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  for (const name of ['分类一', '分类二', '分类三'])
    await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, name, insertCategory(name));
  await admin.context.close();
  const context = page.context();
  await pagedReload(context);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '要丢的');
  await createRecord(page, '资产分类', { 分类名: '未推送的' });
  await expect(pushableBadge(page)).toHaveText('1');
  await removeCopy(page, 1);
  // 断网那次：读到第二页时停住，缓存好离线外壳之后断网，再放行
  await holdPages(page);
  await page.getByTestId('space-unavailable-reload').click();
  const loading = page.getByTestId('space-loading');
  await reachedPage(page, 1);
  await releasePage(page);
  await reachedPage(page, 2);
  await offlineShellCached(page);
  await context.setOffline(true);
  await releasePage(page);
  await expect(loading).toHaveAttribute('data-state', 'paused', { timeout: 15_000 });
  await expect(loading).toHaveAttribute('data-loaded', '2');
  await expect(loading).toContainText(t('载入已暂停'));
  await expect(loading.getByTestId('space-loading-reason')).not.toBeEmpty();
  await expect(editor(page)).toHaveCount(0);
  await expect(page.getByTestId('restore-cleanup')).toHaveCount(0);
  await context.setOffline(false);
  const resumed: Request[] = [];
  page.on('request', request => resumed.push(request));
  await page.evaluate(() => (Reflect.get(globalThis, '__releaseAll') as () => void)());
  await loading.getByTestId('space-loading-retry').click();
  await enterWorkbench(page);
  expect(firstKnown(resumed)).toHaveLength(1);
  await expect(pushableBadge(page)).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['分类一', '分类二', '分类三']);
  // 关闭页面那次：再移除一次，载到一半关掉页面，重新打开工作台接着载
  await removeCopy(page, 0);
  await holdPages(page);
  await page.getByTestId('space-unavailable-reload').click();
  await reachedPage(page, 1);
  await releasePage(page);
  await reachedPage(page, 2);
  const url = page.url();
  await page.close();
  const again = await context.newPage();
  const reopened: Request[] = [];
  again.on('request', request => reopened.push(request));
  await again.goto(url);
  await enterWorkbench(again);
  expect(firstKnown(reopened)).toHaveLength(1);
  await expect(syncGroup(again).getByTestId('sync-pushable-count')).toHaveCount(0);
  await expectList(again, '资产分类', 'name', ['分类一', '分类二', '分类三']);
  await expect(again.getByTestId('restore-cleanup')).toHaveCount(0);
});

test('导出与重建的前置场景：已有副本时导出照常、移除确认写明丢失 2 项、取消前后 ↑N 不变；离线导出不发网络请求；被移出工作台之后「此设备上的数据」里工作台一行没有导出入口、只能移除，概览显示无权访问（AC#6）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '两项');
  await createRecord(page, '资产分类', { 分类名: '两项一' });
  await createRecord(page, '资产分类', { 分类名: '两项二' });
  await expect(pushableBadge(page)).toHaveText('2');
  const lines = await exportChanges(page);
  for (const name of ['两项一', '两项二']) expect(lines.join('\n')).toContain(name);
  // 移除的确认框写明将丢失 2 项；取消之前与之后副本与 ↑N 不变
  const confirm = await openRemoveConfirmation(page);
  await expect(confirm.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '2');
  await expect(pushableBadge(page)).toHaveText('2');
  await confirm.getByRole('button', { name: t('取消'), exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(workbenchRow(page)).toHaveAttribute('data-unpushed', '2');
  await deviceData(page).getByTestId('device-data-close').click();
  await expect(pushableBadge(page)).toHaveText('2');
  // 离线：导出可用，不发出网络请求
  await offlineShellCached(page);
  await page.context().setOffline(true);
  const sent = cloudRequests(page);
  const offline = await exportChanges(page);
  expect(offline.join('\n')).toContain('两项一');
  expect(sent).toEqual([]);
  await page.context().setOffline(false);
  // 被移出工作台：管理员把编辑者移出
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  const [membership] = await rows<{ generation: number }>(
    admin.page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
  );
  await act(admin.page, fixture.workbench, {
    type: 'member',
    userId: fixture.accounts.editor.id,
    permissions: [],
    active: false,
    expectedGeneration: membership!.generation
  });
  await admin.context.close();
  await page.goto('/dashboard');
  await expect(page.locator('[data-testid="space-unavailable"][data-reason="no-access"]')).toBeVisible({
    timeout: 30_000
  });
  await accountMenu(page).click();
  await page.getByTestId('account-device-data').click();
  await expect(workbenchRow(page)).toBeVisible();
  await expect(workbenchRow(page).getByTestId('unpushed-export')).toHaveCount(0);
  await expect(workbenchRow(page).getByTestId('device-data-remove')).toBeVisible();
});

test(
  'planning 的项目与里程碑：导出成功并下载，清单按界面标签与显示名列出项目与里程碑的未推送修改；清单列标题随语言切换、业务值不翻译；云端重建之后仍可继续新建项目与里程碑，已推送的项目与里程碑仍在（AC#8）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '规划');
    await createRecord(page, '项目', { 项目名: '星河改版' });
    await createRecord(page, '里程碑', { 名称: '灰度上线' }, { 项目: '星河改版' });
    await pushBranch(page);
    await createRecord(page, '项目', { 项目名: '极光迁移' });
    await createRecord(page, '里程碑', { 名称: '数据割接' }, { 项目: '极光迁移' });
    await expect(pushableBadge(page)).toHaveText('2');
    const lines = await exportChanges(page);
    expect(lines[0]).toBe([t('分支'), t('实体'), t('记录'), t('操作'), t('字段'), t('改前'), t('改后')].join(','));
    const body = lines.slice(1).join('\n');
    for (const value of ['规划', t('项目'), t('里程碑'), t('项目名'), '极光迁移', '数据割接'])
      expect(body).toContain(value);
    // 切换语言后检查列标题与业务值
    const english = t('分支') === '分支';
    await chooseLocale(page, english ? 'en' : 'zh-Hans');
    const switched = await exportChanges(page);
    expect(switched[0]!.startsWith(english ? 'Branch,' : '分支,')).toBe(true);
    expect(switched.slice(1).join('\n')).toContain('极光迁移');
    expect(switched.slice(1).join('\n')).toContain('规划');
    await chooseLocale(page, english ? 'zh-Hans' : 'en');
    // 云端重建之后继续新建：已推送的项目与里程碑仍在，新里程碑关联到已推送的项目
    await removeCopy(page, 2);
    await page.getByTestId('space-unavailable-reload').click();
    await enterWorkbench(page);
    await openBranch(page, '规划');
    await expectList(page, '项目', 'name', ['星河改版']);
    const [project] = (await listRecords(page, ['id', 'name'])) ?? [];
    await expectList(page, '里程碑', 'name', ['灰度上线']);
    // 已推送的关联仍在：「灰度上线」仍指向「星河改版」
    const [milestone] = (await listRecords(page, ['id', 'name', 'projectId', 'project'])) ?? [];
    expect(project?.['id']).toBeTruthy();
    expect(Object.values(milestone ?? {})).toContain(project!['id']);
    await createRecord(page, '项目', { 项目名: '重建后的项目' });
    await createRecord(page, '里程碑', { 名称: '重建后的里程碑' }, { 项目: '星河改版' });
    await expect(pushableBadge(page)).toHaveText('2');
    await pushBranch(page);
  }
);
