# rx-adapter-sqliteai

> **许可说明：本适配器用到的 `@sqliteai/sqlite-wasm` 有单独的许可证，闭源或商业使用要自己向对方取得许可。**
>
> - 它随 npm 包发布的许可文件 [LICENSE.md](https://github.com/sqliteai/sqlite-wasm/blob/main/sqlite-wasm/LICENSE.md) 是修改过的 Elastic License 2.0：开源项目可以免费使用；非开源项目或商业生产环境，要向 SQLite Cloud, Inc. 取得商业许可。
> - 它的 `package.json` 与 GitHub 仓库根目录的 `LICENSE` 写的是 Apache-2.0，与上面的许可文件不一致。
> - `@aiao/rx-adapter-sqliteai` 自己是 MIT，不含它的代码和 WASM。它由你安装到自己的项目里，使用前请先读它的许可文件（装好之后在 `node_modules/@sqliteai/sqlite-wasm/LICENSE.md`）。

> **License notice: `@sqliteai/sqlite-wasm`, which this adapter uses, has its own license. For closed-source or commercial use, you need to get a license from its owner yourself.**
>
> - The license file published in its npm package, [LICENSE.md](https://github.com/sqliteai/sqlite-wasm/blob/main/sqlite-wasm/LICENSE.md), is a modified Elastic License 2.0: open-source projects may use it for free; other projects and commercial production use need a commercial license from SQLite Cloud, Inc.
> - Its `package.json` and the `LICENSE` at the root of its GitHub repository say Apache-2.0, which does not match that file.
> - `@aiao/rx-adapter-sqliteai` itself is MIT and contains none of its code or WASM. You install it in your own project. Read its license file before you use it (after installation it is at `node_modules/@sqliteai/sqlite-wasm/LICENSE.md`).

`@aiao/rx` 的 [sqliteai](https://github.com/sqliteai) 存储适配器，为核心引擎提供基于 sqliteai 运行时的 SQLite 后端。

## 安装

```bash
pnpm add --save-exact @aiao/rx @aiao/rx-adapter-sqliteai rxjs @sqliteai/sqlite-wasm@3.50.4-wasm.1.0.0-sync.1.2.4-vector.1.2.0-memory.1.3.6
```

`@sqliteai/sqlite-wasm` 是必装的 peer，要装上面这一版：适配器只用这一版测过，peer 写的也是这个精确版本。打包工具从你装的那一份里取引擎代码与 `sqlite3.wasm`，Vite 的写法与 Worker 文件见[使用文档](https://docs.aiao.io/docs/adapters/sqliteai)。

## 用法

```typescript
import { createSqliteClient, AiaoRxAdapterSqliteai, sqliteaiLoad } from '@aiao/rx-adapter-sqliteai';
```

- `AiaoRxAdapterSqliteai`：接入 `@aiao/rx` 的适配器实现
- `createSqliteClient` / `SqliteaiClient`：sqliteai 客户端
- `sqliteaiLoad`：运行时加载
- 类型：`SqliteaiOptions`

适配器共享内核（表名解析、规则编译、基础 Repository）来自 [`@aiao/rx-adapter-sqlite-core`](/api/rx-adapter-sqlite-core/README.md)。

## 备份与恢复

`backup()` / `restore()` / `cleanupIncompleteRestore()` 由 [`@aiao/rx-adapter-sqlite-core`](/api/rx-adapter-sqlite-core/README.md) 提供，语义与错误码见那里。

| 配置                                 | 备份 / 恢复                                                                               |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| 不开 `opfs`                          | ✅ 内存库                                                                                 |
| `opfs: true`                         | ✅ OPFS，持久化 `journal_mode` 为 `delete`                                                |
| `opfs: true, opfsFallback: 'memory'` | ❌ `unsupported_combination`（`opfsFallback`）：OPFS 打不开时静默落到内存，恢复目标不确定 |

内置的 vector 与 memory 扩展在每条新连接上建出自己的表（`_sqliteai_vector`、`dbmem_*` 及其 FTS5 影子表，部分带初始行）。
这些表连同初始行就是「空库」本来的样子：恢复只把恰好等于新建空库的目标当作空的，写进这些表的用户数据随归档往返。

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

| Class                                                                                    | Description                                             |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| [AiaoRxAdapterSqliteai](/api/rx-adapter-sqliteai/classes/AiaoRxAdapterSqliteai.md)       | 基于 `@sqliteai/sqlite-wasm` 的 AiaoRx 本地存储适配器。 |
| [AiaoRxAdapterSqliteError](/api/rx-adapter-sqliteai/classes/AiaoRxAdapterSqliteError.md) | AiaoRx SQLite 适配器错误类                              |
| [SqliteaiClient](/api/rx-adapter-sqliteai/classes/SqliteaiClient.md)                     | SqliteAI 的 oo1 客户端实现。                            |
| [SqliteRepository](/api/rx-adapter-sqliteai/classes/SqliteRepository.md)                 | 操作实体仓库                                            |

## Interfaces

| Interface                                                                     | Description                                                   |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [GenerateSqlResult](/api/rx-adapter-sqliteai/interfaces/GenerateSqlResult.md) | SQL 生成结果：完整的 SQL 语句与可选的参数绑定。               |
| [SqliteaiOptions](/api/rx-adapter-sqliteai/interfaces/SqliteaiOptions.md)     | SqliteAI 适配器完整选项（含可选的自定义 Repository 注册表）。 |

## Type Aliases

| Type Alias                                                                                              | Description                                                                      |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [SqliteaiLoadOptions](/api/rx-adapter-sqliteai/type-aliases/SqliteaiLoadOptions.md)                     | `sqliteaiLoad` 接受的运行期选项子集（剥离 worker / repository 配置）。           |
| [SqliteaiRepositoryConstructor](/api/rx-adapter-sqliteai/type-aliases/SqliteaiRepositoryConstructor.md) | 自定义 Repository 类的构造器签名（用户可覆盖默认 Repository / TreeRepository）。 |

## Variables

| Variable                                                                                           | Description                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [BATCH\_TIMEOUT](/api/rx-adapter-sqliteai/variables/BATCH_TIMEOUT.md)                              | 变更事件批处理超时档位（毫秒）。 越短延迟越低但 CPU 唤醒越频繁；越长越省电但 UI 响应延后。 - `IMMEDIATE` (0): 同步派发，仅在测试场景使用 - `FAST` (4): 约一帧内合并 - `BALANCED` (16): 默认值，约一帧（60fps） - `POWER_SAVE` (50): 移动端 / 后台场景 |
| [buildRuleGroup](/api/rx-adapter-sqliteai/variables/buildRuleGroup.md)                             | 生成 ruleGroup sql 查询条件                                                                                                                                                                                                                           |
| [ROWID](/api/rx-adapter-sqliteai/variables/ROWID.md)                                               | sqlite 行 id 列名                                                                                                                                                                                                                                     |
| [sqliteGetTableName](/api/rx-adapter-sqliteai/variables/sqliteGetTableName.md)                     | 拼主表集的物理名：`<命名空间>$<逻辑名>`。                                                                                                                                                                                                             |
| [sqliteGetTableNameByMetadata](/api/rx-adapter-sqliteai/variables/sqliteGetTableNameByMetadata.md) | 实体在给定表集里的物理表名。                                                                                                                                                                                                                          |

## Functions

| Function                                                                       | Description                               |
| ------------------------------------------------------------------------------ | ----------------------------------------- |
| [createSqliteClient](/api/rx-adapter-sqliteai/functions/createSqliteClient.md) | 创建 SqliteAI 客户端实例并完成初始化。    |
| [sqliteaiLoad](/api/rx-adapter-sqliteai/functions/sqliteaiLoad.md)             | 加载 SqliteAI WASM 模块（带模块级缓存）。 |
