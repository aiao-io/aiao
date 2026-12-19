---
id: US-337
title: 合并规则的审批阶段带前置：阶段按 after 并行，所需人数上限 100，指定审核人须持有 review
status: Backlog
priority: High
epic: epic-017-pr-only-team-data
created: 2026-12-19
updated: 2026-12-19
tags: [collaboration, supabase, team, review, policy, admin]
---

# 用户故事：审批阶段带前置

## 作为/我想要/以便

**作为** 配置多级审批的团队数据应用开发者（Admin：业务与财务两个阶段可以同时审，法务等两者都过了再审）
**我想要** 合并规则里的每个审批阶段有自己的标识与前置阶段（`after`），没有前置的阶段可以同时入座；所需人数上限 100；指定的审核人在设规则时必须是持有 review 的成员
**以便** 并行的审批不被平台改成先后，Admin 现有的主干保护配置原样搬上平台

## 立项

Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法) 第 6 项（owner 拍板）：平台加阶段前置、人数上限与审核人校验，[ADMIN-US-263](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-264](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-264-keep-approvals-on-clean-advance.md) 的行为不变。本故事是 [ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md) 阶段 C 的前置（AC#8）。

## Admin 踩到的症状

- 平台的阶段严格先后：后面的阶段在前面的凑齐之前收不到批准，报 `stage_waiting`。Admin 的阶段按前置图并行，新加的阶段默认不等任何阶段（[ADMIN-US-243](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md) 的配置页）；照平台现状搬过去，现有规则只能压成一条线，用户会看到以前没有的 `stage_waiting` 拒绝。
- 平台所需人数上限 20，Admin 是 100；平台不校验指定审核人，Admin 要求是有效且持有 review 的成员（`membership.ts` 的 `assertStages`）。

## 现状

1. [`TeamApprovalStage`](../../../packages/rx-plugin-team/src/pull-protocol.ts) 只有名字、所需人数与可选的指定审核人，没有标识与前置。
2. [`parseTeamMergePolicy`](../../../packages/rx-plugin-team/src/server/pull-parse.ts) 用同一个 `stageLimit`（20）限制所需人数与阶段个数，不看指定审核人是不是成员。
3. 批准的归入在 [`seatFor()`](../../../packages/rx-plugin-team/src/pull-rules.ts)：先看指定名单，再看最早没凑齐的阶段，遇到第一个没凑齐的阶段就停，所以后面的阶段要等前面的；[`teamStageWaiting`](../../../packages/rx-plugin-team/src/pull-rules.ts) 据此给出 `stage_waiting`。

## 范围边界

### In Scope

- **阶段标识与前置**：每个阶段带不重复的标识与 `after`（前置阶段的标识列表）；`after` 只能引用排在它前面的阶段（不会成环）。批准归入一个阶段，要求它的前置都已凑齐；没有前置的阶段同时入座。
- **人数上限 100**；阶段个数的上限不变。
- **设规则时校验指定审核人**：必须是有效且持有 review 的成员，不合格的列出来整笔拒绝；之后审核人失去 review，按 US-322 的规则他的批准不计数，规则本身不失效。
- **旧规则兼容**：已登记的、阶段没有标识与 `after` 的规则读出时按先后推出（每个阶段的前置是前一个），行为与今天相同；默认规则不变。
- 档位推导（`teamProtectionOf`）、保留已有批准的开关、回避名单与批准随权限代次失效都不变。
- 类型只在主入口一份，三端绑定 `useTeamPull` 的阶段进度带标识与前置，三端用同一份类型。

### Out of Scope

- 主干保护的配置界面：应用自己做（US-322 Out of Scope）。
- 阶段之间的「或」关系、按记录或字段分配审核人。

## 验收标准

| #   | 前置条件                                                   | 操作                                                                 | 预期结果                                                                                                | 状态 |
| --- | ---------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 规则有业务、财务两个阶段，两者的 `after` 都为空，各需 1 人 | 财务阶段的审核人先批准，业务阶段的审核人后批准                       | 两次批准都被接受、各归入自己的阶段，没有 `stage_waiting`；两者都凑齐之后可以合并                        | ⬜   |
| 2   | 再加一个法务阶段，`after` 为业务与财务                     | 只有业务凑齐时法务审核人批准；财务也凑齐之后法务审核人再批准         | 前者 `blocked`（`stage_waiting`），写明在等财务；后者被接受                                             | ⬜   |
| 3   | 管理员设规则                                               | `after` 引用不存在的阶段、引用自身、引用排在后面的阶段；阶段标识重复 | 都以 `invalid` 拒绝，写明出问题的阶段；规则版本不变                                                     | ⬜   |
| 4   | 同上                                                       | 所需人数设为 100；再设为 101                                         | 前者成功；后者以 `invalid` 拒绝                                                                         | ⬜   |
| 5   | 同上                                                       | 指定审核人里有非成员、已停用的成员、没有 review 的成员               | 以 `invalid` 拒绝，逐个列出不合格的审核人；全是合格成员时成功                                           | ⬜   |
| 6   | 规则已生效，指定审核人之后被撤掉 review                    | 他批准；读 PR 的阶段进度                                             | 他的批准不计数（权限代次）；规则仍然有效，阶段进度显示这个阶段还缺人                                    | ⬜   |
| 7   | 一个工作台的规则在本故事之前登记（阶段没有标识与 `after`） | 读规则；按 US-322 AC#9 的场景走一遍                                  | 读出的阶段带推导出的标识与前置（每个阶段等前一个），行为与今天相同；US-322 的单测与真栈用例不改断言通过 | ⬜   |
| 8   | 打开保留已有批准；规则带并行阶段                           | 主干无冲突前进后重新生成候选                                         | 沿用规则与 US-322 相同（规则版本不变才沿用），并行阶段各自的批准归属照旧                                | ⬜   |
| 9   | Angular / React / Vue                                      | 经三端 `useTeamPull` 读 AC#2 的 PR                                   | 阶段进度带标识、前置与「在等哪些阶段」，三端同名同断言                                                  | ⬜   |
| 10  | 一次性 Supabase 栈，Node 与 Edge Function 两个入口         | 两个入口各跑一遍 AC#1～#5                                            | 结论一致                                                                                                | ⬜   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：待实现。复验入口：`pnpm nx test rx-plugin-team`（`pull-rules.spec.ts`、`pull-parse` 相关用例）、`pnpm nx run rx-plugin-team:test-stack`，三端 `pnpm nx test rx-plugin-team-angular`、`rx-plugin-team-react`、`rx-plugin-team-vue`。Admin 一侧由 ADMIN-US-290 AC#8 验收。

## 技术笔记

- **归入规则**：沿用 Admin `approval.ts` 的 `seatFor` 顺序——先指定名单，再按阶段顺序找第一个「前置都已凑齐、自己还没凑齐」的阶段；同一个人只归入一个阶段。`stage_waiting` 的细节列出这名审核人能进的阶段在等哪些前置。
- **校验审核人要读成员行**：设规则的命令已经按 US-322 的锁顺序锁团队行，读指定审核人的成员行沿用 `FOR SHARE`。
- **要改的文件**：`src/pull-protocol.ts`（`TeamApprovalStage`、`TeamStageProgress`）、`src/pull-rules.ts`（`seatFor()`、`teamStageWaiting`、审核聚合）、`src/server/pull-parse.ts`（解析与上限）、`src/server/pull-engine.ts`（`setTeamMergePolicy` 校验审核人；读旧规则时推导前置）、`src/server/pull-view.ts`、`rx-plugin-team-{angular,react,vue}/src/use-team-pull.ts`（类型随主入口）、`src/testing/memory-team-database.ts`、`README.md` 与 `website/docs/adapters/supabase.md`（及英文版）。

## References

- [epic-017 仅经 PR 的团队数据](../../epics/epic-017-pr-only-team-data.md)（已冻结的决策第 3 条：审批阶段由应用按工作台配置）
- [US-322 仅经 PR 写入](US-322-pr-only-write-mode.md)
- Admin [D-42](../../../rx-admin-template/requirements/decisions.md#d-42协作服务端迁到平台的做法)、[ADMIN-US-243](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-290](../../../rx-admin-template/requirements/stories/collaboration/ADMIN-US-290-collaboration-on-platform-team.md)
- Admin [协作契约 C10](../../../rx-admin-template/requirements/collaboration-contract.md#c10主干保护与直接推送)
