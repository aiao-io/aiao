import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { Stage } from '../../src/model.js';
import { roleFixture, type RoleFixture, type RoleSpace } from '../fixtures.js';
import {
  accountContext,
  act,
  bilingual,
  branchChip,
  branchMenuItem,
  checkUpdates,
  commandOf,
  commandRoute,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  expectForbidden,
  expectMergedArchived,
  expectUnpushed,
  insertCategory,
  isLiftedCommand,
  login,
  mergedElsewhere,
  openBranch,
  openVersionByAddress,
  openView,
  pagePlatform,
  parsed,
  platformCommand,
  prShown,
  pullBranch,
  pushBranch,
  pushedElsewhere,
  pushRound,
  renameCategory,
  rows,
  scope,
  spaceSnapshot,
  state,
  syncAction,
  syncGroup,
  t,
  tPattern
} from '../support/index.js';

/**
 * 一键合并到主干（ADMIN-US-262 步骤四，AC#10～AC#12）：主干保护为无需审核、调用者同时持有编辑与合并权时，分支菜单
 * （`branch-main-action`）里的主动作是「合并到主干」（`data-action="merge-to-main"`），对话框是送审对话框的合并模式
 * （`data-mode="merge-to-main"`），确认即发 `merge_branch`：一条命令建变更请求、生成合并预览、检查并合并。
 * 「我的修改」页不挂「合并到主干」（2026-12-08 用户拍板）与「查看变更请求」（2026-12-10 用户拍板：推送框简化），其余主动作（送审、请求合并）
 * 两处照旧同一个判定。
 * 合并之后的本机落地（本机主干快进、回到「主干」、逐条列出一并落地的版本）随 ADMIN-US-235，本步成功之后只重读；分支归档随 ADMIN-US-253。
 * 中文与英文各一遍（`@bilingual`，AC#9）：界面文案经 `t()` 取，用户数据（分类名、分支名、标题）照旧写中文。
 */
/** 一键合并被服务端拒绝时的提示：服务端的原因经词条表翻译。 */
const refusedText = (reason: string) => t('合并到主干没有完成：{v0}', { v0: t(reason) });
/** 一条停用原因的读法：原因与下一步连成一句（同主动作入口与「我的修改」页）。 */
const reasonText = (reason: string, next: string) => t('{v0}。{v1}', { v0: t(reason), v1: t(next) });

/** 分支菜单里的主动作（「合并到主干」只在分支菜单）。 */
const mainAction = (page: Page) => page.getByTestId('branch-main-action');
/** 「我的修改」页的主动作（不挂「合并到主干」与「查看变更请求」，其余照旧）。 */
const myAction = (page: Page) => page.getByTestId('my-changes-main-action');
/** 送审对话框（合并模式也是它）。 */
const submitDialog = (page: Page) => page.getByTestId('submit-dialog');
/** 一键合并在一条命令里生成合并预览并合并：整轮负载下会超过默认的 5 秒，等结果时放宽到与送审相同的时间。 */
const settled = { timeout: 80_000 };
/** 「我的修改」页需要处理里某一类的条目。 */
const attentionItem = (page: Page, kind: 'uncertain') =>
  page.getByTestId('my-changes').locator(`[data-testid="attention-item"][data-kind="${kind}"]`);
/** 需要审核：一个审核阶段，1 人，不指定审核人。 */
const reviewStage: Stage = { id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] };

/** 版本表的一行（只读投影 `admin_commits`）。 */
interface VersionRow {
  id: string;
  parent_ids: string[];
  kind: string;
  author_id: string | null;
  message: string;
  candidate_id: string | null;
}
/** 变更请求表的一行（只读投影 `admin_prs`）。 */
interface ChangeRequestRow {
  id: string;
  task_id: string;
  author_id: string;
  title: string;
  status: string;
  candidate_id: string | null;
}
const versions = (page: Page, fixture: RoleFixture) =>
  rows<VersionRow>(
    page,
    fixture,
    `admin_commits?${scope(fixture.workbench)}&select=id,parent_ids,kind,author_id,message,candidate_id`
  );
const changeRequests = (page: Page, fixture: RoleFixture) =>
  rows<ChangeRequestRow>(
    page,
    fixture,
    `admin_prs?${scope(fixture.workbench)}&select=id,task_id,author_id,title,status,candidate_id&order=seq`
  );

const insert = insertCategory;
const rename = renameCategory;
/** 以页面里的会话按给定的幂等键提交一条命令（同一幂等键重发用）：上移命令经平台入口（ADMIN-US-290 阶段 E2，D-49 第 3 项），其余发往协作命令入口。 */
async function sendWithKey(page: Page, space: RoleSpace, command: Record<string, unknown>, operationId: string) {
  if (isLiftedCommand(command)) return platformCommand(await pagePlatform(page), space, command, operationId);
  const response = await page.evaluate(
    async ({ space, command, operationId }) => {
      const key = Object.keys(localStorage).find(item => item.startsWith('admin-collaboration-auth:'));
      if (!key) throw new Error('Missing authenticated test session');
      const session = JSON.parse(localStorage.getItem(key)!) as { access_token: string };
      const response = await fetch(`/collaboration-api/workspaces/${space.teamId}/${space.appId}/commands`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...command, operationId })
      });
      return { status: response.status, text: await response.text() };
    },
    { space, command, operationId }
  );
  return parsed<Record<string, unknown>>(`命令 ${String(command['type'])}`, response);
}
/** 让一键合并的响应丢失：请求送到服务端、响应在路上断掉（连同自动重发共 `count` 次）；其余命令照常。 */
async function loseMergeReceipts(context: BrowserContext, count = 4) {
  const commands = commandRoute;
  let remaining = count;
  const handler = async (route: Route) => {
    const body = commandOf(route.request());
    if (route.request().method() !== 'POST' || body?.type !== 'merge_branch' || remaining <= 0) return route.fallback();
    remaining -= 1;
    await route.fetch();
    await route.abort('connectionreset');
    if (remaining === 0) await context.unroute(commands, handler);
  };
  await context.route(commands, handler);
}
/** 分支菜单里点主动作「合并到主干」（改档、改角色经实时送到之后主动作才变回来，放宽等待），等合并模式的对话框打开。 */
async function openMergeDialog(page: Page) {
  await branchChip(page).click();
  await expect(mainAction(page)).toHaveAttribute('data-action', 'merge-to-main', { timeout: 30_000 });
  await expect(mainAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  await mainAction(page).click();
  const dialog = submitDialog(page);
  await expect(dialog).toHaveAttribute('data-mode', 'merge-to-main');
  return dialog;
}

test(
  '合并到主干（AC#10）：有未推送的修改时分支菜单的「合并到主干」保留、停用并读出先推送、「我的修改」页不挂它；推送只到「调价」、成功不弹结果提示（静默成功），之后分支菜单的主动作是合并到主干、顶栏没有；对话框列出将进入主干的 2 条记录，写明不需要批准、合并后「调价」归档；确认后一条命令完成：云端主干多 1 个单父版本（合并人是我、历史写「合并：调价」），多 1 条已合并的变更请求（作者是我），审计写明策略修订号与合并人；「调价」为已合并、没有主动作，另一账号的 ↓N 加 1',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { admin, merger, viewer } = fixture.accounts;
    // 另一账号在线，停在主干
    const viewerSide = await accountContext(browser, baseURL, viewer);
    await enterWorkbench(viewerSide.page);
    const pullable = syncGroup(viewerSide.page).getByTestId('sync-pullable-count');
    await expect(pullable).toHaveCount(0);
    await login(page, merger);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价的起点' });
    await pushBranch(page);
    // 主干在「调价」的起点之后多了 1 个他人版本（管理员绕过界面一键合并），与「调价」没有同字段冲突
    const adminSide = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '他人的分类', insert('他人的分类'));
    await adminSide.context.close();
    await expect(pullable).toHaveText('1', { timeout: 30_000 });
    // 先拉取（D-26），再在「调价」上保存 1 项：分支菜单的「合并到主干」保留、停用并读出先推送
    await pullBranch(page);
    await createRecord(page, '资产分类', { 分类名: '调价后的分类' });
    await expectUnpushed(page, 1);
    // 分支菜单里的「合并到主干」保留、停用并读出先推送（「我的修改」页不挂「合并到主干」，2026-12-08 用户拍板）
    await branchChip(page).click();
    const branchMain = mainAction(page);
    await expect(branchMain).toHaveAttribute('data-action', 'merge-to-main');
    await expect(branchMain).toHaveAttribute('aria-disabled', 'true');
    await expect(branchMain).toHaveAttribute('data-disabled-reason', 'push-first');
    // 停用原因挂在 menuitem 的 title/aria-description 上（branch-chip 的 item()），读屏经它读出
    await expect(branchMain).toHaveAttribute(
      'aria-description',
      reasonText('还有未推送的修改', '先推送，再合并到主干')
    );
    await page.keyboard.press('Escape');
    // 「我的修改」页不挂「合并到主干」：同一判定下那里没有主动作按钮
    await openView(page, '我的修改');
    await expect(myAction(page)).toHaveCount(0);
    // 推送只到「调价」，主干不变，成功不弹结果提示（静默成功）
    const pushedHead = (await state(page, fixture, space)).head;
    const result = await pushRound(page);
    await expect(result).toHaveAttribute('data-kind', 'success');
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await expectUnpushed(page, 0);
    expect((await state(page, fixture, space)).head).toBe(pushedHead);
    // 推送之后分支菜单的主动作是合并到主干，顶栏没有这个按钮
    await expect(syncGroup(page).getByRole('button', { name: new RegExp(t('合并到主干')) })).toHaveCount(0);
    await branchChip(page).click();
    await expect(branchMain).toHaveAttribute('data-action', 'merge-to-main');
    await expect(branchMain).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    const before = await state(page, fixture, space);
    const requestsBefore = await changeRequests(page, fixture);
    // 对话框：将进入主干的 2 条记录，不需要批准，合并后「调价」归档；标题预填分支名
    const dialog = await openMergeDialog(page);
    await expect(dialog).toContainText(t('合并分支「{v0}」到主干', { v0: '调价' }));
    await expect(dialog).toContainText(t('将进入主干的 {v0} 条记录', { v0: 2 }));
    await expect(dialog.getByTestId('push-record-row')).toHaveCount(2);
    await expect(dialog).toContainText(t('不需要批准，确认即合并进主干'));
    await expect(dialog).toContainText(t('合并后分支「{v0}」归档', { v0: '调价' }));
    await expect(dialog.getByTestId('submit-dialog-title')).toHaveValue('调价');
    await expect(dialog.getByTestId('submit-dialog-confirm')).toHaveText(t('合并到主干'));
    await dialog.getByTestId('submit-dialog-confirm').click();
    // 一条命令完成，本机随即落地到这次合并（ADMIN-US-235）：同步组下方是落地结果，页面停在原地、回到主干；「调价」在分支菜单里为已合并
    await expect(page.getByTestId('merge-landing-result')).toBeVisible(settled);
    await expect(page).toHaveURL(/\/my-changes/);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expectMergedArchived(page, '调价');
    // 云端：主干只多出 1 个单父版本，父是合并前的主干头，合并人是我，说明沿用 Merge 〈标题〉，带合并预览标识
    const after = await state(page, fixture, space);
    const requests = await changeRequests(page, fixture);
    expect(requests).toHaveLength(requestsBefore.length + 1);
    const created = requests.at(-1)!;
    expect(created).toMatchObject({ title: '调价', status: 'merged', author_id: merger.id });
    expect(created.candidate_id).not.toBeNull();
    const all = await versions(page, fixture);
    expect(all.find(row => row.id === after.head)).toMatchObject({
      kind: 'normal',
      parent_ids: [before.head],
      author_id: merger.id,
      message: 'Merge 调价',
      candidate_id: created.candidate_id
    });
    // 审计：一条 merge_branch，执行人是我，写明策略修订号与合并之后的主干头
    const audit = after.audit.filter(event => event.action === 'merge_branch');
    expect(audit).toHaveLength(2);
    expect(audit.at(-1)!.actorId).toBe(merger.id);
    expect(audit.at(-1)!.details).toMatchObject({
      taskId: created.task_id,
      title: '调价',
      result: {
        head: after.head,
        prId: created.id,
        taskId: created.task_id,
        policy: { version: before.policy.version }
      }
    });
    // 历史：这一版本写「合并：调价」与合并人（本机已落地到这次合并，不在待拉取里：经地址按标识打开它）
    await openView(page, '历史');
    const summary = await openVersionByAddress(page, after.head);
    await expect(summary).toContainText(t('合并：{v0}', { v0: '调价' }), { timeout: 20_000 });
    await expect(summary).toContainText(t('{v0}：{v1}', { v0: t('合并人'), v1: merger.email }));
    // 变更请求列表的「已关闭」里多出这一条已合并的（D-33：列表缺省只列打开的）
    await openView(page, '变更请求');
    await page.locator('[data-testid="pulls-state"][data-state="closed"]').click();
    await expect(prShown(page, '调价', t('已合并'))).toBeVisible();
    // 另一账号的 ↓N 加 1
    await expect(pullable).toHaveText('2', { timeout: 30_000 });
    await viewerSide.context.close();
  }
);

test(
  '合并到主干时本机主干落后（AC#10 的一并落地）：推送「调价」之后主干又多了 1 个他人版本、此设备没有拉取，直接合并到主干；落地结果写明一并落地了 1 个之前没拉取的主干版本并逐条列出它（这次合并本身不列），本机主干快进到合并之后的主干头',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { admin, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价的分类' });
    await pushBranch(page);
    // 推送之后主干多了 1 个他人版本（管理员绕过界面一键合并，与「调价」没有同字段冲突），此设备不拉取
    const adminSide = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminSide.page, fixture, admin.id, '他人的分类', insert('他人的分类'));
    await adminSide.context.close();
    const other = (await state(page, fixture, space)).head;
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    const dialog = await openMergeDialog(page);
    await dialog.getByTestId('submit-dialog-confirm').click();
    // 落地结果：一并落地的他人版本与这次合并逐条列出；本机主干快进，↓N 归零
    const landing = page.getByTestId('merge-landing-result');
    await expect(landing).toBeVisible(settled);
    const after = (await state(page, fixture, space)).head;
    await expect(landing).toHaveAttribute('data-main-head', after);
    // 这次合并本身不列，一并落地的他人版本逐条列出
    await expect(landing).toContainText(
      t('已合并到主干，本机已在这次合并上；一并落地了之前没拉取的 {v0} 个主干版本', { v0: 1 })
    );
    const listed = landing.getByTestId('pull-version');
    await expect(listed).toHaveCount(1);
    await expect(listed).toHaveAttribute('data-version-id', other);
    await expect(listed).toHaveAttribute('data-author-id', admin.id);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
    await expectMergedArchived(page, '调价');
  }
);

test(
  '冲突与检查不通过（AC#11）：有 1 处同字段冲突、合并后有 1 项检查不通过的两条分支分别确认合并到主干，都整笔被拒，分支、主干与变更请求列表都不变；提示用记录显示名与字段标签写明在哪，并指向更新分支；主动作仍是合并到主干',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { admin, merger } = fixture.accounts;
    const adminSide = await accountContext(browser, baseURL, admin);
    const office = randomUUID();
    await mergedElsewhere(adminSide.page, fixture, admin.id, '办公', insert('办公', office));
    await login(page, merger);
    await enterWorkbench(page);
    // 「调价」把「办公」改名为「办公设备」；「采购」新增一条「电脑」
    await createTask(page, '调价');
    await editRecord(page, '资产分类', ['name', '办公'], { 分类名: ['办公', '办公设备'] });
    await pushBranch(page);
    await createTask(page, '采购');
    await createRecord(page, '资产分类', { 分类名: '电脑' });
    await pushBranch(page);
    // 管理员先把「办公」改名为「办公用品」（与「调价」同字段冲突），再合并另一条也叫「电脑」的分类（与「采购」合并后名称重复）
    await mergedElsewhere(adminSide.page, fixture, admin.id, '改名', rename(office, '办公', '办公用品'));
    await mergedElsewhere(adminSide.page, fixture, admin.id, '另一台电脑', insert('电脑'));
    await adminSide.context.close();
    const before = await spaceSnapshot(page, fixture, space);
    // 「采购」：合并之后名称重复，检查不通过
    let dialog = await openMergeDialog(page);
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(
      page.getByText(
        t('合并到主干没有完成：合并之后有 {v0} 项检查不通过（{v1}）。修改后再推送，或先更新分支', {
          v0: 1,
          v1: t('{v0}：{v1}', { v0: `电脑 · ${t('名称')}`, v1: t('名称必须唯一') })
        }),
        { exact: true }
      )
    ).toBeVisible(settled);
    expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await branchChip(page).click();
    await expect(mainAction(page)).toHaveAttribute('data-action', 'merge-to-main');
    await page.keyboard.press('Escape');
    // 「调价」：与主干有 1 处同字段冲突
    await openBranch(page, '调价');
    dialog = await openMergeDialog(page);
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(
      page.getByText(
        t('合并到主干没有完成：与主干有 {v0} 处同字段冲突（{v1}）。先更新分支，再合并到主干', {
          v0: 1,
          v1: `办公设备 · ${t('名称')}`
        }),
        { exact: true }
      )
    ).toBeVisible(settled);
    expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await branchChip(page).click();
    await expect(mainAction(page)).toHaveAttribute('data-action', 'merge-to-main');
    await page.keyboard.press('Escape');
  }
);

test(
  '有进行中的变更请求时没有「合并到主干」（AC#11）：主动作是「查看变更请求」；打开对话框之后管理员把主干保护改为需要审核再确认，被服务端按新档拒绝、主干不变，「调价」仍是已推送，提示写明要先送审，主动作变为「送审」；打开对话框之后管理员把我改为编辑者再确认，被拒，主动作变为「请求合并」',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { admin, merger } = fixture.accounts;
    await login(page, merger);
    await enterWorkbench(page);
    // 另一条分支已有进行中的变更请求（经命令入口送审）：停在它上面时主动作是查看变更请求
    await createTask(page, '已送审');
    await createRecord(page, '资产分类', { 分类名: '已送审的分类' });
    await pushBranch(page);
    const reviewing = (await state(page, fixture, space)).tasks.find(task => task.name === '已送审')!;
    await act(page, space, {
      type: 'submit',
      id: `cr-${randomUUID()}`,
      taskId: reviewing.id,
      title: '已送审',
      description: '',
      expectedSource: reviewing.head
    });
    // 「查看变更请求」只在分支菜单里，「我的修改」页底不挂它：页底的主动作挂载点画出来之后，里面没有按钮
    await branchChip(page).click();
    await expect(mainAction(page)).toHaveAttribute('data-action', 'view-change-request', settled);
    await page.keyboard.press('Escape');
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-main-actions')).toHaveCount(1);
    await expect(myAction(page)).toHaveCount(0);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价的分类' });
    await pushBranch(page);
    const adminSide = await accountContext(browser, baseURL, admin);
    // 改档：对话框打开着，管理员把主干保护改为需要审核
    let dialog = await openMergeDialog(page);
    const { policy } = await state(adminSide.page, fixture, space);
    await act(adminSide.page, space, { type: 'policy', stages: [reviewStage], expectedVersion: policy.version });
    let before = await spaceSnapshot(page, fixture, space);
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(page.getByText(refusedText('主干保护需要审核，请先送审'), { exact: true })).toBeVisible(settled);
    expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await openView(page, '我的修改');
    await expect(myAction(page)).toHaveAttribute('data-action', 'submit');
    // 改回无需审核：主动作回到合并到主干；对话框打开着，管理员把我改为编辑者
    await act(adminSide.page, space, { type: 'policy', stages: [], expectedVersion: policy.version + 1 });
    dialog = await openMergeDialog(page);
    const [member] = await rows<{ generation: number }>(
      adminSide.page,
      fixture,
      `admin_members?${scope(space)}&user_id=eq.${merger.id}&select=generation`
    );
    await act(adminSide.page, space, {
      type: 'member',
      userId: merger.id,
      permissions: fixture.permissions.editor,
      active: true,
      expectedGeneration: member.generation
    });
    before = await spaceSnapshot(page, fixture, space);
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(
      page.getByText(refusedText('没有合并权，不能直接合并到主干：请求合并，由有合并权的成员合并'), { exact: true })
    ).toBeVisible(settled);
    expect(await spaceSnapshot(page, fixture, space)).toEqual(before);
    await openView(page, '我的修改');
    await expect(myAction(page)).toHaveAttribute('data-action', 'request-merge');
    await adminSide.context.close();
  }
);

test(
  '绕过界面、幂等与响应丢失（AC#12）：编辑者对自己的分支、合并者对别人的分支直接发一键合并都被拒，云端不变；同一幂等键连发两次只产生 1 个主干版本与 1 条变更请求，第二次返回原回执；响应丢失时页面不显示已合并，确认之前推送与「合并到主干」都停用并写明先确认结果，确认之后为已合并，主干只多 1 个版本',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    const { admin, editor, merger } = fixture.accounts;
    // 编辑者（没有合并权）对自己已推送的分支
    const editorSide = await accountContext(browser, baseURL, editor);
    const own = await pushedElsewhere(editorSide.page, fixture, editor.id, '乙的分支', insert('乙的分类'));
    await expectForbidden(editorSide.page, fixture, space, {
      type: 'merge_branch',
      taskId: own.taskId,
      title: '乙的分支',
      description: '',
      expectedSource: own.source
    });
    await editorSide.context.close();
    // 合并者对别人（管理员）已推送的分支
    const adminSide = await accountContext(browser, baseURL, admin);
    const others = await pushedElsewhere(adminSide.page, fixture, admin.id, '丁的分支', insert('丁的分类'));
    await adminSide.context.close();
    await login(page, merger);
    await enterWorkbench(page);
    await expectForbidden(page, fixture, space, {
      type: 'merge_branch',
      taskId: others.taskId,
      title: '丁的分支',
      description: '',
      expectedSource: others.source
    });
    // 同一幂等键连发两次：只产生 1 个主干版本与 1 条变更请求，第二次返回原回执
    const twice = await pushedElsewhere(page, fixture, merger.id, '连发', insert('连发的分类'));
    const command = {
      type: 'merge_branch',
      taskId: twice.taskId,
      title: '连发',
      description: '',
      expectedSource: twice.source
    };
    const operationId = randomUUID();
    const versionsBefore = (await versions(page, fixture)).length;
    const requestsBefore = (await changeRequests(page, fixture)).length;
    const first = await sendWithKey(page, space, command, operationId);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const second = await sendWithKey(page, space, command, operationId);
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body).toEqual(first.body);
    expect(await versions(page, fixture)).toHaveLength(versionsBefore + 1);
    expect(await changeRequests(page, fixture)).toHaveLength(requestsBefore + 1);
    // 响应丢失：先拉取刚才合并的主干版本（D-26 先拉取），再经界面合并「调价」，请求送到、响应在路上断掉
    await pullBranch(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '响应丢失的分类' });
    await pushBranch(page);
    const before = await state(page, fixture, space);
    await loseMergeReceipts(page.context());
    const dialog = await openMergeDialog(page);
    await dialog.getByTestId('submit-dialog-confirm').click();
    // 条目在「我的修改」页的需要处理里（对话框从分支菜单打开，先过去）
    await openView(page, '我的修改');
    const uncertain = attentionItem(page, 'uncertain');
    await expect(uncertain).toBeVisible(settled);
    await expect(
      page.getByText(tPattern('合并到主干的结果未确认：{v0}。在「我的修改」页的需要处理里确认结果或重试', { v0: '.+' }))
    ).toBeVisible();
    // 确认之前：芯片与分支菜单都不显示已合并；本机主干不快进，服务端已写下的那个版本计入 ↓N（拉取先于推送，顶栏的按钮是拉取）；
    // 「合并到主干」与拉取都不因结果待确认停用（D-29，推送同样不停用由内核单测断言）
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
    await branchChip(page).click();
    // 分支菜单是纯列表（D-35）：一行只写分支名，状态看芯片与分支页；这里核对它仍在列表里、行上没有「已合并」
    const listed = branchMenuItem(page, '调价');
    await expect(listed).toHaveCount(1);
    await expect(listed).not.toContainText(t('已合并'));
    await expect(page.getByTestId('branch-main-action')).not.toHaveAttribute('data-disabled-reason', /.+/);
    await page.keyboard.press('Escape');
    await branchChip(page).click();
    await expect(mainAction(page)).toHaveAttribute('data-action', 'merge-to-main');
    await expect(mainAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    // 确认结果：查到已被接受，本机落地到这次合并、回到主干（ADMIN-US-235），主干只多 1 个版本
    await uncertain.locator('[data-testid="attention-action"][data-action="confirm"]').click();
    await expect(uncertain).toHaveCount(0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk', settled);
    const after = await state(page, fixture, space);
    expect((await versions(page, fixture)).find(row => row.id === after.head)?.parent_ids).toEqual([before.head]);
    expect(after.audit.filter(event => event.action === 'merge_branch')).toHaveLength(
      before.audit.filter(event => event.action === 'merge_branch').length + 1
    );
  }
);

test(
  '合并的响应丢失之后又保存了 1 项修改（AC#12，D-29）：核对之前顶栏是拉取（↓1 计入服务端已写下的合并）、可点，「合并到主干」不因结果待确认停用；点拉取先按原幂等键核对那次合并，按成功处理、条目消失，主干只多 1 个版本，再拉取不重复落地',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const space = fixture.workbench;
    await login(page, fixture.accounts.merger);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '响应丢失的分类' });
    await pushBranch(page);
    const before = await state(page, fixture, space);
    await loseMergeReceipts(page.context());
    const dialog = await openMergeDialog(page);
    await dialog.getByTestId('submit-dialog-confirm').click();
    // 条目在「我的修改」页的需要处理里（对话框从分支菜单打开，先过去）
    await openView(page, '我的修改');
    const uncertain = attentionItem(page, 'uncertain');
    await expect(uncertain).toBeVisible(settled);
    // 核对之前又保存 1 项：留在本机，顶栏是计入 ↓1 的拉取、可点；主动作不因结果待确认停用（D-29）
    await createRecord(page, '资产分类', { 分类名: '丢失之后又保存的' });
    await expectUnpushed(page, 1);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
    await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    await openView(page, '我的修改');
    // 「我的修改」页不挂「合并到主干」；分支菜单里的主动作不因结果待确认停用（D-29）
    await expect(myAction(page)).toHaveCount(0);
    await branchChip(page).click();
    await expect(mainAction(page)).toHaveAttribute('data-action', 'merge-to-main');
    await expect(mainAction(page)).not.toHaveAttribute('data-disabled-reason', 'pending-request');
    // D-29：合并到主干不因结果待确认停用，原因也不写「确认结果」（原因挂在 aria-description 上）
    await expect(mainAction(page)).not.toHaveAttribute('aria-description', /确认结果|confirm the result/i);
    await page.keyboard.press('Escape');
    expect((await state(page, fixture, space)).head).not.toBe(before.head);
    // 点拉取：发出之前先核对那次合并，服务端已写下，按成功处理、条目消失；落地按 ADMIN-US-235 AC#6（结果提示是合并的落地），
    // 又保存的 1 项搬到一条新分支，拉取落地的主干含这次合并，只落地一次
    const round = Number(await syncGroup(page).getAttribute('data-sync-round'));
    await syncAction(page).click();
    await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await expect(uncertain).toHaveCount(0);
    await expect(page.getByText(t('已合并到主干，本机已在这次合并上'))).toBeVisible();
    await expectUnpushed(page, 1);
    const after = await state(page, fixture, space);
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    expect((await state(page, fixture, space)).head).toBe(after.head);
    expect((await versions(page, fixture)).find(row => row.id === after.head)?.parent_ids).toEqual([before.head]);
    expect(after.audit.filter(event => event.action === 'merge_branch')).toHaveLength(
      before.audit.filter(event => event.action === 'merge_branch').length + 1
    );
  }
);
