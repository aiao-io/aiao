import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import { auditRows } from '../support/audit.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  enterWorkbench,
  insertCategory,
  login,
  loseReceipts,
  openView,
  pushedElsewhere,
  rows,
  scope,
  t
} from '../support/index.js';
import { chooseItem, itemValues, selectTrigger } from '../support/ui-sdk.js';

/**
 * 分支移交的护栏（ADMIN-US-254 AC#7、AC#8、AC#15）：绕过界面的移交、接收与再发起被服务端拒绝；接收方失去编辑权后移交作废；发起移交的
 * 回应丢失时进「需要处理」，重试只留一条待接收的移交。按 D-30 本轮只在 React 的中文与英文两个项目上验收。testid 同
 * `team-branches.spec.ts`；需要处理的条目是「我的修改」页的 `attention-item`（`data-kind="uncertain"`，分支名 `attention-branch`，动作
 * `attention-action` 的 `data-action` 取 `confirm`、`retry`）。
 */

const branches$ = (page: Page) => page.getByTestId('branches-page');
const rowOf = (page: Page, name: string) =>
  branches$(page)
    .getByTestId('branch-row')
    .filter({ has: page.locator('[data-user-content]', { hasText: new RegExp(`^${name}$`) }) });
const live = { timeout: 30_000 };

async function openBranches(page: Page) {
  await page.getByTestId('space-branches').first().click();
  await expect(page).toHaveURL(/\/branches$/);
  await expect(branches$(page)).toBeVisible();
}

/** 以 `page` 的会话读一条分支此刻的所有者、历任所有者、待接收的接收方与状态修订号。 */
async function branchOf(page: Page, fixture: RoleFixture, taskId: string) {
  const [row] = await rows<{
    owner_id: string;
    past_owners: string[];
    transfer_to: string | null;
    state_revision: number;
  }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${taskId}&select=owner_id,past_owners,transfer_to,state_revision`
  );
  return row;
}

/** 一次直接调用被拒：状态码与错误码，并带一句原因。 */
async function expectRefused(
  page: Page,
  fixture: RoleFixture,
  command: Record<string, unknown>,
  status: 403 | 409,
  code: string
) {
  const response = await api(page, fixture.workbench, command);
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  expect(response.body).toMatchObject({ error: code, message: expect.stringMatching(/\S/) });
}

test(
  '移交的授权：对话框只列有编辑权的其他成员；移交给只读成员、审核者、非成员与自己，非所有者把分支移交给自己，移交已合并的分支，审核者替接收方接收，有待接收的移交时再发起——每一次直接调用都被拒并写明原因，所有者不变，审计里没有接收记录（AC#7，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    // 无需审核：甲（合并者）能一键合并 M
    const fixture = await roleFixture(page.request, 1, 'none');
    const space = fixture.workbench;
    const { merger: jia, editor: ding, viewer, reviewer, admin } = fixture.accounts;
    const outsider = fixture.extra[0]!;
    const suffix = randomUUID().slice(0, 6);
    await login(page, jia);
    await enterWorkbench(page);
    const p = await pushedElsewhere(page, fixture, jia.id, `授权的分支-${suffix}`, insertCategory(`授权-${suffix}`));
    const tBranch = await pushedElsewhere(
      page,
      fixture,
      jia.id,
      `待答复的分支-${suffix}`,
      insertCategory(`待答复-${suffix}`)
    );
    const m = await pushedElsewhere(
      page,
      fixture,
      jia.id,
      `已合并的分支-${suffix}`,
      insertCategory(`已合并-${suffix}`)
    );
    await act(page, space, {
      type: 'merge_branch',
      taskId: m.taskId,
      title: `已合并的分支-${suffix}`,
      description: '',
      expectedSource: m.source
    });
    await act(page, space, { type: 'transfer_task', taskId: tBranch.taskId, toId: ding.id, expectedRevision: 0 });

    // 对话框只列有编辑权的其他成员
    await openBranches(page);
    await rowOf(page, `授权的分支-${suffix}`).getByTestId('branch-row-transfer').click();
    const choices = await itemValues(
      page.getByTestId('branch-transfer-dialog').getByTestId('branch-transfer-recipient')
    );
    expect(choices.toSorted()).toEqual([admin.id, ding.id].toSorted());
    await page.getByTestId('branch-transfer-dialog').locator('[data-action="cancel"]').click();

    const offer = async (taskId: string, toId: string) => ({
      type: 'transfer_task',
      taskId,
      toId,
      expectedRevision: (await branchOf(page, fixture, taskId)).state_revision
    });
    for (const to of [viewer.id, reviewer.id, outsider.id, jia.id])
      await expectRefused(page, fixture, await offer(p.taskId, to), 403, 'forbidden');
    const dingSide = await accountContext(browser, baseURL, ding);
    await expectRefused(dingSide.page, fixture, await offer(p.taskId, ding.id), 403, 'forbidden');
    await expectRefused(page, fixture, await offer(m.taskId, ding.id), 409, 'state');
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const tState = await branchOf(page, fixture, tBranch.taskId);
    await expectRefused(
      reviewerSide.page,
      fixture,
      { type: 'answer_transfer', taskId: tBranch.taskId, accept: true, expectedRevision: tState.state_revision },
      403,
      'forbidden'
    );
    await expectRefused(page, fixture, await offer(tBranch.taskId, admin.id), 409, 'exists');

    // 所有者不变；审计里没有接收记录
    for (const taskId of [p.taskId, m.taskId, tBranch.taskId])
      expect((await branchOf(page, fixture, taskId)).owner_id).toBe(jia.id);
    expect((await branchOf(page, fixture, tBranch.taskId)).transfer_to).toBe(ding.id);
    const hostSide = await accountContext(browser, baseURL, admin);
    const audit = (await auditRows(hostSide.page, fixture, space)).body as { action: string }[];
    expect(audit.filter(event => event.action === 'answer_transfer')).toEqual([]);
    for (const side of [dingSide, reviewerSide, hostSide]) await side.context.close();
  }
);

test(
  '接收方失去编辑权后移交作废：丁的通知写明这条移交已失效、没有接收；丁直接调用接收被拒，所有者仍是甲，丁不在历任所有者里（AC#8，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor: jia, merger: ding, admin } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const giver = await accountContext(browser, baseURL, jia);
    const p = await pushedElsewhere(
      giver.page,
      fixture,
      jia.id,
      `作废的移交-${suffix}`,
      insertCategory(`作废-${suffix}`)
    );
    await act(giver.page, space, { type: 'transfer_task', taskId: p.taskId, toId: ding.id, expectedRevision: 0 });
    // 管理员把丁改为只读成员
    const host = await accountContext(browser, baseURL, admin);
    const [member] = await rows<{ generation: number }>(
      host.page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${ding.id}&select=generation`
    );
    await act(host.page, space, {
      type: 'member',
      userId: ding.id,
      permissions: fixture.permissions.viewer,
      active: true,
      expectedGeneration: member.generation
    });

    await login(page, ding);
    await enterWorkbench(page);
    await openView(page, '通知');
    const offerNotice = page.locator(`[data-notice-kind="branch-transfer-offered"][data-branch-id="${p.taskId}"]`);
    await expect(offerNotice).toHaveCount(1, live);
    const stateNote = offerNotice.getByTestId('notice-transfer-state');
    await expect(stateNote).toHaveAttribute('data-state', 'expired', live);
    await expect(stateNote).toHaveText(t('这条移交已失效'));
    await expect(page.getByTestId('notice-transfer-accept')).toHaveCount(0);
    const revision = (await branchOf(page, fixture, p.taskId)).state_revision;
    const accept = await api(page, space, {
      type: 'answer_transfer',
      taskId: p.taskId,
      accept: true,
      expectedRevision: revision
    });
    expect(accept.status, JSON.stringify(accept.body)).toBe(403);
    const after = await branchOf(page, fixture, p.taskId);
    expect(after.owner_id).toBe(jia.id);
    expect(after.past_owners).not.toContain(ding.id);
    await giver.context.close();
    await host.context.close();
  }
);

test(
  '发起移交的回应丢失：需要处理多一条结果不确定的条目，写明分支名与「确认结果」「重试」；重试后条目消失，分支上只有一条待接收的移交，审计与给乙的通知各只有一条（AC#15，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor: jia, merger: yi, admin } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const name = `回应丢失的移交-${suffix}`;
    await login(page, jia);
    await enterWorkbench(page);
    const p = await pushedElsewhere(page, fixture, jia.id, name, insertCategory(`回应丢失-${suffix}`));
    await openBranches(page);
    await expect(rowOf(page, name)).toHaveCount(1, live);
    // 注入：发起移交的请求到了服务端并生效，浏览器收不到回应（自动重发 4 次全部如此）
    await loseReceipts(page.context(), 4);
    await rowOf(page, name).getByTestId('branch-row-transfer').click();
    const dialog = page.getByTestId('branch-transfer-dialog');
    await chooseItem(selectTrigger(dialog.getByTestId('branch-transfer-recipient')), yi.id);
    await dialog.locator('[data-action="transfer"]').click();

    await openView(page, '我的修改');
    const uncertain = page.locator('[data-testid="attention-item"][data-kind="uncertain"]');
    await expect(uncertain).toHaveCount(1, live);
    await expect(uncertain.getByTestId('attention-branch')).toContainText(name);
    await expect(uncertain).toContainText(
      t('{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试', { v0: t('移交分支') })
    );
    expect(
      await uncertain
        .getByTestId('attention-action')
        .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
    ).toEqual(['confirm', 'retry']);
    // 重试：按原幂等键核对，已生效的只落地一次
    await uncertain.locator('[data-testid="attention-action"][data-action="retry"]').click();
    const result = page.getByTestId('my-changes').getByTestId('attention-result');
    await expect(result).toHaveAttribute('data-kind', 'success', live);
    await expect(result).toHaveText(t('{v0}已完成', { v0: t('移交分支') }));
    await expect(uncertain).toHaveCount(0);
    expect(await branchOf(page, fixture, p.taskId)).toMatchObject({ owner_id: jia.id, transfer_to: yi.id });

    const host = await accountContext(browser, baseURL, admin);
    const audit = (await auditRows(host.page, fixture, space)).body as { action: string; details: unknown }[];
    expect(
      audit.filter(event => event.action === 'transfer_task' && JSON.stringify(event.details).includes(p.taskId))
    ).toHaveLength(1);
    const heir = await accountContext(browser, baseURL, yi);
    const offers = await rows<{ details: { taskId: string } }>(
      heir.page,
      fixture,
      `admin_notifications?${scope(space)}&kind=eq.branch-transfer-offered&select=details`
    );
    expect(offers.filter(row => row.details.taskId === p.taskId)).toHaveLength(1);
    await host.context.close();
    await heir.context.close();
  }
);
