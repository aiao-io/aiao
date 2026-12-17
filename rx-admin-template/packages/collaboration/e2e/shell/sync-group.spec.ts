import { expect, test, type Browser, type Page, type Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  bilingual,
  branchChip,
  branchMenuNames,
  checkUpdates,
  clickDisabled,
  createRecord,
  createTask,
  enterWorkbench,
  exchangeCommit,
  expectForbidden,
  expectList,
  expectUnpushed,
  failGrants,
  failNextCommands,
  freshOtp,
  holdRealtime,
  insertCategory,
  login,
  logout,
  mergedElsewhere,
  openPushBox,
  openView,
  pushBoxAction,
  pushBranch,
  pushDialog,
  pushRound,
  runSyncCheck,
  secondTab,
  state,
  syncCheckedAt,
  t,
  watchScripts
} from '../support/index.js';

/** 顶栏同步组与其中的部件。 */
const group = (page: Page) => page.getByTestId('workbench-sync-group');
const part = (page: Page, testid: string) => group(page).getByTestId(testid);
const action = (page: Page) => part(page, 'sync-action');
/** 底部状态栏（根 US-545）里的状态标识（ADMIN-US-249 候选阶段 D 同批改挂）。 */
const status = (page: Page) => page.getByTestId('admin-status-bar').getByTestId('sync-status');

/** 模板默认收起的顶栏部件（D-26）。 */
const hiddenWidgets = ['language', 'timezone', 'theme', 'fullscreen', 'refresh', 'lock'];

/** 记下页面发出的上传与下载版本命令（只看命令入口的 POST）。 */
function commandLog(page: Page) {
  const commands: string[] = [];
  const listen = (request: Request) => {
    if (request.method() !== 'POST' || !request.url().includes('/commands')) return;
    const body = request.postDataJSON() as { type?: string } | null;
    if (body?.type) commands.push(body.type);
  };
  page.on('request', listen);
  return commands;
}

/** 管理员在另一个上下文里绕过界面把 `names` 各合并成主干的一个版本（需要工作台是无需审核档）。 */
async function mainAdvances(
  page: Page,
  browser: Browser,
  baseURL: string | undefined,
  fixture: RoleFixture,
  names: string[]
) {
  // 同一个账号每次登录要用新的验证码
  const side = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.admin));
  for (const name of names)
    await mergedElsewhere(side.page, fixture, fixture.accounts.admin.id, name, insertCategory(name));
  await side.context.close();
}

/** 等同步按钮上的待拉取数变成 `count`（实时通知送达，整轮负载下放宽时限）。 */
const expectPullable = (page: Page, count: number) =>
  expect(part(page, 'sync-pullable-count')).toHaveText(String(count), { timeout: 30_000 });

/** 编辑者进入需要审核的工作台，新建分支并保存一条记录（↑N 为 1）。 */
async function editorWithOneEdit(page: Page) {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '顶栏同步组');
  await createRecord(page, '资产分类', { 分类名: '顶栏同步组的分类' });
  await expect(part(page, 'sync-pushable-count')).toHaveText('1');
  return { fixture };
}

test(
  '顶栏只留全局入口：平台部件收起、账号在侧栏底部；同步组里只有一个同步按钮，每页都在、轮次跨页保持；在线状态不刷新即跟随；推送一轮后轮次加一并写明结果（ADMIN-US-227 AC#1、AC#7、AC#11）',
  bilingual,
  async ({ page }) => {
    const commands = commandLog(page);
    const { fixture } = await editorWithOneEdit(page);
    for (const widget of hiddenWidgets) await expect(page.getByTestId(`admin-widget-${widget}`)).toHaveCount(0);
    await expect(page.getByTestId('admin-widget-search')).toBeVisible();
    // 编辑者没有 manage：设置组整组被过滤，侧栏底部不出现「设置」（2026-12-10 评审修复，不再点开一个空的设置导航）
    await expect(page.getByTestId('admin-sidebar').getByTestId('workbench-settings')).toHaveCount(0);
    // 账号部件：账号在侧栏底部，显示头像与邮箱；顶栏没有账号菜单
    const account = page.getByTestId('account-menu').locator('summary');
    await expect(account).toHaveAccessibleName(
      new RegExp(fixture.accounts.editor.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
    // 只数看得见的文字：innerText 会把只给读屏的 1×1 文字（「账号：」与邮箱）也算进去
    const visibleText = await account.evaluate(node => {
      const parts: string[] = [];
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const box = text.parentElement?.getBoundingClientRect();
        if (box && box.width > 1 && box.height > 1) parts.push(text.textContent ?? '');
      }
      return parts.join('').trim();
    });
    await expect(page.getByTestId('admin-sidebar').getByTestId('account-menu')).toBeVisible();
    expect(visibleText).toBe(`${fixture.accounts.editor.email[0]!.toUpperCase()}${fixture.accounts.editor.email}`);

    const header = group(page);
    await expect(header).toHaveAttribute('role', 'group');
    await expect(header).toHaveAccessibleName(t('推送与拉取'));
    const order = await header
      .locator('[data-testid]')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['testid']));
    expect(order).toEqual(['sync-action', 'sync-pushable-count']);
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    // 状态标识与分支芯片在底部状态栏，顶栏里没有
    await expect(status(page)).toHaveText(t('在线'));
    await expect(page.getByRole('banner').getByTestId('sync-status')).toHaveCount(0);
    await expect(page.getByRole('banner').getByTestId('branch-chip')).toHaveCount(0);
    await expect(page.getByTestId('admin-status-bar').getByTestId('branch-chip')).toBeVisible();
    // 账号菜单在侧栏底部（文档序在同步组之前）；账号在顶栏时它排在同步组之后
    const accountAfterGroup = await page.evaluate(() => {
      const syncGroup = document.querySelector('[data-testid="workbench-sync-group"]');
      const menu = document.querySelector('[data-testid="account-menu"]');
      return !!syncGroup && !!menu && !!(syncGroup.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(accountAfterGroup).toBe(false);

    // 换页前后轮次号相同（历史已并进「我的修改」页，D-32：换到变更请求页）
    const round = await header.getAttribute('data-sync-round');
    await page.getByTestId('space-changes').click();
    await expect(group(page)).toHaveAttribute('data-sync-round', round!);
    // 顶栏没有位置标识（D-26 顶栏只留全局入口，ADMIN-US-237）
    await expect(page.getByTestId('shell-location')).toHaveCount(0);

    // 断网、恢复：文字依次跟随，恢复联网后不发上传与下载版本的请求，轮次不变
    const before = commands.length;
    await page.context().setOffline(true);
    await expect(status(page)).toHaveText(t('离线'));
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
    await page.context().setOffline(false);
    await expect(status(page)).toHaveText(t('在线'));
    await expect(group(page)).toHaveAttribute('data-sync-round', round!);
    expect(commands.slice(before).filter(type => type === 'upload' || type === 'download')).toEqual([]);

    // 推送一轮：点「推送 ↑1」在当前页上弹出推送弹窗（地址不变），点弹窗里的「推送到 〈分支〉」才推送（弹窗随即关闭）；结束后轮次加一，
    // 徽标消失，按钮变为「检查更新」
    const here = page.url();
    await pushRound(page);
    expect(page.url()).toBe(here);
    await expect(group(page)).toHaveAttribute('data-sync-round', String(Number(round) + 1));
    await expect(group(page)).toHaveAttribute('data-kind', 'success');
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);
    await expect(action(page)).toHaveAttribute('data-action', 'check');
    await expect(action(page)).toContainText(t('检查更新'));

    // 新标签页的轮次号从 0 起（按地址直接进入工作台，ADMIN-US-237）
    const tab = await secondTab(page, '/');
    await enterWorkbench(tab);
    await expect(group(tab)).toHaveAttribute('data-sync-round', '0');
    await tab.close();
  }
);

test('同步核对元数据并更新页脚时间，失败时写明原因（ADMIN-US-227 AC#7、AC#12）', bilingual, async ({ page }) => {
  const commands = commandLog(page);
  await editorWithOneEdit(page);
  await expect(part(page, 'sync-action-menu')).toHaveCount(0);
  await expect(part(page, 'sync-checked-time')).toHaveCount(0);

  const checkedBefore = await syncCheckedAt(page).getAttribute('data-checked-at');
  const before = commands.length;
  const result = await checkUpdates(page);
  await expect(result).toHaveAttribute('data-kind', 'success');
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await expect
    .poll(async () => (await syncCheckedAt(page).getAttribute('data-checked-at')) !== checkedBefore)
    .toBe(true);
  expect(commands.slice(before).filter(type => type === 'upload' || type === 'download')).toEqual([]);
  await expect(part(page, 'sync-pushable-count')).toHaveText('1');
  await expect(action(page)).toHaveAttribute('data-action', 'push');

  // 这一轮期间的读取都失败（后台的读取可能先用掉只失败一次的路由），轮次结束后撤掉
  await page.route('**/rest/v1/**', route =>
    route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' })
  );
  const failed = await checkUpdates(page);
  await page.unroute('**/rest/v1/**');
  await expect(failed).toHaveAttribute('data-kind', 'failure');
  await expect(failed).toHaveAttribute('role', 'alert');
  // 结果写明原因与下一步：取词条里原因之前的那一段比对
  await expect(failed).toContainText(t('检查更新没有完成：{v0}。可以再检查一次', { v0: '' }).split(/[:：]/)[0]!);
  await expect(part(page, 'sync-pushable-count')).toHaveText('1');
});

test(
  '三种视口宽下同步组里都只有一个同步按钮；760 像素时只显示图标与徽标，可访问名称带单位读出待推送与待拉取；同步按钮能用键盘到达，不出现横向滚动（ADMIN-US-227 AC#3）',
  bilingual,
  async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await editorWithOneEdit(page);
    for (const width of [1280, 1000, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(action(page)).toHaveCount(1);
      await expect(part(page, 'sync-pull')).toHaveCount(0);
      await expect(part(page, 'sync-collapsed')).toHaveCount(0);
      const scrollable = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(scrollable, `${width} 像素出现了横向滚动`).toBe(false);
    }
    // 760 像素是外壳的移动端判定：按钮只剩图标与徽标
    await expect(action(page)).not.toContainText(t('推送'));
    await expect(part(page, 'sync-pushable-count')).toHaveText('1');
    // ↓N 进入工作台后即算出（ADMIN-US-230）；还没算出时读「尚未检查」
    const names = [
      t('待推送 {v0} 条记录，待拉取尚未检查', { v0: 1 }),
      t('待推送 {v0} 条记录，待拉取 {v1} 个版本', { v0: 1, v1: 0 })
    ].map(counts => t('{v0}：{v1}', { v0: t('推送'), v1: counts }));
    expect(names).toContain(await action(page).getAttribute('aria-label'));
    await action(page).focus();
    await expect(action(page)).toBeFocused();
    await expect(part(page, 'sync-action-menu')).toHaveCount(0);
  }
);

test(
  '停用情形：离线时按钮保留在原位、可聚焦并读出原因，回车不发请求、轮次不变；没有可推送的修改时不是停用的推送，而是「检查更新」（ADMIN-US-227 AC#4 浏览器层）',
  bilingual,
  async ({ page }) => {
    const commands = commandLog(page);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '停用情形');
    await expect(action(page)).toHaveAttribute('data-action', 'check');
    await expect(action(page)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(action(page)).toContainText(t('检查更新'));
    await createRecord(page, '资产分类', { 分类名: '停用情形的分类' });
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    const round = await group(page).getAttribute('data-sync-round');
    await page.context().setOffline(true);
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(action(page)).toHaveAccessibleDescription(new RegExp(t('当前离线')));
    const here = page.url();
    await action(page).focus();
    await page.keyboard.press('Enter');
    await expect(pushDialog(page)).toHaveCount(0);
    expect(page.url()).toBe(here);
    await expect(group(page)).toHaveAttribute('data-sync-round', round!);
    expect(commands.filter(type => type === 'upload')).toEqual([]);
    await page.context().setOffline(false);
  }
);

test(
  '只读成员：同步按钮不出现推送态；点它只检查更新，不发上传或建分支的请求（ADMIN-US-227 AC#8 前半）',
  bilingual,
  async ({ page }) => {
    const commands = commandLog(page);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await expect(action(page)).not.toHaveAttribute('data-action', 'push');
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);
    const round = Number(await group(page).getAttribute('data-sync-round'));
    if ((await action(page).getAttribute('data-action')) === 'check') {
      await action(page).click();
      await expect(group(page)).toHaveAttribute('data-sync-round', String(round + 1));
    }
    await expect(action(page)).not.toHaveAttribute('data-action', 'push');
    expect(commands.filter(type => type === 'upload' || type === 'task')).toEqual([]);
  }
);

test(
  '停用情形（正在推送）：推送在途时按钮保持原位、带 aria-busy、不可用并读出「正在推送」，回车与再次点击都不发新请求、轮次不变；回应到达后轮次加一（ADMIN-US-227 AC#4 浏览器层，AC#7 进行中）',
  bilingual,
  async ({ page }) => {
    const { fixture } = await editorWithOneEdit(page);
    void fixture;
    // 把上传命令的回应扣住：一轮推送停在进行中
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let uploads = 0;
    await page.route('**/commands', async route => {
      const body = route.request().postDataJSON() as { type?: string } | null;
      if (body?.type === 'upload') {
        uploads += 1;
        await held;
      }
      await route.continue();
    });
    const round = await group(page).getAttribute('data-sync-round');
    await openPushBox(page);
    await pushBoxAction(page).click();
    // 点推送弹窗随即关闭，推送在后台进行
    await expect(pushDialog(page)).toHaveCount(0);
    // 进行中：按钮留在原位、忙、不可用，读出原因；回车与点击都不发新的上传、不弹出推送弹窗，轮次不变
    await expect(action(page)).toHaveAttribute('aria-busy', 'true');
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(action(page)).toHaveAccessibleDescription(new RegExp(t('正在推送')));
    await expect.poll(() => uploads).toBe(1);
    await action(page).focus();
    await page.keyboard.press('Enter');
    await clickDisabled(action(page));
    await expect(pushDialog(page)).toHaveCount(0);
    expect(uploads).toBe(1);
    await expect(group(page)).toHaveAttribute('data-sync-round', round!);
    // 放开：这一轮结束，轮次加一，按钮不再忙
    release();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(Number(round) + 1), { timeout: 30_000 });
    await expect(action(page)).not.toHaveAttribute('aria-busy', 'true');
    await page.unroute('**/commands');
  }
);

test(
  '反向情形（结果不确定，D-29）：上一次推送没收到结果时同步按钮不停用、读屏里没有「先确认结果」之类的原因；回车照常打开推送弹窗，在弹窗里推送时先按原幂等键核对上一次，服务端没有收到时照常推送成功（ADMIN-US-227 AC#4 浏览器层）',
  bilingual,
  async ({ page }) => {
    const commands = commandLog(page);
    await editorWithOneEdit(page);
    // 命令入口连续 4 次不可用（连同自动重发）：这一轮推送停在结果不确定，请求都没有到服务端
    await failNextCommands(page, { count: 4, status: 503 });
    const result = await pushRound(page);
    await expect(result).toHaveAttribute('data-kind', 'failure');
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    await expect(action(page)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(action(page)).not.toHaveAccessibleDescription(/确认结果|confirm the result/i);
    const round = Number(await group(page).getAttribute('data-sync-round'));
    const before = commands.length;
    await action(page).focus();
    await page.keyboard.press('Enter');
    // 弹窗读出清单之后才点里面的「推送到 〈分支〉」（读出之前点它不推送）
    await expect(pushDialog(page)).toBeVisible();
    await expect(pushDialog(page).getByTestId('my-changes-list')).toBeVisible();
    await pushBoxAction(page).click();
    await expect(pushDialog(page)).toHaveCount(0);
    await expect(group(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await expect(group(page)).toHaveAttribute('data-kind', 'success');
    await expectUnpushed(page, 0);
    expect(commands.slice(before)).toContain('upload');
  }
);

test(
  '停用情形（从未取到授权）：首次进入时授权读取失败，「我的修改」页底部的推送保留在原位、不可用并读出「还没确认你在工作台的权限」与下一步，回车与点击都不发请求；写入口全部关闭，所以造不出带未推送修改的这一情形（ADMIN-US-227 AC#4 浏览器层）',
  bilingual,
  async ({ browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const commands = commandLog(page);
    const release = await failGrants(page);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await openView(page, '我的修改');
    const push = page.getByTestId('my-changes-action');
    await expect(push).toHaveAttribute('data-action', 'push');
    await expect(push).toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
    await expect(push).toHaveAccessibleDescription(new RegExp(t('还没确认你在工作台的权限')));
    await expect(push).toHaveAccessibleDescription(new RegExp(t('联网后自动确认，确认后即可推送')));
    // 写入口全部关闭：实体页没有新增，造不出未推送的修改
    await openView(page, '分支');
    await expect(page.getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
    await openView(page, '我的修改');
    const before = commands.length;
    await push.focus();
    await page.keyboard.press('Enter');
    await clickDisabled(push);
    expect(commands.length).toBe(before);
    await release();
    await context.close();
  }
);

test('每个页面的顶栏右侧都有搜索、偏好和同步组，账号位于侧栏底部（ADMIN-US-227 AC#1）', bilingual, async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const header = page.getByRole('banner');
  // 顶栏显示全局入口，账号在侧栏底部
  await expect(page.getByTestId('admin-sidebar').getByTestId('account-menu')).toBeVisible();
  // 默认顺序（D-26 修订，2026-12-11）：偏好设置排在其余内置部件与自定义部件之后，即最后
  const ends = ['admin-widget-search', 'workbench-sync-group', 'admin-widget-preferences'];
  for (const view of ['分支', '我的修改', '历史', '变更请求'] as const) {
    await openView(page, view);
    for (const testid of ends) await expect(header.getByTestId(testid)).toBeVisible();
    const order = await header
      .locator(ends.map(testid => `[data-testid="${testid}"]`).join(','))
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['testid']));
    expect(order, `${view}页顶栏右侧的部件与顺序`).toEqual(ends);
  }
  const retired = ['account-menu', 'sync-center-toggle', 'sync-pull', 'sync-push', 'sync-collapsed', 'shell-location'];
  for (const testid of [...retired, 'branch-main-action', 'my-changes-main-action'])
    await expect(header.getByTestId(testid)).toHaveCount(0);
  await expect(
    header.getByRole('button', { name: /送审|请求合并|合并到主干|submit for review|request merge|merge into main/i })
  ).toHaveCount(0);

  // 语言部件默认收起，在偏好「布局」页签的部件列表里打开后出现在顶栏
  await expect(header.getByTestId('admin-widget-language')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+,');
  const drawer = page.getByTestId('admin-preferences');
  await expect(drawer).toBeVisible();
  await drawer.getByRole('tab').nth(1).click();
  await drawer.getByTestId('pref-widget-toggle-language').click();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(header.getByTestId('admin-widget-language')).toBeVisible();
  for (const widget of hiddenWidgets.filter(name => name !== 'language'))
    await expect(header.getByTestId(`admin-widget-${widget}`)).toHaveCount(0);
  // 默认顺序：其余内置部件（搜索、语言）、自定义部件（同步组），偏好设置最后（D-26 修订，三端一致，以 React 为准）
  const withLanguage = [
    'admin-widget-search',
    'admin-widget-language',
    'workbench-sync-group',
    'admin-widget-preferences'
  ];
  const order = await header
    .locator(withLanguage.map(testid => `[data-testid="${testid}"]`).join(','))
    .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['testid']));
  expect(order).toEqual(withLanguage);
});

test(
  '本机库已下线（ADMIN-US-267）：整页打开旧地址 /local/dashboard 落到工作台的概览，地址变为 /dashboard，没有本机库横幅，同步按钮出现、内核与同步组所在的脚本随之被请求；账号菜单没有回到本机库的入口；任何时候顶栏都没有位置标识（ADMIN-US-227 AC#2）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    // 此设备完成过工作台的首次载入；之后整页载入本机库的旧地址
    await enterWorkbench(page);
    const scripts = watchScripts(page);
    await page.goto('/local/dashboard');
    await expect(page).toHaveURL(/\/dashboard$/);
    await enterWorkbench(page);
    await expect(page.getByTestId('local-data-banner')).toHaveCount(0);
    await expect(action(page)).toBeVisible();
    await expect(page.getByTestId('shell-location')).toHaveCount(0);
    expect(scripts.urls().length, '本次载入请求过脚本').toBeGreaterThan(0);
    for (const marker of ['workbench-sync-group', 'syncRound'])
      expect((await scripts.containing(marker)).length, `含 ${marker} 的脚本`).toBeGreaterThan(0);

    // 账号菜单里没有去本机库的入口：同步组一直在
    await accountMenu(page).click();
    await expect(page.getByTestId('account-device-data')).toBeVisible();
    await expect(page.getByTestId('account-local-data')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(group(page)).toBeVisible();
    await expect(page.getByTestId('shell-location')).toHaveCount(0);
  }
);

test(
  '停用情形（会话已过期）：离线期间会话到期，状态标识写「会话已过期」，同步按钮保留在原位、停用并只读出「会话已过期」与下一步（同时离线也不并列读出），回车与点击都不打开推送弹窗、轮次不变（ADMIN-US-227 AC#4 浏览器层）',
  bilingual,
  async ({ page }) => {
    const commands = commandLog(page);
    await editorWithOneEdit(page);
    const round = await group(page).getAttribute('data-sync-round');
    // 把页面的时钟拨到会话到期之后，随即断网：内核在断网这一刻重算现场（会话过期只在离线时判定）
    await page.clock.setFixedTime(Date.now() + 3 * 24 * 3600 * 1000);
    await page.context().setOffline(true);
    await expect(status(page)).toHaveText(t('会话已过期'));
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(action(page)).toHaveAccessibleDescription(new RegExp(t('会话已过期')));
    await expect(action(page)).toHaveAccessibleDescription(
      new RegExp(t('未推送的修改只存在于此设备，不会丢失；联网并重新登录后继续'))
    );
    await expect(action(page)).not.toHaveAccessibleDescription(new RegExp(t('当前离线')));
    const before = commands.length;
    const here = page.url();
    await action(page).focus();
    await expect(action(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await clickDisabled(action(page));
    await expect(pushDialog(page)).toHaveCount(0);
    expect(page.url()).toBe(here);
    expect(commands.length).toBe(before);
    await expect(group(page)).toHaveAttribute('data-sync-round', round!);
  }
);

test(
  '停用情形（离线与结果不确定并存）：上一次推送结果不确定时又断网，只读出「当前离线」，没有「先确认结果」之类的原因（D-29）；回车与点击不发请求、轮次不变（ADMIN-US-227 AC#4 浏览器层）',
  bilingual,
  async ({ page }) => {
    const commands = commandLog(page);
    await editorWithOneEdit(page);
    await failNextCommands(page, { count: 4, status: 503 });
    await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
    // 结果不确定本身不停用按钮（D-29）
    await expect(action(page)).not.toHaveAttribute('aria-disabled', 'true');
    const round = await group(page).getAttribute('data-sync-round');
    await page.context().setOffline(true);
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(action(page)).toHaveAccessibleDescription(new RegExp(t('当前离线')));
    await expect(action(page)).not.toHaveAccessibleDescription(/确认结果|confirm the result/i);
    const before = commands.length;
    const here = page.url();
    await action(page).focus();
    await page.keyboard.press('Enter');
    await clickDisabled(action(page));
    await expect(pushDialog(page)).toHaveCount(0);
    expect(page.url()).toBe(here);
    expect(commands.length).toBe(before);
    await expect(group(page)).toHaveAttribute('data-sync-round', round!);
    await page.context().setOffline(false);
  }
);

test(
  '拉取一轮：拉取失败的一轮写明原因、按钮仍为「拉取 ↓1」、待推送数不变；再点一次，进行中按钮带 aria-busy 与进度、不可再点，完成后变为「推送 ↑2」；推送成功后变为「检查更新」，轮次逐轮加一（ADMIN-US-227 AC#4 正在拉取、AC#7）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const commands = commandLog(page);
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '拉取一轮');
    await createRecord(page, '资产分类', { 分类名: '拉取前的一' });
    await createRecord(page, '资产分类', { 分类名: '拉取前的二' });
    await expect(part(page, 'sync-pushable-count')).toHaveText('2');
    await mainAdvances(page, browser, baseURL, fixture, ['主干新版本']);
    await expectPullable(page, 1);
    await expect(action(page)).toHaveAttribute('data-action', 'pull');
    const first = Number(await group(page).getAttribute('data-sync-round'));

    // 第一次拉取：这一轮期间的读取都失败，轮次结束后撤掉
    await page.route('**/rest/v1/**', route =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"boom"}' })
    );
    await action(page).click();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(first + 1), { timeout: 30_000 });
    await page.unroute('**/rest/v1/**');
    const failed = page.getByTestId('sync-result');
    await expect(failed).toHaveAttribute('data-kind', 'failure');
    await expect(failed).toHaveAttribute('role', 'alert');
    await expect(failed).toHaveAttribute('data-source', `sync-round-${first + 1}`);
    await expect(failed).toContainText(t('拉取没有完成：{v0}。可以再拉取一次', { v0: '' }).split(/[:：]/)[0]!);
    await expect(action(page)).toHaveAttribute('data-action', 'pull');
    await expect(part(page, 'sync-pullable-count')).toHaveText('1');
    await expect(part(page, 'sync-pushable-count')).toHaveText('2');

    // 第二次拉取：把读取扣住，这一轮停在进行中
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    await page.route('**/rest/v1/**', async route => {
      await held;
      await route.continue();
    });
    const before = commands.length;
    await action(page).click();
    await expect(action(page)).toHaveAttribute('aria-busy', 'true');
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(action(page).locator('.loading')).toBeVisible();
    await expect(action(page)).toHaveAccessibleDescription(new RegExp(t('正在拉取')));
    await expect(status(page)).toHaveText(t('同步中'));
    await action(page).focus();
    await page.keyboard.press('Enter');
    await clickDisabled(action(page));
    await expect(pushDialog(page)).toHaveCount(0);
    await expect(group(page)).toHaveAttribute('data-sync-round', String(first + 1));
    release();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(first + 2), { timeout: 30_000 });
    await page.unroute('**/rest/v1/**');
    await expect(action(page)).not.toHaveAttribute('aria-busy', 'true');
    const pulled = page.getByTestId('sync-result');
    await expect(pulled).toHaveAttribute('data-kind', 'success');
    await expect(pulled).toHaveAttribute('data-source', `sync-round-${first + 2}`);
    await expect(pulled).toContainText(t('已拉取 {v0} 个主干版本', { v0: 1 }));
    expect(commands.slice(before).filter(type => type === 'upload')).toEqual([]);
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    await expect(part(page, 'sync-pushable-count')).toHaveText('2');
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);

    // 推送一轮：成功不弹结果提示（只有失败与拉取带来新版本时才有），按钮变为「检查更新」，待推送徽标消失
    const pushed = await pushRound(page);
    await expect(pushed).toHaveAttribute('data-kind', 'success');
    await expect(pushed).toHaveAttribute('data-sync-round', String(first + 3));
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await expect(action(page)).toHaveAttribute('data-action', 'check');
    await expect(action(page)).toContainText(t('检查更新'));
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);

    // 新标签页的轮次号从 0 起，两页互不影响
    const tab = await secondTab(page, '/');
    await enterWorkbench(tab);
    await expect(group(tab)).toHaveAttribute('data-sync-round', '0');
    await expect(group(page)).toHaveAttribute('data-sync-round', String(first + 3));
    await tab.close();
  }
);

test(
  '同步按钮的四种状态：只有 ↓2 时是「拉取 ↓2」，点击拉取；没有任何待拉取时是「检查更新」，点击检查一次；只有 ↑3 时是「推送 ↑3」，点击打开推送弹窗；同时有 ↓2 与 ↑3 时先拉取（点击执行拉取而不是推送），拉取完成后才变为「推送 ↑3」；四种情形下同步组里都只有这一个按钮（ADMIN-US-227 AC#11）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const commands = commandLog(page);
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const oneAction = async (expected: 'pull' | 'push' | 'check') => {
      await expect(part(page, 'sync-action')).toHaveCount(1);
      await expect(group(page).locator('[data-testid="sync-pull"], [data-testid="sync-push"]')).toHaveCount(0);
      await expect(action(page)).toHaveAttribute('data-action', expected);
      await expect(action(page)).not.toHaveAttribute('aria-disabled', 'true');
    };
    const roundNow = async () => Number(await group(page).getAttribute('data-sync-round'));

    // 只有待拉取：「拉取 ↓2」，没有 ↑N；点击执行拉取
    await mainAdvances(page, browser, baseURL, fixture, ['主干一', '主干二']);
    await expectPullable(page, 2);
    await oneAction('pull');
    await expect(action(page)).toContainText(t('拉取'));
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);
    let round = await roundNow();
    await action(page).click();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await expect(page.getByTestId('sync-result')).toContainText(t('已拉取 {v0} 个主干版本', { v0: 2 }));

    // 点击空闲的同步按钮，页脚更新时间
    await oneAction('check');
    await expect(action(page)).toContainText(t('检查更新'));
    await expect(syncCheckedAt(page)).toHaveAttribute('data-checked-at', /T/);
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);
    const beforeCheck = await action(page).boundingBox();
    round = await roundNow();
    await action(page).click();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await expect(group(page)).toHaveAttribute('data-kind', 'success');
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await oneAction('check');
    expect(await action(page).boundingBox()).toEqual(beforeCheck);

    // 只有未推送：「推送 ↑3」，点击弹出推送弹窗、列出这 3 条（Esc 关掉：不发请求，轮次与 ↑3 不变，焦点回到同步按钮）
    await createTask(page, '四种状态');
    for (const name of ['一', '二', '三']) await createRecord(page, '资产分类', { 分类名: `四种状态${name}` });
    await expect(part(page, 'sync-pushable-count')).toHaveText('3');
    await oneAction('push');
    await expect(action(page)).toContainText(t('推送'));
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);
    round = await roundNow();
    const opened = commands.length;
    await openPushBox(page);
    await expect(pushDialog(page).getByTestId('my-changes-row')).toHaveCount(3);
    await page.keyboard.press('Escape');
    await expect(pushDialog(page)).toHaveCount(0);
    await expect(action(page)).toBeFocused();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(round));
    await expect(part(page, 'sync-pushable-count')).toHaveText('3');
    expect(commands.slice(opened).filter(type => type === 'upload')).toEqual([]);

    // 同时有 ↓2 与 ↑3：先拉取并一并显示 ↑3；点击执行拉取，不弹推送弹窗、不上传；拉取完成后才变为「推送 ↑3」
    await mainAdvances(page, browser, baseURL, fixture, ['主干三', '主干四']);
    await expectPullable(page, 2);
    await oneAction('pull');
    await expect(action(page)).toContainText(t('拉取'));
    await expect(part(page, 'sync-pushable-count')).toHaveText('3');
    round = await roundNow();
    const before = commands.length;
    await action(page).click();
    await expect(group(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await expect(pushDialog(page)).toHaveCount(0);
    await expect(page.getByTestId('sync-result')).toContainText(t('已拉取 {v0} 个主干版本', { v0: 2 }));
    expect(commands.slice(before).filter(type => type === 'upload')).toEqual([]);
    await oneAction('push');
    await expect(part(page, 'sync-pushable-count')).toHaveText('3');
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);
  }
);

test(
  '同步发现主干多了 1 个版本，按钮显示「拉取 ↓1」与 ↑3，列表保留原数据（ADMIN-US-227 AC#12）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const commands = commandLog(page);
    const fixture = await roleFixture(page.request, 0, 'none');
    const realtime = await holdRealtime(page);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '检查更新');
    const names = ['检查一', '检查二', '检查三'];
    for (const name of names) await createRecord(page, '资产分类', { 分类名: name });
    await expect(part(page, 'sync-pushable-count')).toHaveText('3');
    // ↓N 上次检查为 0：按钮是「推送 ↑3」
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);
    // 之后云端主干又多了 1 个版本，实时通知与周期核对都被拦下：页面还不知道
    realtime.mute({ pinWorkspaceRow: true });
    await mainAdvances(page, browser, baseURL, fixture, ['主干又多一个']);
    await expect(action(page)).toHaveAttribute('data-action', 'push');
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);
    const round = Number(await group(page).getAttribute('data-sync-round'));
    const checkedBefore = await syncCheckedAt(page).getAttribute('data-checked-at');
    const before = commands.length;
    realtime.unmute();

    const result = await checkUpdates(page);
    await expect(group(page)).toHaveAttribute('data-sync-round', String(round + 1));
    await expect(result).toHaveAttribute('data-kind', 'success');
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await expect
      .poll(async () => (await syncCheckedAt(page).getAttribute('data-checked-at')) !== checkedBefore)
      .toBe(true);
    // 只重读元数据：不上传、不下载版本
    expect(commands.slice(before).filter(type => type === 'upload' || type === 'download')).toEqual([]);
    // 随后按钮变为「拉取 ↓1」并一并显示 ↑3，列表数据与 ↑3 不变
    await expect(action(page)).toHaveAttribute('data-action', 'pull');
    await expect(action(page)).toContainText(t('拉取'));
    await expect(part(page, 'sync-pullable-count')).toHaveText('1');
    await expect(part(page, 'sync-pushable-count')).toHaveText('3');
    await expectList(page, '资产分类', 'name', names);
    await expectUnpushed(page, 3);
  }
);

test(
  '只读成员：同步按钮不出现推送态；绕过界面直接向命令入口发上传与建分支命令，被服务端以 forbidden 拒绝，编辑者已推送的分支与主干的云端头都不变，轮次不变（ADMIN-US-227 AC#8）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request);
    const { editor, viewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    await createTask(page, '编辑者已推送的分支');
    await createRecord(page, '资产分类', { 分类名: '编辑者推送的分类' });
    await pushBranch(page);
    const side = await accountContext(browser, baseURL, viewer);
    await enterWorkbench(side.page);
    await expect(action(side.page)).not.toHaveAttribute('data-action', 'push');
    await expect(part(side.page, 'sync-pushable-count')).toHaveCount(0);
    const round = await group(side.page).getAttribute('data-sync-round');
    const space = fixture.workbench;
    const current = await state(side.page, fixture, space);
    const branch = current.tasks.find(task => task.name === '编辑者已推送的分支')!;
    await expectForbidden(side.page, fixture, space, {
      type: 'upload',
      register: null,
      taskId: branch.id,
      expectedHead: branch.head,
      commits: [exchangeCommit(randomUUID(), branch.head, viewer.id, '只读成员的版本', insertCategory('越权的分类'))]
    });
    await expectForbidden(side.page, fixture, space, {
      type: 'task',
      id: `viewer-${randomUUID()}`,
      name: '只读成员的分支',
      expectedHead: current.head
    });
    const after = await state(side.page, fixture, space);
    expect(after.head).toBe(current.head);
    expect(after.tasks.find(task => task.id === branch.id)?.head).toBe(branch.head);
    await expect(action(side.page)).not.toHaveAttribute('data-action', 'push');
    await expect(group(side.page)).toHaveAttribute('data-sync-round', round!);
    await side.context.close();
  }
);

test(
  '换账号：甲退出后同步组从页面移除；乙登录进入后读不到甲的分支、↑N、轮次、最近一轮结果与需要处理，轮次从 0 起；甲在途请求的回应迟到不改乙的状态；甲再登录回来，只在此设备的分支、未推送的修改与需要处理都随退出清除（ADMIN-US-227 AC#10）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const { editor, merger } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    await createTask(page, '甲的分支');
    await createRecord(page, '资产分类', { 分类名: '甲的一' });
    await createRecord(page, '资产分类', { 分类名: '甲的二' });
    // 甲已完成过一轮（推送结果不确定：命令入口连续不可用），还有 2 项未推送、一条需要处理
    await failNextCommands(page, { count: 4, status: 503 });
    await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
    const attentionCount = page.getByTestId('space-my-changes').first().getByTestId('sync-attention-count');
    await expect(attentionCount).toHaveText('1');
    await expect(part(page, 'sync-pushable-count')).toHaveText('2');
    const round = await group(page).getAttribute('data-sync-round');
    expect(Number(round)).toBeGreaterThan(0);

    // 一条读取在途：回应由用例延后
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    let delivered = 0;
    await page.route('**/rest/v1/**', async route => {
      await held;
      await route.continue();
      delivered += 1;
    });
    await expect(part(page, 'sync-action-menu')).toHaveCount(0);
    // 只发起核对、不等轮次完成：这条用例的设计就是让这一轮保持在途（回应在退出后才放行），
    // 等轮次完成的 checkUpdates 在挂起路由下必死锁；按钮 aria-busy 即「正在核对」
    void runSyncCheck(page).catch(() => undefined);
    await expect(action(page)).toHaveAttribute('aria-busy', 'true');

    // 甲退出：同步组从页面移除；放行那条回应，它落在已退出的页面上
    await logout(page);
    await expect(group(page)).toHaveCount(0);
    release();
    await expect.poll(() => delivered).toBeGreaterThan(0);
    await page.unroute('**/rest/v1/**');

    // 乙登录并进入：看不到甲的任何同步状态，轮次从 0 起
    await login(page, merger);
    await enterWorkbench(page);
    await expect(group(page)).toHaveAttribute('data-sync-round', '0');
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);
    await expect(part(page, 'sync-pullable-count')).toHaveCount(0);
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await expect(page.getByTestId('sync-attention-link')).toHaveCount(0);
    await expect(action(page)).not.toHaveAttribute('aria-busy', 'true');
    await expect(attentionCount).toHaveCount(0);
    await expectList(page, '资产分类', 'name', []);
    expect(await branchMenuNames(page)).not.toContain('甲的分支');
    await expect(group(page)).toHaveAttribute('data-sync-round', '0');
    await logout(page);

    // 甲再登录回来：主动退出清除了甲在此设备的副本与本机记录（ADMIN-US-234）。那条分支的推送没有到达服务端、从未登记，
    // 只在此设备：分支、未推送的修改与需要处理条目都不在了，落在主干
    await login(page, await freshOtp(page.request, editor));
    await enterWorkbench(page);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    expect(await branchMenuNames(page)).not.toContain('甲的分支');
    await expect(part(page, 'sync-pushable-count')).toHaveCount(0);
    await expect(attentionCount).toHaveCount(0);
    await expectList(page, '资产分类', 'name', []);
  }
);
