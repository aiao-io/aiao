---
id: ADMIN-US-212
title: 有权限合并与原子提交
status: Done
priority: High
epic: ADMIN-EPIC-003
created: 2026-11-16
updated: 2026-11-30
tags: [admin, data-pr, merge, audit, transaction, collaboration]
dependsOn: [ADMIN-US-203, ADMIN-US-209, ADMIN-US-211]
capabilities: [rxdb:US-203, rxdb:US-218, rxdb:US-224]
---

# 用户故事：有权限合并与原子提交

## 作为/我想要/以便

**作为** 具有合并权的团队成员
**我想要** 在所有条件满足后把数据 PR 合并到共享数据
**以便** 让团队获得一个可追溯、不可部分成功的共享数据版本。

## 范围边界

### In Scope

- 合并按钮和服务端操作同时检查团队内的合并权、PR 状态、来源当前版本、目标头版本、检查、冲突、必须处理的讨论和团队审批规则。
- 服务端原子验证会话、权限、当前候选、来源/目标头、规则、审核聚合及线程，写入与获批候选完全相同的结果。
- 业务数据及级联变更日志、目标头、PR 状态、合并提交、候选关联和审计在同一事务中完成。
- 成功后目标共享版本递增，其他设备通过同步获得变更；失败、超时和重复点击不产生部分合并。
- 支持至少一名非作者审核者批准或免审批模式；免审批只跳过人数，不绕过要求修改与必须处理线程。

### Out of Scope

- 自动合并多个 PR、定时合并、回滚已发布版本的快捷按钮和跨团队合并。
- 把离线保存或草稿同步状态当作合并授权。

## 验收标准

AC#3、#11 的合并校验接受符合 ADMIN-US-264 AC#2 的有效批准。审计分别记录批准所针对的预览和实际合并的预览。 见 [ADMIN-US-264](ADMIN-US-264-keep-approvals-on-clean-advance.md#验收标准)。

| #   | 前置条件                                                      | 操作                                       | 预期结果                                                                       | 状态 |
| --- | ------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------ | ---- |
| 1   | 用户有合并权，PR 待审核且候选检查通过                         | 提交 candidateId、预期来源/目标头和幂等键  | 服务端验证 C06 全部条件，重算/核对候选后只写入该结果，不能临时换用新冲突值     | ✅   |
| 2   | PR 状态不允许、候选/规则/头过期、冲突、检查失败或存在阻塞意见 | 尝试合并                                   | 返回具体原因，共享数据、PR 和审计不发生部分变化                                | ✅   |
| 3   | 团队要求至少一人批准                                          | 只有过期、其他候选、作者本人或已撤权者批准 | 拒绝；有效非作者批准必须覆盖当前完整候选，不只覆盖来源头                       | ✅   |
| 4   | 团队免审批且用户有目标合并权                                  | 合并满足其余条件的 PR                      | 按规则允许，审计记录策略版本和合并人；要求修改或必须处理线程未解除仍拒绝       | ✅   |
| 5   | 业务、级联日志、共享头、PR、合并提交或审计任一步写入失败      | 等待请求返回                               | 整个事务回滚，无数据已变、审计缺失或头不一致的部分成功                         | ✅   |
| 6   | 合并超时重试或目标已因其他合并继续推进                        | 重发原成功请求或查询结果                   | 当前有权者获得原回执，最多一个合并版本；同幂等键不同候选/参数拒绝              | ✅   |
| 7   | 合并成功                                                      | 另一设备同步并查看历史                     | 得到相同最终结果与只读 PR，可追溯候选、批准、来源/目标和真实合并人             | ✅   |
| 8   | 设备离线或会话失效                                            | 请求合并                                   | 暂停或拒绝；恢复后重新授权，不使用缓存批准替代服务端判断                       | ✅   |
| 9   | 合并与撤权、要求修改、必需线程重开、来源追加或目标推进并发    | 交错执行事务                               | 按同一原子顺序裁决；先发生的阻塞必须生效，不存在校验通过后被并发变化绕过的窗口 | ✅   |
| 10  | 普通会话有管理员或合并权限                                    | 直接写共享表或提交伪造候选内容             | 拒绝直写和篡改；只允许通过服务端权威候选执行受控合并                           | ✅   |
| 11  | C1 已批准但选择已改为 C2，来源头仍相同                        | 携带 C1 或仅来源批准请求写入 C2            | 全部拒绝；C2 必须重检并满足当前审批策略，审计不得把 C1 批准记成覆盖 C2         | ✅   |

验收证据：engine 验证候选/头/规则/批准绑定、重试幂等和阻塞；PostgreSQL 注入失败证明共享数据/头/PR/回执/审计原子回滚，并交错合并与撤权、要求修改、线程重开、来源追加、目标推进；三端主流程完成合并，并由另一会话核对相同共享头、候选和审计。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

## 技术笔记

合并协议遵循 C06，幂等身份绑定 PR、candidateId 和实际请求参数。最终权限、审核、线程、策略、来源及目标头必须和业务写入具备一致的事务裁决顺序，不能在事务外读绿状态后直接写表。已成功请求的重试在结果读取授权后返回原回执；新的合并请求必须完整验证当前条件。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口：`rxdb-admin-template/packages/collaboration/src/server/repository.ts`、`src/server/governance.ts`、`supabase/migrations/202611160001_collaboration.sql`、`src/server/repository.integration.spec.ts`。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-US-203](ADMIN-US-203-permission-server-isolation.md)
- [ADMIN-US-209](ADMIN-US-209-review-approval.md)
- [ADMIN-US-210](ADMIN-US-210-diff-checks.md)
- [ADMIN-US-211](ADMIN-US-211-three-way-conflict-preview.md)
- [Supabase 级联删除变更日志](../../../../requirements/stories/adapter/US-224-supabase-cascade-delete-change-log.md)
- [ADMIN-EPIC-003](../../epics/ADMIN-EPIC-003.md)
