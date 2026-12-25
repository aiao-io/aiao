import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import { roleFixture, type Role, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  branchChip,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  exchangeCommit,
  expectForbidden,
  expireIdentity,
  login,
  mainRecords,
  mergeToMain,
  openPr,
  openPushBox,
  openVersionByAddress,
  openView,
  pushBranch,
  pushDialog,
  rows,
  scope,
  state,
  syncAction,
  syncGroup,
  t
} from '../support/index.js';
import { expectCatalogOnly, expectNoRetiredTerms } from '../support/terms.js';

/**
 * 停用词走查（ADMIN-US-228 AC#1、AC#5、AC#6、AC#8）：五个角色各走一遍工作台的分区，页面与可访问名称里不出现停用说法；中文与英文各一遍
 * （`@bilingual`，英文项目按英文停用说法查）。按 D-30 本轮只在 React（`react`、`react-en`）上验收。用户录入的内容（分支名、标题、记录值，
 * 带 `data-user-content`）不查。
 *
 * 依赖的 testid：同步组 `workbench-sync-group`、同步按钮 `sync-action`、`sync-status`；芯片 `branch-chip`、`branch-menu`、`branch-new`、
 * `branch-dialog`；推送弹窗 `push-dialog`、`dialog-close`；空态 `space-empty-state`；变更请求页的 `pr-merge`、`pr-merge-reason`；
 * 「我的修改」页的历史页签 `history-page`、`history-row`（待拉取的是 `my-changes-incoming-row`）。
 */

const roles: readonly Role[] = ['admin', 'merger', 'editor', 'reviewer', 'viewer'];

/**
 * 走查一屏：没有停用说法；英文一遍另查产品文案全部来自词条目录（界面上除用户内容外没有汉字，{@link expectCatalogOnly}）。
 *
 * @param entered - 用例自己录入、可能出现在可访问名称里的用户内容
 */
async function audit(page: Page, entered: readonly string[] = []) {
  await expectNoRetiredTerms(page, undefined, entered);
  await expectCatalogOnly(page, entered);
}
/** 管理员经命令入口改编辑者的成员资格（与「成员与权限」页的保存同一条命令）。 */
async function setEditor(admin: Page, fixture: RoleFixture, permissions: readonly string[], active: boolean) {
  const [membership] = await rows<{ generation: number }>(
    admin,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
  );
  await act(admin, fixture.workbench, {
    type: 'member',
    userId: fixture.accounts.editor.id,
    permissions,
    active,
    expectedGeneration: membership!.generation
  });
}

/** 走过这个角色能进的每个分区；成员与权限只有管理员有菜单项。 */
async function walk(page: Page, role: Role) {
  await audit(page);
  for (const view of ['我的修改', '变更请求', '历史', '审计', '通知'] as const) {
    await openView(page, view);
    await audit(page);
  }
  if (role === 'admin') {
    for (const view of ['成员与权限', '邀请成员', '邀请记录', '主干保护'] as const) {
      await openView(page, view);
      await expect(page.getByTestId('space-page')).toBeVisible();
      await audit(page);
    }
  }
  // 打开拉取与推送的停用说明（悬停提示与读屏描述都在可访问名称里）
  await expect(syncGroup(page)).toBeVisible();
  await audit(page);
}

for (const role of roles)
  test(
    `停用词走查：${role} 走过实体页、我的修改、变更请求、历史与审计、通知（管理员另有设置组四页），没有停用说法（AC#1，按 D-30 只在 React 上验收）`,
    bilingual,
    async ({ page }) => {
      const fixture = await roleFixture(page.request);
      await login(page, fixture.accounts[role]);
      await enterWorkbench(page);
      await walk(page, role);
    }
  );

test(
  '停用词走查：实体空态、分支上有未推送的修改、芯片下拉与新建分支对话框、推送弹窗、离线时，没有停用说法（AC#1，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const walked = ['走查', '走查的记录'];
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 新工作台的实体页是空态（编辑者：列表内置的实体空态，三端一致）
    await openView(page, '分支');
    await expect(page.getByTestId('entity-empty-state').first()).toBeVisible({ timeout: 20_000 });
    await audit(page, walked);
    await createTask(page, '走查');
    await createRecord(page, '资产分类', { 分类名: '走查的记录' });
    await audit(page, walked);
    await branchChip(page).click();
    await expect(page.getByTestId('branch-menu')).toBeVisible();
    await audit(page, walked);
    await page.getByTestId('branch-new').click();
    await expect(page.getByTestId('branch-dialog')).toBeVisible();
    await audit(page, walked);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('branch-dialog')).toHaveCount(0);
    // 推送弹窗：列出未推送的修改、说明框与「推送到 〈分支〉」；不推送，关掉弹窗（即取消），仍在原页面
    await openPushBox(page);
    await audit(page, walked);
    await pushDialog(page).getByTestId('dialog-close').click();
    await expect(pushDialog(page)).toHaveCount(0);
    await page.context().setOffline(true);
    await expect(page.getByTestId('sync-status')).toHaveText(t('离线'));
    await audit(page, walked);
    await openView(page, '我的修改');
    await audit(page, walked);
    await page.context().setOffline(false);
  }
);

test(
  '批准尚未凑齐的变更请求：没有合并权的编辑者绕过界面调用合并被拒（403 forbidden），合并者的「合并到主干」停用并写明缺少有效批准、直接调用同样被拒（approval），主干不变，文案用新词（AC#5，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '待批准');
    await createRecord(page, '资产分类', { 分类名: '待批准的分类' });
    await pushBranch(page);
    await createPr(page);
    const prId = new URL(page.url()).pathname.split('/').at(-1)!;
    const current = await state(page, fixture, space);
    const pr = current.prs.find(item => item.id === prId)!;
    const candidate = current.candidates[pr.candidateId!]!;
    const merge = {
      type: 'merge',
      prId,
      candidateId: candidate.id,
      expectedSource: candidate.source,
      expectedTarget: current.head
    };
    // 编辑者没有合并权：服务端以无权限拒绝，工作台不变
    await expectForbidden(page, fixture, space, merge);

    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await enterWorkbench(merger.page);
    await openPr(merger.page, /^待批准 · /);
    const button = merger.page.getByTestId('pr-merge');
    await expect(button).toHaveAttribute('aria-disabled', 'true', { timeout: 20_000 });
    await expect(merger.page.getByTestId('pr-merge-reason')).toHaveText(t('缺少当前合并预览的有效批准'));
    // 停用的入口保留、可聚焦：按下不发请求，焦点移到合并条件清单上的那一项
    await button.focus();
    await button.press('Enter');
    await expect(merger.page.locator('#merge-condition-stages')).toBeFocused();
    await audit(merger.page, ['待批准', '待批准的分类']);
    // 合并者绕过界面直接调用：服务端按合并条件拒绝（缺少有效批准），与界面上的原因同一句
    const before = (await state(merger.page, fixture, space)).head;
    const refused = await api(merger.page, space, merge);
    expect(refused.status, JSON.stringify(refused.body)).toBeGreaterThanOrEqual(400);
    expect(refused.body['error']).toBe('approval');
    expect((await state(merger.page, fixture, space)).head).toBe(before);
    expect(await mainRecords(merger.page, fixture, space)).not.toContain('待批准的分类');
    await merger.context.close();
  }
);

test(
  '名称、标题与说明里含旧词的分支与变更请求：用户录入的内容原样显示、英文界面不翻译，周围的产品文案用新词；合并进主干的那个版本在历史里写「合并：〈原标题〉」并标合并人（AC#6，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const branch = '团队空间的任务：直接推送草稿 PR';
    const record = '共享数据里的候选 Draft';
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await createTask(page, branch);
    await createRecord(page, '资产分类', { 分类名: record });
    // 芯片上的分支名原样显示，旁边是新词
    await expect(branchChip(page)).toContainText(branch);
    await audit(page, [branch, record]);
    await pushBranch(page);
    await mergeToMain(page);
    await audit(page, [branch, record]);
    // 历史页签：主干上的那个版本写「合并：〈原标题〉」与合并人，标题不经翻译（本机已落地到这次合并，不在待拉取里：经地址按标识打开）
    await openView(page, '历史');
    const merged = await openVersionByAddress(page, (await state(page, fixture, fixture.workbench)).head);
    await expect(merged).toContainText(t('合并：{v0}', { v0: branch }), { timeout: 20_000 });
    await expect(merged).toContainText(t('{v0}：{v1}', { v0: t('合并人'), v1: fixture.accounts.admin.email }));
    await audit(page, [branch, record]);
    expect(await mainRecords(page, fixture, fixture.workbench)).toContain(record);
  }
);

test(
  '停用词走查：降为只读成员、被移出工作台、此设备上锁定的副本，以及本机身份过期时离线重开的登录门禁，报错与说明都没有停用说法、全部来自词条目录（AC#1 的撤权、锁定与离线，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const walked = ['撤权走查', '撤权走查的记录'];
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, walked[0]);
    await createRecord(page, '资产分类', { 分类名: walked[1] });
    // 离线：本机身份过期后离线重开，全站登录门禁只给登录入口
    await page.context().setOffline(true);
    await expireIdentity(page);
    await page.reload();
    await expect(page).toHaveURL(/\/login\?redirect=/);
    await expect(page.getByRole('button', { name: t('登录'), exact: true })).toBeVisible();
    await audit(page, walked);
    // 联网后登录页以本机会话确认同一账号，回到原来的地址（ADMIN-US-237）
    await page.context().setOffline(false);
    await page.reload();
    await expect(branchChip(page)).toContainText(walked[0], { timeout: 80_000 });
    // 撤权：管理员把我改为只读成员，推送停用的原因、实体页的只读说明与「需要处理」的条目
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    await enterWorkbench(admin.page);
    await setEditor(admin.page, fixture, ['read'], true);
    await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 });
    await audit(page, walked);
    await openView(page, '我的修改');
    await expect(page.getByTestId('attention-item')).toHaveCount(1, { timeout: 30_000 });
    await audit(page, walked);
    // 被移出：无权访问页写明已不是成员、副本已锁定；「此设备上的数据」里那份副本标为已锁定
    await setEditor(admin.page, fixture, fixture.permissions.editor, false);
    const unavailable = page.locator('[data-testid="space-unavailable"][data-reason="no-access"]');
    await expect(unavailable).toBeVisible({ timeout: 30_000 });
    await audit(page, walked);
    await page.getByTestId('space-left-notice').getByTestId('space-left-device-data').click();
    const copy = page.getByTestId('device-data').locator('[data-testid="device-data-row"][data-row-kind="workbench"]');
    await expect(copy).toHaveAttribute('data-state', 'locked');
    await audit(page, [...walked, fixture.workbench.name]);
    await admin.context.close();
  }
);

test(
  '升级前就已存在、名称标题与评论里含旧词的分支与变更请求（绕过界面先建好，再由别的成员打开）：分支名、标题、说明、评论与记录值原样显示、英文界面不翻译，周围的产品文案用新词；其中一条已合并的在历史里写「合并：〈原标题〉」并标合并人（AC#6，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer, merger } = fixture.accounts;
    const author = await accountContext(browser, baseURL, editor);
    const legacy = (title: string) => ({
      title,
      record: `${title}里的候选记录`,
      comment: `${title}：请把共享数据里的候选同步一下`
    });
    /** 以作者的会话建分支、推送一个版本、送审并留一条评论（升级前的数据由同一组命令写入）。 */
    const seeded = async (title: string) => {
      const id = `cr-${randomUUID()}`;
      const { head } = await state(author.page, fixture, space);
      const source = randomUUID();
      const words = legacy(title);
      await act(author.page, space, { type: 'task', id, name: title, expectedHead: head });
      await act(author.page, space, {
        type: 'upload',
        register: null,
        taskId: id,
        expectedHead: head,
        commits: [
          exchangeCommit(
            source,
            head,
            editor.id,
            title,
            diffRecords(
              {},
              { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: words.record } } },
              () => 'assets'
            )
          )
        ]
      });
      const result = await act(author.page, space, {
        type: 'submit',
        id,
        taskId: id,
        title,
        description: `${title}的说明：草稿 PR 走免审批`,
        expectedSource: source
      });
      await act(author.page, space, {
        type: 'thread',
        id: `thread-${id}`,
        prId: id,
        candidateId: null,
        recordId: null,
        field: null,
        body: words.comment,
        required: false,
        mentions: []
      });
      return { id, source, candidateId: String(result['candidateId']), ...words };
    };
    const open = await seeded('团队空间的任务 PR');
    const done = await seeded('直接推送的草稿 Task');
    // 已合并的那一条：审核者批准、合并者合并（都经命令入口）
    const yi = await accountContext(browser, baseURL, reviewer);
    await act(yi.page, space, {
      type: 'review',
      prId: done.id,
      candidateId: done.candidateId,
      expectedSource: done.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    await login(page, merger);
    await enterWorkbench(page);
    await act(page, space, {
      type: 'merge',
      prId: done.id,
      candidateId: done.candidateId,
      expectedSource: done.source,
      expectedTarget: (await state(page, fixture, space)).head
    });
    const entered = [open.title, open.record, open.comment, done.title, done.record, done.comment];
    // 变更请求页：标题、说明与评论原样显示
    await openPr(page, new RegExp(`^${open.title}`));
    await expect(page.getByText(open.title, { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`${open.title}的说明：草稿 PR 走免审批`, { exact: true })).toBeVisible();
    await expect(page.getByText(open.comment, { exact: true })).toBeVisible({ timeout: 20_000 });
    await audit(page, entered);
    // 历史页签：合并进主干的那个版本（还没拉取时在待拉取一组里）写「合并：〈原标题〉」并标合并人，不出现服务端写入的英文前缀
    await openView(page, '历史');
    const merged = page
      .getByTestId('history-page')
      .locator('[data-testid="history-row"], [data-testid="my-changes-incoming-row"]')
      .filter({ hasText: t('合并：{v0}', { v0: done.title }) });
    await expect(merged.first()).toBeVisible({ timeout: 20_000 });
    await expect(merged.first()).toContainText(t('{v0}：{v1}', { v0: t('合并人'), v1: merger.email }));
    await expect(merged.first()).not.toContainText(`Merge ${done.title}`);
    await audit(page, entered);
    await author.context.close();
    await yi.context.close();
  }
);
