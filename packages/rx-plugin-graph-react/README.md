# @aiao/rx-plugin-graph-react

[`@aiao/rx-plugin-graph`](../rx-plugin-graph) 的 React 集成层。把三个图查询接到 React 状态。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-graph @aiao/rx-react @aiao/rx-plugin-graph-react react rxjs
```

## 用法

```tsx
import { useCountNeighbors, useGraphNeighbors } from '@aiao/rx-plugin-graph-react';

export function Friends({ personId }: { readonly personId: string }) {
  const friends = useGraphNeighbors(Person, { entityId: personId, direction: 'out', level: 1 });
  const total = useCountNeighbors(Person, { entityId: personId, direction: 'out' });

  if (friends.error) return <p role="alert">{friends.error.message}</p>;

  return (
    <section aria-busy={friends.isLoading}>
      <h2>共 {total.value} 个好友</h2>
      <ul>
        {friends.value.map(({ node, level }) => (
          <li key={String(node.id)}>
            {node.name}（第 {level} 层）
          </li>
        ))}
      </ul>
    </section>
  );
}
```

三个 hook 依赖插件注册的 `GraphRepository`，应用必须先 `rx.use(aiaoRxPluginGraph)` 再 `init()`。

## API

| Hook                | 仓储方法          | 结果类型                                              | 默认值 |
| ------------------- | ----------------- | ----------------------------------------------------- | ------ |
| `useGraphNeighbors` | `findNeighbors$`  | `AiaoRxResource<GraphQueryResult<NeighborResult<T>>>` | `[]`   |
| `useCountNeighbors` | `countNeighbors$` | `AiaoRxResource<number>`                              | `0`    |
| `useGraphPaths`     | `findPaths$`      | `AiaoRxResource<GraphQueryResult<GraphPath<T>>>`      | `[]`   |

都是 [`useRepositoryQuery`](../rx-react) 的薄包装：只决定「查哪个仓储方法、默认值是什么」，订阅、错误与加载状态全部由 `@aiao/rx-react` 负责，`AiaoRxResource` 的状态组合与核心 hooks 完全一致。

`GraphQueryResult` 是带 `truncated` 标记的数组：查询碰到结果上限时为 `true`，表示还有结果没有返回。它与 `NeighborResult`、`GraphPath` 都从 `@aiao/rx-plugin-graph` 导入，本包不重复导出类型。

泛型收紧到 `GraphEntityType`：实例不满足 `IGraphEntity`（缺 `createdAt` / `updatedAt`）的实体在编译期就被拒。

三框架同功能对称：Angular 见 [`@aiao/rx-plugin-graph-angular`](../rx-plugin-graph-angular)，Vue 见 [`@aiao/rx-plugin-graph-vue`](../rx-plugin-graph-vue)。

## 迁移

这三个 hook 曾由 `@aiao/rx-react` 导出。改从本包取，见 [图绑定拆包迁移说明](https://github.com/aiao-io/aiao/blob/main/website/docs/migration/graph-bindings-split.md)。

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)
