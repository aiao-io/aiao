---
id: RV-01a239c809df74599b501219fa5b274d
title: '来源链深度不设上限：合并与一键合并在持有主干排他锁期间逐级读来源链，一条很深的另存链让整个工作台的写入排队'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors:
  [
    'rxdb-admin-template/packages/collaboration/src/server/scope.ts#lineage',
    'rxdb-admin-template/packages/collaboration/src/server/scope.ts#merge',
    'rxdb-admin-template/packages/collaboration/src/server/scope.ts#mergeBranch',
    'rxdb-admin-template/packages/collaboration/src/reader.ts#CollaborationReader.lineage'
  ]
affected_projects: []
related_findings: ['RV-01a23953483779e695598ab503445471']
found_on_branch: 'refs/heads/admin-template'
found_view: worktree
found_snapshot: 'd452e3878c5e8e6a6aad782ae42322d65086bdee'
found_range: branch
found_base: '8131c8c4d62b7223f881043f2bea660118fc59e5'
created: 2026-12-03
updated: 2026-12-03
pr: null
---

# RV-01a239c809df74599b501219fa5b274d：来源链深度不设上限：合并与一键合并在持有主干排他锁期间逐级读来源链，一条很深的另存链让整个工作台的写入排队

## 问题与影响

AC#14（RV-01a23953483779e695598ab503445471 的修复）让另存出的分支继承来源链上的拦截项。合并（`merge`）与一键合并（`merge_branch`）的加载在取得共享引用的排他锁（`sharedRef('update')`）之后，才沿 `originTaskId` 逐级读来源分支：每一级先读分支行、再读它名下的变更请求，一级两次往返。链有多深，就读多少级，没有上限。在这期间主干的排他锁一直持有，工作台里所有要取共享引用的写入（上传、送审、重新打开、刷新合并预览、其他合并）都排队等它。

另存本身不限来源链深度：分支所有者可以对自己的分支一层层另存，每层只要一个新版本。触发路径：

- 一名分支所有者用脚本另存出很深的一条链。
- 持有合并权时，他可以对最深的那条反复一键合并。链上仍有拦截项时，每次都在读完整条链之后才被拒，可以无限重来。
- 没有合并权时，他送审后，任何合并者打开、合并这条变更请求，也会触发同样的逐级读取。

在 PostgreSQL 上按每次往返 1～3 毫秒估算，几千层就让一次加载持锁超过别的事务等锁的上限（`lock_timeout` 10 秒，`repository.ts` 的 `transactionLimits`）。其间别人的写入会以「暂时不可用」失败，只能重试。

读取端同样按层取：变更请求页的 `reader.ts` 每层发一个请求，打开这条变更请求的人都要等完整条链。这只影响查看者自己。

级别依据：需要有编辑权的分支所有者蓄意造出很深的另存链，影响的是可用性（写入排队、超时重试），不越权、不丢数据，所以记 P3，不是更高一级。

## 证据与根因

证据快照：工作区树 `d452e3878c5e8e6a6aad782ae42322d65086bdee`（基于 HEAD `57d11b00ac682b541b258d50eaebda2d7e8a618e` 加未提交改动），`scope.ts` blob `b0f62a6bcc2152e8b2e6efc635a960a60d3c3e2f`，`reader.ts` blob `b7b7ca2fe6cc3183dcc9c4ad051138ed851a584e`。

- `rxdb-admin-template/packages/collaboration/src/server/scope.ts:113-121`（`lineage()`）：`for` 循环每一级 `await loader.task(origin, 'none')` 与 `await loader.taskPrs(origin)`，只在回到已走过的分支时停，没有深度上限。
- `scope.ts:96-104`（`mergeBranch` 加载）：`:98` 先 `sharedRef('update')`，`:101` 才 `lineage()`。
- `scope.ts:212-224`（`merge` 加载）：`:216` 先 `sharedRef('update')`，`:221` 才 `lineage()`。
- `rxdb-admin-template/packages/collaboration/src/server/tasks.ts` 的 `fork()`：只要求是原分支的所有者，不限来源链深度。
- `rxdb-admin-template/packages/collaboration/src/reader.ts:667-677`（`lineage()`）：每一级一次 `branchRow()` 请求。
- 来源记录只在另存时写一次、此后不变，分支行也没有删除命令，所以来源链本身不需要在锁内读。

复现（临时探针 `tmp/review-262/repro/deep-lineage.repro.spec.ts`，内存引擎）：拦截项解除之后连续另存 300 层，对最深的一条一键合并，加载读进了 301 条分支。输出 `{"case":"deep-lineage","depth":300,"outcome":"merged","loadedTasks":301,…}`。内存引擎没有往返延迟，持锁时长只能按往返次数推算，没有在 PostgreSQL 上实测。

## 修复方向

- 来源链改在取锁之前读：来源记录不可变，可以先读，也可以只读、不加锁。最好用一条递归查询（`WITH RECURSIVE`）一次取回整条链，读取端同样改成一次。
- 给来源链设深度上限：超过上限时按「来源分支没预读」拒绝，偏保守、不放行。或者在另存时就拒绝超过上限的链。
- 补用例：断言合并加载的往返次数不随链深度增长，或断言超过上限时被拒。

## 处理记录

### EV-01a239c80a0b7b8cbab92fbf5fdb28d1：发现

- 时间：2026-12-03T10:42:20+08:00
- 操作：review/independent（ADMIN-US-262 AC#14 修复后的增量独立评审，range=branch，base=`8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：工作区树 `d452e3878c5e8e6a6aad782ae42322d65086bdee`（基于 `57d11b00ac682b541b258d50eaebda2d7e8a618e`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」。
- 验证：在 `rxdb-admin-template/packages/collaboration` 下用临时配置 `tmp/review-262/repro/vitest.repro.config.mts` 跑 `../../../node_modules/.bin/vitest run --config <该配置> --coverage.enabled=false --silent=false deep-lineage`（Node 26.12.0），探针通过，输出见上。
- 剩余事项：按修复方向修并补回归，再复核。

### EV-01a239e6426572758c5e37b30eea6459：修复

- 时间：2026-12-03T11:20:00+08:00
- 操作：fix（按主会话转达的口径：来源记录不可变，取锁之前一次读完来源链，PostgreSQL 用一条递归查询，内存与参照实现同语义；锁内按标识批量读；深度上限 100 层（主会话定的默认值），超过时偏保守以 `limit` 拒绝合并与一键合并并写明原因；读取端超限时不再逐级读下去、写明来源链过长）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（ADMIN-US-262 步骤五实现者，子 agent）
- 输入快照：评审发现时的工作区树 `d452e3878c5e8e6a6aad782ae42322d65086bdee`；修复开始时 `scope.ts` blob `b0f62a6bcc2152e8b2e6efc635a960a60d3c3e2f`、`reader.ts` blob `b7b7ca2fe6cc3183dcc9c4ad051138ed851a584e`、`governance.ts` blob `25cf4a3c7746c081ecd0faaad6457ec275135e16`、`approval.ts` blob `d83d7346d9e3ee4fb0ecf1d1376875bf05601a52`，与证据一致。修复期间检出位经 `git pull --ff` 快进到 HEAD `399ca5340e9571cfe66d4a25ea54e48ad91482f1`（只含格式与成员顺序调整，上面四个文件的 blob 不变）
- 输出快照：工作区树 `e031e991e8edba78fe18ea0a03c15638a9e6b6fb`（基于 HEAD `399ca5340e9571cfe66d4a25ea54e48ad91482f1`，未提交，写本记录之前）；blob：`approval.ts` `0f7766fc032ca30ac7b176a81e1fe3a3a08f0624`、`server/scope.ts` `6b9776ee47e379b09647bf19659bc59e0f840277`、`server/pg-workspace.ts` `2eb74b7987440ad2574afa8edabe77e55db24d0a`、`server/store.ts` `023176a7f2003ed3267f4aaa8a9ea1e1a0c6c753`、`server/memory.testing.ts` `fee1b90386255d493be5cb4eacfd3e02a5dfd0fa`、`server/governance.ts` `92071c4ed5464627381e2b796d658705c0723310`、`server/reference.testing.ts` `f04cc60af6a0a76da35685e7ec2d9382caef631b`、`reader.ts` `1b62f34fb7b6c647858fb6e39e8f9e678060631e`、`model.ts` `8c7cadcd2ebad24947eaecbbab762fe39208ac9a`、`client/pr-view.ts` `e757387132a1cc890416cf84a338a320b8b8680b`、`messages.ts` `cef97d6d9c4eafb63f285237512e799c92d45c75`
- 状态：Open → Fixed
- 改动（路径前缀 `rxdb-admin-template/packages/collaboration/`）：
  - `src/approval.ts`：新增 `lineageLimit = 100`（来源链最多追溯的来源分支条数，不含这条分支本身）与 `lineageTooLong()`；`lineageOf()` 最多走到第 101 条来源分支（多出的一条只说明超过上限），链再深也不往前走。
  - 加载器（`src/server/store.ts`、`pg-workspace.ts`、`memory.testing.ts`）：新增 `taskLineage(taskId)`，不加锁地一次读出这条分支与最多 100 条来源分支（任务行连同任务头，从近到远）。PostgreSQL 上是一条 `WITH RECURSIVE` 查询（每步按主键找来源分支，`depth` 封顶，`seen` 数组防环），内存实现同语义。`taskPrs()` 改收一组分支（`task_id = ANY($3::text[])`，空数组不发查询），原有三处调用改传单元素数组。
  - `src/server/scope.ts`：删掉逐级读的 `lineage()`。`merge_branch` 先 `taskLineage()` 再取锁（分支不存在时不取锁，引擎照旧以 `not_found` 拒绝）；`merge` 先 `prTask()`、`taskLineage()` 再锁 PR（PR 不存在时不取锁）。锁内 `taskPrs`、`taskReviews`、`requiredThreads` 都按这组分支一次读。加锁的集合与顺序不变，持主干排他锁期间的往返次数固定，与深度无关。
  - `src/server/governance.ts`：`assertBranchClear()` 先判来源链是否超过上限，超过时以 `limit`「来源链过长（超过 100 层），无法合并」拒绝（`details.limit = 100`），再判退回修改与讨论；`branchBlocking()` 只看前 100 条来源分支。合并与一键合并都经它，次序在授权、状态与预览检查之后、审批之前。
  - 读取与界面：`src/reader.ts` 的 `prDetail()` 沿来源链最多读 100 条来源分支，读到的最后一条仍有来源就停，`governance.lineageTooLong` 为 true（`src/model.ts` 的 `Governance` 新增这一可选项）。来源分支名下的 PR、要判定的审核记录与讨论改按 50 个标识一批并行读（同 `byIds` 的 URL 长度约束，免得 100 条来源分支挤进一个筛选）。参照模型 `src/server/reference.testing.ts` 同口径。`src/client/pr-view.ts` 合并停用原因码新增 `lineage-limit`，排在退回修改与讨论之前（同服务端次序）；`src/messages.ts` 中英文词条；`README.md`。三端共用协作包的界面，应用与绑定没改。
  - 测试设施：`src/server/memory.testing.ts` 的 `MemoryWorkspace.lastCalls` 记下命令对加载器的调用（方法名，按顺序），用来断言往返次数与先后。
  - 文档：`rxdb-admin-template/requirements/stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md` 技术笔记「退回修改与必须处理的讨论按分支延续」一节补上限与读取方式；AC#14 证据里指向已删除的 `scope.ts` `lineage()` 的那句改指 `taskLineage()`。
  - 行为：合并与一键合并的加载在取任何行锁之前一次读完来源链（PostgreSQL 一次往返），持主干排他锁期间不再逐级读。来源链超过 100 层时两者都以 `limit` 拒绝、什么都不变；拦截项全部解除之后照样拒绝（第 100 层之外没读，不放行）。正好 100 层照常判定，第 100 条来源分支上的拦截项照样拦着。变更请求页读到第 100 层就停，合并停用并写明来源链过长。另存不限深度、不拒绝。
- 回归（先跑红再修）：
  - `src/server/branch-blockers.spec.ts` 的「来源链有深度上限、在取锁之前一次读完（RV-01a239c809df74599b501219fa5b274d）」一组：
    - 「一键合并与合并在取锁之前一次读完来源链……往返次数与先后不随来源链深度变化」修复前红：加载顺序是 `governance, receipt, lockTaskPrs, sharedRef, task, taskPrIds, task, taskPrs, …`，来源分支在取得主干排他锁之后逐级读（每级 `task` 与 `taskPrs` 各一次）。修复后一键合并固定为 `governance, receipt, taskLineage, lockTaskPrs, sharedRef, task, taskPrIds, taskPrs, taskReviews, requiredThreads`，合并固定为 `governance, receipt, prTask, taskLineage, lockPrs, sharedRef, task, candidates, prThreads, taskPrs, taskReviews, requiredThreads`，另存 1 层与 12 层完全相同。
    - 「来源链超过 100 层时偏保守地以 limit 拒绝……」修复前红：逐层另存 101 层之后，对最深一层一键合并以 `review` 而不是 `limit` 被拒。修复后通过：正好 100 层以 `review` 拦在「调价」的 A 上；101 层的一键合并与其上变更请求的合并都以 `limit` 拒绝、什么都不变，加载只读了 101 条分支（第 101 条来源分支没读）；拦截项解除之后照样拒绝；参照模型的 `governance` 对它标出 `lineageTooLong`。
    - 修复后另补「分支或变更请求不存在时不取锁……」：一键合并与合并以 `not_found` 拒绝，加载只到 `taskLineage` 或 `prTask`，不锁任何行。
  - `src/approval.spec.ts`「来源链深度上限 100 层……」、`src/reader.spec.ts`「来源链深度上限 100 层……」（修复前来源分支名下的 PR 一次带 100 个标识读，101 层时逐级读到底、不标出过长）、`src/client/pr-view.spec.ts`「来源链过长……」：修复前红，修复后通过。
  - 真实 PostgreSQL：`src/server/submit.integration.spec.ts` 的「来源链在取锁之前一次读完、深度上限 100 层……」，直接写入 101 层另存链：
    - `taskLineage()` 读 3 层与 101 层都只发一条语句，从近到远，最多 100 条来源分支，不读第 101 条。
    - `gather()` 一键合并第 1 层与第 100 层发出的语句条数相同，`WITH RECURSIVE` 在第一条 `FOR UPDATE` 之前。
    - 经仓储：第 100 层的一键合并以 `review` 拒绝（拦在 Task 的 A 上）；第 101 层的一键合并与其上变更请求的合并以 `limit` 拒绝，主干不变。
    - 经只读投影读第 101 层上变更请求的详情，`lineageTooLong` 为 true。
    - 修复前红（`loader.taskLineage is not a function`）。
- 验证（Node 26.12.0）：
  - `pnpm nx run-many -t test lint build-server -p admin-collaboration`：124 个测试文件、1748 条用例通过，lint 与 build-server 通过。之后补了上面「不存在时不取锁」一条：`branch-blockers.spec.ts` 19 条通过，`pnpm nx run admin-collaboration:lint` 通过，prettier --check 通过。
  - 集成（在 `rxdb-admin-template/packages/collaboration` 下 `../../../node_modules/.bin/vitest run --config vitest.integration.config.mts …`）：`src/server/submit.integration.spec.ts` 8 passed；`repository`、`read-projections`、`contract`、`service-role`、`client/replay-parity`、`client/team-exchange` 6 个文件 94 passed。跑 `replay-parity` 会改写 `rxdb-admin-template/requirements/plans/evidence/sync-workbench-validation/v5-replay-parity.json` 的 `measuredAt`，已手工还原为原内容。
  - 全栈 React（中英）：`pnpm nx run rxdb-admin-template-fullstack-e2e:e2e --skip-nx-cache --output-style=stream -- --project=react --project=react-en e2e/shell/branch-blockers.spec.ts`：8 passed。
  - 类型检查：临时 tsconfig（继承 `tsconfig.spec.json`、只 noEmit）对 `src/**/*.ts` 跑 tsc，无错误，临时目录已删除。
  - 没跑：Angular、Vue 两端的全栈（协作包界面三端共用，应用与绑定没改）。
- 剩余事项：
  - 读取端仍是每层一次请求，最多 100 次，只影响查看者自己。要一次读完需要新增只读函数（数据库迁移），这次没加。
  - 复核由评审者做。

### EV-01a239f3e26972a3a24d260675e6e042：复核

- 时间：2026-12-03T11:30:14+08:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（本记录的评审者，没有参与修复）
- 输入快照：工作区树 `8f1a51b3ab820b66dc83be43a84e9c80ce5a3bf5`（基于 HEAD `399ca5340e9571cfe66d4a25ea54e48ad91482f1`，含未提交改动）。`approval.ts`、`scope.ts`、`pg-workspace.ts`、`store.ts`、`governance.ts`、`reader.ts` 的 blob 与修复事件的输出逐一相同。
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效。持主干排他锁期间的往返次数不再随来源链深度增长，超过上限时偏保守拒绝，没有发现可以绕开上限或拦截项的路径。
  - 取锁之前一次读完：一键合并与合并的加载先 `taskLineage()`，再取行锁与主干锁（`scope.ts` 的 `mergeBranch`、`merge`）。锁内按这组分支一次读变更请求、审核记录与必须处理的讨论（`task_id = ANY($3::text[])`），没有逐级读。
  - 递归查询（`pg-workspace.ts:111` 的 `lineageSelect`、`:231` 的 `taskLineage()`）：
    - 参数全部绑定（团队、应用、分支、上限），没有拼接用户输入；起点与每一步都限定团队与应用，不会跨工作台走。
    - `depth < $4` 封顶，最多读第 100 条来源分支；`t.id <> ALL (chain.seen)` 防环。
  - 上限与判定：
    - 引擎的 `lineageOf()` 最多走到第 101 条来源分支（`approval.ts:76`）。`assertBranchClear()` 先以 `lineageTooLong()` 判超限（`governance.ts:122`），再只看前 101 条分支的拦截项（`:93`）。
    - 读到的最后一条仍有来源即判过长，不因看不到更远处而放行；中间某层的来源记录缺失时以内部错误拒绝，也不放行。
  - 取锁前读来源链的前提成立：
    - 来源只在建分支时写一次。`tasks.ts` 里只有建分支、首次推送登记、另存三处赋值；写回只插入新分支行（`pg-workspace.ts` 的 `tasks()` 用 `insertRows`），没有更新与删除。
    - 表上有 `(team_id, app_id, origin_task_id)` 指向分支表的外键（迁移 `202611170002_workspace_tables.sql`），来源分支删不掉。
    - 取锁前一并读进的分支头，随后被锁内的 `task(…, 'share')` 重读覆盖，引擎用的仍是锁内读到的头。
  - 不存在时不取锁：分支或变更请求不存在时加载直接返回，引擎以 `not_found` 拒绝，什么都不写，相当于这条命令排在对方建出它之前。命令按读到的状态整体裁决，没有新的竞态。
  - 批量读：服务端用数组参数，没有 URL 长度问题；读取端来源分支名下的 PR 与要判定的审核记录、讨论都按 50 个标识一批读。
  - 读取端仍逐层请求、最多 100 次：修复事件已列为剩余事项，只影响查看者自己，不在本条范围。
- 验证：
  - 原探针 `tmp/review-262/repro/deep-lineage.repro.spec.ts` 按原样复跑：300 层时一键合并以 `limit` 拒绝，加载只读了 101 条分支。它在「读进 301 条」的缺陷断言上失败，即缺陷不再出现。
  - 新写的复核探针 `tmp/review-262/repro/verify-lineage-limit.repro.spec.ts` 3 条全部通过：
    - 深度 1、50、100、101、140 依次得到 `review`、`review`、`review`、`limit`、`limit`，加载读进的分支数封顶 101。
    - 加载器调用序列与深度无关：1 层与 140 层相同，50 层与 101 层相同，都是 `governance, receipt, taskLineage, lockTaskPrs, sharedRef, task, taskPrIds, taskPrs, taskReviews, requiredThreads`，`taskLineage` 在取锁之前。
    - 拦截项解除之后，100 层的合并成功，101 层仍以 `limit` 拒绝。
    - 人为删掉中间一层的来源记录，以内部错误拒绝；人为造环，以 `review` 拒绝、不死循环。
  - 真实 PostgreSQL：在 `rxdb-admin-template/packages/collaboration` 下跑 `../../../node_modules/.bin/vitest run --config vitest.integration.config.mts src/server/submit.integration.spec.ts --coverage.enabled=false`（Node 26.12.0），8 passed。其中「来源链在取锁之前一次读完、深度上限 100 层」直接写入 101 层另存链，断言 `taskLineage()` 只发一条语句、语句条数与深度无关、`WITH RECURSIVE` 在第一条 `FOR UPDATE` 之前，以及 100 层以 `review`、101 层以 `limit` 拒绝。
  - 相关单测 9 个文件 436 条全过（`branch-blockers`、`approval`、`reader`、`pr-view`、`submit`、`engine`、`controller`、`sync-workbench`、`space-features.contract`）。
  - 没有重跑 lint、构建与全栈 e2e（本次复核不跑 nx 目标），以修复事件的记录为准。
- 剩余事项：无。状态只对本快照成立，不代表已经合入 main。
