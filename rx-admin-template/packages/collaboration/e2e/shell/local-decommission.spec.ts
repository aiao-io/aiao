import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { roleFixture } from '../fixtures.js';
import { expectUnpushed, openSearch } from '../support/collaboration.js';
import {
  accountMenu,
  bilingual,
  createRecord,
  enterWorkbench,
  freshOtp,
  login,
  logout,
  offlineShellCached,
  preferencesKey,
  pushBranch,
  whileOffline
} from '../support/index.js';

/** 本机数据、本机库的说法（中英文界面）：下线之后不该再出现。 */
const localDataText = /本机数据|本机库|设备共用|local data|local library/i;
/**
 * 本机工作台库下线（ADMIN-US-267 步骤二）：外壳不再创建、打开或探测本机库，`/local/…` 子树删去、旧地址落到工作台的同名页面，账号菜单、
 * 「此设备上的数据」、侧栏与命令面板里都没有本机数据的入口，此设备上的旧库（按账号派生的本机库与 ADMIN-US-222 之前的设备共用库）
 * 原样留在浏览器里。按 D-30 只在 React 的中英文两个项目上验收。
 *
 * 「升级前的本机库」由用例在页面脚本加载之前直接写进 IndexedDB（库名同下线前的派生形状，内容里有一条含关键词的记录），不经界面；
 * 「没有打开」靠页面脚本加载之前包一层 `indexedDB.open`、`indexedDB.deleteDatabase` 记下库名来断言，「没有写入、没有删除」比对预置
 * 的库名与内容（技术笔记「用例怎样断言没有打开」）。
 */

/** 预置的两个旧库：下线前按账号派生的本机库（`<库名>-<身份键>`）与 ADMIN-US-222 之前的设备共用库（库名就是配置的库名）。 */
const legacyLibraries = ['admin-workbench-0123456789abcdef0123@0_1.sqlite.db', 'admin-workbench@0_1.sqlite.db'];
/** 旧库里那条记录的内容：含命令面板与搜索要查的关键词。 */
const legacyRecord = { id: 'legacy-1', name: '下线检索词' };

/**
 * 在页面脚本加载之前：预置旧库（只在这个浏览器上下文第一次载入时写入），并记下页面打开与删除的 IndexedDB 库名
 * （`window.__idbLog`，跨刷新保存在 sessionStorage）。
 */
async function seedLegacyAndWatch(context: BrowserContext) {
  await context.addInitScript(
    ({ names, record }) => {
      const log = (kind: string, name: string) => {
        const entries = JSON.parse(sessionStorage.getItem('__idbLog') ?? '[]') as string[];
        entries.push(`${kind}:${name}`);
        sessionStorage.setItem('__idbLog', JSON.stringify(entries));
      };
      const open = indexedDB.open.bind(indexedDB);
      const remove = indexedDB.deleteDatabase.bind(indexedDB);
      if (!localStorage.getItem('__legacySeeded')) {
        localStorage.setItem('__legacySeeded', '1');
        for (const name of names) {
          const request = open(name, 1);
          request.onupgradeneeded = () => request.result.createObjectStore('legacy', { keyPath: 'id' }).put(record);
          request.onsuccess = () => request.result.close();
        }
      }
      indexedDB.open = (name: string, version?: number) => {
        log('open', name);
        return open(name, version);
      };
      indexedDB.deleteDatabase = (name: string) => {
        log('delete', name);
        return remove(name);
      };
    },
    { names: legacyLibraries, record: legacyRecord }
  );
}

/** 页面打开、删除过的 IndexedDB 库名。 */
const idbLog = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('__idbLog') ?? '[]') as string[]);

/** 旧库都原样在：库名还在、里面那条记录不变（读的时候绕开包过的 open，不记进日志）。 */
async function expectLegacyUntouched(page: Page) {
  const contents = await page.evaluate(async names => {
    const listed = (await indexedDB.databases()).map(item => item.name);
    const read = (name: string) =>
      new Promise<unknown>(resolve => {
        const request = IDBFactory.prototype.open.call(indexedDB, name);
        request.onsuccess = () => {
          const db = request.result;
          const get = db.transaction('legacy').objectStore('legacy').getAll();
          get.onsuccess = () => {
            db.close();
            resolve(get.result);
          };
        };
      });
    return Promise.all(names.map(async name => ({ listed: listed.includes(name), rows: await read(name) })));
  }, legacyLibraries);
  for (const item of contents) expect(item).toEqual({ listed: true, rows: [legacyRecord] });
}

/** 旧库没有被打开或删除；页面打开的 sqlite 库只有工作台副本（每个账号一个），没有新建本机库。 */
async function expectNoLocalLibrary(page: Page, accounts = 1) {
  const log = await idbLog(page);
  for (const name of legacyLibraries) {
    expect(log).not.toContain(`open:${name}`);
    expect(log).not.toContain(`delete:${name}`);
  }
  const opened = new Set(log.filter(entry => entry.startsWith('open:') && entry.endsWith('.sqlite.db')));
  expect(opened.size).toBeLessThanOrEqual(accounts);
  expect([...opened].every(entry => /-[0-9a-f]{20}@0_1\.sqlite\.db$/.test(entry))).toBe(true);
}

/** 地址的路径变成 `path`（旧地址 `/local/…` 的正则会先匹配上旧地址本身，所以比对整段路径）。 */
async function expectPath(page: Page, path: string) {
  await expect.poll(() => new URL(page.url()).pathname).toBe(path);
}

/** 账号菜单与「此设备上的数据」都没有本机数据的入口与行。 */
async function expectNoLocalEntries(page: Page) {
  await accountMenu(page).click();
  const menu = page.getByTestId('account-menu');
  await expect(menu.getByTestId('account-device-data')).toBeVisible();
  await expect(menu.getByTestId('account-local-data')).toHaveCount(0);
  await expect(menu).not.toContainText(localDataText);
  await menu.getByTestId('account-device-data').click();
  const dialog = page.getByTestId('device-data');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-row-kind="local"]')).toHaveCount(0);
  await expect(dialog.locator('input[type="file"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
}

test(
  'AC#1、AC#2、AC#6：有旧本机库的甲与从没有过本机库的乙都直接进入工作台；没有本机数据的入口、横幅与侧栏条目；命令面板与搜索只给工作台的记录；推送只带走新增的那一条；换号后两个标签页都发现；旧库没有被打开',
  bilingual,
  async ({ browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const context = await browser.newContext({ baseURL });
    await seedLegacyAndWatch(context);
    const page = await context.newPage();
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    // 没有任何搬入、导入或「此设备有旧数据」的引导
    await expect(page.getByText(/搬入|从本机数据导入|此设备有旧数据|Import from local data/)).toHaveCount(0);
    await expect(page.getByTestId('local-data-banner')).toHaveCount(0);
    expect(await page.locator('aside a[href^="/local"]').count()).toBe(0);
    await page.reload();
    await enterWorkbench(page);
    // 断网再恢复：工作台照常，仍不碰旧库
    await whileOffline(page, async () => {
      await expect(page.getByTestId('workbench-sync-group')).toBeVisible();
    });
    await createRecord(page, '资产分类', { 分类名: '下线检索词' });
    await expectNoLocalEntries(page);
    // 命令面板只返回工作台的那条记录（旧库里有同一关键词）
    await page.getByTestId('admin-widget-search').click();
    await page.getByTestId('admin-palette-input').fill('下线检索词');
    await expect(page.getByTestId('admin-palette-option').filter({ hasText: '下线检索词' })).toHaveCount(1, {
      timeout: 30_000
    });
    expect(await page.getByTestId('admin-palette-option').filter({ hasText: '/local' }).count()).toBe(0);
    await page.keyboard.press('Escape');
    // 搜索页同样只有工作台的那条
    await openSearch(page);
    await page.getByTestId('search-input').fill('下线检索词');
    await expect(page.getByTestId('search-result')).toHaveCount(1, { timeout: 30_000 });
    // 侧栏实体菜单的徽标是工作台当前分支的数字（未推送 1 条）
    await expect(
      page.locator('[data-testid="menu-pushable-count"][data-entity="assets/AssetCategory"]').first()
    ).toHaveText('1');
    // 推送只带走新增的那一条
    const commandBodies: string[] = [];
    page.on('request', item => {
      if (item.method() === 'POST' && item.url().includes('/commands')) commandBodies.push(item.postData() ?? '');
    });
    await pushBranch(page);
    expect(commandBodies.join('\n')).not.toContain(legacyRecord.id);
    await expectNoLocalLibrary(page);
    await expectLegacyUntouched(page);
    // 同一浏览器两个标签页：一个退出甲、登录乙，另一个发现换号，乙看不到甲的数据
    const other = await context.newPage();
    await other.goto('/dashboard');
    await enterWorkbench(other);
    await logout(page);
    await expect(other).toHaveURL(/\/login\?redirect=/);
    await login(page, await freshOtp(request, fixture.accounts.viewer));
    await enterWorkbench(page);
    await other.goto('/search');
    await enterWorkbench(other);
    await expect(other.getByTestId('account-menu').locator('summary')).toContainText(fixture.accounts.viewer.email);
    await expectNoLocalLibrary(page, 2);
    await expectLegacyUntouched(page);
    await context.close();
  }
);

test(
  'AC#3、AC#7：在线与离线从旧地址进入工作台并编辑，全程不打开旧库',
  bilingual,
  async ({ browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const context = await browser.newContext({ baseURL });
    await seedLegacyAndWatch(context);
    const page = await context.newPage();
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    const redirects = [
      ['/local/dashboard', '/dashboard', 'dashboard-page'],
      ['/local/entities/assets/AssetCategory', '/entities/assets/AssetCategory', 'entity-shell'],
      ['/local/search', '/search', 'search-page'],
      ['/local', '/dashboard', 'dashboard-page']
    ] as const;
    for (const [address, landed, root] of redirects) {
      await page.goto(address);
      await expectPath(page, landed);
      await enterWorkbench(page);
      await expect(page.getByTestId(root)).toBeVisible();
    }
    // 在实体页录入一条：在当前分支上、计入 ↑N
    await createRecord(page, '资产分类', { 分类名: '旧地址录入' });
    await expect(page.getByTestId('branch-chip-unpushed')).toBeVisible();
    // 离线：此设备载入过工作台，旧地址同样落到工作台的页面，可以浏览与编辑
    await page.goto('/entities/assets/AssetCategory');
    await enterWorkbench(page);
    await offlineShellCached(page);
    await whileOffline(page, async () => {
      await page.goto('/local/entities/assets/AssetCategory');
      await expectPath(page, '/entities/assets/AssetCategory');
      await enterWorkbench(page);
      await createRecord(page, '资产分类', { 分类名: '离线旧地址录入' });
      await page.goto('/local/search');
      await expectPath(page, '/search');
      await expect(page.getByTestId('search-page')).toBeVisible();
    });
    await expectNoLocalLibrary(page);
    await expectLegacyUntouched(page);
    await context.close();
  }
);

test('AC#8：备份旧地址转到概览，清理已保存的备份页签', bilingual, async ({ page }) => {
  const fixture = await roleFixture(page.request, 0, 'none');
  await login(page, fixture.accounts.editor);
  await expect(page.getByTestId('dashboard-page')).toBeVisible();
  await page.evaluate(
    key => {
      const tabs = [
        { key: '/backup', url: '/backup', title: '备份', pinned: true },
        { key: '/search', url: '/search', title: '搜索', pinned: false }
      ];
      sessionStorage.setItem(key, JSON.stringify({ version: 1, tabs, activeKey: '/backup' }));
    },
    preferencesKey().replace(/\.preferences$/, '.tabs')
  );

  for (const address of ['/backup', '/local/backup', '/s/old/backup']) {
    await page.goto(address);
    await expectPath(page, '/dashboard');
    await expect(page.getByTestId('dashboard-page')).toBeVisible();
    for (const testid of ['admin-menu', 'admin-tabbar']) {
      await expect(page.getByTestId(testid).locator('a[href="/backup"]')).toHaveCount(0);
    }
    await expect(page.getByTestId('admin-tabbar').locator('a[href="/search"]')).toBeVisible();
  }
});

test(
  'AC#4：甲在工作台编辑、推送、退出（清理此账号的工作台副本）、再登录后再存两条并移除工作台副本：两个旧库都原样留在浏览器里；确认框写明的项数只计工作台副本里未推送的修改，不提旧库',
  bilingual,
  async ({ browser, baseURL, request }) => {
    const fixture = await roleFixture(request, 0, 'none');
    const context = await browser.newContext({ baseURL });
    await seedLegacyAndWatch(context);
    const page = await context.newPage();
    await login(page, fixture.accounts.editor);
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '推送的一条' });
    await pushBranch(page);
    await logout(page);
    await expectNoLocalLibrary(page);
    await expectLegacyUntouched(page);
    await login(page, await freshOtp(request, fixture.accounts.editor));
    await enterWorkbench(page);
    await createRecord(page, '资产分类', { 分类名: '未推送甲' });
    await createRecord(page, '资产分类', { 分类名: '未推送乙' });
    // 保存之后 ↑N 异步重算，算完才写进本机记录（对话框读它）：等芯片上的未推送数跟上，再打开「此设备上的数据」
    await expectUnpushed(page, 2);
    await accountMenu(page).click();
    await page.getByTestId('account-device-data').click();
    const dialog = page.getByTestId('device-data');
    await expect(dialog.locator('[data-testid="device-data-row"]')).toHaveCount(1);
    await dialog.locator('[data-row-kind="workbench"]').getByTestId('device-data-remove').click();
    const confirm = page.getByTestId('device-data-remove-confirm');
    await expect(confirm.getByTestId('device-data-remove-loss')).toHaveAttribute('data-unpushed', '2');
    await expect(confirm).not.toContainText(localDataText);
    await confirm.getByTestId('device-data-confirm').click();
    await expect(dialog.getByTestId('device-data-removed')).toBeVisible({ timeout: 30_000 });
    await expectNoLocalLibrary(page);
    await expectLegacyUntouched(page);
    await context.close();
  }
);
