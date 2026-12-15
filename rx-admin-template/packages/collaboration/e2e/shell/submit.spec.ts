import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import { shortIdOf } from '../support/audit.js';
import {
  accountContext,
  act,
  bilingual,
  branchChip,
  checkUpdates,
  createPr,
  createRecord,
  createTask,
  enterWorkbench,
  expectUnpushed,
  login,
  openPr,
  openPushBox,
  openView,
  prShown,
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
  tPattern,
  uiLanguage
} from '../support/index.js';

/**
 * 一步送审与请求合并（ADMIN-US-262 步骤二）的三端用例：三个 Playwright 项目跑同一份文件，中文与英文各一遍（`@bilingual`，AC#9；
 * 界面文案经 `t()` 取，用户数据照旧写中文）。主动作在「我的修改」页
 * （`my-changes-main-action`）与分支菜单（`branch-main-action`）里，读同一个判定，只有「查看变更请求」不挂在「我的修改」页底、只在分支菜单里
 * （2026-12-10 用户拍板：推送框简化）；送审对话框是 `submit-dialog`；变更请求页的撤回、
 * 重新打开与升级前未送审那一条的送审是 `change-request-withdraw`、`change-request-reopen`、`change-request-submit`。
 * 被请求审核的通知随步骤三，一键合并到主干随步骤四。
 */

/** 「我的修改」页的主动作。 */
const mainAction = (page: Page) => page.getByTestId('my-changes-main-action');
/** 送审对话框。 */
const submitDialog = (page: Page) => page.getByTestId('submit-dialog');
/**
 * 送审、推送并送审与重新打开都在一条命令里生成合并预览，确认之后才发出：整轮负载下会超过默认的 5 秒，等结果时放宽到与
 * `createPr()` 相同的时间。
 */
const settled = { timeout: 80_000 };
/** 「我的修改」页需要处理里某一类的条目与它的动作。 */
const attentionItem = (page: Page, kind: 'uncertain') =>
  page.getByTestId('my-changes').locator(`[data-testid="attention-item"][data-kind="${kind}"]`);
/** 只用键盘把焦点移到 `target`（AC#9）：按 Tab 直到它获得焦点，至多 10 次。 */
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < 10 && !(await target.evaluate(node => node === document.activeElement)); step++)
    await page.keyboard.press('Tab');
  await expect(target).toBeFocused();
}
/** 英文界面里残留的中文（AC#9 的「没有未翻译的文字」）：去掉用户录入的数据之后，文本里剩下的汉字片段。 */
const untranslated = (text: string, data: readonly string[]) =>
  data.reduce((rest, value) => rest.split(value).join(' '), text).match(/[\u3400-\u9fff]+/g) ?? [];

/** 编辑者进入工作台（缺省需要审核），新建一条分支、存一条分类并推送一次。 */
async function pushedBranch(page: Page, name: string): Promise<RoleFixture> {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, name);
  await createRecord(page, '资产分类', { 分类名: `${name}的起点` });
  await pushBranch(page);
  return fixture;
}

/** 这条分支在云端的变更请求（经只读投影，与页面同一条读取路径）。 */
async function changeRequestsOf(page: Page, fixture: RoleFixture, branch: string) {
  const current = await state(page, fixture, fixture.workbench);
  const task = current.tasks.find(item => item.name === branch)!;
  return current.prs.filter(pr => pr.taskId === task.id);
}

/** 让送审命令的响应丢失：请求送到服务端、响应在路上断掉（连同自动重发共 `count` 次）；其余命令照常。 */
async function loseSubmitReceipts(context: BrowserContext, count = 4) {
  const commands = '**/collaboration-api/workspaces/*/*/commands';
  let remaining = count;
  const handler = async (route: Route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (route.request().method() !== 'POST' || body?.type !== 'submit' || remaining <= 0) return route.fallback();
    remaining -= 1;
    await route.fetch();
    await route.abort('connectionreset');
    if (remaining === 0) await context.unroute(commands, handler);
  };
  await context.route(commands, handler);
}
/**
 * 推送完成、送审发出之前断网（AC#2 断网的那一次）：上传送到服务端、拿到响应之后，先让浏览器报告断网（`navigator.onLine` 为 false 并派发
 * `offline`，页面据此判定离线），再把响应交给页面——推送照常完成，紧接着的送审在发出之前就遇到离线。不用上下文的离线模拟：它会把
 * 拦着的这条上传一并掐断，推送就完成不了。只拦第一条上传，其余命令照常；用 {@link reportOnline} 恢复。
 */
async function offlineAfterUpload(page: Page) {
  const context = page.context();
  const commands = '**/collaboration-api/workspaces/*/*/commands';
  let handled = false;
  const handler = async (route: Route) => {
    const body = route.request().postDataJSON() as { type?: string } | null;
    if (handled || route.request().method() !== 'POST' || body?.type !== 'upload') return route.fallback();
    handled = true;
    const response = await route.fetch();
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
      window.dispatchEvent(new Event('offline'));
    });
    await route.fulfill({ response });
    // 处理完再撤下：处理途中撤下会让这条请求被放行，之后的 fulfill 报「已处理」
    await context.unroute(commands, handler);
  };
  await context.route(commands, handler);
}
/** 浏览器报告恢复联网：撤掉 {@link offlineAfterUpload} 设下的 `navigator.onLine`，再派发 `online`（页面据此重连）。 */
async function reportOnline(page: Page) {
  await page.evaluate(() => {
    delete (navigator as unknown as { onLine?: boolean }).onLine;
    window.dispatchEvent(new Event('online'));
  });
}
/** 页面发往命令入口的命令类型，按发出顺序记下（之后发出的也记）。 */
function sentCommands(page: Page): string[] {
  const sent: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'POST' || !/\/collaboration-api\/workspaces\/[^/]+\/[^/]+\/commands$/.test(request.url()))
      return;
    sent.push((request.postDataJSON() as { type?: string } | null)?.type ?? '');
  });
  return sent;
}

test(
  '推送并送审（AC#2）：有 3 项未推送修改时两处的主动作都是推送并送审；对话框先列出将推送的 3 条记录，一次确认后推送与送审依次完成，变更请求直接是审核中、↑0，之后分支菜单的主动作是查看变更请求、「我的修改」页底不挂它',
  bilingual,
  async ({ page }) => {
    const fixture = await pushedBranch(page, '季度调价');
    for (const name of ['甲', '乙', '丙']) await createRecord(page, '资产分类', { 分类名: name });
    await expectUnpushed(page, 3);
    await branchChip(page).click();
    await expect(page.getByTestId('branch-main-action')).toHaveAttribute('data-action', 'push-and-submit');
    await page.keyboard.press('Escape');
    await openView(page, '我的修改');
    await expect(mainAction(page)).toHaveAttribute('data-action', 'push-and-submit');
    // 只用键盘（AC#9）：聚焦主动作按 Enter 打开对话框，焦点落在标题上；之后 Tab 到确认再按 Enter
    await mainAction(page).focus();
    await page.keyboard.press('Enter');
    const dialog = submitDialog(page);
    await expect(dialog).toHaveAttribute('data-mode', 'submit');
    await expect(dialog.getByTestId('submit-dialog-title')).toBeFocused();
    await expect(dialog.getByTestId('push-record-row')).toHaveCount(3);
    await expect(dialog).toContainText(t('推送后工作台成员可见，审核的是推送之后的版本'));
    await expect(dialog.getByTestId('submit-dialog-title')).toHaveValue('季度调价');
    // 英文一遍没有未翻译的文字：对话框里除了分支名与记录名这些用户数据，不出现中文
    if (uiLanguage() === 'en')
      expect(untranslated(await dialog.innerText(), ['季度调价', '甲', '乙', '丙'])).toEqual([]);
    await tabTo(page, dialog.getByTestId('submit-dialog-confirm'));
    await page.keyboard.press('Enter');
    // 一次确认：推送一轮、紧接着送审，页面切到这条变更请求
    await expect(page).toHaveURL(/\/pull\/[^/]+$/, settled);
    await expect(prShown(page, '季度调价', t('待审核'))).toBeVisible();
    await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
    await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
    await expectUnpushed(page, 0);
    expect(await changeRequestsOf(page, fixture, '季度调价')).toHaveLength(1);
    await branchChip(page).click();
    await expect(page.getByTestId('branch-main-action')).toHaveAttribute('data-action', 'view-change-request');
    await page.keyboard.press('Escape');
    // 「查看变更请求」只在分支菜单里：页底的主动作挂载点画出来之后，里面没有按钮
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-main-actions')).toHaveCount(1);
    await expect(mainAction(page)).toHaveCount(0);
  }
);

test(
  '推送完成、送审发出之前断网（AC#2）：3 项已推送、分支为已推送、没有变更请求，提示写明送审没有完成，主动作变为送审并按离线停用；联网后主动作为送审，再点只送审、不重复推送',
  bilingual,
  async ({ page }) => {
    const fixture = await pushedBranch(page, '断网送审');
    for (const name of ['甲', '乙', '丙']) await createRecord(page, '资产分类', { 分类名: name });
    await expectUnpushed(page, 3);
    await openView(page, '我的修改');
    await expect(mainAction(page)).toHaveAttribute('data-action', 'push-and-submit');
    const sent = sentCommands(page);
    await offlineAfterUpload(page);
    await mainAction(page).click();
    await submitDialog(page).getByTestId('submit-dialog-confirm').click();
    // 推送已完成、送审没有发出：提示写明送审没有完成，3 项都已推送，分支为已推送，页面不切到变更请求
    const unfinished = t('送审没有完成：{v0}。已推送的版本留在分支上，可以再送审一次', {
      v0: t('当前离线：联网后再试，离线时不会发出请求')
    });
    await expect(page.getByText(unfinished, { exact: true })).toBeVisible(settled);
    // 推送那一轮成功、不弹结果提示（送审不计轮次）：这一轮推送确认的分支头在同步组上
    await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
    const pushedHead = await syncGroup(page).getAttribute('data-branch-head');
    expect(pushedHead).toBeTruthy();
    await expectUnpushed(page, 0);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await expect(page).toHaveURL(/\/my-changes/);
    await expect(mainAction(page)).toHaveAttribute('data-action', 'submit');
    await expect(mainAction(page)).toHaveAttribute('data-disabled-reason', 'offline');
    expect(sent.filter(type => type === 'submit')).toEqual([]);
    const uploads = sent.filter(type => type === 'upload').length;
    expect(uploads).toBeGreaterThan(0);
    // 联网之后：云端没有变更请求；主动作为送审、可用，再点只送审，不重复推送
    await reportOnline(page);
    await expect(mainAction(page)).toHaveAttribute('data-action', 'submit');
    await expect(mainAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    expect(await changeRequestsOf(page, fixture, '断网送审')).toEqual([]);
    // 离线时推送之后的那次团队页重读没有发出，联网之后重连才重读：读到之前对话框写的还是推送前的分支头（照它送审会被服务端按 stale
    // 拒绝、重读之后再确认一次）。等对话框写明截至这次推送的版本再确认（提交标识是 UUIDv7，界面取末 8 位）
    const dialog = submitDialog(page);
    await expect(async () => {
      if (await dialog.isVisible()) {
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
      }
      await mainAction(page).click();
      await expect(dialog).toContainText(pushedHead!.slice(-8), { timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expect(dialog).toHaveAttribute('data-mode', 'submit');
    await expect(dialog.getByTestId('push-record-row')).toHaveCount(0);
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(page).toHaveURL(/\/pull\/[^/]+$/, settled);
    await expect(prShown(page, '断网送审', t('待审核'))).toBeVisible();
    expect(sent.filter(type => type === 'upload')).toHaveLength(uploads);
    expect(sent.filter(type => type === 'submit')).toHaveLength(1);
    expect(await changeRequestsOf(page, fixture, '断网送审')).toHaveLength(1);
  }
);

test(
  '推送并送审时送审的响应丢失（AC#2，D-29）：需要处理里出现一条送审结果待确认；主动作与推送都不停用、读屏里没有「先确认结果」，新保存的 1 项留在本机；点推送时先按原幂等键核对那次送审，按成功处理、条目消失，推送照常完成，云端只有 1 条变更请求',
  bilingual,
  async ({ page }) => {
    const fixture = await pushedBranch(page, '响应丢失');
    await createRecord(page, '资产分类', { 分类名: '待推送的' });
    await openView(page, '我的修改');
    await expect(mainAction(page)).toHaveAttribute('data-action', 'push-and-submit');
    await loseSubmitReceipts(page.context());
    await mainAction(page).click();
    await submitDialog(page).getByTestId('submit-dialog-confirm').click();
    const uncertain = attentionItem(page, 'uncertain');
    await expect(uncertain).toBeVisible(settled);
    // 推送已完成，送审的结果未确认：页面不切到变更请求，再保存的修改留在本机；推送与主动作都不因结果待确认停用（D-29）
    await expect(page).toHaveURL(/\/my-changes/);
    await createRecord(page, '资产分类', { 分类名: '之后又保存的' });
    await expectUnpushed(page, 1);
    await expect(syncAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    await expect(syncAction(page)).not.toHaveAccessibleDescription(/确认结果|confirm the result/i);
    // 结果待确认时主动作不停用（D-29）。送审其实已被服务端接受，主动作是查看变更请求：2026-12-10 起它只在分支菜单里，
    // 「我的修改」页底的挂载点画出来、里面没有按钮（同本用例结尾与上面「一次确认」那条）
    await branchChip(page).click();
    const pending = page.getByTestId('branch-main-action');
    await expect(pending).toHaveAttribute('data-action', 'view-change-request');
    await expect(pending).not.toHaveAttribute('aria-disabled', 'true');
    await expect(pending).not.toHaveAttribute('data-disabled-reason', /.+/);
    await page.keyboard.press('Escape');
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-main-actions')).toHaveCount(1);
    await expect(mainAction(page)).toHaveCount(0);
    // 点推送：发出之前先核对那次送审——服务端已接受，按成功处理，条目消失；这次推送照常完成
    await expect(await pushRound(page)).toHaveAttribute('data-kind', 'success');
    await expect(uncertain).toHaveCount(0);
    await expectUnpushed(page, 0);
    expect(await changeRequestsOf(page, fixture, '响应丢失')).toHaveLength(1);
    // 主动作是查看变更请求、不停用：它只在分支菜单里，「我的修改」页底不挂
    await branchChip(page).click();
    const branchMain = page.getByTestId('branch-main-action');
    await expect(branchMain).toHaveAttribute('data-action', 'view-change-request');
    await expect(branchMain).not.toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-main-actions')).toHaveCount(1);
    await expect(mainAction(page)).toHaveCount(0);
  }
);

test(
  '审核中再推送（AC#5）：推送之前变更请求页写明本机还有 1 项未推送、审核的仍是已推送的版本；推送之后仍是同一条变更请求，合并预览随这次推送重新生成，推送成功不弹结果提示，页面上不再有未推送的说明',
  bilingual,
  async ({ page }) => {
    const fixture = await pushedBranch(page, '审核中再推送');
    await createPr(page);
    await expect(prShown(page, '审核中再推送', t('待审核'))).toBeVisible();
    const [submitted] = await changeRequestsOf(page, fixture, '审核中再推送');
    await createRecord(page, '资产分类', { 分类名: '审核中又保存的' });
    await expectUnpushed(page, 1);
    // 推送之前打开这条变更请求：写明本机还有 1 项未推送，审核的仍是已推送的版本
    await openPr(page, `审核中再推送 · ${t('待审核')}`);
    await expect(page.getByTestId('pr-unpushed-note')).toHaveText(
      t('本机还有 {v0} 项未推送，审核的仍是已推送的版本', { v0: 1 })
    );
    const round = Number(await syncGroup(page).getAttribute('data-sync-round'));
    // 顶栏的推送在这一页上弹出推送弹窗，在弹窗里点推送（弹窗随即关闭）；推送会重新生成合并预览，等这一轮结束放宽到与送审相同的时间
    await openPushBox(page);
    await pushBoxAction(page).click();
    await expect(pushDialog(page)).toHaveCount(0);
    // 推送成功不弹结果提示（只有失败与拉取带来新版本时才有）：等这一轮在同步组上结束
    await expect(syncGroup(page)).toHaveAttribute('data-sync-round', String(round + 1), settled);
    await expect(syncGroup(page)).toHaveAttribute('data-kind', 'success');
    await expect(page.getByTestId('sync-result')).toHaveCount(0);
    await expectUnpushed(page, 0);
    // 推送之后还停在这条变更请求上：标题卡画出之后不再有未推送的说明（两者同一次渲染）
    await expect(prShown(page, '审核中再推送', t('待审核'))).toBeVisible();
    await expect(page.getByTestId('pr-unpushed-note')).toHaveCount(0);
    const after = await changeRequestsOf(page, fixture, '审核中再推送');
    expect(after.map(pr => pr.id)).toEqual([submitted.id]);
    expect(after[0].candidateId).not.toBeNull();
    expect(after[0].candidateId).not.toBe(submitted.candidateId);
  }
);

test(
  '送审的页面细节（AC#1）：已推送 2 个版本时对话框写明目标是主干、审核的是已推送的 2 个版本、工作台里有查看权的成员都能看到；一次确认后变更请求直接是审核中、合并预览是当前的，预览记下的分支版本、主干版本与生成者对得上；主干与审核者的 ↓N 不变，顶栏没有主动作，分支菜单的主动作变为查看变更请求、「我的修改」页底不挂它',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await pushedBranch(page, '送审细节');
    await createRecord(page, '资产分类', { 分类名: '第二个版本的分类' });
    const branchHead = await pushBranch(page);
    const { accounts, workbench } = fixture;
    const trunkBefore = (await state(page, fixture, workbench)).head;
    const reviewerSide = await accountContext(browser, baseURL, accounts.reviewer);
    await enterWorkbench(reviewerSide.page);
    await expect(await checkUpdates(reviewerSide.page)).toHaveAttribute('data-kind', 'success');
    await expect(syncGroup(reviewerSide.page).getByTestId('sync-pullable-count')).toHaveCount(0);
    await openView(page, '我的修改');
    await mainAction(page).click();
    const dialog = submitDialog(page);
    await expect(dialog).toHaveAttribute('data-mode', 'submit');
    await expect(dialog).toContainText(t('目标：主干'));
    await expect(dialog).toContainText(
      t('审核的是已推送的 {v0} 个版本，截至 {v1}', { v0: 2, v1: branchHead.slice(-8) })
    );
    await expect(dialog).toContainText(t('工作台里有查看权的成员都能看到这条变更请求'));
    await dialog.getByTestId('submit-dialog-confirm').click();
    await expect(page).toHaveURL(/\/pull\/[^/]+$/, settled);
    await expect(prShown(page, '送审细节', t('待审核'))).toBeVisible();
    // 合并预览是当前的，检查针对这份预览；预览记下的分支版本与主干版本是此刻的分支头与主干头，生成者是送审人
    await expect(
      page.getByText(
        tPattern('合并预览 {v0} · 主干保护修订号 {v1} · {v2}', { v0: '.+', v1: '\\d+' }, { v2: t('当前版本') })
      )
    ).toBeVisible();
    const [request] = await changeRequestsOf(page, fixture, '送审细节');
    const [preview] = await rows<{ source: string; target: string; actor_id: string }>(
      page,
      fixture,
      `admin_candidates?${scope(workbench)}&id=eq.${request.candidateId}&select=source,target,actor_id`
    );
    expect(preview).toEqual({ source: branchHead, target: trunkBefore, actor_id: accounts.editor.id });
    // 页面上同一项写明这份预览对应的分支版本、主干版本与生成者
    const origin = page.getByTestId('pr-preview-origin');
    await expect(origin).toHaveAttribute('data-source', branchHead);
    await expect(origin).toHaveAttribute('data-target', trunkBefore);
    await expect(origin).toHaveAttribute('data-actor', accounts.editor.id);
    await expect(origin).toHaveText(
      t('分支版本 {v0} · 主干版本 {v1} · 生成者 {v2}', {
        v0: shortIdOf(branchHead),
        v1: shortIdOf(trunkBefore),
        v2: accounts.editor.email
      })
    );
    // 主干与其他成员的 ↓N 不变，顶栏没有主动作，分支菜单的主动作是查看变更请求，「我的修改」页底不挂它
    expect((await state(page, fixture, workbench)).head).toBe(trunkBefore);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveCount(0);
    await expect(await checkUpdates(reviewerSide.page)).toHaveAttribute('data-kind', 'success');
    await expect(syncGroup(reviewerSide.page).getByTestId('sync-pullable-count')).toHaveCount(0);
    const banner = page.getByRole('banner');
    for (const testId of ['my-changes-main-action', 'branch-main-action'])
      await expect(banner.getByTestId(testId)).toHaveCount(0);
    await branchChip(page).click();
    await expect(page.getByTestId('branch-main-action')).toHaveAttribute('data-action', 'view-change-request');
    await page.keyboard.press('Escape');
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-main-actions')).toHaveCount(1);
    await expect(mainAction(page)).toHaveCount(0);
    await reviewerSide.context.close();
  }
);

test(
  '两个标签页同时打开送审对话框（AC#1）：第一个标签页确认后进入审核中；第二个标签页的确认不新建，直接打开已有的那一条，云端只有 1 条变更请求',
  bilingual,
  async ({ page }) => {
    const fixture = await pushedBranch(page, '两个标签页');
    await openView(page, '我的修改');
    const tab = await secondTab(page);
    await enterWorkbench(tab);
    // 两个标签页的主动作都可用之后再点：第二个标签页刚进入工作台时还在打开本机库，主动作按进行中停用，点了不打开对话框
    for (const side of [page, tab]) {
      await expect(mainAction(side)).toHaveAttribute('data-action', 'submit');
      await expect(mainAction(side)).not.toHaveAttribute('aria-disabled', 'true');
    }
    await mainAction(page).click();
    await mainAction(tab).click();
    await expect(submitDialog(tab)).toBeVisible();
    await submitDialog(page).getByTestId('submit-dialog-confirm').click();
    await expect(page).toHaveURL(/\/pull\/[^/]+$/, settled);
    const address = new URL(page.url()).pathname;
    await submitDialog(tab).getByTestId('submit-dialog-confirm').click();
    await expect(tab).toHaveURL(new RegExp(`${address}$`), settled);
    await expect(prShown(tab, '两个标签页', t('待审核'))).toBeVisible();
    expect(await changeRequestsOf(page, fixture, '两个标签页')).toHaveLength(1);
    await tab.close();
  }
);

test(
  '没有可送审的修改时主动作保留、停用并读出原因；送审之后撤回，变更请求为已关闭、分支回到已推送、主动作恢复为送审；在已关闭的那条上重新打开，仍是同一条、回到审核中并带新生成的合并预览（AC#7）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '撤回再打开');
    await openView(page, '我的修改');
    await expect(mainAction(page)).toHaveAttribute('data-action', 'submit');
    await expect(mainAction(page)).toHaveAttribute('aria-disabled', 'true');
    await expect(mainAction(page)).toHaveAttribute('data-disabled-reason', 'nothing-to-submit');
    await expect(page.getByTestId('my-changes-main-action-reason')).toHaveText(
      t('{v0}。{v1}', { v0: t('没有可送审的修改'), v1: t('保存修改后可送审') })
    );
    // 读屏读出停用的原因（AC#9）：原因经 aria-describedby 挂在主动作上
    await expect(mainAction(page)).toHaveAccessibleDescription(
      t('{v0}。{v1}', { v0: t('没有可送审的修改'), v1: t('保存修改后可送审') })
    );
    await createRecord(page, '资产分类', { 分类名: '撤回再打开的分类' });
    await pushBranch(page);
    await createPr(page);
    await expect(prShown(page, '撤回再打开', t('待审核'))).toBeVisible();
    const [submitted] = await changeRequestsOf(page, fixture, '撤回再打开');
    const withdraw = page.getByTestId('change-request-withdraw');
    await expect(withdraw).toHaveAttribute('data-role', 'withdraw');
    await withdraw.click();
    await expect(prShown(page, '撤回再打开', t('已关闭'))).toBeVisible();
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await openView(page, '我的修改');
    await expect(mainAction(page)).toHaveAttribute('data-action', 'submit');
    await expect(mainAction(page)).not.toHaveAttribute('aria-disabled', 'true');
    await openPr(page, `撤回再打开 · ${t('已关闭')}`);
    await page.getByTestId('change-request-reopen').click();
    await expect(prShown(page, '撤回再打开', t('待审核'))).toBeVisible(settled);
    await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
    await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
    const reopened = await changeRequestsOf(page, fixture, '撤回再打开');
    expect(reopened.map(pr => pr.id)).toEqual([submitted.id]);
    expect(reopened[0].candidateId).not.toBeNull();
    expect(reopened[0].candidateId).not.toBe(submitted.candidateId);
  }
);

test(
  '升级前未送审的两条（AC#8）：列表写「未送审」，所属分支为已推送，主动作与页面上的入口都是「送审」；送审的对话框预填原来的标题与说明，确认后还是同一条、进入审核中并带合并预览；另一条撤回后为已关闭；没有分三步时的旧入口',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 升级前的草稿：经命令入口用上一版前端的 `pr` 命令建（发布窗口内服务端保留它），第一条另手动生成过合并预览
    const drafts = [
      { branch: '旧草稿甲', title: '原标题甲', description: '原说明甲' },
      { branch: '旧草稿乙', title: '原标题乙', description: '原说明乙' }
    ];
    for (const draft of drafts) {
      await createTask(page, draft.branch);
      await createRecord(page, '资产分类', { 分类名: draft.branch });
      await pushBranch(page);
      const task = (await state(page, fixture, space)).tasks.find(item => item.name === draft.branch)!;
      await act(page, space, {
        type: 'pr',
        id: `draft-${task.id}`,
        taskId: task.id,
        title: draft.title,
        description: draft.description,
        target: 'shared'
      });
    }
    const first = (await state(page, fixture, space)).prs.find(pr => pr.title === '原标题甲')!;
    await act(page, space, { type: 'candidate', prId: first.id, expectedRevision: 0, resolutions: [] });
    // 本机停在第二条草稿的分支上：分支为已推送，主动作是送审（作用于那条草稿）
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
    await openView(page, '我的修改');
    await expect(mainAction(page)).toHaveAttribute('data-action', 'submit');
    // 两条都在变更请求列表的「打开」里、标未送审（D-33：详情页上没有列表）；第一条在变更请求页上送审：对话框预填原来的标题与说明
    await openView(page, '变更请求');
    await expect(prShown(page, '原标题乙', t('未送审'))).toBeVisible({ timeout: 20_000 });
    await openPr(page, `原标题甲 · ${t('未送审')}`);
    for (const testid of ['pr-state-action', 'change-request-reopen'])
      await expect(page.getByTestId(testid)).toHaveCount(0);
    await expect(page.getByTestId('change-request-submit')).toHaveText(t('送审'));
    await page.getByTestId('change-request-submit').click();
    await expect(submitDialog(page).getByTestId('submit-dialog-title')).toHaveValue('原标题甲');
    await expect(submitDialog(page).getByTestId('submit-dialog-description')).toHaveValue('原说明甲');
    await submitDialog(page).getByTestId('submit-dialog-confirm').click();
    await expect(prShown(page, '原标题甲', t('待审核'))).toBeVisible(settled);
    await expect(page.locator('#merge-condition-conflicts[data-state="met"]')).toBeVisible();
    await expect(page.locator('#merge-condition-checks[data-state="met"]')).toBeVisible();
    // 第二条撤回
    await openPr(page, `原标题乙 · ${t('未送审')}`);
    await page.getByTestId('change-request-withdraw').click();
    await expect(prShown(page, '原标题乙', t('已关闭'))).toBeVisible();
    const after = await state(page, fixture, space);
    const submitted = after.prs.filter(pr => pr.title === '原标题甲');
    expect(submitted.map(pr => pr.id)).toEqual([first.id]);
    expect(submitted[0].candidateId).not.toBeNull();
    expect(after.prs).toHaveLength(2);
  }
);
