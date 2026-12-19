import { expect, test, type Browser, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../src/changes.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  anotherDevice,
  api,
  bilingual,
  blocked,
  branchChip,
  checkUpdates,
  countCommands,
  createPr,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  expectList,
  failNextCommands,
  freshOtp,
  gate,
  holdRealtime,
  login,
  loseReceipts,
  mainMerger,
  openBranch,
  openPushBox,
  openView,
  pullBranch,
  pushBoxAction,
  pushBranch,
  pushDialog,
  pushRound,
  rows,
  scope,
  secondTab,
  state,
  syncAction,
  syncGroup,
  t,
  unsavedForm
} from '../support/index.js';

/**
 * 需要处理：分叉、结果不确定与会话过期（ADMIN-US-232）的三端用例：三个 Playwright 项目跑同一份文件（AC#9），条目、动作与停用原因的
 * 文案和 testid 相同；任一端缺入口即在那一端失败。条目卡片挂在「我的修改」页需要处理区块里（`attention-item`，动作
 * `attention-action`，技术详情 `attention-details`），侧栏「我的修改」入口上是需要处理数 `sync-attention-count`。
 * 侧栏链接按 testid 找：菜单项带着「未推送 N 条记录」「需要处理 N 项」的读屏文字。
 */

const keys = (fixture: RoleFixture) => ({ supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey });
/** 命令入口（拦截用）。 */
const commandsPattern = '**/collaboration-api/workspaces/*/*/commands';
const myChanges = (page: Page) => page.getByTestId('my-changes');
const attention = (page: Page) => myChanges(page).getByTestId('my-changes-attention');
const items = (page: Page) => attention(page).getByTestId('attention-item');
const itemOf = (page: Page, kind: 'diverged' | 'uncertain') =>
  attention(page).locator(`[data-testid="attention-item"][data-kind="${kind}"]`);
const actionOf = (page: Page, kind: 'diverged' | 'uncertain', action: string) =>
  itemOf(page, kind).locator(`[data-testid="attention-action"][data-action="${action}"]`);
/** 侧栏「我的修改」入口上的需要处理数。 */
const attentionCount = (page: Page) => page.getByTestId('space-my-changes').first().getByTestId('sync-attention-count');

/** 某个元素经 `aria-describedby` 读出的原因。 */
async function describedReason(page: Page, target: ReturnType<Page['getByTestId']>) {
  const id = await target.getAttribute('aria-describedby');
  return id ? page.locator(`[id="${id}"]`).textContent() : null;
}

/** 编辑者进入工作台（主干保护：无需审核），新建一条分支、存一条分类并推送，作为两台设备共同的起点。 */
async function pushedBranch(page: Page, name: string) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, name);
  await createRecord(page, '资产分类', { 分类名: '起点' });
  await pushBranch(page);
  const task = (await state(page, keys(fixture), fixture.workbench)).tasks.find(item => item.name === name)!;
  return { fixture, task };
}

/** 同一账号的另一台设备在同一条分支上推了一个版本（保存一条分类）。 */
async function pushFromAnotherDevice(browser: Browser, page: Page, baseURL: string | undefined, branch: string) {
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, branch);
  await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
  await pushBranch(device);
  await other.close();
}

/**
 * 让下一次上传得到明确的拒绝（409 `stale`，不是结果不确定）：版本已在本机存成、云端没有收到，它成为「上次未完成上传的版本」，
 * 不产生待确认记录。
 */
async function rejectNextUpload(page: Page) {
  const pattern = '**/collaboration-api/workspaces/*/*/commands';
  let done = false;
  await page.route(pattern, async route => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (done || body?.type !== 'upload') return route.fallback();
    done = true;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'stale', message: '版本已变化，请刷新后重试', details: {} })
    });
  });
  return () => page.unroute(pattern);
}

/** 经侧栏打开「我的修改」，等清单载入完。 */
async function openMyChanges(page: Page) {
  await openView(page, '我的修改');
  await expect(myChanges(page)).toBeVisible();
  await expect(myChanges(page).locator('[data-loading]')).toHaveCount(0);
}

test('推送时云端这条分支在另一台设备上已有新版本：推送与绕过界面的上传都被拒、云端分支头不变；侧栏需要处理数加一，「我的修改」页多出分叉条目（分支名、云端新版本的作者与时间、两条出路）；之后同步按钮停用并给出前往需要处理的入口，再推送不发请求；保存照常，切到另一条分支后推送照常（AC#1）', async ({
  page,
  browser,
  baseURL
}) => {
  const realtime = await holdRealtime(page);
  const { fixture, task } = await pushedBranch(page, '两台设备');
  // 本机还没检查到另一台设备推送的版本：实时通知不转给页面，推送照常发出、由服务端拒绝
  realtime.mute({ pinWorkspaceRow: true });
  await pushFromAnotherDevice(browser, page, baseURL, '两台设备');
  const remote = (await state(page, keys(fixture), fixture.workbench)).tasks.find(item => item.id === task.id)!;
  // 本机在旧分支头上有 2 条修改，还没检查到云端的新版本
  await createRecord(page, '资产分类', { 分类名: '本机甲' });
  await createRecord(page, '资产分类', { 分类名: '本机乙' });
  await expect(attentionCount(page)).toHaveCount(0);
  const rejected = await pushRound(page);
  await expect(rejected).toHaveAttribute('data-kind', 'failure');
  await expect(rejected).toHaveText(
    t(
      '推送没有完成：这条分支在另一台设备上已有新版本。修改都在此设备；在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上'
    )
  );
  // 绕过界面：以旧分支头为预期头直接上传，同样被拒
  const record = randomUUID();
  const bypass = await api(page, fixture.workbench, {
    type: 'upload',
    register: null,
    taskId: task.id,
    expectedHead: task.head,
    commits: [
      exchangeCommit(
        `bypass-${record}`,
        task.head,
        fixture.accounts.editor.id,
        '绕过界面',
        diffRecords({}, { [record]: { entity: 'AssetCategory', fields: { name: '绕过界面' } } }, () => 'assets')
      )
    ]
  });
  expect(bypass.status).toBe(409);
  expect(bypass.body['error']).toBe('diverged');
  realtime.unmute();
  expect((await state(page, keys(fixture), fixture.workbench)).tasks.find(item => item.id === task.id)!.head).toBe(
    remote.head
  );
  // ↑2 不变，不显示已推送；侧栏需要处理数为 1
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('2');
  await expect(attentionCount(page)).toHaveAttribute('data-count', '1');
  await openMyChanges(page);
  await expect(attention(page).getByTestId('my-changes-attention-count')).toHaveText('1');
  const item = itemOf(page, 'diverged');
  await expect(item).toHaveAttribute('data-branch-id', task.id);
  await expect(item.getByTestId('attention-branch')).toContainText('两台设备');
  await expect(item.getByTestId('attention-remote')).toContainText(fixture.accounts.editor.email);
  await expect(item.locator('[data-testid="attention-remote"] time')).toHaveAttribute('datetime', /T/);
  expect(
    await item
      .getByTestId('attention-action')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
  ).toEqual(['fork', 'discard-follow']);
  // 同步按钮停用（此分支已分叉），给出前往需要处理的入口；再推送不发请求
  const action = syncAction(page);
  await expect(action).toHaveAttribute('data-action', 'push');
  await expect(action).toHaveAttribute('aria-disabled', 'true');
  expect(await describedReason(page, action)).toContain(t('此分支已分叉'));
  await expect(syncGroup(page).getByTestId('sync-attention-link')).toHaveAttribute('data-code', 'diverged');
  const commands = countCommands(page.context());
  // 停用的按钮 Playwright 不点（aria-disabled）：直接派发点击，走真实的点击处理，证明它不发请求
  await action.dispatchEvent('click');
  expect(commands()).toBe(0);
  // 保存照常
  await openView(page, '分支');
  await createRecord(page, '资产分类', { 分类名: '分叉后保存' });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('3');
  // 切到另一条分支后推送照常
  await createTask(page, '另一条');
  await createRecord(page, '资产分类', { 分类名: '另一条上的' });
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  await pushBranch(page);
  await expect(attentionCount(page)).toHaveAttribute('data-count', '1');
});

test('另存为新分支：确认框写明上传的项数与谁能看到；回执丢失期间原分支的推送与再次另存不因结果不确定停用（D-29，推送只按分叉停用）；重试后新分支落地、原分支跟上云端，两条条目都消失，结果写明新分支名与下一步（AC#2）', async ({
  page,
  browser,
  baseURL
}) => {
  const realtime = await holdRealtime(page);
  const { fixture, task } = await pushedBranch(page, '原分支');
  await createPr(page);
  // 推送被服务端以分叉拒绝的现场：本机还没检查到另一台设备的版本
  realtime.mute({ pinWorkspaceRow: true });
  await pushFromAnotherDevice(browser, page, baseURL, '原分支');
  await createRecord(page, '资产分类', { 分类名: '本机甲' });
  await createRecord(page, '资产分类', { 分类名: '本机乙' });
  await pushRound(page);
  realtime.unmute();
  await openMyChanges(page);
  await actionOf(page, 'diverged', 'fork').click();
  const dialog = page.getByTestId('attention-fork-dialog');
  await expect(dialog).toContainText(
    t(
      '将把这条分支上 {v0} 项未推送的修改上传成一条新分支，并切到新分支；新分支一经上传，工作台里有查看权的成员都能看到。原分支随后跟上云端，原变更请求仍对应原分支。',
      { v0: 2 }
    )
  );
  await expect(dialog.getByTestId('attention-fork-name')).toHaveValue(t('{v0}（分叉）', { v0: '原分支' }));
  await dialog.getByTestId('attention-fork-name').fill('保留本机');
  // 让这次另存的回执丢失：请求送到服务端、响应在路上断掉（连同自动重发共 4 次）
  await loseReceipts(page.context(), 4);
  await dialog.getByTestId('attention-fork-confirm').click();
  // 4 次发送之间按 0.5、1、2 秒退避，每次都要等服务端执行完：整轮负载下超过默认的 5 秒
  await expect(myChanges(page).getByTestId('attention-result')).toHaveAttribute('data-kind', 'failure', {
    timeout: 30_000
  });
  await expect(itemOf(page, 'uncertain')).toHaveAttribute('data-branch-id', task.id);
  // D-29：结果不确定只作提示。原分支仍分叉，同步按钮只按分叉停用、读屏里没有「先确认结果」；再次另存照常可用
  await expect(syncGroup(page).getByTestId('sync-attention-link')).toHaveAttribute('data-code', 'diverged');
  expect((await describedReason(page, syncAction(page))) ?? '').not.toMatch(/确认结果|confirm the result/i);
  await expect(actionOf(page, 'diverged', 'fork')).not.toHaveAttribute('aria-disabled', 'true');
  // 重试：按原幂等键查到回执，不重复建分支
  await actionOf(page, 'uncertain', 'retry').click();
  const result = myChanges(page).getByTestId('attention-result');
  // 重试按回执落地新分支，再让原分支跟上云端：同样放宽等它结束的时间
  await expect(result).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
  await expect(result).toHaveText(
    t('已另存为新分支「{v0}」，原分支已跟上云端，原变更请求仍对应原分支。下一步：为新分支创建变更请求', {
      v0: '保留本机'
    })
  );
  await expect(items(page)).toHaveCount(0);
  await expect(attentionCount(page)).toHaveCount(0);
  await expect(page.getByTestId('branch-chip')).toContainText('保留本机');
  const after = await state(page, keys(fixture), fixture.workbench);
  const forked = after.tasks.filter(item => item.originTaskId === task.id);
  expect(forked.map(item => item.name)).toEqual(['保留本机']);
  expect(after.prs.filter(pr => pr.taskId === forked[0].id)).toEqual([]);
  expect(after.prs.some(pr => pr.taskId === task.id)).toBe(true);
  // 原分支在本机跟上云端分支头：切回去是另一台设备的内容
  await openBranch(page, '原分支');
  await expectList(page, '资产分类', 'name', ['另一台设备的', '起点']);
});

test('放弃本机修改并跟上：确认框逐条列出将丢失的 3 条记录与字段的改前→改后，写明云端的版本保留；取消零变化；确认后数据等于云端分支头、↑N 为 0、条目消失，不发任何变更命令（AC#3）', async ({
  page,
  browser,
  baseURL
}) => {
  const { fixture, task } = await pushedBranch(page, '跟上云端');
  // 本机：1 个未上传的版本（含 1 条其他记录，上传被明确拒绝）加 2 条修改
  await createRecord(page, '资产分类', { 分类名: '版本里的' });
  const release = await rejectNextUpload(page);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await release();
  await createRecord(page, '资产分类', { 分类名: '本机甲' });
  await createRecord(page, '资产分类', { 分类名: '本机乙' });
  // 另一台设备随后推送了这条分支：本机 ↓1，拉取发现分叉
  await pushFromAnotherDevice(browser, page, baseURL, '跟上云端');
  await pullBranch(page);
  await openMyChanges(page);
  await expect(itemOf(page, 'diverged')).toBeVisible();
  const commands = countCommands(page.context());
  await actionOf(page, 'diverged', 'discard-follow').click();
  const dialog = page.getByTestId('attention-discard-dialog');
  await expect(dialog.getByTestId('attention-discard-row')).toHaveCount(3);
  await expect(dialog).toContainText(
    t(
      '这条分支在此设备上的修改与没推送的版本都会丢掉，分支跟上云端；云端这条分支上的版本保留。放弃后不能恢复，不会向云端发送任何修改。'
    )
  );
  await dialog.getByTestId('attention-discard-cancel').click();
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('3');
  await expect(itemOf(page, 'diverged')).toBeVisible();
  await actionOf(page, 'diverged', 'discard-follow').click();
  await page.getByTestId('attention-discard-confirm').click();
  await expect(myChanges(page).getByTestId('attention-result')).toHaveAttribute('data-kind', 'success');
  await expect(itemOf(page, 'diverged')).toHaveCount(0);
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveCount(0);
  await expect(myChanges(page).getByTestId('my-changes-unfinished')).toHaveCount(0);
  expect(commands()).toBe(0);
  await openView(page, '分支');
  await expectList(page, '资产分类', 'name', ['另一台设备的', '起点']);
  expect((await state(page, keys(fixture), fixture.workbench)).tasks.find(item => item.id === task.id)!.head).not.toBe(
    task.head
  );
});

/**
 * 在变更请求列表里打开某条分支的变更请求。列表里标题链接的名称是「标题 · 状态」（D-33），按名称开头匹配：分支芯片的名称「分支：分支名 · …」
 * 同样含分支名，按链接找不会点到芯片。
 */
async function openPrOf(page: Page, branch: string) {
  await page
    .getByRole('link', { name: new RegExp(`^${branch} · `) })
    .first()
    .click();
}

test('结果不确定的推送与评论都不停用任何命令（D-29）：再发表评论、另一条分支推送都照常；回到分支甲推送，发出之前先按原幂等键核对那次推送——服务端没有收到，条目消失并写明这一点，送出的仍是原来那个版本、云端只多出 1 个版本；需要处理只剩评论那一条，带「确认结果」与「重试」（AC#4）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  // 编辑者（没有合并权）：无需审核时主动作是请求合并，分支甲有一条审核中的变更请求可以评论
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '分支甲');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await pushBranch(page);
  await createPr(page);
  const before = await cloudVersions(page, fixture, '分支甲');
  // 分支甲再推一次，请求没有送到服务端
  await openView(page, '分支');
  await createRecord(page, '资产分类', { 分类名: '甲二' });
  const sent: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'POST' || !request.url().includes('/commands')) return;
    const body = request.postDataJSON() as { type?: string; operationId?: string } | null;
    if (body?.type === 'upload') sent.push(body.operationId ?? '');
  });
  await dropCommands(page);
  await pushRound(page);
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  // 一条评论的回执丢失：结果不确定的评论，不带分支
  await openView(page, '变更请求');
  await openPrOf(page, '分支甲');
  await loseReceipts(page.context(), 4);
  await page.getByLabel(t('新评论'), { exact: true }).fill('第一条');
  await page.getByRole('button', { name: t('发表评论'), exact: true }).click();
  await openMyChanges(page);
  await expect(itemOf(page, 'uncertain')).toHaveCount(2, { timeout: 30_000 });
  // 再发表一条评论照常
  await openView(page, '变更请求');
  await openPrOf(page, '分支甲');
  await page.getByLabel(t('新评论'), { exact: true }).fill('看一下');
  await page.getByRole('button', { name: t('发表评论'), exact: true }).click();
  await expect(page.getByText('看一下', { exact: true }).first()).toBeVisible();
  // 分支乙的推送照常
  await createTask(page, '分支乙');
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await pushBranch(page);
  // 回到分支甲：推送不停用，读屏里没有「先确认结果」；发出之前核对，服务端没有收到，写明这一点，照常推送
  await openBranch(page, '分支甲');
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect((await describedReason(page, syncAction(page))) ?? '').not.toMatch(/确认结果|confirm the result/i);
  const first = sent[0];
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  await expect(
    page.getByText(t('服务端没有收到上次的{v0}：修改仍在这条分支上，这次照常发出', { v0: t('推送') }))
  ).toBeVisible();
  expect((await cloudVersions(page, fixture, '分支甲')).count).toBe(before.count + 1);
  // 送出的仍是原来那一批（同一个幂等键）
  expect(first).toBeTruthy();
  expect(sent.at(-1)).toBe(first);
  // 需要处理只剩评论那一条
  await openMyChanges(page);
  await expect(itemOf(page, 'uncertain')).toHaveCount(1);
  await expect(itemOf(page, 'uncertain')).not.toHaveAttribute('data-branch-id');
  expect(
    await itemOf(page, 'uncertain')
      .getByTestId('attention-action')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
  ).toEqual(['confirm', 'retry']);
});

test('离线：需要处理的条目与计数照常，每个动作保留、可聚焦并读出离线原因，点击不发请求、不产生新的待确认记录；状态标识是「离线」。恢复联网后自动查一次回执，服务端没有收到的保留并写明这一点，不自动重发（AC#7）', async ({
  page,
  browser,
  baseURL
}) => {
  const realtime = await holdRealtime(page);
  await pushedBranch(page, '离线分支');
  realtime.mute({ pinWorkspaceRow: true });
  await pushFromAnotherDevice(browser, page, baseURL, '离线分支');
  await createRecord(page, '资产分类', { 分类名: '本机' });
  await pushRound(page);
  realtime.unmute();
  // 工作区行不再需要回放，断网前等已接管的请求读完响应。
  await page.unrouteAll({ behavior: 'wait' });
  // 再造一条服务端没收到的推送：先另存一个新分支的推送被拦在发出之前（连同自动重发共 4 次都断开）
  await createTask(page, '没送到');
  await createRecord(page, '资产分类', { 分类名: '没送到的' });
  await page.route('**/collaboration-api/workspaces/*/*/commands', route => route.abort('internetdisconnected'));
  await pushRound(page);
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  await openMyChanges(page);
  await expect(items(page)).toHaveCount(2);
  const commands = countCommands(page.context());
  await page.context().setOffline(true);
  await expect(page.getByTestId('sync-status')).toHaveText(t('离线'));
  await expect(attentionCount(page)).toHaveAttribute('data-count', '2');
  await expect(attention(page).getByTestId('my-changes-attention-count')).toHaveText('2');
  for (const [kind, action] of [
    ['diverged', 'fork'],
    ['diverged', 'discard-follow'],
    ['uncertain', 'confirm'],
    ['uncertain', 'retry']
  ] as const) {
    const node = actionOf(page, kind, action);
    await node.focus();
    await expect(node).toBeFocused();
    await expect(node).toHaveAttribute('aria-disabled', 'true');
    expect(await describedReason(page, node)).toBe(t('当前离线。联网后可用；离线时不会发出请求'));
    // 停用的入口 Playwright 不点（aria-disabled）：直接派发点击，走真实的点击处理
    await node.dispatchEvent('click');
  }
  expect(commands()).toBe(0);
  await expect(items(page)).toHaveCount(2);
  // 恢复联网：自动查一次回执，查不到的保留并写明服务端没有收到；不自动重发、不自动推送
  await page.context().setOffline(false);
  await expect(itemOf(page, 'uncertain')).toContainText(
    t('服务端没有收到这次{v0}：可以按原请求重试', { v0: t('推送') })
  );
  await expect(actionOf(page, 'uncertain', 'retry')).not.toHaveAttribute('aria-disabled', 'true');
  expect(commands()).toBe(0);
});

test(
  '错误文案：分叉、网络中断与服务暂不可用（连同自动重发共发送 4 次）都写可读原因与下一步，技术详情默认折叠、展开后有错误码与版本标识；任何位置都不出现原始错误消息与未翻译的词条（AC#8）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const realtime = await holdRealtime(page);
    await pushedBranch(page, '文案');
    // 服务暂不可用：命令入口连续 4 次 503
    await createRecord(page, '资产分类', { 分类名: '不可用' });
    await failNextCommands(page, { count: 4, status: 503 });
    const unavailable = await pushRound(page);
    await expect(unavailable).toHaveAttribute('data-kind', 'failure');
    await expect(unavailable).toHaveText(
      t('推送结果未确认：{v0}。修改都在此设备；在「我的修改」页的需要处理里确认结果或重试', {
        v0: t('服务暂时不可用，请稍后按原请求重试')
      })
    );
    await expect(page.locator('body')).not.toContainText('Failed to fetch');
    await openMyChanges(page);
    const uncertain = itemOf(page, 'uncertain');
    await expect(uncertain).toBeVisible();
    const details = uncertain.getByTestId('attention-details');
    await expect(details).not.toHaveAttribute('open', /.*/);
    await details.locator('summary').click();
    await expect(details).toContainText('unavailable');
    await expect(details).toContainText(t('版本标识'));
    // 重试送达后再造一次网络中断：命令请求连同自动重发都在发出时断网
    await actionOf(page, 'uncertain', 'retry').click();
    // 重试的记录留到收到回复才清（重读、查回执、上传、确认整轮走完），整轮负载下会超过默认的 5 秒
    await expect(items(page)).toHaveCount(0, { timeout: 30_000 });
    await openView(page, '分支');
    await createRecord(page, '资产分类', { 分类名: '断网' });
    await dropCommands(page);
    const interrupted = await pushRound(page);
    await page.unroute(commandsPattern);
    await expect(interrupted).toHaveAttribute('data-kind', 'failure');
    await expect(interrupted).toHaveText(
      t('推送结果未确认：{v0}。修改都在此设备；在「我的修改」页的需要处理里确认结果或重试', {
        v0: t('网络中断：没有收到服务端的回应，可以按原请求重试')
      })
    );
    await expect(page.locator('body')).not.toContainText(/Failed to fetch|TypeError|net::ERR/);
    await openMyChanges(page);
    const offlineDetails = itemOf(page, 'uncertain').getByTestId('attention-details');
    await expect(offlineDetails).not.toHaveAttribute('open', /.*/);
    await offlineDetails.locator('summary').click();
    await expect(offlineDetails).toContainText('network');
    await actionOf(page, 'uncertain', 'retry').click();
    await expect(items(page)).toHaveCount(0, { timeout: 30_000 });
    // 再造一次分叉
    realtime.mute({ pinWorkspaceRow: true });
    await pushFromAnotherDevice(browser, page, baseURL, '文案');
    await openView(page, '分支');
    await createRecord(page, '资产分类', { 分类名: '分叉' });
    const diverged = await pushRound(page);
    realtime.unmute();
    await expect(diverged).toHaveText(
      t(
        '推送没有完成：这条分支在另一台设备上已有新版本。修改都在此设备；在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上'
      )
    );
    await openMyChanges(page);
    await expect(itemOf(page, 'diverged')).toContainText('文案');
    await expect(page.locator('body')).not.toContainText(/collaboration\.|Failed to fetch|TypeError/);
  }
);

test('同步按钮先拉取：本机已检查到云端这条分支的新版本时按钮是「拉取 ↓1」并显示 ↑2；拉取之后主干照常落地，这条分支不存成新版本、不发上传请求，需要处理多出分叉条目，按钮随后按「此分支已分叉」停用，↑2 不变（AC#10）', async ({
  page,
  browser,
  baseURL
}) => {
  await pushedBranch(page, '先拉取');
  await createRecord(page, '资产分类', { 分类名: '版本里的' });
  const release = await rejectNextUpload(page);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await release();
  await createRecord(page, '资产分类', { 分类名: '本机的修改' });
  // 另一台设备推送了这条分支，本机检查到它：↓1 是这条分支在云端领先的版本
  await pushFromAnotherDevice(browser, page, baseURL, '先拉取');
  await checkUpdates(page);
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1');
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('2');
  const uploads: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().includes('/commands'))
      uploads.push(String((request.postDataJSON() as { type?: string } | null)?.type));
  });
  await syncAction(page).click();
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await describedReason(page, syncAction(page))).toContain(t('此分支已分叉'));
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('2');
  expect(uploads).not.toContain('upload');
  await expect(attentionCount(page)).toHaveAttribute('data-count', '1');
});

/**
 * 把此设备上一条分支的推送待确认记录与本机记录里那一批上传都改成 `days` 天前首次发出（自动重试期限与回执保留期都按首次发出算），
 * 之后重新载入页面才生效。
 */
async function ageUpload(page: Page, branchId: string, days: number) {
  await page.evaluate(
    ({ branchId, days }) => {
      const at = Date.now() - days * 86_400_000;
      for (let index = 0; index < localStorage.length; index++) {
        const key = localStorage.key(index)!;
        const pending = key.startsWith('admin-collaboration-pending-v2:');
        const branch = key.startsWith('admin-collaboration-branch-v1:') && key.includes(branchId);
        // 只解析这两类记录：别的键（例如工作台标识、计数）不一定是 JSON
        if (!pending && !branch) continue;
        const value = JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null;
        if (pending && value?.['branchId'] === branchId)
          localStorage.setItem(key, JSON.stringify({ ...value, createdAt: at }));
        if (branch && value) {
          const uploads = (value['uploads'] as Record<string, unknown>[] | undefined) ?? [];
          localStorage.setItem(
            key,
            JSON.stringify({ ...value, uploads: uploads.map(item => ({ ...item, createdAt: at })) })
          );
        }
      }
    },
    { branchId, days }
  );
}

/** 让接下来 `count` 次命令请求都在发出时断网（服务端收不到）。 */
async function dropCommands(page: Page, count = 4) {
  await page.route(commandsPattern, route => route.abort('internetdisconnected'), { times: count });
}

/** 这条分支在云端的版本数（起点之后，沿第一父链）。 */
async function cloudVersions(page: Page, fixture: RoleFixture, branchName: string) {
  const space = fixture.workbench;
  const workspace = await state(page, keys(fixture), space);
  const task = workspace.tasks.find(item => item.name === branchName)!;
  const [registered] = await rows<{ base: string }>(
    page,
    keys(fixture),
    `admin_tasks?${scope(space)}&id=eq.${task.id}&select=base`
  );
  const commits = await rows<{ id: string; parent_ids: string[] }>(
    page,
    keys(fixture),
    `admin_commits?${scope(space)}&select=id,parent_ids`
  );
  const byId = new Map(commits.map(commit => [commit.id, commit]));
  let count = 0;
  for (let id: string | undefined = task.head; id && id !== registered?.base; id = byId.get(id)?.parent_ids[0])
    count += 1;
  return { taskId: task.id, count };
}

test('三条结果不确定的推送（甲已被接受、乙没有送到、丙首次发出已满 29 天）：重开后三条都在，另一个标签页显示同样的三条；甲确认后按已推送处理、云端只有一份；乙确认后写明服务端没有收到、条目保留，重试送出原来那个版本、云端只多 1 个版本（AC#5、AC#12）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  for (const name of ['丙', '甲']) {
    await createTask(page, name);
    await createRecord(page, '资产分类', { 分类名: `${name}的修改` });
    await loseReceipts(page.context(), 4);
    await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  }
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙的修改' });
  await dropCommands(page);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await page.unroute('**/collaboration-api/workspaces/*/*/commands');
  const bing = await cloudVersions(page, fixture, '丙');
  await ageUpload(page, bing.taskId, 29);
  // 关闭标签页后重新打开：三条都在；另一个标签页同样三条
  await page.reload();
  await enterWorkbench(page);
  await openMyChanges(page);
  await expect(itemOf(page, 'uncertain')).toHaveCount(3);
  await expect(attentionCount(page)).toHaveAttribute('data-count', '3');
  const other = await secondTab(page);
  await enterWorkbench(other);
  await openMyChanges(other);
  await expect(itemOf(other, 'uncertain')).toHaveCount(3);
  await other.close();
  const itemFor = (branch: string) => itemOf(page, 'uncertain').filter({ hasText: branch });
  // 甲：确认结果，按已推送处理，云端这个版本只有一份
  await itemFor('甲').locator('[data-testid="attention-action"][data-action="confirm"]').click();
  await expect(itemFor('甲')).toHaveCount(0);
  expect((await cloudVersions(page, fixture, '甲')).count).toBe(1);
  // 乙：确认结果写明服务端没有收到、条目保留；重试送出原来那个版本，云端只多 1 个版本
  await itemFor('乙').locator('[data-testid="attention-action"][data-action="confirm"]').click();
  await expect(itemFor('乙')).toContainText(t('服务端没有收到这次{v0}：可以按原请求重试', { v0: t('推送') }));
  await itemFor('乙').locator('[data-testid="attention-action"][data-action="retry"]').click();
  await expect(itemFor('乙')).toHaveCount(0, { timeout: 30_000 });
  // 条目在重试发出时就离开区块，服务端的回执随后才到：等云端登记上这条分支再数版本
  await expect(async () => expect((await cloudVersions(page, fixture, '乙')).count).toBe(1)).toPass({
    timeout: 30_000
  });
});

test('首次发出已满 29 天、服务端其实已接受的推送：条目写明已超过可自动确认的期限、动作是「重新发送」与「放弃」，不自动重发；放弃后那个版本仍计入 ↑N、列在「上次未完成上传的版本」，重试后按已推送处理、云端只有一份（AC#13）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '丙');
  await createRecord(page, '资产分类', { 分类名: '丙的修改' });
  await loseReceipts(page.context(), 4);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  const bing = await cloudVersions(page, fixture, '丙');
  await ageUpload(page, bing.taskId, 29);
  const sent = countCommands(page.context());
  await page.reload();
  await enterWorkbench(page);
  await openMyChanges(page);
  const item = itemOf(page, 'uncertain');
  await expect(item).toContainText(
    t('{v0}已超过可自动确认的期限，结果无法确认：核对云端后重新发送，或放弃（版本仍留在此设备）', { v0: t('推送') })
  );
  expect(
    await item
      .getByTestId('attention-action')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
  ).toEqual(['resend', 'abandon']);
  expect(sent()).toBe(0);
  await actionOf(page, 'uncertain', 'abandon').click();
  await expect(item).toHaveCount(0);
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  const unfinished = myChanges(page).getByTestId('my-changes-unfinished');
  await expect(unfinished).toBeVisible();
  await unfinished.getByTestId('my-changes-retry').click();
  await expect(unfinished).toHaveCount(0, { timeout: 30_000 });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveCount(0);
  expect((await cloudVersions(page, fixture, '丙')).count).toBe(1);
});

const syncStatus = (page: Page) => page.getByTestId('admin-status-bar').getByTestId('sync-status');

test('离线期间会话到期、已有一条分叉条目：留在当前页面，保存照常；状态标识写「会话已过期」、读屏描述写明离线且不带需要处理数；侧栏需要处理数为 1 等于区块里的条目数；同步按钮停用并读出原因；「重新登录」保留、可聚焦，离线时读出需要先联网（AC#6 后一种）', async ({
  page,
  browser,
  baseURL
}) => {
  const realtime = await holdRealtime(page);
  await pushedBranch(page, '会话到期');
  // 分叉条目由服务端拒绝推送产生：本机还没检查到另一台设备的版本（检查到了主动作就是拉取，推送发不出去）
  realtime.mute({ pinWorkspaceRow: true });
  await pushFromAnotherDevice(browser, page, baseURL, '会话到期');
  await createRecord(page, '资产分类', { 分类名: '本机的修改' });
  await pushRound(page);
  realtime.unmute();
  await openMyChanges(page);
  await expect(itemOf(page, 'diverged')).toHaveCount(1);
  const here = page.url();
  await page.clock.setFixedTime(Date.now() + 3 * 24 * 3600 * 1000);
  await page.context().setOffline(true);
  await expect(syncStatus(page)).toHaveText(t('会话已过期'));
  await expect(syncStatus(page)).toHaveAccessibleDescription(new RegExp(t('当前离线')));
  await expect(syncStatus(page)).not.toHaveAccessibleDescription(/需要处理|needs attention/i);
  await expect(attentionCount(page)).toHaveAttribute('data-count', '1');
  await expect(items(page)).toHaveCount(1);
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  expect((await describedReason(page, syncAction(page))) ?? '').toContain(t('会话已过期'));
  const relogin = page.getByTestId('sync-relogin');
  await relogin.focus();
  await expect(relogin).toBeFocused();
  await expect(relogin).toHaveAttribute('aria-disabled', 'true');
  await expect(relogin).toHaveAccessibleDescription(t('需要先联网才能重新登录'));
  await openView(page, '分支');
  await createRecord(page, '资产分类', { 分类名: '会话过期后保存的' });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('2');
  // 留在当前页面：没有被带去登录页
  expect(new URL(page.url()).origin).toBe(new URL(here).origin);
  await expect(page).not.toHaveURL(/\/login/);
  await page.context().setOffline(false);
});

test('离线期间会话到期、留在页面上保存了 1 条修改；联网后会话续期被 Auth 明确拒绝：带着当前地址回到登录页，已保存的修改都在；再登录同一账号回到原页面与分支，↑N 与离线时相同，不自动推送（AC#14）', async ({
  page
}) => {
  const { fixture } = await pushedBranch(page, '续期被拒');
  const sent = countCommands(page.context());
  await page.clock.setFixedTime(Date.now() + 3 * 24 * 3600 * 1000);
  await page.context().setOffline(true);
  await expect(syncStatus(page)).toHaveText(t('会话已过期'));
  await createRecord(page, '资产分类', { 分类名: '离线时保存的' });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  const before = new URL(page.url());
  await page.route('**/auth/v1/token?grant_type=refresh_token*', route =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'invalid_grant', error_description: 'Invalid Refresh Token' })
    })
  );
  await page.context().setOffline(false);
  await expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
  await page.unroute('**/auth/v1/token?grant_type=refresh_token*');
  await page.clock.setFixedTime(Date.now());
  // 验证码用过即失效：同一账号再登录要签出新的
  await login(page, await freshOtp(page.request, fixture.accounts.editor), `${before.pathname}${before.search}`);
  await enterWorkbench(page);
  expect(new URL(page.url()).pathname).toBe(before.pathname);
  await expect(page.getByTestId('branch-chip')).toContainText(t('分支：{v0}', { v0: '续期被拒' }));
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  expect(sent()).toBe(0);
});

/** 记下这一页发出的上传命令的幂等键（不拦截）。 */
function uploadsSent(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'POST' || !request.url().includes('/commands')) return;
    const body = request.postDataJSON() as { type?: string; operationId?: string } | null;
    if (body?.type === 'upload') sent.push(body.operationId ?? '');
  });
  return sent;
}

/**
 * 编辑者（主干保护：无需审核）在「分支甲」上推送并请求合并，变更请求上一条评论的回执丢失（结果不确定、不带分支）；之后分支甲
 * 再保存一条，等着推送。
 */
async function uncertainCommentOnBranch(page: Page) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '分支甲');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await pushBranch(page);
  await createPr(page);
  await openView(page, '变更请求');
  await openPrOf(page, '分支甲');
  await loseReceipts(page.context(), 4);
  await page.getByLabel(t('新评论'), { exact: true }).fill('结果不确定的评论');
  await page.getByRole('button', { name: t('发表评论'), exact: true }).click();
  await openMyChanges(page);
  await expect(itemOf(page, 'uncertain')).toHaveCount(1, { timeout: 30_000 });
  await openView(page, '分支');
  await createRecord(page, '资产分类', { 分类名: '甲二' });
  return fixture;
}

/** 合并者绕过界面向主干合并 1 个版本：本机检查之后同步按钮是「拉取 ↓1」。 */
async function oneMainVersion(page: Page, browser: Browser, baseURL: string | undefined, fixture: RoleFixture) {
  const merger = await mainMerger(browser, baseURL, fixture);
  await merger.next();
  await merger.close();
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
}

/** 同步按钮不停用、读屏里没有「先确认结果」之类的停用原因（D-29，C13）。 */
async function notHeldByPending(page: Page) {
  await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
  expect((await describedReason(page, syncAction(page))) ?? '').not.toMatch(/确认结果|confirm the result/i);
}

/** 需要处理只剩那条评论：不带分支，动作是「确认结果」与「重试」。 */
async function onlyCommentLeft(page: Page) {
  await openMyChanges(page);
  await expect(itemOf(page, 'uncertain')).toHaveCount(1);
  await expect(itemOf(page, 'uncertain')).not.toHaveAttribute('data-branch-id');
  expect(
    await itemOf(page, 'uncertain')
      .getByTestId('attention-action')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
  ).toEqual(['confirm', 'retry']);
}

test('发出之前核对，第一种：服务端其实已接受那次推送（只是回执丢失），主干有 1 个待拉取的版本——拉取入口不停用；拉取发出之前按原幂等键核对，按成功处理，条目消失，不再上传，云端那个版本只有一份，↑N 不再计它；拉取落地后再拉取同一状态不重复落地；评论那条不被核对、仍可确认与重试（AC#15）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await uncertainCommentOnBranch(page);
  const before = await cloudVersions(page, fixture, '分支甲');
  await loseReceipts(page.context(), 4);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  // 服务端其实收到了那次推送
  expect((await cloudVersions(page, fixture, '分支甲')).count).toBe(before.count + 1);
  await oneMainVersion(page, browser, baseURL, fixture);
  await notHeldByPending(page);
  const sent = uploadsSent(page);
  await pullBranch(page);
  // 核对到已被接受：按已推送记账，不再上传；云端这个版本只有一份
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveCount(0);
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
  expect(sent).toEqual([]);
  expect((await cloudVersions(page, fixture, '分支甲')).count).toBe(before.count + 1);
  // 再拉取同一状态：已是最新，不重复落地
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'check');
  expect(sent).toEqual([]);
  await onlyCommentLeft(page);
});

test('发出之前核对，第二种：服务端没有收到那次推送，主干有 1 个待拉取的版本——拉取入口不停用；拉取发出之前核对到服务端没有收到，条目消失并写明这一点，版本与修改留在分支甲；随后的推送照常发出，送出的仍是原来那个版本，云端只多出这 1 个版本；评论那条不被核对（AC#15）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await uncertainCommentOnBranch(page);
  const before = await cloudVersions(page, fixture, '分支甲');
  const sent = uploadsSent(page);
  await dropCommands(page);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
  await page.unroute(commandsPattern);
  const first = sent[0];
  expect(first).toBeTruthy();
  await oneMainVersion(page, browser, baseURL, fixture);
  await notHeldByPending(page);
  await pullBranch(page);
  await expect(
    page.getByText(t('服务端没有收到上次的{v0}：修改仍在这条分支上，这次照常发出', { v0: t('推送') }))
  ).toBeVisible();
  // 版本与修改留在分支甲：仍计入 ↑N，推送照常发出，送出的仍是原来那个版本
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  await onlyCommentLeft(page);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
  expect(sent.at(-1)).toBe(first);
  expect((await cloudVersions(page, fixture, '分支甲')).count).toBe(before.count + 1);
  await onlyCommentLeft(page);
});

test('发出之前核对，第三种：回执查询本身因网络失败（设备仍显示在线）——推送入口不停用；这次推送按网络失败处理并写明原因，不发出上传，本机什么都不改，条目与修改都在；评论那条不被核对（AC#15）', async ({
  page
}) => {
  await uncertainCommentOnBranch(page);
  await dropCommands(page);
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
  await page.unroute(commandsPattern);
  await openMyChanges(page);
  await expect(itemOf(page, 'uncertain')).toHaveCount(2);
  const receipts = /\/rest\/v1\/admin_receipts\?/;
  await page.route(receipts, route => route.abort('internetdisconnected'));
  await expect(syncStatus(page)).toHaveText(t('在线'));
  await notHeldByPending(page);
  const commands = countCommands(page.context());
  const result = await pushRound(page);
  await expect(result).toHaveAttribute('data-kind', 'failure');
  await expect(result).toHaveText(
    t('推送没有完成：{v0}。修改仍保留在此设备，可以再推送一次', {
      v0: t('核对上次请求的结果时连不上服务端：这次没有发出，本机什么都没改')
    })
  );
  expect(commands()).toBe(0);
  await page.unroute(receipts);
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  await expect(itemOf(page, 'uncertain')).toHaveCount(2);
  await expect(
    attention(page).locator('[data-testid="attention-item"][data-kind="uncertain"][data-branch-id]')
  ).toHaveCount(1);
});

/** 实体页的撤销按钮（可访问名称是「撤销 (Ctrl+Z) n」，rx-model 的词条）。 */
const undoButton = (page: Page) =>
  editor(page).getByRole('button', { name: t('撤销 (Ctrl+Z) {p0}').split('{p0}')[0]!.trim() });

/**
 * 扣住本页接下来第一次取云端版本（`admin_commit_exchange`）：另存之后原分支跟上云端、放弃并跟上，都在独占段里取云端版本，扣住它
 * 动作就停在独占段里，便于观察另一个标签页。`reached` 在请求到达时兑现，`release()` 放行。
 */
async function holdExchange(page: Page) {
  let release: () => void = () => undefined;
  const gateOpen = new Promise<void>(resolve => (release = resolve));
  let reached: () => void = () => undefined;
  const arrived = new Promise<void>(resolve => (reached = resolve));
  let held = false;
  await page.route('**/rest/v1/rpc/admin_commit_exchange', async route => {
    if (held) return route.fallback();
    held = true;
    reached();
    await gateOpen;
    await route.fallback();
  });
  return { reached: arrived, release };
}

/**
 * AC#11 的现场：推送被服务端以分叉拒绝之后，同一分支另开一个标签页乙（先挂上遮罩观察者），两页各保存一条（撤销栈里都有可撤销的
 * 保存）；本页表单里有未保存的输入时进不了「我的修改」页（离开拦截），两个出路都点不到；放弃输入后进入「我的修改」页。
 */
async function divergedOnTwoTabs(page: Page, browser: Browser, baseURL: string | undefined, name: string) {
  const realtime = await holdRealtime(page);
  await pushedBranch(page, name);
  realtime.mute({ pinWorkspaceRow: true });
  await pushFromAnotherDevice(browser, page, baseURL, name);
  await createRecord(page, '资产分类', { 分类名: '本机的修改' });
  await pushRound(page);
  realtime.unmute();
  const other = await secondTab(page);
  await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: name }), { timeout: 20_000 });
  await createRecord(page, '资产分类', { 分类名: '本页的' });
  await createRecord(other, '资产分类', { 分类名: '乙页的' });
  await expect(undoButton(page)).toBeEnabled();
  await expect(undoButton(other)).toBeEnabled();
  // 本页有未保存的输入：点侧栏「我的修改」被拦下（对话框是模态的，直接派发点击），出路所在的页面进不去
  await unsavedForm(page, '还没保存');
  await page.getByTestId('space-my-changes').first().dispatchEvent('click');
  await expect(page.getByText(t('先在编辑界面里保存或取消未保存的输入'), { exact: true }).first()).toBeVisible();
  await expect(myChanges(page)).toHaveCount(0);
  await expect(page.getByTestId('attention-fork-dialog')).toHaveCount(0);
  await page.getByRole('button', { name: t('取消'), exact: true }).click();
  await openMyChanges(page);
  await expect(itemOf(page, 'diverged')).toHaveCount(1);
  return other;
}

/**
 * 动作停在独占段里时另一个标签页乙被遮住：遮罩写明另一个标签页正在切换与新建分支（另存与放弃并跟上都属于这一类，ADMIN-US-250），
 * 乙的保存与同步按钮都点不到。随后放行。
 */
async function otherGatedWhile(other: Page, hold: Awaited<ReturnType<typeof holdExchange>>) {
  await hold.reached;
  await expect(gate(other)).toHaveAttribute('data-reason', 'busy', { timeout: 30_000 });
  await expect(gate(other)).toContainText(
    t('{v0}正在{v1}，结束后自动恢复', { v0: t('另一个标签页'), v1: t('切换分支') })
  );
  await blocked(syncAction(other));
  await blocked(editor(other).getByRole('button', { name: t('+ 新增'), exact: true }));
  hold.release();
}

/** 两个标签页的撤销按钮都不可用：动作结束时撤销栈已清空。 */
async function undoCleared(tabs: readonly Page[]) {
  for (const tab of tabs) {
    await entityTab(tab, '资产分类');
    await expect(undoButton(tab)).toBeDisabled();
  }
}

test('多标签页下另存为新分支：本页有未保存的输入时进不了出路所在的页面；确认后执行期间另一个标签页乙被遮罩、写明正在进行的动作，保存与命令被挡住；结束后乙不刷新即跟到新分支，两个标签页的撤销栈都已清空（AC#11）', async ({
  page,
  browser,
  baseURL
}) => {
  const other = await divergedOnTwoTabs(page, browser, baseURL, '多页另存');
  await actionOf(page, 'diverged', 'fork').click();
  const dialog = page.getByTestId('attention-fork-dialog');
  await dialog.getByTestId('attention-fork-name').fill('另存到这里');
  const hold = await holdExchange(page);
  await dialog.getByTestId('attention-fork-confirm').click();
  await otherGatedWhile(other, hold);
  await expect(myChanges(page).getByTestId('attention-result')).toHaveText(
    t('已另存为新分支「{v0}」，原分支已跟上云端，原变更请求仍对应原分支。下一步：为新分支创建变更请求', {
      v0: '另存到这里'
    }),
    { timeout: 30_000 }
  );
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '另存到这里' }));
  await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
  await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '另存到这里' }), { timeout: 30_000 });
  await undoCleared([page, other]);
  await other.close();
});

test('多标签页下放弃本机修改并跟上：本页有未保存的输入时进不了出路所在的页面；确认后执行期间另一个标签页乙被遮罩、写明正在进行的动作，保存与命令被挡住；结束后乙不刷新即跟上云端的这条分支，两个标签页的撤销栈都已清空（AC#11）', async ({
  page,
  browser,
  baseURL
}) => {
  const other = await divergedOnTwoTabs(page, browser, baseURL, '多页跟上');
  await actionOf(page, 'diverged', 'discard-follow').click();
  const hold = await holdExchange(page);
  await page.getByTestId('attention-discard-confirm').click();
  await otherGatedWhile(other, hold);
  await expect(myChanges(page).getByTestId('attention-result')).toHaveText(
    t('已放弃本机修改，分支「{v0}」已跟上云端', { v0: '多页跟上' }),
    { timeout: 30_000 }
  );
  await expect(itemOf(page, 'diverged')).toHaveCount(0);
  await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
  await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '多页跟上' }));
  // 乙不刷新即读到跟上之后的数据：云端这条分支上的两条，本页与乙页保存的都已放弃
  await expectList(other, '资产分类', 'name', ['另一台设备的', '起点']);
  await undoCleared([page, other]);
  await other.close();
});

test('推送请求发出后服务端以会话失效拒绝：推送停止，两个标签页都回到登录页（D-10），另一页表单里未保存的输入随页面丢失；再登录回到原页面与分支，结果提示写明上次推送没有完成、可以在「我的修改」页重试，该版本列在「上次未完成上传的版本」，重试后云端只多出这 1 个版本（AC#6 前一种）', async ({
  page
}) => {
  const { fixture } = await pushedBranch(page, '登录失效');
  const before = await cloudVersions(page, fixture, '登录失效');
  await createRecord(page, '资产分类', { 分类名: '失效前保存的' });
  const other = await secondTab(page);
  await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '登录失效' }), { timeout: 20_000 });
  await entityTab(other, '资产分类');
  await unsavedForm(other, '乙页未保存的输入');
  const here = new URL(page.url());
  await page.route(commandsPattern, async route => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (body?.type !== 'upload') return route.fallback();
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'unauthenticated', message: '会话已失效，请重新登录', details: {} })
    });
  });
  await openPushBox(page);
  const uploads: number[] = [];
  page.on('response', response => {
    if (response.request().method() === 'POST' && response.url().includes('/commands')) uploads.push(response.status());
  });
  await pushBoxAction(page).click();
  // 回到登录页；没回去时读出停在了哪里（地址、轮次、结果提示、命令响应），便于定位
  await expect
    .poll(
      async () => {
        if (new URL(page.url()).pathname === '/login') return 'login';
        const result = page.getByTestId('sync-result');
        const text = (await result.count()) ? await result.first().textContent() : 'none';
        const round = await syncGroup(page)
          .getAttribute('data-sync-round')
          .catch(() => null);
        const dialog = await pushDialog(page).count();
        return `${page.url()} round=${round} dialog=${dialog} result=${text} commands=${uploads.join(',')}`;
      },
      { timeout: 30_000 }
    )
    .toBe('login');
  await expect(other).toHaveURL(/\/login/, { timeout: 30_000 });
  await page.unroute(commandsPattern);
  await other.close();
  await login(page, await freshOtp(page.request, fixture.accounts.editor), `${here.pathname}${here.search}`);
  await enterWorkbench(page);
  expect(new URL(page.url()).pathname).toBe(here.pathname);
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '登录失效' }));
  await expect(page.getByTestId('sync-result')).toHaveText(
    t('上次推送没有完成：修改都在此设备，可以在「我的修改」页的「上次未完成上传的版本」里重试'),
    { timeout: 30_000 }
  );
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  await openMyChanges(page);
  const unfinished = myChanges(page).getByTestId('my-changes-unfinished');
  await expect(unfinished).toBeVisible();
  await unfinished.getByTestId('my-changes-retry').click();
  await expect(unfinished).toHaveCount(0, { timeout: 30_000 });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveCount(0);
  expect((await cloudVersions(page, fixture, '登录失效')).count).toBe(before.count + 1);
});
