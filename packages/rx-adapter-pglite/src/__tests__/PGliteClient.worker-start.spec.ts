/**
 * OPFS 模式的 Worker 启动：取不到、抛错、库打不开都要报错，不能一直等；应用可以自己建 Worker。
 *
 * 跑在真实的 Chromium、Worker 与 OPFS 上，不用替身。一直等会让用例超时，所以时限收得比全局的短。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { PGliteClient } from '../PGliteClient.js';
import { AiaoRxAdapterPGliteError } from '../pglite.utils.js';

const START_TIMEOUT = 20_000;

/** 由一段内容生成的模块 Worker；`type` 不是 JavaScript 时浏览器拒绝加载 */
const blobWorker = (content: string, type: string): Worker => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  return new Worker(url, { type: 'module' });
};

const packagedWorker = (): Worker =>
  new Worker(new URL('../pglite.browser.worker.ts', import.meta.url), { type: 'module' });

const uniqueDataDir = (label: string): string => `opfs-ahp://worker-start-${label}-${crypto.randomUUID()}`;

const isWorkerStartError = (error: unknown): boolean =>
  error instanceof AiaoRxAdapterPGliteError && error.code === 'WORKER_START_FAILED';

describe('PGliteClient OPFS Worker 启动', { timeout: START_TIMEOUT }, () => {
  const OriginalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = OriginalWorker;
  });

  it('自带的 Worker 地址 404：报错写明取不到，并收掉 Worker', async () => {
    const terminate = vi.spyOn(OriginalWorker.prototype, 'terminate');
    globalThis.Worker = class extends OriginalWorker {
      constructor(_url: string | URL, options?: WorkerOptions) {
        super('/__missing__/pglite.browser.worker.js', options);
      }
    };
    const client = new PGliteClient();

    const error = await client.init('worker-404', { dataDir: uniqueDataDir('404') }).catch((e: unknown) => e);

    expect(error).toSatisfy(isWorkerStartError);
    expect((error as Error).message).toMatch(/Worker URL could not be fetched/);
    expect(terminate).toHaveBeenCalled();
  });

  it('应用传的 Worker 返回 HTML：同样报取不到', async () => {
    const client = new PGliteClient();

    await expect(
      client.init('worker-html', {
        dataDir: uniqueDataDir('html'),
        worker: () => blobWorker('<!doctype html><title>app</title>', 'text/html')
      })
    ).rejects.toThrow(/Worker URL could not be fetched/);
  });

  it('Worker 脚本抛错：报错带上脚本的错误信息', async () => {
    const client = new PGliteClient();

    const error = await client
      .init('worker-throws', {
        dataDir: uniqueDataDir('throws'),
        worker: () => blobWorker(`throw new Error('script boom')`, 'text/javascript')
      })
      .catch((e: unknown) => e);

    expect(error).toSatisfy(isWorkerStartError);
    expect((error as Error).message).toMatch(/script boom/);
  });

  it('Worker 里的库打不开：报出原因，不一直等', async () => {
    const client = new PGliteClient();

    const error = await client
      .init('worker-open-fails', {
        dataDir: uniqueDataDir('open-fails'),
        loadDataDir: new Blob(['not a tarball']),
        worker: packagedWorker
      })
      .catch((e: unknown) => e);

    expect(error).toSatisfy(isWorkerStartError);
  });

  it('启动失败之后重试成功；断开时结束 Worker，重连后读回写入的行', async () => {
    const workers: Worker[] = [];
    const worker = vi.fn(() => {
      const created = workers.length === 0 ? blobWorker('<html></html>', 'text/html') : packagedWorker();
      vi.spyOn(created, 'terminate');
      workers.push(created);
      return created;
    });
    const options = { dataDir: uniqueDataDir('retry'), worker };
    const client = new PGliteClient();

    await expect(client.init('worker-retry', options)).rejects.toSatisfy(isWorkerStartError);
    await client.init('worker-retry', options);
    await client.exec(`CREATE TABLE note (title text); INSERT INTO note VALUES ('kept')`);
    await client.disconnect();
    await client.init('worker-retry', options);
    const { rows } = await client.query<{ title: string }>('SELECT title FROM note');
    await client.disconnect();

    expect(rows).toEqual([{ title: 'kept' }]);
    // 每次连接各建一个，都由客户端结束
    expect(worker).toHaveBeenCalledTimes(3);
    for (const created of workers) expect(created.terminate).toHaveBeenCalled();
  });
});
