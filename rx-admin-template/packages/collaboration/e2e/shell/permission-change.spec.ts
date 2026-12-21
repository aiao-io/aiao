import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../src/changes.js';
import type { Permission } from '../../src/model.js';
import { spaceFeatureState, type SpaceFeatureKey } from '../../src/space-features.js';
import { roleFixture, type Role, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  act,
  actionIcon,
  api,
  branchChip,
  closeBranchMenu,
  commandOf,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  expectInviteState,
  expectList,
  fillField,
  freshOtp,
  holdRealtime,
  isCommandRequest,
  issueInvitation,
  login,
  mergeToMain,
  openBranchMenu,
  openPr,
  openView,
  pullBranch,
  pullRevision,
  pushBranch,
  pushRound,
  rows,
  rpc,
  scope,
  secondTab,
  showSettings,
  spaceSnapshot,
  state,
  syncAction,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 权限变化的即时反馈（ADMIN-US-233 步骤一）的三端用例：三个 Playwright 项目跑同一份文件（AC#9），条目、动作与停用原因的文案和
 * testid 相同。管理员经命令入口调整成员权限（`member` 命令），被调整的页面不刷新，靠成员变化的失效通知重读授权快照。
 * 条目卡片挂在「我的修改」页的需要处理区块里（`attention-item`，`data-kind="permission"`，动作 `attention-action`）。
 */

const myChanges = (page: Page) => page.getByTestId('my-changes');
const permissionItem = (page: Page) =>
  myChanges(page).locator(
    '[data-testid="my-changes-attention"] [data-testid="attention-item"][data-kind="permission"]'
  );
const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const addButton = (page: Page) => editor(page).getByRole('button', { name: t('+ 新增'), exact: true });
/** 通知页上的角色变更通知（新的在上）。 */
const roleNotices = (page: Page) => page.locator('[data-notice-kind="role-changed"]');
/** 角色变更通知里写明调整人、原角色与新角色的那一句。 */
const roleChange = (fixture: RoleFixture, from: string, to: string) =>
  t('{v0} 把你的角色由「{v1}」改为「{v2}」', { v0: fixture.accounts.admin.email, v1: t(from), v2: t(to) });

/** 经侧栏打开「我的修改」，等清单载入完。 */
async function openMyChanges(page: Page) {
  await openView(page, '我的修改');
  await expect(myChanges(page)).toBeVisible();
  await expect(myChanges(page).locator('[data-loading]')).toHaveCount(0);
}

/** 某个元素经 `aria-describedby` 读出的原因。 */
async function describedReason(page: Page, target: ReturnType<Page['getByTestId']>) {
  const id = await target.getAttribute('aria-describedby');
  return id ? page.locator(`[id="${id}"]`).textContent() : null;
}

/** 管理员在自己的浏览器上下文里把一名成员（默认编辑者）的权限改成给定的几项（`member` 命令，带当前的成员代次）。 */
async function setEditorPermissions(
  browser: Browser,
  baseURL: string | undefined,
  fixture: RoleFixture,
  permissions: readonly Permission[],
  active = true,
  who: keyof RoleFixture['accounts'] = 'editor'
) {
  const context = await browser.newContext({ baseURL });
  const admin = await context.newPage();
  // 同一个管理员可能在一个用例里调整两次：验证码用过即失效，每次换新的
  await login(admin, await freshOtp(admin.request, fixture.accounts.admin));
  await enterWorkbench(admin);
  const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  const [membership] = await rows<{ generation: number }>(
    admin,
    stack,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts[who].id}&select=generation`
  );
  await act(admin, fixture.workbench, {
    type: 'member',
    userId: fixture.accounts[who].id,
    permissions,
    active,
    expectedGeneration: membership!.generation
  });
  await context.close();
}

/** 编辑者进入工作台（主干保护：需要审核），新建一条分支并存三条分类，都没推送。 */
async function threeUnpushed(page: Page, branch: string) {
  const fixture = await roleFixture(page.request, 0, 'review');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, branch);
  for (const name of ['降权前甲', '降权前乙', '降权前丙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('3');
  return fixture;
}

/** 实体页列表当前行的行内操作（行级键盘入口 US-546，与画布图标同一判定）：查看与删除。 */
const rowAction = (page: Page, action: 'view' | 'delete') => editor(page).getByTestId(`entity-row-${action}`);

/** 侧栏「设置」组的四个菜单项（功能权限表的四行）。 */
const settingsMenu = ['space-members', 'space-invite', 'space-invitations', 'space-protection'] as const;
/** 变更请求页里按角色显隐的入口与它们的功能键。 */
const prEntries: readonly (readonly [string, SpaceFeatureKey])[] = [
  ['pr-approve', 'review'],
  ['pr-request-changes', 'review'],
  ['pr-merge', 'merge']
];
/** 一组权限下某个功能可不可用（与界面同一个判定函数，ADMIN-US-242 的功能权限表）。 */
const allows = (held: readonly string[], key: SpaceFeatureKey) =>
  spaceFeatureState(key, { status: 'known', permissions: held }).state === 'available';

/**
 * 编辑者经命令建一条待审核、带当前合并预览的变更请求（与界面上推送、送审同一条写路径），用来观察变更请求页上的批准与合并入口。
 * @returns 变更请求的标识（也是标题）
 */
async function changeRequestByEditor(browser: Browser, baseURL: string | undefined, fixture: RoleFixture) {
  const author = await accountContext(browser, baseURL, fixture.accounts.editor);
  await enterWorkbench(author.page);
  const space = fixture.workbench;
  const [workspace] = await rows<{ head: string }>(
    author.page,
    fixture,
    `admin_workspaces?${scope(space)}&select=head`
  );
  const head = workspace!.head;
  const id = `demote-${randomUUID().slice(0, 8)}`;
  await act(author.page, space, { type: 'task', id, name: id, expectedHead: head });
  await act(author.page, space, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        `commit-${id}`,
        head,
        fixture.accounts.editor.id,
        id,
        diffRecords({}, { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: id } } }, () => 'assets')
      )
    ]
  });
  await act(author.page, space, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  await act(author.page, space, {
    type: 'pr_state',
    prId: id,
    status: 'review',
    expectedRevision: await pullRevision(author.page, space, id)
  });
  await act(author.page, space, {
    type: 'candidate',
    prId: id,
    expectedRevision: await pullRevision(author.page, space, id),
    resolutions: []
  });
  await author.context.close();
  return id;
}

/**
 * 断言当前页面的菜单、外壳、页面入口与路由的门都按角色 `role` 重算（ADMIN-US-242 的功能权限表逐项算出，不在用例里另写口径）：
 * 先不刷新地经侧栏与页面内导航核对外壳的「我的角色」、侧栏「设置」组、分支菜单的新建分支、变更请求页的批准与合并、实体页的新增；
 * 最后直达 `/protection`（整页打开），门写明当前角色，经「回到工作台」回到实体页。
 */
async function expectRoleEntries(page: Page, fixture: RoleFixture, role: Exclude<Role, 'admin'>, prId: string) {
  const held = fixture.permissions[role];
  await expect(page.getByTestId('account-role')).toHaveAttribute('data-role', role, { timeout: 30_000 });
  await showSettings(page);
  for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(allows(held, 'members') ? 1 : 0);
  const menu = await openBranchMenu(page);
  await expect(menu.getByTestId('branch-new')).toHaveCount(allows(held, 'create-branch') ? 1 : 0);
  await closeBranchMenu(page);
  await openPr(page, new RegExp(`^${prId}`));
  await expect(page.getByTestId('merge-checklist')).toBeVisible({ timeout: 20_000 });
  for (const [testid, key] of prEntries)
    await expect(page.getByTestId(testid), testid).toHaveCount(allows(held, key) ? 1 : 0);
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toHaveCount(allows(held, 'write') ? 1 : 0);
  // 路由的门：直达主干保护，内容区是无权访问页并写明当前角色（四个非管理员角色都没有 manage）
  await page.goto('/protection');
  const gate = page.getByTestId('space-unavailable');
  await expect(gate).toHaveAttribute('data-reason', 'missing-permission', { timeout: 20_000 });
  await expect(gate).toHaveAttribute('data-current-role', role);
  await expect(gate).toHaveAttribute('data-feature', 'protection');
  await gate.getByTestId('space-unavailable-home').click();
  await expect(page).toHaveURL(/\/entities(\/|$)/);
}

test('编辑者被改为只读成员：不刷新仍在同一条分支、3 项修改照常显示；新增、编辑、删除入口消失（详情以查看方式打开），实体页的只读说明写明只读成员，推送保留但停用并读出现在是只读成员；需要处理出现一条，写明新角色、3 项仍保留与恢复编辑权后即可推送，动作是导出修改清单与放弃修改（AC#1）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '降权');
  // 降权前：实体页有新增，行内有删除，详情以编辑方式打开（有保存）
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toBeVisible();
  await expect(rowAction(page, 'delete')).toHaveCount(1);
  await expect(page.getByTestId('entity-write-blocked')).toHaveCount(0);
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  await expect(async () => {
    expect(await describedReason(page, syncAction(page))).toContain(t('你在工作台是只读成员，没有编辑权'));
  }).toPass({ timeout: 30_000 });
  await expect(branchChip(page)).toContainText(t('分支：降权'));
  await expect(pushableBadge(page)).toHaveText('3');
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toHaveCount(0);
  // 编辑、删除入口也消失：行内只剩查看，详情以查看方式打开、没有保存
  await expect(rowAction(page, 'view')).toHaveCount(1);
  await expect(rowAction(page, 'delete')).toHaveCount(0);
  const view = await actionIcon(page, 'view-action', 1);
  await page.mouse.click(view.x, view.y);
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('tab', { name: t('基本信息'), exact: true })).toBeVisible();
  await expect(detail.getByRole('button', { name: t('保存'), exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
  // 实体页的只读说明（读屏可读）写明我现在是只读成员
  const readonlyNote = page.getByTestId('entity-write-blocked');
  await expect(readonlyNote).toHaveAttribute('role', 'status');
  await expect(readonlyNote).toContainText(t('只读成员'));
  await openMyChanges(page);
  await expect(myChanges(page).getByTestId('my-changes-row')).toHaveCount(3);
  const item = permissionItem(page);
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(t('只读成员'));
  await expect(item).toContainText('3');
  await expect(item).toContainText(t('恢复编辑权后即可推送'));
  await expect(item).toContainText(fixture.accounts.admin.email);
  const actions = item.getByTestId('attention-action');
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toHaveAttribute('data-action', 'export');
  await expect(actions.nth(1)).toHaveAttribute('data-action', 'discard');
  // 同一事件只进一个入口：通知列表与未读数不含这次变更
  await openView(page, '通知');
  await expect(page.getByRole('heading', { name: t('通知（{v0} 条未读）', { v0: 0 }) })).toBeVisible();
  await expect(roleNotices(page)).toHaveCount(0);
});

test('条目上点「放弃修改」：确认框列出将丢失的 3 项，确认后条目消失、↑N 归零，角色仍是只读成员；另一台设备上那条降权通知随之显示已读（AC#3）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '放弃降权前的');
  // 同一账号的另一台设备：没有未推送修改，停在通知页
  const other = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.editor));
  await enterWorkbench(other.page);
  await openView(other.page, '通知');
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  await openMyChanges(page);
  const item = permissionItem(page);
  await expect(item).toHaveCount(1, { timeout: 30_000 });
  // 那台设备上降权通知照常显示、未读
  const demoted = roleNotices(other.page).filter({ hasText: roleChange(fixture, '编辑者', '只读成员') });
  await expect(demoted).toHaveCount(1, { timeout: 30_000 });
  await expect(demoted).toContainText(t('未读'));
  await item.locator('[data-testid="attention-action"][data-action="discard"]').click();
  const dialog = page.getByTestId('attention-discard-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('attention-discard-row')).toHaveCount(3);
  await dialog.getByTestId('attention-discard-confirm').click();
  await expect(item).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveCount(0);
  // 角色仍是只读成员：页底的推送保留、读出没有编辑权（顶栏同步按钮在 ↑N 归零后换成检查更新）
  expect(await describedReason(page, myChanges(page).getByTestId('my-changes-action'))).toContain(
    t('你在工作台是只读成员，没有编辑权')
  );
  // 条目消失后那条降权通知回到列表，已标为已读（账号级）
  await openView(page, '通知');
  await expect(roleNotices(page)).toHaveCount(1);
  await expect(roleNotices(page)).toContainText(roleChange(fixture, '编辑者', '只读成员'));
  await expect(roleNotices(page)).toContainText(t('已读'));
  // 另一台设备上那条降权通知随之显示已读（已读是账号级的，C07）
  await expect(demoted).toContainText(t('已读'), { timeout: 30_000 });
  await other.context.close();
});

test('管理员把我改回编辑者：不刷新，写入口与推送恢复，条目自动消失，3 项修改仍在且可推送（AC#3）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '改回编辑者');
  // 同一账号的另一台设备：没有未推送修改，停在通知页
  const other = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.editor));
  await enterWorkbench(other.page);
  await openView(other.page, '通知');
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  await openMyChanges(page);
  await expect(permissionItem(page)).toHaveCount(1, { timeout: 30_000 });
  // 那台设备上降权通知照常显示、未读
  const demoted = roleNotices(other.page).filter({ hasText: roleChange(fixture, '编辑者', '只读成员') });
  await expect(demoted).toHaveCount(1, { timeout: 30_000 });
  await expect(demoted).toContainText(t('未读'));
  await setEditorPermissions(browser, baseURL, fixture, ['read', 'edit', 'comment']);
  await expect(permissionItem(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(pushableBadge(page)).toHaveText('3');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toBeVisible();
  // 条目消失后，另一台设备上那条降权通知随之显示已读；另收到一条改回编辑者的通知
  await expect(demoted).toContainText(t('已读'), { timeout: 30_000 });
  const restored = roleNotices(other.page).filter({ hasText: roleChange(fixture, '只读成员', '编辑者') });
  await expect(restored).toHaveCount(1);
  await expect(restored).toContainText(t('未读'));
  await other.context.close();
});

test('合并者、没有未推送修改：管理员把我改为审核者、再改回合并者；每次不刷新即按新角色重算外壳的角色、侧栏菜单、分支菜单、变更请求页的批准与合并、写入口与路由的门（口径取功能权限表），各收到一条通知写明调整人、原角色与新角色，需要处理不出现条目（AC#2）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'review');
  const prId = await changeRequestByEditor(browser, baseURL, fixture);
  await login(page, fixture.accounts.merger);
  await enterWorkbench(page);
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toBeVisible();
  await expectRoleEntries(page, fixture, 'merger', prId);
  await entityTab(page, '资产分类');
  await setEditorPermissions(browser, baseURL, fixture, fixture.permissions.reviewer as Permission[], true, 'merger');
  await expect(addButton(page)).toHaveCount(0, { timeout: 30_000 });
  // 合并者 → 审核者：写入口、新建分支与合并消失，批准仍在
  await expectRoleEntries(page, fixture, 'reviewer', prId);
  await openView(page, '通知');
  await expect(roleNotices(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(roleNotices(page).first()).toContainText(roleChange(fixture, '合并者', '审核者'));
  await setEditorPermissions(browser, baseURL, fixture, fixture.permissions.merger as Permission[], true, 'merger');
  await expect(roleNotices(page)).toHaveCount(2, { timeout: 30_000 });
  await expect(roleNotices(page).first()).toContainText(roleChange(fixture, '审核者', '合并者'));
  await openMyChanges(page);
  await expect(myChanges(page).locator('[data-testid="attention-item"]')).toHaveCount(0);
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toBeVisible();
  // 改回合并者：入口按合并者重算
  await expectRoleEntries(page, fixture, 'merger', prId);
});

test('合并者在一条分支上有 2 项未推送修改：管理员把我改为编辑者；不刷新即按编辑者重算外壳的角色、侧栏菜单、分支菜单、变更请求页的批准与合并、写入口与路由的门（口径取功能权限表），只收到一条通知，需要处理不出现条目，2 项修改不受影响、仍可推送（AC#2）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'review');
  const prId = await changeRequestByEditor(browser, baseURL, fixture);
  await login(page, fixture.accounts.merger);
  await enterWorkbench(page);
  await createTask(page, '合并者降为编辑者');
  for (const name of ['合并者甲', '合并者乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('2');
  await expectRoleEntries(page, fixture, 'merger', prId);
  await setEditorPermissions(browser, baseURL, fixture, fixture.permissions.editor as Permission[], true, 'merger');
  // 合并者 → 编辑者：写入口与新建分支仍在，批准、退回修改与合并消失
  await expectRoleEntries(page, fixture, 'editor', prId);
  await openView(page, '通知');
  await expect(roleNotices(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(roleNotices(page)).toContainText(roleChange(fixture, '合并者', '编辑者'));
  await openMyChanges(page);
  await expect(myChanges(page).locator('[data-testid="attention-item"]')).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveText('2');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
});

test('同一账号两个工作台标签页时被改为只读成员：两个都不刷新即停用写入口与推送，需要处理各只有同一条；在其中一个放弃修改后另一个随之消失（AC#7；本机数据已下线，ADMIN-US-267 之后没有停在本机数据的第三个标签页）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '三个标签页');
  const second = await secondTab(page);
  await expect(pushableBadge(second)).toHaveText('3', { timeout: 20_000 });
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  for (const tab of [page, second]) {
    await expect(async () => {
      expect(await describedReason(tab, syncAction(tab))).toContain(t('你在工作台是只读成员，没有编辑权'));
    }).toPass({ timeout: 30_000 });
    await entityTab(tab, '资产分类');
    await expect(addButton(tab)).toHaveCount(0);
    await openMyChanges(tab);
    await expect(permissionItem(tab)).toHaveCount(1);
    await expect(permissionItem(tab)).toHaveAttribute('data-id', 'permission');
  }
  await permissionItem(page).locator('[data-testid="attention-action"][data-action="discard"]').click();
  await page.getByTestId('attention-discard-dialog').getByTestId('attention-discard-confirm').click();
  await expect(permissionItem(page)).toHaveCount(0);
  await expect(permissionItem(second)).toHaveCount(0, { timeout: 30_000 });
});

test('实时连接中断期间被改为只读成员、又保存了 2 项（共 5 项）：直接推送被服务端拒绝，页面不跳走、工作台不被锁定，随即出现同样的条目并计入这 5 项；在条目上放弃修改后 ↑N 归零（AC#6）', async ({
  page,
  browser,
  baseURL
}) => {
  const realtime = await holdRealtime(page);
  const fixture = await threeUnpushed(page, '断连降权');
  // 实时通知不转给页面：本页不知道已被降权，授权快照仍是编辑者的，照常能保存
  // 同时钉住周期核对读的工作区行：每 10 秒的核对会在静音期间自己查到降权，实体页的「+ 新增」随即消失，用例就没有「本页还不知道」的现场
  realtime.mute({ pinWorkspaceRow: true });
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  for (const name of ['断连甲', '断连乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('5');
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await expect(branchChip(page)).toContainText(t('分支：断连降权'));
  await expect(async () => {
    expect(await describedReason(page, syncAction(page))).toContain(t('你在工作台是只读成员，没有编辑权'));
  }).toPass({ timeout: 30_000 });
  await openMyChanges(page);
  const item = permissionItem(page);
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('5');
  await expect(pushableBadge(page)).toHaveText('5');
  await item.locator('[data-testid="attention-action"][data-action="discard"]').click();
  const dialog = page.getByTestId('attention-discard-dialog');
  await expect(dialog.getByTestId('attention-discard-row')).toHaveCount(5);
  await dialog.getByTestId('attention-discard-confirm').click();
  await expect(item).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveCount(0);
  realtime.unmute();
});

test('离线期间被改为只读成员、又离线保存了 2 项（共 5 项）：恢复联网后不需任何点击，结果与在线降权相同——仍在同一条分支，写入口消失、推送停用并读出只读成员，需要处理出现一条并写明 5 项；不自动推送、不自动丢弃（AC#6）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '离线降权');
  // 断网：本页收不到成员变化，授权快照仍是编辑者的，照常能离线保存（离线时不处理实时信号、不重读，ADMIN-US-252）
  await page.context().setOffline(true);
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  for (const name of ['离线甲', '离线乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('5');
  // 恢复联网之后记下发出的推送命令（建分支 `task` 与上传 `upload`）：一条都不应自动发出
  const pushes: string[] = [];
  page.on('request', request => {
    if (!isCommandRequest(request)) return;
    const body = commandOf(request);
    if (body?.type === 'task' || body?.type === 'upload') pushes.push(body.type);
  });
  await page.context().setOffline(false);
  await expect(async () => {
    expect(await describedReason(page, syncAction(page))).toContain(t('你在工作台是只读成员，没有编辑权'));
  }).toPass({ timeout: 30_000 });
  await expect(branchChip(page)).toContainText(t('分支：离线降权'));
  await expect(pushableBadge(page)).toHaveText('5');
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  await entityTab(page, '资产分类');
  await expect(addButton(page)).toHaveCount(0);
  await expect(page.getByTestId('entity-write-blocked')).toContainText(t('只读成员'));
  await openMyChanges(page);
  await expect(myChanges(page).getByTestId('my-changes-row')).toHaveCount(5);
  const item = permissionItem(page);
  await expect(item).toHaveCount(1);
  await expect(item).toContainText(t('只读成员'));
  await expect(item).toContainText('5');
  await expect(item).toContainText(t('恢复编辑权后即可推送'));
  const actions = item.getByTestId('attention-action');
  await expect(actions).toHaveCount(2);
  await expect(actions.nth(0)).toHaveAttribute('data-action', 'export');
  await expect(actions.nth(1)).toHaveAttribute('data-action', 'discard');
  await expect(pushableBadge(page)).toHaveText('5');
  expect(pushes).toEqual([]);
});

test('离线期间被移出工作台（页面上 3 项未推送修改）：恢复联网后不需任何点击，结果与在线被移出相同——无权访问页写明已不是成员、保留并锁定 3 项，没有空间切换器，账号仍登录（AC#6）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '离线被移出');
  await page.context().setOffline(true);
  await setEditorPermissions(browser, baseURL, fixture, ['read', 'edit', 'comment'], false);
  await page.context().setOffline(false);
  const unavailable = page.locator('[data-testid="space-unavailable"][data-reason="no-access"]');
  await expect(unavailable).toBeVisible({ timeout: 30_000 });
  await expect(unavailable).toContainText(t('你已不是这个工作台的成员，此设备上的工作台副本已锁定。'));
  const notice = page.getByTestId('space-left-notice');
  await expect(notice).toHaveAttribute('data-reason', 'removed');
  await expect(notice).toHaveAttribute('data-unpushed', '3');
  await expect(notice).toContainText(t('此设备保留并锁定了 {v0} 项未推送的修改。', { v0: 3 }));
  await expect(notice).toContainText(t('重新被邀请加入后，这些修改解锁、可以继续：从邀请链接加入即可。'));
  await expect(notice.getByTestId('space-left-device-data')).toBeVisible();
  await expect(page.getByTestId('space-switcher')).toHaveCount(0);
  await expect(accountMenu(page)).toBeVisible();
  await page.reload();
  await expect(unavailable).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('space-left-notice')).toHaveAttribute('data-unpushed', '3');
});

test('被改为只读成员、当前分支仅在此设备有 2 项未推送修改；主干有 1 个新版本（另一条记录）：点拉取主干照常落地，当前分支不自动带入、2 项原样留在原分支、↑2 不变；分支芯片常驻落后 1（D-35：菜单是纯列表，不写说明），没有更新分支的入口，也没有写入被拒的错误（AC#11）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '只读后拉取');
  for (const name of ['只读后甲', '只读后乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('2');
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  await expect(async () => {
    expect(await describedReason(page, syncAction(page))).toContain(t('你在工作台是只读成员，没有编辑权'));
  }).toPass({ timeout: 30_000 });
  // 合并者在另一个上下文里保存、推送并一键合并到主干
  const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
  await enterWorkbench(merger.page);
  await createRecord(merger.page, '资产分类', { 分类名: '主干的新版本' });
  await pushBranch(merger.page);
  await mergeToMain(merger.page);
  await merger.context.close();
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
  await pullBranch(page);
  await expect(page.getByTestId('sync-result')).toHaveAttribute('data-kind', 'success');
  await expect(branchChip(page)).toContainText(t('分支：只读后拉取'));
  await expect(pushableBadge(page)).toHaveText('2');
  await expectList(page, '资产分类', 'name', ['只读后甲', '只读后乙']);
  // 常驻的落后数在顶栏分支芯片上（任何页面都在）；菜单是纯列表，不写落后说明与下一步（D-35）
  await expect(page.getByTestId('branch-chip-behind')).toContainText(t('落后 {v0}', { v0: 1 }));
  const menu = await openBranchMenu(page);
  await expect(menu.getByTestId('branch-behind')).toHaveCount(0);
  await expect(menu.getByTestId('branch-context')).toHaveCount(0);
  // 功能权限表的「更新分支」一行（`branch-update`）没有编辑权时不出现
  await expect(menu.getByTestId('branch-update')).toHaveCount(0);
  await closeBranchMenu(page);
  await expect(page.getByRole('button', { name: t('更新分支'), exact: true })).toHaveCount(0);
  // 页面上没有错误提示。ui-sdk 的 toast 播音器会在 body 里种一个隐藏的 assertive 播音区（role=alert + aria-live），
  // 那是读屏播报的通道、不是错误提示；@ui-sdk/core 0.1.0-beta.23 的 setAnnouncer 没从包出口放出，换不掉它，按标记排除
  await expect(page.locator('[role="alert"]:not([data-ui-sdk-announcer])')).toHaveCount(0);
});

test('被移出工作台（页面上 2 项未推送修改、一张表单有未保存输入）：不刷新即显示无权访问页，写明已不是工作台的成员、保留并锁定 2 项、未保存的输入没有保留，给出重新加入与到「此设备上的数据」移除两条出路；账号仍登录、账号菜单照常可用，不回到空间列表、没有空间切换器；那里的副本标为已锁定并显示 2 项；刷新后仍是这张页（AC#4）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '被移出');
  for (const name of ['移出前甲', '移出前乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('2');
  await entityTab(page, '资产分类');
  await addButton(page).click();
  await fillField(page, '分类名', '还没保存');
  await setEditorPermissions(browser, baseURL, fixture, ['read', 'edit', 'comment'], false);
  const unavailable = page.locator('[data-testid="space-unavailable"][data-reason="no-access"]');
  await expect(unavailable).toBeVisible({ timeout: 30_000 });
  await expect(unavailable).toContainText(t('你已不是这个工作台的成员，此设备上的工作台副本已锁定。'));
  const notice = page.getByTestId('space-left-notice');
  await expect(notice).toHaveAttribute('data-reason', 'removed');
  await expect(notice).toHaveAttribute('data-unpushed', '2');
  await expect(notice).toContainText(t('你已不是工作台的成员（被移出或被停用），账号仍保持登录。'));
  await expect(notice).toContainText(t('此设备保留并锁定了 {v0} 项未推送的修改。', { v0: 2 }));
  await expect(notice).toContainText(t('当时表单里未保存的输入没有保留。'));
  await expect(notice).toContainText(t('重新被邀请加入后，这些修改解锁、可以继续：从邀请链接加入即可。'));
  // 不回到空间列表、没有空间切换器与位置标识；账号菜单照常可用，里面没有工作台清单
  await expect(page.getByTestId('space-switcher')).toHaveCount(0);
  await expect(page.getByTestId('shell-location')).toHaveCount(0);
  await expect(accountMenu(page)).toBeVisible();
  await accountMenu(page).click();
  await expect(page.getByTestId('account-menu')).not.toContainText(fixture.workbench.name);
  await page.keyboard.press('Escape');
  await notice.getByTestId('space-left-device-data').click();
  const copy = page.getByTestId('device-data').locator('[data-testid="device-data-row"][data-row-kind="workbench"]');
  await expect(copy).toHaveAttribute('data-state', 'locked');
  await expect(copy).toHaveAttribute('data-unpushed', '2');
  await page.reload();
  await expect(unavailable).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('space-left-notice')).toHaveAttribute('data-unpushed', '2');
  await expect(page.getByTestId('space-left-notice')).not.toContainText(t('当时表单里未保存的输入没有保留。'));
});

test('被移出后重新被邀请：从邀请链接加入后联网核对成员关系、副本解锁，2 项未推送修改仍在原分支上；新角色有编辑权，可以推送（AC#5）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '重新加入');
  for (const name of ['重新加入甲', '重新加入乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('2');
  await setEditorPermissions(browser, baseURL, fixture, ['read', 'edit', 'comment'], false);
  await expect(page.locator('[data-testid="space-unavailable"][data-reason="no-access"]')).toBeVisible({
    timeout: 30_000
  });
  // 管理员重新邀请（编辑者角色）；被移出的人从邀请链接加入
  const admin = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.admin));
  await enterWorkbench(admin.page);
  const invite = await issueInvitation(admin.page, fixture.workbench, fixture.accounts.editor.email);
  await admin.context.close();
  await page.goto(invite.link);
  await expectInviteState(page, 'joinable');
  await page.getByTestId('invite-join').click();
  await enterWorkbench(page);
  await expect(branchChip(page)).toContainText(t('分支：重新加入'), { timeout: 30_000 });
  await expect(pushableBadge(page)).toHaveText('2');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  await expect(pushableBadge(page)).toHaveCount(0);
});

test('降为只读后绕过界面：推送、合并与改角色命令逐一被服务端拒绝，分支、主干与成员数据无变化；被移出后用同一会话读不到任何版本，记录与通知为空（AC#8）', async ({
  page,
  browser,
  baseURL
}) => {
  const realtime = await holdRealtime(page);
  const fixture = await roleFixture(page.request, 0, 'none');
  const space = fixture.workbench;
  const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '绕过界面');
  await createRecord(page, '资产分类', { 分类名: '已推送' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '未推送' });
  // 本页不知道已被降权，照常发出推送：连周期核对的工作区行一起钉住，否则整轮负载下本页先查到降权、推送按钮停用，推送发不出去
  realtime.mute({ pinWorkspaceRow: true });
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  const before = await spaceSnapshot(page, stack, space);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  const task = (await state(page, fixture, space)).tasks.find(item => item.name === '绕过界面')!;
  const merge = await api(page, space, {
    type: 'merge_branch',
    taskId: task.id,
    title: '绕过界面',
    description: '',
    expectedSource: task.head
  });
  expect(merge.status).toBe(403);
  const [membership] = await rows<{ generation: number }>(
    page,
    stack,
    `admin_members?${scope(space)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
  );
  const promote = await api(page, space, {
    type: 'member',
    userId: fixture.accounts.editor.id,
    permissions: ['read', 'edit', 'comment', 'manage'],
    active: true,
    expectedGeneration: membership!.generation
  });
  expect(promote.status).toBe(403);
  expect(await spaceSnapshot(page, stack, space)).toEqual(before);
  realtime.unmute();
  // 被移出：同一会话读不到任何版本（只读函数返回 NULL），版本内容与通知为空
  await setEditorPermissions(browser, baseURL, fixture, ['read'], false);
  const where = { p_team_id: space.teamId, p_app_id: space.appId };
  expect(
    await rpc(page, stack, 'admin_commit_exchange', { ...where, p_ref: 'shared', p_known: [], p_limit: 100 })
  ).toEqual({ status: 200, body: null });
  expect(
    await rpc(page, stack, 'admin_commit_history', { ...where, p_from: task.head, p_until: null, p_limit: 100 })
  ).toEqual({ status: 200, body: null });
  expect(await rows(page, stack, `admin_commits?${scope(space)}&select=id`)).toEqual([]);
  expect(await rows(page, stack, `admin_notifications?${scope(space)}&select=id`)).toEqual([]);
});

test('表单里有未保存的输入时被改为只读成员：表单不被关闭，输入保留、可复制；点保存被拒并说明原因，输入仍在（AC#10）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await threeUnpushed(page, '表单降权');
  await entityTab(page, '资产分类');
  await addButton(page).click();
  await fillField(page, '分类名', '降权时还没保存');
  await setEditorPermissions(browser, baseURL, fixture, ['read']);
  await expect(async () => {
    expect(await describedReason(page, syncAction(page))).toContain(t('你在工作台是只读成员，没有编辑权'));
  }).toPass({ timeout: 30_000 });
  const input = page.getByRole('group', { name: new RegExp(`^${t('分类名')}( \\*)?$`) }).locator('input');
  await expect(input).toHaveValue('降权时还没保存');
  // 可复制：选中输入里的文字
  await input.selectText();
  expect(await input.evaluate(node => (node as HTMLInputElement).selectionEnd)).toBe('降权时还没保存'.length);
  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page.getByText(t('你在工作台是只读成员，没有编辑权'), { exact: false }).first()).toBeVisible();
  await expect(input).toHaveValue('降权时还没保存');
  await expect(pushableBadge(page)).toHaveText('3');
});
