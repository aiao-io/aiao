# rx-adapter-sqlite-core

`@aiao/rx` 的 SQLite 适配器共享内核。它把「实体 → SQL」的映射、表名解析、规则组构建、基础 Repository 与变更事件等能力抽象为后端无关的基类，供各具体 SQLite 适配器复用。

> 本包一般不直接安装，而是作为 `@aiao/rx-adapter-sqlite`、`@aiao/rx-adapter-sqlite-wasm`、`@aiao/rx-adapter-sqliteai` 等适配器的依赖被间接引入。

## 提供的能力

- `AiaoRxAdapterSqliteBase`：SQLite 适配器基类，封装事务、建表与变更钩子
- `SqliteTransactionExecutor`：`TransactionExecutor` 在 SQLite 侧的实现；`transaction()` 回调收到的就是它
- `SqliteRepository`：基于 SQLite 的类型安全 Repository 实现
- `buildRuleGroup`：将查询规则编译为 SQL 条件
- `sqliteGetTableName` / `sqliteGetTableNameByMetadata`：实体 → 表名解析
- 后端契约类型：`SqliteBackend`、`SqliteChangeEvent`、`SQLiteChangeType` 等

具体后端只需实现 `SqliteBackend` 契约即可接入。

## 事务 API（C2 已落地第一步）

`AiaoRxAdapterSqliteBase.transaction()` / `runInTransaction()` 的回调签名已收紧为接收 `SqliteTransactionExecutor`：

```typescript
import type { TransactionFun } from '@aiao/rx-adapter-sqlite-core';

const fun: TransactionFun = async executor => {
  // 持有 executor 才算「在本事务内」；仓库只收实体实例，不收普通对象
  const repo = executor.getRepository(Todo);
  await repo.create(rx.entityManager.instantiate(Todo, { title: 'inside tx' }));

  // executor.execute(sql, bindings) 透传底层 client.execute，
  // 既有的 `transaction(async tx => tx.execute(sql))` 写法不受影响
  await executor.execute('SELECT 1');

  // 嵌套内层工作
  await executor.run(async inner => inner.getRepository(Todo).count());

  // 合并远端变更
  await executor.mergeChanges(actions, localChanges, /* disableTriggers */ false);
};
```

> 零参回调仍然兼容（TS 允许形参更少）。`SqliteTransactionExecutor` 不直接导出 —— 它是 `AiaoRxAdapterSqliteBase` 的内部产物，外部代码只通过 `@aiao/rx` 的 `TransactionExecutor` 接口与之交互。

## 备份与恢复

六个 SQLite 适配器（四个浏览器端，加上桌面的 `sqlite-electron` 与 `sqlite-tauri`）共用这里的实现：`adapter.backup(sink)` 把整个数据库写成一个 `.rx-backup` 归档流，
`adapter.restore(source)` 把归档恢复进该 adapter 配置的**空**存储。两端都逐块流式处理，不会把整个库读进内存。

> **外部文件不在备份范围内。** 归档只包含数据库本身（`scope: { database: 'included', externalFiles: 'excluded' }`）。`rx-plugin-storage` 等插件存放在数据库之外的文件需要另行备份。

```typescript
// 备份：写入任意 WritableStream（例如 File System Access 的文件句柄）
const handle = await showSaveFilePicker({ suggestedName: 'notes.rx-backup' });
const result = await adapter.backup(await handle.createWritable());

// 恢复：目标 AiaoRx 实例已注册 adapter，但尚未 connect
const target = await rx.getAdapter('wa-sqlite');
await target.restore(file.stream());
await rx.connect('wa-sqlite');
```

要点：

- **逻辑转储**：归档是全部结构语句（表 / 索引 / 视图 / 触发器 / 虚表、`user_version`、`application_id`、`sqlite_sequence`）
  加上 `quote()` 生成的行字面量，在 adapter 串行队列里的同一个读事务中取得，因此落在一个已提交事务边界上，
  也不存在「只复制主文件、漏掉 WAL」的问题。**写出期间数据库被占用**：输出流有背压时读写都会排队；
  锁等待上限由 `lockTimeoutMs`（默认 30s）控制，超时抛 `lock_timeout`。
- **兼容性**：adapter 名、SQLite 大版本、归档用到的虚表模块（例如 `fts5`）、系统表 / 变更编码版本、实体结构指纹、
  加密认证域全部在写入第一条语句之前判定；不兼容报 `incompatible_archive` / `auth_domain_mismatch`。
  完整性（SHA-256）读到末尾才能确认，失败时已写的内容在同一事务里回滚（`corrupt_archive` / `truncated_archive`）。
- **空目标**：目标只能是引擎新建空库本来的样子。引擎在每条连接上自动建的对象（例如 sqliteai 内置扩展的表）
  由客户端的 `describeBlankDatabase()` 在一条临时 `:memory:` 连接上描述，只有对象清单与内容都与之完全一致才算空；
  已有业务数据、只有 AiaoRX 系统表、或引擎表里写过数据的目标都报 `target_not_empty`。
- **中断**：持久化目标先提交一张「恢复进行中」标记表，再在一个事务里写入结构与数据。页面在恢复中途被关后，
  连接与再次恢复都会报 `restore_incomplete`，调用 `adapter.cleanupIncompleteRestore()` 清理后即可重新恢复；
  清理失败时报 `cleanup_pending`。内存目标没有残留，恢复出来的库由下一次 `connect()` 接管。
- **独占**：持久化目标由 Web Lock `rx-sqlite-storage:<storageKey>` 保护；同一目标上并发的恢复只有一个能赢（`target_busy`），
  恢复期间的连接尝试报 `restore_in_progress`。桌面的库文件还可能被别的窗口、别的进程打开，Web Lock 挡不住它们：
  恢复与清理先让自己那条连接拿到 SQLite 的文件级独占锁（`locking_mode = EXCLUSIVE`），库文件开在别处时报 `target_busy`
  （`details.field` 为 `storage`）。
- **加密库**：归档里只有密文和 keyring 元数据，不含口令与密钥；恢复后的库保持锁定，用原口令 `unlock()`。
- 恢复写入的行不产生变更历史。

### 能力矩阵

| adapter                                          | 内存存储                       | 持久化存储                   | 其余配置                                            | 持久化 `journal_mode` | FTS5 | 引擎自建对象             |
| ------------------------------------------------ | ------------------------------ | ---------------------------- | --------------------------------------------------- | --------------------- | :--: | ------------------------ |
| `@aiao/rx-adapter-wa-sqlite`                     | `MemoryVFS` / `MemoryAsyncVFS` | `IDBBatchAtomicVFS`（`idb`） | 其余 VFS：`unsupported_combination`（`vfs`）        | `delete`              |  ❌  | 无                       |
| `@aiao/rx-adapter-sqlite-wasm`                   | `vfs: 'memory'`                | `vfs: 'idb'`                 | 其余 VFS：`unsupported_combination`（`vfs`）        | `delete`              |  ✅  | 无                       |
| `@aiao/rx-adapter-sqlite`                        | 不开 `opfs`                    | `opfs: true`（`opfs`）       | `opfsFallback: 'memory'`：`unsupported_combination` | `delete`              |  ✅  | 无                       |
| `@aiao/rx-adapter-sqliteai`                      | 不开 `opfs`                    | `opfs: true`（`opfs`）       | `opfsFallback: 'memory'`：`unsupported_combination` | `delete`              |  ✅  | vector / memory 扩展的表 |
| `@aiao/rx-adapter-electron`（`sqlite-electron`） | 无                             | 库文件（`file`）             | 全部选项都在矩阵内                                  | `wal`                 |  ❌  | 无                       |
| `@aiao/rx-adapter-tauri`（`sqlite-tauri`）       | 无                             | 库文件（`file`）             | 全部选项都在矩阵内                                  | `wal`                 |  ✅  | 无                       |

- 同一 adapter 的内存与持久化存储互为源 / 目标；跨 adapter 的归档报 `incompatible_archive`。
- **WAL**：连接初始化会请求 WAL。四个浏览器 adapter 的持久化 VFS 都不提供 WAL 需要的共享内存，SQLite 静默保留 `delete`；
  两个桌面 adapter 开的是真实库文件，WAL 生效。备份本身是 SQL 层的读事务，与日志模式无关；WAL 专属用例
  （关掉自动 checkpoint，已提交、只在 WAL 里的帧也要进快照）在两个桌面后端上跑。
- **FTS5**：`sqlite-electron` 的 SQLite 编进了 FTS5，但 host 以 defensive 模式运行，写不回虚表的影子表，
  含 FTS5 的库备份与恢复都报 `unsupported_combination`（`details.field` 为 `adapter.extensions`）；`sqlite-tauri` 的 Rust 宿主不开 defensive，FTS5 可用。
- 所有错误都是 `AiaoRxBackupError`，按 `error.code` 分支处理（`isAiaoRxBackupError()` 可做类型收窄）。
- 自定义后端要支持恢复，客户端需实现 `setChangeEventsMuted()` 与 `describeBlankDatabase()`（可用本包导出的
  `describeSqliteDatabase()`）；缺少时恢复报 `unsupported_combination`（`details.field` 为 `client.<方法名>`）。
  这两个方法调用失败（例如请求被宿主应用的 kind 守卫挡下）报 `io_error`，原始错误在 `cause`，此时目标还没被写过。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 适配器指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

## Enumerations

| Enumeration                                                                      | Description                         |
| -------------------------------------------------------------------------------- | ----------------------------------- |
| [SQLiteChangeType](/api/rx-adapter-sqlite-core/enumerations/SQLiteChangeType.md) | 与 C API 一致的 SQLite 变更类型常量 |

## Classes

| Class                                                                                                       | Description                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [AiaoRxAdapterSqliteBase](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteBase.md)                   | 与后端无关的 SQLite adapter 基类。                                                                      |
| [AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite-core/classes/AiaoRxAdapterSqliteError.md)                 | AiaoRx SQLite 适配器错误类                                                                              |
| [AiaoRxQueryCacheRowContractError](/api/rx-adapter-sqlite-core/classes/AiaoRxQueryCacheRowContractError.md) | QueryCache 拉取落地时，远端行不满足本地表列契约。                                                       |
| [Oo1ClientBase](/api/rx-adapter-sqlite-core/classes/Oo1ClientBase.md)                                       | 包装 `oo1.DB` 风格运行时（`@sqlite.org/sqlite-wasm`、`@sqliteai/sqlite-wasm` 等）的 SQLite 客户端基类。 |
| [SqliteCoreKeyringStorage](/api/rx-adapter-sqlite-core/classes/SqliteCoreKeyringStorage.md)                 | 把密钥环单例行持久化到适配器自带的 SQLite 数据库。 wa-sqlite 与 sqliteai 两个继承类都会用到。           |
| [SqliteRepository](/api/rx-adapter-sqlite-core/classes/SqliteRepository.md)                                 | 操作实体仓库                                                                                            |
| [SqliteRepositoryBase](/api/rx-adapter-sqlite-core/classes/SqliteRepositoryBase.md)                         | 操作实体仓库                                                                                            |
| [SqliteTransactionExecutor](/api/rx-adapter-sqlite-core/classes/SqliteTransactionExecutor.md)               | SQLite 侧的 [TransactionExecutor](/api/rx/interfaces/TransactionExecutor.md) 实现。                     |
| [SqliteTreeRepository](/api/rx-adapter-sqlite-core/classes/SqliteTreeRepository.md)                         | 树形实体仓库                                                                                            |

## Interfaces

| Interface                                                                                        | Description                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [AdapterEncryptionFacade](/api/rx-adapter-sqlite-core/interfaces/AdapterEncryptionFacade.md)     | 暴露在 `adapter.encryption` 上的开发者门面，内部转发给 `Keyring`。 如果数据库中没有实体声明加密列，所有方法都会抛 `EncryptedConfigurationError(code: 'no_encrypted_columns')`。 |
| [ChangeRecordEvent](/api/rx-adapter-sqlite-core/interfaces/ChangeRecordEvent.md)                 | SQLite update_hook 派发的单行变更事件载荷。 由各后端 SqliteClient 收集后批量分发给 AiaoRx 上层。                                                                                |
| [CreateSqliteClientOptions](/api/rx-adapter-sqlite-core/interfaces/CreateSqliteClientOptions.md) | 创建支持 Worker 的 SQLite 客户端的选项。                                                                                                                                        |
| [EncryptionContext](/api/rx-adapter-sqlite-core/interfaces/EncryptionContext.md)                 | 加密上下文：密钥环、命名空间与实体元数据解析器。                                                                                                                                |
| [ExistsScope](/api/rx-adapter-sqlite-core/interfaces/ExistsScope.md)                             | 一层 EXISTS 子查询分到的别名                                                                                                                                                    |
| [ExistsSubquery](/api/rx-adapter-sqlite-core/interfaces/ExistsSubquery.md)                       | EXISTS 子查询的 where 编译结果                                                                                                                                                  |
| [FtsField](/api/rx-adapter-sqlite-core/interfaces/FtsField.md)                                   | FTS5 字段描述符                                                                                                                                                                 |
| [FtsTriggerOptions](/api/rx-adapter-sqlite-core/interfaces/FtsTriggerOptions.md)                 | [buildFtsTriggersSql](/api/rx-adapter-sqlite-core/functions/buildFtsTriggersSql.md) 的可选项。                                                                                  |
| [GenerateSqlResult](/api/rx-adapter-sqlite-core/interfaces/GenerateSqlResult.md)                 | SQL 生成结果：完整的 SQL 语句与可选的参数绑定。                                                                                                                                 |
| [IAiaoRxAdapterDataChange](/api/rx-adapter-sqlite-core/interfaces/IAiaoRxAdapterDataChange.md)   | AiaoRx adapter 数据变更接口                                                                                                                                                     |
| [InsertSqlOptions](/api/rx-adapter-sqlite-core/interfaces/InsertSqlOptions.md)                   | 生成插入 SQL 时的选项。                                                                                                                                                         |
| [InsertsSqlOptions](/api/rx-adapter-sqlite-core/interfaces/InsertsSqlOptions.md)                 | 批量新建的选项                                                                                                                                                                  |
| [JoinContext](/api/rx-adapter-sqlite-core/interfaces/JoinContext.md)                             | JOIN 规划过程中的共享上下文：别名表、关系别名与字段别名映射。                                                                                                                   |
| [Oo1Capi](/api/rx-adapter-sqlite-core/interfaces/Oo1Capi.md)                                     | `sqlite3.capi` 的最小契约：这里只保留注册更新钩子所需的那一部分。                                                                                                               |
| [Oo1ClientEvents](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientEvents.md)                     | `Oo1ClientBase` 派发的事件签名表，供 EventDispatcher 类型推断。                                                                                                                 |
| [Oo1ClientLoadOptions](/api/rx-adapter-sqlite-core/interfaces/Oo1ClientLoadOptions.md)           | `Oo1ClientBase.init` 接受的运行期选项。 子类可通过泛型扩展（如 `WaSqliteLoadOptions extends Oo1ClientLoadOptions`）。                                                           |
| [Oo1Database](/api/rx-adapter-sqlite-core/interfaces/Oo1Database.md)                             | `sqlite3.oo1.DB` / `OpfsDb` 的最小契约：执行 SQL、注册函数与关闭连接。                                                                                                          |
| [Oo1LoadFingerprint](/api/rx-adapter-sqlite-core/interfaces/Oo1LoadFingerprint.md)               | 决定「加载到哪个 WASM 模块」的配置指纹。                                                                                                                                        |
| [Oo1LoadOptions](/api/rx-adapter-sqlite-core/interfaces/Oo1LoadOptions.md)                       | `oo1` WASM 加载选项，所有 sqlite/sqliteai 适配器共享。                                                                                                                          |
| [Oo1PreparedStatement](/api/rx-adapter-sqlite-core/interfaces/Oo1PreparedStatement.md)           | `oo1` API 的结构化类型别名，被 `@sqlite.org/sqlite-wasm` 与 `@sqliteai/sqlite-wasm` 共用。                                                                                      |
| [Oo1Static](/api/rx-adapter-sqlite-core/interfaces/Oo1Static.md)                                 | sqlite-wasm 模块导出对象的最小契约：capi、oo1 命名空间与版本信息。                                                                                                              |
| [OpfsOpenRetryOptions](/api/rx-adapter-sqlite-core/interfaces/OpfsOpenRetryOptions.md)           | [openOpfsWithRetry](/api/rx-adapter-sqlite-core/functions/openOpfsWithRetry.md) 的选项。                                                                                        |
| [RelationPair](/api/rx-adapter-sqlite-core/interfaces/RelationPair.md)                           | 关系路径上的一段：关系所属实体的 metadata 与关系本身                                                                                                                            |
| [RuleGroupJoinOptions](/api/rx-adapter-sqlite-core/interfaces/RuleGroupJoinOptions.md)           | JOIN 规划选项                                                                                                                                                                   |
| [RuleScope](/api/rx-adapter-sqlite-core/interfaces/RuleScope.md)                                 | 规则编译所在的查询层                                                                                                                                                            |
| [SqliteBackend](/api/rx-adapter-sqlite-core/interfaces/SqliteBackend.md)                         | SQLite WASM 后端实现的抽象接口。                                                                                                                                                |
| [SqliteBackendOptions](/api/rx-adapter-sqlite-core/interfaces/SqliteBackendOptions.md)           | 打开 SQLite 后端的选项                                                                                                                                                          |
| [SqliteBackupInput](/api/rx-adapter-sqlite-core/interfaces/SqliteBackupInput.md)                 | 备份一次需要的全部上下文。                                                                                                                                                      |
| [SqliteBaseOptions](/api/rx-adapter-sqlite-core/interfaces/SqliteBaseOptions.md)                 | SQLite 适配器的基础选项（与后端无关）。                                                                                                                                         |
| [SqliteBlankDatabase](/api/rx-adapter-sqlite-core/interfaces/SqliteBlankDatabase.md)             | [SqliteClientLike.describeBlankDatabase](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md#describeblankdatabase) 的结果。                                             |
| [SqliteChangeErrorEvent](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeErrorEvent.md)       | 变更处理失败事件                                                                                                                                                                |
| [SqliteChangeEvent](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeEvent.md)                 | SQLite 变更事件接口                                                                                                                                                             |
| [SqliteClientLike](/api/rx-adapter-sqlite-core/interfaces/SqliteClientLike.md)                   | SQLite 适配器的最小客户端接口。 wa-sqlite 的 SqliteClient 与 sqliteai 的 SqliteaiClient 都满足该契约。                                                                          |
| [SqliteData](/api/rx-adapter-sqlite-core/interfaces/SqliteData.md)                               | 单个结果集，包含列名与行数据                                                                                                                                                    |
| [SqliteExecResult](/api/rx-adapter-sqlite-core/interfaces/SqliteExecResult.md)                   | 通过后端执行 SQL 的结果                                                                                                                                                         |
| [SqliteRestoreInput](/api/rx-adapter-sqlite-core/interfaces/SqliteRestoreInput.md)               | 恢复一次需要的全部上下文，由 adapter 提供。                                                                                                                                     |
| [SqliteRestoreOptions](/api/rx-adapter-sqlite-core/interfaces/SqliteRestoreOptions.md)           | SQLite 恢复选项。                                                                                                                                                               |
| [SqliteRestoreOutcome](/api/rx-adapter-sqlite-core/interfaces/SqliteRestoreOutcome.md)           | [restoreSqliteDatabase](/api/rx-adapter-sqlite-core/functions/restoreSqliteDatabase.md) 的结果。                                                                                |
| [SqliteStatement](/api/rx-adapter-sqlite-core/interfaces/SqliteStatement.md)                     | 一条待执行的 SQL 语句及其绑定参数。                                                                                                                                             |
| [SqliteSuccessResult](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md)             | 带耗时信息的 SQLite 查询结果                                                                                                                                                    |
| [SwitchVersionSqlItem](/api/rx-adapter-sqlite-core/interfaces/SwitchVersionSqlItem.md)           | 版本切换中某一类操作（删除/插入/更新）的 SQL 集合及其变更记录。                                                                                                                 |
| [SwitchVersionSqlResult](/api/rx-adapter-sqlite-core/interfaces/SwitchVersionSqlResult.md)       | 版本切换生成的完整 SQL 结果：按删除/插入/更新三类分组。                                                                                                                         |

## Type Aliases

| Type Alias                                                                                               | Description                                                                                             |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [BuildRuleGroupFn](/api/rx-adapter-sqlite-core/type-aliases/BuildRuleGroupFn.md)                         | `buildRuleGroup` 的函数形态：EXISTS 子查询递归编译 where 时回调它                                       |
| [OpfsFallback](/api/rx-adapter-sqlite-core/type-aliases/OpfsFallback.md)                                 | 当 OPFS 后端数据库无法打开时的行为（例如浏览器不支持 `Atomics.wait`、 缺少 `crossOriginIsolated` 等）。 |
| [RowId](/api/rx-adapter-sqlite-core/type-aliases/RowId.md)                                               | SQLite rowId 类型（bigint）                                                                             |
| [SqlExecutor](/api/rx-adapter-sqlite-core/type-aliases/SqlExecutor.md)                                   | 能直发 SQL 的事务门面。                                                                                 |
| [SqliteBackupStorage](/api/rx-adapter-sqlite-core/type-aliases/SqliteBackupStorage.md)                   | adapter 当前配置对应的存储后端，决定能否备份 / 恢复以及恢复走哪条路径。                                 |
| [SqliteChangeErrorListener](/api/rx-adapter-sqlite-core/type-aliases/SqliteChangeErrorListener.md)       | [SqliteChangeErrorEvent](/api/rx-adapter-sqlite-core/interfaces/SqliteChangeErrorEvent.md) 的监听器     |
| [SqliteChangeErrorPhase](/api/rx-adapter-sqlite-core/type-aliases/SqliteChangeErrorPhase.md)             | 变更处理失败的阶段                                                                                      |
| [SQLiteCompatibleType](/api/rx-adapter-sqlite-core/type-aliases/SQLiteCompatibleType.md)                 | SQLite 参数绑定所兼容的数据类型                                                                         |
| [SqliteDataType](/api/rx-adapter-sqlite-core/type-aliases/SqliteDataType.md)                             | SQLite 数据类型名                                                                                       |
| [SqliteRestoreStage](/api/rx-adapter-sqlite-core/type-aliases/SqliteRestoreStage.md)                     | 恢复进行到的阶段，按顺序各触发一次。                                                                    |
| [SqliteResult](/api/rx-adapter-sqlite-core/type-aliases/SqliteResult.md)                                 | SqliteSuccessResult 的别名                                                                              |
| [SqliteSupportedBackupStorage](/api/rx-adapter-sqlite-core/type-aliases/SqliteSupportedBackupStorage.md) | 已交付备份与恢复的存储后端。                                                                            |
| [TransactionFun](/api/rx-adapter-sqlite-core/type-aliases/TransactionFun.md)                             | 事务回调。                                                                                              |
| [UpdateHookCallback](/api/rx-adapter-sqlite-core/type-aliases/UpdateHookCallback.md)                     | SQLite update_hook 通知回调                                                                             |

## Variables

| Variable                                                                                                             | Description                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BATCH\_TIMEOUT](/api/rx-adapter-sqlite-core/variables/BATCH_TIMEOUT.md)                                             | 变更事件批处理超时档位（毫秒）。 越短延迟越低但 CPU 唤醒越频繁；越长越省电但 UI 响应延后。 - `IMMEDIATE` (0): 同步派发，仅在测试场景使用 - `FAST` (4): 约一帧内合并 - `BALANCED` (16): 默认值，约一帧（60fps） - `POWER_SAVE` (50): 移动端 / 后台场景 |
| [DEFAULT\_BATCH\_TIMEOUT](/api/rx-adapter-sqlite-core/variables/DEFAULT_BATCH_TIMEOUT.md)                            | 默认批处理超时（毫秒），约一帧 60fps。                                                                                                                                                                                                                |
| [DEFAULT\_CACHE\_SIZE\_KB](/api/rx-adapter-sqlite-core/variables/DEFAULT_CACHE_SIZE_KB.md)                           | 默认 SQLite 页缓存大小（KB），50 MB。                                                                                                                                                                                                                 |
| [deserializeFromEnvelope](/api/rx-adapter-sqlite-core/variables/deserializeFromEnvelope.md)                          | 按持久化时的属性类型把已认证明文字节还原为业务值。                                                                                                                                                                                                    |
| [envelopePlaintextPatches](/api/rx-adapter-sqlite-core/variables/envelopePlaintextPatches.md)                        | 遍历明文补丁的顶层键；对于 `entity.encryptedPropertyMap` 中存在的键， 将值替换为 `keyring.encrypt` 生成的信封字符串。未加密的键直接复制。                                                                                                             |
| [FTS\_BIGRAM\_SQL\_FUNCTION](/api/rx-adapter-sqlite-core/variables/FTS_BIGRAM_SQL_FUNCTION.md)                       | 注册到 SQLite 的索引侧变换函数名，trigger 与 backfill 共用。                                                                                                                                                                                          |
| [FTS\_BIGRAM\_SQL\_FUNCTION\_NAMES](/api/rx-adapter-sqlite-core/variables/FTS_BIGRAM_SQL_FUNCTION_NAMES.md)          | 客户端要以同一份实现注册的全部函数名：现名，以及改名之前的旧名。                                                                                                                                                                                      |
| [MAIN\_RULE\_SCOPE](/api/rx-adapter-sqlite-core/variables/MAIN_RULE_SCOPE.md)                                        | 顶层查询（`FROM <table> _`）的规则作用域                                                                                                                                                                                                              |
| [MAIN\_TABLE\_ALIAS](/api/rx-adapter-sqlite-core/variables/MAIN_TABLE_ALIAS.md)                                      | 表别名相关的**叶子**工具模块                                                                                                                                                                                                                          |
| [MAX\_BATCH\_WAIT\_MS](/api/rx-adapter-sqlite-core/variables/MAX_BATCH_WAIT_MS.md)                                   | 批处理事件强制 flush 的硬上限（毫秒）。                                                                                                                                                                                                               |
| [normalizeCreateEntity](/api/rx-adapter-sqlite-core/variables/normalizeCreateEntity.md)                              | 规范化创建数据（过滤未赋值字段）。                                                                                                                                                                                                                    |
| [normalizeUpdateEntity](/api/rx-adapter-sqlite-core/variables/normalizeUpdateEntity.md)                              | 规范化更新数据并过滤 readonly 字段。                                                                                                                                                                                                                  |
| [ROWID](/api/rx-adapter-sqlite-core/variables/ROWID.md)                                                              | sqlite 行 id 列名                                                                                                                                                                                                                                     |
| [serializeForEnvelope](/api/rx-adapter-sqlite-core/variables/serializeForEnvelope.md)                                | 按属性类型把单个非空业务值编码为信封明文字节。                                                                                                                                                                                                        |
| [SQLITE\_BACKUP\_ENGINE](/api/rx-adapter-sqlite-core/variables/SQLITE_BACKUP_ENGINE.md)                              | 归档里记录的引擎名。                                                                                                                                                                                                                                  |
| [SQLITE\_BACKUP\_ENGINE\_COMPATIBILITY](/api/rx-adapter-sqlite-core/variables/SQLITE_BACKUP_ENGINE_COMPATIBILITY.md) | 引擎数据兼容键。                                                                                                                                                                                                                                      |
| [SQLITE\_BACKUP\_LOCK\_TIMEOUT\_MS](/api/rx-adapter-sqlite-core/variables/SQLITE_BACKUP_LOCK_TIMEOUT_MS.md)          | AiaoRxBackupOptions.lockTimeoutMs 的默认值。                                                                                                                                                                                                          |
| [SQLITE\_MAX\_BIND\_VARIABLES](/api/rx-adapter-sqlite-core/variables/SQLITE_MAX_BIND_VARIABLES.md)                   | -                                                                                                                                                                                                                                                     |
| [unenvelopePlaintextPatches](/api/rx-adapter-sqlite-core/variables/unenvelopePlaintextPatches.md)                    | `envelopePlaintextPatches` 的逆操作：将顶层信封字符串解密回明文。 应用于 undo/redo 的 `inversePatch` 时使用。                                                                                                                                         |
| [WAL\_AUTOCHECKPOINT\_PAGES](/api/rx-adapter-sqlite-core/variables/WAL_AUTOCHECKPOINT_PAGES.md)                      | WAL 模式下自动 checkpoint 的页阈值。                                                                                                                                                                                                                  |
| [WATCH\_TABLES](/api/rx-adapter-sqlite-core/variables/WATCH_TABLES.md)                                               | 触发实体事件派发的系统表集合。 仅这三张表的 update_hook 事件会被上抛为 AiaoRxChange / AiaoRxBranch / AiaoRxMigration 事件。                                                                                                                           |

## Functions

| Function                                                                                                                    | Description                                                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [aiaoRxColumnTypeToSqliteType](/api/rx-adapter-sqlite-core/functions/aiaoRxColumnTypeToSqliteType.md)                       | 将 AiaoRx 属性类型转换为 SQLite 数据类型                                                                                                                         |
| [assertLoadOptionsTransferable](/api/rx-adapter-sqlite-core/functions/assertLoadOptionsTransferable.md)                     | 断言即将跨 worker 传递的 load options 可被结构化克隆。                                                                                                           |
| [assertOo1Static](/api/rx-adapter-sqlite-core/functions/assertOo1Static.md)                                                 | 断言第三方 sqlite-wasm 初始化结果满足共享 oo1 客户端的最小运行时契约。                                                                                           |
| [assertQueryCacheRowContract](/api/rx-adapter-sqlite-core/functions/assertQueryCacheRowContract.md)                         | 落地前校验远端行的列集，不合契约就 fail-fast。                                                                                                                   |
| [build\_order\_by](/api/rx-adapter-sqlite-core/functions/build_order_by.md)                                                 | 构建排序 SQL                                                                                                                                                     |
| [build\_rule](/api/rx-adapter-sqlite-core/functions/build_rule.md)                                                          | 生成 rule sql 查询条件                                                                                                                                           |
| [build\_rule\_group\_join](/api/rx-adapter-sqlite-core/functions/build_rule_group_join.md)                                  | 计算查询需要的 JOIN 字符串                                                                                                                                       |
| [build\_substring\_condition](/api/rx-adapter-sqlite-core/functions/build_substring_condition.md)                           | 生成子串类操作符的 SQL 条件                                                                                                                                      |
| [buildCreateFtsTableSql](/api/rx-adapter-sqlite-core/functions/buildCreateFtsTableSql.md)                                   | 生成单个 collection 的 FTS5 外部内容虚拟表 DDL。                                                                                                                 |
| [buildFtsTriggersSql](/api/rx-adapter-sqlite-core/functions/buildFtsTriggersSql.md)                                         | 生成 FTS5 同步 trigger 三件套（`_ai` / `_ad` / `_au`）。                                                                                                         |
| [buildOo1InitOptions](/api/rx-adapter-sqlite-core/functions/buildOo1InitOptions.md)                                         | 从 `Oo1LoadOptions` 构造 Emscripten 模块初始化对象（喂给 `sqlite3InitModule`）。                                                                                 |
| [buildRuleGroup](/api/rx-adapter-sqlite-core/functions/buildRuleGroup.md)                                                   | 生成 ruleGroup sql 查询条件                                                                                                                                      |
| [cleanupIncompleteSqliteRestore](/api/rx-adapter-sqlite-core/functions/cleanupIncompleteSqliteRestore.md)                   | 清理一次没做完的恢复（页面在恢复中途关闭、或恢复失败后清理本身也失败）。                                                                                         |
| [compileCjkToken](/api/rx-adapter-sqlite-core/functions/compileCjkToken.md)                                                 | 查询侧变换：把一个查询 token 编译成 FTS5 MATCH 片段。                                                                                                            |
| [convertSwitchResultToSql](/api/rx-adapter-sqlite-core/functions/convertSwitchResultToSql.md)                               | -                                                                                                                                                                |
| [count\_sql](/api/rx-adapter-sqlite-core/functions/count_sql.md)                                                            | 生成 count 查询                                                                                                                                                  |
| [create\_table\_sql](/api/rx-adapter-sqlite-core/functions/create_table_sql.md)                                             | 计算创建表的 sql                                                                                                                                                 |
| [create\_tables\_sql](/api/rx-adapter-sqlite-core/functions/create_tables_sql.md)                                           | 生成多张创建表的 SQL                                                                                                                                             |
| [defaultPrintErr](/api/rx-adapter-sqlite-core/functions/defaultPrintErr.md)                                                 | 默认 `printErr` 实现：过滤掉已知噪音后转发到 `console.error`。                                                                                                   |
| [defaultWarn](/api/rx-adapter-sqlite-core/functions/defaultWarn.md)                                                         | 默认 warn 实现：过滤掉已知噪音后转发到 `console.warn`。                                                                                                          |
| [deleteIndexedDatabase](/api/rx-adapter-sqlite-core/functions/deleteIndexedDatabase.md)                                     | 删一个 IndexedDB 库；库不存在时什么都不做。                                                                                                                      |
| [describeSqliteDatabase](/api/rx-adapter-sqlite-core/functions/describeSqliteDatabase.md)                                   | 描述一个库的结构与全部行，供恢复判断目标是否「恰好等于新建空库」。                                                                                               |
| [dispatch\_switch\_events](/api/rx-adapter-sqlite-core/functions/dispatch_switch_events.md)                                 | 发送 switch 操作对应的本地事件                                                                                                                                   |
| [execute\_switch\_actions](/api/rx-adapter-sqlite-core/functions/execute_switch_actions.md)                                 | 执行 SwitchVersionSqlResult 中的 SQL 操作并发送事件                                                                                                              |
| [executeOo1Helper](/api/rx-adapter-sqlite-core/functions/executeOo1Helper.md)                                               | 适用于任何 `oo1.DB` 风格运行时的 SQL 执行助手。                                                                                                                  |
| [find\_by\_row\_ids\_sql](/api/rx-adapter-sqlite-core/functions/find_by_row_ids_sql.md)                                     | 生成 findByRowIds 查询                                                                                                                                           |
| [find\_sql](/api/rx-adapter-sqlite-core/functions/find_sql.md)                                                              | 生成 find 查询                                                                                                                                                   |
| [format\_table\_alias](/api/rx-adapter-sqlite-core/functions/format_table_alias.md)                                         | -                                                                                                                                                                |
| [generate\_entity\_count\_ancestors\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_count_ancestors_sql.md)     | 查询祖先节点数量                                                                                                                                                 |
| [generate\_entity\_count\_descendants\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_count_descendants_sql.md) | 查询子孙节点数量                                                                                                                                                 |
| [generate\_entity\_delete\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_delete_sql.md)                        | 生成删除实体的 sql 语句                                                                                                                                          |
| [generate\_entity\_deletes\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_deletes_sql.md)                      | 生成批量删除实体的 SQL 语句                                                                                                                                      |
| [generate\_entity\_find\_ancestors\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_find_ancestors_sql.md)       | 查询祖先节点                                                                                                                                                     |
| [generate\_entity\_find\_descendants\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_find_descendants_sql.md)   | 查询子孙节点                                                                                                                                                     |
| [generate\_entity\_insert\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_insert_sql.md)                        | 生成创建实体的 sql 语句                                                                                                                                          |
| [generate\_entity\_inserts\_sql](/api/rx-adapter-sqlite-core/functions/generate_entity_inserts_sql.md)                      | 生成批量创建实体的参数化 SQL                                                                                                                                     |
| [generate\_sql](/api/rx-adapter-sqlite-core/functions/generate_sql.md)                                                      | 生成 SQL 查询语句                                                                                                                                                |
| [generate\_table\_set\_trigger\_sql](/api/rx-adapter-sqlite-core/functions/generate_table_set_trigger_sql.md)               | 只重建一套表的变更触发器：表集与分支都由调用方给，不碰分支表。                                                                                                   |
| [generate\_table\_trigger\_sql](/api/rx-adapter-sqlite-core/functions/generate_table_trigger_sql.md)                        | 生成表的触发器                                                                                                                                                   |
| [generate\_tree\_sql](/api/rx-adapter-sqlite-core/functions/generate_tree_sql.md)                                           | 生成树查询                                                                                                                                                       |
| [generateSwitchBranchSql](/api/rx-adapter-sqlite-core/functions/generateSwitchBranchSql.md)                                 | 生成切换分支的 SQL 语句（[generateSwitchBranchStatements](/api/rx-adapter-sqlite-core/functions/generateSwitchBranchStatements.md) 拼成的一整段）。              |
| [generateSwitchBranchStatements](/api/rx-adapter-sqlite-core/functions/generateSwitchBranchStatements.md)                   | 生成切换分支要执行的 SQL 语句序列，按执行顺序返回。                                                                                                              |
| [get\_cached\_regexp](/api/rx-adapter-sqlite-core/functions/get_cached_regexp.md)                                           | 带 LRU-ish 缓存的 RegExp 工厂，供 SQLite `regexp` / `regexp_replace` 自定义函数复用。                                                                            |
| [get\_field\_sql](/api/rx-adapter-sqlite-core/functions/get_field_sql.md)                                                   | 获取字段的 SQL 表示                                                                                                                                              |
| [get\_init\_sql](/api/rx-adapter-sqlite-core/functions/get_init_sql.md)                                                     | 生成数据库连接初始化 PRAGMA SQL。                                                                                                                                |
| [get\_or\_create\_relation\_alias](/api/rx-adapter-sqlite-core/functions/get_or_create_relation_alias.md)                   | -                                                                                                                                                                |
| [get\_persistent\_db\_file\_name](/api/rx-adapter-sqlite-core/functions/get_persistent_db_file_name.md)                     | 标准化数据库名为持久化文件路径。                                                                                                                                 |
| [get\_relation\_key](/api/rx-adapter-sqlite-core/functions/get_relation_key.md)                                             | 获取关系键                                                                                                                                                       |
| [get\_rule\_value](/api/rx-adapter-sqlite-core/functions/get_rule_value.md)                                                 | 获取规则值的 SQL 表示                                                                                                                                            |
| [get\_sql\_operator](/api/rx-adapter-sqlite-core/functions/get_sql_operator.md)                                             | 获取SQL操作符                                                                                                                                                    |
| [get\_sql\_value](/api/rx-adapter-sqlite-core/functions/get_sql_value.md)                                                   | 获取 SQL 值表示                                                                                                                                                  |
| [get\_sql\_with\_params](/api/rx-adapter-sqlite-core/functions/get_sql_with_params.md)                                      | 将 SQL 模板和参数合并为完整 SQL                                                                                                                                  |
| [get\_storage\_object\_name](/api/rx-adapter-sqlite-core/functions/get_storage_object_name.md)                              | 库级约束对象（条件唯一索引、区间排他约束）在给定表集里的对象名。                                                                                                 |
| [get\_table\_name](/api/rx-adapter-sqlite-core/functions/get_table_name.md)                                                 | 拼主表集的物理名：`<命名空间>$<逻辑名>`。                                                                                                                        |
| [get\_table\_name\_by\_entity\_type](/api/rx-adapter-sqlite-core/functions/get_table_name_by_entity_type.md)                | 实体在给定表集里的物理表名。                                                                                                                                     |
| [get\_table\_name\_by\_metadata](/api/rx-adapter-sqlite-core/functions/get_table_name_by_metadata.md)                       | 实体在给定表集里的物理表名。                                                                                                                                     |
| [get\_table\_name\_info](/api/rx-adapter-sqlite-core/functions/get_table_name_info.md)                                      | 把物理名拆回 `[命名空间, 其余部分]`：从第一个 `$` 处切开，没有 `$` 时命名空间为空串。                                                                            |
| [getAiaoRxChangeEventType](/api/rx-adapter-sqlite-core/functions/getAiaoRxChangeEventType.md)                               | 把 SQLite 变更类型映射成 AiaoRx 变更事件字符串                                                                                                                   |
| [getEntityObjectFromResult](/api/rx-adapter-sqlite-core/functions/getEntityObjectFromResult.md)                             | 从查询结果行创建实体对象                                                                                                                                         |
| [getTableColumnIndexName](/api/rx-adapter-sqlite-core/functions/getTableColumnIndexName.md)                                 | 列（或关系列）索引名：`idx_<物理表名>_<属性名>`，跟着物理表名走，所以各套天然不撞。                                                                              |
| [handle\_array\_in](/api/rx-adapter-sqlite-core/functions/handle_array_in.md)                                               | 处理数组字段的 in/notIn 查询                                                                                                                                     |
| [handle\_exists](/api/rx-adapter-sqlite-core/functions/handle_exists.md)                                                    | 处理 EXISTS/NOT EXISTS 操作符                                                                                                                                    |
| [handle\_flatmap\_contains](/api/rx-adapter-sqlite-core/functions/handle_flatmap_contains.md)                               | 处理 keyValue 字段的 contains/notContains 查询                                                                                                                   |
| [handle\_rx\_change](/api/rx-adapter-sqlite-core/functions/handle_rx_change.md)                                             | 处理 SQLite 变更事件，将 update_hook 触发的行变更转换为 AiaoRx 实体事件。                                                                                        |
| [hasCjk](/api/rx-adapter-sqlite-core/functions/hasCjk.md)                                                                   | 判断字符串是否含有连续 CJK 文本。                                                                                                                                |
| [indexTextForFts](/api/rx-adapter-sqlite-core/functions/indexTextForFts.md)                                                 | 索引侧变换：把文本中的每段连续 CJK 替换为空格分隔的 unigram + bigram 序列。                                                                                      |
| [isOpfsAccessHandleBusy](/api/rx-adapter-sqlite-core/functions/isOpfsAccessHandleBusy.md)                                   | OPFS 根目录下的库文件此刻是否被别的上下文占着同步访问句柄。                                                                                                      |
| [isReadOnlyStatement](/api/rx-adapter-sqlite-core/functions/isReadOnlyStatement.md)                                         | 判断语句是否为纯读（SELECT / EXPLAIN）。                                                                                                                         |
| [isSameOo1LoadConfig](/api/rx-adapter-sqlite-core/functions/isSameOo1LoadConfig.md)                                         | 两次加载是否指向同一个 WASM 模块。                                                                                                                               |
| [isSqlResultEmpty](/api/rx-adapter-sqlite-core/functions/isSqlResultEmpty.md)                                               | 检查 sqlite 结果是否为空                                                                                                                                         |
| [isTableExistedSql](/api/rx-adapter-sqlite-core/functions/isTableExistedSql.md)                                             | 检查 sqlite 表是否存在                                                                                                                                           |
| [normalizeSingleStatementSql](/api/rx-adapter-sqlite-core/functions/normalizeSingleStatementSql.md)                         | 去除末尾分号与空白，便于后续判断是否为单语句。                                                                                                                   |
| [openOpfsWithRetry](/api/rx-adapter-sqlite-core/functions/openOpfsWithRetry.md)                                             | 打开 OPFS 库；打开失败码为 `SQLITE_CANTOPEN`、或新建 VFS 时撞上没关的临时句柄时，按退避序列重试。 VFS 已等待超时时，先探测句柄是否释放，确认后最多重新打开一次。 |
| [process\_relation\_joins](/api/rx-adapter-sqlite-core/functions/process_relation_joins.md)                                 | 处理关系字段的 JOIN                                                                                                                                              |
| [quote\_sql\_identifier](/api/rx-adapter-sqlite-core/functions/quote_sql_identifier.md)                                     | 将标识符（表名、列名、触发器名等）转义为双引号引用的 SQL 标识符。                                                                                                |
| [readCurrentBranchId](/api/rx-adapter-sqlite-core/functions/readCurrentBranchId.md)                                         | 读当前分支 id（activated 优先，否则 main），供重建触发器使用。                                                                                                   |
| [releaseComlinkProxy](/api/rx-adapter-sqlite-core/functions/releaseComlinkProxy.md)                                         | 释放 Comlink 代理占用的 MessagePort。                                                                                                                            |
| [releaseOpfsCoopSyncHandles](/api/rx-adapter-sqlite-core/functions/releaseOpfsCoopSyncHandles.md)                           | 交出 `OPFSCoopSyncVFS` 留下的同步访问句柄与临时目录：库文件的句柄（包括此后才开出来的）、临时目录里的句柄， 再放开临时目录的锁（US-221）。                       |
| [remove\_all\_triggers\_sql](/api/rx-adapter-sqlite-core/functions/remove_all_triggers_sql.md)                              | 删掉一套表的全部变更触发器。                                                                                                                                     |
| [remove\_entity\_ids\_from\_cache](/api/rx-adapter-sqlite-core/functions/remove_entity_ids_from_cache.md)                   | 从缓存中移除已删除实体（按 id），并将其状态标记为 removed                                                                                                        |
| [removeOpfsFiles](/api/rx-adapter-sqlite-core/functions/removeOpfsFiles.md)                                                 | 删 OPFS 根目录下的一组文件；不存在的跳过。                                                                                                                       |
| [requiredQueryCacheColumns](/api/rx-adapter-sqlite-core/functions/requiredQueryCacheColumns.md)                             | 算出「远端行必须自带」的列：本地表上 NOT NULL 且**建表时拿不到默认值**的那些。                                                                                   |
| [resolve\_column\_name](/api/rx-adapter-sqlite-core/functions/resolve_column_name.md)                                       | 将 JS 属性名解析为数据库列名 如果 entityMetadata 存在，优先使用 columnName 支持嵌套路径，如 keyValue.string                                                      |
| [resolveLocateFile](/api/rx-adapter-sqlite-core/functions/resolveLocateFile.md)                                             | 解析 Emscripten `locateFile` 钩子。                                                                                                                              |
| [restoreSqliteDatabase](/api/rx-adapter-sqlite-core/functions/restoreSqliteDatabase.md)                                     | 把 [writeSqliteBackup](/api/rx-adapter-sqlite-core/functions/writeSqliteBackup.md) 产出的归档恢复进一个空的 SQLite 库。                                          |
| [rewriteOpfsProxyWorkerUrl](/api/rx-adapter-sqlite-core/functions/rewriteOpfsProxyWorkerUrl.md)                             | 把 sqlite3 内置的 OPFS proxy worker URL 重写到用户提供的路径。                                                                                                   |
| [rx\_adapter\_mutations](/api/rx-adapter-sqlite-core/functions/rx_adapter_mutations.md)                                     | -                                                                                                                                                                |
| [shouldIgnoreSqliteMessage](/api/rx-adapter-sqlite-core/functions/shouldIgnoreSqliteMessage.md)                             | 判断 SQLite 输出是否属于已知可忽略噪音（如 OPFS 主线程降级提示）。                                                                                               |
| [shouldUsePreparedStatementPath](/api/rx-adapter-sqlite-core/functions/shouldUsePreparedStatementPath.md)                   | 判断是否应当走 prepared statement 路径（而非批量 exec）。                                                                                                        |
| [sqliteStorageLockName](/api/rx-adapter-sqlite-core/functions/sqliteStorageLockName.md)                                     | 保护同一份 SQLite 持久化库的锁名。                                                                                                                               |
| [switch\_branch](/api/rx-adapter-sqlite-core/functions/switch_branch.md)                                                    | 切换当前活跃分支并应用所需的数据迁移。                                                                                                                           |
| [toOo1LoadFingerprint](/api/rx-adapter-sqlite-core/functions/toOo1LoadFingerprint.md)                                       | 从加载选项算出 [Oo1LoadFingerprint](/api/rx-adapter-sqlite-core/interfaces/Oo1LoadFingerprint.md)。                                                              |
| [transaction\_sqlite\_result](/api/rx-adapter-sqlite-core/functions/transaction_sqlite_result.md)                           | 处理 SQLite 事务结果，返回实体数组                                                                                                                               |
| [transformEntityValueSqliteToJs](/api/rx-adapter-sqlite-core/functions/transformEntityValueSqliteToJs.md)                   | 将 SQLite 实体值转换为 JS 对象值                                                                                                                                 |
| [transformEntityValueToSql](/api/rx-adapter-sqlite-core/functions/transformEntityValueToSql.md)                             | 将实体值转换为 SQLite 格式                                                                                                                                       |
| [transformValueJsToSqlite](/api/rx-adapter-sqlite-core/functions/transformValueJsToSqlite.md)                               | 将 JS 类型值转换为 SQLite 兼容类型                                                                                                                               |
| [transformValueSqliteToJs](/api/rx-adapter-sqlite-core/functions/transformValueSqliteToJs.md)                               | 将 SQLite 类型值转换为 JS 类型                                                                                                                                   |
| [try\_process\_relation\_flatmap](/api/rx-adapter-sqlite-core/functions/try_process_relation_flatmap.md)                    | 处理关系上的 keyValue 字段                                                                                                                                       |
| [try\_resolve\_relation\_path](/api/rx-adapter-sqlite-core/functions/try_resolve_relation_path.md)                          | -                                                                                                                                                                |
| [update\_entity\_from\_sqlite\_result](/api/rx-adapter-sqlite-core/functions/update_entity_from_sqlite_result.md)           | 更新实体缓存 只更新已有的实体，委托给 transaction_sqlite_result                                                                                                  |
| [update\_sql](/api/rx-adapter-sqlite-core/functions/update_sql.md)                                                          | -                                                                                                                                                                |
| [validateSqliteNumericOption](/api/rx-adapter-sqlite-core/functions/validateSqliteNumericOption.md)                         | 校验 SQLite 客户端的整数数值选项。                                                                                                                               |
| [withGlobalOo1LoadLock](/api/rx-adapter-sqlite-core/functions/withGlobalOo1LoadLock.md)                                     | 将一次完整的 oo1 模块加载串行化到全局唯一通道。                                                                                                                  |
| [withPatchedOpfsProxyWorker](/api/rx-adapter-sqlite-core/functions/withPatchedOpfsProxyWorker.md)                           | 用 Proxy 临时替换 `globalThis.Worker`，把 OPFS proxy worker 的脚本 URL 重写到 `opfsProxyPath`。                                                                  |
| [withSqliteApiConfig](/api/rx-adapter-sqlite-core/functions/withSqliteApiConfig.md)                                         | 临时设置 `globalThis.sqlite3ApiConfig`，执行 `run` 后恢复原值。                                                                                                  |
| [withTriggersDisabled](/api/rx-adapter-sqlite-core/functions/withTriggersDisabled.md)                                       | 在触发器停用的窗口内执行一段写入：删触发器 → 跑 `body` → 重建触发器。                                                                                            |
| [wrapWithComlink](/api/rx-adapter-sqlite-core/functions/wrapWithComlink.md)                                                 | 提供 Worker/SharedWorker 选项时使用 Comlink 包装客户端，否则返回直接客户端。                                                                                     |
| [wrapWithComlinkEndpoint](/api/rx-adapter-sqlite-core/functions/wrapWithComlinkEndpoint.md)                                 | 为一次客户端连接创建独立的 Comlink 子端口。                                                                                                                      |
| [writeSqliteBackup](/api/rx-adapter-sqlite-core/functions/writeSqliteBackup.md)                                             | 把已连接的 SQLite 库写成一份归档。                                                                                                                               |
