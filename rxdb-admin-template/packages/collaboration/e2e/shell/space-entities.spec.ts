import { expect, test, type Browser, type CDPSession, type Locator, type Page, type Request } from '@playwright/test';
import { roleFixture, type RoleFixture } from '../fixtures.js';
import {
  accountContext,
  actionIcon,
  bilingual,
  closeBranchMenu,
  createRecord,
  createTask,
  deleteRecord,
  editor,
  editRecord,
  enterWorkbench,
  entityTab,
  expectForbidden,
  expectList,
  field,
  fillField,
  freshOtp,
  listRecords,
  login,
  logout,
  mainRecords,
  mergeToMain,
  openBranchMenu,
  openVersionByAddress,
  openView,
  pushBranch,
  recordValue,
  rowOf,
  state,
  syncGroup,
  t
} from '../support/index.js';

/**
 * 团队空间的实体页（ADMIN-US-238）的三端用例：三个 Playwright 项目跑同一份文件（AC#11）。
 */

const badge = (page: Page) => syncGroup(page).getByTestId('sync-pushable-count');
const addButton = (page: Page) => editor(page).getByRole('button', { name: t('+ 新增'), exact: true });
const writeBlocked = (page: Page) => editor(page).getByTestId('entity-write-blocked');
/** 侧栏空间菜单里的「变更请求」（模态对话框打开时侧栏不在无障碍树里，按标识找）。 */
const changesLink = (page: Page) => page.getByTestId('space-changes').first();

/** 记下页面发往命令入口的请求（只看 POST）。 */
function commandLog(page: Page) {
  const sent: string[] = [];
  page.on('request', (request: Request) => {
    if (request.method() === 'POST' && request.url().includes('/commands')) sent.push(request.url());
  });
  return sent;
}

/** 列表视图设置里的下拉（rxdb-model 的 FormSelect：组合框加选项列表）：点开名为 `label` 的组合框，选名为 `option` 的一项。 */
async function chooseViewOption(page: Page, label: string, option: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
}

/** 列表里当前列出的分类名（不重选实体，保留地址里的筛选）。 */
async function listedNames(page: Page): Promise<unknown[]> {
  return ((await listRecords(page, ['name'])) ?? []).map(record => record['name']).sort();
}

/** 列表视图设置里按分类名升序排序，等列表跟着重排（字符串按 Unicode 码点比较：乙 U+4E59 在 甲 U+7532 之前）。 */
async function sortCategoriesAscending(page: Page) {
  await editor(page).getByText(t('排序'), { exact: true }).click();
  await chooseViewOption(page, t('添加排序字段'), t('分类名'));
  await chooseViewOption(page, t('{p0}排序方向').replace('{p0}', t('分类名')), t('升序'));
  await expect
    .poll(async () => ((await listRecords(page, ['name'])) ?? []).map(record => record['name']))
    .toEqual(['乙分类', '甲分类']);
  await page.keyboard.press('Escape');
}

/** 把列表滚到最后一行（表格画在画布上，经表格实例滚动）。 */
async function scrollListToEnd(page: Page) {
  await editor(page)
    .locator('canvas')
    .first()
    .evaluate(canvas => {
      const table = (
        canvas as unknown as {
          __vtable__: { rowCount: number; scrollToCell(cell: { col: number; row: number }): void };
        }
      ).__vtable__;
      table.scrollToCell({ col: 0, row: table.rowCount - 1 });
    });
}

/** 在列表工具栏的筛选里加一条「名称包含 text」的条件并确定（与本机数据实体页同一套筛选）。 */
async function filterNameContains(page: Page, text: string) {
  await editor(page)
    .getByRole('button', { name: t('筛选') })
    .click();
  await page.getByRole('button', { name: t('添加第一个条件') }).click();
  const rule = page.locator('.rxdb-query-rule').first();
  await rule.locator('button[data-rxdb-query-picker]').first().click();
  await page.locator('[role="treeitem"][data-rxdb-field="name"]').click();
  await rule.locator('button[data-rxdb-query-picker]').nth(1).click();
  await page.locator('[role="option"][data-rxdb-option="contains"]').click();
  await rule.locator(`input[placeholder="${t('输入值')}"]`).fill(text);
  await page.getByRole('button', { name: t('确定'), exact: true }).click();
}

/**
 * 管理员（持有合并权）在无需审核的工作台里建好分属三个实体的记录并一键合并进主干（ADMIN-US-262 步骤四）：
 * 分类「乙分类」「甲分类」、资产「甲资产」（分类甲分类）、项目「甲项目」。之后进入工作台的账号首次载入就带着它们。
 *
 * @returns 合并之后的主干头（这批记录进主干的那个版本）
 */
async function seedMain(browser: Browser, baseURL: string | undefined, fixture: RoleFixture): Promise<string> {
  const adminSide = await accountContext(browser, baseURL, fixture.accounts.admin);
  const admin = adminSide.page;
  await enterWorkbench(admin);
  await createTask(admin, '主干种子');
  await createRecord(admin, '资产分类', { 分类名: '乙分类' });
  await createRecord(admin, '资产分类', { 分类名: '甲分类' });
  await createRecord(admin, '资产', { 名称: '甲资产' }, { 分类: '甲分类' });
  await createRecord(admin, '项目', { 项目名: '甲项目' });
  await pushBranch(admin);
  await mergeToMain(admin);
  const head = (await state(admin, fixture, fixture.workbench)).head;
  await adminSide.context.close();
  return head;
}

/** 以查看方式打开「甲分类」的详情：没有保存入口，字段只读，直接关闭。 */
async function viewCategoryReadOnly(page: Page) {
  const view = await actionIcon(page, 'view-action', await rowOf(page, '资产分类', 'name', '甲分类'));
  await page.mouse.click(view.x, view.y);
  await expectViewMode(page);
}

/** 打开着的详情是查看方式：字段只读、没有保存；Esc 关闭。 */
async function expectViewMode(page: Page) {
  // 查看方式的字段是只读的：显示为文字或只读输入框，两种都不能编辑
  const name = field(page, '分类名');
  await expect(async () => {
    const input = name.locator('input');
    expect((await input.count()) ? await input.inputValue() : await name.innerText()).toContain('甲分类');
  }).toPass();
  await expect(name.locator('input:not([readonly]):not([disabled])')).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('button', { name: t('保存'), exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

/**
 * 让授权函数答 503（ADMIN-US-238 AC#9）：页面由离线外壳的 Service Worker 控制，Playwright 的 route 拦不到回落到网络的请求，
 * 改在浏览器的网络层拦下授权函数的 POST。返回放开拦截的函数。
 */
async function failGrants(page: Page): Promise<() => Promise<void>> {
  const cdp: CDPSession = await page.context().newCDPSession(page);
  let failing = true;
  cdp.on('Fetch.requestPaused', event => {
    const request = event.request as { method: string };
    if (failing && request.method === 'POST')
      void cdp.send('Fetch.fulfillRequest', {
        requestId: event.requestId,
        responseCode: 503,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Access-Control-Allow-Origin', value: '*' }
        ],
        body: Buffer.from(JSON.stringify({ message: 'Service Unavailable' })).toString('base64')
      });
    else void cdp.send('Fetch.continueRequest', { requestId: event.requestId });
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/rest/v1/rpc/rxdb_caller_grants*' }] });
  return async () => {
    failing = false;
    await cdp.send('Fetch.disable');
    await cdp.detach();
  };
}

test(
  '每个实体各有地址，是本机数据同一套列表；浏览不产生修改；断网后同样可用；空间里没有的实体显示失败态（AC#1）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    // 注册清单就是工作台实体（ADMIN-US-246）：资产三个、planning 两个与商品一个（ADMIN-US-282）
    const links = page.getByTestId('space-entity-nav-link');
    await expect(links).toHaveCount(6);
    for (let index = 0; index < (await links.count()); index++) {
      await links.nth(index).click();
      await expect(page).toHaveURL(/\/entities\/[^/]+\/[^/]+$/);
      await expect(editor(page).locator('canvas').first()).toBeVisible();
    }
    await expect(badge(page)).toHaveCount(0);
    // 断网后冷启动同一个实体页：不联网进入此设备载入过的空间，列表照常可用
    await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
    const here = page.url();
    await page.context().setOffline(true);
    await page.reload();
    await expect(editor(page).locator('canvas').first()).toBeVisible();
    expect(page.url()).toBe(here);
    await expect(badge(page)).toHaveCount(0);
    await page.context().setOffline(false);
    // 工作台里没有的实体（注册清单之外）：失败态
    await page.goto('/entities/planning/Nope');
    await expect(page.getByTestId('entity-load-failed')).toBeVisible();
  }
);

test(
  '主干有分属多个实体的记录：只读成员筛选、按列排序、滚到底、以查看方式打开详情后直接关闭，断网后重复；列出的与主干一致，全程没有修改（AC#1、AC#3 的查看方式）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await seedMain(browser, baseURL, fixture);

    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
    for (const online of [true, false]) {
      if (!online) {
        await page.context().setOffline(true);
        await page.reload();
      }
      await expectList(page, '资产', 'name', ['甲资产']);
      await expectList(page, '资产分类', 'name', ['甲分类', '乙分类']);
      // 筛选：名称包含「甲」只留一条，清除后回到全部
      await filterNameContains(page, '甲');
      await expect.poll(() => listedNames(page)).toEqual(['甲分类']);
      await editor(page).getByTestId('clear-filter').click();
      await expect.poll(() => listedNames(page)).toEqual(['乙分类', '甲分类']);
      // 排序：按分类名升序，列表跟着重排；升序与默认的 id 降序顺序不同，证明排序生效
      await sortCategoriesAscending(page);
      await scrollListToEnd(page);
      // 以查看方式打开一条记录的详情后直接关闭
      await viewCategoryReadOnly(page);
      await expect(badge(page)).toHaveCount(0);
    }
    await page.context().setOffline(false);
  }
);

test(
  '编辑者逐个实体浏览：筛选、排序、滚到底、打开详情后直接关闭，断网后重复；列出的与主干一致，全程没有修改，主干不变（AC#1）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await seedMain(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const main = await mainRecords(page, fixture, fixture.workbench);
    await expect(page.locator('.collaboration')).toHaveAttribute('data-offline-ready', 'true');
    for (const online of [true, false]) {
      if (!online) {
        await page.context().setOffline(true);
        await page.reload();
      }
      // 每个实体各有地址，列出的记录与主干一致
      await expectList(page, '资产', 'name', ['甲资产']);
      await expectList(page, '项目', 'name', ['甲项目']);
      await expectList(page, '资产分类', 'name', ['乙分类', '甲分类']);
      // 筛选：名称包含「甲」只留一条，清除后回到全部
      await filterNameContains(page, '甲');
      await expect.poll(() => listedNames(page)).toEqual(['甲分类']);
      await editor(page).getByTestId('clear-filter').click();
      await expect.poll(() => listedNames(page)).toEqual(['乙分类', '甲分类']);
      await sortCategoriesAscending(page);
      await scrollListToEnd(page);
      // 打开详情后直接关闭：有编辑权时详情是编辑方式，不改动、不保存
      expect(await recordValue(page, '资产分类', ['name', '甲分类'], '分类名')).toBe('甲分类');
      await expect(badge(page)).toHaveCount(0);
      await expect(page.getByTestId('entity-load-failed')).toHaveCount(0);
    }
    await page.context().setOffline(false);
    expect(await mainRecords(page, fixture, fixture.workbench)).toBe(main);
  }
);

test(
  '在自己的分支上保存：每次立即生效、不推送，↑N 按记录计；刷新后修改都在；保存期间命令入口没有收到请求（AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const main = await mainRecords(page, fixture, fixture.workbench);
    await createTask(page, '实体页编辑');
    const sent = commandLog(page);
    await createRecord(page, '资产分类', { 分类名: '新增的分类' });
    await createRecord(page, '资产分类', { 分类名: '要删的分类' });
    await editRecord(page, '资产分类', ['name', '新增的分类'], { 分类名: ['新增的分类', '改过的分类'] });
    await deleteRecord(page, '资产分类', ['name', '要删的分类']);
    await expect(badge(page)).toHaveText('1');
    expect(sent).toEqual([]);
    // 修改只在自己的分支上：主干不变，工作台的另一名成员看不到
    expect(await mainRecords(page, fixture, fixture.workbench)).toBe(main);
    const other = await accountContext(browser, baseURL, fixture.accounts.viewer);
    await enterWorkbench(other.page);
    await entityTab(other.page, '资产分类');
    await expect
      .poll(async () => {
        const names = (await listRecords(other.page, ['name']))?.map(record => record['name']);
        return names ? names.includes('改过的分类') : null;
      })
      .toBe(false);
    await other.context.close();
    await page.reload();
    await expectList(page, '资产分类', 'name', ['改过的分类']);
    await expect(badge(page)).toHaveText('1');
  }
);

test(
  '三个实体里各做一处并保存：新增一条、编辑一条、删除一条，↑N 为 3，命令入口没有请求；刷新后三处都在；另一账号看不到、主干不变（AC#2）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await seedMain(browser, baseURL, fixture);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const main = await mainRecords(page, fixture, fixture.workbench);
    await createTask(page, '三个实体各一处');
    const sent = commandLog(page);
    await createRecord(page, '资产分类', { 分类名: '新增的分类' });
    await editRecord(page, '项目', ['name', '甲项目'], { 项目名: ['甲项目', '改过的项目'] });
    await deleteRecord(page, '资产', ['name', '甲资产']);
    await expect(badge(page)).toHaveText('3');
    expect(sent).toEqual([]);
    await expectList(page, '资产分类', 'name', ['乙分类', '甲分类', '新增的分类']);
    await expectList(page, '项目', 'name', ['改过的项目']);
    await expectList(page, '资产', 'name', []);
    expect(await mainRecords(page, fixture, fixture.workbench)).toBe(main);
    // 另一账号进入工作台：三个实体里都还是主干的样子
    const other = await accountContext(browser, baseURL, fixture.accounts.viewer);
    await enterWorkbench(other.page);
    await expectList(other.page, '资产分类', 'name', ['乙分类', '甲分类']);
    await expectList(other.page, '项目', 'name', ['甲项目']);
    await expectList(other.page, '资产', 'name', ['甲资产']);
    await other.context.close();
    // 刷新后三处修改都在，↑N 仍为 3
    await page.reload();
    await expectList(page, '资产分类', 'name', ['乙分类', '甲分类', '新增的分类']);
    await expectList(page, '项目', 'name', ['改过的项目']);
    await expectList(page, '资产', 'name', []);
    await expect(badge(page)).toHaveText('3');
  }
);

test('团队空间从资产弹窗新建分类，两条记录都写入当前工作分支', bilingual, async ({ page }) => {
  const fixture = await roleFixture(page.request);
  await login(page, fixture.accounts.editor);
  await enterWorkbench(page);
  await createTask(page, '补录资产和分类');
  await entityTab(page, '资产');
  const path = '/entities/assets/Asset';
  await expect(page).toHaveURL(url => url.pathname === path);
  await addButton(page).click();
  await fillField(page, '名称', '团队打印机');

  const category = field(page, '分类');
  await category.getByRole('button', { name: t('新建分类'), exact: true }).click();
  const categoryDialog = page
    .locator('.entity-detail-dialog')
    .filter({ has: field(page, '分类名') })
    .last();
  await categoryDialog
    .getByRole('group', { name: new RegExp(t('分类名')) })
    .getByRole('textbox')
    .fill('团队外设');
  await categoryDialog.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(categoryDialog).toBeHidden();
  await expect(category.getByRole('combobox')).toHaveText('团队外设');
  await expect(field(page, '名称').getByRole('textbox')).toHaveValue('团队打印机');

  await page.getByRole('button', { name: t('保存'), exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === path);
  await expect(badge(page)).toHaveText('2');
  await page.reload();
  await expectList(page, '资产', 'name', ['团队打印机']);
  await expectList(page, '资产分类', 'name', ['团队外设']);
});

test(
  '只读成员与审核者：没有新增入口、列表上方常驻写明角色的只读说明；绕过界面上传被服务端拒绝（AC#3）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    const space = fixture.workbench;
    for (const [role, label] of [
      ['viewer', '只读成员'],
      ['reviewer', '审核者']
    ] as const) {
      await login(page, fixture.accounts[role]);
      await enterWorkbench(page);
      // 站点根落到概览（ADMIN-US-247 AC#10）：经侧栏进入第一个实体页
      await openView(page, '分支');
      await expect(editor(page).locator('canvas').first()).toBeVisible();
      const notice = page.getByTestId('space-entity-readonly');
      await expect(notice).toContainText(t(label));
      await expect(notice).toHaveAttribute('role', 'status');
      await expect(addButton(page)).toHaveCount(0);
      await logout(page);
    }
    await login(page, await freshOtp(page.request, fixture.accounts.viewer));
    await expectForbidden(page, { supabaseUrl: fixture.supabaseUrl, supabaseKey: fixture.supabaseKey }, space, {
      type: 'task',
      id: crypto.randomUUID(),
      name: '只读成员',
      expectedHead: 'unknown',
      operationId: crypto.randomUUID()
    });
  }
);

test(
  '只读成员与审核者只用键盘走一遍：Tab 依次经过的控件里没有新增与删除；说明是读屏可读的状态；只用键盘定位到一行、回车以查看方式打开详情，关闭后焦点回到那一行（AC#3）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await seedMain(browser, baseURL, fixture);
    for (const role of ['viewer', 'reviewer'] as const) {
      await login(page, fixture.accounts[role]);
      await enterWorkbench(page);
      await entityTab(page, '资产分类');
      await expectList(page, '资产分类', 'name', ['乙分类', '甲分类']);
      const notice = page.getByTestId('space-entity-readonly');
      await expect(notice).toHaveAttribute('role', 'status');
      // 焦点从实体页顶部出发，只按 Tab 走四十下，记下每一站的可访问名称
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const stops: string[] = [];
      for (let step = 0; step < 40; step++) {
        await page.keyboard.press('Tab');
        stops.push(
          await page.evaluate(() => {
            const element = document.activeElement as HTMLElement | null;
            const label = element?.getAttribute('aria-label') ?? element?.innerText ?? '';
            return label.trim().split('\n')[0];
          })
        );
      }
      // 走得到列表工具栏的筛选，却没有新增与删除
      expect(stops).toContain(t('筛选'));
      expect(stops).not.toContain(t('+ 新增'));
      expect(stops.filter(stop => stop.includes(t('删除')))).toEqual([]);
      await expect(addButton(page)).toHaveCount(0);
      // 只用键盘打开详情（根 US-546 的行级键盘入口）：Tab 走到列表的行，方向键移到「甲分类」那一行，回车以查看方式打开；
      // Esc 关闭后焦点回到那一行
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const focusedRow = () =>
        page.evaluate(() => {
          const element = document.activeElement as HTMLElement | null;
          return element?.dataset['testid'] === 'entity-row' ? (element.getAttribute('aria-label') ?? '') : null;
        });
      for (let step = 0; step < 40 && (await focusedRow()) === null; step++) await page.keyboard.press('Tab');
      expect(await focusedRow()).not.toBeNull();
      for (let step = 0; step < 3 && !(await focusedRow())?.includes('甲分类'); step++)
        await page.keyboard.press('ArrowDown');
      expect(await focusedRow()).toContain('甲分类');
      await page.keyboard.press('Enter');
      await expectViewMode(page);
      expect(await focusedRow()).toContain('甲分类');
      await logout(page);
    }
  }
);

test(
  '编辑表单有未保存的输入：离开前浏览器提示；点侧栏另一个菜单与后退都被拦下、焦点回到表单并提示，取消后可以离开（AC#4）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '未保存的输入');
    await entityTab(page, '资产');
    await entityTab(page, '资产分类');
    await addButton(page).click();
    await fillField(page, '分类名', '还没保存');
    const marker = page.locator('[data-testid="space-entities"] [data-unsaved-input]');
    await expect(marker).toHaveCount(1);
    await expect(page.locator('p[data-unsaved-input]')).toHaveCount(0);
    // 刷新或关页：离开提示由 beforeunload 的默认行为被取消触发
    expect(
      await page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(event);
        return event.defaultPrevented;
      })
    ).toBe(true);
    const here = page.url();
    const inDialog = () => page.evaluate(() => !!document.activeElement?.closest('dialog[open], [role="dialog"]'));
    // 对话框是模态的：鼠标点不到侧栏，这里直接派发点击
    await changesLink(page).dispatchEvent('click');
    await expect(page.getByText(t('先在编辑界面里保存或取消未保存的输入'), { exact: true }).first()).toBeVisible();
    expect(page.url()).toBe(here);
    expect(await inDialog()).toBe(true);
    await page.goBack();
    await expect(page).toHaveURL(here);
    await expect(marker).toHaveCount(1);
    await page.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(marker).toHaveCount(0);
    await changesLink(page).click();
    await expect(page).toHaveURL(/\/pulls$/);
  }
);

test(
  '未保存的输入：后退被拦下并提示、焦点回到表单，保存之后可以离开，再后退不再被拦（AC#4）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '保存后离开');
    await entityTab(page, '资产分类');
    await addButton(page).click();
    await fillField(page, '分类名', '保存了再走');
    const marker = page.locator('[data-testid="space-entities"] [data-unsaved-input]');
    await expect(marker).toHaveCount(1);
    await expect(page.locator('p[data-unsaved-input]')).toHaveCount(0);
    const prompt = page.getByText(t('先在编辑界面里保存或取消未保存的输入'), { exact: true });
    await expect(prompt).toHaveCount(0);
    const here = page.url();
    // 点浏览器后退：被拦下，焦点回到表单，提示出现
    await page.goBack();
    await expect(prompt.first()).toBeVisible();
    await expect(page).toHaveURL(here);
    expect(await page.evaluate(() => !!document.activeElement?.closest('dialog[open], [role="dialog"]'))).toBe(true);
    await expect(marker).toHaveCount(1);
    // 保存后可以进入侧栏的另一个菜单
    await page.getByRole('button', { name: t('保存'), exact: true }).click();
    await expect(page.getByRole('tab', { name: t('基本信息'), exact: true })).toHaveCount(0);
    await expect(marker).toHaveCount(0);
    await changesLink(page).click();
    await expect(page).toHaveURL(/\/pulls$/);
    await page.goBack();
    await expect(page).toHaveURL(here);
  }
);

test(
  '带记录标识筛选条件的地址：只列出存在的记录，筛选区有可清除的条件；清除后列出全部，不存在的标识不报错（AC#5）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '筛选入参');
    await createRecord(page, '资产分类', { 分类名: '甲分类' });
    await createRecord(page, '资产分类', { 分类名: '乙分类' });
    await expectList(page, '资产分类', 'name', ['甲分类', '乙分类']);
    const records = (await listRecords(page, ['id', 'name'])) ?? [];
    const kept = records.find(record => record['name'] === '甲分类')?.['id'];
    expect(typeof kept).toBe('string');
    const filter = { combinator: 'and', rules: [{ field: 'id', operator: 'in', value: [kept, 'missing-record'] }] };
    const path = new URL(page.url()).pathname;
    await page.goto(`${path}?filter=${encodeURIComponent(JSON.stringify(filter))}`);
    await expect.poll(() => listedNames(page)).toEqual(['甲分类']);
    const clear = editor(page).getByTestId('clear-filter');
    await expect(clear).toBeVisible();
    await clear.click();
    await expect.poll(() => listedNames(page)).toEqual(['乙分类', '甲分类']);
    await expect(page.getByTestId('entity-load-failed')).toHaveCount(0);
  }
);

test(
  '内嵌编辑区与主干只读表都不在了；实体页上方没有旧「工作台」面板（D-28：没有页头、上下文条与分支操作条，上下文条在分支菜单里）；另存为新分支已迁到分叉条目上（ADMIN-US-232 AC#2），放弃修改在「我的修改」页仍可用（AC#7）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createTask(page, '上下文区');
    await createRecord(page, '资产分类', { 分类名: '上下文区的分类' });
    // 内嵌编辑区已下线：三端源码与用例里都没有它的标识，由迁移清单校验（tests/e2e-migration.spec.ts）
    await expect(page.locator('[data-shared-head]')).toHaveCount(0);
    await expect(page.getByTestId('space-workspace')).toHaveCount(0);
    // D-28：实体页上方没有旧「工作台」面板——没有页头、上下文条与分支操作条；上下文条在分支菜单里
    const workbench = page.locator('.collaboration');
    await expect(workbench.getByRole('heading', { name: t('工作台'), exact: true })).toHaveCount(0);
    await expect(workbench.getByTestId('branch-context')).toHaveCount(0);
    await expect(workbench.getByTestId('branch-actions')).toHaveCount(0);
    const menu = await openBranchMenu(page);
    await expect(menu.getByTestId('branch-context')).toHaveCount(0);
    // 创建或查看变更请求的主动作由分支菜单承接（ADMIN-US-262）
    await expect(menu.getByTestId('branch-main-action')).toBeVisible();
    await closeBranchMenu(page);
    // 实体页签与侧栏的「工作区」都不存在：实体页里没有页签栏，侧栏没有叫「工作区」的入口
    await expect(editor(page).getByRole('tab')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /^(工作区|Workspace)$/ })).toHaveCount(0);
    // 「另存为新分支」由 ADMIN-US-232 AC#2 接替：出路只在「我的修改」页的分叉条目上，实体页上方不再有它
    await expect(page.getByRole('button', { name: t('另存为新分支…'), exact: true })).toHaveCount(0);
    // 「放弃修改」的入口由「我的修改」页接替（ADMIN-US-231 AC#8）：上下文区不再有它，在「我的修改」页仍可用
    await expect(page.locator('.collaboration').getByRole('button', { name: t('放弃修改'), exact: true })).toHaveCount(
      0
    );
    await expect(editor(page)).toBeVisible();
    await openView(page, '我的修改');
    await expect(page.getByTestId('my-changes-discard')).toBeVisible();
    // 「合并到主干」不挂「我的修改」页（2026-12-08 用户拍板）；其余主动作照挂，与分支菜单同一个判定
    await expect(page.getByTestId('my-changes-main-actions')).toHaveCount(1);
    const mainAction = page.getByTestId('my-changes-main-action');
    await expect(mainAction).toHaveCount(1);
    // 未推送的修改、保护档「无需审核」（本夹具）：主动作是「推送并请求合并」（不是被排除的「合并到主干」）
    await expect(mainAction).toHaveAttribute('data-action', 'push-and-request-merge');
  }
);

test(
  '有编辑权的成员首次在此设备进入空间、授权读取失败：可以浏览、没有写入口，写明还没取到授权、不显示角色说明；放开后不刷新即出现写入口（AC#9）',
  bilingual,
  async ({ page }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    // 登录后直接进入工作台并开库（ADMIN-US-237，D-25）：在登录之前挡下授权函数
    const release = await failGrants(page);
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 站点根落到概览（ADMIN-US-247 AC#10）：经侧栏进入第一个实体页
    await openView(page, '分支');
    await expect(editor(page).locator('canvas').first()).toBeVisible();
    await expect(writeBlocked(page)).toHaveText(t('还没取到授权：暂时不能新增、编辑或删除'));
    await expect(page.getByTestId('space-entity-readonly')).toHaveCount(0);
    await expect(addButton(page)).toHaveCount(0);
    await release();
    // 触发重连：联网后补齐空间状态时团队库连上授权来源，不刷新页面
    await page.context().setOffline(true);
    await page.context().setOffline(false);
    await expect(writeBlocked(page)).toHaveCount(0);
    await expect(addButton(page)).toBeVisible();
    await expect(page.getByTestId('space-entity-readonly')).toHaveCount(0);
  }
);

/** 断言 `note` 整个排在列表画布的上方（说明在实体页里列表之上的位置，三端相同）。 */
async function expectAboveList(page: Page, note: Locator) {
  const canvas = editor(page).locator('canvas').first();
  await expect(async () => {
    const [noteBox, listBox] = await Promise.all([note.boundingBox(), canvas.boundingBox()]);
    expect(noteBox).not.toBeNull();
    expect(listBox).not.toBeNull();
    expect(noteBox!.y + noteBox!.height).toBeLessThanOrEqual(listBox!.y);
  }).toPass({ timeout: 5000 });
}

test(
  '实体页上方的说明三端位置、文案、testid 相同：只读说明、有未保存的输入、历史恢复的说明都排在列表之上（AC#11）',
  bilingual,
  async ({ page, browser, baseURL }) => {
    const fixture = await roleFixture(page.request, 0, 'none');
    const earliest = await seedMain(browser, baseURL, fixture);
    // 第二个主干版本：恢复到第一个版本才会有可恢复的差异
    const adminSide = await accountContext(browser, baseURL, await freshOtp(page.request, fixture.accounts.admin));
    await enterWorkbench(adminSide.page);
    await createTask(adminSide.page, '第二版');
    await createRecord(adminSide.page, '资产分类', { 分类名: '丙分类' });
    await pushBranch(adminSide.page);
    await mergeToMain(adminSide.page);
    await adminSide.context.close();

    // 只读说明：列表之上，读屏可读（status），写明角色
    await login(page, fixture.accounts.viewer);
    await enterWorkbench(page);
    await entityTab(page, '资产分类');
    const notice = page.getByTestId('space-entity-readonly');
    await expect(notice).toHaveAttribute('role', 'status');
    await expect(notice).toContainText(t('只读成员'));
    await expectAboveList(page, notice);
    await logout(page);

    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 历史恢复的说明：从最早的主干版本恢复，实体页上方给出这一句（这台设备首次进入时已拉到它，历史页签不列已拉取的版本：经地址按标识打开）
    await openView(page, '历史');
    const first = await openVersionByAddress(page, earliest);
    await first.getByTestId('history-restore').click();
    await page.getByTestId('history-restore-confirm').getByTestId('history-restore-accept').click();
    await openView(page, '分支');
    const restoring = page.getByText(t('修改来自历史版本的恢复，推送后形成新的版本'), { exact: true });
    await expect(restoring).toBeVisible();
    await expectAboveList(page, restoring);
    await entityTab(page, '资产分类');
    await addButton(page).click();
    await fillField(page, '分类名', '还没保存');
    await expect(page.locator('[data-unsaved-input]')).toHaveCount(1);
    await expect(page.locator('p[data-unsaved-input]')).toHaveCount(0);
    await expect(restoring).toBeVisible();
    await page.getByRole('button', { name: t('取消'), exact: true }).click();
    await expect(page.locator('[data-unsaved-input]')).toHaveCount(0);
  }
);
