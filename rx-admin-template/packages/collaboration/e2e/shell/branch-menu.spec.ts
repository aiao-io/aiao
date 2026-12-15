import { expect, test, type Page } from '@playwright/test';
import { testPointsKey } from '../../src/client/test-points.js';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  act,
  bilingual,
  branchChip,
  closeBranchMenu,
  commitOf,
  createRecord,
  createTask,
  enterWorkbench,
  expectList,
  expectUnpushed,
  insertCategory,
  login,
  mergedElsewhere,
  openBranch,
  openBranchMenu,
  openPushBox,
  pullBranch,
  pushBoxAction,
  pushBranch,
  pushDialog,
  pushedElsewhere,
  state,
  switchByKeyboard,
  syncAction,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 分支芯片下拉（ADMIN-US-249 阶段 B）的三端用例：三个 Playwright 项目跑同一份文件，中文与英文各一遍（AC#25）。
 * 这条分支列表里的「另一台设备上的分支」「已合并的分支」都绕过界面在云端形成（`pushedElsewhere`、`mergedElsewhere`），此设备没有取回过。
 */

const menu = (page: Page) => page.getByTestId('branch-menu');
const menuItems = (page: Page) => menu(page).getByTestId('branch-menu-item');
/** 下拉里按名称匹配的一条分支（D-35：行只写名称）。 */
const itemOf = (page: Page, name: string) => menuItems(page).filter({ hasText: new RegExp(`^${name}$`) });
/** 芯片的文字：分支名是用户内容，不经翻译。 */
const branchText = (name: string, ...parts: string[]) => [t('分支：{v0}', { v0: name }), ...parts].join(' · ');
const keys = (fixture: RoleFixture) => ({
  supabaseUrl: fixture.supabaseUrl,
  supabaseKey: fixture.supabaseKey,
  ...fixture.workbench
});

test(
  '四条分支：下拉列出「主干」与甲、乙、丁、只写名称（D-35：状态与条数到分支页看）、当前位置有标记；已合并的丙不在下拉里，在分支页的「已归档」分区（ADMIN-US-253 接替 AC#12 的这一句，契约 C09）；只用键盘依次切到乙、主干、甲，列表与芯片随之变化、焦点回到芯片，切回甲修改都在（AC#12、AC#13）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.merger;
    await login(page, account);
    await enterWorkbench(page);
    // 乙：已推送，另有 1 项未推送
    await createTask(page, '乙');
    await createRecord(page, '资产分类', { 分类名: '乙已推送' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: '乙未推送' });
    // 丁：另一台设备上推送的，此设备没有取回；丙：已合并，此设备没有它的修改
    await pushedElsewhere(page, fixture, account.id, '丁', insertCategory('丁的分类'));
    await mergedElsewhere(page, fixture, account.id, '丙', insertCategory('丙的分类'));
    await page.reload();
    await enterWorkbench(page);
    // 丙的合并已在云端推进主干：这一端重载后先从本机缓存恢复（丙还没合并进去的状态），等周期核对把云端刷新带进来（芯片出现落后标记）
    // 再动界面——分支菜单才按云端状态列出，已合并的丙不在下拉里
    await expect(branchChip(page)).toHaveText(
      branchText('乙', t('已推送'), t('未推送 {v0}', { v0: 1 }), t('落后 {v0}', { v0: 1 })),
      { timeout: 60_000 }
    );
    // 甲：仅在此设备，2 项未推送
    await createTask(page, '甲');
    await createRecord(page, '资产分类', { 分类名: '甲一' });
    await createRecord(page, '资产分类', { 分类名: '甲二' });
    await expectUnpushed(page, 2);

    await branchChip(page).click();
    await expect(menuItems(page)).toHaveCount(4);
    await expect(itemOf(page, '甲')).toHaveText('甲');
    await expect(itemOf(page, '甲')).toHaveAttribute('aria-current', 'true');
    await expect(itemOf(page, '乙')).toHaveText('乙');
    await expect(itemOf(page, '乙')).not.toHaveAttribute('aria-current', 'true');
    await expect(itemOf(page, '丁')).toHaveText('丁');
    // 已合并的丙（ADMIN-US-253 接替 AC#12 的这一句）：分支菜单不再列出，在分支页的「已归档」分区
    await expect(itemOf(page, '丙')).toHaveCount(0);
    await expect(menu(page).locator('.menu-title', { hasText: t('已合并') })).toHaveCount(0);
    await page.getByTestId('branch-manage').click();
    await expect(page).toHaveURL(/\/branches$/);
    await expect(
      page.getByTestId('branches-archived').getByTestId('branch-row').filter({ hasText: '丙' })
    ).toHaveAttribute('data-branch-state', 'merged');
    await page.goBack();

    // 只用键盘：乙 → 主干 → 甲
    await switchByKeyboard(page, '乙');
    // 丙合并之后云端主干前进了 1 个版本：已登记的乙按云端算落后 1（ADMIN-US-252 AC#4）
    await expect(branchChip(page)).toHaveText(
      branchText('乙', t('已推送'), t('未推送 {v0}', { v0: 1 }), t('落后 {v0}', { v0: 1 }))
    );
    await expect(branchChip(page)).toBeFocused();
    await expectList(page, '资产分类', 'name', ['乙已推送', '乙未推送']);
    const pushed = (await openBranchMenu(page)).getByTestId('branch-context');
    await expect(pushed).toHaveCount(0);
    await closeBranchMenu(page);

    await switchByKeyboard(page, null);
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(branchChip(page)).toBeFocused();
    await expectList(page, '资产分类', 'name', []);
    await expect((await openBranchMenu(page)).getByTestId('branch-context')).toHaveCount(0);
    await closeBranchMenu(page);

    await switchByKeyboard(page, '甲');
    await expect(branchChip(page)).toHaveText(branchText('甲', t('仅在此设备'), t('未推送 {v0}', { v0: 2 })));
    await expect(branchChip(page)).toBeFocused();
    await expectList(page, '资产分类', 'name', ['甲一', '甲二']);
    await expect((await openBranchMenu(page)).getByTestId('branch-context')).toHaveCount(0);
    await closeBranchMenu(page);
  }
);

test(
  '云端主干比本机多 1 个版本、丁建在更新的主干上：选丁位置不变并写明先拉取 1 个主干版本，按提示拉取后再选丁，取回云端版本、版本标识与云端一致，芯片显示「分支：丁 · 已推送」、↑N 为 0（AC#14）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request, 0, 'none');
    const account = fixture.accounts.merger;
    await login(page, account);
    await enterWorkbench(page);
    // 云端主干前进 1 个版本（丙合并），丁建在更新的主干上
    await mergedElsewhere(page, fixture, account.id, '丙', insertCategory('丙的分类'));
    const ding = await pushedElsewhere(page, fixture, account.id, '丁', insertCategory('丁的分类'));
    await page.reload();
    await enterWorkbench(page);
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    await branchChip(page).click();
    await itemOf(page, '丁').click();
    await expect(
      page.getByText(t('这条分支建在更新的主干版本上：先点「拉取」拉取 {v0} 个主干版本，再打开它', { v0: 1 }))
    ).toBeVisible();
    await expect(branchChip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await pullBranch(page);
    await openBranch(page, '丁');
    await expect(branchChip(page)).toHaveText(branchText('丁', t('已推送')));
    await expectUnpushed(page, 0);
    await expectList(page, '资产分类', 'name', ['丙的分类', '丁的分类']);
    // 取回的版本标识与云端一致：再推送一个新版本，它的父就是云端丁的头
    await createRecord(page, '资产分类', { 分类名: '丁之后' });
    const head = await pushBranch(page);
    expect((await commitOf(page, keys(fixture), head)).parentIds).toEqual([ding.source]);
  }
);

test(
  '我名下有 51 条已推送的分支：下拉先列出最近登记的 50 条与「加载更早的分支」，点后第 51 条出现（AC#16）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const { head } = await state(page, fixture, fixture.workbench);
    const names = Array.from({ length: 51 }, (_, index) => `批次${String(index + 1).padStart(2, '0')}`);
    // 逐条登记（先登记的更早）：与界面里「新建分支后第一次推送」是同一类云端记录
    for (const name of names)
      await act(page, fixture.workbench, { type: 'task', id: crypto.randomUUID(), name, expectedHead: head });
    await page.reload();
    await enterWorkbench(page);
    await branchChip(page).click();
    const branches = menu(page).locator('[data-testid="branch-menu-item"]:not([data-branch-id="trunk"])');
    await expect(branches).toHaveCount(50);
    await expect(itemOf(page, '批次51')).toHaveCount(1);
    await expect(itemOf(page, '批次01')).toHaveCount(0);
    await menu(page).getByTestId('branch-earlier').click();
    await openBranchMenu(page);
    await expect(branches).toHaveCount(51);
    await expect(itemOf(page, '批次01')).toHaveCount(1);
    await expect(menu(page).getByTestId('branch-earlier')).toHaveCount(0);
  }
);

test(
  '推送进行中打开芯片下拉：切换、「新建分支…」与「改名…」都停用、可聚焦并读出推送正在进行的原因；推送结束后恢复可用（AC#18）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '甲');
    await createRecord(page, '资产分类', { 分类名: '推送中' });
    // 扣住上传命令的回应：一轮推送停在进行中
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    await page.route('**/commands', async route => {
      const body = route.request().postDataJSON() as { type?: string } | null;
      if (body?.type === 'upload') await held;
      await route.continue();
    });
    const group = syncGroup(page);
    const round = Number(await group.getAttribute('data-sync-round'));
    // 在推送弹窗里点推送：弹窗随即关闭，推送在后台进行
    await openPushBox(page);
    await pushBoxAction(page).click();
    await expect(pushDialog(page)).toHaveCount(0);
    await expect(syncAction(page)).toHaveAttribute('aria-busy', 'true');
    const reason = t('正在推送，结束后可以切换分支');
    await branchChip(page).click();
    const targets = [
      menuItems(page).filter({ hasText: new RegExp(`^${t('主干')}$`) }),
      menu(page).getByTestId('branch-new'),
      menu(page).getByTestId('branch-rename')
    ];
    for (const target of targets) {
      await expect(target).toHaveAttribute('aria-disabled', 'true');
      await expect(target).toHaveAttribute('aria-description', reason);
      await target.focus();
      await expect(target).toBeFocused();
    }
    // 推送期间菜单会重绘；对当前可见的停用项派发点击，验证它没有切换分支。
    await expect(targets[0]).toBeVisible();
    await targets[0].dispatchEvent('click');
    await expect(branchChip(page)).toContainText(t('分支：{v0}', { v0: '甲' }));
    release();
    await expect(group).toHaveAttribute('data-sync-round', String(round + 1), { timeout: 30_000 });
    await page.unroute('**/commands');
    await closeBranchMenu(page);
    await openBranchMenu(page);
    // 推送成功后这条分支已登记：切换与新建恢复可用，「改名…」只对仅在此设备的分支开放，不再出现
    for (const target of targets.slice(0, 2)) await expect(target).not.toHaveAttribute('aria-disabled', 'true');
    await expect(targets[2]!).toHaveCount(0);
    await closeBranchMenu(page);
  }
);

test(
  '取回丁的途中下载中断：位置与列表不变并写明可读原因，本机分支记录不变；撤去中断后再选一次取回成功（AC#15 的第一种情形）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '原位置的修改' });
    await expectUnpushed(page, 1);
    await pushedElsewhere(page, fixture, account.id, '丁', insertCategory('丁的分类'));
    await page.reload();
    await enterWorkbench(page);
    // 重载后未推送数随内核读完才出现：等它到位再记下当前位置的文字
    await expectUnpushed(page, 1);
    const here = await branchChip(page).textContent();
    const ledger = () =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter(key => key.startsWith('admin-collaboration-branch-v1:'))
          .sort()
          .map(key => [key, localStorage.getItem(key)])
      );
    const ledgerBefore = await ledger();
    // 版本下载的读取函数断掉：取回丁时下载中断
    const download = '**/rest/v1/rpc/admin_commit_exchange';
    await page.route(download, route => route.abort('internetdisconnected'));
    await branchChip(page).click();
    await itemOf(page, '丁').click();
    await expect(page.getByText(t('读取工作台数据失败，请稍后重试'))).toBeVisible();
    await expect(branchChip(page)).toHaveText(here!);
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['原位置的修改']);
    expect(await ledger()).toEqual(ledgerBefore);
    // 撤去中断，再选一次：取回成功
    await page.unroute(download);
    await openBranch(page, '丁');
    await expect(branchChip(page)).toHaveText(branchText('丁', t('已推送')));
    await expectList(page, '资产分类', 'name', ['丁的分类']);
  }
);

test(
  '切到乙时平台拒绝切换（注入）：位置与列表不变并写明可读原因，本机分支记录不变；撤去注入后再选一次切换成功（AC#15 的第二种情形）',
  bilingual,
  async ({ page }) => {
    test.setTimeout(240_000);
    // 内核的测试注入点 switch-branch：页面上的 __refuseSwitch 为 true 时抛错，模拟平台拒绝切换
    await page.addInitScript(key => {
      Object.assign(globalThis, {
        __refuseSwitch: false,
        [key]: {
          'switch-branch': () => {
            if ((globalThis as unknown as { __refuseSwitch: boolean }).__refuseSwitch) throw new Error('平台拒绝切换');
          }
        }
      });
    }, testPointsKey);
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    // 乙：已推送、此设备已有；甲：当前位置，1 项未推送
    await createTask(page, '乙');
    await createRecord(page, '资产分类', { 分类名: '乙的分类' });
    await pushBranch(page);
    await createTask(page, '甲');
    await createRecord(page, '资产分类', { 分类名: '原位置的修改' });
    await expectUnpushed(page, 1);
    const here = await branchChip(page).textContent();
    const ledger = () =>
      page.evaluate(() =>
        Object.keys(localStorage)
          .filter(key => key.startsWith('admin-collaboration-branch-v1:'))
          .sort()
          .map(key => [key, localStorage.getItem(key)])
      );
    const ledgerBefore = await ledger();
    const refuse = (on: boolean) =>
      page.evaluate(refused => Object.assign(globalThis, { __refuseSwitch: refused }), on);
    await refuse(true);
    await branchChip(page).click();
    await itemOf(page, '乙').click();
    await expect(page.getByText(t('操作没有完成：发生了未预期的错误，可以再试一次'))).toBeVisible();
    await expect(branchChip(page)).toHaveText(here!);
    await expectUnpushed(page, 1);
    await expectList(page, '资产分类', 'name', ['原位置的修改']);
    expect(await ledger()).toEqual(ledgerBefore);
    // 撤去注入，再选一次：切换成功
    await refuse(false);
    await openBranch(page, '乙');
    await expect(branchChip(page)).toHaveText(branchText('乙', t('已推送')));
    await expectList(page, '资产分类', 'name', ['乙的分类']);
  }
);
