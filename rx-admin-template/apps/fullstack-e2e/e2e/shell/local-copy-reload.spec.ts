import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { localCopyItem } from '../../../../../packages/rx-collaboration/src/client/local-copy-item.js';
import type { Permission } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  anotherDevice,
  bilingual,
  branchChip,
  branchMenuNames,
  createRecord,
  createTask,
  downloadRoutes,
  editRecord,
  enterWorkbench,
  entityTab,
  expectList,
  freshOtp,
  gate,
  insertCategory,
  login,
  mergedElsewhere,
  openBranch,
  openView,
  pullBranch,
  pushBranch,
  rows,
  scope,
  syncGroup,
  t,
  unsavedForm
} from '../support/index.js';

/**
 * 重修复「重新载入本机副本」（ADMIN-US-236 步骤二）的浏览器用例：导出 → 预检 → 移除并重新载入 → 放回 → 核对清单，以及中断后继续、
 * 没有编辑权时的出路与修复期间另一个标签页的遮罩。按 D-30 只在 React（`react`、`react-en`）上验收。
 *
 * 「需要重新载入」的条目由用例注入：直接写进这一页的需要处理存储（与控制器登记的同一个形状，`localCopyItem()`）再刷新页面；导入被拒
 * 与版本图损坏本身的检测由单测钉住（`team-tasks.spec.ts`、`controller.spec.ts`），这里只验修复。读不出的分支（AC#7）要版本图损坏的
 * 浏览器注入入口，还没有，不在这里。
 *
 * testid：条目 `attention-item[data-kind="local-copy"][data-subkind="reload"]`、动作 `attention-action[data-action="reload"]`；
 * 修复对话框 `repair-dialog`、当前步骤 `repair-step[data-step]`、进度 `repair-progress`、确认框各行 `repair-confirm-kept`
 * （`data-records`）/`repair-confirm-tabs`（`data-tabs`）/`repair-confirm-lost`、开始 `repair-start`、预检拦下 `repair-blocked`
 * 与再试一次 `repair-precheck-retry`、没有编辑权 `repair-forbidden`/`repair-abandon-continue`/`repair-abandon-confirm`、取消
 * `repair-cancel`、失败 `repair-failure`/`repair-resume`、核对清单行 `repair-check-row[data-state]`、「我已核对」`repair-check-ack`、
 * 完成 `repair-done`/`repair-close`；中断后的遮罩 `space-gate[data-reason="repairing"]` 与 `repair-gate-resume`。
 */

const myChanges = (page: Page) => page.getByTestId('my-changes');
const reloadItem = (page: Page) =>
  myChanges(page).locator('[data-testid="attention-item"][data-kind="local-copy"][data-subkind="reload"]');
const reloadAction = (page: Page) => reloadItem(page).locator('[data-testid="attention-action"][data-action="reload"]');
const repair = (page: Page) => page.getByTestId('repair-dialog');
const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const checkRows = (page: Page, state?: string) =>
  repair(page).locator(
    state ? `[data-testid="repair-check-row"][data-state="${state}"]` : '[data-testid="repair-check-row"]'
  );

/**
 * 注入一条「本机副本与云端对不上，需要重新载入」的条目（导入时改前值对不上）：写进这一页当前账号与工作台的需要处理存储，刷新后
 * 「我的修改」页的需要处理里出现它。
 */
async function injectReload(page: Page, unpushed: number, branches: readonly string[]) {
  const item = localCopyItem({
    subkind: 'reload',
    unfinished: false,
    cause: 'precondition_mismatch',
    at: Date.now(),
    unpushed,
    branches: [...branches],
    current: null,
    branchId: null,
    commitId: null
  });
  await page.evaluate(item => {
    const key = Object.keys(localStorage).find(name => name.startsWith('admin-collaboration-workbench-v1:'));
    if (!key) throw new Error('这一页还没进入过工作台');
    const [userId] = JSON.parse(key.slice(key.indexOf(':') + 1)) as [string];
    const workbench = JSON.parse(localStorage.getItem(key)!) as { teamId: string; appId: string };
    const tag = JSON.stringify([userId, workbench.teamId, workbench.appId]);
    localStorage.setItem(`admin-collaboration-attention-v1:${tag}:${item.id}`, JSON.stringify(item));
  }, item);
  await page.reload();
  await enterWorkbench(page);
}

/** 打开「我的修改」页，点条目上的「重新载入本机副本」：先下载清单（交回下载），停在确认或要用户决定的那一步。 */
async function startReload(page: Page) {
  await openView(page, '我的修改');
  await expect(reloadItem(page)).toBeVisible();
  const download = page.waitForEvent('download');
  await reloadAction(page).click();
  await expect(repair(page)).toBeVisible();
  return download;
}

/**
 * 编辑者（主干保护：无需审核）：分支「甲」推送过、另有 2 条未推送的修改；分支「乙」仅在此设备、有 3 条修改；分支「丙」仅在此设备、
 * 起过名、没有修改。停在「甲」上。
 */
async function damagedCopy(page: Page) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '甲');
  await createRecord(page, '资产分类', { 分类名: '已推送' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '甲一' });
  await editRecord(page, '资产分类', ['name', '已推送'], { 分类名: ['已推送', '已推送（改）'] });
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙一' });
  await createRecord(page, '资产分类', { 分类名: '乙二' });
  await createRecord(page, '资产分类', { 分类名: '乙三' });
  await createTask(page, '丙');
  await openBranch(page, '甲');
  await expect(pushableBadge(page)).toHaveText('2');
  return fixture;
}

test(
  '重新载入：先下载可读清单，确认框写明保留 5 项修改与涉及的分支、不会保留最近活动；移除并重新载入后「甲」从云端取回并带着 2 条修改、「乙」在原起点重建并带着 3 条、「丙」名称不变；位置回到「甲」，核对清单逐条「已放回」，条目消失（AC#4、AC#11）',
  bilingual,
  async ({ page }) => {
    await damagedCopy(page);
    await injectReload(page, 5, ['甲', '乙']);
    const download = await startReload(page);
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
    // 可读清单：涉及 5 条记录，带字段的改前与改后
    const lines = (await readFile((await (await download).path())!, 'utf8'))
      .replace(new RegExp(String.raw`^\uFEFF`), '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe([t('分支'), t('实体'), t('记录'), t('操作'), t('字段'), t('改前'), t('改后')].join(','));
    expect(new Set(lines.slice(1).map(line => line.split(',').slice(0, 3).join(','))).size).toBe(5);
    expect(lines.some(line => line.endsWith(',已推送,已推送（改）'))).toBe(true);
    for (const name of ['甲一', '乙一', '乙二', '乙三']) expect(lines.join('\n')).toContain(name);
    await expect(repair(page).getByTestId('repair-confirm-kept')).toHaveAttribute('data-records', '5');
    await expect(repair(page).getByTestId('repair-confirm-kept')).toContainText('甲');
    await expect(repair(page).getByTestId('repair-confirm-kept')).toContainText('乙');
    await expect(repair(page).getByTestId('repair-confirm-lost')).toContainText(t('不会保留的本机状态：最近活动'));
    await repair(page).getByTestId('repair-start').click();
    await expect(repair(page).getByTestId('repair-progress')).toBeVisible();
    await expect(repair(page).getByTestId('repair-done')).toBeVisible({ timeout: 60_000 });
    await expect(checkRows(page)).toHaveCount(5);
    await expect(checkRows(page, 'restored')).toHaveCount(5);
    await repair(page).getByTestId('repair-close').click();
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '甲' }));
    await expect(pushableBadge(page)).toHaveText('2');
    await openView(page, '我的修改');
    await expect(reloadItem(page)).toHaveCount(0);
    await openBranch(page, '乙');
    await expect(pushableBadge(page)).toHaveText('3');
    expect(await branchMenuNames(page)).toEqual(expect.arrayContaining(['甲', '乙', '丙']));
  }
);

test('重新载入后某条修改的改前值与云端对不上：标「需核对」、并排列出改前改后与当前值，不自动写入；其余照常放回；逐条点「我已核对」之后才完成（AC#5）', async ({
  page,
  browser,
  baseURL
}) => {
  await damagedCopy(page);
  // 另一台设备（同一账号）把「已推送」改成别的值并推送：此设备那条修改的改前值与云端对不上了
  const elsewhere = await anotherDevice(browser, page, baseURL);
  const other = await elsewhere.newPage();
  await other.goto('/');
  await enterWorkbench(other);
  await openBranch(other, '甲');
  await editRecord(other, '资产分类', ['name', '已推送'], { 分类名: ['已推送', '另一台设备改的'] });
  await pushBranch(other);
  await elsewhere.close();
  await injectReload(page, 5, ['甲', '乙']);
  const download = await startReload(page);
  // 下载的清单里保留这条修改
  expect(await readFile((await (await download).path())!, 'utf8')).toContain('已推送（改）');
  await repair(page).getByTestId('repair-start').click();
  await expect(checkRows(page, 'needs-review')).toHaveCount(1, { timeout: 60_000 });
  await expect(checkRows(page, 'restored')).toHaveCount(4);
  const review = checkRows(page, 'needs-review');
  await expect(review).toContainText('已推送（改）');
  await expect(review).toContainText('另一台设备改的');
  await expect(review).toContainText(t('仍需要这项修改时，到实体页手动改；这里不会自动写入'));
  await expect(repair(page).getByTestId('repair-close')).toBeDisabled();
  await review.getByTestId('repair-check-ack').click();
  await expect(repair(page).getByTestId('repair-done')).toBeVisible();
  await repair(page).getByTestId('repair-close').click();
  // 那条没有写入：「甲」上只剩 1 条未推送的修改
  await expect(pushableBadge(page)).toHaveText('1');
});

test('重新载入进行到一半时断网：写明原因、可继续；刷新后进入工作台起 repairing 遮罩、实体页不可编辑；联网后点继续修复，结果与一次完成相同（AC#6）', async ({
  page
}) => {
  await damagedCopy(page);
  await injectReload(page, 5, ['甲', '乙']);
  await startReload(page);
  // 移除之后的首次载入被掐断：下发请求一律失败
  await page.context().route(downloadRoutes, route => route.abort('internetdisconnected'));
  await repair(page).getByTestId('repair-start').click();
  await expect(repair(page).getByTestId('repair-failure')).toBeVisible({ timeout: 60_000 });
  await expect(repair(page).getByTestId('repair-resume')).toBeVisible();
  await page.context().unroute(downloadRoutes);
  await page.reload();
  await expect(gate(page)).toHaveAttribute('data-reason', 'repairing', { timeout: 60_000 });
  await expect(gate(page)).toContainText(t('本机副本修复未完成'));
  await expect(gate(page)).not.toContainText(t('离开此空间'));
  // 需要处理里的条目仍在，标明修复未完成，动作是「继续修复」
  await expect
    .poll(() =>
      page.evaluate(() => {
        const key = Object.keys(localStorage).find(
          name => name.startsWith('admin-collaboration-attention-v1:') && name.endsWith(':local-copy:reload')
        );
        const item =
          key ? (JSON.parse(localStorage.getItem(key)!) as { reason: string; actions: { id: string }[] }) : null;
        return item && { reason: item.reason, actions: item.actions.map(action => action.id) };
      })
    )
    .toEqual({
      reason: '本机副本修复未完成：导出的修改仍在此设备上，修复完成之前不能编辑；点继续修复，结果与一次做完相同',
      actions: ['resume']
    });
  await gate(page).getByTestId('repair-gate-resume').click();
  await expect(repair(page).getByTestId('repair-done')).toBeVisible({ timeout: 60_000 });
  await expect(checkRows(page, 'restored')).toHaveCount(5);
  await repair(page).getByTestId('repair-close').click();
  await expect(gate(page)).toHaveCount(0);
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '甲' }));
  await expect(pushableBadge(page)).toHaveText('2');
});

test(
  '两个标签页：乙有未保存的输入时第一次点停在预检、写明是哪个标签页、乙的输入不丢；乙保存后再点，确认框写明另有 1 个标签页；修复期间乙被遮住，完成后乙不刷新即恢复，两页都能拉取与推送（AC#8 重新载入的部分）',
  bilingual,
  async ({ page }) => {
    await damagedCopy(page);
    await injectReload(page, 5, ['甲', '乙']);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '甲' }), { timeout: 20_000 });
    // 进入工作台停在首页的实体（资产）上：乙的表单开在资产分类上
    await entityTab(other, '资产分类');
    await unsavedForm(other, '乙标签页的输入');
    await startReload(page);
    await expect(repair(page).getByTestId('repair-blocked')).toBeVisible({ timeout: 30_000 });
    await expect(repair(page).getByTestId('repair-start')).toHaveCount(0);
    await other.getByRole('button', { name: t('保存'), exact: true }).click();
    await expect(other.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
    await repair(page).getByTestId('repair-precheck-retry').click();
    // 再试一次同样要走完一遍预检（读工作台列表、确认待确认请求、问其他标签页），与第一次预检一样等足 30 秒
    await expect(repair(page).getByTestId('repair-confirm-tabs')).toHaveAttribute('data-tabs', '1', {
      timeout: 30_000
    });
    await repair(page).getByTestId('repair-start').click();
    await expect(gate(other)).toHaveAttribute('data-reason', 'busy', { timeout: 30_000 });
    await expect(repair(page).getByTestId('repair-done')).toBeVisible({ timeout: 60_000 });
    await repair(page).getByTestId('repair-close').click();
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '甲' }), { timeout: 30_000 });
    // 乙保存的那条在修复前已存进「甲」：放回时一并回来
    await expect(pushableBadge(page)).toHaveText('3');
    await pushBranch(page);
    await pullBranch(other);
  }
);

/** 管理员把编辑者降为只读（只有查看权）。 */
async function demoteEditor(browser: Browser, baseURL: string | undefined, fixture: RoleFixture) {
  const context = await browser.newContext({ baseURL });
  const admin = await context.newPage();
  await login(admin, await freshOtp(admin.request, fixture.accounts.admin));
  await enterWorkbench(admin);
  const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  const [membership] = await rows<{ generation: number }>(
    admin,
    stack,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
  );
  const permissions: Permission[] = ['read'];
  await act(admin, fixture.workbench, {
    type: 'member',
    userId: fixture.accounts.editor.id,
    permissions,
    active: true,
    expectedGeneration: membership!.generation
  });
  await context.close();
}

test('降为只读成员、分支上还有降权前的修改：先下载清单再停在导出一步，写明放不回原分支与两条出路；取消零变化、条目仍在；放弃并二次确认后才重新载入，完成后 ↑N 为 0、核对清单标「已放弃」（AC#10）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '甲');
  await createRecord(page, '资产分类', { 分类名: '降权前一' });
  await createRecord(page, '资产分类', { 分类名: '降权前二' });
  await demoteEditor(browser, baseURL, fixture);
  await injectReload(page, 2, ['甲']);
  const download = await startReload(page);
  await download;
  await expect(repair(page).getByTestId('repair-forbidden')).toContainText(
    t(
      '没有编辑权时这 {v0} 项修改放不回原分支。可以放弃这些修改后继续（已下载的清单文件仍在），或取消、恢复编辑权后再修复',
      { v0: 2 }
    )
  );
  await repair(page).getByTestId('repair-cancel').click();
  await expect(repair(page)).toHaveCount(0);
  await expect(reloadItem(page)).toBeVisible();
  await reloadAction(page).click();
  await repair(page).getByTestId('repair-abandon-continue').click();
  await repair(page).getByTestId('repair-abandon-confirm').click();
  await repair(page).getByTestId('repair-start').click();
  await expect(repair(page).getByTestId('repair-done')).toBeVisible({ timeout: 60_000 });
  await expect(checkRows(page, 'abandoned')).toHaveCount(2);
  await repair(page).getByTestId('repair-close').click();
  await expect(pushableBadge(page)).toHaveCount(0);
});

test(
  '没有未推送修改的只读成员重新载入：不下载清单、没有放回，确认框写明只移除并从云端重新载入；完成后核对清单为空、数据与云端主干一致，条目消失（AC#9）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '主干一', insertCategory('主干一'));
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await injectReload(page, 0, []);
    await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '主干二', insertCategory('主干二'));
    await admin.context.close();
    let downloads = 0;
    page.on('download', () => (downloads += 1));
    await openView(page, '我的修改');
    await expect(reloadItem(page)).toContainText(t('本机副本与云端对不上，需要重新载入；此设备没有未推送的修改'));
    await reloadAction(page).click();
    const kept = repair(page).getByTestId('repair-confirm-kept');
    await expect(kept).toHaveAttribute('data-records', '0', { timeout: 30_000 });
    await expect(kept).toContainText(t('此设备没有未推送的修改：只移除并从云端重新载入'));
    await expect(repair(page).getByTestId('repair-forbidden')).toHaveCount(0);
    await repair(page).getByTestId('repair-start').click();
    await expect(repair(page).getByTestId('repair-done')).toBeVisible({ timeout: 60_000 });
    await expect(checkRows(page)).toHaveCount(0);
    await repair(page).getByTestId('repair-close').click();
    expect(downloads).toBe(0);
    await expect(pushableBadge(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', ['主干一', '主干二']);
    await openView(page, '我的修改');
    await expect(reloadItem(page)).toHaveCount(0);
  }
);
