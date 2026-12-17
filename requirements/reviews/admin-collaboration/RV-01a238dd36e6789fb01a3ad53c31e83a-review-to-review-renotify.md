---
id: RV-01a238dd36e6789fb01a3ad53c31e83a
title: '审核中的变更请求再发 pr_state 改为待审核仍被接受：不改状态却重算预览，并再次给全部审核者或合并者写「被请求审核 / 被请求合并」'
project: 'admin-collaboration'
status: Resolved
severity: 'P3'
anchors:
  [
    'rxdb-admin-template/packages/collaboration/src/server/tasks.ts#prStateGuards',
    'rxdb-admin-template/packages/collaboration/src/server/tasks.ts#prState',
    'rxdb-admin-template/packages/collaboration/src/server/discussion.ts#notifyRequested'
  ]
affected_projects: []
related_findings: []
found_on_branch: 'refs/heads/admin-template'
found_view: worktree
found_snapshot: '550449ed286c71428f8639565f7c0deac2454a38'
found_range: branch
found_base: '8131c8c4d62b7223f881043f2bea660118fc59e5'
created: 2026-12-03
updated: 2026-12-03
pr: null
---

# RV-01a238dd36e6789fb01a3ad53c31e83a：审核中的变更请求再发 pr_state 改为待审核仍被接受：不改状态却重算预览，并再次给全部审核者或合并者写「被请求审核 / 被请求合并」

## 问题与影响

ADMIN-US-262 把 `pr_state` 改为待审核定义为两种转换：已关闭的重新打开，以及发布窗口内上一版前端对草稿的请求审核；两者都在同一事务里生成合并预览，并按类别写「被请求审核」（有审批阶段时，给此刻能批准的全体成员）或「被请求合并」（无需审核时，给全体有合并权的成员）。服务端的校验没有要求变更请求此刻不是待审核：对**已经是待审核**的变更请求再发 `{ type: 'pr_state', status: 'review' }`，状态不变，但修订号加一、当前预览被替换成新算的一份（已有批准随之不再计入），并且每发一次就把这两类通知重新写给全体收件人。

谁能触发：`managePr()` 放行的人——变更请求作者（有编辑权）与任何有合并权的成员。新界面不会发这条转换（「重新打开」只给已关闭的），所以只有绕过界面直接调用时出现；修订号每次加一，调用方按回执里的新修订号循环即可。

后果：收件人是按角色选出的全体审核者或合并者，他们没有订阅、也无法退订这两类通知；一个作者或合并者可以对自己能管理的审核中变更请求无限次地刷「请你审核这条变更请求 / 请你合并这条变更请求」，每次还做一次完整的预览重算（一万条记录约 0.6 秒 CPU）。改动之前同一调用只给订阅者写一条通用通知、只清空预览。

级别依据：只有作者或合并者能触发；作废批准与重算预览本来就能经 `candidate` 做到；任何有评论权的成员也能经 `reply` 的提及给最多 100 人写通知——这条路径没有带来新的越权或数据暴露，新增的只是「按角色、不可退订」的重复通知与重算，所以记 P3（有具体后果、顺手修），不是更高一级。

## 证据与根因

证据快照：工作区树 `550449ed286c71428f8639565f7c0deac2454a38`（基于 HEAD `8131c8c4d62b7223f881043f2bea660118fc59e5` 加未提交改动），`tasks.ts` blob `ccbfc7f66a17d44484af702c16776294bc0de9e9`，`discussion.ts` blob `89168dd7b33860ae102856f4f3ba255af65fe98f`。

- `rxdb-admin-template/packages/collaboration/src/server/tasks.ts:288-302`（`prStateGuards()`）：只核对可管理、修订号、不是已合并、分支没合并、没有**别的**进行中的变更请求；没有「改为待审核时这一条此刻不是待审核」的条件。
- `rxdb-admin-template/packages/collaboration/src/server/tasks.ts:307-316`（`prState()`）：无条件 `pr.status = command.status; pr.revision++; pr.candidateId = null;`，改为待审核时接着 `generatePreview(...)` 与 `notifyRequested(...)`。
- `rxdb-admin-template/packages/collaboration/src/server/discussion.ts:97-113`（`notifyRequested()`）：有审批阶段时收件人是 `approversNow()` 的全体，无需审核时是全体有合并权的有效成员（不含作者）。
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts:168-171`：同一事件里收到类别通知的人不再收通用通知，所以每次调用的增量就是全体收件人各一条。
- 改动之前（HEAD `8131c8c4d`）的 `pr_state` 只清空预览、给订阅者写一条通用通知，不重算、不按角色扇出。

复现（临时探针 `tmp/review-262/repro/pr-state-review.repro.spec.ts`，沿用 `submit.spec.ts` 的内存工作台与角色）：甲送审 → 乙批准 → 甲连续 3 次对同一条待审核的变更请求发 `pr_state` 改为待审核。结果：状态始终是 `review`，`candidateId` 每次都换新（乙的批准不再计入），「被请求审核」从 4 条变为 16 条（admin、yi、geng、bing 各多 3 条）。

## 修复方向

- `prStateGuards()` 在改为待审核时要求这一条此刻是已关闭或草稿（例如 `demand(pr.status !== 'review', 'state', ...)`）；或者把待审核 → 待审核当作无变化，不推进修订号、不重算、不写通知。
- 补服务端用例：待审核的变更请求再发改为待审核被拒（或不产生任何写入），通知条数与当前预览不变。
- 只改服务端；新界面不发这条转换，三端绑定与客户端不受影响。

## 处理记录

### EV-01a238de7c5c7c4b8ea24fa901c6d28c：发现

- 时间：2026-12-03T06:28:00+08:00
- 操作：review/independent（ADMIN-US-262 的独立安全评审，range=branch，base=HEAD）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：工作区树 `550449ed286c71428f8639565f7c0deac2454a38`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」。
- 验证：在 `rxdb-admin-template/packages/collaboration` 下用临时配置 `tmp/review-262/repro/vitest.repro.config.mts` 跑 `../../../node_modules/.bin/vitest run --config <该配置> --coverage.enabled=false --silent=false`（Node 26.12.0），探针通过并输出 `{"before":4,"after":16,...}`；同目录下 `src/server/submit.spec.ts`、`src/approval.spec.ts`、`src/submission.spec.ts`、`src/preview.spec.ts` 48 条全部通过，现有用例不覆盖这条转换。
- 剩余事项：按修复方向修并补回归，再复核。

### EV-01a238eae102795bb53cdef6f7a3fe61：修复

- 时间：2026-12-03T06:40:00+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（ADMIN-US-262 的实现会话，不是本记录的评审者）
- 输入快照：工作区树 `550449ed286c71428f8639565f7c0deac2454a38`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：工作区树 `d3c9067e75d95f2458cc362456f44e1d22c3b114`（基于同一提交）
- 状态：Open → Fixed
- 结论：`rxdb-admin-template/packages/collaboration/src/server/tasks.ts` 的 `prStateGuards()` 在改为待审核时要求这一条此刻不是待审核，否则以 `state`（「变更请求已在审核中」）拒绝，英文词条进 `src/messages.ts`。拒绝发生在引擎的副本上，不推进修订号、不重算预览、不写通知；已关闭的重新打开与发布窗口内上一版前端对草稿的请求审核照旧接受。新界面不发这条转换，客户端与三端绑定不受影响。
- 验证：先写回归 `rxdb-admin-template/packages/collaboration/src/server/submit.spec.ts` 的「pr_state 对已经是待审核的变更请求再改为待审核被拒（state）……」（断言错误码与整个云端快照——含预览、审核记录与通知——不变），修复前红（命令被接受），修复后转绿；`pnpm nx run-many -t test lint build-server -p admin-collaboration` 通过（123 个文件、1706 条）。
- 剩余事项：verify。

### EV-01a238f00a2b7e3d94b16ab752f76118：复核

- 时间：2026-12-03T06:46:25+08:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（本记录的评审者，没有参与修复）
- 输入快照：工作区树 `f6a928edefd86f594a458efc426be60b1f61e328`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`；与修复的输出快照 `d3c9067e75d95f2458cc362456f44e1d22c3b114` 只差两条评审记录的修复事件，`tasks.ts` blob 同为 `173ac59485484008fc021805e107a5941aaa28c8`，`submit.spec.ts` blob 同为 `b92e983002d03e10121b78abca2613989aad4ca6`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效。`rxdb-admin-template/packages/collaboration/src/server/tasks.ts:296` 在 `prStateGuards()` 里拒绝待审核 → 待审核（`state`「变更请求已在审核中」）。这个函数在预读阶段（`taskPlan()`）与执行阶段都会调用，所以拒绝发生在预读三方输入之前，不重算、不写任何东西。已关闭的重新打开、上一版前端对草稿的请求审核，以及撤回都不受影响。界面上唯一发改为待审核的入口是 `pr-view.ts` 的「重新打开」，只对已关闭的出现；另外两处调用（`server/history.testing.ts:253`、`e2e/support/conflict.ts:60`）都是对刚建出的草稿，都不走这条被拒的转换。
- 验证：
  - 原探针 `tmp/review-262/repro/pr-state-review.repro.spec.ts` 按原样复跑，现在第一次再改为待审核就以「变更请求已在审核中」被拒。
  - 新写的复核探针 `tmp/review-262/repro/verify-pr-state.repro.spec.ts` 3 条全部通过：
    - 作者甲与合并者丙对审核中的那一条再改为待审核，`plan()` 与执行都以 `state` 被拒（4 次都是 `state`）；变更请求行、预览数、审核记录数、通知数、审计数与修订号都不变。
    - 撤回之后重新打开照旧：回到审核中，带新预览，写了 4 条被请求审核。
    - 草稿 → 待审核照旧接受，并带预览。
  - 探针在 `rxdb-admin-template/packages/collaboration` 下用 `tmp/review-262/repro/vitest.repro.config.mts` 跑（Node 26.12.0）。
  - 回归与相关单测：同目录下 `../../../node_modules/.bin/vitest run src/server/submit.spec.ts src/server/engine.spec.ts src/server/squash-merge.spec.ts src/server/protection-policy.spec.ts src/server/space-features.contract.spec.ts …（共 15 个文件）--coverage.enabled=false`，506 条全部通过，含修复事件写的回归。
  - 修复事件的措辞需要说明：回归用的 `snapshot()` 不直接包含通知，「通知不变」是由工作台修订号不变间接保证的——引擎只在命令成功时整体替换状态。本次探针直接核对了通知条数。
  - 没有重跑 lint、构建与全栈 e2e（本次复核不跑 nx 目标），以修复事件的记录为准。
- 剩余事项：无。状态只对本快照成立，不代表已经合入 main。
