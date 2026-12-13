---
id: RV-01a23953483779e695598ab503445471
title: '退回修改与必须处理的讨论按分支拦截可被「另存为新分支」绕开：另存出的新分支不带原分支上仍生效的拦截项，一键合并或重新送审即可把被退回的内容并进主干'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors:
  [
    'rxdb-admin-template/packages/collaboration/src/server/tasks.ts#fork',
    'rxdb-admin-template/packages/collaboration/src/server/governance.ts#branchBlocking',
    'rxdb-admin-template/packages/collaboration/src/server/tasks.ts#mergeBranchGuards'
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

# RV-01a23953483779e695598ab503445471：退回修改与必须处理的讨论按分支拦截可被「另存为新分支」绕开：另存出的新分支不带原分支上仍生效的拦截项，一键合并或重新送审即可把被退回的内容并进主干

## 问题与影响

ADMIN-US-262 步骤五（AC#13，C12 2026-12-03 拍板「退回修改与必须处理的讨论按分支延续」）让仍生效的退回修改与必须处理的讨论拦下**这条分支**的一键合并与其上任何一条变更请求的合并。拍板时放弃的选项写明了要堵的就是「重新送审后自己合并仍能绕开」。

判定按分支标识取变更请求：`branchBlocking(state, taskId)` 只看 `pr.taskId === taskId` 的变更请求。另存为新分支（`fork` 命令）会建出一个新标识的分支，起点与原分支相同，历史含原分支截至分叉点的全部已推送版本，并记下 `originTaskId`，但不检查、也不继承原分支上仍生效的拦截项。所以分支所有者另存一次之后：

- 无需审核档、有合并权：对新分支一键合并（`merge_branch`）即成功。审核者乙退回修改的那些内容进入主干，乙的退回修改与未解决的必须处理讨论都不再拦。原分支上的变更请求即使还在审核中、没有撤回，也同样绕得开。
- 没有合并权或需要审核档：对新分支送审，得到一条没有拦截项的新变更请求。变更请求页按分支列出拦截项，看不到原分支上乙的意见，其他审核者或合并者可能在不知情的情况下批准、合并。

触发路径：绕过界面对自己的任何分支发 `fork`；界面上「需要处理」里分叉（diverged）条目的「另存为新分支」与已合并分支上的同名入口也走这条命令，所以分叉之后另存这一正常流程同样会悄悄丢掉原分支上的拦截项。

级别依据：要分支所有者主动另存（或走分叉后另存的流程），不越过合并权与审批阶段的授权。此外分支所有者总能在新分支上手工重做同样的修改，按分支拦截本来就挡不住执意绕开的所有者。所以不是 P1。但另存一次就把审核者针对这些版本给出的意见丢掉，使拍板要堵的那一类绕开（换一条变更请求或分支再合）只多一条命令就能做到，属于少见路径上与已拍板规则不符的行为，记 P2。

## 证据与根因

证据快照：工作区树 `42b84bd3ea5e668b2f7785cf9bbdc2cf307dd66b`（基于 HEAD `8131c8c4d62b7223f881043f2bea660118fc59e5` 加未提交改动），`tasks.ts` blob `5a707acf42de0c247f99bab0d1d693324fde34c7`，`governance.ts` blob `5354cccea807fad03632a5a63171c340f5d33ad5`。

- `rxdb-admin-template/packages/collaboration/src/server/tasks.ts:377-393`（`fork()`）：只核对原分支的所有者与编辑权、新标识未占用、分叉起点在原分支的路径上，然后建出 `{ ...original, id: command.id, head, ownerId: user.id, originTaskId: original.id }`。不读、也不判定原分支名下的审核记录与讨论。
- `rxdb-admin-template/packages/collaboration/src/server/governance.ts:84-91`（`branchBlocking()`）：`Object.values(state.prs).filter(pr => pr.taskId === taskId)`，只认这一个分支标识，不沿 `originTaskId` 追溯。
- `rxdb-admin-template/packages/collaboration/src/server/tasks.ts:244`（`mergeBranchGuards()` 末尾的 `assertBranchClear(state, task.id)`）与 `governance.ts:458`（`mergeGuards()`）：新分支名下没有变更请求，判定为空，放行。
- 界面入口：`rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts` 的分叉条目给出 `attentionActions.fork`，执行即 `controller.fork(name)`，见 `client/controller.ts` 的 `fork()`（`run({ type: 'fork', … })`）。

复现（临时探针 `tmp/review-262/repro/fork-bypass.repro.spec.ts`，沿用 `branch-blockers.spec.ts` 的夹具：无需审核档，合并者甲的分支「调价」，A 上有乙的退回修改与未解决的必须处理讨论）：

- A 撤回之后：对原分支一键合并被拒（`review`）；甲另存为 `copy`，在原分支头上加一个无关的版本，再对 `copy` 一键合并，成功，主干带上了乙退回修改的记录 `d`；这时原分支上按分支仍生效的退回修改还有 1 条。
- A 仍在审核中、没有撤回：同样另存之后一键合并成功，A 停在审核中。

## 修复方向

需要产品负责人先定口径，再改：

- 另存继承拦截项（推荐）：判定按分支沿 `originTaskId` 追溯，原分支名下仍生效的退回修改与必须处理讨论同样拦下新分支的合并与一键合并。被拒时写明拦在原分支哪条变更请求的哪一项上；解除方式不变（在新变更请求上批准、撤销、在原变更请求上解决讨论）。`fork` 与 `merge`、`merge_branch` 的预读要随之读到原分支名下的审核记录与必须处理讨论。
- 或者：原分支上有仍生效的拦截项时拒绝另存（这会挡住分叉之后另存的正常流程，需要另给出路）。
- 或者：接受这一限制，在 C12 与 AC#13 里写明另存会丢掉拦截项，由维护者按转移表把本条记为 Accepted。
- 无论哪种，都在 `branch-blockers.spec.ts` 补「另存之后一键合并、送审之后合并」的用例。三端只读服务端结果，不涉及绑定。

## 处理记录

### EV-01a239534a7f7dcc9e315f78a2ab5bce：发现

- 时间：2026-12-03T08:34:49+08:00
- 操作：review/independent（ADMIN-US-262 步骤五与之后改动的增量独立评审，range=branch，base=HEAD）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：工作区树 `42b84bd3ea5e668b2f7785cf9bbdc2cf307dd66b`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」。
- 验证：在 `rxdb-admin-template/packages/collaboration` 下用临时配置 `tmp/review-262/repro/vitest.repro.config.mts` 跑 `../../../node_modules/.bin/vitest run --config <该配置> --coverage.enabled=false --silent=false fork-bypass`（Node 26.12.0），两条探针通过，输出：
  - `{"case":"withdrawn","original":"review","forkMerge":true,"mainMoved":true,"hasBlockedContent":true,"blockersOnOriginal":1}`
  - `{"case":"in-review","forkMerge":true,"hasBlockedContent":true,"aStatus":"review"}`
- 剩余事项：产品负责人定口径，之后按修复方向修并补回归，再复核。

### EV-01a239b8977f72f2b042274c67de5d96：修复

- 时间：2026-12-03T10:30:05+08:00
- 操作：fix（按产品负责人拍板的「另存为新分支继承拦截项」：契约 C12「退回修改与必须处理的讨论按分支延续」那条的后半、ADMIN-US-262 AC#14 与技术笔记同名一节的最后一项；修复方向取第一种，不拒绝另存）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（ADMIN-US-262 步骤五实现者，子 agent）
- 输入快照：HEAD `3c0ca7dbd`（工作区干净，树 `4593b048645a2d03528511f3c30591fe8547f2c1`）；`governance.ts` blob `5354cccea807fad03632a5a63171c340f5d33ad5`（与证据一致），`scope.ts` blob `dda370e1243e0673a13c023411515d63f5751d44`，`approval.ts` blob `e9adb2726daeb4197deb78ef6c7b7ca55057afc8`，`reader.ts` blob `67587eae970cd7bac8367b36540a389c65e44fd0`
- 输出快照：工作区树 `58f68d6d58f7a59191343cb708bd734ed2ad4323`（基于 HEAD `57d11b00ac682b541b258d50eaebda2d7e8a618e`：修复期间有人把工作区整体提交为 `fec290f7c`，其中已含本次修复的大部分改动；之后未提交的是 `README.md`、`e2e/shell/branch-blockers.spec.ts`、`memory.testing.ts` 的一处挪动，以及对 8 个改动文件跑 prettier 的空白调整）；`governance.ts` blob `25cf4a3c7746c081ecd0faaad6457ec275135e16`，`scope.ts` blob `b0f62a6bcc2152e8b2e6efc635a960a60d3c3e2f`，`approval.ts` blob `d83d7346d9e3ee4fb0ecf1d1376875bf05601a52`，`reader.ts` blob `b7b7ca2fe6cc3183dcc9c4ad051138ed851a584e`，`memory.testing.ts` blob `8dbe684765717aad48887c37475e8c4644b4c470`，`e2e/shell/branch-blockers.spec.ts` blob `3cb4a52b3d823cc02c881bd108f8331ff001acd4`
- 状态：Open → Fixed
- 改动（路径前缀 `rxdb-admin-template/packages/collaboration/`）：
  - `src/approval.ts`：新增 `lineageOf()`（沿 `originTaskId` 从近到远，成环每条只走一次）与 `lineageBlockers()`（来源链上各条分支按 `branchBlockers()` 分别判定、取并集；来源链上已合并的分支不参与，这条分支自己照旧按变更请求判定）。
  - `src/server/governance.ts`：`branchBlocking()` 改按来源链判定（来源分支没有预读进来按内部错误处理）；`assertBranchClear()` 的详情各项另带所在分支的 `taskId` 与 `branch`；撤销阻塞意见的核对 `blockers()` 仍只看自己这条分支（来源链上的退回修改在它自己那条变更请求上撤销）。
  - `src/server/scope.ts`：新增 `lineage()`，合并与一键合并不加锁地沿 `originTaskId` 读来源链上各条分支与它们名下的变更请求，审核记录与必须处理的线程按这些分支一起读（`store.ts` 的 `taskReviews`、`requiredThreads` 改收一组分支，`pg-workspace.ts` 用 `task_id = ANY($3::text[])`，`memory.testing.ts` 同改）；加锁的集合与顺序不变。`tasks.ts` 的 `fork` 不改，另存不拒绝。
  - 读取与界面：`src/reader.ts` 的 `prDetail()` 沿 `origin_task_id` 逐条读来源分支，另读来源分支名下的变更请求与其中未合并分支上各条的审核记录与未解决的必须处理讨论；`src/model.ts` 的 `BlockingRequest` 另带 `taskId` 与 `branch`；`src/client/pr-view.ts` 拦截项在另存前的原分支上时组标题连分支名写明，合并停用的原因码另有 `origin-blockers`、`origin-threads`；`src/client/submit-command.ts` 一键合并被拒的提示连分支名写明；`src/client/controller.ts` 失效通知让来源链经过这条分支的分支上的详情一并过期；`src/messages.ts` 中英文词条；`README.md` 的 testid 契约。三端只读服务端结果与协作包的界面，应用与绑定没改。
  - 行为：另存照常成功（含分叉之后经需要处理另存）；另存出的分支（隔两层也算）的一键合并与其上变更请求的合并，被原分支上仍生效的退回修改与必须处理讨论以 `review`、`thread` 拦下，详情写明拦在哪条分支的哪条变更请求的哪一项上；解除仍在原来那条变更请求上进行（批准、撤销、解决讨论），新分支上的批准不解除原分支上的退回修改。
- 回归：
  - 服务端单测 `src/server/branch-blockers.spec.ts` 的「另存为新分支沿来源链延续拦截项……」一组：修复前 4 条红（另存之后一键合并「调价二」、合并 C、隔两层另存的一键合并都成功，`expected a refusal`；预读用例随之不符），修复后通过；把 `branchBlocking()` 临时换回只看自己这条分支再跑，同样 4 条红。
  - 真实 PostgreSQL：`src/server/submit.integration.spec.ts` 的「AC#14 的服务端部分……」：`branchBlocking()` 临时换回只看自己这条分支时红（`promise resolved … instead of rejecting`，另存出的分支一键合并成功），换回修复后 7 passed。
  - 纯函数 `src/approval.spec.ts`、读取 `src/reader.spec.ts`、界面 `src/client/pr-view.spec.ts`、`src/client/sync-workbench.spec.ts`、`src/client/controller.spec.ts` 各补用例，先跑红再实现。
- 验证（Node 26.12.0）：
  - `pnpm nx run-many -t test lint build-server -p admin-collaboration`：124 个测试文件、1743 条用例通过，lint 与 build-server 通过。
  - `../../../node_modules/.bin/vitest run --config vitest.integration.config.mts src/server/submit.integration.spec.ts`（在 `rxdb-admin-template/packages/collaboration` 下）：7 passed。
  - `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e --skip-nx-cache --output-style=stream -- --project=react --project=react-en e2e/shell/branch-blockers.spec.ts`：8 passed（含 AC#14 的「另存不清除拦截项」与「分叉之后经需要处理里的「另存为新分支」恢复」两条）。
  - 之后对 8 个改动文件跑了 prettier（只动空白），复跑受影响的 6 个单测文件（325 条）、eslint 与 prettier --check，通过。
  - 没跑：Angular、Vue 两端的全栈（随 AC#9）；三端应用单测（应用与绑定没改）。
- 剩余事项：复核由评审者做。

### EV-01a239c809b27592bd822036b8c1c0ff：复核

- 时间：2026-12-03T10:42:20+08:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（本记录的评审者，没有参与修复）
- 输入快照：工作区树 `d452e3878c5e8e6a6aad782ae42322d65086bdee`（基于 HEAD `57d11b00ac682b541b258d50eaebda2d7e8a618e`，含少量未提交改动）
  - blob：`approval.ts` `d83d7346d9e3ee4fb0ecf1d1376875bf05601a52`、`governance.ts` `25cf4a3c7746c081ecd0faaad6457ec275135e16`、`scope.ts` `b0f62a6bcc2152e8b2e6efc635a960a60d3c3e2f`、`reader.ts` `b7b7ca2fe6cc3183dcc9c4ad051138ed851a584e`。
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效，按产品负责人拍板的口径（另存继承拦截项）实现。
  - 实现：`approval.ts` 的 `lineageOf()` / `lineageBlockers()`，以及 `governance.ts:89-92` 的 `branchBlocking()`（来源分支没预读即内部错误，不放行）。合并与一键合并的加载沿 `originTaskId` 读来源链（`scope.ts:113-121`）。
  - 原触发路径已堵住：撤回之后另存，以及 A 仍在审核中就另存，再一键合并都以 `review` 被拒。
  - 逐条核对的再绕开路径：
    - 隔两层另存：同样被拒。
    - 另存出的分支送审后，由合并者合并：同样被拒；乙在新分支变更请求上的批准不解除 A 上的退回修改。
    - 从共同起点另存、不含原分支任何版本：按来源记录照样被拦，偏保守。
    - 来源分支先合并以甩掉拦截项：做不到。来源分支自己的合并同样要过 `assertBranchClear()`，合并之后它上面不能再审核、撤销或处理讨论，排除已合并的来源分支不会漏掉仍生效的项。
    - 来源链断开：今天没有删除分支的命令；人为删掉来源分支记录时以内部错误拒绝，不放行。
    - 成环：来源只在另存时写一次，且新标识不能已存在，现实中不会成环；人为造环时两处都按「每条只走一次」截断，不死循环。
    - 用已有版本另起一条新分支：上传对已存在的版本一律以 `ancestry` 拒绝，只有另存能带走已推送的版本。
  - 仍挡不住的是在新分支上手工重做同样的修改，这是固有限制，不在本条范围。
  - 撤销仍只认自己这条分支上的退回修改（`blockers()`），与撤销加载只读自己这条分支一致。
  - 详情里多出的来源分支名与变更请求标题只返回给调用者，读取投影对有 read 的成员本来都可见，没有新的暴露。
- 验证：
  - 原探针 `tmp/review-262/repro/fork-bypass.repro.spec.ts` 按原样复跑，两条都在另存出的分支一键合并时以 `review`（「存在未解除的退回修改」）失败，即缺陷不再出现。
  - 新写的复核探针 `tmp/review-262/repro/verify-fork-lineage.repro.spec.ts` 4 条全部通过，输出要点：
    - `{"case":"withdrawn-fork","one":"review",…,"two":"review","afterDismiss":"thread","afterResolve":"success"}`，详情带 `taskId: "tiaojia"`、`branch: "调价"`；
    - `{"case":"in-review-fork","direct":"review","viaPr":"review"}`；
    - `{"case":"fork-from-base","code":"review"}`；
    - `{"case":"broken-chain","ghost":"internal:The origin branch ghost of copy was not preloaded","cycle":"review"}`。
  - 真实 PostgreSQL：`src/server/submit.integration.spec.ts` 7 passed，含「AC#14 的服务端部分……」（命令同上一条复核事件）。
  - 修复事件写的回归先红后绿，没有用旧代码重跑，以原探针在发现快照 `42b84bd3` 上的结果为对照。
  - 没有重跑 lint、构建与全栈 e2e（本次复核不跑 nx 目标），以修复事件的记录为准。
- 剩余事项：无。来源链深度不设上限，合并在持有主干排他锁期间逐级读来源链，这是另一个根因，另记 RV-01a239c809df74599b501219fa5b274d。状态只对本快照成立，不代表已经合入 main。
