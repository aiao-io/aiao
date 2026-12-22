---
id: ADMIN-US-230
title: 顶栏显式拉取：主干落地并立即可见
status: Done
priority: High
epic: ADMIN-EPIC-006
created: 2026-11-29
updated: 2026-12-22
tags: [admin, sync, pull, collaboration]
dependsOn: [ADMIN-US-206, ADMIN-US-219, ADMIN-US-226, ADMIN-US-227, ADMIN-US-249, ADMIN-US-250]
capabilities: [rx:US-319, rx:US-306, rx:US-314]
---

# 用户故事：顶栏显式拉取：主干落地并立即可见

## 作为/我想要/以便

**作为** 工作台成员（含只读成员）
**我想要** 在顶栏同步按钮上看到云端有多少新版本，点拉取后马上在正在看的列表里看到
**以便** 看到的不是过期数据，也不会在编辑中途被悄悄改掉

## 背景

- **D-32 改写（2026-12-08）**：空闲时的同步按钮写「检查更新」（[D-32](../../decisions.md#d-32协作三页照-github-desktop-与-github-改版我的修改与历史合成一页审计照拉取请求分支页照-branches) 第 5 项），对应 GitHub Desktop 的「Fetch origin」：检查成功不弹结果提示，只更新上次检查时间（GitHub Desktop 在 Fetch 之后也只更新「Last fetched」），AC#6 随之改写。按钮旁的下拉 `sync-action-menu` 已于 2026-12-07 取消，下文提到下拉之处不再适用。
- **D-35 改写（2026-12-11）**：[D-35](../../decisions.md#d-35分支菜单只留切换说明文字全部移出菜单) 把落后说明与上下文说明移出分支菜单：菜单是纯列表、只写分支名，落后 N 只写在分支芯片上；「查看主干」仍是分支菜单里的「主干」一项。AC#3、AC#4 按此改写，判定与数据不变。
- **D-28 改写（2026-12-03）**：[D-28](../../decisions.md#d-28线上同步与实体页减负) 撤下实体页上方的旧「工作台」面板：落后 N 的常驻说明（`branch-behind`）、分叉说明与上下文说明（`branch-context`）进分支菜单，打开芯片下拉即见；「查看主干」按钮取消，改为在分支菜单里选「主干」。AC#3、AC#4 按此改写，判定与数据不变。
- **D-25、D-26 改写（2026-12-01）**：拉取入口改为顶栏同步按钮的拉取态与下拉里的「检查更新」（[D-26](../../decisions.md#d-26外壳减负顶栏只留全局入口分支进底部状态栏推送与拉取合成一个按钮修改独立成页) 第 3 项，ADMIN-US-227 的单按钮）：有待拉取的版本时按钮为「拉取 ↓M」，同时有未推送修改时一并显示 ↑N，拉取完成后才变为推送；都没有时为「已是最新」，点击执行一次检查；「检查更新」只检查、不导入。待拉取清单从同步中心移到「我的修改」页的历史页签（第 5 项，[ADMIN-US-231](ADMIN-US-231-sync-center.md)）。直接推送取消（[D-25](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干) 第 3 项），常驻提示里直接推送主干位置的写法与直接推送版本的呈现随之删去，主干上的版本一律呈现为「合并：〈变更请求标题〉」；没有空间与切换器，AC#8 的跨空间账号改为非成员，AC#12 改为离开工作台去本机库再回来。AC#1、AC#6、AC#8、AC#12 按此改写，AC#4 里的「芯片下拉」改称分支菜单；规则见 [C12](../../collaboration-contract.md#c12统一工作台主干写入与压缩合并)，处置见[改动清单](../../plans/unified-workbench-tasks.md)。
- **解除阻塞（2026-12-01）**：[ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 的 V4 首轮不通过（整段落在 `switchBranch()` 进行中的保存被平台静默丢失），本故事曾标 Blocked；平台按[根 US-323](../../../../requirements/stories/collaboration/US-323-switch-branch-writes-never-lost.md) 修复后同一用例复验 200 轮零丢失（[阶段 0 技术验证记录](../../plans/sync-workbench-validation-verification.md)），回到待办。V2 的结论是「只是重建与重放超时」：自动带入不交付，AC#3 已改按常驻提示、AC#10 已改按分叉条目验收（步骤四不在本轮）；按改写后的 AC 交付。拉取不切换（导入到非激活分支）留在根 US-332 立项池，不阻塞本故事。
- 交付阶段：阶段 1，顺序与出口见[计划](../../plans/sync-workbench-redesign-tasks.md#分阶段交付)；归属 [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)。前置阶段 0 的 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V2、V4、V5 的结论）与同在阶段 1 的 [ADMIN-US-227](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)、[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)、[ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)；[ADMIN-US-229](ADMIN-US-229-explicit-push.md) 依赖本故事的落后数，在本故事之后标 Done。
- 现状：主干的新版本到不了本机数据（协作包 `rx-admin-template/packages/collaboration/src/`，本节路径同此前缀）。团队库里的主干镜像分支（`client/team-tasks.ts` 的 `sharedBranchId`）只在首次打开某个任务时拉取一次（`createTaskBranch()`）；此后别人合并进主干的数据不会进入本机，任务里看到的一直是「任务起点加我的修改」。协作页的主干只读面板另走一条路，直读服务端（`client/controller.ts` 的 `sharedRecords()`）。
- 现状：「拉取远端版本」（`client/controller.ts` 的 `fetchRemote()`、`client/team-tasks.ts` 的 `fastForward()`）只把同一账号在别的设备上传的版本快进到本机；按钮只在云端分支头与本机记录不同时出现，没有数字；本机有任何修改或未上传的版本时被拒。实时通知只刷新元数据：`client/controller.ts` 的 `applySignals()` 收到 `shared`、`tasks` 类通知后重读团队页，不导入版本；没有上次检查时间，也没有回到前台时的重算（`client/mount.ts` 只监听 `online` 与 `offline`）。
- 平台约束：`importCommits()` 只写当前激活的分支，要求工作树干净，只沿第一父链快进，只在主检出位可用（`packages/rx-plugin-working-tree/src/working-tree/import-command.ts`）。拉取主干因此要把主检出位临时切到主干镜像；所有成员常驻主干头上的一条本机工作分支（D-16，[ADMIN-US-249](ADMIN-US-249-working-branch-and-branch-chip.md)），切换期间的写入由 [ADMIN-US-250](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md) 的锁与遮罩挡住。
- 规则依据：[D-14～D-24](../../decisions.md#d-14单一数据通道) 中的 D-15（显式边界与 ↓N）、D-16（主干镜像与工作分支）、D-20（重放与共用的字段级合并）；[共享契约的下一版规则](../../collaboration-contract.md#下一版规则)中的 C07（↓N 定义、拉取的三种落地方式）、C03 修订的第 3 条（快进只在点拉取时发生）与 C02 修订保留的「拉取到的变化不能记成拉取者的版本」。
- 承接的旧验收：ADMIN-US-206 AC#2、AC#6；ADMIN-US-219 AC#7（数据面改为显式拉取）。旧故事保持 Done 留档，本故事交付时在对应旧 AC 旁注明接替关系。[ADMIN-US-219](ADMIN-US-219-supabase-native-read-realtime.md) AC#7 的「恢复后补齐」此后只指元数据与 ↓N，数据由用户点拉取取回。

## 范围边界

### In Scope

- 拉取入口：顶栏同步按钮的拉取态（「拉取 ↓M」，同时有未推送修改时一并显示 ↑N）与「已是最新」时的检查，以及下拉里的「检查更新」（按钮、判定与下拉属 ADMIN-US-227，本故事交付拉取与检查的执行体）
- ↓N：云端主干领先本机主干的版本数，加上当前分支在云端领先本机的版本数，不按作者排除；随实时通知增加，在重连、回到前台、每次命令后重算，并显示上次检查时间
- 拉取主干：把云端主干的新版本导入本机主干，版本的标识、合并人、说明与云端一致；本机主干头记进本机记录，不切换分支即可读到
- 落地方式「跟上」：当前没有修改时，列表立即显示最新主干
- 落地方式「自动带入」：分支仅在此设备、与主干新版本没有冲突时，把我的修改挪到最新主干上
- 落地方式「常驻提示」：分支已推送或有冲突时，修改原样保留，芯片常驻显示落后几个主干版本（D-35：菜单里不写说明，状态与条数到分支页看），入口是分支菜单里的「主干」一项
- 当前分支的跨设备快进：本机没有修改时直接快进；只有还没存成版本的修改时，快进后用与「自动带入」相同的判定把修改带上去；本机有未上传的版本、有同字段冲突或带不上时不覆盖，登记一条分叉条目并在实体页上方常驻显示
- 拉取结果摘要：拉取了几个版本，主干版本写作「合并：〈变更请求标题〉」并标合并人，新增、修改、删除各几条记录，可筛出本次更新的记录；一次拉取超过 20 个版本时逐条列最近 20 个并写明其余数量，其余在历史里查看；版本说明的格式化函数供历史分区、「我的修改」页的历史页签、合并后提示、覆盖标注、历史页与审计复用（复用方见技术笔记）
- 不该拉取时不拉取：有未保存输入、离线；中途失败不丢数据，可续拉
- 旧「刷新团队状态」按钮下线，由同步按钮的检查与下拉里的「检查更新」取代

### Out of Scope

- 常驻提示上的一键「更新分支」与已推送分支的更新（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)）、已送审分支的接替（[ADMIN-US-257](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)）
- 冲突的逐项选择界面（[ADMIN-US-255](ADMIN-US-255-readable-diff-conflict-resolution.md)）
- 分叉条目的处置动作「放弃本机修改并跟上」、侧栏「我的修改」入口上的需要处理数与该页的条目卡片、分叉时同步按钮指向需要处理（[ADMIN-US-232](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)）；本故事登记条目，出路指向阶段 1 保留的「另存为新分支…」
- 自己的变更请求被合并后回到主干、未推送修改的搬迁，以及自己触发合并后的主干自动快进（[ADMIN-US-235](ADMIN-US-235-after-merge-local-landing.md)）；阶段 1 内当前分支已合并时拉取落入常驻提示，提示里未并入的主干版本含这次合并本身，下一步按已合并的写法（见技术笔记「三种落地方式」），不写「可以继续修改并推送」
- 分支被接替后 ↓N 按接替分支计、拉取时跟到接替分支（[ADMIN-US-256](ADMIN-US-256-update-branch-local-or-unreviewed.md)，扩展本故事的读取函数）
- 「我的修改」页历史页签里的待拉取清单（[ADMIN-US-231](ADMIN-US-231-sync-center.md)）
- ↓N 重算的调度（事件合并、回到前台的监听）、同步按钮的判定顺序与徽标的呈现（ADMIN-US-227）；本故事接入 ↓N 的来源
- 跨标签页的锁、遮罩、分支跟随与撤销边界，主干镜像上有本机修改时的遮罩（ADMIN-US-250）
- 本机副本与云端对不上时的修复流程（[ADMIN-US-236](ADMIN-US-236-local-copy-self-check-repair.md)，阶段 2）；本故事只保证检测到后停止导入、不写入、修改不丢。阶段 1 主干镜像被写入时只有 ADMIN-US-250 的遮罩与它给出的出路
- 工作树标签页里的拉取：[D-38](../../decisions.md#d-38撤回受阻的五条故事并归档) 撤回（[ADMIN-US-260](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md) 撤回归档），Admin 不提供工作树
- 首次进入工作台的全量载入（[ADMIN-US-237](ADMIN-US-237-space-switcher-routes-restore.md)）与载入进度、续传（[ADMIN-US-239](ADMIN-US-239-first-load-offline-import-local.md)）
- 取回此设备还没有的我的分支（ADMIN-US-249 的分支菜单）；查看同事分支的改动（[ADMIN-US-254](ADMIN-US-254-team-branches-transfer.md)）
- 直接推送主干位置上的常驻提示与直接推送版本的呈现：D-25 取消（ADMIN-US-261 不交付）
- 自动拉取、定时拉取：不做（D-15）

### 前置的平台能力

- 已有并直接使用：`importCommits()`（[US-319](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)）；`status()`、`diff()`（[US-306](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)）；`createBranchFromCommit()`（[US-314](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md)）；history 插件的 `switchBranch()` 与 `resetSessionState()`。
- 缺口「导入提交到非激活分支或分支级写保护」：由 [ADMIN-US-226](ADMIN-US-226-tech-validation-platform-gap-stories.md) 在根需求立项。平台交付前每次拉取多两次分支切换，靠 ADMIN-US-250 的锁与遮罩保护；根 US-332 交付后拉取改为导入非激活的主干镜像、全程不切换，见技术笔记末节。

## 验收标准

| #   | 前置条件                                                                                                                                                                                               | 操作                                                                                   | 预期结果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | 状态 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| 1   | 我停在工作台的实体列表，位置是「主干」，本机主干与云端一致；另一账号的修改刚被合并进主干，我的页面没有刷新                                                                                             | 观察顶栏与列表；随后刷新页面                                                           | 不需操作，同步按钮变为「拉取 ↓1」，上次检查时间更新；列表数据、↑N 与芯片不变。刷新后列表仍是原来的数据，↓1 仍在：没有任何版本自动落到本机                                                                                                                                                                                                                                                                                                                                                                                          | ✅   |
| 2   | ↓2（两个主干版本，由两位同事分别合并），位置是「主干」，没有修改                                                                                                                                       | 点拉取；再点提示上的「查看本次更新」                                                   | 不刷新页面，列表出现这两个版本带来的新增、修改与删除；提示写明拉取了 2 个版本，逐个列出「合并：〈变更请求标题〉」、合并人与时间，没有英文的版本说明前缀，并写明新增、修改、删除各几条记录；↓ 归零，芯片仍为「主干」，↑N 仍为 0，轮次号加一。点「查看本次更新」后当前列表只显示本次新增或修改的记录                                                                                                                                                                                                                                 | ✅   |
| 3   | 当前分支仅在此设备、有 3 条修改；主干新版本与它没有冲突，其中一条记录我与同事改了不同字段                                                                                                              | 点拉取，再刷新页面                                                                     | 修改原样保留，列表仍是我分支上的数据（同事的变化不带进来）；芯片常驻显示落后 1 个主干版本（D-35：菜单是纯列表、不写说明，下一步同上个版本：可以继续修改并推送、或用「更新分支」（ADMIN-US-256）并进来，入口在分支菜单里）；↑3 不变，分支名不变，芯片显示落后；刷新后结果相同（ADMIN-US-226 V2 不通过：自动带入不交付，原「挪到最新主干上」改按常驻提示）                                                                                                                                                                           | ✅   |
| 4   | 分别处于：当前分支已推送；当前分支仅在此设备，但与主干新版本有冲突（同一字段各改各的，或一方删除另一方修改）；当前分支的变更请求刚被另一位合并人合并、分支上还有 1 项未推送修改（ADMIN-US-235 交付前） | 点拉取，再刷新页面；在分支菜单里选「主干」，再从分支菜单切回原分支                     | 我的修改与分支上的版本原样保留，没有字段被覆盖；↓ 归零，芯片显示落后的版本数（D-35：菜单是纯列表、不写说明，落后数只写在芯片上；下一步同上一版本：可以继续修改并推送，合并时这些主干版本一并并入，同一字段的冲突在合并预览里选择）；刷新后芯片的落后数仍在。选「主干」后位置变为「主干」，列表显示最新主干的数据；切回原分支后修改与落后数都在。已合并的那种情形：N 含这次合并本身，下一步照推送的停用原因同一组措辞（分支已合并、不能再推送），这 1 项修改留在这条分支上、可用「另存为新分支…」继续；不出现「可以继续修改并推送」 | ✅   |
| 5   | 当前分支已推送，我在另一台设备上又向它推送了 1 个版本；本机该分支分别处于：没有修改；有未上传的版本；只有已保存的修改，其中一条与云端新版本改了同一字段                                                | 点拉取，再点一次                                                                       | 没有修改：分支快进到云端头，新版本的标识、作者、说明与云端一致，列表显示该版本的数据，↑N 仍为 0；第二次拉取不产生任何新版本。后两种：主干照常落地，本机与云端的这条分支都不被覆盖，修改都在；分支菜单里常驻一条分叉说明，写明这条分支在另一台设备上有新版本、本机也有云端没有的内容，下一步是分支菜单里的「另存为新分支…」；刷新后仍在，第二次拉取不出现第二条                                                                                                                                                                     | ✅   |
| 6   | 分别处于：↓0（分别有与没有未推送的修改）；实时连接中断期间主干前进了 2 个版本，随后连接恢复或页面回到前台；设备离线                                                                                    | 没有修改时点同步按钮「检查更新」，有修改时点下拉里的「检查更新」；只观察；查看同步按钮 | ↓0：执行一次检查，不弹结果提示，只更新上次检查时间，本机数据不变；有修改时检查之后按钮仍是「推送 ↑N」。恢复或回到前台：不需操作，↓N 重算为 2，同步按钮变为「拉取 ↓2」。离线：入口停用并写明原因，徽标保留上次的数值并标明上次检查时间                                                                                                                                                                                                                                                                                              | ✅   |
| 7   | 分别处于：表单有未保存输入；拉取到一半断网（用例把每页版本数调小，使 ↓N 跨两页）；本机拒绝导入（注入：本机主干的数据与云端版本的改前值对不上）                                                         | 点拉取；断网的那次联网后再点拉取                                                       | 未保存输入：被拦下，焦点移到该表单并提示先保存或取消，输入、列表与 ↓N 不变。中途断网：仍停在拉取前的位置（「主干」或同一条分支），已保存的修改不丢，已落地的版本不回退，↓N 显示剩余数量并提示原因与联网后再点拉取；再次拉取只补齐剩余版本，每个版本只落地一次。本机拒绝导入：不导入任何版本，回到拉取前的位置，修改都在，提示写明本机数据与云端对不上、拉取已停止、修改仍可继续编辑与推送                                                                                                                                          | ✅   |
| 8   | 只读成员的有效会话；另有一个已被移出工作台的账号，和一个已登录但不是工作台成员的账号                                                                                                                   | 只读成员点拉取；后两个账号绕过界面直接调用版本下发与待拉取计数的读取函数               | 只读成员拉取成功并看到新数据，过程不产生任何修改，↑N 仍为 0。后两个账号的调用都不返回任何版本、计数或分支头                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 9   | 三端（Angular / React / Vue），两个账号                                                                                                                                                                | 以三个应用为目标运行同一份拉取用例                                                     | 结果一致；结果提示、常驻提示与分叉说明的文案、testid 相同；三端界面都不再出现「刷新团队状态」按钮                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅   |
| 10  | 当前分支已推送，我在另一台设备上又向它推送了 1 个版本（改了记录甲）；本机该分支只有 2 条已保存的修改（记录乙，以及记录甲上与云端不同的字段），没有未上传的版本；有编辑权                               | 点拉取，再刷新页面                                                                     | 分支不快进，修改原样保留；登记一条分叉条目（`attention-item` 的 `data-kind` 为 `diverged`，呈现在实体页上方），写明另一台设备推送了 1 个版本、本机有 2 项修改，出路是另存为新分支或放弃本机修改并跟上；↑2 不变；刷新后条目仍在、不重复（ADMIN-US-226 V2 不通过：跨设备快进后的自动带入不交付，改按分叉条目）                                                                                                                                                                                                                       | ✅   |
| 11  | ↓25（25 个主干版本，由三位同事合并），位置是「主干」，没有修改                                                                                                                                         | 点拉取                                                                                 | 提示写明拉取了 25 个版本，逐条列出最近 20 个的「合并：〈变更请求标题〉」、合并人与时间，并写明还有 5 个、可在历史里查看；新增、修改、删除的条数按全部 25 个版本统计；↓ 归零                                                                                                                                                                                                                                                                                                                                                        | ✅   |
| 12  | 工作台 ↓2，我停在工作台的实体页；此设备还有本机库（本机工作台库下线之前）                                                                                                                              | 从账号菜单进入本机库页面（`/local/…`）；其间主干又前进 1 个版本；再回到工作台          | 本机库页面上没有同步按钮，也不显示 ↓N；回到工作台后同步按钮重算为「拉取 ↓3」，没有任何版本自动落到本机；空间切换器与按空间的 ↓N 不存在（D-25）                                                                                                                                                                                                                                                                                                                                                                                     | ✅   |

状态符号：⬜ 未开始 / ⚠️ 进行中或有保留 / ✅ 通过

验收证据（全部 AC 通过；按 D-30 浏览器层只在 React 上验收，下列 `e2e/shell/pull.spec.ts`、`e2e/shell/pull-landing.spec.ts`、`e2e/shell/pull-access.spec.ts` 在 GitHub Actions「Admin React e2e」运行 47691314725（`react` 与 `react-en` 两个项目） 上通过；停在待评审是因为硬依赖 ADMIN-US-250 尚未 Done）。路径相对协作包 `rx-admin-template/packages/collaboration/`：

- 复验入口：`gh workflow run admin-react-e2e.yml -f specs="e2e/shell/pull.spec.ts e2e/shell/pull-landing.spec.ts e2e/shell/pull-access.spec.ts"`；单测 `pnpm nx test admin-collaboration`。
- AC#1 ✅：`e2e/shell/pull.spec.ts` 的「另一账号合并之后不需操作「拉取」变为 ↓1、刷新后仍在……（AC#1、AC#2）」：↓1 出现时上次检查时间（`data-checked-at`）更新，列表、↑N 与芯片不变；刷新后列表仍是原来的数据、↓1 仍在。↓N 的计算 `src/client/controller.spec.ts`、`src/client/sync-workbench.spec.ts` 的「↓N」。
- AC#2 ✅：`e2e/shell/pull.spec.ts` 的「↓2（两位同事各合并一个版本，带来新增、修改与删除）……（AC#2）」：不刷新即看到两个版本的数据；提示写明拉取了 2 个主干版本，逐个列出「合并：〈标题〉」、合并人与时间，没有 `Merge` 前缀，增删改各 1 条；↓ 归零，芯片仍为「主干」，没有 ↑N，轮次加一；「查看本次更新」后列表只剩本次新增或修改的两条。摘要 `src/client/pull-summary.spec.ts`，格式化 `src/client/format.spec.ts` 的「版本说明」。
- AC#3 ✅：按常驻提示验收（ADMIN-US-226 V2 不通过，自动带入不交付）：`e2e/shell/pull.spec.ts` 的「分支上有修改时拉取：修改原样保留，芯片显示落后（D-35：菜单里没有落后说明……）（AC#3、AC#4）」：主干上一条记录我改了说明、同事改了名称；拉取后修改原样保留，列表仍是我分支上的数据（同事的名称不带进来，我的说明还在），↑2 与分支名不变，芯片显示落后 1；菜单里没有落后说明（D-35，单测 `src/client/branch-chip.spec.ts` 的「菜单里没有上下文条……也没有落后说明」）；刷新后相同；选「主干」看到最新主干，切回原分支落后数与修改都在。
- AC#4 ✅：`e2e/shell/pull-landing.spec.ts` 的「分支已推送、或仅在此设备但与主干新版本同字段冲突时拉取……（AC#4）」。已合并那种情形在 ADMIN-US-235 交付后由它的落地接管，证据见 `e2e/shell/merge-landing.spec.ts`。
- AC#5、AC#10 ✅：`e2e/shell/pull-landing.spec.ts` 的三条「当前分支已推送、另一台设备向它又推送了 1 个版本……」。
- AC#6 ✅：`e2e/shell/pull.spec.ts` 的「↓0 时点拉取……（AC#6）」；`e2e/shell/pull-landing.spec.ts` 的「有未推送的修改时检查更新……（AC#6）」。
- AC#7 ✅：未保存输入 `e2e/shell/pull-landing.spec.ts` 的「有未保存的输入时点拉取：被拦下，焦点移到该表单并提示先保存或取消；输入、列表与 ↓N 不变，不计一轮」；中途断网「拉取到一半断网（每页一个版本，↓2 跨两页）……」；本机拒绝导入「本机拒绝导入（注入：本机主干的数据与云端版本的改前值对不上）……」：注入点 `mirror-import`（`src/client/test-points.ts`）交回平台 `importCommits()` 的 `precondition_mismatch` 拒绝，走真实的归类与回退——不导入任何版本、回到原分支、修改都在、↓1 不变，结果写明「拉取已停止：本机副本与云端对不上，需要重新载入。修改都在此设备，仍可继续编辑与推送……」，需要处理里一条重新载入条目，之后保存与推送照常。单测 `src/client/team-tasks.spec.ts` 的「浏览器用例的注入点 mirror-import……」、`src/client/sync-workbench.spec.ts` 的「拉取时本机拒绝导入（ADMIN-US-230 AC#7）……」。
- AC#8 ✅：`e2e/shell/pull-access.spec.ts` 的「只读成员拉取成功、不产生修改；被移出的成员与不属于这个空间的账号直接调用版本下发与历史，读不到任何版本、计数或分支头（AC#8）」。
- AC#9 ✅：按 D-30 只在 React 上验收：上列拉取用例在 `react` 上通过，结果提示、常驻提示与分叉说明是协作包写一份的原生 DOM；`e2e/shell/pull.spec.ts` 的 AC#1 用例断言页面上没有「刷新团队状态」「拉取远端版本」按钮（另见 `src/client/chrome.spec.ts`）。Angular 与 Vue 的浏览器用例不作放行条件。
- AC#11 ✅：`e2e/shell/pull-landing.spec.ts` 的「↓25……（AC#11）」。
- AC#12 ✅：`e2e/shell/pull-landing.spec.ts` 的「本机库已下线（ADMIN-US-267）……（AC#12）」。

## 交付阶段

1. 步骤一，读取函数与 ↓N：新迁移、可见性矩阵、内核的 ↓N 来源、上次检查时间、离线时的呈现。对应 AC#1、AC#6、AC#12 与 AC#8 的服务端部分。
2. 步骤二，拉取主干：独占段里的导入、「跟上」与「常驻提示」两种落地、结果摘要与「查看本次更新」、未保存输入的拦截、中途失败续拉、旧「刷新团队状态」下线。对应 AC#2、AC#4、AC#7、AC#8 的界面部分、AC#9 与 AC#11。
3. 步骤三，当前分支的跨设备快进与分叉条目。对应 AC#5。
4. 步骤四，自动带入：主干落地时带入（AC#3）与当前分支跨设备快进后带入（AC#10），共用同一套判定与重放。以 ADMIN-US-226 的 V5、V2 通过为前提；这一步交付之前，前者按「常驻提示」落地，后者登记分叉条目。

四步可以分开合入；全部 AC 通过后故事才标 Done。

## 技术笔记

未带前缀的路径相对协作包源码 `rx-admin-template/packages/collaboration/src/`；以 `packages/`、`apps/`、`rx-admin-template/` 开头的是仓库根路径。服务端代码里分支仍叫 task，主干仍叫 shared。

**↓N 的口径与来源（C07）**

- 主干部分是云端主干头沿第一父链回到本机主干头经过的版本数（被合并进来的分支版本不单独计数）；分支部分只在当前分支已登记时有，是云端分支头回到本机记录的已确认头（`client/task-ledger.ts` 的 `TaskEntry.remoteHead`）经过的版本数。两部分相加，不按作者排除。主干镜像只经导入前进，本机主干头一定在云端主干的第一父链上（服务端合并版本以当时的主干头为第一父，见 `server/governance.ts` 的 `mergeCommit()`）。D-25 改为压缩合并之后，主干版本只以当时的主干头为唯一的父，「按第一父链计、一次合并计 1 个版本」的口径不变；↓N 与落后数是否依赖来源分支的可达性由 [ADMIN-US-275](ADMIN-US-275-squash-merge-single-parent-main.md) 先核实（C12「压缩合并」）。
- 本机主干头记进本机记录（工作台级字段，按 ADMIN-US-249 的分键规则单独一个键，不与分支条目共用）。平台 `listCommits()` 只读当前激活的分支，读主干镜像的头要先切过去（今天 `client/team-tasks.ts` 的 `headOf()` 就是切到镜像后读），而 ↓N 在每轮命令后都要算，工作树标签页更是切不到主干镜像。记录点放在逐页导入的公共例程 `pull()` 里：主干每导入一页，就把这一页最后一个版本记下（分页只在第一父链的版本处断开，它就是导入后的镜像头）。ADMIN-US-237 的首次载入调用同一例程，因而同样记下；ADMIN-US-258 的「尚未拉取到此设备」读这个值。
- 现有读取面能算出这些数，但不合用：`admin_commit_path()`（`rx-admin-template/supabase/migrations/202611180002_exchange_commits.sql`，`reader.ts` 里只在推导内容时调用）返回两个版本之间第一父链上的每一个版本，没有上限、不带元数据（它已在迁移 `rx-admin-template/supabase/migrations/202612100254_commit_path_retired.sql` 退役，浏览器读版本链现在一律按页读 `admin_commit_path_page()`）；主干新版本数、分支新版本数、分支落后数要各调一次，说明与合并人还要再调 `admin_commit_history()`（每次最多 100 个），四次读取不在同一份快照里。`reader.ts` 的 `version()` 只给主干头。
- 本故事新增一个只读读取函数（一份新迁移），一条语句、一份快照返回全部结果。写法与上述迁移文件里的 `admin_commit_exchange()` 相同：`STABLE`、`SECURITY DEFINER`、`admin_private.can_read()` 判定、不可读返回 NULL、只授权给 `authenticated`、只读不加锁。入参是工作台（服务端的工作区）、本机主干头、可选的分支标识与本机已知的云端分支头；返回云端主干头、主干新版本总数与最近至多 100 个版本的元数据（标识、种类、说明、合并人、时间），分支的云端头、新版本数与最近至多 100 个新版本的元数据（标识、说明、作者、时间），以及分支落后主干的版本数（云端主干头回到分支起点）。计数与逐行元数据出自同一份快照，ADMIN-US-231 的待拉取清单直接用它，徽标数与清单行数一致。本机主干头不在云端主干的第一父链上时主干计数返回空，客户端按本机数据与云端对不上处理：停止拉取并提示，修复归 ADMIN-US-236。ADMIN-US-256 在此基础上扩展：分支有接替者时返回接替分支的标识、头与版本数（C07：分支被接替后 ↓N 按接替分支计）。
- 成本只与新版本数有关（沿用 ADMIN-US-218 的有界成本）：主干计数沿第一父链逐个回溯，离线很久、落后上千个版本的设备每次读取都要走完整段，所以读取只在头变化或显式触发时发起（见下文重算的调度）。[ADMIN-US-248](ADMIN-US-248-space-scale-quota-retention.md) 给主干版本加位置序号后，↓N 的主干部分与落后数改读序号差，成本与落后数无关，并在 5 万版本规模上复测。新迁移按 ADMIN-US-217 的要求登记进 `rx-admin-template/deploy/migrations.json`，并补进现有的三处读取函数清单：`server/read-projections.integration.spec.ts` 的函数表、`server/service-role.integration.spec.ts` 的专用角色拒绝清单、`rx-admin-template/packages/collaboration/e2e/deployed-rls.spec.ts` 的已部署目标清单。
- 重算的调度在 ADMIN-US-227 的内核里（实时通知引起的 `change`、`online`、回到前台、每轮命令结束，同一帧合并为一次），本故事把读取函数接成它的 ↓N 来源，每次读取记下时间作为「上次检查时间」。读取函数只在团队页里的主干头或当前分支头与上次计算时不同、或显式触发（重连、回到前台、每轮命令结束、点拉取或检查更新）时调用；其余 `change` 事件沿用上次的结果，不发请求。离线时不调用，保留上次的数值与时间。
- 落后数（C07）：已登记的分支取读取函数的返回值，供 ADMIN-US-249 的芯片与 ADMIN-US-229 AC#4 使用。仅在此设备的分支服务端不认识，没有领先；落后数在本机按分支起点与本机主干计算：每次拉取落地时，把这次落到本机主干的版本数累加到每一条没有跟上的未登记分支的落后数上（字段由 ADMIN-US-249 定义，见拉取第 4 步），不加 ↓N。跟上或自动带入的那条分支起点换成新的主干头，落后数清零。

**拉取的步骤**（新增在 `client/team-tasks.ts`；现有的 `pull()`、`importPage()`、`fastForward()`、`branchAt()` 直接复用）

ADMIN-US-227 交付时内核的 `pull` 执行今天的 `refresh(true)`，云端分支头与本机记录不同时再执行 `fetchRemote()`；本故事在同一命令上替换执行体，命令签名与轮次语义不变。

1. 检查未保存输入，被拦下时调用 ADMIN-US-238 的实体页登记的定位函数；进入 ADMIN-US-250 的独占段（拿锁、起遮罩、记下结束后要回到的分支，其后每次切换都带 `expectedActivationRevision`）。
2. 重读工作台元数据（现 `refresh()`），取代旧的「刷新团队状态」（`client/chrome.ts`）；调用读取函数拿到云端主干头与计数。↓0 且当前分支没有云端新版本时到此结束，提示「已是最新」。下拉里的「检查更新」（内核的 `check`，ADMIN-US-227）只执行这一步：不拦未保存输入、不进独占段、不导入；检查到新版本时提示有几个待拉取的版本，同步按钮随之变为拉取态。
3. `switchBranch(sharedBranchId)`。此时 `status().entryCount` 必须为 0；不为 0 说明主干镜像被写入，停止，由独占段结束时的位置自检起遮罩（ADMIN-US-250 的 `mirror-dirty`）。`pull()` 逐页导入主干：每页一个事务，分页只在第一父链的版本处断开，中途断网时主干镜像停在一个完整的版本上；每页导入后记下本机主干头；已导入的部分照常执行第 4 步，再报告剩余数量，下次以记下的本机主干头为已知头续拉。平台拒绝导入（返回值，零写入，例如前像不符或历史对不上）时不落地，回到原分支并提示；ADMIN-US-236 交付后改为登记一条本机副本需要修复的条目，提示指向它。
4. 按当前分支的情况落地（见「三种落地方式」），并给本机记录里没有跟上的未登记分支（含不在当前位置的）累加这次落到本机主干的版本数。
5. 当前分支已登记且云端分支头有变化：调用现有的 `fastForward()`。本机该分支干净、没有未上传的版本时导入云端新版本；已另存过的分支走它已有的「从云端头另起分支再导入」，阶段 1 里另存之后原分支跟上云端靠的就是这一段。本机只有还没存成版本的修改、没有未上传的版本且有编辑权时，按「自动带入的三方取值与重放」同一做法：起点是本机分支头，来源是工作树条目，目标是云端分支头；先从本机分支头建临时分支并导入云端新版本，在其上读目标一侧的取值，`mergeRecords()` 判定没有同字段冲突就把修改经按变更写入的入口重放上去，成功后让本机记录的这条分支改指临时分支（分支标识、名称与已确认头随之转过去），旧的本机分支删除；有冲突或任一步失败就删除临时分支、原分支不动。其余情况（有未上传的版本、有冲突、重放失败、没有编辑权）不导入，登记一条分叉条目。
6. 独占段结束：位置自检、`versionManager.resetSessionState()`、撤遮罩、放锁。导入在撤销栈上是一步，撤销它会把业务表退回导入之前，并在工作树里留下一批撤回这些版本的修改，所以必须清栈。然后重算计数、轮次号加一、给出结果摘要。

**三种落地方式**

- 跟上：分支未登记，没有修改，也没有已存成的版本。在新的主干头建新的工作分支并切过去（ADMIN-US-249 的重建函数，旧的那条按它的规则删除）；本机记录里的名称与名称来源带到新条目，用户起过名的空分支仍叫原名。
- 自动带入：分支未登记、有修改、没有已存成的版本、当前有编辑权，且三方判定没有冲突。做法见下一节。重放经实体写入口，没有 `edit` 时会被平台拒绝，所以降权后保留修改的成员一律按常驻提示落地（C07，ADMIN-US-233）。
- 常驻提示：其余情况（已登记、有已存成未上传的版本、有冲突、自动带入的重放失败）。切回原分支，不改任何内容。提示里的 N 是分支落后主干的版本数，与芯片同源。提示写明下一步：可以继续修改并推送，合并时服务端按分支起点做三方合并，这些主干版本一并并入，同一字段的冲突在合并预览里选择（现有行为，`server/governance.ts`）。阶段 4 起提示上增加「更新分支」（ADMIN-US-256）。下一步有一处换写法：
  - 当前分支已合并（ADMIN-US-249 的分支状态 `merged`，ADMIN-US-235 交付前）：服务端不再接受这条分支的上传，下一步写「此分支已合并；在分支芯片里选「主干」回到主干」，还有未推送的修改时补「这些修改留在这条分支上，可用「另存为新分支…」继续」，不写「可以继续修改并推送」。与 ADMIN-US-227 停用原因 `branch-closed` 阶段 1 的下一步、ADMIN-US-249 上下文条「已合并」一种用同一组词条（`client/sync-reasons.ts`）。ADMIN-US-235 交付后已合并的分支拉取时回到主干或搬走修改，这一写法随之下线。
  - 原定的第二处（直接推送主干位置上的写法，ADMIN-US-261）随 D-25 取消：保存第一条修改一律得到分支，没有主干位置上的修改。
- 在分支菜单里选「主干」（D-28 取消了单独的「查看主干」按钮）就是 ADMIN-US-249 的切换到「主干」位置（以本机主干头新建未命名的工作分支），不另做只读视图；切回用分支菜单。

**自动带入的三方取值与重放**

- 来源一侧：切到主干镜像之前，在工作分支上用 `diff()` 读出条目，并读出这些记录的当前行。
- 起点一侧不用回读历史：分支上没有已存成的版本，分支头就是起点，条目的 `inversePatch` 是这些字段在分支头的取值（平台的 `discard()` 就靠它把业务行退回分支头）。
- 主干一侧：导入之后在主干镜像上读同一批记录的当前行。主干新版本改过、我没有改过的记录不参与判定，结果就是主干的取值。
- 判定用 `records.ts` 的 `mergeRecords()`，冲突选择传空，系统字段判定用 `schema.ts` 的 `systemFieldOf()`（客户端已在 `client/pr-view.ts` 这样调用）。返回的冲突清单为空才自动带入。
- 重放：在新的主干头 `createBranchFromCommit()` 建分支、切过去，把合并结果相对主干的差异经「按变更写入」的入口写入（新增、按字段修改、删除），成功后把分支名、名称来源与本机记录转给新分支，起点记为新的主干头，旧分支删除。任一步失败（例如被唯一约束或关联约束拒绝，这两项不在 `mergeRecords()` 的判定里）就删除新分支、切回原分支，按常驻提示落地；原分支在成功之前不动。
- 按变更写入的入口：`client/team-database.ts` 的 `writeRecords()` 原先只会按给定标识新增（`instantiate()` 加 `saveMany()`），不会按字段修改与删除（已交付为 `writeChanges()`；只按给定标识新增的 `writeRecords()` 随 D-28 删去）。新入口与 ADMIN-US-229 的超限分批、ADMIN-US-273 的「带到新分支」、ADMIN-US-235 的搬迁共用，先开工的故事交付，其余复用。
- 「拉取到的变化不能记成拉取者的版本」：平台保证导入前后工作树干净、导入的变化不进工作树，所以 AC#2、AC#5、AC#8 断言 ↑N 不变；自动带入重放出来的只有我自己的修改。

**结果摘要与「查看本次更新」**

- 数据来自本次导入的交换记录本身。主干版本是第一父链上的合并版本：`kind` 为 `merge`，`authorId` 是合并人，`message` 是服务端固定的英文前缀「Merge 」加变更请求标题（`server/governance.ts` 的 `mergeCommit()`）。服务端不改；界面一律经本故事新增的格式化函数（`client/format.ts` 的 `versionLabel()`）呈现：`kind` 为 `merge` 时去掉前缀，写作「合并：〈变更请求标题〉」，人名标「合并人」；其余版本（分支快进带来的普通版本）原样显示说明，人名标「作者」。显示名用成员列表（同文件的 `personName()`）。复用这个函数的有：阶段 1 的历史分区（ADMIN-US-228）、「我的修改」页历史页签的待拉取清单（ADMIN-US-231）、合并后的结果提示（ADMIN-US-235）、接替后差异表上的覆盖标注（ADMIN-US-257）、版本历史（ADMIN-US-258）与审计（ADMIN-US-259），各处不另写去前缀与人物标注。超过 20 个版本时列最近 20 个并写明其余数量。
- 主干上的版本一律经合并产生，一律呈现为「合并：〈变更请求标题〉」并标合并人；直接推送的版本与它的呈现例外随 D-25 取消。无需审核档的一键「合并到主干」（ADMIN-US-262）同样建立变更请求，呈现不变；压缩合并（ADMIN-US-275）之后的呈现也相同（C12「压缩合并」），格式化函数按 275 定下的版本元数据识别合并版本。
- 记录数按主干版本自身的变更（相对第一父的增量）统计，按「实体 + 记录标识」去重后分新增、修改、删除三类。
- 「查看本次更新」把当前实体里新增与修改的记录标识交给实体页，用 ADMIN-US-238 给的两种方式之一：放得进地址时用地址参数 `filter`（交给三端 `EntityList` 的 `initialFilter`，用户可以清除）；放不下时把清单暂存在内核里、地址只带一个键，由实体页拼成 `fixedQuery`。被删除的记录只在摘要里计数。

**分叉条目**

- 条目的最小形状（`id`、`kind`、可空的 `branchId`、`createdAt`、原因、出路）由 ADMIN-US-227 的内核在阶段 1 定义，存储也由内核持有（按 用户 × 工作台 落盘，刷新后仍在；`client/attention.ts`），数量计入内核快照的 `attention`。本故事经内核的登记接口登记 `kind` 为 `diverged` 的条目、经移除接口在分叉消失时撤下，同一条分支只记一条，原因写明这条分支在另一台设备上有新版本、本机也有云端没有的内容，出路是「另存为新分支…」。
- 阶段 1 的呈现是实体页上方的一条常驻说明（ADMIN-US-238 留出的上下文区），出路指向上下文区保留的「另存为新分支…」（`client/controller.ts` 的 `fork()`）。该分支不再分叉时条目消失：另存之后再次拉取，原分支跟上云端。
- 需要处理数（侧栏「我的修改」入口上的徽标 `sync-attention-count`）、「我的修改」页里的条目卡片、分叉时同步按钮指向需要处理与「放弃本机修改并跟上」随 ADMIN-US-232（阶段 2）交付，232 扩展条目形状并沿用本故事登记的条目。232 交付后，实体页上方的分叉说明（`branch-diverged`）下线，出路只在需要处理条目上；AC#5 的用例改为断言条目，断言内容不变。

**需在 ADMIN-US-226 验证**

- V5（重放结果与服务端合并预览逐字一致）不通过：步骤四不在本轮，自动带入不交付（C07「拉取的落地」：一律按第三行处理）。开工前先把 AC#3 改按常驻提示验收、AC#10 改按分叉条目验收，再按改写后的 AC 交付并标 Done，不用 ⚠️ 也不标 Blocked。
- V2（万级数据下完整拉取的延迟）：只是重建与重放超时，去掉自动带入，一律按常驻提示落地（C07），AC#3、AC#10 照上一条改写；切换与导入本身超时，本故事标为 Blocked，等平台交付导入到非激活分支。
- V4（拉取窗口内在途的保存不留在主干镜像上）不通过：本故事标为 Blocked，等平台交付导入到非激活分支或分支级写保护。（2026-12-01 首轮不通过；根 US-323 修复后复验通过，已解除阻塞）
- V3（两个标签页共用主检出位）不通过：按 ADMIN-US-250 的处置执行，本故事的步骤不变。

**旧实现的去向**

- `client/controller.ts` 的 `fetchRemote()` 删除（「拉取远端版本」按钮的下线在 ADMIN-US-229 AC#9 验收）；`fastForward()` 保留，由拉取第 5 步调用。提示语「实时连接暂不可用，可刷新团队状态」（`client/controller.ts` 的 `realtimeUnavailable`）改为指向拉取。

**三端对称与 testid**

- 结果摘要、常驻提示与分叉说明是协作包里的一份原生 DOM，分别挂到 ADMIN-US-227 的结果提示与 ADMIN-US-238 留出的上下文区（排在 ADMIN-US-249 的上下文条之后），三端不各写一份。
- 拉取入口是 ADMIN-US-227 的同步按钮 `sync-action` 的拉取态（`data-action="pull"`）与徽标 `sync-pullable-count`（徽标与 `apps/dev-rx-supabase/src/app/app-header.ts` 同名）；「已是最新」时的检查是 `data-action="check"`，下拉里的「检查更新」是 `sync-check`（D-26 取消 `sync-pull`）。结果提示沿用 `sync-result`，拉取成功时带 `data-main-head`（落地后的本机主干头）；摘要里每个版本一行 `pull-version`，带 `data-version-id`、`data-author-id`、`data-parent-id`（第一父）；「查看本次更新」是 `pull-show-updates`；常驻提示是 `branch-behind`，带 `data-behind`；分叉说明是 `branch-diverged`。`data-main-head` 与 `data-version-id` 接替旧版本信息行上的 `data-local-head`、`data-remote-head`；`pull-version` 的三个属性接替 ADMIN-US-229 下线的「本机提交历史」上的 `data-commit-id`、`data-author-id`，供用例核对版本标识、父链与作者。这些标识登记进 ADMIN-US-227 的契约与 ADMIN-US-228 的迁移清单。
- 跨设备续作的用例（ADMIN-US-221 AC#1，ADMIN-US-228 的迁移清单把它交给本故事）改写为：设备乙取回分支（ADMIN-US-249）；设备甲再推送一个版本；设备乙点拉取，按 `pull-version` 行与下发接口的交换记录逐项核对标识、第一父与作者；设备乙再保存并推送，新版本的第一父是刚导入的那个版本。
- 文案进 `messages.ts` 的词条目录，用词受 ADMIN-US-228 的停用词门禁约束。

**拉取改用平台的导入到非激活分支（roadmap 批次 23 主线第 3 步，根 US-332）**

- 主干落地（`client/team-tasks.ts` 的 `landMain()` / `importMain()`，拉取与合并之后的落地共用）不再「切到主干镜像 → 导入 → 切回」：逐页 `importCommitsToBranch('main', commits, { expectedHeadRevision })` 导入非激活的主干镜像（`mirrorLanding()`），头修订号先从分支汇总（根 US-330 `branchSummary()`）读，之后换成每页交回的那一个；全程停在原位置，拉取期间经普通写入口的保存落在这条分支上。逐页导入的公共例程 `pull()` 改为由调用方交入导入的那一步（`land`），首次载入与新设备打开任务仍停在主干镜像或任务分支上导入当前分支（`intoCurrent()`）。
- 拉取摘要不再切到镜像读 `exportCommits()`：落地的各页原样记下，`summarizePull()` 按它们走第一父链；落地后的本机主干头从分支汇总读。
- 停在「主干」位置时从镜像的新头另建一条分支：平台的 `createBranchFromCommit()` 原本只认当前分支历史里的提交，本轮在平台补了 `sourceBranchId`（三端对称，证据在根 US-332），不切到镜像就能建，之后切到新分支（这是唯一的一次切换）、删掉旧的。是否停在「主干」位置在导入之后、同一独占段里按此刻的本机记录与工作树判定，不用拉取开始时的（`landMain()` / `followTrunk()`）：拉取不切换，落地期间本页或另一个标签页的保存照常写进这条未命名分支，它有了修改就按停在分支上落地（不重建、不删，修改原样保留、计入 ↑N、可推送）；切到新分支之后、删旧分支之前再从分支汇总核对一次，建分支与切换的间隙里仍有保存落进旧分支时切回它、删掉新建的空分支，有修改的分支一律不删。遮罩期间本页不得名，拉取结束后控制器补上保存即得名（`client/controller.ts` 的 `pullMain()`，同进入时的补名）。单测：`src/client/team-tasks.spec.ts` 的「停在「主干」位置拉取、下载期间保存落在这条未命名分支上……」「停在「主干」位置拉取、重建时保存落进旧分支……」，`src/client/controller.spec.ts` 的「停在「主干」位置拉取、遮罩期间有保存写进这条分支……」。
- 更新分支第一段（ADMIN-US-256）的「在线时先取回云端主干」挪到切到镜像之前、走同一个 `importMain()`；读主干一侧的取值仍要停在镜像上（按标识读只读当前分支）。
- 注入点 `pull-landing` 的位置不变（开始落地、尚未导入），此刻库仍在原位置；注入点 `mirror-import` 照旧交回平台的拒绝，归类表不变（`client/local-copy-repair.ts`，目标仍按主干镜像归类）。拉取落地期间另一个标签页带预期分支的写入照常写进这条分支，不再被写入前置条件拒绝（ADMIN-US-250 AC#8、AC#9 的用例随之改写）。

**↓N 没读成之后再读（后续修复）**

- 网关回过一次 502 之后，↓N 会一直停在旧值：内核在读之前就记下了依据，没读成也不作废，依据不变就不再读；控制器的周期核对只在修订号前进时才重绘，带不起重读。现在 ↓N 或当前分支的落后数没读成时，内核隔一个周期核对的间隔再读一次，其间旧值与上次检查时间照旧显示；依据变了立即按新依据读，离线时不读。证据：`src/client/sync-workbench.spec.ts` 的「↓N 与落后数没读成之后按周期核对的间隔再读」。

## 实现文件

- `rx-admin-template/packages/collaboration/src/client/team-tasks.ts` —— 新增拉取主干与三种落地；复用 `pull()`、`importPage()`、`fastForward()`、`branchAt()`；`pull()` 交回本次导入的版本供摘要使用，并在主干每导入一页后记下本机主干头
- `rx-admin-template/packages/collaboration/src/client/controller.ts` —— 删除 `fetchRemote()`；`realtimeUnavailable` 文案改指拉取；拉取命令的入口
- `rx-admin-template/packages/collaboration/src/client/sync-workbench.ts`（ADMIN-US-227 新增）—— 接入 ↓N 的来源与上次检查时间；拉取命令进入独占段；经内核的登记与移除接口（ADMIN-US-227 的 `client/attention.ts`）登记、撤下分叉条目
- `rx-admin-template/packages/collaboration/src/client/team-database.ts` —— `TeamDatabase` 增加按变更写入（新增、按字段修改、删除）的入口
- `rx-admin-template/packages/collaboration/src/client/task-ledger.ts` —— 本机记录增加工作台级的本机主干头（单独一个键）；未登记分支落后数的累加；自动带入后的分支改指
- `rx-admin-template/packages/collaboration/src/client/format.ts` —— 新增 `versionLabel()`：合并版本写作「合并：〈变更请求标题〉」并标合并人，其余版本标作者
- `rx-admin-template/packages/collaboration/src/client/chrome.ts` —— 删除「刷新团队状态」按钮
- `rx-admin-template/packages/collaboration/src/client/pull-landing.ts`（新增）—— 三种落地方式的判定、三方取值与重放，纯逻辑可单测
- `rx-admin-template/packages/collaboration/src/client/pull-view.ts`（新增）—— 拉取结果摘要（`pull-version` 行带版本标识、作者与第一父）、常驻提示与分叉说明的原生 DOM
- `rx-admin-template/packages/collaboration/src/records.ts` —— `mergeRecords()` 原样复用，不改规则
- `rx-admin-template/packages/collaboration/src/reader.ts` —— 新读取函数的调用与结果解析
- `rx-admin-template/supabase/migrations/`（新增一份迁移）—— 待拉取计数与分支落后数的只读读取函数及授权
- `rx-admin-template/deploy/migrations.json` —— 登记新迁移的回滚说明
- `rx-admin-template/packages/collaboration/README.md` —— 读取函数表补上新函数
- `rx-admin-template/packages/collaboration/src/messages.ts` —— 结果摘要、常驻提示、分叉说明、「已是最新」与停用原因的词条
- `rx-admin-template/packages/collaboration/src/server/read-projections.integration.spec.ts` —— 新读取函数的可见性矩阵：成员、只读成员、被移出成员、非成员；计数与路径读取的结果一致
- `rx-admin-template/packages/collaboration/src/server/service-role.integration.spec.ts` —— 专用角色不能调用新读取函数
- `rx-admin-template/packages/collaboration/src/client/team-exchange.integration.spec.ts` —— 真实服务端上的拉取、三种落地与分叉
- `rx-admin-template/packages/collaboration/src/client/team-tasks.spec.ts` —— 中途失败续拉、落地方式判定、重放失败回退、本机主干头与落后数的记录
- `rx-admin-template/packages/collaboration/src/client/format.spec.ts` —— `versionLabel()` 对合并版本与普通版本的呈现
- `rx-admin-template/packages/collaboration/e2e/deployed-rls.spec.ts` —— 已部署目标上新读取函数的可见范围
- `rx-admin-template/packages/collaboration/e2e/collaboration.spec.ts` —— 「跨设备续作」「Realtime 断开恢复」等用例改到顶栏拉取；跨设备续作改用 `pull-version` 的属性核对
- `rx-admin-template/packages/collaboration/e2e/shell/`（ADMIN-US-225 新增）—— 两账号的拉取可见、三种落地、续拉与分叉的三端用例

## References

- [同步、空间与分支体验重做：方案与实施计划](../../plans/sync-workbench-redesign-tasks.md)；[统一工作台与外壳减负：改动清单](../../plans/unified-workbench-tasks.md)
- [协作共享契约](../../collaboration-contract.md)：C07 与 C02、C03 的修订；C12
- [决策 D-14～D-24](../../decisions.md#d-14单一数据通道)：D-15、D-16、D-20；[D-25、D-26](../../decisions.md#d-25废除空间统一进共享工作台取消直接推送以压缩合并进入主干)
- [ADMIN-EPIC-006](../../epics/ADMIN-EPIC-006.md)
- 前置：[ADMIN-US-227 同步工作台内核、三端同名绑定与顶栏同步组](ADMIN-US-227-sync-workbench-kernel-bindings-header.md)
- 前置：[ADMIN-US-249 工作分支：保存即有分支与顶栏分支芯片](ADMIN-US-249-working-branch-and-branch-chip.md)
- 前置：[ADMIN-US-250 本机一致性保护：多标签页、切换与拉取期间不写错分支、撤销边界](ADMIN-US-250-local-consistency-multi-tab-undo-boundary.md)
- 前置：[ADMIN-US-206 草稿云同步、跨设备续作与离线恢复](ADMIN-US-206-draft-sync-offline-recovery.md)
- 前置：[ADMIN-US-219 协作读取、实时与身份校验改用 Supabase 原生能力](ADMIN-US-219-supabase-native-read-realtime.md)
- 前置：[ADMIN-US-226 阶段 0 技术验证与平台缺口立项](ADMIN-US-226-tech-validation-platform-gap-stories.md)（V2、V3、V4、V5）
- 同批：[ADMIN-US-229 顶栏显式推送](ADMIN-US-229-explicit-push.md)（依赖本故事的落后数；按变更写入的入口共用，旧按钮与「本机提交历史」下线）
- 同批：[ADMIN-US-237 进入共享工作台、路由与上下文恢复](ADMIN-US-237-space-switcher-routes-restore.md)（首次载入，与拉取共用逐页导入）
- 同批：[ADMIN-US-238 实体页](ADMIN-US-238-team-space-entity-pages.md)（「查看本次更新」的筛选、未保存输入的定位、上下文区）
- 同批：[ADMIN-US-228 术语一次切换与协作用例迁移](ADMIN-US-228-terminology-switch-e2e-migration.md)（用例迁移清单与 testid 盘点）
- 旧故事：[ADMIN-US-221 团队任务草稿落在 AiaoRX 工作树](ADMIN-US-221-task-drafts-on-working-tree.md)（AC#1 跨设备续作的用例迁到本故事）、[ADMIN-US-218 差量提交与有界命令成本](ADMIN-US-218-delta-commits-bounded-cost.md)、[ADMIN-US-217 协作服务生产部署与运维闭环](ADMIN-US-217-production-deployment-operations.md)（新迁移的登记与复验）
- 后续：[ADMIN-US-231 我的修改](ADMIN-US-231-sync-center.md)（历史页签的待拉取清单）、[ADMIN-US-232 需要处理：分叉、结果不确定与会话过期](ADMIN-US-232-needs-attention-divergence-uncertain-session.md)、[ADMIN-US-235 合并之后的本机落地](ADMIN-US-235-after-merge-local-landing.md)、[ADMIN-US-236 本机副本自检与修复](ADMIN-US-236-local-copy-self-check-repair.md)、[ADMIN-US-256 更新分支：把主干新版本并进仅在此设备或未送审的分支](ADMIN-US-256-update-branch-local-or-unreviewed.md)
- 后续：[ADMIN-US-239 首次载入、离线浏览与从本机数据导入](ADMIN-US-239-first-load-offline-import-local.md)、[ADMIN-US-254 团队分支：看见同事在改什么，并能移交](ADMIN-US-254-team-branches-transfer.md)、[ADMIN-US-257 接替已送审的分支并留痕](ADMIN-US-257-succeed-reviewed-branch-with-trace.md)（覆盖标注复用版本说明的格式化）、[ADMIN-US-258 版本历史、对比与恢复](ADMIN-US-258-version-history-compare-restore.md)（复用版本说明的格式化与本机主干头）、[ADMIN-US-259 审计日志](ADMIN-US-259-space-audit-log.md)（复用版本说明的格式化）、[ADMIN-US-275 压缩合并](ADMIN-US-275-squash-merge-single-parent-main.md)（合并版本的父与依赖它的读面）
- D-38 撤回：[ADMIN-US-260 工作树：为另一条分支开独立编辑位并集中管理](../../archive/collaboration/ADMIN-US-260-worktree-parallel-editing-management.md)（原定的工作树内拉取停用）
- 平台能力：[US-319 导入远端提交：保留提交身份并快进分支头](../../../../requirements/stories/collaboration/US-319-remote-commit-import.md)
- 平台能力：[US-306 工作树与提交操作](../../../../requirements/stories/collaboration/US-306-working-tree-commits.md)
- 平台能力：[US-314 可写检出位与从提交建分支：对齐 GitHub Desktop 3.6 的 worktree](../../../../requirements/stories/collaboration/US-314-writable-worktrees.md)（只用其中的 `createBranchFromCommit()`）
