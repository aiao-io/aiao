# @aiao/rx-plugin-search

`@aiao/rx-plugin-search` 为 `@aiao/rx` 提供**统一的全局全文搜索入口**，基于 SQLite FTS5 的外部内容表与同步 trigger，让带 `searchable: true` 标注的字段在任意 INSERT/UPDATE/DELETE 后保持索引一致，并通过单一 `aiaoRx.search(query)` / `collection.search(query)` API 暴露响应式结果流。

> 适配器放行名单以 [backend-registry.ts](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-search/src/backend/backend-registry.ts) 的登记表为准：`sqlite-wasm` / `sqlite` / `sqliteai` 走 SQLite FTS5 后端，`pglite` 走 `pg-tsvector` 后端；`wa-sqlite` 与 `wa-sqlite-miniprogram` 登记为 `unverified`（未实测放行）。其余适配器无本地 SQL 连接，未放行的适配器在插件注册阶段抛 `SearchUnsupportedAdapterError` fail-fast。

## 核心特性

- **FTS5 外部内容表**：不重复存储文本，原表是 single source of truth
- **同步 trigger**：INSERT / UPDATE / DELETE 自动同步；`stringArray` 字段通过 `json_each + group_concat` 展开
- **响应式状态机**：`idle → loading → success / empty / error`，严格五态
- **默认 300ms 防抖**：`setQuery` 连续输入只触发末次查询；数据变更引发的重查**绕过防抖**直通
- **失败保留**：`error` 态保留最后一次查询词与结果，`retry()` 一键重试
- **schema 漂移检测**：基于字段签名比对，不匹配立即抛 `SearchSchemaMismatchError`，不静默覆盖
- **三框架绑定**：Angular `useSearch` / React `useSearch` / Vue `useSearch` API 对齐

## 安装

```bash npm2yarn
npm install @aiao/rx-plugin-search
# 框架绑定（按需选其一）
npm install @aiao/rx-plugin-search-angular
npm install @aiao/rx-plugin-search-react
npm install @aiao/rx-plugin-search-vue
```

peer dependencies：`@aiao/rx-adapter-pglite`、`@aiao/rx-adapter-sqlite-wasm`（均为可选）；`@aiao/rx` / `@aiao/rx-adapter-sqlite-core` / `rxjs` 为常规依赖。

## Schema 标注

仅以下字段接口支持 `searchable: true`：

- `StringProperty`
- `EnumProperty`
- `StringArrayProperty`（数组元素按 `\n` join 后索引）

```typescript
import { Entity, EntityBase, PropertyType } from '@aiao/rx';

@Entity({
  name: 'Article',
  tableName: 'article',
  properties: [
    { name: 'id', type: PropertyType.uuid, primary: true },
    { name: 'title', type: PropertyType.string, required: true, searchable: true },
    { name: 'body', type: PropertyType.string, required: true, searchable: true },
    { name: 'tags', type: PropertyType.stringArray, default: () => [], searchable: true },
    { name: 'status', type: PropertyType.enum, enum: ['draft', 'published'], searchable: true },
    { name: 'views', type: PropertyType.integer } // 不参与搜索
  ]
})
class Article extends EntityBase {}
```

同一 entity 至少标注一个 `searchable` 字段才会建立 FTS5 表；否则该 collection 不挂载 `.search()`。

## 注册插件

```typescript
import { AiaoRx, SyncType } from '@aiao/rx';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';

const rx = new AiaoRx({
  dbName: 'myapp',
  entities: [Article],
  sync: { type: SyncType.None, local: { adapter: 'sqlite-wasm' } }
});
rx.use(aiaoRxPluginSearch, {
  debounce: 300, // 默认 300ms；0 表示关闭
  pageSize: 50,
  snippetLength: 120,
  excludedCollections: [] // 全局排除某些 collection
});
await rx.connect('sqlite-wasm');
```

## Angular 集成

```typescript
import { Component, inject } from '@angular/core';
import { AiaoRx } from '@aiao/rx';
import { useSearch } from '@aiao/rx-plugin-search-angular';

@Component({
  selector: 'app-search',
  template: `
    <input
      [value]="query()"
      (input)="setQuery($any($event.target).value)"
      aria-label="搜索"
      role="searchbox"
      type="search"
    />
    <p [attr.aria-live]="'polite'">
      @switch (state()) {
        @case ('loading') {
          搜索中…
        }
        @case ('empty') {
          无结果
        }
        @case ('error') {
          出错：{{ error()?.message }}
          <button (click)="retry()">重试</button>
        }
        @case ('success') {
          共 {{ results().length }} 条
        }
      }
    </p>
  `
})
export class SearchComponent {
  private readonly db = inject(AiaoRx);
  private readonly handle = useSearch(this.db);

  readonly query = this.handle.query;
  readonly results = this.handle.results;
  readonly state = this.handle.state;
  readonly error = this.handle.error;

  setQuery(q: string) {
    this.query.set(q);
  }
  retry() {
    this.handle.retry();
  }
}
```

## React 集成

```tsx
'use client';
import { useSearch } from '@aiao/rx-plugin-search-react';
import { useAiaoRx } from '@aiao/rx-react';

export function SearchPage() {
  const db = useAiaoRx();
  const { query, setQuery, results, state, error, retry } = useSearch(db);
  return (
    <div>
      <input type="search" role="searchbox" value={query} onChange={e => setQuery(e.target.value)} aria-label="搜索" />
      <p aria-live="polite">
        {state === 'loading' && '搜索中…'}
        {state === 'empty' && '无结果'}
        {state === 'error' && (
          <>
            出错：{error?.message} <button onClick={retry}>重试</button>
          </>
        )}
        {state === 'success' && `共 ${results.length} 条`}
      </p>
    </div>
  );
}
```

## Vue 集成

```vue
<script lang="ts" setup>
import { useAiaoRx } from '@aiao/rx-vue';
import { useSearch } from '@aiao/rx-plugin-search-vue';

const db = useAiaoRx();
const { query, results, state, error, retry } = useSearch(db);
</script>

<template>
  <input v-model="query" aria-label="搜索" role="searchbox" type="search" />
  <p aria-live="polite">
    <span v-if="state === 'loading'">搜索中…</span>
    <span v-else-if="state === 'empty'">无结果</span>
    <span v-else-if="state === 'error'">
      出错：{{ error?.message }}
      <button @click="retry">重试</button>
    </span>
    <span v-else-if="state === 'success'">共 {{ results.length }} 条</span>
  </p>
</template>
```

## API 参考

### `aiaoRxPluginSearch(options?)`

| 选项                  | 类型                | 默认值 | 说明                     |
| --------------------- | ------------------- | ------ | ------------------------ |
| `debounce`            | `number`            | `300`  | 输入防抖（ms）；`0` 关闭 |
| `pageSize`            | `number`            | `50`   | 每页结果数               |
| `snippetLength`       | `number`            | `120`  | 命中 snippet 字符数上限  |
| `excludedCollections` | `readonly string[]` | `[]`   | 全局排除的 collection 名 |

### `aiaoRx.search(query, options?)` / `collection.search(query, options?)`

返回 `SearchHandle`：

| 成员          | 类型                                            | 说明                                               |
| ------------- | ----------------------------------------------- | -------------------------------------------------- |
| `results$`    | `Observable<readonly SearchResult[]>`           | 结果流（BM25 rank 升序）                           |
| `state$`      | `Observable<SearchState>`                       | `idle` / `loading` / `success` / `empty` / `error` |
| `error$`      | `Observable<SearchExecutionError \| undefined>` | 最近一次执行错误                                   |
| `hasMore$`    | `Observable<boolean>`                           | 是否还有下一页                                     |
| `setQuery(q)` | `(q: string) => void`                           | 更新查询；入防抖通道                               |
| `loadMore()`  | `() => Promise<void>`                           | 追加下一页；无更多时 no-op                         |
| `clear()`     | `() => void`                                    | 清空查询 → idle                                    |
| `retry()`     | `() => void`                                    | 在 `error` 态用最后查询词重入 loading              |
| `destroy()`   | `() => void`                                    | 取消所有订阅                                       |

### `SearchResult`

| 字段           | 说明                               |
| -------------- | ---------------------------------- |
| `entity`       | 实体名（如 `Article`）             |
| `collection`   | Aiao collection 名                 |
| `id`           | 主键                               |
| `rank`         | BM25 rank（升序）                  |
| `matchedField` | 命中字段名                         |
| `snippet`      | 命中片段（原文截断，无 HTML 标记） |

### 错误类型

- **`SearchSchemaMismatchError`** — 索引的签名与现在的可搜索字段不一致；**不会自动删掉重建**，恢复办法见 [Schema 漂移处理](#schema-漂移处理)
- **`SearchExecutionError`** — 运行时执行错误（SQL 失败等）；可通过 `retry()` 恢复，`cause` 暴露原始异常
- **`SearchUnsupportedAdapterError`** — 使用未放行的 adapter；在插件注册阶段 fail-fast

## 可达性（A11y）

绑定层不强制 DOM，但 demo / 文档统一约定：

- 输入框 `role="searchbox"` + `aria-label`
- 状态文案容器 `aria-live="polite"`
- 搜索中写入 `aria-busy="true"`
- 错误态的"重试"按钮需键盘可达
- 空状态 / 结果数量由 `aria-live` 区域宣告

## Schema 漂移处理

第一次给一张表建索引时，插件按 `(表, 可搜索字段, 分词版本)` 算出签名，写进 Aiao 的迁移记录。以后每次连接都比对签名：

- **签名一致**：直接复用，`.search()` 立即可用
- **签名不一致**：抛 `SearchSchemaMismatchError`，**不会自动删掉重建**

增删可搜索的字段、给它改名，或者插件换了分词版本，签名都会变。

> 设计意图：索引与触发器一旦建立即视为用户数据；自动重建要重新扫描整张表，也可能丢掉索引的一致性保证，所以先停下来，由应用决定。

恢复的办法是把旧的索引、触发器和安装记录一起删掉。写成一条[应用迁移](../../migration/schema.md)，每个用户的库在升级时各跑一次；迁移里还要改这张表的，先跑这几句，再改表。下面以 `public` 命名空间的 `article` 表为例，换成自己的命名空间和表名。每次调用 `executor.query()` 只放一句。

SQLite 系列，物理表名是 `<命名空间>$<表名>`：

```sql
DROP TRIGGER IF EXISTS "_fts_public$article_ai";
DROP TRIGGER IF EXISTS "_fts_public$article_ad";
DROP TRIGGER IF EXISTS "_fts_public$article_au";
DROP TABLE IF EXISTS "_fts_public$article";
DELETE FROM "rx$rx_migration" WHERE name GLOB 'fts5__public$article__v1__*';
```

PGlite：

```sql
SET CONSTRAINTS ALL IMMEDIATE;
DROP TRIGGER IF EXISTS "article__fts_trg" ON "public"."article";
ALTER TABLE IF EXISTS "public"."article" DROP COLUMN IF EXISTS "_fts";
DELETE FROM "rx"."rx_migration" WHERE starts_with("name", 'pgfts__public$article__v1__');
SET CONSTRAINTS ALL DEFERRED;
```

迁移跑完之后，插件在同一次连接里按现在的字段重新建索引，并给已有的行补上。

## 可写检出位

[`@aiao/rx-plugin-working-tree`](../rx-plugin-working-tree/README.md) 的可写检出位在同一个库里各有一套业务表（影子表），每套表各有一份全文索引：

- `checkouts.add()` 在建表的同一笔事务里给检出位的表建索引并回填（本插件声明的 `worktreeTableSet.created` 钩子）。SQLite 是影子表自己的 `_fts_<物理表名>` 虚拟表与触发器，PostgreSQL 是影子 schema 里那张表上的 `_fts` 列、GIN 索引与触发器。
- 查询按实例此刻挂着的那套表走：挂上检出位只搜得到它的表，挂回主检出位只搜得到主表；换挂之后已有的 `SearchHandle` 自动重查。
- 检出位开的时候还没装本插件的，挂上之后头一次搜时在一笔事务里补建。
- 迁移记录（上一节）只记主表集。检出位那份按目录判断齐不齐，缺了就补；删检出位时跟着表一起删。
- 本插件给检出位的指纹贡献一段（后端，与成员上每个安装计划的签名：可搜索字段与分词版本）：字段、分词版本或排除名单变了，检出位挂上时整套重建、索引随之重建。

## 字段级排除

只有同时满足以下条件的字段才会进入 FTS5 索引：

1. 类型为 `StringProperty` / `EnumProperty` / `StringArrayProperty`
2. 显式标注 `searchable: true`

不满足的字段（如 `IntegerProperty`、未标注的 `string`）**完全不参与索引、不参与 BM25 rank**，也不会出现在 `SearchResult.matchedField` 中。

```typescript
{ name: 'title', type: PropertyType.string, searchable: true },   // 索引
{ name: 'body',  type: PropertyType.string, searchable: true },   // 索引
{ name: 'views', type: PropertyType.integer },                    // 不索引
{ name: 'note',  type: PropertyType.string }                      // 不索引（未标注）
```

## Collection 范围控制

`aiaoRx.search(query, options)` 在聚合时按以下顺序求交集：

1. **Candidates**：所有「至少一个 `searchable` 字段」的 collection
2. **Plugin-level exclusion**：减去 `excludedCollections`（硬排除，无论调用层是否要求）
3. **Per-call allowlist**：与 `SearchOptions.collections` 求交集（缺省时跳过此步）

```typescript
// 全局排除评论；本次调用仅在 Article 上搜
db.search('rx', { collections: ['Article'] });
```

未挂载 `searchable` 字段的 collection 不会暴露 `collection.search()`，调用 `(collection as any).search` 会得到 `undefined`，可用作能力探测。

> 该解析逻辑由 [resolveSearchScope](https://github.com/aiao-io/aiao/blob/main/packages/rx-plugin-search/src/core/scope-resolver.ts) 纯函数实现，可独立单测。

## 响应式更新与 retry

`SearchHandle` 对外暴露五态 + 两路重查通道：

- **用户输入路径**：`setQuery(q)` → 默认 300 ms 防抖 → 入 `loading`
- **数据变更路径**：底层 entity create/update/remove 事件**绕过防抖**直通 pipeline，保证写入后立即看到结果
- **失败保留**：`error` 态保留最后一次查询词与上一组结果（不会清空 UI）
- **retry 重入**：`retry()` 在 `error` 态用 `lastQuery` 重新进入 `loading`；其他态 no-op

恢复成功**不引入第六种状态**：状态从 `error → loading → success/empty`，UI 通过 `aria-live` 区域宣告变化。

```ts
// React 例：失败后用户点击 "重试"
{state === 'error' && (
  <button onClick={retry} aria-label="重试上次搜索">
    重试
  </button>
)}
```
