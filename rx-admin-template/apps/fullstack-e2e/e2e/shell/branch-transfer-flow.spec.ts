import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import { auditRows } from '../support/audit.js';
import {
  accountContext,
  act,
  bilingual,
  branchChip,
  createRecord,
  enterWorkbench,
  exchangeCommit,
  insertCategory,
  login,
  openBranch,
  openView,
  pushBranch,
  pushedElsewhere,
  rows,
  scope,
  t
} from '../support/index.js';
import { chooseItem, itemValues, selectTrigger } from '../support/ui-sdk.js';

/**
 * 分支移交的收尾用例（ADMIN-US-254 AC#4、AC#6、AC#13）：按 D-30 本轮只在 React 的中文与英文两个项目上验收。testid 同
 * `team-branches.spec.ts`，另有「我的分支」行上的 `branch-row-transferred-from`（移交自谁）与 `branch-row-unfetched`（此设备还没有它）。
 */

const branches$ = (page: Page) => page.getByTestId('branches-page');
/** 一行：按分支名找（名称是用户内容，不经翻译）；`partition` 限定在某个分区里。 */
const rowOf = (page: Page, name: string, partition?: string) =>
  (partition ? page.getByTestId(partition) : branches$(page))
    .getByTestId('branch-row')
    .filter({ has: page.locator('[data-user-content]', { hasText: new RegExp(`^${name}$`) }) });
const actionOf = (row: Locator, action: string) => row.getByTestId(`branch-row-${action}`);
const notices = (page: Page, kind: string) => page.locator(`[data-notice-kind="${kind}"]`);
const live = { timeout: 30_000 };

/** 经侧栏进入分支页。 */
async function openBranches(page: Page) {
  await page.getByTestId('space-branches').first().click();
  await expect(page).toHaveURL(/\/branches$/);
  await expect(branches$(page)).toBeVisible();
}

/** 以 `page` 的会话读一条分支此刻的所有者、历任所有者、待接收的接收方、状态修订号、分支头与归档时间。 */
async function branchOf(page: Page, fixture: RoleFixture, taskId: string) {
  const [row] = await rows<{
    owner_id: string;
    past_owners: string[];
    transfer_to: string | null;
    state_revision: number;
    head: string;
    archived_at: string | null;
  }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${taskId}&select=owner_id,past_owners,transfer_to,state_revision,head,archived_at`
  );
  return row;
}

/** 某个账号收到的、关于这条分支的某类移交通知条数（以它自己的会话读）。 */
async function noticesAbout(page: Page, fixture: RoleFixture, kind: string, taskId: string) {
  const found = await rows<{ details: { taskId: string } }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&kind=eq.${kind}&select=details`
  );
  return found.filter(row => row.details.taskId === taskId).length;
}

/** 选定接收方并确认移交对话框。 */
async function confirmTransfer(page: Page, toId: string) {
  const dialog = page.getByTestId('branch-transfer-dialog');
  await chooseItem(selectTrigger(dialog.getByTestId('branch-transfer-recipient')), toId);
  await dialog.locator('[data-action="transfer"]').click();
  await expect(dialog).toHaveCount(0);
}

test(
  '移交之前与之后：乙接收之前甲仍可推送，甲的行标待乙接收，乙的团队分支行标待你接收；乙在分支页接收后，P 进乙的「我的分支」写明移交自甲、标未取回；乙在自己的设备上切到 P（先取回云端版本）、编辑并推送成功，之后不再标未取回（AC#4 收尾，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor: jia, merger: yi } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const name = `交给乙的分支-${suffix}`;
    const giver = await accountContext(browser, baseURL, jia);
    const p = await pushedElsewhere(giver.page, fixture, jia.id, name, insertCategory(`交给乙的分类-${suffix}`));
    await act(giver.page, space, { type: 'transfer_task', taskId: p.taskId, toId: yi.id, expectedRevision: 0 });

    // 接收之前：所有者仍是甲，甲直接上传照常被接受
    await enterWorkbench(giver.page);
    await openBranches(giver.page);
    const outgoing = rowOf(giver.page, name, 'branches-mine');
    await expect(outgoing).toHaveAttribute('data-transfer-pending', 'outgoing', live);
    await expect(outgoing.getByTestId('branch-row-transfer-state')).toHaveText(t('待 {v0} 接收', { v0: yi.email }));
    const pushedBefore = exchangeCommit(
      randomUUID(),
      p.source,
      jia.id,
      '接收前的推送',
      insertCategory(`接收前-${suffix}`)
    );
    await act(giver.page, space, {
      type: 'upload',
      taskId: p.taskId,
      expectedHead: p.source,
      commits: [pushedBefore],
      register: null
    });
    expect(await branchOf(giver.page, fixture, p.taskId)).toMatchObject({
      owner_id: jia.id,
      transfer_to: yi.id,
      head: pushedBefore.commitId
    });

    // 乙：P 在团队分支里标待你接收；在分支页接收
    await login(page, yi);
    await enterWorkbench(page);
    await openBranches(page);
    const incoming = rowOf(page, name, 'branches-team');
    await expect(incoming).toHaveAttribute('data-transfer-pending', 'incoming', live);
    await expect(incoming.getByTestId('branch-row-transfer-state')).toHaveText(t('待你接收'));
    await actionOf(incoming, 'transfer-accept').click();
    // 不刷新：P 进乙的「我的分支」，写明移交自甲，此设备还没有它
    const mine = rowOf(page, name, 'branches-mine');
    await expect(mine).toHaveCount(1, live);
    await expect(mine.getByTestId('branch-row-transferred-from')).toHaveText(t('移交自 {v0}', { v0: jia.email }));
    await expect(mine.getByTestId('branch-row-unfetched')).toHaveText(t('未取回'));
    expect(await branchOf(page, fixture, p.taskId)).toMatchObject({ owner_id: yi.id, transfer_to: null });

    // 乙在自己的设备上切到 P：先取回它的云端版本，之后编辑并推送成功
    await openBranch(page, name);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed', live);
    await createRecord(page, '资产分类', { 分类名: `乙接手后的分类-${suffix}` });
    const head = await pushBranch(page);
    expect(await branchOf(page, fixture, p.taskId)).toMatchObject({ owner_id: yi.id, head });
    expect(head).not.toBe(pushedBefore.commitId);
    await openBranches(page);
    await expect(mine.getByTestId('branch-row-transferred-from')).toHaveText(t('移交自 {v0}', { v0: jia.email }));
    await expect(mine.getByTestId('branch-row-unfetched')).toHaveCount(0, live);
    await giver.context.close();
  }
);

test(
  '管理员替成员移交：丙把乙的 P 移交给甲，甲接收后成为所有者，乙与丙各收到一条通知；丙再把 P 移交给自己，不经接收立即生效，甲收到一条通知；审计里两次发起、一次接收（AC#6，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin: bing, editor: jia, merger: yi } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const name = `乙的分支-${suffix}`;
    const owner = await accountContext(browser, baseURL, yi);
    const p = await pushedElsewhere(owner.page, fixture, yi.id, name, insertCategory(`乙的分类-${suffix}`));

    // 丙（管理员）在团队分支里替乙发起移交给甲
    await login(page, bing);
    await enterWorkbench(page);
    await openBranches(page);
    const row = rowOf(page, name, 'branches-team');
    await actionOf(row, 'transfer').click();
    await confirmTransfer(page, jia.id);
    await expect(row).toHaveAttribute('data-transfer-pending', 'outgoing', live);
    expect(await branchOf(page, fixture, p.taskId)).toMatchObject({ owner_id: yi.id, transfer_to: jia.id });

    // 甲在通知上接收
    const heir = await accountContext(browser, baseURL, jia);
    await enterWorkbench(heir.page);
    await openView(heir.page, '通知');
    await heir.page.getByTestId('notice-transfer-accept').first().click();
    await expect(heir.page.getByTestId('notice-transfer-accept')).toHaveCount(0, live);
    await expect.poll(async () => (await branchOf(page, fixture, p.taskId)).owner_id, live).toBe(jia.id);
    // 乙（原所有者）与丙（发起人）各收到一条「已被接收」
    await expect.poll(() => noticesAbout(owner.page, fixture, 'branch-transferred', p.taskId), live).toBe(1);
    await expect.poll(() => noticesAbout(page, fixture, 'branch-transferred', p.taskId), live).toBe(1);

    // 丙把 P 移交给自己：不经接收立即生效，P 进丙的「我的分支」
    await expect(rowOf(page, name, 'branches-team')).toHaveAttribute('data-owner-id', jia.id, live);
    await actionOf(rowOf(page, name, 'branches-team'), 'transfer').click();
    const choices = await itemValues(
      page.getByTestId('branch-transfer-dialog').getByTestId('branch-transfer-recipient')
    );
    expect(choices).toContain(bing.id);
    expect(choices).not.toContain(jia.id);
    await confirmTransfer(page, bing.id);
    await expect(rowOf(page, name, 'branches-mine')).toHaveCount(1, live);
    expect(await branchOf(page, fixture, p.taskId)).toMatchObject({
      owner_id: bing.id,
      transfer_to: null,
      past_owners: [yi.id, jia.id, bing.id]
    });
    // 甲（原所有者）收到一条：接收那一次没有给甲发「已被接收」，这一条就是移交给自己的通知
    await expect.poll(() => noticesAbout(heir.page, fixture, 'branch-transferred', p.taskId), live).toBe(1);
    await openView(heir.page, '通知');
    await expect(notices(heir.page, 'branch-transferred')).toHaveCount(1, live);

    // 审计：两次发起（第二次直接生效）、一次接收，各写明分支
    const audit = (await auditRows(page, fixture, space)).body as { action: string; details: { taskId?: string } }[];
    const about = audit.filter(event => JSON.stringify(event.details).includes(p.taskId));
    expect(about.filter(event => event.action === 'transfer_task')).toHaveLength(2);
    expect(about.filter(event => event.action === 'answer_transfer')).toHaveLength(1);
    await owner.context.close();
    await heir.context.close();
  }
);

test(
  '已归档的分支照常移交：甲把已归档的 S 移交给乙，乙接收后 S 仍是已归档，出现在乙的「已归档」分区、只读；乙恢复后它回到乙的「我的分支」（AC#13，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor: jia, merger: yi } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const name = `归档的分支-${suffix}`;
    const giver = await accountContext(browser, baseURL, jia);
    const s = await pushedElsewhere(giver.page, fixture, jia.id, name, insertCategory(`归档的分类-${suffix}`));
    await act(giver.page, space, { type: 'archive_task', taskId: s.taskId, expectedRevision: 0 });
    const archived = await branchOf(giver.page, fixture, s.taskId);
    expect(archived.archived_at).not.toBeNull();
    await act(giver.page, space, {
      type: 'transfer_task',
      taskId: s.taskId,
      toId: yi.id,
      expectedRevision: archived.state_revision
    });
    await login(page, yi);
    await enterWorkbench(page);
    await act(page, space, {
      type: 'answer_transfer',
      taskId: s.taskId,
      accept: true,
      expectedRevision: archived.state_revision + 1
    });
    const after = await branchOf(page, fixture, s.taskId);
    expect(after).toMatchObject({ owner_id: yi.id });
    expect(after.archived_at).not.toBeNull();

    await openBranches(page);
    const row = rowOf(page, name, 'branches-archived');
    await expect(row).toHaveCount(1, live);
    await expect(row).toHaveAttribute('data-branch-state', 'archived');
    await expect(rowOf(page, name, 'branches-mine')).toHaveCount(0);
    // 只读：没有切换、改名与归档（移交与删除按 C09 对已归档的分支照常提供）；恢复照常
    for (const action of ['switch', 'rename', 'archive']) await expect(actionOf(row, action)).toHaveCount(0);
    await actionOf(row, 'restore').click();
    await expect(rowOf(page, name, 'branches-mine')).toHaveCount(1, live);
    await expect(rowOf(page, name, 'branches-mine')).toHaveAttribute('data-branch-state', 'pushed');
    expect((await branchOf(page, fixture, s.taskId)).archived_at).toBeNull();
    await giver.context.close();
  }
);
