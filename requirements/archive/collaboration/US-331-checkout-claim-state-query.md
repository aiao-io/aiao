---
id: US-331
title: 检出位认领状态的公开查询：不挂上就知道某个检出位此刻是否被别的标签页占着
status: Backlog
priority: Low
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-21
tags: [collaboration, worktree, multi-tab, admin]
---

# 用户故事：检出位认领状态的公开查询

> owner 2026-12-21 决定撤回并归档：唯一的使用方 ADMIN-US-260 已撤回，没有应用要列出工作树并标明占用。不再计入状态统计与排期，正文保留撤回时的内容；依据与重新立项的条件见 [epic-006](../../epics/epic-006-working-tree-commits.md#撤回的故事)。

## 作为/我想要/以便

**作为** 列出全部工作树、要标明「已在别的标签页打开」的应用开发者
**我想要** 平台提供只读的查询：某个检出位此刻是否被别的标签页认领，认领释放时能得知
**以便** 不必另持一把自己的在场锁、也不必猜平台内部的锁名

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 21（不验证，非阻塞）。

## 价值待证

原唯一的使用方 [ADMIN-US-260](../../../rx-admin-template/requirements/archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（工作树并行编辑）在 V10 不通过后不交付（产品负责人已确认），现已撤回并归档（[Admin D-38](../../../rx-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)），今天没有用户踩到。按 [CONVENTIONS「价值待证」](../../CONVENTIONS.md#价值待证)留在立项池。

**解锁条件**：出现需要它的新产品场景，即应用要列出工作树并标明「已在别的标签页打开」，且该场景通过 epic-006 的准入评审（[US-241](../../stories/adapter/US-241-sqlite-wasm-cross-connection-write-wait.md) 已交付）。Admin 的 ADMIN-US-260 已撤回，不再作解锁依据。

## Admin 原设计的做法

工作树标签页另持一把产品自己的在场锁，分区用 `navigator.locks.query()` 判断「已在标签页打开」，只用于显示；能否挂上与移除以平台返回的 `in_use` 为准（ADMIN-US-260）。

## 现状

1. **锁名函数不对外。** [`worktreeLockName()`](../../../packages/rx-plugin-working-tree/src/checkout/worktree-locks.ts) 只在包内使用，`checkout/index.ts` 只导出类型 `WorktreeLockRelease`。
2. **平台只在连接期查锁。** [`worktree-startup-reclaim.ts`](../../../packages/rx-plugin-working-tree/src/checkout/worktree-startup-reclaim.ts) 用 `navigator.locks.query()` 判断孤儿检出位有没有人在用；`attach()` / `mount()` / `remove()` 撞上别人持有时报 `in_use`。之外没有查询入口。

## 范围边界

### In Scope

- `workingTree.checkouts` 提供只读查询：给定检出位是否被别的标签页认领；列表结果带上认领状态。
- 认领释放（标签页关闭、`release()`）之后，查询结果在可写明的时限内更新。

### Out of Scope

- 抢占或强制释放别的标签页的认领。
- 挂上与移除的判定：仍以 `in_use` 为准。

## 验收标准

| #   | 前置条件                            | 操作                     | 预期结果                                 | 状态 |
| --- | ----------------------------------- | ------------------------ | ---------------------------------------- | ---- |
| 1   | 两个标签页，甲挂着一个可写检出位    | 乙查询该检出位的认领状态 | 返回已被认领；乙自己没有挂上，也没有拿锁 | ⬜   |
| 2   | AC#1 之后甲关闭标签页或 `release()` | 乙再查                   | 返回未认领                               | ⬜   |
| 3   | 乙列出全部检出位                    | 读列表                   | 每项带认领状态，与逐个查询一致           | ⬜   |
| 4   | Angular / React / Vue               | 经三端绑定读认领状态     | 三端 API 对称                            | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。

## 实现文件

- `packages/rx-plugin-working-tree/src/checkout/worktree-manager.ts`、`worktree-locks.ts` — 认领查询
- `packages/rx-plugin-working-tree-{angular,react,vue}/src/use-worktrees.ts` — 三端绑定

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 21
- [US-314 可写检出位](../../stories/collaboration/US-314-writable-worktrees.md)：Web Lock 控制认领，别人持有时报 `in_use`
