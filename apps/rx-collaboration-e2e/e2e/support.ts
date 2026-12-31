import { exchangeRows, rpc, state, type Account, type RoleFixture } from '@aiao/rx-collaboration/testing/e2e';
import { expect, type Browser, type Page } from '@playwright/test';

/** 新设备第一次进入工作台要下载全部版本并建本机库：只放宽「等它打开」的时间。 */
export const firstOpen = { timeout: 45_000 };
/** 推送、送审与合并各是一串命令，服务端还要生成合并预览。 */
export const settled = { timeout: 60_000 };

export const branchChip = (page: Page) => page.getByTestId('branch-chip');
export const syncGroup = (page: Page) => page.getByTestId('workbench-sync-group');
export const syncAction = (page: Page) => syncGroup(page).getByTestId('sync-action');
export const categories = (page: Page) => page.getByTestId('category-list').getByRole('listitem');

/** 经测试页的登录页登录，等工作台的顶栏与状态栏部件挂上。 */
export async function enter(page: Page, account: Account): Promise<void> {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await page.getByLabel('邮箱', { exact: true }).fill(account.email);
  await page.getByLabel('验证码', { exact: true }).fill(account.otp);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(syncGroup(page)).toBeVisible(firstOpen);
  await expect(branchChip(page)).toBeVisible(firstOpen);
}

/** 另一个账号：自己的浏览器上下文，会话与本机库互不相通。 */
export async function enterAs(browser: Browser, baseURL: string | undefined, account: Account): Promise<Page> {
  const context = await browser.newContext({ baseURL, locale: 'zh-CN' });
  const page = await context.newPage();
  await enter(page, account);
  return page;
}

/** 经侧栏打开一页。 */
export const open = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click();

/** 经状态栏的分支菜单新建一条分支并切过去。 */
export async function createBranch(page: Page, name: string): Promise<void> {
  await branchChip(page).click();
  await page.getByTestId('branch-new').click();
  const dialog = page.getByTestId('branch-dialog');
  await dialog.getByLabel('分支名称', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: '新建分支', exact: true }).click();
  await expect(branchChip(page)).toContainText(`分支：${name}`, firstOpen);
}

/** 经状态栏的分支菜单打开一条自己的分支。 */
export async function openBranch(page: Page, name: string): Promise<void> {
  await branchChip(page).click();
  await page.getByTestId('branch-menu').getByTestId('branch-menu-item').filter({ hasText: name }).click();
  await expect(branchChip(page)).toContainText(`分支：${name}`, settled);
}

/** 在实体页新建一条分类。 */
export async function addCategory(page: Page, name: string): Promise<void> {
  await open(page, '资产分类');
  await page.getByLabel('分类名').fill(name);
  await page.getByRole('button', { name: '新增分类', exact: true }).click();
  await expect(categories(page).filter({ hasText: name })).toHaveCount(1);
}

/** 在实体页把一条分类改名。 */
export async function renameCategory(page: Page, from: string, to: string): Promise<void> {
  await open(page, '资产分类');
  await page.getByLabel('分类名').fill(to);
  await categories(page).filter({ hasText: from }).getByRole('button', { name: '改名', exact: true }).click();
  await expect(categories(page).filter({ hasText: to })).toHaveCount(1);
}

/** 经顶栏发起一轮推送，不等它结束，也不管成不成功。 */
export async function startPush(page: Page): Promise<void> {
  await expect(syncAction(page)).toHaveAttribute('data-action', 'push');
  await syncAction(page).click();
  const dialog = page.getByTestId('push-dialog');
  await expect(dialog.getByTestId('my-changes-list')).toBeVisible();
  await dialog.getByTestId('my-changes-action').click();
  await expect(dialog).toHaveCount(0);
}

/** 经顶栏把当前分支的修改推送到云端，等未推送数归零。 */
export async function push(page: Page): Promise<void> {
  await startPush(page);
  await expect(page.getByTestId('branch-chip-unpushed')).toHaveCount(0, settled);
}

/** 主干不要求审核时，有合并权的成员经分支菜单把当前分支直接合并到主干。 */
export async function mergeToMain(page: Page): Promise<void> {
  await branchChip(page).click();
  await page.getByTestId('branch-main-action').click();
  const dialog = page.getByTestId('submit-dialog');
  await expect(dialog).toHaveAttribute('data-mode', 'merge-to-main');
  await dialog.getByTestId('submit-dialog-confirm').click();
  await expect(page.getByTestId('merge-landing-result')).toBeVisible(settled);
}

/** 经分支菜单为当前分支建一条待审核的变更请求，停在它的详情页。 */
export async function submitForReview(page: Page, title: string): Promise<void> {
  await branchChip(page).click();
  await page.getByTestId('branch-main-action').click();
  const dialog = page.getByTestId('submit-dialog');
  await dialog.getByTestId('submit-dialog-title').fill(title);
  await dialog.getByTestId('submit-dialog-confirm').click();
  await expect(page).toHaveURL(/\/pull\/[^/]+$/, settled);
}

/** 云端一条分支上的提交里写过的分类名，按提交先后。 */
export async function pushedNames(page: Page, fixture: RoleFixture, branch: string): Promise<string[]> {
  const { tasks } = await state(page, fixture, fixture.workbench);
  const ref = `tasks/${tasks.find(task => task.name === branch)?.id}`;
  const response = await exchangeRows(page, fixture, fixture.workbench, { ref, after: null, limit: 100 });
  const { head, commits } = response.body as {
    head: string | null;
    commits: { units: { patch: { name?: string } | null }[] }[];
  };
  expect(head, `云端没有分支「${branch}」`).not.toBeNull();
  return commits.flatMap(commit => commit.units.flatMap(unit => unit.patch?.name ?? []));
}

/** 云端主干上的分类名。 */
export async function mainNames(page: Page, fixture: RoleFixture): Promise<string[]> {
  const { teamId, appId } = fixture.workbench;
  const response = await rpc(page, fixture, 'admin_shared_records', {
    p_team_id: teamId,
    p_app_id: appId,
    p_record_ids: null
  });
  const { records } = response.body as { records: { fields: { name: string } }[] };
  return records.map(record => record.fields.name).toSorted();
}
