import { AiaoRx, SyncType } from '@aiao/rx';
import {
  AiaoRxAdapterElectronPGlite,
  ELECTRON_PGLITE_ADAPTER_NAME,
  restoreElectronPGliteDatabase,
  type ElectronPGliteOptions
} from '@aiao/rx-adapter-electron/pglite';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { FileLarge, FileNode, MenuLarge, MenuSimple, Task, Todo } from '@aiao/rx-test/entities';
import type { BackupProbeArchiveOps } from './backup-probe';
import { DESKTOP_PGLITE_DB_NAME } from './db-names';
import { DesktopLaunch } from './desktop-launch.entity';

/**
 * PGlite 数据目录名。
 *
 * @remarks
 * 物理位置是 `userData/rx-pglite/<此值>/`：外层由主进程的 `DESKTOP_PGLITE_DIRECTORY`
 * 决定，内层就是这个值。显式写出而不吃默认值 —— e2e 要按这个路径去磁盘上核对数据目录，
 * 默认值一旦变动，那边只会看到「目录不见了」。
 *
 * 与逻辑库名（{@link DESKTOP_PGLITE_DB_NAME}）**恒等**：PGlite 的数据目录名与逻辑库名是
 * 同一件事，拆成两个常量只会留下「这边改了那边没改」的漂移口。别名在这里只为保留
 * 「数据目录」这个语义名，供 {@link setup_rx_desktop} 与 e2e 按物理位置读。
 */
export const DESKTOP_PGLITE_DATA_DIRECTORY = DESKTOP_PGLITE_DB_NAME;

/**
 * 适配器选项：连接与恢复必须用同一份，否则恢复写进的数据目录不是之后连接打开的那个。
 */
const PGLITE_OPTIONS: ElectronPGliteOptions = { dataDirectoryName: DESKTOP_PGLITE_DATA_DIRECTORY };

/**
 * 本后端的备份与恢复（US-217 AC#18：打包 smoke 的探针经它走真实的 host 快照与流传输）。
 *
 * @remarks
 * 备份落在已连接的适配器上；恢复走 `restoreElectronPGliteDatabase`——PGlite 的恢复目标是一个数据目录，
 * 由 host 在其中重建集簇，不经过尚未连接的适配器实例。
 */
export const archiveOps: BackupProbeArchiveOps = {
  backup: async (rx, sink) =>
    ((await rx.getAdapter(ELECTRON_PGLITE_ADAPTER_NAME)) as unknown as AiaoRxAdapterElectronPGlite).backup(sink),
  restore: (rx, source) => restoreElectronPGliteDatabase(source, { rx, options: PGLITE_OPTIONS })
};

/**
 * 构建一个走主进程 PGlite 的 AiaoRx 单例（US-208）。
 *
 * @returns 已 `init()` 但**尚未 `connect()`** 的 AiaoRx 实例
 *
 * @remarks
 * 与 `setup_rx_desktop.ts` 同构，唯一的差别是本地适配器：那份把 SQL 交给主进程的
 * `node:sqlite`，这份交给活在 worker 线程里的 PGlite 单实例。渲染进程这边**没有**
 * PostgreSQL 运行时，只有一层协议代理（见 `@aiao/rx-adapter-electron/pglite` 的模块说明）。
 *
 * **本模块没有接进 `setup_rx.ts` 的候选表**，是有意的：候选表的顺序即优先级，往里加一个
 * 桌面候选就会悄悄改变 demo 到底写进哪一份物理存储 —— 而 SQLite 与 PGlite 是两棵互不相通
 * 的数据树，既有 e2e 到磁盘上核对字节的那些断言会当场失效，表征却是「数据没了」。
 * 它在这里的作用是**可运行的接线范例**：宿主应用照抄这一份，把 `ELECTRON_ADAPTER_NAME`
 * 换成 `ELECTRON_PGLITE_ADAPTER_NAME` 即可。
 *
 * 也没有 `aiaoRxPluginStorage`：文件存储那条线与本地 SQL 引擎正交，桌面文件后端已经在
 * SQLite 那份 demo 里验过，这里再挂一遍只会把两件事绑在一起。
 *
 * **本模块不调用 `inject()`**，理由与 `setup_rx_desktop.ts` 一致：它经由动态 `import()`
 * 加载，调用点已经在至少一个 `await` 之后，注入上下文那时已经离开。
 */
export default () => {
  const rx = new AiaoRx({
    dbName: DESKTOP_PGLITE_DATA_DIRECTORY,
    context: { userId: 'userId' },
    entities: [Todo, Task, MenuLarge, MenuSimple, FileNode, FileLarge, DesktopLaunch],
    sync: {
      local: {
        adapter: ELECTRON_PGLITE_ADAPTER_NAME
      },
      type: SyncType.None
    }
  });

  // 不传 transport：适配器自己去全局键上找 preload 暴露的桥接，渲染进程因此拿不到、
  // 也不需要知道数据目录的物理路径（AC#5）。
  rx.use(aiaoRxPluginGraph)
    .use(aiaoRxPluginHistory)
    .use(aiaoRxPluginTree)
    .adapter(ELECTRON_PGLITE_ADAPTER_NAME, async db => new AiaoRxAdapterElectronPGlite(db, PGLITE_OPTIONS));

  rx.init();
  return rx;
};
