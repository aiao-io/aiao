import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../src/changes.js';
import { roleFixture, type Role, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  act,
  api,
  bilingual,
  commandRoute,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  failNextCommands,
  fillField,
  login,
  loseReceipts,
  memberCommandOf,
  openPr,
  openView,
  pullRevision,
  pushRound,
  receiptRoute,
  rows,
  scope,
  secondTab,
  showSettings,
  state,
  syncGroup,
  t,
  uiLanguage,
  unsavedInput,
  whileOffline
} from '../support/index.js';
import { expectNoRetiredTerms } from '../support/terms.js';
import { chooseItem, selectTrigger } from '../support/ui-sdk.js';

/**
 * 退出工作台与接任（ADMIN-US-272）的三端用例：三个 Playwright 项目跑同一份文件，带 `@bilingual` 标签的用例在英文项目里再跑一遍
 * （AC#9），结果、文案与 testid 一致，任一端缺入口即失败。
 *
 * 入口是账号菜单里的「退出工作台」（`workbench-leave`，离线时 `data-disabled-reason="offline"`）；确认框 `leave-confirm`，后果逐行
 * `leave-confirm-effect`（`data-effect` 取 `unpushed` / `owned` / `unsent` / `tabs`），确认 `leave-confirm-submit`、取消
 * `leave-confirm-cancel`，接任者选择 `leave-successor`，只剩本人时的说明 `leave-no-successor` 与前往邀请的 `leave-invite`。
 * 退出之后是无权访问页与沿用 ADMIN-US-233 的说明条 `space-left-notice`（`data-reason="left"`）；给管理员的通知行
 * `data-notice-kind="member-left"`。夹具是 ADMIN-US-225 预置的五个角色账号（只有管理员六项俱全，合并者没有成员管理）；
 * 有成员管理、没有合并权的自定义成员由用例以管理员会话调用改权限命令临时生成。
 */

/** 账号菜单里的「退出工作台」。 */
const leaveEntry = (page: Page) => page.getByTestId('workbench-leave');
/** 退出确认框（只剩本人时是不能退出的说明）。 */
const confirmBox = (page: Page) => page.getByTestId('leave-confirm');
/** 确认框里某一类后果的那一行。 */
const effectOf = (page: Page, kind: 'unpushed' | 'owned' | 'unsent' | 'tabs') =>
  confirmBox(page).locator(`[data-testid="leave-confirm-effect"][data-effect="${kind}"]`);
/** 确认框的确认按钮。 */
const submitOf = (page: Page) => confirmBox(page).getByTestId('leave-confirm-submit');
/** 退出（或被移出）之后的无权访问页。 */
const noAccess = (page: Page) => page.locator('[data-testid="space-unavailable"][data-reason="no-access"]');
/** 无权访问页上的说明条（ADMIN-US-233 的 `space-left-notice`，主动退出时 `data-reason="left"`）。 */
const leftNotice = (page: Page) => page.getByTestId('space-left-notice');
/** 通知页上「成员离开后的遗留」通知。 */
const memberLeftNotices = (page: Page) => page.locator('[data-notice-kind="member-left"]');
/** 成员表里一名成员的那一行。 */
const memberRow = (page: Page, id: string) => page.locator(`[data-testid="member-row"][data-member-id="${id}"]`);
/** 侧栏「设置」组的四个菜单项（只对持有成员管理的成员显示）。 */
const settingsMenu = ['space-members', 'space-invite', 'space-invitations', 'space-protection'] as const;
/** 「我的修改」页需要处理区块里结果不确定的条目。 */
const uncertainItems = (page: Page) =>
  page.locator(
    '[data-testid="my-changes"] [data-testid="my-changes-attention"] [data-testid="attention-item"][data-kind="uncertain"]'
  );
/** 侧栏「我的修改」入口上的需要处理数。 */
const attentionCount = (page: Page) => page.getByTestId('space-my-changes').first().getByTestId('sync-attention-count');

/** 经账号菜单点「退出工作台」：菜单没展开时先展开（被拦下后菜单保持展开）。 */
async function chooseLeave(page: Page) {
  if (!(await leaveEntry(page).isVisible())) await accountMenu(page).click();
  await leaveEntry(page).click();
}
/** 某个元素经 `aria-describedby` 读出的原因。 */
async function describedReason(page: Page, target: Locator) {
  const id = await target.getAttribute('aria-describedby');
  return id ? page.locator(`[id="${id}"]`).textContent() : null;
}
/** 一名成员此刻的授权代次（改权限命令要带它）。 */
async function generationOf(page: Page, fixture: RoleFixture, userId: string) {
  const [row] = await rows<{ generation: number }>(
    page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${userId}&select=generation`
  );
  expect(row, `成员 ${userId}`).toBeDefined();
  return row!.generation;
}
/** 以一名持有成员管理的成员的会话改另一名成员的权限（`member` 命令，带他当前的代次；`active: false` 即移出）。 */
async function setMember(
  page: Page,
  fixture: RoleFixture,
  userId: string,
  permissions: readonly string[],
  active = true
) {
  await act(page, fixture.workbench, {
    type: 'member',
    userId,
    permissions: [...permissions],
    active,
    expectedGeneration: await generationOf(page, fixture, userId)
  });
}
/** 经只读投影读出的有效成员（标识、排好序的权限、代次）与审计总数：断言被拒的退出没有改任何东西。 */
async function ledger(page: Page, fixture: RoleFixture) {
  const members = await rows<{ user_id: string; permissions: string[]; generation: number }>(
    page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&select=user_id,permissions,generation&order=seq`
  );
  return {
    members: members.map(item => ({
      id: item.user_id,
      permissions: [...item.permissions].sort(),
      generation: item.generation
    })),
    audit: (await state(page, fixture, fixture.workbench)).audit.length
  };
}
/** 以某个会话读自己收到的「成员离开后的遗留」通知（RLS 只给收件人）。 */
const memberLeftRows = (page: Page, fixture: RoleFixture) =>
  rows<{ details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&kind=eq.member-left&select=details`
  );
/**
 * 经命令建一条名下的审核中变更请求：分支、一个新增分类的版本（平台交换记录）、变更请求并请求审核；与界面上推送、送审同一条写路径。
 * 作者名下因此多 1 条进行中的分支与 1 条进行中的变更请求。
 * @returns 变更请求（也是分支）的标识
 */
async function requestInReview(author: Page, authorId: string, fixture: RoleFixture, id: string) {
  const head = (await state(author, fixture, fixture.workbench)).head;
  await act(author, fixture.workbench, { type: 'task', id, name: id, expectedHead: head });
  await act(author, fixture.workbench, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        `commit-${id}`,
        head,
        authorId,
        id,
        diffRecords({}, { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: id } } }, () => 'assets')
      )
    ]
  });
  await act(author, fixture.workbench, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  await act(author, fixture.workbench, {
    type: 'pr_state',
    prId: id,
    status: 'review',
    expectedRevision: await pullRevision(author, fixture.workbench, id)
  });
  return id;
}
/** 在实体页打开「+ 新增」对话框、填一个字段不保存：这个标签页有未保存的输入。 */
async function unsavedForm(page: Page) {
  await entityTab(page, '资产分类');
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .click();
  await fillField(page, '分类名', '还没保存');
}
/**
 * 记下这个浏览器上下文发出的退出请求（拦截与否都记）：阶段 M 起退出是平台的 `rx_team_leave` RPC（ADMIN-US-290），没有幂等键，
 * 每个请求记一项请求地址。
 */
function leaveOperations(context: BrowserContext): () => string[] {
  const seen: string[] = [];
  context.on('request', request => {
    if (request.method() === 'POST' && memberCommandOf(request.url()) === 'leave') seen.push(request.url());
  });
  return () => [...seen];
}
/** 退出之后的无权访问页：说明条 `data-reason="left"`，写明已退出、此设备保留的未推送项数，账号仍登录，不显示工作台数据。 */
async function expectLeft(page: Page, unpushed: number) {
  await expect(noAccess(page)).toBeVisible({ timeout: 30_000 });
  await expect(leftNotice(page)).toHaveAttribute('data-reason', 'left');
  await expect(leftNotice(page)).toHaveAttribute('data-unpushed', String(unpushed));
  await expect(leftNotice(page)).toContainText(t('你已退出工作台，账号仍保持登录。'));
  if (unpushed)
    await expect(leftNotice(page)).toContainText(
      t('此设备保留并锁定了 {v0} 项未推送的修改。', { v0: String(unpushed) })
    );
  // 不显示任何工作台数据：没有分支芯片、同步组与实体表格（侧栏的导航入口是外壳的菜单，不是工作台数据）
  await expect(page.getByTestId('branch-chip')).toHaveCount(0);
  await expect(syncGroup(page)).toHaveCount(0);
  await expect(editor(page)).toHaveCount(0);
  await expect(accountMenu(page)).toBeVisible();
}

test(
  '编辑者退出（AC#1、AC#2、AC#3）：另一个标签页有未保存输入时被拦下并指出那个标签页、输入不丢；确认框写明 2 项未推送修改锁定保留（可先导出）、名下 1 条分支与 1 条变更请求不会自动处置、2 个标签页都会离开；确认后两个标签页都是「已退出」的无权访问页，副本在「此设备上的数据」里锁定、2 项；管理员不刷新看到成员表里没有他，两名管理员各收到一条成员离开的通知，审计有一条退出',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, merger, editor: leaver } = fixture.accounts;
    // 第二名管理员：合并者改为管理员
    const second = await accountContext(browser, baseURL, merger);
    const host = await accountContext(browser, baseURL, admin);
    await enterWorkbench(host.page);
    await setMember(host.page, fixture, merger.id, fixture.permissions.admin);
    await openView(host.page, '成员与权限');
    await expect(memberRow(host.page, leaver.id)).toBeVisible();
    // 乙名下：1 条已推送的分支与 1 条审核中的变更请求；此设备另有 2 项未推送修改
    await login(page, leaver);
    await enterWorkbench(page);
    await requestInReview(page, leaver.id, fixture, `owned-${randomUUID().slice(0, 8)}`);
    await createTask(page, '退出前的修改');
    for (const name of ['退出前甲', '退出前乙']) await createRecord(page, '资产分类', { 分类名: name });
    await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('2');
    // 另一个标签页的表单有未保存的输入：退出被拦下并指出那个标签页，输入不丢
    const other = await secondTab(page);
    await enterWorkbench(other);
    await unsavedForm(other);
    const path = new URL(other.url()).pathname;
    await chooseLeave(page);
    await expect(page.getByTestId('account-menu')).toContainText(
      t('标签页「{v0}」有未保存的输入：先在那里保存或取消，再退出', { v0: path }),
      { timeout: 10_000 }
    );
    await expect(confirmBox(page)).toHaveCount(0);
    await expect(other.getByRole('group', { name: t('分类名') }).locator('input')).toHaveValue('还没保存');
    // 那里取消输入之后再点一次：确认框写明全部后果
    await other.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(unsavedInput(other)).toHaveCount(0);
    await chooseLeave(page);
    await expect(confirmBox(page)).toBeVisible();
    await expect(confirmBox(page)).toContainText(
      t('退出后你不再是这个工作台的成员，账号仍保持登录；重新加入需要新的邀请。')
    );
    await expect(effectOf(page, 'unpushed')).toHaveAttribute('data-count', '2');
    await expect(effectOf(page, 'unpushed')).toContainText(
      t('此设备有 {v0} 项未推送的修改：退出后锁定保留在此设备、不会上传，也不能再导出；确认之前可以导出修改清单', {
        v0: 2
      })
    );
    await expect(effectOf(page, 'unpushed').getByTestId('unpushed-export')).toBeVisible();
    await expect(effectOf(page, 'owned')).toHaveAttribute('data-branches', '1');
    await expect(effectOf(page, 'owned')).toHaveAttribute('data-requests', '1');
    await expect(effectOf(page, 'owned')).toHaveText(
      t(
        '你名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: 1, v1: 1 }
      )
    );
    await expect(effectOf(page, 'tabs')).toHaveAttribute('data-count', '2');
    await expect(effectOf(page, 'tabs')).toHaveText(t('此浏览器有 {v0} 个标签页开着工作台，确认后都会离开', { v0: 2 }));
    await expect(effectOf(page, 'unsent')).toHaveCount(0);
    // 普通成员退出不需要接任
    await expect(confirmBox(page).getByTestId('leave-successor')).toHaveCount(0);
    await submitOf(page).click();
    // 两个标签页都显示「已退出」的无权访问页，账号仍登录
    await expectLeft(page, 2);
    await expectLeft(other, 2);
    await leftNotice(page).getByTestId('space-left-device-data').click();
    const copy = page.getByTestId('device-data').locator('[data-testid="device-data-row"][data-row-kind="workbench"]');
    await expect(copy).toHaveAttribute('data-state', 'locked');
    await expect(copy).toHaveAttribute('data-unpushed', '2');
    // 管理员不刷新：成员表里不再有乙
    await expect(memberRow(host.page, leaver.id)).toHaveCount(0, { timeout: 30_000 });
    // 审计有一条乙退出了工作台，详情不含邮箱
    const event = (await state(host.page, fixture, fixture.workbench)).audit.at(-1)!;
    expect(event).toMatchObject({ action: 'leave', actorId: leaver.id });
    expect(JSON.stringify(event.details)).not.toContain(leaver.email);
    // 两名管理员各收到一条：乙已退出、名下 1 条进行中的分支与 1 条进行中的变更请求
    await openView(host.page, '通知');
    const notice = memberLeftNotices(host.page);
    await expect(notice).toHaveCount(1, { timeout: 30_000 });
    await expect(notice).toHaveAttribute('data-branches', '1');
    await expect(notice).toHaveAttribute('data-requests', '1');
    await expect(notice).toContainText(t('{v0} 已退出工作台', { v0: leaver.email }));
    await expect(notice).toContainText(
      t(
        '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求：变更请求可以在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: 1, v1: 1 }
      )
    );
    // 第二名管理员同样在通知页上看到这一条
    await enterWorkbench(second.page);
    await openView(second.page, '通知');
    await expect(memberLeftNotices(second.page)).toHaveCount(1, { timeout: 30_000 });
    await expect(memberLeftNotices(second.page)).toContainText(t('{v0} 已退出工作台', { v0: leaver.email }));
    const received = await memberLeftRows(second.page, fixture);
    expect(received).toHaveLength(1);
    expect(received[0]!.details).toMatchObject({ userId: leaver.id, branches: 1, requests: 1 });
    await host.context.close();
    await second.context.close();
  }
);

test('名下没有进行中的分支与变更请求的只读成员退出（AC#3、AC#7）：确认框写明没有未推送的修改与名下的工作；照常退出，结果同 AC#2；管理员不收到通知，成员表与审计里可查', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const { admin, viewer } = fixture.accounts;
  await login(page, viewer);
  await enterWorkbench(page);
  await chooseLeave(page);
  await expect(effectOf(page, 'unpushed')).toHaveAttribute('data-count', '0');
  await expect(effectOf(page, 'unpushed')).toHaveText(t('此设备没有未推送的修改'));
  await expect(effectOf(page, 'owned')).toHaveText(t('你名下没有进行中的分支与变更请求'));
  await expect(confirmBox(page).getByTestId('leave-successor')).toHaveCount(0);
  await submitOf(page).click();
  await expectLeft(page, 0);
  const host = await accountContext(browser, baseURL, admin);
  await enterWorkbench(host.page);
  await openView(host.page, '成员与权限');
  await expect(memberRow(host.page, admin.id)).toBeVisible();
  await expect(memberRow(host.page, viewer.id)).toHaveCount(0);
  expect((await ledger(host.page, fixture)).members.map(member => member.id)).not.toContain(viewer.id);
  expect((await state(host.page, fixture, fixture.workbench)).audit.at(-1)).toMatchObject({
    action: 'leave',
    actorId: viewer.id
  });
  await openView(host.page, '通知');
  await expect(memberLeftNotices(host.page)).toHaveCount(0);
  expect(await memberLeftRows(host.page, fixture)).toEqual([]);
  await host.context.close();
});

test('审核者批准之后退出（AC#2）：停在变更请求页上的管理员不刷新即看到这份批准不再计数，阶段回到还差 1 人、合并停用并写明缺少有效批准', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request);
  const { admin, editor: author, reviewer } = fixture.accounts;
  // 编辑者名下一条审核中的变更请求，带当前的合并预览；审核者批准它
  const authorSide = await accountContext(browser, baseURL, author);
  const id = await requestInReview(authorSide.page, author.id, fixture, `approved-${randomUUID().slice(0, 8)}`);
  const preview = await act(authorSide.page, fixture.workbench, {
    type: 'candidate',
    prId: id,
    expectedRevision: await pullRevision(authorSide.page, fixture.workbench, id),
    resolutions: []
  });
  await login(page, reviewer);
  await enterWorkbench(page);
  await act(page, fixture.workbench, {
    type: 'review',
    prId: id,
    candidateId: preview['candidateId'],
    expectedSource: `commit-${id}`,
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  const host = await accountContext(browser, baseURL, admin);
  await openPr(host.page, `${id} · ${t('待审核')}`);
  await expect(
    host.page.getByText(t('{v0}：已满足（已有 {v1} 人）', { v0: '审核', v1: 1 }), { exact: true })
  ).toBeVisible({
    timeout: 20_000
  });
  // 审核者退出
  await chooseLeave(page);
  await expect(confirmBox(page)).toBeVisible();
  await submitOf(page).click();
  await expectLeft(page, 0);
  // 管理员不刷新：批准不再计数
  await expect(
    host.page.getByText(t('{v0}：已有 {v1} 人，还差 {v2} 人', { v0: '审核', v1: 0, v2: 1 }), { exact: true })
  ).toBeVisible({ timeout: 30_000 });
  await expect(host.page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(host.page.getByTestId('pr-merge-reason')).toHaveText(t('缺少当前合并预览的有效批准'));
  await host.context.close();
  await authorSide.context.close();
});

test('每个角色的账号菜单里都有「退出工作台」（AC#7）：有效成员即可，排在「我的角色」之下、「退出账号」之上，联网时可用', async ({
  browser,
  baseURL,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request);
  const roles: readonly Role[] = ['admin', 'merger', 'editor', 'reviewer', 'viewer'];
  for (const role of roles) {
    const { context, page } = await accountContext(browser, baseURL, fixture.accounts[role]);
    await enterWorkbench(page);
    await accountMenu(page).click();
    await expect(leaveEntry(page), role).toBeVisible();
    await expect(leaveEntry(page), role).toHaveText(t('退出工作台'));
    await expect(leaveEntry(page), role).not.toHaveAttribute('aria-disabled', 'true');
    const placement = await page.getByTestId('account-menu').evaluate(menu => {
      const leave = menu.querySelector('[data-testid="workbench-leave"]');
      const role = menu.querySelector('[data-testid="account-role"]');
      return {
        afterRole: !!role && !!leave && !!(role.compareDocumentPosition(leave) & Node.DOCUMENT_POSITION_FOLLOWING),
        next: leave?.closest('li')?.nextElementSibling?.textContent?.trim() ?? ''
      };
    });
    expect(placement, role).toEqual({ afterRole: true, next: t('退出账号') });
    await context.close();
  }
});

test('退出之前先按原幂等键核对待确认请求（AC#4）：已被接受的推送按成功处理、条目消失；服务端没有收到的推送计入未推送项数；没送达的评论写明退出后不会再发出。核对回执时断网：退出被拦下、写明先联网确认这几条，不发出退出命令', async ({
  page
}) => {
  test.slow();
  const fixture = await roleFixture(page.request);
  const { editor: leaver } = fixture.accounts;
  await login(page, leaver);
  await enterWorkbench(page);
  const requestId = await requestInReview(page, leaver.id, fixture, `comment-${randomUUID().slice(0, 8)}`);
  // 已被服务端接受、回执丢了的推送（连同自动重发共 4 次）
  await createTask(page, '已送达');
  await createRecord(page, '资产分类', { 分类名: '已送达的' });
  await loseReceipts(page.context(), 4);
  await pushRound(page);
  // 服务端没有收到的推送：请求在发出之前断开
  await createTask(page, '没送到');
  await createRecord(page, '资产分类', { 分类名: '没送到的' });
  await page.route(commandRoute, route => route.abort('internetdisconnected'));
  await pushRound(page);
  await page.unroute(commandRoute);
  // 没有送达的评论
  await openPr(page, new RegExp(`^${requestId} · `));
  await page.getByLabel(t('新评论'), { exact: true }).fill('退出前的评论');
  await page.route(commandRoute, route => route.abort('internetdisconnected'));
  await page.getByRole('button', { name: t('发表评论'), exact: true }).click();
  // 评论连同自动重发都断开之后记下待确认记录：侧栏的需要处理数到 3 再离开这一页
  await expect(attentionCount(page)).toHaveAttribute('data-count', '3', { timeout: 30_000 });
  await page.unroute(commandRoute);
  await page.getByLabel(t('新评论'), { exact: true }).fill('');
  await openView(page, '我的修改');
  await expect(uncertainItems(page)).toHaveCount(3);
  const leaves = leaveOperations(page.context());
  // 打开确认框之前先核对：已接受的那条推送按成功处理
  await chooseLeave(page);
  await expect(confirmBox(page)).toBeVisible({ timeout: 20_000 });
  await expect(effectOf(page, 'unpushed')).toHaveAttribute('data-count', '1');
  await expect(effectOf(page, 'unsent')).toHaveCount(1);
  await expect(effectOf(page, 'unsent')).toHaveText(t('{v0}没有送达：退出后不会再发出', { v0: t('评论') }));
  // 名下：经命令建的那条与「已送达」两条已登记的分支，1 条审核中的变更请求
  await expect(effectOf(page, 'owned')).toHaveAttribute('data-branches', '2');
  await expect(effectOf(page, 'owned')).toHaveAttribute('data-requests', '1');
  await confirmBox(page).getByTestId('leave-confirm-cancel').click();
  await expect(confirmBox(page)).toHaveCount(0);
  await expect(uncertainItems(page)).toHaveCount(2);
  // 核对回执时断网：拦下，写明先联网确认这 2 条的结果，不发出退出
  await page.context().route(receiptRoute, route => route.abort('internetdisconnected'));
  await chooseLeave(page);
  await expect(page.getByTestId('account-menu')).toContainText(
    t('有 {v0} 条发往云端的请求核对不出结果：先联网确认这几条的结果，再退出工作台', { v0: 2 }),
    { timeout: 20_000 }
  );
  await expect(confirmBox(page)).toHaveCount(0);
  await page.context().unroute(receiptRoute);
  expect(leaves()).toEqual([]);
  expect((await state(page, fixture, fixture.workbench)).audit.map(event => event.action)).not.toContain('leave');
});

test(
  '唯一的管理员退出必须先接任（AC#5、AC#7）：持有成员管理的自定义成员不算，不选接任者时确认停用并读出原因、点了也不发出；确认框只有接任者选择，没有归档一类的出路；选编辑者接任后他成为管理员、甲退出，他不刷新即出现「设置」组；审计依次是角色调整与退出，接任者与自定义成员都不收到成员离开的通知',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, editor: successor, reviewer: manager } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 丙：持有成员管理、没有合并权的自定义成员
    await setMember(page, fixture, manager.id, ['read', 'comment', 'manage']);
    const heir = await accountContext(browser, baseURL, successor);
    await enterWorkbench(heir.page);
    for (const key of settingsMenu) await expect(heir.page.getByTestId(key), key).toHaveCount(0);
    const custom = await accountContext(browser, baseURL, manager);
    await chooseLeave(page);
    await expect(confirmBox(page)).toBeVisible();
    await expect(confirmBox(page)).toContainText(
      t('你退出之后工作台里不再有管理员（六项权限俱全）：先选一名成员接任管理员')
    );
    await expect(confirmBox(page)).toContainText(t('接任者将成为管理员；他已有的批准会因角色调整失效'));
    await expect(effectOf(page, 'owned')).toHaveText(t('你名下没有进行中的分支与变更请求'));
    const picker = confirmBox(page).getByTestId('leave-successor');
    await expect(picker).toHaveJSProperty('value', '');
    await expect(picker.locator(`ui-select-item[value="${manager.id}"]`)).toHaveCount(1);
    await expect(picker.locator(`ui-select-item[value="${successor.id}"]`)).toHaveCount(1);
    // 只有接任者选择：没有「先恢复」「改为归档」一类的说明与入口
    const words = (await confirmBox(page).textContent()) ?? '';
    expect(words).not.toMatch(uiLanguage() === 'zh' ? /归档|恢复/ : /archiv|restor/i);
    await expectNoRetiredTerms(page, uiLanguage());
    // 不选接任者：确认停用并读出原因，点了也不发出
    const leaves = leaveOperations(page.context());
    await expect(submitOf(page)).toHaveAttribute('aria-disabled', 'true');
    expect(await describedReason(page, submitOf(page))).toBe(t('先选择接任管理员的成员'));
    await submitOf(page).dispatchEvent('click');
    await expect(confirmBox(page)).toBeVisible();
    expect(leaves()).toEqual([]);
    // 选乙接任并确认
    await chooseItem(selectTrigger(picker), successor.id);
    await expect(submitOf(page)).not.toHaveAttribute('aria-disabled', 'true');
    await submitOf(page).click();
    await expectLeft(page, 0);
    // 乙不刷新即出现「设置」组
    await showSettings(heir.page);
    for (const key of settingsMenu)
      await expect(heir.page.getByTestId(key).first(), key).toBeVisible({ timeout: 30_000 });
    const after = await state(heir.page, fixture, fixture.workbench);
    expect(after.audit.slice(-2).map(event => event.action)).toEqual(['member', 'leave']);
    expect(after.audit.at(-2)).toMatchObject({ actorId: admin.id, details: { userId: successor.id } });
    expect(after.audit.at(-1)).toMatchObject({ actorId: admin.id });
    expect((await ledger(heir.page, fixture)).members.find(member => member.id === successor.id)?.permissions).toEqual(
      [...fixture.permissions.admin].sort()
    );
    // 甲名下没有遗留：乙与丙都不收到成员离开的通知
    expect(await memberLeftRows(heir.page, fixture)).toEqual([]);
    expect(await memberLeftRows(custom.page, fixture)).toEqual([]);
    await heir.context.close();
    await custom.context.close();
  }
);

test(
  '绕过界面不先接任的退出被拒（AC#6）：唯一的管理员直接调用退出得到 409 state，成员表与审计不变；移出其余成员只剩他一人时，确认框写明没有可接任的成员、不能退出，给出前往「邀请成员」的入口，没有确认按钮；直接调用同样被拒',
  bilingual,
  async ({ page }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, merger, editor: member, reviewer, viewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const refused = async () => {
      const before = await ledger(page, fixture);
      const response = await api(page, fixture.workbench, { type: 'leave' });
      expect(response.status, JSON.stringify(response.body)).toBe(409);
      expect(response.body['error']).toBe('state');
      expect(await ledger(page, fixture)).toEqual(before);
      expect(before.members.find(item => item.id === admin.id)?.permissions).toEqual(
        [...fixture.permissions.admin].sort()
      );
    };
    await refused();
    // 移出其余四名成员：工作台里只剩甲
    for (const other of [merger, member, reviewer, viewer]) await setMember(page, fixture, other.id, [], false);
    await openView(page, '成员与权限');
    await expect(page.getByTestId('member-row')).toHaveCount(1, { timeout: 30_000 });
    await chooseLeave(page);
    const note = confirmBox(page).getByTestId('leave-no-successor');
    await expect(note).toHaveText(
      t('工作台里只剩你一名成员，没有可接任的成员，不能退出：先邀请一名成员并让他接任管理员。')
    );
    await expect(submitOf(page)).toHaveCount(0);
    await expect(confirmBox(page).getByTestId('leave-successor')).toHaveCount(0);
    const words = (await confirmBox(page).textContent()) ?? '';
    expect(words).not.toMatch(uiLanguage() === 'zh' ? /归档/ : /archiv/i);
    await refused();
    await confirmBox(page).getByTestId('leave-invite').click();
    await expect(confirmBox(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/invite(\?|$)/);
  }
);

test(
  '离线时账号菜单里的「退出工作台」保留、可聚焦但停用，data-disabled-reason="offline" 并读出需要联网；点它不打开确认框、不发请求、不留待确认的请求；恢复联网后不刷新即可用（AC#8）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const leaves = leaveOperations(page.context());
    await whileOffline(page, async () => {
      await accountMenu(page).click();
      const entry = leaveEntry(page);
      await expect(entry).toHaveAttribute('aria-disabled', 'true');
      await expect(entry).toHaveAttribute('data-disabled-reason', 'offline');
      await entry.focus();
      await expect(entry).toBeFocused();
      expect(await describedReason(page, entry)).toBe(t('需要联网才能退出工作台'));
      // 停用的入口 Playwright 不点（aria-disabled）：直接派发点击，走真实的点击处理
      await entry.dispatchEvent('click');
      await expect(confirmBox(page)).toHaveCount(0);
    });
    expect(leaves()).toEqual([]);
    await expect(leaveEntry(page)).not.toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
    await expect(attentionCount(page)).toHaveCount(0);
  }
);

test('退出的响应丢失（AC#8）：不预读回执，重读成员投影读不到自己即按已退出处理，与 AC#2 相同；请求没到服务端、仍是成员时写明结果未确认并给出「重试」，重试之后只记下一次退出', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request, 0, 'none');
  const { admin, editor: leaver, viewer } = fixture.accounts;
  // 仍是成员：命令入口连续 4 次 503（请求没到服务端），之后重试成功
  await login(page, leaver);
  await enterWorkbench(page);
  const leaves = leaveOperations(page.context());
  await chooseLeave(page);
  await expect(confirmBox(page)).toBeVisible();
  await failNextCommands(page, { count: 4, status: 503 });
  await submitOf(page).click();
  await expect(submitOf(page)).toHaveText(t('重试'), { timeout: 30_000 });
  await expect(confirmBox(page)).toContainText(t('退出的结果未确认：你仍是工作台的成员，可以重试'));
  expect((await ledger(page, fixture)).members.map(member => member.id)).toContain(leaver.id);
  await submitOf(page).click();
  await expectLeft(page, 0);
  // 平台的退出命令没有幂等键（ADMIN-US-290 阶段 M）：重试发出了不止一个退出请求（这一半的前 4 个被拦下，没到服务端）
  expect(leaves().length).toBeGreaterThan(1);
  // 已退出：请求送到服务端、响应在路上断掉；退出时不预读回执
  const other = await accountContext(browser, baseURL, viewer);
  await enterWorkbench(other.page);
  await chooseLeave(other.page);
  await expect(confirmBox(other.page)).toBeVisible();
  const receipts: string[] = [];
  other.page.on('request', request => {
    if (receiptRoute.test(request.url())) receipts.push(request.url());
  });
  const otherLeaves = leaveOperations(other.context);
  // 丢掉的应答数与客户端自动重发的次数相同（命令入口的重试策略，共 4 次）：每一次都送到了服务端，应答都在路上断掉
  const lost = 4;
  await loseReceipts(other.context, lost);
  await submitOf(other.page).click();
  await expectLeft(other.page, 0);
  expect(receipts).toEqual([]);
  // 第一次已经退出（撤权的广播先把页面带到无权访问页），客户端仍按没有收到应答重发到用完：这些重复的退出请求都到了服务端，
  // 「不重复执行」由状态守着，审计里两人各恰好一条退出
  await expect.poll(() => otherLeaves().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(lost);
  await other.context.close();
  const host = await accountContext(browser, baseURL, admin);
  await enterWorkbench(host.page);
  const audit = (await state(host.page, fixture, fixture.workbench)).audit;
  expect(audit.filter(event => event.action === 'leave' && event.actorId === viewer.id)).toHaveLength(1);
  expect(audit.filter(event => event.action === 'leave' && event.actorId === leaver.id)).toHaveLength(1);
  await host.context.close();
});
