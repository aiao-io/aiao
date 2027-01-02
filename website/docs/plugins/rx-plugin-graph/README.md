# @aiao/rx-plugin-graph

`@aiao/rx-plugin-graph` 为 Aiao 提供图结构建模、边关系存储，以及邻居与路径查询能力。

它适合这些场景：

- 社交关系图
- 依赖关系图
- 推荐网络
- 任意需要“节点 + 边 + 路径搜索”的业务模型

## 提供什么

- `@GraphEntity()`：声明图实体
- `GraphEntityBase`：图实体基类
- `addEdge()` / `removeEdge()`：边写入接口
- `findNeighbors()` / `countNeighbors()` / `findPaths()`：图查询接口

## 安装

```bash npm2yarn
npm install @aiao/rx @aiao/rx-plugin-graph
```

## 什么时候该用它

- 只需要普通关联：优先用核心包里的关系定义
- 需要邻居查询、路径搜索、边权重、边属性：再接入 `@aiao/rx-plugin-graph`

## 框架绑定

三个图查询 hook 在各自的框架包里，三端同名同形：

| 框架    | 包                              | 入口                                                        |
| :------ | :------------------------------ | :---------------------------------------------------------- |
| Angular | `@aiao/rx-plugin-graph-angular` | `useGraphNeighbors` / `useCountNeighbors` / `useGraphPaths` |
| React   | `@aiao/rx-plugin-graph-react`   | 同上                                                        |
| Vue     | `@aiao/rx-plugin-graph-vue`     | 同上                                                        |

装插件仍在库侧完成（`rx.use(aiaoRxPluginGraph)`），绑定包只负责订阅与状态容器。0.0.33 及更早的版本里，这三个 hook 由 `@aiao/rx-{angular,react,vue}` 导出，见[图绑定拆包](/migration/graph-bindings-split.md)。

## 推荐阅读

- [GraphEntity 与图结构建模](/plugins/rx-plugin-graph/graph-entity.md)
- [邻居查询](/model-query/findNeighbors.md)
- [路径查询](/model-query/findPaths.md)
- [API 文档](/api/README.md)
