import { expect, test, type Page } from '@playwright/test';
import { deliveredSpaceRoutes, encodeSpaceId, workbenchHome } from '../../src/client/space-directory.js';
import { roleFixture } from '../fixtures.js';
import {
  accountMenu,
  act,
  bilingual,
  branchChip,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  expectForbidden,
  expectInviteState,
  expectList,
  expectUnpushed,
  firstOpenOnNewDevice,
  freshOtp,
  login,
  openPushBox,
  openView,
  pushBoxAction,
  pushBranch,
  pushDialog,
  rows,
  scope,
  secondTab,
  showSettings,
  submitLogin,
  syncAction,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 进入共享工作台、路由与上下文恢复（ADMIN-US-237，D-25 改写）的三端用例：三个 Playwright 项目跑同一份文件（AC#11）。
 */

/** 路由清单里页面已交付、有菜单项的段，按菜单顺序。 */
const menuKeys = deliveredSpaceRoutes.flatMap(route => (route.menu ? [route.menu.key] : []));
/** 「设置」组的菜单项（成员与权限、邀请成员、邀请记录、主干保护）：只对持有 manage 的成员显示。 */
const settingsKeys = deliveredSpaceRoutes.flatMap(route => (route.menu?.group === 'settings' ? [route.menu.key] : []));
/** 没有 manage 的成员看到的菜单项。 */
const memberMenuKeys = menuKeys.filter(key => !settingsKeys.includes(key));
/** 工作台的首页：站点根落到概览（ADMIN-US-247 AC#10）。 */
const homePage = new RegExp(`${workbenchHome}$`);

/** 侧栏里工作台菜单项的标识，按出现顺序。 */
function sidebarKeys(page: Page) {
  return page
    .locator('[data-testid^="space-"]')
    .evaluateAll(
      (nodes, keys) => nodes.map(node => (node as HTMLElement).dataset['testid']!).filter(id => keys.includes(id)),
      menuKeys
    );
}

/**
 * 等侧栏的工作台菜单与 `keys` 逐项相同（菜单随授权快照出现成员页：等工作台库打开、权限读到）。三端模板的侧栏都分两层：主菜单
 * 不含搜索（搜索经顶栏的搜索入口与命令面板）与设置组，设置组在侧栏底部「设置」打开的设置导航里；两层按顺序拼起来比对，比完回到主菜单。
 * 设置组整组被过滤（没有 manage）时侧栏底部没有「设置」（2026-12-10 评审修复），只比主菜单。
 */
async function expectSidebarKeys(page: Page, keys: readonly string[]) {
  const main = keys.filter(key => key !== 'space-search' && !settingsKeys.includes(key));
  const settings = keys.filter(key => settingsKeys.includes(key));
  await expect.poll(() => sidebarKeys(page)).toEqual(main);
  await expect(page.getByTestId('admin-sidebar').getByTestId('admin-widget-search')).toHaveCount(0);
  await expect(page.getByTestId('admin-widget-search')).toBeVisible();
  if (!settings.length) {
    await expect(page.getByTestId('workbench-settings')).toHaveCount(0);
    return;
  }
  await showSettings(page);
  await expect.poll(() => sidebarKeys(page)).toEqual(settings);
  await page.getByTestId('workbench-settings-back').click();
  await expect.poll(() => sidebarKeys(page)).toEqual(main);
}

test(
  '登录后直接进入工作台的首页，地址里没有工作台标识；顶栏没有空间切换器与位置标识，账号菜单里没有空间清单；旧地址 /s 也到首页（AC#1）',
  bilingual,
  async ({ page, browser }) => {
    const fixture = await roleFixture(page.request);
    for (const account of [fixture.accounts.admin, fixture.accounts.viewer]) {
      const context = account === fixture.accounts.admin ? null : await browser.newContext();
      const tab = context ? await context.newPage() : page;
      await login(tab, account);
      await enterWorkbench(tab);
      await expect(tab).toHaveURL(homePage);
      expect(new URL(tab.url()).pathname).not.toContain(encodeSpaceId(fixture.workbench));
      await expect(tab.getByTestId('shell-location')).toHaveCount(0);
      await expect(tab.getByTestId('space-switcher')).toHaveCount(0);
      await accountMenu(tab).click();
      await expect(tab.getByTestId('account-menu')).not.toContainText(fixture.workbench.name);
      await expect(tab.getByTestId('account-menu')).not.toContainText(t('接受邀请'));
      await tab.keyboard.press('Escape');
      await tab.goto('/s');
      await expect(tab).toHaveURL(homePage);
      await context?.close();
    }
  }
);

test(
  '侧栏是工作台的菜单、与路由清单逐项相同，成员页只在管理员的侧栏出现；协作页原有的团队切换与分区页签不再出现（AC#2、AC#11）',
  bilingual,
  async ({ page, browser }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await expectSidebarKeys(page, menuKeys);
    // 实体组就是注册清单（ADMIN-US-246）：资产三个、planning 两个与商品一个（ADMIN-US-282）
    await expect(page.getByTestId('space-entity-nav-link')).toHaveCount(6);
    await expect(page.locator('.collaboration [role="tablist"]')).toHaveCount(0);
    // 只读成员：没有成员页的菜单项
    const viewerContext = await browser.newContext();
    const viewer = await viewerContext.newPage();
    await login(viewer, fixture.accounts.viewer);
    await enterWorkbench(viewer);
    await expectSidebarKeys(viewer, memberMenuKeys);
    await viewerContext.close();
  }
);

test(
  '刷新与新标签页回到同一条变更请求与同一条分支，不需要重新选择；另一名成员打开同一地址看到同一条变更请求（AC#4）',
  bilingual,
  async ({ page, browser }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '恢复位置');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    await expect(page).toHaveURL(/\/pull\/[^/]+$/);
    const address = new URL(page.url()).pathname;
    await openView(page, '分支');
    await createRecord(page, '资产分类', { 分类名: '仅本机的分类' });
    await page.goto(address);
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`${address}$`));
    await expect(page.getByRole('heading', { name: '恢复位置', exact: true })).toBeVisible();
    await expect(page.getByTestId('branch-chip')).toContainText(t('分支：{v0}', { v0: '恢复位置' }));
    // 未推送的修改都在：芯片上的未推送数仍是 1，分支上的列表里也有这条记录
    await expectUnpushed(page, 1);
    const tab = await secondTab(page);
    await expect(tab).toHaveURL(new RegExp(`${address}$`));
    await expect(tab.getByRole('heading', { name: '恢复位置', exact: true })).toBeVisible();
    await expect(tab.getByTestId('branch-chip')).toContainText(t('分支：{v0}', { v0: '恢复位置' }));
    await expectUnpushed(tab, 1);
    await tab.close();
    await openView(page, '分支');
    await expectList(page, '资产分类', 'name', ['已推送的', '仅本机的分类']);
    const reviewerContext = await browser.newContext();
    const reviewer = await reviewerContext.newPage();
    await login(reviewer, fixture.accounts.reviewer, address);
    await expect(reviewer).toHaveURL(new RegExp(`${address}$`));
    // 另一名成员在这台设备上第一次进入工作台：先载入主干
    await expect(reviewer.getByRole('heading', { name: '恢复位置', exact: true })).toBeVisible(firstOpenOnNewDevice);
    // 看不到我未推送的修改：页面上没有这条记录，分支芯片没有未推送数
    await expect(reviewer.locator('body')).not.toContainText('仅本机的分类');
    await expectUnpushed(reviewer, 0);
    await reviewerContext.close();
  }
);

test(
  '旧地址：/collaboration、/s 到首页，/s/〈原空间标识〉/pulls 与 /s/〈原空间标识〉/pull/〈标识〉 到工作台的同名页面；新邀请链接是站点根加邀请片段（AC#6）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const old = encodeSpaceId(fixture.workbench);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '旧地址');
    await createRecord(page, '资产分类', { 分类名: '旧地址的' });
    await pushBranch(page);
    await createPr(page);
    const change = new URL(page.url()).pathname;
    expect(change).toMatch(/^\/pull\/[^/]+$/);
    for (const legacy of ['/collaboration', '/s']) {
      await page.goto(legacy);
      await expect(page).toHaveURL(homePage);
    }
    await page.goto(`/s/${old}/pulls`);
    await expect(page).toHaveURL(/\/pulls$/);
    await page.goto(`/s/${old}${change}?view=x`);
    await expect(page).toHaveURL(new RegExp(`${change}\\?view=x$`));
    await expect(page.getByRole('heading', { name: '旧地址', exact: true })).toBeVisible();
    // 侧栏与账号菜单里不再有「团队协作」入口
    await expect(page.getByTestId('admin-sidebar')).not.toContainText(/团队协作|team collaboration/i);
    await accountMenu(page).click();
    await expect(page.getByTestId('account-menu')).not.toContainText(/团队协作|team collaboration/i);
    await page.keyboard.press('Escape');
    // 管理员新建的邀请链接：站点根加邀请片段，地址里没有工作台标识
    const admin = await (await page.context().browser())!.newContext();
    const adminPage = await admin.newPage();
    await login(adminPage, fixture.accounts.admin);
    await enterWorkbench(adminPage);
    await openView(adminPage, '邀请成员');
    await adminPage.getByLabel(t('邀请邮箱'), { exact: true }).fill(`new-${crypto.randomUUID()}@example.test`);
    await adminPage.getByRole('button', { name: t('创建邀请链接'), exact: true }).click();
    const link = adminPage.getByLabel(t('邀请链接（发送给目标邮箱用户）'), { exact: true });
    await expect(link).toHaveValue(/^https?:\/\/[^/]+\/#join=/);
    expect(await link.inputValue()).not.toContain(old);
    await admin.close();
  }
);

test(
  '旧地址 /s/… 重定向替换历史（AC#6）：从 /dashboard 出发访问 /s/〈原空间标识〉/pull/〈标识〉 落定 /pull/〈标识〉，goBack() 回到 /dashboard 而不是旧地址',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const old = encodeSpaceId(fixture.workbench);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '重定向历史');
    await createRecord(page, '资产分类', { 分类名: '重定向历史的' });
    await pushBranch(page);
    await createPr(page);
    const change = new URL(page.url()).pathname;
    expect(change).toMatch(/^\/pull\/[^/]+$/);
    // 从概览出发访问旧地址，落定到工作台的变更请求页
    await page.goto(workbenchHome);
    await expect(page).toHaveURL(homePage);
    await page.goto(`/s/${old}${change}`);
    await expect(page).toHaveURL(new RegExp(`${change}$`));
    await expect(page.getByRole('heading', { name: '重定向历史', exact: true })).toBeVisible();
    // 重定向替换而不是压栈：goBack 回到出发的概览，不是旧地址
    await page.goBack();
    await expect(page).toHaveURL(homePage);
  }
);

test(
  '不是成员：首页、/pulls 与旧地址都到「还不是成员」页，不显示工作台数据；带邀请的旧链接带出邀请、接受后进入工作台；登录不会成为管理员（AC#6、AC#7）',
  bilingual,
  async ({ page, browser }) => {
    const fixture = await roleFixture(page.request, 2);
    const space = fixture.workbench;
    const [stranger, invited] = fixture.extra;
    await login(page, stranger);
    for (const target of ['/', '/pulls', '/collaboration', '/s', `/s/${encodeSpaceId(space)}/pulls`]) {
      await page.goto(target);
      await expect(page.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'not-member');
      await expect(page.locator('body')).not.toContainText(space.name);
    }
    await expect(page.getByTestId('workbench-sync-group')).toHaveCount(0);
    // 绕过界面：读不到任何行，命令被服务端拒绝
    const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
    expect(await rows(page, stack, `admin_members?${scope(space)}&select=user_id`)).toEqual([]);
    expect(await rows(page, stack, `admin_workspaces?${scope(space)}&select=head`)).toEqual([]);
    await expectForbidden(page, stack, space, {
      type: 'task',
      id: 'stranger-task',
      name: 'stranger',
      expectedHead: 'unknown',
      operationId: crypto.randomUUID()
    });
    // 管理员给第二个账号发邀请；受邀人从旧链接 /collaboration#join=… 打开，落到「还不是成员」页并带出邀请的落地卡片
    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await login(admin, fixture.accounts.admin);
    await enterWorkbench(admin);
    const token = crypto.randomUUID();
    const id = crypto.randomUUID();
    await act(admin, space, {
      type: 'invite',
      id,
      email: invited.email,
      permissions: ['read'],
      tokenHash: token,
      expiresAt: Date.now() + 3600000,
      expectedVersion: 0
    });
    await adminContext.close();
    const invitedContext = await browser.newContext();
    const guest = await invitedContext.newPage();
    const ticket = encodeURIComponent(JSON.stringify({ teamId: space.teamId, appId: space.appId, id, token }));
    await login(guest, invited, `/collaboration#join=${ticket}`);
    await expect(guest.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'not-member');
    // 页面地址带着邀请：落地卡片自动显示，点「加入」进入工作台（ADMIN-US-245）
    await expectInviteState(guest, 'joinable');
    await guest.getByTestId('invite-join').click();
    await enterWorkbench(guest);
    await expect(guest).toHaveURL(homePage);
    // 受邀为只读与评论：不是管理员，侧栏没有成员页
    await expectSidebarKeys(guest, memberMenuKeys);
    await invitedContext.close();
  }
);

test(
  '曾是成员、此设备留有锁定的副本：首页与 /pulls 都到无权访问页，不显示要求重新登录的锁定页，也不显示工作台数据（AC#7）',
  bilingual,
  async ({ page, browser }) => {
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    // 管理员把只读成员移出工作台
    const adminContext = await browser.newContext();
    const admin = await adminContext.newPage();
    await login(admin, fixture.accounts.admin);
    await enterWorkbench(admin);
    const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
    const [membership] = await rows<{ generation: number }>(
      admin,
      stack,
      `admin_members?${scope(space)}&user_id=eq.${fixture.accounts.viewer.id}&select=generation`
    );
    await act(admin, space, {
      type: 'member',
      userId: fixture.accounts.viewer.id,
      permissions: [],
      active: false,
      expectedGeneration: membership!.generation
    });
    await adminContext.close();
    for (const target of ['/', '/pulls']) {
      await page.goto(target);
      await expect(page.getByTestId('space-unavailable')).toHaveAttribute(
        'data-reason',
        'no-access',
        firstOpenOnNewDevice
      );
      await expect(page.locator('body')).not.toContainText(space.name);
      await expect(page.getByTestId('space-unavailable-sign-in')).toHaveCount(0);
    }
  }
);

test(
  '本机数据已下线（ADMIN-US-267）：账号菜单没有「本机数据（未同步）」，侧栏没有指向 /local 的链接；/local 与 /local 下的概览、实体页和搜索落到工作台的同名页面，地址变为工作台地址，有同步组、没有本机数据横幅；/dashboard 与 /search 不再转到 /local（原 AC#12、AC#10 的在线部分）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await accountMenu(page).click();
    await expect(page.getByTestId('account-device-data')).toBeVisible();
    await expect(page.getByTestId('account-local-data')).toHaveCount(0);
    await expect(page.getByTestId('account-menu')).not.toContainText(t('本机数据（未同步）'));
    await page.keyboard.press('Escape');
    await expect(page.locator('aside a[href^="/local"]')).toHaveCount(0);
    const landings: [string, string][] = [
      ['/local', workbenchHome],
      ['/local/dashboard', '/dashboard'],
      ['/local/entities/assets/Asset', '/entities/assets/Asset'],
      ['/local/search', '/search']
    ];
    for (const [retired, landing] of landings) {
      await page.goto(`${retired}?q=1`);
      await expect(page).toHaveURL(new RegExp(`${landing}\\?q=1$`));
      await enterWorkbench(page);
      await expect(page.getByTestId('local-data-banner')).toHaveCount(0);
    }
    // 原来的过渡重定向已撤：工作台的概览与搜索就在原地址
    for (const path of ['/dashboard', '/search']) {
      await page.goto(`${path}?q=1`);
      await expect(page).toHaveURL(new RegExp(`${path}\\?q=1$`));
    }
  }
);

test(
  '推送在途时继续留在工作台（本机数据已下线，ADMIN-US-267 删去往返本机数据）：账号菜单没有本机数据入口；期间请求的回执与新通知到达，2 条未推送的修改都在，那条请求按原请求确认结果、不重复生效，新通知可见；另一个标签页始终停在工作台（AC#3）',
  bilingual,
  async ({ page, browser }) => {
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 一条已送审的分支：另一名成员评论它时，我收到通知
    await createTask(page, '收通知的分支');
    await createRecord(page, '资产分类', { 分类名: '送审的分类' });
    await pushBranch(page);
    await createPr(page);
    const prId = new URL(page.url()).pathname.split('/').at(-1)!;
    // 往返的分支：先存 1 条并发出推送，推送在途时再存 2 条
    await createTask(page, '往返的分支');
    await createRecord(page, '资产分类', { 分类名: '在途的分类' });
    const workbenchAddress = page.url();
    const other = await secondTab(page);
    await enterWorkbench(other);
    const commitsBefore = (await rows(page, stack, `admin_commits?${scope(space)}&select=id`)).length;
    const sent: string[] = [];
    page.on('request', request => {
      if (request.method() !== 'POST' || !request.url().includes('/commands')) return;
      const body = request.postDataJSON() as { type?: string; operationId?: string } | null;
      if (body?.type === 'upload') sent.push(body.operationId ?? '');
    });
    let release: () => void = () => undefined;
    const released = new Promise<void>(resolve => (release = resolve));
    await page.route('**/collaboration-api/workspaces/*/*/commands', async route => {
      const body = route.request().postDataJSON() as { type?: string } | null;
      if (body?.type === 'upload') await released;
      await route.continue();
    });
    // 在推送弹窗里点推送：弹窗随即关闭，推送在途时接着在原页面上保存
    await openPushBox(page);
    await pushBoxAction(page).click();
    await expect(pushDialog(page)).toHaveCount(0);
    await expect(syncAction(page)).toHaveAttribute('aria-busy', 'true');
    await createRecord(page, '资产分类', { 分类名: '工作台里的甲' });
    await createRecord(page, '资产分类', { 分类名: '工作台里的乙' });
    // 本机数据已下线：账号菜单里没有离开工作台去本机数据的入口，留在工作台
    await accountMenu(page).click();
    await expect(page.getByTestId('account-local-data')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // 期间：那条请求的回执到达，另一名成员在我的变更请求里留言，我收到通知
    const landed = page.waitForResponse(
      response =>
        response.request().method() === 'POST' &&
        response.url().includes('/commands') &&
        (response.request().postDataJSON() as { type?: string }).type === 'upload'
    );
    const round = Number(await syncGroup(page).getAttribute('data-sync-round'));
    release();
    await landed;
    const reviewerContext = await browser.newContext();
    const reviewer = await reviewerContext.newPage();
    await login(reviewer, fixture.accounts.reviewer);
    await enterWorkbench(reviewer);
    await act(reviewer, space, {
      type: 'thread',
      id: crypto.randomUUID(),
      prId,
      candidateId: null,
      recordId: null,
      field: null,
      body: '本机数据期间来的评论',
      required: false,
      mentions: []
    });
    await reviewerContext.close();
    // 分支还是这一条，推送在途时存的 2 条都在；那条请求按原请求确认结果
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '往返的分支' }));
    // 那条请求的结果按原请求确认：推送成功，没有留下结果不确定的待确认请求
    // （静默成功改造后推送成功不渲染 sync-result，结果看同步组自身）
    await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
    await expect(syncGroup(page).getByTestId('sync-attention-link')).toHaveCount(0);
    await openView(page, '分支');
    await expectUnpushed(page, 2);
    await expectList(page, '资产分类', 'name', ['在途的分类', '工作台里的甲', '工作台里的乙']);
    // 不重复生效：只发出过一次上传（同一个幂等键），云端只多 1 个版本
    expect(new Set(sent).size).toBe(1);
    expect((await rows(page, stack, `admin_commits?${scope(space)}&select=id`)).length).toBe(commitsBefore + 1);
    // 新通知可见：评论的通知经实时信号或每 10 秒一次的核对到达本页，与上面等同步轮次一样等足 30 秒
    await openView(page, '通知');
    await expect(page.getByRole('heading', { name: t('通知（{v0} 条未读）', { v0: 1 }) })).toBeVisible({
      timeout: 30_000
    });
    // 另一个标签页始终停在工作台
    await expect(other).toHaveURL(workbenchAddress);
    await expect(syncGroup(other)).toBeVisible();
  }
);

test(
  '浏览器没有任何会话：依次打开实体页、变更请求页与订单页，都进入登录页、地址里带着原地址，登录后回到原地址（ADMIN-US-283 AC#9：管理端的登录门没有因为用户端开任何例外）',
  bilingual,
  async ({ browser, baseURL, request }) => {
    test.setTimeout(150_000);
    const fixture = await roleFixture(request);
    const account = fixture.accounts.admin;
    for (const path of ['/entities/assets/AssetCategory', '/pulls', '/orders']) {
      // 每个地址一个新的浏览器上下文：没有任何会话与本机记录
      const context = await browser.newContext({ baseURL });
      const page = await context.newPage();
      await page.goto(path);
      // 登录页的地址带着原地址：比对解码之后的 redirect 参数（Vue Router 的查询串不转义 /，React 与 Angular 转义成 %2F，都是同一个地址）
      await expect
        .poll(() => {
          const url = new URL(page.url());
          return [url.pathname, url.searchParams.get('redirect')];
        }, path)
        .toEqual(['/login', path]);
      await expect(page.getByLabel(t('验证码'), { exact: true })).toBeVisible();
      await expect(page.getByTestId('space-entities')).toHaveCount(0);
      await submitLogin(page, await freshOtp(request, account));
      await expect.poll(() => new URL(page.url()).pathname, firstOpenOnNewDevice).toBe(path);
      await expect(accountMenu(page)).toContainText(account.email, { timeout: 15_000 });
      await expect(page.getByLabel(t('验证码'), { exact: true })).toHaveCount(0);
      await context.close();
    }
  }
);
