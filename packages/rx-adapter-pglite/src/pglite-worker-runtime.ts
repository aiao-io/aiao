/**
 * @fileoverview OPFS 模式：等 Worker 里的 PGlite 启动完成，启动不了就报错。
 */

import { PGliteWorker, type PGliteWorkerOptions } from '@electric-sql/pglite/worker';
import { AiaoRxAdapterPGliteError } from './pglite.utils.js';

const WORKER_START_FAILED = 'WORKER_START_FAILED';

const NOT_FETCHED =
  'PGlite Worker URL could not be fetched as a JavaScript module (404, or the server returned something else). ' +
  'With Vite, add this adapter to `optimizeDeps.exclude`; with Angular CLI, pass the `worker` option. ' +
  'See https://docs.aiao.io/en/docs/adapters/pglite#opfs-mode-experimental';

/** 取不到脚本（或它的静态依赖）时，浏览器派发的事件没有 `message`；脚本抛错时才有 */
const startError = (message: string | undefined): AiaoRxAdapterPGliteError =>
  new AiaoRxAdapterPGliteError(
    message ? `PGlite Worker failed to start: ${message}` : NOT_FETCHED,
    WORKER_START_FAILED
  );

/**
 * 在 Worker 里打开 PGlite，返回时库已经能用。
 *
 * @remarks
 * `PGliteWorker.create()` 只等 Worker 发来消息，脚本加载不了就一直等；加载失败只能从 Worker 的 `error` 事件得知。
 * 它也只等到握手完成，所以再查一次，确认库真的打开了。
 *
 * @param worker - 刚创建、没有用过的 Worker；失败时在这里结束它
 * @param options - 发给 Worker 的选项，要能结构化克隆
 * @throws {@link AiaoRxAdapterPGliteError} `WORKER_START_FAILED`：脚本取不到、抛错，或库打不开
 */
export const openPGliteWorker = async (worker: Worker, options: PGliteWorkerOptions): Promise<PGliteWorker> => {
  let reportFailure!: (error: Error) => void;
  const failed = new Promise<never>((_, reject) => (reportFailure = reject));
  // 失败原因由返回的错误带出去，不再冒泡到页面的 window.onerror
  const onError = (event: ErrorEvent): void => {
    event.preventDefault();
    reportFailure(startError(event.message));
  };
  worker.addEventListener('error', onError);
  const created: Promise<PGliteWorker> = PGliteWorker.create(worker, options);
  const opened = created.then(async runtime => {
    await runtime.query('SELECT 1');
    return runtime;
  });

  try {
    const runtime = await Promise.race([opened, failed]);
    worker.removeEventListener('error', onError);
    return runtime;
  } catch (error) {
    // 握手完成过才有频道与锁要释放；没完成时 `created` 不会有结果，不能等
    created.then(runtime => runtime.close()).catch(() => undefined);
    worker.terminate();
    throw error;
  }
};
