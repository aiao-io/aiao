import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import { conditionRefusals } from '../../../../../packages/rx-collaboration/src/merge-conditions.js';
import type { Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { rolePresets } from '../../../../../packages/rx-collaboration/src/roles.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  commandRoutes,
  commandTypeOf,
  enterWorkbench,
  exchangeCommit,
  login,
  openPr,
  openView,
  prepareConflict,
  rows,
  scope,
  secondTab,
  spaceSnapshot,
  state,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 批准并合并与通过后自动合并（ADMIN-US-263 交付阶段第 3 步，AC#5、AC#6、AC#7、AC#9）。按 D-30 本轮只在 React 上验收（`react` 与 `react-en`
 * 两个 Playwright 项目，`@bilingual` 的用例中文与英文各一遍）。
 * 入口：清单旁的「批准并合并」`pr-approve-merge`、自动合并一块 `auto-merge`（状态 `auto-merge-status` 带 `data-enabled`，开关
 * `auto-merge-toggle` 带 `data-enabled`，提前看出的失效 `auto-merge-lapsed`，条件凑齐却不会自动触发的说明 `auto-merge-manual`）；命令
 * `approve_merge`（批准与合并的并集）与 `auto_merge`（`prId`、`enabled`、`expectedRevision`）。合并之后本机落地的结果提示是
 * `merge-landing-result`（ADMIN-US-235）。分支、送审、审核与成员调整经命令入口准备（与界面上的同一条命令），界面只验入口与呈现。
 */

/** 一个账号的页面与用户标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口送审的一条变更请求：标识（也是分支标识）、标题、分支头与送审时的合并预览。 */
interface Request {
  id: string;
  title: string;
  source: string;
  candidateId: string;
  target: string;
}

const category = (id: string, name: string): Records => ({ [id]: { entity: 'AssetCategory', fields: { name } } });
/** 以一个账号的会话在此刻的主干上建分支、推送一个版本并送审（服务端在同一事务里生成合并预览）。 */
async function submitted(side: Side, fixture: RoleFixture, title: string): Promise<Request> {
  const space = fixture.workbench;
  const id = `cr-${randomUUID()}`;
  const { head } = await state(side.page, fixture, space);
  const source = `commit-${id}`;
  await act(side.page, space, { type: 'task', id, name: title, expectedHead: head });
  await act(side.page, space, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [
      exchangeCommit(
        source,
        head,
        side.id,
        title,
        diffRecords({}, category(randomUUID(), title), () => 'assets')
      )
    ]
  });
  const result = await act(side.page, space, {
    type: 'submit',
    id,
    taskId: id,
    title,
    description: '',
    expectedSource: source
  });
  return { id, title, source, candidateId: String(result['candidateId']), target: head };
}
/** 对当前合并预览的批准（经命令入口）。 */
const approval = (request: Request, expectedRevision = 0) => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision: 'approve',
  reason: '',
  expectedRevision
});
/** 批准并合并的请求体（绕过界面时用）。 */
const approveMerge = (request: Request) => ({
  type: 'approve_merge',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  expectedTarget: request.target,
  reason: '',
  expectedRevision: 0
});
/** 变更请求此刻的状态、自动合并的开启者与修订号（经只读投影）。 */
async function prRow(page: Page, fixture: RoleFixture, prId: string) {
  const [row] = await rows<{ status: string; revision: number; auto_merge_by: string | null }>(
    page,
    fixture,
    `admin_prs?${scope(fixture.workbench)}&id=eq.${prId}&select=status,revision,auto_merge_by`
  );
  return row;
}
/** 本人收到的通知（通知投影只返回本人的）里落在这条变更请求上的，写成 [类别, 载荷]。 */
async function noticesOn(page: Page, fixture: RoleFixture, prId: string) {
  const found = await rows<{ kind: string; details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&pr_id=eq.${prId}&select=kind,details&order=seq`
  );
  return found.map(notice => [notice.kind, notice.details]);
}
/** 审核者在这条变更请求上的批准（经只读投影）。 */
async function approvalsOn(page: Page, fixture: RoleFixture, prId: string) {
  return rows<{ reviewer_id: string; decision: string }>(
    page,
    fixture,
    `admin_reviews?${scope(fixture.workbench)}&pr_id=eq.${prId}&select=reviewer_id,decision&order=seq`
  );
}
/**
 * 变更请求页上没有翻译的界面文字：用户录入的内容（`data-user-content`）不算，与界面文案拼在同一个文字节点里的用户数据（`data`：分支名、
 * 标题、评论，以及主干保护里的阶段名——阶段名是管理员录入的配置）先去掉；英文界面里不能有汉字，两种语言里都不能留下 `{v0}` 这样的占位符。
 */
async function untranslated(page: Page, english: boolean, data: readonly string[]): Promise<string[]> {
  return page.getByTestId('pr-detail').evaluate(
    (root, { english, data }) => {
      const texts: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = data.reduce((rest, value) => rest.split(value).join(''), node.textContent?.trim() ?? '');
        if (!text || node.parentElement?.closest('[data-user-content]')) continue;
        if (/\{v\d+\}/.test(text) || (english && /[\u4e00-\u9fff]/.test(text))) texts.push(text);
      }
      return texts;
    },
    { english, data }
  );
}
/** 列表与页面上「标题 · 待审核」那一项。 */
const reviewing = (title: string) => `${title} · ${t('待审核')}`;
/** 别人的命令经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
/** 合并在一条命令里核对合并预览并写主干，再落地：整轮负载下放宽。 */
const settled = { timeout: 80_000 };

test(
  '批准并合并：只差我的批准时一次请求完成批准与合并，合并人是我，审计两条读作批准并合并，作者收到已合并，本机落到这次合并；另一个标签页不产生第二个主干版本；必须处理的讨论未解决时整笔被拒、批准不记下（ADMIN-US-263 AC#5）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    const authorSide = await accountContext(browser, baseURL, editor);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const jia: Side = { page: authorSide.page, id: editor.id };
    const request = await submitted(jia, fixture, `批准并合并-${randomUUID().slice(0, 6)}`);

    await openPr(page, reviewing(request.title));
    const tab = await secondTab(page);
    await openPr(tab, reviewing(request.title));
    const button = page.getByTestId('pr-approve-merge');
    await expect(button).toHaveText(t('批准并合并'), live);
    await expect(tab.getByTestId('pr-approve-merge')).toBeVisible(live);
    await button.press('Enter');
    const merged = page.getByTestId('merge-landing-result');
    await expect(merged).toBeVisible(settled);
    const after = await state(page, fixture, space);
    await expect(merged).toHaveAttribute('data-main-head', after.head);
    expect((await prRow(page, fixture, request.id)).status).toBe('merged');
    expect(await approvalsOn(page, fixture, request.id)).toEqual([{ reviewer_id: merger.id, decision: 'approve' }]);
    // 审计：动作仍是批准与合并，带同一个操作标识；合并读作批准并合并、合并人是我
    // 审计投影的 details 列是整条事件：操作标识在它的顶层，命令字段与结果在它的 details 里
    const audit = await rows<{ action: string; actor_id: string; details: Record<string, unknown> }>(
      page,
      fixture,
      `admin_audit_events?${scope(space)}&pr_id=eq.${request.id}&select=action,actor_id,details&order=seq`
    );
    const mine = audit.slice(-2);
    expect(mine.map(event => [event.action, event.actor_id])).toEqual([
      ['review', merger.id],
      ['merge', merger.id]
    ]);
    expect(mine[0].details['operationId']).toBe(mine[1].details['operationId']);
    expect((mine[1].details['details'] as Record<string, unknown>)['result']).toMatchObject({
      mergedBy: merger.id,
      trigger: 'approve_merge'
    });
    // 作者不刷新收到一条已合并，写明合并人是我
    await expect
      .poll(() => noticesOn(jia.page, fixture, request.id), live)
      .toContainEqual(['merged', { mergedBy: merger.id }]);
    // 另一个标签页：页面显示已合并，入口不在了；主干只多了这一个版本
    await expect(tab.getByTestId('merge-checklist-merged')).toBeVisible(settled);
    await expect(tab.getByTestId('pr-approve-merge')).toHaveCount(0);
    expect((await state(page, fixture, space)).head).toBe(after.head);
    await tab.close();

    // 场景二：另一名审核者刚发表了一条必须处理的讨论——绕过界面的批准并合并整笔被拒，批准也没有记下；页面上只剩「批准」，清单指向讨论
    const second = await submitted(jia, fixture, `批准并合并二-${randomUUID().slice(0, 6)}`);
    await act(reviewerSide.page, space, {
      type: 'thread',
      id: `thread-${second.id}`,
      prId: second.id,
      candidateId: null,
      recordId: null,
      field: null,
      body: '先核对采购范围',
      required: true,
      mentions: []
    });
    const before = await spaceSnapshot(page, fixture, space);
    const refused = await api(page, space, approveMerge(second));
    expect(refused.status).toBe(409);
    expect(refused.body['error']).toBe(conditionRefusals.threads.code);
    expect(await approvalsOn(page, fixture, second.id)).toEqual([]);
    expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    await openPr(page, reviewing(second.title));
    await expect(page.locator('#merge-condition-threads')).toHaveAttribute('data-state', 'unmet', live);
    await expect(page.getByTestId('pr-approve')).toBeVisible();
    await expect(page.getByTestId('pr-approve-merge')).toHaveCount(0);
    for (const side of [authorSide, reviewerSide]) await side.context.close();
  }
);

test(
  '通过后自动合并：开启后最后一个批准到位由服务端合并、合并人是开启者，开启者本机不前进只是 ↓N 加一；作者推送新版本时自动关闭并通知开启者；开启者被降为编辑者后批准照常记下、不合并，开启者与作者收到已失效（ADMIN-US-263 AC#6）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    const authorSide = await accountContext(browser, baseURL, editor);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const adminSide = await accountContext(browser, baseURL, admin);
    const jia: Side = { page: authorSide.page, id: editor.id };

    // 场景一：丁（合并者）在界面上开启；审核者批准后同一请求内合并
    const first = await submitted(jia, fixture, `自动合并-${randomUUID().slice(0, 6)}`);
    await openPr(page, reviewing(first.title));
    const toggle = page.getByTestId('auto-merge-toggle');
    await expect(toggle).toHaveAttribute('data-enabled', 'false', live);
    await toggle.press('Enter');
    await expect(page.getByTestId('auto-merge-status')).toHaveAttribute('data-enabled', 'true', live);
    await expect(page.getByTestId('auto-merge-status')).toContainText(merger.email);
    expect((await prRow(page, fixture, first.id)).auto_merge_by).toBe(merger.id);
    const pullable = syncGroup(page).getByTestId('sync-pullable-count');
    // ↓N 为 0 时计数不出现
    const behind = (await pullable.count()) ? Number(await pullable.textContent()) : 0;
    const result = await act(reviewerSide.page, space, approval(first));
    expect(result['autoMerged']).toMatchObject({ mergedBy: merger.id, trigger: 'auto_merge' });
    expect(await prRow(page, fixture, first.id)).toMatchObject({ status: 'merged', auto_merge_by: null });
    await expect
      .poll(() => noticesOn(jia.page, fixture, first.id), live)
      .toContainEqual(['merged', { mergedBy: merger.id }]);
    // 自动合并不是本人在这台设备上的合并：本机主干不前进，↓N 加一，没有落地提示
    await expect(pullable).toHaveText(String(behind + 1), live);
    await expect(page.getByTestId('merge-landing-result')).toHaveCount(0);

    // 场景三：开启后作者推送新版本——自动关闭，丁不刷新看到开关回到未开启，收到一条写明原因的通知
    const second = await submitted(jia, fixture, `自动合并二-${randomUUID().slice(0, 6)}`);
    await openPr(page, reviewing(second.title));
    await page.getByTestId('auto-merge-toggle').press('Enter');
    await expect(page.getByTestId('auto-merge-status')).toHaveAttribute('data-enabled', 'true', live);
    await act(jia.page, space, {
      type: 'upload',
      register: null,
      taskId: second.id,
      expectedHead: second.source,
      commits: [
        exchangeCommit(
          `commit-${randomUUID()}`,
          second.source,
          jia.id,
          second.title,
          diffRecords({}, category(randomUUID(), `${second.title}-又一条`), () => 'assets')
        )
      ]
    });
    await expect(page.getByTestId('auto-merge-status')).toHaveAttribute('data-enabled', 'false', live);
    expect(await noticesOn(page, fixture, second.id)).toContainEqual([
      'auto-merge-lapsed',
      { reason: 'source-updated', actorId: editor.id }
    ]);

    // 场景二：开启后丁被管理员改为编辑者，审核者批准——批准照常记下，没有合并，丁与作者各收到一条已失效
    const third = await submitted(jia, fixture, `自动合并三-${randomUUID().slice(0, 6)}`);
    const revision = (await prRow(page, fixture, third.id)).revision;
    await act(page, space, { type: 'auto_merge', prId: third.id, enabled: true, expectedRevision: revision });
    const [member] = await rows<{ generation: number }>(
      adminSide.page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${merger.id}&select=generation`
    );
    await act(adminSide.page, space, {
      type: 'member',
      userId: merger.id,
      permissions: [...rolePresets.editor],
      active: true,
      expectedGeneration: member.generation
    });
    const lapsed = await act(reviewerSide.page, space, approval(third));
    expect(lapsed['autoMergeLapsed']).toMatchObject({ by: merger.id, reason: 'permission' });
    expect(await prRow(adminSide.page, fixture, third.id)).toMatchObject({ status: 'review', auto_merge_by: null });
    expect(await approvalsOn(adminSide.page, fixture, third.id)).toEqual([
      { reviewer_id: reviewer.id, decision: 'approve' }
    ]);
    const expected = ['auto-merge-lapsed', { reason: 'permission', actorId: reviewer.id }];
    await expect.poll(() => noticesOn(page, fixture, third.id), live).toContainEqual(expected);
    await expect.poll(() => noticesOn(jia.page, fixture, third.id), live).toContainEqual(expected);
    for (const side of [authorSide, reviewerSide, adminSide]) await side.context.close();
  }
);

test('角色与绕过界面：作者没有批准与自动合并开关、只看得到是否已开启；审核者有批准、没有批准并合并、合并与开关；只读成员都没有；直接调用批准并合并与自动合并都以无权限拒绝、数据不变（ADMIN-US-263 AC#7）', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  const { editor, reviewer, merger, viewer } = fixture.accounts;
  await login(page, editor);
  await enterWorkbench(page);
  const jia: Side = { page, id: editor.id };
  const request = await submitted(jia, fixture, `角色入口-${randomUUID().slice(0, 6)}`);
  const mergerSide = await accountContext(browser, baseURL, merger);
  const revision = (await prRow(page, fixture, request.id)).revision;
  await act(mergerSide.page, space, {
    type: 'auto_merge',
    prId: request.id,
    enabled: true,
    expectedRevision: revision
  });

  // 作者（只有编辑权）
  await openPr(page, reviewing(request.title));
  await expect(page.getByTestId('auto-merge-status')).toHaveAttribute('data-enabled', 'true', live);
  for (const testid of ['pr-approve', 'pr-request-changes', 'pr-approve-merge', 'pr-merge', 'auto-merge-toggle'])
    await expect(page.getByTestId(testid), testid).toHaveCount(0);
  // 审核者（没有合并权）
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  await openPr(reviewerSide.page, reviewing(request.title));
  await expect(reviewerSide.page.getByTestId('pr-approve')).toBeVisible(live);
  for (const testid of ['pr-approve-merge', 'pr-merge', 'auto-merge-toggle'])
    await expect(reviewerSide.page.getByTestId(testid), testid).toHaveCount(0);
  // 只读成员
  const viewerSide = await accountContext(browser, baseURL, viewer);
  await openPr(viewerSide.page, reviewing(request.title));
  await expect(viewerSide.page.getByTestId('merge-checklist')).toBeVisible(live);
  for (const testid of ['pr-approve', 'pr-approve-merge', 'pr-merge', 'auto-merge-toggle'])
    await expect(viewerSide.page.getByTestId(testid), testid).toHaveCount(0);

  // 绕过界面：作者批准并合并与关闭自动合并，审核者批准并合并与开关，只读成员批准——都以无权限拒绝，数据不变
  const now = (await prRow(page, fixture, request.id)).revision;
  const calls: [Page, Record<string, unknown>][] = [
    [page, approveMerge(request)],
    [page, { type: 'auto_merge', prId: request.id, enabled: false, expectedRevision: now }],
    [reviewerSide.page, approveMerge(request)],
    [reviewerSide.page, { type: 'auto_merge', prId: request.id, enabled: false, expectedRevision: now }],
    [viewerSide.page, approval(request)]
  ];
  for (const [side, command] of calls) {
    const before = await spaceSnapshot(mergerSide.page, fixture, space);
    const response = await api(side, space, command);
    expect(response.status, `${String(command['type'])}: ${JSON.stringify(response.body)}`).toBe(403);
    expect(response.body['error']).toBe('forbidden');
    expect(await spaceSnapshot(mergerSide.page, fixture, space)).toEqual(before);
  }
  expect(await prRow(page, fixture, request.id)).toMatchObject({ status: 'review', auto_merge_by: merger.id });
  for (const side of [mergerSide, reviewerSide, viewerSide]) await side.context.close();
});

test(
  '只用键盘：停用的合并按钮可聚焦、读屏经 aria-describedby 读出第一项未满足的条件，按下它焦点落到清单上的那一项；键盘批准之后按钮可用；键盘评论并提及；没有未翻译的文字（ADMIN-US-263 AC#9）',
  bilingual,
  async ({ page, browser, baseURL }, testInfo) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { editor, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    const authorSide = await accountContext(browser, baseURL, editor);
    const request = await submitted(
      { page: authorSide.page, id: editor.id },
      fixture,
      `键盘审核-${randomUUID().slice(0, 6)}`
    );
    await openPr(page, reviewing(request.title));

    // 合并按钮保留、可聚焦但停用；读屏读出的原因就是清单上第一项未满足的条件（审批阶段）
    const merge = page.getByTestId('pr-merge');
    await expect(merge).toHaveAttribute('aria-disabled', 'true', live);
    await merge.focus();
    await expect(merge).toBeFocused();
    const describedBy = (await merge.getAttribute('aria-describedby'))!;
    await expect(page.locator(`[id="${describedBy}"]`)).toHaveText(t(conditionRefusals.stages.message));
    await page.keyboard.press('Enter');
    await expect(page.locator('#merge-condition-stages')).toBeFocused();

    // 键盘评论并提及作者：正文里输入 @ 与作者邮箱的开头，候选只剩作者且已高亮，回车把邮箱写进正文，再到发表按回车
    const form = page.getByTestId('pr-comment-form');
    const body = form.locator('textarea').first();
    await body.focus();
    await page.keyboard.type(`请补上采购单号 @${editor.email.split('@')[0]}`);
    const mention = form.getByTestId('pr-mention-option');
    await expect(mention).toHaveCount(1);
    await expect(mention).toHaveAttribute('data-member-id', editor.id);
    await expect(mention).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    const commented = `请补上采购单号 @${editor.email}`;
    await expect(body).toHaveValue(`${commented} `);
    await form.getByTestId('pr-comment').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('pr-discussions').getByText(commented, { exact: true })).toBeVisible(live);
    await expect
      .poll(() => noticesOn(authorSide.page, fixture, request.id), live)
      .toContainEqual(['mentioned', { actorId: merger.id }]);

    // 键盘批准：之后合并按钮可用
    const approve = page.getByTestId('pr-approve');
    await approve.focus();
    await page.keyboard.press('Enter');
    await expect(merge).not.toHaveAttribute('aria-disabled', 'true', live);
    await expect(page.locator('#merge-condition-stages')).toHaveAttribute('data-state', 'met');
    const english = testInfo.project.name.endsWith('-en');
    expect(await untranslated(page, english, [request.title, '请补上采购单号', '审核'])).toEqual([]);
    expect((await prRow(page, fixture, request.id)).status).toBe('review');
    await authorSide.context.close();
  }
);

/** 让批准并合并的响应丢失：请求送到服务端、响应在路上断掉（连同自动重发共 `count` 次）；其余命令照常。 */
async function loseApproveMergeReceipts(context: BrowserContext, count = 4) {
  let remaining = count;
  const handler = async (route: Route) => {
    if (commandTypeOf(route.request()) !== 'approve_merge' || remaining <= 0) return route.fallback();
    remaining -= 1;
    await route.fetch();
    await route.abort('connectionreset');
    if (remaining === 0) await context.unroute(commandRoutes, handler);
  };
  await context.route(commandRoutes, handler);
}
/** 「我的修改」页需要处理区块里的一类条目。 */
const attentionOf = (page: Page, kind: string) =>
  page.getByTestId('my-changes-attention').locator(`[data-testid="attention-item"][data-kind="${kind}"]`);
/** 这条变更请求上的一类审计动作（审计投影按变更请求筛选）。 */
async function auditOn(page: Page, fixture: RoleFixture, prId: string, action: string) {
  return rows<{ actor_id: string; details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_audit_events?${scope(fixture.workbench)}&pr_id=eq.${prId}&action=eq.${action}&select=actor_id,details&order=seq`
  );
}

test('批准并合并的响应丢失（ADMIN-US-263 AC#5 场景三）：不显示落地结果、本机主干不前进，需要处理出现一条结果不确定；确认结果后批准与合并都只生效一次', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  const { editor, merger } = fixture.accounts;
  await login(page, merger);
  await enterWorkbench(page);
  const authorSide = await accountContext(browser, baseURL, editor);
  const request = await submitted(
    { page: authorSide.page, id: editor.id },
    fixture,
    `响应丢失-${randomUUID().slice(0, 6)}`
  );
  const before = await state(page, fixture, space);
  await openPr(page, reviewing(request.title));
  await expect(page.getByTestId('pr-approve-merge')).toBeVisible(live);
  await loseApproveMergeReceipts(page.context());
  await page.getByTestId('pr-approve-merge').press('Enter');
  await openView(page, '我的修改');
  const uncertain = attentionOf(page, 'uncertain');
  await expect(uncertain).toBeVisible(settled);
  // 没有落地提示，本机主干不前进：服务端已写下的那个版本计入 ↓N
  await expect(page.getByTestId('merge-landing-result')).toHaveCount(0);
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', settled);
  // 确认结果：按原幂等键查到已被接受，批准与合并都只生效一次
  await uncertain.locator('[data-testid="attention-action"][data-action="confirm"]').click();
  await expect(uncertain).toHaveCount(0, settled);
  expect(await approvalsOn(page, fixture, request.id)).toEqual([{ reviewer_id: merger.id, decision: 'approve' }]);
  const after = await state(page, fixture, space);
  expect((await prRow(page, fixture, request.id)).status).toBe('merged');
  const [mergeVersion] = await rows<{ parent_ids: string[] }>(
    page,
    fixture,
    `admin_commits?${scope(space)}&id=eq.${after.head}&select=parent_ids`
  );
  expect(mergeVersion.parent_ids).toEqual([before.head]);
  expect(await auditOn(page, fixture, request.id, 'review')).toHaveLength(1);
  expect(await auditOn(page, fixture, request.id, 'merge')).toHaveLength(1);
  await authorSide.context.close();
});

test('自动合并的关闭与不触发（ADMIN-US-263 AC#6）：另一名合并者关闭时开启者收到写明关闭人的通知、页面不刷新回到未开启，审计按变更请求筛选有开启与关闭两条，推送关闭那条归在它的变更请求上；只有主干前进时不关闭；必须处理的讨论未解决时批准不触发，讨论解决后也不自动合并、清单写明需手动合并', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  const { admin, editor, reviewer, merger } = fixture.accounts;
  await login(page, merger);
  await enterWorkbench(page);
  const authorSide = await accountContext(browser, baseURL, editor);
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  const adminSide = await accountContext(browser, baseURL, admin);
  const jia: Side = { page: authorSide.page, id: editor.id };
  const enable = async (request: Request) =>
    act(page, space, {
      type: 'auto_merge',
      prId: request.id,
      enabled: true,
      expectedRevision: (await prRow(page, fixture, request.id)).revision
    });

  // 场景三之二：丁开启，另一名合并者（管理员）关闭
  const closed = await submitted(jia, fixture, `被关闭-${randomUUID().slice(0, 6)}`);
  await openPr(page, reviewing(closed.title));
  await enable(closed);
  await expect(page.getByTestId('auto-merge-status')).toHaveAttribute('data-enabled', 'true', live);
  await act(adminSide.page, space, {
    type: 'auto_merge',
    prId: closed.id,
    enabled: false,
    expectedRevision: (await prRow(adminSide.page, fixture, closed.id)).revision
  });
  await expect(page.getByTestId('auto-merge-status')).toHaveAttribute('data-enabled', 'false', live);
  await expect
    .poll(() => noticesOn(page, fixture, closed.id), live)
    .toContainEqual(['auto-merge-lapsed', { reason: 'disabled', actorId: admin.id }]);
  expect((await auditOn(page, fixture, closed.id, 'auto_merge')).map(event => event.actor_id)).toEqual([
    merger.id,
    admin.id
  ]);
  // 场景三：推送关闭的那一条，审计归在它的变更请求上
  const pushed = await submitted(jia, fixture, `推送关闭-${randomUUID().slice(0, 6)}`);
  await enable(pushed);
  await act(jia.page, space, {
    type: 'upload',
    register: null,
    taskId: pushed.id,
    expectedHead: pushed.source,
    commits: [
      exchangeCommit(
        `commit-${randomUUID()}`,
        pushed.source,
        jia.id,
        pushed.title,
        diffRecords({}, category(randomUUID(), `${pushed.title}-又一条`), () => 'assets')
      )
    ]
  });
  expect((await prRow(page, fixture, pushed.id)).auto_merge_by).toBeNull();
  const uploads = await auditOn(page, fixture, pushed.id, 'upload');
  expect(JSON.stringify(uploads.at(-1)?.details)).toContain('autoMergeCleared');

  // 只有主干前进、来源没有新版本：不关闭
  const waiting = await submitted(jia, fixture, `只等主干-${randomUUID().slice(0, 6)}`);
  await enable(waiting);
  const other = await submitted(jia, fixture, `别的合并-${randomUUID().slice(0, 6)}`);
  await act(adminSide.page, space, approveMerge(other));
  expect((await prRow(page, fixture, other.id)).status).toBe('merged');
  expect(await prRow(page, fixture, waiting.id)).toMatchObject({ status: 'review', auto_merge_by: merger.id });

  // 场景四：审核者在自己发起的必须处理的讨论未解决时批准——不触发；讨论解决后条件凑齐也不自动合并，清单写明需手动合并
  const fourth = await submitted(jia, fixture, `讨论未解决-${randomUUID().slice(0, 6)}`);
  await enable(fourth);
  const threadId = `thread-${fourth.id}`;
  await act(reviewerSide.page, space, {
    type: 'thread',
    id: threadId,
    prId: fourth.id,
    candidateId: null,
    recordId: null,
    field: null,
    body: '先核对',
    required: true,
    mentions: []
  });
  const approved = await act(reviewerSide.page, space, approval(fourth));
  expect(approved).not.toHaveProperty('autoMerged');
  await act(reviewerSide.page, space, { type: 'resolve_thread', threadId, resolved: true, expectedRevision: 0 });
  expect(await prRow(page, fixture, fourth.id)).toMatchObject({ status: 'review', auto_merge_by: merger.id });
  await openPr(page, reviewing(fourth.title));
  await expect(page.getByTestId('auto-merge-manual')).toBeVisible(live);
  for (const side of [authorSide, reviewerSide, adminSide]) await side.context.close();
});

test('排除名单的第四类与管理员作者（ADMIN-US-263 AC#7）：在甲的当前合并预览上手动填写过取值的合并者没有批准与批准并合并、写明原因，还能批准的成员不含他，在只做了二选一的乙上照常批准；管理员作者在自己的丁上没有批准、退回修改、批准并合并与撤销阻塞意见，在甲上有撤销阻塞意见；每一次直接调用都被拒、数据不变', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  const { admin, editor, reviewer, merger } = fixture.accounts;
  await login(page, merger);
  await enterWorkbench(page);
  const authorSide = await accountContext(browser, baseURL, editor);
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  const adminSide = await accountContext(browser, baseURL, admin);
  await Promise.all([authorSide, reviewerSide, adminSide].map(side => enterWorkbench(side.page)));
  const actors = {
    editor: { page: authorSide.page, id: editor.id },
    merger: { page, id: merger.id },
    reviewer: { page: reviewerSide.page, id: reviewer.id }
  };
  // 甲：一处冲突，合并者手动填写；乙：一处冲突，合并者只选「用主干的」
  const jia = await prepareConflict(actors, fixture, space, randomUUID());
  const yi = await prepareConflict(actors, fixture, space, randomUUID());
  const preview = async (target: typeof jia, choice: Record<string, unknown>) => {
    const pr = (await state(page, fixture, space)).prs.find(item => item.id === target.pr.id)!;
    const result = await act(page, space, {
      type: 'candidate',
      prId: target.pr.id,
      expectedRevision: pr.revision,
      resolutions: [{ key: `${target.recordId}/status`, ...choice }]
    });
    return String(result['candidateId']);
  };
  const jiaCandidate = await preview(jia, { choice: 'custom', value: '手填的状态' });
  await preview(yi, { choice: 'target' });
  const jiaRequest: Request = {
    id: jia.pr.id,
    title: jia.pr.title,
    source: jia.pr.source,
    candidateId: jiaCandidate,
    target: (await state(page, fixture, space)).head
  };
  await act(reviewerSide.page, space, { ...approval(jiaRequest), decision: 'request_changes', reason: '再核对状态' });

  // 丙（合并者）在甲上：没有批准与批准并合并，写明原因；退回修改照常；还能批准的成员不含他
  await openPr(page, reviewing(jia.pr.title));
  await expect(page.getByTestId('pr-review-ineligible')).toHaveAttribute('data-reason', 'manual-value', live);
  await expect(page.getByTestId('pr-request-changes')).toBeVisible();
  for (const testid of ['pr-approve', 'pr-approve-merge'])
    await expect(page.getByTestId(testid), testid).toHaveCount(0);
  await expect(page.getByTestId('stage-approvers').first()).toBeVisible();
  await expect(page.getByTestId('stage-approvers').first()).not.toContainText(merger.email);
  // 在乙上只做了二选一：批准照常出现
  await openPr(page, reviewing(yi.pr.title));
  await expect(page.getByTestId('pr-approve')).toBeVisible(live);

  // 戊（管理员）自己发起的丁，上面有审核者的退回修改
  const ding = await submitted(
    { page: adminSide.page, id: admin.id },
    fixture,
    `管理员发起-${randomUUID().slice(0, 6)}`
  );
  await act(reviewerSide.page, space, { ...approval(ding), decision: 'request_changes', reason: '补上说明' });
  await openPr(adminSide.page, reviewing(ding.title));
  await expect(adminSide.page.getByTestId('pr-review-ineligible')).toHaveAttribute('data-reason', 'author', live);
  for (const testid of ['pr-approve', 'pr-request-changes', 'pr-approve-merge', 'pr-dismiss'])
    await expect(adminSide.page.getByTestId(testid), testid).toHaveCount(0);
  await openPr(adminSide.page, reviewing(jia.pr.title));
  await expect(adminSide.page.getByTestId('pr-dismiss')).toBeVisible(live);

  // 绕过界面：丙对甲批准与批准并合并，戊对丁批准、批准并合并与撤销阻塞意见——都被拒，数据不变
  const calls: [Page, Record<string, unknown>][] = [
    [page, approval(jiaRequest)],
    [page, approveMerge(jiaRequest)],
    [adminSide.page, approval(ding)],
    [adminSide.page, approveMerge(ding)],
    [
      adminSide.page,
      {
        type: 'dismiss',
        prId: ding.id,
        reviewerId: reviewer.id,
        reason: '自己撤销',
        // 审核者在丁上的意见只有一条：撤销按那名审核者的意见修订号核对
        expectedRevision: 1
      }
    ]
  ];
  for (const [side, command] of calls) {
    const before = await spaceSnapshot(reviewerSide.page, fixture, space);
    const response = await api(side, space, command);
    expect(response.status, `${String(command['type'])}: ${JSON.stringify(response.body)}`).toBe(403);
    expect(response.body['error']).toBe('forbidden');
    expect(await spaceSnapshot(reviewerSide.page, fixture, space)).toEqual(before);
  }
  expect((await approvalsOn(page, fixture, jia.pr.id)).map(row => row.decision)).toEqual(['request_changes']);
  expect((await approvalsOn(page, fixture, ding.id)).map(row => row.decision)).toEqual(['request_changes']);
  for (const side of [authorSide, reviewerSide, adminSide]) await side.context.close();
});
