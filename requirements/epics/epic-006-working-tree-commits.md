---
id: epic-006-working-tree-commits
status: In Progress
startDate: 2026-09-12
targetDate: TBD
owner: jimmy
---

# 本地工作树与提交历史

## 愿景

把 AiaoRX 的本地变更组织成 Git 式工作流：用户刷新页面、重启应用或意外关闭后，工作树、当前提交和历史恢复结果仍然存在且语义一致，且不引入 Git 的远程仓库、权限与代码评审。

**v1 不做暂存区。** 隔离一条工作线用**分支**——要就 `mergeBranch()`，不要就 `removeBranch()`；
`commit(message)` 把 HEAD 之后的**全部**工作树变更打成一个提交点，不提供「只提交其中一部分」。
理由与代价见「非目标」的对应条目，那里是唯一可以改这个结论的地方。

**当前支持多检出位**（git worktree）：主检出位保留唯一 `activated` 分支，可写检出位各持有另一条分支与独立表集；
只读检出位使用快照库。能力与边界见[多检出位](#多检出位v1-之后)，v1 的真实发布门禁仍须单独满足。

## 为什么是 Epic 而不是一个 Story

这项能力横跨 `packages/rx-plugin-history/`、`packages/rx-plugin-working-tree/`、`packages/rx/src/system/`、`rx-plugin-workspace`、三个框架包和三个 demo，且没有任何一条 FR 可以在不落地存储布局的前提下单独验收——即"要么全做要么全不做"，单个 story 的 INVEST「Small」不成立。因此按可独立验收的闭环组织故事（范围见下方故事清单）；其中 [US-306](../stories/collaboration/US-306-working-tree-commits.md) 仍同时覆盖全部写入口、提交状态机、三框架和 benchmark，在文件内再切成「交付阶段 A/B/C」，每个阶段都能独立跑通「写入 → 刷新 → 读回」这条最小闭环。

## 目标

用户视角的最终能力，每条标注归属故事；**没有归属的条目就是本 Epic 的缺口**，不得靠"发布前统一补"消化。

- [x] 提交历史与 HEAD 在刷新、重启、崩溃后完整可查（[US-305](../stories/collaboration/US-305-commit-graph-head.md)）
- [x] 已在用的数据库能一次性、可重试地打开 commit 能力而不丢数据（[US-305](../stories/collaboration/US-305-commit-graph-head.md)）
- [x] 任何入口写入的业务变更都被工作树捕获，刷新后可仅凭 HEAD + 工作树重放（[US-306 阶段 A](../stories/collaboration/US-306-working-tree-commits.md)）
- [x] 用户能查看 status/diff 并把当前工作树的全部变更带消息提交成一个提交点（[US-306 阶段 B](../stories/collaboration/US-306-working-tree-commits.md)）
- [x] Angular / React / Vue 三端以对称 API 完成上述操作，且 UI 达到 WCAG 2.1 AA（[US-306 阶段 C](../stories/collaboration/US-306-working-tree-commits.md)）
- [x] 用户能把数据恢复到任意可达 commit，且不改写历史、不移动 HEAD（[US-307](../stories/collaboration/US-307-restore-session.md)）
- [x] 每个分支拥有独立的 HEAD 与工作树，跨标签页并发不静默覆盖（[US-308](../stories/collaboration/US-308-branch-isolation-conflict.md)）
- [x] 公开文档讲清启用方式、工作树与草稿缓存的区别、恢复语义、历史保留旧值的风险、加密边界、
      不改写历史的承诺，并明示远端同步会产生 `origin=remote_sync` 的未提交变化
      （[US-306 阶段 C](../stories/collaboration/US-306-working-tree-commits.md)，对应发布门禁 9）
- [x] status / diff / commit / restore 的性能可被冻结基准复核，环境不匹配时不产出绿色发布结论
      （[US-306 阶段 C](../stories/collaboration/US-306-working-tree-commits.md) 与 [US-307](../stories/collaboration/US-307-restore-session.md)，
      对应发布门禁 7 与「性能预算的口径」）
- [x] 草稿缓存与版本化域都按变更日志归类实体，storage 文档写明文件不随版本（[US-311](../stories/collaboration/US-311-unlogged-entities-scope.md)）

多检出位（v1 之后，按[分期与解锁条件](#分期与解锁条件)逐段解锁）：

- [x] 不切换 active 分支就能对比两条分支、预览一次合并会改什么（[US-312](../stories/collaboration/US-312-branch-compare-merge-preview.md)，场景二）
- [x] 不切换 active 分支就能只读查看任一分支或可达提交的完整数据（[US-313](../stories/collaboration/US-313-read-only-checkout.md)，场景二）
- [x] 多个标签页各自检出可写的分支（[US-314](../stories/collaboration/US-314-writable-worktrees.md)）；已交付不等于后台写入场景已立项

Admin 同步工作台暴露的平台缺口（Admin [ADMIN-US-226](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 立项；标「立项池」的尚未准入，撤回的见[撤回的故事](#撤回的故事)）：

- [x] 切换分支进行中发起的写入不静默丢失、不串到别的分支（[US-323](../stories/collaboration/US-323-switch-branch-writes-never-lost.md)）
- [x] 拉取不再切到主干镜像：远端提交导入到非激活分支，拉取全程不切换（[US-332](../stories/collaboration/US-332-import-into-inactive-branch-or-branch-write-guard.md)）
- [x] 普通写入口带预期分支与记录基线，在落库的同一事务里核对，不符整笔拒绝、什么都不写（[US-333](../stories/collaboration/US-333-write-preconditions-expected-branch-record-baseline.md)；与 US-332 互不替代，是 Admin ADMIN-US-250 的发布前置）
- [x] 工作树净变更超过单个提交的上限时整棵按序拆成几个提交，不引入选择性提交（[US-324](../stories/collaboration/US-324-oversized-working-tree-split-commits.md)）
- [x] 多标签页共用主检出位在 sqlite-wasm 主线程 + IndexedDB 上有浏览器级证据（[US-325](../stories/collaboration/US-325-multi-tab-main-checkout-browser-evidence.md)）
- [x] 同一个库的多条连接在 sqlite-wasm 主线程 + IndexedDB 上争写锁时等待或串行（[US-241](../stories/adapter/US-241-sqlite-wasm-cross-connection-write-wait.md)）
- [ ] 启用提交能力的库与全文搜索、派生索引的组合验收（[US-326](../stories/collaboration/US-326-working-tree-search-index-acceptance.md)，立项池）
- [x] 工作树状态随写入更新，一次读出全部分支的汇总（[US-330](../stories/collaboration/US-330-working-tree-change-stream-branch-summary.md)）
- [x] 三端绑定包装建分支、删分支、对比分支与分支列表（[US-106](../stories/framework/US-106-tri-framework-branch-hooks.md)）

长期使用与收口：

- [ ] 提交、恢复、切换分支与增量导出的时间不随历史变长（[US-348](../stories/collaboration/US-348-commit-graph-verified-watermark.md)）
- [ ] 分支、合并与撤销在 PGlite 与 SQLite 上由同一套用例守着（[US-253](../stories/adapter/US-253-shared-branch-switch-suite.md)）
- [ ] 不满足的发布门禁 6、7、8 有证据或改对条文（[US-608](../stories/tooling/US-608-commit-release-gates-evidence.md)）

## 术语（与既有 Workspace 插件的命名冲突处置）

`Workspace` 前缀**已经被占用**：`@aiao/rx-plugin-workspace` 的 NEW 草稿缓存在 api-baseline 中导出了 `WorkspaceCacheEntry`、`WorkspaceCacheId`、`WorkspaceCorruptedEntry`、`WorkspaceFlushError`（见 [rx-plugin-workspace.json](../api-baseline/rx-plugin-workspace.json)）。若 Git working tree 也叫 workspace 并导出 `WorkspaceState` / `WorkspaceConflict`，同一个前缀就承载两个毫不相干的概念。因此禁止范围不止「与已删除导出同名同签名」，还包括「同前缀不同义」——后者才是真正会让读者读错代码的部分。

本 Epic 定死：

| 概念               | 中文     | 导出前缀       | 归属                             |
| ------------------ | -------- | -------------- | -------------------------------- |
| Git working tree   | 工作树   | `WorkingTree*` | 本 Epic 新契约                   |
| commit / commit 图 | 提交     | `Commit*`      | 本 Epic 新契约                   |
| Git worktree       | 检出位   | `Worktree*`    | 本 Epic 多检出位（v1 之后）      |
| NEW 草稿本地缓存   | 草稿缓存 | `Workspace*`   | 既有 `@aiao/rx-plugin-workspace` |

新契约里**不得**出现 `Workspace` 前缀的新导出；文档与 story 正文中"工作区"一词只指草稿缓存。
需要指代**文件系统上的本地工作目录**（如 `dist/`、git working copy）时固定写"本地工作副本"，
不复用"工作区"，也不与 Git 语义的"工作树"混用。引用历史原文时保留原字并加译注，不改引文。

工作树与检出位按 gitglossary（git 2.54，`man gitglossary`）区分：

- **working tree**：「The tree of actual checked out files. The working tree normally contains the contents of
  the HEAD commit's tree, plus any local changes that you have made but not yet committed.」
- **worktree**：「A repository can have zero (i.e. bare repository) or one or more worktrees attached to it.
  One "worktree" consists of a "working tree" and repository metadata, most of which are shared among other
  worktrees of a single repository, and some of which are maintained separately per worktree
  (e.g. the index, HEAD …).」

由此：

- **插件包名是 `@aiao/rx-plugin-working-tree`**，公开名是 `WorkingTree*`、`db.workingTree`、`useWorkingTree()`。
  它交付的是工作树、提交与历史，按 git 术语正是 working tree。`Worktree*` 只留给检出位，两者不混用。
- **主检出位**使用默认业务表，**可写检出位**使用同库影子表集，**只读检出位**使用独立快照库；工作树仍按分支保存。

### 三层分层对照（读本 Epic 前必须先对齐）

上表解决的是**前缀撞车**，但真正会让人反复读错的是**分层撞车**：Git 的 working directory 不是
「编辑器里还没保存的内容」，而是「磁盘上编译器真的能读到的内容」。在编辑器里改了没按 Ctrl+S，
`git status` 看不见它——git 只看磁盘。

对照到 AiaoRX，「查询真的能读到的内容」是**主库业务表**，因为 `db.find()` 读的是它；
`@aiao/rx-plugin-workspace` 的 IndexedDB 草稿对应的是**编辑器未保存 buffer**，Git 从来不管这一层。
因此本 Epic 的分层是：

| Git 概念            | 对照物               | 存放位置             | 归属                             |
| ------------------- | -------------------- | -------------------- | -------------------------------- |
| 编辑器未保存 buffer | 草稿缓存（NEW 草稿） | 插件独立 IndexedDB   | 既有 `@aiao/rx-plugin-workspace` |
| working directory   | 工作树               | **主库业务表当前值** | 本 Epic `WorkingTree*`           |
| commit              | 提交                 | 主库 commit 图       | 本 Epic `Commit*`                |
| `.gitignore`        | 未版本化实体域       | —                    | 见「版本化域」                   |

**Git 的 index 这一层本 Epic 没有对照物**——它是被显式裁掉的，不是遗漏，见「非目标」。
隔离一条工作线用分支：`createBranch()` → 改 → `mergeBranch()` 或 `removeBranch()`。

把草稿缓存当成工作树会同时踩三个坑，因此**草稿缓存与工作树不能合并成一层**：

1. **查询语义会反过来**。工作树若在 IndexedDB，`db.find()` 读到的就是 HEAD，等于「编辑器里改了文件，
   但编译器读的还是上次 commit 的版本」——与 Git 心智完全相反
2. **草稿层表达不了 modified / deleted**。插件范围是**只覆盖 NEW 草稿**，已存在实体的未保存 UPDATE、
   回滚到编辑前状态与 DELETE 撤销都不在其内；而工作树必须能表达这三种。要在 IndexedDB 层补齐，
   等于在主库之外重造一个带外键与关系查询的事务型数据库
3. **跨不了事务边界**。IndexedDB 与 SQL 主库是两个独立一致性边界，无法在同一事务内原子提交；
   工作树条目必须与业务 CRUD 同事务写入，否则崩溃会留下「业务数据变了但工作树没记」的半状态

由此得到一条贯穿全文的口径：**`entity.save()` 等价于 Ctrl+S，不等价于 commit。**
`save()` 让变更进入工作树并对全部查询立即可见，commit 只是给这一刻打点存档；
「未提交的东西不生效」不是本 Epic 的语义，见「非目标」。

恢复会话属于工作树状态，公开名使用 `WorkingTreeRestore*`；分支引用和并发冲突属于提交图，公开名使用
`CommitBranch*` / `CommitConflict*`。既有适配器契约已经导出 `SwitchBranchOptions`，本 Epic 不复用该名字；
面向 `VersionManager.switchBranch()` 的新选项固定使用 `WorkingTreeSwitchBranchOptions`。

## v1 状态模型（唯一真相源）

v1 不持久化第二份独立 `HEAD`。当前分支仍由既有 `AiaoRxBranch.activated` 表示，当前 HEAD 从该分支的
`CommitBranchRef.headCommitId` 派生。主检出位的业务实体表保存**主检出位激活分支的物化投影**，不是所有分支工作树的
唯一持久化副本；非激活分支必须能仅凭 HEAD 与自己的未提交变更单元恢复，不得依赖离开分支时残留的业务表值。
当前可写检出位在同一库内各有独立表集，按 `WorktreeTableSet.heldBranchWhere` 解析持有分支；下表的 v1 数据库级 active 约束适用于主检出位。

启用 commit 能力后，`AiaoRxBranch.activated` 必须满足“恰好一行是 true”。首次迁移发现零个 active 时沿用既有
`resolve_current_branch` 语义：优先激活 `main`，没有 `main` 时创建它；发现多个 active 时以
`ambiguous_active_branch` 整体拒绝迁移，不按查询顺序猜一个。系统 schema 必须用数据库约束保证至多一个 active，
并在每次连接时验证至少一个；`activationRevision` 只防并发切换，不能替代该基数不变量。

| 状态                         | 主键                     | 必须持久化的版本/内容                                                        | 写入规则                                                                |
| ---------------------------- | ------------------------ | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `CommitCapabilityState`      | database                 | enabled、protocol/schema/codec version                                       | 首次启用后数据库级生效；所有 writer 连接时协商                          |
| `WorkingTreeActivationState` | database                 | `activationRevision`                                                         | switch branch CAS 成功后递增；不复制第二份 active branch ID             |
| `Commit`                     | database + commit        | 不可变节点：父链、message、作者、时间、幂等 `operationId`                    | 只追加，永不改写或删除；同一 `operationId` 重复提交幂等命中现有节点     |
| `CommitChangeSet`            | database + commit + unit | 该 commit 的变更单元：patch / inverse patch 或等价可恢复信息的完整不可变副本 | 与 `Commit` 节点同一事务写入；只追加，不引用可能被删除的 `AiaoRxChange` |
| `CommitBranchRef`            | database + branch        | 不可变 `generation`、`headCommitId`、`headRevision`                          | commit 在同一事务内以 generation + revision 做 CAS 后推进               |
| `WorkingTreeState`           | database + branch        | `baseHeadCommitId`、`workingTreeRevision`、未提交条目数                      | CRUD、commit rebase、restore、discard 改变逻辑工作树时递增              |
| `WorkingTreeEntry`           | database + branch + unit | 实体/事务身份、操作、patch/inverse patch 或快照、当前指纹、来源 change ID    | 与业务 CRUD 同一事务写入；完整事务共享同一 unit                         |
| branch materialization stage | database + attempt       | 目标分支、冻结远端水位、scope manifest、分页 payload、fingerprint            | 只落盘目标分支快照，不写当前业务投影；成功 switch 后删除                |

### 状态归属（哪个故事负责建表）

状态表本身的创建/迁移与使用它的语义分属不同故事，避免出现「后置故事建表、前置故事使用」的倒挂：

| 状态                                    | 建表与首次迁移    | 语义与 CAS 归属                                                            |
| --------------------------------------- | ----------------- | -------------------------------------------------------------------------- |
| `CommitCapabilityState`                 | US-305            | US-305                                                                     |
| `Commit` / `CommitChangeSet`            | US-305            | US-305（写入与幂等）、US-307（restore 读取）                               |
| `CommitBranchRef`                       | US-305            | US-305（head CAS）、US-308（分支生命周期）                                 |
| `WorkingTreeActivationState`            | **US-305**        | US-306 阶段 A（写路径 token 校验）、US-308（switch CAS 与 `requireClean`） |
| `WorkingTreeState` / `WorkingTreeEntry` | US-306 阶段 A     | US-306 阶段 A                                                              |
| `WorkingTreeRestoreSession`             | **US-306 阶段 B** | US-307                                                                     |
| branch materialization stage            | US-308            | US-308                                                                     |

`WorkingTreeActivationState` 由 US-305 随 system schema 首次迁移一并建立并初始化为 revision 0：
US-306 阶段 A 的普通 CRUD 必须校验 active branch token，而它排在 US-308 之前，表不能等到 US-308 才存在。
US-305 只负责建表与初始化，不实现 switch 语义。

`WorkingTreeRestoreSession` 适用同一条规则，因此建表归 **US-306 阶段 B** 而不是 US-307：`status()` 的 `conflicted`
是 US-306 阶段 B 交付的状态集合的一部分，而 v1 唯一的 durable 来源就是该 session，表不能等到排在其后的 US-307 才存在。
US-306 阶段 B 只负责建表与「从已存在的 session 派生 conflicted」，其 fixture 直接写入 session 行来构造分叉
（与 US-306 阶段 A 直接推进 `activationRevision`、不经 `switchBranch` 入口的做法同源）；`restore()` / `discard` 的会话
创建、`active | conflicted | committed` 生命周期、no-op 与兼容预检全部归 US-307。同理，类型化诊断值
`CommitConflict` 的定义、TSDoc 与 api-baseline 登记归**首个使用者 US-306 阶段 B**，US-308 只做 activation 维度的扩展。

`WorkingTreeEntry` 在本 Epic 层面是**逻辑契约**，本表只约束它必须持久化什么、按什么粒度隔离。
物理表名、字段、索引、FK、加密 envelope 与迁移版本以代码为准（[`@aiao/rx-plugin-working-tree`](../../packages/rx-plugin-working-tree/src/)
的 `*.entity.ts` 与 `migrations/`），设计记录归档在 `git show f9528e8f:specs/001-working-tree-commits/data-model.md`。
本 Epic 只定死其中一条：`WorkingTreeEntry` 是**独立表**并完整复制 patch / inverse patch，**不复用 `AiaoRxChange`**、
也不只存其外键——`rx_change` 行会被删分支级联删除、[compact-changes.ts](../../packages/rx/src/sync-contract/compact-changes.ts)
压缩合并、`revertChangeId` 标记回滚与 `redoInvalidatedAt` 标记失效四条既有路径删除或失效，只引用不复制会让冷重放缺项。
但 `WorkingTreeState` 只存计数和 revision 不算完成：必须有可枚举、可重放、按分支隔离的未提交变更单元。
`CommitChangeSet` 必须复制完整的不可变恢复数据，不能只引用可能被 undo、清理或删分支删除的
`AiaoRxChange` 行。

### commit 取整棵工作树（无暂存区的直接推论）

`commit(message, options)` 提交的是**当前分支工作树的全部未提交变更单元**，没有子集选择。
由此**不存在**依赖闭包问题：整棵工作树天然自包含——它就是从 HEAD 一路写到现在的完整序列，
按 `sequence` 重放必然可应用。Git 需要闭包式的 `git add` 语义是因为它只有一个工作目录且文件间没有引用完整性；
关系模型里选择性提交要算外键闭包，成本恰好最高，而分支把同一件事做得更便宜。

三条随之消失的复杂度，登记在此以免日后被当成遗漏补回来：

- **依赖闭包与 `index_dependency_cycle`**：无子集选择即无闭包，无闭包即无环
- **commit 后的 residual rebase**：commit 取走全部，工作树随之清空并以新 HEAD 为基线，没有「未暂存残量」
- **staged snapshot 冻结**：不需要在 stage 时刻冻结内容再与后续编辑分叉

**代价（已知并接受）**：commit 采用调用方捕获型 `workingTreeRevision` CAS，因此另一个 Tab 在你
读到 status 之后、commit 之前的任何一次 `save()` 都会让本次 commit 失败并返回 `CommitConflict`。
这是刻意的：没有暂存区就没有冻结快照，不校验就等于把用户没看过的变更也提交进去。
失败可由刷新后重试恢复，不产生持久 conflicted 状态。

跨 realm 正确性由数据库事务内的 `headRevision` / `workingTreeRevision` 条件更新保证。
revision CAS 是领域数据完整性，不是跨 realm 协调协议；本 Epic 不引入 writer lease 或迁移 epoch fencing。

每个 realm 在读取/实例化实体时捕获 `{ branchId, activationRevision }`。普通 CRUD、commit、restore、
discard 与分支操作都必须在实际写事务内验证该 token；另一个 realm 已切换分支时，旧 token 的写入返回稳定的
`stale_active_branch`，不得把旧分支实体写进新分支。`BroadcastChannel`、响应式通知和内存缓存只能用于刷新 UI，
不能承担该正确性。

分支切换时恢复目标分支自己的 `HEAD + WorkingTreeEntry`；只有目标分支没有未提交条目时，才只物化
目标 HEAD。物化投影本身不改变目标分支的逻辑工作树，因此只递增 `activationRevision`，不得平白递增
`workingTreeRevision`。不得把“切到分支”实现成无条件 reset 到 HEAD。

### revision 校验矩阵

revision 校验分两类，**不可混为一谈**：

- **调用方捕获型**：调用方在事务开始前读到某个 revision，事务内以它做条件更新，失败即冲突。适用于
  commit、restore、discard、switch branch、merge、undo/redo、create branch、remove branch——**逐条以下表为准**，
  本行不是一份更短的清单。它们都由用户显式发起，且失败后用户可以刷新重试。
- **事务内读改写型**：事务内读当前值、写业务数据、写 +1，全程不接收调用方 expected 值，因此**不会因并发而失败**。
  适用于普通 CRUD 与 remote entity apply。

普通 CRUD **不得**采用调用方捕获型：另一个 Tab 的任何一次写入都会推进同分支的 `workingTreeRevision`，若把它当成
CRUD 的前置条件，多标签页下所有在途 `save()` 都会失败，与 FR-032「writer 身份不得成为提交正确性的必要条件」和
US-306 US2-AC8（其他 realm 编辑同一实体属正常行为）直接冲突。`activationRevision` 则相反：它是调用方捕获型，
因为「实体属于哪个分支」必须以读取时的分支为准，这正是 `stale_active_branch` 的判据。

| 操作                      | 同一事务必须校验                                                                                                 | 成功后递增                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| 普通 INSERT/UPDATE/DELETE | active branch token（捕获型）；working-tree revision 读改写                                                      | working-tree revision                                        |
| remote entity apply       | active branch token（捕获型）、sync 水位；working-tree revision 读改写                                           | 有实体净变化时递增 working-tree revision                     |
| merge / undo / redo       | active branch token、expected working-tree + 操作自身 revision；undo / redo 另验这批变更未被子分支继承（US-315） | 有逻辑工作树变化时递增 working-tree revision                 |
| commit                    | active branch token、expected head + working-tree revision                                                       | head、working-tree revision                                  |
| restore                   | active branch token、expected head + working-tree revision                                                       | working-tree revision                                        |
| discard                   | active branch token、expected head + working-tree revision                                                       | working-tree revision                                        |
| switch branch             | expected activation revision、来源/目标分支状态或物化快照                                                        | activation revision                                          |
| create branch             | active branch token、来源 head + working-tree revision                                                           | 新 ref/state 从 revision 0 开始；来源状态不变                |
| create branch from commit | active branch token；目标在 HEAD 可达父链上、分叉点之前那段谱系的回滚状态未变                                    | 新 ref/state 从 revision 0 开始、HEAD 是该提交；来源状态不变 |
| remove branch             | expected activation revision、目标 ref/state revision、非 active                                                 | 原子删除目标可变状态；revision 不复用                        |

commit 成功后工作树清空并以新 HEAD 为基线，不存在需要 rebase 的残量。
**commit 会因并发编辑而失败**：它捕获 `workingTreeRevision`，另一个 Tab 的 `save()` 推进该值即返回
`CommitConflict`——见上方「commit 取整棵工作树」对这一代价的说明。任何语义 no-op 都不递增 revision。

**undo/redo 同样会因并发编辑而失败，这条代价也是被接受的。** 它们按上表捕获 expected working-tree revision，
另一个 Tab 的一次 `save()` 就会让本次 Ctrl+Z 返回冲突。这比 commit 的失败更高频，心智成本也不同，
但替代方案（读改写型 undo）意味着在别人改过的状态上盲目应用 inverse patch，会产出用户没有审阅过的结果——
在「检测并阻止静默覆盖」这条前提下（见「非目标」），让用户刷新后重试是唯一诚实的出口。三框架入口 MUST 把这次
失败呈现为**可重试**的提示、不得静默吞掉（归 US-306 阶段 C 的扩展点协议）。要改这条结论必须改本节，
不能在某条 story 里把 undo/redo 悄悄改成读改写型。

**undo/redo 不越过子分支的分叉点。** 当前分支上不晚于某条子分支分叉点的变更已被那条子分支继承：撤销或重做它们会让子分支
记下的反向补丁过期，切回当前分支读到错值，对比与合并预览也跟着失真。撤销 / 重做的候选因此去掉它们，栈停在分叉点，原因由
`undoBarrier$` / `redoBarrier$` 给出；写事务里按事务内读到的子分支再复核一次，挡住选候选之后才建出来的子分支
（[US-315](../stories/collaboration/US-315-undo-inherited-change-switch-corruption.md)）。与 git「分支所基于的历史不改写」一致；
删掉继承它们的子分支之后限制解除。

`CommitConflict` 是一次失败命令的类型化诊断值，不是持久状态。普通 commit/switch CAS 失败只返回该值，
不得把 `status()` 永久标成 conflicted；刷新后状态按最新持久 revision 重建。`status().conflicted` 只允许由仍存在的
durable domain session 派生，v1 唯一来源是 `WorkingTreeRestoreSession` 的 expected revision 与当前 revision 不一致。
`requireClean` 同样只检查这种可重建冲突，不得把历史上发生过的一次 CAS 失败当成未解决状态。

### 版本化域（tracked / untracked）

「一切都是 entity，就像 Git 的文件」是本 Epic 的出发点，但它需要一个 `.gitignore` 的对照物：**不是每个
被写进数据库的字节都进版本控制**。这些排除当前散在下面的写入口矩阵里，只能从个别行反推；本节把它提成
一条正面规则——新增实体类型或新增字段时按此归类，不靠读矩阵猜。

**tracked（版本化实体）**：参与 baseline、status、diff、commit 与 restore 的业务实体。
判据是「它的净变化必须能由 HEAD + `WorkingTreeEntry` 重放」（发布门禁 10）。**默认全部实体都是 tracked。**

**untracked（未版本化）**：只允许以下四类，**新增一类必须先改本节**，不得直接在写入口矩阵里加行：

| untracked 对象                                                                                                             | 为什么不进版本控制                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QueryCache 同步类型的实体                                                                                                  | 可从远端重建的缓存，不是用户编辑的结果；混进 commit 会让一次缓存刷新把工作树永久标成 dirty                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 实体行上的 `remoteId`、同步水位、审计时间                                                                                  | 同步机制自身的簿记字段，不表达用户意图；回填它们是对实体行的 UPDATE，但不构成业务净变化                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 插件在业务表上加装的**派生索引列**（PG FTS 的 `_fts`）                                                                     | 由数据库 trigger 从 tracked 字段实时算出的冗余投影，不是用户输入；源字段已经 tracked，再记一遍等于同一份内容进两次版本控制。列名 MUST 由插件静态声明并登记，不得由调用方任意指定                                                                                                                                                                                                                                                                                                                                                                                                   |
| 关闭变更日志（`@Entity({ log: false })`）的实体；目前只有 storage 插件的文件元数据 `StorageFileMeta`，连同它指向的文件内容 | 写不产生 `rx_change`：捕获、分支投影、历史与撤销、同步推送都建在变更日志上，一个也看不见它，「净变化能由 HEAD + `WorkingTreeEntry` 重放」对它不成立；判成 tracked 只会让批量写与 raw 写被拦、事务写静默放行，违反下面第二条不变量。storage 的文件内容另落在 OPFS 或本地文件系统、不在主库事务之内，只版本化元数据会让恢复与切分支把元数据带回旧状态，内容却是按路径覆盖后的最新字节或已删除，比不版本化更糟。需要随版本回溯的附件由应用层按不可变方式使用（新内容写新路径、不覆盖不删除）；转为内容寻址的触发条件见[多检出位对 storage 的影响](#rx-plugin-storage文件不进版本控制) |

草稿缓存不在本表内——它**根本没进主库**，属于上一节四层对照里的 buffer 层，不需要 untracked 豁免。

两条不变量：

- QueryCache 实体与其余实体**不得混进同一个事务单元**：QueryCache 先写远端再落可丢弃的缓存，其余实体写本地事务，
  同批执行只会一半先去了远端、一半留在本地。检测到混用时以 `mixed_versioned_cache_transaction` 终止并回滚整个事务
  （核心 `isQueryCacheBatch` 判定）。关闭变更日志的实体与 tracked 实体同走本地事务、同提交同回滚，可以同事务写入
- untracked 的判定是**按实体类型或字段**的静态属性，不按调用方、意图或时机。同一个实体不得在一条写入口上
  tracked、在另一条上 untracked——那会让「任何业务表净变化都能重放」在个别路径上悄悄失效，
  而这正是发布门禁 10 想挡住的事

远端来源（`origin=remote_sync`）**不是** untracked 的一种：它是 tracked 实体的一次净变化，只是作者不是本地用户，
见「工作树包含远端来源的净变化」。

### 写入口语义矩阵

`HEAD + WorkingTreeEntry` 要成为真相源，不能只拦截 Repository 的普通 CRUD。所有会改业务实体表的入口必须在
同一数据库事务内落入下表之一；未知入口默认拒绝，不能先改业务表再靠事件补记。

| 写入口                                                                                    | commit 能力启用后的语义                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 普通 CRUD、显式事务、Workspace 草稿 `save()`                                              | 写入/合并本地 `WorkingTreeEntry`，来源为 `local`，递增 working-tree revision                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `mergeBranch()`、undo/redo、restore/discard                                               | 按各自原子边界写入或重算本地工作树；不得绕过 active token 与 revision CAS。restore / discard 由命令自己写条目，它们对业务表的回写落在「branch switch、baseline 物化、restore / discard 回写」那一行                                                                                                                                                                                                                                                                                                                         |
| `pull()`、autoSync、`pullRepository()`、`sync()`、`bulkSync()` 的实体应用                 | 即使为防回推而关闭 `AiaoRxChange` trigger，也必须写入来源为 `remote_sync` 的工作树单元；不生成可 push 的本地 change。冲突裁决（`KEEP_LOCAL` / `KEEP_REMOTE` / 无净变化）对工作树的影响见下文「远端冲突裁决对工作树的影响」                                                                                                                                                                                                                                                                                                  |
| 只更新 `remoteId`、同步水位或审计时间                                                     | **不构成业务实体净变化**（remoteId 回填本身是对实体行的 UPDATE），不创建工作树单元，不递增 working-tree revision                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cleanupExpired()` 的过期删除                                                             | 与 `pull` 同类（实现在 [cleanup-expired.ts](../../packages/rx-plugin-sync/src/cleanup-expired.ts)，经 `SyncManager.cleanupExpired()` 暴露）：写入来源为 `remote_sync` 的 DELETE 工作树单元，递增 working-tree revision；不生成可 push 的本地 change                                                                                                                                                                                                                                                                         |
| branch switch、baseline 物化、restore / discard 回写、远端提交导入、commit 后的工作树清空 | 由对应领域操作显式维护工作树，不产生工作树单元。branch switch 与 baseline 物化关 trigger：它们重放的是变更日志里已有的变更，再记一遍就是二次记录。restore / discard 回写（US-320）开 trigger：回写是当前分支上的一次新写入，变更日志要跟着它走，切分支、同步推送与撤销栈才与业务表一致；它们同样不被捕获成单元——条目由命令自己写，见「受信调用点登记表」#15 / #16。远端提交导入（US-319）同样开 trigger、不产生单元：HEAD 快进到导入的提交，业务表跟着新 HEAD 走，工作树保持 clean；它拒绝写走 changelog 推送的实体，见 #17 |
| metadata-only 目标分支的远端预取                                                          | 只写 branch materialization staging 与独立水位，不得更新当前分支 `AiaoRxSync` 或业务表                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| QueryCache 的 upsert/delete/孤儿清理与离线出站重放                                        | QueryCache 实体不进入 baseline、status、diff 或 commit；它仍是可重建缓存，不能与版本化实体混在同一事务单元中（覆盖路径见下注）                                                                                                                                                                                                                                                                                                                                                                                              |
| raw SQL、adapter 直写或其他 trigger bypass                                                | 业务表写入前以 `commit_capability_mismatch` 拒绝；只有同时持有内部事务能力并原子维护工作树的受信路径可以关闭 trigger。判定机制（**按目标表 + 目标列**判定，非「rawQuery 整体只读」）与其能力边界见下文「raw SQL / adapter 直写的 bypass 门禁判定」                                                                                                                                                                                                                                                                          |
| `upsertMany()` / `deleteByIds()` 等 adapter 公开批量写方法                                | 与上一行同判定：目标是版本化业务实体表即拒绝，目标是 QueryCache 实体表即放行。**这两个方法不经 `rawQuery`**，US-306 阶段 A 必须显式把门禁挂到它们上，见下注                                                                                                                                                                                                                                                                                                                                                                 |
| `EntityManager.notifyExternalUpdate()`                                                    | 它（[entity-manager.ts](../../packages/rx/src/entity/entity-manager.ts)）是「先绕过 ORM 写库、再补发标准事件」这条既有工作流的**后半段**，而前半段对版本化实体已被上两行拒绝。启用后它对版本化实体 MUST 抛 `commit_capability_mismatch`，而不是发出一个没有工作树单元支撑的 `EntityLocalUpdatedEvent`——那会让事件流与工作树永久分叉；对 QueryCache 实体行为不变。这条 MUST 写进下文「能力边界」那句公开声明里                                                                                                               |

**`upsertMany` / `deleteByIds` 不经 `rawQuery`，门禁显式挂在这两个方法上**（挂载点 4，实现见
[bulk-write-gate.ts](../../packages/rx-plugin-working-tree/src/working-tree/bulk-write-gate.ts)）。
下文「raw SQL / adapter 直写的 bypass 门禁判定」的四步判定只覆盖 `rawQuery`，而
[`upsertMany`](../../packages/rx/src/rx-adapter.ts) 是 `AiaoRxAdapterLocalBase` 上的**公开抽象写方法**，
方法签名 `upsertMany(entityName, data)` 不带意图：不显式挂载，任何调用方传一个 Full/Filter 实体名
就能写版本化业务表且不产生工作树单元，直接违反发布门禁 10 的「任何业务表净变化都能由 HEAD + WorkingTreeEntry 重放」。
判定按 `entityName` 解析出的 `sync.type` 走**同一份**版本化实体表清单（不另建第二份）：生产调用方
`QueryCacheEngine` 与 `query-cache-outbox` 只写 QueryCache 实体，放行；版本化实体一律拒绝。
两个方法返回 `Observable<void>`，门禁在返回 Observable 之前同步拒绝，保证「执行前拒绝、业务表零变化」。

> `cleanupExpired()` 归到 `remote_sync` 而非 QueryCache 排除或受信物化，理由：它删除的是**版本化实体**
> （Filter 同步的业务表行，会进 baseline 与 commit），排除它会让「任何业务表净变化都能由 HEAD + WorkingTreeEntry
> 重放」（发布门禁 10）失效；而它删除的又是远端仍然存在、只是不再落入本地 sync scope 的行，与 `pull` 造成的
> 本地投影变化同类，因此复用同一条语义而不是另立一行。它已在实现里跳过仍有未推送变更的候选，
> 不会与本地未提交编辑打架。

QueryCache 那一行覆盖**当前代码实际存在的全部路径**：[QueryCacheEngine.ts](../../packages/rx-plugin-querycache/src/QueryCacheEngine.ts)
的 upsert / delete 与 `#evictOrphans` 孤儿清理，以及 [query-cache-outbox.ts](../../packages/rx-plugin-sync/src/query-cache-outbox.ts)
的离线出站重放（经 `localAdapter.upsertMany()` / `deleteByIds()` 回写本地行）。两者目标都是 QueryCache 实体，
按 `sync.type` 判定放行；新增 QueryCache 写路径按同一条排除规则登记即可，**排除结论不变**。

远端数据进入工作树不等于 remote commit push/pull：v1 只记录本地可审计的未提交结果，不伪造远端作者、消息或远端 commit。
导入远端提交（epic-014 / US-319 的 `importCommits()`）是另一条入口，不改这条结论：它写下的是服务端那一份提交身份（原 id、作者、
消息、时间、内容指纹），不是本地替谁伪造的提交；它不经工作树，HEAD 直接快进（登记表 #17），而通用同步拉下的变化照旧进工作树。
支持 full/filter 同步的实体必须覆盖“pull → refresh → switch away/back → status/diff”这条完整链路，但它**跨三个故事**，
不能整条压在任何单一故事上：US-306 阶段 A 验 `pull → refresh → 仅凭 HEAD + WorkingTreeEntry 重放`（持久层断言，不经
`switchBranch` 入口），US-306 阶段 B 接上 `status/diff`，US-308 接上 `switch away/back`。三段各自可独立跑；完整链路作为
US-308 的集成 fixture 收口。因此 US-306 US2-AC17 只承接**重放半边**，其 Then 中"切出/切回后仍一致"的半边由
US-308 的集成 fixture 收口，两侧在故事文件中各自标注半边归属，审计时不得视为无人承接。
QueryCache 另测其排除边界，避免一次缓存刷新把工作树永久标成 dirty。

**受信路径必须与 bypass 门禁同批交付。** 表中 raw 直写与批量写两行的拒绝门禁一旦启用，既有的批量投影重写路径就会撞上它——
最典型的是 [VersionManager.ts](../../packages/rx-plugin-history/src/VersionManager.ts) 的 `switchBranch()` 经
`adapter.switchBranch({ branchId, actions })` 做的整表重写。因此 **US-306 阶段 A 在落地拒绝门禁的同一个阶段内**，
必须把既有 switch / baseline 物化路径登记为受信路径（关 trigger + 不产生工作树条目 + 不递增 working-tree revision），
否则阶段 A 合并后到 US-308 合并前，`switchBranch` 会被自己的门禁拒掉或静默绕过工作树。登记的是「路径可信」这一
机制，切换分支的**工作树恢复语义**仍归 US-308。

#### 受信调用点登记表

**登记必须以调用方意图为键，不得以传输层函数为键。** `adapter.switchBranch()` 与
`executor.mergeChanges(..., disableTriggers)` 都是被多个语义不同的调用方复用的批量重写传输层；
把「受信」挂在这两个函数上，等于让写入口语义矩阵的不同行共用同一个判定，必然出错。

捕获挂在 [rx-adapter.ts](../../packages/rx/src/rx-adapter.ts) 的**适配器写原语**上，不挂在 Repository 层——
Repository 拿不到同事务的原子边界，也覆盖不了同步与撤销路径。挂载点共 4 个，下文按编号引用：

1. `transaction(fun, transactionLog?)`：普通 CRUD 与显式事务的共同入口，提供原子边界
2. 本地重载 `mergeChanges(actions, localChanges?, disableTriggers?)`：restore / merge / 同步的实体应用
3. `switchBranch(options)`：分支物化、redo 失效标记、undo/redo 应用
4. `upsertMany()` / `deleteByIds()`：不经 `rawQuery`，不显式挂载就是一个敞口。两者返回 `Observable<void>`，
   门禁必须在返回 Observable 之前同步拒绝，而不是在 `subscribe` 时才抛——否则「执行前拒绝、业务表零变化」不成立

**登记键固定为「文件 + 符号 + 意图」，不是行号。** 行号会随任何一次无关编辑漂移，把它当键会让漂移测试
变成噪音源。符号取**实际发起该次批量重写的最内层具名函数**，不是把调用委托出去的公开门面方法——门面方法
本身不出现在扫描结果里，用它当键会让漂移门禁永远匹配不上。

文件一列只写**基名**：#1~#6 在 `@aiao/rx-plugin-history/src/`，#7~#9、#12~#14 与 #18 在 `@aiao/rx-plugin-sync/src/`，
#10 / #11 与 #15~#17 在 `@aiao/rx-plugin-working-tree/src/`；登记键必须跨包搬迁存活，所以不含目录。登记表本身在
[trusted-write-intent.ts](../../packages/rx/src/trusted-write/trusted-write-intent.ts)——它是 `declareTrustedWrite()`
的准入名单，而那道门禁在核心。下表按符号登记，与代码实际调用点一一对应：

| #   | 文件（基名）                | 符号                             | 写原语                            | 行   | 意图          | 产生工作树单元 |
| --- | --------------------------- | -------------------------------- | --------------------------------- | ---- | ------------- | -------------- |
| 1   | `VersionManager.ts`         | `#switch_once`                   | `adapter.switchBranch`            | 733  | 分支物化      | **不产生**     |
| 2   | `restore-entity.ts`         | `restore_entity`                 | `executor.mergeChanges(…, false)` | 99   | 实体恢复      | **必须产生**   |
| 3   | `HistoryManager.ts`         | `invalidateRedoStack`            | `adapter.switchBranch`            | 840  | redo 失效标记 | **不产生**     |
| 4   | `undo-redo-apply.ts`        | `applyUndoRedoHistories`         | `adapter.switchBranch`            | 389  | 撤销 / 重做   | **必须产生**   |
| 5   | `merge-branch.ts`           | `merge_branch`（逐条分支）       | `executor.mergeChanges(…, false)` | 285  | 逐条合并      | **必须产生**   |
| 6   | `merge-branch.ts`           | `merge_branch`（压缩分支）       | `executor.mergeChanges(…, false)` | 328  | 压缩合并      | **必须产生**   |
| 7   | `pull-batch.ts`             | `pullBatchOnce`                  | `executor.mergeChanges(…, true)`  | 571  | `remote_sync` | **必须产生**   |
| 8   | `pull-repository.ts`        | `pullSingleRepository`           | `executor.mergeChanges(…, true)`  | 842  | `remote_sync` | **必须产生**   |
| 9   | `cleanup-expired.ts`        | `cleanupExpired`                 | `executor.mergeChanges(…, true)`  | 217  | `remote_sync` | **必须产生**   |
| 10  | `materialize-branch.ts`     | `switchWithMaterialization`      | `adapter.switchBranch`            | 322  | 分支物化      | **不产生**     |
| 11  | `materialize-branch.ts`     | `applyMaterializedActions`       | `executor.mergeChanges(…, true)`  | 369  | 分支物化      | **不产生**     |
| 12  | `push-repository.ts`        | `alignRejectedEntities`          | `executor.mergeChanges(…, true)`  | 2472 | `remote_sync` | **必须产生**   |
| 13  | `bucketed-pull.ts`          | `applyScopedBatch`               | `executor.mergeChanges(…, true)`  | 856  | `remote_sync` | **必须产生**   |
| 14  | `bucketed-scope-cleanup.ts` | `removeBucketScopeInTransaction` | `executor.mergeChanges(…, true)`  | 110  | `remote_sync` | **必须产生**   |
| 15  | `discard-command.ts`        | `rewriteProjectionToHead`        | `executor.mergeChanges(…, false)` | 139  | 工作树投影    | **不产生**     |
| 16  | `restore-command.ts`        | `rewriteProjectionToTarget`      | `executor.mergeChanges(…, false)` | 415  | 工作树投影    | **不产生**     |
| 17  | `import-command.ts`         | `applyImportedCommit`            | `executor.mergeChanges(…, false)` | 693  | 远端提交导入  | **不产生**     |
| 18  | `pending-parents.ts`        | `declareRestatements`            | `adapter.transaction`             | 758  | 变更日志补记  | **不产生**     |

同一文件里语义不同的两个策略分支（#5 / #6）各占一行，合并成一行会让其中一条策略失去登记；同理
`pull-batch.ts`、`pull-repository.ts`、`bucketed-pull.ts` 与 `bucketed-scope-cleanup.ts` 是不同文件里的独立调用点，不得合并成一行。

**#15 / #16 是 discard / restore 回写业务表（US-320）。**
两条命令先改逻辑工作树（删条目 / 写「HEAD → 目标」的差异条目），再在同一个事务里把业务表对齐成 HEAD + 条目：
discard 用条目的 inversePatch 把业务行退回 HEAD，restore 把同一份差异叠到此刻等于 HEAD 的业务行上。三处裁决：

- **一个意图两行**：意图「工作树投影」回答「为什么写」——命令自己维护条目、业务表跟着条目走；「在哪写」由文件与符号两列回答，
  与「分支物化」横跨 #1 / #10 / #11 同理。符号取发起那次 `mergeChanges` 的最内层具名函数，不是 `discardWorkingTree` /
  `restoreWorkingTree` 这两个命令体，更不是门面上的 `discard()` / `restore()`。
- **入口是投影重写，不产生单元**：条目由命令自己写，回写若按领域重算被挂载点 2 捕获，同一批改动会在工作树里记两遍、
  revision 一次推两格。它与 #2（实体恢复，回写本身就是那次编辑，必须产生单元）意图不同、入口不同。
- **触发器开着**：回写是当前分支上的一次新写入，变更日志要跟着它走——切分支按日志撤投影、按日志重放，同步按日志推送，
  撤销栈也读它。关掉的话，丢掉的草稿会在切走再切回来时被原样重放回业务表，而工作树报 clean。与 #1 / #11 关 trigger 不矛盾：
  那两行重放的是日志里已有的变更，再记一遍才是二次记录。

**#17 是导入远端提交（US-319）。** `importCommits()` 把服务端下发的一段提交原样写进当前分支：节点按原 id、父链、作者、消息、
时间与内容指纹入库，第一父链上新到的每个提交各走一次 `executor.mergeChanges(…, false)` 把它的 ChangeSet 叠到业务表上，分支头按修订号
比较交换快进到最后一个。合并提交（`CommitKind` 的 `merge`）带进来的侧枝只作为节点入库，它们的 ChangeSet 不落业务表——每个提交的
ChangeSet 是相对第一父的增量，侧枝对这条线的影响已经折进合并提交那一份里。三处裁决：

- **意图单列，不并进 `remote_sync`**：同步拉取写的是不进提交历史的远端状态，产生 `origin='remote_sync'` 的单元、关 trigger 防回推；
  导入写的是已经是提交的远端历史——HEAD 随之前移、工作树保持 clean。也不并进「工作树投影」：那两行是业务表跟上条目，
  这一行是业务表跟上新 HEAD，合成一个意图就说不清「HEAD 会不会动」。
- **入口是投影重写，不产生单元**：导入自己维护提交图与 HEAD；被挂载点 2 按领域重算捕获的话，刚导入的提交会在工作树里再出现一遍，
  下一次 `commit()` 把远端的改动当成本地的再提交一次。
- **触发器开着**，与 #15 / #16 同一条理由：切分支按日志撤投影、按日志重放，分支对比与合并预览读的也是日志，提交的分叉点记的也是
  日志上的位置——关掉的话导入的数据不跟着分支走。代价是这些日志行对通用实体同步而言就是待推送的本地变更，所以导入**拒绝写任何走
  changelog 推送的实体**（`needsPush()` 为真），返回 `unsupported_entity` / `synced`：**导入与通用实体同步同时用在同一批实体上不受支持**。
- **叠之前核对前像**：这一行受信写不像 #15 / #16 那样回写本机自己算出来的增量，它叠的是服务端给的增量，叠错了不会报错——
  打空的 UPDATE / DELETE 静默落空。所以 `mergeChanges` 之前，第一父链上每个单元写之前的那一行都要与叠到它时的业务行对得上，
  对不上即零写入的 `precondition_mismatch`（规则见 `import-precondition.ts`）。

**#18 是拉取往变更日志里补记。** 别人的改动遇上本机没推的，两边都留。别人删了文件夹、本机往里面放了还没推的文件：文件夹留着，日志里补一条新建等着推；
别人重建的行，唯一值在本机已经给了别的行：照旧删着，日志里补一条删除。两处裁决：

- **入口是投影重写，不产生单元**：业务行一列都没动，行本来就在（或本来就不在）HEAD 里。不自报的话，挂载点 1 把补的那条当成用户刚写的，
  工作树多出一条与 HEAD 对不上的条目，放弃改动会把文件夹删掉。
- **声明挂在整笔事务上，写在最后一次 `mergeChanges` 之后**：#7 / #8 / #13 在同一个事务里各自取走自己的声明，剩下的变更行只有补记的。
  写在前面会先被 `mergeChanges` 取走。

**restore 那一行的文件是 `restore-entity.ts` 而不是 `VersionManager.ts`，写原语是 `mergeChanges` 而不是
`adapter.switchBranch`**：`VersionManager.restoreEntity()` 只是把调用委托给 `restore_entity()`，而后者
[明确不能走 `switchBranch`](../../packages/rx-plugin-history/src/restore-entity.ts)——各适配器 `switch_branch` 的第一步
就是 `remove_all_triggers_sql`，恢复出来的行不会产生任何 change 行，远端会静默停在「已删除」；它在事务执行器上走
`mergeChanges(actions, undefined, false)`，让数据库触发器照常记账。这正是上面「符号取最内层具名函数」那条规则要防的
错误——按门面方法登记会让漂移扫描报「登记了但不存在」。undo/redo 那一行同理登记
`undo-redo-apply.ts · applyUndoRedoHistories`，而不是 `HistoryManager.ts · #apply_undo_redo_histories`——后者只是委托门面，
真正的 `adapter.switchBranch` 在前者内。

**批量重写跨两个写原语**：#1 / #3 / #4 / #10 走 `switchBranch`，其余走 `mergeChanges`（#18 不是批量重写，见上）。**只在 `mergeChanges` 上挂门禁会
整体漏掉撤销与分支物化面。** metadata-only 接管路径两边各占一行：它自己发起一次 `adapter.switchBranch()`（#10），
把物化屏障放进那次切换的 `prepare`，物化与切 active 同一个事务；屏障里落投影的 `executor.mergeChanges` 另登 #11。
挂载点 3 在调 `prepare` 之前同步取走 #10 的声明，屏障里每一批 #11 再由挂载点 2 各自取走，两张声明互不相碰。
`adapter.transaction` 也是登记表认得的原语（没声明的 `transaction()` 是普通 CRUD，只在自报了意图时才进本表），
用它的只有 #18：一笔事务报了意图，里面剩下的变更行就都照它判，所以只给除了补记之外不写别的变更的事务用。

**`mergeChanges` 那 13 行全部绑在事务执行器上，没有一行绑适配器实例。** 声明存在一个 WeakMap 里，每个作用域只存一条；
而工作树的 `interceptMergeChanges()` 是排队拿到事务之后才取声明的。绑适配器实例时两个并发的 `mergeChanges` 会互相覆盖——
先执行的取到后声明者的意图，后执行的取不到声明被当作未知入口拒绝。只有一次写的 #2 / #6 因此也先开事务、再按执行器声明；
并发用例在 [trusted-write-concurrency.spec.ts](../../packages/rx-plugin-history/src/__tests__/trusted-write-concurrency.spec.ts)。
`switchBranch` 不在此列：它在调用钩子时**同步**消费声明，声明与取用之间没有排队窗口，因此仍以适配器实例为作用域。
屏障里的 #11 在 `prepare` 交出来的那个执行器上逐批声明、逐批当场取用，与 #10 那张适配器级声明不共用作用域。

「行」一列只是核对存档，不是登记键：存档行号与真实声明相差超过 **40 行**即判漂移，要把登记表的 `verifiedAtLine`
与本表的「行」一起刷新。40 行够一次重构在函数内挪位置，不够它挪出一个函数。

**静态扫描跑在 `pnpm audit:callsite-drift`（[working-tree-callsite-drift.mjs](../../scripts/audit/working-tree-callsite-drift.mjs)）里**，
扫的是整个 `packages/`——18 处声明与 8 处 QueryCache 批量写分散在 rx / rx-plugin-history / rx-plugin-sync /
rx-plugin-working-tree / rx-plugin-querycache 五个包里，只扫单个包的门禁会全绿地什么都看不见。本表前 6 列由
[trusted-callsite-registry.spec.ts](../../packages/rx/src/__tests__/trusted-write/trusted-callsite-registry.spec.ts) 与登记表逐格比对
（它另外断言核心自身零受信写、零批量写），第 7 列由 [trusted-callsite-capture.spec.ts](../../packages/rx-plugin-working-tree/src/__tests__/working-tree/trusted-callsite-capture.spec.ts)
与捕获矩阵算出的结论比对；两份测试都当场解析本节原文，改措辞会让它们变红。

**`mergeChanges` 是被重载的名字，扫描必须按签名区分**，否则本表会收进与本地业务表无关的调用：

| 重载                                                                                                 | 语义                                       | 是否属本表 |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------ | :--------: |
| 本地 [`mergeChanges(actions, localChanges?, disableTriggers?)`](../../packages/rx/src/rx-adapter.ts) | 重写本地业务投影                           |     是     |
| 远端 [`mergeChanges(actions, branchId?, changes?)`](../../packages/rx/src/rx-adapter.ts)             | 推送到远端（`push-repository` / Supabase） |     否     |

远端重载的第三个参数是 `changes` 而不是 `disableTriggers`，它不写本地业务表，MUST NOT 计入本表；
静态扫描 MUST 同时排除 `dist/` 与 `out-tsc/`（构建产物虽已 gitignore，但在本地工作副本中常驻，按文本 grep 会命中 `.d.ts` 声明）
与**测试夹具、共享测试套件**（`**/__tests__/**`、`*.suite.ts`、`*.spec.ts`）。后者不是可省的收尾：仓库里
[test-db-setup.ts](../../packages/rx/src/__tests__/fixtures/test-db-setup.ts) 的 mock executor 转发
`mergeChanges(actions, localChanges, disableTriggers)`、
[shared-cascade-mutation.suite.ts](../../packages/rx-adapter-sqlite-core/src/__tests__/shared-cascade-mutation.suite.ts)
对非 QueryCache 实体调 `adapter.upsertMany`，按文本扫描都会命中；不排除它们，漂移门禁就会以与真实缺口
无关的理由变红。上文「生产调用方 `QueryCacheEngine` 与 `query-cache-outbox` 都只写 QueryCache 实体」
限定的是**生产代码**。

因此写路径必须携带**显式意图枚举** `TrustedWriteIntent`：发起领域操作的调用方经 `declareTrustedWrite()` 以
「文件 + 符号 + 意图」声明，并透传到事务内；未携带声明的批量重写一律按未知入口拒绝。这条通道（`declareTrustedWrite`、
`TrustedWriteIntent`、`TRUSTED_CALLSITE_REGISTRY`）从 `@aiao/rx` 公开导出并登记在 [api-baseline](../api-baseline/rx.json) 里——
调用点在插件包，内部契约够不着它们。准入是封闭的：登记表里没有的三元组在声明时直接抛错。它防的是漂移，不是冒充——
登记键是调用方自报的，所以这是一致性契约，不是防御边界。新增任何一个本地重载 `mergeChanges`（`disableTriggers` 真假都算）
或 `switchBranch` 调用点都必须先在本表登记，否则视为未知入口——这条同时是防止表随代码漂移的护栏。

### 远端冲突裁决对工作树的影响

`pull()` / `autoSync` / `pullRepository()` 在**同一事务内**先做冲突裁决、再应用实体
（[pull-conflict-utils.ts](../../packages/rx-plugin-sync/src/pull-conflict-utils.ts) 的 `resolveConflictsAndBuildActions`
→ `executor.mergeChanges(actions, undefined, true)`），并把落败的本地 `AiaoRxChange` 标记 superseded。
`WorkingTreeEntry` 的主键粒度是 database + branch + unit，一个单元至多一行；其 patch / inverse patch 是完整快照、
不引用 `rx_change`，因此标记 superseded 不会顺带改变条目，必须显式重算：

| 裁决                                                        | 业务表             | 工作树条目 | `workingTreeRevision` |
| ----------------------------------------------------------- | ------------------ | ---------- | --------------------- |
| `KEEP_LOCAL`                                                | 远端 action 不应用 | 零变化     | 不递增                |
| 无净变化（压缩后无有效 action，或远端值与当前值逐字段相同） | 零变化             | 零变化     | 不递增                |
| `KEEP_REMOTE`                                               | 应用远端值         | 就地重算   | 递增                  |

`KEEP_REMOTE` 的就地重算在同一事务内、实体应用之后进行：对每个被远端覆盖的单元，按**应用后的业务值**相对
`WorkingTreeState.baseHeadCommitId` 重算净差。净差非空时就地 UPDATE 该单元既有行（无既有行则 INSERT）：
patch / inverse patch 换成新的完整快照、`type` 按 baseline 与新值重判、`origin = 'remote_sync'`、来源 change ID
指向远端 change、`sequence` 取该分支**新的最大值**；净差为空时删除该行。`sequence` 取新最大值是必需的——
沿用旧值会让该单元在重放序中排到后续本地编辑之前，终值出错。重算后 `origin` 一律记 `remote_sync`，即使该行
原本是 `local`：`origin` 是「这一行当前内容的来源」，不是「这个单元历史上被谁碰过」，后者由 `rx_change` 承担。

### raw SQL / adapter 直写的 bypass 门禁判定

上表的登记只能约束 AiaoRX **自己的内部路径**。[`rawQuery?()`](../../packages/rx/src/rx-adapter.ts) 是 `IAiaoRxAdapter`
的**公开可选原语**，用途明确包含绕过 ORM 的条件 UPDATE，6 个 v1 后端全部实现（SQLite 五家共用
`AiaoRxAdapterSqliteBase`，PGlite 单独实现）。**「启用后 rawQuery 整体只读」不可行**：
[`@aiao/rx-plugin-search`](../../packages/rx-plugin-search/src/core/fts5-runtime.ts) 的 FTS5 建表与回填本身就走
`rawQuery` 写虚拟表，整体只读会连带打死搜索插件。

**但「搜索插件只写虚拟表」这条归纳只对 SQLite 五家成立，判定因此不能写成纯表粒度。** PG 侧的
[pg-runtime.ts](../../packages/rx-plugin-search/src/backend/pg/pg-runtime.ts) 走 tsvector 列而不是虚拟表：
第 1 步 `ALTER TABLE ADD COLUMN "_fts"` + GIN 索引直接加在**业务实体表自己**上，第 3 步的分批回填是
[`buildPgBackfillSql`](../../packages/rx-plugin-search/src/backend/pg/pg-search-sql.ts) 生成的
`UPDATE <业务表> SET "<pk>" = "<pk>" WHERE …`（借 trigger 重算的空更新），`resetFts` 则是
`UPDATE <业务表> SET "_fts" = NULL`——三条都经 `rawQuery` 下发，目标表就是版本化业务实体表本身。
纯按表判定会让启用提交能力的 PGlite 数据库**装不上全文检索**，正是上一段用来否决「整体只读」的那个后果，
只是把打击面从 6 个后端缩到 1 个。因此第 3 步 MUST 是**列粒度**的。

**判定 = 按目标表 + 目标列判定。** 每次 `rawQuery` 调用在**语句执行前**按下列顺序判定：

1. commit 能力**未启用** → 原样放行，零行为差异。
2. 非写语句（`SELECT` / `EXPLAIN` / 只读 `PRAGMA` / `WITH … SELECT`）→ 放行。
3. 写目标表 ∩ **版本化业务实体表** ≠ ∅，**且**被写列集 ⊄ **untracked 字段域** → 抛 `commit_capability_mismatch`，
   **业务表零变化**（拒绝发生在执行前，不是写完回滚）。被写列集无法确定时按「不是子集」处理（同下方 fail-closed 口径）。
4. 其余写目标（FTS5 虚拟表与影子表、`rx_*` 系统表、查询缓存实体表、临时表），以及第 3 步中**只**触及
   untracked 字段域的写入 → 放行；后者放行后同样不创建工作树单元、不递增 working-tree revision。

**判定里没有「受信 `intent` 豁免」这一步。** 受信调用点全部走 `switchBranch` / `mergeChanges` 这两个带类型的写原语，
raw 通道上一个都没有；这样一步在生产里永远取不到真值，却会是整条防线上唯一无条件放行的一步。将来真要内部受信的
raw 写路径，先补一条能证明身份的传递通道，判据见 `git show f9528e8f:specs/001-working-tree-commits/threat-model.md` §3。

「版本化业务实体表」= 已注册实体中 `sync.type !== SyncType.QueryCache` 的那些的 SQL 表名；「untracked 字段域」=
「版本化域」untracked 表第 2、3 行列出的那些列（`remoteId`、同步水位、审计时间、已登记的插件派生索引列）。
两者都与「版本化域」引用**同一个集合**，**不得另建第二份清单**。`upsertMany()` / `deleteByIds()` 复用同一份清单与
同一个第 3 / 第 4 步判定——但它们的入参是**整行**而不是列集，因此对版本化实体一律落第 3 步的拒绝分支。

列粒度豁免只补齐「表粒度会误伤 untracked 列」这一个缺口，**不放宽能力边界**：写入口矩阵里「只更新 remoteId、
同步水位或审计时间不构成净变化」本来就是字段粒度的判定，第 3 步是跟它对齐，而不是新开一个豁免维度。

解析取保守口径（fail-closed）：目标表**无法确定**（动态拼接、多语句串、方言不认识的构造）→ 按**拒绝**处理，宁可误伤，
不可放过；大小写、引号标识符（SQLite 的 `` ` `` / `[]`、PG 的 `""`）、schema 限定（`public.x`）在比对前归一化；
6 个后端共用**同一份**判定实现，方言差异只体现在词法层。

**能力边界（写进公开文档，不假装拦得住）**：本门禁只覆盖**经 adapter 的 `rawQuery`** 与 adapter 公开批量写方法。
绕过 adapter 的外部数据库句柄——另开 `sqlite3` 连接、直接打开 OPFS 文件、用 psql 连 PGlite——**拦不住**，v1 也不承诺
拦得住；启用提交能力的数据库必须在文档中声明「业务表只能经 AiaoRX 写入」。数据库 trigger fail-closed 是唯一能拦住外部
句柄的方案，但受信标记的载体在 6 个后端不统一（PGlite 用 session GUC、SQLite 侧需 temp table 或 pragma 承载），
且每张版本化表要挂 3 个 trigger，留作后续故事，不在本 Epic 范围内。

一致性 fixture（6 个后端各一份）：

| 场景                                                        | 期望                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `rawQuery` 写版本化实体表                                   | `commit_capability_mismatch` 且业务表零变化                                    |
| `rawQuery` 写 FTS5 影子表（SQLite 五家）                    | 放行（搜索插件回归）                                                           |
| `rawQuery` 写业务表的 `_fts` 列与空更新回填（PGlite）       | 放行（搜索插件回归）；并断言不产生工作树单元、不递增 working-tree revision     |
| `rawQuery` 同一语句里同时写 `_fts` 与一个 tracked 字段      | `commit_capability_mismatch` 且业务表零变化                                    |
| `rawQuery` 写查询缓存实体表                                 | 放行                                                                           |
| `rawQuery` `SELECT` 版本化实体表                            | 放行                                                                           |
| 目标表无法确定的动态 SQL                                    | 拒绝                                                                           |
| 受信调用点经 `switchBranch` / `mergeChanges` 写版本化实体表 | 放行，是否产生工作树单元按「受信调用点登记表」第 7 列；这条路径不经 `rawQuery` |
| **未启用** commit 能力时以上全部                            | 一律放行                                                                       |

### 工作树包含远端来源的净变化（已裁决）

`pull` / `autoSync` / `cleanupExpired()` 写入 `origin=remote_sync` 单元的直接后果是：**一次后台同步就会让
`status()` 出现未提交变化，用户随后的 commit 会把自己的编辑与远端同步结果打包进同一个本地 commit。**
这与 Git 的心智模型不同——Git 的 `fetch` 不会弄脏工作树。本 Epic **明示接受**这个取舍，理由与口径如下：

- 工作树的定义就是"HEAD 之后的一切净变化"，**不按来源豁免**。豁免 `remote_sync` 会让发布门禁 10 的
  「任何业务表净变化都能由 HEAD + WorkingTreeEntry 重放」直接失效，也会让远端下发的数据变成不可审计的暗改
- `status()` / `diff()` **展示全部 origin**，不按来源过滤；`WorkingTreeEntry` 持有来源字段，UI 可据此分组或标注，
  但默认视图不隐藏任何一类
- v1 **不提供** auto-baseline（同步后自动把远端变化并入 HEAD）。它会引入"谁在什么时刻替用户提交了什么"的
  隐式历史，与"不伪造远端作者"和"不改写历史"两条承诺冲突；若产品后续不接受"同步即变脏"，落在多检出位的
  [长期愿景](../vision.md#阶段-3-多端协作与同步)单独立项（设计指点 12），不在本 Epic 夹带

## 启用与存储边界

- US-305 的 system schema migration 进入发布分支前，必须存在当前候选发布提交的真实 bridge ancestor。
  历史 `v0.0.25` 因后续 squash 已脱离当前主线，只保留审计意义，不得移动、重打或继续引用；发布流程须先从
  当前主线产出新的 `kind=bridge` 非迁移版本，再由 migration manifest 读取实际 tag/version。
- commit 能力在从未启用的数据库上默认零副作用；开发者显式启用后创建系统表并执行首次基线迁移，具体配置名在 plan 阶段冻结。
- 启用是**数据库级且单向**的协议状态。数据库已经启用后，未声明该能力、协议版本不匹配或试图绕过
  working-tree trigger 的 writer 必须在业务写入前以 `commit_capability_mismatch` fail-fast 或进入显式只读模式；
  不允许一个 realm 维护 revision、另一个 realm 继续裸写。旧 bundle 由 US-305 的 migration gate 拦截。
- SQL/PGlite 主库是 commit 与工作树元数据的唯一一致性边界。
- Workspace 插件的 NEW 草稿仍留在独立 IndexedDB 中，不参与系统 schema 事务，也不进入 baseline commit。
  草稿调用 `save()` 落入主表后，才作为普通 INSERT 进入工作树。
- 首次迁移只为能仅凭本地主库与旧 `AiaoRxChange` 完整物化的分支生成 baseline。`local=false, remote=true` 且本地内容
  尚不可完整物化的 metadata-only 分支暂不创建 `CommitBranchRef`，也不得伪造空 baseline；它在 US-308 的首次成功
  物化事务内原子建立 `kind=branch_baseline` 与 branch ref。其他本地分支无法物化时迁移整体失败，不留下部分启用状态。
- metadata-only 分支预取必须使用独立、可恢复的 staging。开始时冻结目标分支身份、配置 sync scope 与远端终止水位；
  每页 payload、水位和 fingerprint 原子落盘，崩溃后从 staging 续传。预取期间当前业务投影、active 标记、当前分支
  `AiaoRxSync` 与工作树全部不变。最终 switch 事务复核完整 scope、终止水位、fingerprint 与 active token 后一次性物化；
  网络失败、scope 漂移、配额不足或不收敛只留下可安全重试/清理的 staging，不得留下部分目标投影。
- v1 支持矩阵为 **6 个后端**：PGlite、四个 SQLite 浏览器适配器（wa-sqlite / sqlite-wasm / sqlite / sqliteai）、
  以及 `@aiao/rx-adapter-electron` 的 **Electron `node:sqlite` host**。实验性的 miniprogram 适配器不承诺崩溃恢复，
  不在矩阵内。
- **入矩阵的判据是宿主能力，不是它所属 story 的 status**。承诺一个后端的前提固定为两条：该 host 已在既有
  跨后端共享套件上全绿，且**没有已知的非确定性失败**。这两条都是可复跑的宿主事实，因此本节**只引宿主能力证据，
  不引任何 story 的 status 或 AC 进度**——后者会随排期变动，把它写进论证等于让本节从写下的那天起就开始过期。
  Electron `node:sqlite` host 计入 v1 的依据是：它在 `@aiao/rx-test` 的共享套件上全绿
  （快照数字见 [US-207 的证据栏](../stories/adapter/US-207-desktop-local-database.md)，以该处为准），
  且在同等 CPU 争抢条件下**没有已复现的非确定性失败**。
- **Tauri 的 Rust `rusqlite` host 是第 7 个后端，v1 暂不承诺**。它与 Electron host 分属 `@aiao/rx-adapter-tauri` 与
  `@aiao/rx-adapter-electron` 两个包，宿主实现完全不同（进程外 `rusqlite` vs 进程内 `node:sqlite`），且按上条第二款未达标：**在 stdio 测试宿主上
  存在可复现的非确定性失败**——CPU 打满或与 `cargo-*` target 并行时随机挂 1–4 条，全落在「改完立刻读到旧值」
  同一族；把通知 `batchTimeout` 调成 0 更糟（空闲机器上稳定挂 10–12 条），因为套件本身依赖那个 16ms 合并窗口。
  同条件下 in-process 的 Node 宿主 3 次全绿，所以这是**跨进程管道的调度时序特征**，不是 Tauri 路径本身的缺陷；
  用真 IPC 的打包 e2e 也确实跑绿了。但判据要的是「没有已知的非确定性失败」，而共享套件上的这一族失败仍可复现，
  收敛条件（不与其他 target 争抢 CPU）也不是 CI 可依赖的前提，因此暂不入矩阵。
  该族 flake 收敛、共享套件在争抢条件下稳定全绿后，按同一套件补入矩阵并同步更新本节与发布门禁 4，不在本 Epic 内夹带。
  证据与复现条件见 [US-210](../stories/adapter/US-210-tauri-sqlite-local-database.md)。
- 跨后端 conformance 拆成**两套具名套件**，各有唯一归属故事，避免出现「门禁点名、无人认领」：
  - `workingTreeCaptureConformanceSuite` —— 归 [US-306 阶段 A](../stories/collaboration/US-306-working-tree-commits.md)，
    覆盖写入口捕获、事务原子性与工作树重放
  - `workingTreeCommitConformanceSuite` —— 归 [US-306 阶段 B](../stories/collaboration/US-306-working-tree-commits.md)，
    覆盖 head/working-tree revision CAS、commit 后的工作树清空与崩溃恢复
  - US-305 的 commit 图/迁移断言并入 `workingTreeCommitConformanceSuite`，由 US-306 阶段 B 收口整套；US-305 自身先落地
    commit 图部分的用例，不另起第三个套件名

## 横切约束（按故事适用，不单独成故事）

三框架对称、a11y、异步状态和禁止复活旧导出不单独成 FR「最后统一补」。异步状态由
[US-306](../stories/collaboration/US-306-working-tree-commits.md) 的 FR-023 承接；
**FR-024 / FR-025 / FR-028 三个编号已作废，不在任何故事中承接，也不得被新条目复用**——
对应内容整体转为下列横切约束，按故事适用：

1. **三框架对称**：US-306 阶段 C、US-307、US-308 的用户操作面必须在 Angular / React / Vue 提供语义对称的 API；US-305 与 US-306 阶段 A/B 是无 UI 的核心底座，只要求核心公开类型、TSDoc 和类型契约测试。
2. **异步状态**：命令暴露 loading / success / error，查询在无结果时额外暴露 empty；错误说明操作、对象与恢复建议，不给无 empty 语义的命令伪造 empty 状态。
3. **可访问性**：US-306 阶段 C、US-307、US-308 的 UI 键盘可达、焦点可见、状态与错误可被屏幕阅读器读出，达到 WCAG 2.1 AA；US-305 与 US-306 阶段 A/B 不适用 UI a11y。
4. **不复活旧导出**：`stagedChange()`、`unstageChange()`、`commit()`、`stagedCount`、`WorkspaceCacheEntry.staged` 在可复核的 `v0.0.24` 公开表面中已不存在；新导出不得与它们同名同签名，也不得使用 `Workspace` 前缀（见上表）。
5. **加密不降级**：支持后端叠加字段加密时，commit、working-tree、restore session 中的加密字段仍以
   versioned envelope 落盘；错误、摘要和 benchmark 报告不得带明文。历史保留风险提示不能代替 at-rest 加密。
6. **损坏分支 fail-closed**：[US-305 的 FR-022 / FR-051](../stories/collaboration/US-305-commit-graph-head.md)
   建立 commit 图校验与 `corrupted_read_only` / `commit_graph_corrupted`，但**守卫必须落在每个入口上**：
   US-306 阶段 B 的 `commit()`、US-307 的 `restore()` / `restoreState()`、US-308 的 switch-to
   MUST 复用 US-305 提供的**同一份**守卫（不得各写一份可达性判定），命中可达损坏时以 `commit_graph_corrupted`
   拒绝、保留原 ref、不删记录。不依赖重放的当前投影读取、诊断导出与「切离」目标分支不受影响；
   孤立损坏只隔离记录，不影响任何入口。

## 依赖顺序

下面是**发布顺序**。只有第 2 步是 US-305 的**开工**前置；第 1 步是**发布**前置，由 owner 手动控制时点，
开工不必等它（逐条说明见各步）。

1. `v0.0.28`（系统 schema 7，发布提交 `23d8a098`）把 3 → 7 当 `kind=normal` 发了出去，已按迁移发布追认；
   `v0.0.26`（`852f3b20`）是 3 → 7 那一段的桥接锚点，历史 `v0.0.25` 只保留审计意义。这些 tag 与提交只在改名前的旧仓库 aiao-io/rxdb。
   之后的迁移发布已经完成：`v0.0.29` 按 7 → 9 的 `kind=migration` 发布、桥接 `v0.0.28`（8 没有单独发布）；
   `v0.0.30` 改名首发为 9 → 10、桥接 `v0.0.29`。[migration-release.json](../migration-release.json) 现为 0.0.31 的普通发布声明，
   当前发布基线见 [release-plan](../release-plan.md)。

   **这一步是排在 US-305 的「迁移发布」之前的独立发布事项，不是 US-305 的交付物**（见
   [release-plan](../release-plan.md) 的执行顺序）。理由是发布门禁本身：bridge 版本**不得抬升系统版本常量**，
   而 US-305 的范围含「已有数据库的一次性初始化」，必然是 `kind=migration`；把 bridge 塞进 US-305
   会让 migration 依赖一个尚不存在的 bridge tag，形成自我死锁。桥接锚点必须落在一棵**不动
   `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION` 的树**上并先行打 tag：锚点是 #55 之前的
   `de70a1a9`，版本 `0.0.26`，见 [release-plan 桥接锚点定案](../release-plan.md#桥接锚点定案)。

   US-305 在此只承接**门禁侧**（FR-030 + AC US2-14）：读取 manifest、校验 `bridge.tag` 是候选发布提交的
   真实祖先 tag、不满足时以门禁失败挡住迁移发布。manifest 的回填只能发生在真实 tag 产生之后。

   **桥接发布由 owner 手动发起、手动决定时点**：不进 CI、不由任何自动化触发，也**不是 US-305 的开工前置**。
   它挡的是 US-305 的**迁移发布**——`bridge.tag` 为 `null` 时，`kind=migration` 的门禁必然红——
   但不挡 US-305 的开工与合入：代码先写、测试先绿都允许，`migration-release.json` 的 `bridge.*`
   在迁移发布当下才回填，在此之前任何 `kind=migration` 的发布尝试都会被门禁拦下。
   唯一的硬约束是**不得把某个具体 tag 名或版本号写死进实现**：FR-030 读的是 manifest，
   只依赖「manifest 里写了什么」，不依赖「tag 此刻存不存在」

2. 规格与契约按「非目标」核对：无暂存区、无 `Index*` 前缀、无 `index_dependency_cycle`，受信调用点登记表与代码
   实际调用点一致。spec-kit 产物归档在 `git show f9528e8f:specs/001-working-tree-commits/`；仍有测试逐字比对的
   写入口语义矩阵、受信调用点登记表与 reference 的冻结规则已并入本 Epic，以本 Epic 为准（见「代码注释里的规格引用」）
3. [US-305](../stories/collaboration/US-305-commit-graph-head.md) 建立 commit 图、branch ref、`headRevision` CAS、存储布局与每分支基线迁移，
   并一并建立 `WorkingTreeActivationState`（见「状态归属」）
4. [US-306 阶段 A](../stories/collaboration/US-306-working-tree-commits.md) 完成全部写入口的持久工作树捕获。
   它只用 US-305 提供的 activation state 做**写路径 token 校验**，不实现 switch 语义；凡需要真正切换分支才能观察的
   断言一律留给 US-308，阶段 A 用持久层重放断言等价覆盖
5. [US-306 阶段 B](../stories/collaboration/US-306-working-tree-commits.md) 在其上实现 revision CAS 与 status/diff/commit
   ——**没有暂存区，也没有随之而来的关系依赖闭包**，见「非目标」的对应裁决
6. [US-306 阶段 C](../stories/collaboration/US-306-working-tree-commits.md) 依赖 US-306 阶段 B，交付
   `useWorkingTree()` 的三端契约、扩展点协议与 `bench-working-tree` target 本身
7. [US-307](../stories/collaboration/US-307-restore-session.md) 与 [US-308](../stories/collaboration/US-308-branch-isolation-conflict.md)
   依赖 US-306 阶段 B，两者之间互相独立可并行。但它们**不能整体与 US-306 阶段 C 并行**：US-307 的 `restore` / `restoreState`、
   US-308 的分支切换与冲突提示都按 US-306 阶段 C 冻结的扩展点协议追加键；US-307 的 FR-026b 还要向 US-306 阶段 C 拥有的
   bench target 追加 restore 采样场景（**benchmark 追加只涉及 US-307，US-308 没有 benchmark 交付项**）。
   因此二者的**核心持久层语义可与 US-306 阶段 C 并行开工，三框架入口必须排在 US-306 阶段 C 之后；
   US-307 的 benchmark 追加同样排在其后**

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-305 提交图与 HEAD 持久化](../stories/collaboration/US-305-commit-graph-head.md) (High)
- [US-306 工作树与提交操作](../stories/collaboration/US-306-working-tree-commits.md) (High) — 单文件三阶段：
  - 阶段 A 工作树写入捕获与持久化
  - 阶段 B 提交状态机（status / diff / commit / discard，无暂存区）
  - 阶段 C 三框架工作树交互面与性能门禁
- [US-307 历史恢复会话](../stories/collaboration/US-307-restore-session.md) (Medium)
- [US-308 分支隔离与跨 realm 冲突检测](../stories/collaboration/US-308-branch-isolation-conflict.md) (Medium)
- [US-311 不写变更日志的实体与插件系统表退出草稿缓存与版本化域](../stories/collaboration/US-311-unlogged-entities-scope.md) (High)
- [US-312 不切换分支就对比两条分支、预览一次合并（含覆盖标注）](../stories/collaboration/US-312-branch-compare-merge-preview.md) (High) — 多检出位阶段 2
- [US-313 只读检出位：不切换分支就打开另一条分支或一个可达提交的完整数据](../stories/collaboration/US-313-read-only-checkout.md) (Medium) — 多检出位阶段 3
- [US-314 可写检出位与从提交建分支：对齐 GitHub Desktop 3.6 的 worktree](../stories/collaboration/US-314-writable-worktrees.md) (Medium) — 多检出位阶段 5
- [US-315 撤销子分支已继承的变更之后，切回父分支写错数据](../stories/collaboration/US-315-undo-inherited-change-switch-corruption.md) (High) — 撤销 / 重做停在子分支分叉点（修法 A）
- [US-222 删分支之后按活查询列分支的地方不刷新：`log: false` 的实体删行派不出本地事件](../stories/adapter/US-222-unlogged-entity-delete-live-query.md) (Medium) — 关掉变更日志的实体删行之后直接派删除事件（修法 A）
- [US-323 切换分支进行中发起的写入不静默丢失、不串到别的分支](../stories/collaboration/US-323-switch-branch-writes-never-lost.md) (High) — 增量在切换事务里核对、对不上按新增量重来；切换后的回填避让未保存修改。Admin ADMIN-US-226 缺口 1 阻塞的一半
- [US-332 拉取不再切到主干镜像：远端提交导入到非激活分支，拉取全程不切换](../stories/collaboration/US-332-import-into-inactive-branch-or-branch-write-guard.md) (High) — 缺口 1 不阻塞的一半：导入到非激活分支
- [US-333 写入前置条件：普通写入口带预期分支与记录基线，落库的同一事务里核对](../stories/collaboration/US-333-write-preconditions-expected-branch-record-baseline.md) (High) — Admin ADMIN-US-226 缺口 24，ADMIN-US-250 的发布前置；表单一侧的冲突呈现是 US-547（归 epic-010），与 US-332 互不替代
- [US-324 超限拆分：工作树的净变更超过单个提交的上限时，整棵工作树按序拆成几个提交](../stories/collaboration/US-324-oversized-working-tree-split-commits.md) (Medium)
- [US-325 多标签页共用主检出位的浏览器级证据：sqlite-wasm 主线程 + IndexedDB 上一方切分支、另一方持续保存](../stories/collaboration/US-325-multi-tab-main-checkout-browser-evidence.md) (High) — 前置 US-323、US-241
- [US-241 sqlite-wasm 主线程 + IndexedDB 上同一个库的多条连接争写锁时等待或串行，不以 database is locked 失败](../stories/adapter/US-241-sqlite-wasm-cross-connection-write-wait.md) (Medium) — US-314 的存储组合缺口
- [US-249 sqlite-wasm 主线程 + IndexedDB 的锁等待超时之后，迟到的锁当场放掉，没拿到访问锁按忙处理](../stories/adapter/US-249-idb-lock-late-grant.md) (High) — US-241 之后的锁超时缺陷
- [US-326 启用提交能力的库与全文搜索、派生索引插件的组合验收](../stories/collaboration/US-326-working-tree-search-index-acceptance.md) (Low) — 立项池；Admin 已在用这个组合，平台套件未建
- [US-330 工作树变更流与全部分支的汇总](../stories/collaboration/US-330-working-tree-change-stream-branch-summary.md) (High)
- [US-106 三端绑定包装分支命令：建分支、删分支、对比分支与分支列表](../stories/framework/US-106-tri-framework-branch-hooks.md) (High)
- [US-348 提交、恢复与切换分支不再每次重查整段历史](../stories/collaboration/US-348-commit-graph-verified-watermark.md) (Medium) — 要先改 US-305 的 FR-051 与发布门禁 12
- [US-253 PGlite 与 SQLite 的分支、合并与撤销共用一套用例](../stories/adapter/US-253-shared-branch-switch-suite.md) (Medium)
- [US-608 补齐工作树与提交历史的发布门禁证据](../stories/tooling/US-608-commit-release-gates-evidence.md) (Medium)

## 撤回的故事

owner 2026-12-21 决定撤回两条并归档，编号不再复用，正文保留在 `requirements/archive/`：

- [US-327 启用提交能力的库的备份与恢复组合验收](../archive/collaboration/US-327-working-tree-backup-restore-acceptance.md)：唯一的使用方 ADMIN-US-268 已收窄为导出与云端重建、不做文件恢复。重新立项的条件：出现要备份版本库的使用方。
- [US-331 检出位认领状态的公开查询](../archive/collaboration/US-331-checkout-claim-state-query.md)：唯一的使用方 ADMIN-US-260 已撤回（Admin D-38）。重新立项的条件：有应用要列出工作树并标明「已在别的标签页打开」，且该场景通过本 Epic 的准入评审。

重新立项时新开编号，不把归档文件移回 `stories/`。

## 性能预算的口径

裸墙钟数字（如「status/diff/commit 用户可见响应 100 ms 内、恢复最近 commit 1 s 内，覆盖 10,000 条实体 / 100 个 commit」）**不可验收**：不指定设备与存储后端（OPFS / IDB / wa-sqlite / PGlite 的差距是数量级）、不定义"用户可见响应"是 promise resolve 还是首次绘制、不给统计口径（p50 / p95 / max），在 CI 机器上做绝对墙钟断言必然抖动。

仓库已有 `WARMUP = 5`、定量采样、p50/p95 和 JSON 报告的组织方式，可以复用报告结构；但
`non-encrypted-hot-path.bench.ts` 的 2% 是同一进程内 plain / encryption 对照，`encryption.bench.ts` 只归档报告，
都不能直接证明跨提交的 working-tree 性能可接受。本 Epic 采用双门禁：

- 新增 `pnpm nx run benchmarks:bench-working-tree`，输出格式与 `benchmarks/reports/` 一致
- 固定基准环境为 Node + PGlite memory；API promise resolve 定义为操作完成，不把 React/Angular/Vue 首次绘制混入核心 benchmark
- 固定 `WARMUP = 5`、`SAMPLES = 50`。每个 sample 前在计时外恢复同一 fixture：10,000 条实体、100 个 commit，
  每个 commit 100 个完整变更单元；当前工作树 100 个未提交单元
- status 测完整摘要，diff 测无 scope 的完整 `HEAD ↔ working tree`，commit 测把这 100 个单元一次提交；
  restore 测 clean HEAD 恢复含 100 个变更单元的 `HEAD~1`。fixture 内容与 hash 必须写入 JSON，禁止只固定总行数
- benchmark JSON 必须记录 Node/PGlite 版本、OS、CPU 型号、逻辑核数、内存、runner ID 与并发度并计算
  `runnerProfileHash`；profile 不匹配 reference 时返回 `benchmark_environment_mismatch`，不得把它伪装成性能回归
- 普通 PR CI 只把归一化 ratio 作为硬门禁，绝对 p95 仅记录趋势；发布门禁必须在与 reference
  `runnerProfileHash` 相同的固定性能 runner 上执行，届时绝对预算才作为硬门禁：status / diff 不高于 100 ms，
  restore 不高于 1 s。**commit 不套用 status / diff 的 100 ms**——它要把 100 个单元整体落盘并清空工作树，
  与只读摘要的操作量级不同；它的绝对预算由首个绿色实现的 reference 中位数冻结，
  与相对门禁同批签入，不在此凭空指定

> **当前 reference 状态**：reference 按比值画像分份，已签入的画像以 `benchmarks/reports/working-tree-reference/` 为准
> （CI 托管 runner 的 AMD EPYC 7763 / 9V45 / 9V74、Intel Xeon 6973P-C / 6975P-C / Platinum 8370C / Platinum 8573C，与 Apple M1 Max），`ci / benchmarks` 在其上转绿。读项 status / diff 的比值是
> 「几毫秒 ÷ 几毫秒」，同画像十轮里就高出 median 近 +20%，容差因此按读写分档（读 130%、写 110%，依据见下文
> 「reference 的冻结与复冻」）。M1 那份按「已知带负载的基线复冻」冻结：旧基线冻结时 1 分钟负载 44，复冻起跑时 9.31，
> `frozenAbsolute.commit` 为 393.53 ms，理由与旧基线上的相对门禁结果记在该 JSON 的 `regeneratedBecause` 里。
> 执行留证见 `git show f9528e8f:specs/001-working-tree-commits/tasks.md` T132 / T134 / T135。

- 每项 control CRUD 使用相同实体数量和事务边界；相对门禁比较“被测操作 p95 / 同次 control CRUD p95”。
  首个绿色实现先归档 reference commit 的 10 次独立运行并冻结各项 median ratio，候选版本不得超过该 ratio × 该项容差（读项 status / diff 130%，写项 restore / commit 110%）；
  reference JSON 与阈值必须先于发布候选签入，不能在失败后重算基线
- 普通 PR CI 通过 `benchmarks:bench-working-tree-ci` 固定运行三个独立进程，每轮保留相同 fixture、5 次预热与 50 次采样；
  各项 ratio 取三轮中位数后应用原有容差，并归档三轮原始报告。fixture、runner 画像、采样口径或 reference 不一致时失败，不能混合总体
- 浏览器 OPFS / IDB 不承诺相同绝对数字，但三端 E2E 必须记录首次可见状态耗时，防止核心 promise 很快而 UI 长时间无反馈

具体归属：status / diff / commit 的预算在 US-306 阶段 C，restore 的预算在 US-307。

### reference 的冻结与复冻

reference 放在 `benchmarks/reports/working-tree-reference/`，每个比值画像一份；门禁在
[working-tree-gate.ts](../../benchmarks/node/working-tree/working-tree-gate.ts)，冻结脚本是
[freeze-working-tree-reference.ts](../../benchmarks/node/working-tree/freeze-working-tree-reference.ts)。

- **画像** = `${os} / ${cpuModel} / node ${主版本}`。不用 `runnerProfileHash` 分份：它含主机名，托管 runner 每个 job 都不同。
  「机器快一倍时分子分母一起快一倍」只在同一种 CPU 内成立，同一提交在不同 CPU 上读项与写项的 ratio 朝相反方向偏
  （见下表，CI run 36070569734），不是一个整体系数能校正的，所以 reference 不跨画像共用
- **没有同画像 reference** 时返回 `benchmark_environment_mismatch`：不借别的画像的 reference 凑合着判，也不降级为通过。
  一份 reference 都没有时（首次冻结之前）只产数字、以 0 退出。托管 runner 分到没冻结过的 CPU 型号时重跑该 job 一次；
  同一新型号反复出现，就按新画像为它补冻一份
- **`reference.runnerProfileHash` 必填**，不从当次运行的 `environment` 推断——推断出来的值永远与当次相等，
  绝对门禁的画像比对会恒真
- **容差表里没有的测点判失败**，不设默认值
- **`regeneratedBecause` 只有三类合法理由**，此外的重冻一律属于「失败后重算基线」，禁止：
  1. **测点集合变化**：测点增删后旧 reference 没有可比对的值
  2. **新画像**（`--new-profile`，不覆盖已有的那份）：10 次独立运行；画像此前没有 reference；所在提交**先在某个已冻结
     画像上通过相对门禁**并写进理由，新基线因此锚定在旧基线认可过的性能水平上，而不是「这台机器今天跑出来多少」；
     产物经人检查后签入（CI 的 `bench-freeze` workflow 只上传 artifact，不自动提交）
  3. **已知带负载的基线复冻**（`--regenerate`，覆盖同画像已有的那份）：被替换的 reference 在冻结当时就有可复验的负载
     证据（冻结记录里的 1 分钟负载、离群轮次），而不是「这次门禁红了」；同样 10 次独立运行、同一画像，理由里写明旧基线的
     负载证据与复冻起跑时的负载；所在提交在旧基线上**已经通过**相对门禁——复冻只校正基线里的噪声，不替一次失败的运行开脱

同一提交在三种 CPU 上的 ratio（CI run 36070569734）：

| CPU              | status | diff  | restore | commit |
| ---------------- | ------ | ----- | ------- | ------ |
| Apple M1 Max     | 2.101  | 2.118 | 12.95   | 15.54  |
| Intel Xeon 8573C | 1.960  | 1.893 | 12.39   | 13.93  |
| AMD EPYC 7763    | 2.515  | 2.796 | 11.89   | 13.35  |

**容差按读写分档**：读项 p95 只有两三毫秒，写项十几到几百毫秒，同一画像内的噪声差出一截。b1337e76 的 `bench-freeze`
四个槽位各 10 次独立运行，各项 ratio 高出本槽 median 的最大幅度如下。读项按 110% 判，四组里有三组会在**没有任何代码
变化**时报红（每组 2–4 轮），CI run 36070569734 对 EPYC 7763 reference 的实测也是 status +14.7%、diff +11.8%；
写项最大 +7.7%，110% 留得住。统一放宽会让写项的真实回归漏过去，统一收紧则让读项的 PR 门禁看运气。

| 画像                                               | status | diff   | restore | commit |
| -------------------------------------------------- | ------ | ------ | ------- | ------ |
| AMD EPYC 7763                                      | +19.3% | +16.5% | +2.6%   | +4.6%  |
| Intel Xeon 6973P-C                                 | +5.4%  | +19.7% | +7.4%   | +4.8%  |
| AMD EPYC 9V74（签入的槽位）                        | +9.9%  | +5.7%  | +7.6%   | +2.9%  |
| AMD EPYC 9V74 另一台主机（对签入槽位的 reference） | +5.8%  | +25.1% | +7.7%   | +4.5%  |

**commit 的绝对预算是对 [constitution](../../.specify/memory/constitution.md) IV「Database operation < 100 ms」的已批准例外**：它要在单个事务内落盘 100 个单元、CAS 推进 branch ref
并清空 100 个工作树条目，与单次实体读写不是一个量级，因此用冻结的 reference 中位数（不加余量）作硬数字，与相对门禁
同批签入。被否决的更简单方案有三个：让 commit 也进 100 ms，会逼实现把工作树清空改成异步，违反同事务清空（发布门禁 3
的「不出现半清空的工作树」）；缩小 fixture 让数字好看，是门禁自证其绿；只看相对门禁，会漏掉所有操作一起变慢的整体回归。
review 不接受冻结的中位数时，改这条例外或改设计，不得在失败后重算基线。

## 发布门禁

本节是 v1（US-305～US-308）的发布门禁。US-311 按自己的验收关闭，多检出位各阶段按[分期与解锁条件](#分期与解锁条件)关闭，都不加进本节。

1. [migration-release.json](../migration-release.json) 的 `bridge.tag` 指向一个满足
   `git merge-base --is-ancestor <bridge-tag> <release-commit>` 的真实 tag。**「不是 `v0.0.25`」不够**：
   `v0.0.24` 及更早的 tag 同样是祖先、同样含有系统迁移面的四个文件，能过完全部四条 tag 钩子
   （存在性 / 祖先性 / 路径探测 / 版本常量吻合），却早于本 Epic 的桥接改造——那是个空桥。
   因此门禁另加一条**专门针对空桥**的判据，外加一条覆盖另一个失败面的判据；两条各管各的，不互为冗余：
   - **挡空桥的只有这一条**：`bridge.version` 严格新于 `LAST_INELIGIBLE_BRIDGE_VERSION`（当前 `0.0.25`）。
     真实的新桥接 tag 必然大于它，这条下限只挡伪造、不挡正常发布
   - bridge tag 上的 `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION` 与候选发布提交上的取值
     必须与 `systemSchemaUpgrade` / `changeCodecUpgrade` 吻合：声明升级则 bridge 必须严格更旧，
     未声明升级则必须完全相等。它挡的是「悄悄抬了 schema 却把升级位写成 `false`」——那会让发布整体绕开
     `oldBundlePolicy` 分支。
     ⚠️ **它挡不住 `v0.0.24`**：实测 `v0.0.24` 与 `v0.0.25` 的常量都是 `{systemSchemaVersion: 3, changeCodecVersion: 1}`，
     都比 HEAD 的 `RX_SYSTEM_SCHEMA_VERSION`（10）更旧，所以在声明 `systemSchemaUpgrade: true` 的迁移发布里「严格更旧」对空桥恒真
     两条判据（以及四条 tag 钩子）**只在 `release.kind === "migration"` 分支内执行**；桥接发布自己
     （`kind=bridge`）走不到它们，别把它们当成桥接发布当下的防线；normal / bridge 的候选发布（`v<release.version>` 还没有 tag）另有一条：
     版本常量必须与上一个已发布 tag 完全相等，见 [release-plan 门禁 tag 钩子的状态](../release-plan.md#门禁-tag-钩子的状态)

   本条的真实 tag 验收（US-305 AC US2-14 的绿半边）由
   [release-plan「迁移发布的关闭条件」](../release-plan.md#迁移发布的关闭条件)承接，US-305 按代码 AC 关闭、不再承载它。
   `main` 自 #55 起系统 schema 已高于桥接树的 3（现值 10），`main` 上没有提交能同时满足祖先性、版本号与常量三条；
   因此桥接锚点取 `de70a1a9`，`v0.0.26` 打在其发布分支上并以真 merge 并回 `main`，见
   [桥接锚点定案](../release-plan.md#桥接锚点定案)。

2. US-305 / US-306（阶段 A / B / C 全部关闭）/ US-307 / US-308 全部 Done；US-306 的
   [交付阶段与边界表](../stories/collaboration/US-306-working-tree-commits.md#交付阶段与边界) 逐条有归属，跨故事的半边以收口故事的场景为准，
   US-306 阶段 C / US-307 / US-308 的三框架对称与 a11y 条件满足
3. 崩溃与刷新恢复 fixture 全绿：不出现半个 commit、半个事务或半清空的工作树
4. 上述 6 个 v1 后端的 `workingTreeCaptureConformanceSuite` 与 `workingTreeCommitConformanceSuite` 双双全绿
   （Tauri Rust host 不计入 v1 门禁，见「启用与存储边界」）
5. 跨 realm fixture 覆盖 switch 与旧实体 CRUD 竞争、启用/未启用 writer 混用、HEAD/working-tree CAS，
   并**必须包含一条「另一个 Tab 在 status 与 commit 之间 `save()`」的用例**，断言返回 `CommitConflict`
   而非静默提交——这是砍掉暂存区后新增的失败面，见「commit 取整棵工作树」
6. 支持字段加密的后端通过 commit/working-tree/restore 持久化 dump 明文哨兵零命中
7. `pnpm nx run benchmarks:bench-working-tree` 在普通 CI 通过冻结的归一化相对回归门禁，并在 profile 匹配的固定性能
   runner 上同时通过绝对 p95；环境不匹配不得产出绿色发布结论
8. 命名门禁分两层，**正向前缀只约束核心共享契约**：
   - `@aiao/rx` 的 [api-baseline](../api-baseline/rx.json) 新增导出（共享类型、选项、错误码）全部使用
     `Commit*` / `WorkingTree*` 前缀（`Index*` 已随暂存区一同裁掉，**不得新增该前缀的导出**）
   - `@aiao/rx-plugin-working-tree` 的 api-baseline 同样适用该正向前缀（它承载 `Commit*` / `WorkingTree*` 的主体导出）
   - 框架包（`rx-angular` / `rx-react` / `rx-vue`，以及 `rx-plugin-working-tree-{angular,react,vue}`）的 api-baseline 只适用**负向**规则：
     无 `Workspace*` 新导出、不复用既有 `SwitchBranchOptions`。框架侧运行时入口沿用仓库既有的 `use*` 约定
     （`useAiaoRx` / `useFind` / …），因此 `rx-plugin-working-tree-{angular,react,vue}` 里的 `useWorkingTree()` 合规——**不得**用正向前缀规则去拦它，
     那会拦下本 Epic 自己的核心交付物
   - 两层都适用横切约束 4（不复活旧导出）
9. 公开文档说明**这 6 项**：数据库级显式启用、工作树与草稿缓存的区别、恢复语义、历史保留敏感旧值的风险、
   加密边界、不改写历史的承诺；并**明示远端同步会产生 `origin=remote_sync` 的未提交变化**
   （承接 [US-306 US5-AC8](../stories/collaboration/US-306-working-tree-commits.md)）。
   **该交付项归 [US-306 阶段 C](../stories/collaboration/US-306-working-tree-commits.md)**，
   随 `useWorkingTree()` 的公开契约一并交付，不是无主的发布前补丁
10. 写入口 conformance 覆盖普通 CRUD、merge、undo/redo、full/filter pull/autoSync/repository sync/bulkSync、
    `cleanupExpired()` 过期删除、QueryCache 排除与 raw bypass 拒绝；任何业务表净变化都能由
    HEAD + WorkingTreeEntry 重放。意图标记登记表与代码实际调用点一致——存在未登记的
    `adapter.switchBranch` / **本地重载 `mergeChanges` 的任意调用点**（`adapter.` 与 `executor.` 两种接收者，
    `disableTriggers` 真假**都算**）/ `upsertMany` / `deleteByIds` 调用点即门禁失败。
    `disableTriggers` 在登记表里是**分类依据**，不是扫描的筛选条件：18 行登记里有 6 行是 trigger 开启的
    `mergeChanges(…, false)`（`merge_branch` 的两个策略分支、`restore_entity`、discard / restore 的回写与远端提交导入），按 `disableTriggers` 过滤
    会让门禁漏验这 6 行。后两个方法的登记项以**目标实体的 `sync.type`** 为准：
    QueryCache 实体登记为放行，版本化实体登记为拒绝；漂移扫描 MUST 能报出「调用 `upsertMany`
    但目标实体不是 QueryCache」的新增调用点
11. active 分支基数、metadata-only 远端分支首次物化和完整 restore 路径预检 fixture 全绿
12. 损坏隔离 fixture 全绿（见横切约束 6）：孤立损坏可单独隔离且其他分支照常可用；HEAD 或可达祖先损坏时
    该分支进入 `corrupted_read_only`，`commit()` / `restore()` / switch-to **三条入口各自**返回
    `commit_graph_corrupted` 且不改指针、不删记录，禁止静默回退到空库或内存模式

### 门禁现状

以代码快照 `892c8a67` 与 CI 运行 51514695151（提交 `1c865503`）、51376704295（`main` 的 `595bb8c7`）、51532508524（提交 `326469b6`，只取其中六后端套件与基准的任务）为准；
门禁 3、5、12 另以运行 51668181862（提交 `61f1de7e`）为准。
「满足」的条目在发布提交上仍要有一次全绿。有一条不满足，本 Epic 就不关闭。

| 门禁 | 结论     | 已有证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 还缺什么                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | 部分满足 | 两条判据、上一 tag 比对与 CI 接线都在，用例逐条通过；0.0.29 对真实 `v0.0.28` 走通迁移门禁（改名前仓库的运行 49292828620）。清单为 `normal` 时 `bridge.tag` 为 null 是规则本身                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | [迁移发布的关闭条件](../release-plan.md#迁移发布的关闭条件)里旧 bundle 策略、真实旧库升级两行没有验收记录；0.0.30 的 9→10 没有单独的验收记录                                                                                                                                                                                                                                                                           |
| 2    | 部分满足 | 四个故事都是 Done，边界表逐条有归属，三端 API 对称、双标签页用例通过；US-308 US1-AC12 的往返半边（拉取 → 刷新 → 切走 → 切回，条目、来源、修订号与业务行不变）见 [branch-materialization-sync.spec.ts](../../packages/rx-adapter-sqlite-wasm/src/__tests__/branch-materialization-sync.spec.ts)；US1-AC5 的 A → B → A → B 在六后端共用的[分支套件](../../packages/rx-plugin-working-tree/src/working-tree/testing/branches.suite.ts)；US-305 US2-AC6 草稿隔离见 [workspace.browser.spec.ts](../../packages/rx-plugin-workspace/src/__tests__/workspace.browser.spec.ts)；纯键盘恢复与放弃、冲突、分支过期和会话分叉的播报，用例在三份 `working-tree.a11y.spec.ts` | **已写明的限制，与 US-308 US1-AC12 的关系待用户决定**：`main` 拉取之后切到另一条分支，拉来的改动留在业务表里，而那边的工作树是干净的（同一文件里用 `it.fails` 标住），见[拉来的内容切分支后带过去](#拉来的内容切分支后带过去)；真人听读屏（待人工）；分支行的右键菜单（复制分支名、在新工作树检出、删除分支）在 macOS 上用键盘打不开，其中删除分支和复制分支名没有别的键盘入口，Angular 工作树行右键里的复制名称也一样 |
| 3    | 满足     | 六个后端都有回滚用例，半个 commit、半个事务、半清空的工作树都不出现；刷新后未提交修改与历史仍在；真的关页、恢复后刷新见[补的用例](#补的用例)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 无                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 4    | 满足     | 六个后端的两个套件在两个提交上都全过、没有跳过（capture 45 条、commit 93 条）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 无                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5    | 满足     | 点名的用例在 `commit.suite.ts`，返回 `CommitConflict` 且零落地；双页面切换竞争在 Web Locks 协调下 200 次切换、200 次保存无写错；两条真实连接见[补的用例](#补的用例)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | 无；`enable()` 返回到另一连接装上钩子之间的写入不会被捕获，是已知窗口                                                                                                                                                                                                                                                                                                                                                  |
| 6    | 不满足   | 单元测试与「加密列出现明文就拒绝提交」的运行时断言。没有发现泄漏                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 在真实加密后端上导出 commit、working-tree、restore 三处的系统表并扫描明文哨兵；`scanForPlaintext()` 目前没有工作树用例调用，`commit-encryption.spec.ts` 与 `entry-encryption.spec.ts` 文件头写的「由它做」与代码不符                                                                                                                                                                                                   |
| 7    | 不满足   | 相对回归在普通 CI 通过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 绝对 p95 从没有评估过：CI 固定带 `--no-gate`，没有任何入口传 `--release`，没有指定固定性能机，`evaluateAbsoluteGate` 没有单测                                                                                                                                                                                                                                                                                          |
| 8    | 不满足   | 框架包负向规则、不复活旧导出、没有 `Index*` 都成立，`audit:api-surface` 每轮 CI 都跑                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 插件包主入口 237 个导出里 136 个没有 `Commit*` / `WorkingTree*` 前缀，门禁脚本也明确不管插件包；核心的 `TrustedWriteIntent`、`TRUSTED_CALLSITE_REGISTRY`、`declareTrustedWrite`、`installWorkingTreeCapture` 等既无前缀也没登记例外。条文与现状二选一，待 owner 定，见[路线图](../roadmap.md#epic-006-发布门禁还缺的证据)                                                                                              |
| 9    | 满足     | 中文六项与 `origin=remote_sync` 齐全；英文工作树指南与中文对齐，写明恢复与放弃会改写业务表、`target.entities` 的现行含义与全部拒绝原因；33 篇迁移页都有英文版                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 无                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 10   | 部分满足 | 登记表 18 行与代码一致，漂移扫描与六后端套件通过；启用工作树后经公开入口调 `pull()`（含 `repositoryFilter`）、`pullRepository()`、`sync()`、`syncRepository()`、`bulkSync()`、`cleanupExpired()`，条目、来源、计数与重放都对得上，见 [working-tree-sync-entries.spec.ts](../../packages/rx-adapter-pglite/src/__tests__/working-tree-sync-entries.spec.ts)（PGlite）；从已提交的分支分出来、第一次在上面拉取的那几条另在 [branch-materialization-sync.spec.ts](../../packages/rx-adapter-sqlite-wasm/src/__tests__/branch-materialization-sync.spec.ts)（sqlite-wasm）上跑。代码里没有 autoSync 入口：远端实时事件只累计待拉数，不写业务表，用例钉住这一点       | 拉取之后切走，业务表与 HEAD 加条目对不上，是已写明的限制，待用户决定，见门禁 2；**已知缺陷**：按分区同步的仓库，新分支第一次拉取仍从快照开始，读代码看会把已有的行记成 `insert`，没有实测                                                                                                                                                                                                                              |
| 11   | 满足     | 分支基数、首次物化、恢复预检的用例在两个提交上都通过                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 无                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 12   | 满足     | 三条入口都有用例，HEAD 损坏在六个后端都拒绝，不改指针、不删记录；孤立损坏能单独隔离；`restore()` 遇到祖先损坏见[补的用例](#补的用例)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | 无                                                                                                                                                                                                                                                                                                                                                                                                                     |

#### 补的用例

门禁 3、5、12 补的用例，在 CI 运行 51668181862 上全部通过：六个后端的 `worktree-conformance.spec.ts` 各 72 条，
`working-tree-closing-page.spec.ts` 与 `working-tree-cross-connection.spec.ts` 各 5 条，没有跳过。

- **`restore()` 遇到祖先损坏（门禁 12）**：[worktree.suite.ts](../../packages/rx-plugin-working-tree/src/working-tree/testing/worktree.suite.ts)
  「restore()：目标健康、更早的祖先损坏时拒绝——不建会话、不改数据，分支落成 corrupted_read_only」，六个后端都跑这个套件。
- **commit 途中关页再重开（门禁 3）**：[working-tree-closing-page.spec.ts](../../packages/rx-adapter-wa-sqlite/src/__tests__/working-tree-closing-page.spec.ts)
  在真的浏览器页面里提交，停住后关掉页面，再从另一个页面打开同一个 IndexedDB 库。`change-sets-written`（历史已写进事务、工作树没清）与
  `pages-stored`（整笔事务的页已落盘、只差生效）两处关页，HEAD、历史、草稿与业务表都是提交之前的，能再提交；
  `returned`（提交返回、页面读到 clean 之后）关页，新提交整个在、草稿整个清了。
  「commit() 返回时，它的 IndexedDB 写事务都已完成：返回之后立刻关页也不会丢」守住连接的 `synchronous = FULL`：改成 `OFF` 或 `NORMAL` 就失败。
  只在 wa-sqlite 上验；其余五个后端的崩溃仍用抛异常模拟。
- **恢复后刷新（门禁 3，US-307 US1-AC3）**：同一个文件「重开后仍是「恢复后未提交」：HEAD 与历史不动，业务表是目标的数据；接着能提交，再重开也一致」。
- **两条连接的提交冲突（门禁 5）**：[working-tree-cross-connection.spec.ts](../../packages/rx-adapter-wa-sqlite/src/__tests__/working-tree-cross-connection.spec.ts)
  「另一条连接在 status() 与 commit() 之间写入」下的两条：B 只保存、B 保存并提交，A 都收到 `CommitConflict`、什么都没落库，重读后能再提交。
  两条连接是同一个页面里的两个实例，各开各的 SQLite 连接，不是两个页面。

#### 拉来的内容切分支后带过去

切换只按变更日志算增量，拉取落下的行不进日志，所以切走时不撤掉，另一条分支的业务表里也有它们，那边的工作树却是干净的。
[工作树文档](../../website/docs/plugins/rx-plugin-working-tree/README.md)从 `0.0.30` 起就写明「不进变更日志的写会被带上」，
没启用工作树的项目也一样。**改不改由用户定**，定之前不动代码。下面的修法只读过代码，没有试写。

- **倾向的修法**：拉取落库的同一个事务里，把应用的内容也记进变更日志，带上远端 id、算已推送。切换照现有的折叠就能撤掉、再放回来，
  没启用工作树的项目一起修好。
- **要不要改表结构**：不要，也不动 schema 版本与持久化标识；变的是变更日志里会有哪些行。
- **影响面**：变更日志变大；撤销栈、待推数、过期清理、合并与分支对比要逐处确认不把这些行当成本地改动；
  从历史变更或历史提交建的分支，接过来的拉取进度要改成分叉点那一刻的（现在接的是父分支此刻的进度，见 `fork-watermark.ts`）；
  上面那段文档与 [epic-012](epic-012-p2p-lan-collaboration.md) 的「拉到他人的变更时不写本地变更日志」要改。
- **旧库**：升级前已经拉下来的内容没有记录，分不清是哪条分支拉的，只能照旧带着。
- **没选的修法**：只在启用工作树时按「提交加未提交条目」算两条分支的差。不动变更日志，但没启用的项目修不到，切换也会变慢。

## 与既有 Epic 的边界

| 相邻 Epic                                                  | 边界                                                                                                                                                                                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [epic-007 公开 API 门禁](./epic-007-public-api-gates.md)   | 发布门禁 8（核心包正向前缀、框架包负向规则）与横切约束 4（不复活旧导出）**只约束本 Epic 新增的导出**，是新功能自带的命名约束；**不扩大 epic-007 的门禁覆盖面范围**，也不改动其既有检查项与阈值。bridge 血统门禁的接缝另见下方说明 |
| [epic-004 未来功能](./epic-004-future-features.md)         | 本 Epic 只**消费** adapter 的事务与 trigger 能力并声明 v1 支持矩阵；host 本身的正确性、打包与 flake 收敛归 US-207 / US-210，矩阵变动按「启用与存储边界」的宿主能力判据重新裁决                                                    |
| [epic-008 生命周期与作用域](./epic-008-lifecycle-scope.md) | 已由 epic-008 单方面声明；本 Epic 不引入新的 scope 原语，工作树状态的持有与释放沿用其结论                                                                                                                                         |

### bridge 血统门禁的接缝（发布门禁 1）

同一道门禁的「逻辑实现」与「CI 接线」分属两个 Epic，边界按**交付物**而不只按覆盖面划。**两侧都已落地**，
本节保留是为了钉死 US-305 在这道门禁上的剩余范围——不是重写，是复验：

- **门禁逻辑归 US-305**（FR-030 / AC US2-14），但它**已经存在**：
  [check-migration-release-gate.mjs](../../scripts/check-migration-release-gate.mjs) 已实现
  `bridgeTagExists` / `bridgeTagIsInHistory`（tag 的整棵树出现在发布提交的历史里） / `bridgeTagSupportsProtocol`、锚点版本下限与 `bridgeTagVersionConstants`（从 tag 上读真实的
  `RX_SYSTEM_SCHEMA_VERSION` / `RX_CHANGE_CODEC_VERSION` 并与升级位比对），并有对应单测。
  **US-305 MUST NOT 重写这个脚本**；它在本门禁上的交付物是「manifest 从 `kind=bridge` 翻成 `kind=migration`
  之后，这些判据真实生效」的复验与 fixture
- **钩子接进 PR CI 归 epic-007，同样已落地**：[epic-007 的该项目标](./epic-007-public-api-gates.md)已勾选，
  未单开故事，落点是 `ci-template.yml` 的 `setup` job（不带 `--release-tag`，配 `fetch-tags: true`
  并按 `GITHUB_REF_TYPE` 解析 tag）。它今天在 `kind=normal` 下是绿的（`v0.0.28` 已有 tag）——**它守的是发版 PR**：清单写 normal / bridge 却改了版本常量会被拦下，
  清单变成 `migration` 时 bridge 判据生效
- **仍然成立的那条约束**：两边都不得在对方未落地的假设上开工。两边都已落地；`bridge.*` 的 manifest 回填
  发生在迁移发布当下（「依赖顺序」第 1 步）

## 代码注释里的规格引用

代码与测试注释里不带路径的 `spec.md` FR / SC 编号、`data-model.md §x`、`research.md Rx`、`threat-model.md §x`、
`quickstart.md §x`，以及 `core-api.md` / `adapter-contract.md` / `conformance-suites.md` / `tri-framework-api.md` 的 `§x`，
都指 spec-kit 阶段的设计记录，归档在 `git show f9528e8f:specs/001-working-tree-commits/<文件>`（四份契约在 `contracts/` 下）；
任务编号 T0xx / T1xx 指同一提交里的 `tasks.md`，benchmark 代码里的「契约 §N」指 `contracts/benchmark-report.md`。
仍然生效的三块——「写入口语义矩阵」「受信调用点登记表」与「reference 的冻结与复冻」——以本 Epic 为准。

## 多检出位（v1 之后）

本节描述已交付的对比、预览、只读快照与可写检出位。各故事按自己的 AC 关闭；v1 的真实迁移发布与性能门禁仍以
[发布门禁](#发布门禁)和 [release-plan](../release-plan.md) 为准，不能用故事 Done 代替发布验收。

### 当前能力与存储模型

1. **主检出位唯一激活，可写检出位独立持有分支。** [`AiaoRxBranch`](../../packages/rx/src/system/branch.ts) 的
   `activeKey` 区分主检出位哨兵与影子表集持有键。主检出位保留恰好一个 `activated` 分支；一条分支至多被一个可写检出位持有。
   [`WorktreeTableSet`](../../packages/rx/src/system/worktree-table-set.ts) 的 `heldBranchWhere` 让实例读取自己挂载表集的分支。
2. **可写检出位使用同库独立业务表集。** SQLite/PGlite 的表名解析器接收必填表集，事务、触发器重建、写捕获与活查询按表集/分支隔离。
   系统表、QueryCache 与 `log: false` 实体保持共享；它们不因挂载检出位获得独立版本副本。具体合同见
   [US-314](../stories/collaboration/US-314-writable-worktrees.md)。
3. **HEAD 与未提交工作树仍按分支保存。** 检出位切分支时改动留在原分支；普通 `createBranch()` 复制当前工作树，
   `createBranchFromCommit()` 则从可达提交的冻结分叉点创建空工作树，两者不混用。
4. **跨分支对比与合并预览无需切换。** [`VersionManager`](../../packages/rx-plugin-history/src/VersionManager.ts) 的
   `compareBranches()` 与 `previewMerge()` 提供差异和覆盖标注；`mergeBranch()` 写入本实例持有分支的工作树，
   不自动生成 commit，也不提供完整三方合并。CAS 冲突与内容覆盖是两个独立问题。
5. **只读检出位提供完整快照。** `workingTree.checkouts.open({ branchId } | { commitId })` 使用独立库和只读实例，
   `refresh()` 重建快照，`close()`/回收释放存储；不改变主实例的 active 分支或工作树。公开生命周期见
   [US-313](../stories/collaboration/US-313-read-only-checkout.md)。
6. **可写检出位可挂载、切分支、提交与合并。** `workingTree.checkouts` 的 `add()` / `mount()` / `mountMain()` /
   `release()` / `remove()` 管理实例与持有关系，三端 demo 提供相应入口；不是只有名字和分支 ID 的标签层。
7. **远端同步只在主检出位运行。** 可写检出位实例的同步写入口拒绝执行；其提交需要在分支回到主检出位或合并后进入同步。
   `pullBatchOnce()` 仍在主检出位产生 `origin=remote_sync` 未提交单元，“同步即变脏”的默认语义不变。
8. **实例、事件与缓存受检出位边界约束。** 挂载变化清理实体身份缓存并重跑活查询；本地及跨 Tab 实体事件按表集后缀过滤，历史事件按分支归属处理，
   具体隔离用例见 US-314。DevTools 仍只连接一个实例，不承诺同时检查所有快照或检出位。

复验方式：按上述公开符号、US-313/314 的实现文件与检出位一致性套件核对；本节不保留修复前的源码快照。

### 三类场景

#### 场景一：多个标签页 / 窗口各自检出

US-314 已提供独立可写检出位和三端操作面；主检出位、分支持有与同步边界按当前合同验收。
已交付底座不代表所有后台使用场景都有具名需求，也不豁免后续功能的价值门禁。

#### 场景二：不切换就预览或对比

US-312 提供分支对比与合并覆盖预览，US-313 提供完整只读数据快照。不覆盖 BOM ECN 的业务差异单位与维度，
领域合同由 [aiao-bom](https://github.com/aiao-io/aiao-bom) 的 US-515 定义。

#### 场景三：隔离的写入方

后台同步、批量导入或 AI agent 经审阅合并的产品闭环尚无具名使用方，移至
[长期愿景](../vision.md#阶段-3-多端协作与同步)。现有可写检出位已是可复用底座，是否需要新写入原语必须由真实场景证明；
该候选方向不属于本 Epic 当前目标或关闭条件，不因此新增故事或解锁开发。

### 共同前提：不切换也能读到另一条线

| 做法       | 当前用途                       | 边界                                                                       |
| ---------- | ------------------------------ | -------------------------------------------------------------------------- |
| 只读快照库 | US-313：完整只读查询与历史浏览 | 独立库、建立时刻快照，刷新重建；DevTools 不自动切到快照实例                |
| 库内影子表 | US-314：同库可写检出位         | 按表集路由、独立持有分支；系统表/QueryCache/无日志实体共享，影子实例不同步 |
| 查询时叠加 | 未采用                         | 排序、分页、关系、聚合与全文检索需要额外查询合同，不在当前承诺内           |

对比与覆盖预览直接读取分支增量，不要求创建完整快照或新增可写检出位。

### 设计指点

1. **检出位不是贴在分支上的名字。** 它有自己的 HEAD（一条分支，或只读时的一个提交）和自己的数据视图。
   只有「id + label + branchId」的一张表不构成检出位。
2. **一条分支至多被一个可写检出位检出**（git：`fatal: 'main' is already used by worktree at …`），只读检出位不受限。
   可写检出位的未提交改动就是它所检出分支的未提交改动：这条规则保证两者一一对应，不需要另一套按检出位存的工作树。
3. **主检出位就是业务表**，永远存在、不可删除。
4. **在检出位里切分支时，改动留在原分支。** 这是按分支持久化工作树的结果，与 git 的「带着改动切过去」不同，
   相当于 GitHub Desktop 的「Leave my changes on X」。要带过去，另做显式动作。
5. **新检出位从目标分支自己的状态起步**，不复制任何未提交改动。`createBranch()` 复制工作树的现行语义（FR-017）不变：
   那是建分支，不是建检出位。
6. **对比走独立 API，不给 `diff()` 加第二条轴**（当前 `diff()` 只比较 HEAD 与本分支工作树）。
7. **合并回主线之前要能发现覆盖。** 现行合并是单向覆盖。任何写入方合并进用户的线之前，
   至少要标出目标分支分叉以来被改过、会被盖掉的字段；完整的三方合并按需另立。
8. **生命周期显式登记**：每个检出位记归属（标签页会话 / 持久 / 后台任务）。标签页崩溃、任务中断留下的检出位要能回收，
   对应 git 的 `worktree prune`。
9. **检出位是本地概念**：不进同步范围，不跨设备。
10. **只读检出位不得进主实例的实体缓存，也不得派发 NEW 事件**，否则草稿缓存会把预览实体当成新草稿（见下节 workspace）。
11. **加密与权限照旧**：快照库里的加密字段按 envelope 原样复制、不先解密，与横切约束 5 同口径；系统实体权限不放宽。
12. **改「同步即变脏」要单独拍板。** git 的答案是 fetch 进远端跟踪分支、用户再 merge，但那样远端数据在合并前不会出现在业务表里，
    对本地优先应用是语义级变化。只能按实体或同步配置选用，默认行为不变。当前同步归属已经明确：只有主检出位参与同步。
    **多检出位下只有主检出位同步**（owner 2026-10-21 定）：拉取、推送照旧只作用于主检出位所在的分支，挂在可写检出位上的实例不跑同步；
    检出位上的提交等那条分支回到主检出位、或合并进主线之后才进同步。默认同步语义不变，以后要放开也不用迁移。
13. **三端对称**：检出位的绑定在 Angular / React / Vue 同时交付。

### 对 storage 与 workspace 插件的影响

两个插件都只有核心包、没有三端绑定，demo 直接调用；Vue demo 同时装了 history、storage、workspace 与工作树插件。

#### rx-plugin-storage：文件不进版本控制

**结论（owner 2026-10-14 确认）：storage 的文件现在不进版本控制**，归入[版本化域](#版本化域tracked--untracked)的第四类 untracked。
这一类的判据是实体声明的 `log: false`，`StorageFileMeta` 是目前唯一的实例，理由写在那一节的表里。内容寻址等触发条件出现再做，见本节末。

现状（读源码确认）：

- 文件元数据实体 [`StorageFileMeta`](../../packages/rx-plugin-storage/src/file-meta.entity.ts) 是业务实体（不在系统实体登记里），
  声明了 `log: false` 与 `SyncType.None`。文件内容放在 OPFS 的 `files/` 目录下，按可变路径存放，不按库名或分支划分；
  覆盖写原路径，删除连文件一起删。
- `log: false` 的表不建变更日志触发器（[`create_tables_sql.ts`](../../packages/rx-adapter-sqlite-core/src/table/create_tables_sql.ts)：
  `if (metadata.log !== false) {`），写捕获的挂载点 1 又只从变更日志取增量，所以文件的增删改从不进工作树。
  [US-311](../stories/collaboration/US-311-unlogged-entities-scope.md) 让版本化域按同一个判据把它归为 untracked，
  事务写、批量写、raw 写三条入口口径一致。
- 它与版本化实体可以同事务写入：混用守卫只拦 QueryCache 与其余实体的混用（版本化域第一条不变量），
  `log: false` 的实体与版本化实体同走本地事务。
- 仓库里没有业务实体引用 storage 的文件：grep `StorageFileMeta` / `fileId` / `opfsPath` 只命中 demo 的文件管理页与远端资源缓存页
  （`storage.fetch(path, { url })`）。storage 的 README 与文档站写明文件不随分支、提交、恢复变化，需要随版本回溯的附件由应用层
  按不可变方式使用：新内容写新路径，不覆盖、不删除，业务行只存路径。

多检出位下的后果：

- 只读检出位里，文件元数据（`StorageFileMeta`）是打开那一刻的（`refresh()` 才更新），按路径读到的文件内容是读取时的当前字节——
  文件不进快照；界面标明「不随版本」；
- 按检出位分表（场景一）时，storage 元数据表保持全库共享、不进副本，否则别的检出位的文件会成为看不见的孤儿；
- 隔离写入方导入的文件直接进共享命名空间，不随那条线丢弃，审阅界面要单列出来。

**转为内容寻址的触发条件**：出现第一个引用 storage 文件、并要求恢复、切分支、预览时文件保持一致的业务实体（例如 BOM 物料修订挂图纸）。
届时按 Git LFS 的思路做：文件内容按哈希不可变存储，跨分支、跨检出位共享去重；新增一张记变更日志的引用表
（fileId → 哈希、文件名、类型、大小），让文件随工作树、提交、合并走；回收用标记清除，根集是可达提交、工作树条目、恢复会话、
物化暂存、草稿缓存与上传中的文件，带宽限期与跨标签页锁；配额按哈希全局只计一次；存量文件补一次哈希迁移。
`removeBranch()` 不删提交、历史不改写，所以只有仅被已删分支引用的内容才可能回收。

**不能只把 `log: false` 改成 `true`**：那样只有元数据进版本控制，恢复与切分支会把元数据带回旧状态，
内容却是按路径覆盖后的最新字节或已删除，比不版本化更糟。

#### rx-plugin-workspace：受影响，改动小

现状（读源码确认）：

- 草稿存在 IndexedDB（库名即 `dbName`，对象仓库 `workspace`），经 BroadcastChannel 同步到所有标签页；键是 `namespace:entity:id`，不带分支。
- 草稿不感知分支：切分支后草稿还在，保存时落进**保存那一刻**的 active 分支。
- 草稿缓存不收两类实体：系统表（每次判定读活登记），与关闭变更日志的实体——后者保存时不派发 CREATE，
  草稿等不到收尾。这与多检出位无关，由 [US-311](../stories/collaboration/US-311-unlogged-entities-scope.md) 交付，
  症状与 demo 实测见该故事。

多检出位下的当前合同：

- 主检出位保留原草稿键，可写检出位按表集后缀隔离；广播与列表按检出位过滤，保存核对表集，
  失配报 `WorktreeTableSetMismatchError`（US-314）。
- 只读快照实例不共用主实例的实体身份缓存，不派发会形成新草稿的 NEW 事件（US-313）。
- 草稿引用文件时仍受 storage 的非版本化边界约束；尚未立项的后台任务不在这里预设第二套草稿方案。

### 分期与解锁条件

下表保留既有阶段编号以供引用；候选阶段 4 不计入本 Epic，后续立项见长期愿景。故事交付不代替上文真实发布门禁。

| 阶段 | 交付                                                                                                                                                                                             | 覆盖                     | 解锁条件                                           | 明确不承诺               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | -------------------------------------------------- | ------------------------ |
| 1    | 草稿缓存不收系统表与关闭变更日志的实体；版本化域把 `log: false` 的实体归为第四类 untracked；storage 文档写明文件不随版本（[US-311](../stories/collaboration/US-311-unlogged-entities-scope.md)） | 前置                     | 无，今天就是缺口                                   | 不做检出位；不做内容寻址 |
| 2    | 只读的对比与合并预览 API（含覆盖标注）（[US-312](../stories/collaboration/US-312-branch-compare-merge-preview.md)）                                                                              | 场景二的对比部分         | 阶段 1                                             | 不提供完整视图           |
| 3    | 只读检出位：快照库 + 第二实例 + 生命周期与回收 + 三端绑定（[US-313](../stories/collaboration/US-313-read-only-checkout.md)）                                                                     | 场景二、场景一的只读部分 | 阶段 2                                             | 不可写；不实时           |
| 5    | 可写检出位与从提交建分支（[US-314](../stories/collaboration/US-314-writable-worktrees.md)）                                                                                                      | 场景一                   | A/B/C 按故事 AC 已交付；不据此解锁后台写入产品闭环 | 不改变默认同步语义       |

### Admin 场景的准入评审

Admin 的 [ADMIN-US-260](../../rx-admin-template/requirements/archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（同一用户用可写检出位并行编辑多个分支）原定按本 Epic 的准入条件发起评审；
Admin D-22 曾把它列为工作树的三项前置之一，另两项由 [ADMIN-US-226](../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V10 在浏览器里实测。
ADMIN-US-260 已撤回并归档（[Admin D-38](../../rx-admin-template/requirements/decisions.md#d-38撤回受阻的五条故事并归档)），D-22 不再适用，这次评审不再发起；下表保留撤回时各项的结论。

| 项                                      | 结论         | 依据                                                                                                                                                                                                    |
| --------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 准入评审                                | **不再发起** | 没有进行；ADMIN-US-260 撤回后不再为 Admin 发起（Admin D-38）                                                                                                                                            |
| sqlite-wasm 主线程 + IndexedDB 存储组合 | 场景复验通过 | V10 独立跑 6 次，两个页面各累计 120 轮且零次报锁。共用主检出位与超时回滚已通过 [US-241](../stories/adapter/US-241-sqlite-wasm-cross-connection-write-wait.md) 的验收。                                  |
| 可写检出位内导出并上传                  | 通过         | `exportCommits()` 导出的版本经 Admin 命令入口上传，服务端接受；可写检出位内导入（`not_main_checkout`）不做，[US-328](../archive/collaboration/US-328-import-commits-in-writable-checkout.md) 已撤回归档 |

Admin 不提供工作树，不出现任何工作树界面，分支管理（ADMIN-US-253、ADMIN-US-254）不受影响。US-241 已通过验收；可写检出位以后出现新的产品场景，按本 Epic 的准入条件另行评审。
本节的评审只针对 Admin 这一个场景，不改变上表「明确不承诺」一列与「三类场景」里场景三的结论。

非目标里「暂存区与任何形式的选择性提交」保持已裁决。Admin 的单个版本有上限（条数与请求体），超限时的出路只立
[US-324](../stories/collaboration/US-324-oversized-working-tree-split-commits.md)「超限拆分」：整棵工作树按上限按序拆成几个提交，调用方只给上限、不挑子集（Admin D-23）。

## 非目标

- 远程 commit push/pull、认证、签名与多人协作权限
- rebase、cherry-pick、interactive rebase 与任意历史改写
- 自动 stash、stash pop 与跨分支携带脏工作树
- 自动合并冲突的最终解决 UI（只要求检测并阻止静默覆盖）。今天检测只覆盖并发 CAS（US-308）；合并内容是单向覆盖
  覆盖标注由 `previewMerge()` 提供，见设计指点 7
- 基于时间或大小的 commit 自动清理策略
- 改变 `VersionManager.switchBranch()` 的现有默认行为（见 US-308）
- **钉在分支上的 label 层**（一行 = 一个名字钉一条分支）：它不构成检出位（设计指点 1）；经它切换切的仍是全库 active 分支，
  将来改成「换检出位」只能做破坏性变更
- **查询时叠加**：见[共同前提](#共同前提不切换也能读到另一条线)
- **检出位跨设备**：检出位是本地概念，不进同步范围
- **`git worktree move` / `lock`**：检出位没有路径；防回收靠生命周期登记
- **改变默认同步语义与后台写入产品闭环**：仍属长期愿景，需独立立项
- **未提交变更对查询不可见**的长事务 / 预览语义（已裁决）：`save()` 后数据立即对全部查询生效，
  commit 只是存档打点。「未提交的东西攒够了再一起生效」需要读时按 HEAD 过滤或影子表，是数量级的成本上升
  且会波及全部既有查询路径。它在 Git 里的对照物不是 commit，而是「在分支上工作」，应走分支而非 commit
- **detached HEAD、`checkout` 到历史 commit 与只读历史浏览**（已裁决）：v1 只提供 [US-307](../stories/collaboration/US-307-restore-session.md)
  的 **restore**——把旧版本内容作为**新的未提交变更**写回当前工作树，不移动 HEAD、不改写历史。
  把主检出位「切过去看一眼再切回来」需要先解禁上面的「自动 stash / 跨分支携带脏工作树」，两条一起解才有意义，
  不做。不切换就只读查看历史提交走多检出位的只读检出位（[分期](#分期与解锁条件)阶段 3）：它不动 active 分支，也就不需要 stash
- **暂存区（index / staging area）与任何形式的选择性提交**（已裁决）：v1 没有 stage / unstage，
  `commit(message)` 只能提交当前分支工作树的**全部**未提交变更，没有子集、没有字段级或行级部分暂存。
  隔离一条工作线的唯一手段是**分支**：`createBranch()` → 改 → 要就 `mergeBranch()`、不要就 `removeBranch()`。
  理由是 AiaoRX 已有的分支能力覆盖了绝大多数「先隔离再决定」的场景，而暂存区要额外背上
  依赖闭包与环检测、staged snapshot 冻结、commit 后的 residual rebase、`HEAD ↔ index` 第二条 diff 轴
  以及第三个 revision——这些复杂度全部为「一次只提交一部分」这一个能力服务，性价比不成立。
  **已知代价**：commit 因此对并发编辑敏感，另一个 Tab 在 status 与 commit 之间 `save()` 会让本次 commit
  返回 `CommitConflict`（见「commit 取整棵工作树」）。这条代价是被接受的，**不构成重新引入暂存区的理由**。
  检出位同样不带 index

> 上面三条是显式裁决，不是遗漏。它们直接对应三个反复被提起的直觉——
> 「commit 应该像事务提交一样让一批变更一起生效」「应该能像 `git checkout` 一样切到历史版本」
> 和「应该能只提交改动的一部分」。本 Epic 的答案分别是「那是分支，不是 commit」
> 「那是 restore 或只读检出位，不是 checkout」和「那是分支，不是暂存区」；
> 要改结论必须先改本节，不能靠在某条 story 里追加 AC 悄悄扩范围。
