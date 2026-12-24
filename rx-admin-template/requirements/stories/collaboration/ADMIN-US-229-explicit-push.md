---
id: ADMIN-US-229
title: 顶栏显式推送
status: Done
priority: High
epic: ADMIN-EPIC-006
created: 2026-11-29
updated: 2026-12-08
tags: [admin, sync, push, collaboration]
dependsOn: [ADMIN-US-206, ADMIN-US-227, ADMIN-US-230, ADMIN-US-249, ADMIN-US-250, ADMIN-US-226]
capabilities: [rx:US-306, rx:US-319, rx:US-320]
---

# 用户故事：顶栏显式推送

## 作为/我想要/以便

**作为** 有编辑权的工作台成员（管理员、合并者、编辑者）
**我想要** 在任何页面的顶栏同步按钮上看到还有几条修改没推送，推送前看清会推哪些记录的哪些字段，由我决定何时推送
**以便** 清楚每次推送之后数据在哪里、谁能看到，不会把没看过的修改送出去

## 背景

- **推送进行中 ↑N 不随中间读数变化（2026-12-11，用户反馈：推送时界面闪烁）**：存成版本、上传与确认之间读到的 ↑N 是中间读数——先归零、再回升、确认后又归零，发布出去，顶栏同步按钮的 ↑N、侧栏与状态栏的徽标、「我的修改」页的清单一起一闪一闪。内核改为：推送进行中不采用重算的读数，`state.pushable` 与 `pushableByEntity` 保持推送前的数（修改在云端确认之前仍算未推送，这是准确的数，不是缓存）；一轮结束时先读一次最终的数，「进行中」清掉与最终的 ↑N 在同一次发布里出现，界面不会先退回「↑N 还是旧值、推送可点」的一帧；成功与失败（存成了版本、上传没成，↑N 仍是未推送的数）都一样。本机记录里的未推送条数与「最早一项未推送修改的保存时间」也不再被中间读数反复清零重记。单测 `src/client/sync-workbench.spec.ts` 的「推送进行中 ↑N 保持推送前的数……」「推送之前开始的一次重算在推送进行中才读完……」「推送失败时也在同一次发布里清掉「进行中」……」；页面一侧见 [ADMIN-US-231](ADMIN-US-231-sync-center.md)。
- **D-29 改写（2026-12-06）**：（一）与 [ADMIN-US-231](ADMIN-US-231-sync-center.md) 的互等拆开（[评审](../../plans/requirements-review-2026-12-06.md)「一项行为只有一个主验收归属」，产品负责人逐项拍板见 [D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)）：AC#5、AC#8 里「我的修改」页底部推送入口的断言移出，页底推送入口的停用由 ADMIN-US-231 AC#2、AC#10 验收，本故事只验顶栏同步按钮的呈现、推送命令的停用判定与服务端拒绝；两条仍是 ⚠️，差什么见验收证据。（二）待确认请求不再停用推送（D-29 第 2 项，[C13](../../collaboration-contract.md#待确认请求不停用命令)）：AC#6 里再次推送不因结果未确认而停用，发出之前先按原幂等键核对上一次（由 ADMIN-US-232 AC#15 验收），技术笔记里「ADMIN-US-232 交付后推送按 `pending-request` 拦下」的说法取消。（三）与 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) AC#11 的收窄对齐（评审全量复评第 1 条）：超限分批重放这一项补充观测移交本故事步骤三作开工条件，开工前用 V5 的同一对照套件补测，证据区与技术笔记里「待 226 的 V5 补充观测给出结论」「结论由 226 随 V5 给出」的说法同步改写；AC#7 仍是 ⬜，步骤三不通过时的处置不变。
- **D-29 与 US-324 落地（2026-12-07）**：AC#5、AC#8（页底推送入口的停用由 ADMIN-US-231 AC#2、AC#10 验收）与 AC#7（超限分批按根 US-324 交付）已转 ✅，证据见各条。
- **D-25、D-26 改写（2026-12-01）**：推送入口改为顶栏同步按钮的推送态（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 3 项，ADMIN-US-227 的单按钮）与「我的修改」页底部的推送（第 5 项，由 [ADMIN-US-231](ADMIN-US-231-sync-center.md) 承载，执行本故事的同一条推送命令、读同一个判定）。按钮照 GitHub Desktop 先拉取：有待拉取的版本时先是「拉取 ↓M」，拉取完成后才是「推送 ↑N」；这只是界面上的顺序，服务端照旧不因本机落后拒绝推送（AC#4 保留）。直接推送取消（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 3 项），推送一律只到分支，↑N 一律是当前分支尚未推送的记录数，没有主干位置上的口径；结果提示的下一步改由 ADMIN-US-262 按主干保护给出（送审、请求合并或无需审核档的一键合并到主干）。AC#1、AC#4、AC#5、AC#6、AC#8、AC#10 按此改写措辞；规则见 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- 交付阶段：阶段 1，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)。前置 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)（内核与顶栏同步组）、[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)（本机分支）、[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（推送段与独占段）、[ADMIN-US-230](ADMIN-US-230-explicit-pull-visible.md)（落后数），四条同在阶段 1、先于本故事标 Done。
- 现状：上行入口只有协作页任务状态条里的「同步」（协作包 `rx-admin-template/packages/collaboration/src/` 下的 `client/task-view.ts` 的 `actions()`，本节其余路径同此前缀）。它一步做完三件事（`client/controller.ts` 的 `sync()` 与 `upload()`）：把整棵工作树存成一个版本（说明固定为任务名）、分批上传、确认回执。用户看不到会推哪些记录；状态条分别显示工作树条目数与未上传版本数，没有按记录合一的数字，离开协作页就看不到。
- 现状：分支要先联网登记才能开始修改。`client/controller.ts` 的 `createTask()` 发 `task` 命令，服务端（`server/tasks.ts` 的 `taskCommand()`）要求 `expectedHead` 等于当时的主干头，并把分支起点固定为它；本机主干落后云端时登记被拒。[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md) 改为保存即有本机分支，登记因此推迟到第一次推送，起点必须允许落在主干历史上。
- 现状：超过上限的修改没有出路。单个版本上限是协作包的两条限制：最多 10000 项变更（`records.ts` 的 `maxChanges`），单个请求体最多 4 MiB（`commit.ts` 的 `requestBodyLimit`）。平台没有选择性提交，`commit()` 只能提交整棵工作树。超限的工作树今天会先被存成一个版本，再在 `client/team-tasks.ts` 的 `nextUpload()` 里被拒，之后每次重试都被拒。
- 规则依据：[D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-15（动词与计量）、D-16（工作分支）、D-24（已推送的分支对成员可读，并在确认条写明）；[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)中 C02、C03 的修订与 C07 的 ↑N 定义。
- 承接的旧验收：ADMIN-US-206 AC#1、AC#4、AC#10、AC#11；ADMIN-US-205 AC#5、AC#8、AC#9。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。[ADMIN-US-205](ADMIN-US-205-task-draft-continuous-editing.md) AC#5 里「离开时提示未保存内容」由 [ADMIN-US-238](ADMIN-US-238-team-space-entity-pages.md) AC#4 承载，本故事只接「推送前必须保存全部或取消」。[ADMIN-US-206](ADMIN-US-206-draft-sync-offline-recovery.md) 的 AC#3（离线）由 ADMIN-US-252 接替，AC#8、AC#9（分叉）由 ADMIN-US-232 接替，不在本故事。

## 范围边界

### In Scope

- 推送入口：顶栏同步按钮的推送态（「推送 ↑N」，ADMIN-US-227 的判定：有待拉取的版本时先拉取）打开确认条；「我的修改」页底部的推送（ADMIN-US-231）执行同一条推送命令，页面本身就是清单，不再弹确认条
- 推送前的确认条：按实体分组的记录清单（记录显示名，新增、修改或删除，字段改前→改后）、可改的说明、「工作台里有查看权的成员都能看到」的提示；行数等于 ↑N；可以取消
- 确认后把当前分支的修改存成一个版本并上传到云端同一条分支；结果提示写明推了几项、到哪条分支、主干未变，以及下一步
- 第一次推送时登记分支，起点为本机分支的起点；登记与首批上传在一次请求里完成，可重试
- 不该推送时不推送：有未保存输入、没有修改、离线、没有编辑权
- 失败不丢数据：本机写入失败不留半个版本；上传超时或被拒后，修改与已存成的版本保留，重试不产生重复版本
- 超过单个版本上限时分批推送并显示进度，可中断续传
- 旧「同步」「确认同步过期提交」「拉取远端版本」按钮，以及任务状态条的版本信息行与「本机提交历史」列表下线

### Out of Scope

- 在主干位置推送即进入主干：D-25 取消（[ADMIN-US-261](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 不交付）；推送一律只到分支，主干不变
- 送审、请求合并与无需审核档的一键「合并到主干」（[ADMIN-US-262](ADMIN-US-262-one-step-submit-request-merge.md)，入口在「我的修改」页与分支菜单，不进顶栏）；阶段 1 沿用上下文区里现有的变更请求创建入口
- 分叉、结果不确定、会话过期的「需要处理」条目，分叉后该分支的推送停用，以及「放弃本机修改并跟上」（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)）；本故事只保证被拒后不覆盖、不丢，并指向阶段 1 保留的「另存为新分支…」
- 同一工作台多个标签页同时推送只生效一次、推送期间其他标签页仍可保存（ADMIN-US-250 AC#5）；本故事的推送在它的推送段里执行
- 工作树标签页里的推送：[D-38](../../decisions.md#d-38撤回受阻的五条故事并归档) 撤回（[ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) 撤回归档），Admin 不提供工作树
- 工作台已达配额时推送被拒的提示内容与「超过配额」的需要处理条目（[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md)）；本故事只保证被拒时云端零变化、修改保留并仍计入 ↑N
- 离线保存与离线新建分支（[ADMIN-US-252](ADMIN-US-252-offline-start.md)）
- 「我的修改」页：待推送清单、页底的推送说明与按钮、「放弃修改」与「上次未完成上传的版本」（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）
- 已合并分支上后续修改的去向（[ADMIN-US-235](ADMIN-US-235-after-merge-local-landing.md)）
- 同步按钮的判定顺序（先拉取后推送）、徽标的呈现、停用原因表、轮次号（ADMIN-US-227）；分支的命名、芯片与分支菜单（ADMIN-US-249）
- 拉取，以及芯片上落后数的来源（ADMIN-US-230）
- 勾选式部分推送：不在本轮，平台没有选择性提交
- 自动推送、联网恢复后自动补传：不做（D-15）

### 前置的平台能力

- 已有并直接使用：`workingTree.status()`、`diff()`、`commit()`（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）；`exportCommits()`（[US-319](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)）；`discard()` 连同业务表回退（[US-320](../../../../requirements/stories/collaboration/US-320-discard-restore-projection.md)，只用于超限分批）。团队库交给协作包的子集 `TeamWorkingTree` 今天不含 `diff()`，由 ADMIN-US-227 补入。
- 缺口「超限拆分」（[ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 缺口表第 2 项）：根 epic-006 的非目标已把选择性提交列为已裁决，226 在根需求只立超限拆分。平台交付前按技术笔记「超限分批」的做法，不等平台。

## 验收标准

| #   | 前置条件                                                                                                                           | 操作                                                                                                                                                                                                                                                                   | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 状态 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 在线，有编辑权；当前分支有 3 条已保存的修改（新增、修改、删除各 1 条，分属 2 个实体），没有待拉取的版本                            | 点顶栏同步按钮「推送 ↑3」；展开其中一条；随后点取消                                                                                                                                                                                                                    | 确认条按实体分组列出 3 条记录，一条记录一行，写明记录显示名与新增、修改或删除，展开后是字段标签与改前→改后；说明框预填自动摘要且可改；写明推送到哪条分支、工作台里有查看权的成员都能看到；行数等于徽标数。取消后不产生版本、不发请求，↑3 与轮次号不变                                                                                                                                                                                                                                                                   | ✅   |
| 2   | 确认条已打开，说明改为「调整报价」；这条分支没有进行中的变更请求                                                                   | 点确认                                                                                                                                                                                                                                                                 | 3 条修改存成 1 个版本并上传到同一条分支；结果提示写明「已推送 3 项到分支某某，主干未变」，并写明下一步是创建变更请求；↑ 归零，芯片上的分支状态为已推送，轮次号加一。云端这条分支多出 1 个版本，作者是我、说明是「调整报价」；另一账号看到的主干数据不变，它的 ↓N 不因此增加；我在第二台设备取回这条分支后得到同一个版本，标识、作者、说明一致                                                                                                                                                                           | ✅   |
| 3   | 推送已确认，上传尚未完成（用例把上传时间延长）                                                                                     | 在本页再保存 1 条修改；等推送完成后再点推送并确认                                                                                                                                                                                                                      | 确认条列出的 3 项照常推送，已推送版本的标识与内容不变；新保存的 1 条不在这次推送里，完成后顶栏为 ↑1，不显示全部已推送。第二次的确认条只列这 1 条，确认后生成新的版本，云端这条分支共 2 个版本                                                                                                                                                                                                                                                                                                                           | ✅   |
| 4   | 分支仅在此设备、从未推送；云端主干在它建立之后前进了 2 个版本，本机尚未拉取，也还没有检查到它们（同步按钮仍为推送态）              | 点推送并确认；另做一次，注入「登记与上传的回应丢失」后再点推送                                                                                                                                                                                                         | 推送不因本机落后被拒：分支在云端登记，起点是本机建分支时的主干版本，不是当时的主干头；修改上传成功，芯片显示已推送与落后 2。这一轮结束后检查到这 2 个版本，同步按钮变为「拉取 ↓2」：先拉取只是界面上的顺序（ADMIN-US-227），服务端不因落后拒绝推送。回应丢失的那次：再次推送后云端仍只有这一条分支、1 个版本，本机显示已推送                                                                                                                                                                                            | ✅   |
| 5   | 分别处于：表单有未保存输入；当前分支没有任何修改；设备离线（后两种都没有待拉取的版本）                                             | 点推送（入口停用时聚焦后按回车）；没有修改的那种看顶栏同步按钮                                                                                                                                                                                                         | 未保存输入：确认条不打开，焦点移到该表单并提示先保存或取消，保存或取消后才能推送。没有修改：入口停用并写明没有可推送的修改，不产生空版本、不发请求（内核按停用原因 `nothing-to-push` 拦下推送命令）；顶栏同步按钮此时不进入推送态，显示「检查更新」；「我的修改」页底部推送入口的停用与原因由 ADMIN-US-231 AC#2 验收，不在本条。离线：入口停用并写明原因，不存版本、不排队；联网后 ↑N 不变，也不自动推送                                                                                                                | ✅   |
| 6   | 分别注入：生成版本时本机写入失败；上传超时或回应丢失；云端这条分支已被我的另一台设备推进，本机还没有检查到它（同步按钮仍为推送态） | 点推送并确认，查看结果；前两种随后再点一次推送，其中一次在刷新页面之后                                                                                                                                                                                                 | 本机写入失败：不产生半个版本，修改原样保留，↑N 不变，提示写明没有推送成功、修改都在、可以再推一次。超时或回应丢失：修改不丢，↑N 不变，提示写明结果未确认、可以再推一次；再次推送不因这次结果未确认而停用，发出之前先按原幂等键核对上一次（由 ADMIN-US-232 AC#15 验收）；再次推送送出的是同一个版本，云端只多出 1 个版本，标识与第一次生成的相同。云端已被推进：被服务端拒绝，云端已有的版本、本机的版本与修改都保留，↑N 不变，不显示已推送；提示写明这条分支在另一台设备上有新版本，并指向分支菜单里的「另存为新分支…」 | ✅   |
| 7   | 修改超过单个版本上限（10000 项变更或单个请求 4 MiB；用例注入较小的上限，使修改需要分 3 批）                                        | 点推送并确认；在第 2 批上传前断网，联网后再点推送                                                                                                                                                                                                                      | 确认条写明将分 3 批推送。确认后本机先把修改拆成 3 个版本，期间实体页被遮罩并写明原因，拆完后列表数据与拆分前相同；随后逐批上传并显示第几批、共几批。断网后提示写明已推送几批、还剩几批、联网后再点推送继续；已上传的批次不重复上传，未上传的修改仍计入 ↑N、内容不变；再次推送从未上传的批次继续，全部完成后云端这条分支多出 3 个版本，各批记录合起来与确认条清单相同                                                                                                                                                    | ✅   |
| 8   | 只读成员与审核者（都没有编辑权）的有效会话；一名编辑者，另有一条属于其他成员的已推送分支                                           | 没有编辑权的账号查看同步按钮，再绕过界面直接发送带登记信息的上传命令；编辑者绕过界面分别发送四类命令：向其他成员的那条分支上传版本（带与不带登记信息各一次）、以不在主干历史上的版本为起点登记分支、上传作者写成其他成员的版本、用已上传过的版本标识配不同内容再次上传 | 同步按钮不出现推送态（「我的修改」页底部推送入口的停用与原因由 ADMIN-US-231 AC#10 验收，不在本条）。每一次直接调用都被服务端拒绝并返回各自的原因；云端没有新分支、没有新版本，其他成员的分支与主干不变                                                                                                                                                                                                                                                                                                                  | ✅   |
| 9   | 三端（Angular / React / Vue）                                                                                                      | 以三个应用为目标运行同一份推送用例                                                                                                                                                                                                                                     | 结果一致；确认条与结果提示的文案、testid 相同；三端界面都不再出现旧的「同步」「拉取远端版本」按钮、过期上传的单独确认按钮、版本信息行与「本机提交历史」列表                                                                                                                                                                                                                                                                                                                                                             | ✅   |
| 10  | 在线，有编辑权；当前分支有 3 条已保存的修改                                                                                        | 只用键盘：聚焦顶栏同步按钮（推送态）按回车打开确认条，展开一条记录的字段，改说明，按 Esc；再打开一次，用 Tab 到「推送」并按回车                                                                                                                                        | 确认条打开后焦点落在确认条的标题上，读屏读出它是对话框及标题；展开、改说明、取消与确认都能只用键盘完成，焦点不跑到确认条之外；Esc 等同取消，不产生版本、不发请求；取消或确认后对话框关闭，焦点回到顶栏的同步按钮                                                                                                                                                                                                                                                                                                        | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（全部 AC 通过；按 D-30 浏览器层只在 React 上验收，下列 `e2e/shell/push.spec.ts` 等用例在 GitHub Actions「Admin React e2e」运行 47691314725（`react` 与 `react-en` 两个项目） 上通过）。路径相对协作包 `rx-admin-template/packages/collaboration/`：

- 复验入口：`gh workflow run admin-react-e2e.yml -f specs="e2e/shell/push.spec.ts"`（本机 `pnpm nx run rx-admin-template-fullstack-e2e:e2e:react`）；单测 `pnpm nx test admin-collaboration`。
- AC#1：`e2e/shell/push.spec.ts` 的「确认条按实体分组列出每条记录与字段的改前改后，取消不发请求……」；单测 `src/client/push-confirm.spec.ts`、`src/client/pending-rows.spec.ts`。
- AC#2 ✅：同一条用例的确认部分（1 个版本、作者与说明、结果提示与下一步、↑ 归零、芯片为已推送、轮次加一、主干不变）；`e2e/shell/push.spec.ts` 的「推送不改主干：另一账号的 ↓N 不因此增加；我在第二台设备取回这条分支，得到同一个版本，标识、作者与说明一致」。下一步按 D-25 由 ADMIN-US-262 给出（需要审核时是送审）。
- AC#3：`e2e/shell/push.spec.ts` 的「推送已确认、上传未完成时再保存 1 条……」。
- AC#4 ✅：`e2e/shell/push.spec.ts` 的「仅在此设备的分支、本机还没检查到主干新版本时直接推送：不因本机落后被拒，分支在云端登记、起点是建分支时的主干版本，芯片为「已推送 · 落后 2」；检查之后同步按钮为「拉取 ↓2」；回应丢失后再推送，云端仍只有这一条分支、1 个版本」；服务端 `src/server/upload-register.spec.ts`，客户端带登记信息 `src/client/team-tasks.spec.ts` 的「未登记的本机分支第一次推送……」。
- AC#5 ✅：`e2e/shell/push.spec.ts` 的「有未保存的输入时点推送：确认条不打开，焦点移到该表单并提示先保存或取消，保存之后才能推送；离线时推送入口停用并写明原因，不存版本、不发请求，联网后 ↑N 不变、也不自动推送」。没有修改一种按 D-26 只验顶栏与推送命令：`e2e/shell/sync-group.spec.ts` 的「停用情形：离线时……没有可推送的修改时不是停用的推送，而是「检查更新」……」，`src/client/sync-workbench.spec.ts` 的「没有可推送的修改时推送被停用原因拦下：不发请求，轮次不变」；「我的修改」页底部推送入口的停用由 ADMIN-US-231 AC#2 验收。`e2e/shell/sync-group.spec.ts` 在运行 47692360354 上通过。
- AC#6 ✅：本机写入失败 `e2e/shell/push.spec.ts` 的「推送时本机存版本失败（注入）……」（注入点 `push-commit`）；回应丢失 `e2e/shell/push.spec.ts` 的「上传的回应丢失……」（刷新之后再推送不停用，同一个幂等键与版本，云端只多 1 个版本）；云端已被另一台设备推进 `e2e/shell/needs-attention.spec.ts` 的「推送时云端这条分支在另一台设备上已有新版本……」（服务端以 `diverged` 拒绝、↑2 不变、不显示已推送，出路按 ADMIN-US-232 在「我的修改」页的需要处理里另存为新分支；在运行 47692360354 上通过）。发出之前按原幂等键核对上一次由 ADMIN-US-232 AC#15 验收。
- AC#7 ✅：`e2e/shell/push.spec.ts` 的「修改超过单个版本的上限（用例把上限调小，使修改需要分 3 批）……」：确认条 `push-confirm-batches` 写明 3 批；第一批上传时同步按钮 `sync-upload-progress` 写明「第 1 批，共 3 批」、列表与拆分前相同；第二批断网时写明已推送 1 批、还剩 2 批，已上传的不重复上传、未上传的仍计入 ↑N；再推送从剩下的批次继续，云端多出 3 个版本，列表与确认条清单相同。拆分由平台的 `commit()` 按上限一次存成连续的版本（根 US-324），不经导出、放弃与重放，业务表与工作树都不被改写，因此原计划里「拆分期间实体页被遮罩」没有可遮的中间状态，不做遮罩；技术笔记「超限分批」原写的 V5 补测假设（放弃后重放逐字一致）随之不适用。 确认条通过 `tree.diff({ commitLimit })` 读取平台批数，与真正提交共用规划。三端复验分批断网续传及本机存版本失败，共 6 项通过。
  - 服务端不收的文本（字段或版本说明超过 10000 个字符，或有 U+0000、不成对的代理项）在存版本之前拦下，写明是哪条记录的哪个字段，做法见技术笔记「服务端不收的文本」。单测：`src/client/push-limits.spec.ts` 的「服务端不收的文本：存版本之前写明是哪条记录的哪个字段（ADMIN-US-229 AC#7）」一组，`src/client/sync-workbench.spec.ts` 的「字段超过服务端收的长度：存版本之前拦下，写明是哪条记录的哪个字段（ADMIN-US-229 AC#7）」「分批推送推到一半停下：断网写明联网后继续；后面的版本里有云端收不下的内容，不说联网，写明再推送一次（ADMIN-US-229 AC#7）」「上一次分批推送停在一半，换到别的分支之后推送在上传之前就被拒：不说这条分支已推送了几批（ADMIN-US-229 AC#7）」「放回推不上去的版本之后没有要推送的（过长的新记录又删掉了、改回了原来的内容）：不说已推送，最近活动记 0 项；推送并送审停在这里，不发送审（ADMIN-US-229 AC#7）」，`src/client/carry.spec.ts` 的「写回起点之前核对唯一取值：让出的取值又被另一条记录用上时写不回去（ADMIN-US-229 AC#7）」一组，`src/client/team-database.spec.ts` 的「交出本机库实际建的唯一约束：声明唯一的字段、一对一关联、几个字段合起来唯一的索引；多对一与普通索引不在其中（ADMIN-US-229 AC#7）」，`src/client/team-tasks.spec.ts` 的「字段超过服务端收的长度：推送与另存都在存版本之前拒绝，修改原样留在工作树里（ADMIN-US-229 AC#7）」「旧应用把过长的字段存成了版本、待上传也记着，分支推不上去：放回未推送的修改，取值逐一相同；改短之后照常存版本、上传（ADMIN-US-229 AC#7）」「推不上去的版本要放回时，这批修改里改了名、旧名又被新建的记录用上：写不回起点，离开原分支之前就拒绝并写明，零变化；新建的改成别的名称之后放得回（ADMIN-US-229 AC#7）」「推不上去的版本要放回时，撞上几个字段合起来唯一的索引（%s）：离开原分支之前就拒绝并写明记录与字段，零变化；改开之后放得回（ADMIN-US-229 AC#7）」「放回推不上去的版本时撞上几个字段合起来唯一的约束：写明是哪几个字段，回到原分支、本机记录不变（ADMIN-US-229 AC#7）」「更新分支时字段过长：合并的结果同样要存成版本，取回主干之前就拒绝并写明记录与字段，零变化（ADMIN-US-229 AC#7）」，`src/client/controller.spec.ts` 的「存成了却推不上去的版本：旧应用没有核对，把过长的字段存进了版本（ADMIN-US-229 AC#7）」一组。没有浏览器用例。
- AC#8 ✅：`e2e/shell/push.spec.ts` 的「没有编辑权的审核者与只读成员：同步按钮不出现推送态，绕过界面发带登记信息的上传被以 forbidden 拒绝；编辑者绕过界面向他人的分支上传（带与不带登记信息）、以不在主干历史上的版本为起点登记、上传作者写成他人的版本、用已上传过的版本标识配不同内容再上传，各被拒并返回各自的原因，云端零变化」（`forbidden`、`ancestry`、`forbidden`、`idempotency`）；服务端 `src/server/upload-register.spec.ts`。「我的修改」页底部推送入口的停用由 ADMIN-US-231 AC#10 验收。
- AC#9 ✅：按 D-30 只在 React 上验收：上列推送用例（含分批）在 `react` 上通过，确认条与结果提示的文案、testid 是协作包写一份的原生 DOM；旧的「同步」「拉取」、过期上传确认按钮、版本信息行与本机提交历史已下线（`src/client/task-view.spec.ts`）。Angular 与 Vue 的浏览器用例不作放行条件。
- AC#10：`e2e/shell/push.spec.ts` 的「只用键盘……」。

## 交付阶段

1. 步骤一，服务端：上传命令带登记信息、起点核对、幂等与越权拒绝。不改客户端，现有用例照常通过。对应 AC#4 与 AC#8 的服务端部分。
2. 步骤二，客户端主流程：确认条、推送命令迁入内核、离线与没有修改时不存版本、失败与重试、超限预检（超限时在存成版本之前拦下并写明原因，不拆分）、旧按钮下线。对应 AC#1～AC#6、AC#8 的界面部分、AC#9 与 AC#10。计划里阶段 1 的出口演示用到这一步为止。
3. 步骤三，超限分批：本机拆分、逐批上传与续传。对应 AC#7，并把分批用例补进 AC#9 的三端用例。开工前用 V5 的同一对照套件补测技术笔记「需要先验证的假设」，这是 ADMIN-US-226 移交本步骤的开工条件（226 AC#11）。可以晚于阶段 1 的出口演示合入，但仍在阶段 1 内：阶段 2 的 ADMIN-US-231、ADMIN-US-232 依赖本故事标 Done。补测结论不通过时，AC#7 拆成一条后续故事（计划登记），本故事以步骤二的超限预检交付并标 Done。

三步可以分开合入；除上一条的例外，全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rx-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`rx-admin-template/` 开头的是仓库根路径。服务端代码里分支仍叫 task。

**↑N 与确认条清单同源（C07）**

- 范围是当前分支的工作树条目，加上已存成版本、云端尚未确认的版本里的变更，按「实体 + 记录标识」折成一条记录一行。工作树对同一条记录只保留一个条目（平台 `rx_working_tree_entry` 在「分支 + 命名空间 + 实体 + 记录标识」上的唯一索引），所以没有未确认版本时行数就是 `workingTree.status().entryCount`。
- 明细取 `workingTree.diff()`（`WorkingTreeDiffEntry` 的 `operation`、`patch`、`inversePatch` 即操作、改后、改前）；未确认的版本取 `workingTree.exportCommits({ afterCommitId })`，参数是本机记录里云端已确认的分支头（`client/task-ledger.ts` 的 `TaskEntry.remoteHead`）。正常分支上用它而不用 `listCommits()` 加 `commitChanges()`：清单里的版本就是之后要上传的同一份交换记录。差别在损坏的分支上：`exportCommits()` 先跑提交图损坏守卫，抛 `CommitGraphCorruptedError`（`packages/rx-plugin-working-tree/src/working-tree/working-tree-facade.ts`），`listCommits()` 与 `commitChanges()` 不跑。重算 ↑N 遇到它时取本机记录里先前记下的与工作树里的取多的那个（`client/local-copy-repair.ts` 的 `readCountedParts()`）：这时保存的修改照样计入，不会记成 0；改用 `listCommits()` 加逐个版本的 `commitChanges()` 计数、并按停用原因 `local-copy` 停用推送，由 ADMIN-US-236 接入（与 ADMIN-US-227 的写法一致）。
- 折叠函数（两路变更 → 一条记录一行，带操作、改前、改后）由本故事交付，放在 ADMIN-US-227 的内核里；内核的 ↑N 取它的行数，确认条、ADMIN-US-231 的待推送清单与 ADMIN-US-234 的导出用同一次读取的结果渲染。
- 平台不做值级归零：把字段改回原值的记录仍是一个条目（`packages/rx-plugin-working-tree/src/working-tree/write-entry.ts` 的折叠规则 4）。徽标与清单都算它，确认条里照列并标明没有字段差异，保证行数等于徽标数。未确认版本里新增、工作树里又删除的记录同样占一行，操作标「新增后删除」，并写明推送后云端不留这条记录；未确认版本里删除、工作树里又以同一标识新增的，改前取删除前的值、改后取新值，操作标「修改」。确认条、「我的修改」页与导出用同一个标注。两边都是空值的字段不算差异（2026-12-11，见 [D-32](../../decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches) 修订）：清单里要列的字段由 `pending-rows.ts` 的 `listedFields()` 定（「我的修改」的详情、推送弹窗与导出共用）：略过系统字段，也略过改前与改后都是空值的字段——`undefined`、`null` 与空串都是空值（`isEmptyValue()`，界面上都写「—」），所以新增只列有数据的字段，更新时空串与 `null` 互改不算改动；一条记录的业务字段全是空值（新建时一个字段也没填）时，详情写没有字段差异，「我的修改」的「隐藏相同项」也把它当相同项（`isSameRow()`）。折叠结果里的 `fields` 不动（新增与删除是全部字段，空串与 `null` 互改仍在里面），恢复本机副本（ADMIN-US-236）要照原样重放修改，读的是它。全部修改都没有字段差异时照常推送成一个版本，不算空版本（契约 C02 修订第 ③ 项）：服务端前像核对按条目里的改前值进行，这种版本照常被接受（引擎用例覆盖）；历史里它的改动明细同样标明没有字段差异。

**确认条看到的就是推出去的**

- 打开确认条时记下 `status()` 的三个捕获位，确认时用它们调用 `commit()`。捕获位对不上（期间别的标签页保存过）时重读清单、让用户重新确认。今天 `client/team-tasks.ts` 的 `commit()` 在捕获位冲突时自动重读并重试 3 次，会把没看过的修改一起存进版本，这一行为要改。
- 确认条是 `client/elements.ts` 的 `modal()`（原生 `dialog` 的 `showModal()`），打开期间本页不能保存。打开与取消都不算一轮（ADMIN-US-227 的轮次规则）。「确认条」是用户词与文档里的叫法，形态就是这个模态对话框，各故事不另称「弹层」。原生 `dialog` 自带焦点圈定与 Esc 触发 `cancel`：`cancel` 走取消路径、不发请求；关闭后焦点交回打开它的顶栏同步按钮（AC#10）。
- 大清单：清单按实体分组，组标题写明该实体的条数，各组条数之和等于徽标数；单组超过 100 行时只渲染前 100 行，其余按每次 100 行「显示更多」追加，不一次渲染上万行。超限分批时第一行先写明将分几批（AC#7）。
- 「我的修改」页底部的推送（D-26，ADMIN-US-231 承载）走同一条推送命令，不弹确认条：页面上的清单就是要推送的内容，页底的说明框就是确认条里的说明（预填自动摘要、可改），并写明推送到哪条分支、工作台里有查看权的成员都能看到、超限时将分几批。捕获位在页面渲染清单时记下，点推送时对不上即重读清单并提示再点一次，同样不把没看过的修改存进版本。

**推送的步骤**（现 `client/controller.ts` 的 `sync()` 与 `upload()`，迁入 ADMIN-US-227 的内核命令）

ADMIN-US-227 交付时内核的 `push` 执行今天的 `sync()`；本故事在同一命令上替换执行体，命令签名与轮次语义不变。

1. 检查未保存输入（现 `assertSaved()`）。被拦下时调用 ADMIN-US-238 的实体页登记的定位函数，把焦点移回打开着的表单；今天只有布尔值 `unsavedInput`。
2. 离线或 ↑0 直接返回，不调用 `commit()`。今天 `upload()` 先 `commit()` 再判断离线并提示「已形成提交，联网验证后可同步」，这条路径删除。
3. 进入 ADMIN-US-250 的推送段：其他标签页的推送、拉取与切换分支被挡住，保存不挡，不起遮罩；拿不到锁时按停用原因 `running` 拒绝，不排队。两个标签页共用同一个团队库与同一份本机记录（`client/task-ledger.ts`，存在 `localStorage`，后写者为准）；没有这道锁，第二个标签页会用旧的 `expectedHead` 再发一次上传，被 `server/tasks.ts` 的 `upload()` 判成分叉。原定工作树标签页（ADMIN-US-260）跳过这一步，随 260 撤回（D-38）取消。
4. 超限预检（见「超限分批」），再 `commit()`。说明改用确认条或「我的修改」页底部说明框里的文字（今天固定为任务名）。说明不能为空（数据库约束 `commits_message_present`），上限 10000 字符（`commit.ts` 的 `assertProductRules()`）；用户清空时落回自动摘要。自动摘要按实体汇总新增、修改、删除的条数。
5. 分支未登记时带上登记信息；`TeamTasks.nextUpload()` 取批（每次请求最多 100 个版本、4 MiB）、发送、`acknowledge()`，逻辑沿用。
6. 成功后调用 `versionManager.resetSessionState()` 清撤销栈（D-16），重算计数，轮次号加一，给出结果提示。

- 已存成、上次没传完的版本：再次推送先重试它，再处理新的工作树条目。它的说明已随版本固定，确认条里只读。超过自动重试期限的未完成上传（`uploadExpired()` 与 `sync(true)`，对应保留的 ADMIN-US-218 AC#5）逻辑不变，入口从「确认同步过期提交」按钮改为确认条里的一行确认。
- 结果未确认时的重试（AC#6）：再点推送，沿用同一条待确认上传与同一个幂等键；联网恢复不自动重发（今天 `reconnect()` 也不重发上传）。ADMIN-US-232 交付后（D-29，C13）这条分支有待确认上传时推送同样不停用，没有停用原因 `pending-request`：再点推送与点拉取发出之前，内核先按原幂等键核对那条上传，已被接受的按已推送处理、条目消失，服务端没有收到的条目消失并写明这一点、版本仍在「上次未完成上传的版本」里，本次推送照常送出同一个版本；联网后内核自动查询回执、不自动重发；条目上的「重试」是同一动作的另一个入口。AC#6 的断言不变，先核对这一步由 ADMIN-US-232 AC#15 验收。
- 结果提示的下一步：这条分支没有进行中的变更请求时，写明下一步是创建变更请求（上下文区的现有入口，由 ADMIN-US-238 在阶段 1 保留）；已有时写明变更请求已指向新版本、合并预览需要重新生成（今天 `server/tasks.ts` 的 `upload()` 会清空该分支变更请求的合并预览）。ADMIN-US-262 交付时按主干保护改写 `push-confirm.ts` 里的下一步：需要审核与多级审批时为送审；无需审核时，同时持有 edit 与 merge 的所有者在分支没有进行中的变更请求时为「合并到主干」（一键合并，自 ADMIN-US-261 并入），没有 merge 的成员为请求合并；已有变更请求时写明预览已随上传更新。下一步的入口在「我的修改」页与分支菜单，不在顶栏（D-26）。

**服务端：登记并入上传命令**

- `model.ts` 的 `Command` 里 `upload` 增加登记信息：分支名称与起点版本标识（分支标识沿用 `taskId`），不登记时为 null。`server/input.ts` 的 `shapes.upload` 增加对应规则（名称用 `label`，起点用 `id`）；`parseCommand()` 要求字段恰好齐全、不接受多余属性，现有可缺省的字段都写成「可为 null」（如 `nullableId`），登记信息照此处理。客户端 `client/task-ledger.ts` 的 `uploadCommand()` 同步带上这个字段。
- `server/tasks.ts` 的 `taskPlan()` 今天用 `taskFor()` 取分支，不存在即 `not_found`。改为：分支不存在且带登记信息时，先 `authorize(state, user, 'edit')`，再以声明的起点同时作为父内容的 `base` 与 `head`，并声明一项新事实「起点是否在主干第一父链上」。
- `upload()`：分支不存在时要求带登记信息，核对上述事实（不在链上以现有错误码 `ancestry` 拒绝），写入分支行（所有者为调用者，起点与头都是声明的起点），之后走现有流程。分支已存在且带登记信息时，所有者必须是调用者（`server/access.ts` 的 `editTask()`）、起点必须与声明一致，否则拒绝；之后与普通上传相同，`expectedHead` 不等于分支头仍是 `diverged`。
- 新事实的读取：`server/plan.ts` 的上传声明带上起点，`server/content.ts` 的 `preload()` 用 `CommitStore.path(主干头, 起点)` 看 `reached`（起点等于主干头或主干根时直接成立）。现有的父内容推导（`derive.ts` 的 `taskRecordsAt()` 经 `revertShared()`）在起点不在链上时得到 null、本来就会被拒，但版本没有改动任何记录时它直接返回空内容、绕过这条路径，所以单独核对。`taskRecordsAt()` 已支持起点早于主干头，不用改。
- 锁：`server/scope.ts` 的 `upload()` 已对主干引用加共享锁、对分支引用加排他锁。分支行还不存在时拿不到行锁，两个并发的首次推送由主键冲突分出先后：后到的事务回滚并整条重试（`server/repository.ts` 已把并发插入同一主键归为可重试的失败），重试时分支已存在。
- 幂等：重试沿用本机记录里的同一条待确认上传（`PendingUpload.operationId`），保留期内服务端按回执原样返回（`server/engine.ts` 的 `receipt()`），云端只有一条分支、一份版本。分支标识由本机在建分支时生成并写进本机记录（ADMIN-US-249），不随重试变化。回执按整条命令的指纹比对（`server/engine.ts` 的 `requestFingerprint()`，登记信息在内），所以登记信息随待确认上传一起记下、重试原样发出；这期间分支在本机改了名，也只能等登记确认之后再改云端的名称。本机记录增加「是否已登记」，收到回执后置为已登记。
- `task` 命令不改：仍要求起点等于当时的主干头。本故事之后客户端不再调用它（`createTask()` 由 ADMIN-US-249 改为只在本机建分支），引擎、仓储与契约用例的夹具仍用它建分支；是否下线不在本故事。
- 任务表已有 `base` 列，本故事不需要新迁移。
- 后续故事在此基础上扩展，接口不要定死：ADMIN-US-256 给登记信息加可选的原起点（只在首次登记时声明）。原定复用这里的预加载、`client/push-confirm.ts` 与 `client/push-split.ts` 的直接推送（ADMIN-US-261）随 D-25 不交付。
- 上传的其余校验不变，AC#8 的负例落在这些校验上：调用者有 edit、是分支所有者、父链连续、新版本作者是调用者、内容指纹复算、前像核对、同标识不同内容拒绝（`acceptChain()`）。起点离主干头越远，推导父内容时回退经过的主干版本越多，成本上限在 ADMIN-US-248 复测。

**超限分批**（平台缺口「超限拆分」）

- 服务端不收的文本（AC#7）：版本一旦存成就改不了，里面有一段服务端不收的文本，原样重发永远被拒，这条分支从此推不上去；之后改短的是下一个版本，也没有用。所以存版本之前用服务端解析版本的同一条规则核对（`records.ts` 的 `textRefusal()`：字段取值与版本说明不超过 10000 个字符，不含 U+0000 与不成对的代理项），推送、推送并送审、另存与更新分支都走；核对的是云端头之后的净变更，提示用记录标题与字段标签写明是哪一处，修改原样留在工作树里。说明框也限制输入长度。早先的应用存下的这种版本，在推送、重试与另存时先放回工作树（`TeamTasks.reopenRefused()`）：在云端已确认的头处另起本机分支、写回净变更、清掉待确认上传。记录字段的取值不变；新增的记录是重新写入的，创建与更新时间是放回的时刻。推送入口先核对净变更，那一处还没改短时停在这里、什么都不动；改短之后点一次推送就放回、重新存成版本并上传，清单本来就把版本与工作树折在一起列，放回前后是同一份修改；放回之后一项也不剩（过长的新记录又删掉了、改回了云端原来的内容）时什么都不发，写明这些修改已互相抵消，推送并送审也停在这里，另给一条「没有送审」的提示（成功的推送不弹结果，对话框又已经关上）；核对清单之后又保存过的照旧要求重新核对，版本先不放回。重试不存版本，放回之后写明修改已放回待推送的清单。推送与重试时，有待确认的上传而它自己合格就先不放回，那一批可能已被接受；另存从云端头起带走全部版本，不等它。这批修改里一条记录让出的唯一取值（删除或改名）又被另一条用上时写不回起点，离开原分支之前就拒绝，写明先把哪条记录的哪个字段改成别的取值（`client/carry.ts` 的 `handoverRefusal()`）。唯一约束以本机库实际建的为准（`TeamDatabase.uniqueRules()`）：声明唯一的字段、一对一关联，以及几个字段合起来唯一的索引——最后一种不在数据模式清单里。必须在离开之前判：离开之后再撞上，切回原分支时重放的次序照样撞，原来的位置就回不去了。这次核对在独占段之前先做一遍，被拒时撤销记录还在，可以直接撤销那次改名或新建。事先判不出、写的时候才撞上的（约束里有清单之外的字段）：回到原分支，写明是哪个实体的哪几个字段重复（`repeatedRefusal()`），这时撤销记录已清。任一步失败，记录、版本、分支与本机记录零变化。
- 实际交付（AC#7）：平台补上了按上限拆分的提交（根 US-324），`commit()` 带上限时一次存成几个连续的版本，每个都单独可上传；不导出、不放弃、不重放，业务表与工作树不被改写，所以下面原计划里的导出件库、拆分期间的遮罩与中途续做都没有做，下面的「需要先验证的假设」也不再是开工条件。上限经测试时限 `push-max-changes`、`push-max-bytes` 调小（`client/push-limits.ts`），同步按钮按已确认的版本数显示第几批（`client/controller.ts` 的 `uploadProgress`）。

- 预检必须在 `commit()` 之前：版本一旦存成就不可拆。条目数取 `status().entryCount`；字节数把 `diff()` 的条目按交换记录的单元序列化后估算，口径与 `client/team-tasks.ts` 的 `uploadChunk()` 相同（单个版本连同 4096 字节的请求信封不超过 `requestBodyLimit`）。两个上限做成可注入的参数，供用例调小。
- 步骤二只做预检：超限时不调用 `commit()`，推送入口写明修改超过单次推送的上限。
- 步骤三先在本机拆完，再上传：
  1. 进入 ADMIN-US-250 的独占段。拆分期间工作树被整体改写，其他标签页的保存必须挡住。
  2. `diff()` 读出全部条目，写进本机持久存储并读回核对。体积可能超过 4 MiB，不放 `localStorage`；用协作包自己的一个 IndexedDB 库，库名由团队库名派生（`client/team-database.ts` 的 `teamDatabaseName()`），键为分支。团队库名由「用户 × 团队 × 应用」散列得到，导出件库因此同样按身份隔离（ADMIN-US-222）；它含业务内容，ADMIN-US-234 移除工作台的本机副本时在 `dropStorage()` 成功之后按名删除。
  3. `discard()` 把工作树与业务表退回分支头。
  4. 按批重放并逐批 `commit()`：每批不超过两个上限；新增与修改按被引用的实体在前（沿用 `client/import-anonymous.ts` 的 `importOrder()`），删除按相反顺序；各批沿用确认条的说明并标明第几批。
  5. 全部存成版本后删除导出件，`resetSessionState()` 清撤销栈（放弃与重放都是撤销栈上的步骤），退出独占段。此时业务表与拆分前相同，本机多出若干个未上传的版本，↑N 不变。
  6. 之后按普通推送上传：`nextUpload()` 一次请求装得下几个版本就带几个，进度按已确认的版本数显示。断网或失败后的续传就是普通的重试，不需要再拆。
- 拆分中途页面被关：下次进入工作台时发现未删除的导出件，先在独占段里按导出件记下的进度续做，完成之前实体页保持遮罩。
- 重放用的写入口：`client/team-database.ts` 的 `writeRecords()` 原先只会按给定标识新增（`instantiate()` 加 `saveMany()`）。新增一个按变更写入的入口（已交付为 `writeChanges()`；只按给定标识新增的 `writeRecords()` 随 D-28 删去）：一组「实体、记录标识、操作、改后字段」在同一事务里写完，经 AiaoRX 写入因此进入工作树。ADMIN-US-230 的自动带入、ADMIN-US-273 的「带到新分支」与 ADMIN-US-235 的搬迁共用它，先开工的故事交付，其余复用。

**需要先验证的假设**

- 放弃后按批重放得到的业务行，在业务字段上与放弃前逐字一致（系统字段按 `schema.ts` 的 `systemFieldOf()` 的口径不比较），覆盖删除与修改交叉、关联记录的写入顺序；导出、放弃、重放任一步中断后都能续做；1 万条修改的拆分耗时可接受。
- 步骤三开工前用 V5 的同一对照套件补测这一组场景，并记下 1 万条修改的拆分耗时（毫秒）：ADMIN-US-226 的 V5 只测了普通重放，没有测这一项，它移交本步骤作开工条件（226 AC#11），未测不等于不通过。补测结论不通过时步骤三不开工，AC#7 拆成一条后续故事（计划登记），超限继续按步骤二的预检拦下；本故事带着「超限时由预检拦下」照常标 Done，依赖本故事的 ADMIN-US-231、ADMIN-US-232 不受牵连。

**分叉**

- 推送被服务端判为分叉（`diverged`）时，云端与本机内容都不动。结果提示写明这条分支在另一台设备上已有新版本，并指向分支菜单里的「另存为新分支…」（ADMIN-US-238 在阶段 1 保留的入口；`client/controller.ts` 的 `fork()` 与服务端 `fork` 命令不变）。「需要处理」条目、该分支的推送停用与「放弃本机修改并跟上」随 ADMIN-US-232 交付。

**三端对称与 testid**

- 确认条与结果提示的文案是协作包里的一份原生 DOM，由 ADMIN-US-227 的同步按钮在推送态打开，三端不各写一份。字段差异表复用 `client/diff-table.ts` 的 `changeTable()`（记录显示名、字段标签与取值的显示都已具备），表头从写死的「合并前 / 合并后」改成可传入，确认条用「改前 / 改后」。
- 推送入口是 ADMIN-US-227 的同步按钮 `sync-action` 的推送态（`data-action="push"`）与徽标 `sync-pushable-count`（徽标与 `apps/dev-rx-supabase/src/app/app-header.ts` 同名；D-26 取消 `sync-push`）；「我的修改」页底部推送的标识由 ADMIN-US-231 登记。确认条新增 `push-confirm`（容器）、`push-confirm-row`（一条记录一行，带 `data-entity`、`data-record-id`、`data-operation`）、`push-confirm-message`、`push-confirm-submit`、`push-confirm-cancel`。结果提示沿用 ADMIN-US-227 的 `sync-result`，推送成功时带 `data-branch-head`（云端确认后的分支头）。它接替旧版本信息行上的 `data-local-head`、`data-remote-head`，供用例断言版本标识。这些标识登记进 ADMIN-US-227 的契约与 ADMIN-US-228 的迁移清单。
- 「本机提交历史」列表（`client/task-view.ts` 的 `localHistory()`，带 `data-commit-id`、`data-author-id`）挂在版本信息行下方，随它一起下线。核对版本标识、父链与作者的等价锚点：推送一侧是 `sync-result` 的 `data-branch-head`，导入一侧是 ADMIN-US-230 拉取摘要的 `pull-version` 行（`data-version-id`、`data-author-id`、`data-parent-id`）；服务端一侧照旧用下发接口的交换记录核对。
- 文案进 `messages.ts` 的词条目录，用词受 ADMIN-US-228 的停用词门禁约束。

**用例迁移**

- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts` 里点「同步」的用例（主流程、离线、未保存输入、跨设备分叉）按 ADMIN-US-228 的迁移清单改到顶栏同步按钮的推送态。新增的三端用例放 ADMIN-US-225 的外壳用例目录。

## 实现文件

- `rx-admin-template/packages/collaboration/src/client/controller.ts` —— `sync()`、`upload()` 改为内核的推送命令：先确认、离线不存版本、首次推送带登记信息、分叉与下一步的提示
- `rx-admin-template/packages/collaboration/src/client/sync-workbench.ts`（ADMIN-US-227 新增）—— 推送命令接上确认条、推送段与按记录折叠的函数
- `rx-admin-template/packages/collaboration/src/client/team-tasks.ts` —— `commit()` 接受确认条的说明与捕获位，不再自动重试；超限预检；本机拆分与续做
- `rx-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 本机记录增加「是否已登记」；待确认上传记下登记信息，`uploadCommand()` 原样带出
- `rx-admin-template/packages/collaboration/src/client/team-database.ts` —— `TeamDatabase` 增加按变更写入（新增、按字段修改、删除）的入口
- `rx-admin-template/packages/collaboration/src/client/task-view.ts` —— 删除「同步」「确认同步过期提交」「拉取远端版本」按钮、版本信息行（`meta()`）与「本机提交历史」（`localHistory()`）
- `rx-admin-template/packages/collaboration/src/client/diff-table.ts` —— `changeTable()` 的表头改为可传入
- `rx-admin-template/packages/collaboration/src/client/push-confirm.ts`（新增）—— 确认条的原生 DOM 与结果提示的文案
- `rx-admin-template/packages/collaboration/src/client/push-split.ts`（新增）—— 超限时的导出件库（库名由 `teamDatabaseName()` 派生，派生函数导出给 ADMIN-US-234 按名删除）、分批与续做，纯逻辑可单测
- `rx-admin-template/packages/collaboration/src/server/tasks.ts` —— `taskPlan()` 与 `upload()` 接受登记信息：起点核对、登记、幂等
- `rx-admin-template/packages/collaboration/src/server/plan.ts` —— 上传声明带起点，事实里增加「起点是否在主干第一父链上」
- `rx-admin-template/packages/collaboration/src/server/content.ts` —— 按上一条声明读取路径
- `rx-admin-template/packages/collaboration/src/server/input.ts` —— 上传命令登记信息的校验规则
- `rx-admin-template/packages/collaboration/src/model.ts` —— `Command` 联合里 `upload` 的登记信息
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 确认条、结果提示与各类拒绝原因的词条
- `rx-admin-template/packages/collaboration/src/server/engine.spec.ts` —— 起点在链上与不在链上、登记幂等、越权上传的引擎用例
- `rx-admin-template/packages/collaboration/src/server/repository.integration.spec.ts` —— 登记加上传在真实 PostgreSQL 上的并发与幂等
- `rx-admin-template/packages/collaboration/src/client/controller.spec.ts` —— 推送命令的状态机：未保存输入、离线、超时重试、途中保存
- `rx-admin-template/packages/collaboration/src/client/team-tasks.spec.ts` —— 捕获位冲突、超限预检、拆分与续做
- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 点「同步」的用例改到顶栏推送；`localCommits()` 助手随「本机提交历史」下线，改读 `data-branch-head` 与 ADMIN-US-230 的 `pull-version`
- `rx-admin-template/packages/collaboration/e2e/shell/`（ADMIN-US-225 新增）—— 确认条、失败重试、越权负例与分批的三端用例

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)；[统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C02、C03 的修订与 C07；C12；[C13「待确认请求不停用命令」](../../collaboration-contract.md#待确认请求不停用命令)
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-15、D-16、D-24；[D-25、D-26](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)；[D-29](../../decisions.md#d-29多标签页写入待确认请求与本机库下线按-git-的做法收口)
- [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)
- 前置：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)
- 前置：[ADMIN-US-206 草稿云同步、跨设备续作与离线恢复](ADMIN-US-206-draft-sync-offline-recovery.md)
- 前置：[ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)（推送段与独占段）
- 前置：[ADMIN-US-230 顶栏显式拉取：主干落地并立即可见](ADMIN-US-230-explicit-pull-visible.md)（落后数的来源，按变更写入的入口共用，导入一侧的版本锚点）
- 同批：[ADMIN-US-238 实体页](ADMIN-US-238-team-space-entity-pages.md)（未保存输入的定位，上下文区保留的旧入口）
- 同批：[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)（用例迁移清单与 testid 盘点）
- 旧故事：[ADMIN-US-205 任务草稿与连续编辑](ADMIN-US-205-task-draft-continuous-editing.md)（AC#5、AC#8、AC#9 由本故事接替）
- 旧故事：[ADMIN-US-218 差量提交与有界命令成本](ADMIN-US-218-delta-commits-bounded-cost.md)（AC#5 保留，入口改到确认条）
- 旧故事：[ADMIN-US-221 团队任务草稿落在 AiaoRX 工作树](ADMIN-US-221-task-drafts-on-working-tree.md)
- 旧故事：[ADMIN-US-222 本机库按账号隔离：工作台库与团队库按身份命名并绑定](ADMIN-US-222-identity-bound-local-databases.md)（导出件库随团队库按身份隔离）
- 后续：[ADMIN-US-231 我的修改](ADMIN-US-231-sync-center.md)（页底的推送）、[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-234 只在此设备的内容：退出拦截、导出与移除](ADMIN-US-234-device-only-content-protection.md)（移除副本时删导出件库）、[ADMIN-US-236 本机副本自检与修复](ADMIN-US-236-local-copy-self-check-repair.md)（损坏分支上推送的停用原因）、[ADMIN-US-252 离线开工](ADMIN-US-252-offline-start.md)
- 后续：[ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)（登记信息加原起点）、[ADMIN-US-262 一步送审与请求合并](ADMIN-US-262-one-step-submit-request-merge.md)（结果提示的下一步，含自 [ADMIN-US-261](../../archive/collaboration/ADMIN-US-261-direct-push-to-main.md) 并入的一键合并到主干）
- D-38 撤回：[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（原定的工作树内推送）
- 验证与复测：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)、[ADMIN-US-248 规模、配额与保留](ADMIN-US-248-space-scale-quota-retention.md)
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)
- 平台能力：[US-319 导入远端提交：保留提交身份并快进分支头](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)
- 平台能力：[US-320 放弃与恢复回写业务表](../../../../requirements/stories/collaboration/US-320-discard-restore-projection.md)（超限分批用到 `discard()`）
