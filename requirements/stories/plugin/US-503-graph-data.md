---
id: US-503
title: 图数据插件
status: Done
priority: Medium
epic: epic-001-core-mvp
created: 2025-12-08
updated: 2026-12-31
tags: [plugin, graph]
---

# 用户故事：图数据插件

## 作为/我想要/以便

**作为** 需要处理网络关系的开发者
**我想要** 在实体间建立图关系（有向/无向边，权重）
**以便** 支持邻居查询、路径查找等图操作

## 验收标准

| #   | 前置条件                           | 操作                                       | 预期结果                                                                                          | 状态 |
| --- | ---------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------- | ---- |
| 1   | `@GraphEntity()` 装饰器            | 注册到 AiaoRX                              | 自动生成 edges 表                                                                                 | ✅   |
| 2   | 调用 `addEdge(from, to, weight)`   | 成功                                       | 创建边关系                                                                                        | ✅   |
| 3   | 调用 `findNeighbors({ entityId })` | 查询                                       | 返回所有相连节点                                                                                  | ✅   |
| 4   | 调用 `findPaths({ fromId, toId })` | 查询                                       | 返回可达路径                                                                                      | ✅   |
| 5   | 三端 Graph hooks                   | 使用 `useGraphNeighbors` / `useGraphPaths` | 跨框架行为一致                                                                                    | ✅   |
| 6   | 图数据作为插件实现                 | 通过 `IAiaoRxPlugin` 注册                  | 遵循插件架构规范                                                                                  | ✅   |
| 7   | 应用只装框架绑定、不用图           | 安装 `@aiao/rx-{angular,react,vue}`        | 不要求安装 `@aiao/rx-plugin-graph`；三个 hook 由 `@aiao/rx-plugin-graph-{angular,react,vue}` 导出 | ✅   |

## 技术笔记

- 装饰器：`@GraphEntity()` 扩展实体定义
- 仓库：`GraphRepository` 提供图操作方法
- 插件：`rx-plugin-graph` 遵循 `IAiaoRxPlugin` + `AiaoRxPluginBase` 模式
- 框架绑定：三个 hook 在 `rx-plugin-graph-{angular,react,vue}`（0.1.0 起；0.0.33 及更早由框架包导出，并强制安装图插件）。`pnpm audit:core-boundary` 拦框架包对任何 `@aiao/rx-plugin-*` 的依赖，换线步骤见[图绑定拆包](../../../website/docs/migration/graph-bindings-split.md)
- Demo 覆盖：Angular/React/Vue 三端均有图数据演示

## 实现文件

- `packages/rx-plugin-graph/` — 图数据插件
- `packages/rx-plugin-graph-{angular,react,vue}/` — 三端绑定（同名同形的三个 hook）

## 参考

- [文档: 图数据插件 API](../../../website/docs/plugins/rx-plugin-graph/README.md)
