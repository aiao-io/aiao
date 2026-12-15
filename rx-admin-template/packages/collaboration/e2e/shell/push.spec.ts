import { expect, test, type Page, type Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture, type RoleFixture, type RoleSpace } from '../fixtures.js';
import {
  accountContext,
  act,
  anotherDevice,
  api,
  branchChip,
  checkUpdates,
  createRecord,
  createTask,
  deleteRecord,
  editRecord,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  expectForbidden,
  expectList,
  fillSettled,
  holdRealtime,
  insertCategory,
  login,
  mergedElsewhere,
  openBranch,
  openPushBox,
  openView,
  pushBox,
  pushBoxAction,
  pushBranch,
  pushDialog,
  pushRound,
  rows,
  scope,
  spaceSnapshot,
  state,
  syncAction,
  syncGroup,
  t,
  tPattern,
  unsavedForm
} from '../support/index.js';

/**
 * 顶栏显式推送（ADMIN-US-229）的三端用例：推送弹窗（点顶栏推送在原页面上弹出，里面是「我的修改」页的提交视图）、在弹窗里推送后存成一个版本
 * 并上传、推送期间的保存不混进这一次、结果未确认时在需要处理的条目上重试（ADMIN-US-232）、只用键盘完成。三端跑同一份（AC#9），文案与 testid 相同。
 */

/** 推送弹窗里的清单行与右栏的字段差异：整页 `/my-changes` 上也有同名的一套，一律限定在弹窗里。 */
const listedRows = (page: Page) => pushDialog(page).getByTestId('my-changes-row');
const listedDetail = (page: Page) => pushDialog(page).getByTestId('my-changes-detail');
/** 弹窗清单里各行的实体、记录标识与操作：只读行上的属性，不依赖清单的分组结构（文件夹节点与层级）。 */
const listedRecords = (page: Page) =>
  listedRows(page).evaluateAll(nodes =>
    nodes.map(node => {
      const { entity, recordId, operation } = (node as HTMLElement).dataset;
      return { entity, recordId, operation };
    })
  );
const pushButton = (page: Page) => syncAction(page);
const badge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const round = async (page: Page) => Number(await syncGroup(page).getAttribute('data-sync-round'));

/** 记下页面发往命令入口的上传（幂等键与版本标识）。 */
function uploads(page: Page) {
  const sent: { operationId: string; commits: string[] }[] = [];
  page.on('request', (request: Request) => {
    if (request.method() !== 'POST' || !request.url().includes('/commands')) return;
    const body = request.postDataJSON() as {
      type?: string;
      operationId?: string;
      commits?: { commitId: string }[];
    } | null;
    if (body?.type === 'upload')
      sent.push({ operationId: body.operationId ?? '', commits: (body.commits ?? []).map(item => item.commitId) });
  });
  return sent;
}

/** 云端这条分支上的版本（父链之后的，按写入顺序）：标识、作者与说明。 */
async function branchVersions(page: Page, fixture: RoleFixture, space: RoleSpace, taskId: string) {
  const keys = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  const workspace = await state(page, keys, space);
  const task = workspace.tasks.find(item => item.id === taskId)!;
  const commits = await rows<{ id: string; parent_ids: string[]; author_id: string; message: string }>(
    page,
    keys,
    `admin_commits?${scope(space)}&select=id,parent_ids,author_id,message`
  );
  const byId = new Map(commits.map(commit => [commit.id, commit]));
  const chain: { id: string; authorId: string; message: string }[] = [];
  for (let id: string | undefined = task.head; id && id !== workspace.head && byId.has(id);) {
    const commit: { id: string; parent_ids: string[]; author_id: string; message: string } = byId.get(id)!;
    if (commit.id === workspace.root) break;
    chain.unshift({ id: commit.id, authorId: commit.author_id, message: commit.message });
    id = commit.parent_ids[0];
  }
  return { head: task.head, mainHead: workspace.head, versions: chain };
}

/** 编辑者进入需要审核的空间，新建分支并推送两条分类作为起点。 */
async function editorOnBranch(page: Page, name: string) {
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, name);
  await createRecord(page, '资产分类', { 分类名: '办公' });
  await createRecord(page, '资产分类', { 分类名: '旧分类' });
  await pushBranch(page);
  const taskId = (
    await state(page, { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey }, space)
  ).tasks.find(task => task.name === name)!.id;
  return { fixture, space, taskId };
}

test('确认条按实体分组列出每条记录与字段的改前改后，取消不发请求；确认后 3 条修改存成 1 个版本推到当前分支（ADMIN-US-229 AC#1、AC#2）', async ({
  page
}) => {
  const sent = uploads(page);
  const { fixture, space, taskId } = await editorOnBranch(page, '调整报价');
  const before = await branchVersions(page, fixture, space, taskId);
  // 新增、修改、删除各 1 条，分属 2 个实体
  await createRecord(page, '资产', { 名称: '笔记本' }, { 分类: '办公' });
  await editRecord(page, '资产分类', ['name', '办公'], { 分类名: ['办公', '办公设备'] });
  await deleteRecord(page, '资产分类', ['name', '旧分类']);
  await expect(badge(page)).toHaveText('3');
  const start = await round(page);
  const uploadsBefore = sent.length;
  const address = page.url();

  // 点顶栏推送：推送弹窗弹在原地（地址不变），标题写明推到哪条分支，读出清单之后焦点在说明框
  await openPushBox(page);
  const dialog = pushDialog(page);
  expect(page.url()).toBe(address);
  await expect(dialog.getByRole('heading', { name: '推送到分支「调整报价」' })).toBeVisible();
  // 一条记录一行（各行的记录标识互不相同），行数等于徽标数；每行带实体与新增、修改或删除；清单上面没有「N 项修改」一行（2026-12-11 用户拍板）
  await expect(dialog.getByTestId('my-changes-count')).toHaveCount(0);
  // 推送按钮上不写还有几项修改（2026-12-11 用户拍板），条数看清单的行数
  await expect(dialog.getByTestId('my-changes-pushable-count')).toHaveCount(0);
  await expect(listedRows(page)).toHaveCount(3);
  const listed = await listedRecords(page);
  expect(listed.map(({ entity, operation }) => `${entity}:${operation}`).sort()).toEqual([
    'Asset:insert',
    'AssetCategory:delete',
    'AssetCategory:update'
  ]);
  expect(new Set(listed.map(row => row.recordId)).size).toBe(3);
  // 点修改的那一行：右栏是字段标签与改前 → 改后，不列系统字段
  const updated = dialog.locator('[data-testid="my-changes-row"][data-operation="update"]');
  await updated.click();
  await expect(updated).toHaveAttribute('aria-selected', 'true');
  const fields = listedDetail(page).getByTestId('my-changes-field');
  await expect(fields).toHaveCount(1);
  await expect(fields.locator('td')).toHaveText(['名称', '办公', '办公设备']);
  await expect(listedDetail(page)).not.toContainText('updatedAt');
  await expect(pushBox(page)).toHaveValue('资产：新增 1；分类：修改 1、删除 1');
  // 关掉弹窗（右上角关闭）：不产生版本、不发请求，↑3 与轮次号不变，地址不变，焦点回到顶栏的同步按钮
  await dialog.getByTestId('push-dialog-close').click();
  await expect(dialog).toHaveCount(0);
  expect(page.url()).toBe(address);
  await expect(pushButton(page)).toBeFocused();
  await expect(badge(page)).toHaveText('3');
  expect(await round(page)).toBe(start);
  expect(sent.length).toBe(uploadsBefore);
  expect((await branchVersions(page, fixture, space, taskId)).versions).toEqual(before.versions);

  // 在弹窗里推送：说明改成「调整报价」
  const head = await pushBranch(page, '调整报价');
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await expect(badge(page)).toHaveCount(0);
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
  expect(await round(page)).toBe(start + 1);
  const after = await branchVersions(page, fixture, space, taskId);
  expect(after.head).toBe(head);
  expect(after.mainHead).toBe(before.mainHead);
  expect(after.versions.slice(before.versions.length)).toEqual([
    { id: head, authorId: fixture.accounts.editor.id, message: '调整报价' }
  ]);
});

test('推送已确认、上传未完成时再保存 1 条：这次只推弹窗里列出的 3 项，完成后 ↑1；再推一次弹窗只列这 1 条（ADMIN-US-229 AC#3）', async ({
  page
}) => {
  const { fixture, space, taskId } = await editorOnBranch(page, '推送期间保存');
  const before = await branchVersions(page, fixture, space, taskId);
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await createRecord(page, '资产分类', { 分类名: '丙' });
  await expect(badge(page)).toHaveText('3');
  // 把上传拖住，直到本页又保存了 1 条
  let release: () => void = () => undefined;
  const released = new Promise<void>(resolve => (release = resolve));
  await page.route('**/collaboration-api/workspaces/*/*/commands', async route => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type === 'upload') await released;
    await route.continue();
  });
  const start = await round(page);
  await openPushBox(page);
  await expect(listedRows(page)).toHaveCount(3);
  await pushBoxAction(page).click();
  // 点推送弹窗随即关闭、推送在后台进行：同步按钮带 aria-busy 并停用，页面照常可用
  await expect(pushDialog(page)).toHaveCount(0);
  await expect(syncAction(page)).toHaveAttribute('aria-busy', 'true');
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  await createRecord(page, '资产分类', { 分类名: '推送期间新存的' });
  release();
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1));
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  await expect(badge(page)).toHaveText('1');
  // 第二次：弹窗只列这 1 条，推送后生成新的版本
  await openPushBox(page);
  await expect(listedRows(page)).toHaveCount(1);
  await pushBoxAction(page).click();
  await expect(pushDialog(page)).toHaveCount(0);
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 2));
  const after = await branchVersions(page, fixture, space, taskId);
  expect(after.versions.length - before.versions.length).toBe(2);
});

test('上传的回应丢失：修改不丢、↑N 不变、提示结果未确认；刷新之后推送不停用（D-29），在需要处理的条目上点「重试」按原幂等键确认，云端只多 1 个版本（ADMIN-US-229 AC#6，ADMIN-US-232 改为在条目上重试）', async ({
  page
}) => {
  const sent = uploads(page);
  const { fixture, space, taskId } = await editorOnBranch(page, '回应丢失');
  const before = await branchVersions(page, fixture, space, taskId);
  await createRecord(page, '资产分类', { 分类名: '回应丢失的分类' });
  await expect(badge(page)).toHaveText('1');
  // 请求送到了服务端，回应在路上丢了：转发后把回应换成断网
  await page.route(
    '**/collaboration-api/workspaces/*/*/commands',
    async route => {
      await route.fetch();
      await route.abort('connectionreset');
    },
    { times: 4 }
  );
  const failed = await pushRound(page);
  await expect(failed).toHaveAttribute('data-kind', 'failure');
  await expect(failed).toContainText('推送结果未确认');
  await expect(failed).toContainText('在「我的修改」页的需要处理里确认结果或重试');
  await expect(badge(page)).toHaveText('1');
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  const first = sent.at(-1)!;
  // 刷新之后结果不确定的记录仍在，只作提示：推送不停用、不指向需要处理（D-29），条目在「我的修改」页
  await page.reload();
  await enterWorkbench(page);
  await openBranch(page, '回应丢失');
  await expect(badge(page)).toHaveText('1');
  await expect(pushButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await expect(syncGroup(page).getByTestId('sync-attention-link')).toHaveCount(0);
  await openView(page, '我的修改');
  const item = page.locator('[data-testid="attention-item"][data-kind="uncertain"]');
  await item.locator('[data-testid="attention-action"][data-action="retry"]').click();
  await expect(item).toHaveCount(0);
  await expect(badge(page)).toHaveCount(0);
  // 重试沿用同一个幂等键与同一个版本（回执已在时直接确认，不再发送）
  expect(
    new Set(sent.filter(item => item.commits.join() === first.commits.join()).map(item => item.operationId))
  ).toEqual(new Set([first.operationId]));
  const after = await branchVersions(page, fixture, space, taskId);
  expect(after.versions.length - before.versions.length).toBe(1);
  expect(after.head).toBe(first.commits.at(-1));
});

test('只用键盘：回车打开推送弹窗，焦点在说明框上，Shift+Tab 到记录看字段的改前改后；Esc 关闭弹窗且焦点回到推送按钮；再打开，改说明后 Tab 到「推送到 〈分支〉」回车推送（ADMIN-US-229 AC#10）', async ({
  page
}) => {
  const sent = uploads(page);
  const { fixture, space, taskId } = await editorOnBranch(page, '键盘推送');
  await createRecord(page, '资产分类', { 分类名: '键盘' });
  await expect(badge(page)).toHaveText('1');
  const before = sent.length;
  const start = await round(page);
  await pushButton(page).focus();
  await page.keyboard.press('Enter');
  const dialog = pushDialog(page);
  // 读屏读出它是对话框及标题：对话框以标题命名；读出清单之后焦点已在说明框上，不用 Tab 去找
  await expect(page.getByRole('dialog', { name: '推送到分支「键盘推送」' })).toBeVisible();
  await expect(dialog.getByTestId('my-changes-list')).toBeVisible();
  await expect(pushBox(page)).toBeFocused();
  // Shift+Tab 回到清单里选中的那条记录，右栏是它的字段改前 → 改后；Tab 回到说明框
  await page.keyboard.press('Shift+Tab');
  await expect(listedRows(page)).toBeFocused();
  await expect(listedRows(page)).toHaveAttribute('aria-selected', 'true');
  await expect(
    listedDetail(page).locator('[data-testid="my-changes-field"][data-field="name"]').locator('td')
  ).toHaveText(['名称', '—', '键盘']);
  await page.keyboard.press('Tab');
  await expect(pushBox(page)).toBeFocused();
  // 改说明后 Esc：关闭弹窗，不发请求、轮次不变，焦点回到推送按钮
  await fillSettled(pushBox(page), '键盘改的说明');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(pushButton(page)).toBeFocused();
  expect(sent.length).toBe(before);
  expect(await round(page)).toBe(start);
  // 再打开一次：改说明，Tab 到说明框之后的「推送到 键盘推送」，回车推送
  await page.keyboard.press('Enter');
  await expect(dialog.getByTestId('my-changes-list')).toBeVisible();
  await expect(pushBox(page)).toBeFocused();
  await fillSettled(pushBox(page), '键盘推送的说明');
  await page.keyboard.press('Tab');
  await expect(pushBoxAction(page)).toBeFocused();
  await expect(pushBoxAction(page)).toContainText('推送到 键盘推送');
  await page.keyboard.press('Enter');
  // 弹窗随即关闭，推送在后台进行；这一轮结束之后焦点仍在推送按钮上，云端的版本说明是键盘改的那句
  await expect(dialog).toHaveCount(0);
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1));
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
  await expect(pushButton(page)).toBeFocused();
  expect((await branchVersions(page, fixture, space, taskId)).versions.at(-1)?.message).toBe('键盘推送的说明');
});

test('推送不改主干：另一账号的 ↓N 不因此增加；我在第二台设备取回这条分支，得到同一个版本，标识、作者与说明一致（ADMIN-US-229 AC#2）', async ({
  page,
  browser,
  baseURL
}) => {
  const { fixture, space, taskId } = await editorOnBranch(page, '两台设备');
  const viewer = await accountContext(browser, baseURL, fixture.accounts.viewer);
  await enterWorkbench(viewer.page);
  await createRecord(page, '资产分类', { 分类名: '调整报价的' });
  await pushBranch(page, '调整报价');
  const pushed = await branchVersions(page, fixture, space, taskId);
  const last = pushed.versions.at(-1)!;
  expect(last).toMatchObject({ authorId: fixture.accounts.editor.id, message: '调整报价' });
  // 另一账号：主干没有变，↓N 不增加
  await expect(await checkUpdates(viewer.page)).toHaveAttribute('data-kind', 'success');
  await expect(syncGroup(viewer.page).getByTestId('sync-pullable-count')).toHaveCount(0);
  await viewer.context.close();
  // 第二台设备：取回这条分支，云端头就是这个版本
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, '两台设备');
  await expectList(device, '资产分类', 'name', ['办公', '旧分类', '调整报价的']);
  const again = await branchVersions(device, fixture, space, taskId);
  expect(again.head).toBe(last.id);
  expect(again.versions.at(-1)).toEqual(last);
  await other.close();
});

test('仅在此设备的分支、本机还没检查到主干新版本时直接推送：不因本机落后被拒，分支在云端登记、起点是建分支时的主干版本，芯片为「已推送 · 落后 2」；检查之后同步按钮为「拉取 ↓2」；回应丢失后再推送，云端仍只有这一条分支、1 个版本（ADMIN-US-229 AC#4）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const space = fixture.workbench;
  const realtime = await holdRealtime(page);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  const startedAt = (await state(page, fixture, space)).head;
  await createTask(page, '落后时推送');
  await createRecord(page, '资产分类', { 分类名: '落后时的修改' });
  // 本机还没检查到：实时通知压住，合并者在另一处合并 2 个主干版本
  realtime.mute({ pinWorkspaceRow: true });
  const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
  for (const name of ['主干一', '主干二'])
    await mergedElsewhere(merger.page, fixture, fixture.accounts.merger.id, name, insertCategory(name));
  await merger.context.close();
  await expect(pushButton(page)).toHaveAttribute('data-action', 'push');
  // 第一次推送的回应丢失：请求送到了服务端，回应在路上断掉
  const sent = uploads(page);
  await page.route(
    '**/collaboration-api/workspaces/*/*/commands',
    async route => {
      await route.fetch();
      await route.abort('connectionreset');
    },
    { times: 4 }
  );
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  realtime.unmute();
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
  await expect(page.getByTestId('branch-chip-behind')).toContainText(t('落后 {v0}', { v0: 2 }), { timeout: 30_000 });
  const cloud = await state(page, fixture, space);
  const registered = cloud.tasks.filter(task => task.name === '落后时推送');
  expect(registered).toHaveLength(1);
  const [base] = await rows<{ base: string }>(
    page,
    fixture,
    `admin_tasks?${scope(space)}&id=eq.${registered[0]!.id}&select=base`
  );
  expect(base?.base).toBe(startedAt);
  const versions = await branchVersions(page, fixture, space, registered[0]!.id);
  expect(versions.versions).toHaveLength(1);
  expect(new Set(sent.map(item => item.operationId)).size).toBe(1);
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(pushButton(page)).toHaveAttribute('data-action', 'pull');
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('2');
});

test('推送时本机存版本失败（注入）：不存版本、不发上传，修改原样保留、↑N 不变，提示写明没有推送成功、修改都在、可以再推一次；再推一次照常成功（ADMIN-US-229 AC#6 本机写入失败）', async ({
  page
}) => {
  // 注入只在准备好分支之后生效一次：准备阶段的那次推送也走存版本这一步，不能把注入消耗掉
  await page.addInitScript(key => {
    Object.assign(globalThis, {
      __failPushCommit: false,
      [key]: {
        'push-commit': () => {
          const flags = globalThis as unknown as { __failPushCommit: boolean };
          if (!flags.__failPushCommit) return;
          flags.__failPushCommit = false;
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
      }
    });
  }, testPointsKey);
  const sent = uploads(page);
  const { fixture, space, taskId } = await editorOnBranch(page, '写入失败');
  await page.evaluate(() => Object.assign(globalThis, { __failPushCommit: true }));
  const before = await branchVersions(page, fixture, space, taskId);
  const uploadsBefore = sent.length;
  await createRecord(page, '资产分类', { 分类名: '写入失败时的' });
  await expect(badge(page)).toHaveText('1');
  const failed = await pushRound(page);
  await expect(failed).toHaveAttribute('data-kind', 'failure');
  await expect(failed).toHaveText(tPattern('推送没有完成：{v0}。修改仍保留在此设备，可以再推送一次', { v0: '.+' }));
  await expect(badge(page)).toHaveText('1');
  expect(sent.length).toBe(uploadsBefore);
  expect((await branchVersions(page, fixture, space, taskId)).versions).toEqual(before.versions);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  await expect(badge(page)).toHaveCount(0);
  expect((await branchVersions(page, fixture, space, taskId)).versions).toHaveLength(before.versions.length + 1);
});

test('修改超过单个版本的上限（用例把上限调小，使修改需要分 3 批）：推送弹窗列出全部 5 条；拆成 3 个版本后逐批上传；第二批断网时写明已推送 1 批、还剩 2 批，已上传的不重复上传、未上传的仍计入 ↑N；再推送从剩下的批次继续，云端多出 3 个版本、记录与推送弹窗清单相同（ADMIN-US-229 AC#7）', async ({
  page
}) => {
  await page.addInitScript(key => {
    // 每个版本最多 2 项；请求上限调到只装得下一个这样的版本，一批就是一个版本
    Object.assign(globalThis, { [key]: { 'push-max-changes': 2, 'push-max-bytes': 4096 + 1800 } });
  }, testPointsKey);
  const sent = uploads(page);
  const { fixture, space, taskId } = await editorOnBranch(page, '分批');
  const before = await branchVersions(page, fixture, space, taskId);
  const names = ['批一', '批二', '批三', '批四', '批五'];
  for (const name of names) await createRecord(page, '资产分类', { 分类名: name });
  await expect(badge(page)).toHaveText('5');
  // 推送弹窗列出全部 5 条（各是一条新增的分类）；分几批是推送时的事，弹窗里不写（用户 2026-12-10：推送框去掉提示）
  await openPushBox(page);
  await expect(listedRows(page)).toHaveCount(5);
  const listed = await listedRecords(page);
  expect(listed.map(({ entity, operation }) => `${entity}:${operation}`)).toEqual(
    names.map(() => 'AssetCategory:insert')
  );
  expect(new Set(listed.map(row => row.recordId)).size).toBe(5);
  // 第二批的上传断网：第一批照常上传，先拖住它，看同步按钮上的进度
  let uploadsSeen = 0;
  let releaseFirst: () => void = () => undefined;
  const firstHeld = new Promise<void>(resolve => (releaseFirst = resolve));
  await page.route('**/collaboration-api/workspaces/*/*/commands', async route => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type !== 'upload') return route.fallback();
    uploadsSeen += 1;
    if (uploadsSeen >= 2) return route.abort('internetdisconnected');
    await firstHeld;
    return route.fallback();
  });
  const start = await round(page);
  await pushBoxAction(page).click();
  // 点推送弹窗随即关闭，推送在后台进行；结果（这里是失败）在顶栏的 sync-result
  await expect(pushDialog(page)).toHaveCount(0);
  // 本机先拆成 3 个版本（平台一次存成，业务表不改写，列表不变），再逐批上传：同步按钮写明第几批、共几批
  await expect(syncGroup(page).getByTestId('sync-upload-progress')).toHaveText(
    t('第 {v0} 批，共 {v1} 批', { v0: 1, v1: 3 }),
    { timeout: 30_000 }
  );
  await expectList(page, '资产分类', 'name', ['办公', '旧分类', ...names]);
  releaseFirst();
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1), { timeout: 60_000 });
  const result = page.getByTestId('sync-result');
  await expect(result).toHaveAttribute('data-kind', 'failure');
  await expect(result).toHaveText(
    tPattern(
      '推送没有完成：已推送 {v0} 批，还剩 {v1} 批（{v2}）。修改都在此设备，联网后再点推送从剩下的批次继续',
      { v2: '.+' },
      { v0: 1, v1: 2 }
    )
  );
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  expect((await branchVersions(page, fixture, space, taskId)).versions).toHaveLength(before.versions.length + 1);
  await expect(badge(page)).not.toHaveCount(0);
  const firstBatch = sent[0]!.commits;
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  const after = await branchVersions(page, fixture, space, taskId);
  expect(after.versions).toHaveLength(before.versions.length + 3);
  // 已上传的批次不重复上传：之后的上传里没有第一批的版本
  expect(
    sent
      .slice(1)
      .flatMap(item => item.commits)
      .filter(id => firstBatch.includes(id))
  ).toEqual([]);
  await expect(badge(page)).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['办公', '旧分类', ...names]);
});

test('有未保存的输入时点推送：推送弹窗不打开，焦点移到该表单并提示先保存或取消，保存之后才能推送；离线时推送入口停用并写明原因，不存版本、不发请求，联网后 ↑N 不变、也不自动推送（ADMIN-US-229 AC#5）', async ({
  page
}) => {
  const sent = uploads(page);
  const { fixture, space, taskId } = await editorOnBranch(page, '未保存时推送');
  const before = await branchVersions(page, fixture, space, taskId);
  await createRecord(page, '资产分类', { 分类名: '已保存的' });
  await expect(badge(page)).toHaveText('1');
  await entityTab(page, '资产分类');
  await unsavedForm(page, '还没保存的');
  // 焦点先离开表单，才看得出是推送把它移回去的
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const uploadsBefore = sent.length;
  const here = page.url();
  // 表单是模态对话框，鼠标点不到顶栏：直接派发点击，走真实的点击处理
  await pushButton(page).dispatchEvent('click');
  await expect(page.getByText('先在编辑界面里保存或取消未保存的输入', { exact: true })).toBeVisible();
  await expect(pushDialog(page)).toHaveCount(0);
  expect(page.url()).toBe(here);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const focused = document.activeElement;
        return !!focused?.matches('input, textarea, select') && !!focused.closest('[role="dialog"], dialog');
      })
    )
    .toBe(true);
  expect(sent.length).toBe(uploadsBefore);
  await expect(badge(page)).toHaveText('1');
  // 保存之后才能推送
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(badge(page)).toHaveText('2');
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  expect((await branchVersions(page, fixture, space, taskId)).versions).toHaveLength(before.versions.length + 1);
  // 离线：入口停用并写明原因，回车不弹出推送弹窗、地址不变，不存版本、不发请求
  await createRecord(page, '资产分类', { 分类名: '离线前保存的' });
  await expect(badge(page)).toHaveText('1');
  const start = await round(page);
  const offlineBefore = sent.length;
  const offlineAt = page.url();
  await page.context().setOffline(true);
  await expect(pushButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(pushButton(page)).toHaveAccessibleDescription(/当前离线/);
  await pushButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(pushDialog(page)).toHaveCount(0);
  expect(page.url()).toBe(offlineAt);
  await expect(pushButton(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await round(page)).toBe(start);
  // 联网后 ↑N 不变，也不自动推送：没有上传、轮次不变、云端版本数不变
  await page.context().setOffline(false);
  await expect(pushButton(page)).not.toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 });
  await expect(pushButton(page)).toHaveAttribute('data-action', 'push');
  await expect(badge(page)).toHaveText('1');
  expect(sent.length).toBe(offlineBefore);
  expect(await round(page)).toBe(start);
  expect((await branchVersions(page, fixture, space, taskId)).versions).toHaveLength(before.versions.length + 1);
});

/** 绕过界面发一条命令，断言服务端以 `status` 与错误码 `code` 拒绝，且前后空间的分支、版本、主干头与变更请求都没有变化。 */
async function expectRejected(
  page: Page,
  fixture: RoleFixture,
  command: Record<string, unknown>,
  status: number,
  code: string
) {
  const before = await spaceSnapshot(page, fixture, fixture.workbench);
  const response = await api(page, fixture.workbench, command);
  expect(response.status, JSON.stringify(response.body)).toBe(status);
  expect(response.body['error']).toBe(code);
  expect(await spaceSnapshot(page, fixture, fixture.workbench)).toEqual(before);
}

test('没有编辑权的审核者与只读成员：同步按钮不出现推送态，绕过界面发带登记信息的上传被以 forbidden 拒绝；编辑者绕过界面向他人的分支上传（带与不带登记信息）、以不在主干历史上的版本为起点登记、上传作者写成他人的版本、用已上传过的版本标识配不同内容再上传，各被拒并返回各自的原因，云端零变化（ADMIN-US-229 AC#8）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await roleFixture(page.request);
  const space = fixture.workbench;
  const { editor, merger, reviewer, viewer } = fixture.accounts;
  // 另一名成员（合并者）的一条已推送分支
  const mergerSide = await accountContext(browser, baseURL, merger);
  await enterWorkbench(mergerSide.page);
  const main = (await state(mergerSide.page, fixture, space)).head;
  const othersBranch = `others-${randomUUID()}`;
  await act(mergerSide.page, space, { type: 'task', id: othersBranch, name: '合并者的分支', expectedHead: main });
  const othersHead = `commit-${othersBranch}`;
  await act(mergerSide.page, space, {
    type: 'upload',
    register: null,
    taskId: othersBranch,
    expectedHead: main,
    commits: [exchangeCommit(othersHead, main, merger.id, '合并者的版本', insertCategory('合并者的分类'))]
  });
  await mergerSide.context.close();
  // 没有编辑权的两个账号：同步按钮不出现推送态；带登记信息的上传被以 forbidden 拒绝
  for (const account of [reviewer, viewer]) {
    const side = await accountContext(browser, baseURL, account);
    await enterWorkbench(side.page);
    await expect(syncAction(side.page)).not.toHaveAttribute('data-action', 'push');
    await expect(syncGroup(side.page).getByTestId('sync-pushable-count')).toHaveCount(0);
    const id = `no-edit-${randomUUID()}`;
    await expectForbidden(side.page, fixture, space, {
      type: 'upload',
      taskId: id,
      register: { name: id, base: main },
      expectedHead: main,
      commits: [exchangeCommit(`commit-${id}`, main, account.id, '越权的版本', insertCategory(`越权-${id}`))]
    });
    await side.context.close();
  }
  // 编辑者：先有一条自己的已推送分支（它的版本标识用来做「同标识不同内容」）
  await login(page, editor);
  await enterWorkbench(page);
  const own = `own-${randomUUID()}`;
  await act(page, space, { type: 'task', id: own, name: '编辑者的分支', expectedHead: main });
  const ownCommit = `commit-${own}`;
  await act(page, space, {
    type: 'upload',
    register: null,
    taskId: own,
    expectedHead: main,
    commits: [exchangeCommit(ownCommit, main, editor.id, '编辑者的版本', insertCategory('编辑者的分类'))]
  });
  // 向其他成员的分支上传：带与不带登记信息都以 forbidden 拒绝
  for (const register of [null, { name: '合并者的分支', base: main }])
    await expectForbidden(page, fixture, space, {
      type: 'upload',
      taskId: othersBranch,
      register,
      expectedHead: othersHead,
      commits: [exchangeCommit(randomUUID(), othersHead, editor.id, '越界', insertCategory(`越界-${randomUUID()}`))]
    });
  // 以不在主干历史上的版本（其他成员分支上的版本）为起点登记分支：ancestry
  const offMain = `off-main-${randomUUID()}`;
  await expectRejected(
    page,
    fixture,
    {
      type: 'upload',
      taskId: offMain,
      register: { name: offMain, base: othersHead },
      expectedHead: othersHead,
      commits: [exchangeCommit(`commit-${offMain}`, othersHead, editor.id, '游离起点', insertCategory(offMain))]
    },
    409,
    'ancestry'
  );
  // 上传作者写成其他成员的版本：forbidden
  const forged = `forged-${randomUUID()}`;
  await expectForbidden(page, fixture, space, {
    type: 'upload',
    taskId: forged,
    register: { name: forged, base: main },
    expectedHead: main,
    commits: [exchangeCommit(`commit-${forged}`, main, merger.id, '冒名的版本', insertCategory(forged))]
  });
  // 用已上传过的版本标识配不同内容再上传：idempotency
  const reused = `reused-${randomUUID()}`;
  await expectRejected(
    page,
    fixture,
    {
      type: 'upload',
      taskId: reused,
      register: { name: reused, base: main },
      expectedHead: main,
      commits: [exchangeCommit(ownCommit, main, editor.id, '不同的内容', insertCategory('不同的内容'))]
    },
    409,
    'idempotency'
  );
  // 主干与其他成员的分支不变
  const after = await state(page, fixture, space);
  expect(after.head).toBe(main);
  expect(after.tasks.find(task => task.id === othersBranch)?.head).toBe(othersHead);
});
