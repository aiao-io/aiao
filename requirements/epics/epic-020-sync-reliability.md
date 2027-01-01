---
id: epic-020-sync-reliability
status: Backlog
startDate: TBD
targetDate: TBD
owner: jimmy
---

# 同步数据长期可靠

## 愿景

多设备、多人长期使用同一份数据时，用户写的东西不会不声不响地没了，数据库不会越用越慢，换一个后端也有明确的依据。

## 为什么单列一个 Epic

[epic-002](epic-002-data-sync.md) 交付了同步本身，已经关闭；[epic-015](epic-015-identity-scoped-sync.md) 管的是谁能看到哪些数据。剩下的缺口都是用久了才出现的：冲突没有地方存、日志只增不减、协议只写在代码里、加密字段不能同步。它们不属于上面任何一个。

进入本 Epic 的判据：同步今天能跑通，但时间一长、设备一多就会丢内容、变慢或没法维护。新增一种同步能力（新的同步方式、新的后端）不在其中。

## 立项

2026-12-31 owner 按架构分析的建议立项，次序见[路线图](../roadmap.md#下一步已准入按顺序)。

## 目标

- [ ] 冲突存得下来，由用户逐条裁决，拉取不因为一条冲突停住（[US-346](../stories/collaboration/US-346-pending-conflicts-manual-resolution.md)）
- [ ] 变更日志与历史能清理，应用知道它们占多大（[US-347](../stories/collaboration/US-347-change-log-and-history-cleanup.md)）
- [ ] 同步协议有与后端无关的规范，远端适配器与测试替身跑同一套用例（[US-254](../stories/adapter/US-254-sync-protocol-spec-and-conformance.md)）
- [ ] 加密字段能同步，换设备之后解得开（[US-918](../stories/future/US-918-field-encryption-with-sync.md)，立项池）

## 故事

> 本清单只列范围，**不带状态**。状态见 [status-overview](../status-overview.md)（真相源是各 story 的 YAML `status`）。

- [US-346 同步冲突存得下来，由用户逐条裁决](../stories/collaboration/US-346-pending-conflicts-manual-resolution.md) (High)
- [US-347 变更日志与历史能清理，不再只增不减](../stories/collaboration/US-347-change-log-and-history-cleanup.md) (Medium)
- [US-254 同步协议写成规范，配一套远端适配器都要过的用例](../stories/adapter/US-254-sync-protocol-spec-and-conformance.md) (Low)
- [US-918 加密字段也能同步，换设备之后解得开](../stories/future/US-918-field-encryption-with-sync.md) (Medium) — 立项池

## 要 owner 先定的

都来自 [LiveStore 调研](../livestore-research.md)「P1：按 git 的方式处理同步冲突」，不挡 US-346，挡它之后的「工作树合并状态」：

- 同步要不要不再弄脏工作树。
- 没有冲突的合并要不要自动提交。

## 非目标

- 第二个支持完整同步的后端：US-254 做完之后再决定
- 逐字合并的协同编辑（CRDT）
- 改变默认的冲突规则：仍是按字段合并、后改的算数
