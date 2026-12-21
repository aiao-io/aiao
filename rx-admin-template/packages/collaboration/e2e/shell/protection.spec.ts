import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../src/changes.js';
import { shortId } from '../../src/client/format.js';
import type { Stage } from '../../src/model.js';
import { fixtures, roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  api,
  bilingual,
  enterWorkbench,
  exchangeCommit,
  expectForbidden,
  fillSettled,
  freshOtp,
  isCommandRequest,
  login,
  logout,
  offlineShellCached,
  openPr,
  openView,
  prShown,
  pullRevision,
  rows,
  scope,
  secondTab,
  state,
  t,
  type Fixture
} from '../support/index.js';

/**
 * 主干保护：三档与审批阶段配置（ADMIN-US-243）。三个 Playwright 项目跑同一份文件（AC#13：结果、文案与 testid 一致，任一端缺入口即失败）。
 * 变更请求、批准与合并的前置数据经命令入口准备（与界面上的推送、送审同一条写路径）；「主干保护」页的操作走界面。
 * AC#12（改档与合并、批准的提交先后）的验证层级是服务端，见 `src/server/protection-policy.spec.ts` 与真实 PostgreSQL 上的 `src/server/repository.integration.spec.ts`。
 */

type Level = 'none' | 'review' | 'staged';
/** 一个已登录的参与者：页面与账号标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口准备的一条进行中的变更请求，以及它当前的合并预览。 */
interface Request {
  id: string;
  title: string;
  candidateId: string;
  source: string;
  target: string;
}

const option = (page: Page, level: Level) =>
  page.locator(`[data-testid="protection-level-option"][data-level="${level}"]`);
const radio = (page: Page, level: Level) => option(page, level).getByRole('radio');
const revision = (page: Page) => page.getByTestId('protection-revision');
const saveButton = (page: Page) => page.getByTestId('settings-save');
const stageCards = (page: Page) => page.getByTestId('stage-card');
const reviewerBox = (card: Locator, id: string) =>
  card.locator(`[data-testid="stage-reviewer"][data-member-id="${id}"]`);
const protectionNotice = (page: Page) => page.locator('[data-notice-kind="protection"]');
/** 「预览待刷新」标记（ADMIN-US-262 步骤三）：`list` 是变更请求列表里的，`page` 是变更请求页上的。 */
const staleMarker = (page: Page, prId: string, place: 'list' | 'page') =>
  page.locator(`[data-testid="preview-stale"][data-pr-id="${prId}"][data-place="${place}"]`);
/** 整轮负载下合并命令与之后的本机落地（ADMIN-US-235）会超过默认的 5 秒：与送审、一键合并同一个等待上限。 */
const landed = { timeout: 80_000 };
/**
 * 打开即重算之后等新预览出现：打开、读详情、本机预判、发 `candidate`（服务端重算合并预览）、重读团队页与详情是一串先后进行的请求，
 * 整轮负载下超过默认的 5 秒（页面一直写着「正在刷新合并预览…」）。
 */
const recomputed = { timeout: 20_000 };
/** 默认的「需要审核」阶段（可信初始化写下的第一版策略）。 */
const reviewStage: Stage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };

/** 进入工作台并从侧栏「设置」组打开「主干保护」。 */
async function openProtection(page: Page) {
  await enterWorkbench(page);
  await openView(page, '主干保护');
  await expect(page.getByTestId('protection-page')).toBeVisible();
}
/** 点「保存」，读出确认框的内容后确认，等修订号变成 `next`（不刷新）。 */
async function saveProtection(page: Page, next: number): Promise<string> {
  await saveButton(page).click();
  const dialog = page.getByTestId('settings-confirm');
  await expect(dialog).toBeVisible();
  const text = (await dialog.textContent()) ?? '';
  await dialog.getByTestId('settings-confirm-submit').click();
  await expect(revision(page)).toHaveText(`修订 ${next}`);
  return text;
}
/** 经只读投影读工作台当前的主干保护：修订号与阶段配置。 */
async function policyOf(page: Page, fixture: RoleFixture) {
  const [row] = await rows<{ policy_version: number; policy_stages: Stage[] }>(
    page,
    fixture,
    `admin_workspaces?${scope(fixture.workbench)}&select=policy_version,policy_stages`
  );
  return { version: row.policy_version, stages: row.policy_stages };
}
/** 以管理员的会话经命令入口改主干保护（预置升级前的配置、或另一名管理员的保存）。 */
async function setPolicy(page: Page, fixture: RoleFixture, stages: Stage[]) {
  const { version } = await policyOf(page, fixture);
  await act(page, fixture.workbench, { type: 'policy', stages, expectedVersion: version });
}
/** 审计里的主干保护相关事件（初始化与 `policy` 命令），按写入顺序。 */
async function protectionAudit(page: Page, fixture: RoleFixture) {
  return rows<{ actor_id: string; action: string; details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_audit?${scope(fixture.workbench)}&action=in.(bootstrap,policy)&select=actor_id,action,details&order=seq`
  );
}
/** 本人收到的主干保护变更通知（通知投影只返回本人的）。 */
async function protectionNotices(page: Page, fixture: RoleFixture) {
  return rows<{ details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&kind=eq.protection&select=details`
  );
}
/** 变更请求的状态（按标识）。 */
async function statuses(page: Page, fixture: RoleFixture) {
  const found = await rows<{ id: string; status: string }>(
    page,
    fixture,
    `admin_prs?${scope(fixture.workbench)}&select=id,status`
  );
  return Object.fromEntries(found.map(item => [item.id, item.status]));
}
/**
 * 以作者的会话建一条进行中的变更请求：在当前主干上建分支、推送一个版本（新增一个资产分类）、建变更请求并送审，再生成合并预览。
 */
async function openRequest(author: Side, fixture: RoleFixture, title: string): Promise<Request> {
  const space = fixture.workbench;
  const id = `cr-${randomUUID()}`;
  const { head } = await state(author.page, fixture, space);
  const source = `commit-${id}`;
  const after = { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: title } } };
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
        diffRecords({}, after, () => 'assets')
      )
    ]
  });
  await act(author.page, space, { type: 'pr', id, taskId: id, title, description: '', target: 'shared' });
  await act(author.page, space, {
    type: 'pr_state',
    prId: id,
    status: 'review',
    expectedRevision: await pullRevision(author.page, space, id)
  });
  const result = await act(author.page, space, {
    type: 'candidate',
    prId: id,
    expectedRevision: await pullRevision(author.page, space, id),
    resolutions: []
  });
  return { id, title, candidateId: String(result['candidateId']), source, target: head };
}
/** 分支所有者（作者，持有编辑权）重新生成合并预览。 */
async function regenerate(author: Side, fixture: RoleFixture, request: Request): Promise<Request> {
  const current = await state(author.page, fixture, fixture.workbench);
  const pr = current.prs.find(item => item.id === request.id)!;
  const result = await act(author.page, fixture.workbench, {
    type: 'candidate',
    prId: request.id,
    expectedRevision: pr.revision,
    resolutions: []
  });
  return { ...request, candidateId: String(result['candidateId']), target: current.head };
}
const approval = (request: Request, expectedRevision = 0) => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision: 'approve',
  reason: '',
  expectedRevision
});
const merging = (request: Request) => ({
  type: 'merge',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  expectedTarget: request.target
});

test('管理员打开「主干保护」：第一个分区是三档单选，各有一句说明，默认选中需要审核并显示修订 1；选多级审批后可以增删阶段、填阶段名、所需人数、指定审核人与先后；没有改动时保存不可用；「成员与权限」页里不再有审批策略（AC#1）', async ({
  page,
  request
}) => {
  const fixture = await roleFixture(request);
  const { admin, reviewer } = fixture.accounts;
  await login(page, admin);
  await openProtection(page);
  await expect(page.getByTestId('settings-section').first()).toHaveAttribute('data-section', 'protection');
  await expect(page.getByTestId('protection-level-option')).toHaveCount(3);
  const names: [Level, string][] = [
    ['none', '无需审核'],
    ['review', '需要审核'],
    ['staged', '多级审批']
  ];
  for (const [level, name] of names) {
    await expect(radio(page, level)).toHaveAccessibleName(name);
    // 每档一句说明：修改怎样进入主干、由谁合并
    await expect(option(page, level)).toContainText('由有合并权的成员');
  }
  await expect(radio(page, 'review')).toBeChecked();
  await expect(revision(page)).toHaveText('修订 1');
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(stageCards(page)).toHaveCount(0);
  // 选多级审批：以当前的审核阶段为起点展开阶段配置，还没有改动时保存仍不可用
  await radio(page, 'staged').check();
  await expect(stageCards(page)).toHaveCount(1);
  await expect(stageCards(page).first().getByLabel('阶段名称', { exact: true })).toHaveValue('审核');
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('stage-add').click();
  await expect(stageCards(page)).toHaveCount(2);
  const second = stageCards(page).nth(1);
  await second.getByLabel('阶段名称', { exact: true }).fill('法务');
  await second.getByLabel('所需人数', { exact: true }).fill('1');
  await reviewerBox(second, reviewer.id).check();
  await second.getByLabel('等待前面所有阶段', { exact: true }).check();
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'false');
  // 删掉新加的阶段：回到没有改动，保存又不可用
  await second.getByTestId('stage-remove').click();
  await expect(stageCards(page)).toHaveCount(1);
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  expect((await policyOf(page, fixture)).version).toBe(1);
  // 「成员与权限」页里不再有审批策略
  await openView(page, '成员与权限');
  await expect(page.getByTestId('member-row').first()).toBeVisible();
  await expect(page.getByTestId('stage-card')).toHaveCount(0);
  await expect(page.getByTestId('protection-level')).toHaveCount(0);
  await expect(page.getByText('添加审批阶段', { exact: true })).toHaveCount(0);
});

test('改为无需审核：确认框写明由需要审核改为无需审核、2 条进行中的变更请求的合并预览与已有批准会过期并由分支所有者或有合并权的成员重新生成；确认后修订号加一、审计记下操作者与原档新档，管理员不刷新即显示新档；在线的编辑者不刷新收到写明调整人、原档与新档的通知并看到新档的说明，管理员自己不收到（AC#2、AC#9）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request);
  const { admin, editor } = fixture.accounts;
  const editorSide = await accountContext(browser, baseURL, editor);
  const author: Side = { page: editorSide.page, id: editor.id };
  await openRequest(author, fixture, '采购一批电脑');
  await openRequest(author, fixture, '调整报废标准');
  // 编辑者乙停在通知页上，之后不刷新
  await enterWorkbench(editorSide.page);
  await openView(editorSide.page, '通知');
  await expect(protectionNotice(editorSide.page)).toHaveCount(0);
  await login(page, admin);
  await openProtection(page);
  await radio(page, 'none').check();
  const confirmation = await saveProtection(page, 2);
  expect(confirmation).toContain('主干保护将由「需要审核」改为「无需审核」');
  expect(confirmation).toContain(
    '2 条进行中的变更请求的合并预览与已有批准会过期，之后由分支所有者或有合并权的成员重新生成合并预览'
  );
  // 管理员的页面不刷新即显示新档
  await expect(radio(page, 'none')).toBeChecked();
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await policyOf(page, fixture)).toEqual({ version: 2, stages: [] });
  const audit = await protectionAudit(page, fixture);
  expect(audit.map(event => event.action)).toEqual(['bootstrap', 'policy']);
  // 审计投影的 details 列是整条事件，命令与结果在它的 details 里
  expect(audit[1]).toMatchObject({
    actor_id: admin.id,
    details: {
      action: 'policy',
      actorId: admin.id,
      details: { stages: [], result: { from: 'review', to: 'none', previousStages: [reviewStage], policyVersion: 2 } }
    }
  });
  // 编辑者不刷新即收到通知：写明调整人、原档与新档，并显示新档的说明
  const notice = protectionNotice(editorSide.page);
  await expect(notice).toHaveCount(1, { timeout: 20_000 });
  await expect(notice).toContainText(`${admin.email} 把主干保护由「需要审核」改为「无需审核」（修订 2）`);
  await expect(notice).toContainText('不需要审核。修改推送到分支并发起变更请求后，由有合并权的成员直接合并到主干');
  // 管理员自己不收到这条通知
  await openView(page, '通知');
  await expect(protectionNotice(page)).toHaveCount(0);
  expect(await protectionNotices(page, fixture)).toEqual([]);
  expect(await protectionNotices(editorSide.page, fixture)).toEqual([
    { details: { actorId: admin.id, from: 'review', to: 'none', policyVersion: 2 } }
  ]);
  await editorSide.context.close();
});

test('改为无需审核之后的两条变更请求：列表上两条都标出预览待刷新；直接调用被拒、没有自动合并；停在两条变更请求页上的合并者不刷新即看到批准与合并同时停用并写明合并预览已过期；合并者打开即重算之后已批准的那条不需要批准即可合并，退回修改的那条仍被拦下、合并入口写明原因，讨论都还在（AC#3；打开即重算随 ADMIN-US-262 步骤三）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request);
  const space = fixture.workbench;
  const { admin, editor, reviewer, merger } = fixture.accounts;
  const editorSide = await accountContext(browser, baseURL, editor);
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  const mergerSide = await accountContext(browser, baseURL, merger);
  const author: Side = { page: editorSide.page, id: editor.id };
  const approved = await openRequest(author, fixture, '已获批准的修改');
  const blocked = await openRequest(author, fixture, '被退回的修改');
  await act(reviewerSide.page, space, approval(approved));
  await act(reviewerSide.page, space, { ...approval(blocked), decision: 'request_changes', reason: '价格要再核对' });
  await act(reviewerSide.page, space, {
    type: 'thread',
    id: `must-${randomUUID()}`,
    prId: blocked.id,
    candidateId: blocked.candidateId,
    recordId: null,
    field: null,
    body: '这里必须处理',
    required: true,
    mentions: []
  });
  // 改档之前，合并者在两个标签页里分别停在这两条变更请求上（停留期间不自动重算，ADMIN-US-262 步骤三）
  await openPr(mergerSide.page, `${approved.title} · 待审核`);
  const mergerBlocked = await secondTab(mergerSide.page);
  await openPr(mergerBlocked, `${blocked.title} · 待审核`);
  // 管理员改为无需审核
  await login(page, admin);
  await openProtection(page);
  await radio(page, 'none').check();
  await saveProtection(page, 2);
  // 变更请求页：两条都不刷新即标出预览待刷新，批准与合并同时停用并写明合并预览已过期的原因
  for (const [tab, request] of [
    [mergerSide.page, approved],
    [mergerBlocked, blocked]
  ] as const) {
    await expect(staleMarker(tab, request.id, 'page')).toBeVisible(recomputed);
    for (const action of ['pr-approve', 'pr-merge']) {
      await expect(tab.getByTestId(action)).toHaveAttribute('data-disabled-reason', 'preview-stale');
      await expect(tab.getByTestId(`${action}-reason`)).toHaveText('合并预览待刷新，刷新之后才能批准与合并');
    }
  }
  await mergerBlocked.close();
  // 界面：变更请求列表上两条都标出预览待刷新（ADMIN-US-262 步骤三：打开之前不重算，打开变更请求页时有权的人才触发重算）
  await enterWorkbench(mergerSide.page);
  await openView(mergerSide.page, '变更请求');
  await expect(staleMarker(mergerSide.page, approved.id, 'list')).toHaveText('预览待刷新');
  await expect(staleMarker(mergerSide.page, blocked.id, 'list')).toHaveText('预览待刷新');
  // 绕过界面针对旧合并预览直接调用：批准与合并都被拒，没有任何变更请求被自动合并
  const lateApproval = await api(reviewerSide.page, space, approval(blocked, 1));
  expect(lateApproval.status).toBe(409);
  expect(lateApproval.body['error']).toBe('stale');
  const lateMerge = await api(mergerSide.page, space, merging(approved));
  expect(lateMerge.status).toBe(409);
  expect(lateMerge.body['error']).toBe('stale');
  expect(await statuses(page, fixture)).toMatchObject({ [approved.id]: 'review', [blocked.id]: 'review' });
  // 合并者打开第一条即重算（不再有单独的生成入口）：新的合并预览按主干保护修订号 2 生成，不需要批准即可合并
  await openPr(mergerSide.page, `${approved.title} · 待审核`);
  await expect(mergerSide.page.getByText(/· 主干保护修订号 2 · 当前版本$/)).toBeVisible(recomputed);
  await expect(mergerSide.page.getByRole('button', { name: '生成合并预览并检查', exact: true })).toHaveCount(0);
  await mergerSide.page.getByTestId('pr-merge').click();
  await expect(prShown(mergerSide.page, approved.title, '已合并')).toBeVisible(landed);
  // 合并人的本机随即落地到这次合并（ADMIN-US-235），落地期间页面起忙碌遮罩：落地结果出现才算合并完成，之后再去别的页面
  await expect(mergerSide.page.getByTestId('merge-landing-result')).toBeVisible(landed);
  // 第二条仍被未解除的退回修改拦下；退回修改与必须处理的讨论都还在
  const fresh = await regenerate(author, fixture, blocked);
  const refused = await api(mergerSide.page, space, merging(fresh));
  expect(refused.status).toBe(409);
  expect(refused.body['error']).toBe('review');
  expect(await statuses(page, fixture)).toMatchObject({ [approved.id]: 'merged', [blocked.id]: 'review' });
  const threads = await rows<{ required: boolean; resolved: boolean }>(
    page,
    fixture,
    `admin_threads?${scope(space)}&pr_id=eq.${blocked.id}&select=required,resolved`
  );
  expect(threads).toEqual([{ required: true, resolved: false }]);
  await openPr(mergerSide.page, `${blocked.title} · 待审核`);
  await expect(mergerSide.page.getByText(`退回修改：`, { exact: false })).toBeVisible();
  // 合并入口按未解除的退回修改停用并写明原因（ADMIN-US-262 AC#4）
  await expect(mergerSide.page.getByTestId('pr-merge-reason')).toHaveText('存在未解除的退回修改');
  for (const side of [editorSide, reviewerSide, mergerSide]) await side.context.close();
});

test('升级前的四种配置原样显示：零个阶段、默认的一个阶段、两个有先后且一个指定了审核人的阶段、改名为「法务」的单阶段依次显示为无需审核、需要审核、多级审批、多级审批，阶段名、人数、指定审核人与先后逐项不变；打开页面不产生新修订；每次从创建变更请求到合并的结果照旧（AC#4）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request);
  const space = fixture.workbench;
  const { admin, editor, reviewer, merger } = fixture.accounts;
  const editorSide = await accountContext(browser, baseURL, editor);
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  const mergerSide = await accountContext(browser, baseURL, merger);
  await login(page, admin);
  await enterWorkbench(page);
  const twoStages: Stage[] = [
    { id: 'first', name: '初审', minimum: 1, reviewers: [reviewer.id], after: [] },
    { id: 'second', name: '复核', minimum: 1, reviewers: [], after: ['first'] }
  ];
  const legal: Stage[] = [{ ...reviewStage, name: '法务' }];
  /** 每种配置：显示的档位，以及合并前要哪些批准（审核者页面、该审核者在这条变更请求上的预期修订号；阶段由服务端归入）。 */
  const cases: { stages: Stage[]; level: Level; approvals: [Side, number][] }[] = [
    { stages: [], level: 'none', approvals: [] },
    {
      stages: [reviewStage],
      level: 'review',
      approvals: [[{ page: reviewerSide.page, id: reviewer.id }, 0]]
    },
    {
      stages: twoStages,
      level: 'staged',
      approvals: [
        [{ page: reviewerSide.page, id: reviewer.id }, 0],
        [{ page: mergerSide.page, id: merger.id }, 0]
      ]
    },
    { stages: legal, level: 'staged', approvals: [[{ page: reviewerSide.page, id: reviewer.id }, 0]] }
  ];
  for (const [index, item] of cases.entries()) {
    // 升级前写下的配置（存储形状与升级后相同，没有数据迁移）
    await setPolicy(page, fixture, item.stages);
    const before = await policyOf(page, fixture);
    await openView(page, '主干保护');
    await expect(radio(page, item.level), `配置 ${index + 1}`).toBeChecked();
    await expect(revision(page)).toHaveText(`修订 ${before.version}`);
    const expected = item.level === 'staged' ? item.stages : [];
    await expect(stageCards(page)).toHaveCount(expected.length);
    for (const [position, stage] of expected.entries()) {
      const card = stageCards(page).nth(position);
      await expect(card.getByLabel('阶段名称', { exact: true })).toHaveValue(stage.name);
      await expect(card.getByLabel('所需人数', { exact: true })).toHaveValue(String(stage.minimum));
      for (const id of stage.reviewers) await expect(reviewerBox(card, id)).toBeChecked();
      if (position > 0)
        await expect(card.getByLabel('等待前面所有阶段', { exact: true })).toBeChecked({
          checked: stage.after.length > 0
        });
    }
    await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
    // 打开页面不产生新的修订
    expect(await policyOf(page, fixture)).toEqual(before);
    // 从创建变更请求到合并：按这份配置取得批准后合并成功
    const change = await openRequest(
      { page: editorSide.page, id: editor.id },
      fixture,
      `升级后的第 ${index + 1} 次修改`
    );
    for (const [side, expectedRevision] of item.approvals)
      await act(side.page, space, approval(change, expectedRevision));
    await act(mergerSide.page, space, merging(change));
    expect((await statuses(page, fixture))[change.id]).toBe('merged');
    await openView(page, '成员与权限');
  }
  for (const side of [editorSide, reviewerSide, mergerSide]) await side.context.close();
});

test('配置的校验：所需人数 0 或 101 时该项旁写明须为 1～100、保存不可用；没有审核权的成员留在名单里不可勾选并标注；所需人数多于合格审核者时警告写明几人、需要几人并给出邀请、调整角色与改为无需审核的出路，仍可以保存；绕过界面的非法配置被拒、修订号不变（AC#5）', async ({
  page,
  request
}) => {
  const fixture = await roleFixture(request);
  const { admin, editor } = fixture.accounts;
  await login(page, admin);
  await openProtection(page);
  await radio(page, 'staged').check();
  const card = stageCards(page).first();
  const minimum = card.getByLabel('所需人数', { exact: true });
  for (const value of ['0', '101']) {
    await minimum.fill(value);
    await expect(card.getByTestId('stage-field-error').filter({ hasText: '人数须为 1～100 的整数' })).toBeVisible();
    await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  }
  // 编辑者没有审核权：留在名单里、不可勾选并标注
  const noReview = reviewerBox(card, editor.id);
  await expect(noReview).toBeDisabled();
  await expect(noReview).toHaveAttribute('data-ineligible', 'no-review');
  // 标注在复选框的标签里：读屏随复选框一起读出
  await expect(noReview).toHaveAccessibleName(/（没有审核权）/);
  // 合格审核者：管理员、合并者、审核者 3 人；需要 4 人时警告并给出出路，仍可以保存
  await minimum.fill('4');
  const shortfall = card.getByTestId('stage-shortfall');
  await expect(shortfall).toHaveAttribute('data-severity', 'shortfall');
  await expect(shortfall).toContainText('合格审核者 3 人，少于所需的 4 人');
  await expect(shortfall.getByTestId('protection-outlet')).toHaveCount(3);
  await expect(shortfall.locator('[data-outlet="invite"]')).toContainText('邀请成员');
  await expect(shortfall.locator('[data-outlet="members"]')).toContainText('成员与权限');
  await expect(shortfall.locator('[data-outlet="none"]')).toContainText('改为无需审核');
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'false');
  await minimum.fill('3');
  await expect(shortfall).toHaveAttribute('data-severity', 'self-review');
  await shortfall.locator('[data-outlet="invite"]').click();
  await expect(page).toHaveURL(/\/invite(\?|$)/);
  // 绕过界面：人数越界与指定没有审核权的成员都被拒，修订号不变
  for (const stages of [
    [{ ...reviewStage, minimum: 0 }],
    [{ ...reviewStage, minimum: 101 }],
    [{ ...reviewStage, name: '法务', reviewers: [editor.id] }]
  ]) {
    const response = await api(page, fixture.workbench, { type: 'policy', stages, expectedVersion: 1 });
    expect(response.status, JSON.stringify(stages)).toBe(409);
    expect(response.body['error']).toBe('invalid');
  }
  expect((await policyOf(page, fixture)).version).toBe(1);
});

test('名单里已有的指定审核人一名被改成没有审核权的角色、一名被移出工作台：打开页面时该阶段分别标出两人（已移出的显示为已离开的成员），保存不可用，直到移除他们；绕过界面带着他们保存被拒、修订号不变（AC#5）', async ({
  page,
  request
}) => {
  const fixture = await roleFixture(request);
  const { admin, reviewer, merger } = fixture.accounts;
  await login(page, admin);
  await enterWorkbench(page);
  const legal: Stage = { id: 'legal', name: '法务', minimum: 1, reviewers: [reviewer.id, merger.id], after: [] };
  await setPolicy(page, fixture, [legal]);
  await act(page, fixture.workbench, {
    type: 'member',
    userId: reviewer.id,
    permissions: fixture.permissions.viewer,
    active: true,
    expectedGeneration: 1
  });
  await act(page, fixture.workbench, {
    type: 'member',
    userId: merger.id,
    permissions: [],
    active: false,
    expectedGeneration: 1
  });
  await openView(page, '主干保护');
  await expect(radio(page, 'staged')).toBeChecked();
  const card = stageCards(page).first();
  const demoted = reviewerBox(card, reviewer.id);
  await expect(demoted).toBeChecked();
  await expect(demoted).toHaveAttribute('data-ineligible', 'no-review');
  await expect(demoted).toHaveAccessibleName(/已没有审核权/);
  const left = reviewerBox(card, merger.id);
  await expect(left).toBeChecked();
  await expect(left).toHaveAttribute('data-ineligible', 'left');
  await expect(left).toHaveAccessibleName(/已离开的成员/);
  await card.getByLabel('阶段名称', { exact: true }).fill('法务复核');
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(
    page.getByTestId('protection-reason').filter({ hasText: '指定审核人里有已没有审核权或已离开的成员' })
  ).toBeVisible();
  // 绕过界面带着这两人保存：被拒，修订号不变
  const version = (await policyOf(page, fixture)).version;
  const refused = await api(page, fixture.workbench, {
    type: 'policy',
    stages: [{ ...legal, name: '法务复核' }],
    expectedVersion: version
  });
  expect(refused.status).toBe(409);
  expect(refused.body['error']).toBe('invalid');
  expect((await policyOf(page, fixture)).version).toBe(version);
  // 移除两人之后可以保存：失去审核权的那一位取消勾选后不能再勾回，已离开的那一位从名单里消失
  await demoted.uncheck();
  await expect(reviewerBox(stageCards(page).first(), reviewer.id)).not.toBeChecked();
  await expect(reviewerBox(stageCards(page).first(), reviewer.id)).toBeDisabled();
  // 已离开的那一位取消勾选之后随即从名单里消失，uncheck() 读不到它之后的勾选状态：只点一下，再核对它不在了
  await reviewerBox(stageCards(page).first(), merger.id).click();
  await expect(reviewerBox(stageCards(page).first(), merger.id)).toHaveCount(0);
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'false');
  await saveProtection(page, version + 1);
  expect((await policyOf(page, fixture)).stages).toEqual([{ ...legal, name: '法务复核', reviewers: [] }]);
});

test('两个标签页：甲改了阶段配置还没保存时乙先保存另一份配置，甲不刷新即看到已被修改的提示且输入仍在；甲的保存被拒、乙的配置不被覆盖；载入最新后看到乙的配置并能在其上重新保存；有未保存输入时离开页面浏览器先提示，选择留下时输入仍在（AC#6）', async ({
  page,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request);
  await login(page, fixture.accounts.admin);
  await openProtection(page);
  const other = await secondTab(page);
  await openProtection(other);
  // 甲：改阶段配置，不保存
  await radio(page, 'staged').check();
  await stageCards(page).first().getByLabel('阶段名称', { exact: true }).fill('甲的初审');
  // 乙：先保存「无需审核」
  await radio(other, 'none').check();
  await saveProtection(other, 2);
  // 甲不刷新即看到提示，没保存的输入还在（焦点离开输入框之后页面才重绘）
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(page.getByTestId('settings-stale')).toContainText('现为修订 2');
  await expect(stageCards(page).first().getByLabel('阶段名称', { exact: true })).toHaveValue('甲的初审');
  // 甲再点保存：被拒，乙的配置不被覆盖
  await saveButton(page).click();
  await page.getByTestId('settings-confirm').getByTestId('settings-confirm-submit').click();
  await expect(page.getByTestId('settings-stale')).toContainText('保存被拒');
  await expect(stageCards(page).first().getByLabel('阶段名称', { exact: true })).toHaveValue('甲的初审');
  expect(await policyOf(page, fixture)).toEqual({ version: 2, stages: [] });
  // 载入最新：看到乙的配置，在其上重新修改并保存
  await page.getByTestId('settings-reload').click();
  await expect(page.getByTestId('settings-stale')).toHaveCount(0);
  await expect(radio(page, 'none')).toBeChecked();
  await radio(page, 'review').check();
  await saveProtection(page, 3);
  await expect(radio(other, 'review')).toBeChecked();
  // 有未保存输入时离开页面（刷新或关闭）：浏览器先提示，选择留下时输入仍在
  await radio(page, 'staged').press('Space');
  await fillSettled(stageCards(page).first().getByLabel('阶段名称', { exact: true }), '还没保存的阶段');
  const prompts: string[] = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.type());
    await dialog.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => prompts).toEqual(['beforeunload']);
  expect(page.isClosed()).toBe(false);
  await expect(stageCards(page).first().getByLabel('阶段名称', { exact: true })).toHaveValue('还没保存的阶段');
  await other.close();
});

test('编辑者与不是管理员的合并者：侧栏没有「设置」组与「主干保护」，直达 /protection 显示无权访问页并写明需要管理员；绕过界面调用修改主干保护的命令被以无权限拒绝，修订号、审计与进行中变更请求都不变（AC#7）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  const fixture = await roleFixture(request);
  const space = fixture.workbench;
  const { editor, merger } = fixture.accounts;
  const editorSide = await accountContext(browser, baseURL, editor);
  const pending = await openRequest({ page: editorSide.page, id: editor.id }, fixture, '进行中的修改');
  await login(page, merger);
  for (const side of [page, editorSide.page]) {
    await enterWorkbench(side);
    await expect(side.getByTestId('space-protection')).toHaveCount(0);
    await expect(side.getByTestId('space-members')).toHaveCount(0);
    // 路由的门（ADMIN-US-242）：地址不变，显示无权访问页并写明需要管理员
    await side.goto('/protection');
    const denied = side.getByTestId('space-unavailable');
    await expect(denied).toHaveAttribute('data-reason', 'missing-permission');
    await expect(denied).toHaveAttribute('data-required-role', 'admin');
    await expect(side).toHaveURL(/\/protection$/);
    await expect(side.getByTestId('protection-page')).toHaveCount(0);
    const before = { policy: await policyOf(side, fixture), audit: await protectionAudit(side, fixture) };
    await expectForbidden(side, fixture, space, { type: 'policy', stages: [], expectedVersion: 1 });
    expect({ policy: await policyOf(side, fixture), audit: await protectionAudit(side, fixture) }).toEqual(before);
  }
  expect((await statuses(page, fixture))[pending.id]).toBe('review');
  await editorSide.context.close();
});

test('离线：在线打开过「主干保护」之后断网，只读显示上次读到的档位与各阶段并标注读取时间，三档与保存保留、可聚焦并读出离线原因，不排队任何修改；恢复联网后不自动保存、显示云端当前的配置；从未在线读到过主干保护就离线进入时写明联网后才能查看与修改（AC#8）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request);
  const space = fixture.workbench;
  const { admin, reviewer, merger } = fixture.accounts;
  await login(page, admin);
  await enterWorkbench(page);
  // 在线时是两个有先后的阶段，第一个指定了审核人；另一名管理员（由合并者升为管理员）稍后在管理员离线期间改档
  await setPolicy(page, fixture, [
    { id: 'first', name: '初审', minimum: 1, reviewers: [reviewer.id], after: [] },
    { id: 'second', name: '复核', minimum: 2, reviewers: [], after: ['first'] }
  ]);
  await act(page, space, {
    type: 'member',
    userId: merger.id,
    permissions: fixture.permissions.admin,
    active: true,
    expectedGeneration: 1
  });
  await openView(page, '主干保护');
  await expect(radio(page, 'staged')).toBeChecked();
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
  await offlineShellCached(page);
  const commands: string[] = [];
  page.on('request', item => {
    if (isCommandRequest(item)) commands.push(item.url());
  });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.context().setOffline(true);
  // 只读显示上次读到的配置：档位、各阶段（阶段名、所需人数、指定审核人人数与先后）与读取时间；不显示审核人的邮箱
  await expect(page.getByTestId('settings-read-at')).toBeVisible();
  await expect(revision(page)).toHaveText('修订 2');
  await expect(stageCards(page)).toHaveCount(2);
  await expect(stageCards(page).nth(0)).toContainText('初审');
  await expect(stageCards(page).nth(0)).toContainText('所需人数 1');
  await expect(stageCards(page).nth(0)).toContainText('指定审核人 1 人');
  await expect(stageCards(page).nth(1)).toContainText('复核');
  await expect(stageCards(page).nth(1)).toContainText('所需人数 2');
  await expect(stageCards(page).nth(1)).toContainText('等待前面所有阶段');
  await expect(page.getByTestId('protection-page')).not.toContainText(reviewer.email);
  const reason = page.getByTestId('protection-offline-reason');
  await expect(reason).toHaveText('离线时不能修改主干保护，联网后可用');
  const reasonId = (await reason.getAttribute('id'))!;
  for (const level of ['none', 'review', 'staged'] as const) {
    await expect(radio(page, level)).toHaveAttribute('aria-disabled', 'true');
    await radio(page, level).focus();
    await expect(radio(page, level)).toBeFocused();
    expect(await radio(page, level).getAttribute('aria-describedby')).toContain(reasonId);
  }
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(saveButton(page)).toHaveAttribute('aria-describedby', reasonId);
  await saveButton(page).focus();
  await expect(saveButton(page)).toBeFocused();
  // 点了也改不了，不排队任何修改
  await radio(page, 'none').dispatchEvent('click');
  await expect(radio(page, 'staged')).toBeChecked();
  await saveButton(page).dispatchEvent('click');
  await expect(page.getByTestId('settings-confirm')).toHaveCount(0);
  // 离线期间另一名管理员把主干保护改为无需审核
  const mergerSide = await accountContext(browser, baseURL, merger);
  await setPolicy(mergerSide.page, fixture, []);
  await mergerSide.context.close();
  // 恢复联网：不自动保存，不刷新即显示云端当前的配置
  await page.context().setOffline(false);
  await expect(revision(page)).toHaveText('修订 3', { timeout: 30_000 });
  await expect(radio(page, 'none')).toBeChecked();
  await expect(page.getByTestId('settings-read-at')).toHaveCount(0);
  expect(commands).toEqual([]);
  // 第二场景：此设备没有读到过主干保护（去掉本机的缓存），离线冷启动打开「主干保护」
  const here = page.url();
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('admin-collaboration-protection-v1:')) localStorage.removeItem(key);
  });
  await page.context().setOffline(true);
  const cold = await page.context().newPage();
  await cold.goto(here);
  await expect(cold.getByTestId('protection-offline')).toHaveText('主干保护需要联网才能查看与修改，联网后自动载入');
  await expect(cold.getByTestId('protection-level')).toHaveCount(0);
  await page.context().setOffline(false);
  await cold.close();
});

test('需要审核的工作台只有管理员一人：「需要审核」一档下方提示能批准的只有管理员 1 人、他自己发起的变更请求没有人能批准，并给出去「邀请成员」的入口，提示不拦保存；编辑者加入后提示仍在，审核者加入后提示消失（AC#11）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  const space = { teamId: fixture.teamId, appId: fixture.appId };
  await login(page, fixture.admin);
  await openProtection(page);
  const hint = option(page, 'review').getByTestId('protection-reviewer-hint');
  await expect(hint).toHaveAttribute('data-severity', 'self-review');
  await expect(hint).toContainText(`能批准变更请求的只有 ${fixture.admin.email} 1 人`);
  await expect(hint.locator('[data-outlet="invite"]')).toContainText('邀请成员');
  // 提示不拦保存：改档后保存仍可用
  await radio(page, 'none').check();
  await expect(saveButton(page)).toHaveAttribute('aria-disabled', 'false');
  await radio(page, 'review').check();
  // 编辑者加入（经邀请与接受两条命令）：编辑者没有审核权，提示仍在
  const invitation = randomUUID();
  const token = randomUUID();
  await act(page, space, {
    type: 'invite',
    id: invitation,
    email: fixture.secondReviewer.email,
    permissions: ['read', 'edit', 'comment'],
    tokenHash: token,
    expiresAt: Date.now() + 3_600_000,
    expectedVersion: 0
  });
  const editorSide = await accountContext(browser, baseURL, fixture.secondReviewer);
  await act(editorSide.page, space, { type: 'accept_invite', id: invitation, tokenHash: token });
  await openView(page, '成员与权限');
  await openView(page, '主干保护');
  await expect(option(page, 'review').getByTestId('protection-reviewer-hint')).toHaveAttribute(
    'data-severity',
    'self-review'
  );
  // 审核者加入之后提示消失
  const reviewerSide = await accountContext(browser, baseURL, fixture.reviewer);
  await act(reviewerSide.page, space, { type: 'accept_invite', id: fixture.invitation, tokenHash: fixture.token });
  await openView(page, '成员与权限');
  await openView(page, '主干保护');
  await expect(radio(page, 'review')).toBeChecked();
  await expect(page.getByTestId('protection-reviewer-hint')).toHaveCount(0);
  for (const side of [editorSide, reviewerSide]) await side.context.close();
});

test('无需审核时一条可以直接合并的变更请求：管理员改为需要审核后合并不可用并写明合并预览已过期，直接调用被拒；重新生成后没有批准时写明还需要 1 人批准、合并被拒；一名不是作者的审核者批准后合并成功（AC#10）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  test.slow();
  const fixture = await roleFixture(request, 0, 'none');
  const space = fixture.workbench;
  const { admin, editor, reviewer, merger } = fixture.accounts;
  const editorSide = await accountContext(browser, baseURL, editor);
  const mergerSide = await accountContext(browser, baseURL, merger);
  const reviewerSide = await accountContext(browser, baseURL, reviewer);
  const change = await openRequest({ page: editorSide.page, id: editor.id }, fixture, '无需审核时的修改');
  // 改档之前：合并预览是当前的、检查通过、没有批准，此刻可以直接合并
  await openPr(mergerSide.page, `${change.title} · 待审核`);
  await expect(mergerSide.page.getByTestId('pr-merge')).toBeEnabled();
  await login(page, admin);
  await openProtection(page);
  await expect(radio(page, 'none')).toBeChecked();
  await radio(page, 'review').check();
  await saveProtection(page, 2);
  // 改档之后：停在页面上的合并者不刷新即看到预览待刷新（停留期间不自动重算），合并不可用并写明原因；直接调用被拒
  await expect(staleMarker(mergerSide.page, change.id, 'page')).toBeVisible({ timeout: 20_000 });
  await expect(mergerSide.page.getByTestId('pr-merge')).toBeDisabled();
  await expect(mergerSide.page.getByTestId('pr-merge-reason')).toHaveText('合并预览待刷新，刷新之后才能批准与合并');
  const stale = await api(mergerSide.page, space, merging(change));
  expect(stale.status).toBe(409);
  expect(stale.body['error']).toBe('stale');
  // 分支所有者重新生成合并预览：没有批准时写明还需要 1 人批准，合并被拒
  const fresh = await regenerate({ page: editorSide.page, id: editor.id }, fixture, change);
  await openPr(mergerSide.page, `${change.title} · 待审核`);
  await expect(mergerSide.page.getByText('审核：已有 0 人，还差 1 人', { exact: true })).toBeVisible();
  // 合并入口保留、停用（aria-disabled，ADMIN-US-263 AC#2），原因写在入口下方
  await expect(mergerSide.page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(mergerSide.page.getByTestId('pr-merge-reason')).toHaveText('缺少当前合并预览的有效批准');
  const unapproved = await api(mergerSide.page, space, merging(fresh));
  expect(unapproved.status).toBe(409);
  expect(unapproved.body['error']).toBe('approval');
  // 不是作者的审核者批准之后合并成功
  await act(reviewerSide.page, space, approval(fresh));
  await act(mergerSide.page, space, merging(fresh));
  expect((await statuses(page, fixture))[change.id]).toBe('merged');
  for (const side of [editorSide, mergerSide, reviewerSide]) await side.context.close();
});

test('可信初始化的初始档：不指定时为需要审核（一个阶段、1 人、不指定审核人，阶段名「审核」，修订 1），指定无需审核时为零个审批阶段、修订 1；两边都只有初始化一条审计、没有通知；之后在指定无需审核的那套上改为需要审核，产生修订 2、审计与通知（AC#14）', async ({
  page,
  browser,
  baseURL,
  request
}) => {
  const byDefault = await roleFixture(request);
  const none = await roleFixture(request, 0, 'none');
  for (const [fixture, level, stages] of [
    [byDefault, 'review', [reviewStage]],
    [none, 'none', []]
  ] as const) {
    await login(page, fixture.accounts.admin);
    await openProtection(page);
    await expect(radio(page, level)).toBeChecked();
    await expect(revision(page)).toHaveText('修订 1');
    expect(await policyOf(page, fixture)).toEqual({ version: 1, stages });
    const audit = await protectionAudit(page, fixture);
    expect(audit.map(event => event.action)).toEqual(['bootstrap']);
    expect(audit[0].details).toMatchObject({ action: 'bootstrap', details: { protection: level } });
    const editorSide = await accountContext(browser, baseURL, fixture.accounts.editor);
    expect(await protectionNotices(editorSide.page, fixture)).toEqual([]);
    await editorSide.context.close();
    await logout(page);
  }
  // 第二套部署上改为需要审核：修订 2、一条主干保护变更审计、其他成员收到通知（同一个管理员再登录一次，验证码要换新的）
  await login(page, await freshOtp(request, none.accounts.admin));
  await openProtection(page);
  await radio(page, 'review').check();
  await saveProtection(page, 2);
  expect((await protectionAudit(page, none)).map(event => event.action)).toEqual(['bootstrap', 'policy']);
  // 编辑者在循环里已登录过一次：验证码换新的
  const editorSide = await accountContext(browser, baseURL, await freshOtp(request, none.accounts.editor));
  expect(await protectionNotices(editorSide.page, none)).toEqual([
    { details: { actorId: none.accounts.admin.id, from: 'none', to: 'review', policyVersion: 2 } }
  ]);
  await editorSide.context.close();
});

test(
  '保留批准开关默认关闭，保存后入策略与审计，无需审核时自动关闭（ADMIN-US-264 AC#1）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await openRequest({ page, id: fixture.accounts.admin.id }, fixture, '待审核的变更请求');
    await openProtection(page);
    const toggle = page.getByTestId('keep-approvals-toggle');
    await expect(toggle).not.toBeChecked();
    await expect(toggle).toHaveAccessibleName(t('主干前进但没有冲突时保留已有批准'));
    await toggle.focus();
    await toggle.press('Space');
    const save = async (revisionNumber: number, enabled: boolean) => {
      await saveButton(page).click();
      const dialog = page.getByTestId('settings-confirm');
      await expect(dialog.locator('[data-effect="keep-approvals"]')).toContainText(
        t(enabled ? '保存后开启保留已有批准' : '保存后关闭保留已有批准')
      );
      await expect(dialog.locator('[data-effect="requests"]')).toHaveAttribute('data-count', '1');
      await expect(dialog.locator('[data-effect="requests"]')).toHaveText(
        t('{v0} 条进行中的变更请求的合并预览与已有批准会过期，之后由分支所有者或有合并权的成员重新生成合并预览', {
          v0: 1
        })
      );
      await dialog.getByTestId('settings-confirm-submit').click();
      await expect(revision(page)).toHaveText(t('修订 {v0}', { v0: revisionNumber }), { timeout: 30_000 });
    };
    await save(2, true);
    await expect(toggle).toBeChecked();
    const persisted = async () =>
      (
        await rows<{ policy_keep_approvals: boolean }>(
          page,
          fixture,
          `admin_workspaces?${scope(fixture.workbench)}&select=policy_keep_approvals`
        )
      )[0].policy_keep_approvals;
    expect(await persisted()).toBe(true);
    await openView(page, '审计');
    await expect(page.getByText(t('修改了主干保护，并开启保留批准'))).toBeVisible();
    await openProtection(page);
    await radio(page, 'none').check();
    await expect(toggle).toBeDisabled();
    await expect(toggle).not.toBeChecked();
    await save(3, false);
    expect(await persisted()).toBe(false);
    await openView(page, '审计');
    await expect(page.getByText(t('修改了主干保护，并关闭保留批准'))).toBeVisible();
    await openProtection(page);
    await radio(page, 'review').check();
    await expect(toggle).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    await saveButton(page).click();
    await page.getByTestId('settings-confirm-submit').click();
    await expect(revision(page)).toHaveText(t('修订 {v0}', { v0: 4 }), { timeout: 30_000 });
    expect(await persisted()).toBe(false);
  }
);

test(
  '主干前进沿用批准并列出原先预览，合并时审计可追溯（ADMIN-US-264 AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.admin);
    await enterWorkbench(page);
    await act(page, fixture.workbench, {
      type: 'policy',
      keepApprovals: true,
      stages: [reviewStage],
      expectedVersion: 1
    });
    const editor = await accountContext(browser, baseURL, fixture.accounts.editor);
    const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer);
    try {
      const author = { page: editor.page, id: fixture.accounts.editor.id };
      const original = await openRequest(author, fixture, '先批准的记录');
      await openPr(reviewer.page, /先批准的记录/);
      await expect(reviewer.page.getByTestId('approval-retention-note')).toHaveText(
        t('工作台已开启保留批准，主干前进后本次批准可能继续有效')
      );
      await reviewer.page.getByTestId('pr-approve').click();
      await expect(reviewer.page.getByTestId('pr-stage').first()).toHaveAttribute('data-complete', 'true');
      const other = await openRequest(author, fixture, '对无关记录的修改');
      await act(reviewer.page, fixture.workbench, approval(other));
      await act(page, fixture.workbench, merging(other));
      const refreshed = await regenerate(author, fixture, original);
      await reviewer.page.reload();
      await enterWorkbench(reviewer.page);
      const carried = reviewer.page.getByTestId('approval-carried');
      await expect(carried).toHaveAttribute('data-approval-preview', original.candidateId, { timeout: 30_000 });
      await expect(reviewer.page.getByTestId('pr-stage').first()).toHaveAttribute('data-carried', 'true');
      await act(page, fixture.workbench, merging(refreshed));
      expect((await statuses(page, fixture))[original.id]).toBe('merged');
      await openView(page, '审计');
      await expect(
        page.getByText(
          t('沿用预览 {v1} 上的批准，以预览 {v2} 合并变更请求 {v0}', {
            v0: original.title,
            v1: shortId(original.candidateId),
            v2: shortId(refreshed.candidateId)
          })
        )
      ).toBeVisible();
    } finally {
      await reviewer.context.close();
      await editor.context.close();
    }
  }
);
