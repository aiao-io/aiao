---
id: US-101
title: Angular 集成
status: Done
priority: High
epic: epic-001-core-mvp
created: 2025-12-08
updated: 2026-12-31
tags: [framework, angular]
---

# 用户故事：Angular 集成

## 作为/我想要/以便

**作为** Angular 开发者
**我想要** 在 Angular Signals 和 RxJS 中使用 Aiao
**以便** 我可以使用 Angular 最佳实践构建响应式应用

## 验收标准

| #   | 前置条件                                                             | 操作                                    | 预期结果                                                                    | 状态 |
| --- | -------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------- | ---- |
| 1   | 调用 `provideAiaoRx(rx)`                                             | 注入 providers                          | AiaoRX 实例可通过 DI 获取                                                   | ✅   |
| 2   | 使用 `useFind(Entity, options)`                                      | 数据变更                                | Signal 自动更新                                                             | ✅   |
| 3   | 返回 `AiaoRxResource<T>`                                             | 访问 `.value` / `.isLoading` / `.error` | 提供完整的加载状态                                                          | ✅   |
| 4   | 组件销毁                                                             | `DestroyRef` 触发                       | 自动取消 RxJS 订阅                                                          | ✅   |
| 5   | `useGet/useFindOne/useFindOneOrFail/useFindAll/useCount`             | 调用                                    | 均可用                                                                      | ✅   |
| 6   | `useFindByCursor` hook                                               | 游标分页                                | 返回正确的分页数据                                                          | ✅   |
| 7   | `InfiniteScrollingList` class / `useInfiniteScroll`                  | 滚动到底部                              | 自动加载下一页                                                              | ✅   |
| 8   | `useAction` / `useState` / `usePersistedState`                       | 使用                                    | `useAction` 提供异步操作状态，`useState` / `usePersistedState` 管理持久状态 | ✅   |
| 9   | 树 / 图 hook 在 `rx-plugin-tree-angular` / `rx-plugin-graph-angular` | 使用树形/图数据实体                     | 提供对应 API                                                                | ✅   |
| 10  | `ChangeDetector` directive                                           | 绑定到组件                              | 优化变更检测性能                                                            | ✅   |
| 11  | `provideAiaoRx` 收 `AiaoRxSource`                                    | 传实例 / Promise / 工厂                 | 三端接受同一联合类型                                                        | ✅   |
| 12  | 数据库尚未就绪                                                       | `useAiaoRx()` / `useAiaoRxOptional()`   | 前者抛错、后者返回 `undefined`                                              | ✅   |
| 13  | 注入器销毁                                                           | source 是工厂/Promise vs 已就绪实例     | 只断开 provider 自己造的                                                    | ✅   |

## 技术笔记

- DI 集成：`provideAiaoRx()` + `inject(AiaoRx)` / `useAiaoRx()` 依赖注入模式
- 统一异步契约：`provideAiaoRx` 收 `AiaoRxSource = AiaoRx | Promise<AiaoRx> | (() => AiaoRx | Promise<AiaoRx>)`，
  与 React / Vue 同名同义；自带 app initializer，bootstrap 阶段等到就绪，`inject(AiaoRx)` 因此同步可用
- initializer 不 reject：一旦 reject 会中止 bootstrap（窗口全白，诊断界面反被失败挡住），
  创建异常留到 `useAiaoRx()` 读取时原样抛出
- 所有权：provider 只销毁自己造的东西 —— 工厂/Promise 归它、已就绪实例归调用方
- 响应式：`useFind()` 返回 Signal，自动订阅 RxJS Observable
- 资源管理：`AiaoRxResource<T>` 提供 `.value` / `.isLoading` / `.error` / `.isEmpty` / `.hasValue`
- 生命周期：`DestroyRef` 自动管理订阅清理
- 状态管理：`useAction` 包装异步函数并提供 `isPending` 并原样传播错误，`useState` / `usePersistedState` 提供 localStorage 状态管理；`useAction` 与 `usePersistedState` 三端同名同义，由各绑定的 `use-action.spec.ts` 与 `use-persisted-state.spec.ts` 验收

## 实现文件

- `packages/rx-angular/src/rx.provider.ts` — DI Provider
- `packages/rx-angular/src/hooks.ts` — Hooks 核心
- `packages/rx-plugin-tree-angular/src/use-tree.ts` — Tree hooks（`useFindDescendants` 等，随 tree 插件外移）
- `packages/rx-plugin-graph-angular/src/use-graph.ts` — Graph hooks（`useGraphNeighbors` 等，0.1.0 随 graph 插件外移）
- `packages/rx-angular/src/use-infinite-scroll.ts` / `InfiniteScrollingList.ts` — 无限滚动
- `packages/rx-angular/src/rx-change-detector.directive.ts` — 变更检测优化
- `packages/rx-angular/src/use-action.ts` / `use-state.ts` / `use-persisted-state.ts` — localStorage 状态管理

## 参考

- [文档: Angular 集成](../../../website/docs/frameworks/angular.md)
