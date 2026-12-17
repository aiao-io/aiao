import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import { shortIdOf } from '../support/audit.js';
import {
  accountContext,
  accountMenu,
  act,
  bilingual,
  enterWorkbench,
  insertCategory,
  login,
  openNotifications,
  openView,
  pushedElsewhere,
  rows,
  scope,
  t
} from '../support/index.js';
import { chooseItem, selectTrigger } from '../support/ui-sdk.js';

/**
 * 成员自己退出工作台之后的遗留（ADMIN-US-254 AC#16 的退出场景；被移出的场景在 `team-branches.spec.ts`）：按 D-30 本轮只在 React 的中文与
 * 英文两个项目上验收。退出确认框是 ADMIN-US-272 的 `leave-confirm`（后果一行 `leave-confirm-effect`，`data-effect="owned"`），通知是
 * `data-notice-kind="member-left"`，铃铛里的逐条处置是 `notice-leftover`（`notice-leftover-open` 展开，行上 `notice-leftover-transfer`、
 * `notice-leftover-close`）。
 */

const branches$ = (page: Page) => page.getByTestId('branches-page');
const team = (page: Page) => page.getByTestId('branches-team').getByTestId('branch-row');
const live = { timeout: 30_000 };

async function openBranches(page: Page) {
  await page.getByTestId('space-branches').first().click();
  await expect(page).toHaveURL(/\/branches$/);
  await expect(branches$(page)).toBeVisible();
}

/** 展开铃铛里遗留通知的「逐条处置」（同 `team-branches.spec.ts`）。 */
async function openLeftover(page: Page) {
  await openNotifications(page);
  const list = page.getByTestId('notice-leftover');
  await expect(list.or(page.getByTestId('notice-leftover-open'))).toBeVisible(live);
  if (!(await list.isVisible())) await page.getByTestId('notice-leftover-open').click();
  await expect(list).toBeVisible(live);
}

/** 以 `page` 的会话读一条分支此刻的所有者与待接收的接收方。 */
async function branchOf(page: Page, fixture: RoleFixture, taskId: string) {
  const [row] = await rows<{ owner_id: string; transfer_to: string | null; archived_at: string | null }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${taskId}&select=owner_id,transfer_to,archived_at,deleted_at`
  );
  return row;
}

/** 以某个会话读自己收到的「成员离开后的遗留」通知（RLS 只给收件人）。 */
const memberLeftRows = (page: Page, fixture: RoleFixture) =>
  rows<{ details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&kind=eq.member-left&select=details`
  );

test(
  '成员自己退出之后的遗留：退出确认框写明 3 条分支可以由管理员移交、变更请求可以关闭；两名管理员各收到一条、编辑者收不到，通知里没有记录内容；处置之前分支保持原状、所有者显示为已离开的成员；管理员在通知上移交一条给编辑者、编辑者接收后进他的「我的分支」；关闭变更请求后它所在的分支回到「已推送」（AC#16 退出的场景，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(360_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, merger: ji, reviewer: secondAdmin } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const names = [`退出遗留一-${suffix}`, `退出遗留二-${suffix}`, `退出遗留三-${suffix}`];
    const record = `只在分支里的分类-${suffix}`;

    // 第二名管理员：审核者升为管理员
    const host = await accountContext(browser, baseURL, admin);
    const [promoted] = await rows<{ generation: number }>(
      host.page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${secondAdmin.id}&select=generation`
    );
    await act(host.page, space, {
      type: 'member',
      userId: secondAdmin.id,
      permissions: fixture.permissions.admin,
      active: true,
      expectedGeneration: promoted.generation
    });

    // 己名下：2 条已推送的分支与 1 条审核中的分支（带 1 条进行中的变更请求）
    await login(page, ji);
    await enterWorkbench(page);
    const kept = await pushedElsewhere(page, fixture, ji.id, names[0]!, insertCategory(record));
    await pushedElsewhere(page, fixture, ji.id, names[1]!, insertCategory(`${record}-二`));
    const reviewing = await pushedElsewhere(page, fixture, ji.id, names[2]!, insertCategory(`${record}-三`));
    const prId = randomUUID();
    await act(page, space, {
      type: 'submit',
      id: prId,
      taskId: reviewing.taskId,
      title: names[2],
      description: '',
      expectedSource: reviewing.source
    });

    // 退出确认框：这 3 条分支可以由管理员移交、那条变更请求可以由有合并权的成员关闭
    await accountMenu(page).click();
    await page.getByTestId('workbench-leave').click();
    const owned = page.locator(
      '[data-testid="leave-confirm"] [data-testid="leave-confirm-effect"][data-effect="owned"]'
    );
    await expect(owned).toHaveAttribute('data-branches', '3', live);
    await expect(owned).toHaveAttribute('data-requests', '1');
    await expect(owned).toHaveText(
      t(
        '你名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求（已合并的不计入），不会自动处置：变更请求可以由有合并权的成员在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: 3, v1: 1 }
      )
    );
    await expect(owned).not.toContainText('暂时不能移交');
    await page.getByTestId('leave-confirm-submit').click();
    await expect(page.locator('[data-testid="space-unavailable"][data-reason="no-access"]')).toBeVisible(live);

    // 两名管理员各收到一条，写明己、3 条进行中的分支与 1 条进行中的变更请求；编辑者收不到；通知里没有记录内容
    const second = await accountContext(browser, baseURL, secondAdmin);
    for (const side of [host.page, second.page]) {
      await expect.poll(async () => (await memberLeftRows(side, fixture)).length, live).toBe(1);
      const [received] = await memberLeftRows(side, fixture);
      expect(received!.details).toMatchObject({ userId: ji.id, branches: 3, requests: 1 });
      expect(JSON.stringify(received!.details)).not.toContain(record);
    }
    await enterWorkbench(host.page);
    await openView(host.page, '通知');
    const notice = host.page.locator('[data-notice-kind="member-left"]');
    await expect(notice).toHaveCount(1, live);
    await expect(notice).toContainText(t('{v0} 已退出工作台', { v0: ji.email }));
    await expect(notice).toContainText(
      t(
        '名下有 {v0} 条进行中的分支、{v1} 条进行中的变更请求：变更请求可以在变更请求页关闭；这些分支可以由管理员移交给其他成员，处置之前保持原状、内容不丢',
        { v0: 3, v1: 1 }
      )
    );
    await expect(notice).not.toContainText('暂时不能移交');
    await expect(notice).not.toContainText(record);
    const heir = await accountContext(browser, baseURL, editor);
    expect(await rows(heir.page, fixture, `admin_notifications?${scope(space)}&kind=eq.member-left&select=id`)).toEqual(
      []
    );

    // 处置之前保持原状：没有被删除、归档或关闭，所有者显示为已离开的成员
    expect(await branchOf(host.page, fixture, kept.taskId)).toMatchObject({
      owner_id: ji.id,
      transfer_to: null,
      archived_at: null
    });
    const prStatus = async () =>
      (await rows<{ status: string }>(host.page, fixture, `admin_prs?${scope(space)}&id=eq.${prId}&select=status`))[0]!
        .status;
    expect(await prStatus()).toBe('review');
    await openBranches(host.page);
    const leftRow = (name: string) =>
      team(host.page).filter({ has: host.page.locator('[data-user-content]', { hasText: new RegExp(`^${name}$`) }) });
    for (const name of names)
      await expect(leftRow(name).getByTestId('branch-row-owner')).toContainText(
        t('已离开的成员 {v0}', { v0: shortIdOf(ji.id) }),
        live
      );
    await expect(leftRow(names[2]!)).toHaveAttribute('data-branch-state', 'in-review');

    // 管理员在通知上把一条分支移交给编辑者，编辑者接收后进他的「我的分支」
    await openLeftover(host.page);
    const leftover = host.page.getByTestId('notice-leftover');
    await expect(leftover.locator('[data-branch-id]')).toHaveCount(3);
    await expect(leftover.locator('[data-pr-id]')).toHaveCount(1);
    await leftover.locator(`[data-branch-id="${kept.taskId}"]`).getByTestId('notice-leftover-transfer').click();
    const dialog = host.page.getByTestId('branch-transfer-dialog');
    await chooseItem(selectTrigger(dialog.getByTestId('branch-transfer-recipient')), editor.id);
    await dialog.locator('[data-action="transfer"]').click();
    await expect.poll(async () => (await branchOf(host.page, fixture, kept.taskId)).transfer_to, live).toBe(editor.id);
    await enterWorkbench(heir.page);
    await openView(heir.page, '通知');
    await heir.page.getByTestId('notice-transfer-accept').first().click();
    await expect.poll(async () => (await branchOf(host.page, fixture, kept.taskId)).owner_id, live).toBe(editor.id);
    await openBranches(heir.page);
    await expect(
      heir.page
        .getByTestId('branches-mine')
        .getByTestId('branch-row')
        .filter({ has: heir.page.locator('[data-user-content]', { hasText: new RegExp(`^${names[0]}$`) }) })
    ).toHaveCount(1, live);

    // 移交完成的那条在铃铛的遗留里标为已处理；管理员关闭那条变更请求：它所在的分支回到「已推送」，其余分支保持原状
    await openLeftover(host.page);
    const handedRow = host.page.getByTestId('notice-leftover').locator(`[data-branch-id="${kept.taskId}"]`);
    await expect(handedRow).toHaveAttribute('data-handled', 'true', live);
    await expect(handedRow).toContainText(t('已处理'));
    await host.page
      .getByTestId('notice-leftover')
      .locator(`[data-pr-id="${prId}"]`)
      .getByTestId('notice-leftover-close')
      .click();
    await expect.poll(prStatus, live).toBe('closed');
    await expect(host.page.getByTestId('notice-leftover').locator(`[data-pr-id="${prId}"]`)).toHaveAttribute(
      'data-handled',
      'true',
      live
    );
    await openBranches(host.page);
    await expect(leftRow(names[2]!)).toHaveAttribute('data-branch-state', 'pushed', live);
    await expect(leftRow(names[1]!)).toHaveAttribute('data-branch-state', 'pushed');
    for (const side of [host, second, heir]) await side.context.close();
  }
);
