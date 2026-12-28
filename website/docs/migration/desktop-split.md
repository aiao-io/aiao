# 桌面适配器拆包：`rxdb-adapter-desktop` → `-electron` / `-tauri`

`@aiao/rxdb-adapter-desktop` 从 0.0.26 起按运行时拆成两个包，0.0.30 又随[包改名](/migration/package-rename.md)换成现在的名字：

| 运行时   | 0.0.25                       | 0.0.26 ～ 0.0.29              | 0.0.30 起                   |
| -------- | ---------------------------- | ----------------------------- | --------------------------- |
| Electron | `@aiao/rxdb-adapter-desktop` | `@aiao/rxdb-adapter-electron` | `@aiao/rx-adapter-electron` |
| Tauri    | `@aiao/rxdb-adapter-desktop` | `@aiao/rxdb-adapter-tauri`    | `@aiao/rx-adapter-tauri`    |

本文写给还在用 `@aiao/rxdb-adapter-desktop` 的应用，它在 npm 上只有 `0.0.25` 一个版本。已经在用 `@aiao/rxdb-adapter-electron` 或 `@aiao/rxdb-adapter-tauri` 的，只需要看[包改名](/migration/package-rename.md)。

旧包不会被撤回，也**不会被标记为 `deprecated`**：它保留在 registry 上，未来仍可能继续更新，安装时不会报废弃警告。现有安装照常工作，迁移由本文指路。按[版本与 API 稳定性策略](/versioning.md)，0.x 期间次版本即可包含破坏性变更。

**不用自己搬数据。** 库仍是单个 SQLite 文件，逻辑库名的推导规则（`${dbName}.sqlite3`）没有变，0.0.25 的错误码也都还在。除了下面几节的 import 路径、符号名与适配器注册名，从 0.0.25 直接升到现在的版本还要注意四处：

- **preload 的全局键**：`__aiaoRxdbDesktopHost__` 改为 `__aiaoRxDesktopHost__`。这个键写在你自己的 preload 里，要一起改，不改的话连接时报 `host_unavailable`。
- **库目录由你的主进程决定**：适配器包不读也不改目录名。0.0.25 的示例用 `rxdb-data`，现在的示例用 `rx-data`。照旧示例上线的应用保留原目录名就行。想换新名，要在打开任何库之前自己把目录改名，见[落盘与跨进程标识符改名](/migration/persisted-identifiers.md#本地库打开时自动升级)。只改代码里的字符串、不改目录，应用会打开一个空库，而且不报错。
- **线协议版本**：从 `1` 变成 `2`（0.0.28 起）。主进程与 renderer 要来自同一个包版本，一起打包发布。
- **库里的系统表**：新客户端第一次打开时自动升级，不能退回。0.0.25 的库停在系统 schema 3，而这条升级只用 0.0.28 及之后的库（schema 7 起）测试过。升级前先退出应用，把库文件连同同名的 `-wal`、`-shm` 复制一份。

## 为什么拆

两个运行时的特权侧不是一种东西：Electron 侧的宿主用 `node:sqlite` 写成，Tauri 侧的宿主是 Rust。放在同一个包里，Tauri 应用要下载自己用不到的 Node 宿主，Electron 应用要下载 Tauri 的传输层，两边的发布节奏也互相牵制。

共享的那一层（线协议、renderer client、存储配置联合、错误类型）下沉到了 `@aiao/rx-adapter-sqlite-core/desktop-host`，两个新包各自原样转出它。所以除了[第 3 节](#3-删除与更名的符号)列出的符号，按名字 import 的地方只改包名。只有当你要自己写 host 或 transport 时，才有理由直接引那个子路径。

## 1. 换包

```bash
# Electron
pnpm remove @aiao/rxdb-adapter-desktop
pnpm add @aiao/rx-adapter-electron

# Tauri
pnpm remove @aiao/rxdb-adapter-desktop
pnpm add @aiao/rx-adapter-tauri
```

`@aiao/rxdb` 等其他包也要一起换成 `@aiao/rx*`，`RxDB` 这样的公开标识符改成 `AiaoRx`，见[包改名](/migration/package-rename.md)。

原有入口的划分方式没变，只是包名换了：

| 用途                              | 旧                                | 新                               |
| --------------------------------- | --------------------------------- | -------------------------------- |
| renderer / WebView                | `@aiao/rxdb-adapter-desktop`      | `@aiao/rx-adapter-electron`      |
| Electron 主进程 / 它拥有的 worker | `@aiao/rxdb-adapter-desktop/host` | `@aiao/rx-adapter-electron/host` |
| Tauri WebView                     | `@aiao/rxdb-adapter-desktop`      | `@aiao/rx-adapter-tauri`         |

`@aiao/rx-adapter-tauri` **没有** `./host` 子路径：那一侧是 Rust，随应用二进制走，不经 npm 分发。`@aiao/rx-adapter-electron` 另外多了 `./pglite` 与 `./pglite-host`，用来接 PGlite，只用 SQLite 的应用不用管，见 [Electron 适配器](/adapters/electron.md)。

## 2. 适配器注册名从一个变成两个

旧包的注册名是 `'desktop'`（常量 `DESKTOP_ADAPTER_NAME`），适配器类是 `RxDBAdapterDesktop`。现在每个运行时各有一对：

```ts
// Electron
import { ELECTRON_ADAPTER_NAME, AiaoRxAdapterElectron } from '@aiao/rx-adapter-electron';
// ELECTRON_ADAPTER_NAME === 'sqlite-electron'

// Tauri
import { AiaoRxAdapterTauri, TAURI_ADAPTER_NAME } from '@aiao/rx-adapter-tauri';
// TAURI_ADAPTER_NAME === 'sqlite-tauri'
```

新名字沿用仓库里既有的 `<引擎>-<运行时>` 命名（同 `wa-sqlite-miniprogram`）。之所以不能沿用 `'desktop'`：`AiaoRxAdapters` 是一张以注册名为键的类型表，两个适配器类共用一个键会互相覆盖。

三处要一起改——注册、`sync.local.adapter`、`connect`：

```ts
const rx = new AiaoRx({
  dbName: 'demo',
  entities: [],
  sync: { type: SyncType.None, local: { adapter: ELECTRON_ADAPTER_NAME } }
});

rx.adapter(ELECTRON_ADAPTER_NAME, async database => new AiaoRxAdapterElectron(database));
rx.init();
await rx.connect(ELECTRON_ADAPTER_NAME);
```

用常量的地方改完 import 就好了。**硬编码成字符串 `'desktop'` 的地方需要自己搜**：写在 TypeScript 里的编译器会报错（`'desktop'` 不再是 `AiaoRxAdapters` 的合法键），写在 JSON 配置、环境变量或模板里的编译器看不见。

## 3. 删除与更名的符号

主入口（renderer / WebView）：

| 旧                                                | 新                                             | 说明                                                   |
| ------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------ |
| `DESKTOP_ADAPTER_NAME`                            | `ELECTRON_ADAPTER_NAME` / `TAURI_ADAPTER_NAME` | 值也变了，见上一节                                     |
| `RxDBAdapterDesktop`                              | `AiaoRxAdapterElectron` / `AiaoRxAdapterTauri` | 一个类裂成两个，各自绑死一个运行时                     |
| `RxDBAdapterDesktopError`                         | `AiaoRxAdapterDesktopError`                    | 随品牌改名，类还是那一个                               |
| `RxDBAdapterDesktopErrorCode`                     | `AiaoRxAdapterDesktopErrorCode`                | 随品牌改名；原有取值都在，另外加了新的                 |
| `assertSupportedDesktopStorage(runtime, storage)` | `assertDesktopSqliteStorage(storage)`          | 少一个参数；返回类型是 assertion signature，可收窄入参 |
| `DesktopRuntime`                                  | 删除                                           | 运行时已由「你 import 的是哪个包」决定                 |
| `SupportedDesktopStorage<TRuntime>`               | 删除                                           | 同上：泛型参数没有了可取的值                           |

其余导出**原名不变**。`Desktop*` 前缀在共享符号上**刻意保留**：它们本来就是两个运行时共用的那一层，改成 `Electron*` 反而不准确。

`./host` 入口（仅 Electron）：

| 旧                                               | 新                                                 |
| ------------------------------------------------ | -------------------------------------------------- |
| `createDesktopSqliteHost`                        | `createElectronSqliteHost`                         |
| `DesktopSqliteHost` / `DesktopSqliteHostOptions` | `ElectronSqliteHost` / `ElectronSqliteHostOptions` |
| `RxDBAdapterDesktopError`                        | `AiaoRxAdapterDesktopError`                        |
| `RxDBAdapterDesktopErrorCode`                    | `AiaoRxAdapterDesktopErrorCode`                    |
| `assertSupportedDesktopStorage`                  | `assertDesktopSqliteStorage`                       |
| `DesktopRuntime`                                 | 删除                                               |

其余导出都是原名，包括 `NodeSqliteEngine`、协议常量与协议类型。

## 4. Tauri 用户：宿主是 Rust crate，不经 npm 分发

0.0.25 没有给 Tauri 的传输层与宿主，只能自己写。现在两半都有现成的：

- WebView 这一侧在 `@aiao/rx-adapter-tauri` 里：`createTauriHostTransport` 把 `invoke` / `listen` 接上协议。`AiaoRxAdapterTauri` 的 `transport` 是**必填**的：Tauri 没有 preload 这一层，不存在能自己去取的全局键。
- 真正开库的 `rusqlite` 宿主（`rx_desktop_request` 命令、引擎、会话表）是仓库里的 crate `aiao-rx-tauri`。它还没有发布到 crates.io，按 git 依赖引用，写法见 [Tauri 适配器](/adapters/tauri.md)。

**JS 包与 Rust 宿主要一起升级。** renderer 会在 `open` **之前**先发一次无副作用的 `handshake` 来核对协议版本，这样版本对不上时磁盘上不会留下一个空库文件。不认识这个请求的老宿主会回 `protocol_violation: unknown request kind handshake`，适配器把它原样抛给调用方，**不会**退回去直接 `open`：版本号存在的意义正是不许降级。Electron 用户通常不会遇到，两侧来自同一个包版本，除非你的应用打包了一份更旧的主进程产物。

## 5. 一次性替换

改动是机械的，可以先用批量替换过一遍，再让类型检查找出剩下的：

```bash
# Electron 侧。用 perl 而不是 sed：`\b` 与 `-i` 的行为在 GNU / BSD 两版 sed 上不一致。
rg -l '@aiao/rxdb-adapter-desktop|DESKTOP_ADAPTER_NAME|DesktopSqliteHost|RxDBAdapterDesktop|assertSupportedDesktopStorage|__aiaoRxdbDesktopHost__' src/ \
  | xargs perl -pi \
    -e 's#\@aiao/rxdb-adapter-desktop/host#\@aiao/rx-adapter-electron/host#g;' \
    -e 's#\@aiao/rxdb-adapter-desktop#\@aiao/rx-adapter-electron#g;' \
    -e 's#\bDESKTOP_ADAPTER_NAME\b#ELECTRON_ADAPTER_NAME#g;' \
    -e 's#\bRxDBAdapterDesktop\b#AiaoRxAdapterElectron#g;' \
    -e 's#\bRxDBAdapterDesktopError(Code)?\b#AiaoRxAdapterDesktopError$1#g;' \
    -e 's#\bcreateDesktopSqliteHost\b#createElectronSqliteHost#g;' \
    -e 's#\bDesktopSqliteHost(Options)?\b#ElectronSqliteHost$1#g;' \
    -e 's#\bassertSupportedDesktopStorage\b#assertDesktopSqliteStorage#g;' \
    -e 's#\b__aiaoRxdbDesktopHost__\b#__aiaoRxDesktopHost__#g;'

# 剩下的靠编译器：'desktop' 字符串、assertDesktopSqliteStorage 的参数个数、其他包的改名
pnpm tsc --noEmit
```

`RxDBAdapterDesktopError` 不能换成 `AiaoRxAdapterElectronError`，它只随品牌改名，所以单独占一行。`\bRxDBAdapterDesktop\b` 的词边界挡住了它（后面紧跟的 `E` 也是词字符，构不成边界），但若你把模式改宽就会误伤。

## 参考

- [版本与 API 稳定性策略](/versioning.md)：废弃周期与公开 API 范围
- [兼容矩阵](/compatibility.md)：Node / Electron / 框架版本对应关系
- [适配器切换与数据迁移](/migration/adapters.md)：换的是存储后端而不只是包名时看这篇
