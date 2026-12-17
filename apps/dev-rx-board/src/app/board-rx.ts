import { AiaoRx, getEntityMetadata, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { getDevToolsConnector } from '@aiao/rx-devtools';
import { Board, BoardLabel, Column, Task, TaskLabel } from '@aiao/rx-plugin-board';
import { BOARD_PLUGINS } from './board-plugins';

let connectedDevToolsDb: AiaoRx | null = null;

/** 把 DevTools 连接器切到当前活动看板；备份与清理临时库不经过这里。 */
export const connectBoardDevTools = (db: AiaoRx): void => {
  if (connectedDevToolsDb === db) return;
  const connector = getDevToolsConnector();
  if (connectedDevToolsDb !== null) connector.disconnect();
  connector.init(db, getEntityMetadata);
  connectedDevToolsDb = db;
};

/**
 * 看板实例工厂（US-537 首轮支持组合）：sqlite-wasm 主线程 `vfs: 'idb'`，库名由外壳分配；
 * 归档只恢复到同 adapter、未连接的新库名，恢复编排在 `BoardShellController`。
 */
export const createBoardAiaoRx = (dbName: string): AiaoRx => {
  const db = new AiaoRx({
    dbName,
    entities: [Board, Column, Task, BoardLabel, TaskLabel],
    sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
  });
  for (const plugin of BOARD_PLUGINS) db.use(plugin);
  db.adapter(
    'sqlite-wasm',
    () => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl: `${document.baseURI}sqlite-wasm/wa-sqlite-async.wasm` })
  );
  return db;
};
