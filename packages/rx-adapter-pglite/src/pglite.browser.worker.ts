import { PGlite, type PGliteOptions } from '@electric-sql/pglite';
import { OpfsAhpFS } from '@electric-sql/pglite/opfs-ahp';
import { worker } from '@electric-sql/pglite/worker';
import { PGLITE_WORKER_BTREE_GIST_OPTION, pgliteServerExtensions } from './pglite-server-extensions.js';

const OPFS_PREFIX = 'opfs-ahp://';

/**
 * 库还没建成时，补足建库要用的文件。
 *
 * PGlite 只在第一次打开时备好 1000 个文件，以后只留 100 个，不够建库。第一次没有建成（例如取不到 WASM），
 * 以后每次打开都会报 `No more file handles available in the pool`。
 */
class DatabaseFiles extends OpfsAhpFS {
  override async init(...args: Parameters<OpfsAhpFS['init']>): ReturnType<OpfsAhpFS['init']> {
    const result = await super.init(...args);
    if (!Object.hasOwn(this.state.root.children, 'PG_VERSION')) await this.maintainPool(this.initialPoolSize);
    return result;
  }
}

/**
 * 顶替打不开的库，让每次调用都报出原因。
 *
 * PGlite 的 Worker 没有「打开失败」这一步：`init` 抛错时，经它读写的每个页面都一直等。所以照常交出一个对象，
 * 由 PGlite 把调用的错误送回发起调用的页面。要同步抛错：返回失败的 Promise 时，PGlite 取锁的调用没有回音。
 */
const unopened = (error: unknown): PGlite => {
  const refuse = (): never => {
    throw new Error(`PGlite could not open the database: ${String(error)}`, { cause: error });
  };
  return {
    debug: 0,
    waitReady: Promise.resolve(),
    onNotification: () => () => undefined,
    // 没有写入进来过，也就没有要落盘的。断开连接时会调用它，不能报错
    syncToFs: () => Promise.resolve(),
    execProtocolStream: refuse,
    _runExclusiveQuery: refuse,
    _runExclusiveTransaction: refuse
  } as unknown as PGlite;
};

/**
 * 等库打开；打不开时换成 {@link unopened}。
 *
 * WASM 取不到时 `waitReady` 没有结果：PGlite 没有接住那个错误，只能从 `unhandledrejection` 得知。
 */
const opened = async (pglite: PGlite): Promise<PGlite> => {
  let onRejection!: (event: PromiseRejectionEvent) => void;
  const failed = new Promise<never>((_, reject) => (onRejection = event => reject(event.reason)));
  addEventListener('unhandledrejection', onRejection);
  try {
    await Promise.race([pglite.waitReady, failed]);
    return pglite;
  } catch (error) {
    return unopened(error);
  } finally {
    removeEventListener('unhandledrejection', onRejection);
  }
};

void worker({
  init: async options => {
    // 适配器负责的服务端扩展以标记字段带过来（主线程侧装不上），这里装进 worker 内的 PGlite
    const { [PGLITE_WORKER_BTREE_GIST_OPTION]: btreeGist, ...pgliteOptions } = options as PGliteOptions & {
      dataDir: string;
      [PGLITE_WORKER_BTREE_GIST_OPTION]?: boolean;
    };
    return opened(
      new PGlite({
        ...pgliteOptions,
        fs: new DatabaseFiles(pgliteOptions.dataDir.slice(OPFS_PREFIX.length)),
        extensions: { ...pgliteOptions.extensions, ...pgliteServerExtensions({ btreeGist: btreeGist === true }) }
      })
    );
  }
});
