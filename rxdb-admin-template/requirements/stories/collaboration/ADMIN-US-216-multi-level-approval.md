---
id: ADMIN-US-216
title: 多级审批与可配置合并规则
status: Done
priority: Low
epic: ADMIN-EPIC-003
created: 2026-11-16
updated: 2026-12-01
tags: [admin, data-pr, approval, policy, future]
dependsOn: [ADMIN-US-209, ADMIN-US-212]
capabilities: []
---

# 用户故事：多级审批与可配置合并规则

## 作为/我想要/以便

**作为** 需要严格变更治理的团队管理员
**我想要** 配置多级、按角色或按规则触发的审批流程
**以便** 高风险数据变更在合并前得到足够的独立确认。

## 范围边界

### In Scope

- 支持多个审批阶段、并行或顺序审批，以及每阶段所需角色和人数。
- 每个阶段可指定审核人名单（`src/model.ts` 的 `Stage.reviewers`）：名单非空时只有名单内持有审核权的成员能提交该阶段的审核结果，名单为空时不限定（`src/server/governance.ts` 的 `assertStage()`）；AC#5 的「只有部分阶段审核权」即由它表达。
- 审批策略按团队配置，并在 PR 中显示当前进度。
- 延续 C04/C05：来源、目标、冲突结果或规则变化生成新候选，所有依赖旧候选的阶段批准失效；未解除的要求修改继续阻塞。
- 合并服务端根据当前策略原子判断，不接受前端拼出的“已批准”结果。

### Out of Scope

- 首版单级批准/免审批规则之外的自动风险评分、外部签名和跨团队审批。
- 复杂工作流编排器和任意脚本化审批条件。

## 验收标准

AC#3 的过期与沿用按每份预览统一裁决，各阶段使用同一组有效批准。AC#7 的规则修订由 ADMIN-US-264 承接。 见 [ADMIN-US-264](ADMIN-US-264-keep-approvals-on-clean-advance.md#验收标准)。

| #   | 前置条件                         | 操作               | 预期结果                                                                        | 状态 |
| --- | -------------------------------- | ------------------ | ------------------------------------------------------------------------------- | ---- |
| 1   | 团队配置两个顺序审批阶段         | 第一阶段完成后查看 | 第二阶段未完成仍不能合并，进度均绑定当前候选                                    | ✅   |
| 2   | 团队配置并行阶段和人数门槛       | 多人提交审核结果   | 只计入当前候选、当前有权者的有效批准；未解除的要求修改仍阻塞                    | ✅   |
| 3   | 来源、目标、冲突结果或规则变化   | 生成新候选         | 所有绑定旧候选的阶段批准失效并保留历史，不允许只重审部分内容后合并新候选        | ✅   |
| 4   | 管理员修改策略                   | 查看已有和新建 PR  | 策略版本可见，当前适用策略进入候选；旧策略结果不能授权新合并                    | ✅   |
| 5   | 用户只有部分阶段审核权           | 操作各阶段         | 仅授权阶段可操作，不能伪造完成；三端一致                                        | ✅   |
| 6   | 任何阶段或最终检查未满足         | 尝试合并           | 服务端拒绝并说明原因，业务与 PR 不变                                            | ✅   |
| 7   | 后续策略提供阶段聚合或免审批选项 | 对照基础单级规则   | 不得绕过 C04 的结果绑定或 C05 的阻塞保留/撤销审计；规则例外须另行修订故事和验收 | ✅   |

验收证据：engine 与三端浏览器分别验证顺序前置阶段、并行两人门槛、指定审核人列表及伪造阶段请求拒绝、当前候选和策略版本绑定；阶段不足不能合并，旧批准不复活，免审批也不清除要求修改或线程阻塞。复验：`pnpm nx run admin-collaboration:test`、`pnpm nx run admin-collaboration:test-integration` 与 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`。

## 技术笔记

这是首版规则之上的后续故事。阶段记录额外保存阶段和角色，但候选身份、审核历史、权限撤销及阻塞处理仍遵循 C04/C05；不引入可绕过完整候选审核的局部批准复用。

## 实现文件

本故事的产品实现位于私有包 `rxdb-admin-template/packages/collaboration/`，三端通过 `/collaboration` 路由接入同一共享 UI。具体入口：`rxdb-admin-template/packages/collaboration/src/server/governance.ts`、`src/client/admin-view.ts`、`src/client/pr-view.ts`、`src/server/engine.spec.ts`。

首版实现与验收的历史记录见 [协作实现与验收记录](../../plans/collaboration-implementation.md)；现行实现边界见[协作包 README](../../../packages/collaboration/README.md)。

## References

- [协作首版共享契约](../../collaboration-contract.md)

- [ADMIN-US-209](ADMIN-US-209-review-approval.md)
- [ADMIN-US-212](ADMIN-US-212-authorized-atomic-merge.md)
- [ADMIN-EPIC-003](../../epics/ADMIN-EPIC-003.md)
