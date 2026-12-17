import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  anotherDevice,
  branchChip,
  checkUpdates,
  closeBranchMenu,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  entityTab,
  expectList,
  expectUnpushed,
  field,
  holdRealtime,
  insertCategory,
  login,
  mergedElsewhere,
  openBranch,
  openBranchMenu,
  openView,
  pullBranch,
  pushBranch,
  pushRound,
  renameCategory,
  syncAction,
  syncCheckedAt,
  syncGroup,
  t,
  tPattern,
  unsavedForm
} from '../support/index.js';

/**
 * 顶栏显式拉取的落地方式与出错路径（ADMIN-US-230 AC#4～AC#7、AC#10～AC#12）的三端用例：三个 Playwright 项目跑同一份文件。
 * 主干的新版本由合并者在另一个浏览器上下文里绕过界面一键合并（`mergedElsewhere`），不经过被测页面。
 */

const pullable = (page: Page) => syncGroup(page).getByTestId('sync-pullable-count');
const myChanges = (page: Page) => page.getByTestId('space-my-changes').first();
const divergedItem = (page: Page) => page.locator('[data-testid="attention-item"][data-kind="diverged"]');

/** 合并者在另一个上下文里，供绕过界面合并主干版本。 */
async function mergerSide(fixture: RoleFixture, browser: Parameters<typeof accountContext>[0], baseURL?: string) {
  return accountContext(browser, baseURL, fixture.accounts.merger);
}

/** 芯片写明落后 `count` 个主干版本（D-35：分支菜单是纯列表，不写说明）；下一步是继续修改并推送（AC#3、AC#4）。 */
async function expectBehind(page: Page, count: number) {
  await expect(page.getByTestId('branch-chip-behind')).toContainText(t('落后 {v0}', { v0: count }), {
    timeout: 30_000
  });
  const menu = await openBranchMenu(page);
  await expect(menu.getByTestId('branch-behind')).toHaveCount(0);
  await expect(menu.getByTestId('branch-context')).toHaveCount(0);
  await closeBranchMenu(page);
}

/** 选分支菜单里的「主干」。 */
async function toTrunk(page: Page) {
  const menu = await openBranchMenu(page);
  await menu.locator('[data-testid="branch-menu-item"][data-branch-state="trunk"]').click();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
}

test('分支已推送、或仅在此设备但与主干新版本同字段冲突时拉取：修改与分支上的版本原样保留、没有字段被覆盖；↓ 归零，芯片写明落后数，刷新后仍在；选「主干」看到最新主干，切回原分支修改与落后数都在（AC#4）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const merger = await mergerSide(fixture, browser, baseURL);
  const shared = randomUUID();
  await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '起点', insertCategory('共同的', shared));
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await expectList(page, '资产分类', 'name', ['共同的']);
  // 已推送的分支
  await createTask(page, '已推送');
  await createRecord(page, '资产分类', { 分类名: '推送过的' });
  await pushBranch(page);
  // 仅在此设备、与主干新版本同字段冲突的分支
  await createTask(page, '有冲突');
  await editRecord(page, '资产分类', ['name', '共同的'], { 分类名: ['共同的', '我改的'] });
  await expectUnpushed(page, 1);
  // 同事把同一条记录的同一字段改成别的值并合并进主干
  await mergedElsewhere(
    merger.page,
    fixture,
    fixture.accounts.merger.id,
    '同事改名',
    renameCategory(shared, '共同的', '同事改的')
  );
  await merger.context.close();
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await pullBranch(page);
  await expect(pullable(page)).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['我改的']);
  await expectUnpushed(page, 1);
  await expectBehind(page, 1);
  await page.reload();
  await enterWorkbench(page);
  await expectBehind(page, 1);
  await expectList(page, '资产分类', 'name', ['我改的']);
  await toTrunk(page);
  await expectList(page, '资产分类', 'name', ['同事改的']);
  await openBranch(page, '有冲突');
  await expectList(page, '资产分类', 'name', ['我改的']);
  await expectBehind(page, 1);
  // 已推送的分支：分支上的版本原样保留，同样写明落后 1 个主干版本
  await openBranch(page, '已推送');
  await expectList(page, '资产分类', 'name', ['共同的', '推送过的']);
  await expectBehind(page, 1);
});

test('当前分支已推送、另一台设备向它又推送了 1 个版本，本机没有修改：拉取快进到云端头，列表显示那个版本的数据，↑ 仍为 0；再拉取不产生新版本（AC#5 第一种）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '跨设备');
  await createRecord(page, '资产分类', { 分类名: '本机推送的' });
  await pushBranch(page);
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, '跨设备');
  await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
  await pushBranch(device);
  await other.close();
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await pullBranch(page);
  await expectList(page, '资产分类', 'name', ['本机推送的', '另一台设备的']);
  await expectUnpushed(page, 0);
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
  await expect(pullable(page)).toHaveCount(0);
  // 再检查一次：检查成功不弹结果提示（照 GitHub Desktop 的 Fetch origin），↓ 仍为 0
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await expect(pullable(page)).toHaveCount(0);
});

test('当前分支已推送、另一台设备向它又推送了 1 个版本，本机有 2 项已保存的修改（其中一条与云端同字段不同值）：拉取不快进、修改原样保留，需要处理里登记一条分叉条目写明两边各有什么与两条出路，↑2 不变；刷新后仍在、再拉取不重复（AC#5 第三种、AC#10）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '各改各的');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await pushBranch(page);
  // 另一台设备把记录甲改名并推送
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, '各改各的');
  await editRecord(device, '资产分类', ['name', '甲'], { 分类名: ['甲', '另一台设备的甲'] });
  await pushBranch(device);
  await other.close();
  // 本机：记录甲改成别的值，另新增记录乙
  await editRecord(page, '资产分类', ['name', '甲'], { 分类名: ['甲', '本机的甲'] });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await expectUnpushed(page, 2);
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await pullBranch(page);
  await expectList(page, '资产分类', 'name', ['本机的甲', '乙']);
  await expectUnpushed(page, 2);
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  await openView(page, '我的修改');
  await expect(divergedItem(page)).toHaveCount(1);
  await expect(divergedItem(page)).toContainText(
    t('这条分支在另一台设备上推送了 {v0} 个版本，本机也有 {v1} 项云端没有的修改', { v0: 1, v1: 2 })
  );
  await expect(divergedItem(page).locator('[data-testid="attention-action"][data-action="fork"]')).toBeVisible();
  await expect(
    divergedItem(page).locator('[data-testid="attention-action"][data-action="discard-follow"]')
  ).toBeVisible();
  await page.reload();
  await enterWorkbench(page);
  await openView(page, '我的修改');
  await expect(divergedItem(page)).toHaveCount(1);
  await expect(myChanges(page).getByTestId('sync-attention-count')).toHaveText('1');
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(divergedItem(page)).toHaveCount(1);
});

test('当前分支已推送、另一台设备向它又推送了 1 个版本，本机有一个没传上去的版本：拉取不快进、主干照常落地，本机与云端都不被覆盖，需要处理里一条分叉条目；再拉取不重复（AC#5 第二种）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '没传完');
  await createRecord(page, '资产分类', { 分类名: '起点' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '存成了版本的' });
  // 让这一批上传得到明确的拒绝：版本已在本机存成、云端没有收到，成为没传上去的版本
  const pattern = '**/collaboration-api/workspaces/*/*/commands';
  let refused = false;
  await page.route(pattern, async route => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (refused || body?.type !== 'upload') return route.fallback();
    refused = true;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'stale', message: '版本已变化，请刷新后重试', details: {} })
    });
  });
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await page.unroute(pattern);
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, '没传完');
  await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
  await pushBranch(device);
  await other.close();
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await pullBranch(page);
  await expectList(page, '资产分类', 'name', ['起点', '存成了版本的']);
  await expectUnpushed(page, 1);
  await openView(page, '我的修改');
  await expect(divergedItem(page)).toHaveCount(1);
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(divergedItem(page)).toHaveCount(1);
});

test('有未推送的修改时检查更新：执行一次检查、不弹结果提示、更新上次检查时间，按钮仍是「推送 ↑1」；实时连接中断期间主干前进 2 个版本，恢复连接后不需操作 ↓ 重算为 2；离线时入口停用，徽标保留上次的数值并标明上次检查时间（AC#6）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const realtime = await holdRealtime(page);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '检查更新');
  await createRecord(page, '资产分类', { 分类名: '未推送的' });
  const before = (await syncCheckedAt(page).getAttribute('data-checked-at'))!;
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  await expect.poll(async () => (await syncCheckedAt(page).getAttribute('data-checked-at'))! > before).toBe(true);
  // 实时连接中断期间主干前进 2 个版本
  realtime.mute({ pinWorkspaceRow: true });
  const merger = await mergerSide(fixture, browser, baseURL);
  for (const name of ['中断期间一', '中断期间二'])
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, name, insertCategory(name));
  await merger.context.close();
  await expect(pullable(page)).toHaveCount(0);
  realtime.unmute();
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect(pullable(page)).toHaveText('2', { timeout: 30_000 });
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
  // 离线：入口停用并写明原因，徽标保留 2；上次检查时间在底部状态栏（同步按钮的悬停提示只写停用原因）
  await page.context().setOffline(true);
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(pullable(page)).toHaveText('2');
  await expect(syncCheckedAt(page)).toHaveText(new RegExp(t('上次检查：{v0}', { v0: '.+' })));
  await page.context().setOffline(false);
});

/** 拉取主干时每页一个版本：改写下发请求（`admin_commit_exchange`）的页大小，↓N 跨多页。 */
async function onePerPage(context: BrowserContext) {
  await context.route('**/rest/v1/rpc/admin_commit_exchange', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue({ postData: JSON.stringify({ ...body, p_limit: 1 }) });
  });
}

test('拉取到一半断网（每页一个版本，↓2 跨两页）：停在拉取前的位置，已落地的版本不回退，↓ 显示剩余数量并写明原因；联网后再拉取只补齐剩余版本、每个版本只落地一次（AC#7 中途断网）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const merger = await mergerSide(fixture, browser, baseURL);
  for (const name of ['第一页', '第二页'])
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, name, insertCategory(name));
  await merger.context.close();
  await expect(pullable(page)).toHaveText('2', { timeout: 30_000 });
  await onePerPage(page.context());
  // 第二页的下发断网：第一页落地之后才断
  let pages = 0;
  await page.route('**/rest/v1/rpc/admin_commit_exchange', async route => {
    pages += 1;
    if (pages === 2) return route.abort('internetdisconnected');
    return route.fallback();
  });
  const round = Number(await syncGroup(page).getAttribute('data-sync-round'));
  await syncAction(page).click();
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
  const result = page.getByTestId('sync-result');
  await expect(result).toHaveAttribute('data-kind', 'failure');
  await expect(result).toHaveText(tPattern('拉取没有完成：{v0}。可以再拉取一次', { v0: '.+' }));
  // 仍停在拉取前的位置（列表是拉取前的数据）；第一页已落到本机主干、不回退，↓ 只剩第二页
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await expectList(page, '资产分类', 'name', []);
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await page.unroute('**/rest/v1/rpc/admin_commit_exchange');
  await pullBranch(page);
  await expectList(page, '资产分类', 'name', ['第一页', '第二页']);
  await expect(pullable(page)).toHaveCount(0);
});

test('↓25（主干的 25 个版本由两位同事分别合并），位置是「主干」：拉取后提示写明拉取了 25 个版本，逐条列出最近 20 个并写明还有 5 个，增删改按全部 25 个统计，↓ 归零（AC#11）', async ({
  page,
  browser,
  baseURL
}) => {
  test.slow();
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const colleagues = [
    { side: await mergerSide(fixture, browser, baseURL), id: fixture.accounts.merger.id },
    { side: await accountContext(browser, baseURL, fixture.accounts.admin), id: fixture.accounts.admin.id }
  ];
  for (let index = 0; index < 25; index += 1) {
    const colleague = colleagues[index % colleagues.length]!;
    const name = `第${index + 1}个`;
    await mergedElsewhere(colleague.side.page, fixture, colleague.id, name, insertCategory(name));
  }
  for (const colleague of colleagues) await colleague.side.context.close();
  await expect(pullable(page)).toHaveText('25', { timeout: 60_000 });
  await pullBranch(page);
  const result = page.getByTestId('sync-result');
  await expect(result).toContainText(t('已拉取 {v0} 个主干版本', { v0: 25 }));
  await expect(result.getByTestId('pull-version')).toHaveCount(20);
  await expect(result).toContainText(t('新增 {v0} 条、修改 {v1} 条、删除 {v2} 条记录', { v0: 25, v1: 0, v2: 0 }));
  await expect(result).toContainText(t('还有 {v0} 个版本，可在历史里查看', { v0: 5 }));
  await expect(pullable(page)).toHaveCount(0);
});

test('本机库已下线（ADMIN-US-267）：账号菜单没有进入本机库页面的入口；停在工作台时主干又前进 1 个版本，同步按钮重算为「拉取 ↓3」，没有版本自动落到本机（AC#12）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const merger = await mergerSide(fixture, browser, baseURL);
  for (const name of ['之前一', '之前二'])
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, name, insertCategory(name));
  await expect(pullable(page)).toHaveText('2', { timeout: 30_000 });
  await accountMenu(page).click();
  await expect(page.getByTestId('account-device-data')).toBeVisible();
  await expect(page.getByTestId('account-local-data')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '其间', insertCategory('其间'));
  await merger.context.close();
  await expect(pullable(page)).toHaveText('3', { timeout: 30_000 });
  await expectList(page, '资产分类', 'name', []);
});

test('本机拒绝导入（注入：本机主干的数据与云端版本的改前值对不上）：不导入任何版本，回到拉取前的位置、修改都在；提示写明本机副本与云端对不上、拉取已停止、修改仍可继续编辑与推送；需要处理里一条重新载入条目；之后保存与推送照常（AC#7 本机拒绝导入）', async ({
  page,
  browser,
  baseURL
}) => {
  // 注入只在用例打开开关之后生效一次：首次载入同样向主干镜像导入，不能把注入消耗掉
  await page.addInitScript(key => {
    Object.assign(globalThis, {
      __rejectMirrorImport: false,
      [key]: {
        'mirror-import': () => {
          const flags = globalThis as unknown as { __rejectMirrorImport: boolean };
          if (!flags.__rejectMirrorImport) return null;
          flags.__rejectMirrorImport = false;
          return { ok: false, reason: 'precondition_mismatch', commitId: 'injected' };
        }
      }
    });
  }, testPointsKey);
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '我的修改' });
  await expectUnpushed(page, 1);
  const merger = await mergerSide(fixture, browser, baseURL);
  await mergedElsewhere(
    merger.page,
    fixture,
    fixture.accounts.merger.id,
    '主干的新版本',
    insertCategory('主干的新版本')
  );
  await merger.context.close();
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await page.evaluate(() => Object.assign(globalThis, { __rejectMirrorImport: true }));
  const group = syncGroup(page);
  const round = Number(await group.getAttribute('data-sync-round'));
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
  await syncAction(page).click();
  await expect(group).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
  const result = page.getByTestId('sync-result');
  await expect(result).toHaveAttribute('data-kind', 'failure');
  await expect(result).toContainText(
    '拉取已停止：本机副本与云端对不上，需要重新载入。修改都在此设备，仍可继续编辑与推送；在「我的修改」页的需要处理里修复本机副本'
  );
  // 不导入任何版本：仍在拉取前的分支上，修改都在，↓1 不变
  await expect(branchChip(page)).toContainText('分支：调价');
  await expectList(page, '资产分类', 'name', ['我的修改']);
  await expectUnpushed(page, 1);
  await expect(pullable(page)).toHaveText('1');
  await openView(page, '我的修改');
  await expect(
    page.locator('[data-testid="attention-item"][data-kind="local-copy"][data-subkind="reload"]')
  ).toBeVisible();
  // 修改仍可继续编辑与推送：同步按钮停在推送态（拉取停用到修复为止）
  await openView(page, '分支');
  await createRecord(page, '资产分类', { 分类名: '之后又保存的' });
  await expectUnpushed(page, 2);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  await expectUnpushed(page, 0);
});

test('有未保存的输入时点拉取：被拦下，焦点移到该表单并提示先保存或取消；输入、列表与 ↓N 不变，不计一轮（AC#7 未保存输入）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '我的修改' });
  const merger = await mergerSide(fixture, browser, baseURL);
  await mergedElsewhere(
    merger.page,
    fixture,
    fixture.accounts.merger.id,
    '主干的新版本',
    insertCategory('主干的新版本')
  );
  await merger.context.close();
  await expect(pullable(page)).toHaveText('1', { timeout: 30_000 });
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
  await entityTab(page, '资产分类');
  await unsavedForm(page, '还没保存的');
  // 焦点先离开表单，才看得出是拉取把它移回去的
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const group = syncGroup(page);
  const round = await group.getAttribute('data-sync-round');
  // 表单是模态对话框，鼠标点不到顶栏：直接派发点击，走真实的点击处理
  await syncAction(page).dispatchEvent('click');
  await expect(page.getByText('先在编辑界面里保存或取消未保存的输入', { exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const focused = document.activeElement;
        return !!focused?.matches('input, textarea, select') && !!focused.closest('[role="dialog"], dialog');
      })
    )
    .toBe(true);
  await expect(field(page, '分类名').locator('input')).toHaveValue('还没保存的');
  await expect(group).toHaveAttribute('data-sync-round', round!);
  await expect(pullable(page)).toHaveText('1');
  // 取消输入之后：列表与 ↓N 都没变，仍在原分支上
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('tab', { name: '基本信息', exact: true })).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['我的修改']);
  await expect(pullable(page)).toHaveText('1');
  await expect(branchChip(page)).toContainText('分支：调价');
});
