---
id: ADMIN-US-257
title: 接替已送审的分支并留痕
status: Done
priority: Medium
epic: ADMIN-EPIC-008
created: 2026-11-29
updated: 2026-12-06
tags: [admin, branch, review, audit, collaboration]
dependsOn: [ADMIN-US-207, ADMIN-US-208, ADMIN-US-226, ADMIN-US-253, ADMIN-US-254, ADMIN-US-256]
capabilities: []
---

# 用户故事：接替已送审的分支并留痕

## 作为/我想要/以便

**作为** 变更请求的作者，以及审核它的审核者与合并者
**我想要** 分支送审后还能并入主干的新版本，变更请求、讨论与审核历史都留在原处，并且看得见这次更新保留了哪些盖过主干的值、和更新前相比多了少了什么
**以便** 作者不用关掉重开，审核者不会漏看被覆盖的主干更新

## 背景

- 交付阶段：阶段 5，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)。[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md) 以本故事为前置。
- 现状：变更请求固定指向创建时的分支（协作包 `rxdb-admin-template/packages/collaboration/src/`，本节路径同此前缀；`server/tasks.ts` 的 `pr` 命令写下 `taskId` 之后没有任何命令改它），另存为新分支也不改指（`fork()`，[ADMIN-US-207](ADMIN-US-207-data-pr-lifecycle.md) AC#7）。分支起点不变，主干前进后的冲突只能在变更请求里逐项处理（`server/governance.ts` 的 `makeCandidate()`）；想让分支重新建立在最新主干上，只能关掉变更请求、另开分支重做，讨论与审核历史留在旧的那条上。
- [ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md) 交付后：接替登记已经存在，但拒绝有进行中变更请求的分支：审核中的分支与带升级前未送审变更请求的分支，常驻提示上的「更新分支」都停用。本故事放开这一条，并让变更请求跟到接替分支。
- 为什么要留痕：更新分支把冲突裁决前移到作者一侧。接替分支以最新主干为起点，作者更新时保留的值在新的合并预览里只是一处普通修改，审核者看不出主干在这个字段上刚被别人改过；更新时一并推送的新修改也混在同一个版本里。所以由服务端按自己存下的版本算出两样东西并留审计：哪些修改「覆盖了主干的更新」，以及更新后的修改和更新前相比差在哪里。
- 规则依据：[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)中 C09 的接替各条、C03 修订的第 ④ 项、C04（任一输入变化即产生新的合并预览，新预览不自动解除退回修改与必须处理的讨论）、C05 修订的第 ① 项（审核资格包含被接替的各条原分支）；[D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-19、D-20。
- 承接的旧验收：ADMIN-US-207 AC#7（接替时变更请求随分支保留；分叉另存时仍不改指）。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。[ADMIN-US-208](ADMIN-US-208-data-pr-discussion-comments.md) AC#2 的「能回到对应版本的值」在接替情形下由本故事 AC#6 重新验收。ADMIN-US-256 AC#6 里「分支有进行中的变更请求」那一格（入口停用、绕过界面调用接替登记被拒），在本故事交付后不再成立。

## 范围边界

### In Scope

- 有进行中变更请求的分支可以更新分支：审核中的分支，以及带升级前遗留、未送审变更请求的已推送分支（C09 的转换表把这两种归本故事）。入口、确认框与冲突处理沿用 ADMIN-US-256，确认框另写明变更请求会跟到更新后的分支、已有批准需要重新给出；更新后这条分支没有修改时照常接替，确认框写明变更请求需要撤回
- 变更请求改指：同一条变更请求（标识、标题、说明、作者、讨论、审核历史、订阅者不变）改为指向接替分支；改指写入审计
- 接替后的审核状态：原合并预览作废并重新生成；已有批准一律不再计入；未解除的退回修改与必须处理的讨论保留；订阅者与最近一次结论为批准或退回修改的审核者收到通知
- 「覆盖了主干的更新」：服务端计算，随合并预览保存；审核界面在对应的改动上标出，显示被覆盖的主干值与改它的主干版本
- 「与更新前相比」：服务端在接替时比对，逐处标出更新时新增、消失、取值不同的修改；一致时写明一致
- 仅在此设备时更新过、之后才送审的分支：按首次推送时声明的原起点给出覆盖标注
- 更新前的合并预览上的评论仍能打开并显示当时的值
- 连续多次更新：变更请求始终指向最新的分支，「更新前的历史」可逐级回看
- 另存为新分支仍不改指（回归）
- 审核资格不因接替放宽；接替时把审核资格名单并入接替分支

### Out of Scope

- 更新分支的本机流程、重放、另一台设备与结果不确定（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)）；冲突处理面板与差异表（[ADMIN-US-255](ADMIN-US-255-readable-diff-conflict-resolution.md)）
- 在原分支上原地合并、保留原版本链：不做（D-20，计划「已考虑并否决的做法」）
- 主干无冲突前进时保留已有批准的空间开关（[ADMIN-US-264](ADMIN-US-264-keep-approvals-on-clean-advance.md)）：不适用于接替（C09），原因见技术笔记「审核状态为什么不用另写规则」
- 推送与送审时自动生成合并预览、「预览待刷新」的惰性重算（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)）；本故事交付时接替后的合并预览仍由分支所有者或有合并权的成员手动生成
- 审核一屏布局、合并条件清单、在改动上直接评论（[ADMIN-US-263](ADMIN-US-263-single-screen-review-merge-checklist.md)）；本故事的标注做成差异表的行级标注，它重排布局时原样复用
- 审核资格名单本身与分支移交（[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)）
- 审计条目的可读文案与筛选（[ADMIN-US-259](ADMIN-US-259-space-audit-log.md)）；「有新版本」通知类别（ADMIN-US-262）；铃铛、筛选与收件箱（[ADMIN-US-265](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)）。本故事不新增通知类别
- 工作树内的停用与出路（[ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) 的动作表）：260 已撤回并归档（[D-38](../../decisions.md#d-38撤回受阻的五条故事并归档)），Admin 不开工作树，不做
- 合并者或管理员替所有者更新分支：不提供，只有所有者能更新（C09）；合并者仍可以在合并预览里处理冲突（C04）

## 验收标准

| #   | 前置条件                                                                                                                                                                                                                                           | 操作                                                                                                                                                                                                                                         | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 状态 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 需要审核的空间；我的分支「调价」审核中：变更请求有 2 条讨论（其中 1 条必须处理、未解决）、1 个有效批准、1 条未解除的退回修改；主干有 2 个新版本，与分支不冲突；一名审核者停在这条变更请求的页面                                                    | 我点「更新分支」并确认；审核者不刷新观察。另有一条审核中的分支，它的修改在主干新版本里已全部有相同取值，同样更新并确认                                                                                                                       | 确认框在 ADMIN-US-256 的内容之外写明：变更请求会跟到更新后的分支，已有的批准需要重新给出。完成后变更请求还是同一条：地址、标题、说明、作者不变，来源显示为更新后的「调价」；2 条讨论与全部审核历史都在；必须处理的讨论与退回修改仍然阻塞合并；原合并预览作废，「审核与合并」写明需要重新生成合并预览，原来的批准不再计入、需要重新给出。审核者不刷新即看到这些变化，并收到一条通知；他在接替提交之后对原合并预览发出的批准被服务端拒绝并写明合并预览已作废，审核记录不变。原分支为已被接替，没有变更请求指向它。另一条：确认框另写明更新后这条分支没有修改、审核中的变更请求需要撤回；确认后照常接替，变更请求改指没有修改的接替分支，撤回后分支回到「已推送」 | ✅   |
| 2   | 审核中的分支与主干新版本在 3 个字段上冲突；更新时我 1 处选「用我的」、1 处选「用主干的」、1 处手动填写；另有 1 个字段主干改了、我没有动；更新后重新生成了合并预览                                                                                  | 审核者查看改动，再点「只看带标注的」；我绕过界面，在接替登记里带上自己声明的原起点                                                                                                                                                           | 选「用我的」与手动填写的 2 处标「覆盖了主干的更新」，写明被覆盖的主干值，以及改它的主干版本：写作「合并：〈变更请求标题〉」并标合并人，不出现英文的版本说明前缀。选「用主干的」那处与我没动的那处不在我的改动里。筛选后只剩这 2 处；处数与审计里的记录相同。带声明的请求被服务端拒绝：已登记的分支以服务端记录的起点为准                                                                                                                                                                                                                                                                                                                                       | ✅   |
| 3   | AC#2 之后主干又前进，我再更新一次，这次没有新的冲突，随后重新生成合并预览                                                                                                                                                                          | 管理员查看审计；审核者查看改动，并从变更请求打开「更新前的历史」                                                                                                                                                                             | 审计有两条接替记录，各写明操作者、变更请求、原分支与接替分支、原起点与新起点、覆盖主干更新的处数、与更新前不一致的处数。变更请求指向最新的那条分支。第一次更新时保留的那 2 处，在新的合并预览里仍标「覆盖了主干的更新」。「更新前的历史」可逐级回看两次更新之前的版本，各版本的说明、作者与时间只读可查                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 4   | 三条审核中的分支各更新一次并重新生成合并预览：甲经界面更新，此设备没有未推送修改；乙经界面更新，此设备另有 1 项未推送修改一并推送；丙绕过界面上传接替版本，比更新前少 1 处修改，另有 1 处没有冲突的字段取值不同                                    | 审核者分别打开三条变更请求；我再绕过界面发一次接替登记，请求里附带一份自己算的比对结果                                                                                                                                                       | 甲：改动上方写明「与更新前的修改一致」，改动不带比对标记。乙：写明与更新前相比新增 1 处，那 1 处标「更新时新增」，其余改动不带比对标记。丙：写明消失 1 处、取值不同 1 处；消失的那处列出记录标题、字段标签与更新前的值，取值不同的那处标出并显示更新前的值，不静默通过。附带比对结果的请求被服务端拒绝，分支与变更请求不变                                                                                                                                                                                                                                                                                                                                     | ✅   |
| 5   | 一条分支仅在此设备时更新过一次，更新时保留了 1 处自己的值，主干在该字段已有更新；之后才推送、送审并生成合并预览                                                                                                                                    | 审核者查看改动                                                                                                                                                                                                                               | 该字段同样标「覆盖了主干的更新」并显示被覆盖的主干值。改动上方写明这条分支在首次推送前更新过，没有可供比对的云端版本                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅   |
| 6   | 更新前的合并预览上有 1 条定位到某条记录某个字段的评论，另有 1 条定位到同一字段、已解决的必须处理讨论；更新后该字段在合并预览里的结果变了                                                                                                           | 更新完成并重新生成合并预览后，打开这两条讨论；再对同一字段发一条新评论                                                                                                                                                                       | 两条讨论仍在原处，标为历史位置，展开能看到当时的值，即更新前那份合并预览里的值。已解决的必须处理讨论因结果变化重新打开，继续阻塞合并。新评论定位到新的合并预览                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅   |
| 7   | 审核中的分支在此设备与云端各有对方没有的版本，「需要处理」里有分叉条目                                                                                                                                                                             | 选「另存为新分支」；查看原变更请求与新分支                                                                                                                                                                                                   | 原变更请求仍指向原分支，来源版本不变；原分支不是已被接替。新分支没有变更请求；为它新建的是另一条变更请求，不继承原来的讨论与审核历史                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅   |
| 8   | 我的分支审核中，我是变更请求的作者，同时持有审核权；另有一名不是所有者的合并者、一名管理员、一名只有审核权的审核者；原分支上还有一条已关闭的旧变更请求。另有一条审核中的分支：一名有审核权的成员推送过版本并送审，随后把它移交给我（ADMIN-US-254） | 三人查找「更新分支」入口，并各自绕过界面对我的分支调用接替登记；我更新分支并重新生成合并预览后，绕过界面批准自己的变更请求，并重新打开那条已关闭的旧变更请求；我也更新移交来的那条分支并重新生成合并预览，原所有者查找批准入口并直接调用批准 | 三人没有入口，调用全部被服务端拒绝，变更请求的来源不变；合并者仍可以在合并预览里处理冲突。我的批准被拒；重新打开被拒，原分支上没有进行中的变更请求。移交来的那条分支的原所有者从未持有接替分支，仍没有批准入口，直接调用被拒。接替没有让任何原本不能批准的人变得可以批准                                                                                                                                                                                                                                                                                                                                                                                       | ✅   |
| 9   | 三端（Angular / React / Vue），作者、审核者、合并者三个账号                                                                                                                                                                                        | 运行同一份用例：审核中的分支与主干有真实冲突，作者更新分支并逐项选择，重新生成合并预览，审核者重新批准，合并者合并；界面语言中文与英文各一遍                                                                                                 | 三端结果一致；只用键盘可以筛选「只看带标注的」并展开摘要，标注不只靠颜色区分，没有未翻译的文字。变更请求自始至终是同一条，最后为已合并；主干得到合并预览的结果；接替分支为已合并，原分支仍为已被接替。标注与摘要的文字、testid 一致                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（全部 AC 通过：三步的服务端都已交付并有单测；按 D-30 本轮浏览器层只在 React 上验收，`e2e/shell/branch-update.spec.ts` 与 `e2e/shell/branch-succession.spec.ts` 在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收），`branch-succession.spec.ts` 补上 AC#4 丙一条之后在 CI「Admin React e2e」运行 47696029717 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收））：

- 步骤一（审核资格名单并入，与 ADMIN-US-254 同一提交合入）：`server/tasks.ts` 的接替登记把被接替分支的历任所有者与版本作者并入接替分支，连同重放版本的作者；`server/branch-succession.spec.ts` 的 AC#8 用例断言移交来的分支更新之后，推送过版本的原所有者仍不能批准。
- 步骤二：接替登记去掉「没有进行中的变更请求」的前置，进行中的那一条在同一事务里改指接替分支、修订号加一、合并预览清空，订阅者与给过结论的审核者各收到一条通知（`server/discussion.ts` 的 `notifySucceeded()`），审计按结果里的变更请求归属（`server/engine.ts` 的 `auditPr()`）；加载另读这条变更请求的审核记录（`server/scope.ts`）。客户端删去停用原因 `change-request-open`，确认框另写明变更请求会跟到更新后的分支、已有的批准需要重新给出，更新后没有修改时写明审核中的变更请求需要撤回（`client/branch-update.ts`）。
- AC#1 ✅：服务端断言在 `server/branch-succession.spec.ts`（同一条变更请求改指、修订号、预览清空、审核记录不变、通知收件人、审计归属）与 `server/repository.integration.spec.ts`（接替与送审并发）；对已不是当前的合并预览的审核先以「合并预览已过期，请重新预览、检查和审核」拒绝（`server/governance.ts` 的 `recordReview()`，此前未刷新的页面带着原分支头会先撞上笼统的「版本已变化」；`branch-succession.spec.ts` 断言两种来源头都写明合并预览已过期）。浏览器用例两条（`e2e/shell/branch-update.spec.ts`）：「审核中的分支经界面更新」（需要审核的工作台，变更请求有 2 条讨论其一必须处理、审核者的批准与管理员的退回修改，主干经审核合并前进 2 个版本；确认框写明会跟到更新后的分支，完成后变更请求的标识、标题、说明、作者不变、改指接替分支、合并预览清空，原分支已被接替、没有变更请求指向它，讨论仍是 2 条；停在页面上的审核者不刷新：地址不变，合并预览一项写明还没有当前的合并预览，审批阶段不再显示已满足，讨论与退回修改不显示为已满足且库里仍未解决、未撤销，收到一条变更请求通知；他对原合并预览的批准 409 `stale` 写明合并预览已过期、审核记录不变）与「修改在主干新版本里已全部有相同取值」（确认框写明更新后没有修改、会跟到更新后的分支、审核中的变更请求需要撤回；变更请求改指以最新主干为起点、没有版本的接替分支，撤回后芯片回到已推送）；在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- 步骤三（留痕）：两端共用的纯函数 `overrides.ts`（`overridesOf()` 覆盖标注，`compareUpdate()` 与更新前相比的三类，`compareSummary()` 每类明细至多 500 处）与 `overrides.spec.ts`；迁移 `rxdb-admin-template/supabase/migrations/202612070257_succession_trace.sql`（合并预览表加 `overrides` 列、`admin_candidates` 末尾追加；只追加的比对表 `admin_private.task_comparisons`，专用角色只授 SELECT、INSERT，自建 `admin_collaboration_service` 策略，`202611180001_service_role.sql` 重跑时授回；只读投影 `admin_task_comparisons` 带 `can_read`），`deploy/migrations.json` 登记回滚说明；生成合并预览时 `server/merge-inputs.ts` 的 `traceOf()` 读主干「原起点 → 起点」那一段（只读改动到的记录），`server/governance.ts` 随预览存下标注；接替登记时 `server/content.ts` 的 `succeedTrace()` 预读 B、S、T′，`server/tasks.ts` 的 `traceSuccession()` 写比对行，处数进审计（`audit-details.ts` 的 `overrides`、`mismatches`）；`reader.ts` 的 `prDetail()` 带出比对；界面 `client/update-trace.ts`（标注文字、`diff-flag-filter`、`update-compare-summary` 与 `update-compare-missing`）接进 `client/diff-table.ts` 的行级标注与「只看带标注的」。服务端断言在 `server/succession-trace.spec.ts`；集成层：`service-role.integration.spec.ts` 的「接替比对表（ADMIN-US-257 步骤三）」、`repository.integration.spec.ts` 的结构签名带上新表与投影（本机 Docker 上通过，CI 的 e2e 工作流不跑集成层）。
- AC#2 ✅：服务端在 `server/succession-trace.spec.ts`（保留自己的值记一处覆盖，写明原起点的值、被覆盖的主干值与改它的主干版本；带声明的原起点或比对结果按多余属性以 invalid 拒绝），界面在 `client/pr-view.spec.ts` 的「接替留痕」与 `client/diff-table.spec.ts` 的「只看带标注的」。浏览器用例两条：`e2e/shell/branch-update.spec.ts`「审核中的分支与主干在 3 个字段上冲突……」经界面的冲突处理逐项选择（1 处用我的、1 处用主干的、1 处手动填写），确认框写明变更请求会跟到更新后的分支，重新生成合并预览后审核者看到恰好 2 处「覆盖了主干的更新」（用我的与手动填写那两处，写明被覆盖的主干值与「合并：〈标题〉」），用主干的与没动的那处不在改动里，只看带标注的只剩这 2 处，在 CI「Admin React e2e」运行 47682408657 的 `react`、`react-en` 两个项目通过；`e2e/shell/branch-succession.spec.ts`「接替留痕」（不出现英文前缀、带原起点的接替被拒）与审计页的接替条目（处数与逐处位置，`e2e/shell/audit-log.spec.ts`「移交、设置配额与接替（AC#2 收尾）」，处数与标注一致）在运行 47678695751 的两个项目通过。按 D-30 只在 React 上验收。
- AC#3 ✅：接替结果与审计详情带覆盖处数与不一致处数（`branch-succession.spec.ts` 的审计用例），连续更新从最初的原起点累计算（`overrides.spec.ts` 的连续更新一条；接替分支沿用被接替分支的原起点）。变更请求的「版本与历史合并预览」里，来源分支是更新出来的时有「更新前的历史」（`pr-prior-history`，`client/pr-view.ts` 的 `commits()`，打开 ADMIN-US-256 的同一个只读对话框，经「更早」逐级回看），单测在 `pr-view.spec.ts`；审计页的接替条目写明变更请求改指、两个处数（`audit-entry-overrides`），技术详情带被接替分支与新旧起点（`audit-text.ts` 的对象标识加 `succeededFrom`、`previousBase`、`base`）。浏览器用例「连续两次更新」（变更请求指向最新的分支，第一次保留的那处在新的合并预览里仍标覆盖了主干的更新；审核者从变更请求打开更新前的历史，先列第一次更新出来的分支的版本，「更早」翻到最初的分支，版本带说明、作者与时间、没有任何编辑入口；管理员在审计里看到两条接替记录，各写明操作者、改指与两个处数，技术详情带原分支与新旧起点）在 CI「Admin React e2e」运行 47678695751 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#4 ✅：三类不一致在 `overrides.spec.ts`（一致、新增、消失、取值不同、冲突位置不计）与 `succession-trace.spec.ts`；摘要「与更新前的修改一致」与三类处数、消失的修改逐处列出在 `pr-view.spec.ts`。浏览器层：甲（经界面更新、此设备没有未推送修改）由 `branch-update.spec.ts` 的经界面逐项选择用例断言「与更新前的修改一致」（运行 47682408657）；丙的一半（消失 1 处、更新时新增 1 处，附带比对结果的接替以 invalid 被拒）由「接替留痕」断言（运行 47678695751）。 乙：「经界面更新时此设备另有 1 项未推送修改一并推送」（更新后 ↑0，审核者看到「更新时新增 1 处、消失 0 处、取值不同 0 处」，改动里只有那 1 条记录带「更新时新增」，其余 2 条不带比对标记）在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）；丙的取值不同：`branch-succession.spec.ts`「绕过界面上传的接替版本比更新前少 1 处修改、另有 1 处没有冲突的字段取值不同」（结果的不一致处数为 2，摘要写明消失 1 处、取值不同 1 处，消失的那处列出记录标题与更新前的值，取值不同的那处标「取值与更新前不同：更新前「…」」）在 CI「Admin React e2e」运行 47696029717 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#5 ✅：首次推送声明的原起点进合并预览的覆盖标注（`previewInputs()`），摘要文案在 `update-trace.ts`（`pr-view.spec.ts`）。浏览器用例「分支仅在此设备时更新过一次、保留了自己的值」（`branch-update.spec.ts`：仅在此设备的分支经冲突处理选「用我的」更新，之后推送、经分支菜单送审；审核者看到该字段标「覆盖了主干的更新」并写明被覆盖的主干值，摘要为 `local-only`，写明「这条分支在首次推送前更新过，没有可供比对的云端版本」）在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#6 ✅：讨论锚定的是合并预览，接替后照常：服务端用例在 `server/succession-trace.spec.ts`（更新前预览上的评论仍锚定原预览、读得回当时的值；已解决的必须处理讨论因结果变了在新预览上重新打开；新评论锚定新预览）；界面上讨论卡片带 `data-position`（`current`、`history`）与 `data-resolved`，「查看评论锚定版本」先写那份预览里该字段的值（`thread-anchored-value`，差异表同一套单元格写法，`client/pr-view.ts` 的 `anchoredVersion()`；`pr-view.spec.ts`）。浏览器用例「更新前合并预览上的讨论」（两条讨论标为历史位置、展开看到更新前那份预览里的值，必须处理的讨论重新打开、合并条件的「必须处理的讨论」未满足，新评论在当前版本、显示新预览的值）在 CI「Admin React e2e」运行 47678695751 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#7 ✅：服务端回归在 `server/branch-succession.spec.ts`。浏览器用例「审核中的分支分叉后另存为新分支」（`branch-succession.spec.ts`：审核中的分支在另一台设备推了版本、本机又推送后出现分叉条目，另存为新分支；原变更请求仍指向原分支、原分支头不变、不是已被接替；新分支来自原分支、没有变更请求，为它送审得到另一条变更请求，没有讨论与审核记录，原变更请求的讨论仍在）在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#8 ✅：服务端断言在 `server/branch-succession.spec.ts`。浏览器用例两条（`branch-succession.spec.ts`）：「接替登记改指审核中的变更请求……」（合并者与管理员替所有者接替 403、被接替分支上不能再建变更请求、原所有者批准 403）与「接替没有让任何原本不能批准的人变得可以批准」（作者同时持有审核权；合并者、管理员与只有审核权的审核者在分支页的团队分支行上没有切换，也就到不了「更新分支」，各自的接替登记 403、变更请求的来源不变；作者接替并重新生成合并预览后批准自己的变更请求 403，重新打开原分支上已关闭的旧变更请求 409、原分支上没有审核中的变更请求；主干在同一字段又前进后，合并者带冲突选择生成合并预览成功；移交来的那条分支更新并重新生成合并预览后，原所有者页面上写明不能审核、没有批准入口，直接批准 403）；在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。
- AC#9 ✅：按 D-30 只在 React 上验收。`branch-update.spec.ts` 的经界面逐项选择用例走完一遍：审核中的分支与主干有真实冲突，作者经界面更新并逐项选择，重新生成合并预览，审核者经界面批准，合并者经界面合并；变更请求自始至终是同一条、最后为已合并，主干得到合并预览的结果（三处说明分别是我的、主干的与手动填写的值），原分支为已被接替；只用键盘切换「只看带标注的」，标注带文字；运行 47682408657 的 `react`、`react-en` 两个项目通过。 补上英文项目里改动区（`pr-changes`）的未翻译文字扫描：差异表的记录显示名、消失修改里的记录与取值、记录定位下拉的选项与评论入口的无障碍名称标为用户内容（ADMIN-US-255），中文项目同一扫描查占位符与英文残句；「与更新前相比」的摘要不折叠（没有可展开的控件），键盘与读屏直接可达；在 CI「Admin React e2e」运行 47692858976 的 `react`、`react-en` 两个项目通过（按 D-30 只在 React 上验收）。

复验命令：协作包单测 `pnpm nx test admin-collaboration --parallel=1`；集成用例在 `rxdb-admin-template/packages/collaboration` 下 `npx vitest run --config vitest.integration.config.mts src/server/repository.integration.spec.ts`；浏览器用例 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e:react -- branch-update.spec branch-succession.spec`。

## 交付阶段

1. 步骤一，审核资格名单的并入：接替登记在同一事务里把被接替分支的两份名单并入接替分支，只改服务端，不放开审核中的分支。与 [ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md) 同一次发布，254 不先于它上线：254 上线后分支可以移交，接替登记若还不并入名单，被移交走的原所有者推送过的版本在接替分支上只剩接替者一名作者，他就成了合格审核者（C05 修订的第 ① 项）；ADMIN-US-256 的接替走同一条登记命令，同样受影响。对应 AC#8 里移交来的那条分支的服务端部分，这一步先在 `engine.spec.ts` 里用没有变更请求的已推送分支验证。
2. 步骤二，改指与审核状态：放开接替登记的前置、变更请求改指、合并预览作废、通知、审计归属、入口与确认框。对应 AC#1、AC#6、AC#7、AC#8。
3. 步骤三，留痕：覆盖标注与「与更新前相比」的计算、合并预览新列与比对表的迁移、差异表的标注、筛选与摘要。对应 AC#2～AC#5。

三步可以分开合入。步骤二不单独发布：没有留痕时审核者看不出作者在更新时盖过了哪些主干更新。AC#9 在三步都合入后运行，全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`rxdb-admin-template/` 开头的是仓库根路径。服务端代码里分支仍叫 task、变更请求仍叫 pr、合并预览仍叫 candidate，界面只出现用户词。

- **放开接替登记的前置**（`server/tasks.ts`）。ADMIN-US-256 的接替登记去掉「没有进行中的变更请求」这一条。被接替分支有进行中的变更请求时（至多一条，`pr` 命令保证），同一事务里把它的 `taskId` 改为接替分支、修订号加一、当前合并预览清空，写法与 `upload()` 让预览过期相同；ADMIN-US-262 交付后改为同一事务内重新生成。重放结果与最新主干相同时（ADMIN-US-256：版本链为空，接替分支的头等于新起点）照常登记接替、照常改指；确认框另写明更新后这条分支没有修改、审核中的变更请求需要撤回，变更请求页的来源分支随之显示没有修改，撤回入口照常。`admin_private.prs` 的 `task_id` 本来就可更新（专用角色对 `prs` 有 `UPDATE`，`server/pg-workspace.ts` 的 `prWrite` 已含它），授权不用改。加锁顺序沿用 ADMIN-US-256：它已经先锁被接替分支名下的变更请求。
- **审计归属**。接替登记的结果带上变更请求标识、原分支与接替分支、原起点与新起点，以及下文两种标注的处数。`server/engine.ts` 的 `auditPr()` 今天按三样东西归属：审计详情顶层的 `prId`（取自命令）、`pr` 命令的 `id`、讨论线程所属的变更请求；接替命令三样都没有，变更请求标识只在结果里。增加一条，让接替记录归到它改指的那条变更请求名下，按变更请求分页的审计才读得到。`client/pr-view.ts` 的 `auditLabels` 补词条；可读文案归 ADMIN-US-259。
- **审核状态为什么不用另写规则**。批准是否有效由 `approval.ts` 的 `validApproval()` 判定（批准的必须是当前合并预览），预览清空并重新生成后旧批准自然不计入；`activeBlockers()` 不看预览，退回修改保留；必须处理的讨论按线程自己的状态保留；`governance.ts` 的 `reopenTargets()` 按变更请求找历史预览，改指后照常工作（AC#6 的重新打开）。[ADMIN-US-264](ADMIN-US-264-keep-approvals-on-clean-advance.md) 的开关不适用于接替：它的判定要求来源头不变，接替换了来源头，开关开启时接替后的批准同样不计入；264 交付时不需要为接替另开分支。
- **通知**。`engine.ts` 的 `execute()` 今天只在 `review`、`merge`、`pr_state` 之后调用 `notify()`：带变更请求的接替也调用，收件人是订阅者，以及在这条变更请求上最近一次结论为批准或退回修改的审核者，操作者本人除外（作为 `mentions` 传入 `server/discussion.ts` 的 `notify()`）；与 ADMIN-US-262「有新版本」的收件人同一口径。`model.ts` 的 `Notice` 今天没有类型字段；[ADMIN-US-233](ADMIN-US-233-permission-change-feedback.md) 在阶段 3 加的 `kind` 列缺省为变更请求类，这条通知就用它，本故事不新增类别。ADMIN-US-262 交付「有新版本」类别后，接替通知归入该类别，由 262 改写入点。
- **覆盖标注怎么算**（新增两端共用的纯函数 `overrides.ts`）。输入是两段变更：主干在「原起点 → 分支起点」之间各版本的变更（沿第一父链，`CommitStore.path()` 加 `changes()`，只取分支净变更涉及的记录），与分支的净变更（起点 → 分支头）。分支净变更里的某个字段，主干在那一段也改过，就是一处覆盖，记下：记录、字段、原起点时的值、被覆盖的主干值（分支起点时的值）、主干上最后改它的版本。整条记录的两种情形也算：分支删除了主干改过的记录；分支重新建了主干已删除的记录。系统字段不算（`schema.ts` 的 `systemFieldOf()`）。原起点为空或等于起点（从未更新过）时结果为空，不做任何读取。标注是累计的：连续更新多次，仍从最初的起点算起。
- **覆盖标注何时算、存在哪**。生成合并预览时算一次，随预览保存：`model.ts` 的 `StoredCandidate` 与 `CandidateSummary` 增加这份清单，`admin_private.candidates` 加一列（预览只追加，专用角色对它只有 `SELECT, INSERT`，列在插入时写定），`public.admin_candidates`（`202611170004_supabase_native.sql`）在末尾追加这一列带出（`CREATE OR REPLACE VIEW` 只能在末尾加列）。审核者批准的那份预览因此带着它；分支再次推送后的新预览重新计算，改回主干值的字段不再被标。`governance.ts` 的 `governancePlan()` 为 `candidate` 命令多声明这一段主干变更的预加载。接替登记时也算一次，只把处数写进审计：审计详情对全体成员可读，明细不放进去，与合并不把逐记录前后值写进审计是同一个考虑（`engine.ts` 的 `auditDetails()`）。
- **原起点从哪来，能不能伪造**。来自 ADMIN-US-256 给分支登记表加的原起点列。已登记分支的接替由服务端从被接替分支带过去，命令里没有这个字段，`server/input.ts` 的 `parseCommand()` 拒绝多余属性（AC#2）。只有首次登记可以由客户端声明（ADMIN-US-229 的登记信息），因为仅在此设备时的更新从未到过云端，服务端无从得知（AC#5）。隐瞒它只会少掉对自己本机历史的标注，合并预览照样给出每个字段的主干现值与合并后的值：标注是给审核者的提示，不是安全边界，文档要写明。
- **「与更新前相比」怎么算**（接替登记的事务内）。取被接替分支的起点内容 B 与分支头内容 S、新起点的主干内容 T′（`derive.ts` 的 `sharedRecordsAt()`，T′ 可以早于当前主干头）、接替分支头的内容 A；只取原分支与接替版本改动到的记录（`taskRecordsAt()` 带记录标识）。`mergeRecords(B, S, T′, [], …)` 给出期望的合并结果与冲突位置：冲突位置上 A 取什么都算作者的裁决，不计为不一致；其余位置上 A 与期望不同的归成三类：更新时新增（A 相对 T′ 有、期望没有）、消失（期望有、A 没有）、取值不同。客户端不提交任何比对结果，也不需要提交冲突选择；命令里没有这些字段，附带即被 `parseCommand()` 按多余属性拒绝（AC#4）。
- **比对结果存在哪**。新表（一份新迁移）：每次接替一行，记接替分支、被接替分支、变更请求、两个起点、三类不一致的总数与明细（每类至多 500 处，超出只记总数）、操作者与时间。只追加，专用角色授 `SELECT, INSERT`，开启行级安全并只建 `admin_collaboration_service` 策略（`202611180001_service_role.sql` 的循环只覆盖它列出的表）；另建一个带 `can_read` 条件的只读投影，写法同 `admin_tasks`。迁移登记进 `rxdb-admin-template/deploy/migrations.json`；[ADMIN-US-220](ADMIN-US-220-supabase-only-deployment.md) AC#4 的权限清单与 [ADMIN-US-217](ADMIN-US-217-production-deployment-operations.md) 的迁移幂等、结构导出比对随本故事复验。
- **预加载与成本**。`server/plan.ts` 里 ADMIN-US-256 为接替登记加的声明再带上 B、S、T′ 三处的内容；`server/content.ts` 读取。成本与两条分支改动的记录数、起点之间的主干版本数有关，与空间总量无关（ADMIN-US-218）；起点之间距离很远的一档并入 [ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md) 的复测。
- **界面**。阶段 5 的变更请求仍是现有布局（`client/pr-view.ts`）。`header()` 的来源分支读改指后的分支。`candidateContent()` 的差异表接上 ADMIN-US-255 留的行级标注回调：标注文字「覆盖了主干的更新」「更新时新增」「取值与更新前不同」，可按「只看带标注的」筛选；消失的修改不在改动表里，单独列在表上方的摘要里。覆盖标注里改它的主干版本经 ADMIN-US-230 的 `client/format.ts` 的 `versionLabel()` 呈现：主干版本是服务端的合并版本，写作「合并：〈变更请求标题〉」，人物标「合并人」不标「作者」；服务端存下的英文前缀不改。`commits()`（版本页签）按接替分支列版本，顶部放 ADMIN-US-256 的「更新前的历史」；`client/controller.ts` 的 `historyRange()` 按变更请求当前的来源分支取范围，改指后自动跟上。ADMIN-US-256 在 ADMIN-US-227 的原因表（`client/sync-reasons.ts`）里登记的 `change-request-open`（有进行中的变更请求）删除，并从 227 的 testid 契约里注销这个取值；确认框增加两句，更新后没有修改时再加一句「审核中的变更请求需要撤回」。
- **评论为什么不用改数据路径**。讨论锚定的是合并预览（`Thread.candidateId`），不是分支。预览的内容由它的主干版本加它存下的变更推导（`derive.ts` 的 `candidateRecords()`），评论锚点的校验也只用预览里的版本（`server/content.ts` 的 `anchorRows()`），都与分支是否被接替无关。本故事补接替情形的用例，并把「查看评论锚定版本」（`pr-view.ts` 的 `anchoredVersion()`）里的取值换成 ADMIN-US-255 的写法。
- **审核资格**。C05 修订的第 ① 项要求不合格的人包含被接替各条原分支的历任所有者与版本作者。两份名单由 ADMIN-US-254 引入（本故事以它为前置），并入由本故事实现：接替登记在同一事务里把被接替分支状态行上的两份名单并入接替分支的状态行（接替分支上重放出来的版本只有接替者一名作者，原分支的作者靠这一步带过来）。连续多次接替时逐次并入，名单因此覆盖整条接替链。ADMIN-US-256 不做，阶段 4 还没有名单；这一步与 254 的发布顺序见「交付阶段」步骤一。阶段 4 登记的接替不需要回填，254 的回填也不沿接替关系：254 之前分支不能移交，`fork` 也只允许所有者本人，原分支与接替分支的所有者与全部版本作者都是同一人，已被「不能批准自己的变更请求」排除。作者不能批准自己的变更请求是现有规则（`approval.ts` 与 `governance.ts` 的 `review()`），改指不改变作者。
- **不改的部分**。`fork` 命令不动（AC#7 是回归）；`upload`、`pr_state` 对已被接替分支的拒绝来自 ADMIN-US-256（AC#8 的重新打开）；合并命令不动，合并版本的两个父仍是当时的主干头与接替分支的头。
- 需在 ADMIN-US-226 验证：与 ADMIN-US-256 相同，本机重放的结果与服务端合并预览逐字一致（V5）。它保证正常路径下「与更新前相比」只出现更新时一并推送的修改。不通过时本故事与 256 一起标 Blocked、整体改期。
- **工作树内的行为**（C11；ADMIN-US-260 已撤回（D-38），Admin 不开工作树，本条不再适用，留作设计记录）。放开审核中的分支不改变工作树里的规则：在额外工作树里挂着的审核中分支，更新分支停用，原因码 `worktree`，写明先移除此工作树、在主工作树切到这条分支后更新；送审、审核与在变更请求里处理冲突照常可用，合并成功后不快进。所挂分支在另一台设备被接替时，工作树标签页照常推导出「已被接替」、变更请求的来源随改指显示为接替分支；跟到接替分支与把修改搬过去都要导入或切换，停用并写明先移除此工作树（ADMIN-US-256 的 `succeeded` 条目）。取舍以 260 的动作表为准。
- **三端对称**。标注、摘要与筛选是协作包里的原生 DOM，三端不各写一份。testid：`diff-flag`（`data-flag` 取 `overrides-main`、`added-on-update`、`changed-on-update`）、`diff-flag-filter`、`update-compare-summary`、`update-compare-missing`；登记进 ADMIN-US-227 的契约。文案进 `messages.ts` 的词条目录。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/server/tasks.ts` —— 接替登记放开进行中的变更请求：改指、修订号、清空预览；并入审核资格名单
- `rxdb-admin-template/packages/collaboration/src/server/governance.ts` —— 生成合并预览时计算并保存覆盖标注；`governancePlan()` 增加预加载
- `rxdb-admin-template/packages/collaboration/src/overrides.ts`（新增）—— 两端共用的纯函数：覆盖标注、与更新前相比的三类不一致
- `rxdb-admin-template/packages/collaboration/src/server/engine.ts` —— 接替后通知；`auditPr()` 把接替记录归到变更请求
- `rxdb-admin-template/packages/collaboration/src/server/plan.ts` —— 接替登记与生成预览的预加载声明
- `rxdb-admin-template/packages/collaboration/src/server/content.ts` —— 按声明读取 B、S、T′ 与原起点到起点之间的主干变更
- `rxdb-admin-template/packages/collaboration/src/server/state-changes.ts` —— 接替比对记录作为只追加的行写回
- `rxdb-admin-template/packages/collaboration/src/server/pg-workspace.ts` —— 合并预览的新列、接替比对表的写入；接替分支状态行上两份审核资格名单的并入
- `rxdb-admin-template/packages/collaboration/src/server/memory.testing.ts` —— 内存存储同步支持新列与新表
- `rxdb-admin-template/packages/collaboration/src/model.ts` —— `StoredCandidate`、`CandidateSummary` 增加覆盖标注；接替比对的类型
- `rxdb-admin-template/packages/collaboration/src/rows.ts` —— 合并预览行与接替比对行的映射
- `rxdb-admin-template/packages/collaboration/src/reader.ts` —— 读取变更请求的接替比对；变更请求详情带出覆盖标注
- `rxdb-admin-template/supabase/migrations/`（新增一份迁移）—— 合并预览加一列；接替比对表、授权、行级策略与只读投影；改写 `admin_candidates`
- `rxdb-admin-template/deploy/migrations.json` —— 登记新迁移的回滚说明
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.ts` —— 来源分支、差异表标注与筛选、与更新前相比的摘要、版本页签的「更新前的历史」、评论锚点的取值显示
- `rxdb-admin-template/packages/collaboration/src/client/diff-table.ts` —— 行级标注的渲染与筛选（回调由 ADMIN-US-255 留出）
- `rxdb-admin-template/packages/collaboration/src/client/branch-update.ts`（ADMIN-US-256 新增）—— 审核中的分支放开入口；确认框增加变更请求与批准的说明
- `rxdb-admin-template/packages/collaboration/src/client/sync-reasons.ts`（ADMIN-US-227 新增）—— 删除 ADMIN-US-256 登记的原因码 `change-request-open`
- `rxdb-admin-template/packages/collaboration/src/messages.ts` —— 标注、摘要、确认框与通知的词条
- `rxdb-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 改指、预览与批准失效、阻塞保留、通知、授权与幂等
- `rxdb-admin-template/packages/collaboration/src/server/repository.integration.spec.ts` —— 接替与审核、合并并发时的裁决；改指后的合并
- `rxdb-admin-template/packages/collaboration/src/server/service-role.integration.spec.ts` —— 新表只追加；合并预览表仍只追加
- `rxdb-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 接替比对投影与 `admin_candidates` 新列的可见性
- `rxdb-admin-template/packages/collaboration/src/overrides.spec.ts`（新增）—— 覆盖标注与三类不一致的定向场景，含整条记录与连续更新
- `rxdb-admin-template/packages/collaboration/src/client/pr-view.spec.ts` —— 标注、筛选、摘要与历史评论的呈现
- `rxdb-admin-template/packages/collaboration/e2e/shell/branch-succession.spec.ts`（新增）—— 三端同一份浏览器用例；目录由 ADMIN-US-225 建立
- `rxdb-admin-template/packages/collaboration/src/server/governance.ts` —— 对已不是当前的合并预览的审核先写明合并预览已过期（AC#1）

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)
- [协作共享契约](../../collaboration-contract.md#下一版规则)：C09（接替）、C03 与 C04 的修订、C05 修订的第 ① 项
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-19、D-20
- [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)
- 前置：[ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)
- 前置：[ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](ADMIN-US-253-branch-management.md)
- 前置：[ADMIN-US-207 数据变更 PR 创建与生命周期](ADMIN-US-207-data-pr-lifecycle.md)
- 前置：[ADMIN-US-208 数据 PR 讨论、评论与变更定位](ADMIN-US-208-data-pr-discussion-comments.md)
- 前置：[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)（审核资格名单；接替时的并入由本故事实现）
- 前置：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V5 重放逐字一致）
- 相关：[ADMIN-US-255 看得懂的差异与冲突处理](ADMIN-US-255-readable-diff-conflict-resolution.md)（差异表的行级标注位）、[ADMIN-US-229 顶栏显式推送](ADMIN-US-229-explicit-push.md)（首次登记声明原起点）、[ADMIN-US-230 顶栏显式拉取：主干落地并立即可见](ADMIN-US-230-explicit-pull-visible.md)（主干版本说明的格式化 `versionLabel()`）、[ADMIN-US-233 权限变化的即时反馈](ADMIN-US-233-permission-change-feedback.md)（通知的类别列）、[ADMIN-US-258 版本历史、对比与恢复](ADMIN-US-258-version-history-compare-restore.md)、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)、[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（工作树内的停用与出路）
- 在本故事之上：[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)、[ADMIN-US-263 审核一屏完成：合并条件清单、批准并合并与自动合并](ADMIN-US-263-single-screen-review-merge-checklist.md)、[ADMIN-US-264 主干无冲突前进时保留已有批准（空间开关）](ADMIN-US-264-keep-approvals-on-clean-advance.md)、[ADMIN-US-265 变更请求收件箱、通知与在线成员进入外壳](ADMIN-US-265-review-inbox-notifications-presence-in-shell.md)
- 相关旧故事：[ADMIN-US-209 数据 PR 审核、批准与要求修改](ADMIN-US-209-review-approval.md)、[ADMIN-US-211 三方冲突检测与合并预览](ADMIN-US-211-three-way-conflict-preview.md)、[ADMIN-US-212 有权限合并与原子提交](ADMIN-US-212-authorized-atomic-merge.md)、[ADMIN-US-213 提交历史、合并审计与版本恢复草稿](ADMIN-US-213-history-audit-restore.md)、[ADMIN-US-218 差量提交与有界命令成本](ADMIN-US-218-delta-commits-bounded-cost.md)、[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)、[ADMIN-US-220 协作服务只部署 Supabase 即可运行](ADMIN-US-220-supabase-only-deployment.md)
