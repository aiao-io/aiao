# 图绑定拆包：`@aiao/rx-{angular,react,vue}` → `@aiao/rx-plugin-graph-{angular,react,vue}`

从 **0.1.0** 起，三个图查询 hook 不再由 `@aiao/rx-angular`、`@aiao/rx-react`、`@aiao/rx-vue` 导出，改由各自的图绑定包提供。三个框架包也不再把 `@aiao/rx-plugin-graph` 列为 peer 依赖。

**不涉及数据迁移，也不涉及插件本身。** `@aiao/rx-plugin-graph` 的实体、仓储、边表和查询都没动，只换了 hook 的来源。

## 你要不要改

| 你的应用                                                             | 要做的事                                                              |
| :------------------------------------------------------------------- | :-------------------------------------------------------------------- |
| 没用图插件                                                           | 不用改代码。以前为满足 peer 要求装上的 `@aiao/rx-plugin-graph` 可以卸 |
| 用了图插件，但只调用仓储方法（`findNeighbors()` / `findPaths()` 等） | 不用改代码，保留 `@aiao/rx-plugin-graph`                              |
| 用了 `useGraphNeighbors` / `useCountNeighbors` / `useGraphPaths`     | 装对应的图绑定包，改 import                                           |
| 从框架包导入 `GraphPath` / `GraphQueryResult` / `NeighborResult`     | 改从 `@aiao/rx-plugin-graph` 导入                                     |

## 为什么拆

框架包以前把图插件列为必需的 peer 依赖：只要用绑定，就得装图插件，用不用图都一样。树、搜索、工作树这些插件的 hook 早就在各自的绑定包里，图是唯一的例外。

## 1. 安装

```bash npm2yarn
npm install @aiao/rx-plugin-graph
# 框架绑定（按需选其一）
npm install @aiao/rx-plugin-graph-angular
npm install @aiao/rx-plugin-graph-react
npm install @aiao/rx-plugin-graph-vue
```

没用图的应用，确认代码里没有直接导入后卸掉：

```bash npm2yarn
npm uninstall @aiao/rx-plugin-graph
```

## 2. 改 import

| 符号                                                        | 原来                           | 现在                                        |
| :---------------------------------------------------------- | :----------------------------- | :------------------------------------------ |
| `useGraphNeighbors` / `useCountNeighbors` / `useGraphPaths` | `@aiao/rx-{angular,react,vue}` | `@aiao/rx-plugin-graph-{angular,react,vue}` |
| `GraphPath` / `GraphQueryResult` / `NeighborResult`（类型） | `@aiao/rx-{angular,react,vue}` | `@aiao/rx-plugin-graph`                     |

```diff
- import { useFind, useGraphNeighbors, type NeighborResult } from '@aiao/rx-react';
+ import { useFind } from '@aiao/rx-react';
+ import type { NeighborResult } from '@aiao/rx-plugin-graph';
+ import { useGraphNeighbors } from '@aiao/rx-plugin-graph-react';
```

三个 hook 的**名字、参数、返回形状都没变**，三端仍然对称。库侧的 `rx.use(aiaoRxPluginGraph)` 照旧。

漏改时，编译会报框架包没有这个导出，不会等到运行才出错。

## 参考

- [图插件](../plugins/rx-plugin-graph/README.md)：完整用法与 API
- [树结构拆包](./tree-split.md)：同样的拆法
- [版本与 API 稳定性策略](../versioning.md)
