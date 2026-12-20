# rx-react

React 19 integration for AiaoRX. The package provides the database provider, reactive query hooks, graph queries, cursor infinite scrolling, async actions, persisted state, entity-change rendering, and sync state.

## Install

```bash
pnpm add @aiao/rx @aiao/rx-react rxjs react react-dom
```

## Provide a database

```tsx
import { AiaoRxProvider } from '@aiao/rx-react';

export function App() {
  return (
    <AiaoRxProvider db={database}>
      <TodoList />
    </AiaoRxProvider>
  );
}
```

A provider can receive an instance, Promise, or factory through the package's `AiaoRxSource` contract. Provider-created instances are destroyed with the provider. Application-owned instances remain application-owned.

## Query data

- `useGet` reads a single ID.
- `useFindOne` and `useFindOneOrFail` read the first match.
- `useFind` and `useFindAll` read matching rows.
- `useFindByCursor` reads a page.
- `useCount` counts matching rows.

Graph API: `useGraphNeighbors`, `useCountNeighbors`, and `useGraphPaths` query entities configured with the graph plugin.

```tsx
import { useCount, useFind, useGet } from '@aiao/rx-react';

export function TodoList() {
  const todos = useFind(Todo, { where: { combinator: 'and', rules: [] } });
  const todo = useGet(Todo, '00000000-0000-4000-8000-000000000001');
  const count = useCount(Todo, { where: { combinator: 'and', rules: [] } });

  return <div>{count.value} todos</div>;
}
```

Query resources expose a current `value`, `isLoading`, `error`, `hasValue`, and `isEmpty` state. Read these properties during render. `useAction`, `useInfiniteScroll`, `usePersistedState`, `useEntityChange`, and `useSyncState` use the same lifecycle semantics as the Angular and Vue bindings.

Run package tests with:

```bash
pnpm  nx test rx-react --run
```

Read the [English React guide](https://docs.aiao.io/en/docs/frameworks/react) and the [Chinese mirror](https://github.com/aiao-io/aiao/blob/main/packages/rx-react/README.zh-CN.md) for the complete API.

AiaoRX 的 React 绑定。
提供数据库 Provider 和响应式 React Hooks。

## Interfaces

| Interface                                                                    | Description                                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [ActionResource](/api/rx-react/interfaces/ActionResource.md)                 | [useAction](/api/rx-react/functions/useAction.md) 的返回值。                 |
| [AiaoRxProviderSet](/api/rx-react/interfaces/AiaoRxProviderSet.md)           | 一组相互隔离的 AiaoRx Provider 与读取 hook。                                 |
| [AiaoRxResource](/api/rx-react/interfaces/AiaoRxResource.md)                 | React 查询 hook 在当前 render 返回的资源快照。                               |
| [EntityChangeOptions](/api/rx-react/interfaces/EntityChangeOptions.md)       | [useEntityChange](/api/rx-react/functions/useEntityChange.md) 的时间窗配置。 |
| [EntityChangeResource](/api/rx-react/interfaces/EntityChangeResource.md)     | 实体 patch 到 React 渲染的桥接结果。                                         |
| [GraphPath](/api/rx-react/interfaces/GraphPath.md)                           | 图路径结果                                                                   |
| [InfiniteScrollResource](/api/rx-react/interfaces/InfiniteScrollResource.md) | -                                                                            |
| [NeighborResult](/api/rx-react/interfaces/NeighborResult.md)                 | 图邻居查询结果（基础）                                                       |
| [PersistedState](/api/rx-react/interfaces/PersistedState.md)                 | 某个 `namespace + name` 的持久化状态。                                       |
| [ProviderProps](/api/rx-react/interfaces/ProviderProps.md)                   | [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md) 的 props。       |

## Type Aliases

| Type Alias                                                             | Description                                                                                |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| [AiaoRxProviderType](/api/rx-react/type-aliases/AiaoRxProviderType.md) | AiaoRx Provider 组件类型。                                                                 |
| [AiaoRxSource](/api/rx-react/type-aliases/AiaoRxSource.md)             | `AiaoRxProvider` 接受的数据库形态：实例、Promise，或返回二者之一的工厂。                   |
| [GraphQueryResult](/api/rx-react/type-aliases/GraphQueryResult.md)     | 带资源截断状态的图查询数组。                                                               |
| [SyncStateResource](/api/rx-react/type-aliases/SyncStateResource.md)   | [useSyncState](/api/rx-react/functions/useSyncState.md) 在当前 render 返回的同步状态快照。 |
| [UseAiaoRx](/api/rx-react/type-aliases/UseAiaoRx.md)                   | 从显式参数或最近的 Provider 读取 AiaoRx 的 hook 类型；未就绪时抛错。                       |
| [UseAiaoRxOptional](/api/rx-react/type-aliases/UseAiaoRxOptional.md)   | 从显式参数或最近的 Provider 读取 AiaoRx 的 hook 类型；未就绪时返回 `undefined`。           |
| [UseOptions](/api/rx-react/type-aliases/UseOptions.md)                 | React 查询 hook 接受的选项形态。                                                           |

## Variables

| Variable                                                                | Description                                                                                                             |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)             | 默认 AiaoRx Provider；`db` 可以是实例、Promise 或工厂，见 [AiaoRxSource](/api/rx-react/type-aliases/AiaoRxSource.md)。  |
| [useAiaoRx](/api/rx-react/variables/useAiaoRx.md)                       | 读取显式传入的 AiaoRx，或最近的 [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)。                           |
| [useAiaoRxOptional](/api/rx-react/variables/useAiaoRxOptional.md)       | 读取显式传入的 AiaoRx，或最近的 [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)，取不到时返回 `undefined`。 |
| [useHasAiaoRxProvider](/api/rx-react/variables/useHasAiaoRxProvider.md) | 组件树中有没有最近的 [AiaoRxProvider](/api/rx-react/variables/AiaoRxProvider.md)。                                      |

## Functions

| Function                                                            | Description                                                      |
| ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| [makeAiaoRxProvider](/api/rx-react/functions/makeAiaoRxProvider.md) | 创建隔离的 AiaoRx React context 与访问 hook。                    |
| [useAction](/api/rx-react/functions/useAction.md)                   | 把一个异步函数包装成带在途状态的 action。                        |
| [useCount](/api/rx-react/functions/useCount.md)                     | 统计匹配实体数量。                                               |
| [useCountNeighbors](/api/rx-react/functions/useCountNeighbors.md)   | 统计图实体的邻居数量。                                           |
| [useEntityChange](/api/rx-react/functions/useEntityChange.md)       | 把实体的 patch 流桥接到 React 渲染，让原地修改能实时反映到视图。 |
| [useFind](/api/rx-react/functions/useFind.md)                       | 查找多个匹配实体。                                               |
| [useFindAll](/api/rx-react/functions/useFindAll.md)                 | 查找全部实体。                                                   |
| [useFindByCursor](/api/rx-react/functions/useFindByCursor.md)       | 使用游标分页查找实体。                                           |
| [useFindOne](/api/rx-react/functions/useFindOne.md)                 | 查找第一个匹配实体。                                             |
| [useFindOneOrFail](/api/rx-react/functions/useFindOneOrFail.md)     | 查找第一个匹配实体，仓库未找到时把错误写入资源。                 |
| [useGet](/api/rx-react/functions/useGet.md)                         | 通过 ID 获取单个实体。                                           |
| [useGraphNeighbors](/api/rx-react/functions/useGraphNeighbors.md)   | 查找图实体的邻居。                                               |
| [useGraphPaths](/api/rx-react/functions/useGraphPaths.md)           | 查找图实体之间的路径。                                           |
| [useInfiniteScroll](/api/rx-react/functions/useInfiniteScroll.md)   | 使用 AiaoRx 游标查询提供无限滚动状态。                           |
| [usePersistedState](/api/rx-react/functions/usePersistedState.md)   | 创建（或复用）一份持久化到 `localStorage` 的命名空间状态。       |
| [useRepositoryQuery](/api/rx-react/functions/useRepositoryQuery.md) | 把实体静态仓库的 Observable 查询接入 React render 生命周期。     |
| [useSyncState](/api/rx-react/functions/useSyncState.md)             | 读取当前数据库的同步状态。                                       |
