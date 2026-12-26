import type { ChangeSet } from '@aiao/rx-collaboration/testing/e2e';
import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  accountContext,
  branchChip,
  closeBranchMenu,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  expectList,
  expectUnpushed,
  insertCategory,
  listRecords,
  login,
  mergedElsewhere,
  mergeToMain,
  openBranch,
  openBranchMenu,
  pullBranch,
  pushBranch,
  recordValue,
  renameCategory,
  syncAction,
  syncCheckedAt,
  syncGroup
} from '../support/index.js';

/** 一条分类的变更单元（新增、修改或删除）。 */
const categoryUnit = (
  id: string,
  operation: ChangeSet['operation'],
  patch: ChangeSet['patch'],
  inversePatch: ChangeSet['inversePatch']
): ChangeSet => ({ namespace: 'assets', entity: 'AssetCategory', entityId: id, operation, patch, inversePatch });

/**
 * 顶栏显式拉取：主干落地并立即可见（ADMIN-US-230）的三端用例：三个 Playwright 项目跑同一份文件。
 */

test('另一账号合并之后不需操作「拉取」变为 ↓1、刷新后仍在；点拉取后不刷新即看到新数据，↓ 归零（AC#1、AC#2）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const context = await browser.newContext({ baseURL });
  const viewer = await context.newPage();
  await login(viewer, fixture.accounts.viewer);
  await enterWorkbench(viewer);
  await expect(branchChip(viewer)).toHaveAttribute('data-branch-state', 'trunk');
  const pullable = syncGroup(viewer).getByTestId('sync-pullable-count');
  await expect(pullable).toHaveCount(0);
  // 原来的「刷新团队状态」「拉取远端版本」按钮都已下线（AC#9）
  for (const retired of ['刷新团队状态', '拉取远端版本'])
    await expect(viewer.getByRole('button', { name: retired })).toHaveCount(0);
  await expect(syncCheckedAt(viewer)).toHaveAttribute('data-checked-at', /T/, { timeout: 30_000 });
  const checkedBefore = (await syncCheckedAt(viewer).getAttribute('data-checked-at'))!;
  // 合并者在另一个上下文里保存、推送并一键合并到主干（无需审核、有合并权，ADMIN-US-262 步骤四）
  await login(page, fixture.accounts.merger);
  await enterWorkbench(page);
  await createRecord(page, '资产分类', { 分类名: '合并后可见' });
  await pushBranch(page);
  await mergeToMain(page);
  // 只读成员不需操作：↓1，上次检查时间更新；列表、↑N 与芯片不变
  await expect(pullable).toHaveText('1', { timeout: 30_000 });
  await expect
    .poll(async () => (await syncCheckedAt(viewer).getAttribute('data-checked-at'))! > checkedBefore)
    .toBe(true);
  await expectList(viewer, '资产分类', 'name', []);
  await expect(syncGroup(viewer).getByTestId('sync-pushable-count')).toHaveCount(0);
  await expect(branchChip(viewer)).toHaveAttribute('data-branch-state', 'trunk');
  await viewer.reload();
  await expect(pullable).toHaveText('1', { timeout: 30_000 });
  await expectList(viewer, '资产分类', 'name', []);
  await pullBranch(viewer);
  const result = viewer.getByTestId('sync-result');
  await expect(result).toContainText('已拉取 1 个主干版本');
  await expectList(viewer, '资产分类', 'name', ['合并后可见']);
  await expect(pullable).toHaveCount(0);
  await expect(branchChip(viewer)).toHaveAttribute('data-branch-state', 'trunk');
  // 摘要：主干版本写「合并：〈变更请求标题〉」并标合并人与时间，没有服务端的英文前缀；增删改条数；结果提示带落地后的主干头
  const merger = fixture.accounts.merger.email;
  await expect(result).toContainText('新增 1 条、修改 0 条、删除 0 条记录');
  const version = result.getByTestId('pull-version');
  await expect(version).toHaveCount(1);
  await expect(version).toContainText(`合并：${merger.split('@')[0]}的修改`);
  await expect(version).toContainText(`合并人：${merger}`);
  await expect(version).not.toContainText('Merge');
  await expect(version.locator('time')).toHaveCount(1);
  await expect(version).toHaveAttribute('data-version-id', (await result.getAttribute('data-main-head'))!);
  await expect(syncCheckedAt(viewer)).toHaveAttribute('data-checked-at', /T/);
  // 「查看本次更新」：当前列表只显示本次新增或修改的记录
  await result.getByTestId('pull-show-updates').click();
  await expect(viewer).toHaveURL(/[?&]filter=/);
  await expectList(viewer, '资产分类', 'name', ['合并后可见']);
  await context.close();
});

test('没有新版本时同步仅更新页脚时间，离线时入口解释停用原因（AC#6）', async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const pull = syncAction(page);
  await expect(syncCheckedAt(page)).toHaveAttribute('data-checked-at', /T/, { timeout: 30_000 });
  const before = (await syncCheckedAt(page).getAttribute('data-checked-at'))!;
  await pullBranch(page);
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await expect(page.getByTestId('sync-result').getByTestId('pull-version')).toHaveCount(0);
  await expect.poll(async () => (await syncCheckedAt(page).getAttribute('data-checked-at'))! > before).toBe(true);
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await page.context().setOffline(true);
  await expect(pull).toHaveAttribute('aria-disabled', 'true');
  await page.context().setOffline(false);
});

test('分支上有修改时拉取：修改原样保留，芯片显示落后（D-35：菜单里没有落后说明，状态与条数到分支页看）；刷新后仍在；在分支菜单里选「主干」后看到最新主干、没有落后数，切回分支落后数仍在（AC#3、AC#4）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  // 主干上有一条「共用」分类（名称与说明）；我在分支上改它的说明，同事在主干上改它的名称
  const shared = randomUUID();
  const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
  await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '登记共用分类', [
    categoryUnit(shared, 'insert', { name: '共用', description: '原说明' }, null)
  ]);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await pullBranch(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '我的修改' });
  await editRecord(page, '资产分类', ['name', '共用'], { 说明: ['原说明', '我的说明'] });
  await expectUnpushed(page, 2);
  // 合并者在另一个上下文里合并一个主干版本：新增一条，并把「共用」改名（与我改的不是同一字段）
  await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, '主干的新版本', [
    ...insertCategory('主干的新版本'),
    ...renameCategory(shared, '共用', '同事改的名')
  ]);
  await merger.context.close();
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
  await pullBranch(page);
  // 落后只写在芯片上（D-35），菜单是纯列表
  const menu = await openBranchMenu(page);
  await expect(menu.getByTestId('branch-behind')).toHaveCount(0);
  await expect(menu.getByTestId('branch-context')).toHaveCount(0);
  await closeBranchMenu(page);
  await expect(page.getByTestId('branch-chip-behind')).toContainText('落后 1');
  // 修改原样保留，列表仍是我分支上的数据：同事改的名称不带进来，我改的说明还在；↑2 与分支名不变
  await expectList(page, '资产分类', 'name', ['共用', '我的修改']);
  expect(await recordValue(page, '资产分类', ['name', '共用'], '说明')).toBe('我的说明');
  await expectUnpushed(page, 2);
  await expect(branchChip(page)).toContainText('分支：调价');
  await page.reload();
  await expect(page.getByTestId('branch-chip-behind')).toContainText('落后 1', { timeout: 30_000 });
  const reloaded = await openBranchMenu(page);
  await expect(reloaded.getByTestId('branch-behind')).toHaveCount(0);
  await reloaded.locator('[data-testid="branch-menu-item"][data-branch-state="trunk"]').click();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await expectList(page, '资产分类', 'name', ['同事改的名', '主干的新版本']);
  await expect((await openBranchMenu(page)).getByTestId('branch-behind')).toHaveCount(0);
  await closeBranchMenu(page);
  await openBranch(page, '调价');
  await expect(page.getByTestId('branch-chip-behind')).toContainText('落后 1', { timeout: 30_000 });
  await closeBranchMenu(page);
  await expectList(page, '资产分类', 'name', ['共用', '我的修改']);
  await expectUnpushed(page, 2);
});

test('↓2（两位同事各合并一个版本，带来新增、修改与删除），位置是「主干」、没有修改：点拉取后不刷新即看到这两个版本的数据；提示写明拉取了 2 个主干版本，逐个列出「合并：〈标题〉」、合并人与时间，增删改各 1 条；↓ 归零，芯片仍为「主干」，没有 ↑N，轮次加一；「查看本次更新」后列表只显示本次新增或修改的记录（AC#2）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const { admin, merger, viewer } = fixture.accounts;
  const [kept, renamed, removed] = [randomUUID(), randomUUID(), randomUUID()];
  const adminSide = await accountContext(browser, baseURL, admin);
  await mergedElsewhere(adminSide.page, fixture, admin.id, '登记三条分类', [
    ...insertCategory('不动的', kept),
    ...insertCategory('要改名的', renamed),
    ...insertCategory('要删除的', removed)
  ]);
  await login(page, viewer);
  await enterWorkbench(page);
  await pullBranch(page);
  await expectList(page, '资产分类', 'name', ['不动的', '要改名的', '要删除的']);
  // 两位同事各合并一个版本：管理员新增一条并改名一条，合并者删除一条
  await mergedElsewhere(adminSide.page, fixture, admin.id, '新增与改名', [
    ...insertCategory('新增的'),
    ...renameCategory(renamed, '要改名的', '改名后的')
  ]);
  await adminSide.context.close();
  const mergerSide = await accountContext(browser, baseURL, merger);
  await mergedElsewhere(mergerSide.page, fixture, merger.id, '删除一条', [
    categoryUnit(removed, 'delete', null, { name: '要删除的' })
  ]);
  await mergerSide.context.close();
  const pullable = syncGroup(page).getByTestId('sync-pullable-count');
  await expect(pullable).toHaveText('2', { timeout: 30_000 });
  const start = Number(await syncGroup(page).getAttribute('data-sync-round'));
  await pullBranch(page);
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1));
  const result = page.getByTestId('sync-result');
  await expect(result).toContainText('已拉取 2 个主干版本');
  await expect(result).toContainText('新增 1 条、修改 1 条、删除 1 条记录');
  const versions = result.getByTestId('pull-version');
  await expect(versions).toHaveCount(2);
  const byAdmin = versions.filter({ hasText: '合并：新增与改名' });
  await expect(byAdmin).toContainText(`合并人：${admin.email}`);
  await expect(byAdmin.locator('time')).toHaveCount(1);
  const byMerger = versions.filter({ hasText: '合并：删除一条' });
  await expect(byMerger).toContainText(`合并人：${merger.email}`);
  await expect(byMerger.locator('time')).toHaveCount(1);
  await expect(result).not.toContainText('Merge');
  // 不刷新即看到新数据；↓ 归零，芯片仍为「主干」，没有 ↑N
  await expectList(page, '资产分类', 'name', ['不动的', '改名后的', '新增的']);
  await expect(pullable).toHaveCount(0);
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveCount(0);
  // 「查看本次更新」：只显示本次新增或修改的记录
  await result.getByTestId('pull-show-updates').click();
  await expect(page).toHaveURL(/[?&]filter=/);
  // 直接读列表，不再点实体页签（点页签会换掉带筛选的地址）
  await expect
    .poll(async () => ((await listRecords(page, ['name'])) ?? []).map(record => record['name']).sort())
    .toEqual(['改名后的', '新增的'].sort());
});
