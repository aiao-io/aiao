---
id: ADMIN-US-251
title: 升级后存量分支与变更请求照常可用
status: Done
priority: Medium
epic: ADMIN-EPIC-008
created: 2026-11-29
updated: 2026-12-04
tags: [admin, branch, migration, upgrade, collaboration]
dependsOn: [ADMIN-US-229, ADMIN-US-249]
capabilities: []
---

# 用户故事：升级后存量分支与变更请求照常可用

> 2026-12-07 归档。产品尚未上线，首发从当前格式初始化。正文记录预演版本曾考虑的升级需求与当时的证据。见 [D-31](../../decisions.md#d-31首发无需旧版本升级)。

## 作为/我想要/以便

**作为** 升级前就在用团队协作的成员
**我想要** 升级后原来的任务都显示为分支，进行中的变更请求照常可用，我上次停着的那条分支上没推送的修改还在
**以便** 换了模型不用在云端重做任何工作，也知道哪些东西还在

## 背景

- 交付阶段：阶段 2，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)。不承接旧验收。阶段 2 出口演示的「存量分支与变更请求升级后照常列出，数量与云端一致」对应 AC#1。
- 本故事按缩减范围承诺。产品尚未上云：D-09 第 6 条写明产品尚未部署、存储重构不涉及线上数据迁移；D-12 把部署验收放在本机的自托管预演栈上，云上上线不是关闭条件（[决策](../../decisions.md)）。没有线上用户，存量只存在于团队成员自己的开发与预演环境，以及他们浏览器里的本机副本。所以云端存量照常显示，本机的旧记录不转换；本机旧记录的逐条转换、其他分支上未同步修改的保留与旧的待确认请求的转换另立 [ADMIN-US-274](ADMIN-US-274-upgrade-convert-local-ledger-pending.md)，标价值待证，出现需要保留未推送修改的真实用户时再准入。
- 服务端的存量不需要迁移。任务行（`rxdb-admin-template/supabase/migrations/202611170002_workspace_tables.sql` 的 `admin_private.tasks`：标识、名称、所有者、起点、另存来源）、任务头与变更请求在新模型里原样使用；[ADMIN-US-229](../../stories/collaboration/ADMIN-US-229-explicit-push.md) 放宽登记起点也不改表。存量任务都是从当时的主干头建的，起点本来就在主干历史上。
- 本机的存量有三处（协作包 `rxdb-admin-template/packages/collaboration/src/`，本节路径同此前缀）。一是团队库：每个任务一条平台分支（`task/<云端标识>/<随机后缀>`），已保存未同步的修改在它的工作树里，已存成、未上传的版本在它的版本链上（`client/team-tasks.ts`）。二是本机任务账本：`localStorage` 的 `admin-collaboration-tasks-v1:<用户>`，每个任务一条，记着名称、起点、平台分支、云端已确认的头、未完成的上传、能否离线解锁（`client/task-ledger.ts` 的 `TaskEntry`）。三是待确认请求：`sessionStorage` 的 `admin-collaboration-pending:<用户>`，每个账号一个槽，按标签页保存，关掉标签页即丢（`client/controller.ts` 的 `pending()`）。
- 新模型改了这三处的读法：[ADMIN-US-249](../../stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md) 的本机分支记录改为每条分支一个键，[ADMIN-US-237](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md) 把能否离线解锁改为按空间记，[ADMIN-US-232](../../stories/collaboration/ADMIN-US-232-needs-attention-divergence-uncertain-session.md) 把待确认请求改为按分支的多条记录。本故事不读旧格式：团队库里的数据格式不变，上次停着的那条分支由 249 的「记录缺失时的找回」接住，其余旧记录原样留在本机。
- 规则依据：[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)中的 C09（升级前遗留、尚未送审的变更请求显示为「未送审」；升级前已合并的存量分支同样自动收起）；[D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-16、D-23。

## 范围边界

### In Scope

- 存量任务显示为分支：名称、所有者与状态（已推送、审核中、已合并）由云端现有数据推出，列在芯片下拉里，数量与云端一致
- 升级后的位置：上次停着的分支上有未同步的修改时留在那条分支上，修改都在；否则回到「主干」
- 此设备上的其他存量分支标「未取回」，切换时按 ADMIN-US-249 取回云端版本
- 进行中的变更请求照常可用；升级前的草稿变更请求显示为「未送审」
- 升级说明：哪些本机内容不转换、升级前要做什么

### Out of Scope

- 旧账本的逐条转换、其他分支上未同步修改与未上传版本的保留、未完成上传按原幂等键续传、全局待确认请求的转换、按空间汇总离线解锁、本机记录损坏时的重建（[ADMIN-US-274](ADMIN-US-274-upgrade-convert-local-ledger-pending.md)，价值待证）
- 旧本机工作台数据搬入个人空间（[ADMIN-US-267](../../stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)）
- 旧的设备共用库：不打开、不迁移、不删除（D-11 第 4 条，ADMIN-US-222 AC#6）
- 服务端数据迁移与历史数据清洗：不需要，不做
- 已合并存量分支收进「已归档」分区（[ADMIN-US-253](../../stories/collaboration/ADMIN-US-253-branch-management.md)）；253 交付之前它们在芯片下拉的「已合并」分组里，交付后不再出现在下拉里
- 已合并分支上未推送修改的搬迁（[ADMIN-US-235](../../stories/collaboration/ADMIN-US-235-after-merge-local-landing.md)）
- 存量审批策略显示为主干保护的哪一档（[ADMIN-US-243](../../stories/collaboration/ADMIN-US-243-space-settings-protection-stages.md)）；存量界面与用例的换词（[ADMIN-US-228](../../stories/collaboration/ADMIN-US-228-terminology-switch-e2e-migration.md)）
- 降回旧版本：不支持

ADMIN-US-274 接替旧账本和全局待确认槽的处理。原验收继续保护云端分支、变更请求和修改记录的连续性。见 [ADMIN-US-274](ADMIN-US-274-upgrade-convert-local-ledger-pending.md)。

## 验收标准

| #   | 前置条件                                                                                                                                              | 操作                                                                                 | 预期结果                                                                                                                                                                                                                                                                                  | 状态 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 升级前我在空间里有三条分支（旧界面里叫任务）：甲已推送、乙审核中、丙已推送；上次停在甲，甲有 2 条已保存、未同步的修改；乙、丙在此设备没有未同步的修改 | 升级后进入空间，不做任何操作；打开芯片下拉                                           | 停在甲：芯片「分支：甲 · 已推送 · 未推送 2」，列表是甲的数据，这 2 条记录的字段取值与升级前相同。下拉列出乙（审核中）与丙（已推送），名称与状态取自云端，都标「未取回」；我名下的分支数与云端一致。没有任何修改被自动推送，云端各分支的头不变；旧的本机记录原样留在本机，没有被改写或删除 | ✅   |
| 2   | 同 AC#1                                                                                                                                               | 切到丙；再切回甲点推送并确认                                                         | 丙：取回它的云端版本，版本的标识、作者与云端一致，未推送 0。甲：2 条修改存成一个新版本并上传成功，云端甲只多出这一个版本，不出现分叉提示，未推送 0                                                                                                                                        | ✅   |
| 3   | 升级前有一条已合并的分支丁、一条已推送的分支丙，此设备都没有它们的未同步修改；分两种情形：上次停在丁；上次停在丙                                      | 升级后进入空间并打开芯片下拉                                                         | 两种情形下位置都是「主干」，列表是本机主干的数据；丁在下拉的「已合并」分组里，只读、不能切换；丙标「未取回」                                                                                                                                                                              | ✅   |
| 4   | 升级前我是两条变更请求的作者：一条在旧界面里是草稿；另一条待审核，已有讨论、一条批准与一条退回修改                                                    | 升级后分别打开，并在芯片下拉里查看两条来源分支；在待审核那条的分支上取回并再推送一次 | 前者显示为「未送审」，来源分支为已推送；后者显示为审核中，来源分支为审核中。各自原有的讨论、批准与退回修改都在，指向的分支与版本不变；再推送后变更请求指向新版本。升级本身没有改写云端的任何分支、版本与变更请求                                                                          | ✅   |
| 5   | 三端                                                                                                                                                  | 以 Angular、React、Vue 三个应用为目标，用同一份升级前的数据运行同一份用例            | 结果一致                                                                                                                                                                                                                                                                                  | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（三端浏览器用例已在真栈三端运行通过——react/angular/vue，中文与英文各一遍）：

- 复验入口：三端 `pnpm nx run rxdb-admin-template-fullstack-e2e:e2e`（`packages/collaboration/e2e/shell/upgrade-existing.spec.ts`，三条用例都带 `@bilingual`）；单测在协作包目录 `npx vitest run src/client/upgrade.spec.ts`。
- 升级前的数据：云端经旧的 `task`、`upload`、`pr`、`pr_state`（合并另用 `candidate`、`merge`）命令现造；本机团队库单测用 `client/team.testing.ts` 的 `legacyTaskBranch()`（照旧版本打开任务的做法：主干镜像跟到云端主干头，在起点建 `task/<云端标识>/<随机后缀>`、导入云端版本），旧账本用新增的 `client/task-ledger.v1.testing.ts`；三端用例的做法见下面「偏差」第 1 条。
- AC#1 ✅：e2e「升级前停在甲（2 条已保存未同步的修改）……」的前半（芯片「分支：甲 · 已推送 · 未推送 2」、列表三条取值、乙审核中与丙已推送都标未取回、下拉分支数等于云端我名下的分支数、页面没有发出命令、服务端投影的分支头与版本不变、旧账本原样）。单测：`src/client/upgrade.spec.ts` 的「上次停在已推送的甲……（AC#1）」（真实 working-tree：留在甲的平台分支上、名称与起点取云端、记为已登记、2 条记录取值不变、只补这一条记录、其余旧分支留在库里、旧账本原样、云端不变）与「停在甲：甲已推送、已取回……（AC#1）」（控制器：芯片下拉 3 条、没有重复的「找回的修改」、不发命令）。
- AC#2 ✅：同一条 e2e 的后半（丙取回后列表是丙的云端数据、未推送 0、云端不变；切回甲推送成功、新版本的父是升级前的甲头、云端只多这一个版本、其余分支头不变）。「版本的标识、作者与云端一致」在单测里断言：`upgrade.spec.ts` 的「切到丙取回它的云端版本……（AC#2）」（取回的版本标识、父与作者等于云端；推送不带登记信息、从云端头接上，云端甲只多一个版本）。
- AC#3 ✅：e2e「升级前停在已合并的丁或已推送的丙……」（两种情形依次升级：芯片「主干」、列表是本机主干的数据、丁在「已合并」分组里停用、丙标未取回）。单测：`upgrade.spec.ts` 的「上次停在已合并的丁或已推送的丙……（AC#3）」（真实 working-tree）与「停在已合并的丁……（AC#3）」（控制器）。
- AC#4 ✅：e2e「升级前是两条变更请求的作者……」（升级前后服务端投影的分支、版本、变更请求、讨论、评论与审核记录逐项相同；下拉里戊已推送、己审核中；变更请求页里草稿为「未送审」、待审核的讨论还在；在己上取回并再推送之后变更请求仍待审核、合并预览的来源是新版本，讨论与原有的批准、退回修改都在）。单测：`upgrade.spec.ts` 的「两条变更请求……（AC#4）」（控制器 + 内存服务端）。
- AC#5 ✅：同一份用例由三个 Playwright 项目各跑一遍（中英文各一遍），三端没有各自的代码。
- 找回的分支上已存成、未上传的版本（技术笔记）：`upgrade.spec.ts` 的「还没发出……」（↑N 计入、新的幂等键、不带登记信息）、「旧版本发出过、服务端已接受、回执没确认……」（未推送 0、不多出版本）、「云端头不在本机分支上……」。旧账本不读：`src/client/task-ledger.spec.ts` 的「升级前的旧账本……不转换、不读」；旧的全局待确认请求被忽略：`src/client/controller.spec.ts` 的「升级前留在全局单槽……」。

交付中补上的缺口（先写红测试再改）：

1. 升级前的版本没有「首次载入已完成」的标记，升级后第一次进入按首次载入处理：载入切到主干镜像导入，之后不切回，定位置时激活的已是主干镜像，上次停着的分支找不回来。`client/team-tasks.ts` 的 `enterSpace()` 改为载入结束（含中途失败）切回载入前激活的分支。
2. 「记录缺失时的找回」把旧任务的平台分支补成未登记的「找回的修改」：芯片显示仅在此设备，下拉里与云端的同一条分支重复，第一次推送还会带着登记信息去登记一个已存在的标识。`locate()` 新增 `remote`（云端我名下的分支，控制器从空间页投影传入），分支标识在其中时记为已登记，名称与起点取云端；云端头在本机这条分支的历史上时记为云端已确认的头，不在时（升级前另一台设备又推送过）只认起点，由推送前的分叉判断接手。

偏差：

1. 三端用例在新文件 `e2e/shell/upgrade-existing.spec.ts`，不在 `e2e/collaboration.spec.ts`。浏览器里的应用不向页面交出团队库，本机团队库的「升级前」用应用自己的取回造出：取回的做法与旧版本打开任务相同（在起点建 `task/<云端标识>/<随机后缀>`、导入云端版本），再在停着的那条上保存修改；之后在下一次载入页面、应用的脚本运行之前删掉新版本才有的本机记录（分支记录、首次载入标记、本机主干头、待确认请求与拉取进行中标记），按 `task-ledger.v1.testing.ts` 写出旧账本、在 `sessionStorage` 留一个旧的全局待确认请求。与真实的升级前相比，库里多一条新版本第一次进入时建的未命名工作分支（不再被引用），以及新版本才有的工作台记录、主干保护缓存与数据模式清单这几个本机键。
2. AC#2「版本的标识、作者与云端一致」的证据在单测层（页面上没有逐版本显示标识与作者的地方）；e2e 断言取回的数据、未推送 0 与云端不变。
3. AC#4 里变更请求的状态词：变更请求页当前写作「待审核」（`client/pr-view.ts` 的 `prStatus`），芯片下拉里分支状态写作「审核中」；用例按现行词断言，状态词待产品负责人确认（见技术笔记）。
4. 已合并的丁在「已合并」分组里同样带「未取回」（AC#3 没有写到，按 ADMIN-US-249 的下拉写法）。

## 技术笔记

未带前缀的路径相对协作包源码 `rxdb-admin-template/packages/collaboration/src/`。

- 不新增服务端命令与迁移，不依赖平台新能力，不读旧格式。团队库里的平台分支、工作树条目与版本原样使用，不重写。

**升级后进入空间**

- 由 ADMIN-US-249 的进入步骤处理，本故事不另写进入逻辑。激活的是一条旧任务的平台分支，新格式的本机记录里没有它：249 的「记录缺失时的找回」读它的 `status()`，有工作树条目就补一条记录、留在这条分支上，云端标识取自分支 ID，空间页投影里有这个标识，所以记为已登记，名称与状态取投影（AC#1）；没有工作树条目就在本机主干头新建工作分支，界面显示「主干」（AC#3）。
- 找回的分支上已存成、未上传的版本（旧账本 `uploads` 里的那批）在 ↑N 里与工作树条目按记录合并计数，推送时按 ADMIN-US-229 的现有路径上传：旧的幂等键随旧账本留在原处，这次用新的幂等键，服务端按版本标识去重，不会多出版本。
- 其余旧任务的平台分支不再引用，原样留在本机库里。云端我名下的分支从空间页投影读出，在下拉里标「未取回」；切换时走 249 的取回，在起点新建一条平台分支并导入云端版本（AC#2）。
- 状态词由 ADMIN-US-249 的推导给出，数据来自空间页投影：有待审核的变更请求为审核中，变更请求已合并为已合并，其余为已推送。存量的草稿变更请求（服务端状态 `draft`）显示为「未送审」，不是待审核，所属分支按 C09 显示已推送；它只能送审或撤回，由 [ADMIN-US-262](../../stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md) 交付送审入口。变更请求的状态词（未送审、审核中、已关闭、已合并）按计划的推荐写，待产品负责人确认，改词时同步 AC#4。
- 已合并的存量分支：服务端对已合并分支的上传继续拒绝（`server/tasks.ts` 的 `upload()`：「已合并任务请开始新任务」）。AC#3 的「丁在下拉的『已合并』分组里」是 ADMIN-US-253 交付之前的呈现；253 交付后这个分组下线，丁收进分支页的「已归档」分区（状态标签仍为「已合并」），由 253 在交付的同一个 PR 里把这一句改为在分支页断言，并在 AC#3 旁注明接替。

**不转换的本机内容**

- 旧账本键 `admin-collaboration-tasks-v1:<用户>` 不读、不写、不删，原样留在本机，ADMIN-US-274 若准入就从它转换。其中记着的其他任务上的未同步修改与未上传版本，本故事不保证还能看到。
- 旧的全局待确认请求（`sessionStorage` 的单槽）不转换：新版本只读 ADMIN-US-232 的按分支记录，旧槽被忽略。
- 能否离线解锁按 ADMIN-US-237 的空间级记录，升级后要先联网进入一次空间才建立；在那之前离线冷启动不能进入，显示 237 的说明页。
- 升级说明写进包 README：升级前在旧版本里把各任务上的未同步修改推送或放弃、确认或放弃待确认的请求；升级后先刷新全部标签页；只有上次停着的那条分支上的未同步修改会保留；不支持降回旧版本。

**升级前的数据**

- 用例的升级前数据由测试助手现造，不在某个旧版本上录制，也不依赖旧版本代码：云端经服务端测试助手发旧的 `task`、`upload`、`pr`、`pr_state` 命令造出任务、版本与变更请求；本机团队库用 `TeamDatabase` 在起点建 `task/<云端标识>/<随机后缀>` 形状的平台分支、导入云端版本并写入工作树条目；旧格式账本由 `task-ledger.v1.testing.ts` 写入。三端共用同一组助手，ADMIN-US-249 合入之后照样能造出来。

**三端对称**

- 全部在协作包内核里，三端没有各自的代码。AC#5 用同一组助手造的数据在三端各跑一遍。

## 实现文件

- `rxdb-admin-template/packages/collaboration/src/client/task-ledger.v1.testing.ts`（新增）—— 旧格式账本的写入助手，只给测试用
- `rxdb-admin-template/packages/collaboration/src/client/team.testing.ts` —— `legacyTaskBranch()`：造升级前团队库里旧任务形状的平台分支、导入云端版本（真实库与内存桩都能用）
- `rxdb-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 首次载入结束切回载入前激活的分支；找回的分支在云端我名下时记为已登记（`locate()` 的 `remote`）
- `rxdb-admin-template/packages/collaboration/src/client/controller.ts` —— 进入空间定位置时传入云端我名下的分支
- `rxdb-admin-template/packages/collaboration/src/client/upgrade.spec.ts`（新增）—— 内核（PGlite 真实 working-tree）与控制器（芯片下拉）两层的升级用例
- `rxdb-admin-template/packages/collaboration/e2e/shell/upgrade-existing.spec.ts`（新增）—— 升级的三端用例
- `rxdb-admin-template/packages/collaboration/README.md` —— 「团队分支：工作台库与 working-tree」一节的「从旧版本升级」：不转换的本机内容、升级前要做的事、升级后先刷新全部标签页、不支持降回旧版本

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)：「可裁剪项」
- [协作共享契约](../../collaboration-contract.md)：C09
- [Admin 产品决策](../../decisions.md)：D-09 第 6 条、D-12、D-16、D-23
- [ADMIN-EPIC-008](../../epics/ADMIN-EPIC-008.md)
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](../../stories/collaboration/ADMIN-US-249-working-branch-and-branch-chip.md)（记录缺失时的找回、取回、状态推导）
- 前置：[ADMIN-US-229 顶栏显式推送](../../stories/collaboration/ADMIN-US-229-explicit-push.md)（找回的分支再推送）
- 价值待证的后续：[ADMIN-US-274 升级不丢本机工作：旧记录转换与待确认请求](ADMIN-US-274-upgrade-convert-local-ledger-pending.md)
- 相关：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](../../stories/collaboration/ADMIN-US-237-space-switcher-routes-restore.md)（空间级解锁记录）、[ADMIN-US-253 分支管理：列表、改名、归档、恢复与删除](../../stories/collaboration/ADMIN-US-253-branch-management.md)（存量已合并分支自动归档）、[ADMIN-US-262 一步送审与请求合并](../../stories/collaboration/ADMIN-US-262-one-step-submit-request-merge.md)（未送审变更请求的送审入口）、[ADMIN-US-235 合并之后的本机落地](../../stories/collaboration/ADMIN-US-235-after-merge-local-landing.md)、[ADMIN-US-267 本机工作台库下线](../../stories/collaboration/ADMIN-US-267-migrate-local-data-into-personal-space.md)
- 旧故事：[ADMIN-US-205 任务草稿与连续编辑](../../stories/collaboration/ADMIN-US-205-task-draft-continuous-editing.md)、[ADMIN-US-206 草稿云同步、跨设备续作与离线恢复](../../stories/collaboration/ADMIN-US-206-draft-sync-offline-recovery.md)、[ADMIN-US-221 团队任务草稿落在 RxDB 工作树](../../stories/collaboration/ADMIN-US-221-task-drafts-on-working-tree.md)、[ADMIN-US-222 本机库按账号隔离：工作台库与团队库按身份命名并绑定](../../stories/collaboration/ADMIN-US-222-identity-bound-local-databases.md)
