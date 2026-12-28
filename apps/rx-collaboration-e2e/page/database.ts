import { AiaoRx } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { teamDatabaseOptions, type TeamDatabaseFactory } from '@aiao/rx-collaboration';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { assetEntities } from '../../../packages/rx-collaboration/src/client/team-entities.testing.js';

/** 页内托管的 sqlite-wasm（异步构建，IndexedDB 文件系统要用它），由 `scripts/build-pages.mjs` 放进产物。 */
const wasmUrl = '/wa-sqlite-async.wasm';

/** 工作台副本的工厂：约定见协作包的 `TeamDatabaseFactory`，实体是协作包测试用的资产样例。 */
export const createTeamDatabase: TeamDatabaseFactory = (scope, identity, options) => {
  const database = new AiaoRx(
    teamDatabaseOptions('collaboration-e2e', scope, identity, assetEntities, 'sqlite-wasm', options)
  );
  database.use(aiaoRxPluginHistory);
  if (options?.search !== false) database.use(aiaoRxPluginSearch, { debounce: 300, pageSize: 20, snippetLength: 64 });
  return database.adapter('sqlite-wasm', async db => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl }));
};
