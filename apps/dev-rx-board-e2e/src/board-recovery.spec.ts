import { chromium, expect, test } from '@playwright/test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { APP_BASE_URL } from './env';

test('切到第二块板后刷新仍保留所选看板', async ({ page }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  await page.getByTestId('board-selector').selectOption({ label: '引擎研究草稿' });
  await expect(page.getByTestId('task-card')).toHaveCount(8);
  await page.reload();
  await expect(page.getByTestId('task-card')).toHaveCount(8);
});

test('恢复中断留下标记时重新打开原活动库', async ({ page }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  const active = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  await page.evaluate(() => localStorage.setItem('rx-board-restoring', '1'));
  await page.reload();
  expect(await page.evaluate(() => localStorage.getItem('rx-board-active-db'))).toBe(active);
  await expect(page.getByTestId('task-card')).toHaveCount(12);
});

test('AC#9：恢复写到一半时关掉页面，重开时清理半恢复库、打开原看板并提示', async ({ page, context }) => {
  const restoreTargetExists = (target: string | null) =>
    indexedDB.databases().then(dbs => dbs.some(db => db.name?.split('@')[0] === target));
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  const active = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  const downloading = page.waitForEvent('download');
  await page.getByTestId('board-menu-trigger').click();
  await page.getByTestId('export-backup').click();
  const archive = await (await downloading).path();
  // 归档的最后一段扣住不给：恢复把前面的内容写进目标库之后停在等归档的后续字节上，就是「写到一半」
  await page.evaluate(() => {
    Blob.prototype.stream = function (this: Blob) {
      const head = this.arrayBuffer().then(buffer => new Uint8Array(buffer, 0, Math.max(0, buffer.byteLength - 32)));
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        async start(controller) {
          controller.enqueue(await head);
        }
      });
    };
  });
  await page.getByTestId('restore-file-menu').setInputFiles(archive!);
  await page.getByTestId('host-confirm-yes').click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('rx-board-restore-target'))).not.toBeNull();
  const target = await page.evaluate(() => localStorage.getItem('rx-board-restore-target'));
  expect(target).not.toBe(active);
  await expect.poll(() => page.evaluate(restoreTargetExists, target)).toBe(true);
  await page.close();

  const reopened = await context.newPage();
  await reopened.goto(APP_BASE_URL);
  await expect(reopened.getByTestId('task-card')).toHaveCount(12);
  await expect(reopened.getByTestId('app-error')).toContainText('上次恢复没有完成');
  expect(await reopened.evaluate(() => localStorage.getItem('rx-board-active-db'))).toBe(active);
  expect(await reopened.evaluate(restoreTargetExists, target)).toBe(false);
  expect(await reopened.evaluate(() => localStorage.getItem('rx-board-restore-target'))).toBeNull();
  expect(await reopened.evaluate(() => localStorage.getItem('rx-board-restoring'))).toBeNull();
  await reopened.getByTestId('add-task').first().click();
  await reopened.getByTestId('add-task-input').fill('重开后的新任务');
  await reopened.getByTestId('add-task-input').press('Enter');
  await expect(reopened.getByTestId('task-card')).toHaveCount(13);
});

test('AC#9：真实 idb 栈上恢复撞到存储配额，提示释放空间，只清理本次目标、原看板照常可写', async () => {
  // 磁盘上的持久化上下文：默认的无痕上下文把存储放在内存里，配额覆盖管不到它
  const context = await chromium.launchPersistentContext(await mkdtemp(path.join(tmpdir(), 'board-quota-')), {
    locale: 'zh-CN'
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const restoreTargetExists = (target: string | null) =>
    indexedDB.databases().then(dbs => dbs.some(db => db.name?.split('@')[0] === target));
  try {
    // 真实配额：覆盖要在这个源第一次用存储之前下发才生效。演示数据加导出约占 0.78 MB，再恢复一份还要约 0.33 MB，
    // 配额定在两者之间：播种与导出照常，恢复往新库里写到一半撞上 QuotaExceededError
    const cdp = await context.newCDPSession(page);
    await cdp.send('Storage.overrideQuotaForOrigin', { origin: new URL(APP_BASE_URL).origin, quotaSize: 600_000 });
    await page.goto(APP_BASE_URL);
    await page.getByTestId('start-seed').click();
    await expect(page.getByTestId('task-card')).toHaveCount(12);
    const active = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
    const downloading = page.waitForEvent('download');
    await page.getByTestId('board-menu-trigger').click();
    await page.getByTestId('export-backup').click();
    const archive = await (await downloading).path();
    // 记下这次恢复的目标库名：失败之后标记会被清掉，事后读不到
    await page.evaluate(() => {
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
        if (key === 'rx-board-restore-target') Reflect.set(globalThis, '__restoreTarget', value);
        return setItem.call(this, key, value);
      };
    });

    await page.getByTestId('restore-file-menu').setInputFiles(archive!);
    await page.getByTestId('host-confirm-yes').click();
    await expect(page.getByTestId('app-error')).toContainText('存储空间不足', { timeout: 30_000 });

    const target = await page.evaluate(() => Reflect.get(globalThis, '__restoreTarget') as string | undefined);
    expect(target).toBeTruthy();
    expect(target).not.toBe(active);
    await expect.poll(() => page.evaluate(restoreTargetExists, target ?? null)).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem('rx-board-restore-target'))).toBeNull();
    expect(await page.evaluate(() => localStorage.getItem('rx-board-active-db'))).toBe(active);
    expect(await page.evaluate(() => localStorage.getItem('rx-board-restoring'))).toBeNull();
    await expect(page.getByTestId('task-card')).toHaveCount(12);
    await page.getByTestId('add-task').first().click();
    await page.getByTestId('add-task-input').fill('配额恢复后的新任务');
    await page.getByTestId('add-task-input').press('Enter');
    await expect(page.getByTestId('task-card')).toHaveCount(13);
  } finally {
    await context.close();
  }
});

test('没有看板行的合法空库归档也能恢复', async ({ page }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-empty').click();
  await expect(page.getByTestId('empty-board')).toBeVisible();
  const oldActive = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  const downloading = page.waitForEvent('download');
  await page.getByTestId('board-menu-trigger').click();
  await page.getByTestId('export-backup').click();
  const archive = await (await downloading).path();
  await page.getByTestId('restore-file-menu').setInputFiles(archive!);
  // 恢复成功即整页重载、重载后读回才写活动库：先等重载完成再轮询。新旧都是空板，没有可等的界面差异；
  // 轮询的 evaluate 在途时撞上重载会被销毁，而 expect.poll 不重试取值抛错（CI 上间隔恰好撞上，三次全挂）
  const reloaded = page.waitForEvent('load');
  await page.getByTestId('host-confirm-yes').click();
  await reloaded;
  await expect.poll(() => page.evaluate(() => localStorage.getItem('rx-board-active-db'))).not.toBe(oldActive);
  await expect(page.getByTestId('app-error')).toHaveCount(0);
  await expect(page.getByTestId('empty-board')).toBeVisible();
});

test('另一页面仍在恢复时不清理其标记，结束后打开原活动库', async ({ page, context }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  await page.evaluate(
    () =>
      new Promise<void>(resolve => {
        void navigator.locks.request(
          'rx-board:restore',
          () =>
            new Promise<void>(release => {
              (window as unknown as { releaseBoardRestore: () => void }).releaseBoardRestore = release;
              localStorage.setItem('rx-board-restoring', '1');
              resolve();
            })
        );
      })
  );
  const other = await context.newPage();
  try {
    await other.goto(APP_BASE_URL);
    await expect(other.getByTestId('restoring-page')).toBeVisible();
    expect(await other.evaluate(() => localStorage.getItem('rx-board-restoring'))).toBe('1');
    await page.evaluate(() => {
      localStorage.removeItem('rx-board-restoring');
      (window as unknown as { releaseBoardRestore: () => void }).releaseBoardRestore();
    });
    await expect(other.getByTestId('task-card')).toHaveCount(12);
  } finally {
    await other.close();
  }
});

test('待切换库已经丢失时报告失败并继续打开原库', async ({ page }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  const active = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  await page.evaluate(() => localStorage.setItem('rx-board-pending-switch', 'rx-board-missing'));
  await page.reload();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  await expect(page.getByTestId('app-error')).toContainText('恢复读回失败');
  expect(await page.evaluate(() => localStorage.getItem('rx-board-active-db'))).toBe(active);
});

for (const pending of [false, true]) {
  test(`恢复${pending ? '读回' : '中断'}清理失败仍可使用原库，保留目标供重试`, async ({ page }) => {
    await page.goto(APP_BASE_URL);
    await page.getByTestId('start-seed').click();
    await expect(page.getByTestId('task-card')).toHaveCount(12);
    await page.evaluate(shouldSwitch => {
      localStorage.setItem('rx-board-restoring', '1');
      localStorage.setItem('rx-board-restore-target', 'rx-board-failed-target');
      if (shouldSwitch) localStorage.setItem('rx-board-pending-switch', 'rx-board-failed-target');
    }, pending);
    await page.addInitScript(() => {
      Object.defineProperty(indexedDB, 'databases', {
        value: () => Promise.reject(new Error('模拟清理读取失败'))
      });
    });
    await page.reload();
    await expect(page.getByTestId('task-card')).toHaveCount(12);
    await expect(page.getByTestId('app-error')).toContainText('清理失败');
    expect(await page.evaluate(() => localStorage.getItem('rx-board-restore-target'))).toBe('rx-board-failed-target');
    expect(await page.evaluate(() => localStorage.getItem('rx-board-restoring'))).toBeNull();
    await page.getByTestId('add-task').first().click();
    await page.getByTestId('add-task-input').fill('清理失败后的新任务');
    await page.getByTestId('add-task-input').press('Enter');
    await expect(page.getByTestId('task-card')).toHaveCount(13);
  });
}

test('连续重置释放旧库连接，新旧看板数据仍可读写', async ({ page }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  const original = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  await page.getByTestId('add-task').first().click();
  await page.getByTestId('add-task-input').fill('重置前保留的任务');
  await page.getByTestId('add-task-input').press('Enter');
  await expect(page.getByTestId('task-card')).toHaveCount(13);
  for (let attempt = 0; attempt < 2; attempt++) {
    const oldDb = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
    await page.getByTestId('reset-demo').click();
    await page.getByTestId('host-confirm-yes').click();
    await expect(page.getByTestId('task-card')).toHaveCount(12);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('rx-board-active-db'))).not.toBe(oldDb);
    await expect
      .poll(() =>
        page.evaluate(async name => {
          const { held, pending } = await navigator.locks.query();
          return [...held, ...pending].filter(lock => lock.name?.includes(name!)).map(lock => lock.name);
        }, oldDb)
      )
      .toEqual([]);
  }
  await page.getByTestId('add-task').first().click();
  await page.getByTestId('add-task-input').fill('重置后可写');
  await page.getByTestId('add-task-input').press('Enter');
  await expect(page.getByTestId('task-card')).toHaveCount(13);
  await page.evaluate(name => localStorage.setItem('rx-board-active-db', name!), original);
  await page.reload();
  await expect(page.getByTestId('task-card')).toHaveCount(13);
  await expect(page.getByTestId('task-title').filter({ hasText: '重置前保留的任务' })).toBeVisible();
});

test('重置写入活动位置失败时释放新连接，保留原板及其写能力', async ({ page }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  const active = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  await page.evaluate(() => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'rx-board-active-db') throw new Error('模拟活动位置写入失败');
      setItem.call(this, key, value);
    };
  });
  await page.getByTestId('reset-demo').click();
  await page.getByTestId('host-confirm-yes').click();
  await expect(page.getByTestId('app-error')).toContainText('模拟活动位置写入失败');
  expect(await page.evaluate(() => localStorage.getItem('rx-board-active-db'))).toBe(active);
  await expect
    .poll(() =>
      page.evaluate(async name => {
        const { held, pending } = await navigator.locks.query();
        return [...held, ...pending]
          .filter(lock => lock.name?.includes('rx-board-restore-') && !lock.name.includes(name!))
          .map(lock => lock.name);
      }, active)
    )
    .toEqual([]);
  await page.getByTestId('add-task').first().click();
  await page.getByTestId('add-task-input').fill('失败后仍可写');
  await page.getByTestId('add-task-input').press('Enter');
  await expect(page.getByTestId('task-card')).toHaveCount(13);
});

test('恢复切库成功后其他页面同步切换，后续写入刷新仍保留', async ({ page, context }) => {
  await page.goto(APP_BASE_URL);
  await page.getByTestId('start-seed').click();
  await expect(page.getByTestId('task-card')).toHaveCount(12);
  const download = page.waitForEvent('download');
  await page.getByTestId('board-menu-trigger').click();
  await page.getByTestId('export-backup').click();
  const archive = await (await download).path();
  const oldActive = await page.evaluate(() => localStorage.getItem('rx-board-active-db'));
  await page.getByTestId('add-task').first().click();
  await page.getByTestId('add-task-input').fill('备份之后的旧库任务');
  await page.getByTestId('add-task-input').press('Enter');
  await expect(page.getByTestId('task-card')).toHaveCount(13);
  const other = await context.newPage();
  try {
    await other.goto(APP_BASE_URL);
    await expect(other.getByTestId('task-card')).toHaveCount(13);
    await page.getByTestId('restore-file-menu').setInputFiles(archive!);
    await page.getByTestId('host-confirm-yes').click();
    await expect(page.getByTestId('task-card')).toHaveCount(12);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('rx-board-active-db'))).not.toBe(oldActive);
    await expect(other.getByTestId('task-card')).toHaveCount(12);
    await expect(other.getByTestId('restoring-badge')).toHaveCount(0);
    await other.getByTestId('add-task').first().click();
    await other.getByTestId('add-task-input').fill('切库后在第二页新建的任务');
    await other.getByTestId('add-task-input').press('Enter');
    await expect(other.getByTestId('task-title').filter({ hasText: '切库后在第二页新建的任务' })).toHaveCount(1);
    await other.reload();
    await expect(other.getByTestId('task-card')).toHaveCount(13);
    await expect(other.getByTestId('task-title').filter({ hasText: '切库后在第二页新建的任务' })).toHaveCount(1);
  } finally {
    await other.close();
  }
});
