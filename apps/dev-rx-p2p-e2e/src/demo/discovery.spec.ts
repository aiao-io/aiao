/**
 * US-704 宿主级验收：参考宿主 dev-rx-p2p（真实 Supabase 栈与 wrangler 起的 Worker），两个浏览器上下文是同一账号的两台设备。
 * AC#2 服务器不可达时，持有者列表仍来自本地库的持有声明，持有者不被标成在线，不报错；
 * AC#5 对端宣称持有、本地却没有这个文件时，在已建立的会话上请求它被拒并写明原因，会话保留，随后照常请求对端确实持有的内容。
 */
import { expect, test } from '@playwright/test';
import {
  connectTo,
  fileRow,
  generateFile,
  newAccount,
  openDevice,
  storedBytes,
  storedDigest,
  transferOf
} from './fixtures.ts';

test.describe('US-704 持有者发现（宿主级）', () => {
  test('AC#2 服务器不可达时，持有者列表仍是本地库里的持有声明，持有者标为离线，工作区不报错', async ({ browser }) => {
    const email = newAccount('d704-2');
    const holder = await openDevice(browser, email, 'sign-up');
    const fetcher = await openDevice(browser, email, 'sign-in');
    const { fileName } = await generateFile(holder, 1);
    const row = fileRow(fetcher, fileName);
    await expect(row).toContainText(holder.name);
    await expect(row).not.toContainText('离线');

    await fetcher.cutServer();
    await expect(fetcher.page.getByTestId('devices-panel')).toContainText('信令不可达');
    // 条目与持有者都还在（来自本地库），只是不再确认在线：持有者带「离线」，下载按钮写明持有者离线
    await expect(row).toContainText(`${holder.name} · 离线`);
    await expect(row.getByTestId('file-download')).toHaveText(/持有者离线/);
    await expect(fetcher.page.getByText('暂时无法打开工作区')).toHaveCount(0);
  });

  test('AC#5 对端宣称持有、本地却没有文件：会话上的请求被拒并写明原因，会话保留，随后照常拉取对端确实持有的文件', async ({
    browser
  }) => {
    const email = newAccount('d704-5');
    const holder = await openDevice(browser, email, 'sign-up');
    const fetcher = await openDevice(browser, email, 'sign-in');
    const missing = await generateFile(holder, 1);
    await expect(fileRow(fetcher, missing.fileName)).toBeVisible();
    await connectTo(fetcher, holder);
    const session = fetcher.page.getByTestId('session-row').filter({ hasText: holder.name });
    await expect(session).toHaveCount(1);
    // 只删对端本机的字节、不撤回持有声明：清单里仍写着它持有这个文件
    await holder.page.evaluate(async hash => {
      const root = await navigator.storage.getDirectory();
      await (await root.getDirectoryHandle('p2p-files')).removeEntry(hash);
    }, missing.contentHash);
    expect(await storedBytes(holder, missing.contentHash)).toBe(0);
    await expect(fileRow(fetcher, missing.fileName)).toContainText(holder.name);

    await fileRow(fetcher, missing.fileName).getByTestId('file-download').click();
    const failed = transferOf(fetcher, missing.fileName);
    await expect(failed).toHaveAttribute('data-state', 'failed');
    await expect(failed.getByTestId('transfer-error')).toContainText('does not hold');
    expect(await storedBytes(fetcher, missing.contentHash)).toBe(0);
    await expect(session).toHaveCount(1);
    await expect(session).toHaveAttribute('data-state', 'ready');

    const present = await generateFile(holder, 1);
    await fileRow(fetcher, present.fileName).getByTestId('file-download').click();
    const done = transferOf(fetcher, present.fileName);
    await expect(done).toHaveAttribute('data-state', 'done');
    await expect(done).toContainText('P2P 直传');
    expect(await storedDigest(fetcher, present.contentHash)).toBe(present.contentHash);
    await expect(session).toHaveCount(1);
    await expect(session).toHaveAttribute('data-state', 'ready');
  });
});
