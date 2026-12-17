import { provideAiaoRx } from '@aiao/rx-angular';
import { assertI18nRuntimeSmoke } from '@aiao/rx-i18n/testing';
import { APP_BASE_HREF, isPlatformBrowser, PlatformLocation, registerLocaleData } from '@angular/common';
import { provideHttpClient, withFetch, withInterceptorsFromDi } from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  LOCALE_ID,
  PLATFORM_ID,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection
} from '@angular/core';
import { provideClientHydration } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withViewTransitions } from '@angular/router';
import { provideLoadingBarInterceptor } from '@ngx-loading-bar/http-client';
import { provideLoadingBarRouter } from '@ngx-loading-bar/router';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { appRoutes } from './app.routes';
import { backupToArchive, restoreFromArchive, type BackupArchiveChannel } from './backup-probe';
import { mergeDevToolsProbeRounds, watchDevToolsHandshake, type DevToolsProbeResult } from './devtools-probe';
import { AiaoRxConnectionState } from './rx-connection-state';
import { startLocalDatabase } from './rx-initializer';
import { DesktopLaunchService } from './services/desktop-launch.service';
import {
  appendBackupArchiveChunk,
  probeImpostorWindow,
  readBackupArchiveChunk,
  readBackupProbeMode,
  readDevToolsProbeEnabled,
  readProbeBaseUrl,
  recycleDevToolsWindow,
  reportSelfCheck
} from './services/selfcheck-reporter';
import { isTauriRuntime } from './services/tauri-environment';
import { localDatabase, resolveLocalBackend } from './setup_rx';
import { probeStorage } from './storage-probe';
import { probeWebview, readWebviewGlobals, type WebviewFetchSurface, type WebviewProbeResult } from './webview-probe';

/** 按浏览器/系统语言挑 locale id。 */
const resolveLocaleId = (): string => (Intl.DateTimeFormat().resolvedOptions().locale.includes('zh') ? 'zh' : 'en-US');

/**
 * 组合 webview 能力探针：先问 Rust 侧要地址，再按地址决定跑不跑（US-505 AC#6）。
 *
 * @param storage - 已连接的文件存储
 * @returns 探针结果；正常启动（Rust 侧给的是 `None`）时为 `null`
 *
 * @remarks
 * DOM 事实在这里一次读齐再交给 `probeWebview`，那边因此不必碰 DOM，单测里也就不必去
 * 断言 happy-dom 自己的答案。
 */
const probeWebviewCapabilities = async (storage: WebviewFetchSurface): Promise<WebviewProbeResult | null> =>
  probeWebview({ globals: readWebviewGlobals(), storage, baseUrl: await readProbeBaseUrl(globalThis) });

/**
 * DevTools 帧观察者：**模块求值时就开始收帧**（US-905 阶段 1 AC#2）。
 *
 * @remarks
 * 订阅时机是承重的。调试窗口由 Rust 在 `setup()` 里与主窗口一起建，它的面板什么时候完成
 * 协商与主窗口建库多快无关——**实测**把订阅放在启动链末尾时，握手早已结束，而 Tauri 的事件
 * 不重放，报告里于是是一个空的 `panelFrameTypes`，与「调试窗口根本没建起来」同形。
 * 所以订阅在这里（最早处），等待放在启动链末尾的 `probeDevToolsWindow`。
 *
 * 事件订阅面在这里注入，`devtools-probe.ts` 因此不直接依赖 `@tauri-apps/api/event`，
 * 单测不必起一个真实 Tauri 运行时——与下面 webview 探针「DOM 事实一次读齐」同一手法。
 *
 * 非 Tauri 运行时（`nx serve` 的浏览器预览）不订阅：那里没有 `listen` 可调，也没有调试窗口。
 */
const devToolsWatcher =
  isTauriRuntime(globalThis) ?
    watchDevToolsHandshake({
      // 与两条 transport 同一个理由：全局 `listen` 的 target 是 `Any`，会无视定向过滤收到
      // **所有**帧（含主窗口自己发出的）。探针要观察的是「投递到 main 的帧」，
      // 所以必须绑到本窗口——否则它会把主窗口自己的出站帧也算成「调试窗口发来的」。
      // 泛型透传：帧通道的 payload 是 JSON 字符串，驱动汇报通道的是一个对象。
      // 在这里钉死成 `string` 的话，第二条通道的结论会被当成字符串塞进去。
      listen: <T>(event: string, handler: (message: { payload: T }) => void) =>
        getCurrentWebviewWindow().listen<T>(event, message => handler({ payload: message.payload }))
    })
  : null;

/**
 * 等 DevTools 握手结果：先问 Rust 侧开没开，再决定要不要等（US-905 阶段 1 AC#2）。
 *
 * @returns 探针结果；没开这条探针（正常启动与 release 产物）时为 `null`
 *
 * @remarks
 * 开关在 Rust 侧，理由见 `selfcheck.rs` 的 `DEVTOOLS_PROBE_ENV`：release 产物里没有调试窗口，
 * 默认开启只会让每次 smoke 白等一个预算。
 */
/**
 * 跨主窗口刷新携带前半程证据的键（US-905 阶段 1 AC#5）。
 *
 * @remarks
 * 报告只在**最后一次**加载时写出（`selfcheck.rs` 的 `reported` 只结算一次），而 AC#5 的
 * 判据横跨一次刷新。`sessionStorage` 随源存活、随刷新保留、随进程退出消失，正好是这段证据
 * 该有的寿命——用 `localStorage` 会把上一次运行的残留带进下一次。
 */
const PROBE_CARRY_KEY = 'rx-devtools-probe-carry';

/**
 * 等 DevTools 握手结果：先问 Rust 侧开没开，再决定要不要等（US-905 阶段 1 AC#2/#4/#5）。
 *
 * @returns 探针结果；没开这条探针（正常启动与 release 产物）时为 `null`
 *
 * @remarks
 * 一次运行覆盖四条判据，顺序是承重的：
 *
 * 1. **首次协商**（AC#2）——调试窗口起来之后的第一轮握手；
 * 2. **面板驱动跑完**（阶段 2 AC#9/#15）——驱动在调试窗口里经真实 wire 问一轮。它必须排在
 *    回收**之前**：驱动的观察只有第一遍有判别力（那时本进程还没碰过存储），回收会把第一遍
 *    杀在半路，报告里就只剩被第一遍改过的世界；
 * 3. **同 label 重开**（AC#4）——回收调试窗口，等第二轮；新一轮必须是**另一个** session；
 * 4. **主窗口刷新**（AC#5）——把前几轮的证据存进 `sessionStorage` 后 `location.reload()`，
 *    刷新之后再等一轮。connector 随页面重建，而调试窗口**一直活着**：这一轮握上手，
 *    才说明面板那侧也认得出「对端换了」。
 *
 * 刷新那一次**不上报**（返回一个永不 settle 的 promise）：报告只结算一次，上报了这一次
 * 就轮不到刷新后的那次。真的没刷成的话，60s 看门狗会给出一份 `timedOut`——
 * 比一个少了第三轮、看起来像「面板没重连」的 `ok` 诚实得多。
 */
const probeDevToolsWindow = async (): Promise<DevToolsProbeResult | null> => {
  if (devToolsWatcher === null) return null;
  if (!(await readDevToolsProbeEnabled(globalThis))) return null;

  const carried = sessionStorage.getItem(PROBE_CARRY_KEY);
  if (carried === null) {
    // 第一轮：调试窗口起来之后的首次协商。
    const first = await devToolsWatcher.waitForHandshake(undefined, 0);
    // 第一轮都没握上就整段跳过——那时回收只会把「本来就没握上」变成一次与它无关的命令失败。
    if (first > 0) {
      // 阶段 2 AC#15：**先等驱动跑完，再回收那扇窗**，顺序是承重的。
      //
      // 回收排在前面时（本轮实测），第一遍驱动会被销毁在半路——它跑到伪造 session 那条
      // 请求上还要等满 4s 超时，而回收紧跟着第一轮握手就到了。于是报告里留下的是**第二遍**
      // 的观察，而第二遍看到的世界已经被第一遍改过：全新的数据目录上 `keptDirSeen` 也是
      // `true`，跨重启比对因此完全没有判别力。
      //
      // 证据是第一跑的 `filesEntryCount: 2` + `keptDirSeen: true`：那正是「第一遍已经把
      // 目录建出来了」之后的世界，而不是一个刚建好的空存储根。
      await devToolsWatcher.waitForNative();
      // AC#4：同 label 关掉再建一次，等第二轮。重开的那扇窗**不带驱动**（见 `lib.rs` 的
      // `rx_devtools_recycle_window`）：它只需要加载面板、协商出一个新 session，
      // 而再跑一代驱动会在这之后把 e2e 要核对的目录删在半路。
      const nextHandshake = devToolsWatcher.waitForHandshake();
      await recycleDevToolsWindow(globalThis);
      await nextHandshake;
    }
    // AC#3：刷新之前把冒名窗口那一趟跑掉——它自己会把窗口收掉，不污染 AC#1 的窗口集合。
    const relayRejected = first > 0 ? await probeImpostorWindow(globalThis) : 0;
    sessionStorage.setItem(PROBE_CARRY_KEY, JSON.stringify({ ...devToolsWatcher.settle(), relayRejected }));
    location.reload();
    // 刷新在即：这条链不能继续走到上报那一步。
    return new Promise<never>(() => undefined);
  }

  // 刷新之后：connector 是新的，调试窗口是旧的那一个。
  const before = JSON.parse(carried) as DevToolsProbeResult;
  await devToolsWatcher.waitForHandshake(undefined, 0);
  return mergeDevToolsProbeRounds(before, devToolsWatcher.settle());
};

/** 非默认 locale 需要先加载数据；返回的 Promise 由 initializer 等待。 */
const registerLocaleIfNeeded = async (localeId: string): Promise<void> => {
  if (localeId !== 'zh') return;
  const locale = await import('@angular/common/locales/zh-Hans');
  registerLocaleData(locale.default, 'zh');
};

/**
 * 应用级 providers。
 *
 * @remarks
 * 两个 `provideAppInitializer` 都**不允许 reject** —— initializer 一旦失败，
 * Angular 会中止 bootstrap，窗口全白且页面内没有任何诊断出口（TAURI-01）。
 *
 * 它们之间也**没有先后顺序**：Angular 并发执行全部 initializer。有依赖关系的步骤必须
 * 写在同一个里，见下面数据库那一条。
 */
/** US-217 AC#18：备份探针的归档落在 Rust 侧自检命令读写的那个文件里。 */
const backupArchiveChannel: BackupArchiveChannel = { read: readBackupArchiveChunk, append: appendBackupArchiveChunk };

/**
 * 桌面后端的备份与恢复。
 *
 * @remarks
 * 走动态 `import()`：`setup_rx_desktop.ts` 是桌面候选单独的 chunk（US-207 E11），静态引入会把
 * Tauri 传输客户端拽回主 chunk。探针模式只在 Tauri 自检里非空，那时选中的正是桌面候选，模块早已加载。
 */
const desktopArchiveOps = async () => (await import('./setup_rx_desktop')).archiveOps;

export const appConfig: ApplicationConfig = {
  providers: [
    {
      provide: APP_BASE_HREF,
      useFactory: (platformLocation: PlatformLocation) => platformLocation.getBaseHrefFromDOM(),
      deps: [PlatformLocation]
    },
    {
      provide: LOCALE_ID,
      useFactory: () => resolveLocaleId()
    },
    // TAURI-05：locale 数据的注册必须自己占一个 initializer。
    // 原实现在 `LOCALE_ID` 工厂里写 `import(...).then(registerLocaleData)` 却不等待它，
    // 工厂同步返回 `'zh'` —— 从那一刻起 Angular 就认为 zh 可用，
    // 而 `registerLocaleData` 可能还没跑完。首屏的日期/数字管道会用未注册的 locale，
    // 表现为偶发的格式回退或 `NG0701`，且**跟机器快慢有关**，本地几乎复现不出来。
    provideAppInitializer(() => registerLocaleIfNeeded(resolveLocaleId())),
    provideClientHydration(),
    provideBrowserGlobalErrorListeners(),
    provideZonelessChangeDetection(),
    provideRouter(
      appRoutes,
      withComponentInputBinding(),
      withInMemoryScrolling({
        anchorScrolling: 'enabled',
        scrollPositionRestoration: 'enabled'
      }),
      // 空回调会覆盖 Angular 的默认实现 —— 看着像"这里有定制"，实际是把默认行为换成什么都不做。
      withViewTransitions({ skipInitialTransition: true })
    ),
    // US-210：Tauri 窗口里数据落在宿主持有的 SQLite 文件，浏览器预览里落在 wa-sqlite。
    // 判定放在 provider 工厂里（惰性），因为 `__TAURI_INTERNALS__` 由 Tauri 的初始化脚本注入，
    // 模块求值期读它等于赌两段脚本的先后顺序。
    //
    // US-207 E11：候选的 `create` 走动态 `import()`，所以这个工厂是**异步**的。
    // 浏览器运行时那道闸必须留在**这里**——`inject()` 一旦跨过 `await` 就离开注入上下文，
    // 在 NG0203 面前，把它写进 `setup_rx_*.ts` 只会换来一句与存储毫无关系的报错。
    provideAiaoRx(() => {
      if (!isPlatformBrowser(inject(PLATFORM_ID))) throw new Error('dev-rx-tauri requires a browser runtime');
      return localDatabase();
    }),
    // 「建库 → 连接 → 记一次启动 → 上报结论」必须串在**同一个** initializer 里：
    // 多个 initializer 是并发跑的，拆开就等于赌「连接先于写入完成」，
    // 而那是一条只在慢机器上偶发的竞态。理由详见 `startLocalDatabase` 的 TSDoc。
    //
    // 所有 `inject()` 都在这一行同步取到：initializer 工厂返回 Promise 之后就离开了注入
    // 上下文，第一个 `await` 之后再 inject 会抛 NG0203。`AiaoRx` 本身**不再注入** ——
    // 上面那个 provider 的 source 现在是异步的，两个 initializer 并发跑时
    // `inject(AiaoRx)` 会撞上「尚未就绪」。这里改为 await `localDatabase()` 记住的
    // 同一个 Promise，两条链因此汇到一处，不必猜谁先谁后。
    provideAppInitializer(() =>
      startLocalDatabase({
        openDatabase: localDatabase,
        state: inject(AiaoRxConnectionState),
        launches: inject(DesktopLaunchService),
        probe: probeStorage,
        probeI18n: assertI18nRuntimeSmoke,
        probeWebview: probeWebviewCapabilities,
        probeDevTools: probeDevToolsWindow,
        backupProbe: {
          mode: () => readBackupProbeMode(globalThis),
          backup: async database => backupToArchive(database, await desktopArchiveOps(), backupArchiveChannel),
          restore: async database => restoreFromArchive(database, await desktopArchiveOps(), backupArchiveChannel)
        },
        adapterName: resolveLocalBackend(globalThis).adapter,
        report: outcome => reportSelfCheck(outcome, globalThis)
      })
    ),
    provideHttpClient(withFetch(), withInterceptorsFromDi()),
    provideLoadingBarInterceptor(),
    provideLoadingBarRouter()
  ]
};
