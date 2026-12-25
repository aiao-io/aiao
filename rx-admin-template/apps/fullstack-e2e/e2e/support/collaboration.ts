import { expect, type Locator, type Page } from '@playwright/test';
import { testPointsKey } from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import { fillSettled, showMainMenu } from './editor.js';
import { t } from './i18n.js';
import { serverToken } from './members.js';
import { firstOpenOnNewDevice } from './session.js';
import type { Fixture } from './types.js';
import { attachWebLocks } from './web-locks.js';

/** 顶栏分支芯片（ADMIN-US-249）：当前位置与状态。 */
export const branchChip = (page: Page) => page.getByTestId('branch-chip');
/** 芯片上的未推送数（与 ↑N 同口径，为 0 时不渲染）。 */
export const unpushedCount = (page: Page) => page.getByTestId('branch-chip-unpushed');
/** 断言芯片上的未推送数：`count` 为 0 时没有这个数，省略时只要求有。 */
export async function expectUnpushed(page: Page, count?: number) {
  if (count === 0) await expect(unpushedCount(page)).toHaveCount(0);
  else if (count === undefined) await expect(unpushedCount(page)).toBeVisible();
  else await expect(unpushedCount(page)).toHaveText(` · ${t('未推送 {v0}', { v0: count })}`);
}
/**
 * 芯片下拉里一条分支那一项：D-35 起菜单是纯列表，一项只写分支名（状态与条数到分支页看），按全名匹配，「调价」不会匹配到「调价二」。
 */
export const branchMenuItem = (page: Page, name: string) =>
  page
    .getByTestId('branch-menu')
    .getByTestId('branch-menu-item')
    .filter({ hasText: new RegExp(`^${escapeRegExp(name)}$`) });
/** 芯片下拉里「我的分支」的名称（打开下拉读出后收起）。 */
export async function branchMenuNames(page: Page): Promise<string[]> {
  await branchChip(page).click();
  const items = page.getByTestId('branch-menu').getByTestId('branch-menu-item');
  await expect(items.first()).toBeVisible();
  const texts = await items.allTextContents();
  await page.keyboard.press('Escape');
  return texts.slice(1);
}
/** 经芯片下拉切到一条分支（此设备没有的先取回），等芯片显示它。 */
export async function openBranch(page: Page, name: string) {
  await branchChip(page).click();
  await branchMenuItem(page, name).click();
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: name }), firstOpenOnNewDevice);
}

/**
 * 只用键盘经芯片下拉切到一个位置（ADMIN-US-249 AC#13、AC#26）：焦点放到芯片、回车展开，下拉里焦点落在第一个可用的菜单项，
 * 方向键向下移到目标（下拉里的方向键会循环），回车选定，并等切换确实发生（下拉收起、芯片显示目标位置）才返回。
 * @param name - 分支名；`null` 表示「主干」
 */
export async function switchByKeyboard(page: Page, name: string | null) {
  const menu = page.getByTestId('branch-menu');
  const focused = menu.locator('[role="menuitem"]:focus');
  // 下拉随内核状态重绘，偶尔会在按键之间收起或丢掉焦点：每一轮先收起、重开，选中目标项之后回车，再确认切换确实发生；回车与确认都在
  // 重试环里——回车落空（下拉恰在回车前收起或丢了焦点）时下拉没收起或芯片没变，整轮重来。重来保持幂等：每一轮开头先收起下拉，
  // 已经切过去时再选一次目标项，位置不变
  await expect(async () => {
    await closeBranchMenu(page);
    await branchChip(page).focus();
    await page.keyboard.press('Enter');
    await expect(menu).toBeVisible({ timeout: 2000 });
    await expect(focused).toHaveCount(1, { timeout: 2000 });
    const steps = await menu.evaluate((list, target) => {
      const items = [...list.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const wanted = items.findIndex(item =>
        target === null ? item.dataset['branchId'] === 'trunk' : item.textContent === target
      );
      const from = items.indexOf(document.activeElement as HTMLElement);
      return (wanted - from + items.length) % items.length;
    }, name);
    for (let step = 0; step < steps; step++) await page.keyboard.press('ArrowDown');
    if (name === null) await expect(focused).toHaveAttribute('data-branch-id', 'trunk', { timeout: 2000 });
    else await expect(focused).toHaveText(name, { timeout: 2000 });
    await page.keyboard.press('Enter');
    // 切换确实发生：下拉收起，芯片显示目标位置（切换期间芯片会消失又重绘，等它回来）
    await expect(menu).toHaveCount(0, { timeout: 2000 });
    const chip = branchChip(page);
    if (name === null) await expect(chip).toHaveAttribute('data-branch-state', 'trunk', { timeout: 5000 });
    else await expect(chip).toContainText(`${t('分支：{v0}', { v0: name })} · `, { timeout: 5000 });
  }).toPass({ timeout: 20_000 });
}
/** 任务视图里「有未保存的输入」那一行：编辑界面的对话框里有还没保存的表单输入时才出现（ADMIN-US-205 AC#5）。 */
export const unsavedInput = (page: Page) => page.locator('.collaboration p[data-unsaved-input]');
/**
 * 打开顶栏分支芯片的下拉（已打开时不动）并返回它。D-35：菜单是纯列表——只写当前位置、分支名（状态与条数到分支页看）与动作项，没有
 * 上下文条（`branch-context`）、落后说明（`branch-behind`）与离线说明；用完调 {@link closeBranchMenu}。
 */
export async function openBranchMenu(page: Page) {
  const menu = page.getByTestId('branch-menu');
  if (!(await menu.isVisible())) await page.getByTestId('branch-chip').click();
  await expect(menu).toBeVisible();
  return menu;
}
/** 收起分支芯片的下拉（没打开时不动）：焦点在下拉里时按 Esc。 */
export async function closeBranchMenu(page: Page) {
  const menu = page.getByTestId('branch-menu');
  if (await menu.isVisible()) {
    await menu.locator('[role="menuitem"]').first().focus();
    await page.keyboard.press('Escape');
  }
  await expect(menu).toHaveCount(0);
}
/** 顶栏同步组（ADMIN-US-227）。 */
export const syncGroup = (page: Page) => page.getByTestId('workbench-sync-group');
/** 同步组里唯一的同步按钮（ADMIN-US-227，D-26）：`data-action` 为 `pull`、`push` 或 `check`。 */
export const syncAction = (page: Page) => syncGroup(page).getByTestId('sync-action');
export const syncCheckedAt = (page: Page) => page.getByTestId('sync-checked-at');
/**
 * 点一下原生 DOM 渲染的停用控件（`aria-disabled`），证明点了不动：Playwright 把 `aria-disabled` 看作不可用，只能强制点。
 * @remarks
 * 同步组与「我的修改」页每次内核发布都整块重建，按钮随之换成新的。强制点击不等待，定位到按钮之后、取点击位置之前按钮恰好被换掉时，
 * Playwright 报「Element is not visible」且不再重试；这时还没有发出点击，重新定位再点一次。其余错误照常抛出。
 * @param control - 停用的控件
 */
export async function clickDisabled(control: Locator): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await control.click({ force: true });
      return;
    } catch (error) {
      if (attempt >= 5 || !(error instanceof Error) || !error.message.includes('Element is not visible')) throw error;
    }
  }
}
/** 主动核对远端状态。测试入口也能在主按钮显示推送或拉取时刷新元数据。 */
export async function checkUpdates(page: Page) {
  const group = syncGroup(page);
  const round = Number(await group.getAttribute('data-sync-round'));
  await expect.poll(() => runSyncCheck(page), { timeout: 30_000 }).toBe(true);
  await expect(group).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
  return (await group.getAttribute('data-kind')) === 'failure' ? page.getByTestId('sync-result') : group;
}

/** 尝试主动核对一次。同步不可用时返回 false。 */
export function runSyncCheck(page: Page): Promise<boolean> {
  return page.evaluate(key => {
    const points = Reflect.get(globalThis, key) as { 'check-sync'?: () => Promise<boolean> } | undefined;
    return points?.['check-sync']?.() ?? false;
  }, testPointsKey);
}
/**
 * 顶栏的推送弹窗（ADMIN-US-229，2026-12-10 用户拍板）：点推送态的同步按钮在任何页面上都弹在原地、不跳转；里面是「我的修改」页的提交视图
 * （清单、字段差异、说明框与「推送到 〈分支〉」）。整页 `/my-changes` 上也有同名 testid 的一套，所以弹窗里的元素一律从它下面定位。
 */
export const pushDialog = (page: Page) => page.getByTestId('push-dialog');
/** 推送弹窗里的说明框。 */
export const pushBox = (page: Page) => pushDialog(page).getByTestId('my-changes-message');
/** 推送弹窗里的主按钮：写作「推送到 〈分支〉」；有待拉取的版本时先是「拉取」（`data-action` 为 `pull`）。 */
export const pushBoxAction = (page: Page) => pushDialog(page).getByTestId('my-changes-action');
/**
 * 点顶栏的推送，弹出推送弹窗：等弹窗里读出待推送的清单（弹窗里的按钮在读出之前不推送）、焦点落在说明框。同步按钮必须是可用的「推送」
 * （有待拉取的版本时按钮先是拉取，调用方先拉取）。
 */
export async function openPushBox(page: Page) {
  const push = syncAction(page);
  await expect(push).toHaveAttribute('data-action', 'push');
  await expect(push).not.toHaveAttribute('aria-disabled', 'true');
  // 打开推送弹窗要读出待推送的清单，整轮负载下页面主线程可能忙上十几秒，点击要等派发完成才返回：与本文件里其余等待一样给足 30 秒
  await push.click({ timeout: 30_000 });
  await expect(pushDialog(page)).toBeVisible();
  await expect(pushDialog(page).getByTestId('my-changes-list')).toBeVisible();
  await expect(pushBox(page)).toBeFocused();
}
/**
 * 经顶栏推送一轮（ADMIN-US-229）：等同步按钮变成可用的「推送」（有待拉取的版本时按钮先是拉取，调用方先拉取），点它弹出推送弹窗
 * （{@link openPushBox}），可改说明，再点弹窗里的「推送到 〈分支〉」——弹窗随即关闭，推送在后台跑——等轮次号加一。推送之后用户还在推送之前的页面。
 * @returns 推送失败的提示或推送成功后的同步状态
 */
export async function pushRound(page: Page, message?: string) {
  const group = syncGroup(page);
  const round = Number(await group.getAttribute('data-sync-round'));
  await openPushBox(page);
  if (message !== undefined) await fillSettled(pushBox(page), message);
  await pushBoxAction(page).click();
  await expect(pushDialog(page)).toHaveCount(0);
  // 一轮推送是一串命令（Edge 模式下还可能碰上函数冷启动）：整轮负载下会超过默认的 5 秒，只放宽等它结束的时间
  await expect(group).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
  return (await group.getAttribute('data-kind')) === 'success' ? group : page.getByTestId('sync-result');
}
/**
 * 经顶栏推送成功后等未推送数归零。
 * @returns 云端确认后的分支头
 */
export async function pushBranch(page: Page, message?: string): Promise<string> {
  const result = await pushRound(page, message);
  await expect(result).toHaveAttribute('data-kind', 'success');
  await expectUnpushed(page, 0);
  return (await result.getAttribute('data-branch-head'))!;
}
/**
 * 经顶栏拉取一轮并等它成功（拉取可用之后才点）：同步按钮不是「拉取」时（↓N 还没跟上）先「检查更新」一次，之后是「拉取」才点；
 * 检查之后仍没有待拉取的版本时不再拉取。
 */
export async function pullBranch(page: Page) {
  const group = syncGroup(page);
  const action = syncAction(page);
  // 进入工作台、确定位置还在进行时同步按钮按「正在进入工作台」停用：等它可用再点
  await expect(action).not.toHaveAttribute('aria-disabled', 'true', firstOpenOnNewDevice);
  if ((await action.getAttribute('data-action')) !== 'pull') {
    await expect(await checkUpdates(page)).toHaveAttribute('data-kind', 'success');
    if ((await action.getAttribute('data-action')) !== 'pull') return;
  }
  const round = Number(await group.getAttribute('data-sync-round'));
  await action.click();
  await expect(group).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
  await expect(group).toHaveAttribute('data-kind', 'success');
}
/**
 * 地址是否在工作台里（站点根下的业务路由，不是登录页与旧地址）。本机工作台库下线之后（ADMIN-US-267）登录后的页面都进入工作台，
 * `/local/…` 与 `/s/…`、`/collaboration` 一样只是落到工作台同名页面的旧地址。
 */
const inWorkbench = (url: string) => {
  const { pathname } = new URL(url);
  return !/^\/(login|s|collaboration|local)(\/|$)/.test(pathname);
};
/**
 * 进入工作台（ADMIN-US-237，D-25：一个部署一个工作台，登录后直接进入，没有空间切换器）：不在工作台的地址上（登录页、旧地址）
 * 时打开站点根；已经在工作台里时留在原页面。等进入完成：首次载入与开库结束之后顶栏才出现同步组（ADMIN-US-237 AC#2），
 * 位置确定之后才有分支芯片（ADMIN-US-249）；之前就开始填表会被随后的重绘清空。等不到时把页面上的锁请求附进报告（根 US-249 AC#6）。
 */
export async function enterWorkbench(page: Page) {
  if (!inWorkbench(page.url())) await page.goto('/');
  try {
    await expect(syncGroup(page)).toBeVisible(firstOpenOnNewDevice);
    await expect(page.getByTestId('branch-chip')).toBeVisible(firstOpenOnNewDevice);
  } catch (error) {
    await attachWebLocks(page);
    throw error;
  }
}
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 工作台分区与侧栏菜单项、地址段的对应（ADMIN-US-237 的路由清单）。 */
const sections = {
  // 分支面板在实体页上方（ADMIN-US-238）：打开实体组里的第一个实体页
  分支: { testid: 'space-entity-nav-link', segment: 'entities' },
  // 「我的修改」页（ADMIN-US-231）：侧栏顶层的入口
  我的修改: { testid: 'space-my-changes', segment: 'my-changes' },
  // 变更请求照 GitHub 的拉取请求（D-33）：列表 /pulls，一条是 /pull/:id；菜单标识沿用 space-changes
  变更请求: { testid: 'space-changes', segment: 'pulls' },
  // 历史并进「我的修改」页的「历史」页签（2026-12-08，照 GitHub Desktop）：经侧栏「我的修改」进入再切到历史页签（{@link openView}）
  历史: { testid: 'space-my-changes', segment: 'my-changes' },
  审计: { testid: 'space-audit', segment: 'audit' },
  // 侧栏「设置」组的四页（只对持有 manage 的成员显示）
  成员与权限: { testid: 'space-members', segment: 'members' },
  邀请成员: { testid: 'space-invite', segment: 'invite' },
  邀请记录: { testid: 'space-invitations', segment: 'invitations' },
  主干保护: { testid: 'space-protection', segment: 'protection' }
} as const;
/** 顶栏通知铃铛（ADMIN-US-265）：按钮带 `data-unread`。 */
export const notificationBell = (page: Page) => page.getByTestId('shell-notifications');
/** 铃铛展开的通知面板。 */
export const notificationPanel = (page: Page) => page.getByTestId('notification-panel');
/**
 * 打开顶栏的通知面板（ADMIN-US-265：侧栏的「通知」项与通知分区下线，旧地址 `/notifications` 转到变更请求页）：先像旧地址一样到变更请求页
 * （没有选中的变更请求，之后打开一条照常算「打开」），再展开铃铛；面板已展开时不再点（再点会收起）。
 */
export async function openNotifications(page: Page) {
  await openView(page, '变更请求');
  if (!(await notificationPanel(page).isVisible())) await notificationBell(page).click();
  await expect(notificationPanel(page)).toBeVisible();
}
/** 从侧栏底部切换到设置导航（三端模板一致，D-26 第 1 项）：设置入口在时点它。 */
export async function showSettings(page: Page): Promise<void> {
  const trigger = page.getByTestId('workbench-settings');
  if (await trigger.count()) await trigger.click();
}

/** 点击抽屉右侧的遮罩，等工作台的临时模态层让出点击。 */
export async function closeMobileDrawer(page: Page): Promise<void> {
  const { width, height } = page.viewportSize()!;
  await page.locator('.admin-backdrop[data-open="true"]').click({
    position: { x: width - 8, y: height / 2 }
  });
  await expect(page.getByTestId('admin-sidebar')).toHaveAttribute('data-open', 'false');
}

/** 经顶栏的搜索入口打开完整搜索页（三端模板一致：搜索只在顶栏，侧栏没有搜索入口）。 */
export async function openSearch(page: Page): Promise<void> {
  // 移动端抽屉开着时盖住顶栏（含搜索按钮）：点抽屉右侧的遮罩收起
  const sidebar = page.getByTestId('admin-sidebar');
  if ((await sidebar.getAttribute('data-open')) === 'true') await closeMobileDrawer(page);
  const lang = await page.locator('html').getAttribute('lang');
  const label = lang?.startsWith('en') ? 'Search' : '搜索';
  await page.getByTestId('admin-widget-search').click();
  await page.getByTestId('admin-palette-input').fill(label);
  await page
    .getByRole('option')
    .filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) })
    .click();
}

/** 经侧栏的工作台菜单切到一个分区，等地址换过去；`通知` 是顶栏的通知面板（{@link openNotifications}）。 */
export async function openView(page: Page, name: keyof typeof sections | '通知') {
  if (name === '通知') return openNotifications(page);
  const { testid, segment } = sections[name];
  if (['members', 'invite', 'invitations', 'protection'].includes(segment)) await showSettings(page);
  else await showMainMenu(page);
  await page.getByTestId(testid).first().click();
  await expect(page).toHaveURL(new RegExp(`/${segment}(/|\\?|$)`));
  if (name !== '历史') return;
  await page.getByTestId('my-changes').locator('[data-testid="my-changes-tab"][data-tab="history"]').click();
  await expect(page).toHaveURL(/\/my-changes\/history(\?|$)/);
  await expect(historyList(page)).toBeVisible();
}
/** 「我的修改」页历史页签的左栏。 */
export const historyList = (page: Page) => page.getByTestId('history-page');
/** 历史页签里的版本行，包含待拉取和此设备已有的版本。 */
export const historyRow = (page: Page, id: string) => historyList(page).locator(`li[data-version-id="${id}"]`);
/** 历史页签右栏的版本详情。 */
export const historyDetail = (page: Page) => page.getByTestId('history-detail');
/** 在历史页签里点一个版本，等右栏换成它的详情（照 GitHub Desktop：选中一行看详情，不再就地展开）。 */
export async function openVersion(page: Page, id: string) {
  await expect(historyRow(page, id)).toBeVisible({ timeout: 20_000 });
  await historyRow(page, id).click();
  await expect(historyDetail(page)).toHaveAttribute('data-version-id', id, { timeout: 20_000 });
  return historyDetail(page);
}
/** 经地址选中一个版本（从审计等处按标识跳来），等右栏换成它的详情。 */
export async function openVersionByAddress(page: Page, id: string) {
  await page.evaluate(version => {
    window.history.replaceState(null, '', `/my-changes/history?version=${encodeURIComponent(version)}`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, id);
  await expect(historyDetail(page)).toHaveAttribute('data-version-id', id, { timeout: 20_000 });
  return historyDetail(page);
}
/**
 * 经顶栏分支芯片的「新建分支…」在本机主干头新建一条分支（只在本机，ADMIN-US-249）：当前有未推送的修改时选「留在原分支」，
 * 等芯片显示它。先回到实体页：上下文区在实体页上方。
 */
export async function createTask(page: Page, name: string) {
  await openView(page, '分支');
  await branchChip(page).click();
  await page.getByTestId('branch-new').click();
  const dialog = page.getByTestId('branch-dialog');
  await fillSettled(dialog.getByLabel(t('分支名称'), { exact: true }), name);
  const stay = dialog.getByTestId('branch-carry-stay');
  if (await stay.count()) await stay.check();
  await dialog.getByRole('button', { name: t('新建分支'), exact: true }).click();
  // 账号在这台设备上第一次建分支要先打开团队库，与新设备首次打开同一个等待上限
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: name }), firstOpenOnNewDevice);
}
/**
 * 名称里写的状态在列表的哪一边（D-33：列表缺省只列打开的，同 GitHub 的 is:open）：已合并、已关闭的在「已关闭」，待审核、未送审的在「打开」；
 * 名称里没写状态时为 null。
 */
const listedState = (name: string | RegExp): 'open' | 'closed' | null => {
  const text = typeof name === 'string' ? name : name.source;
  const said = (words: string[]) => words.some(word => text.includes(` · ${t(word)}`));
  if (said(['已合并', '已关闭'])) return 'closed';
  return said(['待审核', '未送审']) ? 'open' : null;
};
/** 列表换到「打开」或「已关闭」：点表头的状态切换，等地址跟上。 */
async function showListState(page: Page, state: 'open' | 'closed') {
  await page.locator(`[data-testid="pulls-state"][data-state="${state}"]`).click();
  await expect(page).toHaveURL(state === 'closed' ? /\/pulls\?state=closed$/ : /\/pulls$/);
}
/**
 * 在变更请求列表（`/pulls`）里打开一条：标题链到 `/pull/:id`，可访问名称是「标题 · 状态」。名称写明已合并、已关闭的先切到「已关闭」；
 * 写明待审核、未送审的留在「打开」，等它出现（刚经命令入口建的，列表经实时通道跟上要一会儿）；名称里没写状态的两边轮流找。
 */
export async function openPr(page: Page, name: string | RegExp) {
  // 刚接受邀请或刚登录时首次载入还在进行，列表随进度重绘、点不到：先等进入工作台完成
  await enterWorkbench(page);
  await openView(page, '变更请求');
  const link = page.getByRole('link', { name, exact: true });
  // 「全部」一组读到之后状态切换才写条数
  await expect(page.locator('[data-testid="pulls-state"][data-state="open"]')).not.toHaveAttribute('data-count', '');
  const state = listedState(name);
  if (state === 'closed') await showListState(page, 'closed');
  if (state) await expect(link).toBeVisible({ timeout: 20_000 });
  else
    await expect(async () => {
      if (await link.count()) return;
      const shown = await page.locator('[data-testid="pulls-state"][aria-pressed="true"]').getAttribute('data-state');
      await showListState(page, shown === 'closed' ? 'open' : 'closed');
      await expect(link).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
  await link.click();
  await expect(page).toHaveURL(/\/pull\/[^/?]+(\?|$)/);
}
/**
 * 一条变更请求以某个状态出现在页面上（D-33：列表与详情分页，详情页上没有列表）：详情页头的标题与状态胶囊（`pr-header`、`pr-state`），
 * 或列表里那一行（标题链接的可访问名称是「标题 · 状态」）。`status` 是界面上的状态词（经 `t()`）。
 */
export function prShown(page: Page, title: string | RegExp, status: string) {
  const header = page
    .getByTestId('pr-header')
    .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    .filter({ has: page.getByTestId('pr-state').filter({ hasText: status }) });
  const name =
    typeof title === 'string' ?
      `${title} · ${status}`
    : new RegExp(`${title.source} · ${status.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  return header.or(page.getByRole('link', { name, exact: true }));
}
/**
 * 元素的位置与尺寸。`boundingBox()` 不等元素可见，而协作页是整块重画的：`toBeVisible()` 刚过、
 * 恰好撞上一次重画，就会量到 null（CI 上红过一次）。所以轮询到量出盒子为止，返回最后一次量到的。
 */
export async function boxOf(locator: Locator) {
  let box = null as Awaited<ReturnType<Locator['boundingBox']>>;
  await expect
    .poll(async () => (box = await locator.boundingBox()), { message: `${locator} 量不出位置（不可见）` })
    .not.toBeNull();
  return box!;
}
/** 把鼠标移到元素中间按下，执行 `between`（这期间页面随状态刷新重绘），再在原处松开；不用 `click()`，它按下与松开之间没有间隔。 */
export async function pressAcross(page: Page, target: Locator, between: () => Promise<void>) {
  const box = await boxOf(target);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await between();
  await page.mouse.up();
}
/** 变更请求详情的页签（D-33，GitHub 的 Conversation / Commits / Files changed）：点了等它成为当前页签、地址跟上。 */
export async function openPrTab(page: Page, tab: 'conversation' | 'commits' | 'files') {
  await page.locator(`[data-testid="pr-tab"][data-tab="${tab}"]`).click();
  await expect(page.getByTestId('pr-detail')).toHaveAttribute('data-tab', tab);
  if (tab !== 'conversation') await expect(page).toHaveURL(new RegExp(`[?&]tab=${tab}(&|$)`));
}
/**
 * 在评论框或回复框里经 `@` 提及一名成员（ADMIN-US-263 AC#8）：在正文末尾输入 `@`，从弹出的候选（`pr-mention-option`）里点选这名成员，
 * 正文末尾写成 `@邮箱 `；发表时按正文里的邮箱决定通知收件人。协作面板可能在输入与点选之间整块重绘，每次尝试都从同一份正文重新输入。
 *
 * @param textbox - 评论框或回复框
 * @param member - 被提及的成员：候选项按账号标识定位，正文里写的是邮箱
 */
export async function mentionMember(textbox: Locator, member: { id: string; email: string }) {
  const typed = (await textbox.inputValue()).trimEnd();
  const prefix = typed ? `${typed} @` : '@';
  const option = textbox
    .locator('xpath=ancestor::ui-field[1]')
    .locator(`[data-testid="pr-mention-option"][data-member-id="${member.id}"]`);
  await expect(async () => {
    await textbox.fill(prefix);
    await option.click({ timeout: 2_000 });
    await expect(textbox).toHaveValue(`${prefix}${member.email} `, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}
/**
 * 送审当前分支（ADMIN-US-262，一步完成）：经分支菜单里的主动作打开送审对话框（标题预填分支名），可选地填说明，确认后变更请求直接进入
 * 审核中、带合并预览，页面切到这条变更请求。主干保护为无需审核时同一个主动作写作「请求合并」，是同一条命令。调用前分支已推送、
 * 没有未推送的修改。
 */
export async function createPr(page: Page, description?: string) {
  await branchChip(page).click();
  const main = page.getByTestId('branch-main-action');
  await expect(main).toHaveAttribute('data-action', /^(submit|request-merge)$/);
  await main.click();
  const dialog = page.getByTestId('submit-dialog');
  if (description !== undefined) await fillSettled(dialog.getByTestId('submit-dialog-description'), description);
  await dialog.getByTestId('submit-dialog-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 对话框确认即关闭，送审命令随后发出：服务端在同一事务里生成合并预览，整轮负载下会超过默认的 5 秒
  await expect(page).toHaveURL(/\/pull\/[^/]+$/, { timeout: 80_000 });
}
/**
 * 一键合并当前分支到主干（ADMIN-US-262 步骤四；主干保护为无需审核、调用者有合并权时主动作是它，取代送审加合并）：经分支菜单里的主动作
 * 打开合并模式的对话框（标题预填分支名），确认后一条命令建变更请求、生成合并预览并合并，等芯片变为已合并。页面停在原地，本机主干
 * 不快进（本机落地随 ADMIN-US-235），要看合并带来的数据先拉取。调用前分支已推送、没有未推送的修改。
 */
export async function mergeToMain(page: Page) {
  await branchChip(page).click();
  const main = page.getByTestId('branch-main-action');
  await expect(main).toHaveAttribute('data-action', 'merge-to-main');
  await main.click();
  const dialog = page.getByTestId('submit-dialog');
  await expect(dialog).toHaveAttribute('data-mode', 'merge-to-main');
  await dialog.getByTestId('submit-dialog-confirm').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // 一条命令里生成合并预览并合并，本机随即落地到这次合并（ADMIN-US-235）：等同步组下方的落地结果；整轮负载下同样放宽到与送审相同的时间
  await expect(page.getByTestId('merge-landing-result')).toBeVisible({ timeout: 80_000 });
}
/** 顶栏「在线成员」下拉里的列表（Realtime Presence）；下拉收起时内容仍在文档里。 */
export const presence = (page: Page) => page.getByTestId('presence');
/** 在线成员列表里某个成员的那一项（含他正在查看的位置）。 */
export const presenceOf = (page: Page, userId: string) => presence(page).locator(`li[data-user-id="${userId}"]`);
/**
 * 邀请令牌只放在 URL fragment（`#join=<转义后的 JSON>`），不进查询参数，避免落入代理日志与 Referer。新邀请链接是站点根加
 * 邀请片段（ADMIN-US-237 AC#6）；`path` 可换成旧地址（`/collaboration`、`/s`），验证旧链接重定向时保留片段。
 * 阶段 M 起令牌由服务端生成（ADMIN-US-290）：`token` 是用例邀请时起的令牌名时换成服务端令牌（{@link serverToken}），夹具的令牌原样用。
 */
export function invitationLink(
  baseURL: string | undefined,
  fixture: Fixture,
  id = fixture.invitation,
  token = fixture.token,
  path = '/'
) {
  const link = new URL(path, baseURL);
  const ticket = { teamId: fixture.teamId, appId: fixture.appId, id, token: serverToken(token) };
  link.hash = `join=${encodeURIComponent(JSON.stringify(ticket))}`;
  return link.toString();
}
/**
 * 受邀人在「还不是成员」页上经落地卡片加入（ADMIN-US-245）：在粘贴框里粘贴邀请链接，卡片显示可加入之后点「加入」，等
 * 「邀请已接受」的提示与进入工作台完成。
 */
export async function accept(
  page: Page,
  fixture: Fixture,
  baseURL: string | undefined,
  id = fixture.invitation,
  token = fixture.token
) {
  // 不是成员：守卫带到「还不是成员」页（ADMIN-US-237）；等它出现再粘贴，免得粘在随即被替换的页面上（Angular 的路由会重建页面）。
  // 登录之后页面可能还会重绘或因确认身份整页重载一次，粘贴的链接随之清空：粘到卡片出现为止再点「加入」
  await expect(page.getByTestId('space-unavailable')).toHaveAttribute(
    'data-reason',
    'not-member',
    firstOpenOnNewDevice
  );
  await expect(async () => {
    await page.getByTestId('invite-paste').fill(invitationLink(baseURL, fixture, id, token));
    await expect(page.getByTestId('invite-card')).toHaveAttribute('data-state', 'joinable', { timeout: 3000 });
  }).toPass({ timeout: 20_000 });
  await page.getByTestId('invite-join').click();
  // 提示出现时服务端已建立成员关系，后续授权与审批策略才能引用该成员；再等进入工作台完成（首次载入与开库结束之后才有同步按钮）。
  // 加入之后紧接着是此设备第一次进入工作台：提示在首次载入期间才画出来，按首次打开放宽
  await expect(page.getByText(t('邀请已接受'), { exact: true })).toBeVisible(firstOpenOnNewDevice);
  await enterWorkbench(page);
}

/**
 * 已合并的分支只读留档（ADMIN-US-253 AC#3，压缩合并之后自动归档）：分支菜单里不再列出它，分支页「已归档」里有它、状态是已合并、没有切换入口。
 * 看完回到原来的页面。
 */
export async function expectMergedArchived(page: Page, name: string) {
  await branchChip(page).click();
  await expect(page.getByTestId('branch-menu').getByTestId('branch-menu-item').first()).toBeVisible();
  await expect(branchMenuItem(page, name)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.goto('/branches');
  const row = page
    .getByTestId('branches-archived')
    .getByTestId('branch-row')
    .filter({ has: page.locator('[data-user-content]', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row).toHaveAttribute('data-branch-state', 'merged', { timeout: 30_000 });
  await expect(row.getByTestId('branch-row-switch')).toHaveCount(0);
  await page.goBack();
}
