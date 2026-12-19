import { expect, test, type Page } from '@playwright/test';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  bilingual,
  blocked,
  branchChip,
  branchMenuItem,
  branchMenuNames,
  checkUpdates,
  commitOf,
  countCommands,
  createPr,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  expectList,
  expectUnpushed,
  fillSettled,
  firstOpenOnNewDevice,
  gate,
  holdPullLanding,
  insertCategory,
  listRecords,
  login,
  mainVersion,
  mergedElsewhere,
  mirrorWrite,
  notice,
  oneTab,
  openBranch,
  pullBranch,
  pushRound,
  startPull,
  state,
  submitLogin,
  syncAction,
  syncGroup,
  t,
  twoTabs,
  unsavedForm
} from '../support/index.js';

/**
 * 本机一致性保护（ADMIN-US-250）的双标签页用例：同一账号在同一浏览器里开两个标签页，三个 Playwright 项目跑同一份文件（AC#15），
 * 带 `@bilingual` 的用例在英文项目里也跑一遍。多轮拉取与切换下的落点（AC#8、AC#9、AC#16）按可控时序在 `multi-tab-preconditions.spec.ts`。
 * 撤销边界（AC#10、AC#11）在 `multi-tab-undo.spec.ts`。
 */

const branchText = (name: string) => t('分支：{v0}', { v0: name });
/** 遮罩上的「另一个标签页正在拉取」：中文是「另一个标签页正在拉取，结束后自动恢复」，英文是「Another tab is running: Pull. …」。 */
const busyBy = (action: string) => t('{v0}正在{v1}，结束后自动恢复', { v0: t('另一个标签页'), v1: t(action) });
const pulling = () => busyBy('拉取');

test(
  '甲切到另一条分支、乙没有未保存的输入：乙不刷新即跟随到「补货」（列表、↑N 是「补货」的），常驻提示写明另一个标签页已切换，点「知道了」消失；乙保存的记录计入「补货」，甲不刷新即看到 ↑N 加一，「调价」不变（AC#1）',
  bilingual,
  async ({ page }) => {
    const { other } = await twoTabs(page, 'review', true);
    await openBranch(page, '补货');
    await expect(branchChip(other)).toContainText(branchText('补货'), { timeout: 20_000 });
    await expect(notice(other)).toHaveAttribute('data-kind', 'followed');
    await expect(notice(other)).toContainText(t('另一个标签页已切换到分支：{v0}', { v0: '补货' }));
    await expectList(other, '资产分类', 'name', ['补货上的修改']);
    await expectUnpushed(other, 1);
    await notice(other).getByTestId('space-notice-dismiss').click();
    await expect(notice(other)).toHaveCount(0);
    await expect(gate(other)).toHaveCount(0);
    // 乙保存一条：计入「补货」，甲没有刷新就看到
    await createRecord(other, '资产分类', { 分类名: '乙保存的' });
    await expect(branchChip(other)).toContainText(branchText('补货'));
    await expectUnpushed(other, 2);
    await expectUnpushed(page, 2);
    await expectList(page, '资产分类', 'name', ['补货上的修改', '乙保存的']);
    // 「调价」的修改与项数不变
    await openBranch(page, '调价');
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['调价上的修改']);
  }
);

test(
  '乙的表单里有未保存的输入：甲切走时乙不跟随，遮罩写明表单在哪条分支上打开、保存按钮点不到；选「切回」后乙回到原分支、输入还在，保存计入「调价」、「补货」不变，甲随之跟随（AC#2）',
  bilingual,
  async ({ page }) => {
    const { other } = await twoTabs(page);
    await entityTab(other, '资产分类');
    await unsavedForm(other, '还没保存');
    await openBranch(page, '补货');
    await expect(gate(other)).toHaveAttribute('data-reason', 'moved', { timeout: 20_000 });
    await expect(gate(other)).toContainText(
      t('这张表单是在「{v0}」上打开的，另一个标签页已切到「{v1}」', { v0: '调价', v1: '补货' })
    );
    await expect(other.getByRole('group', { name: t('分类名') }).locator('input')).toHaveValue('还没保存');
    // 鼠标与键盘都到不了保存按钮
    const save = other.getByRole('button', { name: t('保存'), exact: true });
    await blocked(save);
    await other.keyboard.press('Tab');
    await expect(save).not.toBeFocused();
    await gate(other).locator('[data-action="switch-back"]').click();
    await expect(gate(other)).toHaveCount(0);
    await expect(branchChip(other)).toContainText(branchText('调价'));
    await expect(other.getByRole('group', { name: t('分类名') }).locator('input')).toHaveValue('还没保存');
    await save.click();
    await expect(other.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
    await expectUnpushed(other, 2);
    await expectList(other, '资产分类', 'name', ['调价上的修改', '还没保存']);
    // 甲按 AC#1 跟随；「补货」不变
    await expect(branchChip(page)).toContainText(branchText('调价'), { timeout: 20_000 });
    await expect(notice(page)).toHaveAttribute('data-kind', 'followed');
    await expectList(page, '资产分类', 'name', ['调价上的修改', '还没保存']);
    await openBranch(page, '补货');
    await expectList(page, '资产分类', 'name', []);
  }
);

test(
  '乙的表单里有未保存的输入，选「放弃输入并跟随」：二次确认后表单关闭，乙显示「补货」的数据，没有任何内容被保存（AC#2）',
  bilingual,
  async ({ page }) => {
    const { other } = await twoTabs(page);
    await entityTab(other, '资产分类');
    await unsavedForm(other, '不要保存');
    await openBranch(page, '补货');
    await expect(gate(other)).toHaveAttribute('data-reason', 'moved', { timeout: 20_000 });
    // 遮罩期间保存按钮点不到
    await blocked(other.getByRole('button', { name: t('保存'), exact: true }));
    // 二次确认在遮罩里：「返回」回到两个出路，确认之后才放弃
    await gate(other).locator('[data-action="discard-follow"]').click();
    await expect(gate(other)).toContainText(
      t('放弃这张表单里未保存的输入，跟随到「{v0}」？放弃的输入不能恢复', { v0: '补货' })
    );
    await gate(other).locator('[data-action="discard-cancel"]').click();
    await expect(gate(other).locator('[data-action="switch-back"]')).toBeVisible();
    await gate(other).locator('[data-action="discard-follow"]').click();
    await gate(other).locator('[data-action="discard-confirm"]').click();
    await expect(gate(other)).toHaveCount(0);
    await expect(other.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
    await expect(branchChip(other)).toContainText(branchText('补货'), { timeout: 20_000 });
    await expectList(other, '资产分类', 'name', []);
    await openBranch(page, '调价');
    await expectList(page, '资产分类', 'name', ['调价上的修改']);
  }
);

test(
  '甲拉取落地期间（注入延长）：两页都起遮罩写明正在拉取、由谁发起，乙的同步与分支控件点不到、没有命令发出；结束后两页遮罩自动消失、计数与列表一致，乙随后保存的记录落在芯片标明的分支上（AC#3）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await holdPullLanding(page, true);
    const { other, fixture } = await twoTabs(page, 'none');
    await mainVersion(browser, baseURL, fixture, '主干的新分类');
    const commands = countCommands(page.context());
    await startPull(page);
    await expect(gate(page)).toHaveAttribute('data-reason', 'busy');
    await expect(gate(other)).toHaveAttribute('data-reason', 'busy', { timeout: 10_000 });
    await expect(gate(other)).toContainText(pulling());
    await expect(gate(other).getByTestId('space-gate-elapsed')).toBeVisible();
    const before = commands();
    await blocked(syncAction(other));
    await blocked(branchChip(other));
    expect(commands()).toBe(before);
    await page.evaluate(() => (globalThis as unknown as { __releasePullLanding: () => void }).__releasePullLanding());
    await expect(gate(page)).toHaveCount(0, { timeout: 30_000 });
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(syncGroup(other).getByTestId('sync-pullable-count')).toHaveCount(0);
    await expect(branchChip(other)).toHaveText(await branchChip(page).innerText());
    await entityTab(page, '资产分类');
    const names = ((await listRecords(page, ['name'])) ?? []).map(record => String(record['name']));
    await expectList(other, '资产分类', 'name', names);
    await createRecord(other, '资产分类', { 分类名: '落地之后乙保存的' });
    await expect(branchChip(other)).toContainText(branchText('调价'));
    await expectList(page, '资产分类', 'name', [...names, '落地之后乙保存的'].sort());
  }
);

test(
  '甲拉取落地途中被关掉（注入）：乙的遮罩自动解除，回到拉取前的分支而不是主干镜像，修改都在、↓N 写明尚未拉取的数量；再开一页同样先回到这条分支（AC#4）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await holdPullLanding(page, false);
    const { other, fixture } = await twoTabs(page, 'none');
    await mainVersion(browser, baseURL, fixture, '没拉下来的分类');
    await startPull(page);
    await expect(gate(other)).toHaveAttribute('data-reason', 'busy', { timeout: 10_000 });
    await page.close();
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(branchChip(other)).toContainText(branchText('调价'), { timeout: 30_000 });
    await expectList(other, '资产分类', 'name', ['调价上的修改']);
    await expect(syncGroup(other).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    const again = await other.context().newPage();
    await again.goto(other.url());
    await expect(branchChip(again)).toContainText(branchText('调价'), { timeout: 30_000 });
    await expectList(again, '资产分类', 'name', ['调价上的修改']);
  }
);

test(
  '拉取在落地途中中断（只开着一个标签页，落地途中被关掉；落地不切到主干镜像，US-332）：重新进入停在中断前的那条分支，之后才能编辑，已保存的修改都在，↓N 写明尚未拉取的数量（AC#6）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await holdPullLanding(page, false);
    const fixture = await oneTab(page, 'none');
    await mainVersion(browser, baseURL, fixture, '没拉下来的分类');
    const url = page.url();
    const context = page.context();
    await startPull(page);
    await page.close();
    // 同一浏览器上下文里再开一页：登录会话与本机库都还在（拉取落地不切到主干镜像，US-332：库一直停在「调价」上）
    const reopened = await context.newPage();
    await reopened.goto(url);
    await expect(branchChip(reopened)).toContainText(branchText('调价'), firstOpenOnNewDevice);
    await expect(gate(reopened)).toHaveCount(0);
    await expectList(reopened, '资产分类', 'name', ['调价上的修改']);
    await expect(syncGroup(reopened).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    await createRecord(reopened, '资产分类', { 分类名: '回来之后保存的' });
    await expect(branchChip(reopened)).toContainText(branchText('调价'));
    await expectList(reopened, '资产分类', 'name', ['调价上的修改', '回来之后保存的']);
  }
);

test(
  '甲推送期间（上传注入延长）不起遮罩：乙照常保存并计入 ↑N；乙的推送、拉取与切换写明「另一个标签页正在推送」、不发起；甲完成后两页 ↑N 都是 1、芯片一致，云端这条分支只多一个版本（AC#5）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const { other, fixture } = await twoTabs(page, 'none');
    // 绕过界面向主干合并的账号会话先备好（甲这一页的上传命令随后被拦住，不能经甲发命令）
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    await enterWorkbench(admin.page);
    const before = await state(page, fixture, fixture.workbench);
    await createRecord(page, '资产分类', { 分类名: '调价上的第二条' });
    await expectUnpushed(page, 2);
    // 甲的上传命令停住，直到用例放行（只拦甲这一页的上传）；等它真的发出，甲的版本已存成、推送正在进行
    let release: () => void = () => undefined;
    let uploading: () => void = () => undefined;
    const held = new Promise<void>(resolve => (release = resolve));
    const uploaded = new Promise<void>(resolve => (uploading = resolve));
    await page.route('**/collaboration-api/workspaces/*/*/commands', async route => {
      const body = route.request().postDataJSON() as { type?: string } | null;
      if (body?.type === 'upload') {
        uploading();
        await held;
      }
      await route.fallback();
    });
    const pushing = pushRound(page);
    await uploaded;
    await expect(gate(page)).toHaveCount(0);
    await createRecord(other, '资产分类', { 分类名: '推送期间乙保存的' });
    await expect(gate(other)).toHaveCount(0);
    const commands = countCommands(other.context());
    const sent = commands();
    // 乙的推送：在推送弹窗里点推送之后被拒，写明另一个标签页正在推送
    await expect(await pushRound(other)).toContainText(t('另一个标签页正在推送'));
    expect(commands()).toBe(sent);
    // 乙的拉取：主干有新版本时同步按钮是「拉取」，同样被拒
    await mergedElsewhere(
      admin.page,
      fixture,
      fixture.accounts.admin.id,
      '推送期间合并的',
      insertCategory('推送期间合并的')
    );
    await admin.context.close();
    await checkUpdates(other);
    await expect(syncAction(other)).toHaveAttribute('data-action', 'pull');
    await syncAction(other).click();
    await expect(other.getByTestId('sync-result')).toContainText(t('另一个标签页正在推送'));
    expect(commands()).toBe(sent);
    // 乙的切换：芯片下拉里选「补货」被拒，位置不变。先关掉推送被拒时留下的同一句提示：否则断言被旧提示满足，
    // 切换还在途（openTask 先重读团队页与授权、之后才试锁）就放行了上传，锁到那时已空出来、切换照常成功。
    // 被拒的提示在切换整个结束（已重挂「调价」）之后才出现，等到它就说明试锁时上传还停着
    const refusal = other
      .getByRole('status')
      .filter({ has: other.getByText(t('另一个标签页正在推送'), { exact: true }) });
    await refusal.getByRole('button', { name: t('关闭提示') }).click();
    await expect(refusal).toHaveCount(0);
    await branchChip(other).click();
    await branchMenuItem(other, '补货').click();
    await expect(refusal).toBeVisible({ timeout: 15_000 });
    await expect(branchChip(other)).toContainText(branchText('调价'));
    expect(commands()).toBe(sent);
    release();
    await pushing;
    // 静默成功改造后推送成功不渲染 sync-result，结果看同步组自身（pushRound 已等轮次加一）
    await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
    await expectUnpushed(page, 1);
    await expectUnpushed(other, 1);
    await expect(branchChip(other)).toHaveText(await branchChip(page).innerText());
    const after = await state(page, fixture, fixture.workbench);
    const task = after.tasks.find(item => item.name === '调价');
    expect(task).toBeDefined();
    expect((await commitOf(page, { ...fixture, ...fixture.workbench }, task!.head)).parentIds).toEqual([before.head]);
  }
);

test(
  '本机库停在主干镜像上、镜像上有 1 条本机修改（注入）：进入工作台，实体页与顶栏保持遮罩，遮罩写明本机副本需要修复、修改没有丢，拉取与推送都点不到，那 1 条修改没有被丢弃也没有被推送；遮罩上没有「离开此空间」也没有本机数据的出路（ADMIN-US-267 已下线本机数据），唯一的出路是搬到新分支，账号保持登录（AC#7）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await holdPullLanding(page, false);
    const fixture = await oneTab(page, 'none');
    await mainVersion(browser, baseURL, fixture, '没拉下来的分类');
    const url = page.url();
    const context = page.context();
    await startPull(page);
    // 落地停住时把库切到主干镜像上写入 1 条、留在镜像上（拉取落地本身不切到镜像，US-332），随后页面被关掉
    expect(await mirrorWrite(page, ['镜像上的修改'], true)).toHaveLength(1);
    await page.close();
    const commands = countCommands(context);
    const again = await context.newPage();
    await again.goto(url);
    await expect(gate(again)).toHaveAttribute('data-reason', 'mirror-dirty', firstOpenOnNewDevice);
    await expect(gate(again)).toContainText(t('本机副本需要修复，修改没有丢'));
    await expect(gate(again)).toContainText(t('有 {v0} 条修改存到了不该存的位置', { v0: 1 }));
    await expect(gate(again).getByTestId('mirror-gate-record')).toHaveText(['镜像上的修改']);
    // 实体页、顶栏的同步与分支控件、拉取与推送都点不到
    await blocked(editor(again).getByRole('button', { name: t('+ 新增'), exact: true }));
    await blocked(syncAction(again));
    await blocked(branchChip(again));
    await blocked(accountMenu(again));
    // 出路只有搬到新分支：没有本机数据（已下线），也没有「离开此空间」
    await expect(gate(again).getByTestId('space-gate-action')).toHaveCount(0);
    await expect(gate(again).locator('[data-action="local-data"]')).toHaveCount(0);
    await expect(gate(again).getByTestId('mirror-gate-move')).toHaveCount(1);
    await expect(gate(again).locator('[data-action="leave"]')).toHaveCount(0);
    expect(commands()).toBe(0);
    // 修改没有被丢弃：重新载入后遮罩与那条记录仍在
    await again.reload();
    await expect(gate(again)).toHaveAttribute('data-reason', 'mirror-dirty', firstOpenOnNewDevice);
    await expect(gate(again).getByTestId('mirror-gate-record')).toHaveText(['镜像上的修改']);
    // 账号保持登录：停在原地址、没有被送去登录页
    await expect(again).toHaveURL(url);
    await expect(accountMenu(again)).toContainText(fixture.accounts.editor.email);
    expect(commands()).toBe(0);
  }
);

test(
  '乙停在变更请求的讨论页、评论框里有未发送的文字且焦点在评论框：甲切换分支再拉取一次，乙的页面不跳转、文字保留、遮罩消失后焦点回到同一个评论框，芯片跟随到新位置，评论发送成功（AC#12）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '补货');
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '调价上的修改' });
    await pushRound(page).then(result => expect(result).toHaveAttribute('data-kind', 'success'));
    await createPr(page);
    const url = page.url();
    const other = await page.context().newPage();
    await other.goto(url);
    const comment = other.getByTestId('pr-comment-form').getByLabel(t('新评论'));
    await expect(comment).toBeVisible(firstOpenOnNewDevice);
    await fillSettled(comment, '还没发送的评论');
    await expect(async () => {
      await comment.focus();
      await expect(comment).toBeFocused({ timeout: 1000 });
    }).toPass({ timeout: 15000 });
    // 甲切换分支，再拉取一次（主干另有一个版本）
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    await enterWorkbench(admin.page);
    await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '主干新增', insertCategory('主干新增'));
    await admin.context.close();
    await openBranch(page, '补货');
    await pullBranch(page);
    await expect(branchChip(other)).toContainText(branchText('补货'), { timeout: 20_000 });
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(other).toHaveURL(url);
    await expect(other.getByTestId('pr-comment-form').getByLabel(t('新评论'))).toHaveValue('还没发送的评论');
    await expect(other.getByTestId('pr-comment-form').getByLabel(t('新评论'))).toBeFocused();
    await other.getByTestId('pr-comment').click();
    await expect(other.getByTestId('pr-discussions')).toContainText('还没发送的评论');
  }
);

test(
  '拉取的下载停住、不报错（注入）：乙的遮罩写明正在拉取、由另一个标签页发起、已进行多久；超过上限后甲按中途失败结束并写明原因，两页遮罩自动解除、回到原分支，修改都在（AC#13）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    await page.addInitScript(key => Object.assign(globalThis, { [key]: { 'pull-stall-ms': 4000 } }), testPointsKey);
    const { other, fixture } = await twoTabs(page, 'none');
    await mainVersion(browser, baseURL, fixture, '下载停住时的分类');
    const action = syncAction(page);
    if ((await action.getAttribute('data-action')) !== 'pull') await checkUpdates(page);
    await expect(action).toHaveAttribute('data-action', 'pull');
    // 甲这一页的版本下载从此不返回
    await page.route('**/rest/v1/rpc/admin_commit_exchange', () => new Promise<void>(() => undefined));
    await action.click();
    await expect(gate(other)).toHaveAttribute('data-reason', 'busy', { timeout: 10_000 });
    await expect(gate(other)).toContainText(pulling());
    await expect(gate(other).getByTestId('space-gate-elapsed')).toContainText(/\b[1-9]\d*\b/, { timeout: 5000 });
    await expect(page.getByTestId('sync-result')).toContainText(
      t('拉取长时间没有进展，已停止；修改都在，可以再拉取一次'),
      { timeout: 30_000 }
    );
    await expect(gate(page)).toHaveCount(0);
    await expect(gate(other)).toHaveCount(0, { timeout: 30_000 });
    await expect(branchChip(page)).toContainText(branchText('调价'));
    await expect(branchChip(other)).toContainText(branchText('调价'));
    await expectList(other, '资产分类', 'name', ['调价上的修改']);
  }
);

/** 空闲的首次载入停住：页面上 `data-first-load-page` 记下走到注入点的页数，`__releaseAll()` 放行。 */
async function holdFirstLoad(page: Page) {
  await page.context().addInitScript(key => {
    let free = false;
    const waiting: (() => void)[] = [];
    Object.assign(globalThis, {
      __releaseAll: () => {
        free = true;
        waiting.splice(0).forEach(resolve => resolve());
      },
      [key]: {
        'first-load-page': () => {
          document.documentElement.dataset['firstLoadPage'] = '1';
          return free ? undefined : new Promise<void>(resolve => waiting.push(resolve));
        }
      }
    });
  }, testPointsKey);
}

test(
  '此设备从未打开过这个空间：两个标签页同时打开，首次载入只做一次、另一页显示同一进度；两页都进入后停在同一个位置，保存一条记录后本机只有一条工作分支、两页的芯片显示同一条分支（AC#14）',
  bilingual,
  async ({ browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    await enterWorkbench(admin.page);
    await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '主干起点', insertCategory('主干起点'));
    await admin.context.close();
    const context = await browser.newContext({ baseURL });
    const first = await context.newPage();
    await holdFirstLoad(first);
    await first.goto('/login?redirect=%2F');
    await submitLogin(first, fixture.accounts.editor);
    await expect(first.locator('html')).toHaveAttribute('data-first-load-page', '1', firstOpenOnNewDevice);
    // 第二个标签页在第一页载入途中打开同一个地址：排队等这一次载入，显示同一进度
    const second = await context.newPage();
    const downloads: string[] = [];
    second.on('request', request => {
      if (request.url().includes('/rpc/admin_commit_exchange')) downloads.push(request.url());
    });
    await second.goto(first.url());
    const loading = (page: Page) => page.getByTestId('space-loading');
    await expect(loading(second)).toBeVisible(firstOpenOnNewDevice);
    await expect(loading(second)).toHaveAttribute(
      'data-loaded',
      (await loading(first).getAttribute('data-loaded')) ?? ''
    );
    await first.evaluate(() => (globalThis as unknown as { __releaseAll: () => void }).__releaseAll());
    await enterWorkbench(first);
    await enterWorkbench(second);
    // 首次载入只做一次：第二个标签页没有另起下载
    expect(downloads).toEqual([]);
    await expect(branchChip(second)).toHaveText(await branchChip(first).innerText());
    await createRecord(second, '资产分类', { 分类名: '两页进入后保存的' });
    // 保存即得名之后两页的芯片都离开「主干」，写的是同一条分支
    for (const tab of [first, second]) await expect(branchChip(tab)).not.toHaveAttribute('data-branch-state', 'trunk');
    await expect(branchChip(first)).toHaveText(await branchChip(second).innerText(), { timeout: 20_000 });
    await expect.poll(() => branchMenuNames(first)).toHaveLength(1);
    await expect.poll(() => branchMenuNames(second)).toEqual(await branchMenuNames(first));
    await expectList(first, '资产分类', 'name', ['主干起点', '两页进入后保存的']);
    await context.close();
  }
);
