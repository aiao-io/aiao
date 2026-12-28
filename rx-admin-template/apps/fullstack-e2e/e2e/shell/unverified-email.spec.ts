import { fixtures, roleFixture, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, test, type APIRequestContext, type Download, type Page } from '@playwright/test';
import {
  accountMenu,
  createRecord,
  createTask,
  enterWorkbench,
  expectList,
  freshOtp,
  login,
  rows,
  runSyncCheck,
  scope,
  submitLogin,
  syncGroup,
  t
} from '../support/index.js';

/**
 * ADMIN-US-280：读取判定与授权函数同口径——邮箱未验证的成员读不到工作台数据。
 *
 * 真实的验证码登录会把邮箱重新标为已验证，所以账号都在登录之后由夹具改成未验证（`/__email-confirmed`，本机一次性栈与已部署目标都提供）。
 * - AC#6：重新确认身份（联网刷新、重开浏览器）时会话层拒绝邮箱未验证的会话、回到登录页，此设备上不再有这个账号的会话，工作台副本锁定
 *   （副本与未推送的修改留在此设备上）；用验证码重新登录即重新验证，回到工作台，副本解锁，成员行与权限不变。「重开浏览器」是关掉整个
 *   浏览器（持久化的资料目录）、再用同一个目录启动：本机存储都在，内存里的状态都没了。登录页上没有账号菜单、打不开「此设备上的数据」：
 *   刷新与重开之后读那一行所依据的本机分支记录（全部锁定）；验证码登录之后、读到工作台清单（确认仍有权限）之前打开它，那一行为已锁定，
 *   进入工作台之后恢复正常。
 * - AC#9：会话尚未重新确认的这一段。打开过工作台的一人按失去查看权处理：无权访问页，副本锁定，未推送的修改保留，导不出；还没有进入过
 *   工作台的另一人（登录之后外壳要先读到工作台清单才进入工作台，这一读在邮箱改成未验证之前一直扣着，此设备上没有他的副本）停在
 *   「还不是成员」页；两人都看不到工作台数据；刷新之后回到登录页。
 * 三端跑同一份用例（项目 react / angular / vue），结果、文案与 testid 一致。
 */
async function setEmailConfirmed(request: APIRequestContext, userId: string, confirmed: boolean) {
  const response = await request.get(`${fixtures}/__email-confirmed?userId=${userId}&confirmed=${confirmed ? 1 : 0}`);
  expect(response.ok()).toBe(true);
}
/** 全局登录页（ADMIN-US-201）：地址是 /login，没有工作台的任何内容。 */
async function expectLoginPage(page: Page) {
  await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 30_000 });
  await expect(page.getByLabel(t('验证码'), { exact: true })).toBeVisible();
  await expect(page.getByTestId('space-entities')).toHaveCount(0);
}
const entityPage = '/entities/assets/AssetCategory';
const noAccess = (page: Page) => page.locator('[data-testid="space-unavailable"][data-reason="no-access"]');
const notMember = (page: Page) => page.locator('[data-testid="space-unavailable"][data-reason="not-member"]');
const pushable = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const deviceData = (page: Page) => page.getByTestId('device-data');
const workbenchCopy = (page: Page) =>
  deviceData(page).locator('[data-testid="device-data-row"][data-row-kind="workbench"]');

/** 经账号菜单打开「此设备上的数据」。 */
async function openDeviceData(page: Page) {
  await accountMenu(page).click();
  await page.getByTestId('account-device-data').click();
  await expect(deviceData(page)).toBeVisible();
}
async function closeDeviceData(page: Page) {
  await deviceData(page).getByTestId('device-data-close').click();
  await expect(deviceData(page)).toBeHidden();
}
/**
 * 「此设备上的数据」里移除副本的确认上点「导出修改清单」：副本已锁定、没有开着工作台，导不出（写明要先进入工作台），也没有任何下载。
 * 随后取消，副本不动。
 */
async function expectNoExport(page: Page) {
  const downloads: string[] = [];
  const record = (download: Download) => downloads.push(download.suggestedFilename());
  page.on('download', record);
  await workbenchCopy(page).getByTestId('device-data-remove').click();
  const confirm = page.getByTestId('device-data-remove-confirm');
  await expect(confirm.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '1');
  await confirm.getByTestId('unpushed-export').click();
  await expect(confirm.getByRole('status').filter({ hasText: t('先进入工作台') })).toBeVisible();
  page.off('download', record);
  expect(downloads).toEqual([]);
  await confirm.getByTestId('device-data-cancel').click();
  await expect(confirm).toBeHidden();
}
/**
 * 此设备上这个账号的登录会话与离线身份记录（会话层的本机记录）：会话被拒之后都不在了，离线冷启动也恢复不了身份，副本只能联网用验证码
 * 重新登录之后再打开。
 */
function sessionRecords(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Object.keys(localStorage).filter(
      key =>
        (key.startsWith('admin-collaboration-auth:') && (localStorage.getItem(key) ?? '').includes('access_token')) ||
        (key.startsWith('admin-collaboration-session:') && key.endsWith(':identity'))
    )
  );
}
/** 此设备上记着的未推送项数（本机分支账本，口径同 ↑N）：副本与未推送的修改留在此设备上。 */
function unpushedOnDevice(page: Page): Promise<number> {
  return page.evaluate(() =>
    Object.keys(localStorage)
      .filter(key => key.startsWith('admin-collaboration-branch-v1:'))
      .reduce((sum, key) => sum + (JSON.parse(localStorage.getItem(key)!) as { unpushed: number }).unpushed, 0)
  );
}
/**
 * 此设备上这个账号的分支记录各自锁没锁（本机分支账本；「此设备上的数据」里工作台副本那一行按它显示，任一锁定即已锁定）。登录页上
 * 没有账号菜单、打不开那个对话框，刷新与重开之后读它。
 */
function branchLocks(page: Page, userId: string): Promise<boolean[]> {
  return page.evaluate(
    id =>
      Object.keys(localStorage)
        .filter(key => key.startsWith(`admin-collaboration-branch-v1:${JSON.stringify([id]).slice(0, -1)},`))
        .map(key => (JSON.parse(localStorage.getItem(key)!) as { locked: boolean }).locked),
    userId
  );
}
/** 此设备上这个账号的分支记录（至少一条）全都锁着，或全都没锁。 */
async function expectBranchesLocked(page: Page, userId: string, locked: boolean) {
  const locks = await branchLocks(page, userId);
  expect(locks.length).toBeGreaterThan(0);
  expect(locks).toEqual(locks.map(() => locked));
}
/**
 * 扣住页面读工作台清单（`admin_workspaces` 的 GET）：登录之后外壳要先读到它才进入工作台（首次载入、建副本），扣住期间此设备上没有
 * 这个账号的副本。放行之后扣着的与之后的读取照常发出。
 */
async function holdDirectory(page: Page) {
  let release!: () => void;
  const released = new Promise<void>(resolve => (release = resolve));
  await page.route(/\/rest\/v1\/admin_workspaces\?/, async route => {
    await released;
    // 扣着期间页面整页跳转（登录页载入目标地址）的，那一读已被页面放弃，放行时 Playwright 报请求已不在；别的错照常让用例失败
    await route
      .continue()
      .catch((error: Error) => expect(error.message).toMatch(/closed|handled|abort|cancel|disposed|navigat/i));
  });
  return release;
}
const membershipOf = (page: Page, fixture: RoleFixture, userId: string) =>
  rows<{ permissions: string[]; generation: number }>(
    page,
    fixture,
    `admin_members?${scope(fixture.workbench)}&user_id=eq.${userId}&select=permissions,generation`
  );

test('邮箱在登录之后被改成未验证：联网刷新与重开浏览器都回到登录页、不恢复会话、不显示工作台数据，副本锁定；用验证码重新登录即重新验证，回到工作台，副本解锁、未推送的修改仍在，成员行与权限不变（ADMIN-US-280 AC#6）', async ({
  playwright,
  browserName,
  baseURL,
  locale,
  request
}, testInfo) => {
  test.setTimeout(180_000);
  const fixture = await roleFixture(request, 0, 'none');
  const account = fixture.accounts.editor;
  // 一台设备：持久化的浏览器资料目录（工作台副本、本机记录与离线外壳都在里面）
  const profile = testInfo.outputPath('browser-profile');
  const launch = async () => {
    const context = await playwright[browserName].launchPersistentContext(profile, { baseURL, locale, headless: true });
    return { context, page: context.pages()[0] ?? (await context.newPage()) };
  };
  let device = await launch();
  try {
    const first = device.page;
    await login(first, account);
    await enterWorkbench(first);
    await createTask(first, '会话失效');
    await createRecord(first, '资产分类', { 分类名: '失效之前' });
    await expect(pushable(first)).toHaveText('1');
    const before = await membershipOf(first, fixture, account.id);
    expect(before).toHaveLength(1);
    await expectBranchesLocked(first, account.id, false);
    await setEmailConfirmed(request, account.id, false);
    // 联网刷新：会话层重新确认身份时拒绝，回到登录页；副本按会话失效锁定（此设备上不再有这个账号的会话），副本与未推送的修改留在此设备上
    await first.reload();
    await expectLoginPage(first);
    await expect(first.locator('body')).not.toContainText('失效之前');
    expect(await sessionRecords(first)).toEqual([]);
    expect(await unpushedOnDevice(first)).toBe(1);
    await expectBranchesLocked(first, account.id, true);
    // 重开浏览器：关掉整个浏览器，再用同一个资料目录启动；副本仍锁着
    await device.context.close();
    device = await launch();
    const reopened = device.page;
    await reopened.goto(entityPage);
    await expectLoginPage(reopened);
    await expect(reopened.locator('body')).not.toContainText('失效之前');
    expect(await sessionRecords(reopened)).toEqual([]);
    expect(await unpushedOnDevice(reopened)).toBe(1);
    await expectBranchesLocked(reopened, account.id, true);
    // 验证码登录本身重新验证了邮箱。读工作台清单那一读先扣着（还没确认仍有权限）：不进入工作台，「此设备上的数据」里副本仍是已锁定
    const releaseDirectory = await holdDirectory(reopened);
    await submitLogin(reopened, await freshOtp(request, account));
    await expect(accountMenu(reopened)).toContainText(account.email, { timeout: 15_000 });
    await expect(reopened.getByTestId('space-entities')).toHaveCount(0);
    await openDeviceData(reopened);
    await expect(workbenchCopy(reopened)).toHaveAttribute('data-state', 'locked');
    await expect(workbenchCopy(reopened)).toHaveAttribute('data-unpushed', '1');
    await closeDeviceData(reopened);
    // 放行：确认仍有权限，回到工作台，副本解锁，未推送的修改仍在原分支上
    releaseDirectory();
    await enterWorkbench(reopened);
    await expect(pushable(reopened)).toHaveText('1', { timeout: 30_000 });
    await expectList(reopened, '资产分类', 'name', ['失效之前']);
    await openDeviceData(reopened);
    await expect(workbenchCopy(reopened)).toHaveAttribute('data-state', 'normal');
    await expect(workbenchCopy(reopened)).toHaveAttribute('data-unpushed', '1');
    await closeDeviceData(reopened);
    expect(await membershipOf(reopened, fixture, account.id)).toEqual(before);
  } finally {
    await device.context.close();
  }
});

test('会话仍有效时两人的邮箱被改成未验证：还没进入过工作台的一人打开实体页地址停在「还不是成员」页；打开过工作台的一人检查更新被服务端按无权拒绝，进入无权访问页，副本锁定、未推送的修改保留、导不出；两人都看不到工作台数据，刷新之后都回到登录页（ADMIN-US-280 AC#9）', async ({
  page,
  browser,
  baseURL
}) => {
  test.setTimeout(180_000);
  const fixture = await roleFixture(page.request, 0, 'none');
  const { editor: editorAccount, viewer: viewerAccount } = fixture.accounts;
  // 打开过工作台的一人：此设备有副本与 1 项未推送的修改
  await login(page, editorAccount);
  await enterWorkbench(page);
  await createTask(page, '邮箱未验证');
  await createRecord(page, '资产分类', { 分类名: '未验证之前' });
  await expect(pushable(page)).toHaveText('1');
  // 还没有进入过工作台的另一人：登录、打开实体页的地址；外壳读工作台清单的那一读扣着，此设备上没有他的副本
  const viewerContext = await browser.newContext({ baseURL });
  const viewer = await viewerContext.newPage();
  const releaseDirectory = await holdDirectory(viewer);
  await login(viewer, viewerAccount, entityPage);
  await expect(viewer.getByTestId('space-entities')).toHaveCount(0);
  // 夹具把两人的邮箱改成未验证：会话仍有效、尚未重新确认（两人都不刷新）
  await setEmailConfirmed(page.request, editorAccount.id, false);
  await setEmailConfirmed(page.request, viewerAccount.id, false);

  // 另一人：读取放行，服务端按无权拒绝；此设备上没有他的副本，停在「还不是成员」页
  releaseDirectory();
  await expect(notMember(viewer)).toBeVisible({ timeout: 30_000 });
  await expect(viewer.getByTestId('onboarding-not-member')).toBeVisible();
  await expect(viewer.getByTestId('space-entities')).toHaveCount(0);
  await expect(noAccess(viewer)).toHaveCount(0);
  await openDeviceData(viewer);
  await expect(deviceData(viewer).getByTestId('device-data-row')).toHaveCount(0);
  await closeDeviceData(viewer);

  // 打开过工作台的一人：检查一次更新（读工作台的只读投影），服务端按无权拒绝，按失去查看权处理（契约 C12）。
  // 工作台自己的定时核对可能抢先发现无权并离开，同步组随之消失；还在工作台时才手动检查
  await expect(async () => {
    if (await syncGroup(page).isVisible()) await runSyncCheck(page);
    await expect(noAccess(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(notMember(page)).toHaveCount(0);
  await expect(page.getByTestId('space-entities')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText('未验证之前');
  const left = page.getByTestId('space-left-notice');
  await expect(left).toHaveAttribute('data-unpushed', '1');
  // 「此设备上的数据」：副本锁定，未推送的修改保留；导不出
  await left.getByTestId('space-left-device-data').click();
  await expect(workbenchCopy(page)).toHaveAttribute('data-state', 'locked');
  await expect(workbenchCopy(page)).toHaveAttribute('data-unpushed', '1');
  await expectNoExport(page);
  await closeDeviceData(page);

  // 刷新之后按 AC#6 回到登录页
  for (const target of [page, viewer]) {
    await target.reload();
    await expectLoginPage(target);
  }
  await viewerContext.close();
});
