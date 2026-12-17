# rx-plugin-search

`@aiao/rx` 的全局搜索插件。为标注 `searchable: true` 字段的 collection 提供响应式全文检索，SQLite 走 FTS5，PGlite 走 `tsvector` / GIN。

> **适配器支持面**由 `backend-registry.ts` 登记表决定：`sqlite-wasm` / `sqlite` / `sqliteai` / `pglite` 为 `supported`；
> `wa-sqlite` 与小程序为 `unverified`（**实验性**，npm 预编译 wasm 未编入 FTS5），与未登记的适配器一样在
> `createRxDatabase` 阶段抛 `SearchUnsupportedAdapterError`，不降级。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-search @aiao/rx-adapter-sqlite-wasm rxjs
```

## 用法

```typescript
import { firstValueFrom } from 'rxjs';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';

db.use(aiaoRxPluginSearch, {
  debounce: 300,
  pageSize: 50,
  snippetLength: 120
});

// connect() 会同步触发 init()，插件随后完成 FTS 安装与回填。
await db.connect('sqlite-wasm');
await db.searchPlugin.ready;

const handle = db.search('local first', { collections: ['Article'] });
const results = await firstValueFrom(handle.results$);

handle.destroy();
await db.disconnect('sqlite-wasm');
```

`db.searchPlugin.ready` 一个连接纪元一格：`connect()` 之前与安装期间是 **pending**，安装成功
resolve、失败 reject（原始错误），纪元被释放（断连 / 回滚）后 reject `destroyed`。可以在
`connect()` 之前就拿到它的引用——那一格会被本纪元的安装续用；但跨断连持有同一个引用读到的
是**那一纪元**的结果，重连之后要重新读一次。

`db.search()` 返回的 `SearchHandle` 由调用方负责 `destroy()`；Angular、React、Vue 绑定会在组件
生命周期结束时自动销毁。

## 连接纪元

插件声明 `inject: ['adapter:local']`，由宿主决定装载时机：本地适配器的引导链跑完之后才调
`install()`，插件自己不再等连接信号。因此 `await db.connect()` 返回时 FTS 已经装好——
`ready` 是给「装了没有 / 装失败了没有」的显式确认，不是必须的等待点。

entity 事件监听与状态复位都登记在 `install(scope)` 收到的作用域上。插件声明了
`lifecycle: 'scoped'`，宿主释放作用域即完成拆卸，没有第二步 `destroy()`。插件身份
`db.searchPlugin` 跨纪元存活，重新 `connect()` 会复用同一实例并重新安装 FTS。

框架绑定：Angular 用 [`@aiao/rx-plugin-search-angular`](/api/rx-plugin-search-angular/README.md)，React 用 [`@aiao/rx-plugin-search-react`](/api/rx-plugin-search-react/README.md)，Vue 用 [`@aiao/rx-plugin-search-vue`](/api/rx-plugin-search-vue/README.md)。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 插件指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

rx-plugin-search - AiaoRx 全局搜索插件

为标注 `searchable: true` 字段的 collection 提供响应式全文检索。

## Remarks

具体的全文引擎由当前 adapter 决定，见 [SEARCH\_BACKEND\_DESCRIPTORS](/api/rx-plugin-search/variables/SEARCH_BACKEND_DESCRIPTORS.md)：
SQLite 家族（`sqlite-wasm` / `sqlite` / `sqliteai`）走 FTS5 外部内容虚拟表，
`pglite` 走 PostgreSQL 物化 `tsvector` 列 + GIN 索引。
未登记或登记为待实测的 adapter 会在数据库创建阶段 fail-fast，错误里带可判别的原因。

## Classes

| Class                                                                                           | Description                                                                                                                         |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| [AiaoRxPluginSearch](/api/rx-plugin-search/classes/AiaoRxPluginSearch.md)                       | `@aiao/rx-plugin-search` 主类。                                                                                                     |
| [SearchBackendCapabilityError](/api/rx-plugin-search/classes/SearchBackendCapabilityError.md)   | adapter 名解析出的后端正确，但**活连接**缺少该后端必需的存储能力。                                                                  |
| [SearchEncryptedFieldError](/api/rx-plugin-search/classes/SearchEncryptedFieldError.md)         | 一个字段同时声明 `encrypted: true` 与 `searchable: true`。                                                                          |
| [SearchError](/api/rx-plugin-search/classes/SearchError.md)                                     | `@aiao/rx-plugin-search` 错误基类。                                                                                                 |
| [SearchExecutionError](/api/rx-plugin-search/classes/SearchExecutionError.md)                   | 运行时执行错误（SQL 失败 / 存储不可用）；可通过 [SearchHandle.retry](/api/rx-plugin-search/interfaces/SearchHandle.md#retry) 恢复。 |
| [SearchQueryLimitError](/api/rx-plugin-search/classes/SearchQueryLimitError.md)                 | 运行时执行错误（SQL 失败 / 存储不可用）；可通过 [SearchHandle.retry](/api/rx-plugin-search/interfaces/SearchHandle.md#retry) 恢复。 |
| [SearchSchemaMismatchError](/api/rx-plugin-search/classes/SearchSchemaMismatchError.md)         | FTS5 迁移签名与当前 schema 冲突；启动即抛，阻止挂载。                                                                               |
| [SearchUnsupportedAdapterError](/api/rx-plugin-search/classes/SearchUnsupportedAdapterError.md) | 当前数据库的 adapter 无法映射到任何一种搜索后端；在 `createRxDatabase` 阶段 fail-fast， 插件不挂载 `.search`，不返回降级 Handle。   |

## Interfaces

| Interface                                                                                  | Description                                                                                                              |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| [CreateSearchHandleOptions](/api/rx-plugin-search/interfaces/CreateSearchHandleOptions.md) | SearchHandle 工厂配置。                                                                                                  |
| [FtsInstallPlan](/api/rx-plugin-search/interfaces/FtsInstallPlan.md)                       | 单个 entity 的 FTS5 安装计划                                                                                             |
| [InstallFtsResult](/api/rx-plugin-search/interfaces/InstallFtsResult.md)                   | 单个 entity 的安装结果。                                                                                                 |
| [InvalidSearchableField](/api/rx-plugin-search/interfaces/InvalidSearchableField.md)       | Schema 校验失败详情。                                                                                                    |
| [MigrationRecordStore](/api/rx-plugin-search/interfaces/MigrationRecordStore.md)           | 迁移记录访问抽象。插件不直接依赖 `AiaoRxMigration` entity，方便单测与复用。                                              |
| [ResolveScopeInput](/api/rx-plugin-search/interfaces/ResolveScopeInput.md)                 | 解析参与聚合的 collection 范围。                                                                                         |
| [RuntimeSqlExecutor](/api/rx-plugin-search/interfaces/RuntimeSqlExecutor.md)               | 原子 SQL 执行接口。与 `@aiao/rx-adapter-sqlite-core` 的 `AiaoRxAdapterSqliteBase.rawQuery` 形状一致。                    |
| [SearchBackend](/api/rx-plugin-search/interfaces/SearchBackend.md)                         | 一种全文搜索后端的完整实现。                                                                                             |
| [SearchBackendCapabilities](/api/rx-plugin-search/interfaces/SearchBackendCapabilities.md) | 后端**自我声明**的能力集合。                                                                                             |
| [SearchBackendDescriptor](/api/rx-plugin-search/interfaces/SearchBackendDescriptor.md)     | 单个 adapter 的登记项。                                                                                                  |
| [SearchEngine](/api/rx-plugin-search/interfaces/SearchEngine.md)                           | 由 `createSearchEngine(...)` 返回的 engine 句柄。                                                                        |
| [SearchEngineQuery](/api/rx-plugin-search/interfaces/SearchEngineQuery.md)                 | `createSearchEngine().search(...)` 入参。                                                                                |
| [SearchHandle](/api/rx-plugin-search/interfaces/SearchHandle.md)                           | 由 `collection.search()` / `aiaoRx.search()` 返回的响应式句柄。                                                          |
| [SearchOptions](/api/rx-plugin-search/interfaces/SearchOptions.md)                         | 单次搜索请求的可调参数；可覆盖 [SearchPluginOptions](/api/rx-plugin-search/interfaces/SearchPluginOptions.md) 全局默认。 |
| [SearchPage](/api/rx-plugin-search/interfaces/SearchPage.md)                               | 单页查询结果 + 是否还有下一页。                                                                                          |
| [SearchPluginOptions](/api/rx-plugin-search/interfaces/SearchPluginOptions.md)             | `aiaoRxPluginSearch(options)` 的初始化选项。                                                                             |
| [SearchResult](/api/rx-plugin-search/interfaces/SearchResult.md)                           | 单条搜索命中。                                                                                                           |
| [SearchSourceLike](/api/rx-plugin-search/interfaces/SearchSourceLike.md)                   | 暴露 `search()` 方法的最小数据源形状（`AiaoRx` / `RxCollection`）。                                                      |
| [SearchStateSnapshot](/api/rx-plugin-search/interfaces/SearchStateSnapshot.md)             | 状态机内部快照（包含所有可观察派生字段）。                                                                               |

## Type Aliases

| Type Alias                                                                         | Description                                                                    |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [FtsExecutor](/api/rx-plugin-search/type-aliases/FtsExecutor.md)                   | SQL 执行适配器：接受参数化 SQL 返回 FTS 行。                                   |
| [PerformSearch](/api/rx-plugin-search/type-aliases/PerformSearch.md)               | 由 plugin.ts 注入的"真正干活"函数：给定查询词与页号，返回该页结果。            |
| [SearchBackendId](/api/rx-plugin-search/type-aliases/SearchBackendId.md)           | 已实现的搜索后端标识。                                                         |
| [SearchBackendStatus](/api/rx-plugin-search/type-aliases/SearchBackendStatus.md)   | 登记状态。                                                                     |
| [SearchQueryLimitKind](/api/rx-plugin-search/type-aliases/SearchQueryLimitKind.md) | 查询编译预算超限；不会执行 SQL，可通过 error$ 观察并由调用方提示用户缩短输入。 |
| [SearchState](/api/rx-plugin-search/type-aliases/SearchState.md)                   | `SearchHandle` 状态机五态。                                                    |
| [SearchStateMachine](/api/rx-plugin-search/type-aliases/SearchStateMachine.md)     | `createSearchState` 的返回值类型；可在 `SearchHandle` 实现中按结构引用。       |

## Variables

| Variable                                                                                       | Description                                                               |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [aiaoRxPluginSearch](/api/rx-plugin-search/variables/aiaoRxPluginSearch.md)                    | 插件工厂；与 `aiaoRxPluginTrigger` 等同形态。                             |
| [FULL\_SEARCH\_CAPABILITIES](/api/rx-plugin-search/variables/FULL_SEARCH_CAPABILITIES.md)      | 两套后端当前均已实现全部能力；抽成常量避免各自重复字面量导致漂移。        |
| [MAX\_CONTAINS\_FALLBACK\_ROWS](/api/rx-plugin-search/variables/MAX_CONTAINS_FALLBACK_ROWS.md) | 超过此源表行数时不执行无索引的 contains fallback。                        |
| [MAX\_QUERY\_LENGTH](/api/rx-plugin-search/variables/MAX_QUERY_LENGTH.md)                      | 原始查询最大 UTF-16 code unit 数，限制编译和 FTS 表达式的内存增长。       |
| [MAX\_QUERY\_TOKENS](/api/rx-plugin-search/variables/MAX_QUERY_TOKENS.md)                      | 单次查询最多保留的 token 数，远低于 SQLite bind / expression 硬上限。     |
| [MAX\_TOKEN\_LENGTH](/api/rx-plugin-search/variables/MAX_TOKEN_LENGTH.md)                      | 单个 token 最大 UTF-16 code unit 数，避免超长 phrase 压垮 FTS tokenizer。 |
| [SEARCH\_BACKEND\_DESCRIPTORS](/api/rx-plugin-search/variables/SEARCH_BACKEND_DESCRIPTORS.md)  | 全部登记项。                                                              |
| [SEARCHABLE\_PROPERTY\_TYPES](/api/rx-plugin-search/variables/SEARCHABLE_PROPERTY_TYPES.md)    | -                                                                         |

## Functions

| Function                                                                                            | Description                                                                                                              |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [assertSearchableSchemaValid](/api/rx-plugin-search/functions/assertSearchableSchemaValid.md)       | 汇总式校验：遇到任何非法字段即抛错，否则静默通过。                                                                       |
| [buildBackfillSql](/api/rx-plugin-search/functions/buildBackfillSql.md)                             | 回填 SQL：外部内容 FTS5 表用 rowid 绑定主键；stringArray 字段走 json_each 子查询。                                       |
| [buildFieldContainsSql](/api/rx-plugin-search/functions/buildFieldContainsSql.md)                   | 单字段 contains fallback SQL。                                                                                           |
| [buildFieldMatchExpression](/api/rx-plugin-search/functions/buildFieldMatchExpression.md)           | FTS5 列过滤表达式：`<field> : (<compiled.match>)`                                                                        |
| [buildFieldSearchSql](/api/rx-plugin-search/functions/buildFieldSearchSql.md)                       | 单字段搜索 SQL。                                                                                                         |
| [buildResetFtsSql](/api/rx-plugin-search/functions/buildResetFtsSql.md)                             | FTS5 虚拟表 reset 命令：清空索引但保留表结构。                                                                           |
| [buildSourceRowCountSql](/api/rx-plugin-search/functions/buildSourceRowCountSql.md)                 | contains fallback 前的行数预算探针。                                                                                     |
| [collectInvalidSearchableFields](/api/rx-plugin-search/functions/collectInvalidSearchableFields.md) | 扫描 entity metadata 中所有被显式标注 `searchable: true` 的字段， 收集类型不合法（非 string/enum/stringArray）的条目。   |
| [createFts5Backend](/api/rx-plugin-search/functions/createFts5Backend.md)                           | 构造 SQLite FTS5 后端。                                                                                                  |
| [createPgTsvectorBackend](/api/rx-plugin-search/functions/createPgTsvectorBackend.md)               | 构造 PostgreSQL tsvector 后端。                                                                                          |
| [createSearchBackend](/api/rx-plugin-search/functions/createSearchBackend.md)                       | 按后端标识构造后端实例。                                                                                                 |
| [createSearchEngine](/api/rx-plugin-search/functions/createSearchEngine.md)                         | 构造一个 `SearchEngine`，绑定 SQL 执行器。                                                                               |
| [createSearchHandle](/api/rx-plugin-search/functions/createSearchHandle.md)                         | 组装 [SearchHandle](/api/rx-plugin-search/interfaces/SearchHandle.md)。调用方只需关心状态流与生命周期管理。              |
| [createSearchState](/api/rx-plugin-search/functions/createSearchState.md)                           | 创建一个全新的搜索状态机。                                                                                               |
| [installFtsForEntity](/api/rx-plugin-search/functions/installFtsForEntity.md)                       | 执行单个 entity 的 FTS5 安装；幂等。                                                                                     |
| [lookupSearchBackendDescriptor](/api/rx-plugin-search/functions/lookupSearchBackendDescriptor.md)   | 查登记项。                                                                                                               |
| [resolveSearchBackend](/api/rx-plugin-search/functions/resolveSearchBackend.md)                     | 解析当前 adapter 对应的搜索后端；不可用即抛。                                                                            |
| [resolveSearchScope](/api/rx-plugin-search/functions/resolveSearchScope.md)                         | 计算最终参与搜索聚合的 collection 名列表（保持与 `candidates` 同序、去重）。                                             |
| [searchOptionsEqual](/api/rx-plugin-search/functions/searchOptionsEqual.md)                         | 判断两份 [SearchOptions](/api/rx-plugin-search/interfaces/SearchOptions.md) 在**重建 `SearchHandle` 的意义上**是否等价。 |
