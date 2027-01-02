# SQLiteAI 适配器

> **许可说明：本适配器用到的 `@sqliteai/sqlite-wasm` 有单独的许可证，闭源或商业使用要自己向对方取得许可。**
>
> - 它随 npm 包发布的许可文件 [LICENSE.md](https://github.com/sqliteai/sqlite-wasm/blob/main/sqlite-wasm/LICENSE.md) 是修改过的 Elastic License 2.0：开源项目可以免费使用；非开源项目或商业生产环境，要向 SQLite Cloud, Inc. 取得商业许可。
> - 它的 `package.json` 与 GitHub 仓库根目录的 `LICENSE` 写的是 Apache-2.0，与上面的许可文件不一致。
> - `@aiao/rx-adapter-sqliteai` 自己是 MIT，不含它的代码和 WASM。它由你安装到自己的项目里，使用前请先读它的许可文件（装好之后在 `node_modules/@sqliteai/sqlite-wasm/LICENSE.md`）。

`@aiao/rx-adapter-sqliteai` 基于 [@sqliteai/sqlite-wasm](https://www.npmjs.com/package/@sqliteai/sqlite-wasm) 提供带 AI 扩展的 SQLite 支持，在标准 SQLite 能力之上内置向量存储与相似度搜索，适合需要本地 AI 推理或语义检索的场景。

## 安装

```bash npm2yarn
npm install --save-exact @aiao/rx @aiao/rx-adapter-sqliteai @sqliteai/sqlite-wasm@3.50.4-wasm.1.0.0-sync.1.2.4-vector.1.2.0-memory.1.3.6 comlink
```

- `@sqliteai/sqlite-wasm` 是必装的 peer，由你的项目安装，要装上面这一版。适配器只用这一版测过，peer 写的也是这个精确版本：它发布的全是预发布版本号，写成范围排不出可靠的先后。不写版本时，pnpm 会装到更新的一版，并警告 peer 冲突；npm 第一次安装会自动选中 peer 要的那一版，没有提示，以后单独再装它一次，才会装到更新的一版并给出同样的警告。`--save-exact` 让 `package.json` 里记下的也是这一版，npm 默认会记成 `^`。
- `comlink` 只有下面的 Worker 文件用得到，不用 Worker 就不装。

npm 与 pnpm 默认会自动补装缺少的 peer，所以不写这一行，它也会进到你的项目里。写出来是为了让版本与许可都看得见。

### Vite

引擎代码、`sqlite3.wasm` 与 OPFS 用的脚本，都由打包工具从你装的 `@sqliteai/sqlite-wasm` 里取，不用复制文件，也不用设 `wasmPath`：

```typescript
// vite.config.ts
import { defineConfig } from 'vite';

const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp'
};

export default defineConfig({
  optimizeDeps: { exclude: ['@aiao/rx-adapter-sqliteai', '@sqliteai/sqlite-wasm'] },
  // 只有 OPFS 持久化要这两个响应头，线上的服务器也要返回
  server: { headers },
  preview: { headers }
});
```

Vite 5、6、7 的开发服务器里，不写 `optimizeDeps.exclude` 就打不开库，生产构建不受影响。Vite 8 写不写都行。

### Angular 与自己托管文件

把 `node_modules/@sqliteai/sqlite-wasm/sqlite-wasm/jswasm` 里的 `sqlite3.wasm` 与 `sqlite3-opfs-async-proxy.js` 放进静态资源（例如 `/sqliteai/`），再告诉适配器：

```typescript
new AiaoRxAdapterSqliteai(db, {
  wasmPath: '/sqliteai/sqlite3.wasm',
  opfsProxyPath: '/sqliteai/sqlite3-opfs-async-proxy.js' // 只有 OPFS 用得到
});
```

两个文件都要取自你装的那一版。

## 基础使用

在主线程里打开的是内存库，刷新页面数据就没了。要保存数据，用下面的 [OPFS 持久化](#opfs-持久化)。

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqliteai } from '@aiao/rx-adapter-sqliteai';

const rx = new AiaoRx({
  dbName: 'demo',
  entities: [Article],
  sync: { local: { adapter: 'sqliteai' }, type: SyncType.None }
});

rx.adapter('sqliteai', async db => new AiaoRxAdapterSqliteai(db, {}));

await rx.connect('sqliteai');
```

## 配置选项

```typescript
interface SqliteaiOptions {
  // WASM 文件路径
  wasmPath?: string;
  locateFile?: (name: string) => string;

  // OPFS 持久化
  opfs?: boolean;
  opfsProxyPath?: string;
  opfsFallback?: 'memory' | 'throw'; // OPFS 不可用时的回退策略，默认 'throw'

  // Worker 配置
  worker?: boolean;
  workerInstance?: Worker;
  sharedWorker?: boolean;
  sharedWorkerInstance?: SharedWorker;

  // 性能调优
  cacheSizeKb?: number; // 默认 51200（50MB）
  batchTimeout?: number; // 默认 16ms（BALANCED）

  // 调试
  print?: (msg: string) => void;
  printErr?: (msg: string) => void;
}
```

## OPFS 持久化

OPFS 只能在 Worker 里打开，页面还要有上面那两个跨源隔离响应头。少了任何一个，连接时报 `sqliteai runtime does not provide an OPFS database constructor`。

Worker 文件由你自己写。它引用的 `SqliteaiClient` 会让打包工具把你装的 `@sqliteai/sqlite-wasm` 一起打进这个 Worker：

```typescript
// sqliteai.worker.ts
import { SqliteaiClient } from '@aiao/rx-adapter-sqliteai';
import { expose } from 'comlink';

expose(new SqliteaiClient());
```

```typescript
rx.adapter(
  'sqliteai',
  async db =>
    new AiaoRxAdapterSqliteai(db, {
      opfs: true,
      worker: true,
      workerInstance: new Worker(new URL('./sqliteai.worker', import.meta.url), { type: 'module' })
    })
);
```

OPFS 打不开时默认直接失败。想退回内存库（数据不持久），加上 `opfsFallback: 'memory'`。

## 与加密适配器配合

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterSqliteai } from '@aiao/rx-adapter-sqliteai';

const rx = new AiaoRx({
  dbName: 'app',
  entities: [Document],
  sync: { local: { adapter: 'sqliteai' }, type: SyncType.None }
});

rx.adapter('sqliteai', async db => new AiaoRxAdapterSqliteai(db, {}));
rx.init();

const adapter = await rx.connect('sqliteai');
await adapter.encryption.unlock({ passphrase: 'my-passphrase' });
```

## 参考

- [SQLite 适配器（wa-sqlite）](./sqlite.md)
- [SQLite WASM 适配器](./sqlite-wasm.md)
- [字段加密](./encrypted.md)
