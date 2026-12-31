---
id: ADMIN-US-269
title: 旧 AC 连续性对照表与证据入口校验
status: Done
priority: High
epic: ADMIN-EPIC-006
created: 2026-11-30
updated: 2026-12-31
tags: [admin, collaboration, acceptance, requirements, tooling]
dependsOn: []
capabilities: []
---

# 用户故事：旧 AC 连续性对照表与证据入口校验

## 作为/我想要/以便

**作为** 模板维护者，要在每个阶段出口复验 30 条已交付故事的旧承诺
**我想要** 一张逐行对照表写明每条旧 AC 的去向与证据入口，并由门禁持续核对去向仍指向原来那条新 AC、登记的用例仍在且通过
**以便** 界面重做与新故事改稿时，保留的旧 AC 不会悄悄失去可运行的用例，接替关系也不会因新 AC 重排而静默指错

## 背景

- 交付阶段：阶段 0，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)。承接的旧验收：无。本故事不接替任何旧 AC，它产出的对照表登记其余故事各接替哪些（D-23）。它与 [ADMIN-US-225](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md) 的全栈基座评审对象与关闭条件不同，分开交付，不挡阶段 1 在基座上写用例。
- 证据会断。30 条已交付故事保持 Done（D-23），共 219 行 AC，其中 ADMIN-US-201～224 占 194 行；计划的旧故事处置表只到故事级。[ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md) 迁移协作用例、D-17 解散 /collaboration 时，哪条旧 AC 由哪条用例承载没有登记，保留的旧 AC 可能无人察觉地失去用例。
- 去向会漂。产品门禁要求 AC 从 1 连续编号（`rx-admin-template/scripts/check-requirements.mjs` 的 `checkAcs()`），新故事在阶段 1～8 的实现中删掉一条 AC，后面的编号整体前移；只按「故事 + AC 编号」指向，对照表里的行仍「存在」，却已指向另一条行为。
- 部分接替会改写旧验收。只被接替一部分的旧 AC 按 D-23 记为保留，典型是 [ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md) AC#7：元数据面保留，数据面由 [ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md) 接替。230 交付后 Realtime 恢复不再补齐数据，现有用例若仍按旧行为断言就会变红；保留部分与接替部分的证据要分开登记，校验才看得出旧验收有没有被悄悄改写。

## 范围边界

### In Scope

- 旧 AC → 新 AC 逐行对照表，覆盖全部 30 条已交付故事（219 行），放在需求目录根下并进 README 导航。
- 去向写新故事、AC 编号与该 AC 的关键短语，校验比对短语仍在那一行。
- 用例清单（对照表的证据入口列）与两项校验，证据按所在层登记，并入产品根的 `test` 目标。
- 只被接替一部分的保留行：保留部分与接替部分分别登记证据入口。

### Out of Scope

- 全栈基座、角色夹具与首批外壳用例：[ADMIN-US-225](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)；它的非零冲突合并用例由本表登记为 [ADMIN-US-211](ADMIN-US-211-three-way-conflict-preview.md) AC#3 的证据入口。
- 现有用例与 testid 的迁移清单：[ADMIN-US-228](ADMIN-US-228-terminology-switch-e2e-migration.md)。迁移清单只记现有用例标题到新标题或下线，不另存旧 AC；旧 AC 由本表的证据入口反查。
- 给旧故事加接替注记：在接替故事交付的同一个 PR 里加（D-23），本故事不改旧故事文件。
- 新增处置取值或 frontmatter 字段：不做，处置只有保留、由新 AC 接替、作废三种（D-23；计划「先定的方向」第 7 项）。

## 验收标准

| #   | 前置条件                                                                           | 操作                                                 | 预期结果                                                                                                                                                                                                                                                                | 状态 |
| --- | ---------------------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 30 条已交付故事（ADMIN-US-001～004、101、102、201～224，共 219 行 AC）的全部旧 AC  | 运行对照表校验                                       | 每条旧 AC 在对照表里恰有一行，处置是保留、由新 AC 接替、作废三者之一；接替写明新故事、AC 编号与该 AC 的关键短语，作废写明理由，只被接替一部分的处置为保留、去向列写出被接替的部分；缺行、多行、处置为空、指向不存在的故事或 AC 时校验失败，并逐条列出故事编号与 AC 编号 | ✅   |
| 2   | 一条接替行指向的新 AC 被删除，那条故事其后的 AC 编号前移，原编号上现在是另一条行为 | 运行对照表校验；把去向改到新的编号后再运行           | 第一次失败，写明旧 AC、去向的故事与编号，以及在那一行找不到的关键短语；第二次通过                                                                                                                                                                                       | ✅   |
| 3   | 对照表里处置为保留的旧 AC，以及接替它的故事尚未 Done 的旧 AC                       | 运行用例清单校验，再运行清单登记的全部证据入口       | 每条都登记了至少一个证据入口：浏览器层登记三端共用用例的文件与标题，服务端、部署与文档层登记测试文件或 Nx 目标；登记的文件、标题或 Nx 目标不存在、用例被跳过时校验失败并列出对应的旧 AC；登记的入口全部通过                                                             | ✅   |
| 4   | 一条只被接替一部分、记为保留的旧 AC，接替它那一部分的故事已 Done                   | 运行用例清单校验；再删掉其中一类证据入口后重跑       | 第一次通过：保留部分的证据入口仍在且通过，被接替部分登记了新 AC 的证据入口；第二次失败，写明旧 AC 与缺的是保留部分还是接替部分的证据入口                                                                                                                                | ✅   |
| 5   | 产品根                                                                             | 运行产品根的 `test` 目标；故意让对照表缺一行后再运行 | 两项校验随 `test` 运行，与 `requirements-check` 同级；第二次 `test` 失败并指出缺行的旧 AC                                                                                                                                                                               | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据：

- 复验入口：`pnpm nx run rx-admin-template:ac-continuity-check`（对照表与证据入口校验，`scripts/check-ac-continuity.mjs`）、`pnpm nx run rx-admin-template:ac-continuity-test`（校验器的单测，`scripts/check-ac-continuity.spec.mjs`，也可在产品根直接 `node --test scripts/check-ac-continuity.spec.mjs`）；两项都在产品根的 `test` 目标里，与 `requirements-check` 同级。
- AC#1、AC#2、AC#4、AC#5：单测文件 `scripts/check-ac-continuity.spec.mjs` 的对应用例（AC#1 缺行多行与处置非法、AC#2 去向编号前移后关键短语对不上、AC#4 部分接替缺一组即失败、AC#5 `test` 目标带上对照表校验）逐条通过；真实对照表校验通过，全部旧 AC 各有一行。
- AC#3 ✅：清单校验部分由同一单测文件的「AC#3」与「接替故事尚未 Done」两条用例覆盖，并且真实对照表登记的文件、标题与 Nx 目标全部有效（`ac-continuity-check`；接替故事已 Done 的 ADMIN-US-210 AC#1 与 ADMIN-US-211 AC#7 已登记接替部分的证据入口，指向 ADMIN-US-255 的 `e2e/shell/diff-table.spec.ts` 与 `e2e/shell/conflict-resolution.spec.ts` 用例）。「登记的入口全部通过」按层复验：
  - 三端全栈用例：`pnpm nx run rx-admin-template-fullstack-e2e:e2e -- collaboration.spec bypass-forbidden conflict-merge local-import-removed space-entities sync-group --workers=2`，六个项目与三端比对通过（覆盖登记的 `e2e/collaboration.spec.ts` 与 `e2e/shell/` 下的五个文件）。
  - 应用端用例：`pnpm nx run-many -t e2e -p rx-admin-template-react-e2e,rx-admin-template-angular-e2e,rx-admin-template-vue-e2e --parallel=1`（`apps/react-e2e/src/` 下登记的用例，三端共用同一目录）通过。
  - 服务端与客户端：`pnpm nx run rx-collaboration:test`、`pnpm nx run rx-collaboration:test-integration`、`pnpm nx run-many -t test -p rx-admin-template-react,rx-admin-template-angular,rx-admin-template-vue,rx-admin-template` 通过。
  - 部署层与演练类入口在 CI 的全新环境里复验（临时工作流 `Admin deploy acceptance`，按 `rx-admin-template/deploy/README.md` 的验收顺序逐步执行，前一步失败后面仍照跑）：干净栈上的 `migration-check`；`deploy-local` 与 `failure-drill`；`env-check` 与 `secrets-check`；`e2e-local` 的 `--otp` 用例与 `--project rls`（登记的 `e2e/deployed-otp.spec.ts`、`e2e/deployed-rls.spec.ts`）；`retention-check`；`monitor-drill`；`rollback-drill`（其中 `e2e/deployed-smoke.spec.ts` 在三端各跑一遍）；`rx-collaboration:benchmark-growth` 与 `benchmark-edge`，九步全部通过。两项基准此后改由平台仓库的基准工作流 `.github/workflows/admin-benchmark.yml` 复跑（平台 US-605）。复验过程中发现 `deployed-smoke.spec.ts` 仍按旧的空间列表卡片进入、`rollback-drill` 的账号也需要独立，已修正后重跑才通过。三端全量的浏览器用例由分片工作流承担，不在这一步重复。

## 技术笔记

**对照表**

- 位置：`requirements/ac-continuity.md`（新增），在需求 README 的导航里登记。它被校验持续核对、随每条接替故事交付而更新，是回答「现在」的派生视图，所以不放 `plans/`（那里的记录带日期，不作为当前状态的派生视图）。
- 每条旧故事一张表，列为：旧 AC 编号、处置（保留 / 接替 / 作废）、去向（新故事、AC 编号与关键短语，可多条）、理由或说明、证据入口。关键短语取那条新 AC 预期结果里的一段原文（至少 6 个字），校验核对它仍出现在该故事 AC 表的那一行；新故事改 AC 时，在同一个 PR 里按校验报错改对照表。计划的旧故事处置表是它的故事级摘要，两者不一致时以逐行表为准并回改计划。
- 只被接替一部分的旧 AC 记为保留，在去向列写出被接替的那一部分（D-23）。证据入口分两类登记：承载保留部分的用例一直要求；接替部分的新 AC 的用例在接替故事 Done 之后要求。被接替部分的旧断言在接替故事交付的 PR 里从保留部分的用例中移走、改由新 AC 的用例承载，保留部分的用例不以「保留」之名改写断言。
- 数据来源：各新故事背景里的「承接的旧验收」与计划的旧故事处置表。下列情形在新故事里没有一句接替关系可抄，交付时必须逐行登记：
  - 只被接替一部分（记为保留）：[ADMIN-US-224](ADMIN-US-224-team-database-standard-grants.md) AC#2 的后半句「随后任务按现有规则锁定」与 [ADMIN-US-203](ADMIN-US-203-permission-server-isolation.md) AC#6 的「锁定相应上下文」，在降权而仍有查看权时由 [ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) AC#1 修订；[ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md) AC#7 的数据面由 ADMIN-US-230 接替（恢复后的 ↓N 重算在它的 AC#6），元数据面保留；[ADMIN-US-207](ADMIN-US-207-data-pr-lifecycle.md) AC#5 的后续去向由 ADMIN-US-235 接替，服务端拒绝追加与重开的部分保留；[ADMIN-US-222](ADMIN-US-222-identity-bound-local-databases.md) AC#1 的「打开工作台并录入」由 [ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md) AC#7 改由个人空间承载（267 步骤二交付时），「库名由身份派生、库记下身份」继续成立；[ADMIN-US-206](ADMIN-US-206-draft-sync-offline-recovery.md) AC#5 按契约 C01 修订第 ⑤ 项记为保留：去向列写会话过期与服务端拒绝的一半由 [ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md) AC#6 接替、撤权（只指失去查看权，修订第 ⑥ 项）由 ADMIN-US-233 AC#4 接替；「暂停云端、保留原用户的修改、自然过期与显式锁定分别按 C01 处理」保留，233 交付之前撤权的一半按现有行为（锁定该空间、保留修改）由旧用例承载；操作列的「尝试自动重试」改为联网后只自动查询回执、不自动重发，说明列写明；[ADMIN-US-201](ADMIN-US-201-supabase-email-otp-session.md) AC#8 同样按 C01 修订第 ⑤ 项记为保留：「重试」改为联网后只自动查询回执、不自动重发，重发由用户在需要处理的条目上点，这一部分由 ADMIN-US-232 AC#5～AC#7 接替，写进去向列；「先验证身份与当前权限、按原幂等键查询、草稿不删除」保留。
  - 接替且有半句不再成立（说明列写明那半句与理由）：ADMIN-US-206 AC#3 由 [ADMIN-US-252](ADMIN-US-252-offline-start.md) AC#1、AC#7 接替，「离线时提交排队」不再成立（D-15；契约下一版规则：离线时推送停用，不存版本、不排队）。
  - 承载随阶段变化（证据入口随阶段更新）：[ADMIN-US-204](ADMIN-US-204-local-context-explicit-import.md) AC#2 阶段 1 由 ADMIN-US-238 AC#6 换入口，阶段 2 由 ADMIN-US-239 接替；[ADMIN-US-221](ADMIN-US-221-task-drafts-on-working-tree.md) AC#3（放弃，保留）阶段 1 的入口在 ADMIN-US-238 的上下文区（它的 AC#7），阶段 2 迁到 ADMIN-US-231 AC#8；[ADMIN-US-202](ADMIN-US-202-team-membership-workspace.md) AC#2 由 ADMIN-US-237 AC#6 接替，阶段 3 由 ADMIN-US-240 AC#1 换成引导页；[ADMIN-US-205](ADMIN-US-205-task-draft-continuous-editing.md) AC#5 由 ADMIN-US-229 接替，其中离开提示与未保存标记由 ADMIN-US-238 AC#4 承载。
  - 只换用例定位或称呼：ADMIN-US-202 AC#5（移除成员）入口随 ADMIN-US-241 换到新成员表，记为保留；[ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) AC#8 的回滚冒烟（`e2e/deployed-smoke.spec.ts`，今天按「共享数据 · 团队名」标题定位）随 ADMIN-US-238 移除共享数据面板改在空间实体页上核对记录，记为保留；[ADMIN-US-216](ADMIN-US-216-multi-level-approval.md) AC#4 由 ADMIN-US-243 AC#1 接替，「策略版本」改称「主干保护的修订号」；e2e「六项权限独立生效，指定审核人与并行人数门槛不能绕过」里按权限逐项显隐的部分迁到 ADMIN-US-242 的多账号用例，指定审核人与人数门槛的部分保留。
  - 保留但证据要改写：ADMIN-US-216 AC#1、AC#2 的现有证据（`server/engine.spec.ts` 的两条多阶段用例，e2e 的「两阶段审批、在线成员和越权合并拒绝」与上一条）靠同一名审核者满足两个阶段，[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md) 交付后改为多名审核者，证据入口随之更新。
  - 承载者可能 Blocked（说明列写明 Blocked 期间的承载）：ADMIN-US-222 AC#7 由 [ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md) 扩展，268 Blocked 时只对仍保留的旧本机数据成立；[ADMIN-US-003](../platform/ADMIN-US-003-client-i18n.md) AC#5 与 [ADMIN-US-101](../domain/ADMIN-US-101-replace-sample-domain.md) AC#3 的备份恢复步骤由 ADMIN-US-268 复验；阶段 8 在个人空间上复验 ADMIN-US-001～004、101、102 的既有用例时，首页入口（工作台库下线后不存在）、概览最近活动（[ADMIN-US-247](ADMIN-US-247-team-space-search-dashboard.md) 不提供）、备份恢复（归 ADMIN-US-268）三类断言逐条登记去向，其余逐条通过。D-29 之后工作台不提供从备份文件恢复：222 AC#7 扩展到工作台副本的部分与 003 AC#5、101 AC#3 的备份恢复步骤在工作台上作废，本机库部分在下线之前照旧成立，去向以对照表为准。

**证据入口**

- 按证据所在层登记：浏览器层写三端共用用例的文件路径与用例标题，用例必须在三端共用的目录里（`apps/react-e2e/src/` 或协作包的全栈用例目录）；服务端层（单测、集成测试）、部署层（演练脚本）与文档层（文档复核）写测试文件路径或 Nx 目标，文档只能靠人工复核的，登记核对它的测试或门禁目标（如 `requirements-check`）。
- 接替故事交付时，在同一个 PR 里把对应行的证据入口改为新用例（与 D-23 的接替注记同批），清单校验在那之后才允许删除旧用例。
- 平台包的用例与 Nx 目标不在产品里，写 `@aiao/<包名>/<包内路径>` 与平台包的项目名，对着随协作包交付的清单核对（`@aiao/rx-collaboration/testing/cases.json`，打包时从源码生成）。旁边有没有平台仓库的检出，结果一样；清单里没有的一律算不存在。
- 用例改名（ADMIN-US-228 的迁移、各故事换定位）时同批改本表的证据入口；ADMIN-US-228 的迁移清单不存旧 AC，登记的标题在文件里找不到时由本故事的校验报错。

**校验**

- 脚本 `scripts/check-ac-continuity.mjs`（新增），先写 `check-ac-continuity.spec.mjs` 的正负夹具。它核对：旧故事的 AC 行与表行一一对应；处置取值合法；去向指向的新故事与 AC 编号存在，且关键短语出现在那一行；保留的行、以及去向故事尚未 Done 的行，证据入口非空，登记的文件存在、标题能在文件里找到、没有 `skip` / `fixme` / `only`，登记的 Nx 目标在对应项目的 `project.json`（平台包看清单）里存在；只被接替一部分的保留行，接替故事 Done 之后两类证据入口都要有。报错逐条带故事编号与 AC 编号。
- 产品根 `project.json` 加目标并挂进 `test`，与 `requirements-check` 同级；三端 `test` 以前置任务执行产品门禁的现有接线随之带上它。

## 实现文件

- `rx-admin-template/scripts/check-ac-continuity.mjs`（新增）、`rx-admin-template/scripts/check-ac-continuity.spec.mjs`（新增）—— 对照表与用例清单的校验及其正负夹具：缺行多行、处置非法、指向不存在、关键短语对不上、证据入口缺失或被跳过、部分接替缺一类入口、平台包的清单里少一条
- `packages/rx-collaboration/src/declared-cases.testing.ts`、`packages/rx-collaboration/scripts/case-list.mjs` —— 判一份用例源码声明了哪些用例、会不会运行，与随包的用例清单
- `rx-admin-template/project.json` —— 新增校验目标并挂进 `test`
- `rx-admin-template/requirements/ac-continuity.md`（新增）—— 旧 AC → 新 AC 逐行对照表与证据入口
- `rx-admin-template/requirements/README.md` —— 导航登记对照表
- `rx-admin-template/requirements/plans/sync-workbench-redesign-tasks.md` —— 旧故事处置表与逐行表对齐
- `rx-admin-template/requirements/verification-report.md` —— 记录两项校验的复验入口

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)（旧故事处置）
- [决策记录](../../decisions.md)：D-17、D-23
- [协作共享契约](../../collaboration-contract.md)：C01 修订第 ⑤、⑥ 项（部分接替的来源）
- [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)
- 同批：[ADMIN-US-225 三端全栈验收基座、角色预置账号与冲突基线用例](ADMIN-US-225-fullstack-acceptance-base-evidence-continuity.md)（全栈用例目录与首批外壳用例）
- 使用本表的故事：[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)（迁移清单经本表反查旧 AC）
- 对照表登记的接替故事：[ADMIN-US-229](ADMIN-US-229-explicit-push.md)、[ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md)、[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md)、[ADMIN-US-235](ADMIN-US-235-after-merge-local-landing.md)、[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)、[ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md)、[ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md)、[ADMIN-US-243](ADMIN-US-243-space-settings-protection-stages.md)、[ADMIN-US-252](ADMIN-US-252-offline-start.md)、[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-267](ADMIN-US-267-migrate-local-data-into-personal-space.md)、[ADMIN-US-268](ADMIN-US-268-backup-restore-cloud-reconcile.md)
- [验收台账](../../verification-report.md)
