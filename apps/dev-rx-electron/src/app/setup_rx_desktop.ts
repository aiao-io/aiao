import { AiaoRx, getEntityMetadata, SyncType } from '@aiao/rx';
import { AiaoRxAdapterElectron, ELECTRON_ADAPTER_NAME } from '@aiao/rx-adapter-electron';
import type { DesktopHostTransport } from '@aiao/rx-adapter-sqlite-core/desktop-host';
import type { DevToolsCapability, DevToolsMutationPolicy } from '@aiao/rx-devtools';
import {
  createDevToolsDesktopSettingsProvider,
  createDevToolsNativeSnapshotSource,
  createSystemClock,
  DEVTOOLS_MAX_TRANSFER_BYTES_LIMIT,
  getDevToolsConnector,
  type DevToolsSnapshotSource
} from '@aiao/rx-devtools';
import { aiaoRxPluginGraph } from '@aiao/rx-plugin-graph';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginStorage } from '@aiao/rx-plugin-storage';
import { createDesktopStorageFilesystem } from '@aiao/rx-plugin-storage/desktop';
import { createDevToolsDesktopFilesystem } from '@aiao/rx-plugin-storage/devtools-desktop';
import {
  createDevToolsStorageSnapshotPorts,
  type DevToolsStorageSnapshotPorts
} from '@aiao/rx-plugin-storage/devtools-desktop-snapshot';
import { aiaoRxPluginTree } from '@aiao/rx-plugin-tree';
import { FileLarge, FileNode, MenuLarge, MenuSimple, Task, Todo } from '@aiao/rx-test/entities';
import type { BackupProbeArchiveOps } from './backup-probe';
import { DESKTOP_DEMO_DB_NAME } from './db-names';
import { DesktopLaunch } from './desktop-launch.entity';

/**
 * 挂载键，与 `src-electron/ipc-contract.ts` 的 `DEVTOOLS_RUNTIME_CONFIG_KEY` 逐字一致。
 *
 * @remarks
 * 渲染进程与主进程分属两个 tsconfig，这里只能写字面量；由
 * `src-electron/devtools-extension.spec.ts` 的一条用例把三处钉在一起。
 */
const DEVTOOLS_RUNTIME_CONFIG_KEY = '__aiaoRxDevToolsConfig__';

/**
 * 读取本次运行的 DevTools 授权配置。
 *
 * @returns 主进程带进来的档位与写入开关；没有（production、或没开开发态 DevTools）时为空对象。
 *
 * @remarks
 * 返回空对象而不是一份默认值，是为了让调用点能用展开语法把「没有配置」表达成
 * **完全不传这两个键**，交给库自己的默认值——而不是在这里复制一份可能与库不同步的默认档。
 */
function devToolsRuntimeConfig(): { capabilities?: DevToolsCapability; mutationPolicy?: DevToolsMutationPolicy } {
  const config = (globalThis as Record<string, unknown>)[DEVTOOLS_RUNTIME_CONFIG_KEY] as
    { capability: DevToolsCapability; mutationPolicy: DevToolsMutationPolicy } | undefined;
  return config === undefined ? {} : { capabilities: config.capability, mutationPolicy: config.mutationPolicy };
}

/**
 * 文件内容在存储根下的子目录名（US-504）。
 *
 * @remarks
 * 物理位置是 `userData/rx-files/<此值>/`：外层由主进程的 `DESKTOP_STORAGE_DIRECTORY`
 * 决定，内层由 storage 插件的 `rootDir` 决定。显式写出而不吃插件默认值 ——
 * e2e 要按这个路径去磁盘上核对字节，默认值一旦变动，那边只会看到「文件不见了」。
 *
 * 与 Tauri demo 的同名常量取值一致：两个 demo 的磁盘布局对得上，差别才真的只剩宿主。
 */
export const DESKTOP_STORAGE_ROOT_DIR = 'files';

/** {@link createDesktopDevToolsProviders} 的入参。 */
export interface DesktopDevToolsProvidersOptions {
  /**
   * 取文件存储服务；**延迟调用**。
   *
   * @remarks
   * 传函数而不是实例：`rx.storage` 要等 `connect()` 才挂上，而 connector 在 `init()` 时
   * 就已经装配好了。这里先读一次存起来的话，快照拿到的是一个还没连上的 storage。
   */
  readonly getStorage: () => DevToolsStorageSnapshotPorts['storage'];
  /**
   * 与 host 通信的传输层；**只用于测试**。
   *
   * @remarks
   * 与 Tauri 那边相反：Electron 的生产路径必须走 preload 暴露的那一个桥接对象（省略即是），
   * 显式传入等于让 renderer 自带一条不受 `contextBridge` 约束的通道。
   */
  readonly transport?: DesktopHostTransport;
}

/**
 * 装配 Electron 桌面端的 DevTools provider 端口（US-904 阶段 D）。
 *
 * @param options - 延迟取 storage 的入口，以及测试用的 transport
 * @returns 可直接交给 `getDevToolsConnector({ providers })` 的端口集
 *
 * @remarks
 * 与 Tauri 侧（`apps/dev-rx-tauri/src/app/setup_rx_desktop.ts`）同构：`files` 走 US-504
 * 的桌面 host（`kind: 'native-files'`），`settings` 是 `sqlite` 语义，三个领域的 descriptor
 * 都显示 `runtime: 'electron'`。文件系统与 storage 插件共用同一个 `rootDir`，看到的才是同一批文件。
 *
 * **`pagehide → dispose()` 两端都要接**（US-908 AC#2）。主窗口**刷新**既不触发 Rust 的
 * `WindowEvent::Destroyed`，也不触发 Electron 的 `webContents` `'destroyed'` —— 后者只在窗口
 * 真的销毁时来，而刷新用的是同一个 `WebContents`。于是 `main.ts` 挂在那上面的 `releaseTarget`
 * 一次都不会跑，每刷一次泄一条 host 文件会话：连同它的挂起写入与它持有的路径锁，
 * 而一把没放掉的独占锁会让后来者的 `lockAcquire` 永远等下去。`dispose()` 幂等。
 *
 * 单独导出是为了可测：装配点在 `default` 里要先建一个真 AiaoRx 才够得着，而这里要验的
 * 「刷新时释放会话」与 AiaoRx 无关。
 */
export const createDesktopDevToolsProviders = (options: DesktopDevToolsProvidersOptions) => {
  const filesystem = createDevToolsDesktopFilesystem({
    // 与 storage 插件同一个常量：两边看到的必须是同一批文件，而不是同名的两个目录。
    rootDir: DESKTOP_STORAGE_ROOT_DIR,
    ...(options.transport === undefined ? {} : { transport: options.transport })
  });

  // AC#48：诊断快照物化来源。`rx.storage`（`AiaoRxFileStorage`）要等 `connect()` 才挂上，
  // 而 connector 在 `init()` 时就已经装配——所以来源**延迟到 capture 那一刻**才读 storage，
  // 并复用它自己的 `runExclusive`（storage 全局独占锁）+ `listAllMetas` + `changeEpoch`，
  // 保证 metadata 与已提交文件两半落在同一个时点。
  const snapshot: DevToolsSnapshotSource = {
    capture: signal =>
      createDevToolsNativeSnapshotSource(
        createDevToolsStorageSnapshotPorts({ storage: options.getStorage(), filesystem })
      ).capture(signal)
  };

  globalThis.addEventListener('pagehide', () => filesystem.dispose(), { once: true });

  return {
    nativeFiles: {
      filesystem,
      maxTransferBytes: DEVTOOLS_MAX_TRANSFER_BYTES_LIMIT,
      snapshot: { clock: createSystemClock(), source: snapshot }
    },
    settings: createDevToolsDesktopSettingsProvider('electron'),
    runtime: 'electron' as const
  };
};

/** 已注册的 Electron SQLite 适配器；备份时是已连接的那个，恢复时是尚未连接的那个。 */
const electronAdapterOf = async (rx: AiaoRx): Promise<AiaoRxAdapterElectron> =>
  (await rx.getAdapter(ELECTRON_ADAPTER_NAME)) as unknown as AiaoRxAdapterElectron;

/**
 * 本后端的备份与恢复（US-217 AC#18：打包 smoke 的探针经它走真实的 host 快照与流传输）。
 *
 * @remarks
 * 两个方向都落在适配器上：备份读已连接实例的一致快照，恢复要求实例已注册、尚未连接——
 * 探针在 `restore` 模式下正是把连接压到恢复成功之后。
 */
export const archiveOps: BackupProbeArchiveOps = {
  backup: async (rx, sink) => (await electronAdapterOf(rx)).backup(sink),
  restore: async (rx, source) => (await electronAdapterOf(rx)).restore(source)
};

/**
 * 构建本 app 的 AiaoRx 单例（主进程持有的应用作用域 SQLite 文件，无远端同步）。
 *
 * @returns 已 `init()` 但**尚未 `connect()`** 的 AiaoRx 实例；连接由 `LocalDatabaseService` 负责
 *
 * @remarks
 * US-207：与 `setup_rx_wa-sqlite.ts` 同构 —— 相同实体集、同样纯本地。数据落在
 * `userData/rx-data/desktop_demo@0_1.sqlite3`，一个可备份、可迁移的真实文件（AC#1）；
 * wa-sqlite 那份落在渲染进程的 OPFS/IDB 里。
 *
 * 选路由 `setup_rx.ts` 的候选表 + `local-backend.ts` 的 `selectLocalBackend` 负责，
 * 本模块只在 preload 注入过桥接的窗口里被 `import()`。
 *
 * **本模块不调用 `inject()`。** 它经由动态 `import()` 加载（US-207 E11），调用点已经在
 * 至少一个 `await` 之后 —— 注入上下文那时已经离开，`inject()` 会以 NG0203 失败。
 * 浏览器运行时这道闸因此上移到 `app.config.ts` 的 `provideAiaoRx` 工厂里，在 `await` 之前执行。
 *
 * 模块级单例也一并去掉了：唯一的调用点是 `setup_rx.ts` 的 `localDatabase()`，
 * 那里已经把建库 Promise 记住了。两层缓存等于两个「哪个才是本 app 的实例」的答案。
 */
export default () => {
  const rx = new AiaoRx({
    dbName: DESKTOP_DEMO_DB_NAME,
    context: { userId: 'userId' },
    // `DesktopLaunch` 两个后端都要注册：AC#1 的判据是跨进程累计计数，而计数只有在
    // 表存在时才写得进去。浏览器预览那份也留着，否则同一份代码在两条路径上行为不同。
    entities: [Todo, Task, MenuLarge, MenuSimple, FileNode, FileLarge, DesktopLaunch],
    sync: {
      local: {
        adapter: ELECTRON_ADAPTER_NAME
      },
      type: SyncType.None
    }
  });

  // US-504：文件内容也交给主进程写成原生文件。`use()` 必须排在 `init()` 之前 ——
  // 插件的 install() 是往 `config.entities` 里追加 StorageFileMeta，init() 之后再追加，
  // 建表那一步早已跑完，metadata 表不会存在。
  //
  // US-207 E10：storage 后端**不自己探测运行时**，跟着同一次判定走 —— 它在这里出现，
  // 只因为这个模块本身就是「桌面候选被选中」的产物。插件那边还有一道
  // `adapter_mismatch` 兜底（见 `createDesktopStorageFilesystem` 的 TSDoc）：
  // `sync.local.adapter` 不是桌面适配器时直接拒绝启用，而不是降级回 OPFS。
  // 那条错误码沿用现成的，不新造。
  //
  // 不传 transport：桌面后端与适配器共用 preload 暴露的那一条通道，不新增 preload 方法。
  rx.use(aiaoRxPluginGraph)
    .use(aiaoRxPluginHistory)
    .use(aiaoRxPluginTree)
    .use(aiaoRxPluginStorage, {
      rootDir: DESKTOP_STORAGE_ROOT_DIR,
      filesystem: createDesktopStorageFilesystem()
    })
    // 同样不传 transport：适配器自己去全局键上找 preload 暴露的桥接，
    // 渲染进程因此拿不到、也不需要知道库文件的物理路径（AC#3）。
    .adapter(ELECTRON_ADAPTER_NAME, async db => new AiaoRxAdapterElectron(db));

  rx.init();

  const devtools = getDevToolsConnector({
    // 本次运行的授权配置由主进程经启动参数带进来（见 `ipc-contract.ts` 的
    // `DevToolsRuntimeConfig`）。**不给默认值兜底**：没有这份配置就整段展开为空，
    // 由 `@aiao/rx-devtools` 的库默认档接管。编一份「看起来是配置的默认值」出来，
    // 意味着漏配的那次运行拿到的是某个人当初觉得合理的权限，而不是本次运行想要的权限。
    ...devToolsRuntimeConfig(),
    // US-904 阶段 D：把页内 connector 接到原生后端。`files` 走桌面 host（native-files），
    // `settings` 是 Electron `sqlite` 语义，`database` 的 descriptor 显示为 `electron`。
    providers: createDesktopDevToolsProviders({ getStorage: () => rx.storage })
  });
  devtools.init(rx, getEntityMetadata);

  return rx;
};
