# rx-plugin-tree-vue

[`@aiao/rx-plugin-tree`](/api/rx-plugin-tree/README.md) 的 Vue 集成层。把四个树查询接到 Vue 响应式状态。

## 安装

```bash
pnpm add @aiao/rx @aiao/rx-plugin-tree @aiao/rx-vue @aiao/rx-plugin-tree-vue vue rxjs
```

## 用法

```vue
<script lang="ts" setup>
import { useCountDescendants, useFindDescendants } from '@aiao/rx-plugin-tree-vue';

const props = defineProps<{ rootId: string }>();

const children = useFindDescendants(Category, () => ({ entityId: props.rootId, level: 1 }));
const total = useCountDescendants(Category, () => ({ entityId: props.rootId }));
</script>

<template>
  <p v-if="children.error" role="alert">{{ children.error.message }}</p>
  <section v-else :aria-busy="children.isLoading">
    <h2>共 {{ total.value }} 个后代</h2>
    <ul>
      <li v-for="node in children.value" :key="String(node.id)">{{ node.name }}</li>
    </ul>
  </section>
</template>
```

四个 composable 依赖插件注册的 `TreeRepository`，应用必须先 `rx.use(aiaoRxPluginTree)` 再 `init()`。选项传 getter 时依赖会被追踪，变化即重查。

## API

| Composable            | 仓储方法           | 结果类型                            | 默认值 |
| --------------------- | ------------------ | ----------------------------------- | ------ |
| `useFindDescendants`  | `findDescendants`  | `AiaoRxResource<InstanceType<T>[]>` | `[]`   |
| `useCountDescendants` | `countDescendants` | `AiaoRxResource<number>`            | `0`    |
| `useFindAncestors`    | `findAncestors`    | `AiaoRxResource<InstanceType<T>[]>` | `[]`   |
| `useCountAncestors`   | `countAncestors`   | `AiaoRxResource<number>`            | `0`    |

都是 [`useRepositoryQuery`](/api/rx-vue/README.md) 的薄包装：只决定「查哪个仓储方法、默认值是什么」，订阅与生命周期全部由 `@aiao/rx-vue` 的 effect scope 负责。

泛型收紧到 `TreeEntityType`：实例不满足 `ITreeEntity`（缺 `createdAt` / `updatedAt`）的实体在编译期就被拒。

三框架同功能对称：Angular 见 [`@aiao/rx-plugin-tree-angular`](/api/rx-plugin-tree-angular/README.md)，React 见 [`@aiao/rx-plugin-tree-react`](/api/rx-plugin-tree-react/README.md)。

## 迁移

这四个 composable 曾由 `@aiao/rx-vue` 导出。改从本包取，见 [tree-split 迁移说明](https://github.com/aiao-io/aiao/blob/main/website/docs/migration/tree-split.md)。

## License

[MIT](https://github.com/aiao-io/aiao/blob/main/LICENSE)

rx-plugin-tree-vue - Vue 集成层

提供 `useFindDescendants` / `useCountDescendants` / `useFindAncestors` / `useCountAncestors`
四个 composable，把 `@aiao/rx-plugin-tree` 注册的树查询接到 Vue 响应式系统。

## Remarks

这四个 composable 依赖插件注册的 `TreeRepository`，应用必须先 `rx.use(aiaoRxPluginTree)`。

## Functions

| Function                                                                        | Description                  |
| ------------------------------------------------------------------------------- | ---------------------------- |
| [useCountAncestors](/api/rx-plugin-tree-vue/functions/useCountAncestors.md)     | 统计树形结构下的祖先实体数   |
| [useCountDescendants](/api/rx-plugin-tree-vue/functions/useCountDescendants.md) | 统计树形结构下的子孙实体数   |
| [useFindAncestors](/api/rx-plugin-tree-vue/functions/useFindAncestors.md)       | 查找树形结构下的所有祖先实体 |
| [useFindDescendants](/api/rx-plugin-tree-vue/functions/useFindDescendants.md)   | 查找树形结构下的所有子孙实体 |
