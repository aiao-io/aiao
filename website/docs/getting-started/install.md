# 安装与初始化

本页提供完整依赖清单、两种适配器的初始化示例，以及 WASM、可选 Worker 与 Vite 配置。首次接入请先完成[快速开始](./README.md)。

## 核心依赖

```bash npm2yarn
npm install @aiao/rx rxjs
```

## 数据库适配器

可选择一种适配器，也可在不同场景中组合使用。

### SQLite 适配器（推荐）

提供 SQLite 的事务、索引与查询能力，适合多数浏览器端结构化数据场景：

```bash npm2yarn
npm install @aiao/rx-adapter-wa-sqlite
```

### PGlite 适配器

在浏览器内运行 PostgreSQL，适合复杂查询与扩展需求：

```bash npm2yarn
npm install @aiao/rx-adapter-pglite @electric-sql/pglite@0.5.12
```

PGlite 要装 0.5.12 这个版本，原因见 [PGlite 适配器](../adapters/pglite.md#安装)。

能力对比与选型建议见 [SQLite 适配器](../adapters/sqlite.md) 与 [PGlite 适配器](../adapters/pglite.md)。

## 框架集成（按需）

```bash npm2yarn
# React
npm install @aiao/rx-react

# Vue 3
npm install @aiao/rx-vue

# Angular
npm install @aiao/rx-angular
```

验证最小链路时，无需安装测试包或示例实体包。

## 快速初始化

### SQLite 适配器

```typescript
import { Entity, EntityBase, PropertyType, AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterWaSqlite } from '@aiao/rx-adapter-wa-sqlite';

@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false }
  ]
})
class Todo extends EntityBase {}

export async function createAiaoRx() {
  const rx = new AiaoRx({
    dbName: 'demo',
    entities: [Todo],
    sync: { local: { adapter: 'wa-sqlite' }, type: SyncType.None }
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
  return rx;
}
```

### PGlite 适配器

```typescript
import { Entity, EntityBase, PropertyType, AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';

@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false }
  ]
})
class Todo extends EntityBase {}

export async function createAiaoRx() {
  const rx = new AiaoRx({
    dbName: 'demo',
    entities: [Todo],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });

  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

  await rx.connect('pglite');
  return rx;
}
```

## Worker 文件配置

主线程示例无需 Worker。选择 Worker / SharedWorker 时，文件需要**自己编写**：用 comlink 的 `expose` 把适配器客户端暴露给主线程。Worker 文件会直接 `import` comlink，请把它显式装进项目依赖（包管理器不会替你把传递依赖暴露给源码引用）：

```bash npm2yarn
npm install comlink
```

### SQLite Worker 文件

#### sqlite.worker.ts（用于 OPFS）

```typescript
/// <reference lib="webworker" />

import { WaSqliteClient } from '@aiao/rx-adapter-wa-sqlite';
import { expose } from 'comlink';

const client = new WaSqliteClient();

expose(client);
```

#### sqlite-shared.worker.ts（用于 IDB）

```typescript
import { WaSqliteClient } from '@aiao/rx-adapter-wa-sqlite';
import { expose } from 'comlink';

declare let self: SharedWorkerGlobalScope;

const client = new WaSqliteClient();

self.onconnect = (event: MessageEvent) => {
  const port = event.ports[0];
  expose(client, port);
};
```

## 静态资源配置

### WASM 文件

将 wa-sqlite 的 WASM 文件放入项目的 `public` 目录：

```text
public/
  wa-sqlite/
    wa-sqlite.wasm           # 用于 OPFS
    wa-sqlite-async.wasm     # 用于 IDB
```

两个文件都随适配器发布。它们与适配器里的 loader 出自同一次构建，不能换成上游 release 的文件。在应用根目录存成 `copy-wa-sqlite.mjs`，运行 `node copy-wa-sqlite.mjs`；Yarn 的 PnP 模式用 `yarn node copy-wa-sqlite.mjs`：

```javascript
import { copyFileSync, mkdirSync } from 'node:fs';

mkdirSync('public/wa-sqlite', { recursive: true });
for (const file of ['wa-sqlite-async.wasm', 'wa-sqlite.wasm']) {
  copyFileSync(new URL(import.meta.resolve(`@aiao/rx-adapter-wa-sqlite/${file}`)), `public/wa-sqlite/${file}`);
}
```

只用 IDB 的，复制 `wa-sqlite-async.wasm` 就够了。

Vite 可以不复制：`import wasmPath from '@aiao/rx-adapter-wa-sqlite/wa-sqlite-async.wasm?url'`，再把 `wasmPath` 传给适配器。Angular 在 `angular.json` 的 `assets` 里从 `node_modules/@aiao/rx-adapter-wa-sqlite/dist/wa-sqlite/dist` 取 `*.wasm`。

### Vite 配置

```typescript
// vite.config.ts
import { defineConfig } from 'vite';

export default defineConfig({
  worker: {
    format: 'es'
  },
  publicDir: 'public',

  // 选择依赖 SharedArrayBuffer 的运行模式时启用跨源隔离
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp'
    }
  },

  optimizeDeps: {
    exclude: ['@aiao/rx-adapter-wa-sqlite', '@aiao/rx-adapter-pglite']
  }
});
```

Vite 5、6、7 的开发服务器必须排除 `@aiao/rx-adapter-wa-sqlite`：预构建会把适配器的代码挪到别处，引擎就找不到旁边的文件。Vite 8 排不排除都能用。

## 注意事项

### Worker 与 WASM 路径

- Worker 文件须用 `new URL('./worker.ts', import.meta.url)` 形式引用
- WASM 路径要和 `public` 目录下的实际路径对齐
- 构建工具（Vite、Webpack 等）需要识别这些资源引用

### HTTP 头与浏览器能力

跨源隔离是 `SharedArrayBuffer` 的前提，是否需要由所选 VFS 决定。最小 IDB 示例和 wa-sqlite 的 `OPFSCoopSyncVFS` 都不要求它；需要时配置：

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

不要仅凭浏览器版本判断可用性。IDB 持久化要求 WebAssembly 与 IndexedDB；跨标签页事务协调依赖 Web Locks；选择 SharedWorker 或 OPFS 时还要确认相应 API、Worker 上下文和部署响应头。浏览器隐私模式、存储配额与嵌入策略也会影响结果。适配器差异见[版本兼容矩阵](../compatibility.md)。

## 示例项目

完整配置可参考仓库内的三个演示：

- `apps/dev-rx-angular`
- `apps/dev-rx-react`
- `apps/dev-rx-vue`

演示里的 wa-sqlite 配置从仓库自己的开发依赖 `wa-sqlite` 取 wasm，应用里没有这个包，不要照抄 `wa-sqlite/dist` 这个路径，按上面的 [WASM 文件](#wasm-文件)取。

## 下一步

- [模型定义](../model-definition/) — 实体、字段、关系与索引
- [模型查询](../model-query/README.md) — 查询能力与实时订阅
- [SQLite 适配器](../adapters/sqlite.md) / [PGlite 适配器](../adapters/pglite.md) — 进阶配置
