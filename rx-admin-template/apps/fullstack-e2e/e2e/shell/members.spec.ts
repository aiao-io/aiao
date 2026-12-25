import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import { roleDescription, roleIds, roleLabel } from '../../../../../packages/rx-collaboration/src/roles.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  act,
  api,
  bilingual,
  enterWorkbench,
  exchangeCommit,
  expectForbidden,
  login,
  offlineShellCached,
  openView,
  rest,
  rows,
  scope,
  showSettings,
  state,
  t,
  whileOffline,
  type Account
} from '../support/index.js';
import { chooseItem } from '../support/ui-sdk.js';

/**
 * 成员与权限（ADMIN-US-241）的三端用例：三个 Playwright 项目跑同一份文件，带 `@bilingual` 标签的用例在英文项目里再跑一遍（AC#9）。
 * 用例里的文案一律经 `t()` 取当前项目语言的写法；testid 与用户录入的内容（邮箱、阶段名）不经翻译。
 * 夹具是 ADMIN-US-225 预置的五个角色账号：甲是管理员（`admin`），乙是编辑者，丙、丁是合并者与审核者，另有只读成员；
 * 需要自定义成员的用例由管理员会话调用改角色命令临时生成。
 */

/** 侧栏「设置」组的四个菜单项。 */
const settingsMenu = ['space-members', 'space-invite', 'space-invitations', 'space-protection'] as const;

/** 成员表里一名成员的那一行。 */
const rowOf = (page: Page, id: string) => page.locator(`[data-testid="member-row"][data-member-id="${id}"]`);
/** 一行的角色下拉（ui-sdk 下拉的根元素）：取值（`value`）在它上面，收起时选项也在它里面。 */
const roleSelect = (row: Locator) => row.getByTestId('member-role');
/** 角色下拉的触发按钮：键盘焦点、停用（`aria-disabled`）与原因（`aria-describedby`）挂在它上面。 */
const roleTrigger = (row: Locator) => roleSelect(row).getByRole('combobox');
/** 角色下拉里的一个选项。 */
const roleOption = (row: Locator, role: string) => roleSelect(row).locator(`ui-select-item[value="${role}"]`);
/** 改角色与移除的确认框。 */
const confirmBox = (page: Page) => page.getByTestId('member-confirm');
/** 确认框里某一类后果的那一行。 */
const effectOf = (page: Page, kind: string) =>
  confirmBox(page).locator(`[data-testid="member-confirm-effect"][data-effect="${kind}"]`);

/** 登录、进入工作台并打开「成员与权限」，等自己那一行出现。 */
async function openMembers(page: Page, account: Account) {
  await login(page, account);
  await enterWorkbench(page);
  await openView(page, '成员与权限');
  await expect(rowOf(page, account.id)).toBeVisible();
}
/** 给一名成员选一个角色并点保存，等确认框出现。 */
async function propose(page: Page, id: string, role: string) {
  const row = rowOf(page, id);
  await chooseItem(roleTrigger(row), role);
  await expect(row.getByTestId('member-save')).toBeEnabled();
  await row.getByTestId('member-save').click();
  await expect(confirmBox(page)).toBeVisible();
}
/** 在确认框里确认，等它关闭。 */
async function confirm(page: Page) {
  await confirmBox(page).getByTestId('member-confirm-submit').click();
  await expect(confirmBox(page)).toHaveCount(0);
}
/** 经只读投影读出的成员（用户标识、排好序的权限、授权代次）与审计总数：用来断言被拒的命令没有改任何东西。 */
async function ledger(page: Page, fixture: RoleFixture) {
  const found = await rows<{ user_id: string; permissions: string[]; generation: number }>(
    page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&select=user_id,permissions,generation&order=seq`
  );
  const audit = (await state(page, fixture, fixture.workbench)).audit;
  return {
    members: found.map(item => ({
      id: item.user_id,
      permissions: [...item.permissions].sort(),
      generation: item.generation
    })),
    audit: audit.length
  };
}
/** 某个成员此刻在服务端的权限（排好序）。 */
async function permissionsOf(page: Page, fixture: RoleFixture, id: string) {
  return (await ledger(page, fixture)).members.find(member => member.id === id)?.permissions;
}
/** 角色的权限组合（排好序），与夹具的角色预设逐项比较用。 */
const sorted = (granted: readonly string[]) => [...granted].sort();
/** 下拉里一个角色选项的文字：角色名加一句说明（`member-role` 的选项）。 */
const optionText = (role: (typeof roleIds)[number]) =>
  t('{v0}：{v1}', { v0: t(roleLabel(role)), v1: t(roleDescription(role)) });
/** 直接以某个账号的会话发 `member` 命令（绕过界面）。 */
const memberCommand = (userId: string, granted: readonly string[], generation: number, active = true) => ({
  type: 'member',
  userId,
  permissions: [...granted],
  active,
  expectedGeneration: generation
});
/** 断言一条绕过界面的命令被服务端拒绝：状态码与错误码。 */
async function expectRefused(
  page: Page,
  fixture: RoleFixture,
  command: Record<string, unknown>,
  status: 403 | 409,
  code: string
) {
  const response = await api(page, fixture.workbench, command);
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  expect(response.body['error']).toBe(code);
}

/**
 * 经命令建一个待审核的变更请求：分支、一个新增分类的版本（平台交换记录）、变更请求并请求审核；与界面上推送、送审同一条写路径。
 * @returns 变更请求的标识与来源分支头（版本标识）
 */
async function submittedPr(author: Page, authorId: string, fixture: RoleFixture, id: string) {
  const head = (await state(author, fixture, fixture.workbench)).head;
  await act(author, fixture.workbench, { type: 'task', id, name: id, expectedHead: head });
  const source = `commit-${id}`;
  await act(author, fixture.workbench, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        source,
        head,
        authorId,
        id,
        diffRecords({}, { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: id } } }, () => 'assets')
      )
    ]
  });
  await act(author, fixture.workbench, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  await act(author, fixture.workbench, { type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 });
  return { prId: id, source };
}
/** 生成合并预览（任何有合并权或是作者的成员都行）。 */
async function previewOf(page: Page, fixture: RoleFixture, prId: string) {
  const pr = (await state(page, fixture, fixture.workbench)).prs.find(item => item.id === prId)!;
  const candidate = await act(page, fixture.workbench, {
    type: 'candidate',
    prId,
    expectedRevision: pr.revision,
    resolutions: []
  });
  return String(candidate['candidateId']);
}
/** 批准（服务端归入阶段，ADMIN-US-263）：`revision` 是批准人在这条变更请求上已有的审核版本数。 */
const approve = (page: Page, fixture: RoleFixture, prId: string, candidateId: string, source: string, revision = 0) =>
  act(page, fixture.workbench, {
    type: 'review',
    prId,
    candidateId,
    expectedSource: source,
    decision: 'approve',
    reason: '',
    expectedRevision: revision
  });
/** 多级审批的阶段「复核」：指定这些审核人，所需 1 人（初始化的默认策略是版本 1、阶段标识 `review`）。 */
const reviewStage = (reviewers: string[]) => ({
  type: 'policy',
  stages: [{ id: 'review', name: '复核', minimum: 1, reviewers, after: [] }],
  expectedVersion: 1
});

test(
  '成员与权限：每名成员一行、一个角色下拉，五个预置账号分别显示为管理员、合并者、编辑者、审核者、只读成员，自己那行标「你」；下拉里五个角色各带一句说明，另有「自定义…」；没有六列权限复选框，没有改动的行保存不可用（AC#1）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    await openMembers(page, admin);
    await expect(page.getByTestId('member-row')).toHaveCount(5);
    for (const role of roleIds) {
      const account = fixture.accounts[role];
      const row = rowOf(page, account.id);
      await expect(row).toHaveAttribute('data-role', role);
      await expect(roleSelect(row)).toHaveJSProperty('value', role);
      await expect(row.locator('td').first()).toContainText(account.email);
      await expect(row.getByTestId('member-save')).toBeDisabled();
    }
    await expect(rowOf(page, admin.id).locator('td').first()).toContainText(t('你'));
    await expect(rowOf(page, editor.id).locator('td').first()).not.toContainText(t('你'));
    // 五个角色各带一句说明，另有「自定义…」
    const options = roleSelect(rowOf(page, editor.id)).locator('ui-select-item');
    await expect(options).toHaveText([...roleIds.map(optionText), t('自定义…')]);
    // 页面上没有六列权限复选框：表头只有成员、角色、操作，行里没有复选框；自己那行没有移除
    const table = page.getByTestId('member-row').first().locator('xpath=ancestor::table');
    await expect(table.locator('thead th')).toHaveText([t('成员'), t('角色'), t('操作')]);
    await expect(page.getByTestId('member-row').getByRole('checkbox', { includeHidden: true })).toHaveCount(0);
    await expect(rowOf(page, admin.id).getByTestId('member-remove')).toHaveCount(0);
    await expect(page.getByTestId('member-remove')).toHaveCount(4);
  }
);

test(
  '成员与权限：打开后断网，名单仍在，下拉、保存与移除都保留、可聚焦并读出离线的原因，不排队任何修改；恢复联网后不刷新即可用（AC#1）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    await openMembers(page, admin);
    const commands: string[] = [];
    page.on('request', item => {
      if (item.method() === 'POST' && item.url().includes('/commands')) commands.push(item.url());
    });
    const row = rowOf(page, editor.id);
    // 选好角色但还没保存，之后断网：保存也保留、读出原因
    await chooseItem(roleTrigger(row), 'viewer');
    await expect(row.getByTestId('member-save')).toBeEnabled();
    // 焦点留在下拉里时页面会等失焦再重绘：先让焦点离开，断网的重绘才不被推迟
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await whileOffline(page, async () => {
      await expect(roleTrigger(row)).toHaveAttribute('aria-disabled', 'true');
      await expect(page.getByTestId('member-row')).toHaveCount(5);
      const controls = {
        'member-role': roleTrigger(row),
        'member-save': row.getByTestId('member-save'),
        'member-remove': row.getByTestId('member-remove')
      };
      for (const [testid, control] of Object.entries(controls)) {
        await expect(control, testid).toHaveAttribute('aria-disabled', 'true');
        await control.focus();
        await expect(control, testid).toBeFocused();
        const reason = page.locator(`[id="${await control.getAttribute('aria-describedby')}"]`);
        await expect(reason, testid).toHaveText(t('离线时不能修改成员与权限，联网后可用'));
      }
      // 点击不起作用：不弹确认框，不发命令
      await row.getByTestId('member-save').dispatchEvent('click');
      await row.getByTestId('member-remove').dispatchEvent('click');
      await expect(confirmBox(page)).toHaveCount(0);
    });
    expect(commands).toEqual([]);
    // 恢复联网后不刷新即可用，没保存的选择还在
    await expect(roleTrigger(row)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(row.getByTestId('member-save')).toBeEnabled();
    await expect(roleSelect(row)).toHaveJSProperty('value', 'viewer');
    expect(await permissionsOf(page, fixture, editor.id)).toEqual(sorted(fixture.permissions.editor));
  }
);

test(
  '成员与权限：离线冷启动，页面写明成员与权限需要联网、不显示名单；恢复联网后不刷新即载入名单（AC#1）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await openMembers(page, fixture.accounts.admin);
    // 本页的外壳与分包进离线缓存之后，新标签页离线冷启动
    await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
    await offlineShellCached(page);
    const here = page.url();
    await page.context().setOffline(true);
    const tab = await page.context().newPage();
    await tab.goto(here);
    await expect(tab.getByTestId('members-offline')).toHaveText(t('成员与权限需要联网，联网后自动载入名单'));
    await expect(tab.getByTestId('member-row')).toHaveCount(0);
    await expect(tab.locator('body')).not.toContainText(fixture.accounts.editor.email);
    await page.context().setOffline(false);
    await expect(tab.getByTestId('member-row')).toHaveCount(5, { timeout: 30_000 });
    await tab.close();
  }
);

test(
  '成员与权限：权限组合不等于任何角色的成员显示为「自定义」，展开后六项权限与实际一致、查看恒为勾选且不能取消；补勾编辑与审核后保存，该行变为合并者，其他成员的角色不变（AC#2）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 自定义成员（ADMIN-US-225 不预置）：管理员会话调用改角色命令，查看、评论、合并权
    await act(page, fixture.workbench, memberCommand(editor.id, ['read', 'comment', 'merge'], 1));
    await openView(page, '成员与权限');
    const row = rowOf(page, editor.id);
    await expect(row).toHaveAttribute('data-role', 'custom');
    await expect(roleSelect(row)).toHaveJSProperty('value', 'custom');
    await expect(roleOption(row, 'custom')).toHaveText(t('自定义'));
    // 展开折叠区：六项权限的勾选与实际一致
    const area = row.getByTestId('member-custom');
    await area.locator('summary').click();
    const box = (permission: string) => area.locator(`[data-permission="${permission}"]`);
    for (const [permission, checked] of [
      ['read', true],
      ['edit', false],
      ['comment', true],
      ['review', false],
      ['merge', true],
      ['manage', false]
    ] as const) {
      if (checked) await expect(box(permission), permission).toBeChecked();
      else await expect(box(permission), permission).not.toBeChecked();
    }
    await expect(box('read')).toBeDisabled();
    // 补勾编辑与审核，保存
    await box('edit').check();
    await expect(box('edit')).toBeChecked();
    await box('review').check();
    await expect(box('review')).toBeChecked();
    await row.getByTestId('member-save').click();
    await expect(confirmBox(page)).toContainText(t('自定义'));
    await expect(confirmBox(page)).toContainText(t('合并者'));
    await confirm(page);
    await expect(row).toHaveAttribute('data-role', 'merger');
    for (const role of ['admin', 'merger', 'reviewer', 'viewer'] as const)
      await expect(rowOf(page, fixture.accounts[role].id), role).toHaveAttribute('data-role', role);
    expect(await permissionsOf(page, fixture, editor.id)).toEqual(sorted(fixture.permissions.merger));
  }
);

test(
  '成员与权限：管理员把编辑者改为只读成员并确认：确认框写明不能编辑与推送、未推送的修改保留；编辑者不刷新，账号菜单里的角色变为只读成员；他以原会话直接调用被服务端拒绝；审计新增一条，含操作者、原角色与新角色（AC#3）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const { admin, editor } = fixture.accounts;
    const side = await accountContext(browser, baseURL, editor);
    await enterWorkbench(side.page);
    await expect(side.page.getByTestId('account-role')).toHaveText(t('我的角色：{v0}', { v0: t('编辑者') }), {
      timeout: 15_000
    });
    await openMembers(page, admin);
    const before = await ledger(page, fixture);
    await propose(page, editor.id, 'viewer');
    await expect(confirmBox(page)).toContainText(editor.email);
    await expect(effectOf(page, 'no-edit')).toHaveText(
      t('{v0} 将不能编辑与推送；对方设备上未推送的修改会保留', { v0: editor.email })
    );
    await confirm(page);
    await expect(rowOf(page, editor.id)).toHaveAttribute('data-role', 'viewer');
    // 编辑者不刷新：账号菜单里的角色随授权快照变为只读成员
    await expect(side.page.getByTestId('account-role')).toHaveText(t('我的角色：{v0}', { v0: t('只读成员') }), {
      timeout: 15_000
    });
    // 以原会话直接调用（建分支需要编辑权）：被服务端拒绝，空间不变
    const head = (await state(page, fixture, fixture.workbench)).head;
    await expectForbidden(side.page, fixture, fixture.workbench, {
      type: 'task',
      id: `after-${randomUUID()}`,
      name: '降为只读之后的分支',
      expectedHead: head
    });
    // 审计新增一条：操作者、成员、原角色与新角色
    const after = await ledger(page, fixture);
    expect(after.audit).toBe(before.audit + 1);
    const event = (await state(page, fixture, fixture.workbench)).audit.at(-1)!;
    expect(event).toMatchObject({ action: 'member', actorId: admin.id });
    expect(event.details).toMatchObject({
      userId: editor.id,
      permissions: ['read'],
      active: true,
      result: { previousPermissions: fixture.permissions.editor, previousActive: true }
    });
    await side.context.close();
  }
);

test(
  '成员与权限：有两名管理员时其中一名把自己改为编辑者并确认：确认框写明保存后不能再管理成员与主干保护；保存后不再显示成员表，侧栏「设置」组整组消失，账号菜单里的角色变为编辑者（AC#3）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    const { admin, merger } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    await act(page, fixture.workbench, memberCommand(merger.id, fixture.permissions.admin, 1));
    await openView(page, '成员与权限');
    await expect(rowOf(page, merger.id)).toHaveAttribute('data-role', 'admin');
    await propose(page, admin.id, 'editor');
    await expect(effectOf(page, 'self-manage')).toHaveText(t('保存后你将不能再管理成员与主干保护'));
    await confirm(page);
    await expect(page.getByTestId('member-row')).toHaveCount(0, { timeout: 15_000 });
    for (const key of settingsMenu) await expect(page.getByTestId(key), key).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('account-role')).toHaveText(t('我的角色：{v0}', { v0: t('编辑者') }), {
      timeout: 15_000
    });
    expect(await permissionsOf(page, fixture, admin.id)).toEqual(sorted(fixture.permissions.editor));
  }
);

test(
  '成员与权限：多级审批下合并者已批准一条变更请求，管理员把他改为编辑者：确认框另写明批准失效与阶段「复核」还剩 1 名合格审核者；保存后合并被拒；改回合并者后原批准不恢复，重新批准才计入（AC#4）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, merger, editor, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 阶段「复核」指定合并者丙与审核者戊，所需 1 人
    await act(page, fixture.workbench, reviewStage([merger.id, reviewer.id]));
    const author = await accountContext(browser, baseURL, editor);
    const approver = await accountContext(browser, baseURL, merger);
    const { prId, source } = await submittedPr(author.page, editor.id, fixture, `request-${randomUUID().slice(0, 8)}`);
    const candidateId = await previewOf(approver.page, fixture, prId);
    await approve(approver.page, fixture, prId, candidateId, source);
    await openView(page, '成员与权限');
    await propose(page, merger.id, 'editor');
    await expect(effectOf(page, 'approvals')).toHaveText(
      t('{v0} 已有的批准会失效；之后改回原角色，原来的批准也不会恢复', { v0: merger.email })
    );
    await expect(effectOf(page, 'stage')).toHaveText(
      t('{v0} 是阶段「{v1}」的指定审核人，改后该阶段还剩 {v2} 名合格审核者', { v0: merger.email, v1: '复核', v2: 1 })
    );
    await confirm(page);
    await expect(rowOf(page, merger.id)).toHaveAttribute('data-role', 'editor');
    // 批准不再计入：合并被拒，主干不变
    const target = (await state(page, fixture, fixture.workbench)).head;
    const merge = { type: 'merge', prId, candidateId, expectedSource: source, expectedTarget: target };
    expect((await api(page, fixture.workbench, merge)).status).toBe(409);
    expect((await state(page, fixture, fixture.workbench)).head).toBe(target);
    // 改回合并者：原批准不恢复
    await propose(page, merger.id, 'merger');
    await confirm(page);
    await expect(rowOf(page, merger.id)).toHaveAttribute('data-role', 'merger');
    expect((await api(page, fixture.workbench, merge)).status).toBe(409);
    // 他重新批准才计入
    await approve(approver.page, fixture, prId, candidateId, source, 1);
    await act(page, fixture.workbench, merge);
    expect((await state(page, fixture, fixture.workbench)).head).not.toBe(target);
    await author.context.close();
    await approver.context.close();
  }
);

test(
  '成员与权限：没有合并权的自定义管理者看到合并者与管理员选项不可选、权限比自己多的两行停用并写明原因；唯一的管理员自己那行停用；绕过界面直接调用都被服务端拒绝，成员与审计没有变化（AC#5）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const { admin, merger, editor, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 自定义管理者丙（ADMIN-US-225 不预置）：查看、编辑、评论、审核与成员管理，没有合并权
    const bingPermissions = ['read', 'edit', 'comment', 'review', 'manage'];
    await act(page, fixture.workbench, memberCommand(reviewer.id, bingPermissions, 1));
    const bing = await accountContext(browser, baseURL, reviewer);
    await enterWorkbench(bing.page);
    await openView(bing.page, '成员与权限');
    // 丙：给编辑者行选合并者或管理员，选项保留但不可选，写明不能授予自己没有的权限
    const own = rowOf(bing.page, editor.id);
    for (const role of ['admin', 'merger'] as const) {
      const option = roleOption(own, role);
      await expect(option, role).toBeDisabled();
      await expect(option, role).toContainText(t('不能授予自己没有的权限'));
    }
    for (const role of ['editor', 'reviewer', 'viewer'] as const) await expect(roleOption(own, role)).toBeEnabled();
    // 甲与合并者那两行：下拉与移除停用并写明不能调整权限比自己多的成员
    for (const id of [admin.id, merger.id]) {
      const row = rowOf(bing.page, id);
      await expect(roleTrigger(row), 'member-role').toHaveAttribute('aria-disabled', 'true');
      await expect(row.getByTestId('member-remove'), 'member-remove').toHaveAttribute('aria-disabled', 'true');
      await expect(row.getByTestId('member-reason')).toHaveText(t('不能调整权限比自己多的成员'));
    }
    // 甲：自己那行的角色下拉停用，丙持有成员管理也不算
    await openView(page, '成员与权限');
    const ownRow = rowOf(page, admin.id);
    await expect(roleTrigger(ownRow)).toHaveAttribute('aria-disabled', 'true');
    await expect(ownRow.getByTestId('member-reason')).toHaveText(
      t('工作台里至少要保留一名管理员（六项权限俱全），要先把另一名成员设为管理员')
    );
    // 去掉界面限制后直接调用：服务端都拒绝，成员与审计没有变化
    const before = await ledger(page, fixture);
    // 平台的调整权限命令先查「最后一名持六项权限的成员」（US-341 AC#1），再查权限比自己多（ADMIN-US-290 阶段 M 的 M16(d)）：
    // 丙降级唯一的管理员得到 409 state，不再是 403 forbidden；界面上这一行本来就停用（见上）
    await expectRefused(bing.page, fixture, memberCommand(admin.id, fixture.permissions.editor, 1), 409, 'state');
    await expectRefused(bing.page, fixture, memberCommand(merger.id, fixture.permissions.editor, 1), 403, 'forbidden');
    await expectRefused(bing.page, fixture, memberCommand(merger.id, [], 1, false), 403, 'forbidden');
    await expectRefused(page, fixture, memberCommand(admin.id, fixture.permissions.editor, 1), 409, 'state');
    await expectRefused(page, fixture, memberCommand(admin.id, fixture.permissions.admin, 1, false), 409, 'state');
    expect(await ledger(page, fixture)).toEqual(before);
    await bing.context.close();
  }
);

test(
  '成员与权限：两名管理员互相降级只有先到的成功，后到的一条被拒；剩下的那名管理员自己那行同样停用，写明要先把另一名成员设为管理员，直接调用降级或移除自己都被拒（AC#5）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const { admin, merger } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    await act(page, fixture.workbench, memberCommand(merger.id, fixture.permissions.admin, 1));
    const other = await accountContext(browser, baseURL, merger);
    await enterWorkbench(other.page);
    await openView(page, '成员与权限');
    // 先到的一条：甲把乙（另一名管理员）改为编辑者
    await propose(page, merger.id, 'editor');
    await confirm(page);
    await expect(rowOf(page, merger.id)).toHaveAttribute('data-role', 'editor');
    // 后到的一条：乙拿着自己看到的授权代次回头降级甲，在授权处就被拒
    const before = await ledger(page, fixture);
    await expectRefused(other.page, fixture, memberCommand(admin.id, fixture.permissions.editor, 1), 403, 'forbidden');
    // 剩下的那名管理员：自己那行停用并写明原因；直接调用降级或移除自己都被拒
    const row = rowOf(page, admin.id);
    await expect(roleTrigger(row)).toHaveAttribute('aria-disabled', 'true');
    await expect(row.getByTestId('member-reason')).toHaveText(
      t('工作台里至少要保留一名管理员（六项权限俱全），要先把另一名成员设为管理员')
    );
    await expectRefused(page, fixture, memberCommand(admin.id, fixture.permissions.editor, 1), 409, 'state');
    await expectRefused(page, fixture, memberCommand(admin.id, [], 1, false), 409, 'state');
    expect(await ledger(page, fixture)).toEqual(before);
    await other.context.close();
  }
);

test(
  '成员与权限：两名管理员先后保存同一成员的不同角色，后保存的一方被拒并提示已被修改，该行显示最新角色、他选的角色仍保留，不覆盖（AC#5）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const { admin, merger, editor } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    await act(page, fixture.workbench, memberCommand(merger.id, fixture.permissions.admin, 1));
    const second = await accountContext(browser, baseURL, merger);
    await enterWorkbench(second.page);
    await openView(second.page, '成员与权限');
    await openView(page, '成员与权限');
    // 乙先选好角色并打开确认框：确认框带着这一刻的授权代次
    await propose(second.page, editor.id, 'viewer');
    // 甲先把同一名成员改为审核者并保存
    await propose(page, editor.id, 'reviewer');
    await confirm(page);
    await expect(rowOf(page, editor.id)).toHaveAttribute('data-role', 'reviewer');
    // 乙确认：被拒，提示已被修改，该行显示最新角色，他选的角色仍保留，成员没有被覆盖
    await confirmBox(second.page).getByTestId('member-confirm-submit').click();
    const row = rowOf(second.page, editor.id);
    await expect(row).toHaveAttribute('data-role', 'reviewer');
    await expect(row.getByTestId('member-stale')).toHaveText(
      t('已被其他管理员修改，显示的是最新角色，你的操作没有生效；你的选择还在，核对后可以重新保存')
    );
    await expect(roleSelect(row)).toHaveJSProperty('value', 'viewer');
    await expect(row.getByTestId('member-save')).toBeEnabled();
    expect(await permissionsOf(page, fixture, editor.id)).toEqual(sorted(fixture.permissions.reviewer));
    const changes = (await state(page, fixture, fixture.workbench)).audit.filter(
      event => event.action === 'member' && event.details['userId'] === editor.id
    );
    expect(changes.map(event => event.actorId)).toEqual([admin.id]);
    await second.context.close();
  }
);

test(
  '成员与权限：移除合并者丁：确认框写明失去全部权限、批准失效、阶段还剩 1 名合格审核者、设备上未推送的修改锁定与名下进行中的分支数、变更请求数；确认后丁从成员表消失，分支与变更请求仍在，原会话调用被拒、读取投影返回空，审计新增一条（AC#6）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    test.slow();
    const fixture = await roleFixture(request);
    const wb = fixture.workbench;
    const { admin, merger, reviewer } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const ding = await accountContext(browser, baseURL, merger);
    const wu = await accountContext(browser, baseURL, reviewer);
    // 丁名下：一条已合并的分支（先按默认审批合并），两条进行中的分支，其中一条有进行中的变更请求
    const merged = await submittedPr(ding.page, merger.id, fixture, `merged-${randomUUID().slice(0, 8)}`);
    const preview = await previewOf(ding.page, fixture, merged.prId);
    await approve(wu.page, fixture, merged.prId, preview, merged.source);
    await act(page, wb, {
      type: 'merge',
      prId: merged.prId,
      candidateId: preview,
      expectedSource: merged.source,
      expectedTarget: (await state(page, fixture, wb)).head
    });
    const reviewing = await submittedPr(ding.page, merger.id, fixture, `reviewing-${randomUUID().slice(0, 8)}`);
    const head = (await state(page, fixture, wb)).head;
    await act(ding.page, wb, {
      type: 'task',
      id: `idle-${randomUUID().slice(0, 8)}`,
      name: '进行中的分支',
      expectedHead: head
    });
    // 多级审批的阶段「复核」指定丁与戊，所需 1 人
    await act(page, wb, reviewStage([merger.id, reviewer.id]));
    await openView(page, '成员与权限');
    const before = await ledger(page, fixture);
    await rowOf(page, merger.id).getByTestId('member-remove').click();
    await expect(confirmBox(page)).toBeVisible();
    await expect(confirmBox(page)).toContainText(t('{v0} 将失去工作台的全部权限，账号仍可登录', { v0: merger.email }));
    await expect(effectOf(page, 'no-edit')).toHaveText(
      t('{v0} 设备上未推送的修改不会上传，锁定保留在那台设备上', { v0: merger.email })
    );
    await expect(effectOf(page, 'approvals')).toHaveText(t('{v0} 已有的批准会失效', { v0: merger.email }));
    await expect(effectOf(page, 'stage')).toHaveText(
      t('{v0} 是阶段「{v1}」的指定审核人，移除后该阶段还剩 {v2} 名合格审核者', { v0: merger.email, v1: '复核', v2: 1 })
    );
    await expect(effectOf(page, 'owned')).toHaveText(
      t(
        '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: 2, v1: 1 }
      )
    );
    await confirm(page);
    await expect(rowOf(page, merger.id)).toHaveCount(0);
    // 丁从成员表消失；他的分支与变更请求仍在
    const after = await ledger(page, fixture);
    expect(after.members.map(member => member.id)).not.toContain(merger.id);
    expect(after.audit).toBe(before.audit + 1);
    const snapshot = await state(page, fixture, wb);
    expect(snapshot.tasks.length).toBeGreaterThanOrEqual(3);
    expect(snapshot.prs.map(item => item.id)).toEqual(expect.arrayContaining([merged.prId, reviewing.prId]));
    const event = snapshot.audit.at(-1)!;
    expect(event).toMatchObject({ action: 'member', actorId: admin.id });
    expect(event.details).toMatchObject({
      userId: merger.id,
      permissions: [],
      active: false,
      result: { previousPermissions: fixture.permissions.merger, previousActive: true }
    });
    // 丁以原会话调用工作台的任何命令都被拒，读取投影返回空
    await expectRefused(
      ding.page,
      fixture,
      { type: 'task', id: `after-${randomUUID()}`, name: '移除之后', expectedHead: snapshot.head },
      403,
      'forbidden'
    );
    expect(await rest(ding.page, fixture, `admin_workspaces?${scope(wb)}&select=*`)).toEqual({ status: 200, body: [] });
    // 确认框写明的出路是真的：有合并权的成员可以关闭他的变更请求
    const pr = snapshot.prs.find(item => item.id === reviewing.prId)!;
    await act(page, wb, { type: 'pr_state', prId: reviewing.prId, status: 'closed', expectedRevision: pr.revision });
    await ding.context.close();
    await wu.context.close();
  }
);

test(
  '成员与权限：没有成员管理权的编辑者与合并者，侧栏没有「设置」组与成员与权限；绕过界面直接调用改角色与移除（含把自己改成管理员）都被服务端以无权限拒绝，成员与审计没有变化（AC#7）',
  bilingual,
  async ({ page, browser, baseURL, request }) => {
    const fixture = await roleFixture(request);
    const { admin, merger, editor, viewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const other = await accountContext(browser, baseURL, merger);
    await enterWorkbench(other.page);
    for (const [side, self] of [
      [page, editor],
      [other.page, merger]
    ] as const) {
      // 菜单随授权快照出现：等工作台里的其他入口出现之后，设置组的四项一项都没有
      await expect(side.getByTestId('space-changes').first()).toBeVisible();
      for (const key of settingsMenu) await expect(side.getByTestId(key), key).toHaveCount(0);
      const before = await ledger(side, fixture);
      await expectRefused(side, fixture, memberCommand(self.id, fixture.permissions.admin, 1), 403, 'forbidden');
      await expectRefused(side, fixture, memberCommand(viewer.id, [], 1, false), 403, 'forbidden');
      await expectRefused(side, fixture, memberCommand(admin.id, fixture.permissions.viewer, 1), 403, 'forbidden');
      expect(await ledger(side, fixture)).toEqual(before);
    }
    await other.context.close();
  }
);

test(
  '成员与权限：英文界面下菜单项、页面标题与账号菜单里的角色都用工作台的英文词条（AC#9）',
  bilingual,
  async ({ page, request }) => {
    const fixture = await roleFixture(request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await showSettings(page);
    await expect(page.getByTestId('space-members').first()).toContainText(t('成员与权限'));
    await openView(page, '成员与权限');
    await expect(
      page.locator('.collaboration').getByRole('heading', { name: t('成员与权限'), exact: true })
    ).toBeVisible();
    await accountMenu(page).click();
    await expect(page.getByTestId('account-role')).toHaveText(t('我的角色：{v0}', { v0: t('管理员') }));
  }
);
