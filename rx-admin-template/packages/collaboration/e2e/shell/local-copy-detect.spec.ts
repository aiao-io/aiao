import { computeCommitExchangeRecordFingerprint } from '@aiao/rx-plugin-working-tree/exchange';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { localCopyItem } from '../../src/client/local-copy-item.js';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  bilingual,
  blocked,
  branchChip,
  branchMenuNames,
  checkUpdates,
  clickDisabled,
  createRecord,
  createTask,
  editRecord,
  editor,
  enterWorkbench,
  expectList,
  firstOpenOnNewDevice,
  freshOtp,
  gate,
  login,
  mainVersion,
  mergeToMain,
  mirrorWrite,
  openBranch,
  openView,
  pullBranch,
  pushBranch,
  pushDialog,
  pushRound,
  runSyncCheck,
  startPull,
  syncAction,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 本机副本自检（ADMIN-US-236 步骤一）的浏览器用例：拉取时发现主干镜像上有本机修改（误写）与「搬到新分支」（AC#1、AC#2），三种需要
 * 重新载入的情形的检测与停用原因（AC#3），以及读不出的分支停在导出一步（AC#7）。按 D-30 只在 React（`react`、`react-en`）上验收。
 *
 * 注入：误写在拉取停在落地注入点（`pull-landing`）时经 `write-mirror` 注入点写进主干镜像两条（拉取落地不切到镜像，US-332；同 ADMIN-US-250
 * AC#7）；导入时改前值
 * 对不上经改写下发响应（把修改单元的改前值换成本机没有的值、按改过的内容重算指纹，平台据实以 `precondition_mismatch` 拒绝）；本机主干与
 * 云端主干对不上经把本机记下的主干头换成云端没有的版本；版本记录损坏经 `commit-graph` 注入点（切入、存版本、放弃与导出时抛平台的
 * `commit_graph_corrupted`，浏览器里没有别的办法弄坏版本图）。
 */

const myChanges = (page: Page) => page.getByTestId('my-changes');
const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const localCopyEntry = (page: Page, subkind: 'mirror' | 'reload') =>
  myChanges(page).locator(`[data-testid="attention-item"][data-kind="local-copy"][data-subkind="${subkind}"]`);
const repair = (page: Page) => page.getByTestId('repair-dialog');

/** 在页面加载之前挂上 `pull-landing`（放行用 `__releasePullLanding()`）与 `commit-graph`：后者把本机记录里名为 `e2e-corrupt-branch` 的分支当作版本记录损坏。 */
async function installPoints(page: Page) {
  await page.addInitScript(key => {
    const corruptBranchId = () => {
      const name = localStorage.getItem('e2e-corrupt-branch');
      if (!name) return null;
      for (let index = 0; index < localStorage.length; index++) {
        const storageKey = localStorage.key(index)!;
        if (!storageKey.startsWith('admin-collaboration-branch-v1:')) continue;
        const entry = JSON.parse(localStorage.getItem(storageKey)!) as { name: string; branchId: string };
        if (entry.name === name) return entry.branchId;
      }
      return null;
    };
    Object.assign(globalThis, {
      [key]: {
        'pull-landing': () =>
          new Promise<void>(resolve => {
            if (localStorage.getItem('e2e-hold-pull') !== '1') return resolve();
            document.documentElement.dataset['testPoint'] = 'pull-landing';
            Object.assign(globalThis, { __releasePullLanding: resolve });
          }),
        'commit-graph': (detail: { operation: string; branchId: string }) => {
          const broken = corruptBranchId();
          if (broken && detail.branchId === broken)
            throw Object.assign(new Error('commit graph corrupted'), {
              code: 'commit_graph_corrupted',
              branchId: broken,
              commitId: null
            });
        }
      }
    });
  }, testPointsKey);
}

/** 下一次拉取在落地处停住（`startPull` 等它）。 */
const holdNextPull = (page: Page) => page.evaluate(() => localStorage.setItem('e2e-hold-pull', '1'));
/** 放行停住的拉取，之后的拉取不再停。 */
const releasePull = (page: Page) =>
  page.evaluate(() => {
    localStorage.removeItem('e2e-hold-pull');
    (Reflect.get(globalThis, '__releasePullLanding') as () => void)();
  });
/** 把名为 `name` 的分支当作版本记录损坏（null 时恢复）。 */
const corruptBranch = (page: Page, name: string | null) =>
  page.evaluate(name => {
    if (name) localStorage.setItem('e2e-corrupt-branch', name);
    else localStorage.removeItem('e2e-corrupt-branch');
  }, name);

/** 这一页的需要处理存储里「本机副本需要修复」条目的子类。 */
const storedLocalCopy = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter(key => key.startsWith('admin-collaboration-attention-v1:') && key.includes(':local-copy:'))
      .map(key => key.slice(key.lastIndexOf(':') + 1))
  );

/** 记下发往下发接口（首次载入与拉取读版本）的请求数。 */
function countDownloads(context: BrowserContext): () => number {
  let count = 0;
  context.on('request', request => {
    if (request.url().includes('/rest/v1/rpc/admin_commit_exchange')) count += 1;
  });
  return () => count;
}

/** 发往命令入口的写请求（POST …/commands）。 */
function commandRequests(context: BrowserContext): string[] {
  const sent: string[] = [];
  context.on('request', request => {
    if (request.method() === 'POST' && /\/collaboration-api\/workspaces\/[^/]+\/[^/]+\/commands$/.test(request.url()))
      sent.push(request.url());
  });
  return sent;
}

/** 本机记下的主干头（`admin-collaboration-main-head-v1:` 键）。 */
const localMainHead = (page: Page) =>
  page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith('admin-collaboration-main-head-v1:'));
    return key ? localStorage.getItem(key) : null;
  });

/** 编辑者进入工作台（主干保护：无需审核），建分支「调价」；`edit` 为 true 时上面有一条未推送的修改。 */
async function editorOnPricing(page: Page, edit: boolean) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  if (edit) await createRecord(page, '资产分类', { 分类名: '调价上的修改' });
  return fixture;
}

/** 拉取停在落地注入点时往主干镜像上写进两条修改（库回到「调价」），之后放行：拉取在导入之前发现误写，停到镜像上、登记误写。 */
async function misplacedWrites(page: Page, browser: Browser, baseURL: string | undefined, fixture: RoleFixture) {
  await mainVersion(browser, baseURL, fixture, '主干的新分类');
  await holdNextPull(page);
  await startPull(page);
  expect(await mirrorWrite(page, ['误写甲', '误写乙'], false)).toHaveLength(2);
}

/** 遮罩列出的记录显示名（顺序不限）。 */
async function expectGateRecords(page: Page, names: readonly string[]) {
  await expect
    .poll(async () => (await gate(page).getByTestId('mirror-gate-record').allTextContents()).sort())
    .toEqual([...names].sort());
}

/** 遮罩上「搬到新分支」并确认：确认里写明搬 2 条、新分支名含「找回」；交回新分支的名称。 */
async function moveToNewBranch(page: Page): Promise<string> {
  await gate(page).getByTestId('mirror-gate-move').click();
  return acceptMove(page);
}

/** 遮罩上「搬到新分支」的确认这一步：核对新分支名（「找回」加日期时间）后确认，等遮罩撤掉；交回新分支的名称。 */
async function acceptMove(page: Page): Promise<string> {
  const confirm = gate(page).getByTestId('mirror-move-confirm');
  await expect(confirm).toContainText(t('找回 {v0}', { v0: '' }).trim());
  const name = (await confirm.locator('[data-user-content]').first().innerText()).trim();
  expect(name).toMatch(new RegExp(`^${t('找回 {v0}', { v0: '' }).trim()} .*\\d`));
  await gate(page).getByTestId('mirror-move-accept').click();
  await expect(gate(page)).toHaveCount(0, { timeout: 30_000 });
  return name;
}

test(
  '拉取时主干镜像上有 2 条本机修改：不导入、实体页被遮罩盖住，写明 2 条修改存到了不该存的位置、修改没有丢并列出显示名，不带错误码；出路只有「搬到新分支」（本机数据已下线、没有「离开此空间」）；需要处理多出「本机副本需要修复」，拉取停用并读出原因；搬到新分支后 2 条成为「找回」分支上的未推送修改、取值相同，位置回到「调价」，条目消失，再拉取成功，搬动不下载（AC#1、AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await installPoints(page);
    const fixture = await editorOnPricing(page, false);
    const downloads = countDownloads(page.context());
    const commands = commandRequests(page.context());
    await misplacedWrites(page, browser, baseURL, fixture);
    const mainBefore = await localMainHead(page);
    const commandsBefore = commands.length;
    await releasePull(page);
    await expect(gate(page)).toHaveAttribute('data-reason', 'mirror-dirty', { timeout: 30_000 });
    // 这一轮拉取结束（不导入，交回失败）之后再看遮罩与停用原因
    await expect(page.getByTestId('sync-result')).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
    await expect(gate(page)).toContainText(t('本机副本需要修复，修改没有丢'));
    await expect(gate(page)).toContainText(t('有 {v0} 条修改存到了不该存的位置', { v0: 2 }));
    await expectGateRecords(page, ['误写甲', '误写乙']);
    await expect(gate(page)).not.toContainText('mirror-write');
    await expect(gate(page)).not.toContainText('dirty_working_tree');
    await expect(gate(page).getByTestId('mirror-gate-move')).toHaveCount(1);
    await expect(gate(page).locator('[data-action="local-data"]')).toHaveCount(0);
    await expect(gate(page).locator('[data-action="leave"]')).toHaveCount(0);
    // 不导入任何版本：本机记下的主干头不变；云端没有变化：没有发出任何命令
    expect(await localMainHead(page)).toBe(mainBefore);
    expect(commands).toHaveLength(commandsBefore);
    await blocked(syncAction(page));
    // 需要处理里登记了误写条目；拉取停用并读出原因
    expect(await storedLocalCopy(page)).toEqual(['mirror']);
    await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
    await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
    const reasonId = await syncAction(page).getAttribute('aria-describedby');
    await expect(page.locator(`[id="${reasonId}"]`)).toContainText(t('本机副本需要修复'));
    // 搬到新分支：不下载
    const sent = downloads();
    const name = await moveToNewBranch(page);
    expect(downloads()).toBe(sent);
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    expect(await storedLocalCopy(page)).toEqual([]);
    expect(await branchMenuNames(page)).toEqual(expect.arrayContaining(['调价', name]));
    await page.keyboard.press('Escape');
    // 再拉取成功：主干落地、↓N 归零（「调价」从拉取前的主干开出，它自己的数据不随主干变）
    await pullBranch(page);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
    await openBranch(page, name);
    await expect(pushableBadge(page)).toHaveText('2');
    await expectList(page, '资产分类', 'name', ['误写甲', '误写乙']);
  }
);

test('设备离线时制造同样的情形：遮罩照样起、「搬到新分支」离线也能完成，不下载；「调价」上原有的修改不变；联网后再次拉取成功（AC#2 离线的那次）', async ({
  page,
  browser,
  baseURL
}) => {
  await installPoints(page);
  const fixture = await editorOnPricing(page, true);
  await expect(pushableBadge(page)).toHaveText('1');
  const downloads = countDownloads(page.context());
  await misplacedWrites(page, browser, baseURL, fixture);
  await page.context().setOffline(true);
  const sent = downloads();
  await releasePull(page);
  await expect(gate(page)).toHaveAttribute('data-reason', 'mirror-dirty', { timeout: 30_000 });
  await expect(page.getByTestId('sync-result')).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
  await expectGateRecords(page, ['误写甲', '误写乙']);
  const name = await moveToNewBranch(page);
  expect(downloads()).toBe(sent);
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
  await expect(pushableBadge(page)).toHaveText('1');
  await expectList(page, '资产分类', 'name', ['调价上的修改']);
  expect(await storedLocalCopy(page)).toEqual([]);
  await openBranch(page, name);
  await expect(pushableBadge(page)).toHaveText('2');
  await page.context().setOffline(false);
  await openBranch(page, '调价');
  await pullBranch(page);
  await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
  await expectList(page, '资产分类', 'name', ['调价上的修改']);
});

test('同一工作台开着两个标签页甲、乙，误写把两页都拦在遮罩上：甲搬到新分支，修复期间乙一直被遮住、保存与命令被挡；完成后乙不刷新即恢复到「调价」，需要处理里不再有条目，两页都能推送与拉取；修复全程没有发出命令（AC#8 误写的那一次）', async ({
  page,
  browser,
  baseURL
}) => {
  await installPoints(page);
  const fixture = await editorOnPricing(page, true);
  await misplacedWrites(page, browser, baseURL, fixture);
  await releasePull(page);
  await expect(gate(page)).toHaveAttribute('data-reason', 'mirror-dirty', { timeout: 30_000 });
  await expect(page.getByTestId('sync-result')).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
  // 乙：同一浏览器上下文里再开一页，进入时被位置自检拦在同一张遮罩上
  const other = await page.context().newPage();
  await other.goto(page.url());
  await expect(gate(other)).toHaveAttribute('data-reason', 'mirror-dirty', firstOpenOnNewDevice);
  await expectGateRecords(other, ['误写甲', '误写乙']);
  const commands = commandRequests(page.context());
  // 修复之前与期间乙被遮住，保存与同步按钮点不到；甲搬完之前乙的遮罩不撤
  await blocked(syncAction(other));
  await blocked(editor(other).getByRole('button', { name: t('+ 新增'), exact: true }));
  await gate(page).getByTestId('mirror-gate-move').click();
  await expect(gate(other)).toHaveCount(1);
  const name = await acceptMove(page);
  await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
  expect(commands).toHaveLength(0);
  await expect(branchChip(other)).toContainText(t('分支：{v0}', { v0: '调价' }), { timeout: 30_000 });
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
  expect(await storedLocalCopy(other)).toEqual([]);
  await openView(other, '我的修改');
  await expect(localCopyEntry(other, 'mirror')).toHaveCount(0);
  // 两页都能拉取与推送：乙先拉取主干再推送「调价」，甲随后检查更新、拉取照常
  await pullBranch(other);
  await pushBranch(other);
  await pullBranch(page);
  await openBranch(page, name);
  await expect(pushableBadge(page)).toHaveText('2');
});

/** 合并者在自己的上下文里把「货架」改名为 `next` 并合并进主干。 */
async function renameOnMain(browser: Browser, baseURL: string | undefined, fixture: RoleFixture, next: string) {
  const context = await browser.newContext({ baseURL });
  const merger = await context.newPage();
  await login(merger, await freshOtp(merger.request, fixture.accounts.merger));
  await enterWorkbench(merger);
  await editRecord(merger, '资产分类', ['name', '货架'], { 分类名: ['货架', next] });
  await pushBranch(merger);
  await mergeToMain(merger);
  await context.close();
}

/** 本机副本需要修复时阻止刷新。 */
async function expectPullBlocked(page: Page) {
  const group = syncGroup(page);
  const round = await group.getAttribute('data-sync-round');
  expect(await runSyncCheck(page)).toBe(false);
  await expect(group).toHaveAttribute('data-sync-round', round!);
}

/**
 * 「我的修改」页上需要重新载入的条目：动作为重新载入，写明将保留的未推送条数与涉及的分支（「调价」）；技术详情默认折叠、只有成因码，
 * 不出现平台的英文原文。
 */
async function expectReloadItem(page: Page, unpushed: number) {
  await openView(page, '我的修改');
  const item = localCopyEntry(page, 'reload');
  await expect(item).toBeVisible();
  await expect(item.locator('[data-testid="attention-action"][data-action="reload"]')).toBeVisible();
  await expect(item).toContainText(
    t('本机副本与云端对不上，需要重新载入；将保留 {v0} 项未推送的修改，涉及分支：{v1}', { v0: unpushed, v1: '调价' })
  );
  const details = item.getByTestId('attention-details');
  await expect(details).not.toHaveAttribute('open', /.*/);
  // 只有成因码（如 commit_graph_corrupted），没有平台的英文消息
  await expect(details).not.toContainText(/commit graph corrupted|precondition mismatch|Error:/i);
  return item;
}

test('导入主干时本机的改前值与云端对不上（改写下发响应注入）：不导入，需要处理多出「本机副本需要修复」、动作为重新载入，写明保留的条数与分支；拉取停用并读出原因，当前分支的保存与推送照常（AC#3 第一种）', async ({
  page,
  browser,
  baseURL
}) => {
  await installPoints(page);
  const fixture = await roleFixture(page.request, 0, 'none');
  await mainVersion(browser, baseURL, fixture, '货架');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '调价');
  await createRecord(page, '资产分类', { 分类名: '调价上的修改' });
  await renameOnMain(browser, baseURL, fixture, '主干上的新名称');
  // 下发的修改单元把改前的名称换成本机没有的值，内容指纹按改过的内容重算：平台据实以前像不符拒绝
  await page.context().route('**/rest/v1/rpc/admin_commit_exchange', async route => {
    const response = await route.fetch();
    const body = (await response.json()) as { commits?: Record<string, unknown>[] };
    const commits = (body.commits ?? []).map(record => {
      const units = (record['units'] as Record<string, unknown>[]).map(unit =>
        unit['entity'] === 'AssetCategory' && unit['operation'] === 'update' && unit['inversePatch'] ?
          { ...unit, inversePatch: { ...(unit['inversePatch'] as object), name: '另一份数据里的名称' } }
        : unit
      );
      const changed = { ...record, units };
      return {
        ...changed,
        contentFingerprint: computeCommitExchangeRecordFingerprint(
          changed as unknown as Parameters<typeof computeCommitExchangeRecordFingerprint>[0]
        )
      };
    });
    await route.fulfill({ response, json: { ...body, commits } });
  });
  await checkUpdates(page);
  await expect(syncAction(page)).toHaveAttribute('data-action', 'pull');
  await syncAction(page).click();
  await expect(page.getByTestId('sync-result')).toHaveAttribute('data-kind', 'failure', { timeout: 30_000 });
  await page.context().unroute('**/rest/v1/rpc/admin_commit_exchange');
  expect(await storedLocalCopy(page)).toEqual(['reload']);
  await expectList(page, '资产分类', 'name', ['调价上的修改', '货架']);
  await expectReloadItem(page, 1);
  await expectPullBlocked(page);
  // 当前分支的保存与推送照常
  await createRecord(page, '资产分类', { 分类名: '之后又保存的' });
  await expect(pushableBadge(page)).toHaveText('2');
  await pushBranch(page);
});

test('本机主干与云端主干对不上（本机记下的主干头换成云端没有的版本）：需要处理多出需要重新载入的条目，拉取停用并读出原因；当前分支的推送照常（AC#3 第二种）', async ({
  page,
  browser,
  baseURL
}) => {
  await installPoints(page);
  const fixture = await editorOnPricing(page, true);
  await mainVersion(browser, baseURL, fixture, '主干前进的');
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith('admin-collaboration-main-head-v1:'));
    if (!key) throw new Error('这一页还没记下本机主干头');
    localStorage.setItem(key, crypto.randomUUID().replaceAll('-', ''));
  });
  await page.reload();
  await enterWorkbench(page);
  await expect.poll(() => storedLocalCopy(page), { timeout: 30_000 }).toEqual(['reload']);
  await expectReloadItem(page, 1);
  await expectPullBlocked(page);
  await expect(pushableBadge(page)).toHaveText('1');
  await pushBranch(page);
});

test('当前分支的版本记录损坏（commit-graph 注入点）：点推送不存成新版本、不上传；需要处理多出需要重新载入的条目，这条分支的推送与拉取都停用并读出原因（AC#3 第三种）', async ({
  page
}) => {
  await installPoints(page);
  await editorOnPricing(page, true);
  await expect(pushableBadge(page)).toHaveText('1');
  let uploads = 0;
  page.context().on('request', request => {
    if (request.method() === 'POST' && /\/collaboration-api\/workspaces\/[^/]+\/[^/]+\/commands$/.test(request.url()))
      uploads += 1;
  });
  await corruptBranch(page, '调价');
  // 经推送弹窗推送：存版本时版本记录损坏，这一轮失败（失败的提示在顶栏）
  await expect(await pushRound(page)).toHaveAttribute('data-kind', 'failure');
  expect(uploads).toBe(0);
  await expect.poll(() => storedLocalCopy(page)).toEqual(['reload']);
  await expectReloadItem(page, 1);
  await expect(syncAction(page)).toHaveAttribute('aria-disabled', 'true');
  const reasonId = await syncAction(page).getAttribute('aria-describedby');
  await expect(page.locator(`[id="${reasonId}"]`)).toContainText(t('本机副本需要修复'));
  await expectPullBlocked(page);
  await clickDisabled(syncAction(page));
  await expect(pushDialog(page)).toHaveCount(0);
  expect(uploads).toBe(0);
});

test('一条不是当前分支的分支版本记录损坏（commit-graph 注入点）：重新载入停在导出一步，写明读不出的分支名与修改将无法保留，本机副本没有被移除；取消零变化；逐一确认放弃之后才继续，其余分支照常放回（AC#7）', async ({
  page
}) => {
  await installPoints(page);
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '甲');
  await createRecord(page, '资产分类', { 分类名: '甲一' });
  await createRecord(page, '资产分类', { 分类名: '甲二' });
  await createTask(page, '乙');
  await createRecord(page, '资产分类', { 分类名: '乙一' });
  await openBranch(page, '甲');
  await expect(pushableBadge(page)).toHaveText('2');
  // 需要重新载入的条目（与 local-copy-reload.spec.ts 同样注入：写进这一页的需要处理存储）
  const item = localCopyItem({
    subkind: 'reload',
    unfinished: false,
    cause: 'precondition_mismatch',
    at: Date.now(),
    unpushed: 3,
    branches: ['甲', '乙'],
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
  await corruptBranch(page, '乙');
  await page.reload();
  await enterWorkbench(page);
  await openView(page, '我的修改');
  const action = localCopyEntry(page, 'reload').locator('[data-testid="attention-action"][data-action="reload"]');
  await action.click();
  const unreadable = repair(page).getByTestId('repair-unreadable-confirm');
  await expect(unreadable).toHaveCount(1, { timeout: 30_000 });
  await expect(repair(page)).toContainText(t('读不出分支「{v0}」上未推送的修改，这些修改将无法保留', { v0: '乙' }));
  await expect(repair(page).getByTestId('repair-start')).toHaveCount(0);
  // 取消：零变化
  await repair(page).getByTestId('repair-cancel').click();
  await expect(repair(page)).toHaveCount(0);
  await expect(localCopyEntry(page, 'reload')).toBeVisible();
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '甲' }));
  await expect(pushableBadge(page)).toHaveText('2');
  // 逐一确认放弃之后才继续
  await action.click();
  await repair(page).getByTestId('repair-unreadable-confirm').click();
  await expect(repair(page).getByTestId('repair-confirm-kept')).toHaveAttribute('data-records', '2', {
    timeout: 30_000
  });
  await repair(page).getByTestId('repair-start').click();
  await expect(repair(page).getByTestId('repair-done')).toBeVisible({ timeout: 60_000 });
  await expect(repair(page).locator('[data-testid="repair-check-row"][data-state="restored"]')).toHaveCount(2);
  await repair(page).getByTestId('repair-close').click();
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '甲' }), firstOpenOnNewDevice);
  await expect(pushableBadge(page)).toHaveText('2');
  expect(await branchMenuNames(page)).not.toContain('乙');
});
