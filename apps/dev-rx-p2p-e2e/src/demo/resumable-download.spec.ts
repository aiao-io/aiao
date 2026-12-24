/**
 * POOL-US-501 断点续传：下载中断后只拉没完成的块。用例标题的 AC 编号即故事的 AC 编号；
 * 加密副本的续传同时是 POOL-US-101 AC6 的证据。
 *
 * @remarks
 * 中断要停在确定的位置：在持有方页面里包一层 `RTCDataChannel.send`，送出 k 块之后把后面的块应答扣下不发，
 * 下载方因此正好留下 k 块，然后再让持有方离线、让下载方刷新或取消。下载方要了哪些块同样取自真正发上通道的请求帧，
 * 不看应用自己的记录。块数按 1 MiB / 48 KiB 算，共 22 块。
 */
import { expect, test, type Browser, type Locator, type Page, type Request } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import {
  corruptKeptChunk,
  fileRow,
  generateFile,
  incomingFiles,
  keptChunks,
  newAccount,
  openDevice,
  reopenDevice,
  storedDigest,
  submitLogin,
  transferOf,
  type Device
} from './fixtures.ts';

const CHUNK_SIZE = 48 * 1024;
const FILE_SIZE = 1024 * 1024;
const CHUNKS = Math.ceil(FILE_SIZE / CHUNK_SIZE);
const ALL_CHUNKS = Array.from({ length: CHUNKS }, (_, index) => index);
/** 密文副本：9 字节文件头，每块前后多 12 字节 IV 与 16 字节认证标签。 */
const ENCODED_HEADER = 9;
const ENCODED_CHUNK = CHUNK_SIZE + 28;
const ENCODED_SIZE = ENCODED_HEADER + CHUNKS * 28 + FILE_SIZE;
/** 中断前送达的块数。 */
const DELIVERED = 8;

interface TapWindow {
  /** 还放行几块；`null` 为不限。 */
  __servable?: number | null;
  /** 本页请求过的块的字节偏移。 */
  __requested?: number[];
  /** 进度条出现过的值。 */
  __progress?: number[];
}

/**
 * 在页面里包一层 `RTCDataChannel.send`：记下发出的读块请求，并按 `__servable` 扣下块应答。
 * 页面重载之后失效，要重新装。消息首字节是分片头，接着是 4 字节元数据长度与 JSON 元数据。
 */
const tapChannel = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const tap = globalThis as TapWindow;
    tap.__requested = [];
    tap.__servable ??= null;
    const send = RTCDataChannel.prototype.send as (this: RTCDataChannel, data: ArrayBufferView<ArrayBuffer>) => void;
    const metadataOf = (data: ArrayBufferView): Record<string, unknown> => {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const text = new Uint8Array(data.buffer, data.byteOffset + 5, view.getUint32(1));
      return JSON.parse(new TextDecoder().decode(text)) as Record<string, unknown>;
    };
    RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: unknown) {
      const frame = metadataOf(data as ArrayBufferView);
      if (frame['kind'] === 'request') tap.__requested?.push((frame['params'] as { offset: number }).offset);
      const isChunk = frame['kind'] === 'response' && (frame['payloadLength'] as number) > 0;
      if (isChunk && typeof tap.__servable === 'number') {
        if (tap.__servable === 0) return;
        tap.__servable -= 1;
      }
      send.call(this, data as ArrayBufferView<ArrayBuffer>);
    } as typeof RTCDataChannel.prototype.send;
  });

/** 持有方只再送出 `count` 块；`null` 恢复正常供块。 */
const serveOnly = (holder: Device, count: number | null): Promise<void> =>
  holder.page.evaluate(limit => {
    (globalThis as TapWindow).__servable = limit;
  }, count);

/** 下载方请求过的块号，去重、从小到大。 */
const requestedChunks = async (device: Device): Promise<number[]> => {
  const offsets = await device.page.evaluate(() => (globalThis as TapWindow).__requested ?? []);
  return [...new Set(offsets.map(offset => offset / CHUNK_SIZE))].sort((left, right) => left - right);
};

const missingFrom = (kept: readonly number[]): number[] => ALL_CHUNKS.filter(index => !kept.includes(index));
const percent = (chunks: number): number => Math.round(((chunks * CHUNK_SIZE) / FILE_SIZE) * 100);

/** 从现在起每 20 毫秒取一次下载卡片进度条的值。 */
const sampleProgress = (device: Device): Promise<void> =>
  device.page.evaluate(() => {
    const samples: number[] = ((globalThis as TapWindow).__progress = []);
    setInterval(() => {
      const bar = document.querySelector<HTMLProgressElement>('[data-testid="transfer"] progress');
      if (bar) samples.push(bar.value);
    }, 20);
  });
const progressSamples = (device: Device): Promise<number[]> =>
  device.page.evaluate(() => (globalThis as TapWindow).__progress ?? []);

const peerRow = (device: Device, peer: Device) =>
  device.page.locator(`[data-testid="peer-row"][data-peer="${peer.name}"]`);

/** 离开应用页：会话随页面结束，和关掉这台设备上的应用一样；之后可以用 `reopenDevice` 重新上线。 */
const goOffline = async (device: Device, observer: Device): Promise<void> => {
  await device.page.goto('/app-config.js');
  await expect(peerRow(observer, device)).toHaveCount(0);
};

/** 两台设备，持有方共享一个 1 MiB 文件；下载方开始下载，收到 {@link DELIVERED} 块之后卡住。 */
const stalledDownload = async (browser: Browser, label: string) => {
  const email = newAccount(label);
  const holder = await openDevice(browser, email, 'sign-up');
  const fetcher = await openDevice(browser, email, 'sign-in');
  const { fileName, contentHash } = await generateFile(holder, 1);
  await expect(fileRow(fetcher, fileName)).toContainText(holder.name);
  await tapChannel(holder.page);
  await tapChannel(fetcher.page);
  await serveOnly(holder, DELIVERED);
  await fileRow(fetcher, fileName).getByTestId('file-download').click();
  await expect.poll(async () => (await keptChunks(fetcher, contentHash)).length).toBe(DELIVERED);
  const transfer = transferOf(fetcher, fileName);
  await expect(transfer).toHaveAttribute('data-state', 'running');
  return { email, holder, fetcher, fileName, contentHash, transfer, kept: await keptChunks(fetcher, contentHash) };
};

/** 持有方下线后，下载停在失败，已收到的块还在。 */
const interruptedDownload = async (browser: Browser, label: string) => {
  const stalled = await stalledDownload(browser, label);
  await goOffline(stalled.holder, stalled.fetcher);
  await expect(stalled.transfer).toHaveAttribute('data-state', 'failed');
  expect(await keptChunks(stalled.fetcher, stalled.contentHash)).toEqual(stalled.kept);
  return stalled;
};

/** 从传输列表重试并等它完成；返回这一次向对端要了哪些块。 */
const retryAndFinish = async (fetcher: Device, fileName: string, contentHash: string): Promise<number[]> => {
  await tapChannel(fetcher.page);
  const transfer = transferOf(fetcher, fileName);
  await transfer.getByTestId('transfer-retry').click();
  await expect(transfer).toHaveAttribute('data-state', 'done');
  expect(await storedDigest(fetcher, contentHash)).toBe(contentHash);
  expect(await incomingFiles(fetcher)).toEqual([]);
  return requestedChunks(fetcher);
};

test.describe('POOL-US-501 断点续传：P2P', () => {
  test('AC#1 持有者下线后重新上线，重新下载只要剩下的块，进度从已完成的块算起', async ({ browser }) => {
    const { holder, fetcher, fileName, contentHash, transfer, kept } = await interruptedDownload(browser, 'r501-1');
    await expect(transfer.getByTestId('transfer-hint')).toContainText('只拉取剩下的部分');

    await reopenDevice(holder);
    await expect(peerRow(fetcher, holder)).toBeVisible();
    await sampleProgress(fetcher);
    expect(await retryAndFinish(fetcher, fileName, contentHash)).toEqual(missingFrom(kept));
    expect(Math.min(...(await progressSamples(fetcher)))).toBe(percent(DELIVERED));
    await expect(transfer).toContainText('P2P 直传');
  });

  test('AC#2 原持有者不再上线，从另一个持有者续传剩下的块', async ({ browser }) => {
    const email = newAccount('r501-2');
    const holder = await openDevice(browser, email, 'sign-up');
    const other = await openDevice(browser, email, 'sign-in');
    const { fileName, contentHash } = await generateFile(holder, 1);
    await fileRow(other, fileName).getByTestId('file-download').click();
    await expect(transferOf(other, fileName)).toHaveAttribute('data-state', 'done');
    await other.page.goto('/app-config.js');

    const fetcher = await openDevice(browser, email, 'sign-in');
    await expect(fileRow(fetcher, fileName)).toContainText(holder.name);
    await expect(peerRow(fetcher, other)).toHaveCount(0);
    await tapChannel(holder.page);
    await serveOnly(holder, DELIVERED);
    await fileRow(fetcher, fileName).getByTestId('file-download').click();
    await expect.poll(async () => (await keptChunks(fetcher, contentHash)).length).toBe(DELIVERED);
    const kept = await keptChunks(fetcher, contentHash);
    await holder.context.close();
    const transfer = transferOf(fetcher, fileName);
    await expect(transfer).toHaveAttribute('data-state', 'failed');

    await reopenDevice(other);
    await expect(peerRow(fetcher, other)).toBeVisible();
    expect(await retryAndFinish(fetcher, fileName, contentHash)).toEqual(missingFrom(kept));
    await expect(transfer).toContainText(other.name);
    await expect(transfer).not.toContainText(holder.name);
  });

  test('AC#3 本机一块被改坏：复核不过，和没下完的块一起重新拉取', async ({ browser }) => {
    const { holder, fetcher, fileName, contentHash, kept } = await interruptedDownload(browser, 'r501-3');
    const damaged = kept[2] as number;
    await corruptKeptChunk(fetcher, contentHash, damaged);

    await reopenDevice(holder);
    await expect(peerRow(fetcher, holder)).toBeVisible();
    expect(await retryAndFinish(fetcher, fileName, contentHash)).toEqual(
      missingFrom(kept.filter(index => index !== damaged))
    );
  });
});

test.describe('POOL-US-501 断点续传：重开与清理', () => {
  test('AC#4 下载到一半刷新页面，传输列表里接着下载，不从 0 号块开始', async ({ browser }) => {
    const { holder, fetcher, fileName, contentHash, transfer, kept } = await stalledDownload(browser, 'r501-4');
    await reopenDevice(fetcher);
    await serveOnly(holder, null);
    await expect(transfer).toHaveAttribute('data-state', 'interrupted');
    await expect(transfer).toContainText(`${percent(DELIVERED)}%`);
    await expect(peerRow(fetcher, holder)).toBeVisible();
    expect(await retryAndFinish(fetcher, fileName, contentHash)).toEqual(missingFrom(kept));
  });

  test('AC#6 取消下载删掉已下载的部分，之后重新下载从 0 号块开始', async ({ browser }) => {
    const { holder, fetcher, fileName, contentHash, transfer } = await stalledDownload(browser, 'r501-6');
    await transfer.getByTestId('transfer-cancel').click();
    await expect(transfer).toHaveAttribute('data-state', 'cancelled');
    expect(await incomingFiles(fetcher)).toEqual([]);

    await serveOnly(holder, null);
    expect(await retryAndFinish(fetcher, fileName, contentHash)).toEqual(ALL_CHUNKS);
  });

  test('AC#7 在本机管理页删除未完成的下载：部分文件被删，传输列表不再提供续传', async ({ browser }) => {
    const { fetcher, fileName, contentHash } = await interruptedDownload(browser, 'r501-7');
    await fetcher.page.getByTestId('manage-entry').click();
    const row = fetcher.page.locator(`[data-testid="partial-row"][data-hash="${contentHash}"]`);
    await expect(row).toContainText(fileName);
    await expect(transferOf(fetcher, fileName).getByTestId('transfer-retry')).toBeVisible();

    await row.getByTestId('partial-remove').click();
    await expect(row).toHaveCount(0);
    await expect(transferOf(fetcher, fileName)).toHaveCount(0);
    expect(await incomingFiles(fetcher)).toEqual([]);

    await reopenDevice(fetcher);
    await expect(fileRow(fetcher, fileName)).toBeVisible();
    await expect(transferOf(fetcher, fileName)).toHaveCount(0);
  });

  test('AC#8 换账号后不续用上一个账号留下的部分，从 0 号块开始下载', async ({ browser }) => {
    const { email, holder, fetcher, fileName, contentHash, kept } = await stalledDownload(browser, 'r501-8');
    const { page } = fetcher;
    await reopenDevice(fetcher);
    await serveOnly(holder, null);
    const left = await incomingFiles(fetcher);
    await page.getByRole('button', { name: '退出', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);

    await submitLogin(page, newAccount('r501-8b'), 'sign-up');
    await expect(page.getByTestId('signaling-state')).toHaveAttribute('data-state', 'online');
    await expect(fileRow(fetcher, fileName)).toContainText(holder.name);
    await expect(transferOf(fetcher, fileName)).toHaveCount(0);
    await tapChannel(page);
    await fileRow(fetcher, fileName).getByTestId('file-download').click();
    await expect(transferOf(fetcher, fileName)).toHaveAttribute('data-state', 'done');
    expect(await requestedChunks(fetcher)).toEqual(ALL_CHUNKS);
    expect(await storedDigest(fetcher, contentHash)).toBe(contentHash);
    // 乙的下载既没用也没动甲留下的部分：甲登录回来还能接着下载
    expect(await incomingFiles(fetcher)).toEqual(left);

    await page.getByRole('button', { name: '退出', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await submitLogin(page, email, 'sign-in');
    await expect(transferOf(fetcher, fileName)).toHaveAttribute('data-state', 'interrupted');
    expect(await keptChunks(fetcher, contentHash)).toEqual(kept);
  });
});

/** 只有服务器副本的文件，第一次回退下载在中途断开；返回本机留下的块。 */
const interruptedFallback = async (browser: Browser, label: string) => {
  const email = newAccount(label);
  const holder = await openDevice(browser, email, 'sign-up');
  const fetcher = await openDevice(browser, email, 'sign-in');
  const { fileName, contentHash } = await generateFile(holder, 1, { upload: true });
  const other = await generateFile(holder, 1, { upload: true });
  await expect(fileRow(fetcher, fileName)).toContainText('服务器副本');
  await expect(fileRow(fetcher, other.fileName)).toContainText('服务器副本');
  const source = (await fileRow(fetcher, fileName).getAttribute('data-source')) as string;
  const otherSource = (await fileRow(fetcher, other.fileName).getAttribute('data-source')) as string;
  await holder.context.close();
  await expect(peerRow(fetcher, holder)).toHaveCount(0);

  const requests: Request[] = [];
  fetcher.page.on('request', request => {
    if (new URL(request.url()).pathname === source) requests.push(request);
  });
  // 第一次的响应取自真实 Worker，只交给页面前一半：等于传到一半断开
  await fetcher.context.route(`**${source}`, async route => {
    const response = await route.fetch();
    const body = await response.body();
    const headers = Object.fromEntries(
      Object.entries(response.headers()).filter(([name]) => name !== 'content-length')
    );
    await route.fulfill({ status: response.status(), headers, body: body.subarray(0, body.length >> 1) });
  });
  await fileRow(fetcher, fileName).getByTestId('file-download').click();
  const transfer = transferOf(fetcher, fileName);
  await expect(transfer).toHaveAttribute('data-state', 'failed');
  await fetcher.context.unroute(`**${source}`);
  expect(await Promise.all(requests.map(request => request.headerValue('range')))).toEqual([null]);
  requests.length = 0;
  const kept = await keptChunks(fetcher, contentHash);
  expect(kept).toEqual(ALL_CHUNKS.slice(0, 10));
  return { fetcher, fileName, contentHash, source, otherSource, transfer, requests, kept };
};

/** 从 `first` 号块到 `end` 号块之前，在密文副本里的 `Range`。 */
const encodedRange = (first: number, end: number): string => {
  const last = end === CHUNKS ? ENCODED_SIZE : ENCODED_HEADER + end * ENCODED_CHUNK;
  return `bytes=${ENCODED_HEADER + first * ENCODED_CHUNK}-${last - 1}`;
};

/**
 * 重试一次，把续传要的那一段换成 `wrong` 指的同样长的字节，等这一次以失败收尾。
 *
 * @remarks
 * 传输列表隔 200 毫秒才刷新，点了重试之后还会短暂显示上一次的报错。所以先扣住应答，
 * 等卡片换成这一次的「下载中」再放行，之后读到的报错才属于这一次。
 */
const retryWithWrongPart = async (
  fetcher: Device,
  transfer: Locator,
  source: string,
  wrong: { readonly url: string; readonly start: number }
): Promise<void> => {
  const running = Promise.withResolvers<void>();
  await fetcher.context.route(`**${source}`, async route => {
    await running.promise;
    const asked = route.request().headers();
    const [first, last] = (asked['range'] as string).replace('bytes=', '').split('-').map(Number) as [number, number];
    const response = await route.fetch({
      url: new URL(wrong.url, route.request().url()).toString(),
      headers: { ...asked, range: `bytes=${wrong.start}-${wrong.start + last - first}` }
    });
    expect(response.status()).toBe(206);
    const headers = { ...response.headers(), 'content-range': `bytes ${first}-${last}/${ENCODED_SIZE}` };
    await route.fulfill({ response, headers });
  });
  await transfer.getByTestId('transfer-retry').click();
  await expect(transfer).toHaveAttribute('data-state', 'running');
  running.resolve();
  await expect(transfer).toHaveAttribute('data-state', 'failed');
  await fetcher.context.unroute(`**${source}`);
};

test.describe('POOL-US-501 断点续传：服务器回退', () => {
  test('AC#5 回退下载中断后只请求没完成的块；密文副本的重传块独立解密，整体与清单一致（POOL-US-101 AC6）', async ({
    browser
  }) => {
    const { fetcher, fileName, contentHash, transfer, requests, kept } = await interruptedFallback(browser, 'r501-5');
    expect(await retryAndFinish(fetcher, fileName, contentHash)).toEqual([]);
    await expect(transfer).toContainText('服务器回退');

    expect(await Promise.all(requests.map(request => request.headerValue('range')))).toEqual([
      encodedRange(kept.length, CHUNKS)
    ]);
    const response = await requests[0]?.response();
    expect(response?.status()).toBe(206);
    expect(await response?.headerValue('content-length')).toBe(
      String(ENCODED_SIZE - ENCODED_HEADER - kept.length * ENCODED_CHUNK)
    );
  });

  test('AC#5 本机中间一块被改坏：坏块与没下完的尾部各请求一段', async ({ browser }) => {
    const { fetcher, fileName, contentHash, requests, kept } = await interruptedFallback(browser, 'r501-5b');
    await corruptKeptChunk(fetcher, contentHash, 3);
    await retryAndFinish(fetcher, fileName, contentHash);
    expect(await Promise.all(requests.map(request => request.headerValue('range')))).toEqual([
      encodedRange(3, 4),
      encodedRange(kept.length, CHUNKS)
    ]);
  });

  test('续传的一段换成别的块或别的文件的同一段：认证不过，不混进已完成的块（POOL-US-101 AC6）', async ({ browser }) => {
    const { fetcher, fileName, contentHash, source, otherSource, transfer, requests, kept } = await interruptedFallback(
      browser,
      'r501-5c'
    );
    const next = kept.length;
    const wrongParts = [
      // 同一个文件里错开一块
      { url: source, start: ENCODED_HEADER + (next - 1) * ENCODED_CHUNK },
      // 另一个文件的服务器副本里同一段
      { url: otherSource, start: ENCODED_HEADER + next * ENCODED_CHUNK }
    ];
    for (const wrong of wrongParts) {
      await retryWithWrongPart(fetcher, transfer, source, wrong);
      await expect(transfer.getByTestId('transfer-error')).toContainText(`chunk ${next} failed authentication`);
      expect(await keptChunks(fetcher, contentHash)).toEqual(kept);
    }
    expect(await Promise.all(requests.map(request => request.headerValue('range')))).toEqual(
      wrongParts.map(() => encodedRange(next, CHUNKS))
    );

    await retryAndFinish(fetcher, fileName, contentHash);
  });
});

test.describe('POOL-US-101 AC6 回退上传中断', () => {
  test('上传中断不登记服务器副本；重新共享同一个文件换一份新的密文副本，别的设备照常解密', async ({ browser }) => {
    const email = newAccount('r101-6');
    const holder = await openDevice(browser, email, 'sign-up');
    const fetcher = await openDevice(browser, email, 'sign-in');
    const buffer = randomBytes(FILE_SIZE);
    const contentHash = createHash('sha256').update(buffer).digest('hex');
    // 文件目录在账号之间共享，CI 重跑时也不清库：文件名要每次不同
    const fileName = `上传中断-${contentHash.slice(0, 8)}.bin`;
    const share = (): Promise<void> =>
      holder.page
        .getByTestId('share-input')
        .setInputFiles({ name: fileName, mimeType: 'application/octet-stream', buffer });
    await holder.page.getByTestId('share-options').locator('summary').click();
    await holder.page.getByTestId('upload-toggle').check();

    const uploads: string[] = [];
    holder.page.on('request', request => {
      const { pathname } = new URL(request.url());
      if (request.method() === 'PUT' && pathname.startsWith('/api/files/enc/')) uploads.push(pathname);
    });
    const encryptedCopies = '**/api/files/enc/*';
    await holder.context.route(encryptedCopies, route => route.abort('connectionreset'));
    await share();
    await expect(holder.page.getByTestId('files-panel').getByRole('alert')).toBeVisible();
    expect(uploads).toHaveLength(1);
    await expect(fileRow(holder, fileName)).toHaveCount(0);
    await expect(fileRow(fetcher, fileName)).toHaveCount(0);

    await holder.context.unroute(encryptedCopies);
    await share();
    await expect(fileRow(fetcher, fileName)).toContainText('服务器副本');
    expect(uploads).toHaveLength(2);
    expect(uploads[1]).not.toBe(uploads[0]);
    await expect(fileRow(fetcher, fileName)).toHaveAttribute('data-source', uploads[1] as string);
    await holder.context.close();
    await expect(peerRow(fetcher, holder)).toHaveCount(0);
    await fileRow(fetcher, fileName).getByTestId('file-download').click();
    await expect(transferOf(fetcher, fileName)).toHaveAttribute('data-state', 'done');
    await expect(transferOf(fetcher, fileName)).toContainText('服务器回退');
    expect(await storedDigest(fetcher, contentHash)).toBe(contentHash);
  });
});
