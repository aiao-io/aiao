import { AiaoRx, getEntityMetadata, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite, WaSqliteOptions } from '@aiao/rx-adapter-wa-sqlite';
import { getDevToolsConnector } from '@aiao/rx-devtools';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { SqliteGraphRepository } from '@aiao/rx-plugin-graph/sqlite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { aiaoRxPluginWorkspace } from '@aiao/rx-plugin-workspace';
import { EncryptedUser } from '@aiao/rx-test/encrypted';
import { ENTITIES } from '@aiao/rx-test/entities';
import { ENTITIES as shop_entities } from '@aiao/rx-test/shop';
import { checkOPFSAvailable } from '@aiao/utils';
import { APP_BASE_HREF, isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { GRAPH_REPOSITORY_NAME, withSqliteRepository } from './sqlite-repositories';

let rx: AiaoRx | null | undefined;

export function withSqliteGraphRepositories(options: WaSqliteOptions): WaSqliteOptions {
  return withSqliteRepository(options, GRAPH_REPOSITORY_NAME, SqliteGraphRepository);
}

export default () => {
  const isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  if (!isBrowser) throw new Error('AiaoRX setup requires a browser platform');

  // 使用 PlatformLocation.getBaseHrefFromDOM() 获取 base href
  // 这是 Angular 官方推荐的方式，直接从 DOM 读取 <base href>
  const baseHref = inject(APP_BASE_HREF);

  if (rx) return rx;
  rx = new AiaoRx({
    dbName: 'test_10',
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
          wasmPath: `${baseHref}wa-sqlite/wa-sqlite.wasm`
        };
      } else {
        options = {
          vfs: 'IDBBatchAtomicVFS',
          sharedWorker: true,
          sharedWorkerInstance: new SharedWorker(new URL('./wa-sqlite-shared.worker', import.meta.url), {
            type: 'module',
            name: 'rx-wa-sqlite-shared-worker'
          }),
          workerOwnership: 'client',
          wasmPath: `${baseHref}wa-sqlite/wa-sqlite-async.wasm`
        };
      }
      return new AiaoRxAdapterWaSqlite(db, withSqliteGraphRepositories(options));
    });

  // rx.adapter('pglite', async db => {
  //   const wasmResponse = await fetch('./pglite/pglite.wasm', { cache: 'no-store' });
  //   const wasmArrayBuffer = await wasmResponse.arrayBuffer();
  //   const fsResponse = await fetch('./pglite/pglite.data', { cache: 'no-store' });
  //   const fsBlob = await fsResponse.blob();
  //   return new AiaoRxAdapterPGlite(db, {
  //     wasmModule: wasmArrayBuffer,
  //     fsBundle: fsBlob
  //   });
  // });

  rx.init();

  const devtools = getDevToolsConnector();
  devtools.init(rx, getEntityMetadata);

  return rx;
};
