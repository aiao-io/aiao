---
id: US-326
title: 启用提交能力的库与全文搜索、派生索引插件的组合验收：切分支、导入、放弃、恢复之后搜索结果跟随当前分支
status: Backlog
priority: Low
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-21
tags: [collaboration, working-tree, search, admin]
admission: pending
---

# 用户故事：启用提交能力的库与全文搜索、派生索引插件的组合验收

## 作为/我想要/以便

**作为** 在启用了提交能力的库上同时装全文搜索与自己的派生索引插件（例如最近活动）的应用开发者
**我想要** 平台自己的套件证明：主检出位切分支、导入远端提交、放弃修改、恢复历史版本之后，搜索结果与当前分支的数据逐条一致，派生索引拿得到按分支归属的变更
**以便** 这个组合由平台的回归守住，而不是只有使用方的一次性验证

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 6（对应 V8）。V8 通过，本故事登记 Admin 的实测并承接平台层的组合验收；搜索存量回填阻塞连接（缺口 22）按 V8 的回填耗时不立项，依据见下。

## 价值待证

Admin 已经在用这个组合：[ADMIN-US-247](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-247-team-space-search-dashboard.md)（工作台的搜索、概览与命令面板）已交付，三端的工作台库在启用提交能力的同时装着 `aiaoRxPluginSearch`（`rx-admin-template/apps/*/src/app/rx/team-database.ts`），它的 AC#2 由浏览器用例 `rx-admin-template/apps/fullstack-e2e/e2e/shell/search-dashboard.spec.ts` 守着保存、放弃、拉取、更新分支与切分支之后的搜索结果。

没有记录在案的失败，所以仍留在立项池（[CONVENTIONS「价值待证」](../../CONVENTIONS.md#价值待证)）。本故事要补的是平台自己的回归：今天这个组合只有 Admin 的用例在守，覆盖 sqlite-wasm 主线程 + IndexedDB 一种后端；`rx-plugin-search` 或 `rx-plugin-working-tree` 的改动在平台的套件里看不出对它的影响，PGlite 一侧没有任何证据。

**解锁条件**（任一）：

- 这个组合出现一次回归：搜索结果与当前分支的数据不一致，而平台套件是绿的。
- 出现第二个在启用提交能力的库上装搜索的使用方，或有使用方在 PGlite 上用这个组合。
- owner 决定平台不再依赖产品用例守这个组合。

派生索引的事件契约（AC#2）没有使用方：Admin 的工作台库不装活动索引，那个插件只在 V8 的验证夹具里。准入时把 AC#2 登记为候选（`candidate_acs`），除非届时已有应用要按分支维护派生索引。

## Admin 的实测（V8）

sqlite-wasm 主线程 + IndexedDB，1 万条记录的空间库装 `aiaoRxPluginSearch` 与验证夹具自带的活动索引插件（`apps/rx-collaboration-e2e/e2e/validation/page/v8.ts`）：

- 切分支、导入、放弃修改、恢复历史版本之后共 12 次搜索，都与当前分支的数据逐条一致。
- 活动索引建得上，按分支查询的最近活动都只属于当前分支（ADMIN-US-226 把这一半记为另记结论，不计入判定）。
- 存量回填 788 毫秒，在连接时完成。缺口 22「搜索存量回填阻塞连接」据此不立项：万条量级的回填在一秒以内，连接等待可以接受；产品在 ADMIN-US-247 AC#6 里写明建立索引期间的提示与安装失败时的出路。
- 部分实体已建好全文索引时，不装插件打开、写一条、再带插件重开不报错，期间的写入也搜得到。

复验：`pnpm nx run rx-collaboration-e2e:validation -- e2e/validation/v8-search-activity.spec.ts`（Admin 的验证项目），重跑的数据写在 `apps/rx-collaboration-e2e/evidence/v8-search-activity.json`（不进 Git），本故事引用的那一次在 Admin 的 `requirements/plans/evidence/sync-workbench-validation/v8-search-activity.json`。

## 现状

1. **平台的搜索与检出位用例只覆盖表集路由。** [`worktree-search.suite.ts`](../../../packages/rx-plugin-search/src/__tests__/worktree-search.suite.ts) 验的是可写检出位的影子表建索引、换挂之后只搜得到那套表（[US-314](US-314-writable-worktrees.md)），没有主检出位上切分支、导入、放弃、恢复之后的一致性。
2. **回填在安装里。** 搜索插件在 `install()` 阶段安装 FTS5 并回填（[`plugin.ts`](../../../packages/rx-plugin-search/src/plugin.ts)），`AiaoRx.connect()` 等全部插件装完才返回。
3. **派生索引插件没有平台契约。** 应用的派生索引靠实体事件自建，平台没有用例证明切分支、导入、放弃、恢复这几类批量重写带来的事件足以让它按分支归属维护索引。

## 范围边界

### In Scope

- 平台套件：启用提交能力的库装搜索插件，主检出位切分支、导入、放弃、恢复之后搜索结果与当前分支逐条一致；SQLite 系（FTS5）与 PGlite（pg 后端）各一份。
- 派生索引的事件契约：上述四类操作派出的事件带分支归属，测试用的派生索引插件据此只返回当前分支的变更。
- 先装插件后启用、或先有部分索引再重开的组合不报错。

### Out of Scope

- 存量回填改为后台建立（缺口 22，按 V8 不立项）。
- Admin 的活动索引插件本身与空间概览页。

## 验收标准

| #   | 前置条件                                           | 操作                                               | 预期结果                                                     | 状态                                                       |
| --- | -------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------- |
| 1   | 启用提交能力的库装搜索插件，有多条分支与未提交修改 | 切分支、导入、放弃修改、恢复历史版本，每步之后搜索 | 搜索结果与当前分支的数据逐条一致                             | ⚠️ Admin V8 在 sqlite-wasm 上实测通过；平台套件未建        |
| 2   | 同上，另装一个测试用的派生索引插件                 | 同上，每步之后查派生索引                           | 只返回当前分支的变更；事件带的分支归属与操作后的当前分支一致 | ⚠️ Admin V8 用应用自带的活动索引实测通过；平台契约用例未建 |
| 3   | 部分实体已建好全文索引                             | 不装插件打开、写入，再带插件重开                   | 不报错，期间的写入搜得到                                     | ⚠️ Admin V8 实测通过；平台套件未建                         |
| 4   | SQLite 系后端与 PGlite                             | 跑 AC#1～AC#3 同一组用例                           | 结论一致                                                     | ⬜                                                         |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：平台套件待建；现有证据是 Admin 的 V8 用例，见上节。

## 技术笔记

- 导入与放弃走受信批量写（epic-006「受信调用点登记表」），触发器照常写变更日志时搜索索引随之更新；用例要覆盖关掉触发器的物化路径（切分支）。
- 派生索引契约只要求事件带分支归属，不规定索引的存法。

## 实现文件

- `packages/rx-plugin-search/src/__tests__/` — 主检出位上四类操作之后的搜索一致性
- `packages/rx-plugin-working-tree/src/working-tree/testing/` — 派生索引的事件契约用例

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 6、缺口 22；[阶段 0 验证记录](../../../rx-admin-template/requirements/plans/sync-workbench-validation-verification.md) V8
- [US-314 可写检出位](US-314-writable-worktrees.md)：全文检索按表集
