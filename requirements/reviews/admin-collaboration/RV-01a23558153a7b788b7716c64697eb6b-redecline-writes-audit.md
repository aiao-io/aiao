---
id: RV-01a23558153a7b788b7716c64697eb6b
title: '已拒绝邀请的重复拒绝每次都写审计与回执并推进修订号，非成员可无限追加'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors:
  [
    'rxdb-admin-template/packages/collaboration/src/server/membership.ts#decline',
    'rxdb-admin-template/packages/collaboration/src/server/engine.ts#execute'
  ]
affected_projects: []
related_findings: []
found_on_branch: 'refs/heads/admin-template'
found_view: worktree
found_snapshot: '22612170a8cab6a65b5e1777b6066c9037176b63'
found_range: project
found_base: null
created: 2026-12-02
updated: 2026-12-03
pr: null
---

# RV-01a23558153a7b788b7716c64697eb6b：已拒绝邀请的重复拒绝每次都写审计与回执并推进修订号，非成员可无限追加

## 问题与影响

拒绝邀请命令对非成员免去「先有 read」检查（ADMIN-US-245）。邀请已经是已拒绝时，同一受邀人换一个新的操作号再发拒绝，`decline()` 按设计「按邀请状态返回原结果」，不改状态、不发通知；但引擎随后照常给这次空操作追加一条 `decline_invite` 审计、一条回执，并把工作台修订号加一。PostgreSQL 写回据此做一次过期回执清理、更新版本行，并向 `collab:<团队>:<应用>` 频道广播一条 `audit` 类失效通知，在线成员各自重读一次工作区行。重放分支排在有效期判断之前，邀请过期之后照样如此。

后果：

- 持有已拒绝邀请的链接、且登录邮箱与受邀邮箱一致的人（他还不是成员）可以用脚本无限追加工作台审计行与回执行，每一次都让全体在线成员收到一次失效广播。免去 read 检查之后，这是非成员唯一一条「不改变任何业务状态却能写入工作台」的路径：接受被拒时整笔回滚，什么都不写；首次拒绝只生效一次。
- 正常界面上也会多记：两个标签页都停在可加入的卡片上，先后点「确认拒绝」，第二个拿到成功，审计里出现两条拒绝邀请，与 AC#3「审计有一条拒绝邀请」、AC#11「拒绝只生效一次」的口径不一致。

级别依据：只有受邀邮箱的持有者拿着那份已拒绝的链接才能触发，不改成员关系与邀请状态，管理员撤销这份邀请即可止住（撤销之后再拒绝按失效被拒，不写入），因此记 P2（少见路径上的审计失真与写放大），不是 P1。

## 证据与根因

证据快照：工作区树 `22612170a8cab6a65b5e1777b6066c9037176b63`，基于 HEAD `6c3eda31694eb304f985ecb647de1222858c1385` 加未提交改动。下列文件的工作区 blob（`git hash-object`，未写入对象库）：`membership.ts` `8db3f3817cb177cfeff890531f926bdd87820505`、`engine.ts` `6acb1e3d24e73f395829c40db0c8f2336c540fdb`、`pg-workspace.ts` `7950a4fdcb93aa5f028cc7f15e3ff27f05328fbc`、`invitations.spec.ts` `1b1fbcd6121df2406e32cb69c7c44bf206178482`。

调用链：

1. `rxdb-admin-template/packages/collaboration/src/server/engine.ts:156`：`decline_invite` 属于 `fromInvitee`，不做 `authorize(read)`；`engine.ts:157-158` 只有操作号相同才走回执。
2. `rxdb-admin-template/packages/collaboration/src/server/membership.ts:254-256`：身份核对（`invitationOf()`）通过后，`if (invitation.state === 'declined') return result;` 直接返回，不改状态、不发通知，也没有把「这是空操作」告诉引擎；这一行在 `demandUsable()`（`membership.ts:257`）之前，有效期不参与。
3. `rxdb-admin-template/packages/collaboration/src/server/engine.ts:169-184`：`next.audit.push(...)`、`next.receipts[command.operationId] = ...`、`next.revision++` 对每一次不走回执的执行都无条件发生。
4. `rxdb-admin-template/packages/collaboration/src/server/state-changes.ts:165` 因修订号变化判 `revised`；`rxdb-admin-template/packages/collaboration/src/server/pg-workspace.ts:438-442` 写审计与回执之后进入 `sweep()` 与 `publish()`；`pg-workspace.ts:449` 起更新版本行并广播；`rxdb-admin-template/packages/collaboration/src/server/signal.ts:37` 把这次变化标成 `audit` 类。

复现（临时探针，跑完已删除）：在内存工作台（`MemoryWorkspace`，与 PostgreSQL 跑同一份引擎）上由管理员 `invite`，受邀人以 `op-0` 拒绝，再以 `op-1`～`op-5` 各拒绝一次。结果：`decline_invite` 审计 6 条，修订号 +5，回执 +5，通知 +0；最后一次写回的局部差异 `revised: true`，`broadcastOf()` 给出 `{"kinds":["audit"],"prIds":[],"noticeUserIds":[]}`。把时钟拨到邀请过期之后 30 天再以新操作号拒绝一次，审计仍 +1，受邀人仍不是成员。

测试缺口：`rxdb-admin-template/packages/collaboration/src/server/invitations.spec.ts:227-238` 的注释写「新的操作 ID……不再产生通知与状态变化」，断言只覆盖通知条数与邀请状态，没有断言审计条数、回执与修订号不变，所以现有用例对这个问题是绿的。

## 修复方向

- 已拒绝邀请的状态重放改成纯读：仍返回 `{ invitationId }`，但不追加审计与回执、不推进修订号（例如成员命令给出「无变化」的结果，引擎据此跳过 `engine.ts:169-184` 的三步；或引擎在写审计之前比较副本与原状态的差异）。同一操作号的重试不依赖这条回执也能得到同一结果（再走一次仍是空操作）。
- 同类模式：同一成员重复接受已接受的邀请（`membership.ts:228-229`）也每次写审计，但调用者已是成员、本来就有别的写入口，不在本条范围；修拒绝时可以一并统一。只改服务端，三端绑定与客户端不受影响。
- 回归：内存引擎上「新操作号再拒绝」断言审计条数、回执、修订号都不变；过期之后再拒绝同样不写；PostgreSQL 仓储上断言不更新版本行、不广播（`repository.integration.spec.ts`）。

## 处理记录

### EV-01a235582ef073118060f173041e4bca：发现

- 时间：2026-12-02T14:01:41+08:00
- 操作：review/independent（ADMIN-US-245 AC#18 的独立安全评审）
- 执行者：ai；anthropic/claude-opus-5-5；会话 1f51d789-ad79-4033-9dc6-215709f418dc（Claude Code 子 agent）
- 输入快照：工作区树 `22612170a8cab6a65b5e1777b6066c9037176b63`（基于 `6c3eda31694eb304f985ecb647de1222858c1385`）
- 输出快照：同输入（只写评审记录，不改代码与测试）
- 状态：未登记 → Open
- 结论：成立，见「问题与影响」与「证据与根因」。
- 验证：在 `rxdb-admin-template/packages/collaboration` 下 `npx vitest run src/server/invitations.spec.ts src/server/invitation-preview.spec.ts src/server/handler.spec.ts src/server/monitor.spec.ts src/client/invitation-card.spec.ts src/client/invitation-link.spec.ts --coverage.enabled=false`（Node 26.12.0）全部通过，现有用例不覆盖本问题；临时探针放在 `tmp/admin-review-245/`，两条用例通过、输出如上，跑完删除。
- 剩余事项：按修复方向修并补回归，再复核。

### EV-01a23a6c933377e58db5a013b0ea8fd3：修复

- 时间：2026-12-03T06:42:04+01:00
- 操作：fix
- 执行者：ai；anthropic/claude-opus-5-5；会话 ea98fc2c-7e69-40ac-a7db-930b70b2bbd8（Claude Code 主会话，执行「完成 rxdb-admin-template/requirements 的全部任务」，不是本记录的评审者）
- 输入快照：HEAD `86f9f67b5a97f3a6ac9aead0f6a17425189885be` 加本会话的未提交改动（修复前）
- 输出快照：工作区树 `247fbddb751c0e210882dadfb4611d09b47a88e8`（基于 `86f9f67b5a97f3a6ac9aead0f6a17425189885be`，含未提交改动）
- 状态：Open → Fixed
- 结论：按修复方向的第一种做法修。`rxdb-admin-template/packages/collaboration/src/server/membership.ts` 新增 `stateReplay()`：`decline()` 遇到已拒绝的邀请、`accept()` 遇到同一人已接受且仍是有效成员时，返回的原结果标为状态重放；`rxdb-admin-template/packages/collaboration/src/server/engine.ts` 的 `execute()` 在写通知、审计、回执与推进修订号之前判断，状态重放直接返回结果的副本，副本不提交。PostgreSQL 写回因修订号不变判为没有变化，不更新版本行、不清理回执、不广播。身份核对仍在前面（`invitationOf()`），不满足照旧被拒；同一操作号的重试走回执或再走一次空操作，结果相同。修复方向里「同类模式」的重复接受一并统一。只改服务端，三端与客户端不受影响。
- 验证：
  - 回归（内存引擎）：`src/server/invitations.spec.ts` 的「已拒绝的邀请再拒绝是纯读：不追加审计与回执、不推进修订号，邀请过期之后同样不写（RV-01a23558153a7b788b7716c64697eb6b）」与「同一人再接受已接受的邀请也是纯读……」，修复前红、修复后绿。
  - 回归（真实 PostgreSQL，一次性 `supabase/postgres:17.6.1.136` 容器）：`src/server/repository.integration.spec.ts` 的「re-declining an already declined invitation is a pure read: no audit, receipt, version bump or broadcast」断言版本行、审计行数、`admin_private.operations` 行数与 `realtime.messages` 里这个团队的消息数在三次再拒绝前后都不变。把 `engine.ts` 的那一行判断临时注释掉复跑即红，恢复后绿（`npx vitest run --config vitest.integration.config.mts src/server/repository.integration.spec.ts -t "re-declining"`）。
  - `npx vitest run src/server/`：30 个文件、449 条通过；改动文件 ESLint 零警告。没跑全栈 e2e。
- 剩余事项：verify。

### EV-01a23a7453807e5a9eb4a8c705b35d83：复核

- 时间：2026-12-03T06:51:34+01:00
- 操作：verify
- 执行者：ai；anthropic/claude-opus-5-5；会话 unknown（Claude Code 子 agent，由修复所在的主会话 ea98fc2c-7e69-40ac-a7db-930b70b2bbd8 派出做独立复核；本记录的复核者，没有参与修复）
- 输入快照：工作区树 `180260946b12b642ce57dddd3ae6606b4153af36`（基于 `a8e5fd8c355e62111289d9d6b5c1408299263f1e`，含未提交改动；复核期间 HEAD 由 `86f9f67b5a97f3a6ac9aead0f6a17425189885be` 前进到 `a8e5fd8c3`，新提交只改三端 `app-config.spec.ts`，与本问题无关）。复核的工作区 blob（测试前与写记录前各核对一次，未变）：`membership.ts` `36b8aff42f16c15ce22c2b580b63bf780fc551e5`、`engine.ts` `169c62a75b5576a1f9ce39f6195f8b13f9f8b3e2`、`invitations.spec.ts` `f3ad4af3a2e9f84ab5f7af5d3e3d3ba3e603627e`、`repository.integration.spec.ts` `d8967b40b7ea0436239fc61d63999abef5b0bf62`。
- 输出快照：同输入（只写复核记录，不改代码与测试）
- 状态：Fixed → Resolved
- 结论：修复有效。
  - 触发路径：`rxdb-admin-template/packages/collaboration/src/server/membership.ts` 的 `decline()` 在 `invitationOf()` 身份核对之后、`demandUsable()` 之前对已拒绝的邀请 `return replay(result)`，有效期不影响；`accept()` 对同一人已接受且仍有效的成员同样打标。`src/server/engine.ts` 的 `execute()` 在 `demand(result, …)` 之后、通用通知、审计、回执、`revision++` 与 `Object.assign(state, next)` 之前 `if (stateReplay(result)) return …`，副本不提交。`replays` 是模块内的 WeakSet，只有这两处打标，其余命令不受影响；返回给调用方的是 `structuredClone` 副本。
  - 写回链：`src/server/service.ts` 的 `runCommand()` 按 `stateChanges(before, state)` 写回，状态未变时各列表为空、`revised: false`；`src/server/pg-workspace.ts` 的 `save()` 在 `!changes.revised` 时不进 `sweep()` 与 `publish()`，不更新版本行、不清理回执、不广播。`effects` 是 `noEffects()`（成员命令不接收 `run`），没有提交或共享记录写入。
  - 其他写入口：免去 read 检查的只有 `accept_invite` 与 `decline_invite`（`engine.ts` 的 `fromInvitee`）；`src/server/handler.ts` 对这两条命令只多一次向 Auth 确认邮箱，不写库；`public.admin_invitation_preview()` 是 `STABLE` 只读函数；同一操作号的重试走 `receipt()`，只读。非成员剩下的路径（接受或拒绝已撤销、已过期、已被他人接受、邀请人失权的邀请）都在 `demandUsable()` 抛错，整笔回滚。没有发现其他对空操作写审计、回执或推进修订号的路径。
  - 回归测试能区分修复前后：在临时目录复制一份工作区的协作包（不动仓库），只删掉 `engine.ts` 的 `if (stateReplay(result)) return …` 一行，修复事件列出的两条内存用例都红（「再拒绝」期望 `decline_invite` 审计 1 条、实得 5 条；「再接受」状态不再相等）；复制件恢复原样后同一组用例全绿，临时目录已删除。PostgreSQL 用例的 `command()` 每次生成新操作号，断言版本行、审计行数、`admin_private.operations` 行数与 `realtime.messages` 消息数在三次再拒绝前后不变，修复前这几项都会增长，断言本身即可区分；没有在真实库上另做变异复跑（修复事件记录过这一步）。
- 验证：
  - `rxdb-admin-template/packages/collaboration` 下 `npx vitest run src/server/invitations.spec.ts src/client/account-menu.spec.ts src/auth.spec.ts --coverage.enabled=false`（Node 26.13.1）：3 个文件、40 条通过，其中 `invitations.spec.ts` 22 条。
  - `npx vitest run --config vitest.integration.config.mts src/server/repository.integration.spec.ts -t "re-declining" --coverage.enabled=false`（一次性 `supabase/postgres:17.6.1.136` 容器）：1 条通过、34 条按过滤跳过；跑完容器已移除。
  - `membership.ts`、`engine.ts` 与两份用例 `npx eslint --max-warnings=0` 零问题。
  - 没跑 Playwright / e2e，也没跑全量 `src/server/`。
- 剩余事项：无。状态只对上述快照成立，不表示已合入 main。
