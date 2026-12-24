/**
 * @fileoverview OPFS 模式：等 Worker 里的 PGlite 启动完成，启动不了就报错。
 */

import type { Extension } from '@electric-sql/pglite';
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
 * PGlite 连上后自己先发一个查询，读数组类型；这个扩展把它交给 `onQuery`。
 *
 * `PGliteWorker` 不等这个查询，也不接它的错误：库打不开时，页面上会多一条 `unhandledrejection`。
 * 扩展的 `setup` 是连接之前唯一能拿到实例的地方，所以借它换掉发查询的方法。
 */
const tapFirstQuery = (onQuery: (query: Promise<void>) => void): Extension => ({
  name: 'tap-first-query',
  setup: async pg => {
    const client = pg as PGliteWorker;
    const initArrayTypes = client._initArrayTypes.bind(client);
    client._initArrayTypes = options => {
      const query = initArrayTypes(options);
      onQuery(query);
      return query;
    };
    return {};
  }
});

/**
 * 在 Worker 里打开 PGlite，返回时库已经能用。
 *
 * @remarks
 * `PGliteWorker.create()` 只等 Worker 发来消息，脚本加载不了就一直等；加载失败只能从 Worker 的 `error` 事件得知。
 * 它也只等到握手完成，所以再等第一个查询，确认库真的打开了。打开它的可能是另一个页面的 Worker，原因同样由这个查询带回来。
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
  let firstQuery: Promise<void> | undefined;
  const created: Promise<PGliteWorker> = PGliteWorker.create(worker, {
    ...options,
    extensions: { ...options.extensions, tapFirstQuery: tapFirstQuery(query => (firstQuery = query)) }
  });
  const opened = created.then(async runtime => {
    // 握手完成时这个查询已经发出
    await firstQuery?.catch((error: Error) => {
      throw startError(error.message);
    });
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
