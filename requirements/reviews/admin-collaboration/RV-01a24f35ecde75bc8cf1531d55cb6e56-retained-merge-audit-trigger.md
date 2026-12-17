---
id: RV-01a24f35ecde75bc8cf1531d55cb6e56
title: '沿用批准时审计摘要遗漏合并方式'
project: 'admin-collaboration'
status: Resolved
severity: 'P2'
anchors: ['rxdb-admin-template/packages/collaboration/src/client/audit-text.ts#mergeSentence']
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

# RV-01a24f35ecde75bc8cf1531d55cb6e56：沿用批准时审计摘要遗漏合并方式

## 问题与影响

开启保留批准的工作台使用批准并合并或自动合并时，审计摘要在有沿用记录的条件下遗漏合并方式。自动合并的摘要还会遗漏开启人。

## 证据与根因

在 `f1671e04facb36218e1f62990a154aa214e018cc` 的 `rxdb-admin-template/packages/collaboration/src/client/audit-text.ts:347`，`mergeSentence()` 发现有沿用的批准后立即返回摘要，后续读取 `trigger` 并呈现合并方式的代码不会运行。数据库写下的触发方式与合并人仍在结果里。

## 修复方向

审计摘要同时写明合并方式、实际采用的预览与沿用批准的预览。自动合并保留开启人。

## 处理记录

### EV-01a24f35ecde75bc8cf1531d55cb6e56：发现

- 时间：2026-12-07T14:34:23+08:00
- 操作：review/independent
- 执行者：ai，openai/gpt-6.2-sol，会话 01a24dc7-7347-7542-ba58-01a9602a6ff4
- 输入快照：`f1671e04facb36218e1f62990a154aa214e018cc`
- 输出快照：`f1671e04facb36218e1f62990a154aa214e018cc`
- 状态：未登记 → Open
- 结论：沿用来源的文案覆盖原有合并方式。
- 验证：`admin-collaboration:test` 的 `src/client/audit-text.spec.ts` 新增场景修复前失败。自动合并摘要缺少合并方式与开启人。
- 剩余事项：复验普通合并、批准并合并与自动合并的审计文本。

### EV-01a24f39ab947f2bbd25583b14c6fe1c：修复

- 时间：2026-12-07T14:38:29+08:00
- 操作：fix
- 执行者：ai，openai/gpt-6.2-sol，会话 01a24dc7-7347-7542-ba58-01a9602a6ff4
- 输入快照：`f1671e04facb36218e1f62990a154aa214e018cc`
- 输出快照：`f23fc8a1301e1c45a24aa4067bec1c8148d37037`
- 状态：Open → Fixed
- 结论：`audit-text.ts` 在沿用批准的情况下呈现批准并合并或自动合并。自动合并继续显示开启人。
- 验证：`admin-collaboration:test` 定向 146 项通过，包括审计摘要两种触发方式，以及中文和英文的词条门禁。
- 剩余事项：对照冻结快照复核。

### EV-01a24f3db5367051a45698fdd7287b66：复核

- 时间：2026-12-07T14:42:53+08:00
- 操作：verify
- 执行者：ai，openai/gpt-6.2-sol，会话 01a24dc7-7347-7542-ba58-01a9602a6ff4
- 输入快照：`7780fad0b0149ce54b3d92fdcfac0c3c41888805`
- 输出快照：`7780fad0b0149ce54b3d92fdcfac0c3c41888805`
- 状态：Fixed → Resolved
- 结论：普通合并、批准并合并、自动合并都保留原预览与合并预览。开启人只出现在自动合并文案。
- 验证：复跑 `audit-text.spec.ts`、`messages.spec.ts`。定向共 157 项通过，两种方式的沿用文案与默认的审计文案均通过。
- 剩余事项：无。
