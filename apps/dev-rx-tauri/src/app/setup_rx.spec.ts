import { TAURI_ADAPTER_NAME as PACKAGE_TAURI_ADAPTER_NAME } from '@aiao/rx-adapter-tauri';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vi } from 'vitest';
import { DESKTOP_DEMO_DB_NAME, WEB_PREVIEW_DB_NAME } from './db-names';
import { DEVTOOLS_RUNTIME_CONFIG_KEY } from './devtools-runtime-config';
import { AiaoRxLocalBackendTableError, selectLocalBackend } from './local-backend';
import { localBackends, resolveLocalBackend, TAURI_ADAPTER_NAME, WA_SQLITE_ADAPTER_NAME } from './setup_rx';

// 下面「强制档传参」一组要验证 `create` thunk 把 forceVfs 交给建库模块：建库模块本身
// 要开真 worker，单测跑不动，所以整份替掉，只钉传参。其余用例不 import 这个模块，不受影响。
vi.mock('./setup_rx_wa-sqlite', () => ({ default: vi.fn(() => Promise.resolve({})) }));

/** 读同目录下的源文件；下面几条静态门禁都靠它。 */
const read = (file: string): string => readFileSync(resolve(import.meta.dirname, file), 'utf8');

/**
 * 去掉 TS 注释后再断言。
 *
 * @remarks
 * 下面几条门禁挡的都是某个具体写法，而源码里**解释为什么不这么写**的那句 TSDoc
 * 恰好逐字包含它 —— 「本模块不调用 `inject()`」「`inject(AiaoRx)` 会撞上尚未就绪」
 * 「而不是 import `@aiao/rx-adapter-tauri`」。不剥注释的话，写得越清楚红得越快。
 *
 * 只剥不含引号的行注释：`'https://…'` 这类字符串里的 `//` 不该被当成注释切掉。
 * 本仓的源码里没有「字符串里带 `//` 且同行还有真注释」的写法，这个近似足够了。
 */
const stripTsComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[^'"`\n]*?\/\/.*$/gm, '');

describe('localBackends', () => {
  it('picks the Tauri host-backed SQLite file inside a Tauri window', () => {
    const backend = selectLocalBackend(localBackends({ __TAURI_INTERNALS__: {} }));
    expect(backend.adapter).toBe(TAURI_ADAPTER_NAME);
    expect(backend.dbName).toBe(DESKTOP_DEMO_DB_NAME);
  });

  it('falls back to wa-sqlite in a plain browser preview', () => {
    const backend = selectLocalBackend(localBackends({}));
    expect(backend.adapter).toBe(WA_SQLITE_ADAPTER_NAME);
    expect(backend.dbName).toBe(WEB_PREVIEW_DB_NAME);
  });

  /**
   * 适配器名与库名必须来自**同一条**候选。分开算的话，
   * `provideAiaoRx` 建的是 desktop 库而 initializer 去连 wa-sqlite，
   * 症状是「连接一个不存在的适配器」——错误信息指不到真正的原因。
   *
   * US-207 E11 之后 `create` 是个当场新建的箭头函数（里面裹着动态 `import()`），
   * 不再能拿工厂的**引用相等**来表达这件事；`dbName` 是同一条候选上唯一另一个
   * 可观察字段，绑的是同一件事。
   */
  it('keeps the adapter name and the dbName in the same branch', () => {
    for (const runtime of [{ __TAURI_INTERNALS__: {} }, {}, null, undefined]) {
      const backend = selectLocalBackend(localBackends(runtime));
      const expected = backend.adapter === TAURI_ADAPTER_NAME ? DESKTOP_DEMO_DB_NAME : WEB_PREVIEW_DB_NAME;
      expect(backend.dbName).toBe(expected);
    }
  });

  /**
   * US-207 E9：两个后端写的是两份永不互通的数据（Rust 宿主的原生文件 vs WebView 的 OPFS）。
   * 同名意味着「当前连的是哪个库」没有答案，所以这条由 `selectLocalBackend` 的表校验兜住 ——
   * 这个用例守的是本 demo 真的没有踩上去。
   */
  it('gives each backend its own dbName', () => {
    const dbNames = localBackends({}).map(({ dbName }) => dbName);

    expect(new Set(dbNames).size).toBe(dbNames.length);
    expect(() => selectLocalBackend(localBackends({}))).not.toThrow(AiaoRxLocalBackendTableError);
  });
});

/**
 * US-905 AC#6 的三态实测要跑在打包窗口里，靠的是 `DEV_RX_DEVTOOLS_FORCE_VFS` 强制档：
 * 强制档生效时 wa-sqlite 候选必须在 Tauri 窗口里也胜出，桌面候选让路。
 *
 * @remarks
 * 强制档经 `resolveLocalBackend` 从注入配置读入候选表；候选表本身仍是纯的 ——
 * 力传参，所以下面能直接组合 `localBackends` 与 `selectLocalBackend` 跑到两条分支。
 */
describe('US-905 强制 VFS 档的候选选择', () => {
  it('forced 档下 Tauri 窗口也选 wa-sqlite（桌面候选让路）', () => {
    for (const forceVfs of ['opfs', 'idb', 'unavailable'] as const) {
      const backend = selectLocalBackend(localBackends({ __TAURI_INTERNALS__: {} }, forceVfs));
      expect(backend.adapter, forceVfs).toBe(WA_SQLITE_ADAPTER_NAME);
      expect(backend.dbName).toBe(WEB_PREVIEW_DB_NAME);
    }
  });

  it('未强制时桌面候选在 Tauri 窗口保持优先', () => {
    const backend = selectLocalBackend(localBackends({ __TAURI_INTERNALS__: {} }));
    expect(backend.adapter).toBe(TAURI_ADAPTER_NAME);
  });

  it('resolveLocalBackend 把注入的强制档接进候选表', () => {
    (globalThis as Record<string, unknown>)[DEVTOOLS_RUNTIME_CONFIG_KEY] = Object.freeze({ forceVfs: 'idb' });
    try {
      // 本文件只有这一条走 resolveLocalBackend：它的模块级记忆没有第二个读者。
      expect(resolveLocalBackend({ __TAURI_INTERNALS__: {} }).adapter).toBe(WA_SQLITE_ADAPTER_NAME);
    } finally {
      delete (globalThis as Record<string, unknown>)[DEVTOOLS_RUNTIME_CONFIG_KEY];
    }
  });
});

/**
 * 候选表选对只是前半段：`create` thunk 还必须把强制档**原样**交给 wa-sqlite 建库模块。
 *
 * @remarks
 * 只钉候选、不钉传参的话，强制档会停在候选表里 —— 打包窗口里三个档位全部静默退化成
 * 能力探测（WKWebView 没有真 OPFS，三档都会落到 IDB），实测就成了「测了等于没测」，
 * 而且症状只在 e2e 里以「三个档位结论一模一样」的形态暴露。建库模块本身开真 worker，
 * 单测跑不动，所以这里用 `vi.mock` 整份替掉，只验证 `default(forceVfs)` 收到什么。
 */
describe('US-905 强制 VFS 档的建库传参', () => {
  it('create 把强制档原样传给 wa-sqlite 建库模块', async () => {
    const { default: createWaSqlite } = await import('./setup_rx_wa-sqlite');
    for (const forceVfs of ['opfs', 'idb', 'unavailable'] as const) {
      const backend = selectLocalBackend(localBackends({ __TAURI_INTERNALS__: {} }, forceVfs));
      await backend.create();
      expect(createWaSqlite, forceVfs).toHaveBeenCalledWith(forceVfs);
    }
  });

  it('未强制时以 undefined 调用，保持「不传档」的语义', async () => {
    const { default: createWaSqlite } = await import('./setup_rx_wa-sqlite');
    const backend = selectLocalBackend(localBackends({}));
    await backend.create();
    expect(createWaSqlite).toHaveBeenCalledWith(undefined);
  });
});

/**
 * US-207 E11：只有被选中的那个后端才应该被下载、求值。
 *
 * @remarks
 * 这几条是**静态**门禁：真正的证据在打包产物里（见 `scripts/audit/`），但那要先打包才验得到，
 * 而把静态 import 写回去只需要一次「顺手补个常量」。门禁先红，产物审计兜底。
 */
describe('本地后端按需加载', () => {
  it('两个后端各自走动态 import 加载', () => {
    const source = read('setup_rx.ts');
    expect(source).toMatch(/await import\('\.\/setup_rx_desktop'\)/);
    expect(source).toMatch(/await import\('\.\/setup_rx_wa-sqlite'\)/);
    // 静态 import 会把整个模块（连同它的适配器）拉回主 chunk，动态 import 也就白做了。
    expect(source).not.toMatch(/^import .*setup_rx_(desktop|wa-sqlite)/m);
  });

  /**
   * `setup_rx.ts` 里的 `'sqlite-tauri'` 是**抄**的字面量，不是从 `@aiao/rx-adapter-tauri`
   * import 来的常量：本模块在主 chunk 里（候选表要在建库之前就报出后端身份），而那句 import
   * 会把适配器包的 barrel 一起拽进主 chunk —— 实测连 `createTauriHostTransport` 的
   * `rx_desktop_request` / `rx-desktop-change` 都进了 `main.js`，正是 E11 与 US-505 AC#10
   * 要挡的「Tauri 传输客户端代码进浏览器 bundle」。
   *
   * 抄的代价在这一条里还清：单测走源码、不进产物，所以这个 import 不花 bundle 的钱，
   * 而包里改了名字会在这里当场变红，不会拖到运行时变成「连接一个不存在的适配器」。
   */
  it('适配器名与包里的常量一致，且不靠 import 保证', () => {
    expect(TAURI_ADAPTER_NAME).toBe(PACKAGE_TAURI_ADAPTER_NAME);
    // 剥注释：上面那段 TSDoc 里逐字写着这个包名 —— 解释理由的话不该把断言打红。
    expect(stripTsComments(read('setup_rx.ts'))).not.toContain('@aiao/rx-adapter-tauri');
  });

  it('库名走 db-names.ts，不从工厂模块里 import', () => {
    expect(read('setup_rx.ts')).toContain("from './db-names'");
    for (const file of ['setup_rx_desktop.ts', 'setup_rx_wa-sqlite.ts']) {
      expect(read(file), file).toContain("from './db-names'");
    }
  });

  it('运行时判定留在 provideAiaoRx 工厂内，两个建库模块不调用 inject()', () => {
    const config = read('app.config.ts');
    expect(config).toContain('isPlatformBrowser(inject(PLATFORM_ID))');
    expect(config).toContain('return localDatabase();');
    for (const file of ['setup_rx_desktop.ts', 'setup_rx_wa-sqlite.ts']) {
      // 剥注释：这两个模块的 TSDoc 里逐字写着「本模块不调用 `inject()`」。
      expect(stripTsComments(read(file)), file).not.toMatch(/\binject\(/);
    }
  });

  /**
   * 建库 Promise 只能有一份：`provideAiaoRx` 的工厂与 `startLocalDatabase` 是两个并发跑的
   * app initializer（Angular 用 `Promise.all`），各建各的就成了两个实例 —— 页面读到的
   * 状态属于其中一个，数据却写进另一个。
   */
  it('建库 Promise 由 localDatabase 记住，两个 initializer 共用一份', () => {
    expect(read('setup_rx.ts')).toMatch(/database \?\?= resolveLocalBackend\(globalThis\)\.create\(\)/);
    const config = read('app.config.ts');
    expect(config).toContain('openDatabase: localDatabase');
    // 剥注释：`app.config.ts` 的注释里逐字写着「`inject(AiaoRx)` 会撞上尚未就绪」——
    // 那句解释理由的话不该把它自己禁止的东西给判红。
    expect(stripTsComments(config)).not.toContain('inject(AiaoRx)');
  });
});
