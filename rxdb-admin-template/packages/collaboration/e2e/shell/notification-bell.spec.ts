import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  bilingual,
  createTask,
  enterWorkbench,
  exchangeCommit,
  insertCategory,
  login,
  notificationBell,
  notificationPanel,
  openBranch,
  openPr,
  openView,
  presence,
  presenceOf,
  pushedElsewhere,
  rows,
  scope,
  state,
  t
} from '../support/index.js';

/**
 * 变更请求收件箱、顶栏通知铃铛与在线成员（ADMIN-US-265）与在线位置带所在分支（ADMIN-US-254 AC#2）的浏览器用例：按 D-30 本轮只在 React 的
 * 中文与英文两个项目上验收，用例本身不分端。铃铛 `shell-notifications`（`data-unread`）、面板 `notification-panel`、行 `notification-row`
 * （`data-notice-kind`、`data-unread`）、无权跳转时展开的详情 `notification-detail`、筛选 `notification-filter`（`data-filter`）、待我审核的行
 * `notification-review-row`（`data-pr-id`）；变更请求列表的分组 `change-request-group`（`data-group`、`data-count`）；在线成员 `presence`
 * （每行 `data-user-id`，显示出所在分支时带 `data-branch-id`）。别人的命令经命令入口发出（与界面上的同一条命令）。
 */

/** 别人的命令经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
/** 经命令入口送审的一条变更请求。 */
interface Request {
  readonly id: string;
  readonly title: string;
  readonly candidateId: string;
  readonly source: string;
}
/** 在此刻的主干上建分支、推送一个版本再送审（一步送审，ADMIN-US-262）。 */
async function submitted(page: Page, fixture: RoleFixture, authorId: string, title: string): Promise<Request> {
  const space = fixture.workbench;
  const id = `cr-${randomUUID()}`;
  const { head } = await state(page, fixture, space);
  const source = `commit-${id}`;
  await act(page, space, { type: 'task', id, name: title, expectedHead: head });
  await act(page, space, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [exchangeCommit(source, head, authorId, title, insertCategory(`${title}-${id.slice(3, 11)}`))]
  });
  const result = await act(page, space, {
    type: 'submit',
    id,
    taskId: id,
    title,
    description: '',
    expectedSource: source
  });
  return { id, title, candidateId: String(result['candidateId']), source };
}
/** 某个分组按钮。 */
const group = (page: Page, key: 'review' | 'mine' | 'all') =>
  page.locator(`[data-testid="change-request-group"][data-group="${key}"]`);
/** 面板里某个筛选。 */
const filter = (page: Page, key: 'all' | 'unread' | 'review') =>
  notificationPanel(page).locator(`[data-testid="notification-filter"][data-filter="${key}"]`);
const noticeRows = (page: Page) => notificationPanel(page).getByTestId('notification-row');

test(
  '铃铛：徽标是未读数、「未读」筛选的行数与它相等；点角色变更在面板里展开调整人与原新角色、地址不变；点被提及到达那条变更请求并定位到那条讨论，刷新后仍在；只用键盘可以展开与收起；侧栏没有「通知」，旧地址转到变更请求页（ADMIN-US-265 AC#1，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    // 甲送审两条：审核者各收到一条被请求审核
    const first = await submitted(jia.page, fixture, editor.id, '铃铛的第一条');
    await submitted(jia.page, fixture, editor.id, '铃铛的第二条');
    // 管理员在第一条上发起讨论并提及审核者
    const threadId = randomUUID();
    await act(page, space, {
      type: 'thread',
      id: threadId,
      prId: first.id,
      candidateId: null,
      recordId: null,
      field: null,
      body: '请看一下这条',
      required: false,
      mentions: [reviewer.id]
    });
    // 管理员把审核者改为合并者：审核者收到角色变更
    const [membership] = await rows<{ generation: number }>(
      page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${reviewer.id}&select=generation`
    );
    await act(page, space, {
      type: 'member',
      userId: reviewer.id,
      permissions: fixture.permissions.merger,
      active: true,
      expectedGeneration: membership!.generation
    });

    const yi = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(yi.page);
    const bell = notificationBell(yi.page);
    await expect(bell).toHaveAttribute('data-unread', '4', live);
    // 侧栏没有「通知」项；铃铛在顶栏
    await expect(yi.page.getByTestId('space-notifications')).toHaveCount(0);
    // 只用键盘展开：焦点放到铃铛、回车；面板里新的在上
    await bell.focus();
    await yi.page.keyboard.press('Enter');
    await expect(notificationPanel(yi.page)).toBeVisible();
    await expect(noticeRows(yi.page).first()).toHaveAttribute('data-notice-kind', 'role-changed');
    await filter(yi.page, 'unread').click();
    await expect(noticeRows(yi.page)).toHaveCount(4);
    await expect(filter(yi.page, 'unread')).toHaveAttribute('aria-pressed', 'true');
    // Esc 收起，焦点回到铃铛
    await yi.page.keyboard.press('Escape');
    await expect(notificationPanel(yi.page)).toHaveCount(0);
    await expect(bell).toBeFocused();
    await bell.click();
    // 筛选在收起之间保留：回到「全部」，标为已读之后这一行与它的详情仍在
    await filter(yi.page, 'all').click();
    // 点角色变更：在面板里展开详情，地址不变，不出现无权访问页
    const before = yi.page.url();
    await notificationPanel(yi.page).locator('[data-notice-kind="role-changed"]').click();
    const detail = notificationPanel(yi.page).getByTestId('notification-detail');
    await expect(detail).toContainText(admin.email.toLowerCase());
    await expect(detail).toContainText(t('审核者'));
    await expect(detail).toContainText(t('合并者'));
    expect(yi.page.url()).toBe(before);
    await expect(bell).toHaveAttribute('data-unread', '3', live);
    // 点被提及：到达那条变更请求，地址带讨论标识，落在那条讨论上
    await notificationPanel(yi.page).locator('[data-notice-kind="mentioned"]').click();
    await expect(yi.page).toHaveURL(new RegExp(`/pull/${first.id}\\?thread=${threadId}$`));
    await expect(bell).toHaveAttribute('data-unread', '2', live);
    const landed = yi.page.locator(`#thread-${threadId}`);
    await expect(landed).toBeInViewport(live);
    // 刷新后仍定位在同一处
    await yi.page.reload();
    await expect(yi.page.locator(`#thread-${threadId}`)).toBeInViewport(live);
    await expect(notificationBell(yi.page)).toHaveAttribute('data-unread', '2', live);
    // 旧的通知地址转到变更请求页
    await yi.page.goto('/notifications');
    await expect(yi.page).toHaveURL(/\/pulls$/);
    for (const side of [jia, yi]) await side.context.close();
  }
);

test(
  '待我审核：变更请求页分三组、分组上写条数；合并者批准一条后不刷新减一；铃铛的「待我审核」列出同样几条，点一条到达它；作者的「我发起的」列出自己的（ADMIN-US-265 AC#2，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    const first = await submitted(jia.page, fixture, editor.id, '待审的第一条');
    const second = await submitted(jia.page, fixture, editor.id, '待审的第二条');
    await openView(page, '变更请求');
    await expect(group(page, 'review')).toHaveAttribute('data-count', '2', live);
    await group(page, 'review').click();
    await expect(page.locator('ul[data-group="review"] > li')).toHaveCount(2);
    // 批准第一条：不刷新，待我审核减一
    await act(page, space, {
      type: 'review',
      prId: first.id,
      candidateId: first.candidateId,
      expectedSource: first.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    await expect(group(page, 'review')).toHaveAttribute('data-count', '1', live);
    await expect(page.locator('ul[data-group="review"] > li')).toHaveCount(1);
    await expect(page.locator('ul[data-group="review"]')).toContainText(second.title);
    // 铃铛的「待我审核」：同样一条，点开到达它
    await notificationBell(page).click();
    await filter(page, 'review').click();
    const pending = notificationPanel(page).getByTestId('notification-review-row');
    await expect(pending).toHaveCount(1);
    await expect(pending).toHaveAttribute('data-pr-id', second.id);
    await pending.click();
    await expect(page).toHaveURL(new RegExp(`/pull/${second.id}$`));
    // 作者：「我发起的」两条，「待我审核」没有
    await openView(jia.page, '变更请求');
    await expect(group(jia.page, 'mine')).toHaveAttribute('data-count', '2', live);
    await expect(group(jia.page, 'review')).toHaveAttribute('data-count', '0');
    await jia.context.close();
  }
);

test(
  '在线成员在顶栏显示人数与头像，位置实时更新，关闭页面后人数减少，断网时提示无法显示（ADMIN-US-265 AC#5、AC#7，ADMIN-US-254 AC#2，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const jia = await accountContext(browser, baseURL, editor);
    await enterWorkbench(jia.page);
    const p = await pushedElsewhere(jia.page, fixture, editor.id, '在线的分支P', insertCategory('在线的分类P'));
    const q = await pushedElsewhere(jia.page, fixture, editor.id, '在线的分支Q', insertCategory('在线的分类Q'));
    await openBranch(jia.page, '在线的分支P');
    await openView(jia.page, '分支');
    const request = await submitted(page, fixture, admin.id, '在线成员在看的');
    const yi = await accountContext(browser, baseURL, reviewer);
    await openPr(yi.page, `${request.title} · ${t('待审核')}`);
    // 丙停在一条仅在其设备的分支上：位置不带分支名（ADMIN-US-254 AC#2）
    const bing = await accountContext(browser, baseURL, fixture.accounts.merger);
    await enterWorkbench(bing.page);
    await createTask(bing.page, '丙的本机分支');

    await openView(page, '变更请求');
    const header = page.getByTestId('admin-header').locator('details[data-disclosure-key="presence"]');
    await expect(header).toHaveAttribute('data-count', '4', live);
    await header.locator('summary').click();
    await expect(presenceOf(page, editor.id)).toHaveAttribute('data-branch-id', p.taskId, live);
    await expect(presenceOf(page, editor.id)).toContainText(t('在分支「{v0}」上', { v0: '在线的分支P' }));
    await expect(presenceOf(page, reviewer.id)).toContainText(t('正在查看变更请求：{v0}', { v0: request.title }), live);
    await expect(presenceOf(page, admin.id)).toContainText(t('（你）').trim());
    await expect(presenceOf(page, fixture.accounts.merger.id)).toHaveCount(1);
    await expect(presenceOf(page, fixture.accounts.merger.id)).not.toHaveAttribute('data-branch-id', /.+/);
    await expect(presenceOf(page, fixture.accounts.merger.id)).not.toContainText('丙的本机分支');
    await bing.context.close();
    await expect(header).toHaveAttribute('data-count', '3', live);
    // 我自己排第一
    await expect(presence(page).locator('li[data-user-id]').first()).toHaveAttribute('data-user-id', admin.id);
    // 位置只是提示：甲那一行只有文字，没有切换（编辑）、推送或任何别的入口
    await expect(presenceOf(page, editor.id).locator('button, a, input, [role="menuitem"]')).toHaveCount(0);
    // 甲切到另一条已推送的分支并改名：不刷新即看到新的分支与新名称
    await openBranch(jia.page, '在线的分支Q');
    await expect(presenceOf(page, editor.id)).toHaveAttribute('data-branch-id', q.taskId, live);
    await act(jia.page, space, { type: 'rename_task', taskId: q.taskId, name: '改名后的Q', expectedRevision: 0 });
    await expect(presenceOf(page, editor.id)).toContainText(t('在分支「{v0}」上', { v0: '改名后的Q' }), live);
    // 甲关闭页面：从名单消失，人数减一
    await jia.context.close();
    await expect(presenceOf(page, editor.id)).toHaveCount(0, live);
    await expect(header).toHaveAttribute('data-count', '2', live);
    // 断网：写明离线时无法显示，不显示成 0 人在线；铃铛显示上次读到的列表并写明离线
    await page.context().setOffline(true);
    await expect(header).toHaveAttribute('data-state', 'offline', live);
    await expect(header).toContainText(t('离线时无法显示在线成员'));
    await notificationBell(page).click();
    await expect(notificationPanel(page)).toBeVisible();
    await page.context().setOffline(false);
    await yi.context.close();
  }
);
