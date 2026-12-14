import { expect } from 'playwright/test';
import { surgery } from '../harness/database.mjs';

async function verifyDefaultFavourites(safari) {
  const favourites = safari.locator('.sf-start .sf-grid').first().locator('.sf-tile');
  await expect(favourites).toHaveText(['豆包', '百度', '文心助手']);
  const sites = [
    ['https://www.doubao.com/chat/', 'doubao'],
    ['https://www.baidu.com', 'baidu'],
    ['https://wenxin.baidu.com', 'wenxin']
  ];
  for (const [position, [url, icon]] of sites.entries()) {
    const tile = favourites.nth(position);
    const image = tile.locator('img');
    await expect(tile).toHaveAttribute('data-goto', url);
    await expect(image).toHaveAttribute('src', new RegExp(`^icons/safari/${icon}\\.[a-z]+$`));
    await expect.poll(() => image.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  }
}

async function verifySidebarSpacing(safari) {
  const toggle = safari.locator('[data-sb]');
  const list = safari.locator('.sf-side .in');
  await toggle.click();
  await expect(list.locator('.gh')).toHaveText(['Favourites', 'Reading List']);
  await expect(list.locator('.si')).toHaveCount(5);
  const smallestInset = () =>
    list.evaluate(panel => {
      const panelRect = panel.getBoundingClientRect();
      const items = Array.from(panel.querySelectorAll('.gh, .si'), item => item.getBoundingClientRect());
      return Math.min(...items.map(item => Math.min(item.left - panelRect.left, panelRect.right - item.right)));
    });
  await expect
    .poll(smallestInset, { message: 'Safari sidebar headings and rows have room on both sides' })
    .toBeGreaterThanOrEqual(8);
  await toggle.click();
}

async function verifySmartSearch(safari, address) {
  await address.fill('baidu');
  const suggestions = safari.getByRole('listbox');
  await expect(suggestions.getByRole('group', { name: 'Bookmarks and History' })).toBeVisible();
  await expect(suggestions.getByRole('option', { name: /百度/ }).first()).toBeVisible();
  await address.press('ArrowDown');
  const selection = suggestions.getByRole('option', { selected: true });
  await expect(selection).toHaveCount(1);
  const optionId = await selection.getAttribute('id');
  expect(optionId).toBeTruthy();
  await expect(address).toHaveAttribute('aria-activedescendant', optionId);
  await expect(address).toBeFocused();
  await address.press('Escape');
  await expect(suggestions).toBeHidden();
  await expect(address).toBeFocused();
  await address.fill('apple.com');
  await address.press('Enter');
  await address.click();
  const favourites = suggestions.getByRole('group', { name: 'Favourites' });
  await expect(favourites.getByRole('option')).toHaveText(['豆包', '百度', '文心助手']);
  await expect(address).toHaveValue('apple.com');
  await address.fill('wenxin');
  await expect(favourites).toBeHidden();
  const match = suggestions.getByRole('option', { name: /文心助手/ });
  await expect(match).toHaveText('文心助手wenxin.baidu.com');
  await match.click();
  const frame = safari.locator('iframe.sf-frame');
  await expect(frame).toHaveAttribute('src', 'https://wenxin.baidu.com');
  await expect(suggestions).toBeHidden();

  await address.click();
  await favourites.getByRole('option', { name: '百度', exact: true }).click();
  await expect(frame).toHaveAttribute('src', 'https://www.baidu.com');
  await expect(suggestions).toBeHidden();

  await address.fill('wenxin');
  await address.press('ArrowDown');
  await address.press('Enter');
  await expect(frame).toHaveAttribute('src', 'https://wenxin.baidu.com');
  await expect(suggestions).toBeHidden();

  await address.click();
  const recent = suggestions.getByRole('group', { name: 'Recently Visited' });
  await recent.getByRole('option', { name: /Apple/ }).click();
  await expect(address).toHaveValue('apple.com');
  await expect(frame).toHaveCount(0);
  await expect(suggestions).toBeHidden();
}

async function verifyTabReordering(page, safari, address) {
  const labels = safari.locator('.sf-tab .nm');
  const initial = ['storage.example.test', 'Apple', 'Start Page'];
  await safari.locator('[data-newtab]').click();
  await address.fill('apple.com');
  await address.press('Enter');
  await safari.locator('[data-newtab]').click();
  await expect(labels).toHaveText(initial);
  const tabs = safari.locator('.sf-tab');
  const [first, second, last] = await Promise.all([0, 1, 2].map(index => tabs.nth(index).boundingBox()));
  const windowBox = await safari.boundingBox();
  const tabY = first.y + first.height / 2;
  const tabX = box => box.x + box.width / 2;
  await page.mouse.move(tabX(first), tabY);
  await page.mouse.down();
  await page.mouse.move(tabX(last), tabY, { steps: 8 });
  await expect.poll(async () => (await tabs.nth(0).boundingBox()).x).toBeGreaterThan(second.x);
  await expect.poll(async () => (await tabs.nth(1).boundingBox()).x).toBeLessThan(second.x - 10);
  await expect(labels).toHaveText(initial);
  await page.mouse.up();
  await expect(labels).toHaveText(['Apple', 'Start Page', 'storage.example.test']);
  await expect(safari.locator('.sf-tab.on .nm')).toHaveText('Start Page');
  expect(await safari.boundingBox()).toEqual(windowBox);

  await page.mouse.move(tabX(last), tabY);
  await page.mouse.down();
  await page.mouse.move(tabX(first), tabY, { steps: 8 });
  await page.mouse.move(tabX(first), tabY + 70);
  await page.mouse.up();
  await expect(labels).toHaveText(['Apple', 'Start Page', 'storage.example.test']);
}

/**
 * 安装版的 WKWebView 不支持 credentialless 框（ADESK-US-010 AC#8 自检、D-34）。去掉这个属性模拟该引擎：
 * Safari 不能把普通网站放进跨源隔离页面，应如实提示并给出可用键盘到达的「在浏览器中打开」，而不是留下空白框。
 */
async function verifyUnembeddable(page, safari, address) {
  const url = 'https://unembeddable.example.test/page';
  await page.evaluate(() => delete HTMLIFrameElement.prototype.credentialless);
  await address.fill(url);
  await address.press('Enter');
  const panel = safari.locator('[data-unembeddable]');
  await expect(panel).toBeVisible();
  await expect(panel.locator('h3')).toHaveText('Safari can’t show unembeddable.example.test here');
  await expect(safari.locator('iframe.sf-frame')).toHaveCount(0);
  const open = panel.getByRole('button', { name: 'Open in Browser' });
  await expect(open).toHaveAttribute('data-openext', url);
  await expect(open).toHaveAttribute('tabindex', '0');
}

export const safariStorage = {
  name: 'safari-storage',
  description: 'Safari 侧栏间距、地址栏建议、标签拖动、内置收藏、历史写入重试及不能内嵌时的提示',
  keys: [
    'safariStorage.defaultFavourites',
    'safariStorage.historyRetry',
    'safariStorage.noPrivacyReport',
    'safariStorage.bookmarkRetry',
    'safariStorage.persisted',
    'safariStorage.sidebarSpacing',
    'safariStorage.smartSearch',
    'safariStorage.tabReordering',
    'safariStorage.unembeddable'
  ],
  async run(session) {
    const { page, context, helpers } = session;
    const url = 'https://storage.example.test/article';
    for (const fixture of [url, 'https://wenxin.baidu.com/', 'https://www.baidu.com/']) {
      await context.route(fixture, route => route.fulfill({ contentType: 'text/html', body: '<p>Article</p>' }));
    }
    await session.openDesktop();
    await helpers.launch('Safari');
    const safari = helpers.win('safari');
    await verifyDefaultFavourites(safari);
    await verifySidebarSpacing(safari);
    await expect(safari.getByText('Privacy Report', { exact: true })).toHaveCount(0);
    const address = safari.locator('[data-url]');
    await verifySmartSearch(safari, address);
    const enter = async () => {
      await address.fill(url);
      await address.press('Enter');
    };
    const add = async () => {
      await page.locator('#menubar #mb-titles .mb-item').getByText('Bookmarks', { exact: true }).click();
      await page.getByRole('menuitem', { name: /Add Bookmark/ }).click();
    };
    const sql = statement => surgery(session, db => db.shell.execute(statement));
    const count = table =>
      surgery(
        session,
        async db =>
          (
            await db.shell.rows(`SELECT count(*) FROM "desktop$${table}" WHERE url LIKE ?`, [
              '%storage.example.test/article'
            ])
          )[0][0]
      );
    const reject = table =>
      sql(
        `CREATE TRIGGER reject_safari_write BEFORE INSERT ON "desktop$${table}" BEGIN SELECT RAISE(ABORT,'rejected'); END`
      );
    await reject('safari_history_entry');
    await enter();
    await expect(page.locator('#toast')).toContainText('History could not be saved');
    expect(await count('safari_history_entry')).toBe(0);
    await sql('DROP TRIGGER reject_safari_write');
    await enter();
    await expect.poll(() => count('safari_history_entry')).toBe(1);
    await reject('safari_bookmark');
    await add();
    await expect(page.locator('#toast')).toContainText('Bookmark could not be saved');
    expect(await count('safari_bookmark')).toBe(0);
    await sql('DROP TRIGGER reject_safari_write');
    await add();
    await expect(page.locator('#toast')).toHaveText('Added to Favourites');
    await add();
    await expect(page.locator('#toast')).toHaveText('Already in Favourites');
    await verifyTabReordering(page, safari, address);
    await verifyUnembeddable(page, safari, address);
    await page.reload();
    await helpers.restored();
    expect(await count('safari_history_entry')).toBe(1);
    expect(await count('safari_bookmark')).toBe(1);
    return {
      safariStorage: {
        defaultFavourites: true,
        noPrivacyReport: true,
        historyRetry: true,
        bookmarkRetry: true,
        persisted: true,
        sidebarSpacing: true,
        smartSearch: true,
        tabReordering: true,
        unembeddable: true
      }
    };
  }
};
