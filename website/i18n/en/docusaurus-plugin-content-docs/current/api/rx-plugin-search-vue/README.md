# rx-plugin-search-vue

[`@aiao/rx-plugin-search`](/api/rx-plugin-search/README.md) 的 Vue 集成层。提供 `useSearch()` composable，将搜索插件的 `SearchHandle` 适配为 Vue `ref` / reactive 消费接口。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-search @aiao/rx-plugin-search-vue vue rxjs
```

## 用法

```vue
<script lang="ts" setup>
import { useSearch } from '@aiao/rx-plugin-search-vue';
</script>
```

- `useSearch`：返回响应式的 `SearchState`（结果、加载态与错误）
- 类型：`UseSearchReturn`、`SearchSourceLike`

挂载组件之前先装插件并连接：`database.use(aiaoRxPluginSearch, …)` → `await database.connect('sqlite-wasm')`。
插件声明 `inject: ['adapter:local']`，宿主在本地适配器就绪后才安装它，因此 `await connect()` 返回时
FTS 已经装好；`database.searchPlugin.ready` 是「装上没有」的显式确认——安装成功 resolve，失败 reject
原始错误，纪元被释放（断连 / 回滚）后 reject `destroyed`。它一个连接纪元一格，重连之后要重新读一次。

### 响应式入参与重建契约（三端一致）

`source` 与 `options` 都接受 `MaybeRefOrGetter`（值 / `Ref` / `ComputedRef` / getter）。
解析值变化时旧 `SearchHandle` 被销毁、新 handle 以**用户当前 query** 播种：

- `initialQuery` **只在首次创建时**作种子，此后不再参与重建判据，
  因此传 `initialQuery: query` 不会导致每次击键重建 handle；
- `options` 按语义（`collections` / `debounce` / `pageSize` / `snippetLength`）而非引用比较，
  每次重算新建的字面量不触发重建；
- 重建后 `loadMore` / `clear` / `retry` 一律路由到最新 handle，旧 handle 的晚到 emission 不再写入输出。

判据由 core 的 `searchOptionsEqual` 三端共用，重建时机不会因框架而异。

三框架同功能对称：Angular 用 `useSearch`（[`@aiao/rx-plugin-search-angular`](/api/rx-plugin-search-angular/README.md)），React 用 `useSearch`（[`@aiao/rx-plugin-search-react`](/api/rx-plugin-search-react/README.md)）。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 框架集成与搜索指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

rx-plugin-search-vue - Vue 集成层

提供 `useSearch()` composable，将 `@aiao/rx-plugin-search` 的 `SearchHandle` 适配为 Vue
`ref` / reactive 消费接口。

## Classes

| Class                                                                             | Description                                                                                                                             |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [SearchExecutionError](/api/rx-plugin-search-vue/classes/SearchExecutionError.md) | 运行时执行错误（SQL 失败 / 存储不可用）；可通过 [SearchHandle.retry](/api/rx-plugin-search-vue/interfaces/SearchHandle.md#retry) 恢复。 |

## Interfaces

| Interface                                                                    | Description                                                                                                              |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [SearchHandle](/api/rx-plugin-search-vue/interfaces/SearchHandle.md)         | 由 `collection.search()` / `aiaoRx.search()` 返回的响应式句柄。                                                          |
| [SearchOptions](/api/rx-plugin-search-vue/interfaces/SearchOptions.md)       | 单次搜索请求的可调参数；可覆盖 [SearchPluginOptions](/api/rx-plugin-search/interfaces/SearchPluginOptions.md) 全局默认。 |
| [SearchResult](/api/rx-plugin-search-vue/interfaces/SearchResult.md)         | 单条搜索命中。                                                                                                           |
| [SearchSourceLike](/api/rx-plugin-search-vue/interfaces/SearchSourceLike.md) | 暴露 `search()` 方法的最小数据源形状（`AiaoRx` / `RxCollection`）。                                                      |
| [UseSearchReturn](/api/rx-plugin-search-vue/interfaces/UseSearchReturn.md)   | [useSearch](/api/rx-plugin-search-vue/functions/useSearch.md) 返回值。                                                   |

## Type Aliases

| Type Alias                                                           | Description                 |
| -------------------------------------------------------------------- | --------------------------- |
| [SearchState](/api/rx-plugin-search-vue/type-aliases/SearchState.md) | `SearchHandle` 状态机五态。 |

## Functions

| Function                                                      | Description                                           |
| ------------------------------------------------------------- | ----------------------------------------------------- |
| [useSearch](/api/rx-plugin-search-vue/functions/useSearch.md) | 将 `SearchHandle` 的响应式输出适配为 Vue composable。 |
