import { expect, test, type Locator, type Page, type Request } from '@playwright/test';
import { testPointsKey } from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  act,
  anotherDevice,
  branchChip,
  checkUpdates,
  createRecord,
  createTask,
  deleteRecord,
  editor,
  editRecord,
  enterWorkbench,
  entityTab,
  expectList,
  failNextCommands,
  fillField,
  fillSettled,
  listRecords,
  login,
  mainMerger,
  mergeToMain,
  openBranch,
  openView,
  pullBranch,
  pushBranch,
  pushDialog,
  pushRound,
  receiptRoutes,
  rows,
  scope,
  secondTab,
  state,
  syncAction,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 「我的修改」页（ADMIN-US-231）的三端用例：三个 Playwright 项目跑同一份文件（AC#9），页面结构、文案与 testid 相同；任一端缺侧栏
 * 入口、页面、页签、页底按钮或侧栏徽标，同名用例即在那一端失败。侧栏链接一律按 testid 或 href 找：菜单项有未推送的修改时，
 * 可访问名称后面跟着「未推送 N 条记录」。
 */

const page$ = (page: Page) => page.getByTestId('my-changes');
/** 侧栏「我的修改」入口（路由清单里的菜单键）与它上面的未推送条数。 */
const navLink = (page: Page) => page.getByTestId('space-my-changes').first();
const navCount = (page: Page) => navLink(page).getByTestId('my-changes-nav-count');
const rowsOf = (page: Page) => page$(page).getByTestId('my-changes-row');
const detail = (page: Page) => page$(page).getByTestId('my-changes-detail');
const action = (page: Page) => page$(page).getByTestId('my-changes-action');
const tabOf = (page: Page, name: 'changes' | 'history') =>
  page$(page).locator(`[data-testid="my-changes-tab"][data-tab="${name}"]`);
const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const pullableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pullable-count');
const round = async (page: Page) => Number(await syncGroup(page).getAttribute('data-sync-round'));
const addButton = (page: Page) => editor(page).getByRole('button', { name: t('+ 新增'), exact: true });

/**
 * 元素的位置与尺寸。`boundingBox()` 不等元素可见，而这一页的清单与详情是整块重画的：`toBeVisible()` 刚过、
 * 恰好撞上一次重画，就会量到 null（CI 上红过一次）。所以轮询到量出盒子为止，返回最后一次量到的。
 */
async function boxOf(locator: Locator) {
  let box = null as Awaited<ReturnType<Locator['boundingBox']>>;
  await expect
    .poll(async () => (box = await locator.boundingBox()), { message: `${locator} 量不出位置（不可见）` })
    .not.toBeNull();
  return box!;
}

/** 经侧栏打开「我的修改」，等清单载入完。 */
async function openMyChanges(page: Page) {
  await openView(page, '我的修改');
  await expect(page$(page)).toBeVisible();
  await expect(page$(page).locator('[data-loading]')).toHaveCount(0);
}

/** 某个元素经 `aria-describedby` 读出的原因。 */
async function describedReason(page: Page, target: ReturnType<Page['getByTestId']>) {
  const id = await target.getAttribute('aria-describedby');
  return id ? page.locator(`[id="${id}"]`).textContent() : null;
}

/** 编辑者进入工作台（主干保护：无需审核），新建一条分支。 */
async function editorOnBranch(page: Page, name: string) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, name);
  return fixture;
}

/** AC#3 的现场：起点推送两条分类；之后新增 1 条资产，修改 1 条分类（先后保存两个字段），删除 1 条分类。 */
async function threeChanges(page: Page) {
  await createRecord(page, '资产分类', { 分类名: '办公' });
  await createRecord(page, '资产分类', { 分类名: '旧分类' });
  await pushBranch(page);
  await createRecord(page, '资产', { 名称: '笔记本' }, { 分类: '办公' });
  await editRecord(page, '资产分类', ['name', '办公'], { 分类名: ['办公', '办公设备'] });
  await editRecord(page, '资产分类', ['name', '办公设备'], { 说明: ['', '常用'] });
  await deleteRecord(page, '资产分类', ['name', '旧分类']);
  await expect(pushableBadge(page)).toHaveText('3');
}

/**
 * 合并者把自己的一条修改一键合并到主干（无需审核、有合并权，ADMIN-US-262 步骤四）：主干多 1 个版本；本机随即落地到这次合并、回到主干
 * （ADMIN-US-235），下一条修改落在新的分支上。
 */
async function mergeIntoMain(merger: Page, name: string) {
  await createRecord(merger, '资产分类', { 分类名: name });
  await pushBranch(merger);
  await mergeToMain(merger);
  await expect(branchChip(merger)).toHaveAttribute('data-branch-state', 'trunk');
}

/** 合并者在自己的上下文里往主干合并 `names` 里的每一条（各成一个主干版本）。 */
async function mainVersions(page: Page, fixture: RoleFixture, names: readonly string[], baseURL: string | undefined) {
  const context = await page.context().browser()!.newContext({ baseURL });
  const merger = await context.newPage();
  await login(merger, fixture.accounts.merger);
  await enterWorkbench(merger);
  for (const name of names) await mergeIntoMain(merger, name);
  await context.close();
}

/** 记下页面发出的云端请求（命令入口与只读投影）。 */
function cloudRequests(page: Page) {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    const url = request.url();
    if (url.includes('/collaboration-api/') || url.includes('/rest/v1/') || url.includes('/functions/v1/'))
      sent.push(url);
  });
  return sent;
}

/**
 * 把下一次上传拦在发出之前（断网）：版本已在本机存成，发上传之前先查回执，这一步网络断开，上传命令没有发出、云端什么都没收到。
 * 不拦上传命令本身：发出去的请求断在半路时客户端不知道服务端收没收到，按结果不确定处理（ADMIN-US-231 技术备注），不是这里要的情形。
 * 返回放开拦截的函数。
 */
async function dropNextUpload(page: Page) {
  await page.route(receiptRoutes, route => route.abort('internetdisconnected'));
  return () => page.unroute(receiptRoutes);
}

/** 云端这条分支沿第一父链回到主干之前的版本数；还没登记时为 0。 */
async function branchVersionCount(page: Page, fixture: RoleFixture, name: string) {
  const keys = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  const workspace = await state(page, keys, fixture.workbench);
  const task = workspace.tasks.find(item => item.name === name);
  if (!task) return 0;
  const commits = await rows<{ id: string; parent_ids: string[] }>(
    page,
    keys,
    `admin_commits?${scope(fixture.workbench)}&select=id,parent_ids`
  );
  const byId = new Map(commits.map(commit => [commit.id, commit]));
  const stop = new Set([workspace.head, workspace.root]);
  let count = 0;
  for (let id: string | undefined = task.head; id && !stop.has(id) && byId.has(id); id = byId.get(id)!.parent_ids[0])
    count++;
  return count;
}

test('侧栏点「我的修改」进入 /my-changes：入口上的未推送条数为 2，没有页头栏，默认在「修改」页签、左列表右详情，页底是说明与按钮、「放弃修改」可用；没有勾选框与「提交」，顶栏没有同步中心开关（AC#1）', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await editorOnBranch(page, '核对修改');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await expect(navCount(page)).toHaveText('2');
  await navLink(page).click();
  await expect(page).toHaveURL(/\/my-changes$/);
  await expect(page$(page)).toHaveAttribute('data-tab', 'changes');
  // 2026-12-08 用户拍板：页头栏去掉，不再写当前分支与上次检查时间
  await expect(page$(page).getByTestId('my-changes-header')).toHaveCount(0);
  await expect(page$(page).getByTestId('my-changes-branch')).toHaveCount(0);
  await expect(tabOf(page, 'changes')).toHaveAttribute('aria-selected', 'true');
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(detail(page)).toBeVisible();
  await expect(page$(page).getByTestId('my-changes-message')).toBeVisible();
  await expect(action(page)).toHaveAttribute('data-action', 'push');
  await expect(page$(page).getByTestId('my-changes-discard')).toBeEnabled();
  // 没有勾选框（「隐藏相同项」是开关，role="switch"）与「提交」
  await expect(page$(page).getByRole('checkbox', { includeHidden: true })).toHaveCount(0);
  await expect(page$(page).getByRole('button', { name: /提交/ })).toHaveCount(0);
  await expect(page.getByTestId('sync-center-toggle')).toHaveCount(0);
  await expect(page.getByTestId('sync-center')).toHaveCount(0);
});

/** 把鼠标移到元素中间按下，执行 `between`（这期间页面随状态刷新重绘），再在原处松开；不用 `click()`，它按下与松开之间没有间隔。 */
async function pressAcross(page: Page, target: Locator, between: () => Promise<void>) {
  const box = await boxOf(target);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await between();
  await page.mouse.up();
}

test('状态刷新落在按下与松开之间不吞掉点击（merge-to-main.spec.ts react-en：合并后点「历史」地址没变）：按住「历史」时断网，松开后切到历史；按住推送时断网又联网，松开后推送', async ({
  page,
  context
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await editorOnBranch(page, '按住不丢');
  await createRecord(page, '资产分类', { 分类名: '按住甲' });
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(1);
  const offline = async () => {
    await context.setOffline(true);
    await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
  };
  const online = async () => {
    await context.setOffline(false);
    await expect(action(page)).not.toHaveAttribute('aria-disabled');
  };
  await pressAcross(page, tabOf(page, 'history'), offline);
  await expect(page).toHaveURL(/\/my-changes\/history$/);
  await expect(tabOf(page, 'history')).toHaveAttribute('aria-selected', 'true');
  await tabOf(page, 'changes').click();
  await online();
  await pressAcross(page, action(page), async () => {
    await offline();
    await online();
  });
  await expect(rowsOf(page)).toHaveCount(0);
  await expect(page$(page).getByTestId('my-changes-empty')).toBeVisible();
});

test('照 GitHub Desktop 的一页（ADMIN-US-276 AC#1、AC#2）：侧栏没有「历史」；左栏上方是「修改」「历史」两个页签，修改页签是筛选栏（筛选框、放弃修改、树形 / 列表切换）、带状态方块的列表与底部的推送框（「推送到 〈分支〉」），没有「N 项修改」表头；右栏是默认选中的第一行的字段差异，顶部最右边是「隐藏相同项」；筛选只留匹配的行；切到历史页签没有推送框；推送之后右栏是「没有未推送的修改」与建议的下一步', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await editorOnBranch(page, '照桌面端');
  await createRecord(page, '资产分类', { 分类名: '桌面甲' });
  await createRecord(page, '资产分类', { 分类名: '桌面乙' });
  await expect(page.getByTestId('space-history')).toHaveCount(0);
  await openMyChanges(page);
  const sidebar = page$(page).getByTestId('my-changes-sidebar');
  await expect(sidebar.getByRole('tablist')).toBeVisible();
  await expect(sidebar.getByTestId('my-changes-filter')).toBeVisible();
  // 条数看页签、顶栏与侧栏上的徽标，清单上面没有「N 项修改」一行，推送按钮上也不写还有几项（2026-12-11 用户拍板）
  await expect(page$(page).getByTestId('my-changes-count')).toHaveCount(0);
  await expect(page$(page).getByTestId('my-changes-pushable-count')).toHaveCount(0);
  await expect(navCount(page)).toHaveText('2');
  await expect(sidebar.getByTestId('my-changes-footer')).toBeVisible();
  await expect(action(page)).toContainText(t('推送到 {v0}', { v0: '照桌面端' }));
  // 状态方块：读屏读出状态词
  await expect(rowsOf(page).first().locator('[data-operation="insert"]')).toContainText(t('新增'));
  // 右栏默认是第一行的字段差异；两栏左右并排
  await expect(rowsOf(page).first()).toHaveAttribute('aria-selected', 'true');
  await expect(detail(page).getByTestId('my-changes-field').first()).toBeVisible();
  // 布局量的是此刻的位置：页面随同步重绘时节点会被换掉（boundingBox 不等待、量到 null），整组量法失败就重量
  await expect(async () => {
    const [left, right] = await Promise.all([sidebar.boundingBox(), detail(page).boundingBox()]);
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x + 1);
  }).toPass({ timeout: 10_000 });
  // 「隐藏相同项」在右栏顶部的最右边（不在左栏的筛选栏里）；树形 / 列表切换在筛选栏的最后一个，在「放弃修改」右边
  const hideSame = detail(page).getByTestId('my-changes-hide-same');
  await expect(hideSame).toBeVisible();
  await expect(sidebar.getByTestId('my-changes-hide-same')).toHaveCount(0);
  await expect(async () => {
    const [toggle, panel] = await Promise.all([hideSame.boundingBox(), detail(page).boundingBox()]);
    expect(toggle).not.toBeNull();
    expect(panel).not.toBeNull();
    expect(panel!.x + panel!.width - (toggle!.x + toggle!.width)).toBeLessThan(40);
    expect(toggle!.y - panel!.y).toBeLessThan(48);
  }).toPass({ timeout: 10_000 });
  await expect(async () => {
    const [discardBox, viewBox, filterBox] = await Promise.all([
      sidebar.getByTestId('my-changes-discard').boundingBox(),
      sidebar.getByTestId('my-changes-view-mode').boundingBox(),
      sidebar.getByTestId('my-changes-filter').boundingBox()
    ]);
    expect(discardBox).not.toBeNull();
    expect(viewBox).not.toBeNull();
    expect(filterBox).not.toBeNull();
    expect(discardBox!.x).toBeGreaterThanOrEqual(filterBox!.x + filterBox!.width - 1);
    expect(viewBox!.x).toBeGreaterThanOrEqual(discardBox!.x + discardBox!.width - 1);
    expect(Math.abs(viewBox!.y + viewBox!.height / 2 - (discardBox!.y + discardBox!.height / 2))).toBeLessThan(2);
  }).toPass({ timeout: 10_000 });
  // 筛选框按显示名过滤，只留匹配的行
  await fillSettled(sidebar.getByTestId('my-changes-filter'), '桌面乙');
  await expect(rowsOf(page)).toHaveCount(1);
  await expect(rowsOf(page)).toContainText('桌面乙');
  await fillSettled(sidebar.getByTestId('my-changes-filter'), '');
  await expect(rowsOf(page)).toHaveCount(2);
  // 历史页签：左栏是版本列表，没有推送框
  await tabOf(page, 'history').click();
  await expect(page$(page).getByTestId('history-page')).toBeVisible();
  await expect(page$(page).getByTestId('my-changes-footer')).toHaveCount(0);
  await tabOf(page, 'changes').click();
  // 推送之后：右栏是空态与建议的下一步，「打开分支页」进入分支页
  await pushBranch(page);
  const empty = page$(page).getByTestId('my-changes-empty');
  await expect(empty).toContainText(t('没有未推送的修改'));
  await empty.getByTestId('my-changes-suggest-branches').click();
  await expect(page).toHaveURL(/\/branches$/);
});

test('筛选框连续输入（用户 2026-12-10）：一个字一个字输入，值一路累加、焦点与光标留在输入框里、清单随之过滤；「放弃修改」与树形 / 列表切换依次排在筛选框右边，没有下载按钮，页面上没有「只存在于此设备」的说明，页面贴着内容区底边（ADMIN-US-231）', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await editorOnBranch(page, '筛选连续输入');
  await createRecord(page, '资产分类', { 分类名: '连续甲' });
  await createRecord(page, '资产分类', { 分类名: '连续乙' });
  await openMyChanges(page);
  const sidebar = page$(page).getByTestId('my-changes-sidebar');
  const filter = sidebar.getByTestId('my-changes-filter');
  // 真实按键一个字一个字地输入（每输入一个字页面重绘一次）：不是一次填入，焦点丢了后面的字就进不去
  await filter.pressSequentially('连续乙', { delay: 80 });
  await expect(filter).toHaveValue('连续乙');
  await expect(filter).toBeFocused();
  await expect(rowsOf(page)).toHaveCount(1);
  await expect(rowsOf(page)).toContainText('连续乙');
  // 光标在中间：左移一格再输入，插入点留在原处
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('x', { delay: 80 });
  await expect(filter).toHaveValue('连续x乙');
  await expect(filter).toBeFocused();
  await fillSettled(filter, '');
  await expect(rowsOf(page)).toHaveCount(2);
  // 「放弃修改」与筛选框同一行、在它右边，树形 / 列表切换再在它右边（筛选栏的最后一个）；没有导出修改清单的下载按钮
  const [box, discard, viewMode] = await Promise.all([
    boxOf(filter),
    boxOf(sidebar.getByTestId('my-changes-discard')),
    boxOf(sidebar.getByTestId('my-changes-view-mode'))
  ]);
  expect(discard.x).toBeGreaterThanOrEqual(box.x + box.width - 1);
  expect(Math.abs(box.y + box.height / 2 - (discard.y + discard.height / 2))).toBeLessThan(12);
  expect(viewMode.x).toBeGreaterThanOrEqual(discard.x + discard.width - 1);
  expect(Math.abs(box.y + box.height / 2 - (viewMode.y + viewMode.height / 2))).toBeLessThan(12);
  await expect(sidebar.getByTestId('unpushed-export')).toHaveCount(0);
  // 不写「未推送 n 项，只存在于此设备」与可能被自动清理：这页上提示要少
  await expect(page$(page).getByTestId('unpushed-device-only')).toHaveCount(0);
  await expect(page$(page).getByTestId('storage-persistence')).toHaveCount(0);
  // 页面贴着内容区的底边：页面底到宿主底之间没有空隙
  const gap = await page$(page).evaluate(root => {
    const host = root.closest('[data-section]')!;
    return host.getBoundingClientRect().bottom - root.getBoundingClientRect().bottom;
  });
  expect(gap).toBeLessThanOrEqual(1);
});

test('需要处理：本机有修改时云端这条分支在另一台设备上多了版本，拉取后登记一条分叉条目；它在页签之上，数量为 1，写明原因与出路（AC#1）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await editorOnBranch(page, '两台设备');
  await createRecord(page, '资产分类', { 分类名: '起点' });
  await pushBranch(page);
  // 另一台设备上同一条分支推了 1 个版本
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, '两台设备');
  await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
  await pushBranch(device);
  await other.close();
  // 主干也多 1 个版本，本机才有可拉取的；本机再保存 2 条，拉取时分支快进不了，登记分叉条目
  await mainVersions(page, fixture, ['主干的新版本'], baseURL);
  await createRecord(page, '资产分类', { 分类名: '本机甲' });
  await createRecord(page, '资产分类', { 分类名: '本机乙' });
  await pullBranch(page);
  await openMyChanges(page);
  const attention = page$(page).getByTestId('my-changes-attention');
  await expect(attention.getByTestId('my-changes-attention-count')).toHaveText('1');
  await expect(attention.getByTestId('attention-item')).toHaveAttribute('data-kind', 'diverged');
  await expect(attention.getByTestId('attention-item')).toContainText('这条分支在另一台设备上推送了 1 个版本');
  // 条目卡片带两条出路（ADMIN-US-232）
  expect(
    await attention
      .getByTestId('attention-action')
      .evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset['action']))
  ).toEqual(['fork', 'discard-follow']);
});

test('只用键盘：从侧栏进入、在两个页签间方向键切换；有待拉取的版本时页底与顶栏同为「拉取 ↓1」并显示 ↑2，回车拉取后轮次加一、两处都变为「推送 ↑2」；没有修改与待拉取时页底的推送保留、可聚焦并读出没有可推送的修改（AC#2）', async ({
  page,
  baseURL
}) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  const fixture = await editorOnBranch(page, '键盘');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await mainVersions(page, fixture, ['主干上的一个版本'], baseURL);
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
  await navLink(page).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/my-changes$/);
  await expect(page$(page).locator('[data-loading]')).toHaveCount(0);
  // 页签：role="tab"，方向键切换
  await expect(page$(page).getByRole('tablist')).toBeVisible();
  await tabOf(page, 'changes').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabOf(page, 'history')).toHaveAttribute('aria-selected', 'true');
  await expect(tabOf(page, 'history')).toBeFocused();
  await expect(page).toHaveURL(/\/my-changes\/history$/);
  await page.keyboard.press('ArrowLeft');
  await expect(tabOf(page, 'changes')).toHaveAttribute('aria-selected', 'true');
  // 页底与顶栏同一个判定
  await expect(action(page)).toHaveAttribute('data-action', 'pull');
  await expect(page$(page).getByTestId('my-changes-pullable-count')).toHaveText('1');
  await expect(page$(page).getByTestId('my-changes-pushable-count')).toHaveCount(0);
  await expect(pullableBadge(page)).toHaveText('1');
  await expect(pushableBadge(page)).toHaveText('2');
  const start = await round(page);
  await action(page).focus();
  await page.keyboard.press('Enter');
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1), { timeout: 30_000 });
  await expect(action(page)).toHaveAttribute('data-action', 'push');
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await expect(page$(page).getByTestId('my-changes-pushable-count')).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveText('2');
  // 另一次：没有修改，也没有待拉取的版本
  await pushBranch(page);
  await expect(syncAction(page)).toHaveAttribute('data-action', 'check');
  await expect(action(page)).toHaveAttribute('data-action', 'push');
  await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
  // 推送结束后页面先保持推送时的样子，等清单读完才一次换成最终的（`settling`，防推送时闪烁）：这期间页底按钮同样停用、读出
  // 「正在推送」，只等 aria-disabled 会读到那一帧。等原因码换成没有可推送的修改，再聚焦、读原因
  await expect(action(page)).toHaveAttribute('data-disabled-reason', 'nothing-to-push');
  await action(page).focus();
  await expect(action(page)).toBeFocused();
  expect(await describedReason(page, action(page))).toBe('没有可推送的修改。保存修改后可推送');
});

test('修改页签按实体分组、一条记录一行，标新增、修改、删除；行数等于顶栏 ↑3、侧栏入口上的条数与各实体徽标之和（AC#3）', async ({
  page
}) => {
  await editorOnBranch(page, '三条修改');
  await threeChanges(page);
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(3);
  expect(
    (
      await rowsOf(page).evaluateAll(nodes =>
        nodes.map(node => [(node as HTMLElement).dataset['entity'], (node as HTMLElement).dataset['operation']])
      )
    ).sort()
  ).toEqual([
    ['Asset', 'insert'],
    ['AssetCategory', 'delete'],
    ['AssetCategory', 'update']
  ]);
  await expect(rowsOf(page).filter({ hasText: '笔记本' })).toContainText('新增');
  await expect(rowsOf(page).filter({ hasText: '办公设备' })).toContainText('修改');
  await expect(rowsOf(page).filter({ hasText: '旧分类' })).toContainText('删除');
  await expect(pushableBadge(page)).toHaveText('3');
  await expect(navCount(page)).toHaveText('3');
  const perEntity = await page
    .getByTestId('menu-pushable-count')
    .evaluateAll(nodes => nodes.map(node => Number(node.textContent)));
  expect(perEntity.reduce((sum, value) => sum + value, 0)).toBe(3);
  await expect(page.locator('[data-testid="menu-pushable-count"][data-entity="assets/Asset"]')).toHaveText('1');
  await expect(page.locator('[data-testid="menu-pushable-count"][data-entity="assets/AssetCategory"]')).toHaveText('2');
});

test('上次未完成上传的版本：存成版本之后、发出上传之前断网，修改页签列出它的说明、存成时间与 2 条记录且仍计入 ↑N；重试成功后该区消失，云端只多这 1 个版本（AC#4）', async ({
  page
}) => {
  const fixture = await editorOnBranch(page, '未完成上传');
  await createRecord(page, '资产分类', { 分类名: '起点' });
  await pushBranch(page);
  const before = await branchVersionCount(page, fixture, '未完成上传');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  const release = await dropNextUpload(page);
  await expect(await pushRound(page, '断网前存成的版本')).toHaveAttribute('data-kind', 'failure');
  // 恢复联网
  await release();
  await openMyChanges(page);
  const unfinished = page$(page).getByTestId('my-changes-unfinished');
  await expect(unfinished).toContainText('断网前存成的版本');
  await expect(unfinished).toContainText('2 条记录');
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(pushableBadge(page)).toHaveText('2');
  const start = await round(page);
  await unfinished.getByTestId('my-changes-retry').click();
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1), { timeout: 30_000 });
  // 推送成功不弹结果提示（照 GitHub Desktop 静默，`showsSyncRoundResult()`），看同步组记下的这一轮结果
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await expect(page$(page).getByTestId('my-changes-unfinished')).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveCount(0);
  expect((await branchVersionCount(page, fixture, '未完成上传')) - before).toBe(1);
});

test('没有上次未完成上传的版本时该区不出现（AC#4）', async ({ page }) => {
  await editorOnBranch(page, '没有未完成上传');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(1);
  await expect(page$(page).getByTestId('my-changes-unfinished')).toHaveCount(0);
});

test('历史页签：待拉取分「主干」「当前分支」两组，主干版本写「合并：〈标题〉」并标合并人、分支版本标作者，组上写数量、不写上次检查时间，点一行详情显示说明、人物与时间；拉取之前实体页不变，拉取后待拉取清空、不写「已是最新」，最近活动最上面是这一轮（AC#5）', async ({
  page,
  browser,
  baseURL
}) => {
  const fixture = await editorOnBranch(page, '待拉取');
  await createRecord(page, '资产分类', { 分类名: '起点' });
  await pushBranch(page);
  // 当前分支在另一台设备上多了 1 个版本
  const other = await anotherDevice(browser, page, baseURL);
  const device = await other.newPage();
  await device.goto('/');
  await enterWorkbench(device);
  await openBranch(device, '待拉取');
  await createRecord(device, '资产分类', { 分类名: '另一台设备的' });
  await pushBranch(device, '另一台设备上的版本');
  await other.close();
  // 主干有 2 个新版本
  await mainVersions(page, fixture, ['主干甲', '主干乙'], baseURL);
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await openMyChanges(page);
  await tabOf(page, 'history').click();
  const incoming = page$(page).getByTestId('my-changes-incoming');
  const versions = incoming.getByTestId('my-changes-incoming-row');
  await expect(versions).toHaveCount(3, { timeout: 30_000 });
  await expect(incoming.locator('[data-testid="my-changes-incoming-row"][data-group="main"]')).toHaveCount(2);
  await expect(incoming.locator('[data-testid="my-changes-incoming-row"][data-group="branch"]')).toHaveCount(1);
  const merger = fixture.accounts.merger.email;
  const main = incoming.locator('[data-testid="my-changes-incoming-row"][data-group="main"]').first();
  await expect(main).toContainText('合并：');
  await expect(main).toContainText(`合并人：${merger}`);
  await expect(incoming).not.toContainText('Merge');
  const branchVersion = incoming.locator('[data-testid="my-changes-incoming-row"][data-group="branch"]');
  await expect(branchVersion).toContainText('另一台设备上的版本');
  await expect(branchVersion).toContainText(`作者：${fixture.accounts.editor.email}`);
  await expect(incoming.getByTestId('my-changes-incoming-checked-at')).toHaveCount(0);
  await branchVersion.click();
  await expect(detail(page)).toContainText('另一台设备上的版本');
  await expect(detail(page)).toContainText('作者');
  await expect(detail(page).locator('code')).toHaveAttribute(
    'title',
    (await branchVersion.getAttribute('data-version-id'))!
  );
  // 拉取之前实体页的数据不变
  await expectList(page, '资产分类', 'name', ['起点']);
  await openMyChanges(page);
  await tabOf(page, 'history').click();
  await pullBranch(page);
  await expect(versions).toHaveCount(0, { timeout: 30_000 });
  await expect(page$(page).getByTestId('my-changes-up-to-date')).toHaveCount(0);
  await expect(page$(page).getByTestId('my-changes-incoming-checked-at')).toHaveCount(0);
  await openActivity(page);
  await expect(page.getByTestId('my-changes-activity-row').first()).toHaveAttribute('data-command', 'pull');
  await expect(page.getByTestId('my-changes-activity-row').first()).toHaveAttribute('data-kind', 'success');
});

test('离线：修改与字段的改前→改后照常显示、「放弃修改」可用；历史页签是离线前检查到的待拉取、不写检查时间；页底按钮读出离线原因；整个过程不发云端请求（AC#6）', async ({
  page,
  baseURL
}) => {
  const fixture = await editorOnBranch(page, '离线核对');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await mainVersions(page, fixture, ['离线前甲', '离线前乙'], baseURL);
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(pullableBadge(page)).toHaveText('2');
  // 离线之前读过一次待拉取的版本
  await openMyChanges(page);
  await tabOf(page, 'history').click();
  await expect(page$(page).getByTestId('my-changes-incoming-row')).toHaveCount(2, { timeout: 30_000 });
  await tabOf(page, 'changes').click();
  await page.context().setOffline(true);
  // 断网生效之后才开始记：每 10 秒一次的修订号核对可能正好赶在断网前一刻发出，那一条不是离线期间发的
  const sent = cloudRequests(page);
  await expect(rowsOf(page)).toHaveCount(2);
  await rowsOf(page).first().click();
  // 新增的记录列出全部字段（含空的说明）：只看名称这一项；分类名的显示名由应用的协作标签给成「名称」
  await expect(detail(page).locator('[data-testid="my-changes-field"][data-field="name"]')).toContainText('名称');
  await expect(page$(page).getByTestId('my-changes-discard')).toBeEnabled();
  await tabOf(page, 'history').click();
  await expect(page$(page).getByTestId('my-changes-incoming-row')).toHaveCount(2);
  await expect(page$(page).getByTestId('my-changes-incoming')).toContainText('当前离线：显示的是离线前检查到的结果');
  await expect(page$(page).getByTestId('my-changes-incoming-checked-at')).toHaveCount(0);
  // 推送框照 GitHub Desktop 只在修改页签的左栏底部
  await tabOf(page, 'changes').click();
  await action(page).focus();
  await expect(action(page)).toBeFocused();
  await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await describedReason(page, action(page))).toContain('当前离线');
  expect(sent).toEqual([]);
  await page.context().setOffline(false);
});

/** 打开状态栏的「推拉记录」对话框（最近活动，2026-12-11 用户拍板从历史页签移到这里）。 */
async function openActivity(page: Page): Promise<void> {
  await page.getByTestId('sync-activity-open').click();
  await expect(page.getByTestId('sync-activity-dialog')).toBeVisible();
}

test('最近活动（状态栏「推拉记录」）：刷新之后仍在，只读列出最近 20 轮，最新的在前；每轮有日期与时间、方向、数量与单位、所在分支与结果，失败的那轮写明原因，最早的 1 轮不再出现（AC#7）', async ({
  page
}) => {
  await editorOnBranch(page, '活动记录');
  // 第 1 轮：检查更新（最早的一轮，之后会被挤掉）
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  // 第 2 轮：推送失败
  await createRecord(page, '资产分类', { 分类名: '推送失败的' });
  await failNextCommands(page, { count: 4 });
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  // 第 3～21 轮：检查更新
  for (let index = 0; index < 19; index++)
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await page.reload();
  await enterWorkbench(page);
  await openActivity(page);
  const activity = page.getByTestId('my-changes-activity-row');
  await expect(activity).toHaveCount(20);
  await expect(activity.first()).toHaveAttribute('data-command', 'check');
  const failed = page.locator('[data-testid="my-changes-activity-row"][data-kind="failure"]');
  await expect(failed).toHaveCount(1);
  await expect(failed).toHaveAttribute('data-command', 'push');
  await expect(failed).toContainText('推送');
  await expect(failed).toContainText('1 条记录');
  await expect(failed).toContainText('分支：活动记录');
  await expect(failed).toContainText('失败');
  await expect(failed).toContainText('服务暂时不可用');
  await expect(failed.locator('time')).toHaveAttribute('datetime', /T/);
  // 失败的那一轮之前只剩 0 轮：最早的那次检查已不在列表里
  await expect(activity.last()).toHaveAttribute('data-kind', 'failure');
});

test('分批载入（用例把每批调小到 3 行，按比例复验 100 行一批）：修改清单不分批（虚拟滚动，见 AC#20），同一实体 5 条修改全在清单里、没有「继续载入」，文件夹标题、侧栏入口与顶栏都是 5；主干 4 个待拉取的版本首批 3 行并写明另有 1 个更早的版本，继续载入后 4 行，等于 ↓4（AC#7）', async ({
  page,
  browser,
  baseURL
}) => {
  await page.addInitScript(key => {
    Object.assign(globalThis, { [key]: { 'my-changes-page-size': 3 } });
  }, testPointsKey);
  const fixture = await editorOnBranch(page, '分批');
  for (const name of ['分批一', '分批二', '分批三', '分批四', '分批五'])
    await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('5');
  // 主干 4 个新版本：合并者绕过界面逐个合并到主干
  const merger = await mainMerger(browser, baseURL, fixture);
  for (let index = 0; index < 4; index++) await merger.next();
  await merger.close();
  await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
  await expect(pullableBadge(page)).toHaveText('4');
  await openMyChanges(page);
  // 修改页签：清单不分批（2026-12-10 起虚拟滚动），每批 3 行的限制不管它——5 行全在，没有「继续载入」；文件夹标题、侧栏入口与顶栏都是 5
  await expect(rowsOf(page)).toHaveCount(5);
  await expect(page$(page).getByTestId('my-changes-folder')).toContainText('（5）');
  await expect(page$(page).locator('[data-testid="my-changes-load-more"][data-list="pending"]')).toHaveCount(0);
  await expect(navCount(page)).toHaveText('5');
  await expect(pushableBadge(page)).toHaveText('5');
  // 历史页签：待拉取首批 3 行并写明另有 1 个更早的版本，继续载入后 4 行，等于 ↓4
  await tabOf(page, 'history').click();
  const incoming = page$(page).getByTestId('my-changes-incoming');
  await expect(incoming.getByTestId('my-changes-incoming-row')).toHaveCount(3, { timeout: 30_000 });
  await expect(incoming).toContainText('另有 1 个更早的版本');
  await page$(page).locator('[data-testid="my-changes-load-more"][data-list="incoming"]').click();
  await expect(incoming.getByTestId('my-changes-incoming-row')).toHaveCount(4, { timeout: 30_000 });
  await expect(pullableBadge(page)).toHaveText('4');
  await expect(incoming).not.toContainText('更早的版本');
});

test('放弃修改：确认框写明将丢失 3 条记录的修改并逐条列出，写明上次未完成上传的版本不受影响；取消后零变化，确认后 ↑ 从 5 变为 2，侧栏徽标随之变化，未完成上传的版本与芯片上的分支名不变，不发云端请求（AC#8）', async ({
  page
}) => {
  // 将周期核对移到测试时限之外，捕获对话框操作发起的全部云端请求。
  await page.addInitScript(key => {
    Reflect.set(globalThis, key, { 'workspace-revision-poll-ms': 600_000 });
  }, testPointsKey);
  await editorOnBranch(page, '放弃一部分');
  await createRecord(page, '资产分类', { 分类名: '版本里甲' });
  await createRecord(page, '资产分类', { 分类名: '版本里乙' });
  const release = await dropNextUpload(page);
  await expect(await pushRound(page, '没传完的版本')).toHaveAttribute('data-kind', 'failure');
  await release();
  await createRecord(page, '资产分类', { 分类名: '工作树甲' });
  await createRecord(page, '资产分类', { 分类名: '工作树乙' });
  await createRecord(page, '资产分类', { 分类名: '工作树丙' });
  await expect(pushableBadge(page)).toHaveText('5');
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(5);
  const sent = cloudRequests(page);
  await page$(page).getByTestId('my-changes-discard').click();
  const dialog = page.getByTestId('my-changes-discard-dialog');
  await expect(dialog).toContainText('将丢失 3 条记录的修改');
  await expect(dialog.getByTestId('my-changes-discard-row')).toHaveCount(3);
  for (const name of ['工作树甲', '工作树乙', '工作树丙']) await expect(dialog).toContainText(name);
  await expect(dialog).toContainText('上次未完成上传的版本不受影响');
  await dialog.getByTestId('my-changes-discard-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(rowsOf(page)).toHaveCount(5);
  await page$(page).getByTestId('my-changes-discard').click();
  await page.getByTestId('my-changes-discard-dialog').getByTestId('my-changes-discard-confirm').click();
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(pushableBadge(page)).toHaveText('2');
  await expect(navCount(page)).toHaveText('2');
  await expect(page$(page).getByTestId('my-changes-unfinished')).toContainText('没传完的版本');
  await expect(branchChip(page)).toContainText('分支：放弃一部分');
  expect(sent).toEqual([]);
  await expectList(page, '资产分类', 'name', ['版本里甲', '版本里乙']);
});

test('只读成员：从未有过编辑权的修改页签是空态并写明只读成员不能修改数据、没有「放弃修改」；由编辑者降权而来的照常列出 2 行并写明恢复编辑权后可以推送；两人的页底推送都可聚焦并读出没有编辑权（AC#10）', async ({
  page,
  browser,
  baseURL
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const fixture = await roleFixture(page.request, 0, 'none');
  // 甲：只读成员
  const viewerContext = await browser.newContext({ baseURL });
  const viewer = await viewerContext.newPage();
  await login(viewer, fixture.accounts.viewer);
  await enterWorkbench(viewer);
  await openMyChanges(viewer);
  await expect(page$(viewer).getByTestId('my-changes-empty')).toContainText('只读成员');
  await expect(page$(viewer).getByTestId('my-changes-empty')).toContainText('不能修改数据');
  await expect(page$(viewer).getByTestId('my-changes-discard')).toHaveCount(0);
  await action(viewer).focus();
  await expect(action(viewer)).toBeFocused();
  expect(await describedReason(viewer, action(viewer))).toContain('没有编辑权');
  await viewerContext.close();
  // 乙：编辑者保存 2 条之后被降为只读成员
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '降权之前');
  await createRecord(page, '资产分类', { 分类名: '降权前甲' });
  await createRecord(page, '资产分类', { 分类名: '降权前乙' });
  const adminContext = await browser.newContext({ baseURL });
  const admin = await adminContext.newPage();
  await login(admin, fixture.accounts.admin);
  await enterWorkbench(admin);
  const stack = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  const [membership] = await rows<{ generation: number }>(
    admin,
    stack,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${fixture.accounts.editor.id}&select=generation`
  );
  await act(admin, fixture.workbench, {
    type: 'member',
    userId: fixture.accounts.editor.id,
    permissions: ['read'],
    active: true,
    expectedGeneration: membership!.generation
  });
  await adminContext.close();
  await openMyChanges(page);
  await expect(async () => {
    expect(await describedReason(page, action(page))).toContain('没有编辑权');
  }).toPass({ timeout: 30_000 });
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(pushableBadge(page)).toHaveText('2');
  await expect(page$(page).getByTestId('my-changes-readonly')).toContainText('恢复编辑权后可以推送');
  await expect(page$(page).getByTestId('my-changes-discard')).toBeEnabled();
  await action(page).focus();
  await expect(action(page)).toBeFocused();
});

test('左列表右详情：点修改那一行，右侧列出两个字段的标签与改前→改后，页面不跳转、这一行标为选中；点删除那一行，详情列出删除前的值、显示名不是链接（AC#11）', async ({
  page
}) => {
  await editorOnBranch(page, '看详情');
  await threeChanges(page);
  await openMyChanges(page);
  const address = page.url();
  const updated = page$(page).locator('[data-testid="my-changes-row"][data-operation="update"]');
  await updated.click();
  await expect(updated).toHaveAttribute('aria-selected', 'true');
  expect(page.url()).toBe(address);
  const fields = detail(page).getByTestId('my-changes-field');
  await expect(fields).toHaveCount(2);
  await expect(detail(page).locator('[data-testid="my-changes-field"][data-field="name"]')).toContainText('办公');
  await expect(detail(page).locator('[data-testid="my-changes-field"][data-field="name"]')).toContainText('办公设备');
  await expect(detail(page).locator('[data-testid="my-changes-field"][data-field="description"]')).toContainText(
    '常用'
  );
  await expect(detail(page)).not.toContainText('updatedAt');
  const deleted = page$(page).locator('[data-testid="my-changes-row"][data-operation="delete"]');
  await deleted.click();
  await expect(deleted).toHaveAttribute('aria-selected', 'true');
  await expect(updated).toHaveAttribute('aria-selected', 'false');
  await expect(detail(page)).toContainText('旧分类');
  await expect(detail(page).getByTestId('my-changes-open')).toHaveCount(0);
});

test('详情里的记录显示名是链接：新增与修改的那两行各点一次，进入该记录所在的实体页并只筛出这一条，筛选可以清除；回到「我的修改」清单不变（AC#12）', async ({
  page
}) => {
  await editorOnBranch(page, '跳到记录');
  // 分类表里有 3 条：起点推送的两条（其中一条随后改名）与新增的一条，筛选前后看得出差别
  await createRecord(page, '资产分类', { 分类名: '办公' });
  await createRecord(page, '资产分类', { 分类名: '保留' });
  await pushBranch(page);
  // 推送成功不弹结果提示（照 GitHub Desktop 静默），不会盖住实体页工具栏上的「清除筛选」
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  await createRecord(page, '资产分类', { 分类名: '新类别' });
  await editRecord(page, '资产分类', ['name', '办公'], { 分类名: ['办公', '办公设备'] });
  for (const [operation, name] of [
    ['insert', '新类别'],
    ['update', '办公设备']
  ] as const) {
    await openMyChanges(page);
    await page$(page).locator(`[data-testid="my-changes-row"][data-operation="${operation}"]`).click();
    await detail(page).getByTestId('my-changes-open').click();
    await expect(page).toHaveURL(/\/entities\/assets\/AssetCategory\?filter=/);
    await expect(editor(page).locator('canvas').first()).toBeVisible();
    await expect
      .poll(async () => ((await listRecords(page, ['name'])) ?? []).map(record => record['name']))
      .toEqual([name]);
    const clear = editor(page).getByTestId('clear-filter');
    await expect(clear).toBeVisible();
    await clear.click();
    await expect.poll(async () => ((await listRecords(page, ['name'])) ?? []).length).toBe(3);
  }
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(2);
});

test('另一个标签页再保存 1 条：两个标签页可以同时编辑时本页不刷新即为 4 行、↑4，侧栏徽标随之变化（AC#13）', async ({
  page
}) => {
  await editorOnBranch(page, '两个标签页');
  await threeChanges(page);
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(3);
  const tab = await secondTab(page, '/');
  await enterWorkbench(tab);
  await createRecord(tab, '资产分类', { 分类名: '另一页存的' });
  await expect(rowsOf(page)).toHaveCount(4, { timeout: 30_000 });
  await expect(pushableBadge(page)).toHaveText('4');
  await expect(navCount(page)).toHaveText('4');
  await tab.close();
});

test('实体页的表单里有未保存的输入：点侧栏「我的修改」被拦下、焦点回到表单，不进入、2 条修改与输入都不变；放弃输入后进入，清单仍是 2 行（AC#14）', async ({
  page
}) => {
  await editorOnBranch(page, '未保存时进入');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await entityTab(page, '资产分类');
  await addButton(page).click();
  await fillField(page, '分类名', '还没保存');
  const here = page.url();
  // 对话框是模态的：鼠标点不到侧栏，这里直接派发点击
  await navLink(page).dispatchEvent('click');
  await expect(page.getByText('先在编辑界面里保存或取消未保存的输入', { exact: true }).first()).toBeVisible();
  expect(page.url()).toBe(here);
  expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open], [role="dialog"]'))).toBe(true);
  await expect(page.getByTestId('my-changes-discard-dialog')).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveText('2');
  await page.getByRole('button', { name: t('取消'), exact: true }).click();
  await openMyChanges(page);
  await expect(rowsOf(page)).toHaveCount(2);
});

test('放弃时同一条记录在未完成上传的版本与工作树里各有修改：确认框列出 2 条并写明记录甲另有修改、放弃后仍计入待推送；确认后 ↑ 从 2 变为 1，记录甲仍在清单里、详情只剩版本里的那个字段（AC#15）', async ({
  page
}) => {
  await editorOnBranch(page, '同一条记录');
  await createRecord(page, '资产分类', { 分类名: '记录甲' });
  await pushBranch(page);
  // 版本里改记录甲的字段 A（分类名），上传前断网
  await editRecord(page, '资产分类', ['name', '记录甲'], { 分类名: ['记录甲', '记录甲改名'] });
  const release = await dropNextUpload(page);
  await expect(await pushRound(page, '改名的版本')).toHaveAttribute('data-kind', 'failure');
  await release();
  // 工作树里再改记录甲的字段 B（说明），另有 1 条只在工作树里的修改
  await editRecord(page, '资产分类', ['name', '记录甲改名'], { 说明: ['', '工作树里的说明'] });
  await createRecord(page, '资产分类', { 分类名: '只在工作树' });
  await expect(pushableBadge(page)).toHaveText('2');
  await openMyChanges(page);
  await page$(page).getByTestId('my-changes-discard').click();
  const dialog = page.getByTestId('my-changes-discard-dialog');
  await expect(dialog.getByTestId('my-changes-discard-row')).toHaveCount(2);
  await expect(dialog.getByTestId('my-changes-discard-row').filter({ hasText: '记录甲改名' })).toContainText(
    '在上次未完成上传的版本里另有修改，放弃后仍计入待推送'
  );
  await dialog.getByTestId('my-changes-discard-confirm').click();
  await expect(pushableBadge(page)).toHaveText('1');
  await expect(rowsOf(page)).toHaveCount(1);
  await rowsOf(page).first().click();
  await expect(detail(page).getByTestId('my-changes-field')).toHaveCount(1);
  await expect(detail(page).locator('[data-testid="my-changes-field"][data-field="name"]')).toContainText('记录甲改名');
});

test('窄屏（外壳的移动端判定）：列表与详情上下切换，点一行进入详情，返回列表后焦点回到那一行；只用键盘能到达页签、说明框与按钮；没有横向滚动；顶栏同步按钮是紧凑形态（AC#16）', async ({
  page
}) => {
  await editorOnBranch(page, '窄屏');
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await openMyChanges(page);
  // 窄屏下侧栏收进抽屉：先在宽屏打开页面，再收窄到外壳的移动端判定
  await page.setViewportSize({ width: 760, height: 900 });
  await expect(detail(page)).toHaveCount(0);
  await rowsOf(page).nth(1).click();
  await expect(page$(page).getByTestId('my-changes-list')).toHaveCount(0);
  await expect(detail(page)).toBeVisible();
  const back = page$(page).getByTestId('my-changes-back');
  await expect(back).toBeFocused();
  await back.click();
  await expect(rowsOf(page).nth(1)).toBeFocused();
  // 只用键盘：回车打开详情、回车返回；左栏顺序——页签、筛选栏（筛选框、它右边的「放弃修改」、窄屏只有一栏所以也在这里的「隐藏相同项」，
  // 最后是树形 / 列表切换，AC#18、AC#19）、列表，再到推送框的说明与按钮；没有导出修改清单的下载按钮（2026-12-10 用户拍板）
  await page.keyboard.press('Enter');
  await expect(page$(page).getByTestId('my-changes-back')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rowsOf(page).nth(1)).toBeFocused();
  for (const testid of ['my-changes-view-mode', 'my-changes-hide-same', 'my-changes-discard', 'my-changes-filter']) {
    await page.keyboard.press('Shift+Tab');
    await expect(page$(page).getByTestId(testid)).toBeFocused();
  }
  await page.keyboard.press('Shift+Tab');
  await expect(tabOf(page, 'changes')).toBeFocused();
  for (const testid of ['my-changes-filter', 'my-changes-discard', 'my-changes-hide-same', 'my-changes-view-mode']) {
    await page.keyboard.press('Tab');
    await expect(page$(page).getByTestId(testid)).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(rowsOf(page).nth(1)).toBeFocused();
  for (const testid of ['my-changes-message', 'my-changes-action']) {
    await page.keyboard.press('Tab');
    await expect(page$(page).getByTestId(testid)).toBeFocused();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(syncAction(page)).not.toContainText('推送');
  await expect(syncGroup(page).getByRole('button', { name: /合并到主干/ })).toHaveCount(0);
});

test('页底推送不弹确认条：写明推送到哪条分支与谁能看到，说明改为「调整报价」后推送，3 条修改存成 1 个版本，结果提示与顶栏推送相同、轮次加一；之后修改页签是空态，侧栏与顶栏的 ↑ 归零，页底推送停用并写明没有可推送的修改（AC#17）', async ({
  page
}) => {
  const fixture = await editorOnBranch(page, '页底推送');
  await threeChanges(page);
  const before = await branchVersionCount(page, fixture, '页底推送');
  await openMyChanges(page);
  await fillSettled(page$(page).getByTestId('my-changes-message'), '调整报价');
  const start = await round(page);
  // 页底推送直接推送，不再弹推送弹窗
  await action(page).click();
  await expect(pushDialog(page)).toHaveCount(0);
  await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(start + 1), { timeout: 30_000 });
  // 与顶栏推送相同：成功不弹结果提示（照 GitHub Desktop 静默，`showsSyncRoundResult()`），看同步组记下的这一轮结果
  await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
  await expect(page.getByTestId('sync-result')).toHaveCount(0);
  expect((await branchVersionCount(page, fixture, '页底推送')) - before).toBe(1);
  const keys = { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey };
  const head = (await state(page, keys, fixture.workbench)).tasks.find(task => task.name === '页底推送')!.head;
  const [version] = await rows<{ message: string }>(
    page,
    keys,
    `admin_commits?${scope(fixture.workbench)}&id=eq.${head}&select=message`
  );
  expect(version!.message).toBe('调整报价');
  await expect(rowsOf(page)).toHaveCount(0);
  await expect(page$(page).getByTestId('my-changes-empty')).toBeVisible();
  await expect(navCount(page)).toHaveCount(0);
  await expect(pushableBadge(page)).toHaveCount(0);
  await expect(action(page)).toHaveAttribute('aria-disabled', 'true');
  expect(await describedReason(page, action(page))).toBe('没有可推送的修改。保存修改后可推送');
});

/**
 * AC#18、AC#19 的现场：起点推送「办公」「保留」两条分类；之后新增 1 条资产与 1 条分类，再把「保留」改了又改回来——业务字段没有差异，
 * 只剩更新时间在变（平台不做值级归零，它仍占一行）。3 行、2 个实体，其中 1 行是相同项。
 */
async function changesWithSame(page: Page) {
  await createRecord(page, '资产分类', { 分类名: '办公' });
  await createRecord(page, '资产分类', { 分类名: '保留' });
  await pushBranch(page);
  await createRecord(page, '资产', { 名称: '笔记本' }, { 分类: '办公' });
  await createRecord(page, '资产分类', { 分类名: '新类别' });
  await editRecord(page, '资产分类', ['name', '保留'], { 分类名: ['保留', '保留改'] });
  await editRecord(page, '资产分类', ['name', '保留改'], { 分类名: ['保留改', '保留'] });
  await expect(pushableBadge(page)).toHaveText('3');
}

test('修改清单的树形与列表、隐藏相同项（AC#18、AC#19）：默认按实体分文件夹，点文件夹或用方向键折叠、展开与走动；切到列表后一行一条并带实体名；改了又改回的记录是相同项，隐藏后侧栏与顶栏的条数不变、清单底下写明收起了几项；新建的记录只列有数据的字段；两个选择记在本机，刷新后仍在', async ({
  page
}) => {
  await editorOnBranch(page, '树与列表');
  await changesWithSame(page);
  await openMyChanges(page);
  const list = page$(page).getByTestId('my-changes-list');
  const folders = page$(page).getByTestId('my-changes-folder');
  const viewMode = page$(page).getByTestId('my-changes-view-mode');
  const hideSame = page$(page).getByTestId('my-changes-hide-same');
  const note = page$(page).getByTestId('my-changes-hidden-note');
  // 树形（默认）：每个实体一个文件夹，写这个实体全部的条数；侧栏入口与顶栏都是 3；清单上面没有「N 项修改」一行
  await expect(list).toHaveAttribute('role', 'tree');
  await expect(viewMode).toHaveAttribute('data-mode', 'tree');
  await expect(folders).toHaveText(['资产（1）', '分类（2）']);
  await expect(rowsOf(page)).toHaveCount(3);
  await expect(page$(page).getByTestId('my-changes-count')).toHaveCount(0);
  await expect(navCount(page)).toHaveText('3');
  await expect(pushableBadge(page)).toHaveText('3');
  // 点文件夹收起它下面的记录，再点展开；别处的条数不变
  const assets = folders.filter({ hasText: /^资产（/ });
  await assets.click();
  await expect(assets).toHaveAttribute('aria-expanded', 'false');
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(pushableBadge(page)).toHaveText('3');
  await assets.click();
  await expect(assets).toHaveAttribute('aria-expanded', 'true');
  await expect(rowsOf(page)).toHaveCount(3);
  // 键盘：光标在文件夹上，← 收起、→ 展开，再 → 走到它的第一条记录并选中，← 回到文件夹
  await expect(assets).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(assets).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(assets).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowRight');
  const laptop = rowsOf(page).filter({ hasText: '笔记本' });
  await expect(laptop).toBeFocused();
  await expect(laptop).toHaveAttribute('aria-selected', 'true');
  await expect(detail(page)).toContainText('笔记本');
  await page.keyboard.press('ArrowLeft');
  await expect(assets).toBeFocused();
  // 列表：一行一条，行上带实体名，没有文件夹；条数不变
  await viewMode.click();
  await expect(list).toHaveAttribute('role', 'listbox');
  await expect(viewMode).toHaveAttribute('data-mode', 'list');
  await expect(folders).toHaveCount(0);
  await expect(rowsOf(page)).toHaveCount(3);
  await expect(rowsOf(page).filter({ hasText: '笔记本' })).toContainText('资产');
  await expect(rowsOf(page).filter({ hasText: '新类别' })).toContainText('分类');
  await expect(pushableBadge(page)).toHaveText('3');
  // 新建的记录只列有数据的字段（2026-12-11）：「新类别」只填了名称，其余两边都是「—」的字段不列
  await rowsOf(page).filter({ hasText: '新类别' }).click();
  await expect(detail(page).getByTestId('my-changes-field')).toHaveCount(1);
  await expect(detail(page).locator('[data-testid="my-changes-field"][data-field="name"]')).toContainText('新类别');
  // 隐藏相同项（开关在右栏顶部）：「保留」改了又改回，详情写没有字段差异；隐藏后清单少一行并写明收起了几项，别处的条数不变
  const same = rowsOf(page).filter({ hasText: '保留' });
  await same.click();
  await expect(detail(page)).toContainText('没有字段差异');
  await expect(detail(page).getByTestId('my-changes-hide-same')).toBeVisible();
  // 开关（role="switch"）：开着隐藏、关着不隐藏
  await expect(hideSame).toHaveAttribute('role', 'switch');
  await expect(hideSame).not.toBeChecked();
  await expect(note).toHaveCount(0);
  await hideSame.check();
  await expect(hideSame).toBeChecked();
  await expect(rowsOf(page)).toHaveCount(2);
  await expect(same).toHaveCount(0);
  await expect(note).toHaveText('已隐藏 1 项相同的修改');
  await expect(navCount(page)).toHaveText('3');
  await expect(pushableBadge(page)).toHaveText('3');
  // 两个选择记在本机：刷新之后仍是列表、仍隐藏着相同项；再各点一次回到默认
  await page.reload();
  await enterWorkbench(page);
  await openMyChanges(page);
  await expect(viewMode).toHaveAttribute('data-mode', 'list');
  await expect(hideSame).toBeChecked();
  await expect(rowsOf(page)).toHaveCount(2);
  await hideSame.uncheck();
  await expect(rowsOf(page)).toHaveCount(3);
  await expect(note).toHaveCount(0);
  await viewMode.click();
  await expect(folders).toHaveCount(2);
});

test('修改清单很长时虚拟滚动（AC#20）：清单撑出全部行的高度而文档里只有视口附近的行；滚到底最后一条才进入文档，选中的那行滚出视口仍在文档里；End 走到最后一条并选中、Home 回到文件夹；收起文件夹后只剩一行的高度；列表视图同样', async ({
  page
}) => {
  // 用例把视口之外多渲染的行数调到 1（生产是 6），再把左栏的列表区限成 128px 高（外壳在矮窗口下有最小高度，窗口高度压不出这么矮的列表区）：
  // 8 条修改就能看到窗口
  await page.addInitScript(key => {
    Object.assign(globalThis, { [key]: { 'my-changes-overscan': 1 } });
  }, testPointsKey);
  await editorOnBranch(page, '虚拟滚动');
  for (let index = 1; index <= 8; index++) await createRecord(page, '资产分类', { 分类名: `分类${index}` });
  await expect(pushableBadge(page)).toHaveText('8');
  await page.addStyleTag({ content: '[data-testid="my-changes-sidebar-list"] { max-height: 128px; }' });
  await openMyChanges(page);
  const list = page$(page).getByTestId('my-changes-list');
  const scroller = page$(page).getByTestId('my-changes-sidebar-list');
  const folder = page$(page).getByTestId('my-changes-folder');
  /** 第 `position` 条记录（树形里是它在文件夹下的位置，行的下标与它相同）。 */
  const at = (position: number) => page$(page).locator(`[data-testid="my-changes-row"][aria-posinset="${position}"]`);
  const scrollTo = (top: 'top' | 'bottom') =>
    scroller.evaluate((node, to) => {
      node.scrollTop = to === 'top' ? 0 : node.scrollHeight;
    }, top);
  // 1 个文件夹加 8 条记录，每行 32px：清单撑出 288px 的高度，文档里只有窗口里的行
  await expect(folder).toHaveText('分类（8）');
  await expect(list).toHaveCSS('height', '288px');
  expect(await rowsOf(page).count()).toBeLessThan(8);
  await expect(at(1)).toHaveCount(1);
  await expect(at(8)).toHaveCount(0);
  // 滚到底：最后一条进入文档；中间没渲染过的不在；选中的第一条滚出视口仍在文档里、仍可 Tab 到
  await scrollTo('bottom');
  await expect(at(8)).toHaveCount(1);
  await expect(at(2)).toHaveCount(0);
  await expect(at(1)).toHaveAttribute('tabindex', '0');
  expect(await rowsOf(page).count()).toBeLessThan(8);
  // 键盘：回到顶部、从第一条按 End，走到最后一条并选中、滚进视口，右栏换成它；Home 回到文件夹
  await scrollTo('top');
  await at(1).click();
  await page.keyboard.press('End');
  await expect(at(8)).toBeFocused();
  await expect(at(8)).toHaveAttribute('aria-selected', 'true');
  await expect(at(8)).toHaveAttribute('aria-setsize', '8');
  await expect(detail(page)).toContainText((await at(8).locator('span').first().textContent())!);
  await page.keyboard.press('Home');
  await expect(folder).toBeFocused();
  await expect(at(1)).toHaveCount(1);
  // 收起文件夹：清单只剩文件夹一行的高度；再展开恢复
  await folder.click();
  await expect(rowsOf(page)).toHaveCount(0);
  await expect(list).toHaveCSS('height', '32px');
  await folder.click();
  await expect(list).toHaveCSS('height', '288px');
  // 列表视图同样：8 行共 256px，只渲染窗口里的行
  await page$(page).getByTestId('my-changes-view-mode').click();
  await expect(list).toHaveCSS('height', '256px');
  await expect.poll(() => rowsOf(page).count()).toBeLessThan(8);
  await scrollTo('bottom');
  await expect(rowsOf(page).last()).toHaveAttribute('aria-posinset', '8');
});

test('修改页签右栏的「查看这个版本的完整数据」（2026-12-11 用户要求，与历史页签同一份呈现）：按下后右栏是云端基线叠上未推送的修改的整份数据（只读）；再点回字段差异；选中另一条记录也回到字段差异', async ({
  page
}) => {
  await editorOnBranch(page, '完整数据');
  await createRecord(page, '资产分类', { 分类名: '完整甲' });
  await createRecord(page, '资产分类', { 分类名: '完整乙' });
  await openMyChanges(page);
  const toggle = detail(page).getByTestId('my-changes-full-data');
  const full = detail(page).getByTestId('my-changes-full');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).toHaveText(t('查看这个版本的完整数据'));
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toHaveText(t('查看改动的记录'));
  await expect(full).toContainText('完整甲');
  await expect(full).toContainText('完整乙');
  await expect(full.locator('input, textarea, select')).toHaveCount(0);
  // 再点回选中记录的字段差异
  await toggle.click();
  await expect(full).toHaveCount(0);
  await expect(detail(page).getByTestId('my-changes-field').first()).toBeVisible();
  // 选中另一条记录也回到字段差异
  await toggle.click();
  await expect(full).toBeVisible();
  await rowsOf(page).nth(1).click();
  await expect(full).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('历史页签用路径（2026-12-11 用户要求）：点「历史」页签地址是 /my-changes/history、点回「修改」是 /my-changes；外壳页签栏里两者是同一个「我的修改」页签，点它回到最近访问的那个页签；刷新后仍在历史页签', async ({
  page
}) => {
  await editorOnBranch(page, '页签用路径');
  await createRecord(page, '资产分类', { 分类名: '路径甲' });
  await openMyChanges(page);
  const mine = page.getByTestId('admin-tab').filter({ hasText: t('我的修改') });
  await expect(mine).toHaveCount(1);
  await tabOf(page, 'history').click();
  await expect(page).toHaveURL(/\/my-changes\/history$/);
  await expect(tabOf(page, 'history')).toHaveAttribute('aria-selected', 'true');
  await expect(page$(page)).toHaveAttribute('data-tab', 'history');
  await expect(mine).toHaveCount(1);
  await tabOf(page, 'changes').click();
  await expect(page).toHaveURL(/\/my-changes$/);
  await expect(mine).toHaveCount(1);
  // 回到历史页签、离开再点页签栏里的「我的修改」：回到最近访问的历史页签
  await tabOf(page, 'history').click();
  await expect(page).toHaveURL(/\/my-changes\/history$/);
  await page.getByTestId('space-dashboard').first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await mine.click();
  await expect(page).toHaveURL(/\/my-changes\/history$/);
  await expect(page$(page)).toHaveAttribute('data-tab', 'history');
  // 刷新：地址里的路径决定页签
  await page.reload();
  await enterWorkbench(page);
  await expect(page).toHaveURL(/\/my-changes\/history$/);
  await expect(page$(page)).toHaveAttribute('data-tab', 'history');
});
