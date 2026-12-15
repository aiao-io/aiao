import { AiaoRx, getEntityMetadata, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite, WaSqliteOptions } from '@aiao/rx-adapter-wa-sqlite';
import { getDevToolsConnector } from '@aiao/rx-devtools';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { aiaoRxPluginWorkspace } from '@aiao/rx-plugin-workspace';
import { getE2eDbName } from '@aiao/rx-test';
import { EncryptedUser } from '@aiao/rx-test/encrypted';
import { ENTITIES } from '@aiao/rx-test/entities';
import { ENTITIES as shop_entities } from '@aiao/rx-test/shop';
import { checkOPFSAvailable } from '@aiao/utils';
import waSqliteAsync from 'wa-sqlite/dist/wa-sqlite-async.wasm?url';
import waSqlite from 'wa-sqlite/dist/wa-sqlite.wasm?url';

let rx: AiaoRx | null | undefined;
const DEFAULT_DB_NAME = 'test_6';

export default () => {
  if (rx) return rx;
  const dbName = getE2eDbName(DEFAULT_DB_NAME);
  rx = new AiaoRx({
    dbName,
    context: { userId: 'userId' },
    entities: [...ENTITIES, ...shop_entities, EncryptedUser],
    sync: {
      local: {
        adapter: 'wa-sqlite'
      },
      type: SyncType.None
    }
  });
  rx.use(aiaoRxPluginGraph)
    .use(aiaoRxPluginHistory)
    .use(aiaoRxPluginStorage)
    .use(aiaoRxPluginTree)
    .use(aiaoRxPluginWorkspace)
    .adapter('wa-sqlite', async db => {
      let options: WaSqliteOptions;
      const available = await checkOPFSAvailable();
      if (available) {
        options = {
          vfs: 'OPFSCoopSyncVFS',
          // OPFSCoopSyncVFS 同时支持 sync 与 async，适配器无从猜测；wasmPath 指向的是
          // 同步产物 wa-sqlite.wasm，必须显式声明 sync 模式，否则会加载 asyncify glue 配同步 wasm。
          async: false,
          worker: true,
          workerInstance: new Worker(new URL('./wa-sqlite.worker', import.meta.url), {
            type: 'module',
            name: 'rx-wa-sqlite-worker'
          }),
          workerOwnership: 'client',
          wasmPath: waSqlite
        };
      } else {
        options = {
          vfs: 'IDBBatchAtomicVFS',
          sharedWorker: true,
          sharedWorkerInstance: new SharedWorker(new URL('./wa-sqlite-shared.worker', import.meta.url), {
            type: 'module',
            name: `rx-wa-sqlite-shared-worker-${dbName}`
          }),
          workerOwnership: 'client',
          wasmPath: waSqliteAsync
        };
      }
      return new AiaoRxAdapterWaSqlite(db, options);
    });

  rx.init();

  const devtools = getDevToolsConnector();
  devtools.init(rx, getEntityMetadata);

  return rx;
};
