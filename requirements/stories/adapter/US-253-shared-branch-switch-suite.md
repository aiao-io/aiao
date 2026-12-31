---
id: US-253
title: PGlite 与 SQLite 的分支、合并与撤销共用一套用例
status: Backlog
priority: Medium
epic: epic-006-working-tree-commits
created: 2026-12-31
updated: 2026-12-31
tags: [adapter, pglite, sqlite-core, branch, undo-redo, conformance]
---

# 用户故事：分支切换共用一套用例

## 作为/我想要/以便

**作为** 在 PGlite 与 SQLite 之间选本地数据库的开发者
**我想要** 切换分支、合并、撤销重做在两种数据库上的结果由同一组用例守着
**以便** 换数据库之后行为不变；一边修好的问题，不会在另一边留着没人知道

## 今天的症状

- **实现有两份，靠注释提醒同改。** [`switch_branch.ts`（PGlite）](../../../packages/rx-adapter-pglite/src/version/switch_branch.ts)与 [`switch_branch.ts`（SQLite）](../../../packages/rx-adapter-sqlite-core/src/version/switch_branch.ts)机制相同、代码各写一份，注释写明「任何改动都必须两端同改」。
- **用例没有合上。** [`versionBranchSuite`](../../../packages/rx-adapter-sqlite-core/src/__tests__/shared-version-branch.suite.ts) 与 [`undoRedoSuite`](../../../packages/rx-adapter-sqlite-core/src/__tests__/shared-undo-redo.suite.ts) 在六个 SQLite 系适配器上跑，PGlite 不跑；PGlite 的合并、对比、净变更、撤销继承变更另有一批[自己的用例](../../../packages/rx-adapter-pglite/src/__tests__/version/merge_branch.spec.ts)，SQLite 系不跑。
- **真的出现过不一致。** `mergeChanges()` 的 `localChanges` 参数以前在 PGlite 上被忽略，到 0.0.33 才与 SQLite 一致（见 [CHANGELOG](../../../CHANGELOG.md) 的 0.0.33 一节）。

工作树、提交与同步的用例已经有共用套件，不在这个缺口里。

## 范围边界

### In Scope

- 把分支、合并、对比、净变更、撤销重做的行为用例收成与数据库无关的套件，七个本地后端都跑
- PGlite 独有的用例逐条归类：行为用例进套件，方言用例留在原处并写明原因
- 套件发现的不一致：修掉，或写进文档成为已知差异

### Out of Scope

- 合并两份实现：抽完只剩骨架，判据见[路线图的架构债](../../roadmap.md#epic-006-评审顺延的架构项)「跨后端公共层落在哪个包」一行
- 工作树、提交与检出位的套件：已经共用
- 性能对比

## 验收标准

| #   | 前置条件                                         | 操作                                      | 预期结果                                                                   | 状态 |
| --- | ------------------------------------------------ | ----------------------------------------- | -------------------------------------------------------------------------- | ---- |
| 1   | 现有的 `versionBranchSuite` 与 `undoRedoSuite`   | 在 PGlite 上跑                            | 全部通过；通不过的是真的不一致，逐条修掉或记成已知差异，不为了变绿放宽断言 | ⬜   |
| 2   | PGlite 的合并、对比、净变更、撤销继承变更用例    | 移进共用套件，在六个 SQLite 系适配器上跑  | 全部通过；留在 PGlite 的每一条都写明是哪种方言差异                         | ⬜   |
| 3   | 移动前后的用例清单                               | 对照                                      | 每条旧用例都能指到新位置或保留的理由，没有悄悄变少                         | ⬜   |
| 4   | 只在一端改坏切换：去掉「先熄灭、后点亮」中的一步 | 跑套件                                    | 改坏的那一端变红，另一端照旧；两端各试一次                                 | ⬜   |
| 5   | 第三方写的本地适配器                             | 从 `@aiao/rx-test` 引入套件，传自己的工厂 | 能跑；用法写进适配器开发文档，导出有 TSDoc                                 | ⬜   |
| 6   | Electron 与 Tauri 宿主                           | 跑同一套件                                | 与浏览器里的结论一致；宿主做不到的能力显式跳过并写明，不静默少跑           | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 技术笔记

- 套件放 `@aiao/rx-test`：已有的约束、行契约套件就在那里，两边适配器都依赖它，不新增跨适配器的边。`rx-adapter-sqlite-core/testing` 的旧导出改成转出，不破坏已有的引用。
- 撤销重做在 PGlite 上有几十个小文件，多数与 `undoRedoSuite` 覆盖同一行为。先对出重复的，再决定删哪些，避免共用之后总时长翻倍。

## 实现文件

- `packages/rx-test/src/` — 共用套件
- `packages/rx-adapter-pglite/src/__tests__/version/`、`packages/rx-adapter-sqlite-core/src/__tests__/`
- `packages/rx-adapter-{wa-sqlite,sqlite-wasm,sqlite,sqliteai,electron,tauri}/` 的接入点

## References

- [US-315 撤销子分支已继承的变更之后，切回父分支写错数据](../collaboration/US-315-undo-inherited-change-switch-corruption.md)
- [US-312 分支对比与合并预览](../collaboration/US-312-branch-compare-merge-preview.md)
