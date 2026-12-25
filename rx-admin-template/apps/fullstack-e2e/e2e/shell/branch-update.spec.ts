import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
  type Request
} from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { diffRecords } from '../../../../../packages/rx-collaboration/src/changes.js';
import type { Records } from '../../../../../packages/rx-collaboration/src/model.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import { expectNoUntranslatedText } from '../support/audit.js';
import {
  accountContext,
  act,
  anotherDevice,
  api,
  bilingual,
  branchChip,
  cancelConflicts,
  cancelUpdate,
  chooseConflict,
  closeBranchMenu,
  commandRoutes,
  confirmConflicts,
  confirmUpdate,
  conflictItem,
  countCommands,
  createPr,
  createRecord,
  createTask,
  editor,
  editRecord,
  enterWorkbench,
  entityTab,
  exchangeCommit,
  expectList,
  expectUnpushed,
  fillField,
  freshOtp,
  holdRealtime,
  insertCategory,
  isCollaborationWrite,
  login,
  loseReceipts,
  mergedElsewhere,
  openBranch,
  openBranchMenu,
  openPr,
  openPrTab,
  openView,
  pullBranch,
  pushBranch,
  pushRound,
  recordValue,
  renameCategory,
  rows,
  rpc,
  scope,
  secondTab,
  state,
  syncAction,
  syncGroup,
  t,
  uiLanguage,
  unsavedInput,
  updateBranch,
  updateConfirm,
  updateConfirmLines,
  updateConflicts,
  updateEntry,
  updateResult,
  whileOffline
} from '../support/index.js';

/**
 * 更新分支（ADMIN-US-256 步骤二）的三端用例：三个 Playwright 项目跑同一份文件，入口、冲突处理、确认框、结果提示与 testid 三端相同。
 * 三方推导、重放、接替登记与回退都在协作包内核里，三端没有各自的代码；内核单测见 `src/client/branch-update.spec.ts`、
 * `src/client/team-tasks.spec.ts`「更新分支：本机重放与接替登记（ADMIN-US-256 步骤三、四）」与 `src/client/sync-workbench.spec.ts`
 * 「更新分支（ADMIN-US-256 步骤二、三）」。
 */

const category = (name: string, description: string | null = null) => ({
  entity: 'AssetCategory',
  fields: { name, description }
});
/** 按原文匹配的正则（译文里的标点不当作正则语法）。 */
const literal = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
/** 分支下拉旁芯片上的落后数。 */
const behindCount = (page: Page) => page.getByTestId('branch-chip-behind');

/** 「我的修改」页与需要处理区块（条目 `attention-item`、动作 `attention-action`、结果 `attention-result`）。 */
const myChanges = (page: Page) => page.getByTestId('my-changes');
const attention = (page: Page) => myChanges(page).getByTestId('my-changes-attention');
const itemOf = (page: Page, kind: string) =>
  attention(page).locator(`[data-testid="attention-item"][data-kind="${kind}"]`);
const actionOf = (page: Page, kind: string, action: string) =>
  itemOf(page, kind).locator(`[data-testid="attention-action"][data-action="${action}"]`);
/** 侧栏「我的修改」入口上的需要处理数。 */
const attentionCount = (page: Page) => page.getByTestId('space-my-changes').first().getByTestId('sync-attention-count');
/** 经侧栏打开「我的修改」，等清单载入完。 */
async function openMyChanges(page: Page) {
  await openView(page, '我的修改');
  await expect(myChanges(page)).toBeVisible();
  await expect(myChanges(page).locator('[data-loading]')).toHaveCount(0);
}
/** 某个元素经 `aria-describedby` 读出的原因。 */
async function describedReason(page: Page, target: ReturnType<Page['getByTestId']>) {
  const id = await target.getAttribute('aria-describedby');
  return id ? page.locator(`[id="${id}"]`).textContent() : null;
}
/** 把修改搬过去的冲突处理对话框（`conflict-dialog`，场景 `move`）：目标一侧是主干（AC#7）或更新后的分支（AC#4）。 */
const moveConflicts = (page: Page, target: 'main' | 'successor') =>
  page.locator(`[data-testid="conflict-dialog"][data-scene="move"][data-target="${target}"]`);

/**
 * 记下页面发往云端的写请求与版本下发（命令、读取函数的 POST），离线用例断言一条都没有。会话层的联网探测（ADMIN-US-252
 * 的重试）是 GET，不算。
 */
function cloudRequests(page: Page) {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    const url = request.url();
    const read = request.method() === 'POST' && url.includes('/rest/v1/rpc/');
    if (isCollaborationWrite(request) || read) sent.push(url);
  });
  return sent;
}

/** 管理员的浏览器上下文（准备主干、让主干前进；无需审核的工作台里管理员有合并权）。 */
async function adminSide(browser: Browser, baseURL: string | undefined, fixture: RoleFixture) {
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  return { ...admin, id: fixture.accounts.admin.id };
}

/** 以管理员的会话绕过界面把主干从 `before` 改成 `after`（一键合并，主干前进 1 个版本）。 */
async function advanceMain(admin: { page: Page; id: string }, fixture: RoleFixture, before: Records, after: Records) {
  await mergedElsewhere(
    admin.page,
    fixture,
    admin.id,
    `主干-${randomUUID().slice(0, 8)}`,
    diffRecords(before, after, () => 'assets')
  );
}

/** 等 ↓N 跟上再拉取，之后分支菜单与芯片写明落后 `behind`。 */
async function pullBehind(page: Page, behind: number) {
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText(String(behind), { timeout: 30_000 });
  await pullBranch(page);
  await expect(behindCount(page)).toContainText(t('落后 {v0}', { v0: behind }));
}

/**
 * 无需审核的工作台：管理员先把「办公」合进主干；编辑者建分支「调价」、推送 2 个版本，再新增 1 项不推送；管理员随后让主干前进
 * `mainVersions` 个版本（每个新增一条分类，与分支不冲突），编辑者拉取，分支落后 `mainVersions`。
 */
async function pushedBehind(page: Page, browser: Browser, baseURL: string | undefined, mainVersions = 3) {
  const fixture = await roleFixture(page.request, 0, 'none');
  const admin = await adminSide(browser, baseURL, fixture);
  const office = randomUUID();
  await advanceMain(admin, fixture, {}, { [office]: category('办公', '旧说明') });
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '第一个版本' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '第二个版本' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '只在此设备' });
  await expectUnpushed(page, 1);
  for (let index = 1; index <= mainVersions; index++)
    await advanceMain(admin, fixture, {}, { [randomUUID()]: category(`主干${index}`) });
  await admin.context.close();
  await pullBehind(page, mainVersions);
  return { fixture, office };
}

test.describe('仅在此设备的分支（ADMIN-US-256 步骤二前半）', () => {
  test('更新仅在此设备的分支（离线）：冲突处理恰好列出 2 处，取消零变化；按所选完成后不发云端请求、分支名与状态不变，↑N 等于仍与主干不同的记录数（AC#2）', async ({
    page,
    browser,
    baseURL
  }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    const main0: Records = {
      [a]: category('办公', '旧说明'),
      [b]: category('仓储', '旧仓储'),
      [c]: category('闲置', '没人动')
    };
    await advanceMain(admin, fixture, {}, main0);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    // 4 项修改：办公与仓储的说明（主干也改了同一字段）、闲置的名称（主干改了它的说明）、新增一条
    await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
    await editRecord(page, '资产分类', ['name', '仓储'], { 说明: ['旧仓储', '我的仓储'] });
    await editRecord(page, '资产分类', ['name', '闲置'], { 分类名: ['闲置', '闲置二'] });
    await createRecord(page, '资产分类', { 分类名: '新增的' });
    await expectUnpushed(page, 4);
    await advanceMain(admin, fixture, main0, {
      [a]: category('办公', '主干A'),
      [b]: category('仓储', '主干B'),
      [c]: category('闲置', '主干C')
    });
    await admin.context.close();
    await pullBehind(page, 1);
    const sent = cloudRequests(page);
    await whileOffline(page, async () => {
      // 等页面认出离线再点：第一段在点击时按在线状态决定取不取回云端主干
      await expect(page.getByTestId('sync-status')).toHaveText(t('离线'));
      // 仅在此设备的分支离线照常可用
      await updateBranch(page);
      await expect(updateConflicts(page)).toBeVisible();
      await expect(updateConflicts(page).getByTestId('conflict-item')).toHaveCount(2);
      await expect(conflictItem(page, `${a}/description`)).toBeVisible();
      await expect(conflictItem(page, `${b}/description`)).toBeVisible();
      // 取消：列表、↑N、芯片都不变
      await cancelConflicts(page);
      await expectUnpushed(page, 4);
      await expect(behindCount(page)).toContainText(t('落后 {v0}', { v0: 1 }));
      await expectList(page, '资产分类', 'name', ['办公', '仓储', '闲置二', '新增的']);
      // 重新进入：1 处用我的、1 处用主干的
      await updateBranch(page);
      await chooseConflict(page, `${a}/description`, 'source');
      await chooseConflict(page, `${b}/description`, 'target');
      await confirmConflicts(page);
      await expect(updateConfirm(page)).toHaveAttribute('data-kind', 'local');
      const lines = await updateConfirmLines(page);
      expect(lines).toContain(t('主干的 {v0} 个新版本将并进分支「{v1}」', { v0: 1, v1: '调价' }));
      expect(lines).toContain(t('不会推送，修改仍只存在于此设备'));
      expect(lines).toContain(t('当前离线：只并入此设备已有的主干版本'));
      const result = await confirmUpdate(page);
      await expect(result).toHaveAttribute('data-outcome', 'done');
      await expect(result).toHaveAttribute('data-kind', 'local');
      await expect(result).toContainText(t('已并入主干的 {v0} 个版本', { v0: 1 }));
      await expect(result).toContainText(t('修改仍只存在于此设备，没有推送'));
      // 最新主干加我的修改：用我的那处是我的值，用主干的那处是主干的值，闲置两人改的不同字段都在
      await expectList(page, '资产分类', 'name', ['办公', '仓储', '闲置二', '新增的']);
      await expectList(page, '资产分类', 'description', ['我的说明', '主干B', '主干C', null]);
      // 仍与主干不同的记录：办公、闲置、新增的（仓储已与主干相同）
      await expectUnpushed(page, 3);
      await expect(behindCount(page)).toHaveCount(0);
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'local');
      await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
      // 在离线期间断言：恢复联网之后的重读不算进这次更新
      expect(sent).toEqual([]);
    });
  });

  test('更新做不成时零变化：未保存输入定位到表单，本机写入被拒时写明撞了主干的哪条记录并能跳过去（AC#6）', async ({
    page,
    browser,
    baseURL
  }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '同名分类' });
    // 同事把同名的分类合进主干（分类名唯一）
    await advanceMain(admin, fixture, {}, { [randomUUID()]: category('同名分类') });
    await admin.context.close();
    await pullBehind(page, 1);
    // 未保存的输入：被拦下，焦点回到表单，不打开冲突处理与确认框
    await entityTab(page, '资产分类');
    await editor(page)
      .getByRole('button', { name: t('+ 新增'), exact: true })
      .click();
    await fillField(page, '分类名', '没保存的分类');
    await expect(unsavedInput(page)).toHaveCount(0);
    // 对话框是模态的：鼠标点不到顶栏，这里直接派发点击
    await branchChip(page).dispatchEvent('click');
    await page.getByTestId('branch-update').dispatchEvent('click');
    await expect(page.getByText(t('先在编辑界面里保存或取消未保存的输入'), { exact: true }).first()).toBeVisible();
    await expect(updateConfirm(page)).toHaveCount(0);
    const input = page.getByRole('group', { name: new RegExp(`^${t('分类名')}( \\*)?$`) }).locator('input');
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('没保存的分类');
    await page.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(unsavedInput(page)).toHaveCount(0);
    // 本机写入被拒（定向检查撞了唯一键）：没有冲突，直接是确认框；确认后结果提示写明撞了主干上的哪条，分支与 ↑N 不变
    await updateBranch(page);
    const result = await confirmUpdate(page);
    await expect(result).toHaveAttribute('data-outcome', 'refused');
    await expect(result).toContainText(t('更新分支没有完成：合并之后有检查不通过，分支与修改都没有变'));
    const problem = result.getByTestId('branch-update-problem');
    await expect(problem).toHaveCount(1);
    // 字段标签取应用传给协作界面的标签：分类的名称在协作界面里写「名称」（apps/*/collaboration-labels.ts），表单上的「分类名」不是它
    await expect(problem).toContainText(
      t('「{v0}」的「{v1}」与主干上的「{v2}」撞了：{v3}', {
        v0: '同名分类',
        v1: t('名称'),
        v2: '同名分类',
        v3: t('名称必须唯一')
      })
    );
    await expect(result).toContainText(t('改掉其中一方后再更新分支'));
    await expectUnpushed(page, 1);
    await expect(behindCount(page)).toContainText(t('落后 {v0}', { v0: 1 }));
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await problem.getByRole('button', { name: t('转到这条记录'), exact: true }).click();
    await expect(page).toHaveURL(/\/entities\/assets\/AssetCategory\?filter=/);
  });
});

test.describe('已推送的分支（ADMIN-US-256 步骤二后半）', () => {
  test(
    '更新已推送的分支：确认框写明并入 3 个主干版本、推送到哪条分支、谁能看到与 1 项只在此设备的修改，取消零变化；确认后不刷新即是最新主干加我的修改，芯片已推送且不落后，轮次不变，第二个标签页跟随（AC#1）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const { fixture } = await pushedBehind(page, browser, baseURL);
      const before = await state(page, fixture, fixture.workbench);
      const original = before.tasks.find(task => task.name === '调价')!;
      const round = await syncGroup(page).getAttribute('data-sync-round');
      const other = await secondTab(page);
      // 等第二个标签页进入完、停在同一条分支上：它进入时占着独占段，这时点更新会以「另一个标签页正在进入工作台」被拒
      await expect(branchChip(other)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(behindCount(other)).toContainText(t('落后 {v0}', { v0: 3 }));
      await updateBranch(page);
      await expect(updateConfirm(page)).toHaveAttribute('data-kind', 'pushed');
      expect(await updateConfirmLines(page)).toEqual([
        t('会把主干的 {v0} 个版本并进分支并一并推送', { v0: 3 }),
        t('推送到「{v0}」', { v0: '调价' }),
        t('本工作台有查看权的成员都能看到'),
        t('其中 {v0} 项是未推送、只存在于此设备的修改', { v0: 1 }),
        t('原来的 {v0} 个版本收进「更新前的历史」，更新后的分支从 1 个版本开始', { v0: 2 })
      ]);
      // 取消：零变化
      await cancelUpdate(page);
      await expectUnpushed(page, 1);
      await expect(behindCount(page)).toContainText(t('落后 {v0}', { v0: 3 }));
      expect((await state(page, fixture, fixture.workbench)).tasks).toEqual(before.tasks);
      // 确认
      await updateBranch(page);
      const result = await confirmUpdate(page);
      await expect(result).toHaveAttribute('data-outcome', 'done');
      await expect(result).toHaveAttribute('data-kind', 'pushed');
      await expect(result).toContainText(t('已并入主干的 {v0} 个版本', { v0: 3 }));
      await expect(result).toContainText(t('已推送到「{v0}」', { v0: '调价' }));
      await expect(syncGroup(page)).toHaveAttribute('data-sync-round', round!);
      await expectList(page, '资产分类', 'name', [
        '办公',
        '第一个版本',
        '第二个版本',
        '只在此设备',
        '主干1',
        '主干2',
        '主干3'
      ]);
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
      await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
      await expectUnpushed(page, 0);
      await expect(behindCount(page)).toHaveCount(0);
      // 云端：原分支已被接替，接替分支以最新主干为起点、只有 1 个版本，作者是我，说明写明并入了几个主干版本；主干不变
      const after = await state(page, fixture, fixture.workbench);
      expect(after.head).toBe(before.head);
      const [successor] = await rows<{ id: string; base: string; head: string; succeeded_from: string }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=id,base,head,succeeded_from`
      );
      expect(successor.base).toBe(before.head);
      const [version] = await rows<{ parent_ids: string[]; author_id: string; message: string }>(
        page,
        fixture,
        `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(successor.head)}&select=parent_ids,author_id,message`
      );
      expect(version).toEqual({
        parent_ids: [before.head],
        author_id: fixture.accounts.editor.id,
        // 版本说明按更新时的界面语言写下（successionMessage 经 tx）：英文项目里是英文
        message: t('更新分支：并入主干的 {v0} 个版本', { v0: 3 })
      });
      const [replaced] = await rows<{ succeeded_by: string | null }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&id=eq.${original.id}&select=succeeded_by`
      );
      expect(replaced.succeeded_by).toBe(successor.id);
      // 第二个标签页不刷新即跟随：同样的数据与芯片
      await expect(branchChip(other)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(behindCount(other)).toHaveCount(0);
      await expectList(other, '资产分类', 'name', [
        '办公',
        '第一个版本',
        '第二个版本',
        '只在此设备',
        '主干1',
        '主干2',
        '主干3'
      ]);
      await other.close();
    }
  );

  test('更新已推送的分支：主干已含分支的全部修改时照常接替，确认框写明更新后没有修改，云端接替分支以最新主干为起点、没有版本（AC#1）', async ({
    page,
    browser,
    baseURL
  }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    const office = randomUUID();
    const main0: Records = { [office]: category('办公', '旧说明') };
    await advanceMain(admin, fixture, {}, main0);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '同一个说明'] });
    await pushBranch(page);
    // 主干的新版本里已有同样的取值
    await advanceMain(admin, fixture, main0, { [office]: category('办公', '同一个说明') });
    await admin.context.close();
    await pullBehind(page, 1);
    const before = await state(page, fixture, fixture.workbench);
    const original = before.tasks.find(task => task.name === '调价')!;
    await updateBranch(page);
    expect(await updateConfirmLines(page)).toContain(t('更新后这条分支没有修改'));
    const result = await confirmUpdate(page);
    await expect(result).toHaveAttribute('data-outcome', 'done');
    await expect(result).toContainText(t('更新后这条分支没有修改'));
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await expectUnpushed(page, 0);
    const [successor] = await rows<{ base: string; head: string }>(
      page,
      fixture,
      `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=base,head`
    );
    expect(successor).toEqual({ base: before.head, head: before.head });
  });

  test(
    '更新已推送的分支：冲突按所选完成后云端只有 1 个版本、↑N 为 0，送审生成的合并预览没有冲突（AC#2）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const fixture = await roleFixture(page.request, 0, 'none');
      const admin = await adminSide(browser, baseURL, fixture);
      const [a, b] = [randomUUID(), randomUUID()];
      const main0: Records = { [a]: category('办公', '旧说明'), [b]: category('仓储', '旧仓储') };
      await advanceMain(admin, fixture, {}, main0);
      await login(page, fixture.accounts.editor);
      await enterWorkbench(page);
      await createTask(page, '调价');
      await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
      await editRecord(page, '资产分类', ['name', '仓储'], { 说明: ['旧仓储', '我的仓储'] });
      await pushBranch(page);
      await advanceMain(admin, fixture, main0, { [a]: category('办公', '主干A'), [b]: category('仓储', '主干B') });
      await admin.context.close();
      await pullBehind(page, 1);
      await updateBranch(page);
      await expect(updateConflicts(page).getByTestId('conflict-item')).toHaveCount(2);
      await chooseConflict(page, `${a}/description`, 'source');
      await chooseConflict(page, `${b}/description`, 'target');
      await confirmConflicts(page);
      await expect(updateConfirm(page)).toHaveAttribute('data-kind', 'pushed');
      const result = await confirmUpdate(page);
      await expect(result).toHaveAttribute('data-outcome', 'done');
      await expectList(page, '资产分类', 'description', ['我的说明', '主干B']);
      await expectUnpushed(page, 0);
      // 云端：同名的接替分支以最新主干为起点、只有 1 个版本
      const current = await state(page, fixture, fixture.workbench);
      const [successor] = await rows<{ id: string; name: string; base: string; head: string }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=not.is.null&select=id,name,base,head`
      );
      expect(successor.name).toBe('调价');
      expect(successor.base).toBe(current.head);
      const [version] = await rows<{ parent_ids: string[] }>(
        page,
        fixture,
        `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(successor.head)}&select=parent_ids`
      );
      expect(version.parent_ids).toEqual([current.head]);
      // 接替分支送审：合并预览没有冲突
      const submitted = await act(page, fixture.workbench, {
        type: 'submit',
        id: randomUUID(),
        taskId: successor.id,
        title: '调价',
        description: '',
        expectedSource: successor.head
      });
      expect(Number(submitted['conflictCount'])).toBe(0);
    }
  );

  test('更新入口停用并读出原因：已推送而离线；审核中的分支照常更新、变更请求跟到接替分支（ADMIN-US-257 AC#1）；失去编辑权后入口不出现（AC#6、AC#8）', async ({
    page,
    browser,
    baseURL
  }) => {
    const { fixture } = await pushedBehind(page, browser, baseURL, 1);
    // 已推送而离线：入口保留、可聚焦，读出离线的出路
    await whileOffline(page, async () => {
      const entry = await updateEntry(page);
      await expect(entry).toHaveAttribute('aria-disabled', 'true');
      await expect(entry).toHaveAttribute('data-disabled-reason', 'offline');
      await expect(entry).toHaveAttribute('aria-description', literal(t('联网后再试：更新已推送的分支要一并推送')));
      // 停用的入口 Playwright 不点（aria-disabled）：直接派发点击，走真实的点击处理，证明它不打开确认框
      await entry.dispatchEvent('click');
      await expect(updateConfirm(page)).toHaveCount(0);
      await closeBranchMenu(page);
    });
    // 有进行中的变更请求（审核中）：ADMIN-US-257 起入口照常可用，确认框另写明变更请求会跟到更新后的分支；更新之后变更请求改指接替分支、
    // 合并预览清空（原来的批准不再计入）
    const current = await state(page, fixture, fixture.workbench);
    const branch = current.tasks.find(task => task.name === '调价')!;
    const prId = randomUUID();
    await act(page, fixture.workbench, {
      type: 'submit',
      id: prId,
      taskId: branch.id,
      title: '调价',
      description: '',
      expectedSource: branch.head
    });
    await expect(async () => {
      const entry = await updateEntry(page);
      await expect(entry).not.toHaveAttribute('aria-disabled', 'true', { timeout: 2_000 });
      await expect(entry).not.toHaveAttribute('data-disabled-reason', /.+/, { timeout: 2_000 });
      await closeBranchMenu(page);
    }).toPass({ timeout: 30_000 });
    await updateBranch(page);
    expect(await updateConfirmLines(page)).toContain(t('变更请求会跟到更新后的分支，已有的批准需要重新给出'));
    await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
    const [moved] = await rows<{ task_id: string; candidate_id: string | null; status: string }>(
      page,
      fixture,
      `admin_prs?${scope(fixture.workbench)}&id=eq.${prId}&select=task_id,candidate_id,status`
    );
    const [successor] = await rows<{ id: string }>(
      page,
      fixture,
      `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${branch.id}&select=id`
    );
    expect(moved).toEqual({ task_id: successor.id, candidate_id: null, status: 'review' });
    // 失去编辑权：管理员把编辑者降为只读成员，入口不出现（管理员在准备主干时已登录过一次，验证码用过即失效，再登录要新的）
    const admin = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.admin));
    const [member] = await rows<{ generation: number }>(
      admin.page,
      fixture,
      `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
    );
    await act(admin.page, fixture.workbench, {
      type: 'member',
      userId: fixture.accounts.editor.id,
      permissions: fixture.permissions.viewer,
      active: true,
      expectedGeneration: member.generation
    });
    await admin.context.close();
    await expect(async () => {
      await expect(await updateEntry(page)).toHaveCount(0, { timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await closeBranchMenu(page);
    // 更新时那 1 项未推送的修改已随接替一并推送
    await expectUnpushed(page, 0);
  });

  test('分支已分叉时更新入口停用：保留、可聚焦，读屏读出先处置分叉那一条，点击不发请求、不产生条目（AC#6）', async ({
    page,
    browser,
    baseURL
  }) => {
    const realtime = await holdRealtime(page);
    const { fixture } = await pushedBehind(page, browser, baseURL, 1);
    // 另一台设备（同一账号的会话，绕过界面）在云端这条分支上多推送一个版本；本机先不知道，推送被服务端以分叉拒绝
    realtime.mute({ pinWorkspaceRow: true });
    const branch = (await state(page, fixture, fixture.workbench)).tasks.find(task => task.name === '调价')!;
    await act(page, fixture.workbench, {
      type: 'upload',
      register: null,
      taskId: branch.id,
      expectedHead: branch.head,
      commits: [
        exchangeCommit(
          randomUUID(),
          branch.head,
          fixture.accounts.editor.id,
          '另一台设备',
          insertCategory('另一台设备的')
        )
      ]
    });
    const rejected = await pushRound(page);
    await expect(rejected).toHaveAttribute('data-kind', 'failure');
    realtime.unmute();
    await openMyChanges(page);
    await expect(itemOf(page, 'diverged')).toHaveCount(1);
    const entry = await updateEntry(page);
    await expect(entry).toHaveAttribute('aria-disabled', 'true');
    await expect(entry).toHaveAttribute('data-disabled-reason', 'diverged');
    await expect(entry).toHaveAttribute(
      'aria-description',
      literal(t('在「我的修改」页的需要处理里另存为新分支，或放弃本机修改并跟上'))
    );
    await entry.focus();
    await expect(entry).toBeFocused();
    const commands = countCommands(page.context());
    // 停用的入口 Playwright 不点（aria-disabled）：直接派发点击，走真实的点击处理
    await entry.dispatchEvent('click');
    await expect(updateConfirm(page)).toHaveCount(0);
    await expect(updateConflicts(page)).toHaveCount(0);
    expect(commands()).toBe(0);
    await closeBranchMenu(page);
    await expect(attention(page).locator('[data-testid="attention-item"]')).toHaveCount(1);
  });
});

// 按 AC#8 的情形走一遍，只是结构性的：这两种角色名下不会有分支，停在「主干」位置上，入口在判定权限之前就因位置不出现。功能权限表
// 藏起入口的那道门由上面「失去编辑权后入口不出现」的降权一步与 role-bypass 的 `update-branch › succeed` 探针断言
test('只读成员与审核者打开分支菜单没有「更新分支」（AC#8）', bilingual, async ({ page, browser, baseURL }) => {
  const fixture = await roleFixture(page.request);
  for (const role of ['viewer', 'reviewer'] as const) {
    const side = await accountContext(browser, baseURL, fixture.accounts[role]);
    await enterWorkbench(side.page);
    const menu = await openBranchMenu(side.page);
    await expect(menu.getByTestId('branch-menu-item').first()).toBeVisible();
    await expect(menu.getByTestId('branch-update')).toHaveCount(0);
    await closeBranchMenu(side.page);
    await side.context.close();
  }
});

test.describe('更新前的历史与另一名成员（ADMIN-US-256 步骤三，AC#3）', () => {
  test(
    '更新前的历史：只读列出原来 2 个版本的说明、作者与时间并可展开改动；另一名成员经读取接口读到接替分支与已被接替的原分支，向原分支上传与送审被拒（AC#3）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const fixture = await roleFixture(page.request, 0, 'none');
      const admin = await adminSide(browser, baseURL, fixture);
      const office = randomUUID();
      const main0: Records = { [office]: category('办公', '旧说明') };
      await advanceMain(admin, fixture, {}, main0);
      await login(page, fixture.accounts.editor);
      await enterWorkbench(page);
      await createTask(page, '调价');
      // 更新前推送 2 个版本，说明逐一手写，便于在「更新前的历史」里按说明认出
      await createRecord(page, '资产分类', { 分类名: '第一个版本' });
      await pushBranch(page, '第一个版本');
      await createRecord(page, '资产分类', { 分类名: '第二个版本' });
      await pushBranch(page, '第二个版本');
      await advanceMain(admin, fixture, main0, { ...main0, [randomUUID()]: category('主干1') });
      await admin.context.close();
      await pullBehind(page, 1);
      const before = await state(page, fixture, fixture.workbench);
      const original = before.tasks.find(task => task.name === '调价')!;
      await updateBranch(page);
      await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
      // 从分支芯片下拉打开「更新前的历史」
      const menu = await openBranchMenu(page);
      await expect(menu.getByTestId('branch-prior-history')).toBeVisible();
      await menu.getByTestId('branch-prior-history').click();
      const dialog = page.getByTestId('prior-history-dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('data-task-id', original.id);
      await expect(dialog).toContainText(t('分支「{v0}」更新之前的版本', { v0: '调价' }));
      // 只读列出原来 2 个版本的说明、作者与时间，可展开各自的改动
      const versions = dialog.getByTestId('prior-history-list');
      await expect(versions.getByTestId('history-row')).toHaveCount(2);
      await expect(dialog).toContainText('第一个版本');
      await expect(dialog).toContainText('第二个版本');
      for (const row of await versions.getByTestId('history-row').all()) {
        await expect(row).toContainText(fixture.accounts.editor.email);
        await expect(row.locator('time')).toHaveAttribute('datetime', /T/);
        await expect(row.getByTestId('history-records')).toContainText(t('改了 {v0} 条记录', { v0: 1 }));
      }
      // 没有任何编辑入口：勾选、对比、恢复与拉取都不给，唯一的按钮是「关闭」
      for (const testid of [
        'history-select',
        'history-compare-bar',
        'history-compare',
        'history-restore',
        'history-pull'
      ])
        await expect(dialog.getByTestId(testid)).toHaveCount(0);
      const firstRow = versions.getByTestId('history-row').first();
      await firstRow.locator('summary').click();
      await expect(firstRow.locator('details')).toHaveAttribute('open', '');
      await dialog.getByTestId('prior-history-close').click();
      await expect(dialog).toHaveCount(0);
      // 另一名成员经读取接口读到接替分支与已被接替的原分支：分支名称不变，版本从更新后的那一个开始（说明写明并入了几个主干版本、作者是我）；
      // 原分支的全部版本仍读得到，状态为已被接替
      const other = await accountContext(browser, baseURL, fixture.accounts.reviewer);
      const [successor] = await rows<{ id: string; name: string; base: string; head: string }>(
        other.page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=id,name,base,head`
      );
      expect(successor.name).toBe('调价');
      const [version] = await rows<{ parent_ids: string[]; author_id: string; message: string }>(
        other.page,
        fixture,
        `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(successor.head)}&select=parent_ids,author_id,message`
      );
      expect(version).toEqual({
        parent_ids: [successor.base],
        author_id: fixture.accounts.editor.id,
        // 版本说明按更新时的界面语言写下（successionMessage 经 tx）：英文项目里是英文
        message: t('更新分支：并入主干的 {v0} 个版本', { v0: 1 })
      });
      const [replaced] = await rows<{ head: string; succeeded_by: string | null }>(
        other.page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&id=eq.${original.id}&select=head,succeeded_by`
      );
      expect(replaced.succeeded_by).toBe(successor.id);
      expect(replaced.head).toBe(original.head);
      const [oldVersion] = await rows<{ id: string }>(
        other.page,
        fixture,
        `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(original.head)}&select=id`
      );
      expect(oldVersion.id).toBe(original.head);
      await other.context.close();
      // 我绕过界面向原分支上传一个版本、为原分支新建变更请求：都被服务端拒绝并写明分支已被接替，原分支不变
      const beforeRefusal = await state(page, fixture, fixture.workbench);
      const upload = await api(page, fixture.workbench, {
        type: 'upload',
        register: null,
        taskId: original.id,
        expectedHead: original.head,
        commits: [
          exchangeCommit(
            randomUUID(),
            original.head,
            fixture.accounts.editor.id,
            '绕过界面',
            insertCategory('绕过界面')
          )
        ]
      });
      expect(upload.status, JSON.stringify(upload.body)).toBe(409);
      expect(upload.body['error']).toBe('state');
      const submit = await api(page, fixture.workbench, {
        type: 'submit',
        id: randomUUID(),
        taskId: original.id,
        title: '调价',
        description: '',
        expectedSource: original.head
      });
      expect(submit.status, JSON.stringify(submit.body)).toBe(409);
      expect(submit.body['error']).toBe('state');
      const afterRefusal = await state(page, fixture, fixture.workbench);
      expect(afterRefusal.tasks.map(task => ({ id: task.id, head: task.head }))).toEqual(
        beforeRefusal.tasks.map(task => ({ id: task.id, head: task.head }))
      );
      expect(afterRefusal.prs.map(pr => pr.id)).toEqual(beforeRefusal.prs.map(pr => pr.id));
    }
  );
});

test.describe('另一台设备（ADMIN-US-256 步骤三，AC#4）', () => {
  /**
   * 两台设备的共同起点：管理员先把「办公」合进主干；编辑者（设备一）建分支「调价」、推送 2 个版本；同一账号的设备二（新浏览器上下文，
   * 不带本机记录）打开这条分支。之后设备一更新分支，设备二不刷新先观察——芯片变为「已被接替」、↓N 增加。
   */
  async function twoDevices(page: Page, browser: Browser, baseURL: string | undefined) {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    const office = randomUUID();
    await advanceMain(admin, fixture, {}, { [office]: category('办公', '旧说明') });
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '第一个版本' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: '第二个版本' });
    await pushBranch(page);
    const other = await anotherDevice(browser, page, baseURL);
    const device = await other.newPage();
    await device.goto('/');
    await enterWorkbench(device);
    await openBranch(device, '调价');
    return { fixture, admin, office, other, device };
  }

  /** 设备一：新增 1 项不推送（此前可能已有修改），主干前进 1 个版本后拉取并更新分支（不冲突，直接完成）。 */
  async function updateOnDeviceOne(
    page: Page,
    fixture: RoleFixture,
    admin: { page: Page; id: string; context: BrowserContext },
    office: string,
    unpushed: number
  ) {
    await createRecord(page, '资产分类', { 分类名: '只在此设备' });
    await expectUnpushed(page, unpushed);
    const main0 = { [office]: category('办公', '旧说明') };
    await advanceMain(admin, fixture, main0, { ...main0, [randomUUID()]: category('主干1') });
    await admin.context.close();
    await pullBehind(page, 1);
    await updateBranch(page);
    await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
  }

  test(
    '另一台设备：没有未推送修改时芯片先显示已被接替、↓N 增加，拉取后跟到更新后的分支且不产生条目（AC#4）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const { fixture, admin, office, other, device } = await twoDevices(page, browser, baseURL);
      await updateOnDeviceOne(page, fixture, admin, office, 1);
      // 设备二不刷新先观察：芯片状态为已被接替，↓N 增加（主干 1 个 + 接替分支自己的 1 个），列表数据不变
      await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'succeeded', { timeout: 30_000 });
      await expect(branchChip(device)).toContainText(t('已被接替'));
      await expect(syncGroup(device).getByTestId('sync-pullable-count')).toHaveText('2', { timeout: 30_000 });
      await expectList(device, '资产分类', 'name', ['办公', '第一个版本', '第二个版本']);
      // 拉取后跟到更新后的分支：名称不变、数据是最新的，不产生条目
      await pullBranch(device);
      await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(branchChip(device)).toContainText(t('分支：{v0}', { v0: '调价' }));
      await expectList(device, '资产分类', 'name', ['办公', '第一个版本', '第二个版本', '只在此设备', '主干1']);
      await expectUnpushed(device, 0);
      await expect(syncGroup(device).getByTestId('sync-pullable-count')).toHaveCount(0);
      await openMyChanges(device);
      await expect(attentionCount(device)).toHaveCount(0);
      await expect(itemOf(device, 'succeeded')).toHaveCount(0);
      await other.close();
    }
  );

  test(
    '另一台设备：有 2 项未推送修改时推送停用并有一条需要处理，搬到更新后的分支时取值不同的 1 项进入冲突处理，完成后 2 项修改在更新后的分支上未推送（AC#4）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const { fixture, admin, office, other, device } = await twoDevices(page, browser, baseURL);
      // 设备二改 2 项：办公的说明（设备一更新时也会改同一字段）与一条新增
      await editRecord(device, '资产分类', ['name', '办公'], { 说明: ['旧说明', '设备二的说明'] });
      await createRecord(device, '资产分类', { 分类名: '设备二的' });
      await expectUnpushed(device, 2);
      // 设备一：同样改办公的说明、新增 1 项不推送，然后更新分支
      await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
      await updateOnDeviceOne(page, fixture, admin, office, 2);
      // 设备二不刷新先观察：芯片已被接替、↓N 增加、2 项修改还在；分支菜单是纯列表、不写出路（D-35）
      await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'succeeded', { timeout: 30_000 });
      await expect(branchChip(device)).toContainText(t('已被接替'));
      await expect(syncGroup(device).getByTestId('sync-pullable-count')).toHaveText('2', { timeout: 30_000 });
      await expectUnpushed(device, 2);
      const menu = await openBranchMenu(device);
      await expect(menu.getByTestId('branch-context')).toHaveCount(0);
      await closeBranchMenu(device);
      // 拉取：修改原样保留，需要处理里有一条写明 2 项修改与两条出路
      await pullBranch(device);
      await expectUnpushed(device, 2);
      await openMyChanges(device);
      const item = itemOf(device, 'succeeded');
      await expect(item).toBeVisible();
      await expect(item.getByTestId('attention-branch')).toContainText('调价');
      await expect(item).toContainText(
        t('这条分支已在另一台设备更新，此设备还有 {v0} 项未推送的修改：可以搬到更新后的分支，或另存为新分支', { v0: 2 })
      );
      expect(
        await item
          .getByTestId('attention-action')
          .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
      ).toEqual(['move-successor', 'fork']);
      await expect(attentionCount(device)).toHaveAttribute('data-count', '1');
      // 搬到更新后的分支：取值不同的那 1 项进入冲突处理，选「用我的」
      await actionOf(device, 'succeeded', 'move-successor').click();
      const conflicts = moveConflicts(device, 'successor');
      await expect(conflicts).toBeVisible();
      await expect(conflicts.getByTestId('conflict-item')).toHaveCount(1);
      await expect(conflicts.getByTestId('conflict-item').first()).toHaveAttribute(
        'data-conflict-key',
        `${office}/description`
      );
      await conflicts.getByTestId('conflict-item').first().getByTestId('conflict-use-source').check();
      await expect(conflicts.getByTestId('conflict-confirm-reason')).toHaveCount(0);
      await conflicts.getByTestId('conflict-confirm').click();
      await expect(conflicts).toHaveCount(0);
      // 完成后 2 项修改在更新后的分支上、未推送，条目消失
      const result = myChanges(device).getByTestId('attention-result');
      await expect(result).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
      await expect(result).toHaveText(t('已把 {v0} 项修改搬到更新后的分支「{v1}」，还没有推送', { v0: 2, v1: '调价' }));
      await expect(itemOf(device, 'succeeded')).toHaveCount(0);
      await expect(attentionCount(device)).toHaveCount(0);
      await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(branchChip(device)).toContainText(t('分支：{v0}', { v0: '调价' }));
      await expectUnpushed(device, 2);
      await expectList(device, '资产分类', 'name', [
        '办公',
        '第一个版本',
        '第二个版本',
        '设备二的',
        '只在此设备',
        '主干1'
      ]);
      await expect(await recordValue(device, '资产分类', ['name', '办公'], '说明')).toBe('设备二的说明');
      await other.close();
    }
  );

  test(
    '另一台设备：有 2 项未推送修改时另存为新分支，更新后的分支不受影响、条目消失（AC#4）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const { fixture, admin, office, other, device } = await twoDevices(page, browser, baseURL);
      await editRecord(device, '资产分类', ['name', '办公'], { 说明: ['旧说明', '设备二的说明'] });
      await createRecord(device, '资产分类', { 分类名: '设备二的' });
      await expectUnpushed(device, 2);
      await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
      await updateOnDeviceOne(page, fixture, admin, office, 2);
      await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'succeeded', { timeout: 30_000 });
      await pullBranch(device);
      await openMyChanges(device);
      const item = itemOf(device, 'succeeded');
      await expect(item).toBeVisible();
      // 记下更新后的分支在云端的状态（头），供另存之后对照
      const [successorBefore] = await rows<{ id: string; name: string; head: string; succeeded_from: string }>(
        device,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=not.is.null&select=id,name,head,succeeded_from`
      );
      // 另存为新分支：沿用通用的另存确认框，默认名「调价（分叉）」；服务端不拒绝对已被接替分支的另存
      await actionOf(device, 'succeeded', 'fork').click();
      const dialog = device.getByTestId('attention-fork-dialog');
      await expect(dialog).toContainText(
        t(
          '将把这条分支上 {v0} 项未推送的修改上传成一条新分支，并切到新分支；新分支一经上传，工作台里有查看权的成员都能看到。原分支随后跟上云端，原变更请求仍对应原分支。',
          { v0: 2 }
        )
      );
      await expect(dialog.getByTestId('attention-fork-name')).toHaveValue(t('{v0}（分叉）', { v0: '调价' }));
      await dialog.getByTestId('attention-fork-confirm').click();
      const result = myChanges(device).getByTestId('attention-result');
      await expect(result).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
      await expect(result).toHaveText(
        t('已另存为新分支「{v0}」，原分支已跟上云端，原变更请求仍对应原分支。下一步：为新分支创建变更请求', {
          v0: t('{v0}（分叉）', { v0: '调价' })
        })
      );
      // 条目消失；2 项修改随另存一并上传到新分支
      await expect(itemOf(device, 'succeeded')).toHaveCount(0);
      await expect(attentionCount(device)).toHaveCount(0);
      await expect(branchChip(device)).toContainText(t('{v0}（分叉）', { v0: '调价' }));
      await expect(branchChip(device)).toHaveAttribute('data-branch-state', 'pushed');
      await expectUnpushed(device, 0);
      // 更新后的分支不受影响：云端仍只有这一条接替分支、头不变；另存出的新分支另起登记、不继承接替关系
      const [successorAfter] = await rows<{ id: string; head: string }>(
        device,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${successorBefore.succeeded_from}&select=id,head`
      );
      expect(successorAfter).toEqual({ id: successorBefore.id, head: successorBefore.head });
      expect(
        await rows<{ id: string }>(
          device,
          fixture,
          `admin_tasks?${scope(fixture.workbench)}&succeeded_from=not.is.null&select=id`
        )
      ).toHaveLength(1);
      const forked = await rows<{ name: string; origin_task_id: string | null; succeeded_from: string | null }>(
        device,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&name=eq.${encodeURIComponent(t('{v0}（分叉）', { v0: '调价' }))}&select=name,origin_task_id,succeeded_from`
      );
      expect(forked).toHaveLength(1);
      expect(forked[0].origin_task_id).toBe(successorBefore.succeeded_from);
      expect(forked[0].succeeded_from).toBeNull();
      await other.close();
    }
  );
});

test.describe('结果不确定：请求没到服务端、回应丢失（ADMIN-US-256 步骤三，AC#5）', () => {
  /**
   * 更新已推送的分支，在确认之后注入（`inject` 在确认之前挂上命令入口的拦截）：自动重发按 0.5、1、2 秒退避共 4 次，全部失败之后命令队列
   * 记下待确认记录。返回时不显示成功、停在原分支上、修改一项不少，需要处理里有一条结果未确认的条目（动作「确认结果」「重试」），
   * 这条分支的推送与再次更新不因它停用（D-29：条目只作提示，发出之前先按原幂等键核对）。
   */
  async function updateWithInjection(
    page: Page,
    browser: Browser,
    baseURL: string | undefined,
    inject: (context: BrowserContext) => void
  ) {
    const { fixture } = await pushedBehind(page, browser, baseURL, 1);
    const before = await state(page, fixture, fixture.workbench);
    const original = before.tasks.find(task => task.name === '调价')!;
    inject(page.context());
    await updateBranch(page);
    await expect(updateConfirm(page)).toHaveAttribute('data-kind', 'pushed');
    await updateConfirm(page).getByTestId('branch-update-accept').click();
    await expect(updateConfirm(page)).toHaveCount(0);
    // 4 次发送之间按 0.5、1、2 秒退避，整轮负载下会超过默认的 5 秒：等需要处理里出现结果不确定的条目
    await openMyChanges(page);
    const uncertain = itemOf(page, 'uncertain');
    await expect(uncertain).toBeVisible({ timeout: 30_000 });
    await expect(uncertain.getByTestId('attention-branch')).toContainText('调价');
    await expect(uncertain).toContainText(
      t('{v0}还没收到结果：可能已生效，也可能没有送到。确认结果，或按原请求重试', { v0: t('更新分支') })
    );
    expect(
      await uncertain
        .getByTestId('attention-action')
        .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
    ).toEqual(['confirm', 'retry']);
    // 不显示成功：停在原分支上，本机修改一项不少
    await expect(updateResult(page)).toHaveCount(0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    await expectUnpushed(page, 1);
    await expect(behindCount(page)).toContainText(t('落后 {v0}', { v0: 1 }));
    // 这条分支的推送与再次更新不因结果待确认停用，读屏里没有「先确认结果」（D-29）
    await expect(syncGroup(page).getByTestId('sync-attention-link')).toHaveCount(0);
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    expect((await describedReason(page, syncAction(page))) ?? '').not.toMatch(/确认结果|confirm the result/i);
    await expect(await updateEntry(page)).not.toHaveAttribute('data-disabled-reason', 'pending-request');
    await closeBranchMenu(page);
    return { fixture, original };
  }

  test(
    '更新已推送的分支，确认之后请求发出时网络中断、服务端没有收到：查看结果；关闭标签页后重开；前者恢复联网后先观察，再点『重试』（AC#5）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      // 注入点：确认之后、接替登记发出时网络中断——命令入口的请求在发出即断（服务端收不到），自动重发 4 次全部断在发出时
      const { fixture, original } = await updateWithInjection(
        page,
        browser,
        baseURL,
        context => void context.route(commandRoutes, route => route.abort('internetdisconnected'))
      );
      // 服务端确实没有收到：云端没有新分支
      expect(
        await rows<{ id: string }>(
          page,
          fixture,
          `admin_tasks?${scope(fixture.workbench)}&succeeded_from=not.is.null&select=id`
        )
      ).toEqual([]);
      // 另一个标签页同样显示
      const other = await secondTab(page);
      await openMyChanges(other);
      await expect(itemOf(other, 'uncertain')).toBeVisible();
      await other.close();
      // 关闭标签页后重开：条目仍在
      await page.close();
      const reopened = await page.context().newPage();
      await reopened.goto('/');
      await enterWorkbench(reopened);
      await openMyChanges(reopened);
      const uncertain = itemOf(reopened, 'uncertain');
      await expect(uncertain).toBeVisible();
      // 恢复联网（撤下注入）：条目自动查询一次回执，写明服务端没有收到；不自动重发
      await reopened.context().unroute(commandRoutes);
      const commands = countCommands(reopened.context());
      await reopened.context().setOffline(true);
      await expect(reopened.getByTestId('sync-status')).toHaveText(t('离线'));
      await reopened.context().setOffline(false);
      await expect(uncertain).toContainText(t('服务端没有收到这次{v0}：可以按原请求重试', { v0: t('更新分支') }), {
        timeout: 30_000
      });
      expect(commands()).toBe(0);
      // 点「重试」：按原幂等键从本机库重新导出同一个版本发出，完成后与 AC#1 相同
      await actionOf(reopened, 'uncertain', 'retry').click();
      const result = myChanges(reopened).getByTestId('attention-result');
      await expect(result).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
      await expect(result).toHaveText(t('{v0}已完成', { v0: t('更新分支') }));
      await expect(uncertain).toHaveCount(0);
      expect(commands()).toBe(1);
      await expect(branchChip(reopened)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(branchChip(reopened)).toContainText(t('分支：{v0}', { v0: '调价' }));
      await expectUnpushed(reopened, 0);
      await expect(behindCount(reopened)).toHaveCount(0);
      // 云端：这个名称下只有一条未被接替的分支、更新后的版本只有 1 个，原分支只被接替一次
      const after = await state(reopened, fixture, fixture.workbench);
      const [successor] = await rows<{ id: string; base: string; head: string }>(
        reopened,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=id,base,head`
      );
      expect(successor.base).toBe(after.head);
      const [version] = await rows<{ parent_ids: string[] }>(
        reopened,
        fixture,
        `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(successor.head)}&select=parent_ids`
      );
      expect(version.parent_ids).toEqual([after.head]);
      const [replaced] = await rows<{ succeeded_by: string | null }>(
        reopened,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&id=eq.${original.id}&select=succeeded_by`
      );
      expect(replaced.succeeded_by).toBe(successor.id);
    }
  );

  test(
    '更新已推送的分支，确认之后请求已被服务端接受但回应丢失：查看结果；点『确认结果』（AC#5）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      // 注入点：确认之后、接替登记发出时回应丢失——请求照常转发、服务端接受并生效，浏览器却收不到回执（连接被重置），
      // 自动重发 4 次全部如此，之后记下待确认记录
      const { fixture, original } = await updateWithInjection(
        page,
        browser,
        baseURL,
        context => void loseReceipts(context, 4)
      );
      // 服务端已接受：云端已有接替分支（以最新主干为起点、只有 1 个版本），原分支已被接替
      const [successor] = await rows<{ id: string; base: string; head: string }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=id,base,head`
      );
      const [version] = await rows<{ parent_ids: string[] }>(
        page,
        fixture,
        `admin_commits?${scope(fixture.workbench)}&id=eq.${encodeURIComponent(successor.head)}&select=parent_ids`
      );
      expect(version.parent_ids).toEqual([successor.base]);
      const [replaced] = await rows<{ succeeded_by: string | null }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&id=eq.${original.id}&select=succeeded_by`
      );
      expect(replaced.succeeded_by).toBe(successor.id);
      // 点「确认结果」：按原幂等键查到回执，按接替标记改指，结果与 AC#1 相同；条目消失
      await actionOf(page, 'uncertain', 'confirm').click();
      const result = myChanges(page).getByTestId('attention-result');
      await expect(result).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
      await expect(result).toHaveText(t('{v0}已完成', { v0: t('更新分支') }));
      await expect(itemOf(page, 'uncertain')).toHaveCount(0);
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
      await expectUnpushed(page, 0);
      await expect(behindCount(page)).toHaveCount(0);
      // 云端这个名称下始终只有一条未被接替的分支，原分支只被接替一次
      expect(
        await rows<{ id: string }>(
          page,
          fixture,
          `admin_tasks?${scope(fixture.workbench)}&succeeded_from=not.is.null&select=id`
        )
      ).toHaveLength(1);
    }
  );

  test(
    '回应丢失之后不点条目、直接再点『更新分支』：发出之前按原幂等键核对，已被接受的按成功处理，改指到接替分支、条目消失，原分支不再更新（AC#5、AC#6，D-29）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const { fixture, original } = await updateWithInjection(
        page,
        browser,
        baseURL,
        context => void loseReceipts(context, 4)
      );
      // 入口不停用（D-29）：点击先核对，查到接替登记已被接受
      await updateBranch(page);
      await expect(itemOf(page, 'uncertain')).toHaveCount(0, { timeout: 30_000 });
      await expect(updateConfirm(page)).toHaveCount(0);
      await expect(updateConflicts(page)).toHaveCount(0);
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
      await expectUnpushed(page, 0);
      await expect(behindCount(page)).toHaveCount(0);
      // 云端：原分支只被接替一次，这个名称下只有一条接替分支
      const successors = await rows<{ id: string }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=id`
      );
      expect(successors).toHaveLength(1);
      // 再对已被接替的原分支发接替登记：服务端按状态拒绝
      const after = await state(page, fixture, fixture.workbench);
      const refused = await api(page, fixture.workbench, {
        type: 'succeed',
        id: randomUUID(),
        taskId: original.id,
        expectedHead: original.head,
        base: after.head,
        commits: []
      });
      expect(refused.status).toBe(409);
      expect(refused.body['error']).toBe('state');
    }
  );

  test(
    '请求没到服务端之后不点条目、直接再点『更新分支』：发出之前核对到服务端没有收到，条目消失并写明，修改留在原分支，可以再更新一次（AC#5、AC#6，D-29）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      const { fixture, original } = await updateWithInjection(
        page,
        browser,
        baseURL,
        context => void context.route(commandRoutes, route => route.abort('internetdisconnected'))
      );
      await page.context().unroute(commandRoutes);
      await updateBranch(page);
      await expect(
        page.getByText(t('服务端没有收到上次的{v0}：修改仍在这条分支上，这次照常发出', { v0: t('更新分支') }))
      ).toBeVisible({ timeout: 30_000 });
      await expect(itemOf(page, 'uncertain')).toHaveCount(0);
      // 照常进入：确认框写明并入 1 个主干版本，确认后结果与 AC#1 相同
      expect(await updateConfirmLines(page)).toContain(t('会把主干的 {v0} 个版本并进分支并一并推送', { v0: 1 }));
      await confirmUpdate(page);
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
      await expectUnpushed(page, 0);
      await expect(behindCount(page)).toHaveCount(0);
      const successors = await rows<{ id: string }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=eq.${original.id}&select=id`
      );
      expect(successors).toHaveLength(1);
    }
  );
});

test.describe('已合并分支上搬不动的修改（ADMIN-US-256 步骤三，AC#7）', () => {
  /**
   * 合并人绕过界面合并这条分支的变更请求（同 merge-landing.spec.ts 的助手）：先按此刻的主干重新生成合并预览（之间主干可能已前进），再合并。
   */
  async function mergeRequest(
    page: Page,
    browser: Browser,
    baseURL: string | undefined,
    fixture: RoleFixture,
    title: string
  ) {
    const space = fixture.workbench;
    const before = await state(page, fixture, space);
    const pr = before.prs.find(item => item.title === title)!;
    const mergerSide = await accountContext(browser, baseURL, fixture.accounts.merger);
    const candidate = await act(mergerSide.page, space, {
      type: 'candidate',
      prId: pr.id,
      expectedRevision: pr.revision,
      resolutions: []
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

  test('已合并分支上搬不动的修改：逐项选择后搬到新分支（AC#7）', bilingual, async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const { editor, admin } = fixture.accounts;
    const shared = randomUUID();
    const adminContext = await accountContext(browser, baseURL, admin);
    await mergedElsewhere(adminContext.page, fixture, admin.id, '办公用品', insertCategory('办公用品', shared));
    await login(page, editor);
    await enterWorkbench(page);
    await pullBranch(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '已推送的' });
    await pushBranch(page);
    await createPr(page);
    // 我在分支上改「办公用品」的名称、另加一条，都不推送；管理员在主干上把同一字段改成了别的
    await editRecord(page, '资产分类', ['name', '办公用品'], { 分类名: ['办公用品', '编辑者改的'] });
    await createRecord(page, '资产分类', { 分类名: '未推送的' });
    await expectUnpushed(page, 2);
    await mergedElsewhere(
      adminContext.page,
      fixture,
      admin.id,
      '改名',
      renameCategory(shared, '办公用品', '管理员改的')
    );
    await adminContext.context.close();
    await mergeRequest(page, browser, baseURL, fixture, '调价');
    const gate = page.getByTestId('space-gate');
    await expect(gate).toHaveAttribute('data-reason', 'merged', { timeout: 30_000 });
    await gate.getByTestId('merged-gate-pull').click();
    await expect(gate).toHaveCount(0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged', { timeout: 30_000 });
    await expectUnpushed(page, 2);
    await openMyChanges(page);
    const item = itemOf(page, 'merged');
    await expect(item).toHaveAttribute('data-subkind', 'blocked', { timeout: 30_000 });
    const before = await state(page, fixture, fixture.workbench);
    // 搬不动的条目多一条出路「逐项选择后搬到新分支」，排在导出与放弃之前
    const actions = item.locator('[data-testid="attention-action"]');
    await expect(actions).toHaveCount(3);
    await expect(actions.nth(0)).toHaveAttribute('data-action', 'move-resolve');
    await expect(actions.nth(1)).toHaveAttribute('data-action', 'export');
    await expect(actions.nth(2)).toHaveAttribute('data-action', 'discard');
    // 先取消一次：零变化，条目与三条出路都在
    await actions.nth(0).click();
    const conflicts = moveConflicts(page, 'main');
    await expect(conflicts).toBeVisible();
    await expect(conflicts.getByTestId('conflict-item')).toHaveCount(1);
    await expect(conflicts.getByTestId('conflict-item').first()).toHaveAttribute('data-conflict-key', `${shared}/name`);
    await conflicts.getByTestId('conflict-cancel').click();
    await expect(conflicts).toHaveCount(0);
    await expect(item).toBeVisible();
    await expectUnpushed(page, 2);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'merged');
    // 再进入，选「用我的」并确认
    await actions.nth(0).click();
    await expect(conflicts.getByTestId('conflict-item')).toHaveCount(1);
    await conflicts.getByTestId('conflict-item').first().getByTestId('conflict-use-source').check();
    await expect(conflicts.getByTestId('conflict-confirm-reason')).toHaveCount(0);
    await conflicts.getByTestId('conflict-confirm').click();
    await expect(conflicts).toHaveCount(0);
    const moved = t('{v0}（合并后的修改）', { v0: '调价' });
    const result = myChanges(page).getByTestId('attention-result');
    await expect(result).toHaveAttribute('data-kind', 'success', { timeout: 30_000 });
    await expect(result).toHaveText(t('已把 {v0} 项修改搬到分支「{v1}」', { v0: 2, v1: moved }));
    // 条目消失；2 项修改出现在一条以最新主干为起点、仅在此设备的新分支上，列表是最新主干加这 2 项修改
    await expect(item).toHaveCount(0, { timeout: 30_000 });
    await expect(attentionCount(page)).toHaveCount(0);
    await expect(branchChip(page)).toContainText(moved);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'local');
    await expectUnpushed(page, 2);
    await expectList(page, '资产分类', 'name', ['编辑者改的', '已推送的', '未推送的']);
    // 已合并的分支与它的变更请求不变，云端没有登记任何接替
    const after = await state(page, fixture, fixture.workbench);
    expect(after.tasks.map(task => ({ id: task.id, head: task.head }))).toEqual(
      before.tasks.map(task => ({ id: task.id, head: task.head }))
    );
    expect(after.prs.filter(pr => pr.title === '调价')).toHaveLength(1);
    expect(
      await rows<{ id: string }>(
        page,
        fixture,
        `admin_tasks?${scope(fixture.workbench)}&succeeded_from=not.is.null&select=id`
      )
    ).toEqual([]);
  });
});

test.describe('只用键盘走完与没有未翻译的文字（ADMIN-US-256 AC#9，按 D-30 只在 React 上验收）', () => {
  /** 只按 Tab 把焦点移到 `target` 上（最多 `limit` 次）；到不了时失败。 */
  async function tabTo(page: Page, target: Locator, limit = 80) {
    for (let step = 0; step < limit; step++) {
      if (await target.evaluate(node => node === document.activeElement).catch(() => false)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error('Tab 走不到目标');
  }
  /** 按 `key` 直到焦点落在 `target` 上（最多 `limit` 次）。 */
  async function pressUntil(page: Page, target: Locator, key: string, limit = 30) {
    for (let step = 0; step < limit; step++) {
      if (await target.evaluate(node => node === document.activeElement).catch(() => false)) return;
      await page.keyboard.press(key);
    }
    await expect(target).toBeFocused();
  }

  test('含真实冲突的更新只用键盘走完：从分支芯片打开菜单、进入更新分支、在冲突处理里选「用我的」、确认框确认；冲突处理、确认框与结果提示没有未翻译的文字（AC#9）', async ({
    page,
    browser,
    baseURL
  }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const admin = await adminSide(browser, baseURL, fixture);
    const office = randomUUID();
    const main0: Records = { [office]: category('办公', '旧说明') };
    await advanceMain(admin, fixture, {}, main0);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
    await expectUnpushed(page, 1);
    await advanceMain(admin, fixture, main0, { [office]: category('办公', '主干的说明') });
    await admin.context.close();
    await pullBehind(page, 1);
    // 从页面开头只按键盘：Tab 到分支芯片，回车打开分支菜单，方向键走到「更新分支」，回车
    await page.locator('body').focus();
    await tabTo(page, branchChip(page));
    await page.keyboard.press('Enter');
    const menu = page.getByTestId('branch-menu');
    await expect(menu).toBeVisible();
    const entry = menu.getByTestId('branch-update');
    await pressUntil(page, entry, 'ArrowDown');
    await page.keyboard.press('Enter');
    // 冲突处理：Tab 进这一处的单选组，方向键选到「用我的」，再 Tab 到确认按钮回车
    await expect(updateConflicts(page)).toBeVisible();
    const item = conflictItem(page, `${office}/description`);
    await tabTo(page, item.locator('input[type="radio"]:focus, input[type="radio"]').first());
    const mine = item.getByTestId('conflict-use-source');
    await pressUntil(page, mine, 'ArrowDown', 6);
    await page.keyboard.press('Space');
    await expect(mine).toBeChecked();
    await expectNoUntranslatedText(page, uiLanguage(), { root: '[data-testid="conflict-dialog"]', min: 3 });
    await tabTo(page, updateConflicts(page).getByTestId('conflict-confirm'));
    await page.keyboard.press('Enter');
    await expect(updateConflicts(page)).toHaveCount(0);
    // 确认框：焦点在框里，Tab 到「更新分支」回车
    await expect(updateConfirm(page)).toBeVisible();
    await expect(updateConfirm(page).locator(':focus')).toHaveCount(1);
    await expectNoUntranslatedText(page, uiLanguage(), { root: '[data-testid="branch-update-confirm"]', min: 3 });
    await tabTo(page, updateConfirm(page).getByTestId('branch-update-accept'), 10);
    await page.keyboard.press('Enter');
    await expect(updateConfirm(page)).toHaveCount(0);
    const result = updateResult(page);
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expect(result).toHaveAttribute('data-outcome', 'done');
    await expectNoUntranslatedText(page, uiLanguage(), { root: '[data-testid="branch-update-result"]', min: 0 });
    await expect(behindCount(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'description', ['我的说明']);
  });
});

test.describe('接替已送审的分支：经界面更新并逐项选择（ADMIN-US-257 AC#2、AC#4、AC#9，按 D-30 只在 React 上验收）', () => {
  test(
    '审核中的分支与主干在 3 个字段上冲突：作者在冲突处理里 1 处用我的、1 处用主干的、1 处手动填写，确认框写明变更请求跟到更新后的分支；重新生成合并预览后审核者看到用我的与手动填写的 2 处标「覆盖了主干的更新」（被覆盖的主干值、合并：标题），用主干的与没动的那处不在改动里，摘要写明与更新前的修改一致；审核者经界面批准、合并者经界面合并，变更请求自始至终是同一条，主干得到合并预览的结果，原分支已被接替',
    bilingual,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(300_000);
      const fixture = await roleFixture(page.request, 0, 'none');
      const space = fixture.workbench;
      const admin = await adminSide(browser, baseURL, fixture);
      const [a, b, c, d] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const main0: Records = {
        [a]: category('甲类', '旧甲'),
        [b]: category('乙类', '旧乙'),
        [c]: category('丙类', '旧丙'),
        [d]: category('丁类', '旧丁')
      };
      await advanceMain(admin, fixture, {}, main0);
      /** 管理员切换主干保护：需要审核（一人）或无需审核（一键合并让主干前进时用）。 */
      const protect = async (review: boolean) => {
        const { policy } = await state(admin.page, fixture, space);
        const stages = review ? [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }] : [];
        await act(admin.page, space, { type: 'policy', stages, expectedVersion: policy.version });
      };
      await protect(true);
      // 作者改三条分类的说明，推送并送审
      await login(page, fixture.accounts.editor);
      await enterWorkbench(page);
      await createTask(page, '调价');
      await editRecord(page, '资产分类', ['name', '甲类'], { 说明: ['旧甲', '我的甲'] });
      await editRecord(page, '资产分类', ['name', '乙类'], { 说明: ['旧乙', '我的乙'] });
      await editRecord(page, '资产分类', ['name', '丙类'], { 说明: ['旧丙', '我的丙'] });
      await pushBranch(page);
      const original = (await state(page, fixture, space)).tasks.find(task => task.name === '调价')!;
      const prId = randomUUID();
      await act(page, space, {
        type: 'submit',
        id: prId,
        taskId: original.id,
        title: '调价',
        description: '',
        expectedSource: original.head
      });
      // 主干改了同样三个字段，另改了丁类的说明（我没动）
      const mainTitle = `主干改说明-${randomUUID().slice(0, 6)}`;
      await protect(false);
      await mergedElsewhere(
        admin.page,
        fixture,
        admin.id,
        mainTitle,
        diffRecords(
          main0,
          {
            [a]: category('甲类', '主干甲'),
            [b]: category('乙类', '主干乙'),
            [c]: category('丙类', '主干丙'),
            [d]: category('丁类', '主干丁')
          },
          () => 'assets'
        )
      );
      await protect(true);
      await pullBehind(page, 1);

      // 经界面更新：冲突处理恰好 3 处，逐项选择
      await updateBranch(page);
      await expect(updateConflicts(page)).toBeVisible();
      await expect(updateConflicts(page).getByTestId('conflict-item')).toHaveCount(3);
      await chooseConflict(page, `${a}/description`, 'source');
      await chooseConflict(page, `${b}/description`, 'target');
      await conflictItem(page, `${c}/description`).getByTestId('conflict-custom').check();
      await conflictItem(page, `${c}/description`).getByTestId('conflict-custom-input').fill('手动的丙');
      await confirmConflicts(page);
      expect(await updateConfirmLines(page)).toContain(t('变更请求会跟到更新后的分支，已有的批准需要重新给出'));
      await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
      const [moved] = await rows<{ task_id: string; revision: number }>(
        page,
        fixture,
        `admin_prs?${scope(space)}&id=eq.${prId}&select=task_id,revision`
      );
      expect(moved.task_id).not.toBe(original.id);
      await act(page, space, { type: 'candidate', prId, expectedRevision: moved.revision, resolutions: [] });

      // 审核者看到 2 处覆盖标注与「与更新前的修改一致」，只用键盘切到只看带标注的
      const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer);
      await openPr(reviewer.page, `调价 · ${t('待审核')}`);
      await openPrTab(reviewer.page, 'files');
      const changes = reviewer.page.getByTestId('pr-changes');
      const flags = changes.locator('[data-testid="diff-flag"][data-flag="overrides-main"]');
      await expect(flags).toHaveCount(2, { timeout: 30_000 });
      for (const value of ['主干甲', '主干丙']) await expect(flags.filter({ hasText: value })).toHaveCount(1);
      await expect(flags.first()).toContainText(t('合并：{v0}', { v0: mainTitle }));
      await expect(changes).not.toContainText('主干乙');
      await expect(changes).not.toContainText('主干丁');
      const summary = changes.getByTestId('update-compare-summary');
      await expect(summary).toHaveAttribute('data-state', 'same');
      await expect(summary).toContainText(t('与更新前的修改一致'));
      // 没有未翻译的文字（ADMIN-US-255 把记录显示名、被覆盖的主干值与评论入口的无障碍名称标为用户内容）；摘要不折叠，读屏与键盘直接可达
      await expectNoUntranslatedText(reviewer.page, uiLanguage(), { root: '[data-testid="pr-changes"]', min: 5 });
      await expect(summary.locator('details, [aria-expanded="false"]')).toHaveCount(0);
      await changes.getByTestId('diff-flag-filter').focus();
      await reviewer.page.keyboard.press('Enter');
      await expect(changes.getByTestId('diff-flag-filter')).toHaveAttribute('aria-pressed', 'true');
      await expect(changes.getByTestId('diff-record')).toHaveCount(2);
      // 标注不只靠颜色：每处都写明「覆盖了主干的更新」的文字
      for (const flag of await flags.all())
        await expect(flag).toContainText(t('覆盖了主干的更新：主干值「{v0}」', { v0: '' }).slice(0, 6));
      // 审核者经界面批准（对话页签的合并框），合并者经界面合并
      await openPrTab(reviewer.page, 'conversation');
      const approve = reviewer.page.getByTestId('pr-approve');
      await expect(approve).not.toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 });
      await approve.click();
      const merger = await accountContext(browser, baseURL, fixture.accounts.merger);
      await openPr(merger.page, `调价 · ${t('待审核')}`);
      const merge = merger.page.getByTestId('pr-merge');
      await expect(merge).not.toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 });
      await merge.click();
      const statusOf = async () =>
        (await rows<{ status: string }>(page, fixture, `admin_prs?${scope(space)}&id=eq.${prId}&select=status`))[0]
          .status;
      await expect.poll(statusOf, { timeout: 30_000 }).toBe('merged');
      // 变更请求自始至终是同一条；原分支已被接替，接替分支已合并；主干得到合并预览的结果
      const after = await state(page, fixture, space);
      expect(after.prs.filter(pr => pr.title === '调价').map(pr => pr.id)).toEqual([prId]);
      const [old] = await rows<{ succeeded_by: string | null }>(
        page,
        fixture,
        `admin_tasks?${scope(space)}&id=eq.${original.id}&select=succeeded_by`
      );
      expect(old.succeeded_by).toBe(moved.task_id);
      const shared = await rpc(page, fixture, 'admin_shared_records', {
        p_team_id: space.teamId,
        p_app_id: space.appId,
        p_record_ids: [a, b, c, d]
      });
      const described = Object.fromEntries(
        (shared.body as { records: { record_id: string; fields: { description: string } }[] }).records.map(row => [
          row.record_id,
          row.fields.description
        ])
      );
      expect(described).toEqual({ [a]: '我的甲', [b]: '主干乙', [c]: '手动的丙', [d]: '主干丁' });
      for (const side of [admin, reviewer, merger]) await side.context.close();
    }
  );
});

test.describe('接替已送审的分支：变更请求跟到更新后的分支（ADMIN-US-257 AC#1、AC#4、AC#5，按 D-30 只在 React 上验收）', () => {
  /** 一条经审核合并进主干的版本（需要审核的工作台里让主干前进、不改主干保护）：管理员推送并送审，审核者批准，管理员合并。 */
  async function mergeReviewed(
    admin: { page: Page; id: string },
    reviewer: Page,
    fixture: RoleFixture,
    title: string,
    before: Records,
    after: Records
  ) {
    const space = fixture.workbench;
    const { head } = await state(admin.page, fixture, space);
    const taskId = randomUUID();
    const commit = exchangeCommit(
      randomUUID(),
      head,
      admin.id,
      title,
      diffRecords(before, after, () => 'assets')
    );
    await act(admin.page, space, {
      type: 'upload',
      register: { name: title, base: head },
      taskId,
      expectedHead: head,
      commits: [commit]
    });
    const prId = randomUUID();
    const submitted = await act(admin.page, space, {
      type: 'submit',
      id: prId,
      taskId,
      title,
      description: '',
      expectedSource: commit.commitId
    });
    await act(reviewer, space, {
      type: 'review',
      prId,
      candidateId: submitted['candidateId'],
      expectedSource: commit.commitId,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
    await act(admin.page, space, {
      type: 'merge',
      prId,
      candidateId: submitted['candidateId'],
      expectedSource: commit.commitId,
      expectedTarget: head
    });
  }

  test(
    '审核中的分支经界面更新：变更请求还是同一条、改指更新后的分支，讨论与审核历史都在，必须处理的讨论与退回修改仍阻塞；原合并预览作废、原来的批准不再计入。停在页面上的审核者不刷新即看到这些变化并收到一条通知，他随后对原合并预览的批准被拒、审核记录不变；原分支已被接替，没有变更请求指向它（AC#1）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(360_000);
      const fixture = await roleFixture(page.request, 0, 'none');
      const space = fixture.workbench;
      const admin = await adminSide(browser, baseURL, fixture);
      const office = randomUUID();
      const main0: Records = { [office]: category('办公', '旧说明') };
      await advanceMain(admin, fixture, {}, main0);
      const { policy } = await state(admin.page, fixture, space);
      await act(admin.page, space, {
        type: 'policy',
        stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
        expectedVersion: policy.version
      });
      await login(page, fixture.accounts.editor);
      await enterWorkbench(page);
      await createTask(page, '调价');
      await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
      await pushBranch(page);
      const original = (await state(page, fixture, space)).tasks.find(task => task.name === '调价')!;
      const prId = randomUUID();
      const submitted = await act(page, space, {
        type: 'submit',
        id: prId,
        taskId: original.id,
        title: '调价',
        description: '调价的说明',
        expectedSource: original.head
      });
      const oldCandidate = String(submitted['candidateId']);
      // 2 条讨论（1 条必须处理、未解决），审核者的 1 个批准，管理员的 1 条退回修改
      const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer);
      for (const required of [true, false])
        await act(reviewer.page, space, {
          type: 'thread',
          id: randomUUID(),
          prId,
          candidateId: null,
          recordId: null,
          field: null,
          body: required ? '先核对说明' : '顺便看看',
          required,
          mentions: []
        });
      const review = (decision: string, expectedRevision = 0) => ({
        type: 'review',
        prId,
        candidateId: oldCandidate,
        expectedSource: original.head,
        decision,
        reason: decision === 'approve' ? '' : '先别合',
        expectedRevision
      });
      await act(reviewer.page, space, review('approve'));
      await act(admin.page, space, review('request_changes'));
      // 主干有 2 个新版本（各新增一条分类，与分支不冲突），经审核合并，不改主干保护
      for (const index of [1, 2])
        await mergeReviewed(
          admin,
          reviewer.page,
          fixture,
          `主干${index}-${randomUUID().slice(0, 6)}`,
          {},
          {
            [randomUUID()]: category(`主干${index}`)
          }
        );
      await pullBehind(page, 2);
      // 审核者停在这条变更请求的页面
      await openPr(reviewer.page, `调价 · ${t('待审核')}`);
      await expect(reviewer.page.locator('#merge-condition-threads')).toHaveAttribute('data-state', 'unmet', {
        timeout: 30_000
      });
      const notified = async () =>
        (
          await rows<{ pr_id: string }>(
            reviewer.page,
            fixture,
            `admin_notifications?${scope(space)}&kind=eq.change-request&pr_id=eq.${prId}&select=pr_id`
          )
        ).length;
      const noticesBefore = await notified();
      const reviewsOf = () =>
        rows<{ reviewer_id: string; decision: string }>(
          admin.page,
          fixture,
          `admin_reviews?${scope(space)}&pr_id=eq.${prId}&select=reviewer_id,decision&order=seq`
        );
      const reviewsBefore = await reviewsOf();

      // 我点「更新分支」并确认：确认框写明变更请求会跟到更新后的分支、已有的批准需要重新给出
      await updateBranch(page);
      expect(await updateConfirmLines(page)).toContain(t('变更请求会跟到更新后的分支，已有的批准需要重新给出'));
      await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
      const [moved] = await rows<{
        task_id: string;
        title: string;
        description: string;
        author_id: string;
        candidate_id: string | null;
        status: string;
      }>(
        page,
        fixture,
        `admin_prs?${scope(space)}&id=eq.${prId}&select=task_id,title,description,author_id,candidate_id,status`
      );
      expect(moved).toMatchObject({
        title: '调价',
        description: '调价的说明',
        author_id: fixture.accounts.editor.id,
        candidate_id: null,
        status: 'review'
      });
      expect(moved.task_id).not.toBe(original.id);
      const [successor] = await rows<{ name: string; succeeded_from: string }>(
        page,
        fixture,
        `admin_tasks?${scope(space)}&id=eq.${moved.task_id}&select=name,succeeded_from`
      );
      expect(successor).toEqual({ name: '调价', succeeded_from: original.id });
      const [replaced] = await rows<{ succeeded_by: string | null }>(
        page,
        fixture,
        `admin_tasks?${scope(space)}&id=eq.${original.id}&select=succeeded_by`
      );
      expect(replaced.succeeded_by).toBe(moved.task_id);
      expect(await rows(page, fixture, `admin_prs?${scope(space)}&task_id=eq.${original.id}&select=id`)).toEqual([]);
      expect(await rows(page, fixture, `admin_threads?${scope(space)}&pr_id=eq.${prId}&select=id`)).toHaveLength(2);

      // 审核者不刷新：地址不变；合并预览写明还没有当前的，原来的批准不再计入，必须处理的讨论与退回修改仍阻塞；收到一条通知
      const url = reviewer.page.url();
      await expect(reviewer.page.locator('#merge-condition-preview')).toHaveAttribute('data-state', 'unmet', {
        timeout: 30_000
      });
      await expect(reviewer.page.locator('#merge-condition-preview')).toContainText(t('还没有当前的合并预览'));
      // 讨论与退回修改排在合并预览之后：合并预览未满足时它们等前面的条件（不会显示为已满足），库里仍未解决、未撤销
      for (const key of ['threads', 'blockers'])
        await expect(reviewer.page.locator(`#merge-condition-${key}`)).not.toHaveAttribute('data-state', 'met');
      expect(
        await rows<{ required: boolean; resolved: boolean }>(
          page,
          fixture,
          `admin_threads?${scope(space)}&pr_id=eq.${prId}&required=eq.true&select=required,resolved`
        )
      ).toEqual([{ required: true, resolved: false }]);
      expect(
        (
          await rows<{ decision: string; dismissed_reviewer_id: string | null }>(
            admin.page,
            fixture,
            `admin_reviews?${scope(space)}&pr_id=eq.${prId}&decision=eq.request_changes&select=decision,dismissed_reviewer_id`
          )
        ).map(row => row.dismissed_reviewer_id)
      ).toEqual([null]);
      // 原来的批准不再计入：审批阶段一项不再显示为已满足（排在合并预览之后，等新的合并预览生成后重新判定）
      await expect(reviewer.page.locator('#merge-condition-stages')).not.toHaveAttribute('data-state', 'met');
      await expect(reviewer.page.locator('[data-testid="pr-stage"][data-complete="true"]')).toHaveCount(0);
      expect(reviewer.page.url()).toBe(url);
      await expect.poll(notified, { timeout: 30_000 }).toBe(noticesBefore + 1);
      // 接替之后对原合并预览的批准被拒，写明合并预览已过期；审核记录不变
      const late = await api(reviewer.page, space, review('approve', 1));
      expect(late.status, JSON.stringify(late.body)).toBe(409);
      expect(late.body).toMatchObject({ error: 'stale', message: expect.stringContaining('合并预览') });
      expect(await reviewsOf()).toEqual(reviewsBefore);
      for (const side of [admin, reviewer]) await side.context.close();
    }
  );

  test(
    '审核中的分支的修改在主干新版本里已全部有相同取值：确认框另写明更新后没有修改、审核中的变更请求需要撤回；确认后照常接替，变更请求改指没有修改的接替分支，撤回后分支回到「已推送」（AC#1 第二条）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(240_000);
      const fixture = await roleFixture(page.request, 0, 'none');
      const space = fixture.workbench;
      const admin = await adminSide(browser, baseURL, fixture);
      const office = randomUUID();
      const main0: Records = { [office]: category('办公', '旧说明') };
      await advanceMain(admin, fixture, {}, main0);
      await login(page, fixture.accounts.editor);
      await enterWorkbench(page);
      await createTask(page, '调价');
      await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '同一个说明'] });
      await pushBranch(page);
      const original = (await state(page, fixture, space)).tasks.find(task => task.name === '调价')!;
      const prId = randomUUID();
      await act(page, space, {
        type: 'submit',
        id: prId,
        taskId: original.id,
        title: '调价',
        description: '',
        expectedSource: original.head
      });
      await advanceMain(admin, fixture, main0, { [office]: category('办公', '同一个说明') });
      await admin.context.close();
      await pullBehind(page, 1);
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'in-review');
      const before = await state(page, fixture, space);
      await updateBranch(page);
      const lines = await updateConfirmLines(page);
      expect(lines).toContain(t('更新后这条分支没有修改'));
      expect(lines).toContain(t('变更请求会跟到更新后的分支，已有的批准需要重新给出'));
      expect(lines).toContain(t('审核中的变更请求需要撤回'));
      await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
      const [successor] = await rows<{ id: string; base: string; head: string }>(
        page,
        fixture,
        `admin_tasks?${scope(space)}&succeeded_from=eq.${original.id}&select=id,base,head`
      );
      expect(successor).toMatchObject({ base: before.head, head: before.head });
      const [moved] = await rows<{ task_id: string; revision: number }>(
        page,
        fixture,
        `admin_prs?${scope(space)}&id=eq.${prId}&select=task_id,revision`
      );
      expect(moved.task_id).toBe(successor.id);
      // 撤回之后分支回到「已推送」
      await act(page, space, { type: 'pr_state', prId, status: 'closed', expectedRevision: moved.revision });
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed', { timeout: 30_000 });
    }
  );

  test(
    '经界面更新时此设备另有 1 项未推送修改一并推送：审核者看到「与更新前相比：更新时新增 1 处」，那 1 处标「更新时新增」，其余改动不带比对标记（AC#4 乙）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(300_000);
      const { fixture } = await pushedBehind(page, browser, baseURL, 1);
      const space = fixture.workbench;
      const original = (await state(page, fixture, space)).tasks.find(task => task.name === '调价')!;
      const prId = randomUUID();
      await act(page, space, {
        type: 'submit',
        id: prId,
        taskId: original.id,
        title: '调价',
        description: '',
        expectedSource: original.head
      });
      await expectUnpushed(page, 1);
      await updateBranch(page);
      expect(await updateConfirmLines(page)).toContain(t('变更请求会跟到更新后的分支，已有的批准需要重新给出'));
      await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
      // 未推送的那 1 项随接替一并推送
      await expectUnpushed(page, 0);
      const [moved] = await rows<{ revision: number }>(
        page,
        fixture,
        `admin_prs?${scope(space)}&id=eq.${prId}&select=revision`
      );
      await act(page, space, { type: 'candidate', prId, expectedRevision: moved.revision, resolutions: [] });

      const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer);
      await openPr(reviewer.page, `调价 · ${t('待审核')}`);
      await openPrTab(reviewer.page, 'files');
      const changes = reviewer.page.getByTestId('pr-changes');
      const summary = changes.getByTestId('update-compare-summary');
      await expect(summary).toHaveAttribute('data-state', 'differs', { timeout: 30_000 });
      await expect(summary).toContainText(
        t('与更新前相比：更新时新增 {v0} 处、消失 {v1} 处、取值不同 {v2} 处', { v0: 1, v1: 0, v2: 0 })
      );
      const flags = changes.getByTestId('diff-flag');
      await expect(flags).toHaveCount(1);
      await expect(flags).toHaveAttribute('data-flag', 'added-on-update');
      await expect(flags).toHaveText(t('更新时新增'));
      const flagged = changes.getByTestId('diff-record').filter({ has: reviewer.page.getByTestId('diff-flag') });
      await expect(flagged).toContainText('只在此设备');
      await expect(changes.getByTestId('diff-record')).toHaveCount(3);
      await reviewer.context.close();
    }
  );

  test(
    '分支仅在此设备时更新过一次、保留了自己的值（主干在该字段已有更新），之后才推送、送审：审核者看到该字段标「覆盖了主干的更新」与被覆盖的主干值，改动上方写明这条分支在首次推送前更新过、没有可供比对的云端版本（AC#5）',
    bilingual,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(300_000);
      const fixture = await roleFixture(page.request, 0, 'none');
      const admin = await adminSide(browser, baseURL, fixture);
      const office = randomUUID();
      const main0: Records = { [office]: category('办公', '旧说明') };
      await advanceMain(admin, fixture, {}, main0);
      await login(page, fixture.accounts.editor);
      await enterWorkbench(page);
      await createTask(page, '本地调价');
      await editRecord(page, '资产分类', ['name', '办公'], { 说明: ['旧说明', '我的说明'] });
      await advanceMain(admin, fixture, main0, { [office]: category('办公', '主干说明') });
      await admin.context.close();
      await pullBehind(page, 1);
      // 仅在此设备时更新：那 1 处冲突用我的
      await updateBranch(page);
      await expect(updateConflicts(page).getByTestId('conflict-item')).toHaveCount(1);
      await chooseConflict(page, `${office}/description`, 'source');
      await confirmConflicts(page);
      await expect(updateConfirm(page)).toHaveAttribute('data-kind', 'local');
      await expect(await confirmUpdate(page)).toHaveAttribute('data-outcome', 'done');
      await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'local');
      // 之后才推送、送审（服务端在同一事务里生成合并预览）
      await pushBranch(page);
      await createPr(page);

      const reviewer = await accountContext(browser, baseURL, fixture.accounts.reviewer);
      await openPr(reviewer.page, `本地调价 · ${t('待审核')}`);
      await openPrTab(reviewer.page, 'files');
      const changes = reviewer.page.getByTestId('pr-changes');
      const override = changes.locator('[data-testid="diff-flag"][data-flag="overrides-main"]');
      await expect(override).toHaveCount(1, { timeout: 30_000 });
      await expect(override).toContainText('主干说明');
      const summary = changes.getByTestId('update-compare-summary');
      await expect(summary).toHaveAttribute('data-state', 'local-only');
      await expect(summary).toHaveText(t('这条分支在首次推送前更新过，没有可供比对的云端版本'));
      await reviewer.context.close();
    }
  );
});
