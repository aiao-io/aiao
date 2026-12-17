# rx-plugin-search-react

[`@aiao/rx-plugin-search`](/api/rx-plugin-search/README.md) 的 React 集成层。提供 `useSearch()` hook，将搜索插件的 `SearchHandle` 适配为 React 状态消费接口。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-search @aiao/rx-plugin-search-react react rxjs
```

## 用法

```tsx
import type { AiaoRx } from '@aiao/rx';
import { aiaoRxPluginSearch } from '@aiao/rx-plugin-search';
import { useSearch, type UseSearchReturn } from '@aiao/rx-plugin-search-react';

export async function startSearch(database: AiaoRx): Promise<void> {
  database.use(aiaoRxPluginSearch, { debounce: 200, pageSize: 20 });
  await database.connect('sqlite-wasm');
  await database.searchPlugin.ready;
}

export function SearchPage({ database }: { readonly database: AiaoRx }) {
  const search: UseSearchReturn = useSearch(database, {
    collections: ['Article'],
    initialQuery: ''
  });

  return (
    <main>
      <label>
        Search
        <input value={search.query} onChange={event => search.setQuery(event.currentTarget.value)} />
      </label>
      `{search.error && <p role="alert">{search.error.message}</p>}` `
      {search.state === 'error' && <button onClick={search.retry}>Retry</button>}`
      <ul>
        {search.results.map(result => (
          <li key={`${result.collection}:${result.id}`}>{result.snippet}</li>
        ))}
      </ul>
      `{search.hasMore && <button onClick={() => void search.loadMore()}>Load more</button>}`
      <button onClick={search.clear}>Clear</button>
    </main>
  );
}
```

`startSearch()` 必须在渲染 `SearchPage` 前完成。插件声明 `inject: ['adapter:local']`，宿主在本地
适配器就绪后才安装它，因此 `await connect()` 返回时 FTS 已经装好；`database.searchPlugin.ready`
是「装上没有」的显式确认——安装成功 resolve，失败 reject 原始错误，纪元被释放（断连 / 回滚）后
reject `destroyed`。它一个连接纪元一格，重连之后要重新读一次，不能当成永远成功的探针。

`useSearch` 返回 `UseSearchReturn`。hook 持有 `SearchHandle` 的所有权，组件卸载或重建时自动
`destroy()`；调用方不要再次销毁底层 handle。

### 重建契约（三端一致）

`source` 变化、或 `options` 的 `collections` / `debounce` / `pageSize` / `snippetLength`
任一变化时，旧 `SearchHandle` 被销毁、新 handle 以**用户当前 query** 播种：

- `initialQuery` **只在首次创建时**作种子，此后不再参与重建判据，
  因此传 `initialQuery: query` 不会导致每次击键重建 handle；
- `options` 按语义（而非引用）比较，每次渲染新建的字面量不触发重建；
- 重建后 `loadMore` / `clear` / `retry` 一律路由到最新 handle，旧 handle 的晚到 emission 不再写入输出。

判据由 core 的 `searchOptionsEqual` 三端共用，重建时机不会因框架而异。

三框架同功能对称：Angular 用 `useSearch`（[`@aiao/rx-plugin-search-angular`](/api/rx-plugin-search-angular/README.md)），Vue 用 `useSearch`（[`@aiao/rx-plugin-search-vue`](/api/rx-plugin-search-vue/README.md)）。

## 文档

- 仓库主页：[https://github.com/aiao-io/aiao](https://github.com/aiao-io/aiao)
- 框架集成与搜索指南见项目文档站

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

## Classes

| Class                                                                               | Description                                                                                                                               |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [SearchExecutionError](/api/rx-plugin-search-react/classes/SearchExecutionError.md) | 运行时执行错误（SQL 失败 / 存储不可用）；可通过 [SearchHandle.retry](/api/rx-plugin-search-react/interfaces/SearchHandle.md#retry) 恢复。 |

## Interfaces

| Interface                                                                      | Description                                                                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| [SearchHandle](/api/rx-plugin-search-react/interfaces/SearchHandle.md)         | 由 `collection.search()` / `aiaoRx.search()` 返回的响应式句柄。                                                          |
| [SearchOptions](/api/rx-plugin-search-react/interfaces/SearchOptions.md)       | 单次搜索请求的可调参数；可覆盖 [SearchPluginOptions](/api/rx-plugin-search/interfaces/SearchPluginOptions.md) 全局默认。 |
| [SearchResult](/api/rx-plugin-search-react/interfaces/SearchResult.md)         | 单条搜索命中。                                                                                                           |
| [SearchSourceLike](/api/rx-plugin-search-react/interfaces/SearchSourceLike.md) | 暴露 `search()` 方法的最小数据源形状（`AiaoRx` / `RxCollection`）。                                                      |
| [UseSearchReturn](/api/rx-plugin-search-react/interfaces/UseSearchReturn.md)   | [useSearch](/api/rx-plugin-search-react/functions/useSearch.md) 返回值。                                                 |

## Type Aliases

| Type Alias                                                             | Description                 |
| ---------------------------------------------------------------------- | --------------------------- |
| [SearchState](/api/rx-plugin-search-react/type-aliases/SearchState.md) | `SearchHandle` 状态机五态。 |

## Functions

| Function                                                        | Description                                       |
| --------------------------------------------------------------- | ------------------------------------------------- |
| [useSearch](/api/rx-plugin-search-react/functions/useSearch.md) | 将 `SearchHandle` 的响应式输出适配为 React hook。 |
