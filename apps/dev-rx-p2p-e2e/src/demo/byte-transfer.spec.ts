/**
 * US-705 宿主级验收：参考宿主 dev-rx-p2p（真实 Supabase 栈与 wrangler 起的 Worker）上的落盘转正与同步流量。
 * AC#5 传输完成后读文件：字节经 storage 插件落盘、经插件读回，清单更新为持有，本机成为新种子；
 * 旧版本存在 OPFS `p2p-files/` 的持有文件升级后迁进 storage 插件，照样可读、可供块。
 * AC#6 传输进行中观察同步流量：一次 P2P 下载期间，下载方经同步发出的写入只有完成后登记本机持有的那一行。
 */
import { expect, test, type Request } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  downgradeToLegacyLayout,
  fileRow,
  generateFile,
  hasOpfsEntry,
  incomingFiles,
  isStored,
  LEGACY_DIRECTORY,
  legacyDigest,
  newAccount,
  openDevice,
  reopenDevice,
  storedDigest,
  transferOf,
  type Device
} from './fixtures.ts';

/** `rx_mutations` 一次调用的参数：新增、修改按表列出行，删除按表列出 id。 */
interface MutationCall {
  readonly p_upserts: ReadonlyArray<{ readonly table: string; readonly data: readonly unknown[] }>;
  readonly p_updates: ReadonlyArray<{ readonly table: string; readonly data: readonly unknown[] }>;
  readonly p_deletes: ReadonlyArray<{ readonly table: string; readonly ids: readonly string[] }>;
}

/** 同步写入口：Supabase 适配器的每一次推送都是一次 `rx_mutations` 调用。 */
const isSyncWrite = (request: Request): boolean => new URL(request.url()).pathname.endsWith('/rpc/rx_mutations');

/** 点「保存到下载目录」：应用经 storage 插件读回字节交给浏览器下载，返回下载内容的 SHA-256。 */
const savedDigest = async (device: Device, fileName: string): Promise<string> => {
  const saved = device.page.waitForEvent('download');
  await transferOf(device, fileName).getByTestId('transfer-save').click();
  const download = await saved;
  expect(download.suggestedFilename()).toBe(fileName);
  const path = await download.path();
  return createHash('sha256')
    .update(await readFile(path))
    .digest('hex');
};

/** 从在线持有者那里 P2P 下载一个文件，等到完成；返回下载卡片。 */
const downloadByP2P = async (device: Device, fileName: string) => {
  await fileRow(device, fileName).getByTestId('file-download').click();
  const transfer = transferOf(device, fileName);
  await expect(transfer).toHaveAttribute('data-state', 'done');
  await expect(transfer).toContainText('P2P 直传');
  return transfer;
};

test.describe('US-705 P2P 字节传输（宿主级）', () => {
  test('AC#5 传输完成：字节经 storage 插件落盘、经插件读回，清单更新为持有，本机成为新种子', async ({ browser }) => {
    const email = newAccount('t705-5');
    const holder = await openDevice(browser, email, 'sign-up');
    const fetcher = await openDevice(browser, email, 'sign-in');
    const { fileName, contentHash } = await generateFile(holder, 1);
    await expect(fileRow(fetcher, fileName)).toContainText(holder.name);
    expect(await isStored(fetcher, contentHash)).toBe(false);

    await downloadByP2P(fetcher, fileName);
    // 落盘在 storage 插件的目录里，交换文件已删，旧目录不再使用
    expect(await storedDigest(fetcher, contentHash)).toBe(contentHash);
    expect(await incomingFiles(fetcher)).toEqual([]);
    expect(await hasOpfsEntry(fetcher, LEGACY_DIRECTORY)).toBe(false);
    // 读文件：应用经 storage 插件读回同一份字节
    expect(await savedDigest(fetcher, fileName)).toBe(contentHash);
    // 清单更新为持有：本机这一行可以撤回，另一台设备经同步看到它是持有者
    await expect(fileRow(fetcher, fileName).getByTestId('file-revoke')).toBeVisible();
    await expect(fileRow(holder, fileName)).toContainText(fetcher.name);

    // 本机成为新种子：原持有者下线，第三台设备只能从它这里取块
    await holder.context.close();
    const third = await openDevice(browser, email, 'sign-in');
    await expect(fileRow(third, fileName)).toContainText(fetcher.name);
    const relayed = await downloadByP2P(third, fileName);
    await expect(relayed).toContainText(fetcher.name);
    expect(await storedDigest(third, contentHash)).toBe(contentHash);
  });

  test('AC#5 升级前持有的文件（旧目录 p2p-files）迁进 storage 插件：照样可读、可供块，旧目录删掉', async ({
    browser
  }) => {
    const email = newAccount('t705-5m');
    const upgraded = await openDevice(browser, email, 'sign-up');
    const fetcher = await openDevice(browser, email, 'sign-in');
    const { fileName, contentHash } = await generateFile(upgraded, 1);
    // 持有记录已经到了远端：另一台设备看得到它
    await expect(fileRow(fetcher, fileName)).toContainText(upgraded.name);

    await downgradeToLegacyLayout(upgraded, contentHash);
    expect(await legacyDigest(upgraded, contentHash)).toBe(contentHash);
    expect(await isStored(upgraded, contentHash)).toBe(false);

    await reopenDevice(upgraded);
    await expect(fileRow(upgraded, fileName).getByTestId('file-revoke')).toBeVisible();
    expect(await storedDigest(upgraded, contentHash)).toBe(contentHash);
    expect(await hasOpfsEntry(upgraded, LEGACY_DIRECTORY)).toBe(false);

    // 迁过来的文件照样供块：另一台设备从它这里 P2P 拉到同一份字节
    const transfer = await downloadByP2P(fetcher, fileName);
    await expect(transfer).toContainText(upgraded.name);
    expect(await storedDigest(fetcher, contentHash)).toBe(contentHash);
  });

  test('AC#6 下载进行中不产生同步写：整次下载只有完成后登记本机持有的那一行', async ({ browser }) => {
    const email = newAccount('t705-6');
    const holder = await openDevice(browser, email, 'sign-up');
    const fetcher = await openDevice(browser, email, 'sign-in');
    const { fileName, contentHash } = await generateFile(holder, 1);
    await expect(fileRow(fetcher, fileName)).toContainText(holder.name);
    const writes: MutationCall[] = [];
    fetcher.page.on('request', request => {
      if (isSyncWrite(request)) writes.push(request.postDataJSON() as MutationCall);
    });

    await fileRow(fetcher, fileName).getByTestId('file-download').click();
    const transfer = transferOf(fetcher, fileName);
    await expect(transfer).toHaveAttribute('data-state', 'done');
    await expect(transfer).toContainText('P2P 直传');

    // 1 MiB 按 48 KiB 分块是 22 块，每块都推进一次进度；同步写只有登记持有的那一行，没有修改也没有删除
    expect(writes.flatMap(call => [...call.p_updates, ...call.p_deletes])).toEqual([]);
    const inserted = writes.flatMap(call => call.p_upserts.flatMap(entry => entry.data.map(row => ({ entry, row }))));
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.entry.table).toBe('p2p_file_manifest');
    expect(JSON.stringify(inserted[0]?.row)).toContain(contentHash);
  });
});
