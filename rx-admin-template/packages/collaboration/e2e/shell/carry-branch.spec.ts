import { expect, test, type Browser, type Locator, type Page, type Request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../src/changes.js';
import { testPointsKey } from '../../src/client/test-points.js';
import type { Records } from '../../src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  act,
  branchMenuNames,
  commandRoute,
  createRecord,
  createTask,
  editRecord,
  enterWorkbench,
  exchangeCommit,
  expectList,
  expectUnpushed,
  fillSettled,
  isCommandRequest,
  login,
  openBranch,
  pullBranch,
  pullRevision,
  pushBranch,
  pushRound,
  recordValue,
  state,
  t
} from '../support/index.js';

/**
 * 新建分支时带走已推送分支上的未推送修改（ADMIN-US-273）的三端用例：三个 Playwright 项目跑同一份文件，对话框的停用原因、
 * 带不走时的说明的位置、文案与 testid 三端相同（AC#7）。判定与重放都在协作包内核里，三端没有各自的代码；内核单测见
 * `src/client/team-tasks.spec.ts`「把已推送分支上的未推送修改带到新分支」与 `src/client/carry.spec.ts`。
 */

const chip = (page: Page) => page.getByTestId('branch-chip');
const dialogOf = (page: Page) => page.getByTestId('branch-dialog');
const confirmOf = (dialog: Locator) => dialog.getByRole('button', { name: t('新建分支'), exact: true });
/** 芯片的文字（与 branch-chip.ts 同样拼法）：分支名是用户内容，不经翻译。 */
const branchText = (name: string, ...parts: string[]) => [t('分支：{v0}', { v0: name }), ...parts].join(' · ');
const keys = (fixture: RoleFixture) => ({ supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey });

/** 记下页面发往命令入口的请求（只看 POST）。 */
function commandLog(page: Page) {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    if (isCommandRequest(request)) sent.push(request.url());
  });
  return sent;
}

/** 经芯片下拉打开「新建分支…」对话框并填好名称。 */
async function newBranchDialog(page: Page, name: string) {
  await chip(page).click();
  await page.getByTestId('branch-new').click();
  const dialog = dialogOf(page);
  await fillSettled(dialog.getByLabel(t('分支名称'), { exact: true }), name);
  return dialog;
}

/**
 * 以合并者的会话经命令入口把一组记录从 `before` 改成 `after` 并合并进主干（无需审核的工作台）：建分支、上传一个版本、送审、
 * 生成合并预览、合并。与界面上的推送与合并同一条写路径。
 */
async function mergeIntoMain(page: Page, authorId: string, fixture: RoleFixture, before: Records, after: Records) {
  const space = fixture.workbench;
  const head = (await state(page, keys(fixture), space)).head;
  const id = randomUUID();
  await act(page, space, { type: 'task', id, name: `seed-${id.slice(0, 8)}`, expectedHead: head });
  const commit = exchangeCommit(
    `commit-${id}`,
    head,
    authorId,
    'seed',
    diffRecords(before, after, () => 'assets')
  );
  await act(page, space, { type: 'upload', register: null, taskId: id, expectedHead: head, commits: [commit] });
  await act(page, space, { type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  await act(page, space, {
    type: 'pr_state',
    prId: id,
    status: 'review',
    expectedRevision: await pullRevision(page, space, id)
  });
  const candidate = await act(page, space, {
    type: 'candidate',
    prId: id,
    expectedRevision: await pullRevision(page, space, id),
    resolutions: []
  });
  const current = await state(page, keys(fixture), space);
  await act(page, space, {
    type: 'merge',
    prId: id,
    candidateId: candidate['candidateId'],
    expectedSource: current.tasks.find(task => task.id === id)!.head,
    expectedTarget: current.head
  });
}

/** 主干上的「办公」：起点的取值。 */
const office = (id: string, description: string): Records => ({
  [id]: { entity: 'AssetCategory', fields: { name: '办公', description } }
});

/**
 * 无需审核的工作台：合并者先把「办公」（说明「旧说明」）合并进主干；编辑者进入工作台（首次载入带上它），建分支「乙」、新增
 * 「乙的分类」并推送。
 */
async function pushedBranch(page: Page, browser: Browser, baseURL: string | undefined) {
  const fixture = await roleFixture(page.request, 0, 'none');
  const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
  const officeId = randomUUID();
  await mergeIntoMain(merger.page, fixture.accounts.merger.id, fixture, {}, office(officeId, '旧说明'));
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙的分类' });
  await pushBranch(page);
  return { fixture, merger, officeId };
}

test('已推送分支上的 2 项未推送修改带到新分支：位置变为「调价」、两项都在且取值不变、仅在此设备；切回乙是已推送的版本、未推送 0；没有发命令，云端乙不变（AC#1）', async ({
  page,
  browser,
  baseURL
}) => {
  const { fixture, merger } = await pushedBranch(page, browser, baseURL);
  await merger.context.close();
  const space = fixture.workbench;
  const pushedHead = (await state(page, keys(fixture), space)).tasks.find(task => task.name === '乙')!.head;
  await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
  await createRecord(page, '资产分类', { 分类名: '新增的' });
  await expectUnpushed(page, 2);
  const sent = commandLog(page);
  const dialog = await newBranchDialog(page, '调价');
  await expect(dialog.getByTestId('branch-carry-carry')).not.toHaveAttribute('aria-disabled', 'true');
  await dialog.getByTestId('branch-carry-carry').check();
  await confirmOf(dialog).click();
  await expect(dialog).toHaveCount(0);
  await expect(chip(page)).toHaveAttribute('data-branch-state', 'local');
  await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备'), t('未推送 {v0}', { v0: 2 })));
  // 「调价」上是本机主干的数据加这两项修改，不带乙已推送的「乙的分类」
  await expectList(page, '资产分类', 'name', ['办公', '新增的']);
  expect(await recordValue(page, '资产分类', ['name', '办公'], '说明')).toBe('我的说明');
  // 切回乙：回到已推送的版本，未推送 0，仍是已推送
  await openBranch(page, '乙');
  await expect(chip(page)).toHaveAttribute('data-branch-state', 'pushed');
  await expectUnpushed(page, 0);
  await expectList(page, '资产分类', 'name', ['办公', '乙的分类']);
  expect(await recordValue(page, '资产分类', ['name', '办公'], '说明')).toBe('旧说明');
  expect(sent).toEqual([]);
  const after = await state(page, keys(fixture), space);
  expect(after.tasks.find(task => task.name === '乙')!.head).toBe(pushedHead);
  expect(after.tasks.some(task => task.name === '调价')).toBe(false);
});

test('戊上未推送的 1 项改的是戊已推送版本里才新增的记录：不创建分支、零变化，对话框保留并用记录显示名写明依赖已推送的内容，可改选「留在原分支」（AC#2）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '戊');
  await createRecord(page, '资产分类', { 分类名: '戊的分类' });
  await pushBranch(page);
  await editRecord(page, '资产分类', ['name', '戊的分类'], { 说明: ['', '改了说明'] });
  await expectUnpushed(page, 1);
  const sent = commandLog(page);
  const dialog = await newBranchDialog(page, '调价');
  await dialog.getByTestId('branch-carry-carry').check();
  await confirmOf(dialog).click();
  const problem = dialog.getByTestId('branch-carry-problem');
  await expect(problem).toContainText(t('这些修改都没有带走，仍留在原分支上'));
  const items = problem.getByTestId('branch-carry-problem-item');
  await expect(items).toHaveCount(1);
  await expect(items).toHaveAttribute('data-kind', 'depends');
  await expect(items).toHaveText(t('「{v0}」的修改依赖本分支已推送的内容', { v0: '戊的分类' }));
  await expect(problem).toContainText(t('可以改选「留在原分支」'));
  // 零变化：对话框保留，仍在戊上、未推送 1
  await expect(dialog).toBeVisible();
  await expect(chip(page)).toHaveText(branchText('戊', t('已推送'), t('未推送 {v0}', { v0: 1 })));
  // 改选「留在原分支」：照常新建，戊上的修改留着
  await dialog.getByTestId('branch-carry-stay').check();
  await confirmOf(dialog).click();
  await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备')));
  await openBranch(page, '戊');
  await expectUnpushed(page, 1);
  expect(await recordValue(page, '资产分类', ['name', '戊的分类'], '说明')).toBe('改了说明');
  expect(sent).toEqual([]);
});

test('乙上 2 项未推送修改里 1 项改的是乙已推送版本里才新增的记录：整组都不带、零变化，只写明那一项，另一项也留在乙上（AC#3）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙的分类' });
  await pushBranch(page);
  await editRecord(page, '资产分类', ['name', '乙的分类'], { 说明: ['', '改了说明'] });
  await createRecord(page, '资产分类', { 分类名: '新增的' });
  await expectUnpushed(page, 2);
  const dialog = await newBranchDialog(page, '调价');
  await dialog.getByTestId('branch-carry-carry').check();
  await confirmOf(dialog).click();
  const items = dialog.getByTestId('branch-carry-problem').getByTestId('branch-carry-problem-item');
  await expect(items).toHaveCount(1);
  await expect(items).toHaveAttribute('data-kind', 'depends');
  await expect(items).toHaveText(t('「{v0}」的修改依赖本分支已推送的内容', { v0: '乙的分类' }));
  await expect(dialog.getByTestId('branch-carry-problem')).not.toContainText('新增的');
  await expect(chip(page)).toHaveText(branchText('乙', t('已推送'), t('未推送 {v0}', { v0: 2 })));
  // 取消：两项修改都还在乙上
  await dialog.getByRole('button', { name: t('取消'), exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['乙的分类', '新增的']);
  expect(await branchMenuNames(page)).not.toContain('调价');
});

test('乙上 2 项未推送修改里 1 项与本机主干在同一字段上取值不同：不创建分支、零变化，用记录显示名与字段标签写明，并写明留在原分支后用「更新分支」处理（AC#4）', async ({
  page,
  browser,
  baseURL
}) => {
  const { fixture, merger, officeId } = await pushedBranch(page, browser, baseURL);
  // 合并者把「办公」的说明改成「主干说明」并合并；编辑者拉取：本机主干上是新说明，乙还在旧主干上
  await mergeIntoMain(
    merger.page,
    fixture.accounts.merger.id,
    fixture,
    office(officeId, '旧说明'),
    office(officeId, '主干说明')
  );
  await merger.context.close();
  await pullBranch(page);
  await expect(chip(page)).toContainText(t('分支：{v0}', { v0: '乙' }));
  await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
  await createRecord(page, '资产分类', { 分类名: '新增的' });
  await expectUnpushed(page, 2);
  const dialog = await newBranchDialog(page, '调价');
  await dialog.getByTestId('branch-carry-carry').check();
  await confirmOf(dialog).click();
  const problem = dialog.getByTestId('branch-carry-problem');
  const items = problem.getByTestId('branch-carry-problem-item');
  await expect(items).toHaveCount(1);
  await expect(items).toHaveAttribute('data-kind', 'field');
  await expect(items).toHaveAttribute('data-record-id', officeId);
  await expect(items).toHaveText(t('「{v0}」的「{v1}」与本机主干不一致', { v0: '办公', v1: t('说明') }));
  await expect(problem).toContainText(t('可以留在原分支，之后用「更新分支」处理'));
  await expect(dialog).toBeVisible();
  await expect(chip(page)).toContainText(branchText('乙', t('已推送'), t('未推送 {v0}', { v0: 2 })));
});

test('乙上有已存成、尚未确认上传结果的版本，另有 1 项未推送修改：「把这些修改带到新分支」停用、可聚焦并读出原因（AC#5）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙的分类' });
  await pushBranch(page);
  // 再推一次，请求送到了服务端、回应在路上丢了：版本已存成，上传结果未确认
  await createRecord(page, '资产分类', { 分类名: '已存成的' });
  await page.route(
    commandRoute,
    async route => {
      await route.fetch();
      await route.abort('connectionreset');
    },
    { times: 4 }
  );
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  await page.unroute(commandRoute);
  await createRecord(page, '资产分类', { 分类名: '另一项' });
  const dialog = await newBranchDialog(page, '调价');
  const carry = dialog.getByTestId('branch-carry-carry');
  await expect(carry).toHaveAttribute('aria-disabled', 'true');
  await expect(carry).toHaveAttribute('aria-description', t('上次推送的结果尚未确认，先重试或确认上次推送'));
  await carry.focus();
  await expect(carry).toBeFocused();
  await carry.click({ force: true });
  await expect(carry).not.toBeChecked();
  await expect(confirmOf(dialog)).toBeDisabled();
  await dialog.getByTestId('branch-carry-stay').check();
  await expect(confirmOf(dialog)).toBeEnabled();
});

test('新分支已写入、原分支尚未放弃时关闭页面（注入）：重新打开后两项修改在「调价」上，乙上的已放弃、回到已推送的版本，两条分支都在下拉里（AC#6）', async ({
  page
}) => {
  // 内核的测试注入点：停在「新分支已写入、原分支尚未放弃」，在页面上记一个标记供用例等待
  await page.addInitScript(key => {
    Object.assign(globalThis, {
      [key]: {
        'carry-written': () => {
          document.documentElement.dataset['testPoint'] = 'carry-written';
          return new Promise(() => undefined);
        }
      }
    });
  }, testPointsKey);
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙的分类' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '丙' });
  await expectUnpushed(page, 2);
  const dialog = await newBranchDialog(page, '调价');
  await dialog.getByTestId('branch-carry-carry').check();
  await confirmOf(dialog).click();
  await expect(page.locator('html')).toHaveAttribute('data-test-point', 'carry-written');
  // 关闭页面，在同一浏览器上下文里重新打开同一工作台（同一登录会话、同一本机库，不带注入点）
  const context = page.context();
  await page.close();
  const again = await context.newPage();
  await again.goto('/');
  await enterWorkbench(again);
  await expect(chip(again)).toHaveText(branchText('调价', t('仅在此设备'), t('未推送 {v0}', { v0: 2 })));
  await expectList(again, '资产分类', 'name', ['甲', '丙']);
  const names = await branchMenuNames(again);
  expect(names.filter(name => name === '乙')).toHaveLength(1);
  expect(names.filter(name => name === '调价')).toHaveLength(1);
  await openBranch(again, '乙');
  await expectUnpushed(again, 0);
  await expectList(again, '资产分类', 'name', ['乙的分类']);
});
