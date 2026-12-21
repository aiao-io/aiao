import {
  checkCommitExchangeBatch,
  computeCommitExchangeRecordFingerprint,
  parseCommitExchangeRecord,
  type CommitExchangeRecordJson
} from '@aiao/rx-plugin-working-tree/exchange';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { diffRecords } from '../src/changes.js';
import { testPointsKey } from '../src/client/test-points.js';
import type { Records } from '../src/model.js';
import { fixtures } from './fixtures.js';
import {
  accept,
  accountMenu,
  act,
  actionIcon,
  anotherDevice,
  api,
  branchChip,
  checkUpdates,
  chooseLocale,
  commandOf,
  commandRoute,
  commitOf,
  createPr,
  createRecord,
  createTask,
  deleteRecord,
  editor,
  editRecord,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  expectList,
  expectUnpushed,
  field,
  fillField,
  fillSettled,
  firstOpenOnNewDevice,
  holdRealtime,
  listRecords,
  login,
  logout,
  mainRecords,
  mentionMember,
  mergeToMain,
  notificationPanel,
  openBranch,
  openPr,
  openPrTab,
  openVersionByAddress,
  openView,
  presence,
  presenceOf,
  prShown,
  pullBranch,
  pullRevision,
  pushBranch,
  pushDialog,
  pushRound,
  recordValue,
  rest,
  rowOf,
  rows,
  rpc,
  runSyncCheck,
  scope,
  state,
  syncAction,
  syncGroup,
  unsavedInput,
  type Fixture
} from './support/index.js';
import { chooseItem } from './support/ui-sdk.js';

/**
 * 本页发出的合并成功之后，本机随即落地到这次合并、回到「主干」，不需再点拉取（ADMIN-US-235 AC#10）：等同步组下方的落地结果停在
 * `head` 上、芯片显示「主干」。变更请求页随合并回执先标为已合并，落地还在进行：这时点拉取会撞上落地占着的独占段而失败，
 * 之后的建分支也会被它拦下。落地是一次下发与导入，与一轮拉取同一个等待上限。
 */
async function landed(page: Page, head: string) {
  await expect(page.getByTestId('merge-landing-result')).toHaveAttribute('data-main-head', head, { timeout: 30_000 });
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
}

test('真实身份、分支保存、推送、非作者审批与原子合并', async ({ page, request, browser, baseURL }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '采购电脑');
  await expect(editor(page)).toBeVisible();
  await expectUnpushed(page, 0);
  // 经模型驱动的实体列表与表单连续录入三种关联记录：每次保存都进任务工作树，不逐条提交
  await createRecord(page, '资产分类', { 分类名: '电脑' });
  await createRecord(page, '资产', { 名称: '工作站', 购入价: '120' }, { 分类: '电脑' });
  await createRecord(page, '维护记录', { 事项: '安装系统', 日期: '2026-11-16' }, { 所属资产: '工作站' });
  await expectUnpushed(page, 3);
  expect((await new AxeBuilder({ page }).include('.collaboration').analyze()).violations).toEqual([]);
  // 未保存的表单输入不进工作树：对话框里填了值但没有保存就关掉，已保存未提交的仍是 3 项
  await entityTab(page, '资产分类');
  await editor(page).getByRole('button', { name: '+ 新增', exact: true }).click();
  await fillSettled(field(page, '分类名').locator('input'), '没有保存的分类');
  await expectUnpushed(page, 3);
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息', exact: true })).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['电脑']);
  await page.reload();
  await enterWorkbench(page);
  await openBranch(page, '采购电脑');
  await expectUnpushed(page, 3);
  expect(await recordValue(page, '资产', ['name', '工作站'], '购入价')).toBe('120');
  await page.context().setOffline(true);
  await editRecord(page, '资产', ['name', '工作站'], { 购入价: ['120', '130'] });
  await expectUnpushed(page);
  // 离线：推送停用，不存版本、不排队（ADMIN-US-229 AC#5）
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  await page.context().setOffline(false);
  await expectUnpushed(page);
  await pushBranch(page);
  await expectUnpushed(page, 0);
  // 「我的修改」页的主动作「送审」（ADMIN-US-262 AC#1）：对话框的标题预填分支名，写明目标是主干、审核的是已推送的版本、谁能看到；
  // 一次确认即进入审核中、带合并预览，没有未送审的中间状态
  await openView(page, '我的修改');
  const mainAction = page.getByTestId('my-changes-main-action');
  await expect(mainAction).toHaveAttribute('data-action', 'submit');
  await mainAction.click();
  const submitDialog = page.getByTestId('submit-dialog');
  await expect(submitDialog).toHaveAttribute('data-mode', 'submit');
  await expect(submitDialog.getByTestId('submit-dialog-title')).toHaveValue('采购电脑');
  await expect(submitDialog).toContainText('目标：主干');
  await expect(submitDialog).toContainText('审核的是已推送的 1 个版本');
  await expect(submitDialog).toContainText('工作台里有查看权的成员都能看到这条变更请求');
  await fillSettled(submitDialog.getByTestId('submit-dialog-description'), '整单采购与安装');
  await submitDialog.getByTestId('submit-dialog-confirm').click();
  // 送审命令在对话框关闭之后发出（服务端在同一事务里生成合并预览）：与 createPr() 一样放宽等结果的时间
  await expect(prShown(page, '采购电脑', '待审核')).toBeVisible({ timeout: 80_000 });
  await expect(page.getByText('整单采购与安装', { exact: true })).toBeVisible();
  // 送审之后分支菜单里的主动作变为「查看变更请求」
  await branchChip(page).click();
  await expect(page.getByTestId('branch-main-action')).toHaveAttribute('data-action', 'view-change-request');
  await page.keyboard.press('Escape');
  const reviewContext = await browser.newContext({ baseURL });
  const reviewPage = await reviewContext.newPage();
  await login(reviewPage, fixture.reviewer);
  await accept(reviewPage, fixture, baseURL);
  await openPr(reviewPage, '采购电脑 · 待审核');
  // 送审时服务端已在同一事务里生成合并预览（ADMIN-US-262 步骤一）：审核者打开即可批准当前预览
  await expect(reviewPage.getByRole('button', { name: '批准当前合并预览', exact: true })).toBeEnabled();
  await fillSettled(reviewPage.getByLabel('审核或撤销理由', { exact: true }), '请先确认采购范围');
  await reviewPage.getByRole('button', { name: '退回修改', exact: true }).click();
  // 阻塞意见显示审核者的邮箱，不显示账号 ID
  await expect(
    reviewPage.getByText(`退回修改：${fixture.reviewer.email} — 请先确认采购范围`, { exact: true })
  ).toBeVisible();
  // 退回修改不让预览过期：仍是送审时生成的那一份，不再手动生成（重新生成会换掉审核者看过的预览）
  await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
  await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
  // 三个页签（D-33，接替 ADMIN-US-263 的一屏）：对话里是合并条件清单与讨论，改动与版本各在自己的页签
  await expect(page.getByTestId('pr-tab')).toHaveCount(3);
  for (const testid of ['merge-checklist', 'pr-discussions'])
    await expect(page.getByTestId(testid), testid).toBeVisible();

  // 合并入口按未解除的退回修改停用、保留焦点并写明原因（ADMIN-US-262 AC#4），不再点了才由服务端拒绝
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('pr-merge-reason')).toHaveText('存在未解除的退回修改');
  await checkUpdates(reviewPage);
  await reviewPage.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(reviewPage.getByText('审核：已满足（已有 1 人）', { exact: true })).toBeVisible();
  await expect(reviewPage.getByTestId('pr-merge')).toHaveCount(0);
  await enterWorkbench(page);
  await openPr(page, '采购电脑 · 待审核');
  const newComment = page.getByLabel('新评论', { exact: true });
  await fillSettled(newComment, '请核对整单采购');
  await page.getByLabel('必须处理', { exact: true }).check();
  // 提及在正文里输入 @ 选择成员（ADMIN-US-263 AC#8），正文里留下被提及者的邮箱
  await mentionMember(newComment, fixture.reviewer);
  const adminBody = `请核对整单采购 @${fixture.reviewer.email}`;
  await page.getByRole('button', { name: '发表评论', exact: true }).click();
  // 评论按作者分行显示：作者是成员邮箱，正文单独一段
  const adminComment = page.locator(`[data-author-id="${fixture.admin.id}"]`).filter({ hasText: '请核对整单采购' });
  await expect(adminComment).toContainText(fixture.admin.email);
  await expect(page.getByText(adminBody, { exact: true })).toBeVisible();
  // 未解决的必须处理讨论同样让合并入口停用并写明原因（ADMIN-US-262 AC#4）
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('pr-merge-reason')).toHaveText('必须处理的讨论尚未解决');
  await checkUpdates(reviewPage);
  // 顶栏铃铛的面板里新的在上（ADMIN-US-265）：被提及的那条讨论（ADMIN-US-263 的「被提及」），点开即定位到那条讨论
  await openView(reviewPage, '通知');
  await notificationPanel(reviewPage).locator('[data-notice-kind="mentioned"]').first().click();
  await expect(
    reviewPage.getByTestId('pr-discussions').locator('[id^="thread-"]').filter({ hasText: '请核对整单采购' })
  ).toBeInViewport();
  const adminText = reviewPage.getByText(adminBody, { exact: true });
  // ui-sdk 下拉：触发按钮是 combobox；展开过之后弹层（`ui-select-content`）也以同一个标签命名，`getByLabel` 会同时命中两个
  const discussionFilter = reviewPage.getByRole('combobox', { name: '讨论筛选', exact: true });
  await chooseItem(discussionFilter, 'required');
  await expect(adminText).toBeVisible();
  for (const filter of ['open', 'current']) {
    await chooseItem(discussionFilter, filter);
    await expect(adminText).toBeVisible();
  }
  await chooseItem(discussionFilter, 'mine');
  await expect(adminText).toHaveCount(0);
  await chooseItem(discussionFilter, 'all');
  await fillSettled(reviewPage.getByLabel('回复', { exact: true }), '已核对采购范围');
  await reviewPage.getByRole('button', { name: '发送回复', exact: true }).click();
  await expect(
    reviewPage.locator(`[data-author-id="${fixture.reviewer.id}"]`).filter({ hasText: '已核对采购范围' })
  ).toContainText(fixture.reviewer.email);
  await chooseItem(discussionFilter, 'mine');
  await reviewPage.getByRole('button', { name: '标记已解决', exact: true }).click();
  await expect(reviewPage.getByRole('button', { name: '重新打开讨论', exact: true })).toBeVisible();
  await chooseItem(discussionFilter, 'open');
  await expect(adminText).toHaveCount(0);
  await chooseItem(discussionFilter, 'current');
  await expect(reviewPage.getByRole('button', { name: '重新打开讨论', exact: true })).toBeVisible();
  await checkUpdates(page);
  await page.getByTestId('pr-merge').click();
  await expect(prShown(page, '采购电脑', '已合并')).toBeVisible();
  // 主干上的内容：主干只读表随 ADMIN-US-238 下线，经只读读取函数核对
  const main = await mainRecords(page, fixture, fixture);
  expect(main).toContain('工作站');
  expect(main).toContain('130');
  expect(main).toContain('安装系统');
  await landed(page, (await state(page, fixture)).head);
  // 历史页里最新的主干版本不能恢复（ADMIN-US-258：恢复到它没有改动）；在最新主干上另起一条分支复核。2026-12-11 起历史页签只列
  // 待拉取的版本，此设备已有的版本经地址选中
  await openView(page, '历史');
  const latest = await openVersionByAddress(page, (await state(page, fixture)).head);
  await expect(latest.getByTestId('history-restore')).toHaveAttribute('data-disabled-reason', 'latest');
  await createTask(page, '复核');
  await expect(branchChip(page)).toContainText('分支：复核');
  expect(await recordValue(page, '资产', ['name', '工作站'], '购入价')).toBe('130');
  // 新分支在最新主干上：没有改动，也没有没推送的版本
  await expectUnpushed(page, 0);
  expect(await mainRecords(page, fixture, fixture)).toContain('130');
  const firstHistory = await state(page, fixture);
  await editRecord(page, '资产', ['name', '工作站'], { 购入价: ['130', '125'] });
  await expectUnpushed(page);
  await pushBranch(page);
  await createPr(page);
  await expect(prShown(page, '复核', '待审核')).toBeVisible();
  // 送审时服务端已生成合并预览（ADMIN-US-262 步骤一），不再手动生成；还没有批准：合并入口停用、保留焦点并写明原因
  // （ADMIN-US-263 AC#2），不再点了才由服务端拒绝
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('data-disabled-reason', 'approval');
  await expect(page.getByTestId('pr-merge-reason')).toHaveText('缺少当前合并预览的有效批准');
  await checkUpdates(reviewPage);
  await openPr(reviewPage, '复核 · 待审核');
  await reviewPage.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(reviewPage.getByText('审核：已满足（已有 1 人）', { exact: true })).toBeVisible();
  await checkUpdates(page);
  await page.getByTestId('pr-merge').click();
  await expect(prShown(page, '复核', '已合并')).toBeVisible();
  const finalHistory = await state(page, fixture);
  await landed(page, finalHistory.head);
  const otherHistory = await state(reviewPage, fixture);
  expect(otherHistory.head).toBe(finalHistory.head);
  expect(otherHistory.audit).toEqual(finalHistory.audit);
  expect(finalHistory.head).not.toBe(firstHistory.head);
  // 压缩合并（ADMIN-US-275）：合并版本是单父的 normal 版本，唯一的父是合并前的主干头，不以分支头为父
  const finalMerge = await commitOf(page, fixture, finalHistory.head);
  expect(finalMerge.kind).toBe('normal');
  expect(finalMerge.parentIds).toEqual([firstHistory.head]);
  // 下发接口经 PostgREST：共享分支从零下发的一页交换记录能原样交给平台导入（批次形状合格、每个提交的指纹复算一致），
  // 从根起步、以共享头结束，只有主干上的版本——分支上的版本不进主干的祖先链，不随合并下发
  const download = await rpc(page, fixture, 'admin_commit_exchange', {
    p_team_id: fixture.teamId,
    p_app_id: fixture.appId,
    p_ref: 'shared',
    p_known: [],
    p_limit: 100
  });
  expect(download.status, JSON.stringify(download.body)).toBe(200);
  const exchange = download.body as { head: string; more: boolean; commits: CommitExchangeRecordJson[] };
  const exchanged = exchange.commits.map(json => parseCommitExchangeRecord(json));
  expect(checkCommitExchangeBatch(exchanged)).toBeUndefined();
  for (const commit of exchanged)
    expect(computeCommitExchangeRecordFingerprint(commit), commit.commitId).toBe(commit.contentFingerprint);
  expect(exchange).toMatchObject({ head: finalHistory.head, more: false });
  expect(exchanged.map(commit => commit.kind)).toEqual(['baseline', 'normal', 'normal']);
  expect(exchanged[0].commitId).toBe(finalHistory.root);
  expect(exchanged.at(-1)?.commitId).toBe(finalHistory.head);
  const merges = finalHistory.audit.filter(event => event.action === 'merge');
  expect(merges).toHaveLength(2);
  expect(
    finalHistory.reviews.filter(review => review.decision === 'approve').map(review => review.candidateId)
  ).toEqual(expect.arrayContaining(finalHistory.prs.map(pr => pr.candidateId)));
  for (const pr of finalHistory.prs) {
    const candidate = finalHistory.candidates[pr.candidateId!];
    expect(candidate.actorId).toBe(fixture.admin.id);
    expect(candidate.policyVersion).toBe(finalHistory.policy.version);
    expect((await commitOf(page, fixture, candidate.source)).authorId).toBe(fixture.admin.id);
    expect(
      merges.some(event => event.actorId === fixture.admin.id && JSON.stringify(event.details).includes(candidate.id))
    ).toBe(true);
  }
  // 新分支建在本机主干头上（ADMIN-US-249）：合并之后本机已落地到最新的主干（上面已等到），直接建分支
  await createTask(page, '级联删除预览');
  await expect(page.locator('.collaboration')).toHaveAttribute('aria-busy', 'false');
  // 删除分类连同引用它的资产与维护记录：外键在团队库里是 RESTRICT，按引用顺序从维护记录删起
  await deleteRecord(page, '维护记录', ['summary', '安装系统']);
  await deleteRecord(page, '资产', ['name', '工作站']);
  await deleteRecord(page, '资产分类', ['name', '电脑']);
  await expectList(page, '资产分类', 'name', []);
  await expectUnpushed(page);
  await pushBranch(page);
  await createPr(page);
  await expect(prShown(page, '级联删除预览', '待审核')).toBeVisible();
  await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
  await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
  // 停留在变更请求页期间主干保护多了一个修订（ADMIN-US-262 步骤三）：预览待刷新，页面只标出待刷新并给出「刷新合并预览」，
  // 不自动重算、不换掉正在看的内容
  const [policy] = await rows<{ policy_version: number; policy_stages: unknown[] }>(
    page,
    fixture,
    `admin_workspaces?${scope(fixture)}&select=policy_version,policy_stages`
  );
  await act(page, fixture, { type: 'policy', stages: policy.policy_stages, expectedVersion: policy.policy_version });
  // 不等实时通知：检查更新读到新的策略修订（停在页面上，不算重新打开）
  await checkUpdates(page);
  await expect(page.getByText(/ · 预览待刷新$/)).toBeVisible({ timeout: 20_000 });
  const refresh = page.getByTestId('preview-refresh');
  await expect(refresh).toBeVisible();
  const candidateRequests: string[] = [];
  await page.route(commandRoute, async route => {
    const command = commandOf(route.request()) as { type: string; operationId: string };
    if (command.type !== 'candidate') return route.continue();
    candidateRequests.push(command.operationId);
    if (candidateRequests.length === 1)
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'internal', message: '服务暂时不可用，请稍后按原请求重试' })
      });
    await route.continue();
  });
  await refresh.click();
  await expect(page.getByText('服务暂时不可用，请稍后按原请求重试', { exact: true })).toBeVisible();
  // 刷新失败不影响送审时生成的那一份，也不循环重试：页面仍是待刷新与「刷新合并预览」
  // 合并预览一项仍写着送审时那一份、待刷新（预览不是当前的时候冲突与检查两项为等待中）
  await expect(page.getByTestId('pr-preview-summary')).toHaveText(/ · 预览待刷新$/);
  await expect(refresh).toBeVisible();
  // 结果不确定的请求是「我的修改」页需要处理里的一条（ADMIN-US-232）：在条目上按原幂等键重试，再回到变更请求
  await openView(page, '我的修改');
  const uncertain = page.locator('[data-testid="attention-item"][data-kind="uncertain"]');
  await uncertain.locator('[data-testid="attention-action"][data-action="retry"]').click();
  await expect(uncertain).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
  await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
  await expect(page.getByText(/ · 当前版本$/)).toBeVisible();
  await expect(page.getByTestId('preview-refresh')).toHaveCount(0);
  expect(candidateRequests).toHaveLength(2);
  expect(candidateRequests[1]).toBe(candidateRequests[0]);
  await openPrTab(page, 'files');
  const changes = page.getByTestId('pr-changes');
  await expect(changes).toContainText('工作站');
  await expect(changes).toContainText('安装系统');
  // 差异表按记录分组（ADMIN-US-255）：删除的三条记录各标「删除」
  expect(await changes.locator('[data-testid="diff-record"][data-change-kind="delete"]').count()).toBe(3);
  await reviewContext.close();
});

test('对话框里没保存的输入：单独标出、推送被拦下、离开页面前提示，取消对话框后消失（ADMIN-US-205 AC#5）', async ({
  page,
  request
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '未保存输入');
  await expect(editor(page)).toBeVisible();
  await expect(unsavedInput(page)).toHaveCount(0);
  await createRecord(page, '资产分类', { 分类名: '已保存的分类' });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  // 对话框里填了值、没点保存：面板在三种状态之外另起一行标出，已保存的工作树照常显示
  await entityTab(page, '资产分类');
  await editor(page).getByRole('button', { name: '+ 新增', exact: true }).click();
  await fillField(page, '分类名', '还没保存的分类');
  await expect(unsavedInput(page)).toHaveCount(0);
  await expectUnpushed(page, 1);
  // 推送被拦下并说明，推送弹窗不打开（ADMIN-US-229 AC#5）：对话框是模态的，鼠标点不到顶栏，这里直接派发点击
  await syncAction(page).dispatchEvent('click');
  await expect(page.getByText('先在编辑界面里保存或取消未保存的输入', { exact: true })).toBeVisible();
  await expect(pushDialog(page)).toHaveCount(0);
  await expectUnpushed(page, 1);
  // 离开页面：浏览器先问一句（beforeunload），选择留下，页面与输入都还在
  const prompts: string[] = [];
  page.on('dialog', async dialog => {
    prompts.push(dialog.type());
    await dialog.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => prompts).toEqual(['beforeunload']);
  expect(page.isClosed()).toBe(false);
  await expect(field(page, '分类名').locator('input')).toHaveValue('还没保存的分类');
  // 取消对话框：输入随之作废，那一行消失，列表里没有这条记录，离开页面不再提示
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息', exact: true })).toHaveCount(0);
  await expect(unsavedInput(page)).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['已保存的分类']);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  expect(prompts).toEqual(['beforeunload']);
});

test('离线冷启动恢复有效授权；过期锁定副本，主动退出清理本机修改', async ({ page, request }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '离线保留');
  await createRecord(page, '资产分类', { 分类名: '离线机密草稿' });
  await expectUnpushed(page);
  // 打开任务时团队库才懒加载 sqlite-wasm：离线外壳在那之后重新缓存一次，冷启动才打得开团队库
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
  await page.context().setOffline(true);
  await page.reload();
  // 离线进入此设备载入过的空间，直接回到库里当前的分支（ADMIN-US-237 AC#5、ADMIN-US-249）
  await expectList(page, '资产分类', 'name', ['离线机密草稿']);
  await page.evaluate(() => {
    // 平台会话层（US-237）的本机身份记录
    const key = 'admin-collaboration-session:/collaboration-api:identity';
    const grant = JSON.parse(localStorage.getItem(key)!);
    grant.expiresAt = 1;
    localStorage.setItem(key, JSON.stringify(grant));
  });
  // 缓存授权过期：全站登录门禁把页面带到登录页，草稿内容不显示
  await page.reload();
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(page.getByText('离线机密草稿', { exact: true })).toHaveCount(0);
  await expect(editor(page)).toHaveCount(0);
  // 联网后本机会话仍有效：登录页确认身份后直接回到原来的工作台地址（ADMIN-US-237）
  await page.context().setOffline(false);
  await page.reload();
  await expect(page).toHaveURL(/\/entities\/[^/]+\/[^/?#]+/);
  // 直接回到原位：分支不用重新选
  await expectList(page, '资产分类', 'name', ['离线机密草稿']);
  await logout(page);
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(editor(page)).toHaveCount(0);
  // 主动退出清除本机工作台副本与该账号的分支账本；更早版本的设备共用库不在清理范围
  const cleared = await page.evaluate(async userId => {
    const databases = await indexedDB.databases();
    const prefix = `admin-collaboration-branch-v1:${JSON.stringify([userId]).slice(0, -1)},`;
    return {
      team: databases.some(database => /-[0-9a-f]{20}@0_1\.sqlite\.db$/.test(database.name ?? '')),
      tasks: Object.keys(localStorage).filter(key => key.startsWith(prefix))
    };
  }, fixture.admin.id);
  expect(cleared).toEqual({ team: false, tasks: [] });
  await page.goto('/');
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(page.getByText('离线机密草稿', { exact: true })).toHaveCount(0);
  await expect(editor(page)).toHaveCount(0);
});

test('错误账号不能消费邀请；验证码不可重复登录', async ({ page, request, browser, baseURL }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  // 已是成员的账号在界面上没有接受邀请的入口（只在「还不是成员」页的落地卡片上，ADMIN-US-237、ADMIN-US-245）：绕过界面直接用别人的邀请，服务端拒绝
  const misused = await api(page, fixture, { type: 'accept_invite', id: fixture.invitation, tokenHash: fixture.token });
  expect(misused.status).not.toBe(200);
  expect(JSON.stringify(misused.body)).toContain('邀请无效或登录邮箱不匹配');
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  await logout(other);
  await expect(other.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await other.getByLabel('邮箱', { exact: true }).fill(fixture.reviewer.email);
  await other.getByLabel('验证码', { exact: true }).fill(fixture.reviewer.otp);
  await other.getByRole('button', { name: '登录', exact: true }).click();
  // 用过的验证码登录失败：留在登录页并说明原因，顶栏没有账号菜单
  await expect(other.getByRole('status').filter({ hasText: /expired|invalid|过期|无效/i })).toBeVisible();
  await expect(other).toHaveURL(/\/login\?redirect=/);
  await expect(other.getByTestId('account-menu')).toHaveCount(0);
  await context.close();
});

test('语言切换保留未保存输入，产品文案与用户数据分离', async ({ page, request }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '语言草稿');
  // 用户数据恰好与产品文案同名：语言切换只翻译产品文案，记录原样显示
  await createRecord(page, '资产分类', { 分类名: '检查更新' });
  // 协作面板里还没提交的输入在语言切换重绘之后保留（「邀请成员」页的邀请表单）
  await openView(page, '邀请成员');
  await fillSettled(page.getByLabel('邀请邮箱', { exact: true }), 'keep@example.test');
  await chooseLocale(page, 'en');
  await expect(
    page.locator('.collaboration').getByRole('heading', { name: 'Invite a member', exact: true })
  ).toBeVisible();
  await expect(page.getByLabel('Invitation email', { exact: true })).toHaveValue('keep@example.test');
  await expect(page.getByTestId('branch-chip-unpushed')).toHaveText(' · Unpushed 1');
  // 编辑界面的实体与字段标签来自实体元数据，随应用语言切换
  await expectList(page, 'Asset categories', 'name', ['检查更新']);
  await pushBranch(page);
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  // 同名的产品文案随语言切换：空闲的同步按钮写 Check for updates，记录仍是「检查更新」
  await expect(syncAction(page)).toContainText('Check for updates');
  // 送审对话框随应用语言切换（ADMIN-US-262）：标题一栏填的是用户数据，原样显示
  await branchChip(page).click();
  await expect(page.getByTestId('branch-main-action')).toHaveText('Submit for review');
  await page.getByTestId('branch-main-action').click();
  const submitDialog = page.getByTestId('submit-dialog');
  await expect(submitDialog).toContainText('Target: main');
  await submitDialog.getByLabel('Change request title', { exact: true }).fill('检查更新');
  await submitDialog.getByTestId('submit-dialog-confirm').click();
  await expect(page.getByRole('heading', { name: '检查更新', exact: true })).toBeVisible({ timeout: 80_000 });
  await chooseLocale(page, 'zh-Hans');
  await openView(page, '分支');
  await expect(syncAction(page)).toContainText('检查更新');
  await expectList(page, '资产分类', 'name', ['检查更新']);
});

test('跨设备分叉另存为新分支后原分支跟上云端，两边的版本均保留', async ({ page, request, browser, baseURL }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  const realtime = await holdRealtime(page);
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '双设备任务');
  await createRecord(page, '资产分类', { 分类名: '共同起点' });
  await pushBranch(page);
  // 本机还没检查到另一台设备推送的版本：实时通知不转给页面，推送照常发出、由服务端以分叉拒绝
  realtime.mute({ pinWorkspaceRow: true });
  const otherContext = await anotherDevice(browser, page, baseURL);
  const other = await otherContext.newPage();
  await other.goto('/');
  await enterWorkbench(other);
  await openBranch(other, '双设备任务');
  await expect(branchChip(other)).toContainText('分支：双设备任务', firstOpenOnNewDevice);
  await editRecord(other, '资产分类', ['name', '共同起点'], { 分类名: ['共同起点', '设备乙版本'] });
  await pushBranch(other);
  await editRecord(page, '资产分类', ['name', '共同起点'], { 分类名: ['共同起点', '设备甲版本'] });
  // 云端这条分支已被另一台设备推进：推送被拒，结果写明原因并指向需要处理（ADMIN-US-229 AC#6，ADMIN-US-232 AC#1）
  const rejected = await pushRound(page);
  await expect(rejected).toHaveAttribute('data-kind', 'failure');
  await expect(rejected).toContainText('这条分支在另一台设备上已有新版本');
  realtime.unmute();
  // 出路在「我的修改」页需要处理的分叉条目上（ADMIN-US-232 AC#2）：名称默认是「原分支名（分叉）」
  await openView(page, '我的修改');
  const diverged = page.locator('[data-testid="attention-item"][data-kind="diverged"]');
  await diverged.locator('[data-testid="attention-action"][data-action="fork"]').click();
  const dialog = page.getByTestId('attention-fork-dialog');
  await expect(dialog.getByTestId('attention-fork-name')).toHaveValue('双设备任务（分叉）');
  await fillSettled(dialog.getByTestId('attention-fork-name'), '保留设备甲');
  await dialog.getByTestId('attention-fork-confirm').click();
  // 另存是一串动作（存版本、发另存命令、在本机落地、原分支跟上云端）：整轮负载下会超过默认的 5 秒，只放宽等它结束的时间
  await expect(page.getByTestId('attention-result')).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
  await expect(branchChip(page)).toContainText('分支：保留设备甲');
  await expect(diverged).toHaveCount(0);
  await openView(page, '分支');
  await expectList(page, '资产分类', 'name', ['设备甲版本']);
  // 原分支在本机已跟上云端分支头，不用再拉取
  await openBranch(page, '双设备任务');
  await expect(branchChip(page)).toContainText('分支：双设备任务');
  await expectList(page, '资产分类', 'name', ['设备乙版本']);
  await openBranch(page, '保留设备甲');
  await expect(branchChip(page)).toContainText('分支：保留设备甲');
  await expectList(page, '资产分类', 'name', ['设备甲版本']);
  await createPr(page);
  await expect(prShown(page, '保留设备甲', '待审核')).toBeVisible();
  const forked = await state(page, fixture);
  const forkTask = forked.tasks.find(task => task.name === '保留设备甲')!;
  const originalTask = forked.tasks.find(task => task.name === '双设备任务')!;
  expect(forkTask.originTaskId).toBe(originalTask.id);
  expect(forked.prs.find(pr => pr.title === '保留设备甲')?.taskId).toBe(forkTask.id);
  expect((await commitOf(page, fixture, forkTask.head)).authorId).toBe(fixture.admin.id);
  expect(forkTask.head).not.toBe(originalTask.head);
  await otherContext.close();
});

test('两阶段审批、在线成员和越权合并拒绝', async ({ page, request, browser, baseURL }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  // 阶段配置在「主干保护」页（ADMIN-US-243）：选多级审批后以默认的审核阶段为起点，加一个等待前面所有阶段的「财务复核」
  await openView(page, '主干保护');
  await page.getByRole('radio', { name: '多级审批', exact: true }).check();
  await page.getByTestId('stage-add').click();
  const finance = page.getByTestId('stage-card').nth(1);
  await finance.getByLabel('阶段名称', { exact: true }).fill('财务复核');
  await finance.getByLabel('等待前面所有阶段', { exact: true }).check();
  await page.getByTestId('settings-save').click();
  await page.getByTestId('settings-confirm-submit').click();
  await expect(page.getByTestId('protection-revision')).toHaveText('修订 2');
  await createTask(page, '分级采购');
  await createRecord(page, '资产分类', { 分类名: '已核对分类' });
  await expectUnpushed(page);
  await pushBranch(page);
  await createPr(page);
  await expect(prShown(page, '分级采购', '待审核')).toBeVisible();
  // 送审时服务端已生成合并预览（ADMIN-US-262 步骤一），不再手动生成
  await expect(page.getByText('财务复核：已有 0 人，还差 1 人', { exact: true })).toBeVisible();
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  await openPr(other, '分级采购 · 待审核');
  // 审核者不选阶段（ADMIN-US-263 AC#4）：批准由服务端归入阶段，一人只计一个阶段
  await expect(other.getByLabel('审批阶段', { exact: true })).toHaveCount(0);
  await other.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(other.getByText('审核：已满足（已有 1 人）', { exact: true })).toBeVisible();
  await expect(page.getByText('审核：已满足（已有 1 人）', { exact: true })).toBeVisible({ timeout: 10000 });
  // 越权合并：财务复核还差 1 人，清单上审批阶段一项未满足，合并入口停用、保留焦点并写明原因（ADMIN-US-263 AC#2），不再点了才由
  // 服务端拒绝；绕过界面直接合并仍被服务端以同一条原因拒绝
  await expect(page.locator('#merge-condition-stages')).toHaveAttribute('data-state', 'unmet');
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('data-disabled-reason', 'approval');
  await expect(page.getByTestId('pr-merge-reason')).toHaveText('缺少当前合并预览的有效批准');
  const pending = await state(page, fixture);
  const stagedPr = pending.prs.find(pr => pr.title === '分级采购')!;
  const early = await api(page, fixture, {
    type: 'merge',
    prId: stagedPr.id,
    candidateId: stagedPr.candidateId,
    expectedSource: pending.candidates[stagedPr.candidateId!].source,
    expectedTarget: pending.head
  });
  expect([early.status, early.body['error']], JSON.stringify(early.body)).toEqual([409, 'approval']);
  // 同一名审核者再批准一次：服务端接受了这一条（他名下的批准多了一条），仍只计入审核一个阶段，财务复核还差 1 人
  const staged = stagedPr.id;
  /** 审核者在分级采购上的批准条数（经只读投影）。 */
  const reviewerApprovals = async () =>
    (
      await rows<{ revision: number }>(
        page,
        fixture,
        `admin_reviews?${scope(fixture)}&pr_id=eq.${staged}&reviewer_id=eq.${fixture.reviewer.id}&decision=eq.approve&select=revision`
      )
    ).length;
  expect(await reviewerApprovals()).toBe(1);
  await other.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect.poll(reviewerApprovals, { timeout: 10000 }).toBe(2);
  await expect(other.getByTestId('pr-stage').filter({ hasText: '审核：已满足（已有 1 人）' })).toContainText(
    `计入此阶段：${fixture.reviewer.email}`
  );
  await expect(other.getByText('财务复核：已有 0 人，还差 1 人', { exact: true })).toBeVisible();
  // 第二名审核者加入后批准，计入财务复核
  await act(page, fixture, {
    type: 'invite',
    id: 'second',
    email: fixture.secondReviewer.email,
    // 邀请只接受预设角色（ADMIN-US-245）：审核者
    permissions: ['read', 'comment', 'review'],
    tokenHash: 'second-token',
    expiresAt: Date.now() + 60000,
    expectedVersion: 0
  });
  const secondContext = await browser.newContext({ baseURL });
  const second = await secondContext.newPage();
  await login(second, fixture.secondReviewer);
  await accept(second, fixture, baseURL, 'second', 'second-token');
  await openPr(second, '分级采购 · 待审核');
  await second.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(second.getByText('财务复核：已满足（已有 1 人）', { exact: true })).toBeVisible();
  await expect(other.getByTestId('pr-merge')).toHaveCount(0);
  await expect
    .poll(
      async () => {
        await checkUpdates(page);
        return presence(page).textContent();
      },
      { timeout: 20000, intervals: [1000] }
    )
    .toContain(fixture.reviewer.email);
  await page.getByTestId('pr-merge').click();
  await expect(prShown(page, '分级采购', '已合并')).toBeVisible();
  await secondContext.close();
  await context.close();
});

test('留在工作台（本机数据已下线，ADMIN-US-267）：账号菜单没有本机数据入口，未推送的修改都在；另一个标签页始终停在工作台；关闭工作台的标签页后在线成员不显示过期位置；跨团队读取经 RLS 返回空（ADMIN-US-237 AC#3）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '往返草稿');
  await createRecord(page, '资产分类', { 分类名: '工作台里的甲' });
  await createRecord(page, '资产分类', { 分类名: '工作台里的乙' });
  await expectUnpushed(page, 2);
  const workbenchAddress = page.url();
  const other = await page.context().newPage();
  await other.goto(workbenchAddress);
  await enterWorkbench(other);
  // 本机数据已下线：账号菜单里没有离开工作台去本机数据的入口
  await accountMenu(page).click();
  await expect(page.getByTestId('account-local-data')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // 两条未推送的修改都在，分支仍是原来那条
  await expect(branchChip(page)).toContainText('分支：往返草稿');
  await expectUnpushed(page, 2);
  await expectList(page, '资产分类', 'name', ['工作台里的甲', '工作台里的乙']);
  // 另一个标签页始终停在工作台
  await expect(other).toHaveURL(workbenchAddress);
  await expect(syncGroup(other)).toBeVisible();
  await other.close();
  // 跨团队、跨应用读取经 RLS 返回空（不是错误）：受邀者只是本工作台的成员，隔离团队的数据一条也读不到
  const context = await browser.newContext({ baseURL });
  const reviewer = await context.newPage();
  await login(reviewer, fixture.reviewer);
  await accept(reviewer, fixture, baseURL);
  await enterWorkbench(reviewer);
  // 在线状态经 Realtime Presence：受邀者进入工作台即上报；离开工作台后不再显示过期位置（ADMIN-US-215 AC#2）。本机数据已下线
  // （ADMIN-US-267），登录后的页面都在工作台里，离开工作台就是关闭它的标签页。在线成员在变更请求页的页头里（D-28：实体页上方没有页头）
  await openView(page, '变更请求');
  await expect(presence(page)).toContainText(fixture.reviewer.email, { timeout: 20_000 });
  await reviewer.close();
  await expect(presence(page)).not.toContainText(fixture.reviewer.email, { timeout: 20_000 });
  // 绕过界面的读取在同一浏览器上下文的新页面里发出（会话在本机存储里）
  const reader = await context.newPage();
  await reader.goto('/');
  for (const view of ['admin_workspaces', 'admin_tasks', 'admin_prs', 'admin_audit', 'shared_records']) {
    const denied = await rest(reader, fixture, `${view}?${scope(fixture.secondary)}&select=*`);
    expect(denied, view).toEqual({ status: 200, body: [] });
  }
  const commits = await rpc(reader, fixture, 'admin_commit_history', {
    p_team_id: fixture.secondary.teamId,
    p_app_id: 'assets',
    p_from: 'x',
    p_until: 'y',
    p_limit: 10
  });
  expect(commits).toEqual({ status: 200, body: null });
  expect(
    await rest(reader, fixture, `admin_workspaces?${scope({ teamId: fixture.teamId, appId: 'other-app' })}&select=*`)
  ).toEqual({ status: 200, body: [] });
  // 在线状态经 Realtime Presence：命令接口里没有 presence 命令
  expect(
    (await api(reader, fixture, { type: 'presence', sessionId: 'scoped', prId: null, recordId: null, leave: false }))
      .status
  ).toBe(409);
  await context.close();
});

test('六项权限独立生效，指定审核人与并行人数门槛不能绕过', async ({ page, request, browser, baseURL }) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  // 新工作区还没有合并：共享头就是根
  const { root } = await state(page, fixture);
  /** 以 `current`（共享头 `head` 时的记录）为起点，提交一份把分类改名为 `id` 的字段级变更（平台交换记录）。 */
  const prepare = async (id: string, head: string, current: Records) => {
    await act(page, fixture, { type: 'task', id, name: id, expectedHead: head });
    const changes = diffRecords(
      current,
      { category: { entity: 'AssetCategory', fields: { name: id } } },
      () => 'assets'
    );
    await act(page, fixture, {
      type: 'upload',
      register: null,
      taskId: id,
      expectedHead: head,
      commits: [exchangeCommit(`commit-${id}`, head, fixture.admin.id, id, changes)]
    });
    await act(page, fixture, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
    await act(page, fixture, {
      type: 'pr_state',
      prId: id,
      status: 'review',
      expectedRevision: await pullRevision(page, fixture, id)
    });
    return act(page, fixture, {
      type: 'candidate',
      prId: id,
      expectedRevision: await pullRevision(page, fixture, id),
      resolutions: []
    });
  };
  const candidate = await prepare('permission', root, {});
  await act(page, fixture, {
    type: 'thread',
    id: 'thread',
    prId: 'permission',
    candidateId: candidate['candidateId'],
    recordId: null,
    field: null,
    body: 'Restricted discussion',
    required: false,
    mentions: []
  });
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  let generation = 1;
  const grants = async (permissions: string[]) => {
    await act(page, fixture, {
      type: 'member',
      userId: fixture.reviewer.id,
      permissions,
      active: true,
      expectedGeneration: generation++
    });
    await checkUpdates(other);
    await openPr(other, 'permission · 待审核');
  };
  await grants(['read']);
  for (const label of ['发表评论', '发送回复', '标记已解决', '批准当前合并预览', '合并到主干'])
    await expect(other.getByRole('button', { name: label, exact: true })).toHaveCount(0);
  // 只读：工作区没有「我的任务」与新建任务，也没有成员与权限分区
  await openView(other, '分支');
  await expect(other.getByRole('button', { name: '新建分支', exact: true })).toHaveCount(0);
  await expect(other.getByTestId('space-members')).toHaveCount(0);
  const operations: Record<string, Record<string, unknown>> = {
    edit: { type: 'task', id: 'reviewer-task', name: 'Reviewer task', expectedHead: root },
    comment: { type: 'reply', threadId: 'thread', body: 'Permitted reply', mentions: [] },
    review: {
      type: 'review',
      prId: 'permission',
      candidateId: candidate['candidateId'],
      expectedSource: 'commit-permission',
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    },
    merge: {
      type: 'merge',
      prId: 'permission',
      candidateId: candidate['candidateId'],
      expectedSource: 'commit-permission',
      expectedTarget: root
    },
    manage: {
      type: 'invite',
      id: 'readonly-invite',
      email: 'reader@example.test',
      permissions: ['read'],
      tokenHash: 'token',
      expiresAt: Date.now() + 60000,
      expectedVersion: 0
    }
  };
  for (const operation of Object.values(operations)) expect((await api(other, fixture, operation)).status).toBe(403);
  expect(
    (
      await api(other, fixture, {
        type: 'thread',
        id: 'forbidden-thread',
        prId: 'permission',
        candidateId: candidate['candidateId'],
        recordId: null,
        field: null,
        body: 'Denied',
        required: false,
        mentions: []
      })
    ).status
  ).toBe(403);
  expect(
    (await api(other, fixture, { type: 'resolve_thread', threadId: 'thread', resolved: true, expectedRevision: 0 }))
      .status
  ).toBe(403);
  /** 每项权限对应的界面入口：按钮与它所在的分区（PR 详情里的讨论区块，或工作区、成员与权限分区）。 */
  const buttons: Record<string, { label: string; where: () => Promise<void> }> = {
    edit: {
      label: '新建分支…',
      where: async () => {
        await openView(other, '分支');
        await branchChip(other).click();
      }
    },
    comment: { label: '发送回复', where: async () => undefined },
    review: { label: '批准当前合并预览', where: async () => undefined },
    manage: { label: '创建邀请链接', where: () => openView(other, '邀请成员') }
  };
  for (const [permission, { label, where }] of Object.entries(buttons)) {
    await grants(['read', permission]);
    await where();
    // 新建分支在顶栏分支芯片的下拉里（ADMIN-US-249），是菜单项
    await expect(
      other.getByRole(permission === 'edit' ? 'menuitem' : 'button', { name: label, exact: true })
    ).toBeVisible();
    if (permission === 'edit') await other.keyboard.press('Escape');
    await act(other, fixture, operations[permission]);
  }
  await grants(['read', 'merge']);
  await expect(other.getByTestId('pr-merge')).toBeVisible();
  expect((await api(other, fixture, operations['merge'])).status).toBe(409);
  await act(page, fixture, { type: 'policy', stages: [], expectedVersion: 1 });
  const current = await state(page, fixture);
  const replacement = await act(page, fixture, {
    type: 'candidate',
    prId: 'permission',
    expectedRevision: current.prs[0].revision,
    resolutions: []
  });
  await act(other, fixture, { ...operations['merge'], candidateId: replacement['candidateId'] });
  await act(page, fixture, {
    type: 'member',
    userId: fixture.reviewer.id,
    permissions: ['read', 'review'],
    active: true,
    expectedGeneration: generation++
  });
  await act(page, fixture, {
    type: 'invite',
    id: 'second',
    email: fixture.secondReviewer.email,
    // 邀请只接受预设角色（ADMIN-US-245）：审核者
    permissions: ['read', 'comment', 'review'],
    tokenHash: 'second-token',
    expiresAt: Date.now() + 60000,
    expectedVersion: 0
  });
  const secondContext = await browser.newContext({ baseURL });
  const second = await secondContext.newPage();
  await login(second, fixture.secondReviewer);
  await accept(second, fixture, baseURL, 'second', 'second-token');
  await act(page, fixture, {
    type: 'policy',
    expectedVersion: 2,
    stages: [
      // 配置不变：两人会签要两名不同的审核者（并行人数门槛），指定复核只指定第二名审核者。一人只计一个阶段（ADMIN-US-263 AC#4）之后
      // 两名审核者凑不齐这三个人次，这个配置下合并一直被拒——正是「不能绕过」要断言的
      {
        id: 'cost',
        name: '两人会签',
        minimum: 2,
        reviewers: [fixture.reviewer.id, fixture.secondReviewer.id],
        after: []
      },
      { id: 'risk', name: '指定复核', minimum: 1, reviewers: [fixture.secondReviewer.id], after: [] }
    ]
  });
  const before = await state(page, fixture);
  const parallel = await prepare('parallel', before.head, {
    category: { entity: 'AssetCategory', fields: { name: 'permission' } }
  });
  await checkUpdates(other);
  await openPr(other, 'parallel · 待审核');
  // 审核者不选阶段（ADMIN-US-263 AC#4）：页面没有阶段选择，带阶段标识的请求被服务端以多余字段拒绝
  await expect(other.getByLabel('审批阶段', { exact: true })).toHaveCount(0);
  const stamped = await api(other, fixture, {
    type: 'review',
    prId: 'parallel',
    candidateId: parallel['candidateId'],
    expectedSource: 'commit-parallel',
    stageId: 'risk',
    decision: 'approve',
    reason: '',
    expectedRevision: 0
  });
  expect(stamped.status).toBe(409);
  expect(stamped.body['error']).toBe('invalid');
  /** 某人在 parallel 上的批准条数（经只读投影）。 */
  const approvalsBy = async (reviewerId: string) =>
    (
      await rows<{ revision: number }>(
        page,
        fixture,
        `admin_reviews?${scope(fixture)}&pr_id=eq.parallel&reviewer_id=eq.${reviewerId}&decision=eq.approve&select=revision`
      )
    ).length;
  // 并行人数门槛：审核者一人批准，两人会签只计 1 人；指定复核没有指定他，他的批准进不去
  await other.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(other.getByText('两人会签：已有 1 人，还差 1 人', { exact: true })).toBeVisible();
  await expect(other.getByText('指定复核：已有 0 人，还差 1 人', { exact: true })).toBeVisible();
  // 同一人再批准一次：服务端接受了这一条（他名下的批准多了一条），两人会签仍只计他 1 人
  await other.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect.poll(() => approvalsBy(fixture.reviewer.id), { timeout: 10000 }).toBe(2);
  await expect(other.getByText('两人会签：已有 1 人，还差 1 人', { exact: true })).toBeVisible();
  const merge = {
    type: 'merge',
    prId: 'parallel',
    candidateId: parallel['candidateId'],
    expectedSource: 'commit-parallel',
    expectedTarget: before.head
  };
  const early = await api(page, fixture, merge);
  expect(early.status).toBe(409);
  expect(early.body['error']).toBe('approval');
  // 第二名审核者在两个阶段都被指定：他的批准只计入一个阶段（被指定的阶段里最靠前的两人会签），两人会签由两名不同的审核者凑齐；
  // 指定复核仍差 1 人——一人不能独自满足两个阶段，合并照样被拒
  await checkUpdates(second);
  await openPr(second, 'parallel · 待审核');
  await second.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(second.getByText('两人会签：已满足（已有 2 人）', { exact: true })).toBeVisible();
  await expect(second.getByText('指定复核：已有 0 人，还差 1 人', { exact: true })).toBeVisible();
  await expect.poll(() => approvalsBy(fixture.secondReviewer.id)).toBe(1);
  const refused = await api(page, fixture, merge);
  expect(refused.status).toBe(409);
  expect(refused.body['error']).toBe('approval');
  await act(page, fixture, {
    type: 'member',
    userId: fixture.reviewer.id,
    permissions: [],
    active: false,
    expectedGeneration: generation++
  });
  // 撤权事务里广播撤权事件，被撤权方的页面收到即锁定并离开工作台（D-25：显示无权访问页），同步组随之消失；尚未锁定时再手动检查更新。
  // 账号保持登录：顶栏账号菜单还在
  await expect(async () => {
    if (await syncGroup(other).isVisible()) await runSyncCheck(other);
    await expect(other.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'no-access', { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  // 无权访问页原地替换内容区、地址不变（D-25），布局的读屏标题仍是当前菜单名：断言变更请求的内容不在了
  await expect(other.locator('.collaboration').getByRole('heading', { name: '变更请求', exact: true })).toHaveCount(0);
  await expect(other.getByTestId('pr-preview')).toHaveCount(0);
  await expect(other.getByRole('button', { name: fixture.name, exact: true })).toHaveCount(0);
  await expect(accountMenu(other)).toContainText(fixture.reviewer.email);
  // 被撤成员的令牌仍在本机，但只读投影按成员资格裁决：什么也读不到
  expect(await rest(other, fixture, `admin_workspaces?${scope(fixture)}&select=*`)).toEqual({ status: 200, body: [] });
  await context.close();
  await secondContext.close();
});

/** 经命令建一个待审核的变更请求：分支、一个新增分类的版本（平台交换记录）、送审（主干还是空的，头就是根；ADMIN-US-262）。 */
async function preparePr(page: Page, fixture: Fixture, id: string) {
  const { head } = await state(page, fixture);
  await act(page, fixture, { type: 'task', id, name: id, expectedHead: head });
  const changes = diffRecords(
    {},
    { [`category-${id}`]: { entity: 'AssetCategory', fields: { name: id } } },
    () => 'assets'
  );
  await act(page, fixture, {
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [exchangeCommit(`commit-${id}`, head, fixture.admin.id, id, changes)]
  });
  await act(page, fixture, {
    type: 'submit',
    id,
    taskId: id,
    title: id,
    description: '',
    expectedSource: `commit-${id}`
  });
}

test('Broadcast 驱动刷新：他人的变更请求、成员、讨论与通知不点刷新即出现（ADMIN-US-219）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await openView(page, '变更请求');
  await expect(page.locator('.collaboration').getByRole('heading', { name: '变更请求', exact: true })).toBeVisible();
  // 页面打开之后才经命令入口建出的 PR：失效通知（prs 类别）到达即重读团队页
  await preparePr(page, fixture, 'live');
  await expect(prShown(page, 'live', '待审核')).toBeVisible();
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  // 成员变化（members 类别）：管理者的成员列表出现新成员
  await openView(page, '成员与权限');
  await expect(
    page.locator('section').filter({ has: page.getByRole('heading', { name: '成员与权限', exact: true }) })
  ).toContainText(fixture.reviewer.email);
  await openPr(page, 'live · 待审核');
  await act(other, fixture, {
    type: 'thread',
    id: 'live-thread',
    prId: 'live',
    candidateId: null,
    recordId: null,
    field: null,
    body: '广播推来的评论',
    required: false,
    mentions: []
  });
  // 讨论（details 类别，点到这个 PR）只重读打开着的 PR 详情；作者订阅了 PR，通知（点名本人）同时到达：通知页签出现未读数
  await expect(page.getByText('广播推来的评论', { exact: true })).toBeVisible();
  await openView(page, '通知');
  await expect(page.getByRole('heading', { name: '通知（1 条未读）', exact: true })).toBeVisible();
  await context.close();
});

test('Presence 显示在线成员与查看位置，离开后消失，不写数据库（ADMIN-US-219）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await preparePr(page, fixture, 'seen');
  const before = (await state(page, fixture)).audit.length;
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  await expect(page.getByTestId('admin-header').getByTestId('presence')).toHaveCount(1);
  await expect(presence(page)).toContainText(fixture.reviewer.email);
  await openPr(other, 'seen · 待审核');
  // 在线成员面板里，这个成员的那一项显示他正在查看的 PR（显示 PR 标题）
  await expect(presenceOf(page, fixture.reviewer.id)).toContainText('正在查看变更请求：seen');
  // 在线状态只在 Realtime 里：没有命令、没有审计、没有任何表的写入（审计里只多了接受邀请一条）
  expect((await state(page, fixture)).audit.length).toBe(before + 1);
  await context.close();
  await expect(presence(page)).not.toContainText(fixture.reviewer.email, { timeout: 20000 });
});

test('撤权：被撤成员立即从在线列表消失并锁定，令牌刷新与重新加入时频道被 Realtime 拒绝（ADMIN-US-219）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  // 在线成员在变更请求页的页头里（D-28：实体页上方没有页头）
  await openView(page, '变更请求');
  await expect(presence(page)).toContainText(fixture.reviewer.email);
  // 测试进程里同一账号的另一个会话，直接在真栈上订阅团队的私有频道
  const { otp } = (await (
    await request.get(`${fixtures}/__otp?email=${encodeURIComponent(fixture.reviewer.email)}`)
  ).json()) as { otp: string };
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const signedIn = await client.auth.verifyOtp({ email: fixture.reviewer.email, token: otp, type: 'email' });
  expect(signedIn.error).toBeNull();
  const subscribedToken = signedIn.data.session!.access_token;
  const topic = `rx:team:${fixture.teamId}`;
  const statuses: string[] = [];
  client
    .channel(topic, { config: { private: true } })
    .subscribe((status, error) => statuses.push(`${status}:${error?.message ?? ''}`));
  try {
    await expect.poll(() => statuses.join('|'), { timeout: 20000 }).toContain('SUBSCRIBED:');
    await act(page, fixture, {
      type: 'member',
      userId: fixture.reviewer.id,
      permissions: [],
      active: false,
      expectedGeneration: 1
    });
    // 撤权事件：管理者的在线列表立即移除该成员；被撤成员的页面不点刷新即锁定并离开工作台、显示无权访问页并说明，账号保持登录
    await expect(presence(page)).not.toContainText(fixture.reviewer.email);
    await expect(other.getByText('你已不是工作台的成员，工作台里的修改已锁定', { exact: true })).toBeVisible();
    await expect(other.getByTestId('space-unavailable')).toHaveAttribute('data-reason', 'no-access');
    await expect(accountMenu(other)).toContainText(fixture.reviewer.email);
    // 令牌刷新：Realtime 按 realtime.messages 的 RLS 重新鉴权，频道被服务端关闭。
    // GoTrue 的访问令牌按秒记 iat、不带 jti：与上一枚同一秒内刷新拿到的是逐字节相同的令牌，supabase-js 与 realtime-js
    // 都当作令牌没变、不推给 Realtime，频道也就不重新鉴权。所以等过上一枚的签发秒再刷新，并确认换到了新令牌
    const issuedAt = (JSON.parse(Buffer.from(subscribedToken.split('.')[1], 'base64url').toString()) as { iat: number })
      .iat;
    await new Promise(resolve => setTimeout(resolve, Math.max(0, (issuedAt + 1) * 1000 - Date.now())));
    const refreshed = await client.auth.refreshSession();
    expect(refreshed.error).toBeNull();
    expect(refreshed.data.session!.access_token).not.toBe(subscribedToken);
    await expect.poll(() => statuses.join('|'), { timeout: 20000 }).toMatch(/(^|\|)(CLOSED|CHANNEL_ERROR):/);
    // 重新加入：被拒
    const rejoined: string[] = [];
    client
      .channel(topic, { config: { private: true } })
      .subscribe((status, error) => rejoined.push(`${status}:${error?.message ?? ''}`));
    await expect.poll(() => rejoined.join('|'), { timeout: 30000 }).toMatch(/CHANNEL_ERROR:.*permissions/);
    expect(rejoined.some(status => status.startsWith('SUBSCRIBED'))).toBe(false);
  } finally {
    await client.removeAllChannels();
    await context.close();
  }
});

test('Realtime 断开期间页面照常可用，恢复后按修订号补齐变化（ADMIN-US-219 AC#7）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  // 只验证断线与重连触发的补齐，避免周期核对在断线期间先读到新评论。
  await page.addInitScript(key => {
    Reflect.set(globalThis, key, { 'workspace-revision-poll-ms': 600_000 });
  }, testPointsKey);
  // 经 Playwright 转发 Realtime 的 WebSocket：断开时关掉现有连接，恢复之前的重连一律立刻关闭
  let blocked = false;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/realtime\/v1\/websocket/, ws => {
    if (blocked) {
      void ws.close();
      return;
    }
    ws.connectToServer();
    sockets.push(ws);
  });
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await preparePr(page, fixture, 'gap');
  await openPr(page, 'gap · 待审核');
  const context = await browser.newContext({ baseURL });
  const other = await context.newPage();
  await login(other, fixture.reviewer);
  await accept(other, fixture, baseURL);
  await expect(page.locator(`[data-author-id="${fixture.reviewer.id}"]`)).toHaveCount(0);
  // 先等接受邀请的通知处理完（成员列表出现受邀者），之后工作区行的读取只会来自掉线补齐
  await openView(page, '成员与权限');
  await expect(
    page.locator('section').filter({ has: page.getByRole('heading', { name: '成员与权限', exact: true }) })
  ).toContainText(fixture.reviewer.email);
  // 菜单打开的是变更请求列表（地址 /pulls），再打开这条变更请求（/pull/:id）
  await openView(page, '变更请求');
  await openPr(page, 'gap · 待审核');
  // 断开：掉线时页面按修订号补齐一次（读一次工作区行），等这次读取结束再让别人发评论
  const caughtUp = page.waitForResponse(response => response.url().includes('/rest/v1/admin_workspaces'));
  blocked = true;
  for (const socket of sockets.splice(0)) await socket.close();
  await expect(page.getByText('实时连接暂不可用，可点「拉取」查看最新状态', { exact: true })).toBeVisible();
  await caughtUp;
  await act(other, fixture, {
    type: 'thread',
    id: 'gap-thread',
    prId: 'gap',
    candidateId: null,
    recordId: null,
    field: null,
    body: '断线期间的评论',
    required: false,
    mentions: []
  });
  // 断线期间没有通知可收：页面停在断开前的版本，界面照常可用（切到版本页签再切回对话不报错）
  const missed = page.getByText('断线期间的评论', { exact: true });
  await openPrTab(page, 'commits');
  await openPrTab(page, 'conversation');
  await expect(missed).toHaveCount(0);
  blocked = false;
  // 频道重连成功后按修订号补齐：工作区行的修订号比手里的新，整页重读，漏掉的评论出现，不需要手动刷新
  await expect(missed).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('实时连接暂不可用，可点「拉取」查看最新状态', { exact: true })).toHaveCount(0);
  await context.close();
});

test('跨设备续作：第二台设备取回同一分支，版本 ID、父链与作者与服务端一致，之后的版本接在原版本之后（ADMIN-US-221 AC#1）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '续作任务');
  await createRecord(page, '资产分类', { 分类名: '设备甲录入' });
  await pushBranch(page);
  const synced = await state(page, fixture);
  const task = synced.tasks.find(item => item.name === '续作任务')!;
  expect(await commitOf(page, fixture, task.head)).toEqual({
    parentIds: [synced.root],
    kind: 'normal',
    authorId: fixture.admin.id
  });

  const otherContext = await anotherDevice(browser, page, baseURL);
  const other = await otherContext.newPage();
  await other.goto('/');
  await enterWorkbench(other);
  await openBranch(other, '续作任务');
  await expect(branchChip(other)).toContainText('分支：续作任务', firstOpenOnNewDevice);
  // 导入的就是服务端那个提交：工作树干净、没有待推送的修改，没有记成拉取者的新提交；提交 ID、父链与作者经下发接口核对，
  // 续作推送的版本以它为父（服务端核对父链），所以本机导入的提交 ID 与服务端一致
  await expectUnpushed(other, 0);
  await expect(syncGroup(other).getByTestId('sync-pushable-count')).toHaveCount(0);
  await expectList(other, '资产分类', 'name', ['设备甲录入']);
  // 经下发接口核对：服务端这个任务的交换记录就是本机历史里的那一个
  const download = await rpc(other, fixture, 'admin_commit_exchange', {
    p_team_id: fixture.teamId,
    p_app_id: fixture.appId,
    p_ref: `tasks/${task.id}`,
    p_known: [synced.root],
    p_limit: 100
  });
  expect(download.status, JSON.stringify(download.body)).toBe(200);
  const exchange = download.body as { head: string; commits: CommitExchangeRecordJson[] };
  expect(exchange.commits.map(commit => [commit.commitId, commit.parentIds, commit.authorId])).toEqual([
    [task.head, [synced.root], fixture.admin.id]
  ]);

  await editRecord(other, '资产分类', ['name', '设备甲录入'], { 分类名: ['设备甲录入', '设备乙续作'] });
  const pushedHead = await pushBranch(other);
  const continued = (await state(page, fixture)).tasks.find(item => item.id === task.id)!;
  expect(continued.head).not.toBe(task.head);
  expect(pushedHead).toBe(continued.head);
  expect(await commitOf(page, fixture, continued.head)).toEqual({
    parentIds: [task.head],
    kind: 'normal',
    authorId: fixture.admin.id
  });
  await otherContext.close();
});

test('放弃修改：列表与表单立即回到分支上次存成的版本，不残留已放弃的编辑（ADMIN-US-221 AC#3）', async ({
  page,
  request
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  await createTask(page, '放弃修改');
  await createRecord(page, '资产分类', { 分类名: '已提交的分类' });
  await pushBranch(page);
  await editRecord(page, '资产分类', ['name', '已提交的分类'], { 分类名: ['已提交的分类', '放弃前的改名'] });
  await createRecord(page, '资产分类', { 分类名: '放弃前的新分类' });
  await expectList(page, '资产分类', 'name', ['放弃前的改名', '放弃前的新分类']);
  await expectUnpushed(page, 2);
  // 入口在「我的修改」页（ADMIN-US-231 AC#8 接替上下文区里的入口）
  await openView(page, '我的修改');
  await page.getByTestId('my-changes-discard').click();
  await page.getByTestId('my-changes-discard-dialog').getByTestId('my-changes-discard-confirm').click();
  await expect(page.getByText('已放弃修改，分支回到上一个版本', { exact: true })).toBeVisible();
  // 不刷新、不重开任务：回到实体页，列表与表单立即读到任务头的数据
  await expectList(page, '资产分类', 'name', ['已提交的分类']);
  expect(await recordValue(page, '资产分类', ['name', '已提交的分类'], '分类名')).toBe('已提交的分类');
  await expectUnpushed(page, 0);
  await page.reload();
  await enterWorkbench(page);
  await openBranch(page, '放弃修改');
  await expectList(page, '资产分类', 'name', ['已提交的分类']);
  await expectUnpushed(page, 0);
});

test('恢复历史版本：形成分支上的修改，推送、审批后合并，主干只前进、历史保留（ADMIN-US-221 AC#5、ADMIN-US-213）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  // 先免审批合出两个共享版本，再恢复成第一个版本的数据并走审批
  await act(page, fixture, { type: 'policy', stages: [], expectedVersion: 1 });
  /** 在当前分支上推送并一键合并到主干（无需审核、管理员有合并权，ADMIN-US-262 步骤四）：变更请求列表里多出这一条已合并的。 */
  const syncAndMerge = async (title: string) => {
    await pushBranch(page);
    await mergeToMain(page);
    await openView(page, '变更请求');
    // 成功的拉取结果提示浮在顶栏下方、暂时盖住列表右侧的状态切换，几秒后自动收起：放宽点击超时等它收起
    await page.locator('[data-testid="pulls-state"][data-state="closed"]').click({ timeout: 30_000 });
    await expect(prShown(page, title, '已合并')).toBeVisible();
  };
  await createTask(page, '第一版');
  await createRecord(page, '资产分类', { 分类名: '第一版名称' });
  await syncAndMerge('第一版');
  const first = (await state(page, fixture)).head;
  // 第一版已合并进云端主干：新分支建在本机主干头，先拉取主干（ADMIN-US-230）
  await pullBranch(page);
  await createTask(page, '第二版');
  await editRecord(page, '资产分类', ['name', '第一版名称'], { 分类名: ['第一版名称', '第二版名称'] });
  await syncAndMerge('第二版');
  const second = await state(page, fixture);
  await act(page, fixture, {
    type: 'policy',
    stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
    expectedVersion: 2
  });
  // 从历史恢复会在最新的主干上新建分支：先把第二次合并的主干版本拉取到本机（D-26 先拉取）
  await pullBranch(page);
  // 历史页里第一次合并的那个版本（此设备已有，2026-12-11 起经地址选中）：从它创建恢复草稿
  await openView(page, '历史');
  const version = await openVersionByAddress(page, first);
  await version.getByTestId('history-restore').click();
  await page.getByTestId('history-restore-confirm').getByTestId('history-restore-accept').click();
  await expect(branchChip(page)).toContainText('分支：恢复到 合并：第一版');
  await expectList(page, '资产分类', 'name', ['第一版名称']);
  await expectUnpushed(page, 1);
  await expect(page.getByText('修改来自历史版本的恢复，推送后形成新的版本', { exact: true })).toBeVisible();
  // 恢复只改了任务的工作树：共享头没动
  expect((await state(page, fixture)).head).toBe(second.head);
  await pushBranch(page);
  const restoreTask = (await state(page, fixture)).tasks.find(task => task.name.startsWith('恢复到 合并：第一版'))!;
  expect(await commitOf(page, fixture, restoreTask.head)).toEqual({
    parentIds: [second.head],
    kind: 'normal',
    authorId: fixture.admin.id
  });
  await createPr(page);
  await expect(prShown(page, /^恢复到 合并：第一版/, '待审核')).toBeVisible();
  // 送审时服务端已生成合并预览（ADMIN-US-262 步骤一），不再手动生成
  await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
  await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
  // 还没有批准：合并入口停用、保留焦点并写明原因（ADMIN-US-263 AC#2），不再点了才由服务端拒绝
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('pr-merge')).toHaveAttribute('data-disabled-reason', 'approval');
  await expect(page.getByTestId('pr-merge-reason')).toHaveText('缺少当前合并预览的有效批准');
  const reviewContext = await browser.newContext({ baseURL });
  const reviewer = await reviewContext.newPage();
  await login(reviewer, fixture.reviewer);
  await accept(reviewer, fixture, baseURL);
  await openPr(reviewer, /^恢复到 合并：第一版.* · 待审核$/);
  await reviewer.getByRole('button', { name: '批准当前合并预览', exact: true }).click();
  await expect(reviewer.getByText('审核：已满足（已有 1 人）', { exact: true })).toBeVisible();
  await checkUpdates(page);
  await page.getByTestId('pr-merge').click();
  await expect(prShown(page, /^恢复到 合并：第一版/, '已合并')).toBeVisible();
  const merged = await state(page, fixture);
  const main = await mainRecords(page, fixture, fixture);
  expect(main).toContain('第一版名称');
  expect(main).not.toContain('第二版名称');
  // 共享头只前进：新的合并版本唯一的父是上一个主干头（压缩合并，ADMIN-US-275），两个旧版本的合并都还在历史里
  expect((await commitOf(page, fixture, merged.head)).parentIds).toEqual([second.head]);
  const history = await rpc(page, fixture, 'admin_commit_exchange', {
    p_team_id: fixture.teamId,
    p_app_id: fixture.appId,
    p_ref: 'shared',
    p_known: [],
    p_limit: 100
  });
  const ids = (history.body as { commits: CommitExchangeRecordJson[] }).commits.map(commit => commit.commitId);
  expect(ids).toEqual(expect.arrayContaining([first, second.head, merged.head]));
  await reviewContext.close();
});

/** 是不是平台的团队函数（`rx_team_*`，记成 `rpc/<函数>`）。 */
const isTeamFunction = (call: string) => /^(?:rpc\/)?rx_team_/.test(call);
/**
 * 记下页面打到这个 Supabase 项目上 AiaoRx 接口的请求（`/rest/v1/rpc/rx_*` 与 `/rest/v1/rx_*`，记成 `rpc/<函数>` 或表名），
 * 以及 Realtime 上 AiaoRx 变更频道（`rx:` 开头的主题）的订阅帧。协作自己的频道（ADMIN-US-290 阶段 E1 起是平台的团队频道，`rx:team:`
 * 开头）不算在内；平台的团队函数（`rx_team_*`：阶段 M 起成员页与落地卡片发的成员与邀请 RPC，阶段 E2 起版本下发与版本历史的读取，
 * 都不是团队库的连接）同样不算在内。
 */
function rxTraffic(page: Page, fixture: Fixture) {
  const origin = new URL(fixture.supabaseUrl).origin;
  const calls: string[] = [];
  const joins: string[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    const match = url.origin === origin ? /^\/rest\/v1\/((?:rpc\/)?rx_\w+)/.exec(url.pathname) : null;
    if (match?.[1] && !isTeamFunction(match[1])) calls.push(match[1]);
  });
  page.on('websocket', socket =>
    socket.on('framesent', frame => {
      const text = typeof frame.payload === 'string' ? frame.payload : frame.payload.toString();
      if (text.includes('phx_join') && text.includes('realtime:rx:') && !text.includes('realtime:rx:team:'))
        joins.push(text);
    })
  );
  return { calls: () => [...calls], joins: () => [...joins] };
}
/** 实体列表顶部「写入口全关」的原因（授权快照还没取到时）。 */
const writeBlocked = (page: Page) => editor(page).getByTestId('entity-write-blocked');
/** 实体列表的「+ 新增」入口。 */
const addButton = (page: Page) => editor(page).getByRole('button', { name: '+ 新增', exact: true });

test('空间库经标准适配器读授权快照：编辑者照常写入、连接只调授权函数；分支打开期间降为只读，不刷新页面即收起写入口、留在这条分支（ADMIN-US-224 AC#1、AC#2、AC#6，降权一半按 ADMIN-US-233 AC#1）', async ({
  page,
  request,
  browser,
  baseURL
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  await login(page, fixture.admin);
  await enterWorkbench(page);
  const context = await browser.newContext({ baseURL });
  const member = await context.newPage();
  const traffic = rxTraffic(member, fixture);
  await login(member, fixture.reviewer);
  await accept(member, fixture, baseURL);
  await act(page, fixture, {
    type: 'member',
    userId: fixture.reviewer.id,
    permissions: ['read', 'edit'],
    active: true,
    expectedGeneration: 1
  });
  await checkUpdates(member);
  await createTask(member, '成员的任务');
  await expect(editor(member)).toBeVisible();
  // AC#1：有 edit 时新增、编辑与删除入口都在，写入进入任务工作树
  await expect(writeBlocked(member)).toHaveCount(0);
  await createRecord(member, '资产分类', { 分类名: '成员录入' });
  await expectUnpushed(member, 1);
  const row = await rowOf(member, '资产分类', 'name', '成员录入');
  expect((await listRecords(member, ['name', '_readonly']))?.[row - 1]).toEqual({
    name: '成员录入',
    _readonly: undefined
  });
  await actionIcon(member, 'delete-action', row);
  // AC#6：连接团队库只调授权函数：没有日志表自检、分区查询与直写入口，也不订阅 AiaoRx 的变更频道
  const granted = traffic.calls();
  expect(granted.length).toBeGreaterThan(0);
  expect(new Set(granted)).toEqual(new Set(['rpc/rx_caller_grants']));
  expect(traffic.joins()).toEqual([]);
  // ADMIN-US-281 AC#7：安装集里有平台的日志同步 SQL（日志表与直写函数都在），工作台副本的实体仍只存本地：上面记下的请求只有授权函数，
  // 没有变更频道订阅、没有日志表自检，也不调用 rx_mutations（改写了 ADMIN-US-224 AC#6 的「这些对象根本不存在」）
  // AC#2：降为只读。成员变化的失效通知到达，重读授权快照：不刷新页面，写入口一并消失；降权但仍有查看权时留在工作台与这条分支，
  // 不再锁定（ADMIN-US-233 AC#1 修订了「随后按现有规则锁定」那半句）
  await act(page, fixture, {
    type: 'member',
    userId: fixture.reviewer.id,
    permissions: ['read'],
    active: true,
    expectedGeneration: 2
  });
  // 只读成员仍可浏览实体页（ADMIN-US-238），写入口一并消失
  await expect(member.getByRole('button', { name: '+ 新增', exact: true })).toHaveCount(0);
  await expect(branchChip(member)).toContainText('分支：成员的任务');
  await expect(member.getByText('分支编辑权限已撤销', { exact: true })).toHaveCount(0);
  expect(traffic.calls().length).toBeGreaterThan(granted.length);
  expect(new Set(traffic.calls())).toEqual(new Set(['rpc/rx_caller_grants']));
  await context.close();
});

test('授权快照还没取到时写入口全关、联网取到即放开；断网冷启动沿用上次在线取到的快照（ADMIN-US-224 AC#3、AC#4）', async ({
  page,
  request
}) => {
  const fixture = (await (await request.get(`${fixtures}/__fixture`)).json()) as Fixture;
  // 授权来源连不上（请求发不出去）：登录后直接进入工作台并开库（ADMIN-US-237，D-25），所以在登录之前挡下。页面由离线外壳的
  // Service Worker 控制，它不接手的请求回落到网络，Playwright 的 route 拦不到这种回落；改在浏览器的网络层（渲染进程发请求之前）
  // 挡下授权函数这一个地址。这个会话只在打开团队库的这一段挂着：它的网络代理还在时，离线刷新之后页面读到的 navigator.onLine 不再是离线
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setBlockedURLs', {
    urls: [new URL('/rest/v1/rpc/rx_caller_grants', fixture.supabaseUrl).href]
  });
  await login(page, fixture.admin);
  await enterWorkbench(page);
  // 站点根落到概览（ADMIN-US-247 AC#10）：经侧栏进入第一个实体页
  await openView(page, '分支');
  await expect(editor(page)).toBeVisible();
  await expect(writeBlocked(page)).toHaveText('还没取到授权：暂时不能新增、编辑或删除');
  await expect(addButton(page)).toHaveCount(0);
  await cdp.detach();
  // AC#3：从没取到过快照就离线冷启动，离线进入此设备载入过的空间，写入口照样全关，原因是授权未知
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
  await page.context().setOffline(true);
  await page.reload();
  await expect(writeBlocked(page)).toHaveText('还没取到授权：暂时不能新增、编辑或删除');
  await expect(addButton(page)).toHaveCount(0);
  // 联网：会话重新确认身份、补齐空间状态时团队库先连上授权来源取到快照，不刷新页面写入口即放开
  await page.context().setOffline(false);
  await expect(writeBlocked(page)).toHaveCount(0);
  await expect(addButton(page)).toBeVisible();
  await createTask(page, '授权已知');
  await createRecord(page, '资产分类', { 分类名: '取到授权之后' });
  // AC#4：断网冷启动沿用上次在线取到的快照，回到库里当前的分支，显隐与断网前一致，照样能写
  await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
  await page.context().setOffline(true);
  await page.reload();
  await expectList(page, '资产分类', 'name', ['取到授权之后']);
  await expect(writeBlocked(page)).toHaveCount(0);
  await expect(addButton(page)).toBeVisible();
  await createRecord(page, '资产分类', { 分类名: '离线录入' });
  await expectList(page, '资产分类', 'name', ['取到授权之后', '离线录入']);
  await page.context().setOffline(false);
});
