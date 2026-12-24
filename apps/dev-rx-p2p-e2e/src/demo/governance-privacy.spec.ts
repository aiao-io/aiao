/**
 * POOL-US-102 AC#9：限流的计数与 Worker 的日志不含文件内容、内容密钥或举报正文。
 *
 * 真实 Worker 上走一遍回退上传、下载、举报与触发限流，再直接读限流 Durable Object 的 SQLite 文件和 `wrangler dev` 的全部输出。
 * 与 governance-limits 同一次运行（playwright.demo.limits.chrome.mts）：配额调小，几次请求就能触发限流。
 */
import { expect, test, type APIRequestContext, type APIResponse, type Page } from '@playwright/test';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { adminCall, ORIGIN, readTable, signIn } from './admin-fixtures.ts';
import { fileRow, newAccount, openDevice, transferOf, type Device } from './fixtures.ts';
import { elidedValues, findLeaks, type Secret } from './leak-scan.ts';
import { durableObjectFiles, limiterStorage, workerLog } from './worker-audit.ts';

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** 限流计数的键只能是「scope + 账号 id」或「scope + 来源地址」。 */
const QUOTA_ID = new RegExp(
  `^(?:fallback-(?:upload|download-count|download-bytes):${UUID}|admin-failed-auth:(?:[0-9a-f.:]+|unknown))$`
);

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** 从现在起记下页面生成的每一把内容密钥（AES-GCM），供之后在服务端查找。 */
const captureContentKeys = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const { subtle } = crypto;
    const generateKey = subtle.generateKey.bind(subtle) as (...args: unknown[]) => Promise<CryptoKey | CryptoKeyPair>;
    const keys: number[][] = [];
    (globalThis as { __auditKeys__?: number[][] }).__auditKeys__ = keys;
    const capture = async (...args: unknown[]): Promise<CryptoKey | CryptoKeyPair> => {
      const key = await generateKey(...args);
      if ('algorithm' in key && key.algorithm.name === 'AES-GCM') {
        keys.push([...new Uint8Array(await subtle.exportKey('raw', key))]);
      }
      return key;
    };
    Object.defineProperty(subtle, 'generateKey', { value: capture, configurable: true });
  });

const capturedKeys = (page: Page): Promise<number[][]> =>
  page.evaluate(() => (globalThis as { __auditKeys__?: number[][] }).__auditKeys__ ?? []);

/** 在页面上共享一个文件并保留服务器副本，返回副本地址。 */
const shareWithServerCopy = async (device: Device, fileName: string, content: Buffer): Promise<string> => {
  await device.page.getByTestId('share-options').locator('summary').click();
  await device.page.getByTestId('upload-toggle').check();
  await device.page
    .getByTestId('share-input')
    .setInputFiles({ name: fileName, mimeType: 'application/octet-stream', buffer: content });
  const row = fileRow(device, fileName);
  await expect(row).toHaveAttribute('data-source', /^\/api\/files\/enc\/[0-9a-f]{64}$/);
  return (await row.getAttribute('data-source')) as string;
};

/** 重复同一个请求，直到服务端回 429。 */
const untilLimited = (send: () => Promise<APIResponse>): Promise<void> =>
  expect.poll(async () => (await send()).status(), { intervals: [50] }).toBe(429);

/** 不经页面、直接以某个账号的身份调 Worker：Worker 在这里会真的读到明文与举报正文。 */
const workerAs = (request: APIRequestContext, token: string) => {
  const headers = { authorization: `Bearer ${token}`, 'x-pool-fallback-encoding': '1' };
  return {
    put: (path: string, data: Buffer) =>
      request.put(`${ORIGIN}${path}`, { headers: { ...headers, 'content-type': 'application/octet-stream' }, data }),
    get: (path: string) => request.get(`${ORIGIN}${path}`, { headers }),
    report: (body: object) => request.post(`${ORIGIN}/api/reports`, { headers, data: body })
  };
};

test('AC#9 限流存储与 Worker 日志不含文件内容、内容密钥或举报正文', async ({ browser, request }) => {
  const content = Buffer.from(`audit-content-${randomUUID()}`);
  const reportText = `audit-report-${randomUUID()}`;
  const contentHash = sha256(content);
  const fileName = `audit-${randomUUID()}.bin`;

  // 产品界面：加密上传、举报（下载到本机之后就没有举报入口了）、持有者离线后回退下载
  const holder = await openDevice(browser, newAccount('audit-holder'), 'sign-up');
  const readerEmail = newAccount('audit-reader');
  const reader = await openDevice(browser, readerEmail, 'sign-up');
  await captureContentKeys(holder.page);
  const sourceUrl = await shareWithServerCopy(holder, fileName, content);
  const keys = await capturedKeys(holder.page);
  expect(keys).toHaveLength(1);

  const row = fileRow(reader, fileName);
  await expect(row).toHaveAttribute('data-source', sourceUrl);
  await row.getByRole('button', { name: '举报', exact: true }).click();
  await row.getByRole('button', { name: '恶意软件', exact: true }).click();
  await expect(reader.page.getByText('举报已提交，管理员会在后台处置。')).toBeVisible();
  await holder.context.close();
  await expect(reader.page.locator(`[data-testid="peer-row"][data-peer="${holder.name}"]`)).toHaveCount(0);
  await row.getByTestId('file-download').click();
  await expect(transferOf(reader, fileName)).toHaveAttribute('data-state', 'done');
  await expect(transferOf(reader, fileName)).toContainText('服务器回退');

  // 直接调接口：夹带正文的举报（重复的与不合法的）、R2 拒收的明文、明文副本
  const { token, userId } = await signIn(request, readerEmail);
  const worker = workerAs(request, token);
  const ciphertext = await (await worker.get(sourceUrl)).body();
  const target = { contentHash, sourceUrl };
  expect((await worker.report({ target, category: 'malware', description: reportText })).status()).toBe(200);
  expect((await worker.report({ target, category: reportText })).status()).toBe(400);
  expect((await worker.put(`/api/files/${'0'.repeat(64)}`, content)).status()).toBe(502);
  expect((await worker.put(`/api/files/${contentHash}`, content)).status()).toBe(201);

  // 三类限流都触发一次
  await untilLimited(() => worker.put(`/api/files/${contentHash}`, content));
  await untilLimited(() => worker.get(`/api/files/${contentHash}`));
  await untilLimited(() => adminCall(request, 'forged-token', 'GET', '/accounts'));

  // 先确认看的就是这几步留下的东西：日志有 Worker 自己写的报错与请求行，存储有三类计数。
  // 存储的检查都用 soft：哪一处不满足都继续往下扫，一次报出全部泄漏
  await expect.poll(workerLog).toContain('[p2p] file upload failed');
  expect(workerLog()).toContain(sourceUrl);
  const { columns, rows } = limiterStorage();
  expect.soft(columns).toEqual({ quota: ['id', 'window_start', 'count', 'weight'] });
  const ids = rows.map(entry => String(entry['id']));
  expect
    .soft(ids)
    .toEqual(
      expect.arrayContaining([
        `fallback-upload:${userId}`,
        `fallback-download-count:${userId}`,
        `fallback-download-bytes:${userId}`,
        expect.stringMatching(/^admin-failed-auth:/)
      ])
    );

  // 每一行只有「scope + 账号或来源地址」与三个数字
  expect.soft(ids.filter(id => !QUOTA_ID.test(id))).toEqual([]);
  const counters = rows.flatMap(entry => [entry['window_start'], entry['count'], entry['weight']]);
  expect.soft(counters.filter(value => !Number.isInteger(value))).toEqual([]);

  // 原始字节逐份扫描：全部 Durable Object 文件（含 WAL）、全部日志、这份文件的举报行
  const reports = await readTable<object>(request, 'reports', `target_hash=eq.${contentHash}`);
  expect(reports).toHaveLength(1);
  const secrets: Secret[] = [
    { name: '文件内容', bytes: content },
    { name: '密文内容', bytes: ciphertext.subarray(9, 41) },
    { name: '内容密钥', bytes: Uint8Array.from(keys[0] as number[]) },
    { name: '举报正文', bytes: Buffer.from(reportText) }
  ];
  const log = workerLog();
  expect.soft(elidedValues(log), '日志里有只剩类型名的值，看不到内容').toEqual([]);
  const haystacks = [
    ...durableObjectFiles(),
    { name: 'worker.log', bytes: Buffer.from(log) },
    { name: '举报表', bytes: Buffer.from(JSON.stringify(reports)) }
  ];
  expect(findLeaks(haystacks, secrets)).toEqual([]);
});

test('AC#9 泄漏扫描认得出每一种写法，也不误报', () => {
  const secret = { name: '样本', bytes: randomBytes(32) };
  const nested = (prefix: number): Buffer => Buffer.concat([randomBytes(prefix), secret.bytes, randomBytes(5)]);
  const planted = {
    原文: nested(3),
    hex: Buffer.from(`key=${secret.bytes.toString('hex')}`),
    大写hex: Buffer.from(secret.bytes.toString('hex').toUpperCase()),
    base64: Buffer.from(nested(0).toString('base64')),
    错开一字节的base64: Buffer.from(nested(1).toString('base64')),
    错开两字节的base64url: Buffer.from(nested(2).toString('base64url')),
    打印出来的字节数组: Buffer.from(inspect(new Uint8Array(secret.bytes))),
    JSON数组: Buffer.from(JSON.stringify([...secret.bytes]))
  };
  for (const [name, bytes] of Object.entries(planted)) {
    expect(findLeaks([{ name, bytes }], [secret]), name).toEqual([expect.stringContaining(`${name} 含样本`)]);
  }
  expect(findLeaks([{ name: '无关内容', bytes: randomBytes(4096) }], [secret])).toEqual([]);

  // `wrangler dev` 的写法：第一层以下只剩类型名
  expect(elidedValues('upload Uint8Array(64)\nraw ArrayBuffer(64)')).toEqual(['Uint8Array(64)', 'ArrayBuffer(64)']);
  expect(elidedValues('Object {\n  body: Buffer(9),\n  input: Object\n}')).toEqual(['Buffer(9)', 'Object']);
  expect(elidedValues('[p2p] file upload failed Error: put\n    at Object.fetch (index.js:1:1)')).toEqual([]);
  expect(elidedValues('env.LIMITER (PoolLimiter)      Durable Object      local')).toEqual([]);
});
