# @aiao/rx-adapter-sqliteai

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

适配器共享内核（表名解析、规则编译、基础 Repository）来自 [`@aiao/rx-adapter-sqlite-core`](../rx-adapter-sqlite-core)。

## 备份与恢复

`backup()` / `restore()` / `cleanupIncompleteRestore()` 由 [`@aiao/rx-adapter-sqlite-core`](../rx-adapter-sqlite-core#备份与恢复) 提供，语义与错误码见那里。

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
