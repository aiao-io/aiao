import { PGlite, type PGliteOptions } from '@electric-sql/pglite';
import { worker } from '@electric-sql/pglite/worker';
import { PGLITE_WORKER_BTREE_GIST_OPTION, pgliteServerExtensions } from './pglite-server-extensions.js';

/**
 * 顶替打不开的库。
 *
 * PGlite 的握手没有「打开失败」这一步，主线程会一直等。所以照常完成握手，等主线程发来第一个调用，再把原因报成 Worker 的
 * `error` 事件。不能提前报：主线程里的 PGlite 每 16 毫秒发一次连接请求，握手完成才停。
 */
const unopened = (error: unknown): PGlite =>
  ({
    onNotification: () => () => undefined,
    get waitReady(): Promise<void> {
      reportError(error);
      return new Promise(() => undefined);
    }
  }) as unknown as PGlite;

void worker({
  init: async options => {
    // 适配器负责的服务端扩展以标记字段带过来（主线程侧装不上），这里装进 worker 内的 PGlite
    const { [PGLITE_WORKER_BTREE_GIST_OPTION]: btreeGist, ...pgliteOptions } = options as PGliteOptions & {
      [PGLITE_WORKER_BTREE_GIST_OPTION]?: boolean;
    };
    const pglite = new PGlite({
      ...pgliteOptions,
      extensions: { ...pgliteOptions.extensions, ...pgliteServerExtensions({ btreeGist: btreeGist === true }) }
    });
    return pglite.waitReady.then(() => pglite, unopened);
  }
});
