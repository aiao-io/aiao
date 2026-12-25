# @aiao/rx-adapter-sqlite-wasm

AiaoRX SQLite 适配器，基于 [@subframe7536/sqlite-wasm](https://github.com/subframe7536/sqlite-wasm)。

与 `@aiao/rx-adapter-wa-sqlite` 共享 `@aiao/rx-adapter-sqlite-core` 中的核心能力；差异在于底层 SQLite WASM 由 subframe 包提供（自定义 wa-sqlite，支持 FTS5 / UPDATE DELETE LIMIT，内置 typesafe VFS 预设）。

## 何时使用

- 需要 subframe 提供的增强 SQLite 特性（UPDATE/DELETE LIMIT）
- 需要类型安全的 VFS 预设
- 需要更灵活的 VFS 选择（包括 OPFS FileHandle）

## 与其他 SQLite 适配器对比

| 特性                | sqlite-wasm               | wa-sqlite | sqlite-wasm (官方)      |
| ------------------- | ------------------------- | --------- | ----------------------- |
| 底层库              | @subframe7536/sqlite-wasm | wa-sqlite | @sqlite.org/sqlite-wasm |
| UPDATE/DELETE LIMIT | ✅                        | ❌        | ❌                      |
| VFS 预设            | 类型安全                  | 手动配置  | 手动配置                |
| OPFS FileHandle     | ✅                        | ❌        | ✅                      |
| 包大小              | ~800KB                    | ~500KB    | ~1MB                    |

## 支持的存储（VFS 预设）

| `vfs` 取值   | 说明                                          | 运行环境        |
| ------------ | --------------------------------------------- | --------------- |
| `memory`     | 纯内存，`MemoryVFS`                           | 主线程/Worker   |
| `idb`        | IndexedDB，`IDBBatchAtomicVFS`                | 主线程/Worker   |
| `idb-memory` | 内存 + IndexedDB 镜像，`IDBMirrorVFS`         | 主线程/Worker   |
| `opfs`       | OPFS，`OPFSCoopSyncVFS`                       | **必须 Worker** |
| `fs-handle`  | 本地文件/OPFS FileHandle，`OPFSAnyContextVFS` | 主线程/Worker   |

## 安装

```bash
npm install @aiao/rx @aiao/rx-adapter-sqlite-wasm
# 或
pnpm add @aiao/rx @aiao/rx-adapter-sqlite-wasm
```

走 Worker / SharedWorker（`opfs` 强制要求）时，Worker 文件需要你自己 `import { expose } from 'comlink'`，
因此还要装 comlink —— 它是本包的**可选 peer 依赖**，严格模式的 pnpm 不会把 core 的传递依赖暴露给你：

```bash
npm install comlink
# 或
pnpm add comlink
```

## 用法

```ts
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqlite } from '@aiao/rx-adapter-sqlite-wasm';

const rx = new AiaoRx({
  dbName: 'my-app',
  entities: [/* 实体类 */],
  sync: {
    local: { adapter: 'sqlite-wasm' },
    type: SyncType.None
  }
});

rx.adapter('sqlite-wasm', async db => new AiaoRxAdapterSqlite(db, { vfs: 'idb' }));

await rx.connect('sqlite-wasm');
```

在 Worker 中运行（`opfs` VFS 必须 Worker）：

```ts
// sqlite-wasm.worker.ts
import { SqliteClient } from '@aiao/rx-adapter-sqlite-wasm';
import { expose } from 'comlink';

expose(new SqliteClient());
```

```ts
// 主线程：workerInstance 本身即可选择 Worker transport
rx.adapter(
  'sqlite-wasm',
  async db =>
    new AiaoRxAdapterSqlite(db, {
      vfs: 'opfs',
      worker: true,
      workerInstance: new Worker(new URL('./sqlite-wasm.worker', import.meta.url), { type: 'module' }),
      workerOwnership: 'client'
    })
);
```

`workerOwnership` 默认是 `caller`：同一个 Worker 可在 `disconnect` 后建立新连接，
但调用方最终必须执行 `worker.terminate()`。像上例一样在 adapter 工厂内创建 Worker 时，
应使用 `client`，这样断开或初始化失败都会释放 Comlink 端口并终止线程。

直接调用 `createSqliteClient` 时，先 `await client.disconnect()`，再调用包根入口导出的
`releaseComlinkProxy(client)`；`AiaoRxAdapterSqlite` 已在 `disconnect()` 内自动完成代理释放。

### 主线程 IndexedDB 的多连接写入

使用 `vfs: 'idb'` 的主线程连接时，VFS 单次等待默认 250 毫秒，可用 `idbLockTimeout` 调整；到点时先向浏览器的锁管理器确认锁真被占着才放弃，主线程自己卡过这么久不算。写事务序幕遇到 `SQLITE_BUSY` 会依次退避 25、50、100、200、400、800、1200 毫秒，总退避上限 2775 毫秒；连同每次等锁的时间，整个过程超过 8 秒也不再重试。达到上限会抛出 `AiaoRxAdapterSqliteError`，`code` 为 `lock_timeout`，此时业务事务回调还没执行。`COMMIT` 遇到 `SQLITE_BUSY` 时事务仍开着，按同一组退避只重发 `COMMIT`，回调不重跑；用尽同样抛出 `lock_timeout`，整笔事务回滚。wa-sqlite 还会在 SQLite 执行层有限次重试 `SQLITE_BUSY`。

仓库的读方法、`readQuery()` 与 `runInReadTransaction()` 不拿写锁：另一条连接的写事务进行中照样能读，读到的是已提交的数据（`idbLockPolicy: 'exclusive'` 除外，那时读写互斥）。只有对方正在提交的那一刻会撞锁，按同一组退避重来。

`idb` 的跨连接锁由适配器自己实现，协议与锁名同 wa-sqlite 的 `WebLocksMixin`，所以新旧版本的标签页照样互斥。放弃之后才批下的锁会当场放掉；开读时没拿到访问锁，按 `SQLITE_BUSY` 交回：写事务由上面的退避重试处理，开库途中的语句按同一组退避逐条重来，用尽才以原来的 `database is locked` 失败（系统迁移开事务时是 `AiaoRxSystemMigrationLockError`）；开库之后事务之外的读不重试，直接以 `database is locked` 失败。读写 IndexedDB 出错时，语句以 `disk I/O error` 失败，跨连接的锁照样放开，不挡同库的其他连接。`idbLockTimeout` 超过 2³¹−1 毫秒（`setTimeout` 的上限）时按不设上限处理。

### 多个标签页共用一条连接（SharedWorker）

SharedWorker 里放一个 `SqliteClient`、每个连上来的端口都 `expose` 它，多个标签页就共用这一条连接：事务按库名在一把跨标签页的
Web Lock（`navigator.locks`）里排队，只读的也一样，要等别的标签页的事务结束；死在事务中间的标签页留下的事务由下一个拿到锁的
标签页回滚；一个标签页断开只交还自己那一份，
最后一个断开时才关库，之后还能再连（`SqliteClient.release(owner)`）。与 Worker 一样，只传 `sharedWorkerInstance`、不写
`sharedWorker: true` 也选中 SharedWorker transport，排队与断开规则完全相同。

## 备份与恢复

`backup()` / `restore()` / `cleanupIncompleteRestore()` 由 [`@aiao/rx-adapter-sqlite-core`](../rx-adapter-sqlite-core#备份与恢复) 提供，语义与错误码见那里。

| VFS / 传输          | 备份 / 恢复                                     |
| ------------------- | ----------------------------------------------- |
| 主线程 `memory`     | ✅ 内存库                                       |
| 主线程 `idb`        | ✅ IndexedDB，持久化 `journal_mode` 为 `delete` |
| 专用 Worker `opfs`  | ✅ OPFS，一致快照、独占恢复、失败清理与强杀恢复 |
| 其余 VFS / 传输组合 | ❌ `unsupported_combination`                    |

OPFS 恢复及 `cleanupIncompleteRestore()` 要求 `workerOwnership: 'caller'`（默认值）：临时恢复连接会关闭，随后 `rx.connect()` 重新初始化同一个 Worker。调用方在数据库最终销毁后负责 `worker.terminate()`。`'client'` 所有权支持导出备份，但恢复和清理会在打开目标前明确拒绝，因为关闭临时连接会终止这个一次性 Worker。

`idb` / `memory` 的 Worker 传输以及所有 SharedWorker 传输仍未交付备份能力，三个入口均明确拒绝。

## 完整示例

参考 [dev-rx-angular](https://github.com/aiao-io/aiao/tree/main/apps/dev-rx-angular) 中的集成示例。
