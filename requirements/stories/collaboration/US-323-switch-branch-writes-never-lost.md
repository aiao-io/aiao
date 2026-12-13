---
id: US-323
title: 切换分支进行中发起的写入不静默丢失、不串到别的分支
status: Done
priority: High
epic: epic-006-working-tree-commits
created: 2026-12-01
updated: 2026-12-01
tags: [collaboration, working-tree, branch, admin]
---

# 用户故事：切换分支进行中发起的写入不静默丢失、不串到别的分支

## 作为/我想要/以便

**作为** 在启用了提交能力的库上让用户常驻工作分支、拉取时要临时切到主干镜像导入再切回的应用开发者（Admin 团队空间）
**我想要** `switchBranch()` 进行中发起的写入整笔落在一条确定的分支上：排在切换之前的记在原分支、切过去的分支读不到它，排在切换之后的记在新分支、工作树里有它的条目
**以便** 写入返回成功就不会凭空消失，也不会出现在一条分支的投影上却不在那条分支的工作树里

## 立项

[ADMIN-US-226](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 1「导入提交到非激活分支或分支级写保护」（对应验证 V2、V4）中阻塞 Admin 的那一半。V4 不通过，缺口由不阻塞改为阻塞；2026-12-01 产品负责人定由平台在本轮修复「切换进行中的写入不丢」。缺口的另一半（拉取不再切到主干镜像）不在本轮，登记为 [US-332](US-332-import-into-inactive-branch-or-branch-write-guard.md)。实测数据与复验命令见 Admin 的[阶段 0 验证记录](../../../rxdb-admin-template/requirements/plans/sync-workbench-validation-verification.md)。

## Admin 踩到的症状

- **切换进行中的写入丢失（V4）。** 单个标签页、sqlite-wasm 主线程 + IndexedDB：拉取窗口内不经界面发起的保存，整段落在 `switchBranch()` 进行中的那部分，平台返回成功，之后既不在主干镜像上、也不在工作分支上，106 次里丢失 36 次。切换完成之后才落到主干镜像的在途保存与故意直写，都被 Admin 的写脏检测发现并修复，没有丢失。
- **受阻的产品故事。** [ADMIN-US-230](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-230-explicit-pull-visible.md)（拉取即可见）与 [ADMIN-US-250](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（本机一致性）标 Blocked，阶段 1 出口顺延；ADMIN-US-235、ADMIN-US-236、ADMIN-US-256、ADMIN-US-261 依赖同一前提。

## 平台交付前 Admin 的做法

跨标签页锁加遮罩挡住经界面的写入，成员常驻子分支，写脏检测与修复兜住落到主干镜像的写入（ADMIN-US-230、ADMIN-US-236、ADMIN-US-250）。切换进行中的在途写入兜不住，所以 ADMIN-US-230、ADMIN-US-250 在本故事交付之前保持 Blocked。Admin 的 V4 用例按已登记的失败标注（`test.fail`），平台修好后以意外通过报红。本故事交付后 V4 复验通过，两条故事已解除阻塞。

## 成因（修复时复现）

平台层复现在 `packages/rxdb-adapter-sqlite-wasm`（主线程 + IndexedDB）：工作分支改过 300 条、主干 500 条，切到主干的同时在随机时刻保存，60 轮里有保存丢失，也有保存出现在主干的投影上而主干工作树里没有它。按适配器事务队列打点后确认两处成因，彼此独立：

1. **增量在切换事务之外先算。** [`VersionManager.switchBranch()`](../../../packages/rxdb-plugin-history/src/VersionManager.ts) 先按变更日志算出「从原分支到目标分支要落的增删改」，再进 `adapter.switchBranch()` 的事务套用；事务里只核对表集与持有的分支没变。两步之间落进来的写入记在原分支上（变更日志与工作树条目都对），增量却没有它：原分支上没改过的行，写入的值留在目标分支的投影上（串分支）；改过的行，增量按旧前像撤回。
2. **切换后的事件把未保存的修改盖掉。** 切换提交后 `dispatch_switch_events()` 用结果行强制回填缓存实体（`EntityStatus.replace`：整行覆盖、基线重设、`modified` 归零）。一次已经发起、排在切换事务之后的保存拿的正是这个实体，回填之后补丁为空，保存成了空操作而照样报成功——这是 V4 里「既不在主干也不在分支上」的那部分。核心早有逐字段避让未保存编辑的 `EntityStatus.applyExternal()`（P0-004），切换这条路没有用它。

## 范围边界

### In Scope

- 同一个实例上，`switchBranch()` 进行中发起的普通写入（保存、删除、批量写）整笔落在一条确定的分支上：排在切换之前的记在原分支，切过去的分支读不到它；排在切换之后的记在新分支，工作树里有它的条目。
- 切换事务里核对增量仍对得上现场，对不上就按事务里算出的新增量重来；连续 `MAX_SWITCH_ACTION_ATTEMPTS`（5）次都对不上时拒绝这次切换（`BranchSwitchInterruptedError`，分支不动、零写入、可直接重试），写入从不被拒。
- 切换后的事件落到缓存实体上时，有未保存修改的实体基线前移、逐字段保留修改；没有的照旧整行覆盖。
- 六个 SQLite 系后端与 PGlite 跑同一组确定时序的用例；sqlite-wasm 主线程 + IndexedDB 另有随机交错的浏览器层用例。

### Out of Scope

- 拉取不再切到主干镜像（导入到非激活分支或分支级写保护）：[US-332](US-332-import-into-inactive-branch-or-branch-write-guard.md)。
- 两个标签页（两条连接）上的同一种交错：浏览器级验证归 [US-325](US-325-multi-tab-main-checkout-browser-evidence.md)，两条连接争同一个库文件的写锁归 [US-241](../adapter/US-241-sqlite-wasm-cross-connection-write-wait.md)。
- 撤销 / 重做同样在事务外算增量（`HistoryManager`），与普通写入交错时的落点不在本故事，交付后另行评估。

## 验收标准

| #   | 前置条件                                                               | 操作                                                                                                          | 预期结果                                                                                                                                                        | 状态 |
| --- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 启用提交能力的库从主干开出工作分支并停在上面，主干与工作分支都有同一行 | 算完切分支增量之后、切换事务开始之前改这一行（这一行在工作分支上改过 / 没改过各一遍），切到主干再切回         | 主干读到主干自己的值、工作树条目数不变；切回工作分支读到窗口里写的值                                                                                            | ✅   |
| 2   | 同 AC#1                                                                | 窗口里的写入换成删除这一行；另做一遍：每一笔切换事务之前都新建一行                                            | 删除留在工作分支上，主干上这一行还在；一直有写入落进来时第 5 次之后切换以 `BranchSwitchInterruptedError` 拒绝，分支不动，新建的行都在工作分支上、主干一条都没有 | ✅   |
| 3   | 同 AC#1；手里有这一行的实体并改了字段，还没保存                        | 切到主干，再保存这个实体                                                                                      | 切换之后实体上的修改还在；保存落在主干上，工作分支上这一行仍是它自己的值                                                                                        | ✅   |
| 4   | 六个 SQLite 系后端与 PGlite                                            | 跑 AC#1～AC#3 同一组用例（`workingTreeSwitchWindowConformanceSuite`）                                         | 各后端结论一致                                                                                                                                                  | ✅   |
| 5   | sqlite-wasm 主线程 + IndexedDB；主干 500 条，工作分支改过 300 条       | 40 轮：切到主干的同时在随机时刻读出一行改名保存，落到主干的读出条目放弃后在工作分支重放                       | 每一次报成功的保存都在一条分支上：零丢失、零串分支                                                                                                              | ✅   |
| 6   | Admin 的 V4（拉取窗口内在途保存 200 轮）                               | `pnpm nx run rxdb-admin-template-fullstack-e2e:validation -- e2e/validation/v4-dirty-write-detection.spec.ts` | 丢失为零，`test.fail` 标注以意外通过报红；去掉标注后通过                                                                                                        | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#1～#3：`packages/rxdb-plugin-working-tree/src/working-tree/testing/switch-window.suite.ts` 的五个用例（没改过的行、改过的行、删除、未保存的修改、每笔事务之前都有写入直到上限拒绝）；修复前前四个在 sqlite-wasm 上为红。
- AC#4：六个后端的 `working-tree-commit-conformance.spec.ts` 同库调用 `workingTreeSwitchWindowConformanceSuite`（sqlite、sqlite-wasm、wa-sqlite、sqliteai、electron、pglite），复验 `pnpm nx run-many -t test --projects=rxdb-adapter-sqlite,rxdb-adapter-sqlite-wasm,rxdb-adapter-wa-sqlite,rxdb-adapter-sqliteai,rxdb-adapter-electron,rxdb-adapter-pglite`。
- AC#5：`packages/rxdb-adapter-sqlite-wasm/src/__tests__/switch-window-interleaving.spec.ts`（40 轮随机交错，修复前为红），复验 `pnpm nx test rxdb-adapter-sqlite-wasm`。
- AC#6：Admin 的 V4 用例修复后以「Expected to fail, but passed」报红（200 轮零丢失，写脏检测发现并修复 286 条），已去掉 `test.fail` 标注转为回归用例；数据见 `rxdb-admin-template/requirements/plans/evidence/sync-workbench-validation/v4-dirty-write-detection.json`，结论见 Admin 的[阶段 0 验证记录](../../../rxdb-admin-template/requirements/plans/sync-workbench-validation-verification.md) V4 一行。

## 技术笔记

- 核对放在切换事务的前置钩子里，用执行器上的仓库重算增量（`compute_switch_branch_actions()` 本就为执行器写成），与要套用的那份比规范化指纹（三张表按键排序，`bigint` 写成字符串）。增量是变更日志与分支行的纯函数，事务里读到的就是这笔事务会改的现场，所以指纹一致即增量对得上现场；对已经改过的行再写一次不改变增量，不触发重来。
- 重来用的是上一笔事务里算出的新增量，每次只剩两笔事务之间的窗口；上限 5 次后拒绝的是切换而不是写入。代价是每次切换在事务里多算一次增量。
- 回填改走 `transaction_*_result(…, mergeExternalChanges = true)`，即 `EntityStatus.applyExternal()`：`modified` 为真走 `mergeExternal`（基线前移、仍有差异的键保留本地值），否则 `replace`。PGlite 的结果回填补上同名参数，切换的 INSERT 回填由「命中缓存不更新」改为与 SQLite 一致的整行回填。

## 实现文件

- `packages/rxdb-plugin-history/src/switch-actions-freshness.ts`（新增）—— 指纹、事务内核对、`BranchSwitchInterruptedError` 与重来上限
- `packages/rxdb-plugin-history/src/VersionManager.ts` —— 切换按事务内核对的结果重来
- `packages/rxdb-plugin-history/src/index.ts` —— 导出 `BranchSwitchInterruptedError`、`MAX_SWITCH_ACTION_ATTEMPTS`
- `packages/rxdb-adapter-sqlite-core/src/version/execute_switch_actions.ts`、`packages/rxdb-adapter-pglite/src/version/execute_switch_actions.ts`、`packages/rxdb-adapter-pglite/src/transaction_pglite_result.ts` —— 切换后的回填避让未保存修改
- `packages/rxdb-plugin-working-tree/src/working-tree/testing/switch-window.suite.ts`（新增）—— 切分支窗口一致性套件；六个后端的 `working-tree-commit-conformance.spec.ts` 同库调用
- `packages/rxdb-adapter-sqlite-wasm/src/__tests__/switch-window-interleaving.spec.ts`（新增）—— 浏览器层随机交错

## References

- [ADMIN-US-226 阶段 0 技术验证与平台缺口立项](../../../rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 1、V4
- [US-332 拉取不再切到主干镜像](US-332-import-into-inactive-branch-or-branch-write-guard.md)（缺口 1 的另一半）
- [US-308 分支隔离与跨 realm 冲突检测](US-308-branch-isolation-conflict.md)：其用例不含切换进行中的在途写入
- [epic-006 Admin 场景的准入评审](../../epics/epic-006-working-tree-commits.md#admin-场景的准入评审)
