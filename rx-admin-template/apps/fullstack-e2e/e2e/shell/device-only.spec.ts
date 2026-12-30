import { roleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  accountMenu,
  ageUnpushed,
  branchChip,
  createRecord,
  createTask,
  enterWorkbench,
  firstOpenOnNewDevice,
  freshOtp,
  login,
  openBranch,
  openView,
  pushBranch,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 只在此设备的内容（ADMIN-US-234）的三端用例：三个 Playwright 项目跑同一份文件（AC#9），文案与 testid 相同。
 * 导出按钮一律 `unpushed-export`（退出确认、「此设备上的数据」与长期未推送的提醒里；「我的修改」页的表头不再有下载按钮，2026-12-10 用户拍板）。
 */

const myChanges = (page: Page) => page.getByTestId('my-changes');
const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');

/** 经侧栏打开「我的修改」，等清单载入完。 */
async function openMyChanges(page: Page) {
  await openView(page, '我的修改');
  await expect(myChanges(page)).toBeVisible();
  await expect(myChanges(page).locator('[data-loading]')).toHaveCount(0);
}

test('已推送过的分支另有 2 项未推送修改：芯片显示「未推送 2」、分支状态仍是已推送；「我的修改」页不写「只存在于此设备」的说明（2026-12-10 用户拍板：界面上的提示少一点）；推送后芯片不再写未推送，再保存 1 项后重新写「未推送 1」（AC#3）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '只在此设备');
  await createRecord(page, '资产分类', { 分类名: '起点' });
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '甲' });
  await createRecord(page, '资产分类', { 分类名: '乙' });
  await expect(branchChip(page)).toContainText(t('未推送 {v0}', { v0: 2 }));
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'pushed');
  // 「我的修改」页不写「未推送 n 项，只存在于此设备」：未推送的条数在芯片、顶栏与侧栏的徽标上，页面上不再重复说明
  await openMyChanges(page);
  await expect(myChanges(page).getByTestId('unpushed-device-only')).toHaveCount(0);
  await pushBranch(page);
  await expect(branchChip(page)).not.toContainText(t('未推送'));
  await createRecord(page, '资产分类', { 分类名: '丙' });
  await expect(branchChip(page)).toContainText(t('未推送 {v0}', { v0: 1 }));
});

test('有两条分支各有未推送修改时退出账号：确认框列出将清理的修改；取消不变；先去推送不清理；清理并退出后本机数据删除（AC#1）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '分支甲');
  for (const name of ['甲一', '甲二', '甲三']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('3');
  await createTask(page, '分支乙');
  await createRecord(page, '资产分类', { 分类名: '乙一' });
  await expect(pushableBadge(page)).toHaveText('1');
  const confirm = page.getByTestId('sign-out-confirm');
  const signOut = async () => {
    await accountMenu(page).click();
    await page
      .getByTestId('account-menu')
      .getByRole('button', { name: t('退出账号'), exact: true })
      .click();
    await expect(confirm).toBeVisible();
  };
  await signOut();
  const rows = confirm.getByTestId('sign-out-confirm-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-unpushed', '3');
  await expect(rows.nth(0)).toContainText('分支甲');
  await expect(rows.nth(1)).toHaveAttribute('data-unpushed', '1');
  await expect(rows.nth(1)).toContainText('分支乙');
  await expect(confirm).toContainText(
    t(
      '这些修改只保存在此设备，其他设备看不到；退出会清除此设备上的当前账号数据，未推送修改将永久丢失，已推送的内容可重新登录后从云端恢复。'
    )
  );
  await confirm.getByTestId('sign-out-cancel').click();
  await expect(confirm).toHaveCount(0);
  await expect(accountMenu(page)).toBeVisible();
  await expect(pushableBadge(page)).toHaveText('1');
  await signOut();
  await confirm.getByTestId('sign-out-goto-push').click();
  await expect(page).toHaveURL(/\/my-changes(\?|$)/);
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '分支甲' }), { timeout: 20_000 });
  await expect(myChanges(page).getByTestId('my-changes-row')).toHaveCount(3);
  await expect(accountMenu(page)).toBeVisible();
  await signOut();
  await confirm.getByTestId('sign-out-anyway').click();
  await expect(page.getByTestId('device-data')).toBeVisible();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
  const remaining = await page.evaluate(async userId => {
    const prefix = `admin-collaboration-branch-v1:${JSON.stringify([userId]).slice(0, -1)},`;
    return {
      branches: Object.keys(localStorage).filter(key => key.startsWith(prefix)),
      workbench: localStorage.getItem(`admin-collaboration-workbench-v1:${JSON.stringify([userId])}`),
      databases: (await indexedDB.databases())
        .map(database => database.name ?? '')
        .filter(name => /-[0-9a-f]{20}@0_1\.sqlite\.db$/.test(name))
    };
  }, fixture.accounts.editor.id);
  expect(remaining).toEqual({ branches: [], workbench: null, databases: [] });
  await login(page, await freshOtp(page.request, fixture.accounts.editor));
  await enterWorkbench(page);
  await expect(pushableBadge(page)).toHaveCount(0);
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
});

test('设备离线且有未推送修改时退出账号：确认框写明退出会删除未推送修改；「先去推送」停用、点了不动并读出原因，取消与导出可用；取消后账号与修改不变（AC#2）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '离线退出');
  for (const name of ['离线甲', '离线乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('2');
  const confirm = page.getByTestId('sign-out-confirm');
  await page.context().setOffline(true);
  try {
    await accountMenu(page).click();
    await page
      .getByTestId('account-menu')
      .getByRole('button', { name: t('退出账号'), exact: true })
      .click();
    await expect(confirm).toBeVisible();
    await expect(confirm.getByTestId('sign-out-confirm-row')).toHaveCount(1);
    await expect(confirm.getByTestId('sign-out-confirm-row')).toHaveAttribute('data-unpushed', '2');
    const reason = t('当前离线，不能推送；未推送的修改会在退出时删除');
    await expect(confirm).toContainText(reason);
    // 「先去推送」停用但仍可聚焦，描述指向写明原因的那一句；点它不动
    const push = confirm.getByTestId('sign-out-goto-push');
    await expect(push).toHaveAttribute('aria-disabled', 'true');
    const described = await push.getAttribute('aria-describedby');
    await expect(page.locator(`[id="${described}"]`)).toHaveText(reason);
    await push.click({ force: true });
    await expect(confirm).toBeVisible();
    await expect(page).not.toHaveURL(/\/my-changes(\?|$)/);
    // 其余动作可用
    await expect(confirm.getByTestId('sign-out-cancel')).toBeEnabled();
    await expect(confirm.getByTestId('unpushed-export')).toBeEnabled();
    await expect(confirm.getByTestId('sign-out-anyway')).toBeEnabled();
    await expect(confirm.getByTestId('sign-out-anyway')).not.toHaveAttribute('aria-disabled', 'true');
    await confirm.getByTestId('sign-out-cancel').click();
    await expect(confirm).toHaveCount(0);
    await expect(accountMenu(page)).toBeVisible();
    await expect(pushableBadge(page)).toHaveText('2');
  } finally {
    await page.context().setOffline(false);
  }
});

/**
 * 页面加载前替换持久存储接口（AC#10）：用例不依赖真实浏览器的决定。`grant` 是每次申请的结果；获准之后 `persisted()` 返回 true。
 * 申请次数与获准状态记在会话存储里，跨整页重新载入保留。
 */
async function stubPersistence(page: Page, grant: boolean) {
  await page.addInitScript(granted => {
    const read = () => Number(sessionStorage.getItem('e2e-persist-calls') ?? '0');
    Object.defineProperty(navigator.storage, 'persisted', {
      configurable: true,
      value: async () => sessionStorage.getItem('e2e-persisted') === 'true'
    });
    Object.defineProperty(navigator.storage, 'persist', {
      configurable: true,
      value: async () => {
        sessionStorage.setItem('e2e-persist-calls', String(read() + 1));
        if (granted) sessionStorage.setItem('e2e-persisted', 'true');
        return granted;
      }
    });
  }, grant);
}

/** 到目前为止申请持久存储的次数。 */
const persistCalls = (page: Page) => page.evaluate(() => Number(sessionStorage.getItem('e2e-persist-calls') ?? '0'));

test('浏览器拒绝持久存储：首次进入工作台申请一次，↑N 从 0 变为正数时再申请；「我的修改」页不写可能被自动清理（2026-12-10 用户拍板），这句写在「此设备上的数据」顶部；推送后再保存时又申请一次，保存与推送不受影响（AC#10）', async ({
  page
}) => {
  await stubPersistence(page, false);
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await expect.poll(() => persistCalls(page)).toBeGreaterThanOrEqual(1);
  const entered = await persistCalls(page);
  await createTask(page, '持久存储被拒');
  await createRecord(page, '资产分类', { 分类名: '第一条' });
  await expect.poll(() => persistCalls(page)).toBe(entered + 1);
  await createRecord(page, '资产分类', { 分类名: '第二条' });
  await expect(pushableBadge(page)).toHaveText('2');
  // 「我的修改」页不写可能被自动清理，也不写「未推送 n 项，只存在于此设备」：这页上提示要少，风险说明只在「此设备上的数据」顶部
  await openMyChanges(page);
  await expect(myChanges(page).getByTestId('storage-persistence')).toHaveCount(0);
  await expect(myChanges(page).getByTestId('unpushed-device-only')).toHaveCount(0);
  expect(await persistCalls(page)).toBe(entered + 1);
  await pushBranch(page);
  await createRecord(page, '资产分类', { 分类名: '推送后' });
  await expect.poll(() => persistCalls(page)).toBe(entered + 2);
  // 「此设备上的数据」顶部写同一句
  await accountMenu(page).click();
  await page.getByTestId('account-device-data').click();
  const top = page.getByTestId('device-data').getByTestId('storage-persistence');
  await expect(top).toHaveAttribute('data-persisted', 'false');
  await expect(top).toHaveText(t('浏览器可能在存储紧张或长期未使用时自动清理此设备的数据'));
});

test('浏览器授予持久存储：首次进入工作台申请一次即获准，之后保存修改不再申请；「我的修改」页不写可能被自动清理（AC#10）', async ({
  page
}) => {
  await stubPersistence(page, true);
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await expect.poll(() => persistCalls(page)).toBe(1);
  await createTask(page, '持久存储获准');
  await createRecord(page, '资产分类', { 分类名: '获准后' });
  await expect(pushableBadge(page)).toHaveText('1');
  await openMyChanges(page);
  await expect(myChanges(page).getByTestId('unpushed-device-only')).toHaveCount(0);
  await expect(myChanges(page).getByTestId('storage-persistence')).toHaveCount(0);
  expect(await persistCalls(page)).toBe(1);
  // 「此设备上的数据」写明不会被浏览器自动清理、主动清除站点数据仍会丢失
  await accountMenu(page).click();
  await page.getByTestId('account-device-data').click();
  const top = page.getByTestId('device-data').getByTestId('storage-persistence');
  await expect(top).toHaveAttribute('data-persisted', 'true');
  await expect(top).toHaveText(t('此设备的数据不会被浏览器自动清理；主动清除站点数据仍会丢失'));
});

test('从退出确认里导出修改清单：一个文件覆盖两条分支、共涉及 4 条记录，「分支」列区分两条分支；导出前后当前分支不变，修改与计数不变（AC#4、AC#1）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '导出甲');
  for (const name of ['甲一', '甲二', '甲三']) await createRecord(page, '资产分类', { 分类名: name });
  await createTask(page, '导出乙');
  await createRecord(page, '资产分类', { 分类名: '乙一' });
  await expect(pushableBadge(page)).toHaveText('1');
  await accountMenu(page).click();
  await page
    .getByTestId('account-menu')
    .getByRole('button', { name: t('退出账号'), exact: true })
    .click();
  const confirm = page.getByTestId('sign-out-confirm');
  await expect(confirm).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), confirm.getByTestId('unpushed-export').click()]);
  const text = await readFile((await download.path())!, 'utf8');
  const body = text
    .slice(1)
    .trimEnd()
    .split('\r\n')
    .slice(1)
    .map(line => line.split(','));
  expect(new Set(body.map(cells => cells[0]))).toEqual(new Set(['导出甲', '导出乙']));
  expect(new Set(body.map(cells => `${cells[0]}/${cells[2]}`)).size).toBe(4);
  await confirm.getByTestId('sign-out-cancel').click();
  await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '导出乙' }));
  await expect(pushableBadge(page)).toHaveText('1');
  await openBranch(page, '导出甲');
  await expect(pushableBadge(page)).toHaveText('3');
});

test('有修改保存后超过 7 天还没推送：打开应用时页面顶部提示一次，写明项数与停留天数；选稍后之后同一天再打开不再弹出，次日再弹；去推送到「我的修改」页，那里常驻同一条提醒；状态标识的读屏描述带上它、文字不变（AC#8）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '长期未推送');
  for (const name of ['旧甲', '旧乙']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('2');
  const banner = page.locator('[data-placement="banner"] [data-testid="stale-reminder"]');
  // 2 天：没到阈值，不提醒
  await ageUnpushed(page, 2);
  await page.reload();
  await expect(accountMenu(page)).toBeVisible();
  await expect(banner).toHaveCount(0);
  await ageUnpushed(page, 9);
  await page.reload();
  await expect(banner).toHaveAttribute('data-unpushed', '2');
  await expect(banner).toHaveAttribute('data-days', '9');
  await expect(banner).toContainText(
    t('有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备', { v0: 2, v1: 9 })
  );
  await banner.getByTestId('stale-reminder-later').click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(accountMenu(page)).toBeVisible();
  await expect(banner).toHaveCount(0);
  // 次日：「稍后」记下的本机日期改成昨天
  await page.evaluate(() => {
    const yesterday = new Date(Date.now() - 86_400_000);
    const date = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)!;
      if (key.startsWith('admin-collaboration-stale-later:')) localStorage.setItem(key, date);
    }
  });
  await page.reload();
  await expect(banner).toBeVisible();
  await banner.getByTestId('stale-reminder-push').click();
  await expect(page).toHaveURL(/\/my-changes(\?|$)/);
  await expect(banner).toHaveCount(0);
  await expect(myChanges(page).getByTestId('stale-reminder')).toContainText(
    t('有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备', { v0: 2, v1: 9 })
  );
  const status = page.getByTestId('sync-status');
  await expect(status).toHaveText(t('在线'));
  const described = await status.getAttribute('aria-describedby');
  await expect(page.locator(`[id="${described}"]`)).toContainText(
    t('有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备', { v0: 2, v1: 9 })
  );
});

test(
  '阈值配置为 1 天（用例构建的阈值开关代替二次开发者改 app.config.json）：修改停留 2 天就提醒；推送之后提醒从顶部、「我的修改」页与读屏描述里消失；再保存并停留 2 天后又提醒，放弃修改之后同样消失（AC#8）',
  { tag: '@local-fixture' },
  async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('admin-e2e.stale-unpushed-days', '1'));
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '一天阈值');
    for (const name of ['阈值甲', '阈值乙']) await createRecord(page, '资产分类', { 分类名: name });
    await expect(pushableBadge(page)).toHaveText('2');
    const banner = page.locator('[data-placement="banner"] [data-testid="stale-reminder"]');
    const reminder = t('有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备', { v0: 2, v1: 2 });
    await ageUnpushed(page, 2);
    await page.reload();
    await expect(banner).toHaveAttribute('data-days', '2');
    await expect(banner).toContainText(reminder);
    await banner.getByTestId('stale-reminder-push').click();
    await expect(myChanges(page).getByTestId('stale-reminder')).toContainText(reminder);
    const status = page.getByTestId('sync-status');
    const described = await status.getAttribute('aria-describedby');
    await expect(page.locator(`[id="${described}"]`)).toContainText(reminder);
    // 刷新后的进入还在收尾时同步按钮按「正在进入工作台」停用：等它成为可用的推送
    await expect(syncGroup(page).getByTestId('sync-action')).toHaveAttribute(
      'data-action',
      'push',
      firstOpenOnNewDevice
    );
    await pushBranch(page);
    await expect(pushableBadge(page)).toHaveCount(0);
    await expect(page.getByTestId('stale-reminder')).toHaveCount(0);
    const describedAfter = await status.getAttribute('aria-describedby');
    if (describedAfter) await expect(page.locator(`[id="${describedAfter}"]`)).not.toContainText(reminder);
    // 再保存 1 项、停留 2 天：又提醒；放弃修改之后提醒消失
    await createRecord(page, '资产分类', { 分类名: '阈值丙' });
    await expect(pushableBadge(page)).toHaveText('1');
    await ageUnpushed(page, 2);
    await page.reload();
    const again = t('有 {v0} 项修改已在此设备上停留 {v1} 天未推送，只存在于此设备', { v0: 1, v1: 2 });
    await expect(banner).toContainText(again);
    // 顶部那次提示是打开时的一次性提示，选「稍后」收起；之后看「我的修改」页常驻的那条与读屏描述
    await banner.getByTestId('stale-reminder-later').click();
    await openMyChanges(page);
    await expect(myChanges(page).getByTestId('stale-reminder')).toContainText(again);
    await myChanges(page).getByTestId('my-changes-discard').click();
    await page.getByTestId('my-changes-discard-dialog').getByTestId('my-changes-discard-confirm').click();
    await expect(pushableBadge(page)).toHaveCount(0);
    await expect(page.getByTestId('stale-reminder')).toHaveCount(0);
    const describedLast = await status.getAttribute('aria-describedby');
    if (describedLast) await expect(page.locator(`[id="${describedLast}"]`)).not.toContainText(again);
  }
);
