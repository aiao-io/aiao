# PGlite 适配器

`@aiao/rx-adapter-pglite` 提供了在浏览器中运行 PostgreSQL 数据库的能力，基于 [PGlite](https://github.com/electric-sql/pglite) 实现，让你在浏览器中使用完整的 PostgreSQL 功能。

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-adapter-pglite @electric-sql/pglite@0.5.12
```

`@electric-sql/pglite` 要装 0.5.12，不要升级：它从 0.5.15 起换了内部的文件系统实现，适配器的恢复与清理会失效。0.0.31 及更早的适配器声明的是 `^0.5.12`，只装适配器会装到更新的版本，所以要像上面这样写明版本。

装完用 `npm ls @electric-sql/pglite` 核对，应该只有 0.5.12。出现别的版本时，用包管理器的 `overrides`（Yarn 是 `resolutions`）固定到 0.5.12。

## 核心概念

### PGlite 简介

PGlite 是一个轻量级的 PostgreSQL 实现，编译为 WebAssembly，可以在浏览器中运行。它提供：

- 完整的 PostgreSQL SQL 语法支持
- ACID 事务
- 复杂查询和连接
- JSON/JSONB 支持
- 全文搜索
- 扩展支持

### 存储方式

PGlite 支持多种存储方式：

- **IndexedDB**: 持久化存储，刷新页面后数据保留
- **Memory**: 内存存储，仅用于临时数据或测试
- **OPFS**: Origin Private File System，更好的性能（实验性）

### 同一个库只在一个标签页里打开

使用 IndexedDB 时，每个标签页在打开库的那一刻把整个库读进内存，之后看不到别的标签页写了什么，落盘时写回的是自己手里的那一份。**两个标签页同时开着同一个库，后落盘的一页会盖掉另一页已经保存的内容**：不报错，也找不回来。只读取数据、没有保存过的标签页，在查询或断开连接时也会盖掉。0.0.31 及更早版本也一样。

适配器目前不会拦住第二个标签页，应用要自己拦。例如用 Web Locks 占住库名，拿不到就提示用户回到原来的标签页：

```typescript
/** 返回 false 表示另一个标签页正开着这个库，这时不要连接 */
const openInOneTab = (dbName: string, connect: () => Promise<unknown>): Promise<boolean> =>
  new Promise((resolve, reject) => {
    navigator.locks
      .request(`my-app:${dbName}`, { ifAvailable: true }, async lock => {
        if (!lock) return resolve(false);
        await connect();
        resolve(true);
        await new Promise(() => undefined); // 一直占着，标签页关闭或刷新时浏览器会放开
      })
      .catch(reject);
  });
```

需要同时开多个标签页的应用，请用 [SQLite 适配器](./sqlite.md)。OPFS 模式也只能开一个标签页，见[下文](#opfs-模式实验性)。

### 写入何时落盘

> 本节说的是 0.0.32 起的行为。0.0.31 及更早版本里，`save()` 与事务返回时数据还没写进 IndexedDB：一般约 0.1 秒内写入，关掉变更日志的实体（`log: false`）要等到这个库的下一次读写或断开连接。用这些版本时，离开页面前先等 `rx.disconnect('pglite')` 完成，否则可能丢掉刚保存的内容。

使用 IndexedDB 时，`save()` 与事务返回时，数据已经写进 IndexedDB。之后刷新或关掉页面不会丢失，另一个标签页调用 `inspectStorage()` 也能看到。每次写入因此要多等一次落盘，读取不受影响。

写入 IndexedDB 失败时（例如配额用满），`save()` 或事务会抛出 `AiaoRxAdapterPGliteError`，`code` 是 `DURABILITY_LOST`，`cause` 是浏览器给出的原始错误：

```typescript
try {
  await todo.save();
} catch (error) {
  if (error instanceof AiaoRxAdapterPGliteError && error.code === 'DURABILITY_LOST') {
    // 已经提交，但还没写进 IndexedDB：提示用户清理空间，先不要关掉页面
  }
}
```

这时事务已经提交，只是还没写进 IndexedDB，刷新后会丢失。不要再保存一次：腾出空间后，这个库的下一次读写或断开连接会把它补写进去。

切换分支、合并、撤销与重做抛出这个错误时也一样：操作已经生效，不要再做一次。只想判断是不是这种情况时，用 `@aiao/rx` 导出的 `isDurabilityLostError(error)`。

空间没有腾出来之前，这个库照常能读，读到的包含还没写进 IndexedDB 的那次提交，活查询与撤销列表也照常更新。写入则不会执行，抛出的 `AiaoRxAdapterPGliteError` 的 `code` 是 `STORAGE_NOT_WRITABLE`。这样失败的保存没有写进数据库，腾出空间后需要重做。

同步也会遇到这两个错误码，有的直接抛出，有的列在结果的 `failures` 里。`DURABILITY_LOST` 表示这一批在本地已经提交，腾出空间后再同步一次，接着往下做。`STORAGE_NOT_WRITABLE` 表示这一步没有写进本地：推送之前就写不进去时，什么都不会发往远端；推送途中才写满时，远端可能已经收到，再同步会重新发送这一批。

如果更看重写入速度，可以接受丢失最后几次写入，就显式打开 `relaxedDurability`：

```typescript
rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'idb', relaxedDurability: true }));
```

打开之后写入在后台落盘，`save()`、事务与断开连接都不等它完成，落盘失败也不会报给调用方。

## 基础使用

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Todo],
  sync: { local: { adapter: 'pglite' }, type: SyncType.None }
});

rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

await rx.connect('pglite');
```

第二个参数是选项，不是 PGlite 实例：适配器按选项自己创建 PGlite。库名从 `db.config.dbName` 取，它是 `dbName` 加上 `@0_1` 后缀，所以名字不同的库存在不同的 IndexedDB 里。

> `dataDir` 的前缀由你的应用决定，库既不读也不改它。**已有应用保持原来的值**（例如 `idb://rxdb-` 开头的）：改了 `dataDir`，应用就指向一个空库。
>
> 本页以前的示例写的是 `db.dbName`。这个属性不存在，取到的是 `undefined`，所以不管库叫什么，数据都存在 `idb://rx-undefined` 里。照那个示例上线的应用，要把 `dataDir` 写成 `'idb://rx-undefined'`，才能接着读到原来的数据。前缀用的是 `idb://rxdb-` 的（`idb://rxdb-${db.dbName}`），数据在 `idb://rxdb-undefined`，就写成 `'idb://rxdb-undefined'`。拿不准时，在浏览器开发者工具的 IndexedDB 列表里看：库名是 `/pglite/` 加上 `idb://` 后面的部分。

### 内存模式

```typescript
rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
```

### OPFS 模式（实验性）

```typescript
rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `opfs-ahp://rx-${db.config.dbName}` }));
```

前缀是 `opfs-ahp://`。PGlite 这时在 Worker 里运行。这种模式不支持[备份与恢复](./backup.md)，也不支持 `dropStorage()`。

Worker 要由打包工具带进产物，写法见下面两节。它们从 0.0.32 起适用；以前手工复制到站点 `/assets/` 的 `pglite.browser.worker-*.js` 升级后可以删掉。

Worker 起不来或打不开库时，`connect()` 抛 `AiaoRxAdapterPGliteError`，`code` 是 `WORKER_START_FAILED`。`message` 写明原因：取不到 Worker 文件、Worker 里报了错，或者打不开库，例如取不到 PGlite 的 `.wasm` 或数据文件。排除原因后可以直接再次 `connect()`。

**同一个库只在一个标签页里打开。** 多个标签页打开同一个库时，由其中一页的 Worker 打开它，其他页经它读写，目前有两个问题：

- 任何一页断开连接，或打开库的那一页关闭后，其余页不再收到数据变化，实时查询不再刷新，重新连接后才恢复。
- 打开库的那一页断开或关闭后，由另一页接手，这时可能打不开库。各页的读写与 `connect()` 会报 `PGlite could not open the database` 和原因，接手的那一页断开后重新连接才恢复。

#### Vite

适配器自带 Worker，只要写好配置：

```typescript
// vite.config.ts
import { defineConfig } from 'vite';

export default defineConfig({
  optimizeDeps: { exclude: ['@aiao/rx-adapter-pglite'] },
  worker: { format: 'es' }
});
```

- `optimizeDeps.exclude`：不写的话，开发模式的依赖预构建会挪动适配器的文件，可能取不到 Worker。
- `worker.format`：Vite 6 不写会构建失败，**只用 IndexedDB 或内存模式也一样**。Vite 8 可以不写。

#### Angular

Angular CLI 不处理 `node_modules` 里创建的 Worker，要由应用自己创建。

1. 加一个 Worker 文件，只有一行。应用还没有 Worker 时，先用 `ng generate web-worker` 生成 `tsconfig.worker.json` 与 `webWorkerTsConfig` 配置。

   ```typescript
   // src/app/pglite.worker.ts
   import '@aiao/rx-adapter-pglite/worker';
   ```

2. 用 `worker` 选项把它交给适配器：

   ```typescript
   rx.adapter(
     'pglite',
     db =>
       new AiaoRxAdapterPGlite(db, {
         dataDir: `opfs-ahp://rx-${db.config.dbName}`,
         worker: () => new Worker(new URL('./pglite.worker', import.meta.url), { type: 'module' })
       })
   );
   ```

3. PGlite 到 Worker 文件所在的目录取 WASM 与数据文件，在 `angular.json` 的 `assets` 里把它们复制到输出根目录：

   ```json
   {
     "glob": "{pglite.wasm,initdb.wasm,pglite.data}",
     "input": "node_modules/@electric-sql/pglite/dist",
     "output": "/"
   }
   ```

   实体声明了区间排他 `exclusions`，或索引写了 `method: 'gist'` 时，`glob` 里再加上 `btree_gist.tar.gz`，否则 `connect()` 建表时报 `extension "btree_gist" is not available`。PGlite 到 Worker 文件所在目录的**上一级**取它：Worker 在站点根目录时就是根目录，应用部署在子路径下时要另外放到上一级。

`worker` 是函数，因为 PGlite 的 Worker 断开后不能再用：每次连接调用一次，每次都要返回新建的 Worker。断开连接或连接失败时由适配器结束它，应用不要自己调用 `terminate()`。其他打包工具不处理 `node_modules` 里的 Worker 时，用法相同。

## 配置

```typescript
interface PGliteClientOptions extends PGliteOptions {
  store?: 'memory' | 'idb'; // 没写 dataDir 时用它决定存在哪里，默认 IndexedDB，位置是 idb://<db.config.dbName>
  dataDir?: string; // 'idb://xxx' | 'opfs-ahp://xxx' | 'memory://'；写了它，存在哪里就由它决定，不要再写 store
  relaxedDurability?: boolean; // 见「写入何时落盘」
  restoredDatabase?: PGliteRestoredDatabase; // 恢复到内存库时用，见「备份与恢复」
  worker?: () => Worker; // OPFS 模式下由应用自己创建 Worker，见「OPFS 模式」的 Angular 一节
  repositories?: Record<string, AdapterRepositoryConstructor<AiaoRxAdapterPGlite>>; // 自定义仓储
}
```

`PGliteOptions` 里的其他选项（如 `extensions`、`debug`）原样交给 PGlite。OPFS 模式下，要装进数据库的扩展不会生效。

## PostgreSQL 特性

### 1. 完整的 SQL 支持

PGlite 支持标准 PostgreSQL SQL 语法：

```typescript
@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false },
    { name: 'createdAt', type: PropertyType.date }
  ],
  indexes: [{ properties: ['title'] }, { properties: ['completed', 'createdAt'] }]
})
export class Todo extends EntityBase {}
```

### 2. JSON/JSONB 支持

存储和查询 JSON 数据：

```typescript
@Entity({
  name: 'Settings',
  properties: [
    {
      name: 'config',
      type: PropertyType.json,
      default: () => ({ theme: 'light', language: 'zh-CN', notifications: true })
    }
  ]
})
export class Settings extends EntityBase {}

// 查询 JSON 字段
const settings = await firstValueFrom(
  Settings.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'config->theme', operator: '=', value: 'dark' }]
    }
  })
);
```

### 3. 全文搜索

PGlite 原生支持 PostgreSQL 的 `tsvector` / GIN 索引；当前 Aiao 元数据 API 暂未直接暴露这些扩展字段，需要通过 raw SQL 自行创建索引。结构化字段的全文搜索请优先使用 [`@aiao/rx-plugin-search`](/plugins/rx-plugin-search/README.md)：本适配器已支持（pg-tsvector 后端）；SQLite 家族里兼容 sqlite-wasm / sqlite / sqliteai（FTS5 后端），wa-sqlite 与小程序适配器尚未放行。

### 4. 数组类型

```typescript
@Entity({
  name: 'Post',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'tags', type: PropertyType.stringArray, default: () => [] }
  ]
})
export class Post extends EntityBase {}

// 查询包含特定标签的文章
const posts = await firstValueFrom(
  Post.find({
    where: {
      combinator: 'and',
      rules: [{ field: 'tags', operator: '@>', value: ['typescript'] }]
    }
  })
);
```

## 高级功能

### 事务支持

PGlite 支持完整的 ACID 事务（正确入口是适配器的 `transaction()`，见[事务](/model-mutation/transaction.md)）：

```typescript
import type { TransactionExecutor } from '@aiao/rx';

const adapter = await rx.getAdapter('pglite');

await adapter.transaction(async (executor: TransactionExecutor) => {
  // 持有 executor 才算「在本事务内」
  const todoRepo = executor.getRepository(Todo);
  // 仓库只收实体实例，不收普通对象
  await todoRepo.create(rx.entityManager.instantiate(Todo, { title: '任务 1' }));
  await todoRepo.create(rx.entityManager.instantiate(Todo, { title: '任务 2' }));

  // await new Todo().save(); // ❌ 落回适配器队列并永久挂起
});
```

> 事务回调签名自 C2 起由 `(client)` 收紧为 `(executor: TransactionExecutor)`。零参回调仍兼容 —— TypeScript 允许形参更少。

### 触发器

PGlite 支持数据库触发器（通过 Aiao 的钩子机制）：

```typescript
@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string },
    { name: 'updatedAt', type: PropertyType.date }
  ]
})
export class Todo extends EntityBase {
  // 保存前自动更新时间戳
  beforeSave() {
    this.updatedAt = new Date();
  }
}
```

### 视图支持

创建数据库视图（经适配器公开的 `writeQuery()` 下发 DDL）：

```typescript
// 在适配器初始化后执行
await rx.connect('pglite');

const adapter = await rx.getAdapter('pglite');

// 创建视图
await adapter.writeQuery(`
  CREATE VIEW active_todos AS
  SELECT * FROM todos
  WHERE completed = false
`);
```

## 性能优化

### 1. 索引优化

合理使用索引提升查询性能：

```typescript
@Entity({
  indexes: [
    // 单列索引
    { properties: ['createdAt'] },
    // 复合索引
    { properties: ['completed', 'createdAt'] }
  ]
})
export class Todo extends EntityBase {
  // ...
}
```

> 需要 GIN / partial / expression 等 PostgreSQL 专有索引时，目前请通过 raw SQL 在迁移阶段自行创建。

### 2. 查询优化

使用 EXPLAIN 分析查询（经适配器公开的 `query()` 下发）：

```typescript
const adapter = await rx.getAdapter('pglite');

const result = await adapter.query(`
  EXPLAIN ANALYZE
  SELECT * FROM todos
  WHERE completed = false
  ORDER BY created_at DESC
  LIMIT 20
`);

console.log('查询计划:', result);
```

### 3. 批量操作

使用事务批量执行操作：

```typescript
import type { TransactionExecutor } from '@aiao/rx';

const adapter = await rx.getAdapter('pglite');

await adapter.transaction(async (executor: TransactionExecutor) => {
  const todoRepo = executor.getRepository(Todo);
  for (const item of largeDataSet) {
    await todoRepo.create(rx.entityManager.instantiate(Todo, { title: item.title }));
  }
});
```

### 4. 复用连接

每个 AiaoRx 实例连接时各自打开一个 PGlite，不能共用在外面建好的 PGlite 实例。同一个页面里只建一个 AiaoRx 实例，各处共用它：

```typescript
let ready: Promise<AiaoRx> | undefined;

async function openDatabase(): Promise<AiaoRx> {
  const rx = new AiaoRx({
    dbName: 'myapp',
    entities: [Todo],
    sync: { local: { adapter: 'pglite' }, type: SyncType.None }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));
  await rx.connect('pglite');
  return rx;
}

// 第一次调用时连接，之后返回同一个实例；连接失败时清空，下次调用重新连接
export const getDatabase = (): Promise<AiaoRx> =>
  (ready ??= openDatabase().catch(error => {
    ready = undefined;
    throw error;
  }));
```

## 浏览器兼容性

- **Chromium**：自动测试只在 Chromium 上跑，覆盖 IndexedDB 与内存模式。
- **Safari、Firefox**：没有测过，能不能用、最低要哪个版本都没有核实。要支持它们，先在目标浏览器里跑一遍自己的应用。
- **OPFS 模式**：自动测试在 Chromium 里用 Vite 的开发与生产两种模式打开真实的 OPFS 库，写一行，断开重连和刷新后再读回来；没有覆盖更多场景。Angular 的写法手工验证过，没有自动测试。

IndexedDB 模式需要 WebAssembly 与 IndexedDB；OPFS 模式还需要 Worker 与 OPFS 同步访问句柄。

## 对比 SQLite

### PGlite 优势

- ✅ 完整的 PostgreSQL SQL 语法
- ✅ 原生 JSON/JSONB 支持
- ✅ 数组类型支持
- ✅ 全文搜索功能更强大
- ✅ 更多的数据类型
- ✅ 更好的扩展性

### PGlite 劣势

- ⚠️ 文件大小较大（~3-4MB）
- ⚠️ 初始化时间稍长

### 选择建议

**选择 PGlite 如果：**

- 需要完整的 PostgreSQL 功能
- 使用 JSON/JSONB 数据
- 需要全文搜索
- 后端也使用 PostgreSQL（保持一致性）

**选择 SQLite 如果：**

- 追求最小体积
- 需要最佳兼容性
- 不需要高级 PostgreSQL 特性

## 故障排查

### 数据库初始化失败

PGlite 在 `connect()` 里创建，等它完成再读写：

```typescript
// ✅ 正确：等待连接完成
await rx.connect('pglite');

// ❌ 错误：没有等待
rx.connect('pglite');
```

### 存储空间不足

IndexedDB 有配额限制，可以请求更多空间：

```typescript
if ('storage' in navigator && 'persist' in navigator.storage) {
  const isPersisted = await navigator.storage.persist();
  console.log(`持久化存储: ${isPersisted}`);
}
```

### 查询性能问题

1. 检查是否创建了合适的索引
2. 使用 EXPLAIN 分析查询计划
3. 考虑添加复合索引

## 迁移指南

### 从 SQLite 迁移到 PGlite

Aiao 没有整库导出/导入 API。保留数据的迁移方式是：保持旧库连接，用公开的查询/写入 API 把数据搬进一个**新 `dbName`** 的目标库，校验后再断开旧库（口径见[适配器切换与数据迁移](/migration/adapters.md)）。

```typescript
import { firstValueFrom } from 'rxjs';

// 1. 保持 SQLite 旧库连接，读出全部数据
const sqliteAiaoRx = /* 现有的 SQLite AiaoRx 实例 */;
const todos = await firstValueFrom(Todo.find({ where: { combinator: 'and', rules: [] } }));

// 2. 创建 PGlite 实例（新 dbName，避免与旧库的底层存储互相覆盖）
const pgliteAiaoRx = new AiaoRx({
  dbName: 'myapp-pglite',
  entities: [Todo],
  sync: {
    local: { adapter: 'pglite' },
    type: SyncType.None
  }
});

pgliteAiaoRx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

await pgliteAiaoRx.connect('pglite');

// 3. 写入目标库
for (const todo of todos) {
  const copy = new Todo();
  Object.assign(copy, todo);
  await copy.save();
}

// 4. 校验数量一致后，断开旧库
await sqliteAiaoRx.disconnect('wa-sqlite');
```

## 完整示例

```typescript
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { firstValueFrom } from 'rxjs';

// 定义实体
@Entity({
  name: 'Todo',
  properties: [
    { name: 'title', type: PropertyType.string, required: true },
    { name: 'completed', type: PropertyType.boolean, default: false },
    { name: 'tags', type: PropertyType.stringArray, default: () => [] },
    {
      name: 'metadata',
      type: PropertyType.json,
      default: () => ({ priority: 0, category: 'default' })
    }
  ],
  indexes: [
    { name: 'idx_todo_created_at', properties: ['createdAt'] },
    { name: 'idx_todo_completed_created_at', properties: ['completed', 'createdAt'] }
  ]
})
export class Todo extends EntityBase {
  title!: string;
  completed!: boolean;
  tags!: string[];
  metadata!: { priority?: number; category?: string };
}

// 初始化数据库
async function initDatabase() {
  const rx = new AiaoRx({
    dbName: 'todo-app',
    entities: [Todo],
    sync: {
      local: { adapter: 'pglite' },
      type: SyncType.None
    }
  });

  // 注册 PGlite 适配器
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { dataDir: `idb://rx-${db.config.dbName}` }));

  // 连接数据库
  await rx.connect('pglite');

  return rx;
}

// 使用数据库
async function main() {
  const rx = await initDatabase();

  // 创建待办
  const todo = new Todo();
  todo.title = '学习 PostgreSQL';
  todo.tags = ['database', 'postgresql'];
  todo.metadata = { priority: 1, category: 'learning' };
  await todo.save();

  // 按标题查询，最新的在前
  const todos = await firstValueFrom(
    Todo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'title', operator: 'contains', value: 'PostgreSQL' }]
      },
      orderBy: [{ field: 'createdAt', sort: 'desc' }]
    })
  );

  console.log('标题里有 PostgreSQL 的待办:', todos);

  // JSON 查询
  const highPriority = await firstValueFrom(
    Todo.find({
      where: {
        combinator: 'and',
        rules: [{ field: 'metadata', operator: 'contains', value: { priority: 1 } }]
      }
    })
  );

  console.log('高优先级待办:', highPriority);
}

main();
```

## 参考

- [PGlite](https://github.com/electric-sql/pglite)
- [PostgreSQL 文档](https://www.postgresql.org/docs/)
- [模型定义](../model-definition/)
- [安装指南](/getting-started/install.md)
