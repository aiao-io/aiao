import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Records } from '../../../../../packages/rx-collaboration/src/model.js';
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
  openPrTab,
  openView,
  rows,
  scope,
  state,
  syncGroup,
  t,
  tPattern
} from '../support/index.js';

/**
 * 预览待刷新、打开即重算与三类通知（ADMIN-US-262 步骤三）的三端用例：三个 Playwright 项目跑同一份文件，中文与英文各一遍
 * （`@bilingual`，AC#9；界面文案经 `t()` 取，用户数据照旧写中文）。列表与变更请求页上的
 * 「预览待刷新」是 `preview-stale`（`data-place` 为 `list` 或 `page`），刷新按钮是 `preview-refresh`，预览待刷新时写明的下一步是
 * `preview-refresh-note`（`data-reason`）；批准与合并停用时原因写在 `pr-approve-reason`、`pr-merge-reason`；通知行带
 * `data-notice-kind`。变更请求经命令入口建出（与界面上的送审同一条命令），界面只验呈现与打开即重算。
 */

/** 一个账号的页面与用户标识。 */
interface Side {
  page: Page;
  id: string;
}
/** 经命令入口送审的一条变更请求：标识、标题、送审时的合并预览、分支头与那一刻的主干头。 */
interface Request {
  id: string;
  title: string;
  candidateId: string;
  source: string;
  target: string;
}

/** 预览待刷新的标记：列表里的（`list`）或变更请求页上的（`page`）。 */
const staleMarker = (page: Page, prId: string, place: 'list' | 'page') =>
  page.locator(`[data-testid="preview-stale"][data-pr-id="${prId}"][data-place="${place}"]`);
/** 预览待刷新时写明的下一步。 */
const refreshNote = (page: Page) => page.getByTestId('preview-refresh-note');
/** 合并条件清单上合并预览一项里的那一行（`pr-preview-summary`）：「合并预览 … · 主干保护修订号 N · 当前版本」。 */
const currentPreview = (page: Page) =>
  page.getByText(
    tPattern('合并预览 {v0} · 主干保护修订号 {v1} · {v2}', { v0: '.+', v1: '\\d+' }, { v2: t('当前版本') })
  );
/**
 * 打开即重算之后等新预览出现：打开、读详情、本机预判、发 `candidate`（服务端重算合并预览）、重读团队页与详情、读新预览的内容是一串
 * 先后进行的请求，整轮负载下每个要 1～2 秒，超过默认的 5 秒（页面一直写着「正在刷新合并预览…」）。
 */
const recomputed = { timeout: 20_000 };
/** 审核区里一个审批阶段的进度（ADMIN-US-263）：整句经词条表翻译，阶段名是工作台的配置（初始化的「审核」），原样显示。 */
const progress = (approved: number, done: boolean) =>
  done ?
    t('{v0}：已满足（已有 {v1} 人）', { v0: '审核', v1: approved })
  : t('{v0}：已有 {v1} 人，还差 {v2} 人', { v0: '审核', v1: approved, v2: 1 - approved });
/** 合并条件清单上冲突与检查两项（ADMIN-US-263）：没有时为已满足，有时写明处数与项数。 */
const issueCounts = (page: Page, conflicts: number, checks: number) =>
  page
    .getByTestId('merge-checklist')
    .filter({ has: page.locator(`#merge-condition-conflicts[data-state="${conflicts ? 'unmet' : 'met'}"]`) })
    .filter({ has: page.locator(`#merge-condition-checks[data-state="${checks ? 'unmet' : 'met'}"]`) })
    .filter({ hasText: conflicts ? t('还有 {v0} 处未解决的冲突', { v0: conflicts }) : t('没有未解决的冲突') })
    .filter({ hasText: checks ? t('{v0} 项检查未通过', { v0: checks }) : t('检查全部通过') });
/** 变更请求列表与页面上「标题 · 待审核」那一项。 */
const reviewing = (title: string) => `${title} · ${t('待审核')}`;
/** 合并预览有冲突时页面写明的出路（`preview-outlet`）。 */
const conflictOutlet = (count: number) =>
  t('合并预览有 {v0} 处冲突：由分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式', {
    v0: count
  });
/** 一条资产分类（共同起点里没有它时是新增）。 */
const category = (id: string, name: string, description?: string): Records => ({
  [id]: { entity: 'AssetCategory', fields: description === undefined ? { name } : { name, description } }
});

/** 经命令入口推送到云端、还没送审的一条分支：标识（也用作变更请求标识）、标题与分支头。 */
interface Branch {
  id: string;
  title: string;
  source: string;
}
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
/** 送审一条已推送的分支（一步完成，服务端在同一事务里生成合并预览）；结果另带合并预览的冲突数与检查数。 */
async function submit(side: Side, fixture: RoleFixture, branch: Branch) {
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
  const request: Request = { ...branch, candidateId: String(result['candidateId']), target: head };
  return { ...request, conflictCount: Number(result['conflictCount']), checkCount: Number(result['checkCount']) };
}
/** 在此刻的主干上建分支、推送一个版本再送审。 */
async function submitted(side: Side, fixture: RoleFixture, title: string, before: Records, after: Records) {
  return submit(side, fixture, await pushed(side, fixture, title, before, after));
}
/** 针对 `request` 记下的合并预览的批准；`expectedRevision` 是审核者在这条变更请求上的结论修订号。 */
const approval = (request: Request, expectedRevision = 0) => ({
  type: 'review',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  decision: 'approve',
  reason: '',
  expectedRevision
});
/** 针对 `request` 记下的合并预览的合并。 */
const merging = (request: Request) => ({
  type: 'merge',
  prId: request.id,
  candidateId: request.candidateId,
  expectedSource: request.source,
  expectedTarget: request.target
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
  await act(reviewer.page, fixture.workbench, approval(request));
  await act(merger.page, fixture.workbench, merging(request));
  return request;
}
/** 一条变更请求的全部合并预览（生成顺序）与它此刻的状态、当前预览，经只读投影读出。 */
async function previewsOf(page: Page, fixture: RoleFixture, prId: string) {
  const where = `${scope(fixture.workbench)}`;
  const candidates = await rows<{ id: string; actor_id: string }>(
    page,
    fixture,
    `admin_candidates?${where}&pr_id=eq.${prId}&select=id,actor_id&order=seq`
  );
  const [pr] = await rows<{ status: string; candidate_id: string | null }>(
    page,
    fixture,
    `admin_prs?${where}&id=eq.${prId}&select=status,candidate_id`
  );
  return { candidates, status: pr.status, current: pr.candidate_id };
}
/** 同步组上待拉取的主干版本数（↓N，团队页读到的主干头决定）；没有时为 0。 */
async function pullableOf(page: Page): Promise<number> {
  const count = syncGroup(page).getByTestId('sync-pullable-count');
  return (await count.count()) ? Number(await count.textContent()) : 0;
}
/** 本人的通知（经只读投影，只读得到自己的），按写入顺序。 */
const noticesOf = (page: Page, fixture: RoleFixture) =>
  rows<{ kind: string; pr_id: string | null }>(
    page,
    fixture,
    `admin_notifications?${scope(fixture.workbench)}&select=kind,pr_id&order=seq`
  );

test(
  '主干无冲突前进之后（AC#6）：停在页面上的合并者与列表都标出预览待刷新，合并停用并写明原因，针对旧预览直接发送的批准与合并被拒；只读成员打开不重算、写明等谁打开；审核者打开即重算，新预览的生成者是审核者并留 1 条审计，此前的批准不计入；审核者与合并者同时打开只产生 1 份新预览、都不报错',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer, merger, viewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const jia: Side = { page, id: editor.id };
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const viewerSide = await accountContext(browser, baseURL, viewer);
    const yi: Side = { page: reviewerSide.page, id: reviewer.id };
    const bing: Side = { page: mergerSide.page, id: merger.id };
    // 甲的变更请求审核中，合并预览是当前的，乙已批准；丙停在这条变更请求上
    const request = await submitted(jia, fixture, '甲的调价', {}, category(randomUUID(), '甲的分类'));
    await act(yi.page, space, approval(request));
    await openPr(bing.page, reviewing(request.title));
    await expect(currentPreview(bing.page)).toBeVisible();
    // 另一条变更请求先合并，主干前进；与甲的分支没有同字段冲突
    await enterWorkbench(yi.page);
    const reviewerPending = await pullableOf(yi.page);
    await land(bing, yi, fixture, '丙的调价', {}, category(randomUUID(), '丙的分类'));
    // 停在页面上的丙不刷新即看到预览待刷新，合并入口停用并写明原因；停留期间不自动重算，给出「刷新合并预览」。D-33 起详情页上
    // 没有列表：列表上的标记在下面只读成员打开之前的列表页上看
    await expect(staleMarker(bing.page, request.id, 'page')).toHaveText(t('预览待刷新'), { timeout: 20_000 });
    await expect(bing.page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
    await expect(bing.page.getByTestId('pr-merge-reason')).toHaveText(t('合并预览待刷新，刷新之后才能批准与合并'));
    await expect(bing.page.getByTestId('preview-refresh')).toBeVisible();
    // 针对旧预览直接发送的批准与合并都被拒，当前预览不变
    const lateApproval = await api(yi.page, space, approval(request, 1));
    expect([lateApproval.status, lateApproval.body['error']]).toEqual([409, 'stale']);
    const lateMerge = await api(bing.page, space, merging(request));
    expect([lateMerge.status, lateMerge.body['error']]).toEqual([409, 'stale']);
    expect((await previewsOf(page, fixture, request.id)).current).toBe(request.candidateId);
    // 只读成员先看列表：这一条标出预览待刷新；打开不触发重算，写明等待分支所有者、审核者或有合并权的成员打开
    await enterWorkbench(viewerSide.page);
    await openView(viewerSide.page, '变更请求');
    await expect(staleMarker(viewerSide.page, request.id, 'list')).toHaveText(t('预览待刷新'), { timeout: 20_000 });
    await openPr(viewerSide.page, reviewing(request.title));
    await expect(staleMarker(viewerSide.page, request.id, 'page')).toBeVisible();
    await expect(refreshNote(viewerSide.page)).toHaveText(
      t('等待分支所有者、审核者或有合并权的成员打开这条变更请求，合并预览随之刷新')
    );
    await expect(viewerSide.page.getByTestId('preview-refresh')).toHaveCount(0);
    expect((await previewsOf(page, fixture, request.id)).candidates).toHaveLength(1);
    // 审核者乙打开即重算：新预览的生成者是乙并留 1 条审计，变更请求仍是审核中；乙此前的批准不计入，要重新批准。
    // 乙的团队页先读到主干前进（↓N 加一）再打开：打开即重算按打开那一刻读到的现值判定
    await expect(syncGroup(yi.page).getByTestId('sync-pullable-count')).toHaveText(String(reviewerPending + 1), {
      timeout: 20_000
    });
    await openPr(yi.page, reviewing(request.title));
    await expect(currentPreview(yi.page)).toBeVisible(recomputed);
    await expect(yi.page.getByText(progress(0, false), { exact: true })).toBeVisible();
    await expect(yi.page.getByTestId('pr-approve')).not.toHaveAttribute('aria-disabled', 'true');
    const refreshed = await previewsOf(page, fixture, request.id);
    expect(refreshed.status).toBe('review');
    expect(refreshed.candidates).toHaveLength(2);
    expect(refreshed.candidates[1]).toEqual({ id: refreshed.current, actor_id: reviewer.id });
    const audit = (await state(page, fixture, space)).audit.filter(
      event => event.action === 'candidate' && event.details['prId'] === request.id
    );
    expect(audit.map(event => event.actorId)).toEqual([reviewer.id]);
    // 主干再前进一次：乙与丙离开之后同时打开，只产生 1 份新预览，两边都不报错、看到同一份
    await openView(yi.page, '通知');
    await openView(bing.page, '通知');
    const pending = await Promise.all([yi, bing].map(side => pullableOf(side.page)));
    await land(bing, yi, fixture, '丙的第二次调价', {}, category(randomUUID(), '丙的第二个分类'));
    // 两边的团队页都读到这次主干前进（↓N 加一）之后再同时打开：打开即重算按打开那一刻读到的现值判定，读到之前打开不会重算
    for (const [index, side] of [yi, bing].entries())
      await expect(syncGroup(side.page).getByTestId('sync-pullable-count')).toHaveText(String(pending[index] + 1), {
        timeout: 20_000
      });
    await Promise.all([openPr(yi.page, reviewing(request.title)), openPr(bing.page, reviewing(request.title))]);
    for (const side of [yi, bing]) {
      await expect(currentPreview(side.page)).toBeVisible(recomputed);
      // 先到的一方生成新预览；后到的一方被拒之后重读，或没有发（只有审核权、本机预判还没读完）而等实时送来新预览：放宽到与上面相同的时间
      await expect(staleMarker(side.page, request.id, 'page')).toHaveCount(0, { timeout: 20_000 });
      await expect(side.page.getByTestId('notice-details')).toHaveCount(0);
      await expect(side.page.getByText(t('版本已变化，请刷新后重试'), { exact: true })).toHaveCount(0);
    }
    const once = await previewsOf(page, fixture, request.id);
    expect(once.candidates).toHaveLength(3);
    // 当前合并预览的内容在改动页签（D-33）
    for (const side of [yi, bing]) {
      await openPrTab(side.page, 'files');
      await expect(side.page.locator(`[data-candidate="${once.current}"]`)).toBeVisible();
    }
    for (const context of [reviewerSide, mergerSide, viewerSide]) await context.context.close();
  }
);

test(
  '主干前进后与分支有同字段冲突（AC#3、AC#6）：审核者打开不产生新预览，写明有冲突、等待分支所有者处理；审核者绕过界面带冲突选择、或在预览已是当前时发出的重算都被拒，当前预览不变；分支所有者打开生成一份带冲突的预览，页面写明更新分支的出路，检查页签用记录显示名与字段标签写明冲突在哪，批准停用并写明原因',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer, merger } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const jia: Side = { page, id: editor.id };
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const yi: Side = { page: reviewerSide.page, id: reviewer.id };
    const bing: Side = { page: mergerSide.page, id: merger.id };
    // 共同起点：主干上一条带说明的分类
    const recordId = randomUUID();
    const name = `冲突基线-${recordId.slice(0, 8)}`;
    const base = category(recordId, name, '原说明');
    await land(bing, yi, fixture, '登记基线', {}, base);
    // 甲改说明并送审、乙批准；随后丙把同一条的说明改成别的值并先合并
    const request = await submitted(jia, fixture, '甲改说明', base, category(recordId, name, '甲的说明'));
    await act(yi.page, space, approval(request));
    await land(bing, yi, fixture, '丙改说明', base, category(recordId, name, '丙的说明'));
    // 审核者乙打开：本机预判有冲突，不发重算；写明有冲突、等待分支所有者处理
    await openPr(yi.page, reviewing(request.title));
    await expect(staleMarker(yi.page, request.id, 'page')).toBeVisible();
    await expect(refreshNote(yi.page)).toHaveText(t('主干的新版本与这条分支有冲突，等待分支所有者处理'));
    await expect(yi.page.getByTestId('pr-approve-reason')).toHaveText(t('合并预览待刷新，刷新之后才能批准与合并'));
    expect(await previewsOf(page, fixture, request.id)).toMatchObject({
      current: request.candidateId,
      candidates: [{ id: request.candidateId }]
    });
    // 乙绕过界面带冲突选择发重算：被拒（只有审核权不能带冲突选择）
    const revision = async () => (await state(page, fixture, space)).prs.find(item => item.id === request.id)!.revision;
    const chosen = await api(yi.page, space, {
      type: 'candidate',
      prId: request.id,
      expectedRevision: await revision(),
      resolutions: [{ key: `${recordId}/description`, choice: 'source' }]
    });
    expect([chosen.status, chosen.body['error']]).toEqual([403, 'forbidden']);
    // 分支所有者甲打开即重算：生成一份带冲突的预览，生成者是甲，页面写明更新分支的出路
    await openPr(jia.page, reviewing(request.title));
    await expect(issueCounts(jia.page, 1, 0)).toBeVisible(recomputed);
    await expect(jia.page.getByTestId('preview-outlet')).toHaveText(conflictOutlet(1));
    const owned = await previewsOf(page, fixture, request.id);
    expect(owned.candidates).toHaveLength(2);
    expect(owned.candidates[1]).toEqual({ id: owned.current, actor_id: editor.id });
    // 预览已是当前的时乙再绕过界面发重算：被拒，当前预览不变
    const early = await api(yi.page, space, {
      type: 'candidate',
      prId: request.id,
      expectedRevision: await revision(),
      resolutions: []
    });
    expect([early.status, early.body['error']]).toEqual([409, 'state']);
    expect((await previewsOf(page, fixture, request.id)).current).toBe(owned.current);
    // 乙的页面随之换成这份带冲突的预览：批准停用并写明原因；清单的冲突一项用记录显示名与字段标签写明冲突在哪与出路
    await expect(yi.page.getByTestId('pr-approve-reason')).toHaveText(t('还有未解决的冲突'), { timeout: 20_000 });
    const issue = yi.page.locator('[data-testid="preview-issue"][data-issue="conflict"]');
    await expect(issue).toContainText(t('冲突：{v0}', { v0: `${name} · ${t('说明')}` }));
    await expect(issue).toContainText(
      t('出路：{v0}', {
        v0: t('分支所有者更新分支，或由分支所有者、有合并权的成员在「改动」里逐项选择处理方式')
      })
    );
    for (const context of [reviewerSide, mergerSide]) await context.context.close();
  }
);

test(
  '三类通知（AC#1、AC#4、AC#5）：送审后审核者不刷新即收到 1 条被请求审核、点开直达这条变更请求，送审人自己没有；乙批准之后甲再次推送，乙收到有新版本、不再收到被请求审核；无需审核时请求合并，有合并权的成员收到被请求合并，请求人自己没有',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const jia: Side = { page, id: editor.id };
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const yi: Side = { page: reviewerSide.page, id: reviewer.id };
    await enterWorkbench(yi.page);
    await openView(yi.page, '通知');
    // 甲送审：乙不刷新即收到 1 条被请求审核，甲自己没有
    const created = category(randomUUID(), '要审核的分类');
    const request = await submitted(jia, fixture, '要审核的调价', {}, created);
    const requested = yi.page.locator('[data-notice-kind="review-requested"]');
    await expect(requested).toHaveCount(1, { timeout: 20_000 });
    await expect(requested).toContainText(request.title);
    await expect(requested).toContainText(t('请你审核这条变更请求'));
    expect(await noticesOf(jia.page, fixture)).toEqual([]);
    // 点开直达这条变更请求
    await requested.click();
    await expect(yi.page).toHaveURL(new RegExp(`/pull/${request.id}$`));
    await expect(currentPreview(yi.page)).toBeVisible();
    // 乙批准，甲再次推送：乙收到有新版本，不再收到被请求审核；甲自己没有
    await act(yi.page, space, approval(request));
    const [id] = Object.keys(created);
    const next = `commit-${randomUUID()}`;
    await act(jia.page, space, {
      type: 'upload',
      register: null,
      taskId: request.id,
      expectedHead: request.source,
      commits: [
        exchangeCommit(
          next,
          request.source,
          jia.id,
          '再推送一版',
          diffRecords(created, category(id, '要审核的分类', '补上说明'), () => 'assets')
        )
      ]
    });
    await openView(yi.page, '通知');
    await expect(yi.page.locator('[data-notice-kind="new-version"]')).toHaveCount(1, { timeout: 20_000 });
    await expect(yi.page.locator('[data-notice-kind="new-version"]')).toContainText(
      t('你批准或退回修改过的变更请求有了新版本')
    );
    expect((await noticesOf(yi.page, fixture)).filter(notice => notice.pr_id === request.id)).toEqual([
      { kind: 'review-requested', pr_id: request.id },
      { kind: 'new-version', pr_id: request.id }
    ]);
    expect((await noticesOf(jia.page, fixture)).filter(notice => notice.kind !== 'change-request')).toEqual([]);
    await reviewerSide.context.close();

    // 无需审核：请求合并，有合并权的成员（合并者与管理员）各收到 1 条被请求合并，请求人自己没有，审核者也没有
    const none = await roleFixture(page.request, 0, 'none');
    const editorSide = await accountContext(browser, baseURL, none.accounts.editor);
    const mergerSide = await accountContext(browser, baseURL, none.accounts.merger);
    const reviewerNone = await accountContext(browser, baseURL, none.accounts.reviewer);
    const asking = await submitted(
      { page: editorSide.page, id: none.accounts.editor.id },
      none,
      '请求合并的调价',
      {},
      category(randomUUID(), '请求合并的分类')
    );
    await enterWorkbench(mergerSide.page);
    await openView(mergerSide.page, '通知');
    const mergeRequested = mergerSide.page.locator('[data-notice-kind="merge-requested"]');
    await expect(mergeRequested).toHaveCount(1, { timeout: 20_000 });
    await expect(mergeRequested).toContainText(t('请你合并这条变更请求'));
    expect(await noticesOf(mergerSide.page, none)).toEqual([{ kind: 'merge-requested', pr_id: asking.id }]);
    expect(await noticesOf(editorSide.page, none)).toEqual([]);
    expect(await noticesOf(reviewerNone.page, none)).toEqual([]);
    for (const context of [editorSide, mergerSide, reviewerNone]) await context.context.close();
  }
);

test(
  '有同字段冲突与检查不通过的两条照样送审（AC#3）：两条都进入审核中、可以讨论；页面用记录显示名与字段标签写明哪处冲突、哪项检查不通过与各自的出路，批准与合并停用并写明原因；绕过界面直接发送的批准与合并都被拒，主干不变',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.slow();
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    const { editor, reviewer, merger } = fixture.accounts;
    await login(page, editor);
    await enterWorkbench(page);
    const jia: Side = { page, id: editor.id };
    const reviewerSide = await accountContext(browser, baseURL, reviewer);
    const mergerSide = await accountContext(browser, baseURL, merger);
    const yi: Side = { page: reviewerSide.page, id: reviewer.id };
    const bing: Side = { page: mergerSide.page, id: merger.id };
    // 主干上一条带说明的分类
    const recordId = randomUUID();
    const name = `检查基线-${recordId.slice(0, 8)}`;
    const base = category(recordId, name, '原说明');
    await land(bing, yi, fixture, '登记基线', {}, base);
    // 一条分支改说明，之后主干把同一字段改成别的值：送审时与主干有 1 处同字段冲突
    const edited = await pushed(jia, fixture, '改说明的分支', base, category(recordId, name, '甲的说明'));
    await land(bing, yi, fixture, '主干改说明', base, category(recordId, name, '丙的说明'));
    // 另一条分支新增一条同名的分类：并进主干之后名称不再唯一，1 项检查不通过
    const duplicate = await pushed(jia, fixture, '同名分类的分支', {}, category(randomUUID(), name));
    const conflicted = await submit(jia, fixture, edited);
    const failing = await submit(jia, fixture, duplicate);
    expect([conflicted.conflictCount, conflicted.checkCount]).toEqual([1, 0]);
    expect([failing.conflictCount, failing.checkCount]).toEqual([0, 1]);
    for (const request of [conflicted, failing])
      expect((await previewsOf(page, fixture, request.id)).status, request.title).toBe('review');
    // 审核者乙打开有冲突的那一条：写明冲突与出路，批准停用并写明原因；可以讨论
    await openPr(yi.page, reviewing(conflicted.title));
    await expect(issueCounts(yi.page, 1, 0)).toBeVisible();
    await expect(yi.page.locator('[data-testid="preview-outlet"][data-issue="conflict"]')).toHaveText(
      conflictOutlet(1)
    );
    await expect(yi.page.getByTestId('pr-approve')).toHaveAttribute('aria-disabled', 'true');
    await expect(yi.page.getByTestId('pr-approve-reason')).toHaveText(t('还有未解决的冲突'));
    await expect(yi.page.locator('[data-testid="preview-issue"][data-issue="conflict"]')).toContainText(
      t('冲突：{v0}', { v0: `${name} · ${t('说明')}` })
    );
    await expect(yi.page.getByTestId('pr-comment')).toBeVisible();
    // 合并者丙打开检查不通过的那一条：写明哪项检查不通过与出路，合并停用并写明原因
    await openPr(bing.page, reviewing(failing.title));
    await expect(issueCounts(bing.page, 0, 1)).toBeVisible();
    await expect(bing.page.locator('[data-testid="preview-outlet"][data-issue="check"]')).toHaveText(
      t('合并预览有 {v0} 项检查不通过：由分支所有者到实体页修改、推送后重新生成合并预览', { v0: 1 })
    );
    await expect(bing.page.getByTestId('pr-merge')).toHaveAttribute('aria-disabled', 'true');
    await expect(bing.page.getByTestId('pr-merge-reason')).toHaveText(t('最终结果检查未通过'));
    const check = bing.page.locator('[data-testid="preview-issue"][data-issue="check"]').first();
    await expect(check).toContainText(
      t('检查不通过：{v0}：{v1}', { v0: `${name} · ${t('名称')}`, v1: t('名称必须唯一') })
    );
    await expect(check).toContainText(t('出路：{v0}', { v0: t('分支所有者到实体页修改、推送后重新生成合并预览') }));
    // 绕过界面直接发送的批准与合并都被拒，主干不变
    const head = (await state(page, fixture, space)).head;
    const refused = async (side: Side, command: Record<string, unknown>, error: string) => {
      const response = await api(side.page, space, command);
      expect([response.status, response.body['error']], JSON.stringify(response.body)).toEqual([409, error]);
    };
    await refused(yi, approval(conflicted), 'conflict');
    await refused(yi, approval(failing), 'checks');
    await refused(bing, merging(conflicted), 'conflict');
    await refused(bing, merging(failing), 'checks');
    expect((await state(page, fixture, space)).head).toBe(head);
    for (const context of [reviewerSide, mergerSide]) await context.context.close();
  }
);
