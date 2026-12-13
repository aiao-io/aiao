---
id: RV-01a2395349f87ff396e9b055e80350a7
title: '在已关闭的变更请求上撤销阻塞意见只锁那一条：与同一审核者在同一分支另一条上新的退回修改并发时，新的退回修改被一并解除'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors:
  [
    'rxdb-admin-template/packages/collaboration/src/server/scope.ts#dismiss',
    'rxdb-admin-template/packages/collaboration/src/server/governance.ts#dismiss',
    'rxdb-admin-template/packages/collaboration/src/approval.ts#branchBlockers'
  ]
affected_projects: []
related_findings: []
found_on_branch: 'refs/heads/admin-template'
found_view: worktree
found_snapshot: '42b84bd3ea5e668b2f7785cf9bbdc2cf307dd66b'
found_range: branch
found_base: '8131c8c4d62b7223f881043f2bea660118fc59e5'
created: 2026-12-03
updated: 2026-12-03
pr: null
---

# RV-01a2395349f87ff396e9b055e80350a7：在已关闭的变更请求上撤销阻塞意见只锁那一条：与同一审核者在同一分支另一条上新的退回修改并发时，新的退回修改被一并解除

## 问题与影响

步骤五（AC#13）把撤销阻塞意见放宽到分支还没合并的已关闭变更请求。退回修改改为按分支、按审核者判定：取这名审核者在分支各条变更请求上按写入顺序的最近一次结论，之后的批准或「针对他的撤销（不论记在哪一条上）」即解除。撤销命令要求被撤销的退回修改「按分支仍生效、且就记在这条变更请求上」，用意是只撤销撤销人看到的那一条。

但撤销的加载只锁它所在的那一条变更请求，其余各条的审核记录不加锁地读（`scope.ts` 的 `dismiss`）；审核者在同一分支进行中的那一条上退回修改，也只锁那一条（`scope.ts` 的 `review`）。两条命令没有共同的锁。

触发时序：管理员在已撤回的 A 上撤销乙的退回修改（撤销读到的是乙最近一次退回记在 A 上）；与此同时乙在审核中的 B 上又退回修改，先插入并提交；撤销随后插入，写入顺序排在 B 的退回修改之后。两笔都提交之后，按分支判定时这条撤销「针对乙」，把乙在 B 上新的退回修改也解除了。B 随即可以合并，乙在 B 上的意见没有被任何人看到或处理。审计只记着「在 A 上撤销乙」。

顺序执行时不会出现：乙先在 B 上退回之后，在 A 上撤销会以 `state` 被拒。

级别依据：要两条命令落在同一个很短的窗口里（撤销命令事务的执行时间），只有持 manage 与 review 的成员显式撤销才会触发，而他本来也有权撤销 B 上的退回修改，不越权、不丢数据。所以记 P3（有具体后果：审核者的新意见被悄悄作废、审计看不出来），不是更高一级。

## 证据与根因

证据快照：工作区树 `42b84bd3ea5e668b2f7785cf9bbdc2cf307dd66b`（基于 HEAD `8131c8c4d62b7223f881043f2bea660118fc59e5` 加未提交改动），`scope.ts` blob `ba0bc4cb086761a15b40efb60db21e060ebdaccd`，`governance.ts` blob `5354cccea807fad03632a5a63171c340f5d33ad5`，`approval.ts` blob `e9adb2726daeb4197deb78ef6c7b7ca55057afc8`。

- `rxdb-admin-template/packages/collaboration/src/server/scope.ts:175-181`（撤销的加载）：`lockPrs([command.prId])` 只锁 A，随后 `taskPrs()` 与 `taskReviews()` 不加锁地读分支名下的变更请求与审核记录。
- `rxdb-admin-template/packages/collaboration/src/server/scope.ts:138-145`（审核的加载）：`lockPrs([command.prId])` 只锁 B。两者的治理行都是共享锁，也都不锁分支引用。
- `rxdb-admin-template/packages/collaboration/src/server/governance.ts:205-232`（`dismiss()`）：`:212` 按读到的审核记录判定「这名审核者按分支仍生效、且记在这一条上」，通过即追加 `dismissedReviewerId` 为乙的撤销记录。
- `rxdb-admin-template/packages/collaboration/src/approval.ts:44-60`（`branchBlockers()`）：`:53-54` 按写入顺序，`request_changes` 设为拦截者，其余（批准、撤销）一律 `active.delete(review.dismissedReviewerId ?? review.reviewerId)`。撤销只认审核者，不认它撤销的是哪一条退回修改。
- 合并的加载（`scope.ts:187-198`）同样只锁被合并的那一条、其余只读。但新的退回修改与必须处理讨论只能记在进行中的那一条上，而它就是被锁的那一条；其余并发只会让合并更保守，没有发现同类问题。

复现（临时探针 `tmp/review-262/repro/dismiss-race.repro.spec.ts`，沿用 `branch-blockers.spec.ts` 的夹具，在内存引擎上按上面的时序组合两笔写入：撤销在乙退回 B 之前的状态上裁决，它写下的撤销记录排在乙在 B 上的退回之后）：

- 顺序执行：乙先在 B 上退回，之后在 A 上撤销以 `state` 被拒。
- 交错执行：乙在 B 上退回之后按分支拦着的是 `yi@cr-b`；两笔都写入之后拦截项为空，合并 B 成功。
- 输出 `{"case":"dismiss-race","sequentialCode":"state","blockingBefore":["yi@cr-b"],"blockingAfter":[],"merge":"merged"}`。

PostgreSQL 上的交错只由上面的锁集合推出，没有在真栈上复现（需要可控地暂停两个事务）。

## 修复方向

- 撤销的加载改为锁分支名下的全部变更请求（`lockTaskPrs()`，同上传、送审与一键合并的写法），与这条分支上的退回修改、批准串行。
- 或者让撤销指向被撤销的那条退回修改（记下它的标识），`branchBlockers()` 只在撤销针对的就是这名审核者此刻生效的那一条时才解除。
- 补并发用例：集成层用 `submit.integration.spec.ts` 的暂停写法，让撤销停在读取之后，乙在 B 上退回提交，再放行撤销，断言撤销被拒或乙在 B 上的退回仍拦着。

## 处理记录

### EV-01a239534ae27cfd9ea0c52ae6784937：发现

- 时间：2026-12-03T08:34:49+08:00
- 操作：review/independent（ADMIN-US-262 步骤五与之后改动的增量独立评审，range=branch，base=HEAD）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：工作区树 `42b84bd3ea5e668b2f7785cf9bbdc2cf307dd66b`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」。
- 验证：在 `rxdb-admin-template/packages/collaboration` 下用临时配置 `tmp/review-262/repro/vitest.repro.config.mts` 跑 `../../../node_modules/.bin/vitest run --config <该配置> --coverage.enabled=false --silent=false dismiss-race`（Node 26.12.0），探针通过，输出见上。没有在 PostgreSQL 上做并发复现。
- 剩余事项：按修复方向修并补并发回归，再复核。

### EV-01a239a1ea7b7aa3a8e2fc4bb1c7f178：修复

- 时间：2026-12-03T10:10:00+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown。代码与回归由 ADMIN-US-262 步骤五的实现子 agent 写成，随提交 `1c5dd111f` 入库；它的会话在写本事件之前中断，本事件由同一实现会话的主会话补记并核实（都不是本记录的评审者）。
- 输入快照：工作区树 `42b84bd3ea5e668b2f7785cf9bbdc2cf307dd66b`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：提交 `3c0ca7dbd0985be5d814ae2bd20f77128fe8481e`（树 `4593b048645a2d03528511f3c30591fe8547f2c1`，工作区无未提交改动）
- 状态：Open → Fixed
- 结论：`rxdb-admin-template/packages/collaboration/src/server/scope.ts` 的 `dismiss` 加载改为与上传、送审同一写法：锁定分支名下的全部变更请求 → 任务引用加共享锁 → 核对期间没有新建变更请求（变了就 `RetryCommand`），再读分支的审核记录。在已关闭的 A 上撤销与在 B 上退回修改因此锁到同一行（B），彼此串行，后到的一方按先提交的结果裁决；撤销的语义（只撤销记在本条上、按分支仍生效的退回修改）不变。
- 验证：回归 `src/server/branch-blockers.spec.ts` 的「撤销与同一分支上任一条的审核锁到同一行、彼此串行（RV-01a2395349f87ff396e9b055e80350a7）……」与真实 PostgreSQL 上 `src/server/submit.integration.spec.ts` 的「撤销阻塞意见与同一分支另一条上的退回修改按分支串行（……RV-01a2395349f87ff396e9b055e80350a7）……」。主会话把 `dismiss` 加载临时换回修复前的写法（只锁这一条）复跑，两条都红；换回修复后都绿。`pnpm nx run-many -t test lint build-server -p admin-collaboration` 通过（124 个文件、1730 条）。没跑全栈 e2e。
- 剩余事项：verify。

### EV-01a239c8098a72cc8a2ea6fd15596f90：复核

- 时间：2026-12-03T10:42:20+08:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（本记录的评审者，没有参与修复）
- 输入快照：工作区树 `d452e3878c5e8e6a6aad782ae42322d65086bdee`（基于 HEAD `57d11b00ac682b541b258d50eaebda2d7e8a618e`，含少量未提交改动），`scope.ts` blob `b0f62a6bcc2152e8b2e6efc635a960a60d3c3e2f`
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效。
  - `rxdb-admin-template/packages/collaboration/src/server/scope.ts:198-205` 的撤销加载改为：锁分支名下全部变更请求（`lockTaskPrs()`）→ 任务引用加共享锁 → 核对期间没有新建（变了即 `RetryCommand`）→ 读审核记录。读取发生在取得全部行锁之后。
  - 在 B 上退回修改要锁 B（`scope.ts` 的 `review`），与撤销有了共同的行锁，原触发时序（撤销按旧审核记录裁决、写入却排在 B 的退回之后）不再可能。
  - 死锁核对：其余多行加锁一律经 `lockTaskPrs()` 按标识升序，撤销与它们一样先取变更请求行、再取引用行；只锁一行的合并、审核、重新打开与它不会成环。
- 验证：
  - 真实 PostgreSQL：在 `rxdb-admin-template/packages/collaboration` 下跑 `../../../node_modules/.bin/vitest run --config vitest.integration.config.mts src/server/submit.integration.spec.ts --coverage.enabled=false`（Node 26.12.0，一次性 PostgreSQL 容器），7 passed，含「撤销阻塞意见与同一分支另一条上的退回修改按分支串行……」。
  - 这条用例用暂停触发器卡住先到的一方，两种先后都断言后到的一方是 `pending`、要等先到的提交，最终乙在 B 上的退回仍拦着 B，或撤销以 `state` 被拒。旧加载只锁 A 时后到的一方不会等待，所以这条用例能区分修复前后，与修复事件写的「换回旧写法即红」一致。
  - 单测回归 `src/server/branch-blockers.spec.ts` 的「撤销与同一分支上任一条的审核锁到同一行……」核对了内存加载器记下的加锁集合，撤销锁的 `['cr-a', 'cr-b']` 覆盖了退回修改锁的 `['cr-b']`；连同其余用例一起跑，通过。
  - 发现时的探针 `tmp/review-262/repro/dismiss-race.repro.spec.ts` 是手工拼两笔写入，不经加锁，复跑照旧「通过」，不能证明修复与否，没作为依据。
- 剩余事项：无。状态只对本快照成立，不代表已经合入 main。
