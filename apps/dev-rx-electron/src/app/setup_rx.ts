import type { AiaoRx } from '@aiao/rx';
import { DESKTOP_DEMO_DB_NAME, DESKTOP_PGLITE_DB_NAME, WEB_PREVIEW_DB_NAME } from './db-names';
import { selectLocalBackend, type LocalBackendCandidate } from './local-backend';
import { isDesktopHostRuntime } from './services/desktop-environment';

/** wa-sqlite 适配器在 `AiaoRxAdapters` 注册表中的名字。 */
export const WA_SQLITE_ADAPTER_NAME = 'wa-sqlite';

/**
 * Electron 适配器在 `AiaoRxAdapters` 注册表中的名字。
 *
 * @remarks
 * 这里刻意**抄一份字面量**，而不是 `import` 适配器包里的同名常量。本模块在主 chunk 里
 * （候选表要在建库之前就能报出后端身份），而那句 import 会把适配器包的 barrel 一起拽进来 ——
 * barrel 转出的 `DesktopSqliteClient` 于是跟着进了 `main.js`，正是 US-207 E11 与
 * US-505 AC#10 要挡的「桌面传输客户端代码进浏览器 bundle」。上面 `WA_SQLITE_ADAPTER_NAME`
 * 一直是字面量，同样是这个原因；两条候选现在口径一致。
 *
 * 抄字面量的代价由 `setup_rx.spec.ts` 兜住：那里 import 包里的常量并断言二者相等。
 * 单测走源码、不进产物，因此这个 import 不花 bundle 的钱，而包里改了名字会当场变红。
 */
export const ELECTRON_ADAPTER_NAME = 'sqlite-electron';

/**
 * PGlite 适配器在 `AiaoRxAdapters` 注册表中的名字（US-208）。
 *
 * @remarks
 * 与 {@link ELECTRON_ADAPTER_NAME} 同一条「抄字面量」纪律：不 `import` 适配器包，
 * 由 `setup_rx.spec.ts` 钉住它与包内 `ELECTRON_PGLITE_ADAPTER_NAME` 一致。
 */
export const ELECTRON_PGLITE_ADAPTER_NAME = 'pglite-electron';

/**
 * 本次运行是否显式请求 PGlite 桌面后端。
 *
 * @remarks
 * 判据是入口 URL 的 `?pglite=1`（由 main 侧读 `DEV_RX_PGLITE=1` 后追加）。用 URL 而不是
 * 直接读 `process.env`，是因为 `localBackends` 跑在渲染进程，`process.env` 不存在；而 `runtime`
 * 就是 `globalThis`，`location.search` 在 bootstrap 时已经可读。测试里传 mock `runtime` 不带
 * `location`，于是恒回 `false`、恒选 SQLite —— 这一层判定因此不破坏既有候选表用例。
 *
 * @param runtime - 与 `localBackends` 同一个入参。
 */
const wantsPgliteBackend = (runtime: unknown): boolean => {
  const search = (runtime as { location?: { search?: string } } | null | undefined)?.location?.search;
  return typeof search === 'string' && search.includes('pglite=1');
};

/**
 * 本 demo 的本地后端候选表（US-207 E8）。**顺序即优先级。**
 *
 * @param runtime - 探针要检测的对象，实际调用时传 `globalThis`
 * @returns 交给 {@link selectLocalBackend} 的候选表
 *
 * @remarks
 * 判定逻辑在同目录的 `local-backend.ts`，这里只剩「本应用有哪些候选」这份数据 ——
 * 装了包的用户照着抄的是这张表，不再是一段 `? :`。
 *
 * 桌面排在前面**不是风格问题**：Electron 窗口里 OPFS 一样可用，两条探针会同时为真，
 * 靠顺序才选得中桌面。
 *
 * `create` 走动态 `import()`（US-207 E11）：两个后端的实现因此各自成 chunk，
 * 只有被选中的那个会被下载、求值。库名走 `db-names.ts` 而不是从工厂模块里 import ——
 * 静态 import 常量会把整个模块拖回主 chunk，动态 import 也就白做了。
 *
 * `runtime` 作参数而不是直接读 `globalThis`，一是为了单测能同时跑到两条分支，
 * 二是因为桌面桥接由 preload 注入 —— 模块求值期读它等于赌两段脚本的先后顺序，
 * 所以调用点都在惰性工厂里。
 *
 * PGlite 与 SQLite 共用「桌面宿主可用」这一条探针（都走 preload 注入的同一条桥接），
 * 差别只在**工厂**与**身份**。所以 PGlite 不新增第三条候选，而是把桌面候选按
 * {@link wantsPgliteBackend} 换成 PGlite 身份 —— 候选表保持「一个桌面 + 一个 web」，
 * 不会改变 `selectLocalBackend` 的查重与优先级语义。
 */
export const localBackends = (runtime: unknown): readonly LocalBackendCandidate<Promise<AiaoRx>>[] => {
  const desktop: LocalBackendCandidate<Promise<AiaoRx>> =
    wantsPgliteBackend(runtime) ?
      {
        adapter: ELECTRON_PGLITE_ADAPTER_NAME,
        dbName: DESKTOP_PGLITE_DB_NAME,
        isAvailable: () => isDesktopHostRuntime(runtime),
        create: async () => (await import('./setup_rx_desktop_pglite')).default()
      }
    : {
        adapter: ELECTRON_ADAPTER_NAME,
        dbName: DESKTOP_DEMO_DB_NAME,
        isAvailable: () => isDesktopHostRuntime(runtime),
        create: async () => (await import('./setup_rx_desktop')).default()
      };

  return [
    desktop,
    {
      // 浏览器预览（`nx serve dev-rx-electron`）里 preload 没跑过，桌面桥接不存在，
      // 所以不能只留桌面一条路。这一条永远可用，因此它同时是「表里至少有一个可用候选」
      // 的保证 —— 换句话说本 demo 不会走到 `AiaoRxLocalBackendUnavailableError`。
      adapter: WA_SQLITE_ADAPTER_NAME,
      dbName: WEB_PREVIEW_DB_NAME,
      isAvailable: () => true,
      create: async () => (await import('./setup_rx_wa-sqlite')).default()
    }
  ];
};

let selected: LocalBackendCandidate<Promise<AiaoRx>> | undefined;

/**
 * 本次运行选中的本地后端。**判定只做一次**，之后所有调用方读到同一个结果。
 *
 * @param runtime - 探针要检测的对象，实际调用时传 `globalThis`
 * @returns 选中的候选（适配器名、库名、工厂）
 *
 * @remarks
 * US-207 E10 要的「storage 插件后端跟随同一次判定」落在这里：`provideAiaoRx` 的工厂、
 * 连接用的适配器名、卡片上显示的后端身份，读的都是这一个结果，而不是各自再探一次。
 * 探针虽是纯函数、重复调用同样安全，但「同一次判定」写成三处调用就只是碰巧一致而已。
 *
 * `runtime` 只在**第一次**调用时被读取 —— 一个应用实例只有一个运行时，
 * 换一个 runtime 再调用不会重新判定。测试要覆盖两条分支时请直接组合
 * {@link localBackends} 与 `selectLocalBackend`。
 */
export const resolveLocalBackend = (runtime: unknown): LocalBackendCandidate<Promise<AiaoRx>> =>
  (selected ??= selectLocalBackend(localBackends(runtime)));

let database: Promise<AiaoRx> | undefined;

/**
 * 本 app 唯一的 AiaoRx 实例（尚未 `connect()`）。
 *
 * @returns 建库 Promise；重复调用返回**同一个** Promise
 *
 * @remarks
 * 一个 handle 同时交给两个消费者：`provideAiaoRx()` 拿它填 `inject(AiaoRx)`，
 * `LocalDatabaseService.start()` 拿它做连接与启动计数。
 *
 * 必须是同一个 Promise 而不是两次调用：Angular 的 app initializer 是
 * `Promise.all` 并发跑的，`provideAiaoRx` 自带的那个还没 resolve 时
 * `inject(AiaoRx)` 会抛「尚未就绪」。让连接那一步 await 本函数，
 * 两个 initializer 就落在同一条依赖链上，不必猜谁先谁后。
 */
export const localDatabase = (): Promise<AiaoRx> => (database ??= resolveLocalBackend(globalThis).create());
