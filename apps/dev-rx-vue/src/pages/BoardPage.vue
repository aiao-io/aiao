<script setup lang="ts">
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';
import { Board, BoardLabel, Column, Task, TaskLabel, type BoardShellOptions } from '@aiao/rx-plugin-board';
import { seedReleaseBoardDataset } from '@aiao/rx-plugin-board/testing';
import { BoardShell } from '@aiao/rx-plugin-board-vue';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';

/**
 * 看板页（US-539 宿主半边）：`BoardShell` 负责启动选择、备份恢复与跨页恢复门禁（US-537）。
 * 每个看板库是独立 AiaoRx 实例——sqlite-wasm 主线程 `vfs: 'idb'`、库名由外壳分配、看板实体在 `board` 命名空间，
 * 启动选择前不连接，不复用宿主的 provideAiaoRx。
 */
const shellOptions: BoardShellOptions = {
  createAiaoRx: dbName => {
    const db = new AiaoRx({
      dbName,
      entities: [Board, Column, Task, BoardLabel, TaskLabel],
      sync: { local: { adapter: 'sqlite-wasm' }, type: SyncType.None }
    });
    // 搜索插件自阶段 A 起安装并维护索引（schema 一次到位，US-538）
    db.use(aiaoRxPluginHistory);
    db.use(aiaoRxPluginSearch);
    db.adapter('sqlite-wasm', () => new AiaoRxAdapterSqlite(db, { vfs: 'idb' }));
    return db;
  },
  adapterName: 'sqlite-wasm',
  seed: seedReleaseBoardDataset
};
</script>

<template>
  <BoardShell :options="shellOptions" />
</template>
