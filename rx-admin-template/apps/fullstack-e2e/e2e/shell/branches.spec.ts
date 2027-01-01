import { roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import {
  accountContext,
  act,
  anotherDevice,
  api,
  bilingual,
  branchChip,
  createRecord,
  createTask,
  enterWorkbench,
  expectList,
  expectUnpushed,
  freshOtp,
  insertCategory,
  isCollaborationWrite,
  login,
  loseReceipts,
  mergedElsewhere,
  openBranch,
  openView,
  pressAcross,
  prShown,
  pullBranch,
  pushBranch,
  pushedElsewhere,
  rows,
  scope,
  secondTab,
  syncAction,
  t,
  whileOffline
} from '../support/index.js';

/**
 * 分支管理（ADMIN-US-253）的三端浏览器用例：三个 Playwright 项目跑同一份文件，中文与英文各一遍（AC#18：分区、列、状态词、停用原因、
 * testid 与结果一致，任一端缺入口即失败）。分支页是协作包里的一份原生 DOM，三端由同一个工作台宿主挂在站点根下的 `/branches`。
 *
 * testid：页面 `branches-page`，分区 `branches-mine`、`branches-archived`，行 `branch-row`（`data-branch-id`、`data-branch-state`、
 * `data-current`），列 `branch-row-state`、`branch-row-unpushed`、`branch-row-ahead`、`branch-row-behind`、`branch-row-pushed-at`、
 * `branch-row-request`、`branch-row-current`，行内动作（图标按钮，可访问名称是动作文字）`branch-row-switch`、`branch-row-rename`、
 * `branch-row-archive`、`branch-row-restore`、`branch-row-delete`、`branch-row-changes`；改名对话框 `branch-row-dialog`，删除确认框
 * `branch-delete-confirm`（每行 `branch-delete-line`，按钮 `data-action="cancel"`、`data-action="delete"`）；侧栏入口 `space-branches`，分支菜单
 * 底部 `branch-manage`；遮罩 `space-gate` 的 `data-reason="archived"`，动作 `space-gate-action` 的 `restore`、`continue`；需要处理
 * `attention-item` 的 `data-kind="branch-deleted"`。分支页照 GitHub 的 branches 页（2026-12-08）另有：页头顶栏里的搜索框
 * `branches-search` 与「新建分支」`branches-new`、页签 `branches-tab`（`data-tab` 取 `overview`、`mine`、`team`、`archived`、`all`，
 * 概览默认、各分区照旧全部列出；大屏时页签是左侧竖排菜单且吸顶）、主干一行 `branches-trunk`
 * （`branches-trunk-row`、`branches-trunk-switch`）、名称胶囊里的复制按钮 `branch-row-copy`；变更请求一列的「新建变更请求」
 * `branch-row-new-request`（`data-mode` 取 `submit`、`request-merge`，D-33）。
 * 查看改动：三端都在分支页上打开只读面板 `branch-changes-panel`（地址不变）。
 */

const page$ = (page: Page) => page.getByTestId('branches-page');
const mine = (page: Page) => page.getByTestId('branches-mine').getByTestId('branch-row');
const archived = (page: Page) => page.getByTestId('branches-archived').getByTestId('branch-row');
/** 一行：按分支名找（名称是用户内容，不经翻译）。 */
const rowOf = (page: Page, name: string) =>
  page$(page)
    .getByTestId('branch-row')
    .filter({ has: page.locator('[data-user-content]', { hasText: new RegExp(`^${name}$`) }) });
const actionOf = (row: Locator, action: string) => row.getByTestId(`branch-row-${action}`);
const gate = (page: Page) => page.getByTestId('space-gate');
const attentionItem = (page: Page, kind: string) => page.locator(`[data-testid="attention-item"][data-kind="${kind}"]`);
/** 属性里含有这段文字（停用原因写在同步按钮的悬停提示里）。 */
const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
/** 变更请求页头那一行（「〈发起人〉请求把〈分支〉合并进主干」，D-33）里的来源分支：分支名是胶囊、用户内容。 */
const sourceBranch = (page: Page, name: string) =>
  page.getByTestId('pr-state-line').locator('[data-user-content]', { hasText: new RegExp(`^${name}$`) });
/** 页面发出的命令（断言「不发云端请求」用）。 */
const commandRequests = (page: Page) => {
  const sent: string[] = [];
  page.on('request', request => {
    if (isCollaborationWrite(request)) sent.push(request.url());
  });
  return sent;
};

/** 经侧栏进入分支页。 */
async function openBranches(page: Page) {
  await page.getByTestId('space-branches').first().click();
  await expect(page).toHaveURL(/\/branches$/);
  await expect(page$(page)).toBeVisible();
}

/** 改名对话框里填名称并保存；`expectProblem` 给出时断言对话框写明它、名称不变后取消。 */
async function renameRow(page: Page, name: string, next: string, expectProblem?: string) {
  await actionOf(rowOf(page, name), 'rename').click();
  const dialog = page.getByTestId('branch-row-dialog');
  await dialog.getByLabel(t('分支名称'), { exact: true }).fill(next);
  await dialog.locator('[data-action="save"]').click();
  if (!expectProblem) {
    await expect(dialog).toHaveCount(0);
    return;
  }
  await expect(dialog).toContainText(t(expectProblem));
  await dialog.getByRole('button', { name: t('取消'), exact: true }).click();
  await expect(rowOf(page, name)).toHaveCount(1);
}

/** 删除确认框的各行文字。 */
async function deleteLines(page: Page): Promise<string[]> {
  return page.getByTestId('branch-delete-confirm').getByTestId('branch-delete-line').allTextContents();
}

/** 以 `page` 的会话读一条分支在只读投影里的名称、归档与删除时间与状态修订号。 */
async function branchState(page: Page, fixture: RoleFixture, taskId: string) {
  const [row] = await rows<{
    name: string;
    archived_at: number | null;
    deleted_at: number | null;
    state_revision: number;
  }>(
    page,
    fixture,
    `admin_tasks?${scope(fixture.workbench)}&id=eq.${taskId}&select=name,archived_at,deleted_at,state_revision`
  );
  return row;
}

/** 经审计的只读投影（admin_audit_events，全体可读成员可读）读这条分支名下的审计动作（改名、归档、恢复、删除各一条）。 */
async function branchAudit(page: Page, fixture: RoleFixture, taskId: string): Promise<string[]> {
  // 分支的四条命令：动作就是命令类型，详情按白名单收录分支标识（server/audit-details.ts）
  const audit = await rows<{ action: string; details: Record<string, unknown> }>(
    page,
    fixture,
    `admin_audit_events?${scope(fixture.workbench)}&action=in.(rename_task,archive_task,restore_task,delete_task)&select=action,details&order=seq`
  );
  const actions = audit.filter(event => JSON.stringify(event.details).includes(taskId)).map(event => event.action);
  if (!actions.length) {
    const tail = await rows<{ action: string; details: unknown }>(
      page,
      fixture,
      `admin_audit_events?${scope(fixture.workbench)}&select=action,details&order=seq.desc&limit=8`
    );
    writeFileSync(test.info().outputPath('audit-tail.json'), JSON.stringify({ taskId, tail }, null, 2));
  }
  return actions;
}

/** 当前分支的标识：芯片所在行（当前分支有文字标记）。 */
async function idOf(page: Page, name: string): Promise<string> {
  return (await rowOf(page, name).getAttribute('data-branch-id'))!;
}

test(
  '「我的分支」：侧栏与分支菜单底部的「管理分支…」到同一页；A 仅在此设备、C 审核中、B 已推送按 A、C、B 排列，各列与带单位的读屏数字齐全，当前的 B 有文字标记，同事的分支不在（AC#1、AC#18）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    // 主干前进一个版本用一键合并：要无需审核的主干保护
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    // 同事的分支（审核者没有编辑权，用合并者）
    const peer = await accountContext(browser, baseURL, fixture.accounts.merger);
    await pushedElsewhere(peer.page, fixture, fixture.accounts.merger.id, '同事的', insertCategory('同事的分类'));
    // B：已推送 2 个版本
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 一' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: 'B 二' });
    await pushBranch(page);
    // C：比 B 晚登记，送审
    const c = await pushedElsewhere(page, fixture, account.id, 'C', insertCategory('C 的分类'));
    await act(page, fixture.workbench, {
      type: 'submit',
      id: randomUUID(),
      taskId: c.taskId,
      title: 'C 送审',
      description: '',
      expectedSource: c.source
    });
    // A：仅在此设备，3 项未推送
    await createTask(page, 'A');
    for (const name of ['A 一', 'A 二', 'A 三']) await createRecord(page, '资产分类', { 分类名: name });
    await expectUnpushed(page, 3);
    // 主干前进 1 个版本，回到 B 拉取（A、B 的起点都在它之前）
    await mergedElsewhere(peer.page, fixture, fixture.accounts.merger.id, '主干新版本', insertCategory('主干新版本'));
    await openBranch(page, 'B');
    await pullBranch(page);

    await openBranches(page);
    await expect(mine(page)).toHaveCount(3);
    const names = await mine(page).locator('[data-user-content]').allTextContents();
    expect(names).toEqual(['A', 'C', 'B']);
    const a = rowOf(page, 'A');
    await expect(a).toHaveAttribute('data-branch-state', 'local');
    await expect(actionOf(a, 'state')).toHaveText(t('仅在此设备'));
    await expect(actionOf(a, 'unpushed')).toContainText(t('未推送 {v0} 条记录', { v0: 3 }));
    await expect(actionOf(a, 'behind')).toContainText(t('落后 {v0} 个主干版本', { v0: 1 }));
    await expect(actionOf(a, 'ahead')).toHaveCount(0);
    await expect(actionOf(a, 'pushed-at')).toHaveCount(0);
    const b = rowOf(page, 'B');
    await expect(b).toHaveAttribute('data-branch-state', 'pushed');
    await expect(b).toHaveAttribute('data-current', 'true');
    await expect(actionOf(b, 'current')).toHaveText(t('当前所在'));
    await expect(actionOf(b, 'ahead')).toContainText(t('领先 {v0} 个版本', { v0: 2 }));
    await expect(actionOf(b, 'behind')).toContainText(t('落后 {v0} 个主干版本', { v0: 1 }));
    await expect(actionOf(b, 'pushed-at')).toBeVisible();
    const cRow = rowOf(page, 'C');
    await expect(cRow).toHaveAttribute('data-branch-state', 'in-review');
    await expect(actionOf(cRow, 'request')).toHaveAttribute('data-request-status', 'review');
    // 同事的分支不在「我的分支」这个分区（ADMIN-US-254 起它在「团队分支」分区里）
    await expect(mine(page).filter({ has: page.locator('[data-user-content]', { hasText: /^同事的$/ }) })).toHaveCount(
      0
    );
    await actionOf(cRow, 'request').click();
    await expect(page).toHaveURL(/\/pull\/[^/]+$/);

    // 分支菜单底部的「管理分支…」到同一页
    await branchChip(page).click();
    await page.getByTestId('branch-manage').click();
    await expect(page).toHaveURL(/\/branches$/);
    await expect(mine(page)).toHaveCount(3);
    await peer.context.close();
  }
);

test(
  '照 GitHub 的 branches 页（ADMIN-US-276 AC#7）：页头左边是标题、右边是「新建分支」；页签依次是概览、我的、团队分支、已归档、全部，概览依次是主干、我的分支、团队分支、已归档四个框；宽屏的表头写明更新、落后与领先、变更请求，行内操作是带名称的图标按钮；切页签只留对应的分区，搜索只留名称匹配的行；我的已推送分支点「查看改动」打开只读面板、地址不变',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    // 同事已推送的分支（审核者没有编辑权，用合并者）
    const peer = await accountContext(browser, baseURL, fixture.accounts.merger);
    await pushedElsewhere(peer.page, fixture, fixture.accounts.merger.id, '同事的', insertCategory('同事的分类'));
    // 我的：D 推送后归档，B 已推送，A 仅在此设备（当前所在）
    for (const name of ['D', 'B']) {
      await createTask(page, name);
      await createRecord(page, '资产分类', { 分类名: `${name} 的修改` });
      await pushBranch(page);
    }
    await createTask(page, 'A');
    await openBranches(page);
    await actionOf(rowOf(page, 'D'), 'archive').click();
    await expect(rowOf(page, 'D')).toHaveAttribute('data-branch-state', 'archived');

    // 页头：标题在左，「新建分支」在右
    const title = page$(page).getByRole('heading', { level: 2, name: t('分支'), exact: true });
    const create = page$(page).getByTestId('branches-new');
    await expect(create).toHaveText(t('新建分支'));
    // 页头随每次重绘换成新的元素（读到概览、实时更新都会重绘）：量的那一刻元素可能刚被换下（框为空），量不到就再量
    await expect(async () => {
      const [titleBox, createBox] = await Promise.all([title.boundingBox(), create.boundingBox()]);
      expect(createBox!.x).toBeGreaterThan(titleBox!.x + titleBox!.width);
    }).toPass({ timeout: 10_000 });
    // 页签与概览里的分区顺序
    const tab = (id: string) => page$(page).locator(`[data-testid="branches-tab"][data-tab="${id}"]`);
    const tabIds = page$(page)
      .getByTestId('branches-tab')
      .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-tab')));
    expect(await tabIds).toEqual(['overview', 'mine', 'team', 'archived', 'all']);
    await expect(tab('overview')).toHaveAttribute('aria-selected', 'true');
    const sections = () =>
      page$(page)
        .locator('section[data-testid]')
        .evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')));
    expect(await sections()).toEqual(['branches-trunk', 'branches-mine', 'branches-team', 'branches-archived']);
    // 宽屏是一张表：表头写明各列；行内操作是图标按钮，可访问名称是动作名
    const column = (title: string) => page.getByTestId('branches-mine').getByText(t(title), { exact: true });
    for (const title of ['更新', '落后 | 领先', '变更请求']) await expect(column(title)).toBeVisible();
    const b = rowOf(page, 'B');
    // 窗口收到 1280：左侧导航与页签之外放不下这张表，列标题收起、每行折成卡片，分支名完整可读（量的那一刻行可能刚被换下，量不到就再量）
    await page.setViewportSize({ width: 1280, height: 900 });
    for (const title of ['更新', '落后 | 领先', '变更请求']) await expect(column(title)).toBeHidden();
    const name = b.locator('[data-user-content]').first();
    await expect
      .poll(() => name.evaluate(node => node.clientWidth > 0 && node.clientWidth >= node.scrollWidth))
      .toBe(true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(column('更新')).toBeVisible();
    for (const [action, name] of [
      ['switch', '切换'],
      ['rename', '改名…'],
      ['archive', '归档'],
      ['changes', '查看改动']
    ] as const) {
      await expect(actionOf(b, action)).toHaveAccessibleName(t(name));
      await expect(actionOf(b, action)).toHaveText('');
    }
    // 切页签：只留对应的分区
    await tab('mine').click();
    expect(await sections()).toEqual(['branches-mine']);
    await expect(mine(page)).toHaveCount(2);
    await tab('team').click();
    expect(await sections()).toEqual(['branches-team']);
    await expect(page.getByTestId('branches-team').getByTestId('branch-row')).toHaveCount(1);
    await tab('archived').click();
    expect(await sections()).toEqual(['branches-archived']);
    await expect(archived(page)).toHaveCount(1);
    await tab('overview').click();
    // 搜索：只留名称匹配的行，清空后回到原样
    const search = page$(page).getByTestId('branches-search');
    await search.fill('B');
    await expect(mine(page)).toHaveCount(1);
    await expect(rowOf(page, 'B')).toHaveCount(1);
    await expect(page.getByTestId('branches-team').getByTestId('branch-row')).toHaveCount(0);
    await search.fill('');
    await expect(mine(page)).toHaveCount(2);
    // 我的已推送分支点「查看改动」：在分支页上打开只读面板（地址不变）
    const bId = await idOf(page, 'B');
    await actionOf(rowOf(page, 'B'), 'changes').click();
    const panel = page.getByTestId('branch-changes-panel');
    await expect(panel).toHaveAttribute('data-branch-id', bId);
    await expect(page).toHaveURL(/\/branches$/);
    await expect(panel.locator('input, textarea, select')).toHaveCount(0);
    await panel.locator('[data-action="close"]').click();
    await expect(panel).toHaveCount(0);
    await peer.context.close();
  }
);

test('状态刷新落在按下与松开之间不吞掉点击：按住「改名…」时断网，松开后改名对话框照常打开，各行随后换成离线的样子', async ({
  page,
  context
}) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, 'A');
  await createRecord(page, '资产分类', { 分类名: 'A 的修改' });
  await openBranches(page);
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled');
  const offline = page.getByTestId('branches-team-offline');
  await pressAcross(page, actionOf(rowOf(page, 'A'), 'rename'), async () => {
    await context.setOffline(true);
    // 顶栏的同步按钮就地更新、不等松开：它停用了，断网的变化已经发给这一页
    await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(offline).toHaveCount(0);
  });
  await expect(page.getByTestId('branch-row-dialog')).toBeVisible();
  await expect(offline).toHaveCount(1);
  await context.setOffline(false);
});

test(
  '仅在此设备的分支改名：芯片、分支菜单与分支页立即显示新名称、不发云端请求，刷新后仍在，第二个标签页不刷新即跟上；空白与重名被拒并写明原因（AC#2）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'B');
    await createTask(page, 'A');
    await createRecord(page, '资产分类', { 分类名: 'A 的修改' });
    await openBranches(page);
    const other = await secondTab(page);
    await expect(page$(other)).toBeVisible();
    const sent = commandRequests(page);
    await renameRow(page, 'A', '调价');
    await expect(rowOf(page, '调价')).toHaveCount(1);
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await expect(rowOf(other, '调价')).toHaveCount(1);
    expect(sent).toEqual([]);
    await renameRow(page, '调价', '   ', '名称不能为空');
    await renameRow(page, '调价', 'B', '与我已有的分支重名');
    await page.reload();
    await expect(rowOf(page, '调价')).toHaveCount(1);
  }
);

test(
  '已合并的 C、升级前就已合并的 D 与被接替的 E 都在「已归档」：C、D 写「已合并」，E 写「已被接替」，只能查看改动，分支菜单不再列出（AC#3）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.merger;
    await login(page, account);
    await enterWorkbench(page);
    await mergedElsewhere(page, fixture, account.id, 'C', insertCategory('C 的分类'));
    await mergedElsewhere(page, fixture, account.id, 'D', insertCategory('D 的分类'));
    const e = await pushedElsewhere(page, fixture, account.id, 'E', insertCategory('E 的分类'));
    const { head } = await (async () => {
      const [workspace] = await rows<{ head: string }>(
        page,
        fixture,
        `admin_workspaces?${scope(fixture.workbench)}&select=head`
      );
      return workspace!;
    })();
    await act(page, fixture.workbench, {
      type: 'succeed',
      id: randomUUID(),
      taskId: e.taskId,
      expectedHead: e.source,
      base: head,
      commits: []
    });
    await pullBranch(page);
    await openBranches(page);
    for (const name of ['C', 'D']) {
      await expect(rowOf(page, name)).toHaveAttribute('data-branch-state', 'merged');
      await expect(rowOf(page, name).getByTestId('branch-row-state')).toHaveText(t('已合并'));
    }
    const eRow = page
      .getByTestId('branches-archived')
      .locator(`[data-testid="branch-row"][data-branch-id="${e.taskId}"]`);
    await expect(eRow).toHaveAttribute('data-branch-state', 'succeeded');
    await expect(eRow.getByTestId('branch-row-state')).toHaveText(t('已被接替'));
    for (const row of await archived(page).all()) {
      for (const action of ['rename', 'restore', 'delete', 'switch'])
        await expect(actionOf(row, action)).toHaveCount(0);
      await expect(actionOf(row, 'changes')).toBeVisible();
    }
    // 查看改动：在分支页上打开只读面板（同团队分支的同一个面板，地址不变）
    const cId = await idOf(page, 'C');
    await actionOf(rowOf(page, 'C'), 'changes').click();
    const panel = page.getByTestId('branch-changes-panel');
    await expect(panel).toHaveAttribute('data-branch-id', cId);
    await expect(page).toHaveURL(/\/branches$/);
    await panel.locator('[data-action="close"]').click();
    await expect(panel).toHaveCount(0);
    await branchChip(page).click();
    const menuText = await page.getByTestId('branch-menu').textContent();
    for (const name of ['C · ', 'D · ']) expect(menuText).not.toContain(name);
  }
);

test(
  '删除仅在此设备的分支：确认框写明分支名、将丢失的项数与不能撤销；取消零变化，确认后从全部分区与分支菜单消失、没有服务端记录；已归档的 G 同样可删（AC#4）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'G');
    await createRecord(page, '资产分类', { 分类名: 'G 的修改' });
    // 离开分支时记进本机记录的 ↑N 取内核此刻的读数：等芯片上的数跟上刚保存的修改再离开（高负载下内核重算会落后几秒）
    await expectUnpushed(page, 1);
    await createTask(page, 'A');
    for (const name of ['A 一', 'A 二', 'A 三']) await createRecord(page, '资产分类', { 分类名: name });
    await expectUnpushed(page, 3);
    await createTask(page, '停在这里');
    await openBranches(page);
    await actionOf(rowOf(page, 'G'), 'archive').click();
    await expect(rowOf(page, 'G')).toHaveAttribute('data-branch-state', 'archived');
    const sent = commandRequests(page);
    await actionOf(rowOf(page, 'A'), 'delete').click();
    expect(await deleteLines(page)).toEqual([
      t('删除分支「{v0}」', { v0: 'A' }),
      t('将丢失 {v0} 项未推送的修改', { v0: 3 }),
      t('删除后不能撤销')
    ]);
    await page.getByTestId('branch-delete-confirm').locator('[data-action="cancel"]').click();
    await expect(rowOf(page, 'A')).toHaveCount(1);
    await actionOf(rowOf(page, 'A'), 'delete').click();
    await page.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
    await expect(rowOf(page, 'A')).toHaveCount(0);
    await actionOf(rowOf(page, 'G'), 'delete').click();
    expect(await deleteLines(page)).toContain(t('将丢失 {v0} 项未推送的修改', { v0: 1 }));
    await page.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
    await expect(rowOf(page, 'G')).toHaveCount(0);
    expect(sent).toEqual([]);
    await branchChip(page).click();
    const menuText = await page.getByTestId('branch-menu').textContent();
    expect(menuText).not.toContain('A · ');
    expect(menuText).not.toContain('G · ');
  }
);

test(
  '删除曾被另存出 F 的仅在此设备的 A：A 从全部分区与分支菜单消失，F 照常列出、可以切换，修改还在（AC#5）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'A');
    await createRecord(page, '资产分类', { 分类名: 'A 的修改' });
    // 新建分支时把修改带到新分支：F 从 A 带走修改（本机记录改指），A 以空分支保留原名称
    await createTask(page, 'F');
    await createRecord(page, '资产分类', { 分类名: 'F 的修改' });
    await createTask(page, '停在这里');
    await openBranches(page);
    await actionOf(rowOf(page, 'A'), 'delete').click();
    await page.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
    await expect(rowOf(page, 'A')).toHaveCount(0);
    await expect(rowOf(page, 'F')).toHaveCount(1);
    await actionOf(rowOf(page, 'F'), 'switch').click();
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: 'F' }));
    await openView(page, '分支');
    await expectList(page, '资产分类', 'name', ['F 的修改']);
  }
);

test(
  '落后超过 100 个主干版本的已推送分支 H 显示「落后 100+」，读屏读出「超过 100 个」（AC#6）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(360_000);
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.merger;
    await login(page, account);
    await enterWorkbench(page);
    await pushedElsewhere(page, fixture, account.id, 'H', insertCategory('H 的分类'));
    // 主干由同事（管理员）前进 101 个版本：这 101 条分支是同事的，不挤占我的分支在团队页里的窗口
    const peer = await accountContext(browser, baseURL, fixture.accounts.admin);
    for (let index = 0; index < 101; index++)
      await mergedElsewhere(
        peer.page,
        fixture,
        fixture.accounts.admin.id,
        `主干-${index}`,
        insertCategory(`主干-${index}`)
      );
    await peer.context.close();
    await openBranches(page);
    const behind = actionOf(rowOf(page, 'H'), 'behind');
    await expect(behind.locator('[aria-hidden="true"]')).toHaveText(t('落后 {v0}', { v0: '100+' }));
    await expect(behind.locator('.sr-only')).toHaveText(t('落后超过 100 个主干版本'));
  }
);

test(
  '已推送的 B 改名：本机立即生效，另一名成员在变更请求页不刷新即看到新名称；状态与变更请求不变，审计多一条改名；空白与和 A 重名被拒（AC#7）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    await createTask(page, 'A');
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 的修改' });
    const head = await pushBranch(page);
    await openBranches(page);
    const id = await idOf(page, 'B');
    const prId = randomUUID();
    await act(page, fixture.workbench, {
      type: 'submit',
      id: prId,
      taskId: id,
      title: 'B 送审',
      description: '',
      expectedSource: head
    });
    const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer, `/pull/${prId}`);
    await expect(sourceBranch(reviewer.page, 'B')).toBeVisible();
    await openView(page, '分支');
    await openBranches(page);
    await renameRow(page, 'B', '调价');
    await expect(rowOf(page, '调价')).toHaveAttribute('data-branch-state', 'in-review');
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await expect(sourceBranch(reviewer.page, '调价')).toBeVisible();
    expect(await branchState(page, fixture, id)).toMatchObject({ name: '调价', archived_at: null, deleted_at: null });
    expect(await branchAudit(page, fixture, id)).toContain('rename_task');
    await renameRow(page, '调价', '  ', '名称不能为空');
    await renameRow(page, '调价', 'A', '与我已有的分支重名');
    await reviewer.context.close();
  }
);

test(
  '归档与恢复已推送的 B：归档后离开分支菜单与「我的分支」、进「已归档」，另一台设备不刷新即跟上；恢复后回到「已推送」；当前的 A 与审核中的 C 的归档停用、可聚焦并读出出路（AC#8）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    const c = await pushedElsewhere(page, fixture, account.id, 'C', insertCategory('C 的分类'));
    await act(page, fixture.workbench, {
      type: 'submit',
      id: randomUUID(),
      taskId: c.taskId,
      title: 'C',
      description: '',
      expectedSource: c.source
    });
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 的修改' });
    await pushBranch(page);
    await createTask(page, 'A');
    const device = await anotherDevice(browser, page, baseURL);
    const other = await device.newPage();
    await other.goto('/branches');
    await enterWorkbench(other);
    await openBranches(page);
    await actionOf(rowOf(page, 'B'), 'archive').click();
    await expect(rowOf(page, 'B')).toHaveAttribute('data-branch-state', 'archived');
    await expect(page.getByTestId('branches-archived').getByTestId('branch-row')).toHaveCount(1);
    await expect(actionOf(rowOf(page, 'B'), 'switch')).toHaveCount(0);
    await expect(actionOf(rowOf(page, 'B'), 'changes')).toBeVisible();
    await expect(rowOf(other, 'B')).toHaveAttribute('data-branch-state', 'archived');
    await branchChip(page).click();
    expect(await page.getByTestId('branch-menu').textContent()).not.toContain('B · ');
    await page.keyboard.press('Escape');
    await actionOf(rowOf(page, 'B'), 'restore').click();
    await expect(rowOf(page, 'B')).toHaveAttribute('data-branch-state', 'pushed');
    await expect(actionOf(rowOf(page, 'B'), 'switch')).toBeVisible();
    const current = actionOf(rowOf(page, 'A'), 'archive');
    await expect(current).toHaveAttribute('aria-disabled', 'true');
    await expect(current).toHaveAttribute('aria-description', t('这是当前所在的分支：先切到别的分支'));
    await current.focus();
    await expect(current).toBeFocused();
    await expect(actionOf(rowOf(page, 'C'), 'archive')).toHaveAttribute(
      'aria-description',
      t('这条分支有进行中的变更请求：先撤回变更请求')
    );
    await device.close();
  }
);

test(
  '已推送的 B 归档后删除、以及在「我的分支」里直接删除：确认框写明丢失的项数、云端版本会保留与不能撤销；之后版本照常读得到，审计多一条删除；审核中的 C 与当前分支的删除停用；直接调用删除 C 被服务端拒绝（AC#9、AC#11）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    const c = await pushedElsewhere(page, fixture, account.id, 'C', insertCategory('C 的分类'));
    await act(page, fixture.workbench, {
      type: 'submit',
      id: randomUUID(),
      taskId: c.taskId,
      title: 'C',
      description: '',
      expectedSource: c.source
    });
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 已推送' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: 'B 未推送一' });
    await createRecord(page, '资产分类', { 分类名: 'B 未推送二' });
    await expectUnpushed(page, 2);
    await createTask(page, '停在这里');
    await openBranches(page);
    const id = await idOf(page, 'B');
    await actionOf(rowOf(page, 'B'), 'archive').click();
    await expect(rowOf(page, 'B')).toHaveAttribute('data-branch-state', 'archived');
    await actionOf(rowOf(page, 'B'), 'delete').click();
    expect(await deleteLines(page)).toEqual([
      t('删除分支「{v0}」', { v0: 'B' }),
      t('将丢失 {v0} 项未推送的修改', { v0: 2 }),
      t('云端已有的版本会保留'),
      t('删除后不能撤销')
    ]);
    await page.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
    await expect(rowOf(page, 'B')).toHaveCount(0);
    expect((await branchState(page, fixture, id))?.deleted_at).not.toBeNull();
    // 按分支标识读取版本照常返回：已删除的分支在投影里仍有分支头，头上的版本照常读得到
    const [deleted] = await rows<{ head: string }>(
      page,
      fixture,
      `admin_tasks?${scope(fixture.workbench)}&id=eq.${id}&select=head`
    );
    const commits = await rows<{ id: string }>(
      page,
      fixture,
      `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(deleted!.head)}&select=id`
    );
    expect(commits).toHaveLength(1);
    expect(await branchAudit(page, fixture, id)).toEqual(expect.arrayContaining(['archive_task', 'delete_task']));
    await expect(actionOf(rowOf(page, 'C'), 'delete')).toHaveAttribute('aria-disabled', 'true');
    await expect(actionOf(rowOf(page, '停在这里'), 'delete')).toHaveAttribute(
      'aria-description',
      t('这是当前所在的分支：先切到别的分支')
    );
    const [cState] = await rows<{ state_revision: number }>(
      page,
      fixture,
      `admin_tasks?${scope(fixture.workbench)}&id=eq.${c.taskId}&select=state_revision`
    );
    const refused = await api(page, fixture.workbench, {
      type: 'delete_task',
      taskId: c.taskId,
      expectedRevision: cState!.state_revision
    });
    expect(refused.status).toBe(409);
    expect((await branchState(page, fixture, c.taskId))?.deleted_at).toBeNull();
  }
);

test(
  '已合并的 C：以有效会话绕过界面直接调用改名、恢复与删除，都被服务端拒绝，名称与状态不变（AC#10）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.merger;
    await login(page, account);
    const c = await pushedElsewhere(page, fixture, account.id, 'C', insertCategory('C 的分类'));
    await act(page, fixture.workbench, {
      type: 'merge_branch',
      taskId: c.taskId,
      title: 'C',
      description: '',
      expectedSource: c.source
    });
    const before = await branchState(page, fixture, c.taskId);
    for (const command of [
      { type: 'rename_task', taskId: c.taskId, name: '改不了', expectedRevision: before!.state_revision },
      { type: 'restore_task', taskId: c.taskId, expectedRevision: before!.state_revision },
      { type: 'delete_task', taskId: c.taskId, expectedRevision: before!.state_revision }
    ]) {
      const response = await api(page, fixture.workbench, command);
      expect(response.status, String(command.type)).toBe(409);
      expect(response.body['error']).toBe('state');
    }
    expect(await branchState(page, fixture, c.taskId)).toEqual(before);
  }
);

test(
  '只读成员能打开分支页、没有任何管理入口；非所有者的编辑者、管理员与被降为只读的所有者直接调用四条命令都被拒，名称、状态与审计不变（AC#12）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const owner = await accountContext(browser, baseURL, fixture.accounts.editor);
    const b = await pushedElsewhere(owner.page, fixture, fixture.accounts.editor.id, 'B', insertCategory('B 的分类'));
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await openBranches(page);
    for (const action of ['rename', 'archive', 'restore', 'delete'])
      await expect(page$(page).getByTestId(`branch-row-${action}`)).toHaveCount(0);
    const before = await branchState(owner.page, fixture, b.taskId);
    const commands = (revision: number) => [
      { type: 'rename_task', taskId: b.taskId, name: '越权', expectedRevision: revision },
      { type: 'archive_task', taskId: b.taskId, expectedRevision: revision },
      { type: 'restore_task', taskId: b.taskId, expectedRevision: revision },
      { type: 'delete_task', taskId: b.taskId, expectedRevision: revision }
    ];
    for (const role of ['viewer', 'merger', 'admin'] as const) {
      const side =
        role === 'viewer' ? { page, context: null } : await accountContext(browser, baseURL, fixture.accounts[role]);
      for (const command of commands(before!.state_revision)) {
        const response = await api(side.page, fixture.workbench, command);
        expect(response.status, `${role} ${String(command.type)}`).toBe(403);
      }
      await side.context?.close();
    }
    // 所有者被降为只读之后同样被拒（管理员上面已登录过一次，验证码用过即失效，再登录要新的）
    const admin = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.admin));
    const [member] = await rows<{ generation: number }>(
      admin.page,
      fixture,
      `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
    );
    await act(admin.page, fixture.workbench, {
      type: 'member',
      userId: fixture.accounts.editor.id,
      permissions: ['read'],
      active: true,
      expectedGeneration: member!.generation
    });
    for (const command of commands(before!.state_revision)) {
      const response = await api(owner.page, fixture.workbench, command);
      expect(response.status, `owner ${String(command.type)}`).toBe(403);
    }
    expect(await branchState(admin.page, fixture, b.taskId)).toEqual(before);
    await owner.context.close();
    await admin.context.close();
  }
);

test(
  '离线：仅在此设备的分支改名、归档、恢复、删除都成功且刷新后仍在；已推送分支的四个入口保留、可聚焦并读出需要联网，不发云端请求、不留待确认记录（AC#13）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'P');
    await createRecord(page, '资产分类', { 分类名: 'P 的修改' });
    await pushBranch(page);
    await createTask(page, 'L');
    await createTask(page, '停在这里');
    await openBranches(page);
    const sent = commandRequests(page);
    await whileOffline(page, async () => {
      await renameRow(page, 'L', 'L2');
      await actionOf(rowOf(page, 'L2'), 'archive').click();
      await expect(rowOf(page, 'L2')).toHaveAttribute('data-branch-state', 'archived');
      await actionOf(rowOf(page, 'L2'), 'restore').click();
      await expect(rowOf(page, 'L2')).toHaveAttribute('data-branch-state', 'local');
      await actionOf(rowOf(page, 'L2'), 'delete').click();
      await page.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
      await expect(rowOf(page, 'L2')).toHaveCount(0);
      for (const action of ['rename', 'archive', 'delete']) {
        const entry = actionOf(rowOf(page, 'P'), action);
        await expect(entry).toHaveAttribute('aria-disabled', 'true');
        await expect(entry).toHaveAttribute('aria-description', t('需要联网：恢复联网后可用'));
        await entry.focus();
        await expect(entry).toBeFocused();
      }
    });
    expect(sent).toEqual([]);
    await page.reload();
    await expect(rowOf(page, 'L2')).toHaveCount(0);
    await expect(page.locator('[data-testid="attention-item"][data-kind="uncertain"]')).toHaveCount(0);
  }
);

test(
  '改名的响应丢失：界面不显示成功，需要处理多一条写明分支名的结果不确定条目；重试后条目消失，云端名称只变一次、审计只有一条改名（AC#14）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 的修改' });
    await pushBranch(page);
    await createTask(page, '停在这里');
    await openBranches(page);
    const id = await idOf(page, 'B');
    // 回应丢失：请求照常转发、服务端接受并生效，浏览器收不到回执；自动重发 4 次（按原幂等键，服务端只执行一次）全部如此
    await loseReceipts(page.context(), 4);
    await renameRow(page, 'B', '新名');
    await openView(page, '我的修改');
    const item = page.locator('[data-testid="attention-item"][data-kind="uncertain"]');
    // 4 次发送之间按 0.5、1、2 秒退避，整轮负载下会超过默认的 5 秒
    await expect(item).toHaveAttribute('data-branch-id', id, { timeout: 30_000 });
    await expect(item).toContainText('B');
    await item.locator('[data-testid="attention-action"][data-action="retry"]').click();
    await expect(item).toHaveCount(0);
    expect((await branchState(page, fixture, id))?.name).toBe('新名');
    expect((await branchAudit(page, fixture, id)).filter(type => type === 'rename_task')).toHaveLength(1);
  }
);

test(
  '当前的 B 在设备二被归档：设备一的两个标签页不刷新即标明已归档、推送停用并读出原因；第一次保存前一次遮罩，继续编辑后保存成功、不再弹出；恢复后推送重新可用（AC#15）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 已推送' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: 'B 一' });
    await createRecord(page, '资产分类', { 分类名: 'B 二' });
    const tab = await secondTab(page);
    await enterWorkbench(tab);
    const device = await anotherDevice(browser, page, baseURL);
    const two = await device.newPage();
    await two.goto('/branches');
    await enterWorkbench(two);
    await actionOf(rowOf(two, 'B'), 'archive').click();
    await expect(rowOf(two, 'B')).toHaveAttribute('data-branch-state', 'archived');
    for (const view of [page, tab]) {
      await expect(branchChip(view)).toHaveAttribute('data-branch-state', 'archived');
      await expect(syncAction(view)).toHaveAttribute('aria-disabled', 'true');
      await expect(syncAction(view)).toHaveAttribute('title', containing(t('此分支已归档')));
    }
    await expect(gate(page)).toHaveAttribute('data-reason', 'archived');
    await gate(page).locator('[data-testid="space-gate-action"][data-action="continue"]').click();
    await expect(gate(page)).toHaveCount(0);
    await createRecord(page, '资产分类', { 分类名: 'B 三' });
    await expectUnpushed(page, 3);
    await expect(gate(page)).toHaveCount(0);
    await actionOf(rowOf(two, 'B'), 'restore').click();
    for (const view of [page, tab]) {
      await expect(branchChip(view)).toHaveAttribute('data-branch-state', 'pushed');
      await expect(syncAction(view)).not.toHaveAttribute('aria-disabled', 'true');
    }
    await device.close();
  }
);

test(
  '当前的 B 在设备二被删除：设备一推送停用并读出「分支已删除」，需要处理多一条写明分支名与项数的 branch-deleted 条目；绕过界面上传被拒；另存为新分支之后条目消失（AC#16）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(300_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'B');
    await createRecord(page, '资产分类', { 分类名: 'B 已推送' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: 'B 一' });
    await createRecord(page, '资产分类', { 分类名: 'B 二' });
    const tab = await secondTab(page);
    await enterWorkbench(tab);
    const device = await anotherDevice(browser, page, baseURL);
    const two = await device.newPage();
    await two.goto('/branches');
    await enterWorkbench(two);
    const id = await idOf(two, 'B');
    await actionOf(rowOf(two, 'B'), 'delete').click();
    await two.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
    await expect(rowOf(two, 'B')).toHaveCount(0);
    for (const view of [page, tab]) {
      await expect(syncAction(view)).toHaveAttribute('aria-disabled', 'true');
      await expect(syncAction(view)).toHaveAttribute('title', containing(t('此分支已在另一台设备删除')));
      await expectUnpushed(view, 2);
    }
    await openView(page, '我的修改');
    const item = attentionItem(page, 'branch-deleted');
    await expect(item).toHaveAttribute('data-branch-id', id);
    await expect(item).toContainText('B');
    await expect(item.getByTestId('attention-action')).toHaveCount(2);
    const { head } = (
      await rows<{ head: string }>(page, fixture, `admin_workspaces?${scope(fixture.workbench)}&select=head`)
    )[0]!;
    const refused = await api(page, fixture.workbench, {
      type: 'upload',
      register: null,
      taskId: id,
      expectedHead: head,
      commits: []
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    await item.locator('[data-testid="attention-action"][data-action="fork"]').click();
    const dialog = page.getByTestId('attention-fork-dialog');
    await dialog.getByTestId('attention-fork-name').fill('救回来');
    await dialog.getByTestId('attention-fork-confirm').click();
    // 另存是一串动作（发另存命令、在本机落地、原分支跟上云端、切到新分支），每段还要等另一个标签页跟上：整轮负载下会超过默认的 5 秒
    await expect(attentionItem(page, 'branch-deleted')).toHaveCount(0, { timeout: 30_000 });
    await expect(attentionItem(tab, 'branch-deleted')).toHaveCount(0, { timeout: 30_000 });
    await device.close();
  }
);

test(
  '不是当前分支、此设备没有修改的已推送 F 在设备二被删除：设备一不刷新，分支菜单不再列出 F，本机副本被清掉，没有新增需要处理（AC#17）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, 'F');
    await createRecord(page, '资产分类', { 分类名: 'F 的修改' });
    await pushBranch(page);
    await createTask(page, '停在这里');
    await openBranches(page);
    const id = await idOf(page, 'F');
    await openView(page, '分支');
    const device = await anotherDevice(browser, page, baseURL);
    const two = await device.newPage();
    await two.goto('/branches');
    await enterWorkbench(two);
    await actionOf(rowOf(two, 'F'), 'delete').click();
    await two.getByTestId('branch-delete-confirm').locator('[data-action="delete"]').click();
    await expect
      .poll(
        async () => {
          await branchChip(page).click();
          const text = await page.getByTestId('branch-menu').textContent();
          await page.keyboard.press('Escape');
          return text?.includes('F · ');
        },
        { timeout: 30_000 }
      )
      .toBe(false);
    await expect
      .poll(
        () =>
          page.evaluate(
            taskId =>
              Object.keys(localStorage).filter(
                key => key.startsWith('admin-collaboration-') && key.includes(`"${taskId}"`)
              ).length,
            id
          ),
        { timeout: 30_000 }
      )
      .toBe(0);
    await openView(page, '我的修改');
    await expect(page.locator('[data-testid="attention-item"][data-kind="branch-deleted"]')).toHaveCount(0);
    await device.close();
  }
);

test(
  '分支页「变更请求」一列新建变更请求（ADMIN-US-277 AC#4，照 GitHub 的 New pull request）：我名下已推送、没有进行中变更请求的分支有「新建变更请求」，仅在此设备与同事的分支没有；点开是送审对话框（无需审核时请求合并），确认后进入新的变更请求，回到分支页那一列是它的状态；离线时保留、停用并读出需要联网',
  bilingual,
  async ({ page, browser, baseURL }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 同事已推送的分支（审核者没有编辑权，用合并者）
    const peer = await accountContext(browser, baseURL, fixture.accounts.merger);
    await pushedElsewhere(peer.page, fixture, fixture.accounts.merger.id, '同事的', insertCategory('同事的分类'));
    // 我的：C、B 已推送，A 仅在此设备（当前所在）
    for (const name of ['C', 'B']) {
      await createTask(page, name);
      await createRecord(page, '资产分类', { 分类名: `${name} 的修改` });
      await pushBranch(page);
    }
    await createTask(page, 'A');
    await openBranches(page);
    const entry = (name: string) => actionOf(rowOf(page, name), 'new-request');
    for (const name of ['B', 'C']) {
      await expect(entry(name)).toHaveText(t('新建变更请求'));
      await expect(entry(name)).toHaveAttribute('data-mode', 'request-merge');
    }
    await expect(entry('A')).toHaveCount(0);
    await expect(page.getByTestId('branches-team').getByTestId('branch-row-new-request')).toHaveCount(0);
    // 点开就是送审对话框（无需审核：请求合并），标题预填分支名；确认后进入新的变更请求
    await entry('B').click();
    const dialog = page.getByTestId('submit-dialog');
    await expect(dialog).toHaveAttribute('data-mode', 'request-merge');
    await expect(dialog.getByTestId('submit-dialog-title')).toHaveValue('B');
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(page).toHaveURL(/\/pull\/[^/?]+$/, { timeout: 80_000 });
    await expect(prShown(page, 'B', t('待审核'))).toBeVisible();
    // 回到分支页：B 那一列是这条变更请求的状态，没有「新建变更请求」
    await openBranches(page);
    await expect(actionOf(rowOf(page, 'B'), 'request')).toHaveAttribute('data-request-status', 'review');
    await expect(entry('B')).toHaveCount(0);
    // 离线：C 的「新建变更请求」保留、停用并读出需要联网，点了不打开对话框
    await whileOffline(page, async () => {
      await expect(entry('C')).toHaveAttribute('aria-disabled', 'true');
      await expect(entry('C')).toHaveAttribute('aria-description', t('需要联网：恢复联网后可用'));
      // 停用的入口 Playwright 不点（aria-disabled）。分支页每次刷新都把各行换成新的元素，离线之后的刷新落在强制点击定位与取坐标之间时，
      // 它报「Element is not visible」且不重试；直接派发点击时，定位与派发在页面里同一步完成，走真实的点击处理，证明它不打开对话框
      await entry('C').dispatchEvent('click');
      await expect(page.getByTestId('submit-dialog')).toHaveCount(0);
    });
    await peer.context.close();
  }
);
