import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  anotherDevice,
  api,
  bilingual,
  branchChip,
  closeBranchMenu,
  createPr,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  expectList,
  expectMergedArchived,
  expectUnpushed,
  field,
  fillField,
  insertCategory,
  listRecords,
  login,
  mergedElsewhere,
  mergeToMain,
  openBranch,
  openBranchMenu,
  openPr,
  openView,
  pullBranch,
  pushBranch,
  pushedElsewhere,
  pushRound,
  renameCategory,
  secondTab,
  state,
  syncGroup,
  t,
  tPattern
} from '../support/index.js';

/**
 * 合并之后的本机落地（ADMIN-US-235 步骤一，AC#1、AC#6、AC#10）：本人在这台设备上合并成功后，本机主干快进到这次合并（只到这次合并，
 * 之后别人的合并留给 ↓N），结果提示是同步组下方的 `merge-landing-result`（带 `data-main-head`，逐条列出一并落地的版本
 * `pull-version`），不计一轮、不进最近活动；来源分支正是当前分支、没有未推送修改时回到「主干」。三个 Playwright 项目跑同一份文件（AC#9）。
 */

const landing = (page: Page) => page.getByTestId('merge-landing-result');
const pullable = (page: Page) => syncGroup(page).getByTestId('sync-pullable-count');
const round = (page: Page) => syncGroup(page).getAttribute('data-sync-round');
/** 合并在一条命令里核对合并预览并写主干，再落地：整轮负载下放宽到与送审相同的时间。 */
const settled = { timeout: 80_000 };

/**
 * 在页面加载之前挂上 `pull-landing` 注入点（拉取与合并之后的落地共用：已切到主干镜像、尚未导入任何版本）：停住并在页面上记标记；
 * `release` 为 true 时用例经 `globalThis.__releaseLanding()` 放行，否则一直停着（模拟落地途中标签页被关掉）。
 */
async function holdLanding(page: Page, release: boolean) {
  await page.addInitScript(
    ({ key, release }) => {
      Object.assign(globalThis, {
        [key]: {
          'pull-landing': () =>
            new Promise<void>(resolve => {
              document.documentElement.dataset['testPoint'] = 'pull-landing';
              if (release) Object.assign(globalThis, { __releaseLanding: resolve });
            })
        }
      });
    },
    { key: testPointsKey, release }
  );
}

/** 同事（编辑者）绕过界面在此刻的主干上推送一条分支并请求合并（无需审核档的送审命令同样生成合并预览），交回变更请求的标题。 */
async function colleagueRequest(page: Page, fixture: RoleFixture, title: string) {
  const { taskId, source } = await pushedElsewhere(
    page,
    fixture,
    fixture.accounts.editor.id,
    title,
    insertCategory(title)
  );
  await act(page, fixture.workbench, {
    type: 'submit',
    id: randomUUID(),
    taskId,
    title,
    description: '',
    expectedSource: source
  });
  return title;
}

test(
  '合并同事的变更请求：不再点拉取，本机主干停在这次合并，一并落地之前没拉取的 2 个版本；回执之后、落地之前别人的合并不落地，↓N 为 1；轮次与最近活动不变；另一个标签页数据与计数相同、只落地一次（AC#1）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { merger, editor, admin } = fixture.accounts;
    await login(page, merger);
    await holdLanding(page, true);
    await page.reload();
    await enterWorkbench(page);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    // 他人先后合并 2 个版本（我没拉取），同事在最新的主干上请求合并
    const adminSide = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '他人一', insertCategory('他人一'));
    await mergedElsewhere(adminSide.page, fixture, admin.id, '他人二', insertCategory('他人二'));
    const colleague = await accountContext(browser, baseURL, editor);
    const title = await colleagueRequest(colleague.page, fixture, '同事的修改');
    await colleague.context.close();
    await expect(pullable(page)).toHaveText('2', { timeout: 30_000 });
    const before = await state(page, fixture, space);
    const tab = await secondTab(page);
    await expect(pullable(tab)).toHaveText('2', { timeout: 30_000 });
    // 另一个标签页要进完工作台（定完位置、芯片出现）、两页都没有遮罩之后才合并：↓N 在它定位置之前就显示了，它进入时的独占段若与
    // 合并撞上，合并按钮在遮罩下点不到；与落地撞上，落地拿不到独占段、按 AC#6 留给 ↓N（不是这条用例要验的）
    await expect(branchChip(tab)).toHaveAttribute('data-branch-state', 'trunk', { timeout: 30_000 });
    await expect(tab.getByTestId('space-gate')).toHaveCount(0, settled);
    await expect(page.getByTestId('space-gate')).toHaveCount(0, settled);
    await openView(page, '我的修改');
    const activity = await page.getByTestId('my-changes-activity-row').count();
    const rounds = await round(page);
    // 合并：回执返回之后，落地停在注入点上；其间另一位合并人又合并一条
    await openPr(page, `${title} · ${t('待审核')}`);
    const merge = page.getByTestId('pr-merge');
    await expect(merge).toBeEnabled(settled);
    await merge.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-test-point', 'pull-landing', settled);
    const merged = (await state(page, fixture, space)).head;
    expect(merged).not.toBe(before.head);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '之后的', insertCategory('之后的'));
    await page.evaluate(() => (globalThis as unknown as { __releaseLanding: () => void }).__releaseLanding());
    // 结果提示：写明已合并，逐条列出一并落地的 2 个版本（合并：〈标题〉、合并人），没有英文的版本说明
    const notice = landing(page);
    await expect(notice).toHaveAttribute('data-main-head', merged, settled);
    await expect(notice).toContainText(
      t('已合并到主干，本机已在这次合并上；一并落地了之前没拉取的 {v0} 个主干版本', { v0: 2 })
    );
    const rows = notice.getByTestId('pull-version');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText(t('合并：{v0}', { v0: '他人二' }));
    await expect(rows.nth(1)).toContainText(t('合并：{v0}', { v0: '他人一' }));
    await expect(rows.nth(0)).toContainText(t('{v0}：{v1}', { v0: t('合并人'), v1: admin.email }));
    // 原始提交说明「Merge 〈标题〉」不能漏出来；按单词边界匹配，英文词条「Merged」不算（字符串写法会被规整掉末尾空格，英文下就会误判）
    await expect(notice).not.toContainText(/\bMerge\b/);
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    // 之后的那次合并没有落地：↓N 为 1；轮次不变
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    expect(await round(page)).toBe(rounds);
    await expectList(page, '资产分类', 'name', ['他人一', '他人二', '同事的修改']);
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-activity-row')).toHaveCount(activity);
    // 另一个标签页：遮罩结束后同样的数据与计数
    await expect(tab.getByTestId('space-gate')).toHaveCount(0, settled);
    await expectList(tab, '资产分类', 'name', ['他人一', '他人二', '同事的修改']);
    await expect(pullable(tab)).toHaveText('1', { timeout: 30_000 });
    await expect(landing(tab)).toHaveCount(0);
    // 合并只生效一次
    const after = await state(page, fixture, space);
    expect(after.prs.filter(pr => pr.title === title)).toHaveLength(1);
    await adminSide.context.close();
  }
);

test(
  '落地途中标签页被关掉：合并只生效一次，重新打开应用不再自动落地，↓N 包含这次合并；点拉取（计一轮，结果提示是拉取摘要）后数据与本机主干同正常落地（AC#6）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { merger, editor } = fixture.accounts;
    await login(page, merger);
    const colleague = await accountContext(browser, baseURL, editor);
    const title = await colleagueRequest(colleague.page, fixture, '同事的修改');
    await colleague.context.close();
    const held = await secondTab(page, '/');
    await holdLanding(held, false);
    await held.reload();
    await enterWorkbench(held);
    await openPr(held, `${title} · ${t('待审核')}`);
    await held.getByTestId('pr-merge').click();
    await expect(held.locator('html')).toHaveAttribute('data-test-point', 'pull-landing', settled);
    const merged = (await state(held, fixture, space)).head;
    await held.close();
    await page.goto('/');
    await enterWorkbench(page);
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    await expect(landing(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', []);
    const rounds = Number(await round(page));
    await pullBranch(page);
    expect(Number(await round(page))).toBe(rounds + 1);
    await expect(page.getByTestId('sync-result').getByTestId('pull-version')).toHaveAttribute(
      'data-version-id',
      merged
    );
    await expectList(page, '资产分类', 'name', ['同事的修改']);
    const after = await state(page, fixture, space);
    expect(after.head).toBe(merged);
    expect(after.prs.filter(pr => pr.title === title)).toHaveLength(1);
  }
);

test(
  '来源分支是我当前所在的分支：一键合并到主干之后不再点拉取，回到「主干」，本机主干停在这次合并并列出一并落地的 1 个版本；分支为已合并、在分支菜单的「已合并」分组里只读列出；不起遮罩，需要处理里没有它（AC#10）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { merger, admin } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价的修改' });
    await pushBranch(page);
    const adminSide = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '他人的', insertCategory('他人的'));
    await adminSide.context.close();
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    const rounds = await round(page);
    await mergeToMain(page);
    const merged = (await state(page, fixture, space)).head;
    const notice = landing(page);
    await expect(notice).toHaveAttribute('data-main-head', merged);
    await expect(notice.getByTestId('pull-version')).toHaveCount(1);
    await expect(notice.getByTestId('pull-version')).toContainText(t('合并：{v0}', { v0: '他人的' }));
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(pullable(page)).toHaveCount(0);
    expect(await round(page)).toBe(rounds);
    await expectList(page, '资产分类', 'name', ['他人的', '调价的修改']);
    await expect(page.getByTestId('space-gate')).toHaveCount(0);
    await expectMergedArchived(page, '调价');
    await openView(page, '我的修改');
    await expect(page.getByTestId('attention-item')).toHaveCount(0);
  }
);

test(
  '作者停在已被别人合并的分支上、没有未推送修改：不刷新即起一次遮罩写明已合并、拉取后回到主干，遮罩下列表数据不变，芯片标为已合并、↓N 加一；点遮罩上的「拉取」回到主干、看到合并后的数据（含合并时选定的冲突结果），分支在「已合并」分组里只读列出；刷新之后不再起遮罩（AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const { editor, admin } = fixture.accounts;
    // 主干上有一条「办公用品」；我在分支上把它改名，管理员随后在主干上把同一字段改成别的，合并人合并时选我的取值
    const shared = randomUUID();
    const adminSide = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '办公用品', insertCategory('办公用品', shared));
    await login(page, editor);
    await enterWorkbench(page);
    await pullBranch(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价的修改' });
    await editRecord(page, '资产分类', ['name', '办公用品'], { 分类名: ['办公用品', '编辑者改的'] });
    await pushBranch(page);
    await createPr(page);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '改名', renameCategory(shared, '办公用品', '管理员改的'));
    await adminSide.context.close();
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    await expectList(page, '资产分类', 'name', ['编辑者改的', '调价的修改']);
    // 合并人在另一台设备上合并它（绕过界面，同合并按钮的命令），同字段的冲突选来源一侧（我的取值）
    await mergeRequest(page, browser, baseURL, fixture, '调价', [{ key: `${shared}/name`, choice: 'source' }]);
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await expect(gate).toContainText(t('分支「{v0}」已合并', { v0: '调价' }));
    await expect(gate).toContainText(t('拉取后回到主干，看到合并后的数据'));
    await expect(gate.getByTestId('merged-gate-continue')).toHaveText(t('继续编辑'));
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged');
    await expect(pullable(page)).toHaveText('2', { timeout: 30_000 });
    // 遮罩下列表数据不变
    await expect
      .poll(async () => ((await listRecords(page, ['name'])) ?? []).map(record => record['name']).sort())
      .toEqual(['编辑者改的', '调价的修改'].sort());
    await gate.getByTestId('merged-gate-pull').click();
    await expect(gate).toHaveCount(0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk', { timeout: 30_000 });
    await expect(pullable(page)).toHaveCount(0);
    // 合并后的数据：同字段的冲突是合并时选定的我的取值
    await expectList(page, '资产分类', 'name', ['编辑者改的', '调价的修改']);
    await expectMergedArchived(page, '调价');
    await page.reload();
    await enterWorkbench(page);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(gate).toHaveCount(0);
  }
);

/**
 * 合并人绕过界面合并作者这条分支的变更请求（同合并按钮的命令）：先按此刻的主干重新生成合并预览（之间主干可能已前进），再合并。
 */
async function mergeRequest(
  page: Page,
  browser: Browser,
  baseURL: string | undefined,
  fixture: RoleFixture,
  title: string,
  resolutions: readonly { key: string; choice: 'source' | 'target' }[] = []
) {
  const space = fixture.workbench;
  const before = await state(page, fixture, space);
  const pr = before.prs.find(item => item.title === title)!;
  const mergerSide = await accountContext(browser, baseURL, fixture.accounts.merger);
  const candidate = await act(mergerSide.page, space, {
    type: 'candidate',
    prId: pr.id,
    expectedRevision: pr.revision,
    resolutions
  });
  await act(mergerSide.page, space, {
    type: 'merge',
    prId: pr.id,
    candidateId: candidate['candidateId'],
    expectedSource: before.tasks.find(item => item.id === pr.taskId)!.head,
    expectedTarget: before.head
  });
  await mergerSide.context.close();
}

/** 「我的修改」页需要处理里已合并分支的那一条。 */
const mergedItem = (page: Page) =>
  page.getByTestId('my-changes').locator('[data-testid="attention-item"][data-kind="merged"]');

test(
  '已合并的分支上还有未推送的修改：遮罩与需要处理写明拉取时搬到一条新分支；点遮罩上的「拉取」后修改出现在以最新主干为起点的新分支上（仅在此设备、↑1），列表同时有合并后的数据；条目改写为去向，关闭后消失；原分支只读列在「已合并」里（AC#3、AC#8 的现有部分）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    await createRecord(page, '资产分类', { 分类名: '未推送的' });
    await expectUnpushed(page, 1);
    await mergeRequest(page, browser, baseURL, fixture, '调价');
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await expect(gate).toContainText(t('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支'));
    await gate.getByTestId('merged-gate-continue').click();
    await expect(gate).toHaveCount(0);
    // 推送停用并写明出路；需要处理里写明拉取时搬走；分支菜单是纯列表、不写说明（D-35）
    const push = syncGroup(page).getByTestId('sync-action');
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged');
    await expect((await openBranchMenu(page)).getByTestId('branch-context')).toHaveCount(0);
    await closeBranchMenu(page);
    await openView(page, '我的修改');
    await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'pending');
    await expect(mergedItem(page)).toContainText(
      t('这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支', { v0: 1 })
    );
    await expect(push).toHaveAttribute('data-action', 'pull');
    await pullBranch(page);
    const moved = t('{v0}（合并后的修改）', { v0: '调价' });
    await expect(branchChip(page)).toContainText(moved, { timeout: 30_000 });
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'local');
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['已推送的', '未推送的']);
    await openView(page, '我的修改');
    await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'moved');
    await expect(mergedItem(page)).toContainText(
      t('这条分支已合并，{v0} 项修改已搬到分支「{v1}」', { v0: 1, v1: moved })
    );
    await mergedItem(page).locator('[data-testid="attention-action"][data-action="dismiss"]').click();
    await expect(mergedItem(page)).toHaveCount(0);
    await expectMergedArchived(page, '调价');
  }
);

test(
  '搬不动（与主干新版本同字段不一致）：主干照常落地，修改不搬、不被覆盖，仍在原分支上；条目用记录显示名与字段标签写明哪一项不一致，动作为逐项选择后搬到新分支、导出与放弃；放弃先列出将丢失的修改并确认，取消时零变化，确认后条目消失、回到「主干」（AC#4）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const { editor, admin } = fixture.accounts;
    const shared = randomUUID();
    const adminSide = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '办公用品', insertCategory('办公用品', shared));
    await login(page, editor);
    await enterWorkbench(page);
    await pullBranch(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    // 我在分支上改了「办公用品」的分类名（未推送）；管理员在主干上把同一字段改成了别的
    await editRecord(page, '资产分类', ['name', '办公用品'], { 分类名: ['办公用品', '编辑者改的'] });
    await createRecord(page, '资产分类', { 分类名: '另一项修改' });
    await expectUnpushed(page, 2);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '改名', renameCategory(shared, '办公用品', '管理员改的'));
    await adminSide.context.close();
    await mergeRequest(page, browser, baseURL, fixture, '调价');
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await gate.getByTestId('merged-gate-pull').click();
    await expect(gate).toHaveCount(0);
    // 主干照常落地；2 项修改都不搬、不被覆盖，仍在原分支上
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged', { timeout: 30_000 });
    await expectUnpushed(page, 2);
    await expect(pullable(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', ['编辑者改的', '已推送的', '另一项修改']);
    // 推送入口保留但停用，读屏读出此分支已合并（AC#8）
    const push = syncGroup(page).getByTestId('sync-action');
    await expect(push).toHaveAttribute('data-action', 'push');
    await expect(push).toHaveAttribute('aria-disabled', 'true');
    await expect(push).toHaveAccessibleDescription(new RegExp(t('此分支已合并，不能再推送')));
    // 分支菜单是纯列表、不写说明（D-35）；选「主干」后列表是合并后的数据，修改仍在原分支上
    await expect((await openBranchMenu(page)).getByTestId('branch-behind')).toHaveCount(0);
    await (await openBranchMenu(page)).locator('[data-testid="branch-menu-item"][data-branch-state="trunk"]').click();
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expectList(page, '资产分类', 'name', ['管理员改的', '已推送的']);
    await openView(page, '我的修改');
    await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'blocked', { timeout: 30_000 });
    // 不一致的那一项夹在条目说明的句子中间（不锚定首尾）；字段标签是协作界面的标签：分类的名称由应用的协作标签给成「名称」
    // （实体表单里才是「分类名」）
    const inconsistent = tPattern('「{v0}」的「{v1}」与本机主干不一致', { v0: '.+' }, { v1: t('名称') });
    await expect(mergedItem(page)).toContainText(new RegExp(inconsistent.source.slice(1, -1)));
    const actions = mergedItem(page).locator('[data-testid="attention-action"]');
    // ADMIN-US-256 AC#7 给搬不动的条目加了「逐项选择后搬到新分支」，排在导出与放弃之前
    await expect(actions).toHaveCount(3);
    await expect(actions.nth(0)).toHaveAttribute('data-action', 'move-resolve');
    await expect(actions.nth(1)).toHaveAttribute('data-action', 'export');
    await actions.nth(2).click();
    const dialog = page.getByTestId('attention-discard-dialog');
    await expect(dialog.getByTestId('attention-discard-row')).toHaveCount(2);
    await dialog.getByTestId('attention-discard-cancel').click();
    await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'blocked');
    await actions.nth(2).click();
    await dialog.getByTestId('attention-discard-confirm').click();
    await expect(mergedItem(page)).toHaveCount(0, { timeout: 30_000 });
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expectList(page, '资产分类', 'name', ['管理员改的', '已推送的']);
  }
);

test(
  '作者的分支被合并时：芯片写明已合并与去向（D-35：菜单不写说明）、↓N 加一，照常收到一条通知；遮罩上点「继续编辑」撤遮罩、留在这条分支上（AC#2 其余部分）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价的修改' });
    await pushBranch(page);
    await createPr(page);
    await openView(page, '通知');
    const unread = (count: number) => page.getByRole('heading', { name: t('通知（{v0} 条未读）', { v0: count }) });
    await expect(unread(0)).toBeVisible();
    await mergeRequest(page, browser, baseURL, fixture, '调价');
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    await gate.getByTestId('merged-gate-continue').click();
    await expect(gate).toHaveCount(0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged');
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await expect((await openBranchMenu(page)).getByTestId('branch-context')).toHaveCount(0);
    await closeBranchMenu(page);
    // 没有未推送的修改：这次合并照常是一条未读通知
    await openView(page, '通知');
    await expect(unread(1)).toBeVisible({ timeout: 30_000 });
  }
);

test(
  '已合并的分支上还有未推送的修改：拉取之前推送入口被拉取占着、读屏读出此分支已合并；绕过界面向它上传新版本与重开变更请求都被服务端拒绝，云端的分支、变更请求与主干都不变，本机修改不受影响（AC#8）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    await createRecord(page, '资产分类', { 分类名: '未推送的' });
    await mergeRequest(page, browser, baseURL, fixture, '调价');
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await gate.getByTestId('merged-gate-continue').click();
    await expect((await openBranchMenu(page)).getByTestId('branch-context')).toHaveCount(0);
    await closeBranchMenu(page);
    const before = await state(page, fixture, space);
    const pr = before.prs.find(item => item.title === '调价')!;
    const branch = before.tasks.find(item => item.id === pr.taskId)!;
    // 拉取之前推送入口被拉取占着（D-26 先拉取；↓N 含这次合并），拉取之后修改搬走；搬不动时的停用见 AC#4 那条
    await expect(syncGroup(page).getByTestId('sync-action')).toHaveAttribute('data-action', 'pull');
    const upload = await api(page, space, {
      type: 'upload',
      register: null,
      taskId: branch.id,
      expectedHead: branch.head,
      commits: [
        exchangeCommit(randomUUID(), branch.head, fixture.accounts.editor.id, '绕过界面', insertCategory('绕过界面'))
      ]
    });
    expect(upload.status, JSON.stringify(upload.body)).toBe(409);
    expect(upload.body['error']).toBe('state');
    const reopen = await api(page, space, {
      type: 'pr_state',
      prId: pr.id,
      status: 'review',
      expectedRevision: pr.revision
    });
    expect(reopen.status, JSON.stringify(reopen.body)).toBe(409);
    expect(reopen.body['error']).toBe('state');
    const after = await state(page, fixture, space);
    expect(after.head).toBe(before.head);
    expect(after.tasks.find(item => item.id === branch.id)?.head).toBe(branch.head);
    expect(after.prs.find(item => item.id === pr.id)?.revision).toBe(pr.revision);
    expect(after.audit.length).toBe(before.audit.length);
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['已推送的', '未推送的']);
  }
);

test(
  '表单有未保存的输入时自己的分支被合并：页面不跳转、表单不关闭、输入保留；遮罩上的「拉取」停用并写明先保存或取消；点「继续编辑」后输入仍在，点拉取被拦下、焦点回到表单；保存成功计入 ↑N；刷新后不再起遮罩（AC#5）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    await openView(page, '分支');
    await entityTab(page, '资产分类');
    const editorRegion = page.getByTestId('space-entities');
    await editorRegion.getByRole('button', { name: t('+ 新增'), exact: true }).click();
    await fillField(page, '分类名', '还没保存');
    // 焦点留在表单里（填完之后 fillField 会移开焦点）：遮罩撤下之后焦点回到这里
    await field(page, '分类名').locator('input').focus();
    const here = page.url();
    await mergeRequest(page, browser, baseURL, fixture, '调价');
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await expect(gate).toContainText(t('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支'));
    const gatePull = gate.getByTestId('merged-gate-pull');
    await expect(gatePull).toHaveAttribute('aria-disabled', 'true');
    await expect(gatePull).toHaveAccessibleDescription(t('有未保存的输入：先保存或取消，再拉取'));
    expect(page.url()).toBe(here);
    await gate.getByTestId('merged-gate-continue').click();
    await expect(gate).toHaveCount(0);
    await expect(field(page, '分类名').locator('input')).toHaveValue('还没保存');
    // 表单是模态对话框：拉取被拦下——同步按钮在对话框之外、点不到，没有发起拉取，输入仍在、焦点留在表单里
    await expect(syncGroup(page).getByTestId('sync-action').click({ timeout: 1000 })).rejects.toThrow();
    await expect(field(page, '分类名').locator('input')).toHaveValue('还没保存');
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"], dialog')))
      .toBe(true);
    await page.getByRole('button', { name: t('保存'), exact: true }).click();
    await expectUnpushed(page, 1);
    await page.reload();
    await enterWorkbench(page);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged');
    await expect(gate).toHaveCount(0);
  }
);

test(
  '作者离线期间自己的分支被合并、又在这条分支上保存了 1 项修改：联网后不自动拉取，分支标为已合并、↓N 重算，需要处理写明拉取时搬走；点拉取后修改搬到一条以最新主干为起点的新分支，不丢（AC#7）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    // 我的另一台设备取回这条分支，也保存了 1 项修改（未推送）
    const other = await anotherDevice(browser, page, baseURL);
    const device = await other.newPage();
    await device.goto('/');
    await enterWorkbench(device);
    await openBranch(device, '调价');
    await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
    await expectUnpushed(device, 1);
    await openView(page, '分支');
    await entityTab(page, '资产分类');
    await page.context().setOffline(true);
    // 离线的是作者这一页：读工作台现状与合并都在另一个在线的上下文里
    const observer = await accountContext(browser, baseURL, fixture.accounts.viewer);
    await mergeRequest(observer.page, browser, baseURL, fixture, '调价');
    await observer.context.close();
    await createRecord(page, '资产分类', { 分类名: '离线时保存的' });
    await expectUnpushed(page, 1);
    await page.context().setOffline(false);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged', { timeout: 30_000 });
    // 联网后不自动拉取：遮罩同 AC#3 的拉取前，写明修改将在拉取时搬走；点「继续编辑」撤遮罩、留在这条分支上
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await expect(gate).toContainText(t('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支'));
    await gate.getByTestId('merged-gate-continue').click();
    await expect(gate).toHaveCount(0);
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    // 联网后重新打开应用：仍不自动拉取，分支标为已合并、↓N 重算，修改都在
    await page.reload();
    await enterWorkbench(page);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged', { timeout: 30_000 });
    await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['已推送的', '离线时保存的']);
    await openView(page, '我的修改');
    await expect(mergedItem(page)).toContainText(
      t('这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支', { v0: 1 })
    );
    await pullBranch(page);
    const moved = t('{v0}（合并后的修改）', { v0: '调价' });
    await expect(branchChip(page)).toContainText(moved, { timeout: 30_000 });
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['已推送的', '离线时保存的']);
    // 另一台设备上的未推送修改：由那台设备在它下一次拉取时同样搬到一条新分支，不丢
    const otherGate = device.getByTestId('space-gate');
    await expect(otherGate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await otherGate.getByTestId('merged-gate-pull').click();
    await expect(branchChip(device)).toContainText(moved, { timeout: 30_000 });
    await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'local');
    await expectUnpushed(device, 1);
    await expectList(device, '资产分类', 'name', ['已推送的', '另一台设备的']);
    await other.close();
  }
);

/** 通知面板标题里的未读数（ADMIN-US-265）。 */
const unreadHeading = (page: Page, count: number) =>
  page.getByRole('heading', { name: t('通知（{v0} 条未读）', { v0: count }) });

test('已合并的分支上有 2 项未推送修改（1 项已保存，1 项在上次未完成上传的版本里）：拉取前需要处理写明 2 项将搬走，通知未读数不含这次合并；拉取后 2 项出现在以最新主干为起点的新分支上（仅在此设备、↑2），「我的修改」页不再列出原分支未完成上传的版本、也没有它的结果不确定条目；关闭条目后未读数仍不含这次合并（AC#3）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '已推送的' });
  await pushBranch(page);
  await createPr(page);
  // 上次未完成上传的版本：存成了版本，上传没送到服务端
  await createRecord(page, '资产分类', { 分类名: '上传没完成的' });
  const commands = '**/collaboration-api/workspaces/*/*/commands';
  await page.route(commands, async route => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === 'upload') return route.abort('internetdisconnected');
    return route.fallback();
  });
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await page.unroute(commands);
  await createRecord(page, '资产分类', { 分类名: '已保存的' });
  await expectUnpushed(page, 2);
  await openView(page, '我的修改');
  await expect(page.getByTestId('my-changes-unfinished')).toBeVisible();
  await mergeRequest(page, browser, baseURL, fixture, '调价');
  const gate = page.getByTestId('space-gate');
  await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
  await expect(gate).toContainText(t('未推送的修改将在拉取时搬到一条以最新主干为起点的新分支'));
  await gate.getByTestId('merged-gate-continue').click();
  await expect(gate).toHaveCount(0);
  await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'pending');
  await expect(mergedItem(page)).toContainText(
    t('这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支', { v0: 2 })
  );
  // 同一事件只进一个入口：这次合并不计入通知的未读数
  await openView(page, '通知');
  await expect(unreadHeading(page, 0)).toBeVisible();
  await openView(page, '我的修改');
  await pullBranch(page);
  const moved = t('{v0}（合并后的修改）', { v0: '调价' });
  await expect(branchChip(page)).toContainText(moved, { timeout: 30_000 });
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'local');
  await expectUnpushed(page, 2);
  await expectList(page, '资产分类', 'name', ['已推送的', '上传没完成的', '已保存的']);
  await openView(page, '我的修改');
  await expect(page.getByTestId('my-changes-unfinished')).toHaveCount(0);
  await expect(page.locator('[data-testid="attention-item"][data-kind="uncertain"]')).toHaveCount(0);
  await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'moved');
  await expect(mergedItem(page)).toContainText(
    t('这条分支已合并，{v0} 项修改已搬到分支「{v1}」', { v0: 2, v1: moved })
  );
  await mergedItem(page).locator('[data-testid="attention-action"][data-action="dismiss"]').click();
  await expect(mergedItem(page)).toHaveCount(0);
  // 关闭之后这次合并的通知计为已读：未读数仍不含它
  await openView(page, '通知');
  await expect(unreadHeading(page, 0)).toBeVisible();
});

test('已合并的分支不是当前分支：拉取不切换分支，条目给出「搬到新分支」；执行后位置不变，2 项修改出现在以最新主干为起点的新分支上，条目写明去向并可查看（AC#3 另一场景）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '已推送的' });
  await pushBranch(page);
  await createPr(page);
  await createRecord(page, '资产分类', { 分类名: '未推送一' });
  await createRecord(page, '资产分类', { 分类名: '未推送二' });
  await expectUnpushed(page, 2);
  // 回到「主干」，原分支与修改原样保留
  await (await openBranchMenu(page)).locator('[data-testid="branch-menu-item"][data-branch-state="trunk"]').click();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await mergeRequest(page, browser, baseURL, fixture, '调价');
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await openView(page, '我的修改');
  await expect(mergedItem(page)).toContainText(
    t('这条分支已合并，{v0} 项修改将在拉取时搬到一条以最新主干为起点的新分支', { v0: 2 })
  );
  await pullBranch(page);
  // 拉取不切换分支：仍在「主干」，看到合并后的数据；条目仍给出「搬到新分支」
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await expectList(page, '资产分类', 'name', ['已推送的']);
  await openView(page, '我的修改');
  const move = mergedItem(page).locator('[data-testid="attention-action"][data-action="move"]');
  await expect(move).toBeVisible();
  await move.click();
  const moved = t('{v0}（合并后的修改）', { v0: '调价' });
  await expect(mergedItem(page)).toHaveAttribute('data-subkind', 'moved', { timeout: 30_000 });
  await expect(mergedItem(page)).toContainText(
    t('这条分支已合并，{v0} 项修改已搬到分支「{v1}」', { v0: 2, v1: moved })
  );
  // 执行后位置不变
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  // 可查看：切到搬到的分支，2 项修改都在，仅在此设备
  await mergedItem(page).locator('[data-testid="attention-action"][data-action="open-branch"]').click();
  await expect(branchChip(page)).toContainText(moved, { timeout: 30_000 });
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'local');
  await expectUnpushed(page, 2);
  await expectList(page, '资产分类', 'name', ['已推送的', '未推送一', '未推送二']);
});
