---
id: US-042
title: 从此设备移除此账户数据：dropStorage 登记为受支持的移除入口，按身份移除本机的全部库
status: Backlog
priority: High
epic: epic-015-identity-scoped-sync
created: 2026-12-01
updated: 2026-12-18
tags: [core, identity, device-data, storage, admin]
---

# 用户故事：从此设备移除此账户数据

## 作为/我想要/以便

**作为** 每个身份一个本地库（[US-035](US-035-identity-bound-local-database.md)）、还按空间或用途另开多个库的应用开发者
**我想要** 平台提供受支持的移除入口：删掉一个库的存储（`dropStorage()`），以及一次移除某个身份在此设备上的全部库
**以便** 「从此设备移除此账户数据」不靠一个挂在只读检出位名下、可能被撤的入口，也不必在应用里自己按库名删存储

## 立项

[ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md) 平台缺口 13「适配器 dropStorage 登记为受支持的移除入口」（不验证；ADMIN-US-236 的「释放后可删」随 V3 观测，本轮未测）。本故事认领 [epic-015](../../epics/epic-015-identity-scoped-sync.md) 目标「本机数据按账号隔离」里「从此设备移除此账户数据」这一半（含工作台库的移除），并随之冻结 epic-015 待冻结的决策 2。

2026-12-18 owner 排进 [roadmap 批次 23](../../roadmap.md#批次-23supabase-适配器与-admin-协作包) 副线（连同 US-242、US-243），同日按 Admin 的做法冻结决策 2 的前三项（见范围边界）。

## Admin 踩到的症状

- [ADMIN-US-234](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-234-device-only-content-protection.md) 的「此设备上的数据」与移除（AC#5～AC#7）、[ADMIN-US-236](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-236-local-copy-self-check-repair.md) 的重修复（删掉本机副本重新拉取）、[ADMIN-US-267](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md) 的清除旧工作台库，都调用 `dropStorage()`。
- 这个入口挂在 [US-313](../collaboration/US-313-read-only-checkout.md)（只读检出位）名下，是为关闭与回收快照库加的；US-313 写明 1.0 首发前评估是否撤掉快照库路径。撤掉时这三处一起失去依据。

## 平台交付前 Admin 的做法

在根需求登记前仍调用该入口；若被撤，ADMIN-US-234 的「此设备上的数据」与移除（AC#5～AC#7）、ADMIN-US-236 的重修复、ADMIN-US-267 的清除保持未交付，不自写按库名删除。保留策略作为 epic-015 待冻结决策 2 的输入：不自动清理，保留到用户在「此设备上的数据」手动移除（ADMIN-US-234）。

## 现状

1. **入口存在，但归属是快照库。** [`AiaoRxAdapter`](../../../packages/rx/src/rx-adapter.ts) 的 `dropStorage?()` 与 `canDropStorage?()` 是可选方法，首批六个后端为只读检出位的快照库实现（US-313 设计决定 7）。
2. **快照库路径可能被撤。** US-313「消费边界与扩展准入」：快照库这条路径（含六个后端的 `dropStorage()`）还没有发布，1.0 首发前评估是否撤掉。
3. **没有按身份移除的编排。** US-035 认领了库名与打开时的身份核对，[US-237](../adapter/US-237-supabase-session-layer.md) 认领了多标签页的身份变化广播，两者都把「从此设备移除此账户数据」写在范围外。

## 范围边界

### In Scope

- `dropStorage()` / `canDropStorage()` 登记为受支持的公开 API，文档与 api-baseline 不再挂在只读检出位名下；US-313 撤掉快照库路径时它们保留。
- 按身份移除：给定一个身份，移除它在此设备上的全部库（主库、各空间或用途的库、工作台库）。先让各标签页释放连接（广播），全部释放后再删；有标签页不释放时整次拒绝并说明是哪个库，不删一半。
- 有待推送内容时返回明确结果，由调用方确认后再删；其他身份的库不动。
- 按 epic-015 决策 2 已冻结的三项实现（照 Admin ADMIN-US-234 的做法）：平台不自动清理，锁定后的本机数据一直保留到用户手动移除；没有待推送内容也不自动清理；共享设备退出即清理不作平台默认，由应用决定是否调用按身份移除。

### Out of Scope

- 备份导出规则（决策 2 的另一项）：随 [US-217](../adapter/US-217-local-database-backup-restore.md) / [US-040](US-040-restore-identity-binding.md) 一线另定。
- 按库读取占用、不建库判断存在：[US-242](../adapter/US-242-per-database-storage-usage.md)、[US-243](../adapter/US-243-local-database-exists-without-creating.md)。

## 验收标准

| #   | 前置条件                                                 | 操作                      | 预期结果                                                                       | 状态 |
| --- | -------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------ | ---- |
| 1   | 公开 API 基线与文档                                      | 查 `dropStorage()` 的归属 | 作为受支持的移除入口登记，不依赖只读检出位；撤掉快照库路径不影响它             | ⬜   |
| 2   | 身份 A 在此设备上有主库与两个按用途的库，身份 B 有一个库 | 移除 A 的数据             | A 的全部库的存储都删掉；B 的库不动                                             | ⬜   |
| 3   | 另一个标签页正连着 A 的一个库                            | 移除 A 的数据             | 那个标签页收到广播并释放连接后删除；不释放时整次拒绝并说明是哪个库，一个也不删 | ⬜   |
| 4   | A 的某个库有待推送内容                                   | 移除 A 的数据，不带确认   | 返回明确结果列出有待推送内容的库，不删；带确认再调用才删                       | ⬜   |
| 5   | 六个 SQLite 系后端与 PGlite                              | 跑 AC#2～AC#4 同一组用例  | 结论一致                                                                       | ⬜   |
| 6   | epic-015 待冻结的决策 2                                  | 本故事开工前              | 保留时长、自动清理条件、共享设备退出即清理三项冻结并写进 epic-015              | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- AC#6：[epic-015「待冻结的决策」第 2 条](../../epics/epic-015-identity-scoped-sync.md#待冻结的决策)写明三项的结论。
- AC#1～#5：待实现。

## 技术笔记

- 「有没有待推送内容」对不同的同步方式口径不同：日志同步看待推队列，提交交换看未上传的提交与未提交的工作树。平台只报告它知道的（变更日志里未推送的行、未提交的工作树条目），使用方协议特有的状态由调用方补充判断。
- 广播释放复用 US-237 的身份变化广播通道，不另开一条。

## 实现文件

- `packages/rx/src/rx-adapter.ts` — `dropStorage()` / `canDropStorage()` 的公开登记
- `packages/rx/src/` 身份与本机库的编排（与 US-035 同处）— 按身份移除
- `requirements/api-baseline/` — 公开 API 基线
- 六个 SQLite 系后端与 `packages/rx-adapter-pglite/` 的 `drop-storage.spec.ts` — 沿用并补按身份移除的用例

## References

- [ADMIN-US-226](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-226-tech-validation-platform-gap-stories.md)：缺口 13
- [US-313 只读检出位：消费边界与扩展准入](../collaboration/US-313-read-only-checkout.md#消费边界与扩展准入)
- [US-035 每个身份一个本地库](US-035-identity-bound-local-database.md)、[US-237 Supabase 会话层](../adapter/US-237-supabase-session-layer.md)
