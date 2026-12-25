# dev-rx-electron

Angular + Electron 开发应用，位于 Nx monorepo 中。

## 环境

仓库固定使用 pnpm 10，确认本机版本：

```bash
pnpm --version
```

以下命令均从仓库根目录运行。

## 开发

仅启动 Angular renderer：

```bash
pnpm nx serve dev-rx-electron
```

同时启动 Angular dev server、Electron 主进程 TypeScript watch 和 Electron：

```bash
pnpm nx run dev-rx-electron:dev
```

开发端口固定为 `4120`。`dev` target 会等待 renderer 端口和 `src-electron/main.js` 都可用后再启动 Electron。

## 验证

```bash
pnpm nx test dev-rx-electron
pnpm nx lint dev-rx-electron
pnpm nx build dev-rx-electron
```

Renderer production build 输出到：

```text
dist/apps/dev-rx-electron/browser/
```

`typecheck` 会连带检查 workspace 依赖；依赖项目存在基线错误时，不能把失败直接归因于 Electron 应用。

## Electron 打包

```bash
pnpm nx run dev-rx-electron:electron-build
```

配置的发布目录是：

```text
dist/apps/dev-rx-electron/release/
```

2026-07-13 已验证 macOS arm64 发布链完整通过，产物为 `release/DevAiaoRxElectron-0.1.0-arm64.dmg` 和对应 blockmap。GitHub 下载线路过慢时，使用 Electron Builder 支持的镜像环境变量运行同一个 Nx target：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
pnpm nx run dev-rx-electron:electron-build
```

这只切换构建工具下载源，不改变应用产物或运行时行为。其他平台产物仍必须在对应平台完成实际构建后再宣称可用。

## 本地数据库位置

桌面适配器的库文件由主进程决定落点：`main.ts` 把 `app.getPath('userData')` 交给
`desktop-sqlite-bridge.ts` 的 `createDatabasePathResolver()`，后者在其下再开一层
`rx-data/`（常量 `DESKTOP_DATABASE_DIRECTORY`）。demo 的完整路径是：

```text
<userData>/rx-data/desktop_demo@0_1.sqlite3
```

文件名三段各有出处，改任意一段都会挪动落点：

- `desktop_demo` —— demo 传给 AiaoRX 的 `dbName`（`src/app/db-names.ts` 的 `DESKTOP_DEMO_DB_NAME`）
- `@0_1` —— AiaoRX 给物理库名加的 `RX_DB_NAME_SUFFIX`（`packages/rx/src/version.ts`，已永久冻结）
- `.sqlite3` —— 桌面适配器的 `DEFAULT_DATABASE_SUFFIX`

`<userData>` 由 Electron 按平台推导，目录名取 `package.json` 的 `productName`（`DevAiaoRxElectron`），
dev 与打包产物一致：

| 平台    | 路径                                                       |
| ------- | ---------------------------------------------------------- |
| macOS   | `~/Library/Application Support/DevAiaoRxElectron/rx-data/` |
| Windows | `%APPDATA%\DevAiaoRxElectron\rx-data\`                     |
| Linux   | `~/.config/DevAiaoRxElectron/rx-data/`                     |

引擎按 WAL + `synchronous=NORMAL` 打开，因此运行期同目录下还会有 `-wal` 和 `-shm` 两个侧车文件；
拷贝或备份必须连它们一起，或先正常关闭应用（会做 WAL checkpoint）。

改名前（0.0.29 及更早）的版本把库、文件与 PGlite 数据根放在 `rxdb-data/`、`rxdb-files/`、`rxdb-pglite/`。
主进程在 ready 之后、建窗之前（也就是任何库被打开之前）把它们同级改名成现名；两代目录都有数据时弹出原因并以非零码退出，不择一。
旧名处若是普通文件，它不是平台写的，原样留着、照常启动。
规则与 Tauri 宿主逐字相同，见 `src-electron/desktop-legacy-directories.ts`。

子目录名**不能**改成 `databases`：那是 Chromium 在 `userData` 下自用的 WebSQL 目录，它启动时会把没登记过的文件全部删掉，
数据会静默丢失且不报错。完整实测记录见 `desktop-sqlite-bridge.ts` 中 `DESKTOP_DATABASE_DIRECTORY` 的注释，
守门用例在 `desktop-sqlite-bridge.spec.ts`。

需要换一个干净的数据目录（或不想污染日常开发库）时，用 Electron 自带的开关：

```bash
pnpm exec electron dist/apps/dev-rx-electron --serve --user-data-dir=/tmp/rx-electron-scratch
```

e2e 就是这么做的：每次启动新建临时目录并在结束时删掉，重启持久化用例则对两次启动传同一个目录。

renderer 单独用 `nx serve` 跑在浏览器里时走的是另一条路径 —— wa-sqlite 的 OPFS VFS（不可用时降级到 IndexedDB），
数据落在浏览器 profile 里，与上面的 `rx-data/` 无关。

## 打包 e2e

```bash
pnpm nx e2e dev-rx-electron-e2e
```

该 target 依赖 `electron-package-dir`（`--dir` 解包产物），Playwright 直接拉起真实可执行文件。

跑一轮会把产物连开三次，因此**窗口默认隐藏**：`packaged-app.ts` 的 `launchEnv()` 会传入
`DEV_RX_ELECTRON_HIDE_WINDOW=1`，主进程据此以 `show: false` 建窗，并关掉后台节流
（不关的话 Chromium 会把不可见页面的 rAF 停掉，Playwright 的可操作性检查会全部超时）。
macOS 上同时调用 `app.dock.hide()`，避免应用启动时切走焦点与菜单栏。

排查失败用例需要肉眼看窗口时，显式关掉这个开关：

```bash
DEV_RX_ELECTRON_HIDE_WINDOW=0 pnpm nx e2e dev-rx-electron-e2e
```

该变量只影响窗口是否显示，不改变加载路径、协议与存储位置。

## 项目结构

```text
apps/dev-rx-electron/
├── public/                 # Renderer 静态资源
├── src/                    # Angular renderer
├── src-electron/           # Electron 主进程、preload 与 contract tests
│   ├── main.ts
│   ├── preload.ts
│   └── *.spec.ts
├── electron-builder.json   # Electron Builder 配置
├── package.json            # 打包后的 Electron 应用元数据
├── project.json            # Nx targets
├── tsconfig.app.json       # Renderer TypeScript 配置
├── tsconfig.serve.json     # Electron 主进程 TypeScript 配置
├── tsconfig.spec.json      # Vitest TypeScript 配置
└── vitest.config.ts        # Vitest 配置
```

依赖统一由 workspace 管理；不要在 `src-electron/` 下维护第二份 package manifest。
