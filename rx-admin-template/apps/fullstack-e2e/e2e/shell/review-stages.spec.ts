import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Stage } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  enterWorkbench,
  exchangeCommit,
  login,
  openPr,
  openView,
  rows,
  scope,
  state,
  t
} from '../support/index.js';

/**
 * 批准由服务端归入阶段（ADMIN-US-263 AC#4，交付阶段第 2 步）：一个工作台，编辑者是作者，甲（审核者）、乙（合并者）、丙（管理员）都不是作者、
 * 也不在排除名单内。管理员在四种配置之间经命令入口切换主干保护（与「主干保护」页的保存同一条命令），每种配置各送审一条变更请求；批准经命令入口发出
 * （与页面上的「批准当前合并预览」同一条命令，页面没有阶段选择由 `src/client/pr-view.spec.ts` 断言），界面只验审核区的阶段行与通知。
 * 三个 Playwright 项目跑同一份文件。
 */

/** 一个已登录的参与者：页面与账号标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口送审的一条变更请求与它的合并预览。 */
interface Request {
  id: string;
  title: string;
  candidateId: string;
  source: string;
}

/** 以作者的会话在此刻的主干上建分支、推送一个版本再送审（服务端在同一事务里生成合并预览）。 */
async function submitted(author: Side, fixture: RoleFixture, title: string): Promise<Request> {
  const space = fixture.workbench;
  const id = `cr-${randomUUID()}`;
  const { head } = await state(author.page, fixture, space);
  const source = `commit-${id}`;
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
        author.id,
        title,
        diffRecords({}, { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: title } } }, () => 'assets')
      )
    ]
  });
  const result = await act(author.page, space, {
    type: 'submit',
    id,
    taskId: id,
    title,
    description: '',
    expectedSource: source
  });
  return { id, title, candidateId: String(result['candidateId']), source };
}
/** 批准当前合并预览（不带阶段标识）；`expectedRevision` 是批准人在这条变更请求上已有的结论数。 */
const approval = (request: Request, expectedRevision = 0) => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision: 'approve',
  reason: '',
  expectedRevision
});
/** 以管理员的会话换主干保护（读出当前修订号再保存）。 */
async function setPolicy(page: Page, fixture: RoleFixture, stages: Stage[]) {
  const { policy } = await state(page, fixture, fixture.workbench);
  await act(page, fixture.workbench, { type: 'policy', stages, expectedVersion: policy.version });
}
/** 审核区里的一个阶段行（`pr-stage`）。 */
const stageRow = (page: Page, id: string) => page.locator(`[data-testid="pr-stage"][data-stage-id="${id}"]`);
/** 阶段已满足的说法（阶段名是工作台的配置，原样显示）。 */
const met = (name: string, count: number) => t('{v0}：已满足（已有 {v1} 人）', { v0: name, v1: count });
/** 阶段还差几人的说法。 */
const short = (name: string, count: number, minimum = 1) =>
  t('{v0}：已有 {v1} 人，还差 {v2} 人', { v0: name, v1: count, v2: minimum - count });
/** 计入这一阶段的人（成员的邮箱）。 */
const counted = (...emails: string[]) => t('计入此阶段：{v0}', { v0: emails.join(t('、')) });
/** 别人的批准经实时通道到达停在页面上的人：整轮负载下超过默认的 5 秒。 */
const live = { timeout: 20_000 };
/** 变更请求列表与页面上「标题 · 待审核」那一项。 */
const reviewing = (title: string) => `${title} · ${t('待审核')}`;
/** 本人收到的通知（通知投影只返回本人的）。 */
const noticesOf = (page: Page, fixture: RoleFixture) =>
  rows<{ kind: string; pr_id: string | null; details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&select=kind,pr_id,details&order=seq`
  );

test(
  '批准由服务端归入阶段：四种配置各走一遍，清单写明计入哪个阶段，后续阶段的审核者不刷新收到通知，带阶段标识的批准被服务端拒绝（ADMIN-US-263 AC#4）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { admin, editor, reviewer, merger } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    const bing: Side = { page, id: admin.id };
    const authorSide = await accountContext(browser, baseURL, editor);
    const author: Side = { page: authorSide.page, id: editor.id };
    const jiaSide = await accountContext(browser, baseURL, reviewer);
    const jia: Side = { page: jiaSide.page, id: reviewer.id };
    const yiSide = await accountContext(browser, baseURL, merger);
    const yi: Side = { page: yiSide.page, id: merger.id };
    const first = (reviewers: string[] = []): Stage => ({
      id: 'first',
      name: '初审',
      minimum: 1,
      reviewers,
      after: []
    });
    const second = (reviewers: string[], after: string[]): Stage => ({
      id: 'second',
      name: '复核',
      minimum: 1,
      reviewers,
      after
    });

    // 配置一：两个阶段有先后，都不指定审核人。甲批准计入初审；甲再批准一次仍只计他一人；乙批准计入复核
    await setPolicy(page, fixture, [first(), second([], ['first'])]);
    const one = await submitted(author, fixture, '配置一的调价');
    // 带阶段标识的批准被服务端以多余字段拒绝（409，错误码 invalid），审核记录不变
    const reviewsBefore = (await state(page, fixture, space)).reviews.length;
    const stamped = await api(jia.page, space, { ...approval(one), stageId: 'second' });
    expect(stamped.status, JSON.stringify(stamped.body)).toBe(409);
    expect(stamped.body['error']).toBe('invalid');
    expect((await state(page, fixture, space)).reviews).toHaveLength(reviewsBefore);
    await openPr(jia.page, reviewing(one.title));
    await expect(jia.page.getByLabel(t('审批阶段'), { exact: true })).toHaveCount(0);
    await act(jia.page, space, approval(one));
    await expect(stageRow(jia.page, 'first')).toContainText(met('初审', 1), live);
    await expect(stageRow(jia.page, 'first')).toContainText(counted(reviewer.email), live);
    await expect(stageRow(jia.page, 'second')).toContainText(short('复核', 0), live);
    await act(jia.page, space, approval(one, 1));
    await expect(stageRow(jia.page, 'second')).toContainText(short('复核', 0), live);
    // 乙停在通知页：初审完成时已收到「后续阶段可以审核了」，不刷新可见；作者与甲没有这一类
    await enterWorkbench(yi.page);
    await openView(yi.page, '通知');
    const ready = yi.page.locator(`[data-notice-kind="stage-ready"]`);
    await expect(ready).toHaveCount(1, { timeout: 20_000 });
    await expect(ready).toContainText(one.title);
    await expect(ready).toContainText(t('前置审批阶段已完成，现在可以审核这条变更请求'));
    expect((await noticesOf(yi.page, fixture)).filter(notice => notice.kind === 'stage-ready')).toEqual([
      { kind: 'stage-ready', pr_id: one.id, details: { actorId: reviewer.id, stageId: 'second' } }
    ]);
    for (const side of [author, jia])
      expect((await noticesOf(side.page, fixture)).filter(notice => notice.kind === 'stage-ready')).toEqual([]);
    await act(yi.page, space, approval(one));
    await expect(stageRow(jia.page, 'second')).toContainText(met('复核', 1), live);
    await expect(stageRow(jia.page, 'second')).toContainText(counted(merger.email), live);

    // 配置二：初审只指定甲，复核在它之后、只指定丙。丙在甲批准之前批准被拒（在等初审）；甲批准后丙的批准计入复核
    await setPolicy(page, fixture, [first([reviewer.id]), second([admin.id], ['first'])]);
    const two = await submitted(author, fixture, '配置二的调价');
    const early = await api(bing.page, space, approval(two));
    expect(early.status, JSON.stringify(early.body)).toBe(409);
    expect(early.body['error']).toBe('stage');
    expect(String(early.body['message'])).toBe('前置审批阶段尚未完成');
    await openPr(bing.page, reviewing(two.title));
    await expect(bing.page.getByTestId('pr-approve-reason')).toHaveAttribute('data-code', 'stage-waiting');
    await expect(bing.page.getByTestId('pr-approve-reason')).toHaveText(
      t('在等「{v0}」完成，之后才能批准', { v0: '初审' })
    );
    await act(jia.page, space, approval(two));
    await act(bing.page, space, approval(two));
    await expect(stageRow(bing.page, 'first')).toContainText(counted(reviewer.email), live);
    await expect(stageRow(bing.page, 'second')).toContainText(counted(admin.email), live);

    // 配置三：两个阶段并行，复核只指定甲。甲的批准计入指定了他的复核，乙的批准计入初审
    await setPolicy(page, fixture, [first(), second([reviewer.id], [])]);
    const three = await submitted(author, fixture, '配置三的调价');
    await act(jia.page, space, approval(three));
    await act(yi.page, space, approval(three));
    await openPr(bing.page, reviewing(three.title));
    await expect(stageRow(bing.page, 'second')).toContainText(counted(reviewer.email), live);
    await expect(stageRow(bing.page, 'first')).toContainText(counted(merger.email), live);

    // 配置四：两个阶段有先后，复核只指定甲。甲先计入初审；乙的批准被接受、暂不计入（初审已满）；甲再批准一次后乙计入初审、甲计入复核
    await setPolicy(page, fixture, [first(), second([reviewer.id], ['first'])]);
    const four = await submitted(author, fixture, '配置四的调价');
    await act(jia.page, space, approval(four));
    await act(yi.page, space, approval(four));
    await openPr(bing.page, reviewing(four.title));
    await expect(stageRow(bing.page, 'first')).toContainText(counted(reviewer.email), live);
    const hints = bing.page.locator('[data-testid="pr-stage-hint"]');
    await expect(stageRow(bing.page, 'first').locator('[data-testid="pr-stage-hint"]')).toHaveAttribute(
      'data-kind',
      'full',
      live
    );
    await expect(stageRow(bing.page, 'second').locator('[data-testid="pr-stage-hint"]')).toHaveAttribute(
      'data-kind',
      'counted-elsewhere',
      live
    );
    // 合并被拒：复核还没有人（缺有效批准）
    const refused = await api(bing.page, space, {
      type: 'merge',
      prId: four.id,
      candidateId: four.candidateId,
      expectedSource: four.source,
      expectedTarget: (await state(page, fixture, space)).head
    });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body['error']).toBe('approval');
    await act(jia.page, space, approval(four, 1));
    await expect(stageRow(bing.page, 'first')).toContainText(counted(merger.email), live);
    await expect(stageRow(bing.page, 'second')).toContainText(counted(reviewer.email), live);
    await expect(hints).toHaveCount(0, live);
    for (const side of [authorSide, jiaSide, yiSide]) await side.context.close();
  }
);

test(
  '多级审批两个阶段各需 1 人，除管理员外合格的审核者只有 1 人：「主干保护」页写明一人只计一个阶段时刚好够、他们自己发起的变更请求凑不齐全部阶段，并给出出路；管理员发起、审核者批准之后，缺人的阶段写明没有可以批准的成员，管理员看到两条出路、编辑者只看到说明与管理员名单（ADMIN-US-263 AC#3 场景二）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const { admin, merger, reviewer, editor } = fixture.accounts;
    await login(page, admin);
    await enterWorkbench(page);
    // 合并者降为编辑者：持有审核权的只剩管理员与审核者
    const [member] = await rows<{ generation: number }>(
      page,
      fixture,
      `admin_members?${scope(fixture.workbench)}&user_id=eq.${merger.id}&select=generation`
    );
    await act(page, fixture.workbench, {
      type: 'member',
      userId: merger.id,
      permissions: fixture.permissions.editor,
      active: true,
      expectedGeneration: member.generation
    });
    await setPolicy(page, fixture, [
      { id: 'first', name: '初审', minimum: 1, reviewers: [], after: [] },
      { id: 'second', name: '复核', minimum: 1, reviewers: [], after: [] }
    ]);
    await openView(page, '主干保护');
    await expect(page.getByTestId('stage-shortfall')).toHaveCount(0);
    const warning = page.getByTestId('protection-coverage');
    await expect(warning).toHaveAttribute('data-severity', 'self-review');
    await expect(warning.getByTestId('protection-outlet')).toHaveCount(3);

    // 管理员发起变更请求，唯一合格的审核者批准（计入初审）：复核没有任何还能批准的成员（管理员是作者，进排除名单）
    const request = await submitted({ page, id: admin.id }, fixture, `凑不齐-${randomUUID().slice(0, 6)}`);
    const jia = await accountContext(browser, baseURL, reviewer);
    await act(jia.page, fixture.workbench, approval(request));
    await openPr(page, reviewing(request.title));
    await expect(stageRow(page, 'first')).toContainText(met('初审', 1), live);
    const missing = stageRow(page, 'second');
    await expect(missing).toContainText(short('复核', 0), live);
    await expect(missing.getByTestId('stage-no-approver')).toHaveText(t('当前没有可以批准此变更的成员'), live);
    await expect(missing.getByTestId('stage-outlet-invite')).toBeVisible();
    await expect(missing.getByTestId('stage-outlet-protection')).toBeVisible();
    await expect(missing.getByTestId('stage-admins')).toHaveCount(0);
    // 编辑者看到同样的说明与管理员名单，没有两个入口
    const other = await accountContext(browser, baseURL, editor);
    await openPr(other.page, reviewing(request.title));
    const seen = stageRow(other.page, 'second');
    await expect(seen.getByTestId('stage-no-approver')).toBeVisible(live);
    await expect(seen.getByTestId('stage-admins')).toContainText(admin.email);
    await expect(other.page.getByTestId('stage-outlet-invite')).toHaveCount(0);
    await expect(other.page.getByTestId('stage-outlet-protection')).toHaveCount(0);
    // 「修改主干保护」打开「主干保护」页，那里仍是同一条警告
    await missing.getByTestId('stage-outlet-protection').click();
    await expect(page).toHaveURL(/\/protection$/);
    await expect(page.getByTestId('protection-coverage')).toHaveAttribute('data-severity', 'self-review');
    await jia.context.close();
    await other.context.close();
  }
);
