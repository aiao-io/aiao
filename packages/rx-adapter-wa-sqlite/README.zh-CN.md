# @aiao/rx-adapter-wa-sqlite

AiaoRX 适配器，使用 wa-sqlite 在浏览器中运行 SQLite。

## 功能特性

- **本地优先**: 在浏览器中通过 WebAssembly 运行完整 SQLite
- **零服务器**: 无需后端服务器，数据存储在本地
- **SQLite 兼容**: 支持标准 SQLite 语法和功能
- **响应式**: 数据变化自动触发更新
- **高性能**: 使用 Web Worker 避免阻塞主线程

## 何时使用

- 需要轻量级本地数据库（WASM 体积小）
- 需要 SQLite 生态兼容性
- 需要 FTS5 全文搜索
- 对启动速度和内存占用敏感的应用

## 与其他适配器对比

| 特性       | wa-sqlite                | sqlite-wasm | PGlite     |
| ---------- | ------------------------ | ----------- | ---------- |
| 数据库引擎 | SQLite                   | SQLite      | PostgreSQL |
| WASM 大小  | ~500KB                   | ~800KB      | ~3MB       |
| 全文搜索   | FTS5                     | FTS5        | tsvector   |
| VFS 选项   | 多种（IDB/OPFS）         | 标准        | 固定       |
| 成熟度     | 适配器稳定，VFS 分级支持 | 官方支持    | 较新       |

## 安装

```bash
npm install @aiao/rx @aiao/rx-adapter-wa-sqlite
# 或
pnpm add @aiao/rx @aiao/rx-adapter-wa-sqlite
```

包里带着 wa-sqlite 的 loader 与两个 WASM 文件，两者必须出自同一次构建，不要换成上游 release 的文件。把异步版复制到静态资源目录：

```javascript
import { copyFileSync, mkdirSync } from 'node:fs';

const wasm = new URL(import.meta.resolve('@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm'));
mkdirSync('public/wa-sqlite', { recursive: true });
copyFileSync(wasm, 'public/wa-sqlite/wa-sqlite-async.wasm');
```

用同步 VFS 的换成 `@aiao/rx-adapter-wa-sqlite/wa-sqlite.wasm`。Vite 不用复制：
`import wasmPath from '@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm?url'`，再把 `wasmPath` 传给适配器。

## 使用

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

## VFS 选项

这些 VFS 来自 wa-sqlite 的 `src/examples/*`，上游未把它们声明为稳定生产 API。本包只把
`IDBBatchAtomicVFS` 作为默认且受支持的生产后端；其它实现必须按下表评估后显式选择。

| VFS                   | 支持等级 | 约束                                                                |
| --------------------- | -------- | ------------------------------------------------------------------- |
| `IDBBatchAtomicVFS`   | 生产支持 | 默认选项；IndexedDB 持久化，覆盖原子写入与多连接回归                |
| `MemoryVFS`           | 仅测试   | 同步、非持久化                                                      |
| `MemoryAsyncVFS`      | 仅测试   | asyncify、非持久化                                                  |
| `IDBMirrorVFS`        | 实验性   | IndexedDB 镜像实现，升级前需重新跑持久化回归                        |
| `AccessHandlePoolVFS` | 实验性   | 仅 dedicated Worker；依赖 OPFS sync access handle                   |
| `OPFSAdaptiveVFS`     | 实验性   | 仅 dedicated Worker                                                 |
| `OPFSAnyContextVFS`   | 实验性   | 支持 Window、dedicated Worker、SharedWorker；只建议只读或近只读负载 |
| `OPFSCoopSyncVFS`     | 实验性   | 仅 dedicated Worker；不要求 SharedArrayBuffer                       |
| `OPFSWriteAheadVFS`   | 实验性   | 仅 dedicated Worker，仅 Chromium；升级前需重新验证恢复与并发行为    |

`OPFSWriteAheadVFS` 的读和写各用一把锁，事务开头就要定下拿哪一把：先读后写的 `BEGIN` 会报 `disk I/O error`。适配器的写事务在
这个 VFS 上用 `BEGIN IMMEDIATE` 开始；直接用 `WaSqliteClient` 自己开事务的，用 `beginTransactionSql()` 给的语句。另一个标签页刚提交的内容，
读到的时间可能稍晚一点；写事务总是从最新的内容开始。

另一个标签页的写事务没结束时，这个 VFS 上的写会一直等，不报忙；默认的 `IDBBatchAtomicVFS` 约 20 秒后报 `database is locked`。
想让它也报忙，每次连接之后发一次 `PRAGMA busy_timeout`，单位是毫秒：

```typescript
const adapter = await rx.getAdapter('wa-sqlite');
await adapter.query('PRAGMA busy_timeout = 1000');
```

设成 1000，对方一直不放锁时，适配器反复重试，约 8 秒后报 `database is locked`；对方放锁之后照常能写。数值要大于 0：写成 0，
报的是 `disk I/O error`，认不出是锁被占着。

`worker` 必须与 `workerInstance` 成对提供，`sharedWorker` 必须与 `sharedWorkerInstance` 成对提供，
两种 transport 互斥。Worker/SharedWorker 由调用方创建并持有；适配器不会替调用方 `terminate()`。

SharedWorker 里放一个 `WaSqliteClient`、每个连上来的端口都 `expose` 它，多个标签页就共用这一条连接：事务按库名在一把跨标签页的
Web Lock（`navigator.locks`）里排队，死在事务中间的标签页留下的事务由下一个拿到锁的标签页回滚；一个标签页断开只交还自己那一份，
最后一个断开时才关库，之后还能再连（`WaSqliteClient.release(owner)`）。

```typescript
const worker = new Worker(new URL('./wa-sqlite.worker.js', import.meta.url), { type: 'module' });

new AiaoRxAdapterWaSqlite(db, {
  vfs: 'OPFSCoopSyncVFS',
  async: false,
  worker: true,
  workerInstance: worker,
  wasmPath: '/wa-sqlite/wa-sqlite.wasm'
});
```

公开的 `WA_SQLITE_VFS_LIST` 是深冻结的能力表，不能用作自定义 VFS 注册入口。

## wa-sqlite 供应链

npm registry 没有本包所需的 wa-sqlite（那里的 `wa-sqlite` 是别人发布的另一份构建），使用方又不能依赖一个网址：npm 12 与
pnpm 11 起默认拒装。所以它只是本包的开发依赖，构建时把用到的文件原样收进 `dist/wa-sqlite/`，上游与 Emscripten 的许可证写在
包根的 `LICENSE` 里。

来源固定到上游不可变 commit `2bf1c59d89eb6497535a4217bc62fec68a0bb994`（上游 `v1.1.2` release；其 `package.json`
的 `version` 字段仍写作 `1.1.1`，上游未随 tag 升位），`pnpm-lock.yaml` 同时固定归档 SHA-512。`pnpm audit:wa-sqlite`
校验仓库里的每一处引用、commit URL 与 lockfile integrity；构建之后 `scripts/audit/wa-sqlite-bundle.mjs` 核对产物里的文件。

升级 commit 时：

1. 改 `scripts/audit/wa-sqlite-integrity.mjs` 里的 commit、归档 SHA-512 与四个引擎文件的 SHA-256，各处 `package.json` 与锁文件跟着改。
2. 运行 `node packages/rx-adapter-wa-sqlite/vendor-wa-sqlite.mjs`，重新生成 `src/wa-sqlite-types.ts`。
3. 核对 `vendor-wa-sqlite.mjs` 的文件清单，重新审计 `src/examples/*` 的 9 个 VFS 和能力矩阵。

## 备份与恢复

`backup()` / `restore()` / `cleanupIncompleteRestore()` 由 [`@aiao/rx-adapter-sqlite-core`](../rx-adapter-sqlite-core#备份与恢复) 提供，语义与错误码见那里。

| VFS                            | 备份 / 恢复                                     |
| ------------------------------ | ----------------------------------------------- |
| `MemoryVFS` / `MemoryAsyncVFS` | ✅ 内存库                                       |
| `IDBBatchAtomicVFS`            | ✅ IndexedDB，持久化 `journal_mode` 为 `delete` |
| 其余 VFS                       | ❌ `unsupported_combination`（`vfs`）           |

表中组合只在主线程连接下交付：设置了 `worker` / `workerInstance` 或 `sharedWorker` / `sharedWorkerInstance` 时，三个入口都报 `unsupported_combination`（`transport`，`actual` 为 `worker` 或 `sharedWorker`），不碰输出流与归档源。

npm `wa-sqlite` 的预编译 wasm 没有编进 FTS5，库里不会有 FTS5 虚表；含 `fts5` 虚表的归档（来自其他构建）在写入前被拒绝。

## 完整示例

参考 [dev-rx-angular](https://github.com/aiao-io/aiao/tree/main/apps/dev-rx-angular) 中的集成示例。它的 `assets` 从仓库自己的开发依赖
`node_modules/wa-sqlite/dist` 取 wasm，应用里没有这个包，要换成 `node_modules/@aiao/rx-adapter-wa-sqlite/dist/wa-sqlite/dist`。
