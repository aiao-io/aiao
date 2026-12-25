# @aiao/rxdb → @aiao/rx 包改名迁移

改名首发为 `0.0.30`（`0.0.29` 是沿用旧包名的最后一版）。升级时把 `@aiao/rxdb` 及下表列出的依赖改成新包名。

| 旧包名                                                           | 新包名                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| `@aiao/rxdb`                                                     | `@aiao/rx`                                                     |
| `@aiao/rxdb-{angular,react,vue}`                                 | `@aiao/rx-{angular,react,vue}`                                 |
| `@aiao/rxdb-adapter-*`                                           | `@aiao/rx-adapter-*`                                           |
| `@aiao/rxdb-plugin-*`                                            | `@aiao/rx-plugin-*`                                            |
| `@aiao/rxdb-{model,admin,i18n}` 及其 `-angular/-react/-vue` 绑定 | `@aiao/rx-{model,admin,i18n}` 及其 `-angular/-react/-vue` 绑定 |
| `@aiao/rxdb-{client-generator,devtools,taro,test}`               | `@aiao/rx-{client-generator,devtools,taro,test}`               |

仓库内的私有项目也一并改了名，不发布到 npm：Admin 模板 `@aiao/rxdb-admin-template-*` 改为 `@aiao/rx-admin-template-*`，DevTools 扩展 `rxdb-devtools-extension` 改为 `rx-devtools-extension`，内部模块 `@modules/rxdb-devtools-panel` 改为 `@modules/rx-devtools-panel`。只有克隆仓库、在脚本或 CI 里引用旧项目名与旧目录的用户需要同步改名。`@aiao/rxdb-adapter-desktop` 用户按[桌面适配器拆分](/migration/desktop-split.md)选择 Electron 或 Tauri 包。

## 公开标识符改名

公开 API 的类名、函数名、类型名和导出名里的 `RxDB` 改为 `AiaoRx`（小驼峰写作 `aiaoRx`），实例属性 `rxdb` 改为 `rx`。签名与行为不变，只是名字不同。

| 旧                                                                    | 新                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `RxDB`、`RxDBOptions`、`RxDBError`、`RxDBBranch`                      | `AiaoRx`、`AiaoRxOptions`、`AiaoRxError`、`AiaoRxBranch`           |
| `provideRxDB`、`injectRxDB`、`useRxDB`、`RxDBProvider`                | `provideAiaoRx`、`injectAiaoRx`、`useAiaoRx`、`AiaoRxProvider`     |
| `IRxDBAdapter`、`RxDBAdapterPGlite`、`RxDBAdapterSqliteBase`          | `IAiaoRxAdapter`、`AiaoRxAdapterPGlite`、`AiaoRxAdapterSqliteBase` |
| `rxDBPluginHistory`、`rxDBPluginSync`                                 | `aiaoRxPluginHistory`、`aiaoRxPluginSync`                          |
| `handle_rxdb_change`（`@aiao/rx-adapter-sqlite-core` 的导出）         | `handle_rx_change`                                                 |
| 适配器与选项上的实例属性 `rxdb`，例如 `adapter.rxdb`                  | `rx`，例如 `adapter.rx`                                            |
| Angular 选择器 `rxdb-entity-detail`、`[rxdbChangeDetector]`           | `rx-entity-detail`、`[rxChangeDetector]`                           |
| `*rxdbAdminPage`、`[rxdbAdminRemount]`、`[rxdbTreeItem]` 等指令选择器 | `*rxAdminPage`、`[rxAdminRemount]`、`[rxTreeItem]`                 |

对自己的源码做一次区分大小写的替换即可：`RxDB`→`AiaoRx`、`rxDB`→`aiaoRx`，再把指向实例的变量与属性 `rxdb` 改成 `rx`。

## 数据库里的名字也改了

库里和线上约定的名字一并从 `rxdb` 改成 `rx`。**本地库在新版本第一次 `connect()` 时自动升级**，应用代码不需要为它写迁移；服务端要按[落盘与跨进程标识符改名](/migration/persisted-identifiers.md)执行一次升级脚本。

| 对象                 | 旧                                                                                                   | 新                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 系统表与物理名       | `rxdb_change`、`rxdb_branch`、`rxdb_migration` 等，SQLite 物理名 `rxdb$rxdb_*`，PGlite schema `rxdb` | `rx_*`、`rx$rx_*`、schema `rx`                        |
| 实体名字符串         | `'RxDBChange'`、`'RxDBBranch'`、`'RxDBSync'`、`'RxDBMigration'`、`'RxDBGrantState'`                  | `'AiaoRxChange'` 等                                   |
| 迁移表行名           | `__rxdb_system_schema__:` 等                                                                         | `__rx_system_schema__:` 等                            |
| 服务端表、函数、频道 | `rxdb_mutations`、`rxdb_change`、`rxdb:changes` 等                                                   | `rx_*`、`rx:changes` 等（执行升级脚本）               |
| 桌面目录与临时文件   | `rxdb-data`、`rxdb-files`、`.rxdb-tmp` 等                                                            | `rx-data`、`rx-files`、`.rx-tmp` 等（目录见表后说明） |
| 备份归档             | 格式 `rxdb-backup`、manifest 键 `rxdb`                                                               | `rx-backup`、`rx`；新版本仍能读旧归档                 |

**桌面应用的目录**：Tauri 宿主首次启动时自动把旧目录改成新名。Electron 的目录由应用自己的主进程决定，适配器不改目录名：保留旧名，或者在打开任何库之前自己把磁盘上的目录改名。只改代码里的名字会打开一个空库，而且不报错，见[落盘与跨进程标识符改名](/migration/persisted-identifiers.md#本地库打开时自动升级)。

**刻意不改**（它们参与哈希、内容寻址或落盘编码，改名就会破坏已有数据）：变更行的 `__rxdb_change_id__:` 前缀、值信封键 `$rxdbChangeValue`、提交指纹的哈希域 `rxdb.commit.*` 与 `rxdb.working-tree.*`、备份归档文件头的魔数 `RXDBBAK`。

你自己的 `dbName`、`dataDir`（例如 `idb://rxdb-${dbName}`）和业务表名由你的代码决定，库不会读也不会改：**已有应用保持原来的值**，改了等于换了一个空库。

## 迁移步骤

1. 按表更新 `package.json`。改名的包使用同一发布批次的版本。
2. 更新源码的 `import`、配置中的包路径和包的子路径引用，并按上一节改公开标识符与 Angular 选择器。
3. 重新安装依赖，运行类型检查和测试。不要对数据库文件、系统表、备份 manifest 或跨进程命令做裸字符串替换，你自己的数据库路径、`dbName`、`dataDir` 也不要改；库自己的这些名字由新版本迁移，见[落盘与跨进程标识符迁移](/migration/persisted-identifiers.md)。
4. 升级前备份数据库（先用旧版导出一份：新版本写出的备份旧版读不了），并更新所有共享同一数据库的客户端。这次发布把系统 schema 从 7 升到 10，旧客户端打开升级后的库会按版本号被拒绝，不会创建第二套空系统表，也没有降级路径。
5. 自建 Supabase / Postgres 服务端的，先于客户端执行升级脚本，见[落盘与跨进程标识符迁移](/migration/persisted-identifiers.md)。
