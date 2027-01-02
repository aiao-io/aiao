# @aiao/rx-plugin-graph-vue

[`@aiao/rx-plugin-graph`](../rx-plugin-graph) 的 Vue 集成层。把三个图查询接到 Vue 响应式状态。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-graph @aiao/rx-vue @aiao/rx-plugin-graph-vue vue rxjs
```

## 用法

```vue
<script lang="ts" setup>
import { useCountNeighbors, useGraphNeighbors } from '@aiao/rx-plugin-graph-vue';

const props = defineProps<{ personId: string }>();

const friends = useGraphNeighbors(Person, () => ({ entityId: props.personId, direction: 'out', level: 1 }));
const total = useCountNeighbors(Person, () => ({ entityId: props.personId, direction: 'out' }));
</script>

<template>
  <p v-if="friends.error" role="alert">{{ friends.error.message }}</p>
  <section v-else :aria-busy="friends.isLoading">
    <h2>共 {{ total.value }} 个好友</h2>
    <ul>
      <li v-for="item in friends.value" :key="String(item.node.id)">{{ item.node.name }}（第 {{ item.level }} 层）</li>
    </ul>
  </section>
</template>
```

三个 composable 依赖插件注册的 `GraphRepository`，应用必须先 `rx.use(aiaoRxPluginGraph)` 再 `init()`。选项传 getter 时依赖会被追踪，变化即重查。

## API

| Composable          | 仓储方法          | 结果类型                                              | 默认值 |
| ------------------- | ----------------- | ----------------------------------------------------- | ------ |
| `useGraphNeighbors` | `findNeighbors$`  | `AiaoRxResource<GraphQueryResult<NeighborResult<T>>>` | `[]`   |
| `useCountNeighbors` | `countNeighbors$` | `AiaoRxResource<number>`                              | `0`    |
| `useGraphPaths`     | `findPaths$`      | `AiaoRxResource<GraphQueryResult<GraphPath<T>>>`      | `[]`   |

都是 [`useRepositoryQuery`](../rx-vue) 的薄包装：只决定「查哪个仓储方法、默认值是什么」，订阅与生命周期全部由 `@aiao/rx-vue` 的 effect scope 负责。

`GraphQueryResult` 是带 `truncated` 标记的数组：查询碰到结果上限时为 `true`，表示还有结果没有返回。它与 `NeighborResult`、`GraphPath` 都从 `@aiao/rx-plugin-graph` 导入，本包不重复导出类型。

泛型收紧到 `GraphEntityType`：实例不满足 `IGraphEntity`（缺 `createdAt` / `updatedAt`）的实体在编译期就被拒。

三框架同功能对称：Angular 见 [`@aiao/rx-plugin-graph-angular`](../rx-plugin-graph-angular)，React 见 [`@aiao/rx-plugin-graph-react`](../rx-plugin-graph-react)。

## 迁移

这三个 composable 曾由 `@aiao/rx-vue` 导出。改从本包取，见 [图绑定拆包迁移说明](https://github.com/aiao-io/aiao/blob/main/website/docs/migration/graph-bindings-split.md)。

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)
