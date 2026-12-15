import { AiaoRx, getEntityMetadata, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite, type SqliteOptions } from '@aiao/rx-adapter-sqlite';
import { getDevToolsConnector } from '@aiao/rx-devtools';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { aiaoRxPluginWorkspace } from '@aiao/rx-plugin-workspace';
import { ENTITIES } from '@aiao/rx-test/entities';
import { ENTITIES as shop_entities } from '@aiao/rx-test/shop';
import { checkOPFSAvailable } from '@aiao/utils';
import { APP_BASE_HREF, isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';

let rx: AiaoRx | null | undefined;

export default () => {
  const isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  if (!isBrowser) throw new Error('AiaoRX setup requires a browser platform');

  const baseHref = inject(APP_BASE_HREF);

  if (rx) return rx;
  rx = new AiaoRx({
    dbName: 'test_sqlite_10',
    context: { userId: 'userId' },
    entities: [...ENTITIES, ...shop_entities],
    sync: {
      local: {
        adapter: 'sqlite'
      },
      type: SyncType.None
    }
  });
  rx.use(aiaoRxPluginGraph)
    .use(aiaoRxPluginHistory)
    .use(aiaoRxPluginStorage)
    .use(aiaoRxPluginTree)
    .use(aiaoRxPluginWorkspace)
    .adapter('sqlite', async db => {
      let options: SqliteOptions = {
        wasmPath: `${baseHref}official-sqlite-wasm/sqlite3.wasm`,
        opfsProxyPath: `${baseHref}official-sqlite-wasm/sqlite3-opfs-async-proxy.js`
      };

      if (await checkOPFSAvailable()) {
        options = {
          ...options,
          opfs: true,
          worker: true,
          workerInstance: new Worker(new URL('./sqlite.worker', import.meta.url), {
            type: 'module',
            name: 'rx-sqlite-worker'
          })
        };
      }

      return new AiaoRxAdapterSqlite(db, options);
    });

  rx.init();

  const devtools = getDevToolsConnector();
  devtools.init(rx, getEntityMetadata);

  return rx;
};
