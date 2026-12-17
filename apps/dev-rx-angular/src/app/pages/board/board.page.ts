import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { Board, BoardLabel, Column, Task, TaskLabel, type BoardShellOptions } from '@aiao/rx-plugin-board';
import { BoardShellComponent } from '@aiao/rx-plugin-board-angular';
import { seedReleaseBoardDataset } from '@aiao/rx-plugin-board/testing';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { APP_BASE_HREF } from '@angular/common';
import { Component, inject } from '@angular/core';

import { getSqliteWasmUrl } from '../../rx/demo-rx-config';

/**
 * 看板页（US-539 宿主半边）：`<board-shell>` 负责启动选择、备份恢复与跨页恢复门禁（US-537）。
 * 每个看板库是独立 AiaoRx 实例——sqlite-wasm 主线程 `vfs: 'idb'`、库名由外壳分配、看板实体在 `board` 命名空间，
 * 启动选择前不连接，不复用宿主的 `provideAiaoRx`。宿主的 OPFS 专用 Worker / IDB SharedWorker 主实例与看板不相交
 * （备份返回 `unsupported_combination`，US-537 首轮支持组合是主线程 idb）。
 */
@Component({
  standalone: true,
  imports: [BoardShellComponent],
  template: `<board-shell [options]="options" />`
})
export default class BoardPage {
  private readonly baseHref = inject(APP_BASE_HREF);

  protected readonly options: BoardShellOptions = {
    createAiaoRx: dbName => {
      const db = new AiaoRx({
        dbName,
        entities: [Board, Column, Task, BoardLabel, TaskLabel],
        sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
      });
      // 搜索插件自阶段 A 起安装并维护索引（schema 一次到位，US-538）
      db.use(aiaoRxPluginHistory);
      db.use(aiaoRxPluginSearch);
      db.adapter(
        'sqlite-wasm',
        () => new AiaoRxAdapterSqlite(db, { vfs: 'idb', wasmUrl: getSqliteWasmUrl(this.baseHref, 'idb') })
      );
      return db;
    },
    adapterName: 'sqlite-wasm',
    seed: seedReleaseBoardDataset
  };
}
