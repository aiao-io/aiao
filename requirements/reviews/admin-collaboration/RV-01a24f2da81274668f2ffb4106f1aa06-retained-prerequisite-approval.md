---
id: RV-01a24f2da81274668f2ffb4106f1aa06
title: '曾刷新过的预览批准无法解锁后续审批阶段'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors: ['rxdb-admin-template/packages/collaboration/src/server/governance.ts#progress']
affected_projects: []
related_findings: []
found_on_branch: 'refs/heads/admin-template'
found_view: commit
found_snapshot: 'f1671e04facb36218e1f62990a154aa214e018cc'
found_range: branch
found_base: 'c4037c35e23618c0adebd957e729df015314e03b'
created: 2026-12-07
updated: 2026-12-07
pr: null
---

# RV-01a24f2da81274668f2ffb4106f1aa06：曾刷新过的预览批准无法解锁后续审批阶段

## 问题与影响

打开保留批准的工作台上，第一阶段审核者批准一份已经刷新过的预览。如果主干再次无冲突前进，后续阶段仍应允许批准。服务端会把该前置阶段判为未完成，后续审核者无法继续。本问题触发于使用多级审批与保留批准的组合。

## 证据与根因

在 `f1671e04facb36218e1f62990a154aa214e018cc` 的 `rxdb-admin-template/packages/collaboration/src/server/governance.ts:183`，`progress()` 把 `state.candidates` 交给共享归入规则。命令加载器把审核引用的历史预览基准读入 `state.approvalBases`。历史预览正文未读入时，前一份批准的预览标识与最初的批准基准不同，后续阶段因此拒绝批准。合并条件已经读取命令加载器交出的历史基准。

## 修复方向

让批准命令的阶段进度与合并条件使用同一份历史基准，并用先后两次无冲突刷新的多级审批用例核对。

## 处理记录

### EV-01a24f2da81274668f2ffb4106f1aa06：发现

- 时间：2026-12-07T14:30:27+08:00
- 操作：review/independent
- 执行者：ai，openai/gpt-6.2-sol，会话 01a24dc7-7347-7542-ba58-01a9602a6ff4
- 输入快照：`f1671e04facb36218e1f62990a154aa214e018cc`
- 输出快照：`f1671e04facb36218e1f62990a154aa214e018cc`
- 状态：未登记 → Open
- 结论：阶段进度遗漏独立读入的历史基准。
- 验证：`admin-collaboration:test` 中 `src/server/engine.spec.ts` 的「从事务的历史基准核对批准」在修复前失败。第一阶段已计入人数为 0，预期为 1。
- 剩余事项：修复并复验合并与审批阶段。

### EV-01a24f39ab4e77e68a5cdd4c026fdb79：修复

- 时间：2026-12-07T14:38:29+08:00
- 操作：fix
- 执行者：ai，openai/gpt-6.2-sol，会话 01a24dc7-7347-7542-ba58-01a9602a6ff4
- 输入快照：`f1671e04facb36218e1f62990a154aa214e018cc`
- 输出快照：`f23fc8a1301e1c45a24aa4067bec1c8148d37037`
- 状态：Open → Fixed
- 结论：`governance.ts` 从命令事务的历史基准读取阶段进度，和合并条件使用同一份来源。
- 验证：`admin-collaboration:test` 定向 146 项通过。真实 PostgreSQL 的 `auto-merge.integration.spec.ts` 15 项通过，其中两次无关主干前进后第二阶段可以批准，同字段冲突后两阶段都要重审。
- 剩余事项：对照冻结快照复核。

### EV-01a24f3db5097c61996cdf52e7776dea：复核

- 时间：2026-12-07T14:42:53+08:00
- 操作：verify
- 执行者：ai，openai/gpt-6.2-sol，会话 01a24dc7-7347-7542-ba58-01a9602a6ff4
- 输入快照：`7780fad0b0149ce54b3d92fdcfac0c3c41888805`
- 输出快照：`7780fad0b0149ce54b3d92fdcfac0c3c41888805`
- 状态：Fixed → Resolved
- 结论：已核对 `approvalGate()` 与合并条件都读取事务中的同一份历史基准。
- 验证：复跑 `engine.spec.ts`、`approval-retention.spec.ts`，定向共 157 项通过。两次主干前进后的阶段批准由 PostgreSQL 15 项回归中的多级审批场景覆盖。
- 剩余事项：无。
