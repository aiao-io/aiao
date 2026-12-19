---
id: US-329
title: 导入支持已知浅边界：首次载入只取最近一段历史，不必下载主干全部提交
status: Done
priority: High
epic: epic-014-commit-graph-remote-exchange
created: 2026-12-01
updated: 2026-12-19
tags: [collaboration, working-tree, import, history, admin]
---

# 用户故事：导入支持已知浅边界

## 作为/我想要/以便

**作为** 让用户第一次打开一个历史很长的团队库的应用开发者
**我想要** 导入时只收最近一段提交，最早那批提交的父登记为「已知的浅边界」，提交图守卫不把它判成损坏
**以便** 首次载入的耗时与下载量不随主干历史线性增长

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 10（不验证）。

## Admin 踩到的症状

首次进入空间必须下载主干的全部历史：导入不收浅父，一个版本也不能少。历史越长，首次载入越慢、离线可用之前要等得越久。[ADMIN-US-239](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-239-first-load-offline-import-local.md)（首次载入与离线）与 [ADMIN-US-248](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-248-space-scale-quota-retention.md)（空间规模与配额）都受它约束；5 万版本规模的实测归 ADMIN-US-248。

## 平台交付前 Admin 的做法

首次载入显示进度并可续传（ADMIN-US-239），下发侧按主干位置增量读取（ADMIN-US-248），历史超过阈值时在设置页提示。

## 现状

1. **导入整批拒绝缺父的批次。** [`importWorkingTreeCommits()`](../../../packages/rx-plugin-working-tree/src/working-tree/import-command.ts) 要求每个提交的父要么本库已有、要么在批次里排在前面，缺了返回 `missing_parent`；源码注释写明不收「浅」父，支持浅父要先给守卫一份「已知的浅边界」，那是一次规格变更，不在 [US-319](US-319-remote-commit-import.md) 里。
2. **守卫把读不回来的父判成损坏。** [`assertCommitGraphIntact()`](../../../packages/rx-plugin-working-tree/src/commit/commit-graph-guard.ts) 把「可达父链指向一个读不回来的提交」判成损坏；收下浅父，下一次 `commit()` 会把这条分支闩成只读。

## 范围边界

### In Scope

- 导入时登记已知浅边界：批次里最早的提交，其父不在本库时登记为浅边界，而不是整批拒绝。
- 提交图守卫认得浅边界：边界之外的父不判损坏；`listCommits()` 走到边界停下并标明「更早的历史未下载」。
- 越过边界的操作给出明确结果：恢复到、对比到、从边界之外的提交建分支，返回明确的拒绝原因。
- 加深：之后导入更早的提交时，浅边界相应后移或撤销。

### Out of Scope

- 下发侧怎么选浅边界的位置：使用方的协议（Admin 见 ADMIN-US-248）。
- 浅边界的跨设备同步：浅边界是本机状态。

## 验收标准

| #   | 前置条件                    | 操作                                     | 预期结果                                                       | 状态 |
| --- | --------------------------- | ---------------------------------------- | -------------------------------------------------------------- | ---- |
| 1   | 空库                        | 导入主干最近一段提交，最早的父不在批次里 | 导入成功，最早那批提交的父登记为浅边界；分支头与业务表等于新头 | ✅   |
| 2   | AC#1 之后                   | 本地提交、切分支、再导入新提交           | 守卫不报损坏，分支不被闩成只读                                 | ✅   |
| 3   | AC#1 之后                   | 列出提交历史                             | 走到浅边界停下，结果标明更早的历史未下载                       | ✅   |
| 4   | AC#1 之后                   | 恢复到、对比到、从边界之外的提交建分支   | 返回明确的拒绝原因，不写一行                                   | ✅   |
| 5   | AC#1 之后                   | 导入更早的一段提交                       | 浅边界后移；历史连续可查                                       | ✅   |
| 6   | 六个 SQLite 系后端与 PGlite | 跑 AC#1～AC#5 同一组用例                 | 结论一致                                                       | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 实现：浅边界存在新系统表 `rx_commit_shallow`（[`commit-shallow.entity.ts`](../../../packages/rx-plugin-working-tree/src/commit/commit-shallow.entity.ts)，按提交 id 主键，登记的是父没下载的那些提交；既有库连接时由核心补建）。导入带 `shallow: { parentId, rows }`（[`CommitShallowBase`](../../../packages/rx-plugin-working-tree/src/working-tree/import-command.ts)）：除 `parentId` 之外的缺父照旧 `missing_parent`；父是 `parentId` 的提交登记为浅边界；快进链从边界开始时先叠 `rows`（边界之外那个提交时的数据）再叠提交。`rows` 与提交里的单元同一套形状规则（[`import-batch.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/import-batch.ts) 的 `checkShallowBaseRows()`，两个导入入口共用 `findMalformedBatch()`）：不是数组或有一个单元不合（插入缺 `patch`、修改 / 删除缺 `inversePatch` 等），就是整批 `invalid_batch`（`problem` 为 `invalid_units` / `invalid_unit`，`commitId` 为 `null`），排在第一条写语句之前，加深时也判。遍历共用的 `nextFrontier()`、损坏守卫 `assertCommitGraphIntact()`、`listCommits()`、可达性与第一父链回退都在边界提交上停下（[`list-commits.ts`](../../../packages/rx-plugin-working-tree/src/commit/list-commits.ts)、[`commit-graph-guard.ts`](../../../packages/rx-plugin-working-tree/src/commit/commit-graph-guard.ts)、[`commit-ancestry.ts`](../../../packages/rx-plugin-working-tree/src/commit/commit-ancestry.ts)），边界集合一次整表读出。`listCommits()` 的页多一个 `shallow` 位；`restore()` 与从提交建分支多一个拒绝原因 `beyond_shallow_boundary`。批次头正好是某个边界提交缺的父时是一次加深：只写节点、挪边界，分支头、业务表、工作树不动。`importCommitsToBranch()` 收同一个选项。
- AC#1～AC#5：一致性套件 [`shallow-import.suite.ts`](../../../packages/rx-plugin-working-tree/src/working-tree/testing/shallow-import.suite.ts)。远端主干：根 → c1（新建 A、B）→ c2（改 A、新建 C）→ c3（改 B）；本机空库只导入 c2、c3。AC#1：不带边界时 `missing_parent`（父是 c1）；带上 c1 时的数据之后导入成功、`appliedCount` 2，业务表与远端逐条相同、工作树为空。AC#2：本地提交、建分支切过去再切回，把本地提交推给远端、远端再提交一个版本，本机导入它（`appliedCount` 1），之后照常提交，没有被闩成只读。AC#3：`listCommits()` 只有 c3、c2，`shallow` 为 `true`；`limit: 1` 截在边界之前的那一页为 `false`。AC#4：`restore({ commitId: c1 })`、`checkBranchFromCommit(c1)`、`createBranchFromCommit(…, c1)` 与一个本库从没有过的 id 都返回 `beyond_shallow_boundary`，分支表与工作树不变。AC#5：导入 c1（`shallow: { parentId: 根, rows: [] }`）是一次加深，`appliedCount` 0，历史变成 c3、c2、c1 且仍是浅的；再导入根，历史与远端完整一致、`shallow` 回到 `false`，分支头 revision 与业务表不变，c1 不再是越过边界。
- AC#6：同一套件在 wa-sqlite、sqlite-wasm、sqlite（Node）、sqliteai、electron 与 PGlite 上通过（各适配器包 `working-tree-commit-conformance.spec.ts` 登记）；tauri 包的一致性入口没有登记工作树套件，工作树与提交的六个后端就是这六个。
- 单测：[`branch-from-commit.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/branch-from-commit.spec.ts) 新增「本库没有这个提交、历史截在浅边界上」一条；[`shallow-import.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/shallow-import.spec.ts) 与 [`import-to-branch.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/working-tree/import-to-branch.spec.ts) 钉起点数据的形状：插入缺 `patch`、修改缺 `inversePatch`、`rows` 不是数组，`importCommits()` 与 `importCommitsToBranch()` 都返回 `invalid_batch`、零写入（不再在前像核对的不变量上抛内部错误），加深时带坏单元同样被拒；系统表登记 13 张（[`system-entity-registration.spec.ts`](../../../packages/rx-plugin-working-tree/src/__tests__/system/system-entity-registration.spec.ts)）。
- 文档：[工作树插件文档](../../../website/docs/plugins/rx-plugin-working-tree/README.md)「浅导入」一节与系统表清单。
- Admin：首次载入仍下载全部历史（替代做法未换）。换成平台能力需要协作服务端的下发接口给出边界与边界时的数据，属于使用方的协议（本故事 Out of Scope），本次未改。

## 技术笔记

- 实现时定：浅导入要随批次带上边界之外那个提交时的数据（`shallow.rows`）。每个提交的 ChangeSet 是相对第一父的增量，没有起点数据时业务表叠不出新头；git 的浅克隆不需要这一步，是因为它的每个提交都带完整的树。

- 浅边界的存法要让守卫在一次查询里判定（边界集合按提交 ID 索引），不能每次 `commit()` 都沿父链走到根。
- 这是提交图规格变更：守卫、`listCommits()`、恢复、对比与从提交建分支都要认得边界，按 epic-006「commit 取整棵工作树」与 US-319 的快进规则逐项核对。

## 实现文件

- `packages/rx-plugin-working-tree/src/working-tree/import-command.ts` — 登记浅边界
- `packages/rx-plugin-working-tree/src/commit/commit-graph-guard.ts` — 守卫认得边界
- `packages/rx-plugin-working-tree/src/commit/list-commits.ts` — 历史走到边界停下

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 10
- [US-319 导入远端提交](US-319-remote-commit-import.md)
