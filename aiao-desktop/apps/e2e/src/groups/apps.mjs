import { compareApps, readLaunchpadEntries } from '../harness/apps.mjs';

/** 由本组逐个从启动台打开的应用（登记表的 id）。 */
export const OPENED_APPS = [
  'finder',
  'safari',
  'mail',
  'messages',
  'maps',
  'photos',
  'facetime',
  'calendar',
  'contacts',
  'reminders',
  'notes',
  'freeform',
  'voice',
  'appstore',
  'podcasts',
  'music',
  'tv',
  'books',
  'saltline',
  'stocks',
  'weather',
  'clock',
  'terminal',
  'coding',
  'local-chat',
  'remote-files',
  'activity',
  'diskutil',
  'fontbook',
  'calculator',
  'textedit',
  'preview',
  'settings'
];

/**
 * 启动台里有、但由别的检查组覆盖的应用：`vscode`（Aiao Code）在 `integrated-app` 与 `transparent-window`；
 * `about`（关于本机）显示名和 Finder 相同，从启动台按名字搜只会命中 Finder，它由 Apple 菜单进入。
 */
export const COVERED_ELSEWHERE = ['vscode', 'about', 'github'];

/** 每个应用都能从启动台打开，且不产生错误；应用清单由启动台的实际条目与登记表核对，不再手写第二份。 */
export const apps = {
  name: 'apps',
  description: '启动台里的每个应用都能打开；启动台条目与冒烟声明的应用逐项核对',
  standins: ['game'],
  keys: ['everyAppOpens', 'unopened', 'searchEnterUsesCurrentQuery', 'pageTurnAnimates'],
  async run(session) {
    const { page } = session;
    const { win, closeAll, launch } = session.helpers;
    await session.openDesktop();
    await closeAll();

    await page.locator('#dock .di[data-app="launchpad"]').click();
    await page.waitForFunction(() => document.activeElement?.matches('#lpad [data-lq]'));
    const entries = await readLaunchpadEntries(page);
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, height: 480 });
    const secondPage = page.locator('#lpad [data-ldots] i').nth(1);
    await secondPage.click();
    await secondPage.and(page.locator('[aria-current="true"]')).waitFor();
    await page.locator('#lpad [data-lq]').focus();
    /* 翻页动画：方向键翻页时网格有进行中的滑入动画（方向与行进方向一致），结束后不留 transform。
       #lpad .grid 的入场动画是 fill:both，结束后仍留在 getAnimations() 里，因此按关键帧精确匹配翻页动画。 */
    const pageTurnAnimates = await (async () => {
      const pages = await page.evaluate(() => document.querySelectorAll('#lpad [data-ldots] i').length);
      if (pages < 2) return false;
      const before = await page.evaluate(() =>
        [...document.querySelectorAll('#lpad [data-ldots] i')].findIndex(dot => dot.classList.contains('on'))
      );
      await page.keyboard.press('ArrowLeft');
      const running = await page.evaluate(() => {
        const grid = document.querySelector('#lpad .grid');
        if (!(grid instanceof HTMLElement)) return { on: false, from: null };
        const turn = grid
          .getAnimations()
          .find(anim => anim.effect?.getKeyframes?.()[0]?.transform === 'translateX(-56px)');
        return { on: turn?.playState === 'running', from: turn?.effect?.getKeyframes?.()[0]?.transform ?? null };
      });
      await page.waitForTimeout(50);
      /* 翻页渲染（整屏 backdrop 模糊）可能把动画起步推迟几十毫秒，轮询到它结束，而不是固定等待。 */
      const settled = await page
        .waitForFunction(
          () => {
            const grid = document.querySelector('#lpad .grid');
            if (!(grid instanceof HTMLElement)) return false;
            return !grid
              .getAnimations()
              .some(
                anim =>
                  anim.effect?.getKeyframes?.()[0]?.transform === 'translateX(-56px)' && anim.playState === 'running'
              );
          },
          undefined,
          { timeout: 2_000 }
        )
        .then(
          () => true,
          () => false
        );
      const after = await page.evaluate(() =>
        [...document.querySelectorAll('#lpad [data-ldots] i')].findIndex(dot => dot.classList.contains('on'))
      );
      if (!running.on || running.from !== 'translateX(-56px)' || !settled || after === before) {
        console.error(
          `启动台翻页动画异常：${JSON.stringify({ pages, before, after, running: running.on, from: running.from, settled })}`
        );
        return false;
      }
      return true;
    })();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#lpad'));
    await page.setViewportSize(viewport);

    await page.evaluate(() => {
      document.addEventListener(
        'keydown',
        event => {
          if (event.key !== 'Enter' || !event.target.matches('#lpad [data-lq]')) return;
          window['__appLaunchInput'] = {
            query: event.target.value,
            focused: document.activeElement === event.target,
            entries: [...document.querySelectorAll('#lpad .app')].map(node => ({
              id: node.getAttribute('data-app'),
              name: node.querySelector('.nm')?.textContent?.trim()
            }))
          };
        },
        true
      );
    });
    await page.locator('#dock .di[data-app="launchpad"]').click();
    await page.waitForFunction(() => document.activeElement?.matches('#lpad [data-lq]'));
    await page.evaluate(() => {
      const query = document.querySelector('#lpad [data-lq]');
      query.value = 'FaceTime';
      query.dispatchEvent(new Event('input', { bubbles: true }));
      query.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const searchEnterUsesCurrentQuery = await win('facetime')
      .waitFor({ timeout: 3_000 })
      .then(
        () => true,
        () => false
      );
    if (!searchEnterUsesCurrentQuery) {
      console.error(
        `启动台快速搜索失败：${JSON.stringify(
          await page.evaluate(() => ({
            input: window['__appLaunchInput'],
            windows: [...document.querySelectorAll('.win')].map(node => node.getAttribute('data-app'))
          }))
        )}`
      );
    }
    const { uncovered, unknown } = compareApps(entries, { opened: OPENED_APPS, elsewhere: COVERED_ELSEWHERE });
    const unopened = [...uncovered.map(id => `uncovered:${id}`), ...unknown.map(id => `unknown:${id}`)];
    for (const entry of entries.filter(item => OPENED_APPS.includes(item.id))) {
      await closeAll();
      await launch(entry.name);
      try {
        await win(entry.id).waitFor({ timeout: 10_000 });
      } catch {
        const state = await page.evaluate(() => ({
          input: window['__appLaunchInput'],
          launchpad: document.querySelector('#lpad')?.className ?? null,
          windows: [...document.querySelectorAll('.win')].map(node => node.getAttribute('data-app'))
        }));
        unopened.push(`${entry.id}: ${JSON.stringify(state)}`);
      }
    }
    await closeAll();
    return { everyAppOpens: unopened.length === 0, unopened, searchEnterUsesCurrentQuery, pageTurnAnimates };
  }
};
