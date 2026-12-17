import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  insertCategory,
  issueInvitation,
  login,
  mergedElsewhere,
  openPr,
  pushedElsewhere,
  renameCategory,
  rows,
  scope,
  state,
  t
} from '../support/index.js';

/**
 * 带着进行中的变更请求移交之后的审核资格（ADMIN-US-254 AC#10～AC#12，契约 C05 修订第 ① 项）在真栈上的浏览器用例：按 D-30 本轮只在 React
 * 的中文与英文两个项目上验收。三条 AC 是一串状态（AC#11、AC#12 都「接上一条的状态」），所以写成一条用例，分三段断言。
 *
 * 角色：甲是编辑者（变更请求作者），乙是合并者（先批准、再接收移交），丙是邀请进来的编辑者（没有合并权），戊是审核者，庚是管理员（与
 * Q 无关的合并者）。变更请求页的审批进度一行是 `pr-stage`，不能审核的原因是 `pr-review-ineligible`（`data-reason` 取 `owner`、
 * `manual-value`），批准入口是 `pr-approve`。
 */

/** 默认的一个审核阶段（至少一人）。 */
const reviewStage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };
/** 需要审核时变更请求在列表里的写法。 */
const reviewing = (title: string) => `${title} · ${t('待审核')}`;
/** 页面上的状态读取等实时推送：整轮负载下放宽到 30 秒。 */
const live = { timeout: 30_000 };

/** 管理员切换主干保护：需要审核（一个阶段，一人）或无需审核（一键合并让主干前进时用）。 */
async function protect(page: Page, fixture: RoleFixture, review: boolean) {
  const { policy } = await state(page, fixture, fixture.workbench);
  await act(page, fixture.workbench, {
    type: 'policy',
    stages: review ? [reviewStage] : [],
    expectedVersion: policy.version
  });
}

/** 以 `page` 的会话读一条分支此刻的状态修订号。 */
async function revisionOf(page: Page, fixture: RoleFixture, taskId: string) {
  const [row] = await rows<{ state_revision: number }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${taskId}&select=state_revision`
  );
  return row.state_revision;
}

/** 变更请求此刻的状态、来源分支、修订号与当前合并预览。 */
async function prOf(page: Page, fixture: RoleFixture, prId: string) {
  const [row] = await rows<{ status: string; task_id: string; revision: number; candidate_id: string | null }>(
    page,
    fixture,
    `admin_prs?${scope(fixture.workbench)}&id=eq.${prId}&select=status,task_id,revision,candidate_id`
  );
  return row;
}

/** 把分支从 `from` 移交给 `to`：`from` 发起，`to` 接收。 */
async function handOver(fixture: RoleFixture, taskId: string, from: { page: Page }, to: { page: Page; id: string }) {
  const revision = await revisionOf(from.page, fixture, taskId);
  await act(from.page, fixture.workbench, { type: 'transfer_task', taskId, toId: to.id, expectedRevision: revision });
  await act(to.page, fixture.workbench, {
    type: 'answer_transfer',
    taskId,
    accept: true,
    expectedRevision: revision + 1
  });
}

/** 邀请一个不属于工作台的账号以编辑者加入，返回它登录后的上下文。 */
async function joinAsEditor(
  browser: Browser,
  baseURL: string | undefined,
  admin: Page,
  fixture: RoleFixture,
  account: RoleFixture['extra'][number]
) {
  const issued = await issueInvitation(admin, fixture.workbench, account.email, { role: 'editor' });
  const side = await accountContext(browser, baseURL, account, issued.target);
  const joined = await api(side.page, fixture.workbench, {
    type: 'accept_invite',
    id: issued.id,
    tokenHash: issued.token
  });
  expect(joined.status, JSON.stringify(joined.body)).toBe(200);
  return { ...side, id: account.id };
}

test(
  '带着审核中的变更请求移交之后的审核资格：新所有者此前的批准不再计入、合并被拒、他没有批准入口并写明原因；再移交之后历任所有者仍不能批准、作者不能撤回、当前所有者可以撤回与送审；在合并预览上手动填写过取值的合并者没有批准入口，无关的审核者批准后可以合并，只做了二选一的合并者批准照常计入（ADMIN-US-254 AC#10、AC#11、AC#12，按 D-30 只在 React 上验收）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(420_000);
    const fixture = await roleFixture(page.request, 1, 'none');
    const space = fixture.workbench;
    const { admin, editor, merger, reviewer } = fixture.accounts;
    const suffix = randomUUID().slice(0, 6);
    const [x, y] = [randomUUID(), randomUUID()];
    const names = { x: `X-${suffix}`, y: `Y-${suffix}`, q: `Q-${suffix}`, v: `V-${suffix}` };

    // 庚（管理员）：种下 X、Y 两条分类后改为需要审核
    const geng = { ...(await accountContext(browser, baseURL, admin)), id: admin.id };
    await mergedElsewhere(geng.page, fixture, admin.id, `种子-${suffix}`, [
      ...insertCategory(names.x, x),
      ...insertCategory(names.y, y)
    ]);
    await protect(geng.page, fixture, true);
    const jia = { ...(await accountContext(browser, baseURL, editor)), id: editor.id };
    await login(page, merger);
    const yi = { page, id: merger.id };
    const wu = { ...(await accountContext(browser, baseURL, reviewer)), id: reviewer.id };
    const bing = await joinAsEditor(browser, baseURL, geng.page, fixture, fixture.extra[0]!);

    // 甲推送 Q（改 X 的名称）与 V（改 Y 的名称）并送审；乙批准 Q 当前的合并预览，审批进度已满足
    const q = await pushedElsewhere(
      jia.page,
      fixture,
      editor.id,
      names.q,
      renameCategory(x, names.x, `甲的X-${suffix}`)
    );
    const v = await pushedElsewhere(
      jia.page,
      fixture,
      editor.id,
      names.v,
      renameCategory(y, names.y, `甲的Y-${suffix}`)
    );
    const [qPr, vPr] = [randomUUID(), randomUUID()];
    const submittedQ = await act(jia.page, space, {
      type: 'submit',
      id: qPr,
      taskId: q.taskId,
      title: names.q,
      description: '',
      expectedSource: q.source
    });
    await act(jia.page, space, {
      type: 'submit',
      id: vPr,
      taskId: v.taskId,
      title: names.v,
      description: '',
      expectedSource: v.source
    });
    const firstCandidate = String(submittedQ['candidateId']);
    const approval = (prId: string, candidateId: string, source: string, expectedRevision = 0) => ({
      type: 'review',
      prId,
      candidateId,
      expectedSource: source,
      decision: 'approve',
      reason: '',
      expectedRevision
    });
    await act(yi.page, space, approval(qPr, firstCandidate, q.source));

    // AC#10：甲把 Q 移交给乙，乙接收，此后没有新的推送
    await handOver(fixture, q.taskId, jia, yi);
    // 变更请求仍是同一条，审核历史保留
    expect(await prOf(geng.page, fixture, qPr)).toMatchObject({ status: 'review', task_id: q.taskId });
    expect(
      await rows<{ reviewer_id: string; decision: string }>(
        geng.page,
        fixture,
        `admin_reviews?${scope(space)}&pr_id=eq.${qPr}&select=reviewer_id,decision&order=seq`
      )
    ).toEqual([{ reviewer_id: merger.id, decision: 'approve' }]);
    // 乙此前的批准不再计入：审批进度写明还差一人；乙没有批准入口并写明原因
    await openPr(yi.page, reviewing(names.q));
    const stage = yi.page.locator('[data-testid="pr-stage"][data-stage-id="review"]');
    await expect(stage).toHaveAttribute('data-complete', 'false', live);
    await expect(stage).toContainText(t('{v0}：已有 {v1} 人，还差 {v2} 人', { v0: '审核', v1: 0, v2: 1 }));
    const ineligible = yi.page.getByTestId('pr-review-ineligible');
    await expect(ineligible).toHaveAttribute('data-reason', 'owner', live);
    await expect(ineligible).toHaveText(t('你是这条分支的当前或历任所有者，不能审核它的变更请求'));
    await expect(yi.page.getByTestId('pr-approve')).toHaveCount(0);
    // 有合并权的成员绕过界面合并：被拒，主干不变
    const headBefore = (await state(geng.page, fixture, space)).head;
    const merge = await api(geng.page, space, {
      type: 'merge',
      prId: qPr,
      candidateId: firstCandidate,
      expectedSource: q.source,
      expectedTarget: headBefore
    });
    expect(merge.status, JSON.stringify(merge.body)).toBe(409);
    expect(merge.body).toMatchObject({ error: 'approval' });
    expect((await state(geng.page, fixture, space)).head).toBe(headBefore);
    // 乙绕过界面批准：被拒
    const yiApprove = await api(yi.page, space, approval(qPr, firstCandidate, q.source, 1));
    expect(yiApprove.status, JSON.stringify(yiApprove.body)).toBe(403);

    // AC#11：乙把 Q 移交给丙，丙接收；乙作为历任所有者仍没有批准入口、直接调用被拒
    await handOver(fixture, q.taskId, yi, bing);
    await yi.page.reload();
    await openPr(yi.page, reviewing(names.q));
    await expect(yi.page.getByTestId('pr-review-ineligible')).toHaveAttribute('data-reason', 'owner', live);
    await expect(yi.page.getByTestId('pr-approve')).toHaveCount(0);
    const again = await api(yi.page, space, approval(qPr, firstCandidate, q.source, 1));
    expect(again.status, JSON.stringify(again.body)).toBe(403);
    // 甲是作者、仍有编辑权，撤回被拒；丙作为当前所有者撤回
    const withdraw = async (side: { page: Page }) =>
      api(side.page, space, {
        type: 'pr_state',
        prId: qPr,
        status: 'closed',
        expectedRevision: (await prOf(geng.page, fixture, qPr)).revision
      });
    const byAuthor = await withdraw(jia);
    expect(byAuthor.status, JSON.stringify(byAuthor.body)).toBe(403);
    const byOwner = await withdraw(bing);
    expect(byOwner.status, JSON.stringify(byOwner.body)).toBe(200);
    expect((await prOf(geng.page, fixture, qPr)).status).toBe('closed');
    // 主干前进：同时改 X 与 Y 的名称，与 Q、V 各有 1 处同字段冲突
    await protect(geng.page, fixture, false);
    await mergedElsewhere(geng.page, fixture, admin.id, `主干改名-${suffix}`, [
      ...renameCategory(x, names.x, `主干的X-${suffix}`),
      ...renameCategory(y, names.y, `主干的Y-${suffix}`)
    ]);
    await protect(geng.page, fixture, true);
    // 丙再送审
    const resubmit = await api(bing.page, space, {
      type: 'pr_state',
      prId: qPr,
      status: 'review',
      expectedRevision: (await prOf(geng.page, fixture, qPr)).revision
    });
    expect(resubmit.status, JSON.stringify(resubmit.body)).toBe(200);
    expect((await prOf(geng.page, fixture, qPr)).status).toBe('review');

    // AC#12：庚以手动填写处理 Q 的那处冲突并生成合并预览：他没有批准入口并写明原因，直接调用被拒
    const preview = async (prId: string, choice: Record<string, unknown>, field: string) => {
      const result = await act(geng.page, space, {
        type: 'candidate',
        prId,
        expectedRevision: (await prOf(geng.page, fixture, prId)).revision,
        resolutions: [{ key: `${field}/name`, ...choice }]
      });
      return String(result['candidateId']);
    };
    const manual = await preview(qPr, { choice: 'custom', value: `庚手填-${suffix}` }, x);
    await openPr(geng.page, reviewing(names.q));
    const gengNote = geng.page.getByTestId('pr-review-ineligible');
    await expect(gengNote).toHaveAttribute('data-reason', 'manual-value', live);
    await expect(gengNote).toHaveText(t('你在当前合并预览上手动填写过取值，不能批准它'));
    await expect(geng.page.getByTestId('pr-approve')).toHaveCount(0);
    const gengApprove = await api(geng.page, space, approval(qPr, manual, q.source));
    expect(gengApprove.status, JSON.stringify(gengApprove.body)).toBe(403);
    // 戊与 Q 无关：批准计入，Q 可以合并
    await act(wu.page, space, approval(qPr, manual, q.source));
    await openPr(wu.page, reviewing(names.q));
    await expect(wu.page.locator('[data-testid="pr-stage"][data-stage-id="review"]')).toHaveAttribute(
      'data-complete',
      'true',
      live
    );
    const merged = await api(geng.page, space, {
      type: 'merge',
      prId: qPr,
      candidateId: manual,
      expectedSource: q.source,
      expectedTarget: (await state(geng.page, fixture, space)).head
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect((await prOf(geng.page, fixture, qPr)).status).toBe('merged');
    // 庚在 V 上只选「用主干的」生成合并预览：他的批准计入（V 随之可以合并）
    const binary = await preview(vPr, { choice: 'target' }, y);
    await openPr(geng.page, reviewing(names.v));
    await expect(geng.page.getByTestId('pr-approve')).toBeVisible(live);
    await act(geng.page, space, approval(vPr, binary, v.source));
    await expect(geng.page.locator('[data-testid="pr-stage"][data-stage-id="review"]')).toHaveAttribute(
      'data-complete',
      'true',
      live
    );
    expect(
      await rows<{ reviewer_id: string; decision: string }>(
        geng.page,
        fixture,
        `admin_reviews?${scope(space)}&pr_id=eq.${vPr}&select=reviewer_id,decision&order=seq`
      )
    ).toEqual([{ reviewer_id: admin.id, decision: 'approve' }]);
    for (const side of [geng, jia, wu, bing]) await side.context.close();
  }
);
