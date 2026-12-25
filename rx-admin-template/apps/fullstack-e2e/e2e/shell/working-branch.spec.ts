import { expect, test, type Page, type Request } from '@playwright/test';
import { testPointsKey } from '../../../../../packages/rx-collaboration/src/client/test-points.js';
import { roleFixture } from '../fixtures.js';
import {
  bilingual,
  branchMenuNames,
  closeBranchMenu,
  createRecord,
  createTask,
  editor,
  enterWorkbench,
  entityTab,
  expectList,
  expectUnpushed,
  insertCategory,
  isCollaborationWrite,
  login,
  mergedElsewhere,
  openBranch,
  openBranchMenu,
  openView,
  pullBranch,
  pushBranch,
  syncGroup,
  t,
  uiLanguage
} from '../support/index.js';

/**
 * 工作分支：保存即有分支与分支芯片（ADMIN-US-249）阶段 A 与阶段 C 的三端用例：三个 Playwright 项目跑同一份文件（AC#25）。
 */

const chip = (page: Page) => page.getByTestId('branch-chip');
/** 分支菜单里的上下文条（D-35：菜单是纯列表，任何分支状态都不出现）。 */
const context = async (page: Page) => (await openBranchMenu(page)).getByTestId('branch-context');
const badge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
/** 芯片与下拉第一行的文字（与 branch-chip.ts 同样拼法）：分支名是用户内容，不经翻译。 */
const branchText = (name: string, ...parts: string[]) => [t('分支：{v0}', { v0: name }), ...parts].join(' · ');
/** 系统给第一次保存起的分支名：「<邮箱 @ 之前>的修改」。 */
const autoName = (email: string) => t('{v0}的修改', { v0: email.split('@')[0]! });

/** 记下页面发出的命令。 */
function commandLog(page: Page) {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    if (isCollaborationWrite(request)) sent.push(request.url());
  });
  return sent;
}

/** 分支菜单里的位置项（含「主干」）。 */
const menuItems = (page: Page) => page.getByTestId('branch-menu').getByTestId('branch-menu-item');
/**
 * 经「我的修改」页整体放弃当前分支的修改并确认（放弃修改的入口随 ADMIN-US-231 从上下文区迁到这里，AC#5、AC#6 换用例定位、断言不变）。
 */
async function discardChanges(page: Page) {
  await openView(page, '我的修改');
  const changes = page.getByTestId('my-changes');
  await expect(changes).toBeVisible();
  await expect(changes.locator('[data-loading]')).toHaveCount(0);
  await changes.getByTestId('my-changes-discard').click();
  const dialog = page.getByTestId('my-changes-discard-dialog');
  await dialog.getByTestId('my-changes-discard-confirm').click();
  await expect(dialog).toHaveCount(0);
}
/** 芯片下拉里点「新建分支…」，返回对话框并填好名称。 */
async function newBranchDialog(page: Page, name: string) {
  await chip(page).click();
  await page.getByTestId('branch-new').click();
  const dialog = page.getByTestId('branch-dialog');
  await dialog.getByLabel(t('分支名称'), { exact: true }).fill(name);
  return dialog;
}
/** 回到「主干」位置（芯片下拉里点「主干」）。 */
async function backToTrunk(page: Page) {
  await chip(page).click();
  await menuItems(page)
    .filter({ hasText: new RegExp(`^${t('主干')}$`) })
    .click();
  await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
}

test(
  '编辑者进入空间、本机没有修改：芯片显示「主干」，读屏读出当前位置是主干；浏览与查看不改变芯片，没有上下文条（AC#1）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(chip(page)).toHaveText(t('主干'));
    await expect(chip(page)).toHaveAttribute('aria-label', t('当前位置：主干'));
    await expect(await context(page)).toHaveCount(0);
    await closeBranchMenu(page);
    await entityTab(page, '资产分类');
    await entityTab(page, '资产');
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(badge(page)).toHaveCount(0);
  }
);

test(
  '不点任何新建入口、直接保存：不要求先起名，芯片变为「分支：<邮箱 @ 之前>的修改 · 仅在此设备 · 未推送 1」，没有上下文条、没有发出命令；刷新后都在（AC#2、AC#10）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    const sent = commandLog(page);
    await createRecord(page, '资产分类', { 分类名: '直接保存' });
    const name = autoName(account.email);
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'local');
    await expect(chip(page)).toHaveText(branchText(name, t('仅在此设备'), t('未推送 {v0}', { v0: 1 })));
    await expect(chip(page)).toHaveAttribute(
      'aria-label',
      branchText(name, t('仅在此设备'), t('未推送 {v0} 条记录', { v0: 1 }))
    );
    await expect(await context(page)).toHaveCount(0);
    await closeBranchMenu(page);
    expect(sent).toEqual([]);
    await page.reload();
    await enterWorkbench(page);
    await expect(chip(page)).toHaveText(branchText(name, t('仅在此设备'), t('未推送 {v0}', { v0: 1 })));
    await expectList(page, '资产分类', 'name', ['直接保存']);
  }
);

test('只读成员：芯片只显示「主干」，实体页没有写入口，↑N 为 0（AC#11）', bilingual, async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.viewer);
  await enterWorkbench(page);
  await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
  // 站点根落到概览（ADMIN-US-247 AC#10）：经侧栏进入第一个实体页
  await openView(page, '分支');
  await expect(editor(page).locator('canvas').first()).toBeVisible();
  await expect(editor(page).getByRole('button', { name: t('+ 新增'), exact: true })).toHaveCount(0);
  await expect(badge(page)).toHaveCount(0);
});

test(
  '芯片下拉：改名只改本机、重名时对话框保留并写明原因；用键盘切到主干再切回，修改都在（AC#4、AC#12、AC#13）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '盘点');
    await openBranch(page, '盘点');
    await createRecord(page, '资产分类', { 分类名: '调价前' });
    const sent = commandLog(page);
    // 改名
    await chip(page).click();
    await page.getByTestId('branch-rename').click();
    const dialog = page.getByTestId('branch-dialog');
    await dialog.getByLabel(t('分支名称'), { exact: true }).fill('调价');
    await dialog.getByRole('button', { name: t('保存名称'), exact: true }).click();
    await expect(chip(page)).toContainText(t('分支：{v0}', { v0: '调价' }));
    expect(sent).toEqual([]);
    // 键盘：芯片 → 下拉第一项「主干」→ 回车
    await chip(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('branch-menu')).toBeVisible();
    await expect(page.getByTestId('branch-menu').locator('.menu-title')).toHaveText(
      branchText('调价', t('仅在此设备'), t('未推送 {v0} 条记录', { v0: 1 }))
    );
    await page.keyboard.press('Enter');
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(chip(page)).toBeFocused();
    await expectList(page, '资产分类', 'name', []);
    await openBranch(page, '调价');
    await expectList(page, '资产分类', 'name', ['调价前']);
  }
);

test(
  '新建分支：当前有 3 项未推送修改时对话框写明项数、要求二选一且没有默认选中项；带到新分支后「调价」带着 3 项、系统起的原名称不再列出；留在原分支的修改切回去还在；都不发命令（AC#20、AC#22 的甲）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    for (const name of ['改一', '改二', '改三']) await createRecord(page, '资产分类', { 分类名: name });
    // 芯片先计入这些未推送的修改，再打开新建对话框：对话框按打开时的未推送数决定是否要求选带到还是留下
    await expectUnpushed(page, 3);
    const sent = commandLog(page);
    const dialog = await newBranchDialog(page, '调价');
    await expect(dialog.getByText(t('当前有 {v0} 项未推送的修改，选择怎么处理', { v0: 3 }))).toBeVisible();
    await expect(dialog.getByTestId('branch-carry-carry')).not.toBeChecked();
    await expect(dialog.getByTestId('branch-carry-stay')).not.toBeChecked();
    const confirm = dialog.getByRole('button', { name: t('新建分支'), exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByTestId('branch-carry-carry').check();
    await confirm.click();
    await expect(chip(page)).toContainText(branchText('调价', t('仅在此设备'), t('未推送 {v0}', { v0: 3 })));
    await expectList(page, '资产分类', 'name', ['改一', '改二', '改三']);
    // 系统起的原名称不再单独列出
    await chip(page).click();
    await expect(page.getByTestId('branch-menu')).not.toContainText(autoName(account.email));
    await page.keyboard.press('Escape');
    // 留在原分支：新分支是本机主干的数据，未推送 0，切回去修改还在
    const stayDialog = await newBranchDialog(page, '补货');
    await expect(stayDialog.getByText(t('当前有 {v0} 项未推送的修改，选择怎么处理', { v0: 3 }))).toBeVisible();
    await stayDialog.getByTestId('branch-carry-stay').check();
    await stayDialog.getByRole('button', { name: t('新建分支'), exact: true }).click();
    await expect(chip(page)).toHaveText(branchText('补货', t('仅在此设备')));
    await expectUnpushed(page, 0);
    await expectList(page, '资产分类', 'name', []);
    await openBranch(page, '调价');
    await expectUnpushed(page, 3);
    await expectList(page, '资产分类', 'name', ['改一', '改二', '改三']);
    expect(sent).toEqual([]);
  }
);

test(
  '用户起名的分支带到新分支：「调价」带着 3 项修改，原分支「甲」仍在下拉里、未推送 0；都不发命令（AC#21）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '甲');
    for (const name of ['改一', '改二', '改三']) await createRecord(page, '资产分类', { 分类名: name });
    await expectUnpushed(page, 3);
    const sent = commandLog(page);
    const dialog = await newBranchDialog(page, '调价');
    await dialog.getByTestId('branch-carry-carry').check();
    await dialog.getByRole('button', { name: t('新建分支'), exact: true }).click();
    await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备'), t('未推送 {v0}', { v0: 3 })));
    await expectList(page, '资产分类', 'name', ['改一', '改二', '改三']);
    await chip(page).click();
    const jia = menuItems(page).filter({ hasText: new RegExp(`^甲$`) });
    await expect(jia).toHaveText('甲');
    await page.keyboard.press('Escape');
    await openBranch(page, '甲');
    await expectUnpushed(page, 0);
    await expectList(page, '资产分类', 'name', []);
    expect(sent).toEqual([]);
  }
);

test(
  '已推送的分支上有 2 项未推送修改时新建分支并留在原分支：「调价」是本机主干的数据、仅在此设备、未推送 0；切回原分支修改都在、项数不变；不发命令（AC#22 的乙）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '乙');
    await createRecord(page, '资产分类', { 分类名: '乙已推送' });
    await pushBranch(page);
    await createRecord(page, '资产分类', { 分类名: '乙改一' });
    await createRecord(page, '资产分类', { 分类名: '乙改二' });
    await expectUnpushed(page, 2);
    const sent = commandLog(page);
    const dialog = await newBranchDialog(page, '调价');
    await dialog.getByTestId('branch-carry-stay').check();
    await dialog.getByRole('button', { name: t('新建分支'), exact: true }).click();
    await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备')));
    await expectUnpushed(page, 0);
    await expectList(page, '资产分类', 'name', []);
    await openBranch(page, '乙');
    await expectUnpushed(page, 2);
    await expectList(page, '资产分类', 'name', ['乙已推送', '乙改一', '乙改二']);
    expect(sent).toEqual([]);
  }
);

test(
  '新建分支：点取消后零变化；命名为我已有的分支「盘点」时写明原因、不创建、对话框保留（AC#24）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '盘点');
    await backToTrunk(page);
    await createRecord(page, '资产分类', { 分类名: '甲的修改' });
    await expectUnpushed(page, 1);
    const before = await chip(page).textContent();
    const names = await branchMenuNames(page);
    const sent = commandLog(page);
    // 取消：芯片、下拉都不变
    const first = await newBranchDialog(page, '调价');
    await first.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(page.getByTestId('branch-dialog')).toHaveCount(0);
    await expect(chip(page)).toHaveText(before!);
    expect(await branchMenuNames(page)).toEqual(names);
    // 重名：对话框保留，写明原因，位置与分支清单不变
    const dialog = await newBranchDialog(page, '盘点');
    await dialog.getByTestId('branch-carry-stay').check();
    await dialog.getByRole('button', { name: t('新建分支'), exact: true }).click();
    await expect(dialog.getByText(t('与我已有的分支重名'))).toBeVisible();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(chip(page)).toHaveText(before!);
    await expect(chip(page)).toContainText(autoName(account.email));
    expect(await branchMenuNames(page)).toEqual(names);
    expect(sent).toEqual([]);
  }
);

test(
  '系统起名的分支改名：改成「调价」后芯片与下拉立即显示、未推送数不变；空白、只有空格与已有的「盘点」被拦下并写明原因，名称仍是「调价」；不发命令（AC#4）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '盘点');
    await backToTrunk(page);
    await createRecord(page, '资产分类', { 分类名: '待改名' });
    await expectUnpushed(page, 1);
    const sent = commandLog(page);
    const rename = async (value: string) => {
      await chip(page).click();
      await page.getByTestId('branch-rename').click();
      const dialog = page.getByTestId('branch-dialog');
      await dialog.getByLabel(t('分支名称'), { exact: true }).fill(value);
      await dialog.getByRole('button', { name: t('保存名称'), exact: true }).click();
      return dialog;
    };
    const first = await rename('调价');
    await expect(first).toHaveCount(0);
    await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备'), t('未推送 {v0}', { v0: 1 })));
    expect(await branchMenuNames(page)).toContain('调价');
    for (const [value, reason] of [
      ['', '名称不能为空'],
      ['   ', '名称不能为空'],
      ['盘点', '与我已有的分支重名']
    ] as const) {
      const dialog = await rename(value);
      await expect(dialog.getByText(t(reason))).toBeVisible();
      await dialog.getByRole('button', { name: t('取消'), exact: true }).click();
      await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备'), t('未推送 {v0}', { v0: 1 })));
    }
    expect(sent).toEqual([]);
  }
);

test(
  '放弃系统起名分支的唯一一项修改：列表回到本机主干、↑N 为 0，芯片回到「主干」，上下文条消失，下拉里不再有这条分支；不发命令（AC#5）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '要放弃的' });
    await expectUnpushed(page, 1);
    const sent = commandLog(page);
    await discardChanges(page);
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(chip(page)).toHaveText(t('主干'));
    await expect(badge(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', []);
    await expect(await context(page)).toHaveCount(0);
    await expect(menuItems(page)).toHaveCount(1);
    await closeBranchMenu(page);
    expect(sent).toEqual([]);
  }
);

test(
  '放弃用户起名分支的唯一一项修改：列表回到本机主干、↑N 为 0，分支保留，芯片显示「分支：调价 · 仅在此设备」不带未推送数；不发命令（AC#6）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '要放弃的' });
    await expectUnpushed(page, 1);
    const sent = commandLog(page);
    await discardChanges(page);
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'local');
    await expect(chip(page)).toHaveText(branchText('调价', t('仅在此设备')));
    await expectUnpushed(page, 0);
    await expect(badge(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', []);
    expect(await branchMenuNames(page)).toEqual(['调价']);
    expect(sent).toEqual([]);
  }
);

test(
  '实体页的撤销撤回刚保存的唯一一项修改：列表回到本机主干、↑N 为 0，芯片回到「主干」，上下文条消失，下拉里不再有这条分支（AC#7）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '要撤销的' });
    await expectUnpushed(page, 1);
    // 撤销按钮的可访问名称是「撤销 (Ctrl+Z) n」（rx-model 的词条）
    const undo = editor(page).getByRole('button', { name: t('撤销 (Ctrl+Z) {p0}').split('{p0}')[0]!.trim() });
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
    await expect(chip(page)).toHaveText(t('主干'));
    await expect(badge(page)).toHaveCount(0);
    await expectList(page, '资产分类', 'name', []);
    await expect(await context(page)).toHaveCount(0);
    await expect(menuItems(page)).toHaveCount(1);
    await closeBranchMenu(page);
  }
);

test(
  '保存写入之后、得名之前关闭页面（注入）：重新打开工作台，芯片显示「分支：<邮箱 @ 之前>的修改 · 仅在此设备 · 未推送 1」，那条修改在（AC#8）',
  bilingual,
  async ({ page }) => {
    // 内核的测试注入点：停在「保存已写入、名称还没写」，在页面上记一个标记供用例等待
    await page.addInitScript(key => {
      Object.assign(globalThis, {
        [key]: {
          'save-written': () => {
            document.documentElement.dataset['testPoint'] = 'save-written';
            return new Promise(() => undefined);
          }
        }
      });
    }, testPointsKey);
    const fixture = await roleFixture(page.request);
    const account = fixture.accounts.editor;
    await login(page, account);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '写入后关页' });
    await expect(page.locator('html')).toHaveAttribute('data-test-point', 'save-written');
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'trunk');
    // 关闭页面，在同一浏览器上下文里重新打开同一工作台（同一登录会话、同一本机库，不带注入点）
    const context = page.context();
    await page.close();
    const again = await context.newPage();
    await again.goto('/');
    await enterWorkbench(again);
    await expect(chip(again)).toHaveText(
      branchText(autoName(account.email), t('仅在此设备'), t('未推送 {v0}', { v0: 1 }))
    );
    await expectList(again, '资产分类', 'name', ['写入后关页']);
  }
);

test(
  '本机记录里「调价」那一条被删掉（注入）：重新打开后仍停在这条分支上、2 项修改都在、↑N 为 2，名称为「找回的修改」、仅在此设备，没有新建空白分支，没有发命令（AC#9）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '改一' });
    await createRecord(page, '资产分类', { 分类名: '改二' });
    await expectUnpushed(page, 2);
    // 删掉本机分支记录（每条分支一个键，键前缀见 task-ledger.ts）里名称是「调价」的那条
    const removed = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter(key => key.startsWith('admin-collaboration-branch-v1:'));
      const mine = keys.filter(key => (JSON.parse(localStorage.getItem(key)!) as { name: string }).name === '调价');
      for (const key of mine) localStorage.removeItem(key);
      return mine.length;
    });
    expect(removed).toBe(1);
    const sent = commandLog(page);
    await page.reload();
    await enterWorkbench(page);
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'local');
    await expect(chip(page)).toHaveText(branchText(t('找回的修改'), t('仅在此设备'), t('未推送 {v0}', { v0: 2 })));
    await expectList(page, '资产分类', 'name', ['改一', '改二']);
    expect(await branchMenuNames(page)).toEqual([t('找回的修改')]);
    expect(sent).toEqual([]);
  }
);

test(
  '视口宽 760 像素、停在落后 1 个主干版本且有 2 项未推送修改的分支「调价」上：芯片只显示「调价」，可访问名称是完整描述，下拉第一行写出同样的描述，顶栏没有横向滚动（AC#3）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const merger = fixture.accounts.merger;
    await login(page, merger);
    await enterWorkbench(page);
    await createTask(page, '调价');
    await createRecord(page, '资产分类', { 分类名: '改一' });
    await createRecord(page, '资产分类', { 分类名: '改二' });
    // 主干在云端前进 1 个版本，拉取后分支落后 1 个
    await mergedElsewhere(page, fixture, merger.id, '主干新版', insertCategory('主干的新版本'));
    await expect(syncGroup(page).getByTestId('sync-pullable-count')).toHaveText('1', { timeout: 30_000 });
    await pullBranch(page);
    await expect(page.getByTestId('branch-chip-behind')).toContainText(t('落后 {v0}', { v0: 1 }));
    await page.setViewportSize({ width: 760, height: 900 });
    await page.reload();
    await enterWorkbench(page);
    const full = branchText(
      '调价',
      t('仅在此设备'),
      t('未推送 {v0} 条记录', { v0: 2 }),
      t('落后 {v0} 个主干版本', { v0: 1 })
    );
    await expect(chip(page)).toHaveText(t('分支：{v0}', { v0: '调价' }), { useInnerText: true });
    await expect(chip(page)).toHaveAttribute('aria-label', full);
    await chip(page).click();
    await expect(page.getByTestId('branch-menu').locator('.menu-title').first()).toHaveText(full);
    await closeBranchMenu(page);
    const scrollable = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(scrollable).toBe(false);
  }
);

test(
  '三端都没有旧的「我的任务」面板、「新建任务」按钮与写着「任务：名称」的状态行，位置只由芯片给出（AC#25）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '有了分支' });
    // 旧界面的词条已从目录里删除，这里按两种语言的原文核对；不会出现在任何一个工作台页面上
    const legacy = uiLanguage() === 'zh' ? ['我的任务', '新建任务', '任务：'] : ['My tasks', 'New task', 'Task:'];
    for (const view of ['分支', '我的修改', '变更请求'] as const) {
      await openView(page, view);
      for (const text of legacy) await expect(page.getByText(text)).toHaveCount(0);
    }
    await expect(chip(page)).toHaveAttribute('data-branch-state', 'local');
  }
);
