# rx-adapter-sqlite

`@aiao/rx` 的官方 SQLite 适配器，基于 SQLite 官方 WASM 构建，为核心引擎提供 SQLite 存储后端。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-adapter-sqlite rxjs
```

## 用法

```typescript
import { createSqliteClient, AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite';
```

- `createSqliteClient`：创建 SQLite 客户端
- `AiaoRxAdapterSqlite`：接入 `@aiao/rx` 的适配器实现
- `sqliteLoad` / `resetSqliteLoadCache`：WASM 加载与缓存控制
- 类型：`SqliteOptions`、`SqliteLoadOptions`、`SqliteRepositoryConstructor` 等

适配器共享内核（表名解析、规则编译、基础 Repository）来自 [`@aiao/rx-adapter-sqlite-core`](/api/rx-adapter-sqlite-core/README.md)。

## 备份与恢复

`backup()` / `restore()` / `cleanupIncompleteRestore()` 由 [`@aiao/rx-adapter-sqlite-core`](/api/rx-adapter-sqlite-core/README.md) 提供，语义与错误码见那里。

| 配置                                 | 备份 / 恢复                                                                               |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| 不开 `opfs`                          | ✅ 内存库                                                                                 |
| `opfs: true`                         | ✅ OPFS，持久化 `journal_mode` 为 `delete`                                                |
| `opfs: true, opfsFallback: 'memory'` | ❌ `unsupported_combination`（`opfsFallback`）：OPFS 打不开时静默落到内存，恢复目标不确定 |

在 Worker 里跑时，每次连接租用 Worker 的一条独立子端口：恢复用一条连接写库，之后的 `connect()` 在同一个 Worker 上再开一条。
同一个 `workerInstance` 同一时间只借给一条连接：第二条并发连接会抛 `Worker transport already has an active SQLite client`。
直接调用 `createSqliteClient` 时，先 `await client.disconnect()`，再调用 `@aiao/rx-adapter-sqlite-core` 导出的
`releaseComlinkProxy(client)` 归还子端口，之后才能在同一个 Worker 上重连；适配器已在 `disconnect()` 内自动完成这一步。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 适配器与存储后端指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

## Classes

| Class                                                                                  | Description                                                   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [AiaoRxAdapterSqlite](/api/rx-adapter-sqlite/classes/AiaoRxAdapterSqlite.md)           | 基于官方 `@sqlite.org/sqlite-wasm` 的 AiaoRx 本地存储适配器。 |
| [AiaoRxAdapterSqliteError](/api/rx-adapter-sqlite/classes/AiaoRxAdapterSqliteError.md) | AiaoRx SQLite 适配器错误类                                    |
| [SqliteClient](/api/rx-adapter-sqlite/classes/SqliteClient.md)                         | 官方 sqlite-wasm 的 oo1 客户端。                              |
| [SqliteRepository](/api/rx-adapter-sqlite/classes/SqliteRepository.md)                 | 操作实体仓库                                                  |

## Interfaces

| Interface                                                                               | Description                                     |
| --------------------------------------------------------------------------------------- | ----------------------------------------------- |
| [AiaoRxAdapterSqliteBase](/api/rx-adapter-sqlite/interfaces/AiaoRxAdapterSqliteBase.md) | 与后端无关的 SQLite adapter 基类。              |
| [GenerateSqlResult](/api/rx-adapter-sqlite/interfaces/GenerateSqlResult.md)             | SQL 生成结果：完整的 SQL 语句与可选的参数绑定。 |
| [SqliteOfficialOptions](/api/rx-adapter-sqlite/interfaces/SqliteOfficialOptions.md)     | 官方 sqlite-wasm 适配器的完整选项。             |

## Type Aliases

| Type Alias                                                                                                        | Description                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| [SqliteLoadOptions](/api/rx-adapter-sqlite/type-aliases/SqliteLoadOptions.md)                                     | `sqliteLoad` 接受的运行时选项，不包含 worker 与 repository 配置。 |
| [SqliteOfficialRepositoryConstructor](/api/rx-adapter-sqlite/type-aliases/SqliteOfficialRepositoryConstructor.md) | 自定义 Repository 类的构造器签名。                                |

## Variables

| Variable                                                                                         | Description                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BATCH\_TIMEOUT](/api/rx-adapter-sqlite/variables/BATCH_TIMEOUT.md)                              | 变更事件批处理超时档位（毫秒）。 越短延迟越低但 CPU 唤醒越频繁；越长越省电但 UI 响应延后。 - `IMMEDIATE` (0): 同步派发，仅在测试场景使用 - `FAST` (4): 约一帧内合并 - `BALANCED` (16): 默认值，约一帧（60fps） - `POWER_SAVE` (50): 移动端 / 后台场景 |
| [buildRuleGroup](/api/rx-adapter-sqlite/variables/buildRuleGroup.md)                             | 生成 ruleGroup sql 查询条件                                                                                                                                                                                                                           |
| [ROWID](/api/rx-adapter-sqlite/variables/ROWID.md)                                               | sqlite 行 id 列名                                                                                                                                                                                                                                     |
| [sqliteGetTableName](/api/rx-adapter-sqlite/variables/sqliteGetTableName.md)                     | 拼主表集的物理名：`<命名空间>$<逻辑名>`。                                                                                                                                                                                                             |
| [sqliteGetTableNameByMetadata](/api/rx-adapter-sqlite/variables/sqliteGetTableNameByMetadata.md) | 实体在给定表集里的物理表名。                                                                                                                                                                                                                          |

## Functions

| Function                                                                         | Description                                                     |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| [createSqliteClient](/api/rx-adapter-sqlite/functions/createSqliteClient.md)     | 创建并初始化官方 sqlite-wasm 客户端。                           |
| [resetSqliteLoadCache](/api/rx-adapter-sqlite/functions/resetSqliteLoadCache.md) | 清除官方 sqlite-wasm 模块缓存；仅供需要隔离模块状态的测试调用。 |
| [sqliteLoad](/api/rx-adapter-sqlite/functions/sqliteLoad.md)                     | 加载并缓存官方 sqlite-wasm 的 oo1 模块。                        |

## References

### AiaoRxAdapterSqliteOfficial \{#aiaorxadaptersqliteofficial\}

Renames and re-exports [AiaoRxAdapterSqlite](/api/rx-adapter-sqlite/classes/AiaoRxAdapterSqlite.md)

---

### resetSqliteOfficialLoadCache \{#resetsqliteofficialloadcache\}

Renames and re-exports [resetSqliteLoadCache](/api/rx-adapter-sqlite/functions/resetSqliteLoadCache.md)

---

### SqliteOfficialClient \{#sqliteofficialclient\}

Renames and re-exports [SqliteClient](/api/rx-adapter-sqlite/classes/SqliteClient.md)

---

### sqliteOfficialLoad \{#sqliteofficialload\}

Renames and re-exports [sqliteLoad](/api/rx-adapter-sqlite/functions/sqliteLoad.md)

---

### SqliteOfficialLoadOptions \{#sqliteofficialloadoptions\}

Renames and re-exports [SqliteLoadOptions](/api/rx-adapter-sqlite/type-aliases/SqliteLoadOptions.md)

---

### SqliteOptions \{#sqliteoptions\}

Renames and re-exports [SqliteOfficialOptions](/api/rx-adapter-sqlite/interfaces/SqliteOfficialOptions.md)

---

### SqliteRepositoryConstructor \{#sqliterepositoryconstructor\}

Renames and re-exports [SqliteOfficialRepositoryConstructor](/api/rx-adapter-sqlite/type-aliases/SqliteOfficialRepositoryConstructor.md)
