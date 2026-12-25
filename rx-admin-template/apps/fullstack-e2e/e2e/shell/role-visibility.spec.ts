import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Permission } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleLabel, type RoleId } from '../../../../../packages/rx-collaboration/src/roles.js';
import {
  spaceFeatureState,
  type SpaceFeatureKey
} from '../../../../../packages/rx-collaboration/src/space-features.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  act,
  actionIcon,
  bilingual,
  branchChip,
  createRecord,
  editor,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  failGrants,
  field,
  freshOtp,
  insertCategory,
  login,
  mergedElsewhere,
  offlineShellCached,
  openView,
  rowOf,
  rows,
  scope,
  secondTab,
  showSettings,
  syncAction,
  t,
  type Account,
  type SceneNode,
  type TableCanvas
} from '../support/index.js';

/**
 * 按角色显隐（ADMIN-US-242）的三端用例：三个 Playwright 项目跑同一份文件，全部带 `@bilingual` 标签，在英文项目里再跑一遍（AC#8）。
 * 界面文案一律经 `t()` 取当前项目语言的写法；入口按 testid 与属性断言（功能权限表登记的标识），用户录入的内容不经翻译。
 * 夹具是 ADMIN-US-225 的五个角色账号；自定义成员由管理员会话调用改角色命令临时生成。每个账号该看到什么，按功能权限表
 * （`spaceFeatureState()`）对它的权限算出来，逐项比对——不在用例里另写一份口径。
 */

/** 侧栏「设置」组的五个菜单项（功能权限表的五行；第五项「用量与配额」由 ADMIN-US-248 登记）。 */
const settingsMenu = ['space-members', 'space-invite', 'space-invitations', 'space-protection', 'space-usage'] as const;
/** 变更请求页里按角色显隐的入口与它们的功能键。 */
const prEntries: readonly (readonly [string, SpaceFeatureKey])[] = [
  ['pr-approve', 'review'],
  ['pr-request-changes', 'review'],
  ['pr-merge', 'merge'],
  ['pr-dismiss', 'dismiss-blocker']
];

/** 一组权限下某个功能可不可用（与界面同一个判定函数）。 */
const allows = (held: readonly Permission[], key: SpaceFeatureKey) =>
  spaceFeatureState(key, { status: 'known', permissions: held }).state === 'available';

/**
 * 经命令建一条待审核、带当前合并预览的变更请求（与界面上推送、送审同一条写路径），审核者随后退回修改，留下一条阻塞意见（撤销阻塞意见的对象）。
 * @returns 变更请求的标识
 */
async function submittedPr(author: Page, authorId: string, fixture: RoleFixture, critic?: Page) {
  const space = fixture.workbench;
  const [workspace] = await rows<{ head: string }>(author, fixture, `admin_workspaces?${scope(space)}&select=head`);
  const head = workspace.head;
  const id = `visible-${randomUUID().slice(0, 8)}`;
  await act(author, space, { type: 'task', id, name: id, expectedHead: head });
  await act(author, space, {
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
  await act(author, space, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  await act(author, space, { type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 });
  const preview = await act(author, space, { type: 'candidate', prId: id, expectedRevision: 1, resolutions: [] });
  if (critic)
    await act(critic, space, {
      type: 'review',
      prId: id,
      candidateId: preview['candidateId'],
      expectedSource: `commit-${id}`,
      decision: 'request_changes',
      reason: '再核对一下数量',
      expectedRevision: 0
    });
  return id;
}

/** 打开一条变更请求，等合并条件清单出现（入口的显隐在这之后才有意义；一屏，ADMIN-US-263）。 */
async function openChangeRequest(page: Page, prId: string) {
  await page.goto(`/pull/${prId}`);
  await expect(page.getByTestId('merge-checklist')).toBeVisible({ timeout: 20_000 });
}

/** 断言一个账号在侧栏、分支菜单与变更请求页上的入口与功能权限表逐项相符（变更请求由别人发起）。 */
async function expectEntries(page: Page, held: readonly Permission[], prId: string) {
  await enterWorkbench(page);
  await showSettings(page);
  for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(allows(held, 'members') ? 1 : 0);
  await branchChip(page).click();
  await expect(page.getByTestId('branch-new')).toHaveCount(allows(held, 'create-branch') ? 1 : 0);
  await page.keyboard.press('Escape');
  await openChangeRequest(page, prId);
  // 撤销阻塞意见只在有阻塞意见时出现：用例都让审核者先退回修改
  for (const [testid, key] of prEntries)
    await expect(page.getByTestId(testid), testid).toHaveCount(allows(held, key) ? 1 : 0);
  await expect(page.getByTestId('pr-comment')).toHaveCount(allows(held, 'comment') ? 1 : 0);
  await expect(page.getByTestId('pr-comment-required')).toHaveCount(allows(held, 'mark-required') ? 1 : 0);
}

/**
 * 实体页列表第 `row` 行（从 1 起）操作列里的图标名（去重、排序）：图标画在画布上，按场景树读；没有操作列时为空。
 * 功能权限表「写数据」一行的行级入口：查看（`view-action`）人人都有，删除（`delete-action`）只在有编辑权时出现。
 */
async function rowActions(page: Page, row: number): Promise<string[]> {
  return editor(page)
    .locator('canvas')
    .first()
    .evaluate(async (element, target) => {
      const table = (element as unknown as TableCanvas).__vtable__!;
      const col = Array.from({ length: table.colCount }, (_, i) => i).find(
        c => table.getHeaderField(c, 0) === 'actions'
      );
      if (col === undefined) return [];
      table.scrollToCell({ col, row: target });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const names = new Set<string>();
      const visit = (node: SceneNode): void => {
        if (node.name?.endsWith('-action')) names.add(node.name);
        node.forEachChildren(visit);
      };
      visit(table.scenegraph.getCell(col, target));
      return [...names].sort();
    }, row);
}

/** 双击分类名所在的画布单元格，确认只读提示出现在 UI SDK 的顶部居中区域。 */
async function expectReadonlyEditToast(page: Page, row: number) {
  const canvas = editor(page).locator('canvas').first();
  const position = await canvas.evaluate(async (element, row) => {
    const table = (element as unknown as TableCanvas).__vtable__!;
    const col = Array.from({ length: table.colCount }, (_, i) => i).find(c => table.getHeaderField(c, 0) === 'name');
    if (col === undefined) throw new Error('找不到分类名所在的列');
    table.scrollToCell({ col, row });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { x1, x2, y1, y2 } = table.scenegraph.getCell(col, row).globalAABBBounds;
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }, row);
  await canvas.dblclick({ position });
  const toast = page
    .locator('[data-slot="toast-region"][data-side="top"][data-align="center"]')
    .getByTestId('readonly-edit-toast');
  await expect(toast).toHaveText(t('此记录仅可查看，无法编辑。'));
  await expect(toast).toBeVisible();
  const placement = await toast.evaluate(element => {
    const { left, top, width } = element.getBoundingClientRect();
    return { top, centerOffset: Math.abs(left + width / 2 - window.innerWidth / 2) };
  });
  expect(placement.top).toBeLessThan(40);
  expect(placement.centerOffset).toBeLessThan(4);
}

/**
 * 断言实体页的写入口（新增、编辑、删除）与功能权限表「写数据」一行相符：有编辑权时有「+ 新增」、行上有删除、详情以编辑方式打开（字段可改、有保存）；
 * 没有时没有新增、行上只有查看、详情以查看方式打开（字段只读、没有保存），列表上方常驻写明角色的只读说明。`name` 是主干上一条分类的名称。
 */
async function expectWriteEntries(page: Page, held: readonly Permission[], role: RoleId, name: string) {
  const write = allows(held, 'write');
  await entityTab(page, '资产分类');
  const row = await rowOf(page, '资产分类', 'name', name);
  await expect(editor(page).getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(write ? 1 : 0);
  const readonly = page.getByTestId('entity-write-blocked');
  if (write) await expect(readonly).toHaveCount(0);
  else await expect(readonly).toContainText(t(roleLabel(role)));
  await expect.poll(() => rowActions(page, row)).toEqual(write ? ['delete-action', 'view-action'] : ['view-action']);
  if (!write) await expectReadonlyEditToast(page, row);
  // 编辑：打开详情，有编辑权时是编辑方式（字段可改、有保存），否则是查看方式
  const view = await actionIcon(page, 'view-action', row);
  await page.mouse.click(view.x, view.y);
  const dialog = page.getByRole('dialog');
  const nameField = field(page, '分类名');
  await expect(async () => {
    const input = nameField.locator('input');
    expect((await input.count()) ? await input.inputValue() : await nameField.innerText()).toContain(name);
  }).toPass();
  await expect(nameField.locator('input:not([readonly]):not([disabled])')).toHaveCount(write ? 1 : 0);
  await expect(dialog.getByRole('button', { name: t('保存'), exact: true })).toHaveCount(write ? 1 : 0);
  if (write) await dialog.getByRole('button', { name: t('关闭'), exact: true }).click();
  else await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
}

/** 「我的修改」页底部的推送按钮。 */
const myChangesPush = (page: Page) => page.getByTestId('my-changes').getByTestId('my-changes-action');

/** 无权访问页（门的说明页）。 */
const deniedPage = (page: Page) => page.getByTestId('space-unavailable');

/** 以一个账号开一个浏览器上下文，进入工作台。 */
async function enterAs(browser: Browser, baseURL: string | undefined, account: Account) {
  const opened = await accountContext(browser, baseURL, account);
  await enterWorkbench(opened.page);
  return opened;
}

test(
  '只读成员：侧栏没有「设置」组；实体页没有新增、行只读并写明原因；分支菜单没有新建分支；变更请求页没有评论、批准、退回修改与合并到主干；「我的修改」页的推送保留、可聚焦但不可用并读出没有编辑权；同步按钮不出现推送；账号菜单没有本机库的入口（ADMIN-US-267 已下线本机库子树）（AC#1）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const author = await enterAs(browser, baseURL, fixture.accounts.editor);
    const prId = await submittedPr(author.page, fixture.accounts.editor.id, fixture);
    await login(page, fixture.accounts.viewer);
    await expectEntries(page, ['read'], prId);
    // 实体页：行只读并写明原因，没有新增入口
    await openView(page, '分支');
    await expect(page.getByTestId('entity-write-blocked')).toContainText(t('只读成员'));
    await expect(page.getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
    // 顶栏同步按钮：「拉取 ↓M」或「检查更新」，可用，不出现「推送 ↑N」
    await expect(syncAction(page)).not.toHaveAttribute('data-action', 'push');
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    // 「我的修改」页可以打开；页底的推送保留、可聚焦但不可用，读屏读出没有编辑权
    await openView(page, '我的修改');
    const push = page.getByTestId('my-changes-action');
    await expect(push).toHaveAttribute('data-action', 'push');
    await expect(push).toHaveAttribute('aria-disabled', 'true');
    await expect(push).toHaveAttribute('data-disabled-reason', 'no-edit');
    await push.focus();
    await expect(push).toBeFocused();
    const reason = page.locator(`[id="${await push.getAttribute('aria-describedby')}"]`);
    await expect(reason).toContainText(t('你在工作台是{v0}，没有编辑权', { v0: t('只读成员') }));
    // 本机库子树已下线（ADMIN-US-267）：账号菜单里没有它的入口
    await accountMenu(page).click();
    await expect(page.getByTestId('account-device-data')).toBeVisible();
    await expect(page.getByTestId('account-local-data')).toHaveCount(0);
    await author.context.close();
  }
);

for (const role of ['reviewer', 'editor', 'merger', 'admin'] as const satisfies readonly RoleId[])
  test(
    `${roleLabel(role)}进入工作台：侧栏「设置」组、分支菜单的新建分支与变更请求页的批准、退回修改、合并到主干、撤销阻塞意见、评论与标为必须处理逐项与功能权限表相符（AC#2、AC#9）`,
    bilingual,
    async ({ page, browser, baseURL, request }) => {
      test.slow();
      const fixture = await roleFixture(request);
      // 变更请求由另一名成员发起（合并者自己发起的另见下一条用例），审核者留下一条阻塞意见
      const authorAccount = role === 'editor' ? fixture.accounts.merger : fixture.accounts.editor;
      const author = await enterAs(browser, baseURL, authorAccount);
      const critic = await enterAs(browser, baseURL, fixture.accounts.reviewer);
      const prId = await submittedPr(author.page, authorAccount.id, fixture, critic.page);
      // 审核者这一轮里同一账号上面已经登录过一次（留阻塞意见），再登录要用新的验证码
      await login(page, await freshOtp(request, fixture.accounts[role]));
      await expectEntries(page, fixture.permissions[role] as Permission[], prId);
      await author.context.close();
      await critic.context.close();
    }
  );

for (const role of ['viewer', 'reviewer', 'editor', 'merger', 'admin'] as const satisfies readonly RoleId[])
  test(
    `${roleLabel(role)}在实体页与「我的修改」页：新增、编辑、删除入口与推送逐项与功能权限表相符（没有编辑权时推送保留、可聚焦但不可用并读出原因；有编辑权时保存一条修改后推送可用）（AC#2、AC#8）`,
    bilingual,
    async ({ page, browser, baseURL, request }) => {
      test.slow();
      // 无需审核的工作台：管理员绕过界面把一条分类合并进主干，实体页上有一行可以核对行级的编辑与删除入口
      const fixture = await roleFixture(request, 0, 'none');
      const name = `角色显隐-${randomUUID().slice(0, 8)}`;
      const seeder = await enterAs(browser, baseURL, fixture.accounts.admin);
      await mergedElsewhere(seeder.page, fixture, fixture.accounts.admin.id, name, insertCategory(name));
      await seeder.context.close();
      const held = fixture.permissions[role] as Permission[];
      await login(page, await freshOtp(request, fixture.accounts[role]));
      await enterWorkbench(page);
      await expectWriteEntries(page, held, role, name);
      const push = myChangesPush(page);
      if (allows(held, 'push')) {
        // 有编辑权：保存一条修改之后，同步按钮与「我的修改」页底部的推送都可用
        await createRecord(page, '资产分类', { 分类名: `${roleLabel(role)}的分类-${randomUUID().slice(0, 6)}` });
        await expect(syncAction(page)).toHaveAttribute('data-action', 'push', { timeout: 15_000 });
        await openView(page, '我的修改');
        await expect(push).toHaveAttribute('data-action', 'push', { timeout: 15_000 });
        await expect(push).not.toHaveAttribute('aria-disabled', 'true');
        await expect(push).not.toHaveAttribute('data-disabled-reason', /.*/);
        return;
      }
      // 没有编辑权：同步按钮不出现推送；页底的推送保留、可聚焦但不可用，读屏读出没有编辑权
      await expect(syncAction(page)).not.toHaveAttribute('data-action', 'push');
      await openView(page, '我的修改');
      await expect(push).toHaveAttribute('data-action', 'push');
      await expect(push).toHaveAttribute('aria-disabled', 'true');
      await expect(push).toHaveAttribute('data-disabled-reason', 'no-edit');
      await push.focus();
      await expect(push).toBeFocused();
      const reason = page.locator(`[id="${await push.getAttribute('aria-describedby')}"]`);
      await expect(reason).toContainText(t('你在工作台是{v0}，没有编辑权', { v0: t(roleLabel(role)) }));
    }
  );

test(
  '自定义成员（查看、评论、合并权）：有评论与合并到主干，没有写入口、批准与「设置」组（AC#2）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const admin = await enterAs(browser, baseURL, fixture.accounts.admin);
    const custom: Permission[] = ['read', 'comment', 'merge'];
    const [member] = await rows<{ generation: number }>(
      admin.page,
      fixture,
      `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.viewer.id}&select=generation`
    );
    await act(admin.page, fixture.workbench, {
      type: 'member',
      userId: fixture.accounts.viewer.id,
      permissions: custom,
      active: true,
      expectedGeneration: member.generation
    });
    const author = await enterAs(browser, baseURL, fixture.accounts.editor);
    const prId = await submittedPr(author.page, fixture.accounts.editor.id, fixture);
    await login(page, fixture.accounts.viewer);
    await expect(page.getByTestId('account-role')).toHaveAttribute('data-role', 'custom', { timeout: 15_000 });
    await expectEntries(page, custom, prId);
    await openView(page, '分支');
    await expect(page.getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
    // 「我的修改」页底部的推送：自定义成员没有编辑权，保留、可聚焦但不可用，原因码是没有编辑权
    await openView(page, '我的修改');
    await expect(myChangesPush(page)).toHaveAttribute('data-action', 'push');
    await expect(myChangesPush(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(myChangesPush(page)).toHaveAttribute('data-disabled-reason', 'no-edit');
    await myChangesPush(page).focus();
    await expect(myChangesPush(page)).toBeFocused();
    await admin.context.close();
    await author.context.close();
  }
);

test(
  '合并者打开自己发起的变更请求：没有批准与退回修改，写明不能审核自己的变更请求；合并到主干照常（AC#2）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.merger);
    await enterWorkbench(page);
    const prId = await submittedPr(page, fixture.accounts.merger.id, fixture);
    await openChangeRequest(page, prId);
    await expect(page.getByTestId('pr-approve')).toHaveCount(0);
    await expect(page.getByTestId('pr-request-changes')).toHaveCount(0);
    const note = page.getByTestId('pr-review-ineligible');
    await expect(note).toHaveAttribute('data-reason', 'author');
    await expect(note).toHaveText(t('不能审核自己的变更请求'));
    await expect(page.getByTestId('pr-merge')).toHaveCount(1);
  }
);

test(
  '编辑者保存一条修改之后：同步按钮为推送且可用；有写入口与新建分支，没有批准与「设置」组（AC#2）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: `编辑者的分类-${randomUUID().slice(0, 6)}` });
    await expect(syncAction(page)).toHaveAttribute('data-action', 'push', { timeout: 15_000 });
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(0);
  }
);

test(
  '编辑者直达成员与权限：地址不变，内容区是无权访问页，写明需要管理员与当前是编辑者，给出回到工作台的入口；不出现成员表；刷新后仍是无权访问页；命令面板搜不到这个页面（AC#3）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await page.goto('/members');
    const check = async () => {
      await expect(deniedPage(page)).toHaveAttribute('data-reason', 'missing-permission', { timeout: 20_000 });
      await expect(deniedPage(page)).toHaveAttribute('data-required-role', 'admin');
      await expect(deniedPage(page)).toHaveAttribute('data-current-role', 'editor');
      await expect(deniedPage(page)).toContainText(t('没有权限打开这个页面'));
      await expect(deniedPage(page)).toContainText(
        t('这个页面需要{v0}的角色。你当前是{v1}，可以请管理员调整你的角色', { v0: t('管理员'), v1: t('编辑者') })
      );
      await expect(page.getByTestId('space-access-gate')).toHaveAttribute('data-feature', 'members');
      await expect(page.getByTestId('member-row')).toHaveCount(0);
      expect(new URL(page.url()).pathname).toBe('/members');
    };
    await check();
    await page.reload();
    await check();
    // 命令面板读的是交给外壳的菜单：搜不到成员与权限
    await page.keyboard.press('ControlOrMeta+K');
    await expect(page.getByTestId('admin-palette')).toBeVisible();
    await page.getByTestId('admin-palette-input').fill(t('成员与权限'));
    await expect(page.getByTestId('admin-palette-option').filter({ hasText: t('成员与权限') })).toHaveCount(0);
    await page.keyboard.press('Escape');
    // 回到工作台的第一个页面
    await deniedPage(page).getByTestId('space-unavailable-home').click();
    await expect(page).toHaveURL(/\/entities(\/|$)/);
  }
);

test(
  '在线取到过授权之后断网冷启动：菜单与入口同断网之前，同步按钮按离线停用并写明原因（AC#4）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
    await offlineShellCached(page);
    const here = page.url();
    await page.context().setOffline(true);
    const tab = await page.context().newPage();
    await tab.goto(here);
    await expect(branchChip(tab)).toBeVisible({ timeout: 20_000 });
    for (const key of settingsMenu) await expect(tab.getByTestId(key), key).toHaveCount(0);
    await expect(tab.getByTestId('space-changes')).toHaveCount(1);
    await branchChip(tab).click();
    await expect(tab.getByTestId('branch-new')).toHaveCount(1);
    await tab.keyboard.press('Escape');
    await expect(syncAction(tab)).toHaveAttribute('aria-disabled', 'true');
    await expect(tab.locator(`[id="${await syncAction(tab).getAttribute('aria-describedby')}"]`)).toContainText(
      t('当前离线')
    );
    await page.context().setOffline(false);
    await tab.close();
  }
);

test(
  '首次进入时授权读取失败（503）：可以浏览，写入口全部关闭，「设置」组不出现，直达成员与权限写明还没取到授权、页面常驻说明；放开拦截并重连后不刷新即按角色放开（AC#4）',
  bilingual,
  async ({ browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const context = await browser.newContext({ baseURL });
    const page = await context.newPage();
    const release = await failGrants(page);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    // 可以浏览：实体页照常打开；写入口全部关闭；「设置」组不出现
    await openView(page, '分支');
    await expect(page.getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
    for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(0);
    // 直达成员与权限：写明还没取到授权，而不是需要某个角色
    await page.goto('/members');
    await expect(deniedPage(page)).toHaveAttribute('data-reason', 'grants-unknown', { timeout: 20_000 });
    await expect(deniedPage(page)).not.toHaveAttribute('data-required-role', /.*/);
    await expect(deniedPage(page)).toContainText(t('还没取到你在工作台的权限，联网后自动恢复，不需要刷新'));
    // 其余工作台页面常驻写明还没取到授权
    await openView(page, '变更请求');
    await expect(page.getByTestId('grants-unknown-notice')).toHaveText(
      t('还没取到你在工作台的权限：可以浏览，修改数据的入口都已关闭；联网后自动恢复')
    );
    // 放开拦截并触发重连：不刷新即按角色（管理员）放开
    await release();
    await context.setOffline(true);
    await context.setOffline(false);
    await expect(page.getByTestId('grants-unknown-notice')).toHaveCount(0, { timeout: 30_000 });
    await showSettings(page);
    for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(1);
    await openView(page, '成员与权限');
    await expect(deniedPage(page)).toHaveCount(0);
    await expect(page.getByTestId('member-row').first()).toBeVisible();
    await context.close();
  }
);

test('同一账号在第二个标签页打开工作台：两个标签页的菜单与入口相同（AC#4）', bilingual, async ({ page, request }) => {
  const fixture = await roleFixture(request);
  await login(page, fixture.accounts.reviewer);
  await enterWorkbench(page);
  const tab = await secondTab(page);
  await enterWorkbench(tab);
  const entries = async (target: Page) => {
    const present: string[] = [];
    for (const key of [
      ...settingsMenu,
      'space-my-changes',
      'space-changes',
      'space-branches',
      'space-audit',
      'shell-notifications'
    ])
      if (await target.getByTestId(key).count()) present.push(key);
    await branchChip(target).click();
    if (await target.getByTestId('branch-new').count()) present.push('branch-new');
    await target.keyboard.press('Escape');
    return present;
  };
  expect(await entries(tab)).toEqual(await entries(page));
  await tab.close();
});

test(
  '管理员的侧栏有「设置」组，四项是成员与权限、邀请成员、邀请记录、主干保护；编辑者整组不出现（AC#9）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await showSettings(page);
    for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(1);
    for (const [key, label] of [
      ['space-members', '成员与权限'],
      ['space-invite', '邀请成员'],
      ['space-invitations', '邀请记录'],
      ['space-protection', '主干保护'],
      ['space-usage', '用量与配额']
    ] as const)
      await expect(page.getByTestId(key)).toContainText(t(label));
    const editor = await enterAs(browser, baseURL, fixture.accounts.editor);
    for (const key of settingsMenu) await expect(editor.page.getByTestId(key), key).toHaveCount(0);
    await editor.context.close();
  }
);
