# rx-adapter-wa-sqlite

Run browser-local SQLite with the `wa-sqlite` WebAssembly engine. `IDBBatchAtomicVFS` is the supported default for persistent, transactional IndexedDB storage.

```sh
pnpm add @aiao/rx @aiao/rx-adapter-wa-sqlite rxjs
```

The package ships the `wa-sqlite` engine. Copy `@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm` into your static assets and serve it at `/wa-sqlite/wa-sqlite-async.wasm`. The JavaScript loader and the WASM binary must match, so do not mix in a binary from an upstream release. `@aiao/rx-adapter-wa-sqlite/wa-sqlite.wasm` is the one for the synchronous VFS options. With Vite, `import wasmPath from '@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm?url'` saves the copy.

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

const rx = new AiaoRx({
  dbName: 'app',
  context: { userId: 'current-user' },
  entities: [],
  sync: {
    local: { adapter: 'wa-sqlite' },
    type: SyncType.None
  }
});

rx.adapter(
  'wa-sqlite',
  db =>
    new AiaoRxAdapterWaSqlite(db, {
      vfs: 'IDBBatchAtomicVFS',
      async: true,
      wasmPath: '/wa-sqlite/wa-sqlite-async.wasm'
    })
);

await rx.connect('wa-sqlite');
```

`MemoryVFS` and `MemoryAsyncVFS` are for tests. OPFS-backed VFS options are experimental and have individual worker requirements. Pass `worker` with `workerInstance` or `sharedWorker` with `sharedWorkerInstance`. The caller owns the worker lifecycle. Inspect the exported `WA_SQLITE_VFS_LIST` for the supported configurations.

The engine files come unchanged from an immutable upstream `wa-sqlite` commit. The MIT license of `wa-sqlite` is included in `LICENSE`. Backup and restore use the shared SQLite adapter contracts. [Browser setup](https://docs.aiao.io/en/docs/getting-started/install) · [SQLite core](/api/rx-adapter-sqlite-core/README.md)

[简体中文](https://github.com/aiao-io/aiao/blob/main/packages/rx-adapter-wa-sqlite/README.zh-CN.md)

## Fileoverview

`@aiao/rx-adapter-wa-sqlite` 包入口。

浏览器侧 wa-sqlite（rhashimoto/wa-sqlite）适配器；同时承担 sqlite-wasm
适配器的**基线实现** —— 两者继承同一 `AiaoRxAdapterSqliteBase`，通过不同的
`createSqliteClient` / VFS 加载逻辑派生。

入口分层：

- core 共享类型与函数（从 `@aiao/rx-adapter-sqlite-core` 再导出）
- wa-sqlite 适配器主体 `AiaoRxAdapterWaSqlite`（同时以 `AiaoRxAdapterSqlite` 别名导出，便于 sqlite-wasm / wa-sqlite 共享代码路径）
- 客户端 `WaSqliteClient`，负责 SQLite 连接、变更拦截与批量派发
- 加载工具 `waSqliteLoad`：按 VFS 选型懒加载 `wa-sqlite`/wasm 产物

## Classes

| Class                                                                                     | Description                |
| ----------------------------------------------------------------------------------------- | -------------------------- |
| [AiaoRxAdapterSqlite](/api/rx-adapter-wa-sqlite/classes/AiaoRxAdapterSqlite.md)           | 浏览器 wa-sqlite 适配器。  |
| [AiaoRxAdapterSqliteError](/api/rx-adapter-wa-sqlite/classes/AiaoRxAdapterSqliteError.md) | AiaoRx SQLite 适配器错误类 |
| [SqliteClient](/api/rx-adapter-wa-sqlite/classes/SqliteClient.md)                         | 浏览器 wa-sqlite 客户端。  |
| [SqliteRepository](/api/rx-adapter-wa-sqlite/classes/SqliteRepository.md)                 | 操作实体仓库               |

## Interfaces

| Interface                                                                                              | Description                                                                                                        |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| [AiaoRxAdapterSqliteBase](/api/rx-adapter-wa-sqlite/interfaces/AiaoRxAdapterSqliteBase.md)             | 与后端无关的 SQLite adapter 基类。                                                                                 |
| [GenerateSqlResult](/api/rx-adapter-wa-sqlite/interfaces/GenerateSqlResult.md)                         | SQL 生成结果：完整的 SQL 语句与可选的参数绑定。                                                                    |
| [LoadedSqlite](/api/rx-adapter-wa-sqlite/interfaces/LoadedSqlite.md)                                   | [waSqliteLoad](/api/rx-adapter-wa-sqlite/functions/sqliteLoad.md) 的返回值：已初始化的 SQLite API 及其注册的 VFS。 |
| [ResolvedWaSqliteClientOptions](/api/rx-adapter-wa-sqlite/interfaces/ResolvedWaSqliteClientOptions.md) | wa-sqlite 客户端规范化后的运行参数。                                                                               |
| [SqliteOptions](/api/rx-adapter-wa-sqlite/interfaces/SqliteOptions.md)                                 | wa-sqlite 适配器配置。                                                                                             |
| [WaSqliteClientRuntime](/api/rx-adapter-wa-sqlite/interfaces/WaSqliteClientRuntime.md)                 | wa-sqlite 客户端的平台运行时。                                                                                     |
| [WaSqliteVfsConfig](/api/rx-adapter-wa-sqlite/interfaces/WaSqliteVfsConfig.md)                         | wa-sqlite VFS 的只读能力与加载配置。                                                                               |
| [WaSqliteVfsFactory](/api/rx-adapter-wa-sqlite/interfaces/WaSqliteVfsFactory.md)                       | 上游 example VFS 模块暴露的最小工厂结构。                                                                          |

## Type Aliases

| Type Alias                                                                                           | Description                                |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| [LoadModuleOptions](/api/rx-adapter-wa-sqlite/type-aliases/LoadModuleOptions.md)                     | wa-sqlite 模块加载与客户端初始化所需配置。 |
| [SqliteRepositoryConstructor](/api/rx-adapter-wa-sqlite/type-aliases/SqliteRepositoryConstructor.md) | SQLite 仓库构造函数类型。                  |
| [SupportVFS](/api/rx-adapter-wa-sqlite/type-aliases/SupportVFS.md)                                   | 支持的虚拟文件系统类型。                   |

## Variables

| Variable                                                                                                           | Description                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BATCH\_TIMEOUT](/api/rx-adapter-wa-sqlite/variables/BATCH_TIMEOUT.md)                                             | 变更事件批处理超时档位（毫秒）。 越短延迟越低但 CPU 唤醒越频繁；越长越省电但 UI 响应延后。 - `IMMEDIATE` (0): 同步派发，仅在测试场景使用 - `FAST` (4): 约一帧内合并 - `BALANCED` (16): 默认值，约一帧（60fps） - `POWER_SAVE` (50): 移动端 / 后台场景 |
| [buildRuleGroup](/api/rx-adapter-wa-sqlite/variables/buildRuleGroup.md)                                            | 生成 ruleGroup sql 查询条件                                                                                                                                                                                                                           |
| [ROWID](/api/rx-adapter-wa-sqlite/variables/ROWID.md)                                                              | sqlite 行 id 列名                                                                                                                                                                                                                                     |
| [sqliteGetTableName](/api/rx-adapter-wa-sqlite/variables/sqliteGetTableName.md)                                    | 拼主表集的物理名：`<命名空间>$<逻辑名>`。                                                                                                                                                                                                             |
| [sqliteGetTableNameByMetadata](/api/rx-adapter-wa-sqlite/variables/sqliteGetTableNameByMetadata.md)                | 实体在给定表集里的物理表名。                                                                                                                                                                                                                          |
| [WA\_SQLITE\_MAX\_DATABASE\_NAME\_BYTES](/api/rx-adapter-wa-sqlite/variables/WA_SQLITE_MAX_DATABASE_NAME_BYTES.md) | wa-sqlite 浏览器 VFS 接受的数据库名最大 UTF-8 字节数。                                                                                                                                                                                                |
| [WA\_SQLITE\_VFS\_LIST](/api/rx-adapter-wa-sqlite/variables/WA_SQLITE_VFS_LIST.md)                                 | wa-sqlite 支持的 VFS 及运行环境能力；数组、条目与嵌套选项均不可变。                                                                                                                                                                                   |

## Functions

| Function                                                                                        | Description                         |
| ----------------------------------------------------------------------------------------------- | ----------------------------------- |
| [assertWaSqliteDatabaseName](/api/rx-adapter-wa-sqlite/functions/assertWaSqliteDatabaseName.md) | 在加载浏览器 VFS 前校验数据库名。   |
| [sqliteLoad](/api/rx-adapter-wa-sqlite/functions/sqliteLoad.md)                                 | 加载 wa-sqlite 模块并注册选定 VFS。 |

## References

### AiaoRxAdapterWaSqlite \{#aiaorxadapterwasqlite\}

Renames and re-exports [AiaoRxAdapterSqlite](/api/rx-adapter-wa-sqlite/classes/AiaoRxAdapterSqlite.md)

---

### WaSqliteClient \{#wasqliteclient\}

Renames and re-exports [SqliteClient](/api/rx-adapter-wa-sqlite/classes/SqliteClient.md)

---

### waSqliteLoad \{#wasqliteload\}

Renames and re-exports [sqliteLoad](/api/rx-adapter-wa-sqlite/functions/sqliteLoad.md)

---

### WaSqliteOptions \{#wasqliteoptions\}

Renames and re-exports [SqliteOptions](/api/rx-adapter-wa-sqlite/interfaces/SqliteOptions.md)

---

### WaSqliteRepositoryConstructor \{#wasqliterepositoryconstructor\}

Renames and re-exports [SqliteRepositoryConstructor](/api/rx-adapter-wa-sqlite/type-aliases/SqliteRepositoryConstructor.md)
