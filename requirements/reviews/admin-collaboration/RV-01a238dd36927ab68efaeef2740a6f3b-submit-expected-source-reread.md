---
id: RV-01a238dd36927ab68efaeef2740a6f3b
title: '主动作的送审在确认之后重读云端分支头当 expectedSource，对话框打开期间别处推送的版本被一并送审'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors:
  [
    'rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts#SyncWorkbench.#send',
    'rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts#SyncWorkbench.#submitOnce',
    'rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts#cloudHead'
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

# RV-01a238dd36927ab68efaeef2740a6f3b：主动作的送审在确认之后重读云端分支头当 expectedSource，对话框打开期间别处推送的版本被一并送审

## 问题与影响

ADMIN-US-262 的送审命令带 `expectedSource`，服务端在分支头不是它时以 `stale` 拒绝，用意是「审核的就是用户在对话框里看到的那个版本」（故事技术笔记「服务端：送审命令」，`cloudHead()` 的 TSDoc 也写明它「也是对话框写明的截至版本」）。「我的修改」页与分支菜单里的主动作（同步工作台内核的 `submit()`）在只送审、不推送的那条路径上，打开对话框时按当时的团队页取一次云端分支头写进对话框，确认之后发送时又按**发送那一刻**的团队页重新取一次，当作 `expectedSource`。两次之间团队页被实时失效重读过，发出去的就是新的分支头，服务端的 `stale` 核对因此被客户端绕开。

触发条件：同一账号在另一个标签页或另一台设备上，趁这个对话框开着（填写标题与说明期间）推送了同一条分支。本标签页的团队页随实时广播重读，对话框不重绘，仍写着「审核的是已推送的 N 个版本，截至 〈旧头〉」，并且写明「本机还有 M 项未推送的修改，不纳入这次送审」。用户点确认，送审命令带着新头发出、被服务端接受：变更请求审核的是包含另一处刚推送的版本（往往就是对话框里明说不纳入的那些修改）的分支，审核者与无需审核档的合并者看到的内容与送审人确认的不一致。

同一故事里的另外两处做法正确，说明这里是实现分歧而不是设计：一键合并到主干（`#mergeOnce()`）只取一次分支头，对话框与命令用同一个值；变更请求页上升级前未送审那一条的「送审」（`pr-view.ts` 的 `submitDraftOnce()`）也是同一个 `task.head` 既写进对话框又当 `expectedSource`。

级别依据：要求同一账号在对话框打开期间从别处推送同一条分支，内容是送审人自己推送的，撤回即可纠正，不越权、不丢数据，所以不是 P1；但结果确实与用户确认的不一致，且让服务端为此设计的 `stale` 保护失效，属于少见路径上的行为错误，记 P2。

## 证据与根因

证据快照：工作区树 `550449ed286c71428f8639565f7c0deac2454a38`（基于 HEAD `8131c8c4d62b7223f881043f2bea660118fc59e5` 加未提交改动），`sync-workbench.ts` blob `c92308c35b4743c84637af73cca56b958d98ce2e`，`pr-view.ts` blob `5af0574ee032ae6e3b65c27be3bcb0b031aa9b00`。

- `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts:583-613`（`#submitOnce()`）：对话框入参 `head: cloudHead(controller, task)`（`:604`）在打开对话框之前求值；确认之后不推送时直接走 `#send(controller, main, answer)`。
- `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts:673-688`（`#send()`）：`expectedSource: cloudHead(controller, task)`（`:685`）在发送时重新求值，没有用对话框里写明的那个值。
- `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts:1426`（`cloudHead()`）：每次都读 `controller.snapshot` 里这条分支的 `head`，团队页重读之后即是新值。
- 对照：`sync-workbench.ts:626` 与 `:651`（`#mergeOnce()` 取一次、两处共用）；`rxdb-admin-template/packages/collaboration/src/client/pr-view.ts:363` 与 `:375`（`submitDraftOnce()` 同一个 `task.head`）。
- 服务端只能核对它收到的值：`rxdb-admin-template/packages/collaboration/src/server/tasks.ts:180` `expected(task.head, command.expectedSource)`。
- 对话框的说法：`rxdb-admin-template/packages/collaboration/src/client/submit-dialog.ts:170-173`（「本机还有 {v0} 项未推送的修改，不纳入这次送审」）与 `:197-207`（「审核的是已推送的 {v0} 个版本，截至 {v1}」）。

复现（临时探针 `tmp/review-262/repro/submit-head.repro.spec.ts`，沿用 `sync-workbench.spec.ts` 的替身）：停在已推送的分支上，替身对话框在交回之前把团队页里这条分支的头从 `remote-head` 换成 `other-tab-head`（模拟另一个标签页推送之后的实时重读）。结果：对话框收到 `head: "remote-head"`，发出的 `submit` 命令 `expectedSource: "other-tab-head"`。

现有用例的缺口：`sync-workbench.spec.ts` 的「送审（AC#1）……」只在团队页不变时断言 `expectedSource` 等于对话框的头，「收到 stale：……」只覆盖服务端先拒绝、重读之后再确认的路径，没有覆盖对话框打开期间团队页变化的情形。

## 修复方向

- `#submitOnce()` 在打开对话框之前取定分支头，传进 `#send()` 当 `expectedSource`；推送并送审时用这一轮推送确认的分支头（推送结果里的头），不在发送时重读团队页。这样团队页在对话框打开期间变化时，服务端按 `stale` 拒绝，界面按现有的 `again` 路径重读并要求再确认。
- 补内核单测：对话框打开期间团队页的分支头变化，断言发出的 `expectedSource` 仍是对话框写明的值（或服务端替身据此回 `stale` 之后再开对话框）。
- 只改协作包内核；三端经同名绑定读 `mainAction`，不需要改绑定。

## 处理记录

### EV-01a238de7c307b7cbd7d5d587be07726：发现

- 时间：2026-12-03T06:27:00+08:00
- 操作：review/independent（ADMIN-US-262 的独立安全评审，range=branch，base=HEAD）
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown
- 输入快照：工作区树 `550449ed286c71428f8639565f7c0deac2454a38`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」。
- 验证：在 `rxdb-admin-template/packages/collaboration` 下用临时配置 `tmp/review-262/repro/vitest.repro.config.mts` 跑 `../../../node_modules/.bin/vitest run --config <该配置> --coverage.enabled=false --silent=false`（Node 26.12.0），探针通过并输出 `{"shownInDialog":"remote-head","sentExpectedSource":"other-tab-head"}`；探针只放在 `tmp/review-262/repro/`，没有写进包内。
- 剩余事项：按修复方向修并补回归，再复核。

### EV-01a238eae0da770cb70f04e752bb84f5：修复

- 时间：2026-12-03T06:40:00+08:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（ADMIN-US-262 的实现会话，不是本记录的评审者）
- 输入快照：工作区树 `550449ed286c71428f8639565f7c0deac2454a38`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`）
- 输出快照：工作区树 `d3c9067e75d95f2458cc362456f44e1d22c3b114`（基于同一提交；同一检出位另有实现者在改 e2e 用例，与本问题无关）
- 状态：Open → Fixed
- 结论：`rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts` 的 `#submitOnce()` 在打开对话框之前取定云端分支头，同一个值写进对话框并交给 `#send()` 当 `expectedSource`；推送并送审时 `#pushFirst()` 交回这一轮推送确认的分支头（结果提示的 `branchHead`），`#send()` 不再在发送时重读团队页。对话框打开期间别处推送了同一条分支时，服务端按 `stale` 拒绝，界面走现有的 `again` 路径重读之后要求再确认。一键合并与变更请求页上草稿的送审本来就只取一次，未改。
- 验证：先写回归 `rxdb-admin-template/packages/collaboration/src/client/sync-workbench.spec.ts` 的「送审时对话框打开期间团队页里这条分支的头变了……」与「推送并送审：送审的 expectedSource 是这一轮推送确认的分支头……」，修复前两条都红（发出的是 `other-tab-head`），修复后转绿；`pnpm nx run-many -t test lint build-server -p admin-collaboration` 通过（123 个文件、1706 条）。没跑全栈 e2e。
- 剩余事项：verify。

### EV-01a238f00a0170199408956c9f0ef839：复核

- 时间：2026-12-03T06:46:25+08:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（本记录的评审者，没有参与修复）
- 输入快照：工作区树 `f6a928edefd86f594a458efc426be60b1f61e328`（基于 `8131c8c4d62b7223f881043f2bea660118fc59e5`；与修复的输出快照 `d3c9067e75d95f2458cc362456f44e1d22c3b114` 只差两条评审记录的修复事件，`sync-workbench.ts` blob 同为 `a0f3ce8b75d4ea560831e519eae80ba73c51f1c8`，`sync-workbench.spec.ts` blob 同为 `8cc46921923670c22f322e81d38eab740504a307`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效。`rxdb-admin-template/packages/collaboration/src/client/sync-workbench.ts:597` 在打开对话框之前取定 `head`，同一个值写进对话框（`:605`）；只送审时原样交给 `#send()` 当 `expectedSource`（`:614-615`、`:681-694`），推送并送审时用 `#pushFirst()` 交回的这一轮推送确认的分支头（`:673`，即 `pushedOutcome()` 在上传之后取的 `task.remoteHead`），`#send()` 不再读团队页。原触发路径（对话框打开期间团队页里这条分支的头被别处的推送改了）下发出的就是对话框写明的版本，服务端按 `stale` 拒绝之后走 `again`：重新取头、重开对话框并写明原因，再确认才按新头送审。一键合并（`:629`）与变更请求页上草稿的送审本来就只取一次，未受影响；三端只经同名绑定读 `mainAction`，不涉及绑定。
- 验证：
  - 原探针 `tmp/review-262/repro/submit-head.repro.spec.ts`（断言缺陷存在）按原样复跑，现在在它的缺陷断言上失败，输出 `{"shownInDialog":"remote-head","sentExpectedSource":"remote-head"}`。
  - 新写的复核探针 `tmp/review-262/repro/verify-submit-head.repro.spec.ts` 4 条全部通过：
    - 只送审时，服务端替身按团队页现值回 `stale`，两次对话框的头依次是 `remote-head`、`other-tab-head`，第二次带「分支在确认之前有了新的版本……」，两次发出的 `expectedSource` 依次是 `remote-head`、`other-tab-head`，最终送审成功；
    - 内核主动作送审升级前的草稿，发出的仍是 `remote-head`，标识是 `legacy`；
    - 推送并送审时发出的是 `pushed-head`，推送之后团队页被改成别的头也不换；
    - 推送失败时不发送审。
  - 两条探针都在 `rxdb-admin-template/packages/collaboration` 下用 `tmp/review-262/repro/vitest.repro.config.mts` 跑（Node 26.12.0）。
  - 回归与相关单测：同目录下 `../../../node_modules/.bin/vitest run src/client/sync-workbench.spec.ts src/client/pr-view.spec.ts src/client/submit-dialog.spec.ts src/client/main-action.spec.ts src/client/controller.spec.ts …（共 15 个文件）--coverage.enabled=false`，506 条全部通过，含修复事件写的两条回归。
  - 修复前两条回归是红的：没有用旧代码重跑，依据是原探针在发现快照 `550449ed` 上得到的就是同一场景的错误值。
  - 没有重跑 lint、构建与全栈 e2e（本次复核不跑 nx 目标），以修复事件的记录为准。
- 剩余事项：无。状态只对本快照成立，不代表已经合入 main。
