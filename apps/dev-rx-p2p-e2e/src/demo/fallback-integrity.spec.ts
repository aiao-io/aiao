/**
 * US-706 AC#5 宿主级验收：服务器回退交来的字节与清单不符时报错、不落盘、不登记持有。
 * 参考宿主 dev-rx-p2p 的服务器副本是密文（POOL-US-101）：用例在下载方的浏览器上下文里拦下回退请求，
 * 取到 Worker 的真实响应后改字节再交给页面——一次是中途翻转一个字节（传输或存储损坏），
 * 一次是整份换成另一个文件的服务器副本（缓存命中了过期或别的对象）。
 */
import { expect, test, type Browser, type Route } from '@playwright/test';
import {
  fileRow,
  generateFile,
  isStored,
  keptChunks,
  newAccount,
  openDevice,
  transferOf,
  type Device
} from './fixtures.ts';

/** 某个文件行登记的服务器副本地址（密文副本是 `/api/files/enc/<密文哈希>`）。 */
const sourceOf = async (device: Device, fileName: string): Promise<string> => {
  const source = await fileRow(device, fileName).getAttribute('data-source');
  if (!source?.includes('/api/files/enc/')) throw new Error(`expected an encrypted server copy, got ${source}`);
  return source;
};

/** 上传两个文件的服务器副本后关掉上传方，下载方只能走服务器回退。 */
const twoServerCopies = async (browser: Browser, label: string) => {
  const email = newAccount(label);
  const holder = await openDevice(browser, email, 'sign-up');
  const fetcher = await openDevice(browser, email, 'sign-in');
  const target = await generateFile(holder, 1, { upload: true });
  const other = await generateFile(holder, 1, { upload: true });
  for (const file of [target, other]) await expect(fileRow(fetcher, file.fileName)).toContainText('服务器副本');
  await holder.context.close();
  await expect(fetcher.page.locator(`[data-testid="peer-row"][data-peer="${holder.name}"]`)).toHaveCount(0);
  return { fetcher, target, other };
};

/** 下载失败、本机没有落盘，也没有登记为持有者；`verified` 是出错之前已经逐块通过校验、留给续传的块（POOL-US-501）。 */
const expectRejected = async (
  fetcher: Device,
  file: { fileName: string; contentHash: string },
  verified: readonly number[]
): Promise<void> => {
  const transfer = transferOf(fetcher, file.fileName);
  await expect(transfer).toHaveAttribute('data-state', 'failed');
  await expect(transfer).toContainText('服务器回退');
  // 密文副本逐块认证：改过的块、别的文件的副本都在解密时被拒，报错写明哪一块没通过
  await expect(transfer.getByTestId('transfer-error')).toContainText('failed authentication');
  expect(await isStored(fetcher, file.contentHash)).toBe(false);
  expect(await keptChunks(fetcher, file.contentHash)).toEqual(verified);
  await expect(fileRow(fetcher, file.fileName).getByTestId('file-revoke')).toHaveCount(0);
  await expect(fileRow(fetcher, file.fileName).getByTestId('file-download')).toBeEnabled();
};

test.describe('US-706 AC#5：服务器回退的字节与清单不符', () => {
  test('回退响应中途有一个字节被改：报错，不落盘，不登记持有', async ({ browser }) => {
    const { fetcher, target } = await twoServerCopies(browser, 'f706-5a');
    const source = await sourceOf(fetcher, target.fileName);
    let tampered = 0;
    await fetcher.context.route(`**${source}`, async (route: Route) => {
      const response = await route.fetch();
      const body = Buffer.from(await response.body());
      body[body.length >> 1] = (body[body.length >> 1] as number) ^ 0xff;
      tampered += 1;
      await route.fulfill({ response, body });
    });

    await fileRow(fetcher, target.fileName).getByTestId('file-download').click();
    // 1 MiB 按 48 KiB 分 22 块，正中的字节落在 10 号块里：之前的 10 块是好的，坏块与它之后的都没有落盘
    await expectRejected(fetcher, target, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(tampered).toBeGreaterThan(0);
  });

  test('回退响应整份换成另一个文件的服务器副本（缓存命中了别的对象）：报错，不落盘，不登记持有', async ({
    browser
  }) => {
    const { fetcher, target, other } = await twoServerCopies(browser, 'f706-5b');
    const source = await sourceOf(fetcher, target.fileName);
    const stale = await sourceOf(fetcher, other.fileName);
    let swapped = 0;
    await fetcher.context.route(`**${source}`, async (route: Route) => {
      const response = await route.fetch({ url: new URL(stale, route.request().url()).toString() });
      swapped += 1;
      await route.fulfill({ response });
    });

    await fileRow(fetcher, target.fileName).getByTestId('file-download').click();
    await expectRejected(fetcher, target, []);
    expect(swapped).toBeGreaterThan(0);
  });
});
