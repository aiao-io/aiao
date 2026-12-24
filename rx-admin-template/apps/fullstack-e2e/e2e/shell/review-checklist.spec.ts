import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import { conditionRefusals, type ConditionKey } from '../../../../../packages/rx-collaboration/src/merge-conditions.js';
import type { Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  countCommands,
  enterWorkbench,
  exchangeCommit,
  issueInvitation,
  login,
  openPr,
  openPrTab,
  rows,
  scope,
  spaceSnapshot,
  state,
  t,
  whileOffline
} from '../support/index.js';

/**
 * 审核一屏完成（ADMIN-US-263 交付阶段第 1 步）的三端用例：一屏布局与离线（AC#1）、合并条件清单的四种状态（AC#2）、「没有可以批准的成员」
 * （AC#3 场景一，前置用 ADMIN-US-254 的第三类：来源版本的作者进排除名单）。三个 Playwright 项目跑同一份文件，中文与英文各一遍（`@bilingual`；界面文案经 `t()` 取，用户数据照旧写中文）。
 * 清单是 `merge-checklist`，每项是 `merge-condition`（`#merge-condition-<键>`，带 `data-condition` 与 `data-state`）；合并停用的原因在
 * `pr-merge-reason`（`data-code`），离线说明是 `pr-offline`。变更请求、冲突处理与审核经命令入口准备（与界面上的同一条命令），界面只验呈现。
 */

/** 一个账号的页面与用户标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口推送、还没送审的一条分支：标识（也用作变更请求标识）、标题与分支头。 */
interface Branch {
  id: string;
  title: string;
  source: string;
}
/** 经命令入口送审的一条变更请求：送审时的合并预览与那一刻的主干头，另带冲突数与检查数。 */
interface Request extends Branch {
  candidateId: string;
  target: string;
  conflictCount: number;
  checkCount: number;
}

/** 一条资产分类（共同起点里没有它时是新增）。 */
const category = (id: string, name: string, description?: string): Records => ({
  [id]: { entity: 'AssetCategory', fields: description === undefined ? { name } : { name, description } }
});
/** 以一个账号的会话在此刻的主干上建分支并推送一个版本（`before` → `after`）。 */
async function pushed(side: Side, fixture: RoleFixture, title: string, before: Records, after: Records) {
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
        diffRecords(before, after, () => 'assets')
      )
    ]
  });
  return { id, title, source } satisfies Branch;
}
/** 在分支上再推送一个版本（审核中的变更请求随之在同一事务里重算合并预览，ADMIN-US-262）；返回新的分支头。 */
async function pushAgain(side: Side, fixture: RoleFixture, branch: Branch, before: Records, after: Records) {
  const next = `commit-${randomUUID()}`;
  await act(side.page, fixture.workbench, {
    type: 'upload',
    register: null,
    taskId: branch.id,
    expectedHead: branch.source,
    commits: [
      exchangeCommit(
        next,
        branch.source,
        side.id,
        branch.title,
        diffRecords(before, after, () => 'assets')
      )
    ]
  });
  return next;
}
/** 送审一条已推送的分支（一步完成，服务端在同一事务里生成合并预览）。 */
async function submit(side: Side, fixture: RoleFixture, branch: Branch): Promise<Request> {
  const space = fixture.workbench;
  const { head } = await state(side.page, fixture, space);
  const result = await act(side.page, space, {
    type: 'submit',
    id: branch.id,
    taskId: branch.id,
    title: branch.title,
    description: '',
    expectedSource: branch.source
  });
  return {
    ...branch,
    candidateId: String(result['candidateId']),
    target: head,
    conflictCount: Number(result['conflictCount']),
    checkCount: Number(result['checkCount'])
  };
}
/** 在此刻的主干上建分支、推送一个版本再送审。 */
async function submitted(side: Side, fixture: RoleFixture, title: string, before: Records, after: Records) {
  return submit(side, fixture, await pushed(side, fixture, title, before, after));
}
/** 一条审核结论；`expectedRevision` 是审核者在这条变更请求上的审核修订号（{@link reviewRevisionOf}）。 */
const conclusion = (
  prId: string,
  candidateId: string,
  source: string,
  decision: 'approve' | 'request_changes',
  expectedRevision = 0
) => ({
  type: 'review',
  prId,
  candidateId,
  expectedSource: source,
  decision,
  reason: decision === 'approve' ? '' : '请先确认采购范围',
  expectedRevision
});
/** 让主干前进：合并者送审一条分支、审核者批准、合并者合并（都经命令入口）。 */
async function land(
  merger: Side,
  reviewer: Side,
  fixture: RoleFixture,
  title: string,
  before: Records,
  after: Records
) {
  const request = await submitted(merger, fixture, title, before, after);
  await act(reviewer.page, fixture.workbench, conclusion(request.id, request.candidateId, request.source, 'approve'));
  await act(merger.page, fixture.workbench, {
    type: 'merge',
    prId: request.id,
    candidateId: request.candidateId,
    expectedSource: request.source,
    expectedTarget: request.target
  });
}
/** 变更请求此刻的修订号、当前合并预览与分支头（经只读投影）。 */
async function current(page: Page, fixture: RoleFixture, prId: string) {
  const now = await state(page, fixture, fixture.workbench);
  const pr = now.prs.find(item => item.id === prId)!;
  return {
    revision: pr.revision,
    candidateId: pr.candidateId!,
    source: now.tasks.find(task => task.id === pr.taskId)!.head,
    head: now.head
  };
}
/**
 * 审核者在这条变更请求上的审核修订号（经只读投影读审核记录）：他自己的结论与针对他的撤销里最大的修订号，同服务端 `reviewRevision()`。
 * 审核与撤销阻塞意见都按它核对 `expectedRevision`（不是变更请求的修订号）。
 */
async function reviewRevisionOf(page: Page, fixture: RoleFixture, prId: string, reviewerId: string) {
  const reviews = await rows<{
    reviewer_id: string;
    decision: string;
    dismissed_reviewer_id: string | null;
    revision: number;
  }>(
    page,
    fixture,
    `admin_reviews?${scope(fixture.workbench)}&pr_id=eq.${prId}&select=reviewer_id,decision,dismissed_reviewer_id,revision`
  );
  return reviews
    .filter(review =>
      review.decision === 'dismiss' ? review.dismissed_reviewer_id === reviewerId : review.reviewer_id === reviewerId
    )
    .reduce((revision, review) => Math.max(revision, review.revision), 0);
}
/** 清单上的一项。 */
const condition = (page: Page, key: ConditionKey) => page.locator(`#merge-condition-${key}`);
/** 变更请求列表与页面上「标题 · 待审核」那一项。 */
const reviewing = (title: string) => `${title} · ${t('待审核')}`;
/** 别人的命令经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
/** 页面（与协作区）没有横向滚动条。改视口后的重排是异步的：先等测量不再溢出，再等两帧复测，稳定才算数。 */
async function expectNoHorizontalScroll(page: Page) {
  const overflow = () =>
    page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll<HTMLElement>('.collaboration')].some(
        node => node.scrollWidth > node.clientWidth
      )
    );
  await expect.poll(overflow, { timeout: 10_000 }).toBe(false);
  await page.evaluate(
    () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  );
  expect(await overflow()).toBe(false);
}

test(
  '审核分三个页签（D-33 起，接替一屏）：对话里是标题、说明、讨论、合并条件清单与右侧栏，改动页签就地标出检查未通过的那条，版本在版本页签；1280 与 375 像素下没有横向滚动、375 下右侧栏排在合并框之后；断网后入口保留并停用、读出离线原因，联网后不自动发出（ADMIN-US-263 AC#1，ADMIN-US-277 AC#2、AC#3）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer, merger } = fixture.accounts;
    // 停在页面上的是合并者丙（不是作者）：批准、退回修改、合并与评论四个入口都有
    await login(page, merger);
    await enterWorkbench(page);
    const bing: Side = { page, id: merger.id };
    const authorSide = await accountContext(browser, baseURL, editor);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const jia: Side = { page: authorSide.page, id: editor.id };
    const yi: Side = { page: reviewerSide.page, id: reviewer.id };
    // 主干上一条分类；分支新增 3 条，其中 1 条与它同名：并进主干之后名称不再唯一（1 项检查不通过）。同名的记录里按标识排在第一的不报
    // 唯一（checks.ts）：主干那条的标识排在前面，唯一检查才落在分支新增的那条上、在改动里就地标出
    const name = `一屏基线-${randomUUID().slice(0, 8)}`;
    const [baseId, duplicate] = [randomUUID(), randomUUID()].sort();
    await land(bing, yi, fixture, '登记一屏基线', {}, category(baseId, name));
    const request = await submitted(
      jia,
      fixture,
      '一屏审核的调价',
      {},
      {
        ...category(duplicate, name),
        ...category(randomUUID(), `${name}-乙`),
        ...category(randomUUID(), `${name}-丙`)
      }
    );
    expect([request.conflictCount, request.checkCount]).toEqual([0, 1]);
    // 两条讨论：一条在同名的那条记录的名称上，一条在整条变更请求上
    await act(jia.page, space, {
      type: 'thread',
      id: `thread-record-${request.id}`,
      prId: request.id,
      candidateId: request.candidateId,
      recordId: duplicate,
      field: 'name',
      body: '名称会重复',
      required: false,
      mentions: []
    });
    await act(jia.page, space, {
      type: 'thread',
      id: `thread-request-${request.id}`,
      prId: request.id,
      candidateId: null,
      recordId: null,
      field: null,
      body: '整单再看一下',
      required: false,
      mentions: []
    });

    await page.setViewportSize({ width: 1280, height: 900 });
    await openPr(page, reviewing(request.title));
    const detail = page.getByTestId('pr-detail');
    // 三个页签（GitHub 的 Conversation / Commits / Files changed），停在对话：页头、说明、讨论、合并框与右侧栏；没有阶段选择
    await expect(detail.getByTestId('pr-tab')).toHaveCount(3);
    await expect(detail).toHaveAttribute('data-tab', 'conversation');
    for (const testid of ['pr-header', 'pr-description', 'pr-discussions', 'merge-checklist', 'pr-sidebar'])
      await expect(detail.getByTestId(testid), testid).toBeVisible(live);
    await expect(detail.getByTestId('pr-changes')).toHaveCount(0);
    await expect(page.getByLabel(t('审批阶段'), { exact: true })).toHaveCount(0);
    await expect(detail.getByTestId('merge-condition')).toHaveCount(9);
    await expect(detail.getByText('名称会重复', { exact: true })).toBeVisible();
    await expect(detail.getByText('整单再看一下', { exact: true })).toBeVisible();
    await expectNoHorizontalScroll(page);
    // 改动页签：按记录与字段列出，检查未通过的那条就地标出原因
    await openPrTab(page, 'files');
    const issue = page.locator(`[data-record-id="${duplicate}"] [data-testid="diff-check-issue"]`);
    await expect(issue).toHaveText(t('名称必须唯一'));
    await expectNoHorizontalScroll(page);
    // 版本页签：来源分支上的版本与历史合并预览
    await openPrTab(page, 'commits');
    await expect(page.getByTestId('pr-history')).toBeVisible();

    // 375 像素：对话页签纵向排列，右侧栏排在合并框之后，没有横向滚动
    await openPrTab(page, 'conversation');
    await page.setViewportSize({ width: 375, height: 812 });
    // 重绘（375 像素切版）期间元素可能瞬时没有包围盒：比较放进轮询，两侧都量得到且顺序成立才通过（与 pulls 的窄屏纵向比较同法）
    await expect
      .poll(async () => {
        const discussions = await page.getByTestId('pr-discussions').boundingBox();
        const checklist = await page.getByTestId('merge-checklist').boundingBox();
        const sidebar = await page.getByTestId('pr-sidebar').boundingBox();
        return discussions && checklist && sidebar && discussions.y < checklist.y && checklist.y < sidebar.y;
      })
      .toBe(true);
    await expectNoHorizontalScroll(page);

    // 断网：已读到的内容照常可读并写明离线；批准、退回修改、合并与评论保留但停用、读屏读出离线原因，点了不发请求
    await page.setViewportSize({ width: 1280, height: 900 });
    const commands = countCommands(page.context());
    const before = await spaceSnapshot(page, fixture, space);
    await whileOffline(page, async () => {
      const note = page.getByTestId('pr-offline');
      await expect(note).toHaveText(t('当前离线：联网后再试，离线时不会发出请求'), live);
      const noteId = (await note.getAttribute('id'))!;
      // 停用的入口是 aria-disabled（保留、可聚焦），Playwright 的 click() 会一直等它可用：照样点下去（force），只把焦点移到离线说明，
      // 不发命令（联网后核对一条都没有发出）。离线说明在页头，三个页签都有；改动行上的评论在改动页签
      const offlineEntry = async (testid: string) => {
        const entry = page.getByTestId(testid).first();
        await expect(entry, testid).toHaveAttribute('aria-disabled', 'true');
        await expect(entry, testid).toHaveAttribute('data-disabled-reason', 'offline');
        await expect(entry, testid).toHaveAttribute('aria-describedby', noteId);
        await entry.click({ force: true });
        await expect(note, testid).toBeFocused();
      };
      for (const testid of ['pr-approve', 'pr-request-changes', 'pr-merge', 'pr-comment']) await offlineEntry(testid);
      await openPrTab(page, 'files');
      await expect(issue).toBeVisible();
      await offlineEntry('change-comment');
      await openPrTab(page, 'conversation');
    });
    // 恢复联网：入口恢复可用，离线时点过的结论一条都没有发出
    await expect(page.getByTestId('pr-offline')).toHaveCount(0, live);
    await expect(page.getByTestId('pr-request-changes')).not.toHaveAttribute('aria-disabled', 'true');
    expect(commands()).toBe(0);
    expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    for (const side of [authorSide, reviewerSide]) await side.context.close();
  }
);

test(
  '合并条件清单的四种状态：逐项写明、按钮可聚焦但停用并指向第一项，绕过界面的合并被拒且拒绝码与第一项一致、主干与变更请求不变，补上批准后按钮可用（ADMIN-US-263 AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    const bing: Side = { page, id: merger.id };
    const authorSide = await accountContext(browser, baseURL, editor);
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const adminSide = await accountContext(browser, baseURL, admin);
    const jia: Side = { page: authorSide.page, id: editor.id };
    const yi: Side = { page: reviewerSide.page, id: reviewer.id };
    const wu: Side = { page: adminSide.page, id: admin.id };
    const merge = page.getByTestId('pr-merge');
    const reason = page.getByTestId('pr-merge-reason');
    /**
     * 合并停用、可聚焦，原因写第一项未满足的条件；用键盘按下它焦点落到清单上的那一项；绕过界面直接合并被拒，拒绝码就是那一项的，
     * 主干、分支、版本与变更请求都不变。
     */
    const expectRefused = async (key: ConditionKey, code: string, prId: string) => {
      await expect(condition(page, key)).toHaveAttribute('data-state', 'unmet', live);
      await expect(merge).toHaveAttribute('aria-disabled', 'true');
      await expect(reason).toHaveAttribute('data-code', code);
      await merge.focus();
      await expect(merge).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(condition(page, key)).toBeFocused();
      const now = await current(page, fixture, prId);
      const before = await spaceSnapshot(page, fixture, space);
      const refused = await api(page, space, {
        type: 'merge',
        prId,
        candidateId: now.candidateId,
        expectedSource: now.source,
        expectedTarget: now.head
      });
      expect([refused.status, refused.body['error']], JSON.stringify(refused.body)).toEqual([
        409,
        conditionRefusals[key].code
      ]);
      expect(String(refused.body['message'])).toBe(conditionRefusals[key].message);
      expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    };

    // 主干上一条带说明的分类；分支改它的说明并新增一条同名分类，之后主干把说明改成别的值
    const recordId = randomUUID();
    const duplicate = randomUUID();
    const name = `清单基线-${recordId.slice(0, 8)}`;
    const base = category(recordId, name, '原说明');
    await land(bing, yi, fixture, '登记清单基线', {}, base);
    const first = { ...category(recordId, name, '甲的说明'), ...category(duplicate, name) };
    const branch = await pushed(jia, fixture, '清单的四种状态', base, first);
    await land(bing, yi, fixture, '主干改说明', base, category(recordId, name, '丙的说明'));
    const request = await submit(jia, fixture, branch);
    expect(request.conflictCount).toBe(1);

    // 状态一：1 处未解决的冲突
    await openPr(page, reviewing(request.title));
    await expect(condition(page, 'conflicts')).toContainText(t('还有 {v0} 处未解决的冲突', { v0: 1 }), live);
    for (const key of ['status', 'preview'] as const)
      await expect(condition(page, key), key).toHaveAttribute('data-state', 'met');
    await expectRefused('conflicts', 'conflicts', request.id);

    // 状态二：合并者按主干的取值处理冲突，冲突已解决，但同名分类让 1 项检查不通过
    const resolved = await current(page, fixture, request.id);
    await act(page, space, {
      type: 'candidate',
      prId: request.id,
      expectedRevision: resolved.revision,
      resolutions: [{ key: `${recordId}/description`, choice: 'target' }]
    });
    await expect(condition(page, 'conflicts')).toHaveAttribute('data-state', 'met', live);
    await expect(condition(page, 'checks')).toContainText(t('{v0} 项检查未通过', { v0: 1 }), live);
    await expectRefused('checks', 'checks', request.id);

    // 状态三：作者再推送一版（说明与主干一致、同名分类改名），检查通过；改名之后的那条仍是新增，合并预览照样有改动（「有改动」一项不会
    // 抢在退回修改之前未满足）；审核者退回修改并发起 1 条必须处理的讨论
    const renamed = { ...category(recordId, name, '丙的说明'), ...category(duplicate, `${name}-改名`) };
    await pushAgain(jia, fixture, branch, first, renamed);
    const third = await current(page, fixture, request.id);
    await act(yi.page, space, conclusion(request.id, third.candidateId, third.source, 'request_changes'));
    const threadId = `required-${request.id}`;
    await act(yi.page, space, {
      type: 'thread',
      id: threadId,
      prId: request.id,
      candidateId: null,
      recordId: null,
      field: null,
      body: '采购范围要先确认',
      required: true,
      mentions: []
    });
    await expect(condition(page, 'checks')).toHaveAttribute('data-state', 'met', live);
    await expect(condition(page, 'changes')).toHaveAttribute('data-state', 'met');
    const blockers = condition(page, 'blockers');
    await expect(blockers).toContainText(t('{v0} 条未解除的退回修改', { v0: 1 }), live);
    await expect(blockers).toContainText(reviewer.email);
    const threads = condition(page, 'threads');
    await expect(threads).toContainText(t('{v0} 条必须处理的讨论未解决', { v0: 1 }), live);
    await expectRefused('blockers', 'blockers', request.id);
    // 讨论一项可以跳到那条讨论
    await threads.getByRole('link', { name: t('查看讨论'), exact: true }).click();
    await expect(page.locator(`#thread-${threadId}`)).toBeFocused();

    // 状态四：管理员撤销退回修改、审核者把讨论标为已解决，只差 1 人批准
    await act(wu.page, space, {
      type: 'dismiss',
      prId: request.id,
      reviewerId: reviewer.id,
      reason: '已当面确认',
      expectedRevision: await reviewRevisionOf(page, fixture, request.id, reviewer.id)
    });
    await act(yi.page, space, { type: 'resolve_thread', threadId, resolved: true, expectedRevision: 0 });
    await expect(blockers).toHaveAttribute('data-state', 'met', live);
    await expect(threads).toHaveAttribute('data-state', 'met', live);
    await expect(page.locator('[data-testid="pr-stage"]')).toContainText(
      t('{v0}：已有 {v1} 人，还差 {v2} 人', { v0: '审核', v1: 0, v2: 1 })
    );
    await expectRefused('stages', 'approval', request.id);

    // 补上那 1 人的批准：页面不刷新，按钮可用
    const fourth = await current(page, fixture, request.id);
    const revision = await reviewRevisionOf(page, fixture, request.id, reviewer.id);
    await act(yi.page, space, conclusion(request.id, fourth.candidateId, fourth.source, 'approve', revision));
    await expect(condition(page, 'stages')).toHaveAttribute('data-state', 'met', live);
    await expect(merge).not.toHaveAttribute('aria-disabled', 'true');
    await expect(reason).toHaveCount(0);
    for (const side of [authorSide, reviewerSide, adminSide]) await side.context.close();
  }
);

test(
  '没有可以批准的成员：管理员看到邀请审核者（/invite）与修改主干保护（/protection），编辑者只看到说明与管理员名单；邀请进审核者后各端不刷新即列出可以批准的成员（ADMIN-US-263 AC#3 场景一）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request, 1);
    const space = fixture.workbench;
    const { admin, merger, editor, reviewer } = fixture.accounts;
    const newcomer = fixture.extra[0];
    // 合并者写下分支上的版本，再把分支移交给管理员；管理员接收后送审——合并者是来源版本的作者，不能审核（C05 修订第 ① 项第三类）
    const writer = await accountContext(browser, baseURL, merger);
    const branch = await pushed(
      { page: writer.page, id: merger.id },
      fixture,
      `无人可批-${randomUUID().slice(0, 6)}`,
      {},
      category(randomUUID(), '无人可批的分类')
    );
    await act(writer.page, space, { type: 'transfer_task', taskId: branch.id, toId: admin.id, expectedRevision: 0 });
    await login(page, admin);
    await enterWorkbench(page);
    await act(page, space, { type: 'answer_transfer', taskId: branch.id, accept: true, expectedRevision: 1 });
    // 审核者降为编辑者：除管理员外持有审核权的只剩合并者
    const [member] = await rows<{ generation: number }>(
      page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${reviewer.id}&select=generation`
    );
    await act(page, space, {
      type: 'member',
      userId: reviewer.id,
      permissions: fixture.permissions.editor,
      active: true,
      expectedGeneration: member.generation
    });
    await submit({ page, id: admin.id }, fixture, branch);

    await openPr(page, reviewing(branch.title));
    await expect(page.getByTestId('stage-no-approver')).toHaveText(t('当前没有可以批准此变更的成员'), live);
    await expect(page.getByTestId('stage-outlet-invite')).toBeVisible();
    await expect(page.getByTestId('stage-outlet-protection')).toBeVisible();
    await expect(page.getByTestId('stage-admins')).toHaveCount(0);
    const other = await accountContext(browser, baseURL, editor);
    await openPr(other.page, reviewing(branch.title));
    await expect(other.page.getByTestId('stage-no-approver')).toBeVisible(live);
    await expect(other.page.getByTestId('stage-outlet-invite')).toHaveCount(0);
    await expect(other.page.getByTestId('stage-outlet-protection')).toHaveCount(0);
    await expect(other.page.getByTestId('stage-admins')).toContainText(admin.email);
    await page.getByTestId('stage-outlet-invite').click();
    await expect(page).toHaveURL(/\/invite$/);
    await page.goBack();
    await expect(page.getByTestId('stage-no-approver')).toBeVisible(live);
    await page.getByTestId('stage-outlet-protection').click();
    await expect(page).toHaveURL(/\/protection$/);
    await page.goBack();
    await expect(page.getByTestId('stage-no-approver')).toBeVisible(live);

    // 邀请进一名审核者，他接受之后：两端不刷新即列出可以批准的成员
    const issued = await issueInvitation(page, space, newcomer.email, { role: 'reviewer' });
    const guest = await accountContext(browser, baseURL, newcomer, issued.target);
    const joined = await api(guest.page, space, { type: 'accept_invite', id: issued.id, tokenHash: issued.token });
    expect(joined.status, JSON.stringify(joined.body)).toBe(200);
    for (const side of [page, other.page]) {
      await expect(side.getByTestId('stage-approvers')).toContainText(newcomer.email, { timeout: 30_000 });
      await expect(side.getByTestId('stage-no-approver')).toHaveCount(0);
    }
    await guest.context.close();
    await other.context.close();
    await writer.context.close();
  }
);
