import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { violations } from '../support/a11y.js';
import {
  accountContext,
  act,
  bilingual,
  branchChip,
  cancelUpdate,
  checkUpdates,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  fillSettled,
  insertCategory,
  issueInvitation,
  login,
  mergedElsewhere,
  notificationPanel,
  openBranchMenu,
  openNotifications,
  openPr,
  openPrTab,
  openView,
  prepareConflict,
  pullBranch,
  pushBranch,
  pushedElsewhere,
  showMainMenu,
  showSettings,
  syncGroup,
  t,
  updateBranch,
  updateConfirm
} from '../support/index.js';

/**
 * 协作页面的整页 axe 走查：变更请求、冲突处理、我的修改（修改与历史两个页签）、分支、审计与设置各页，在有真实内容时各扫一遍，零违规——
 * 列表有行、详情打开、对话框打开。每处扫描用 `expect.soft`：一处有违规也接着扫后面的，一次跑完看到全部。控件自身的走查见 `collaboration-controls.a11y.spec.ts`，外壳见 `e2e/app/admin-shell.a11y.spec.ts`。
 * 三个 Playwright 项目跑同一份文件，带 `@bilingual` 标签的在英文项目里再跑一遍。
 */

/** 协作界面的整页：外壳正文里由协作包画出的全部内容，不含弹在顶层的对话框。 */
const wholePage = '.collaboration';
/** 按 `data-testid` 的选择器（axe 的扫描范围用）。 */
const byTestId = (testid: string) => `[data-testid="${testid}"]`;
/** 别人的命令经实时通道到达、版本内容从云端读到：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };

/** 页面正文里没有还在载入的占位，再扫整页。 */
async function pageViolations(page: Page): Promise<string[]> {
  await expect(page.locator(`${wholePage} [data-loading]`)).toHaveCount(0, live);
  return violations(page, wholePage);
}

/** 经侧栏打开分支页，等页面出现。 */
async function openBranches(page: Page) {
  await showMainMenu(page);
  await page.getByTestId('space-branches').first().click();
  await expect(page).toHaveURL(/\/branches$/);
  await expect(page.getByTestId('branches-page')).toBeVisible();
}

test(
  '变更请求：送审对话框、对话页签（说明、讨论与合并条件）、改动页签（差异表与打开的评论框）、版本页签（展开一个版本）、列表、新建变更请求的选择框，以及审核者看到的审核区与通知面板 axe 零违规',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { editor, reviewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    // 另有一条已推送、未送审的分支：新建变更请求的选择框里有一行可选
    await pushedElsewhere(page, fixture, editor.id, '待送审的分支', insertCategory('待送审'));
    await createTask(page, '整页走查');
    await createRecord(page, '资产分类', { 分类名: '走查分类' });
    await pushBranch(page, '第一个版本');

    await branchChip(page).click();
    await page.getByTestId('branch-main-action').click();
    const submit = page.getByTestId('submit-dialog');
    await expect(submit.getByTestId('submit-dialog-title')).toHaveValue('整页走查');
    expect.soft(await violations(page, byTestId('submit-dialog')), '送审对话框').toEqual([]);
    await submit.getByTestId('submit-dialog-cancel').click();
    await expect(submit).toHaveCount(0);
    await createPr(page, '说明这次改了什么');

    // 改动页签：在名称那一行打开评论框，发表之后对话页签里有一条讨论
    await openPrTab(page, 'files');
    await page.locator('[data-testid="change-comment"][data-field="name"]').first().click(live);
    const composer = page.getByTestId('change-composer');
    await expect(composer.getByRole('textbox')).toBeFocused();
    expect.soft(await pageViolations(page), '改动页签').toEqual([]);
    await composer.getByRole('textbox').fill('名称请再核对');
    await composer.getByTestId('pr-comment').click();
    await expect(composer).toHaveCount(0, live);

    await openPrTab(page, 'conversation');
    await expect(page.getByTestId('pr-discussions')).toContainText('名称请再核对', live);
    await expect(page.getByTestId('pr-comment-form')).toBeVisible();
    expect.soft(await pageViolations(page), '作者的对话页签').toEqual([]);

    await openPrTab(page, 'commits');
    const versions = page.getByTestId('pr-history');
    await versions.locator('details[data-commit-id] > summary').first().click();
    await expect(versions.locator('details[data-commit-id] table').first()).toBeVisible(live);
    expect.soft(await pageViolations(page), '版本页签').toEqual([]);

    await openView(page, '变更请求');
    await expect(page.getByTestId('pull-row')).toHaveCount(1);
    expect.soft(await pageViolations(page), '变更请求列表').toEqual([]);
    await checkUpdates(page);
    await page.getByTestId('pulls-new').click();
    await expect(page.getByTestId('new-request-dialog').getByTestId('new-request-branch').first()).toBeVisible(live);
    expect.soft(await violations(page, byTestId('new-request-dialog')), '新建变更请求的选择框').toEqual([]);

    const reviewing = await accountContext(browser, baseURL, reviewer);
    await openPr(reviewing.page, `整页走查 · ${t('待审核')}`);
    await expect(reviewing.page.getByTestId('pr-approve')).toBeVisible(live);
    expect.soft(await pageViolations(reviewing.page), '审核者的对话页签').toEqual([]);
    await openNotifications(reviewing.page);
    await expect(notificationPanel(reviewing.page).getByTestId('notification-row').first()).toBeVisible(live);
    expect.soft(await violations(reviewing.page, byTestId('notification-panel')), '通知面板').toEqual([]);
    await reviewing.context.close();
  }
);

test(
  '冲突处理：变更请求里有一处同字段冲突，处理冲突的对话框在选择之前与选了手动填写之后 axe 零违规',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { editor, merger, reviewer } = fixture.accounts;
    await login(page, editor);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const baseline = await prepareConflict(
      {
        editor: { page, id: editor.id },
        merger: { page: mergerSide.page, id: merger.id },
        reviewer: { page: reviewerSide.page, id: reviewer.id }
      },
      fixture,
      fixture.workbench,
      randomUUID()
    );
    await openPr(page, `${baseline.pr.title} · ${t('待审核')}`);
    await expect(page.locator('#merge-condition-conflicts')).toContainText(
      t('还有 {v0} 处未解决的冲突', { v0: 1 }),
      live
    );
    await openPrTab(page, 'files');
    await expect(page.getByTestId('conflict-open')).toBeVisible(live);
    expect.soft(await pageViolations(page), '有冲突的改动页签').toEqual([]);
    await page.getByTestId('conflict-open').click();
    const dialog = page.getByTestId('conflict-dialog');
    await expect(dialog.getByTestId('conflict-item')).toHaveCount(1);
    expect.soft(await violations(page, byTestId('conflict-dialog')), '选择之前').toEqual([]);
    await dialog.getByTestId('conflict-custom').check();
    await expect(dialog.getByTestId('conflict-custom-input')).toBeVisible();
    expect.soft(await violations(page, byTestId('conflict-dialog')), '手动填写').toEqual([]);
    await mergerSide.context.close();
    await reviewerSide.context.close();
  }
);

test(
  '我的修改：修改页签（树形与列表两种清单、打开的记录详情）、放弃修改的确认框、历史页签（待拉取的版本与它的详情）axe 零违规',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '整页走查');
    await createRecord(page, '资产分类', { 分类名: '甲' });
    await createRecord(page, '资产分类', { 分类名: '乙' });
    // 历史页签只列待拉取的版本：另一账号向主干合并 1 个版本、这边检查更新，列表里才有一行
    const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '待拉的版本', insertCategory('待拉的分类'));
    await merger.context.close();
    await checkUpdates(page);

    await openView(page, '我的修改');
    const mine = page.getByTestId('my-changes');
    await expect(mine.getByTestId('my-changes-row')).toHaveCount(2);
    await mine.getByTestId('my-changes-row').first().click();
    await expect(mine.getByTestId('my-changes-detail')).toBeVisible();
    await expect(mine.getByTestId('my-changes-list')).toHaveAttribute('role', 'tree');
    expect.soft(await pageViolations(page), '修改页签的树形清单').toEqual([]);
    await mine.getByTestId('my-changes-view-mode').click();
    await expect(mine.getByTestId('my-changes-list')).toHaveAttribute('role', 'listbox');
    expect.soft(await pageViolations(page), '修改页签的列表清单').toEqual([]);

    await mine.getByTestId('my-changes-discard').click();
    const discard = page.getByTestId('my-changes-discard-dialog');
    await expect(discard.getByTestId('my-changes-discard-row').first()).toBeVisible();
    expect.soft(await violations(page, byTestId('my-changes-discard-dialog')), '放弃修改的确认框').toEqual([]);
    await discard.getByTestId('my-changes-discard-cancel').click();
    await expect(discard).toHaveCount(0);

    await openView(page, '历史');
    await mine.getByTestId('my-changes-incoming-row').first().click(live);
    await expect(mine.getByTestId('history-detail')).toBeVisible();
    await expect(mine.getByTestId('history-records')).toBeVisible(live);
    expect.soft(await pageViolations(page), '历史页签').toEqual([]);
  }
);

test(
  '分支：分支页（主干、我的、团队、已归档都有行）、查看改动的面板、改名与删除的对话框、分支菜单、更新分支的确认框 axe 零违规',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 0, 'none');
    const { admin, editor } = fixture.accounts;
    const adminSide = await accountContext(browser, baseURL, admin);
    await enterWorkbench(adminSide.page);
    await pushedElsewhere(adminSide.page, fixture, admin.id, '同事的分支', insertCategory('同事的分类'));
    await login(page, editor);
    await enterWorkbench(page);
    // 编辑者自己的三条：一条已合并（归档）、一条已推送、当前这条只在此设备
    await mergedElsewhere(adminSide.page, fixture, admin.id, '已合并的分支', insertCategory('已合并的分类'));
    await pushedElsewhere(page, fixture, editor.id, '已推送的分支', insertCategory('已推送的分类'));
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', live);
    await pullBranch(page);
    await createTask(page, '走查中的分支');
    await createRecord(page, '资产分类', { 分类名: '走查分类' });

    await openBranches(page);
    const branches = page.getByTestId('branches-page');
    const rowOf = (name: string) => branches.getByTestId('branch-row').filter({ hasText: name });
    await branches.getByTestId('branches-archived-filter').locator('[data-filter="all"]').click();
    for (const name of ['走查中的分支', '已推送的分支', '同事的分支', '已合并的分支'])
      await expect(rowOf(name), name).toHaveCount(1, live);
    expect.soft(await pageViolations(page), '分支页').toEqual([]);

    await rowOf('同事的分支').getByTestId('branch-row-changes').click();
    const panel = page.getByTestId('branch-changes-panel');
    await expect(panel.getByTestId('branch-changes-diff')).toBeVisible(live);
    await expect(panel.locator('[data-loading]')).toHaveCount(0, live);
    expect.soft(await violations(page, byTestId('branch-changes-panel')), '查看改动的面板').toEqual([]);
    await panel.locator('[data-action="close"]').click();
    await expect(panel).toHaveCount(0);

    await rowOf('已推送的分支').getByTestId('branch-row-rename').click();
    const rename = page.getByTestId('branch-row-dialog');
    await expect(rename.getByLabel(t('分支名称'), { exact: true })).toBeVisible();
    expect.soft(await violations(page, byTestId('branch-row-dialog')), '改名对话框').toEqual([]);
    await rename.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(rename).toHaveCount(0);

    await rowOf('已推送的分支').getByTestId('branch-row-delete').click();
    const remove = page.getByTestId('branch-delete-confirm');
    await expect(remove.getByTestId('branch-delete-line').first()).toBeVisible();
    expect.soft(await violations(page, byTestId('branch-delete-confirm')), '删除确认框').toEqual([]);
    await remove.locator('[data-action="cancel"]').click();
    await expect(remove).toHaveCount(0);

    // 主干又前进 1 个版本：当前分支落后，菜单里有「更新分支」
    await mergedElsewhere(adminSide.page, fixture, admin.id, '主干前进', insertCategory('主干前进的分类'));
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', live);
    await pullBranch(page);
    await openBranchMenu(page);
    await expect(page.getByTestId('branch-menu').getByTestId('branch-update')).toBeVisible();
    expect.soft(await violations(page, byTestId('branch-menu')), '分支菜单').toEqual([]);
    await updateBranch(page);
    await expect(updateConfirm(page)).toBeVisible();
    expect.soft(await violations(page, byTestId('branch-update-confirm')), '更新分支的确认框').toEqual([]);
    await cancelUpdate(page);
    await adminSide.context.close();
  }
);

test('审计：有成员、分支与合并的条目，展开技术详情与合并追溯之后整页 axe 零违规', bilingual, async ({ page }) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const { admin } = fixture.accounts;
  await login(page, admin);
  await enterWorkbench(page);
  const { taskId } = await pushedElsewhere(page, fixture, admin.id, '改名之前', insertCategory('走查'));
  await act(page, fixture.workbench, { type: 'rename_task', taskId, name: '改名之后', expectedRevision: 0 });
  await mergedElsewhere(page, fixture, admin.id, '一键合并的分支', insertCategory('一键合并'));
  await openView(page, '审计');
  await expect(page.getByTestId('audit-end')).toBeVisible(live);
  const entry = (action: string) => page.locator(`[data-testid="audit-entry"][data-action="${action}"]`).first();
  await entry('rename_task').getByTestId('audit-entry-details').locator('summary').click();
  await expect(entry('rename_task').getByTestId('audit-entry-details').locator('dl')).toBeVisible();
  const trace = entry('merge_branch').getByTestId('audit-entry-trace');
  await trace.locator('summary').click();
  for (const part of ['merger', 'version', 'branch-versions'])
    await expect(trace.getByTestId(`audit-trace-${part}`), part).toHaveAttribute('data-state', 'loaded', live);
  expect.soft(await pageViolations(page), '审计页').toEqual([]);
});

test(
  '设置：成员与权限、邀请成员（表单与创建之后的邀请链接）、邀请记录（待接受的邀请）、用量与配额整页 axe 零违规',
  bilingual,
  async ({ page }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 2);
    const [invitee, waiting] = fixture.extra;
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await issueInvitation(page, fixture.workbench, waiting!.email);

    await openView(page, '成员与权限');
    await expect(page.getByTestId('member-row')).toHaveCount(5);
    expect.soft(await pageViolations(page), '成员与权限').toEqual([]);

    await openView(page, '邀请成员');
    await expect(page.getByTestId('invite-role-list').locator('li[data-role]')).toHaveCount(5);
    expect.soft(await pageViolations(page), '邀请成员的表单').toEqual([]);
    await fillSettled(page.getByTestId('invite-email'), invitee!.email);
    await page.getByTestId('invite-create').click();
    const created = page.getByTestId('invite-result');
    await expect(created).toHaveAttribute('data-state', 'created', live);
    expect.soft(await violations(page, byTestId('invite-result')), '创建之后的邀请链接').toEqual([]);
    await created.getByRole('button', { name: t('完成'), exact: true }).click();
    await expect(created).toHaveCount(0);

    await openView(page, '邀请记录');
    await expect(page.getByTestId('invitation-resend').first()).toBeVisible(live);
    expect.soft(await pageViolations(page), '邀请记录').toEqual([]);

    await showSettings(page);
    await page.getByTestId('space-usage').click();
    await expect(page.getByTestId('settings-usage-item')).toHaveCount(2, live);
    expect.soft(await pageViolations(page), '用量与配额').toEqual([]);
  }
);
