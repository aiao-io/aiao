import { AiaoRx, getEntityMetadata, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite, SqliteOptions } from '@aiao/rx-adapter-sqlite-wasm';
import { getDevToolsConnector } from '@aiao/rx-devtools';
import { i18nEntities } from '@aiao/rx-i18n';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import { aiaoRxPluginWorkspace } from '@aiao/rx-plugin-workspace';
import { getE2eDbName, installSearchDemoTestApi, SEARCH_PARITY_ARTICLES, SEARCH_PARITY_COMMENTS } from '@aiao/rx-test';
import { EncryptedUser } from '@aiao/rx-test/encrypted';
import { Article, Comment, ENTITIES } from '@aiao/rx-test/entities';
import { ENTITIES as shop_entities } from '@aiao/rx-test/shop';
import { checkOPFSAvailable } from '@aiao/utils';
import { connectLocalAdapter } from './db-connection';

let rx: AiaoRx | null | undefined;
const DEFAULT_DB_NAME = 'aiao';
const SEARCH_PLUGIN_CONFIG = { debounce: 300, pageSize: 20, snippetLength: 64 } as const;

/** e2e 需要「未启用 + 有内容」的手动启用路径时，用这个 localStorage 键跳过启动时的自动启用。 */
const WORKING_TREE_AUTO_ENABLE_SKIP_KEY = 'rx-e2e-skip-working-tree-auto-enable';

async function seedSearchParityData(db: AiaoRx) {
  const articleRepo = db.entityManager.getRepository(Article);
  const commentRepo = db.entityManager.getRepository(Comment);
  for (const articleData of SEARCH_PARITY_ARTICLES) {
    await articleRepo.create(Object.assign(new Article(), articleData));
  }
  for (const commentData of SEARCH_PARITY_COMMENTS) {
    await commentRepo.create(Object.assign(new Comment(), commentData));
  }
}

export default () => {
  if (rx) return rx;
  const dbName = getE2eDbName(DEFAULT_DB_NAME);
  rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities: [...ENTITIES, ...shop_entities, EncryptedUser, ...i18nEntities()],
    sync: {
      local: {
        adapter: 'sqlite-wasm'
      },
      type: SyncType.None
    }
  });
  rx.use(aiaoRxPluginGraph)
    .use(aiaoRxPluginHistory)
    .use(aiaoRxPluginStorage)
    .use(aiaoRxPluginTree)
    .use(aiaoRxPluginWorkspace)
    // 只装不手动启用：`workingTree.enable()` 是数据库级的一次性开关（v1 无 `disable()`），
    // 按在这里等于替所有 demo 页做了这个决定。空库由启动时的 `enableIfEmpty()` 自动启用
    // （见 `rx.init()` 之后那一行）；有内容的库保持未启用，启用走 /working-tree 面板的显式点击。
    .use(aiaoRxPluginWorkingTree)
    .adapter('sqlite-wasm', async db => {
      let options: SqliteOptions;
      const available = await checkOPFSAvailable();
      if (available) {
        options = {
          vfs: 'opfs',
          worker: true,
          workerInstance: new Worker(new URL('./sqlite-wasm.worker', import.meta.url), {
            type: 'module',
            name: `rx-sqlite-wasm-worker-${dbName}`
          })
        };
      } else {
        options = {
          vfs: 'idb',
          sharedWorker: true,
          sharedWorkerInstance: new SharedWorker(new URL('./sqlite-wasm-shared.worker', import.meta.url), {
            type: 'module',
            // P2-7：名字必须带上 dbName。SharedWorker 的**去重键就是这个 name**——
            // 固定字符串会让并行 E2E（各自 `getE2eDbName()` 拿到不同库名）共用同一个
            // SharedWorker 实例，测试之间互相看到对方的连接与变更。
            name: `rx-sqlite-wasm-shared-worker-${dbName}`
          })
        };
      }
      return new AiaoRxAdapterSqlite(db, options);
    });

  rx.use(aiaoRxPluginSearch, SEARCH_PLUGIN_CONFIG);

  rx.init();
  // 启动时就连一次：连不上的原因经 connectLocalAdapter 登记、由应用壳显示，这里只防未处理的拒绝。
  void connectLocalAdapter(rx).catch(() => undefined);
  // 空库在应用启动时自动初始化工作树；已有内容的库保持未启用，由 /working-tree 面板显式点击。
  // `enableIfEmpty()` 自会解析 localAdapter$（连接就绪后生效），这里 fire-and-forget 即可。
  if (typeof window !== 'undefined' && window.localStorage.getItem(WORKING_TREE_AUTO_ENABLE_SKIP_KEY) === null) {
    void rx.workingTree.enableIfEmpty().catch(() => undefined);
  }
  installSearchDemoTestApi(rx, { Article, Comment, seedData: seedSearchParityData });

  const devtools = getDevToolsConnector();
  devtools.init(rx, getEntityMetadata);

  return rx;
};
