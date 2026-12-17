import { expect, test, type Locator, type Page } from '@playwright/test';
import { recordListSearch } from '../../src/client/record-filter.js';
import { roleFixture } from '../fixtures.js';
import {
  accountContext,
  accountMenu,
  bilingual,
  checkUpdates,
  closeBranchMenu,
  createRecord,
  enterWorkbench,
  entityTab,
  firstOpenOnNewDevice,
  insertCategory,
  inviteCard,
  issueInvitation,
  login,
  logout,
  mergedElsewhere,
  openBranchMenu,
  pasteInvitation,
  pullBranch,
  pushBranch,
  pushRound,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 首次使用引导与空态（ADMIN-US-240）的三端用例：「还不是成员」页、工作台实体页空态与首次同步。
 * 三个 Playwright 项目跑同一份文件，中文与英文各一遍（AC#8）。
 */

const emptyState = (page: Page) => page.getByTestId('space-empty-state');
const saveHint = (page: Page) => page.getByTestId('hint-first-save');
const result = (page: Page) => page.getByTestId('sync-result');
const resultHint = (page: Page) => result(page).getByTestId('hint-first-pull');

/**
 * 让下一次推送的上传得到明确的拒绝（409 `stale`，在浏览器里拦下、不转发）：版本已在本机存成、云端没有收到，这一轮推送失败，
 * 不留结果待确认的记录，之后照常推送。命令入口暂时不可用（503）不行：客户端用同一个请求自动重发（共 4 次），重发用尽是
 * 「推送结果未确认」，同一条分支的推送停用到确认为止（ADMIN-US-232）。
 */
async function rejectNextUpload(page: Page) {
  let rejected = false;
  await page.route('**/collaboration-api/workspaces/*/*/commands', async route => {
    const command = route.request().postDataJSON() as { type?: string } | null;
    if (rejected || command?.type !== 'upload') return route.fallback();
    rejected = true;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'stale', message: '版本已变化，请刷新后重试', details: {} })
    });
  });
}

/**
 * 只用键盘：从当前焦点往后按 Tab，直到 `target` 拿到焦点；按满 `limit` 次仍没到时失败并写明要找的是哪一个。每按一次立即判断、不等
 * 重试间隔：页面上可聚焦的元素有二十来个（侧栏、顶栏、页签），带重试间隔的循环在超时之前按不到。
 */
async function tabTo(page: Page, target: Locator, name: string, limit = 60) {
  for (let step = 0; step < limit && !(await target.evaluate(node => node === document.activeElement)); step++)
    await page.keyboard.press('Tab');
  await expect(target, `按 Tab ${limit} 次仍没有到${name}`).toBeFocused();
}

test(
  '还不是成员（AC#1）：站点根、旧地址 /collaboration 与 /pulls 到同一张「还不是成员」页，写明这里是成员共享的工作台、需要管理员邀请；不显示工作台数据；粘贴邀请链接、只用键盘加入后进入工作台，没有成为管理员',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 1);
    const [guest] = fixture.extra;
    await login(page, guest!);
    for (const path of ['/', '/collaboration', '/pulls']) {
      await page.goto(path);
      await expect(page.getByTestId('space-unavailable')).toHaveAttribute(
        'data-reason',
        'not-member',
        firstOpenOnNewDevice
      );
      await expect(page.getByTestId('onboarding-not-member')).toHaveText(
        t(
          '这里是成员共享的工作台，需要由工作台的管理员邀请加入：把收到的邀请链接粘贴到下面即可加入。登录不会自动成为管理员。'
        )
      );
      // 加入之前不显示任何工作台数据：没有工作台名、分支芯片与同步组，也没有创建入口
      await expect(page.locator('body')).not.toContainText(fixture.workbench.name);
      await expect(page.getByTestId('branch-chip')).toHaveCount(0);
      await expect(syncGroup(page)).toHaveCount(0);
    }
    const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
    const issued = await issueInvitation(admin.page, fixture.workbench, guest!.email, { role: 'editor' });
    await admin.context.close();
    // 只用键盘：Tab 到粘贴框，粘贴后 Tab 到「加入」并按 Enter
    await tabTo(page, page.getByTestId('invite-paste'), '邀请链接的粘贴框');
    await pasteInvitation(page, issued.link);
    await tabTo(page, inviteCard(page).getByTestId('invite-join'), '「加入」');
    await page.keyboard.press('Enter');
    await enterWorkbench(page);
    await accountMenu(page).click();
    await expect(page.getByTestId('account-role')).toContainText(t('编辑者'));
    await expect(page.getByTestId('account-role')).not.toContainText(t('管理员'));
  }
);

test(
  '工作台实体页的空态（AC#2）：编辑者看到还没有记录、可以用「+ 新增」录入，没有「从本机数据导入…」（D-28 已移除）；保存第一条后该实体的空态消失、另一个实体仍在；因筛选而没有结果时不出现；只读成员写明有编辑权的成员可以添加、没有动作',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await entityTab(page, '资产分类');
    // 编辑者：零记录的实体在列表里给内置空态（三端一致），页面级空态不出现
    await expect(emptyState(page)).toHaveCount(0);
    await expect(page.getByTestId('entity-empty-state')).toBeVisible();
    await createRecord(page, '资产分类', { 分类名: '办公' });
    await expect(emptyState(page)).toHaveCount(0);
    await entityTab(page, '项目');
    await expect(emptyState(page)).toHaveCount(0);
    // 筛选到没有结果：不是该实体没有记录，不出现
    await page.goto(`/entities/assets/AssetCategory${recordListSearch(['missing-record'])}`);
    await expect(page.getByTestId('space-entities')).toBeVisible();
    await expect(emptyState(page)).toHaveCount(0);
    await pushBranch(page);
    await logout(page);
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await entityTab(page, '项目');
    await expect(emptyState(page)).toBeVisible();
    await expect(emptyState(page)).toHaveAttribute('role', 'status');
    await expect(emptyState(page)).toContainText(t('有编辑权的成员可以添加记录'));
    await expect(emptyState(page).getByRole('button')).toHaveCount(0);
  }
);

test('首次保存、推送成功时安静更新同步状态，推送失败时显示原因', bilingual, async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createRecord(page, '资产分类', { 分类名: '办公' });
  await expect(syncGroup(page).getByTestId('sync-pushable-count')).toHaveText('1');
  await expect(saveHint(page)).toHaveCount(0);
  await rejectNextUpload(page);
  const failed = await pushRound(page);
  await expect(failed).toHaveAttribute('data-kind', 'failure');
  await pushBranch(page);
  await expect(result(page)).toHaveCount(0);
  await page.reload();
  await enterWorkbench(page);
  await createRecord(page, '项目', { 项目名: '新项目' });
  await expect(saveHint(page)).toHaveCount(0);
  await pushBranch(page);
  await expect(result(page)).toHaveCount(0);
});

test('首次拉取读取主干新版本时显示更新摘要', bilingual, async ({ page, browser, baseURL }) => {
  // 绕过界面一键合并（mergedElsewhere）要求主干无需审核
  const fixture = await roleFixture(page.request, 0, 'none');
  const admin = await accountContext(browser, baseURL, fixture.accounts.admin);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await checkUpdates(page);
  await expect(result(page)).toHaveCount(0);
  // 停在分支上：主干版本只记落后数（常驻提示）
  await createRecord(page, '资产分类', { 分类名: '本机的分类' });
  await pushBranch(page);
  await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '他人一', insertCategory('他人一'));
  await pullBranch(page);
  // 落后只写在芯片上（D-35），菜单是纯列表、没有落后说明
  await expect(page.getByTestId('branch-chip-behind')).toBeVisible();
  const menu = await openBranchMenu(page);
  await expect(menu.getByTestId('branch-behind')).toHaveCount(0);
  await closeBranchMenu(page);
  await expect(resultHint(page)).toHaveCount(0);
  // 只读成员停在主干位置：主干新版本进了列表
  await logout(page);
  await login(page, fixture.accounts.viewer);
  await enterWorkbench(page);
  await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '他人二', insertCategory('他人二'));
  await pullBranch(page);
  await expect(result(page)).toHaveAttribute('data-kind', 'success');
  await expect(resultHint(page)).toHaveCount(0);
  await mergedElsewhere(admin.page, fixture, fixture.accounts.admin.id, '他人三', insertCategory('他人三'));
  await pullBranch(page);
  await expect(result(page)).toHaveAttribute('data-kind', 'success');
  await expect(resultHint(page)).toHaveCount(0);
  await admin.context.close();
});
