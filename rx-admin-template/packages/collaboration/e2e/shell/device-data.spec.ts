import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { roleFixture } from '../fixtures.js';
import {
  accountMenu,
  ageUnpushed,
  branchChip,
  branchMenuNames,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  fillField,
  freshOtp,
  login,
  pushBranch,
  secondTab,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 「此设备上的数据」与跨标签页的退出拦截（ADMIN-US-234 AC#2、AC#5～AC#7）的三端用例：三个 Playwright 项目跑同一份文件（AC#9），
 * 文案与 testid 相同。对话框 `device-data`，行 `device-data-row`（`data-row-kind`、`data-state`），移除后开着工作台的标签页停在
 * `space-unavailable`（`data-reason="removed"`）。本机工作台库下线之后（ADMIN-US-267 AC#2、AC#4）只列工作台副本，没有 `local` 行。
 */

const pushableBadge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const dialog = (page: Page) => page.getByTestId('device-data');
const row = (page: Page, kind: 'local' | 'workbench') =>
  dialog(page).locator(`[data-testid="device-data-row"][data-row-kind="${kind}"]`);
const removedPage = (page: Page) => page.locator('[data-testid="space-unavailable"][data-reason="removed"]');

/** 经账号菜单打开「此设备上的数据」。 */
async function openDeviceData(page: Page) {
  await accountMenu(page).click();
  await page.getByTestId('account-device-data').click();
  await expect(dialog(page)).toBeVisible();
}

/** 编辑者进入工作台，在新分支上存 `count` 条分类，都没推送。 */
async function unpushed(page: Page, branch: string, count: number) {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, branch);
  for (let index = 0; index < count; index++) await createRecord(page, '资产分类', { 分类名: `${branch}${index}` });
  await expect(pushableBadge(page)).toHaveText(String(count));
  return fixture;
}

/** 在另一个页面上打开「+ 新增」对话框、填一个字段不保存：那个标签页有未保存的输入。 */
async function unsavedForm(page: Page) {
  await entityTab(page, '资产分类');
  await editor(page)
    .getByRole('button', { name: t('+ 新增'), exact: true })
    .click();
  await fillField(page, '分类名', '还没保存');
}

/** 账号菜单里点「退出账号」，等退出确认弹出。 */
async function openSignOutConfirm(page: Page) {
  await accountMenu(page).click();
  await page
    .getByTestId('account-menu')
    .getByRole('button', { name: t('退出账号'), exact: true })
    .click();
  await expect(page.getByTestId('sign-out-confirm')).toBeVisible();
}

/** 读下载的修改清单 CSV：去掉 BOM 与表头后每行拆成单元格。 */
async function csvBody(download: { path(): Promise<string | null> }) {
  const text = await readFile((await download.path())!, 'utf8');
  expect(text.startsWith('\uFEFF')).toBe(true);
  return text
    .slice(1)
    .trimEnd()
    .split('\r\n')
    .slice(1)
    .map(line => line.split(','));
}

/** 本机存储里属于此账号的协作包键，按键名前缀（冒号之前）归类。 */
const storedKinds = (page: Page, userId: string) =>
  page.evaluate(id => {
    const kinds = new Set<string>();
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)!;
      if (key.startsWith('admin-collaboration-') && key.includes(id)) kinds.add(key.split(':')[0]);
    }
    return [...kinds];
  }, userId);

/** 仍占着工作台库的页面：本页替它持有「库开着」的共享锁（名字由 身份 × 工作台 × 应用 派生），返回放开它的函数。 */
async function holdWorkbenchOpen(page: Page, fixture: Awaited<ReturnType<typeof unpushed>>) {
  const key = JSON.stringify([fixture.accounts.editor.id, fixture.workbench.teamId, fixture.workbench.appId]);
  await page.evaluate(name => {
    void navigator.locks.request(
      name,
      { mode: 'shared' },
      () => new Promise<void>(resolve => Object.assign(window, { __releaseHeld: resolve }))
    );
  }, `admin-collaboration-space-open:${key}`);
  return () => page.evaluate(() => (window as unknown as { __releaseHeld: () => void }).__releaseHeld());
}

test('打开「此设备上的数据」：只列当前账号的工作台副本（未推送 3 项、正常、上次打开时间），没有本机数据那一行，顶部是站点占用的估算；移除工作台副本前确认框写明将永久丢失 3 项，移除后那一行消失，当前页停在说明页不自动重新载入；点「重新载入」后重新载入云端数据，↑N 为 0（AC#5）', async ({
  page
}) => {
  await unpushed(page, '移除副本', 3);
  await openDeviceData(page);
  await expect(row(page, 'local')).toHaveCount(0);
  await expect(row(page, 'workbench')).toHaveAttribute('data-state', 'normal');
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '3');
  await expect(row(page, 'workbench')).toContainText(t('上次打开：{v0}', { v0: '' }).trim());
  await expect(dialog(page).getByTestId('device-data-usage')).toContainText('MB');
  await row(page, 'workbench').getByTestId('device-data-remove').click();
  const confirm = page.getByTestId('device-data-remove-confirm');
  await expect(confirm.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '3');
  await confirm.getByTestId('device-data-confirm').click();
  await expect(dialog(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 20_000 });
  await expect(row(page, 'workbench')).toHaveCount(0);
  await expect(row(page, 'local')).toHaveCount(0);
  await dialog(page).getByTestId('device-data-close').click();
  await expect(removedPage(page)).toBeVisible();
  // 不自动重新载入：等一会儿仍停在说明页
  await page.waitForTimeout(1500);
  await expect(removedPage(page)).toBeVisible();
  await removedPage(page).getByTestId('space-unavailable-reload').click();
  await enterWorkbench(page);
  await expect(pushableBadge(page)).toHaveCount(0);
});

test('移除工作台副本前可先导出修改清单，顶部写明站点占用是整个站点的估算；移除后工作台的本机分支记录、需要处理条目、最近活动与未推送提醒一并清除（AC#5）', async ({
  page
}) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  const { id: userId } = fixture.accounts.editor;
  const { teamId, appId } = fixture.workbench;
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '清除核对');
  await createRecord(page, '资产分类', { 分类名: '已推送' });
  // 推送一轮留下最近活动，再存 3 项未推送修改
  await pushBranch(page);
  for (const name of ['清除一', '清除二', '清除三']) await createRecord(page, '资产分类', { 分类名: name });
  await expect(pushableBadge(page)).toHaveText('3');
  // 需要处理的落盘条目（只有本机知道的事实）与停留已久的未推送修改（长期未推送提醒的依据）
  await page.evaluate(
    ({ userId, teamId, appId }) => {
      const item = {
        id: 'e2e-device-data-seed',
        kind: 'diverged',
        branchId: null,
        branchName: null,
        createdAt: Date.now(),
        reason: '推送被拒：云端有新版本',
        actions: [{ id: 'fork', label: '另存为新分支', online: true }],
        details: [],
        blocks: false,
        relatesTo: null
      };
      localStorage.setItem(
        `admin-collaboration-attention-v1:${JSON.stringify([userId, teamId, appId])}:${item.id}`,
        JSON.stringify(item)
      );
    },
    { userId, teamId, appId }
  );
  await ageUnpushed(page, 9);
  const before = await storedKinds(page, userId);
  for (const kind of ['branch-v1', 'workbench-v1', 'attention-v1', 'activity-v1'])
    expect(before).toContain(`admin-collaboration-${kind}`);
  await openDeviceData(page);
  // 顶部是站点占用的估算，写明是整个站点
  await expect(dialog(page).getByTestId('device-data-usage')).toContainText('MB');
  await expect(dialog(page).getByTestId('device-data-usage')).toContainText('整个站点的估算');
  await row(page, 'workbench').getByTestId('device-data-remove').click();
  const confirm = page.getByTestId('device-data-remove-confirm');
  await expect(confirm.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '3');
  // 移除之前可先导出：一个文件、3 条未推送记录，导出不移除任何东西
  const [download] = await Promise.all([page.waitForEvent('download'), confirm.getByTestId('unpushed-export').click()]);
  const body = await csvBody(download);
  expect(new Set(body.map(cells => cells[2]))).toEqual(new Set(['清除一', '清除二', '清除三']));
  await expect(confirm).toBeVisible();
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '3');
  await confirm.getByTestId('device-data-confirm').click();
  await expect(dialog(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 20_000 });
  // 本机记录里这个工作台的分支条目、工作台级的键、需要处理条目与最近活动都清掉了
  await expect
    .poll(async () => {
      const kinds = await storedKinds(page, userId);
      return ['branch-v1', 'workbench-v1', 'attention-v1', 'activity-v1'].filter(kind =>
        kinds.includes(`admin-collaboration-${kind}`)
      );
    })
    .toEqual([]);
  await dialog(page).getByTestId('device-data-close').click();
  await expect(removedPage(page)).toBeVisible();
  // 未推送提醒也没了：重新载入后工作台没有未推送修改，没有长期未推送提醒，也没有「只存在于此设备」
  await removedPage(page).getByTestId('space-unavailable-reload').click();
  await enterWorkbench(page);
  await expect(pushableBadge(page)).toHaveCount(0);
  await expect(page.getByTestId('stale-reminder')).toHaveCount(0);
  await expect(page.getByTestId('unpushed-device-only')).toHaveCount(0);
});

test('退出确认里的「此设备上的数据」入口：点它收起确认框并打开此设备上的数据，账号未退出，列表里工作台副本仍带着 2 项未推送修改，可从那里「全部移除并退出」（AC#1）', async ({
  page
}) => {
  await unpushed(page, '退出前去看', 2);
  await openSignOutConfirm(page);
  const confirm = page.getByTestId('sign-out-confirm');
  await confirm.getByTestId('sign-out-device-data').click();
  await expect(confirm).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '2');
  await expect(dialog(page).getByTestId('device-data-remove-all')).toBeVisible();
  await dialog(page).getByTestId('device-data-close').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(accountMenu(page)).toBeVisible();
  await expect(page).not.toHaveURL(/\/login/);
  await expect(pushableBadge(page)).toHaveText('2');
});

test('工作台在另一个标签页开着：确认框写明有 1 个标签页会离开；确认后它离开工作台的页面、停在同一张说明页且不自动重新载入，随后移除完成（AC#6）', async ({
  page
}) => {
  await unpushed(page, '两个标签页', 1);
  const other = await secondTab(page);
  await expect(pushableBadge(other)).toHaveText('1', { timeout: 20_000 });
  await openDeviceData(page);
  await row(page, 'workbench').getByTestId('device-data-remove').click();
  const confirm = page.getByTestId('device-data-remove-confirm');
  await expect(confirm.getByTestId('device-data-remove-tabs')).toHaveAttribute('data-tabs', '1');
  await confirm.getByTestId('device-data-confirm').click();
  await expect(dialog(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 20_000 });
  await expect(removedPage(other)).toBeVisible();
  await other.waitForTimeout(1500);
  await expect(removedPage(other)).toBeVisible();
});

test('另一个标签页的表单有未保存的输入：移除被拦下并指出那个页面，副本不变；那个标签页的输入还在（AC#6）', async ({
  page
}) => {
  await unpushed(page, '有未保存输入', 1);
  const other = await secondTab(page);
  await unsavedForm(other);
  const path = new URL(other.url()).pathname;
  await openDeviceData(page);
  await row(page, 'workbench').getByTestId('device-data-remove').click();
  await expect(dialog(page).getByTestId('device-data-blocked')).toContainText(path);
  await expect(page.getByTestId('device-data-remove-confirm')).toHaveCount(0);
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '1');
  await expect(other.getByRole('group', { name: t('分类名') }).locator('input')).toHaveValue('还没保存');
});

test('仍有页面开着工作台的库（没有应答离开）：不发出删除，提示移除未完成并写明原因与下一步，副本与本机记录原样、当前页回到工作台、修改仍在；放开之后重试成功（AC#6）', async ({
  page
}) => {
  const fixture = await unpushed(page, '删库失败', 2);
  // 另一个页面开着这个工作台的库、不应答离开
  const release = await holdWorkbenchOpen(page, fixture);
  await openDeviceData(page);
  await row(page, 'workbench').getByTestId('device-data-remove').click();
  await page.getByTestId('device-data-remove-confirm').getByTestId('device-data-confirm').click();
  await expect(row(page, 'workbench')).toHaveAttribute('data-state', 'failed', { timeout: 20_000 });
  await expect(dialog(page).getByTestId('device-data-failure')).toContainText(
    t('工作台仍在其他标签页里开着：关闭那些标签页后重试')
  );
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '2');
  // 副本原样保留：当前页回到工作台，修改仍在
  await expect(removedPage(page)).toHaveCount(0, { timeout: 20_000 });
  await expect(pushableBadge(page)).toHaveText('2', { timeout: 20_000 });
  await release();
  await row(page, 'workbench').getByTestId('device-data-retry').click();
  await expect(dialog(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 20_000 });
  await expect(row(page, 'workbench')).toHaveCount(0);
});

test('离线时也可以移除工作台副本：确认框另写明再次进入工作台需要联网（AC#6）', async ({ page }) => {
  await unpushed(page, '离线移除', 1);
  await page.context().setOffline(true);
  await openDeviceData(page);
  await row(page, 'workbench').getByTestId('device-data-remove').click();
  const confirm = page.getByTestId('device-data-remove-confirm');
  await expect(confirm.getByTestId('device-data-remove-offline')).toBeVisible();
  await confirm.getByTestId('device-data-confirm').click();
  await expect(dialog(page).getByTestId('device-data-removed')).toBeVisible({ timeout: 20_000 });
  await page.context().setOffline(false);
});

test('全部移除并退出：二次确认只列工作台副本（3 项），没有本机数据那一项、不提旧本机库；确认后回到登录页，同一账号重新登录后工作台需重新载入、↑N 为 0（AC#7）', async ({
  page
}) => {
  const fixture = await unpushed(page, '全部移除', 3);
  await openDeviceData(page);
  await dialog(page).getByTestId('device-data-remove-all').click();
  const confirm = page.getByTestId('device-data-remove-all-confirm');
  const items = confirm.getByTestId('device-data-remove-all-item');
  await expect(items).toHaveCount(1);
  await expect(items.nth(0)).toHaveAttribute('data-row-kind', 'workbench');
  await expect(items.nth(0)).toHaveAttribute('data-unpushed', '3');
  await expect(confirm).not.toContainText(t('此前版本留下的设备共用本机库不在移除范围'));
  await confirm.getByTestId('device-data-confirm').click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
  await login(page, await freshOtp(page.request, fixture.accounts.editor));
  await enterWorkbench(page);
  await expect(pushableBadge(page)).toHaveCount(0);
});

test('全部移除并退出的二次确认：给出导出的入口，没有「先去备份」、没有本机数据那一项；导出不移除任何东西；确认后回到登录页、此账号的本机记录清空，同一账号重新登录后工作台需重新载入（AC#7）', async ({
  page
}) => {
  const fixture = await unpushed(page, '全部移除备份', 3);
  await openDeviceData(page);
  await dialog(page).getByTestId('device-data-remove-all').click();
  const confirm = page.getByTestId('device-data-remove-all-confirm');
  await expect(confirm.locator('[data-testid="device-data-remove-all-item"][data-row-kind="local"]')).toHaveCount(0);
  await expect(confirm.getByTestId('device-data-backup')).toHaveCount(0);
  // 先导出：一个文件、3 条未推送记录，导出不移除任何东西
  const [download] = await Promise.all([page.waitForEvent('download'), confirm.getByTestId('unpushed-export').click()]);
  expect(new Set((await csvBody(download)).map(cells => cells[2]))).toEqual(
    new Set(['全部移除备份0', '全部移除备份1', '全部移除备份2'])
  );
  await expect(confirm).toBeVisible();
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '3');
  // 确认后全部移除并退出
  await confirm.getByTestId('device-data-confirm').click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
  // 此账号在此设备上的本机记录与偏好都清掉了
  const leftover = (await storedKinds(page, fixture.accounts.editor.id)).filter(kind =>
    [
      'admin-collaboration-branch-v1',
      'admin-collaboration-workbench-v1',
      'admin-collaboration-attention-v1',
      'admin-collaboration-activity-v1',
      'admin-collaboration-persistence'
    ].includes(kind)
  );
  expect(leftover).toEqual([]);
  // 同一账号重新登录：工作台重新载入、↑N 为 0
  await login(page, await freshOtp(page.request, fixture.accounts.editor));
  await enterWorkbench(page);
  await expect(pushableBadge(page)).toHaveCount(0);
});

test('全部移除时工作台副本移除失败（仍有页面开着它的库）：停在该项并逐项显示结果，账号不退出；放开之后从失败的那一项重试，完成后回到登录页（AC#7）', async ({
  page
}) => {
  const fixture = await unpushed(page, '全部移除失败', 2);
  const release = await holdWorkbenchOpen(page, fixture);
  await openDeviceData(page);
  await dialog(page).getByTestId('device-data-remove-all').click();
  await page.getByTestId('device-data-remove-all-confirm').getByTestId('device-data-confirm').click();
  const steps = dialog(page).getByTestId('device-data-step');
  const step = (name: string) => dialog(page).locator(`[data-testid="device-data-step"][data-step="${name}"]`);
  await expect(step('workbench')).toHaveAttribute('data-state', 'failed', { timeout: 20_000 });
  await expect(step('workbench')).toContainText(t('工作台仍在其他标签页里开着：关闭那些标签页后重试'));
  // 逐项显示：失败的那一项之后的几步还没做，账号未退出
  await expect(steps).toHaveCount(3);
  for (const name of ['records', 'logout']) await expect(step(name)).toHaveAttribute('data-state', 'pending');
  await expect(page).not.toHaveURL(/\/login/);
  await expect(accountMenu(page)).toBeVisible();
  // 副本原样保留：修改仍在
  await expect(pushableBadge(page)).toHaveText('2', { timeout: 20_000 });
  await release();
  await step('workbench').getByTestId('device-data-retry').click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
});

test('另一个标签页的表单有未保存的输入时退出账号：被拦下并指出是哪个页面，那个标签页的输入不丢、账号未退出（AC#2）', async ({
  page
}) => {
  await unpushed(page, '退出拦截', 1);
  const other = await secondTab(page);
  await unsavedForm(other);
  const path = new URL(other.url()).pathname;
  await accountMenu(page).click();
  await page
    .getByTestId('account-menu')
    .getByRole('button', { name: t('退出账号'), exact: true })
    .click();
  await expect(page.getByTestId('account-menu')).toContainText(path, { timeout: 10_000 });
  await expect(page.getByTestId('sign-out-confirm')).toHaveCount(0);
  await expect(accountMenu(page)).toBeVisible();
  await expect(other.getByRole('group', { name: t('分类名') }).locator('input')).toHaveValue('还没保存');
});

test('同一浏览器先后登录账号 A（有 2 项未推送修改）与账号 B：A 清理并退出时清除 A 的本机记录；B 的「此设备上的数据」只有自己的副本、看不到 A 的项数也不能移除 A 的数据，B 退出时不弹退出确认；A 重新登录后只在此设备的分支与未推送的修改都不恢复（AC#9）', async ({
  page
}) => {
  const fixture = await unpushed(page, '账号甲的修改', 2);
  const signOut = async () => {
    await accountMenu(page).click();
    await page
      .getByTestId('account-menu')
      .getByRole('button', { name: t('退出账号'), exact: true })
      .click();
  };
  await signOut();
  await page.getByTestId('sign-out-confirm').getByTestId('sign-out-anyway').click();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
  // 清理并退出：A 在此设备上的本机分支记录与工作台记录都清掉了
  const leftover = (await storedKinds(page, fixture.accounts.editor.id)).filter(kind =>
    ['admin-collaboration-branch-v1', 'admin-collaboration-workbench-v1'].includes(kind)
  );
  expect(leftover).toEqual([]);
  // 账号 B：进入工作台得到自己的副本（没有未推送修改）
  await login(page, fixture.accounts.merger);
  await enterWorkbench(page);
  await openDeviceData(page);
  await expect(row(page, 'workbench')).toHaveCount(1);
  await expect(row(page, 'workbench')).toHaveAttribute('data-unpushed', '0');
  await expect(dialog(page).locator('[data-unpushed="2"]')).toHaveCount(0);
  await dialog(page).getByTestId('device-data-close').click();
  // B 退出：B 自己没有未推送修改，A 的不计入，不弹退出确认
  await signOut();
  await expect(page).toHaveURL(/\/login\?redirect=/, { timeout: 30_000 });
  await expect(page.getByTestId('sign-out-confirm')).toHaveCount(0);
  // A 重新登录：那条分支从未推送、只在此设备，随 A 的退出与 2 项修改一起清除，不恢复
  await login(page, await freshOtp(page.request, fixture.accounts.editor));
  await enterWorkbench(page);
  await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
  expect(await branchMenuNames(page)).not.toContain('账号甲的修改');
  await expect(pushableBadge(page)).toHaveCount(0);
});
