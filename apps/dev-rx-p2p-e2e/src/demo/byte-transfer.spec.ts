/**
 * US-705 宿主级验收：参考宿主 dev-rx-p2p（真实 Supabase 栈与 wrangler 起的 Worker）上，下载进度只进本地。
 * AC#6 传输进行中观察同步流量：一次 P2P 下载期间，下载方经同步发出的写入只有完成后登记本机持有的那一行。
 */
import { expect, test, type Request } from '@playwright/test';
import { fileRow, generateFile, newAccount, openDevice, transferOf } from './fixtures.ts';

/** `rx_mutations` 一次调用的参数：新增、修改按表列出行，删除按表列出 id。 */
interface MutationCall {
  readonly p_upserts: ReadonlyArray<{ readonly table: string; readonly data: readonly unknown[] }>;
  readonly p_updates: ReadonlyArray<{ readonly table: string; readonly data: readonly unknown[] }>;
  readonly p_deletes: ReadonlyArray<{ readonly table: string; readonly ids: readonly string[] }>;
}

/** 同步写入口：Supabase 适配器的每一次推送都是一次 `rx_mutations` 调用。 */
const isSyncWrite = (request: Request): boolean => new URL(request.url()).pathname.endsWith('/rpc/rx_mutations');

test.describe('US-705 P2P 字节传输（宿主级）', () => {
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
